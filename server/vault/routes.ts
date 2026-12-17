import crypto from 'crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import yauzl from 'yauzl';
import { DB_PATH, db, getSetting, recordAuditLog, setSetting } from '../db.ts';
import { type AuthenticatedRequest, requireAdmin, requireAuth, resolveConfinedPath } from '../security.ts';
import { COVER_STORAGE_DIR, DIGITAL_STORAGE_DIR, PDF_STORAGE_DIR, verifyPdfOnDisk } from '../storage.ts';
import { createStorageAdapter, resolveSafeLocalProviderRoot, type StorageProviderRecord, type StorageProviderType } from './adapters.ts';
import {
  createPlatformBackup,
  getBackupStatusOverview,
  resolveReadableBackupZipPath,
  restoreFromBackupArchive,
  runNonDestructiveBackupVerificationTest,
} from './backup-service.ts';
import { createAndStartExportJob, retryExportJob } from './export-service.ts';
import { cutoverActiveStorageProvider, deactivateProviderSafely, runStorageMigration } from './migration-service.ts';
import { batchExtractPendingDocuments, extractDocumentIntelligence, searchInsideProductText } from './pdf-intelligence.ts';
import { runStudyAssistant, type StudyMode } from './study-assistant.ts';
import {
  getVaultSummaryStats,
  mapCategoryToVaultShelf,
  reconcileVaultInventory,
  resolveProductPdfPath,
  SKILLVAULT_ROOT,
  storeUpdatedDocumentPdf,
  syncProductToVault,
  VAULT_BACKUP_ARCHIVES_DIR,
} from './vault-service.ts';

// Lightweight per-user / IP rate limiter for AI Study Assistant & heavy archive jobs
const rateBuckets = new Map<string, number[]>();
function simpleRateLimit(maxRequests: number, windowMs: number) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const key = `${req.path}:${req.user?.id || req.ip || 'anon'}`;
    const now = Date.now();
    const arr = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (arr.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests in a short window. Please wait a moment and try again.' });
      return;
    }
    arr.push(now);
    rateBuckets.set(key, arr);
    next();
  };
}

export function streamFileWithRange(req: Request, res: Response, filePath: string, contentType: string, disposition: string): void {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const rangeHeader = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', disposition);

  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
    let start = startStr ? Number.parseInt(startStr, 10) : 0;
    let end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
    if (!startStr && endStr) {
      const suffix = Number.parseInt(endStr, 10);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= totalSize) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(filePath).pipe(res);
}

function sanitizeProviderForClient(p: StorageProviderRecord) {
  return {
    id: p.id,
    name: p.name,
    provider_type: p.provider_type,
    root_path_or_bucket: p.root_path_or_bucket,
    endpoint_url: p.endpoint_url,
    region: p.region,
    env_secret_prefix: p.env_secret_prefix,
    is_active: Boolean(p.is_active),
    is_default: Boolean(p.is_default),
    status: p.status,
    last_verified_at: p.last_verified_at,
    created_at: p.created_at,
  };
}

