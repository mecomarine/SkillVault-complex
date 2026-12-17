import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import type { Express, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { db, recordAuditLog } from '../db.ts';
import { type AuthenticatedRequest, requireAdmin, requireAuth, resolveConfinedPath } from '../security.ts';
import { COVER_STORAGE_DIR, PDF_STORAGE_DIR } from '../storage.ts';
import {
  mapCategoryToVaultShelf,
  resolveProductPdfPath,
  SKILLVAULT_ROOT,
  storeUpdatedDocumentPdf,
  syncProductToVault,
  VAULT_BOOK_COVERS_DIR,
  VAULT_EXPORT_MANIFESTS_DIR,
  VAULT_GENERAL_DOCUMENTS_DIR,
  VAULT_VERSIONS_DIR,
} from './vault-service.ts';
import { streamFileWithRange } from './routes.ts';

function slugifyTitle(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || `book-${Date.now()}`
  );
}

function decodeBase64Payload(raw: string): Buffer {
  const cleaned = String(raw || '').includes(',') ? String(raw).split(',').pop() || '' : String(raw || '');
  return Buffer.from(cleaned.trim(), 'base64');
}

function saveOptionalCoverImage(slug: string, coverBase64?: string): string | null {
  if (!coverBase64 || typeof coverBase64 !== 'string' || !coverBase64.trim()) return null;
  const buf = decodeBase64Payload(coverBase64);
  if (buf.length < 32 || buf.length > 10 * 1024 * 1024) {
    throw new Error('Cover image must be between 32 bytes and 10 MB.');
  }
  let ext = '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ext = '.png';
  else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = '.jpg';
  else if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') ext = '.webp';
  else throw new Error('Cover image must be PNG, JPEG, or WebP.');

  if (!fs.existsSync(COVER_STORAGE_DIR)) fs.mkdirSync(COVER_STORAGE_DIR, { recursive: true });
  if (!fs.existsSync(VAULT_BOOK_COVERS_DIR)) fs.mkdirSync(VAULT_BOOK_COVERS_DIR, { recursive: true });
  const fileName = `${slug}-${Date.now()}${ext}`;
  const legacyPath = resolveConfinedPath(COVER_STORAGE_DIR, fileName);
  const vaultPath = resolveConfinedPath(VAULT_BOOK_COVERS_DIR, fileName);
  fs.writeFileSync(legacyPath, buf);
  fs.writeFileSync(vaultPath, buf);
  return `/api/covers/${fileName}`;
}

function sanitizeDocFilename(raw: string, fallbackExt: string): string {
  const base = path.basename(String(raw || '').trim() || `document.${fallbackExt}`);
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+/, '') || `document.${fallbackExt}`;
  return safe.toLowerCase().endsWith(`.${fallbackExt}`) ? safe : `${safe}.${fallbackExt}`;
}

type ManagedFormat = 'pdf' | 'docx' | 'doc' | 'txt' | 'md' | 'json';

const FORMAT_MIME: Record<ManagedFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

function detectAndValidateFormat(filename: string, requestedFormat: string | undefined, buf: Buffer): {
  format: ManagedFormat;
  mimeType: string;
  canEditInline: boolean;
  textContent: string;
} {
  const ext = path.extname(filename).replace('.', '').toLowerCase();
  const cand = (requestedFormat || ext || '').toLowerCase().trim() as ManagedFormat;
  if (!['pdf', 'docx', 'doc', 'txt', 'md', 'json'].includes(cand)) {
    throw new Error('Unsupported document format. Allowed formats: .pdf, .doc, .docx, .txt, .md, .json');
  }
  if (buf.length === 0) {
    throw new Error('Document payload cannot be empty.');
  }
  if (buf.length > 50 * 1024 * 1024) {
    throw new Error('Document exceeds 50 MB single-file limit.');
  }

  if (cand === 'pdf') {
    if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error('Uploaded PDF failed %PDF- signature validation.');
    }
    return { format: 'pdf', mimeType: FORMAT_MIME.pdf, canEditInline: false, textContent: '' };
  }

  if (cand === 'docx') {
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new Error('Uploaded DOCX failed ZIP/OOXML signature validation.');
    }
    return { format: 'docx', mimeType: FORMAT_MIME.docx, canEditInline: false, textContent: '' };
  }

  if (cand === 'doc') {
    const isOle2 = buf.length >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
    const isRtf = buf.subarray(0, 5).toString('ascii') === '{\\rtf';
    if (!isOle2 && !isRtf) {
      throw new Error('Uploaded DOC failed legacy Word binary/RTF signature validation.');
    }
    return { format: 'doc', mimeType: FORMAT_MIME.doc, canEditInline: false, textContent: '' };
  }

  // Text-based editable formats: txt, md, json
  if (buf.includes(0x00)) {
    throw new Error(`Invalid binary null bytes detected inside .${cand} file.`);
  }
  const textContent = buf.toString('utf8');
  if (cand === 'json') {
    try {
      JSON.parse(textContent);
    } catch (e: any) {
      throw new Error(`Invalid JSON content: ${e?.message || 'parse error'}`);
    }
  }
  return { format: cand, mimeType: FORMAT_MIME[cand], canEditInline: true, textContent };
}