export function registerVaultAndPlatformRoutes(app: Express): void {
  // =========================================================================
  // STUDENT / PUBLIC INTELLIGENT SEARCH, READING HISTORY, REPORTS, COURSES & AI
  // =========================================================================
  app.get('/api/products/:slug/search-text', (req, res) => {
    const product = db
      .prepare("SELECT id, slug, title, product_format FROM products WHERE slug = ? AND publication_status = 'published' AND COALESCE(is_archived, 0) = 0")
      .get(req.params.slug) as any;
    if (!product) {
      res.status(404).json({ error: 'Edition not found.' });
      return;
    }
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      res.json({ query, matches: [], totalMatches: 0 });
      return;
    }
    const doc = db
      .prepare('SELECT processing_status, is_scanned, ocr_status, extraction_method FROM documents WHERE product_id = ?')
      .get(product.id) as any;
    const matches = searchInsideProductText(product.id, query, 20);
    res.json({
      query,
      processingStatus: doc?.processing_status || 'pending',
      isScanned: Boolean(doc?.is_scanned),
      ocrStatus: doc?.ocr_status || 'not_needed',
      matches,
      totalMatches: matches.length,
    });
  });

  app.get('/api/library/history', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(`
        SELECT rh.*, p.slug, p.title, p.subtitle, p.category_name, p.cover_image, p.cover_template, p.cover_palette,
               p.product_format, p.pdf_page_count, p.guide_number, p.is_free, p.price_ngn, p.price_usd, p.price_gbp
        FROM reading_history rh
        JOIN products p ON p.id = rh.product_id
        WHERE rh.user_id = ? AND p.publication_status = 'published' AND COALESCE(p.is_archived, 0) = 0
        ORDER BY rh.viewed_at DESC
        LIMIT 16
      `)
      .all(req.user!.id);
    res.json({ history: rows });
  });

  app.post('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.body?.productId);
    const allowedReasons = ['copyright_concern', 'broken_file', 'corrupted_pages', 'inaccurate_content', 'wrong_category', 'other'];
    const reason = allowedReasons.includes(req.body?.reason) ? req.body.reason : 'other';
    const details = String(req.body?.details || '').trim().slice(0, 1200);

    if (!Number.isInteger(productId) || productId <= 0 || details.length < 10) {
      res.status(400).json({ error: 'Provide a valid book ID and at least 10 characters explaining the issue.' });
      return;
    }

    const exists = db.prepare('SELECT id, title FROM products WHERE id = ?').get(productId) as any;
    if (!exists) {
      res.status(404).json({ error: 'Edition not found.' });
      return;
    }

    const ins = db
      .prepare(`
        INSERT INTO content_reports (user_id, product_id, reason, details, status)
        VALUES (?, ?, ?, ?, 'open')
      `)
      .run(req.user!.id, productId, reason, details);

    recordAuditLog({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'content_report_submitted',
      targetType: 'content_report',
      targetId: Number(ins.lastInsertRowid),
      details: { productId, reason },
      ipAddress: req.ip,
    });

    res.status(201).json({ ok: true, reportId: Number(ins.lastInsertRowid) });
  });

  app.get('/api/universities', (req, res) => {
    const universityId = req.query.universityId ? Number(req.query.universityId) : null;
    const level = String(req.query.academicLevel || '').trim();
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    const search = String(req.query.search || '').trim().toLowerCase();

    const universities = db.prepare('SELECT * FROM universities ORDER BY name ASC').all();
    let courseWhere = ' WHERE 1=1 ';
    const params: any[] = [];
    if (universityId) {
      courseWhere += ' AND c.university_id = ?';
      params.push(universityId);
    }
    if (level && level !== 'all') {
      courseWhere += ' AND c.academic_level = ?';
      params.push(level);
    }
    if (search) {
      courseWhere += ' AND (LOWER(c.code) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(c.department) LIKE ? OR LOWER(c.faculty) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const courses = db
      .prepare(`
        SELECT c.*, u.name as university_name, u.short_name as university_short, u.country as university_country
        FROM courses c
        LEFT JOIN universities u ON u.id = c.university_id
        ${courseWhere}
        ORDER BY c.academic_level ASC, c.code ASC
      `)
      .all(...params)
      .map((c: any) => ({ ...c, is_official_verified: Boolean(c.is_official_verified) }));

    let recommendations: any[] = [];
    if (courseId) {
      recommendations = db
        .prepare(`
          SELECT cr.match_type, cr.notes, cr.is_official_verified as rec_verified,
                 p.id, p.guide_number, p.slug, p.title, p.subtitle, p.author, p.category_slug, p.category_name,
                 p.subcategory, p.cover_image, p.cover_template, p.cover_palette, p.price_ngn, p.price_usd, p.price_gbp,
                 p.is_free, p.product_format, p.pdf_page_count, p.word_count, p.edition, p.content_rights_status
          FROM course_recommendations cr
          JOIN products p ON p.id = cr.product_id
          WHERE cr.course_id = ? AND p.publication_status = 'published' AND COALESCE(p.is_archived, 0) = 0
          ORDER BY cr.is_official_verified DESC, p.is_featured DESC, p.guide_number ASC
        `)
        .all(courseId)
        .map((r: any) => ({ ...r, rec_verified: Boolean(r.rec_verified), is_free: Boolean(r.is_free) }));
    }

    const levels = (
      db.prepare('SELECT DISTINCT academic_level FROM courses ORDER BY academic_level ASC').all() as Array<{ academic_level: string }>
    ).map((r) => r.academic_level);

    res.json({
      universities: universities.map((u: any) => ({ ...u, is_official_verified: Boolean(u.is_official_verified) })),
      courses,
      academicLevels: levels,
      recommendations,
    });
  });

  app.post('/api/study-assistant', requireAuth, simpleRateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
    const productId = Number(req.body?.productId);
    const allowedModes: StudyMode[] = [
      'summary',
      'explain',
      'notes',
      'practice_questions',
      'mcq',
      'flashcards',
      'step_by_step',
      'study_guide',
      'exam_prep',
      'ask',
    ];
    const mode = allowedModes.includes(req.body?.mode) ? (req.body.mode as StudyMode) : 'summary';
    const prompt = String(req.body?.prompt || '').trim().slice(0, 1200);
    const chapterOrTopic = String(req.body?.chapterOrTopic || '').trim().slice(0, 200);

    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ error: 'Valid book ID is required.' });
      return;
    }

    try {
      const answer = await runStudyAssistant({
        userId: req.user!.id,
        userRole: req.user!.role,
        productId,
        mode,
        prompt,
        chapterOrTopic,
      });
      res.json(answer);
    } catch (err: any) {
      const msg = err?.message || 'AI Study Assistant failed.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : msg.includes('limit') ? 429 : msg.includes('Purchase') || msg.includes('Unlock') ? 403 : 400;
      res.status(status).json({ error: msg });
    }
  });

  // =========================================================================
  // ADMIN CENTRAL LIBRARY VAULT MANAGER
  // =========================================================================
  app.get('/api/admin/vault/overview', requireAdmin, (_req, res) => {
    reconcileVaultInventory(false);
    const stats = getVaultSummaryStats();
    const providers = (db.prepare('SELECT * FROM storage_providers ORDER BY id ASC').all() as unknown as StorageProviderRecord[]).map(
      sanitizeProviderForClient
    );
    const exportJobs = db.prepare('SELECT * FROM export_jobs ORDER BY id DESC LIMIT 15').all().map((j: any) => ({
      ...j,
      volumes: (() => {
        try {
          return JSON.parse(j.volumes_json || '[]');
        } catch {
          return [];
        }
      })(),
    }));
    const backupJobs = db.prepare('SELECT * FROM backup_jobs ORDER BY id DESC LIMIT 15').all();
    const migrationJobs = db.prepare('SELECT * FROM migration_jobs ORDER BY id DESC LIMIT 15').all();
    const openReportsCount = (db.prepare("SELECT COUNT(*) as cnt FROM content_reports WHERE status = 'open'").get() as { cnt: number }).cnt;
    const aiQueries24h = (
      db.prepare("SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE datetime(created_at) >= datetime('now', '-1 day')").get() as { cnt: number }
    ).cnt;

    res.json({
      stats,
      providers,
      exportJobs,
      backupJobs,
      migrationJobs,
      openReportsCount,
      aiQueries24h,
      backupScheduleTier: getSetting('backup_schedule_tier', 'weekly'),
      aiSettings: {
        enabled: getSetting('ai_assistant_enabled', '1') === '1',
        dailyLimit: Number(getSetting('ai_assistant_daily_limit', '25')),
        requireAccess: getSetting('ai_assistant_require_access', '1') === '1',
      },
    });
  });

  app.get('/api/admin/vault/documents', requireAdmin, (req, res) => {
    reconcileVaultInventory(false);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '30'), 10) || 30));
    const offset = (page - 1) * limit;

    const search = String(req.query.search || '').trim().toLowerCase();
    const shelf = String(req.query.shelf || 'all').trim();
    const processingStatus = String(req.query.processingStatus || 'all').trim();
    const rightsStatus = String(req.query.rightsStatus || 'all').trim();
    const missingOnly = req.query.missingOnly === '1';
    const duplicatesOnly = req.query.duplicatesOnly === '1';
    const archivedOnly = req.query.archivedOnly === '1';

    let where = ' WHERE 1=1 ';
    const params: any[] = [];
    if (shelf && shelf !== 'all') {
      where += ' AND d.folder_shelf = ?';
      params.push(shelf);
    }
    if (processingStatus && processingStatus !== 'all') {
      where += ' AND d.processing_status = ?';
      params.push(processingStatus);
    }
    if (rightsStatus && rightsStatus !== 'all') {
      where += ' AND COALESCE(d.content_rights_status, \'owned\') = ?';
      params.push(rightsStatus);
    }
    if (missingOnly) where += ' AND d.is_missing = 1';
    if (duplicatesOnly) where += ' AND d.duplicate_of_doc_id IS NOT NULL';
    if (archivedOnly) where += ' AND d.is_archived = 1';

    if (search) {
      where += ` AND (
        LOWER(p.title) LIKE ? OR LOWER(d.doc_uid) LIKE ? OR LOWER(d.original_filename) LIKE ?
        OR LOWER(p.author) LIKE ? OR LOWER(p.category_name) LIKE ? OR LOWER(COALESCE(p.course_tags,'')) LIKE ?
        OR EXISTS (SELECT 1 FROM extracted_text et WHERE et.document_id = d.id AND LOWER(et.text_content) LIKE ?)
      )`;
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like);
    }

    const totalRow = db
      .prepare(`SELECT COUNT(*) as total FROM documents d JOIN products p ON p.id = d.product_id ${where}`)
      .get(...params) as { total: number };
    const total = Number(totalRow?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const rows = db
      .prepare(`
        SELECT d.*, p.slug, p.title, p.author, p.category_slug, p.category_name, p.subcategory,
               p.product_format, p.publication_status, p.cover_image, p.edition, p.publication_year, p.course_tags,
               p.is_free, p.price_ngn,
               (SELECT COUNT(*) FROM extracted_text et WHERE et.document_id = d.id) as extracted_pages_count,
               (SELECT COUNT(*) FROM document_versions dv WHERE dv.document_id = d.id) as version_count,
               sp.name as provider_name, sp.provider_type
        FROM documents d
        JOIN products p ON p.id = d.product_id
        LEFT JOIN storage_providers sp ON sp.id = d.storage_provider_id
        ${where}
        ORDER BY p.guide_number ASC, d.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    res.json({ documents: rows, total, page, pageSize: limit, totalPages });
  });

  app.post('/api/admin/vault/reconcile', requireAdmin, (req: AuthenticatedRequest, res) => {
    const result = reconcileVaultInventory(true);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_inventory_reconciled',
      targetType: 'vault',
      details: result,
      ipAddress: req.ip,
    });
    res.json({ ok: true, result, stats: getVaultSummaryStats() });
  });

  app.get('/api/admin/vault/documents/:docUid/download', requireAdmin, (req, res) => {
    const row = db
      .prepare(`
        SELECT d.*, p.slug, p.category_slug, p.pdf_filename, p.digital_filename, p.product_format
        FROM documents d
        JOIN products p ON p.id = d.product_id
        WHERE d.doc_uid = ? OR d.id = ?
      `)
      .get(req.params.docUid, Number(req.params.docUid) || -1) as any;

    if (!row) {
      res.status(404).json({ error: 'Document record not found.' });
      return;
    }

    if (row.product_format === 'digital_book') {
      const digPath = resolveConfinedPath(DIGITAL_STORAGE_DIR, row.digital_filename || `${row.slug}.json`);
      if (!fs.existsSync(digPath)) {
        res.status(404).json({ error: 'Digital manuscript file not found on storage.' });
        return;
      }
      streamFileWithRange(req, res, digPath, 'application/json', `attachment; filename="${path.basename(digPath)}"`);
      return;
    }

    const pdfPath = resolveProductPdfPath(row);
    if (!pdfPath || !fs.existsSync(pdfPath)) {
      res.status(404).json({ error: 'Original PDF file missing from storage.' });
      return;
    }
    const downloadName = path.basename(row.original_filename || row.pdf_filename || `${row.slug}.pdf`);
    streamFileWithRange(req, res, pdfPath, 'application/pdf', `attachment; filename="${downloadName}"`);
  });

  app.patch('/api/admin/vault/documents/:productId', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
    if (!p || !doc) {
      res.status(404).json({ error: 'Document not found in Central Vault.' });
      return;
    }

    const folderShelf = req.body?.folderShelf ? mapCategoryToVaultShelf(p.category_slug, req.body.folderShelf) : doc.folder_shelf;
    const rightsAllowed = ['owned', 'licensed', 'public_domain', 'pending_verification'];
    const contentRightsStatus = rightsAllowed.includes(req.body?.contentRightsStatus)
      ? req.body.contentRightsStatus
      : doc.content_rights_status || 'owned';
    const edition = req.body?.edition !== undefined ? String(req.body.edition).trim() : p.edition || '1st Edition';
    const publicationYear = req.body?.publicationYear ? Number(req.body.publicationYear) : p.publication_year;
    const courseTags = Array.isArray(req.body?.courseTags)
      ? JSON.stringify(req.body.courseTags.map((t: any) => String(t).trim()).filter(Boolean))
      : typeof req.body?.courseTags === 'string'
        ? JSON.stringify(req.body.courseTags.split(',').map((t: string) => t.trim()).filter(Boolean))
        : p.course_tags || '[]';

    let nextOriginalFilename = doc.original_filename;
    if (req.body?.renameFilename && String(req.body.renameFilename).trim()) {
      const cleaned = path.basename(String(req.body.renameFilename).trim().replace(/[^a-zA-Z0-9._-]/g, '-'));
      if (cleaned.length >= 3) {
        nextOriginalFilename =
          doc.mime_type === 'application/pdf' && !cleaned.toLowerCase().endsWith('.pdf') ? `${cleaned}.pdf` : cleaned;
      }
    }

    const academicLevel =
      req.body?.academicLevel !== undefined ? String(req.body.academicLevel).trim().slice(0, 60) : doc.academic_level || '';
    const courseSubject =
      req.body?.courseSubject !== undefined ? String(req.body.courseSubject).trim().slice(0, 120) : doc.course_subject || '';

    db.prepare(`
      UPDATE products SET
        content_rights_status = ?,
        edition = ?,
        publication_year = ?,
        course_tags = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(contentRightsStatus, edition, publicationYear || null, courseTags, productId);

    db.prepare(`
      UPDATE documents SET
        folder_shelf = ?,
        content_rights_status = ?,
        original_filename = ?,
        academic_level = ?,
        course_subject = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(folderShelf, contentRightsStatus, nextOriginalFilename, academicLevel, courseSubject, doc.id);

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_document_metadata_updated',
      targetType: 'document',
      targetId: doc.doc_uid,
      details: { folderShelf, contentRightsStatus, edition, publicationYear, academicLevel, courseSubject, nextOriginalFilename },
      ipAddress: req.ip,
    });

    res.json({ ok: true, document: db.prepare('SELECT * FROM documents WHERE id = ?').get(doc.id) });
  });

  app.post('/api/admin/vault/documents/:productId/replace-pdf', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const pdfBase64 = String(req.body?.pdfBase64 || '').trim();
    const originalFilename = String(req.body?.originalFilename || '').trim() || `document-${productId}.pdf`;
    if (!pdfBase64) {
      res.status(400).json({ error: 'Provide a replacement PDF file.' });
      return;
    }
    const cleaned = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
    const buf = Buffer.from(cleaned, 'base64');
    const result = await storeUpdatedDocumentPdf({
      productId,
      pdfBuffer: buf,
      originalFilename,
      actor: 'admin',
      changeNote: String(req.body?.changeNote || 'Replaced PDF via Central Library Manager'),
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'PDF replacement failed.' });
      return;
    }

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_document_pdf_replaced',
      targetType: 'product',
      targetId: productId,
      details: { originalFilename, sizeBytes: result.sizeBytes, sha256: result.sha256 },
      ipAddress: req.ip,
    });

    res.json({ ...result, ok: true });
  });

  app.post('/api/admin/vault/documents/:productId/archive', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const archived = req.body?.archived !== false ? 1 : 0;
    const p = db.prepare('SELECT id, title FROM products WHERE id = ?').get(productId) as any;
    if (!p) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }
    db.prepare("UPDATE products SET is_archived = ?, updated_at = datetime('now') WHERE id = ?").run(archived, productId);
    db.prepare("UPDATE documents SET is_archived = ?, updated_at = datetime('now') WHERE product_id = ?").run(archived, productId);

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: archived ? 'vault_document_archived' : 'vault_document_restored',
      targetType: 'product',
      targetId: productId,
      details: { title: p.title, filesPreserved: true },
      ipAddress: req.ip,
    });
    res.json({ ok: true, archived: Boolean(archived) });
  });

  // Removing or replacing a cover NEVER deletes or modifies the PDF document
  app.post('/api/admin/products/:id/remove-cover', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const p = db.prepare('SELECT id, category_slug FROM products WHERE id = ?').get(id) as any;
    if (!p) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }
    const cat = db.prepare('SELECT cover_image FROM categories WHERE slug = ?').get(p.category_slug) as { cover_image: string } | undefined;
    db.prepare("UPDATE products SET cover_image = ?, updated_at = datetime('now') WHERE id = ?").run(
      cat?.cover_image || '/src/assets/images/cover_business_growth_1796315020818.jpg',
      id
    );
    db.prepare("UPDATE documents SET cover_relative_path = '', updated_at = datetime('now') WHERE product_id = ?").run(id);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'cover_reset_non_destructive',
      targetType: 'product',
      targetId: id,
      details: { pdfUntouched: true },
      ipAddress: req.ip,
    });
    res.json({ ok: true, pdfUntouched: true });
  });

  app.delete('/api/admin/vault/documents/:productId/permanent', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const confirmDelete = Boolean(req.body?.confirmPermanentDelete);
    const deleteDiskFiles = Boolean(req.body?.deleteDiskFiles);
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!p) {
      res.status(404).json({ error: 'Book not found.' });
      return;
    }
    if (!confirmDelete) {
      res.status(400).json({ error: 'Explicit permanent deletion confirmation is required. Consider archiving or exporting a backup first.' });
      return;
    }

    const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
    if (deleteDiskFiles) {
      if (doc?.vault_relative_path) {
        try {
          const absVault = path.resolve(SKILLVAULT_ROOT, doc.vault_relative_path);
          if (absVault.startsWith(SKILLVAULT_ROOT + path.sep) && fs.existsSync(absVault)) {
            fs.unlinkSync(absVault);
          }
        } catch {
          // ignore
        }
      }
      if (p.pdf_filename) {
        try {
          const absLegacy = resolveConfinedPath(PDF_STORAGE_DIR, p.pdf_filename);
          if (fs.existsSync(absLegacy)) fs.unlinkSync(absLegacy);
        } catch {
          // ignore
        }
      }
      if (p.digital_filename) {
        try {
          const absDigital = resolveConfinedPath(DIGITAL_STORAGE_DIR, p.digital_filename);
          if (fs.existsSync(absDigital)) fs.unlinkSync(absDigital);
        } catch {
          // ignore
        }
      }
    }

    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_document_permanently_deleted',
      targetType: 'product',
      targetId: productId,
      details: { title: p.title, deleteDiskFiles },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // EXPORT COMPLETE LIBRARY (ZIP), BACKUPS & RESTORE
  // =========================================================================
  app.post('/api/admin/vault/export', requireAdmin, simpleRateLimit(10, 60_000), async (req: AuthenticatedRequest, res) => {
    const scope = ['complete_library', 'single_document', 'category', 'selected_documents'].includes(req.body?.scope)
      ? req.body.scope
      : 'complete_library';
    const productId = req.body?.productId ? Number(req.body.productId) : undefined;
    const selectedProductIds = Array.isArray(req.body?.selectedProductIds)
      ? req.body.selectedProductIds.map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x > 0)
      : undefined;
    const categorySlug = req.body?.categorySlug ? String(req.body.categorySlug) : undefined;
    const includeUnpublished = req.body?.includeUnpublished !== false;
    const maxVolumeBytes = req.body?.maxVolumeBytes ? Number(req.body.maxVolumeBytes) : undefined;
    const simulateFailure = Boolean(req.body?.simulateFailure);
    const wait = req.body?.wait === true;

    const { job, completionPromise } = createAndStartExportJob({
      scope,
      productId,
      selectedProductIds,
      categorySlug,
      includeUnpublished,
      maxVolumeBytes,
      simulateFailure,
      createdBy: 'admin',
    });

    if (wait || scope === 'single_document' || simulateFailure) {
      const done = await completionPromise;
      res.status(done.status === 'failed' ? 500 : 200).json({
        job: {
          ...done,
          volumes: (() => {
            try {
              return JSON.parse(done.volumes_json || '[]');
            } catch {
              return [];
            }
          })(),
        },
        error: done.error_message || undefined,
      });
      return;
    }

    completionPromise.catch(() => {});
    res.status(202).json({ job });
  });

  app.get('/api/admin/vault/export/:jobUid', requireAdmin, (req, res) => {
    const job = db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(req.params.jobUid) as any;
    if (!job) {
      res.status(404).json({ error: 'Export job not found.' });
      return;
    }
    res.json({
      job: {
        ...job,
        volumes: (() => {
          try {
            return JSON.parse(job.volumes_json || '[]');
          } catch {
            return [];
          }
        })(),
      },
    });
  });

  app.post('/api/admin/vault/export/:jobUid/retry', requireAdmin, async (req, res) => {
    try {
      const job = await retryExportJob(req.params.jobUid);
      res.json({
        job: {
          ...job,
          volumes: (() => {
            try {
              return JSON.parse(job.volumes_json || '[]');
            } catch {
              return [];
            }
          })(),
        },
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Retry failed.' });
    }
  });

  app.get('/api/admin/vault/export/:jobUid/download', requireAdmin, (req, res) => {
    const job = db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(req.params.jobUid) as any;
    if (!job || job.status !== 'completed') {
      res.status(404).json({ error: 'Completed export archive not available.' });
      return;
    }
    const part = Math.max(1, Number(req.query.part || 1));
    let volumes: any[] = [];
    try {
      volumes = JSON.parse(job.volumes_json || '[]');
    } catch {
      volumes = [];
    }
    const vol = volumes.find((v) => Number(v.partNumber) === part) || volumes[0];
    const relPath = vol?.archivePath || job.archive_path;
    if (!relPath) {
      res.status(404).json({ error: 'ZIP file path missing.' });
      return;
    }
    const absZip = path.resolve(SKILLVAULT_ROOT, relPath);
    if (!absZip.startsWith(SKILLVAULT_ROOT + path.sep) || !fs.existsSync(absZip)) {
      res.status(404).json({ error: 'ZIP file not found on server storage.' });
      return;
    }
    const downloadName = path.basename(absZip);
    streamFileWithRange(req, res, absZip, 'application/zip', `attachment; filename="${downloadName}"`);
  });

  // Backups & Restore
  app.post('/api/admin/vault/backups', requireAdmin, async (req, res) => {
    try {
      const targetProviderId = req.body?.targetProviderId ? Number(req.body.targetProviderId) : null;
      const bkp = await createPlatformBackup({
        backupType: 'manual',
        scheduleTier: 'manual',
        targetProviderId,
        createdBy: 'admin',
      });
      res.status(201).json({ backup: bkp });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Backup creation failed.' });
    }
  });

  app.patch('/api/admin/vault/backups/schedule', requireAdmin, (req: AuthenticatedRequest, res) => {
    const tier = ['manual', 'daily', 'weekly', 'monthly'].includes(req.body?.scheduleTier)
      ? req.body.scheduleTier
      : 'weekly';
    setSetting('backup_schedule_tier', tier);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'backup_schedule_updated',
      targetType: 'settings',
      details: { scheduleTier: tier },
      ipAddress: req.ip,
    });
    res.json({ ok: true, scheduleTier: tier });
  });

  app.get('/api/admin/vault/backup-status', requireAdmin, (_req, res) => {
    res.json(getBackupStatusOverview());
  });

  app.post('/api/admin/vault/backups/test-latest', requireAdmin, async (_req, res) => {
    try {
      const report = await runNonDestructiveBackupVerificationTest();
      res.json(report);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Restoration verification failed.' });
    }
  });

  app.post('/api/admin/vault/backups/:backupUid/test-restore', requireAdmin, async (req, res) => {
    try {
      const report = await runNonDestructiveBackupVerificationTest(req.params.backupUid);
      res.json(report);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Restoration verification failed.' });
    }
  });

  app.get('/api/admin/vault/backups/:backupUid/download', requireAdmin, (req, res) => {
    try {
      const { zipPath, cleanupTemp } = resolveReadableBackupZipPath(req.params.backupUid);
      if (cleanupTemp) {
        res.on('close', () => {
          if (fs.existsSync(cleanupTemp)) {
            try {
              fs.unlinkSync(cleanupTemp);
            } catch {
              // ignore cleanup failure
            }
          }
        });
      }
      const cleanName = path.basename(zipPath).replace(/\.zip\.enc$/i, '.zip');
      const downloadName = cleanName.endsWith('.zip') ? cleanName : `${cleanName}.zip`;
      streamFileWithRange(req, res, zipPath, 'application/zip', `attachment; filename="${downloadName}"`);
    } catch (err: any) {
      res.status(404).json({ error: err?.message || 'Backup archive file missing from disk.' });
    }
  });

  app.post('/api/admin/vault/backups/:backupUid/restore', requireAdmin, async (req, res) => {
    try {
      const result = await restoreFromBackupArchive({
        backupUid: req.params.backupUid,
        targetProviderId: req.body?.targetProviderId ? Number(req.body.targetProviderId) : null,
        confirmOverwrite: Boolean(req.body?.confirmOverwrite),
        actor: 'admin',
      });
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Restore failed.' });
    }
  });

  app.post('/api/admin/vault/backups/import-zip', requireAdmin, async (req, res) => {
    const zipBase64 = String(req.body?.zipBase64 || '').trim();
    const targetProviderId = req.body?.targetProviderId ? Number(req.body.targetProviderId) : null;
    if (!zipBase64) {
      res.status(400).json({ error: 'Provide a SkillVault backup or export ZIP file.' });
      return;
    }
    const cleaned = zipBase64.replace(/^data:application\/(?:zip|x-zip-compressed|octet-stream);base64,/, '');
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      res.status(400).json({ error: 'Uploaded file is not a valid ZIP archive.' });
      return;
    }
    const tempZip = path.join(VAULT_BACKUP_ARCHIVES_DIR, `import_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.zip`);
    fs.writeFileSync(tempZip, buf);
    try {
      const result = await restoreFromBackupArchive({
        zipPath: tempZip,
        targetProviderId,
        confirmOverwrite: Boolean(req.body?.confirmOverwrite ?? true),
        actor: 'admin',
      });
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'ZIP import failed.' });
    } finally {
      if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
    }
  });

  // =========================================================================
  // STORAGE PROVIDERS, MIGRATION & PORTABILITY
  // =========================================================================
  app.get('/api/admin/vault/providers', requireAdmin, (_req, res) => {
    const providers = (db.prepare('SELECT * FROM storage_providers ORDER BY id ASC').all() as unknown as StorageProviderRecord[]).map(
      sanitizeProviderForClient
    );
    res.json({ providers });
  });

  app.post('/api/admin/vault/providers', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const providerType = ['secondary_local', 's3_compatible', 'r2_bucket'].includes(req.body?.providerType)
      ? (req.body.providerType as StorageProviderType)
      : 'secondary_local';
    const rootPathOrBucket = String(req.body?.rootPathOrBucket || '').trim();
    const endpointUrl = String(req.body?.endpointUrl || '').trim();
    const region = String(req.body?.region || 'auto').trim();
    const defaultPrefix = providerType === 'r2_bucket' ? 'R2_VAULT' : 'S3_VAULT';
    const envSecretPrefix = String(req.body?.envSecretPrefix || defaultPrefix).trim().replace(/[^A-Za-z0-9_]/g, '').toUpperCase();

    if (name.length < 2 || !rootPathOrBucket) {
      res.status(400).json({ error: 'Provide a provider name and target folder/bucket name.' });
      return;
    }

    try {
      if (providerType === 'secondary_local') {
        resolveSafeLocalProviderRoot(rootPathOrBucket, providerType);
      }
      const tempRecord: StorageProviderRecord = {
        id: 0,
        name,
        provider_type: providerType,
        root_path_or_bucket: rootPathOrBucket,
        endpoint_url: endpointUrl,
        region,
        env_secret_prefix: envSecretPrefix,
        is_active: 1,
        is_default: 0,
        status: 'active',
        last_verified_at: null,
        created_at: new Date().toISOString(),
      };
      const adapter = createStorageAdapter(tempRecord);
      const health = await adapter.healthCheck();

      const ins = db
        .prepare(`
          INSERT INTO storage_providers (
            name, provider_type, root_path_or_bucket, endpoint_url, region, env_secret_prefix,
            is_active, is_default, status, last_verified_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
        `)
        .run(
          name,
          providerType,
          rootPathOrBucket,
          endpointUrl,
          region,
          envSecretPrefix,
          health.ok ? 'active' : 'error',
          health.ok ? new Date().toISOString() : null
        );

      const created = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(Number(ins.lastInsertRowid)) as unknown as StorageProviderRecord;
      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: 'admin',
        action: 'storage_provider_added',
        targetType: 'storage_provider',
        targetId: created.id,
        details: { name, providerType, healthOk: health.ok },
        ipAddress: req.ip,
      });

      res.status(201).json({ provider: sanitizeProviderForClient(created), health });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Unable to configure storage provider.' });
    }
  });

  app.post('/api/admin/vault/providers/:id/test', requireAdmin, async (req, res) => {
    const prov = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(Number(req.params.id)) as StorageProviderRecord | undefined;
    if (!prov) {
      res.status(404).json({ error: 'Storage provider not found.' });
      return;
    }
    try {
      const adapter = createStorageAdapter(prov);
      const health = await adapter.healthCheck();
      db.prepare('UPDATE storage_providers SET status = ?, last_verified_at = CASE WHEN ? = 1 THEN datetime(\'now\') ELSE last_verified_at END WHERE id = ?').run(
        health.ok ? 'active' : 'error',
        health.ok ? 1 : 0,
        prov.id
      );
      res.json({ health });
    } catch (err: any) {
      res.status(400).json({ health: { ok: false, writable: false, message: err?.message || 'Health check failed' } });
    }
  });

  app.post('/api/admin/vault/migrate', requireAdmin, async (req, res) => {
    const sourceProviderId = Number(req.body?.sourceProviderId || 1);
    const targetProviderId = Number(req.body?.targetProviderId);
    if (!Number.isInteger(targetProviderId) || targetProviderId <= 0) {
      res.status(400).json({ error: 'Select a valid target storage provider.' });
      return;
    }
    try {
      const job = await runStorageMigration({ sourceProviderId, targetProviderId, createdBy: 'admin' });
      res.json({
        migration: {
          ...job,
          report: (() => {
            try {
              return JSON.parse(job.report_json || '{}');
            } catch {
              return {};
            }
          })(),
        },
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Storage migration failed.' });
    }
  });

  app.post('/api/admin/vault/providers/:id/cutover', requireAdmin, async (req, res) => {
    try {
      const active = await cutoverActiveStorageProvider(Number(req.params.id), 'admin');
      res.json({ ok: true, provider: sanitizeProviderForClient(active) });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Storage cutover failed.' });
    }
  });

  app.post('/api/admin/vault/providers/:id/deactivate', requireAdmin, (req, res) => {
    try {
      deactivateProviderSafely(Number(req.params.id), 'admin');
      res.json({ ok: true, message: 'Provider deactivated safely; all stored files remain untouched.' });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Could not deactivate provider.' });
    }
  });

  // =========================================================================
  // PDF INTELLIGENCE EXTRACTION, UNIVERSITIES, REPORTS, AI SETTINGS & AUDIT
  // =========================================================================
  app.post('/api/admin/vault/extract/:productId', requireAdmin, async (req, res) => {
    try {
      const result = await extractDocumentIntelligence(Number(req.params.productId));
      res.json({ result });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Text extraction failed.' });
    }
  });

  app.post('/api/admin/vault/extract-batch', requireAdmin, async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.body?.limit || 25)));
    try {
      const summary = await batchExtractPendingDocuments(limit);
      res.json({ ok: true, summary });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Batch extraction failed.' });
    }
  });

  app.post('/api/admin/universities/courses', requireAdmin, (req: AuthenticatedRequest, res) => {
    const action = req.body?.action || 'verify_course';
    if (action === 'verify_course') {
      const courseId = Number(req.body?.courseId);
      const verified = req.body?.verified ? 1 : 0;
      db.prepare('UPDATE courses SET is_official_verified = ? WHERE id = ?').run(verified, courseId);
      db.prepare('UPDATE course_recommendations SET is_official_verified = ? WHERE course_id = ?').run(verified, courseId);
      res.json({ ok: true });
      return;
    }
    if (action === 'create_course') {
      const universityId = req.body?.universityId ? Number(req.body.universityId) : null;
      const code = String(req.body?.code || '').trim().toUpperCase();
      const title = String(req.body?.title || '').trim();
      const faculty = String(req.body?.faculty || 'General Studies').trim();
      const department = String(req.body?.department || 'Interdisciplinary').trim();
      const academicLevel = String(req.body?.academicLevel || '100L / Year 1').trim();
      const semester = String(req.body?.semester || '1st').trim();
      const categorySlug = String(req.body?.categorySlug || 'business-entrepreneurship').trim();
      const isVerified = req.body?.isOfficialVerified ? 1 : 0;
      if (!code || !title) {
        res.status(400).json({ error: 'Course code and title are required.' });
        return;
      }
      const ins = db
        .prepare(`
          INSERT INTO courses (university_id, code, title, faculty, department, academic_level, semester, category_slug, is_official_verified)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(universityId, code, title, faculty, department, academicLevel, semester, categorySlug, isVerified);
      res.status(201).json({ ok: true, courseId: Number(ins.lastInsertRowid) });
      return;
    }
    res.status(400).json({ error: 'Unknown course action.' });
  });

  app.get('/api/admin/reports', requireAdmin, (_req, res) => {
    const reports = db
      .prepare(`
        SELECT cr.*, p.title as product_title, p.slug as product_slug, u.name as reporter_name, u.email as reporter_email
        FROM content_reports cr
        JOIN products p ON p.id = cr.product_id
        LEFT JOIN users u ON u.id = cr.user_id
        ORDER BY cr.created_at DESC
        LIMIT 100
      `)
      .all();
    res.json({ reports });
  });

  app.patch('/api/admin/reports/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const status = ['open', 'reviewing', 'resolved', 'dismissed'].includes(req.body?.status) ? req.body.status : 'resolved';
    const adminNotes = String(req.body?.adminNotes || '').trim();
    db.prepare(`
      UPDATE content_reports SET
        status = ?,
        admin_notes = ?,
        resolved_at = CASE WHEN ? IN ('resolved', 'dismissed') THEN datetime('now') ELSE resolved_at END
      WHERE id = ?
    `).run(status, adminNotes, status, id);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'content_report_updated',
      targetType: 'content_report',
      targetId: id,
      details: { status },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120').all();
    const aiLogs = db
      .prepare(`
        SELECT al.*, p.title as product_title, u.email as user_email
        FROM ai_usage_logs al
        LEFT JOIN products p ON p.id = al.product_id
        LEFT JOIN users u ON u.id = al.user_id
        ORDER BY al.id DESC
        LIMIT 50
      `)
      .all();
    res.json({ logs, aiLogs });
  });

  app.patch('/api/admin/ai-settings', requireAdmin, (req: AuthenticatedRequest, res) => {
    if (req.body?.enabled !== undefined) setSetting('ai_assistant_enabled', req.body.enabled ? '1' : '0');
    if (req.body?.dailyLimit !== undefined) setSetting('ai_assistant_daily_limit', String(Math.max(1, Math.min(500, Number(req.body.dailyLimit)))));
    if (req.body?.requireAccess !== undefined) setSetting('ai_assistant_require_access', req.body.requireAccess ? '1' : '0');
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'ai_settings_updated',
      targetType: 'settings',
      details: req.body || {},
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // MULTI-PDF BATCH UPLOAD, ZIP PDF IMPORT & CLOUDFLARE FREE-TIER QUOTA STATUS
  // =========================================================================
  function ingestPdfBufferIntoCatalogAndVault(params: {
    pdfBuffer: Buffer;
    originalFilename: string;
    title?: string;
    categorySlug?: string;
    academicLevel?: string;
    courseSubject?: string;
    priceNgn?: number;
    autoPublish?: boolean;
    actorUserId?: number | null;
  }): { ok: boolean; productId?: number; docUid?: string; slug?: string; title?: string; error?: string } {
    if (!params.pdfBuffer || params.pdfBuffer.length < 512) {
      return { ok: false, error: 'PDF file is unexpectedly small or empty.' };
    }
    if (params.pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { ok: false, error: 'Invalid PDF header (%PDF- signature missing).' };
    }
    const rawLatin = params.pdfBuffer.toString('latin1');
    const pageMatches = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g);
    const parsedPageCount = pageMatches ? pageMatches.length : 1;

    const cleanBase = path
      .basename(params.originalFilename || 'document.pdf', path.extname(params.originalFilename || '.pdf'))
      .replace(/[^a-zA-Z0-9._ -]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const title = String(params.title || cleanBase || 'Uploaded Study Manual').trim().slice(0, 140);
    const baseSlug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 68) || `doc-${Date.now().toString(36)}`;

    let slug = baseSlug;
    if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
      slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const catSlug = String(params.categorySlug || 'education-learning-study-skills').trim();
    const cat =
      (db.prepare('SELECT * FROM categories WHERE slug = ?').get(catSlug) as any) ||
      (db.prepare('SELECT * FROM categories ORDER BY sort_order ASC LIMIT 1').get() as any);

    const maxGuideRow = db.prepare('SELECT COALESCE(MAX(guide_number), 808) as mx FROM products').get() as { mx: number };
    const nextGuideNum = Number(maxGuideRow.mx) + 1;
    const pdfFilename = `${slug}.pdf`;
    const targetPath = resolveConfinedPath(PDF_STORAGE_DIR, pdfFilename);
    fs.writeFileSync(targetPath, params.pdfBuffer);

    const diskCheck = verifyPdfOnDisk(pdfFilename);
    const sizeBytes = params.pdfBuffer.length;
    const sha256 = crypto.createHash('sha256').update(params.pdfBuffer).digest('hex');
    const pageCount = diskCheck.pageCount || parsedPageCount;
    const verified = diskCheck.verified || (sizeBytes >= 1024 && pageCount >= 1);

    const priceNgn = Math.max(0, Number(params.priceNgn ?? 3500));
    const isFree = priceNgn === 0 ? 1 : 0;
    const pubStatus = params.autoPublish !== false && verified ? 'published' : 'draft';
    const qualityStatus = pubStatus === 'published' ? 'Published' : 'Draft';
    const shelf = mapCategoryToVaultShelf(cat.slug);

    const ins = db
      .prepare(`
        INSERT INTO products (
          guide_number, slug, title, subtitle, tagline, author,
          category_slug, category_name, subcategory, description,
          price_ngn, price_usd, price_gbp, cover_image,
          pdf_filename, pdf_storage_path, pdf_size_bytes, pdf_page_count, pdf_sha256, pdf_verified,
          product_format, digital_reading_enabled, word_count,
          publication_status, generation_status, upload_status, quality_status, download_verified_at, is_free
        ) VALUES (?, ?, ?, ?, ?, 'SkillVault Library Archive', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pdf_guide', 0, 0, ?, 'completed', 'uploaded', ?, datetime('now'), ?)
      `)
      .run(
        nextGuideNum,
        slug,
        title,
        params.courseSubject ? `${params.courseSubject} ${params.academicLevel || ''}`.trim() : 'Uploaded PDF Resource',
        `${cat.name} · PDF Edition`,
        cat.slug,
        cat.name,
        params.courseSubject || 'Uploaded PDF',
        `${title}. Uploaded to the SkillVault Central Document Vault (${pageCount} pages, ${(sizeBytes / 1024).toFixed(1)} KB).`,
        isFree ? 0 : priceNgn,
        isFree ? 0 : Math.max(2, Math.round(priceNgn / 1000)),
        isFree ? 0 : Math.max(2, Math.round(priceNgn / 1250)),
        cat.cover_image,
        pdfFilename,
        `storage/pdfs/${pdfFilename}`,
        sizeBytes,
        pageCount,
        sha256,
        verified ? 1 : 0,
        pubStatus,
        qualityStatus,
        isFree
      );

    const productId = Number(ins.lastInsertRowid);
    const synced = syncProductToVault(productId, {
      changeNote: 'Uploaded via Vault batch/ZIP ingestion',
      actor: 'admin',
      createNewVersion: true,
    });

    if (synced) {
      db.prepare(`
        UPDATE documents
        SET academic_level = ?, course_subject = ?, folder_shelf = ?, original_filename = ?
        WHERE id = ?
      `).run(
        String(params.academicLevel || '').trim(),
        String(params.courseSubject || '').trim(),
        shelf,
        path.basename(params.originalFilename || pdfFilename),
        synced.docId
      );
    }

    return { ok: true, productId, docUid: synced?.docUid, slug, title };
  }

  app.post('/api/admin/vault/upload-batch', requireAdmin, simpleRateLimit(20, 60_000), (req: AuthenticatedRequest, res) => {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Select one or more PDF files to upload.' });
      return;
    }
    if (files.length > 25) {
      res.status(400).json({ error: 'Maximum 25 PDFs per batch request.' });
      return;
    }

    const defaultCategorySlug = String(req.body?.categorySlug || 'education-learning-study-skills');
    const defaultAcademicLevel = String(req.body?.academicLevel || '');
    const defaultCourseSubject = String(req.body?.courseSubject || '');
    const defaultPriceNgn = req.body?.priceNgn !== undefined ? Number(req.body.priceNgn) : 3500;
    const autoPublish = req.body?.autoPublish !== false;

    const results: any[] = [];
    let succeeded = 0;

    for (const item of files) {
      const originalFilename = String(item?.filename || item?.originalFilename || 'document.pdf').trim();
      const rawB64 = String(item?.pdfBase64 || '').trim();
      if (!rawB64) {
        results.push({ filename: originalFilename, ok: false, error: 'Missing file payload.' });
        continue;
      }
      const buf = Buffer.from(rawB64.replace(/^data:application\/pdf;base64,/, ''), 'base64');
      const outcome = ingestPdfBufferIntoCatalogAndVault({
        pdfBuffer: buf,
        originalFilename,
        title: item?.title,
        categorySlug: item?.categorySlug || defaultCategorySlug,
        academicLevel: item?.academicLevel || defaultAcademicLevel,
        courseSubject: item?.courseSubject || defaultCourseSubject,
        priceNgn: item?.priceNgn !== undefined ? Number(item.priceNgn) : defaultPriceNgn,
        autoPublish,
        actorUserId: req.user?.id,
      });
      if (outcome.ok) succeeded++;
      results.push({ filename: originalFilename, ...outcome });
    }

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_batch_pdf_uploaded',
      targetType: 'vault',
      details: { totalSubmitted: files.length, succeeded },
      ipAddress: req.ip,
    });

    res.status(201).json({ ok: true, totalSubmitted: files.length, succeeded, failed: files.length - succeeded, results });
  });

  app.post('/api/admin/vault/import-pdfs-zip', requireAdmin, simpleRateLimit(10, 60_000), async (req: AuthenticatedRequest, res) => {
    const zipBase64 = String(req.body?.zipBase64 || '').trim();
    if (!zipBase64) {
      res.status(400).json({ error: 'Provide a ZIP archive containing PDF documents.' });
      return;
    }
    const buf = Buffer.from(zipBase64.replace(/^data:application\/(?:zip|x-zip-compressed|octet-stream);base64,/, ''), 'base64');
    if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      res.status(400).json({ error: 'Uploaded file is not a valid ZIP archive.' });
      return;
    }

    const defaultCategorySlug = String(req.body?.categorySlug || 'education-learning-study-skills');
    const defaultAcademicLevel = String(req.body?.academicLevel || '');
    const defaultCourseSubject = String(req.body?.courseSubject || '');
    const defaultPriceNgn = req.body?.priceNgn !== undefined ? Number(req.body.priceNgn) : 3500;
    const autoPublish = req.body?.autoPublish !== false;

    const extracted = await new Promise<Array<{ entryName: string; buffer: Buffer }>>((resolve, reject) => {
      yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zipfile) => {
        if (err || !zipfile) {
          reject(err || new Error('Failed to open ZIP buffer'));
          return;
        }
        const collected: Array<{ entryName: string; buffer: Buffer }> = [];
        zipfile.on('entry', (entry) => {
          const name = entry.fileName || '';
          const lower = name.toLowerCase();
          if (
            name.endsWith('/') ||
            name.includes('..') ||
            lower.startsWith('__macosx/') ||
            path.basename(name).startsWith('._') ||
            !lower.endsWith('.pdf') ||
            collected.length >= 40
          ) {
            zipfile.readEntry();
            return;
          }
          zipfile.openReadStream(entry, (sErr, readStream) => {
            if (sErr || !readStream) {
              zipfile.readEntry();
              return;
            }
            const chunks: Buffer[] = [];
            readStream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            readStream.on('end', () => {
              collected.push({ entryName: name, buffer: Buffer.concat(chunks) });
              zipfile.readEntry();
            });
            readStream.on('error', () => zipfile.readEntry());
          });
        });
        zipfile.on('end', () => resolve(collected));
        zipfile.on('error', reject);
        zipfile.readEntry();
      });
    }).catch((e) => {
      res.status(400).json({ error: e?.message || 'Unable to parse ZIP archive.' });
      return null;
    });

    if (!extracted) return;
    if (extracted.length === 0) {
      res.status(400).json({ error: 'No .pdf files were found inside the uploaded ZIP archive.' });
      return;
    }

    const results: any[] = [];
    let succeeded = 0;
    for (const item of extracted) {
      const outcome = ingestPdfBufferIntoCatalogAndVault({
        pdfBuffer: item.buffer,
        originalFilename: path.basename(item.entryName),
        categorySlug: defaultCategorySlug,
        academicLevel: defaultAcademicLevel,
        courseSubject: defaultCourseSubject,
        priceNgn: defaultPriceNgn,
        autoPublish,
        actorUserId: req.user?.id,
      });
      if (outcome.ok) succeeded++;
      results.push({ archiveEntry: item.entryName, ...outcome });
    }

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: 'admin',
      action: 'vault_zip_pdf_imported',
      targetType: 'vault',
      details: { pdfsFound: extracted.length, succeeded },
      ipAddress: req.ip,
    });

    res.status(201).json({ ok: true, pdfsFound: extracted.length, succeeded, failed: extracted.length - succeeded, results });
  });

  app.get('/api/admin/cloudflare/status', requireAdmin, (_req, res) => {
    const stats = getVaultSummaryStats();
    const dbBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const d1LimitBytes = 5 * 1024 * 1024 * 1024; // 5 GB D1 reference ceiling
    const pagesAssetLimitBytes = 25 * 1024 * 1024; // 25 MiB single asset reference

    const largestDocRow = db
      .prepare('SELECT title, pdf_filename, pdf_size_bytes FROM products ORDER BY pdf_size_bytes DESC LIMIT 1')
      .get() as { title: string; pdf_filename: string; pdf_size_bytes: number } | undefined;

    const dbPct = Number(((dbBytes / d1LimitBytes) * 100).toFixed(2));
    const warnings: Array<{ level: 'info' | 'warning'; title: string; message: string }> = [];
    if (dbPct >= 75) {
      warnings.push({
        level: 'warning',
        title: 'Database Approaching 5 GB Quota',
        message: `Database is using ${dbPct}% of the 5 GB reference ceiling.`,
      });
    }

    res.json({
      d1Database: {
        currentBytes: dbBytes,
        freeLimitBytes: d1LimitBytes,
        usagePct: dbPct,
      },
      vaultStorage: {
        currentBytes: stats.totalStorageBytes,
        totalDocuments: stats.totalDocuments,
      },
      pagesLimits: {
        maxSingleStaticAssetBytes: pagesAssetLimitBytes,
        largestPdfBytes: Number(largestDocRow?.pdf_size_bytes || 0),
        largestPdfTitle: largestDocRow?.title || '',
        workerFreeRequestsPerDay: 100000,
      },
      warnings,
    });
  });
}