function archiveManagedDocumentVersion(docRow: any, note: string, actor: string): void {
  const activeAbs = path.resolve(SKILLVAULT_ROOT, docRow.storage_rel_path || '');
  if (!activeAbs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) || !fs.existsSync(activeAbs)) {
    return;
  }
  const latestVer = db
    .prepare('SELECT MAX(version_number) as max_v FROM managed_document_versions WHERE managed_document_id = ?')
    .get(docRow.id) as { max_v: number | null };
  const nextVer = Number(latestVer?.max_v || 0) + 1;
  const verDir = resolveConfinedPath(VAULT_VERSIONS_DIR, docRow.doc_uid);
  if (!fs.existsSync(verDir)) fs.mkdirSync(verDir, { recursive: true });
  const archiveFilename = `v${nextVer}_${path.basename(docRow.original_filename || docRow.storage_rel_path)}`;
  const archiveAbs = resolveConfinedPath(verDir, archiveFilename);
  fs.copyFileSync(activeAbs, archiveAbs);
  const relArchive = `VERSIONS/${docRow.doc_uid}/${archiveFilename}`;

  db.prepare(`
    INSERT INTO managed_document_versions (
      managed_document_id, version_number, original_filename, archive_rel_path,
      file_size_bytes, sha256, change_note, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    docRow.id,
    nextVer,
    docRow.original_filename,
    relArchive,
    Number(docRow.file_size_bytes || 0),
    docRow.sha256 || '',
    note,
    actor
  );
}

export function registerPdfAndDocumentLibraryRoutes(app: Express): void {
  // =========================================================================
  // PRIORITY 2: ADMIN PDF LIBRARY MANAGEMENT (/api/admin/pdfs/*)
  // =========================================================================

  app.get('/api/admin/pdfs', requireAdmin, (req, res) => {
    const trash = String(req.query.trash || '0') === '1';
    const category = String(req.query.category || 'all').trim();
    const status = String(req.query.status || 'all').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '40'), 10) || 40));
    const offset = (page - 1) * limit;

    let whereSql = trash
      ? " WHERE COALESCE(p.deleted_at, '') != '' "
      : " WHERE COALESCE(p.deleted_at, '') = '' ";
    const params: any[] = [];

    if (category && category !== 'all') {
      whereSql += ' AND p.category_slug = ?';
      params.push(category);
    }
    if (status === 'published' || status === 'draft') {
      whereSql += ' AND p.publication_status = ?';
      params.push(status);
    } else if (status === 'featured') {
      whereSql += ' AND p.is_featured = 1';
    }
    if (search) {
      whereSql +=
        " AND (LOWER(p.title) LIKE ? OR LOWER(p.author) LIKE ? OR LOWER(p.category_name) LIKE ? OR LOWER(COALESCE(d.doc_uid, '')) LIKE ? OR LOWER(p.pdf_filename) LIKE ?)";
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const totalRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM products p LEFT JOIN documents d ON d.product_id = p.id ${whereSql}`)
      .get(...params) as { cnt: number };
    const total = Number(totalRow?.cnt || 0);

    const rows = db
      .prepare(`
        SELECT
          p.id, p.guide_number, p.slug, p.title, p.subtitle, p.author, p.description,
          p.category_slug, p.category_name, p.cover_image, p.cover_template, p.cover_palette,
          p.pdf_filename, p.pdf_size_bytes, p.pdf_page_count, p.pdf_sha256, p.pdf_verified,
          p.publication_status, p.is_featured, p.is_free, p.price_ngn, p.price_usd, p.price_gbp,
          p.deleted_at, p.deleted_by, p.deleted_reason, p.created_at, p.updated_at,
          COALESCE(d.doc_uid, '') as doc_uid,
          d.id as document_id,
          COALESCE(d.folder_shelf, 'General_Knowledge') as folder_shelf,
          (SELECT COUNT(*) FROM orders o WHERE o.product_id = p.id AND o.payment_status = 'completed') as purchases_count,
          (SELECT COALESCE(SUM(la.download_count), 0) FROM library_access la WHERE la.product_id = p.id) as downloads_count,
          (SELECT COUNT(*) FROM document_versions dv WHERE dv.document_id = d.id) as version_count
        FROM products p
        LEFT JOIN documents d ON d.product_id = p.id
        ${whereSql}
        ORDER BY p.is_featured DESC, p.updated_at DESC, p.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset) as any[];

    const trashCount = Number(
      (db.prepare("SELECT COUNT(*) as cnt FROM products WHERE COALESCE(deleted_at, '') != ''").get() as { cnt: number })?.cnt || 0
    );

    res.json({
      items: rows,
      total,
      trashCount,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  });

  app.post('/api/admin/pdfs', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      const subtitle = String(req.body?.subtitle || '').trim();
      const author = String(req.body?.author || 'SkillVault Editorial Team').trim();
      const categorySlug = String(req.body?.categorySlug || 'business-entrepreneurship').trim();
      const description = String(req.body?.description || title).trim();
      const publicationStatus = req.body?.publicationStatus === 'draft' ? 'draft' : 'published';
      const isFeatured = req.body?.isFeatured ? 1 : 0;
      const isFree = req.body?.isFree ? 1 : 0;
      const priceNgn = isFree ? 0 : Math.max(0, Number(req.body?.priceNgn ?? 5000));
      const priceUsd = isFree ? 0 : Math.max(0, Number(req.body?.priceUsd ?? 5));
      const priceGbp = isFree ? 0 : Math.max(0, Number(req.body?.priceGbp ?? 4));
      const pdfBase64 = String(req.body?.pdfBase64 || '').trim();
      const pdfFilename = String(req.body?.pdfFilename || '').trim();
      const coverBase64 = req.body?.coverBase64 ? String(req.body.coverBase64) : undefined;

      if (!title) {
        res.status(400).json({ error: 'PDF book title is required.' });
        return;
      }
      if (!pdfBase64) {
        res.status(400).json({ error: 'A valid PDF file upload is required.' });
        return;
      }

      const pdfBuffer = decodeBase64Payload(pdfBase64);
      if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded file failed %PDF- signature validation.' });
        return;
      }
      if (pdfBuffer.length > 50 * 1024 * 1024) {
        res.status(400).json({ error: 'PDF exceeds 50 MB upload limit.' });
        return;
      }

      const cat = db.prepare('SELECT slug, name, cover_image FROM categories WHERE slug = ?').get(categorySlug) as
        | { slug: string; name: string; cover_image: string }
        | undefined;
      if (!cat) {
        res.status(400).json({ error: 'Invalid category selected.' });
        return;
      }

      let slug = slugifyTitle(title);
      if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
        slug = `${slug}-${Date.now().toString().slice(-5)}`;
      }
      const maxGuide = db.prepare('SELECT MAX(guide_number) as mx FROM products').get() as { mx: number | null };
      const guideNum = Number(maxGuide?.mx || 0) + 1;

      const uploadedCover = saveOptionalCoverImage(slug, coverBase64);
      const coverImage = uploadedCover || cat.cover_image;

      const insertRes = db.prepare(`
        INSERT INTO products (
          guide_number, slug, title, subtitle, tagline, author,
          category_slug, category_name, subcategory, description,
          sample_preview_text, price_ngn, price_usd, price_gbp, currency,
          cover_image, product_format, publication_status, generation_status, upload_status,
          is_featured, is_free, quality_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NGN', ?, 'pdf_guide', ?, 'completed', 'uploaded', ?, ?, 'Verified')
      `).run(
        guideNum,
        slug,
        title,
        subtitle,
        subtitle || title,
        author,
        cat.slug,
        cat.name,
        cat.name,
        description,
        `${title}\n\n${description}`,
        priceNgn,
        priceUsd,
        priceGbp,
        coverImage,
        publicationStatus,
        isFeatured,
        isFree
      );
      const productId = Number(insertRes.lastInsertRowid);

      const storeRes = await storeUpdatedDocumentPdf({
        productId,
        pdfBuffer,
        originalFilename: pdfFilename || `${slug}.pdf`,
        actor: req.user?.email || 'admin',
        changeNote: 'Initial PDF upload via Admin PDF Library Management',
      });
      if (!storeRes.ok) {
        db.prepare('DELETE FROM products WHERE id = ?').run(productId);
        res.status(400).json({ error: storeRes.error || 'Failed to store PDF file.' });
        return;
      }

      const created = db
        .prepare('SELECT p.*, d.doc_uid FROM products p LEFT JOIN documents d ON d.product_id = p.id WHERE p.id = ?')
        .get(productId);

      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_pdf_created',
        targetType: 'product',
        targetId: String(productId),
        details: { title, slug, sizeBytes: storeRes.sizeBytes, categorySlug: cat.slug },
        ipAddress: req.ip,
      });

      res.status(201).json({ item: created });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to upload PDF book.' });
    }
  });

  app.patch('/api/admin/pdfs/:productId', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const productId = Number(req.params.productId);
      const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
      if (!existing) {
        res.status(404).json({ error: 'PDF record not found.' });
        return;
      }

      const b = req.body || {};
      const title = b.title !== undefined ? String(b.title).trim() : existing.title;
      const subtitle = b.subtitle !== undefined ? String(b.subtitle).trim() : existing.subtitle;
      const author = b.author !== undefined ? String(b.author).trim() : existing.author;
      const description = b.description !== undefined ? String(b.description).trim() : existing.description;
      const publicationStatus =
        b.publicationStatus === 'draft' || b.publicationStatus === 'published'
          ? b.publicationStatus
          : existing.publication_status;
      const isFeatured = b.isFeatured !== undefined ? (b.isFeatured ? 1 : 0) : existing.is_featured;
      const isFree = b.isFree !== undefined ? (b.isFree ? 1 : 0) : existing.is_free;
      const priceNgn = isFree ? 0 : b.priceNgn !== undefined ? Math.max(0, Number(b.priceNgn)) : existing.price_ngn;
      const priceUsd = isFree ? 0 : b.priceUsd !== undefined ? Math.max(0, Number(b.priceUsd)) : existing.price_usd;
      const priceGbp = isFree ? 0 : b.priceGbp !== undefined ? Math.max(0, Number(b.priceGbp)) : existing.price_gbp;

      let categorySlug = existing.category_slug;
      let categoryName = existing.category_name;
      if (b.categorySlug && String(b.categorySlug) !== existing.category_slug) {
        const cat = db
          .prepare('SELECT slug, name FROM categories WHERE slug = ?')
          .get(String(b.categorySlug).trim()) as { slug: string; name: string } | undefined;
        if (!cat) {
          res.status(400).json({ error: 'Invalid category.' });
          return;
        }
        categorySlug = cat.slug;
        categoryName = cat.name;
      }

      let coverImage = existing.cover_image;
      if (b.coverBase64) {
        const savedCover = saveOptionalCoverImage(existing.slug, String(b.coverBase64));
        if (savedCover) coverImage = savedCover;
      }

      db.prepare(`
        UPDATE products SET
          title = ?, subtitle = ?, author = ?, description = ?,
          category_slug = ?, category_name = ?, cover_image = ?,
          publication_status = ?, is_featured = ?, is_free = ?,
          price_ngn = ?, price_usd = ?, price_gbp = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        title,
        subtitle,
        author,
        description,
        categorySlug,
        categoryName,
        coverImage,
        publicationStatus,
        isFeatured,
        isFree,
        priceNgn,
        priceUsd,
        priceGbp,
        productId
      );

      db.prepare('UPDATE documents SET folder_shelf = ?, extracted_title = ?, extracted_author = ?, updated_at = datetime(\'now\') WHERE product_id = ?').run(
        mapCategoryToVaultShelf(categorySlug),
        title,
        author,
        productId
      );

      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_pdf_metadata_updated',
        targetType: 'product',
        targetId: String(productId),
        details: { title, categorySlug, publicationStatus, priceNgn },
        ipAddress: req.ip,
      });

      const updated = db
        .prepare('SELECT p.*, d.doc_uid FROM products p LEFT JOIN documents d ON d.product_id = p.id WHERE p.id = ?')
        .get(productId);
      res.json({ item: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update PDF metadata.' });
    }
  });

  app.post('/api/admin/pdfs/:productId/replace', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const productId = Number(req.params.productId);
      const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
      if (!existing) {
        res.status(404).json({ error: 'PDF product not found.' });
        return;
      }
      const pdfBase64 = String(req.body?.pdfBase64 || '').trim();
      if (!pdfBase64) {
        res.status(400).json({ error: 'Replacement PDF payload is required.' });
        return;
      }
      const pdfBuffer = decodeBase64Payload(pdfBase64);
      const result = await storeUpdatedDocumentPdf({
        productId,
        pdfBuffer,
        originalFilename: String(req.body?.pdfFilename || existing.pdf_filename || `${existing.slug}.pdf`),
        actor: req.user?.email || 'admin',
        changeNote: String(req.body?.changeNote || 'Replaced active PDF (previous version archived)').trim(),
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error || 'Replacement PDF failed validation.' });
        return;
      }

      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_pdf_replaced',
        targetType: 'product',
        targetId: String(productId),
        details: { sha256: result.sha256, sizeBytes: result.sizeBytes },
        ipAddress: req.ip,
      });

      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to replace PDF file.' });
    }
  });

  app.get('/api/admin/pdfs/:productId/versions', requireAdmin, (req, res) => {
    const productId = Number(req.params.productId);
    const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
    if (!doc) {
      res.json({ versions: [] });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version_number DESC')
      .all(doc.id) as any[];
    const versions = rows.map((v) => {
      const abs = v.vault_relative_path ? path.resolve(SKILLVAULT_ROOT, v.vault_relative_path) : '';
      const hasArchiveFile = Boolean(abs && abs.startsWith(SKILLVAULT_ROOT + path.sep) && fs.existsSync(abs));
      return { ...v, has_archive_file: hasArchiveFile };
    });
    res.json({ doc_uid: doc.doc_uid, versions });
  });

  app.get('/api/admin/pdfs/:productId/versions/:versionId/download', requireAdmin, (req, res) => {
    const productId = Number(req.params.productId);
    const versionId = Number(req.params.versionId);
    const row = db
      .prepare(`
        SELECT dv.* FROM document_versions dv
        INNER JOIN documents d ON d.id = dv.document_id
        WHERE d.product_id = ? AND dv.id = ?
      `)
      .get(productId, versionId) as any;
    if (!row || !row.vault_relative_path) {
      res.status(404).json({ error: 'Archived version not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, row.vault_relative_path);
    if (!abs.startsWith(SKILLVAULT_ROOT + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Archived version file missing on disk.' });
      return;
    }
    const dlName = path.basename(row.original_filename || abs);
    streamFileWithRange(req, res, abs, 'application/pdf', `attachment; filename="v${row.version_number}_${dlName}"`);
  });

  app.post('/api/admin/pdfs/:productId/versions/:versionId/restore', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const versionId = Number(req.params.versionId);
    const row = db
      .prepare(`
        SELECT dv.* FROM document_versions dv
        INNER JOIN documents d ON d.id = dv.document_id
        WHERE d.product_id = ? AND dv.id = ?
      `)
      .get(productId, versionId) as any;
    if (!row || !row.vault_relative_path) {
      res.status(404).json({ error: 'Archived version not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, row.vault_relative_path);
    if (!abs.startsWith(SKILLVAULT_ROOT + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Archived PDF file is not available on disk to restore.' });
      return;
    }
    const buf = fs.readFileSync(abs);
    const out = await storeUpdatedDocumentPdf({
      productId,
      pdfBuffer: buf,
      originalFilename: row.original_filename || path.basename(abs),
      actor: req.user?.email || 'admin',
      changeNote: `Rolled back to Version ${row.version_number}`,
    });
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Version rollback failed.' });
      return;
    }
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_pdf_version_restored',
      targetType: 'product',
      targetId: String(productId),
      details: { restoredVersion: row.version_number },
      ipAddress: req.ip,
    });
    res.json({ ...out, restoredVersion: row.version_number });
  });

  app.get('/api/admin/pdfs/:productId/preview', requireAdmin, (req, res) => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.productId)) as any;
    if (!product) {
      res.status(404).json({ error: 'PDF product not found.' });
      return;
    }
    const abs = resolveProductPdfPath(product);
    if (!abs || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'PDF file not found on disk.' });
      return;
    }
    const fname = path.basename(product.pdf_filename || abs);
    streamFileWithRange(req, res, abs, 'application/pdf', `inline; filename="${fname}"`);
  });

  app.get('/api/admin/pdfs/:productId/download', requireAdmin, (req, res) => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.productId)) as any;
    if (!product) {
      res.status(404).json({ error: 'PDF product not found.' });
      return;
    }
    const abs = resolveProductPdfPath(product);
    if (!abs || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'PDF file not found on disk.' });
      return;
    }
    const fname = path.basename(product.pdf_filename || abs);
    streamFileWithRange(req, res, abs, 'application/pdf', `attachment; filename="${fname}"`);
  });

  app.post('/api/admin/pdfs/:productId/soft-delete', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const existing = db.prepare('SELECT id, title FROM products WHERE id = ?').get(productId) as any;
    if (!existing) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }
    const reason = String(req.body?.reason || 'Moved to Recycle Bin by Admin').trim();
    const actor = req.user?.email || 'admin';
    db.prepare("UPDATE products SET deleted_at = datetime('now'), deleted_by = ?, deleted_reason = ?, updated_at = datetime('now') WHERE id = ?").run(
      actor,
      reason,
      productId
    );
    db.prepare("UPDATE documents SET deleted_at = datetime('now'), deleted_by = ?, deleted_reason = ?, updated_at = datetime('now') WHERE product_id = ?").run(
      actor,
      reason,
      productId
    );
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_pdf_soft_deleted',
      targetType: 'product',
      targetId: String(productId),
      details: { title: existing.title, reason },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/pdfs/:productId/restore', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const existing = db.prepare('SELECT id, title FROM products WHERE id = ?').get(productId) as any;
    if (!existing) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }
    db.prepare("UPDATE products SET deleted_at = NULL, deleted_by = '', deleted_reason = '', updated_at = datetime('now') WHERE id = ?").run(
      productId
    );
    db.prepare("UPDATE documents SET deleted_at = NULL, deleted_by = '', deleted_reason = '', updated_at = datetime('now') WHERE product_id = ?").run(
      productId
    );
    syncProductToVault(productId);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_pdf_restored',
      targetType: 'product',
      targetId: String(productId),
      details: { title: existing.title },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.delete('/api/admin/pdfs/:productId/permanent', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!existing) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }
    if (!existing.deleted_at && String(req.query.confirm || '') !== '1') {
      res.status(400).json({ error: 'Move the PDF to Recycle Bin first or confirm permanent deletion.' });
      return;
    }

    const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
    const filesToUnlink: string[] = [];
    if (existing.pdf_filename) {
      const legacy = path.resolve(PDF_STORAGE_DIR, path.basename(existing.pdf_filename));
      if (legacy.startsWith(PDF_STORAGE_DIR + path.sep)) filesToUnlink.push(legacy);
    }
    if (doc?.vault_relative_path) {
      const vaultFile = path.resolve(SKILLVAULT_ROOT, doc.vault_relative_path);
      if (vaultFile.startsWith(SKILLVAULT_ROOT + path.sep)) filesToUnlink.push(vaultFile);
    }
    if (doc?.doc_uid) {
      const verDir = path.resolve(VAULT_VERSIONS_DIR, path.basename(doc.doc_uid));
      if (verDir.startsWith(VAULT_VERSIONS_DIR + path.sep) && fs.existsSync(verDir)) {
        fs.rmSync(verDir, { recursive: true, force: true });
      }
    }
    for (const fp of filesToUnlink) {
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore
        }
      }
    }

    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_pdf_permanently_deleted',
      targetType: 'product',
      targetId: String(productId),
      details: { title: existing.title, docUid: doc?.doc_uid || '' },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/pdfs/bulk', requireAdmin, (req: AuthenticatedRequest, res) => {
    const action = String(req.body?.action || '').trim();
    const ids = Array.isArray(req.body?.productIds)
      ? req.body.productIds.map((x: any) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Select at least one PDF item.' });
      return;
    }
    if (!['publish', 'unpublish', 'soft_delete', 'restore', 'feature', 'unfeature'].includes(action)) {
      res.status(400).json({ error: 'Unsupported bulk action.' });
      return;
    }

    const placeholders = ids.map(() => '?').join(',');
    const actor = req.user?.email || 'admin';
    if (action === 'publish') {
      db.prepare(`UPDATE products SET publication_status = 'published', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...ids);
    } else if (action === 'unpublish') {
      db.prepare(`UPDATE products SET publication_status = 'draft', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...ids);
    } else if (action === 'feature') {
      db.prepare(`UPDATE products SET is_featured = 1, updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...ids);
    } else if (action === 'unfeature') {
      db.prepare(`UPDATE products SET is_featured = 0, updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...ids);
    } else if (action === 'soft_delete') {
      db.prepare(`UPDATE products SET deleted_at = datetime('now'), deleted_by = ?, deleted_reason = 'Bulk soft delete', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(actor, ...ids);
      db.prepare(`UPDATE documents SET deleted_at = datetime('now'), deleted_by = ?, deleted_reason = 'Bulk soft delete', updated_at = datetime('now') WHERE product_id IN (${placeholders})`).run(actor, ...ids);
    } else if (action === 'restore') {
      db.prepare(`UPDATE products SET deleted_at = NULL, deleted_by = '', deleted_reason = '', updated_at = datetime('now') WHERE id IN (${placeholders})`).run(...ids);
      db.prepare(`UPDATE documents SET deleted_at = NULL, deleted_by = '', deleted_reason = '', updated_at = datetime('now') WHERE product_id IN (${placeholders})`).run(...ids);
    }

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: `admin_pdf_bulk_${action}`,
      targetType: 'products',
      targetId: `${ids.length}_items`,
      details: { count: ids.length, action },
      ipAddress: req.ip,
    });
    res.json({ ok: true, affected: ids.length });
  });

  // =========================================================================
  // PRIORITY 3: ADMIN DOCUMENT LIBRARY MANAGEMENT (/api/admin/documents/*)
  // =========================================================================

  app.get('/api/admin/documents', requireAdmin, (req, res) => {
    const trash = String(req.query.trash || '0') === '1';
    const format = String(req.query.format || 'all').trim().toLowerCase();
    const category = String(req.query.category || 'all').trim();
    const status = String(req.query.status || 'all').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '40'), 10) || 40));
    const offset = (page - 1) * limit;

    let whereSql = trash ? ' WHERE is_deleted = 1 ' : ' WHERE is_deleted = 0 ';
    const params: any[] = [];
    if (format && format !== 'all') {
      whereSql += ' AND file_format = ?';
      params.push(format);
    }
    if (category && category !== 'all') {
      whereSql += ' AND category_slug = ?';
      params.push(category);
    }
    if (status === 'published' || status === 'draft') {
      whereSql += ' AND publication_status = ?';
      params.push(status);
    }
    if (search) {
      whereSql += ' AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(original_filename) LIKE ? OR LOWER(doc_uid) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const total = Number(
      (db.prepare(`SELECT COUNT(*) as cnt FROM managed_documents ${whereSql}`).get(...params) as { cnt: number })?.cnt || 0
    );
    const items = db
      .prepare(`
        SELECT m.*, (SELECT COUNT(*) FROM managed_document_versions v WHERE v.managed_document_id = m.id) as version_count
        FROM managed_documents m
        ${whereSql}
        ORDER BY m.updated_at DESC, m.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const trashCount = Number(
      (db.prepare('SELECT COUNT(*) as cnt FROM managed_documents WHERE is_deleted = 1').get() as { cnt: number })?.cnt || 0
    );

    res.json({
      items,
      total,
      trashCount,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  });

  app.post('/api/admin/documents', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      if (!fs.existsSync(VAULT_GENERAL_DOCUMENTS_DIR)) {
        fs.mkdirSync(VAULT_GENERAL_DOCUMENTS_DIR, { recursive: true });
      }
      const title = String(req.body?.title || '').trim();
      const description = String(req.body?.description || '').trim();
      const categorySlug = String(req.body?.categorySlug || 'general-documents').trim();
      const publicationStatus = req.body?.publicationStatus === 'draft' ? 'draft' : 'published';
      const requestedFormat = req.body?.fileFormat ? String(req.body.fileFormat).toLowerCase().trim() : undefined;
      const fileBase64 = req.body?.fileBase64 ? String(req.body.fileBase64).trim() : '';
      const textContentRaw = req.body?.textContent !== undefined ? String(req.body.textContent) : '';

      if (!title) {
        res.status(400).json({ error: 'Document title is required.' });
        return;
      }

      let rawBuf: Buffer;
      let rawName = String(req.body?.filename || '').trim();
      if (fileBase64) {
        rawBuf = decodeBase64Payload(fileBase64);
        if (!rawName) {
          rawName = `${slugifyTitle(title)}.${requestedFormat || 'txt'}`;
        }
      } else {
        const fmt = (requestedFormat || 'md') as ManagedFormat;
        if (!['txt', 'md', 'json'].includes(fmt)) {
          res.status(400).json({ error: 'Inline creation is only supported for .txt, .md, and .json documents. Upload a file for .pdf or .docx.' });
          return;
        }
        rawBuf = Buffer.from(textContentRaw || (fmt === 'json' ? '{}' : `# ${title}\n`), 'utf8');
        if (!rawName) rawName = `${slugifyTitle(title)}.${fmt}`;
      }

      const detected = detectAndValidateFormat(rawName, requestedFormat, rawBuf);
      const originalFilename = sanitizeDocFilename(rawName, detected.format);
      const docUid = `SVGDOC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const diskFilename = `${docUid}_${originalFilename}`;
      const absTarget = resolveConfinedPath(VAULT_GENERAL_DOCUMENTS_DIR, diskFilename);
      fs.writeFileSync(absTarget, rawBuf);

      const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
      const storageRelPath = `GENERAL_DOCUMENTS/${diskFilename}`;

      const info = db.prepare(`
        INSERT INTO managed_documents (
          doc_uid, title, description, category_slug, file_format, mime_type,
          original_filename, storage_rel_path, editable_text_content, can_edit_inline,
          file_size_bytes, sha256, publication_status, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        docUid,
        title,
        description,
        categorySlug,
        detected.format,
        detected.mimeType,
        originalFilename,
        storageRelPath,
        detected.textContent,
        detected.canEditInline ? 1 : 0,
        rawBuf.length,
        sha256,
        publicationStatus,
        req.user?.id || null
      );
      const docId = Number(info.lastInsertRowid);

      const created = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(docId);
      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_managed_document_created',
        targetType: 'managed_document',
        targetId: docUid,
        details: { title, format: detected.format, sizeBytes: rawBuf.length },
        ipAddress: req.ip,
      });

      res.status(201).json({ item: created });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to create or upload document.' });
    }
  });

  app.get('/api/admin/documents/export/:filename', requireAdmin, (req, res) => {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!safeName || !safeName.endsWith('.zip')) {
      res.status(400).json({ error: 'Invalid export filename.' });
      return;
    }
    const abs = path.resolve(VAULT_EXPORT_MANIFESTS_DIR, safeName);
    if (!abs.startsWith(VAULT_EXPORT_MANIFESTS_DIR + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Document export archive not found.' });
      return;
    }
    streamFileWithRange(req, res, abs, 'application/zip', `attachment; filename="${safeName}"`);
  });

  app.post('/api/admin/documents/export', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (!fs.existsSync(VAULT_EXPORT_MANIFESTS_DIR)) {
        fs.mkdirSync(VAULT_EXPORT_MANIFESTS_DIR, { recursive: true });
      }
      const docs = db.prepare('SELECT * FROM managed_documents WHERE is_deleted = 0 ORDER BY id ASC').all() as any[];
      const filename = `SKILLVAULT_DOCUMENTS_${Date.now()}.zip`;
      const absZip = resolveConfinedPath(VAULT_EXPORT_MANIFESTS_DIR, filename);

      await new Promise<void>((resolve, reject) => {
        const out = fs.createWriteStream(absZip);
        const archive = new ZipArchive({ zlib: { level: 6 } });
        out.on('close', () => resolve());
        out.on('error', reject);
        archive.on('error', reject);
        archive.pipe(out);

        const manifestRows: any[] = [];
        for (const d of docs) {
          const absFile = path.resolve(SKILLVAULT_ROOT, d.storage_rel_path || '');
          const exists = absFile.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) && fs.existsSync(absFile);
          if (exists) {
            archive.file(absFile, { name: d.storage_rel_path });
          }
          manifestRows.push({
            doc_uid: d.doc_uid,
            title: d.title,
            description: d.description,
            category_slug: d.category_slug,
            file_format: d.file_format,
            original_filename: d.original_filename,
            storage_rel_path: d.storage_rel_path,
            file_size_bytes: d.file_size_bytes,
            sha256: d.sha256,
            publication_status: d.publication_status,
            present_in_zip: exists,
            updated_at: d.updated_at,
          });
        }

        archive.append(
          JSON.stringify({ exportedAt: new Date().toISOString(), totalDocuments: manifestRows.length, documents: manifestRows }, null, 2),
          { name: 'MANIFEST/managed_documents.json' }
        );
        archive.finalize().catch(reject);
      });

      const stat = fs.statSync(absZip);
      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_managed_documents_exported',
        targetType: 'managed_document',
        targetId: filename,
        details: { count: docs.length, sizeBytes: stat.size },
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        filename,
        count: docs.length,
        sizeBytes: stat.size,
        downloadUrl: `/api/admin/documents/export/${encodeURIComponent(filename)}`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Document library export failed.' });
    }
  });

  app.get('/api/admin/documents/:id', requireAdmin, (req, res) => {
    const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(Number(req.params.id)) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const versions = db
      .prepare('SELECT * FROM managed_document_versions WHERE managed_document_id = ? ORDER BY version_number DESC')
      .all(doc.id);
    res.json({ item: doc, versions });
  });

  app.get('/api/admin/documents/:id/preview', requireAdmin, (req, res) => {
    const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(Number(req.params.id)) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
    if (!abs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Document file missing from disk.' });
      return;
    }

    if (req.query.raw === '1' || doc.file_format === 'pdf') {
      streamFileWithRange(req, res, abs, doc.mime_type || 'application/octet-stream', `inline; filename="${doc.original_filename}"`);
      return;
    }

    if (doc.can_edit_inline === 1) {
      const text = fs.readFileSync(abs, 'utf8');
      res.json({
        id: doc.id,
        doc_uid: doc.doc_uid,
        title: doc.title,
        file_format: doc.file_format,
        can_edit_inline: true,
        textContent: text,
      });
      return;
    }

    res.json({
      id: doc.id,
      doc_uid: doc.doc_uid,
      title: doc.title,
      file_format: doc.file_format,
      original_filename: doc.original_filename,
      file_size_bytes: doc.file_size_bytes,
      can_edit_inline: false,
      note: 'Binary DOCX files are available for direct download, metadata updates, and full file replacement.',
    });
  });

  app.get('/api/admin/documents/:id/download', requireAdmin, (req, res) => {
    const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(Number(req.params.id)) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
    if (!abs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Document file missing from disk.' });
      return;
    }
    streamFileWithRange(req, res, abs, doc.mime_type || 'application/octet-stream', `attachment; filename="${doc.original_filename}"`);
  });

  app.patch('/api/admin/documents/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(id) as any;
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      const b = req.body || {};
      const title = b.title !== undefined ? String(b.title).trim() : doc.title;
      const description = b.description !== undefined ? String(b.description).trim() : doc.description;
      const categorySlug = b.categorySlug !== undefined ? String(b.categorySlug).trim() : doc.category_slug;
      const publicationStatus =
        b.publicationStatus === 'draft' || b.publicationStatus === 'published'
          ? b.publicationStatus
          : doc.publication_status;

      let editableText = doc.editable_text_content;
      let fileSizeBytes = Number(doc.file_size_bytes || 0);
      let sha256 = doc.sha256;

      if (b.textContent !== undefined) {
        if (doc.can_edit_inline !== 1) {
          res.status(400).json({
            error: `Inline text editing is not supported for .${doc.file_format} files. Use Replace File to upload a new revision.`,
          });
          return;
        }
        const newText = String(b.textContent);
        if (doc.file_format === 'json') {
          JSON.parse(newText);
        }
        const newBuf = Buffer.from(newText, 'utf8');
        const newSha = crypto.createHash('sha256').update(newBuf).digest('hex');
        if (newSha !== doc.sha256) {
          archiveManagedDocumentVersion(doc, String(b.changeNote || 'Inline text edit'), req.user?.email || 'admin');
          const abs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path);
          if (!abs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep)) {
            res.status(400).json({ error: 'Invalid document storage path.' });
            return;
          }
          fs.writeFileSync(abs, newBuf);
          editableText = newText;
          fileSizeBytes = newBuf.length;
          sha256 = newSha;
        }
      }

      db.prepare(`
        UPDATE managed_documents SET
          title = ?, description = ?, category_slug = ?, publication_status = ?,
          editable_text_content = ?, file_size_bytes = ?, sha256 = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(title, description, categorySlug, publicationStatus, editableText, fileSizeBytes, sha256, id);

      const updated = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(id);
      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_managed_document_updated',
        targetType: 'managed_document',
        targetId: doc.doc_uid,
        details: { title, publicationStatus, inlineEdited: b.textContent !== undefined },
        ipAddress: req.ip,
      });
      res.json({ item: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update document.' });
    }
  });

  app.post('/api/admin/documents/:id/replace', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(id) as any;
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      const fileBase64 = String(req.body?.fileBase64 || '').trim();
      if (!fileBase64) {
        res.status(400).json({ error: 'Replacement file payload is required.' });
        return;
      }
      const newBuf = decodeBase64Payload(fileBase64);
      const rawName = String(req.body?.filename || doc.original_filename).trim();
      const detected = detectAndValidateFormat(rawName, req.body?.fileFormat, newBuf);
      const nextFilename = sanitizeDocFilename(rawName, detected.format);
      const newSha = crypto.createHash('sha256').update(newBuf).digest('hex');

      if (newSha !== doc.sha256) {
        archiveManagedDocumentVersion(doc, String(req.body?.changeNote || 'Replaced file upload'), req.user?.email || 'admin');
      }

      const oldAbs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
      const nextDiskName = `${doc.doc_uid}_${nextFilename}`;
      const nextAbs = resolveConfinedPath(VAULT_GENERAL_DOCUMENTS_DIR, nextDiskName);
      if (oldAbs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) && oldAbs !== nextAbs && fs.existsSync(oldAbs)) {
        fs.unlinkSync(oldAbs);
      }
      fs.writeFileSync(nextAbs, newBuf);
      const nextRelPath = `GENERAL_DOCUMENTS/${nextDiskName}`;

      db.prepare(`
        UPDATE managed_documents SET
          file_format = ?, mime_type = ?, original_filename = ?, storage_rel_path = ?,
          editable_text_content = ?, can_edit_inline = ?, file_size_bytes = ?, sha256 = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        detected.format,
        detected.mimeType,
        nextFilename,
        nextRelPath,
        detected.textContent,
        detected.canEditInline ? 1 : 0,
        newBuf.length,
        newSha,
        id
      );

      const updated = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(id);
      recordAuditLog({
        actorUserId: req.user?.id,
        actorRole: req.user?.role || 'admin',
        action: 'admin_managed_document_replaced',
        targetType: 'managed_document',
        targetId: doc.doc_uid,
        details: { format: detected.format, filename: nextFilename, sizeBytes: newBuf.length },
        ipAddress: req.ip,
      });
      res.json({ item: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to replace document file.' });
    }
  });

  app.get('/api/admin/documents/:id/versions', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const versions = db
      .prepare('SELECT * FROM managed_document_versions WHERE managed_document_id = ? ORDER BY version_number DESC')
      .all(id);
    res.json({ versions });
  });

  app.get('/api/admin/documents/:id/versions/:versionId/download', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const versionId = Number(req.params.versionId);
    const row = db
      .prepare('SELECT * FROM managed_document_versions WHERE managed_document_id = ? AND id = ?')
      .get(id, versionId) as any;
    if (!row || !row.archive_rel_path) {
      res.status(404).json({ error: 'Archived document version not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, row.archive_rel_path);
    if (!abs.startsWith(VAULT_VERSIONS_DIR + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Archived file missing from disk.' });
      return;
    }
    streamFileWithRange(req, res, abs, 'application/octet-stream', `attachment; filename="v${row.version_number}_${row.original_filename}"`);
  });

  app.post('/api/admin/documents/:id/soft-delete', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const doc = db.prepare('SELECT id, doc_uid, title FROM managed_documents WHERE id = ?').get(id) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const actor = req.user?.email || 'admin';
    db.prepare("UPDATE managed_documents SET is_deleted = 1, deleted_at = datetime('now'), deleted_by = ?, updated_at = datetime('now') WHERE id = ?").run(
      actor,
      id
    );
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_managed_document_soft_deleted',
      targetType: 'managed_document',
      targetId: doc.doc_uid,
      details: { title: doc.title },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/documents/:id/restore', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const doc = db.prepare('SELECT id, doc_uid, title FROM managed_documents WHERE id = ?').get(id) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    db.prepare("UPDATE managed_documents SET is_deleted = 0, deleted_at = NULL, deleted_by = '', updated_at = datetime('now') WHERE id = ?").run(id);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_managed_document_restored',
      targetType: 'managed_document',
      targetId: doc.doc_uid,
      details: { title: doc.title },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.delete('/api/admin/documents/:id/permanent', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const doc = db.prepare('SELECT * FROM managed_documents WHERE id = ?').get(id) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (Number(doc.is_deleted) !== 1 && String(req.query.confirm || '') !== '1') {
      res.status(400).json({ error: 'Move document to Recycle Bin first or confirm permanent deletion.' });
      return;
    }

    const activeAbs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
    if (activeAbs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) && fs.existsSync(activeAbs)) {
      fs.unlinkSync(activeAbs);
    }
    const verDir = path.resolve(VAULT_VERSIONS_DIR, path.basename(doc.doc_uid));
    if (verDir.startsWith(VAULT_VERSIONS_DIR + path.sep) && fs.existsSync(verDir)) {
      fs.rmSync(verDir, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM managed_documents WHERE id = ?').run(id);
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_managed_document_permanently_deleted',
      targetType: 'managed_document',
      targetId: doc.doc_uid,
      details: { title: doc.title },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/pdfs/:productId/firebase-link', requireAdmin, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const existing = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!existing) {
      res.status(404).json({ error: 'PDF product not found.' });
      return;
    }
    const firebaseStoragePath = String(req.body?.firebaseStoragePath || '').trim().slice(0, 320);
    const firebaseDownloadUrl = String(req.body?.firebaseDownloadUrl || '').trim().slice(0, 1024);
    db.prepare(`
      UPDATE products
      SET firebase_storage_path = ?, firebase_download_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(firebaseStoragePath, firebaseDownloadUrl, productId);
    res.json({ ok: true, firebaseStoragePath, firebaseDownloadUrl });
  });

  app.post('/api/admin/documents/:id/firebase-link', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM managed_documents WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const firebaseStoragePath = String(req.body?.firebaseStoragePath || '').trim().slice(0, 320);
    const firebaseDownloadUrl = String(req.body?.firebaseDownloadUrl || '').trim().slice(0, 1024);
    db.prepare(`
      UPDATE managed_documents
      SET firebase_storage_path = ?, firebase_download_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(firebaseStoragePath, firebaseDownloadUrl, id);
    res.json({ ok: true, firebaseStoragePath, firebaseDownloadUrl });
  });

  // =========================================================================
  // PUBLIC MEMBER ROUTES: WORKBOOKS, TEMPLATES & STANDALONE DOCUMENTS
  // =========================================================================
  app.get('/api/documents', (req, res) => {
    const format = String(req.query.format || 'all').trim().toLowerCase();
    const category = String(req.query.category || 'all').trim().toLowerCase();
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 24)));
    const offset = (page - 1) * limit;

    const where: string[] = ["is_deleted = 0 AND publication_status = 'published'"];
    const params: any[] = [];
    if (format !== 'all') {
      where.push('file_format = ?');
      params.push(format);
    }
    if (category !== 'all') {
      where.push('LOWER(category_slug) = ?');
      params.push(category);
    }
    if (search) {
      const q = `%${search.toLowerCase()}%`;
      where.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(doc_uid) LIKE ?)');
      params.push(q, q, q);
    }
    const whereClause = `WHERE ${where.join(' AND ')}`;

    const totalRow = db.prepare(`SELECT COUNT(*) as c FROM managed_documents ${whereClause}`).get(...params) as { c: number };
    const total = Number(totalRow?.c || 0);
    const rows = db
      .prepare(`
        SELECT id, doc_uid, title, description, category_slug, file_format, mime_type,
               original_filename, file_size_bytes, sha256, can_edit_inline, created_at, updated_at
        FROM managed_documents
        ${whereClause}
        ORDER BY category_slug ASC, doc_uid ASC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const fmtStats = db
      .prepare(`
        SELECT file_format, COUNT(*) as count
        FROM managed_documents
        WHERE is_deleted = 0 AND publication_status = 'published'
        GROUP BY file_format
      `)
      .all() as Array<{ file_format: string; count: number }>;

    res.json({
      items: rows,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      formatStats: fmtStats,
    });
  });

  app.get('/api/documents/:docUid/preview', (req, res) => {
    const docUid = String(req.params.docUid || '').trim();
    const doc = db
      .prepare("SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'")
      .get(docUid) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const abs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
    const fileExists = abs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) && fs.existsSync(abs);

    let previewExcerpt = '';
    if (['txt', 'md', 'json'].includes(doc.file_format)) {
      const fullText = doc.editable_text_content || (fileExists ? fs.readFileSync(abs, 'utf8') : '');
      previewExcerpt = fullText.length > 1400 ? `${fullText.slice(0, 1400)}\n\n... [Sign in to download complete editable file]` : fullText;
    } else if (doc.file_format === 'docx') {
      previewExcerpt = `Microsoft Word OOXML Workbook (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nIncludes clean structured headings, customizable sections, and printable checklists.\nSign in with your SkillVault account to download the full editable .docx file.`;
    } else if (doc.file_format === 'doc') {
      previewExcerpt = `Word Document (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nSign in with your SkillVault account to download the complete file.`;
    } else {
      previewExcerpt = `PDF Reference Document (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nSign in with your SkillVault account to download the complete document.`;
    }

    res.json({
      document: {
        id: doc.id,
        doc_uid: doc.doc_uid,
        title: doc.title,
        description: doc.description,
        category_slug: doc.category_slug,
        file_format: doc.file_format,
        original_filename: doc.original_filename,
        file_size_bytes: doc.file_size_bytes,
        sha256: doc.sha256,
        fileExists,
      },
      previewExcerpt,
    });
  });

  app.get('/api/documents/:docUid/download', requireAuth, (req: AuthenticatedRequest, res) => {
    const docUid = String(req.params.docUid || '').trim();
    const doc = db
      .prepare("SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'")
      .get(docUid) as any;
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const abs = path.resolve(SKILLVAULT_ROOT, doc.storage_rel_path || '');
    if (!abs.startsWith(VAULT_GENERAL_DOCUMENTS_DIR + path.sep) || !fs.existsSync(abs)) {
      res.status(404).json({ error: 'Document asset missing on disk.' });
      return;
    }

    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'customer',
      action: 'member_document_downloaded',
      targetType: 'managed_document',
      targetId: doc.doc_uid,
      details: { title: doc.title, format: doc.file_format },
      ipAddress: req.ip,
    });

    streamFileWithRange(req, res, abs, doc.mime_type || 'application/octet-stream', `attachment; filename="${doc.original_filename}"`);
  });
}
