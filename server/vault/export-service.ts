import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import yauzl from 'yauzl';
import { db, recordAuditLog, setSetting } from '../db.ts';
import { COVER_STORAGE_DIR, DIGITAL_STORAGE_DIR } from '../storage.ts';
import {
  reconcileVaultInventory,
  resolveProductPdfPath,
  SKILLVAULT_ROOT,
  VAULT_DOCUMENT_PREVIEWS_DIR,
  VAULT_EXPORT_MANIFESTS_DIR,
  VAULT_GENERAL_DOCUMENTS_DIR,
  VAULT_VERSIONS_DIR,
} from './vault-service.ts';

export interface ExportManifestVolume {
  partNumber: number;
  filename: string;
  archivePath: string;
  sizeBytes: number;
  sha256: string;
  fileCount: number;
}

export interface ExportOptions {
  scope?: 'complete_library' | 'single_document' | 'category' | 'selected_documents';
  productId?: number;
  selectedProductIds?: number[];
  categorySlug?: string;
  includeUnpublished?: boolean;
  maxVolumeBytes?: number;
  simulateFailure?: boolean;
  createdBy?: string;
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function verifyZipArchiveEntries(zipPath: string): Promise<{ valid: boolean; entryCount: number; entries: string[]; error?: string }> {
  return new Promise((resolve) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        resolve({ valid: false, entryCount: 0, entries: [], error: err?.message || 'Unable to open ZIP archive' });
        return;
      }
      const entries: string[] = [];
      zipfile.on('entry', (entry) => {
        entries.push(entry.fileName);
        zipfile.readEntry();
      });
      zipfile.on('end', () => {
        resolve({ valid: entries.length > 0, entryCount: entries.length, entries });
      });
      zipfile.on('error', (zErr) => {
        resolve({ valid: false, entryCount: entries.length, entries, error: zErr?.message || 'ZIP read error' });
      });
      zipfile.readEntry();
    });
  });
}

export function extractZipEntryBuffer(zipPath: string, entryName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err || new Error('Failed to open ZIP'));
        return;
      }
      let found = false;
      zipfile.on('entry', (entry) => {
        if (entry.fileName === entryName) {
          found = true;
          zipfile.openReadStream(entry, (sErr, readStream) => {
            if (sErr || !readStream) {
              reject(sErr || new Error('Failed to read ZIP entry'));
              return;
            }
            const chunks: Buffer[] = [];
            readStream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            readStream.on('end', () => {
              zipfile.close();
              resolve(Buffer.concat(chunks));
            });
            readStream.on('error', reject);
          });
        } else {
          zipfile.readEntry();
        }
      });
      zipfile.on('end', () => {
        if (!found) reject(new Error(`Entry not found in ZIP: ${entryName}`));
      });
      zipfile.on('error', reject);
      zipfile.readEntry();
    });
  });
}

async function writeVolumeZip(
  zipFilePath: string,
  entries: Array<{ sourceType: 'file' | 'buffer'; sourcePath?: string; buffer?: Buffer; zipPath: string }>,
  manifestFiles: Array<{ zipPath: string; buffer: Buffer }>
): Promise<{ sizeBytes: number; sha256: string; fileCount: number }> {
  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(zipFilePath);
    const archive = new ZipArchive({ zlib: { level: 6 } });

    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);

    for (const item of entries) {
      if (item.sourceType === 'file' && item.sourcePath) {
        archive.file(item.sourcePath, { name: item.zipPath });
      } else if (item.sourceType === 'buffer' && item.buffer) {
        archive.append(item.buffer, { name: item.zipPath });
      }
    }

    for (const mf of manifestFiles) {
      archive.append(mf.buffer, { name: mf.zipPath });
    }

    archive.finalize().catch(reject);
  });

  const stat = fs.statSync(zipFilePath);
  const sha256 = await sha256File(zipFilePath);
  const verification = await verifyZipArchiveEntries(zipFilePath);
  if (!verification.valid) {
    throw new Error(`Export ZIP validation failed for ${path.basename(zipFilePath)}: ${verification.error || 'empty archive'}`);
  }
  return { sizeBytes: stat.size, sha256, fileCount: entries.length + manifestFiles.length };
}

export async function runExportJob(jobUid: string, options: ExportOptions = {}): Promise<any> {
  reconcileVaultInventory(false);
  const jobDir = path.join(VAULT_EXPORT_MANIFESTS_DIR, jobUid);
  if (!fs.existsSync(jobDir)) {
    fs.mkdirSync(jobDir, { recursive: true });
  }

  const scope = options.scope || 'complete_library';
  const maxVolumeBytes = Math.max(512 * 1024, Number(options.maxVolumeBytes || 450 * 1024 * 1024));

  db.prepare(`
    UPDATE export_jobs SET status = 'running', progress_pct = 5, error_message = NULL WHERE job_uid = ?
  `).run(jobUid);

  try {
    if (options.simulateFailure) {
      throw new Error('Simulated export interruption triggered for recovery and retry verification.');
    }

    let productQuery = `
      SELECT p.*, d.id as doc_id, d.doc_uid, d.folder_shelf, d.original_filename, d.sha256 as doc_sha256,
             d.vault_relative_path, d.cover_relative_path, d.preview_relative_path, d.content_rights_status,
             d.academic_level, d.course_subject, d.is_missing
      FROM products p
      LEFT JOIN documents d ON d.product_id = p.id
    `;
    const conditions: string[] = [];
    const params: any[] = [];
    if (options.includeUnpublished === false) {
      conditions.push("p.publication_status = 'published' AND COALESCE(p.is_archived, 0) = 0");
    }
    if (scope === 'single_document' && options.productId) {
      conditions.push('p.id = ?');
      params.push(options.productId);
    } else if (scope === 'selected_documents' && Array.isArray(options.selectedProductIds) && options.selectedProductIds.length > 0) {
      const cleanIds = options.selectedProductIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
      if (cleanIds.length > 0) {
        conditions.push(`p.id IN (${cleanIds.map(() => '?').join(',')})`);
        params.push(...cleanIds);
      }
    } else if (scope === 'category' && options.categorySlug) {
      conditions.push('p.category_slug = ?');
      params.push(options.categorySlug);
    }
    if (conditions.length > 0) {
      productQuery += ' WHERE ' + conditions.join(' AND ');
    }
    productQuery += ' ORDER BY p.guide_number ASC, p.id ASC';

    const products = db.prepare(productQuery).all(...params) as any[];
    const categories = db.prepare('SELECT id, slug, code, name, description, sort_order FROM categories ORDER BY sort_order ASC').all();
    const authors = db.prepare('SELECT id, name, bio, credentials FROM authors ORDER BY name ASC').all();

    const fileEntries: Array<{
      sourceType: 'file' | 'buffer';
      sourcePath?: string;
      buffer?: Buffer;
      zipPath: string;
      approxSize: number;
      sha256: string;
      productId: number;
      docUid: string;
      kind: string;
    }> = [];
    const failedFiles: Array<{ productId: number; title: string; reason: string }> = [];

    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      const shelf = p.folder_shelf || 'General_Knowledge';
      const docUid = p.doc_uid || `SVDOC-${p.id}`;

      if ((p.product_format || 'both') !== 'digital_book' && p.pdf_filename) {
        const resolvedPdf = resolveProductPdfPath(p);
        if (resolvedPdf && fs.existsSync(resolvedPdf)) {
          const stat = fs.statSync(resolvedPdf);
          const hash = await sha256File(resolvedPdf);
          const targetName = path.basename(p.original_filename || p.pdf_filename);
          fileEntries.push({
            sourceType: 'file',
            sourcePath: resolvedPdf,
            zipPath: `PDFs/${shelf}/${targetName}`,
            approxSize: stat.size,
            sha256: hash,
            productId: p.id,
            docUid,
            kind: 'pdf',
          });
        } else {
          failedFiles.push({
            productId: p.id,
            title: p.title,
            reason: `Missing PDF file: ${p.pdf_filename}`,
          });
        }
      }

      if ((p.product_format || 'both') !== 'pdf_guide' && p.digital_filename) {
        try {
          const digPath = path.join(DIGITAL_STORAGE_DIR, path.basename(p.digital_filename));
          if (fs.existsSync(digPath)) {
            const stat = fs.statSync(digPath);
            const hash = await sha256File(digPath);
            fileEntries.push({
              sourceType: 'file',
              sourcePath: digPath,
              zipPath: `DIGITAL_BOOKS/${shelf}/${path.basename(p.digital_filename)}`,
              approxSize: stat.size,
              sha256: hash,
              productId: p.id,
              docUid,
              kind: 'digital',
            });
          } else if (p.digital_content_json && String(p.digital_content_json).length > 10) {
            const buf = Buffer.from(String(p.digital_content_json), 'utf8');
            const hash = crypto.createHash('sha256').update(buf).digest('hex');
            fileEntries.push({
              sourceType: 'buffer',
              buffer: buf,
              zipPath: `DIGITAL_BOOKS/${shelf}/${p.slug}.json`,
              approxSize: buf.length,
              sha256: hash,
              productId: p.id,
              docUid,
              kind: 'digital',
            });
          }
        } catch (err: any) {
          failedFiles.push({ productId: p.id, title: p.title, reason: err?.message || 'Digital file read failed' });
        }
      }

      // Include custom uploaded covers cleanly
      if (p.cover_image && String(p.cover_image).startsWith('/api/covers/')) {
        const covName = path.basename(String(p.cover_image).slice('/api/covers/'.length));
        const covPath = path.join(COVER_STORAGE_DIR, covName);
        if (fs.existsSync(covPath)) {
          const stat = fs.statSync(covPath);
          const hash = await sha256File(covPath);
          fileEntries.push({
            sourceType: 'file',
            sourcePath: covPath,
            zipPath: `BOOK_COVERS/${covName}`,
            approxSize: stat.size,
            sha256: hash,
            productId: p.id,
            docUid,
            kind: 'cover',
          });
        }
      }

      // Include preview artifact if present
      if (p.preview_relative_path) {
        const prevPath = path.join(VAULT_DOCUMENT_PREVIEWS_DIR, path.basename(p.preview_relative_path));
        if (fs.existsSync(prevPath)) {
          const stat = fs.statSync(prevPath);
          const hash = await sha256File(prevPath);
          fileEntries.push({
            sourceType: 'file',
            sourcePath: prevPath,
            zipPath: `PREVIEWS/${path.basename(prevPath)}`,
            approxSize: stat.size,
            sha256: hash,
            productId: p.id,
            docUid,
            kind: 'preview',
          });
        }
      }

      if (i % 50 === 0 || i === products.length - 1) {
        const pct = Math.min(70, Math.max(10, Math.round(((i + 1) / Math.max(1, products.length)) * 65)));
        db.prepare(`
          UPDATE export_jobs SET
            total_files = ?, processed_files = ?, succeeded_files = ?, failed_files = ?, progress_pct = ?
          WHERE job_uid = ?
        `).run(products.length, i + 1, fileEntries.length, failedFiles.length, pct, jobUid);
      }
    }

    // Also include active & archived standalone managed_documents when exporting complete_library
    const managedDocs =
      scope === 'complete_library'
        ? (db.prepare('SELECT * FROM managed_documents ORDER BY id ASC').all() as any[])
        : [];
    const managedDocsManifest: any[] = [];
    for (const md of managedDocs) {
      const absMd = path.resolve(SKILLVAULT_ROOT, md.storage_rel_path);
      if (absMd.startsWith(SKILLVAULT_ROOT + path.sep) && fs.existsSync(absMd)) {
        const stat = fs.statSync(absMd);
        const hash = await sha256File(absMd);
        const zPath = `GENERAL_DOCUMENTS/${md.doc_uid}_${path.basename(md.original_filename)}`;
        fileEntries.push({
          sourceType: 'file',
          sourcePath: absMd,
          zipPath: zPath,
          approxSize: stat.size,
          sha256: hash,
          productId: md.id,
          docUid: md.doc_uid,
          kind: 'managed_document',
        });
        managedDocsManifest.push({
          ...md,
          archivePath: zPath,
          sha256: hash,
        });
      }
    }

    // Include preserved version files for complete libraries
    if (scope === 'complete_library' && fs.existsSync(VAULT_VERSIONS_DIR)) {
      const versionDocDirs = fs.readdirSync(VAULT_VERSIONS_DIR);
      for (const vd of versionDocDirs) {
        const subAbs = path.join(VAULT_VERSIONS_DIR, vd);
        if (!fs.statSync(subAbs).isDirectory()) continue;
        for (const vf of fs.readdirSync(subAbs)) {
          const vfAbs = path.join(subAbs, vf);
          if (!fs.statSync(vfAbs).isFile()) continue;
          const hash = await sha256File(vfAbs);
          fileEntries.push({
            sourceType: 'file',
            sourcePath: vfAbs,
            zipPath: `VERSIONS/${vd}/${vf}`,
            approxSize: fs.statSync(vfAbs).size,
            sha256: hash,
            productId: 0,
            docUid: vd,
            kind: 'version_archive',
          });
        }
      }
    }

    const booksManifest = products.map((p) => ({
      id: p.id,
      guide_number: p.guide_number,
      doc_uid: p.doc_uid || `SVDOC-${p.id}`,
      slug: p.slug,
      title: p.title,
      subtitle: p.subtitle,
      author: p.author,
      description: p.description || '',
      category_slug: p.category_slug,
      category_name: p.category_name,
      subcategory: p.subcategory,
      folder_shelf: p.folder_shelf || 'General_Knowledge',
      product_format: p.product_format,
      price_ngn: p.price_ngn,
      price_usd: p.price_usd,
      price_gbp: p.price_gbp,
      is_free: Boolean(p.is_free),
      is_featured: Boolean(p.is_featured),
      publication_status: p.publication_status,
      deleted_at: p.deleted_at || null,
      content_rights_status: p.content_rights_status || 'owned',
      edition: p.edition || '1st Edition',
      publication_year: p.publication_year || null,
      cover_image: p.cover_image || '',
      original_filename: p.original_filename || p.pdf_filename || '',
      pdf_filename: p.pdf_filename,
      pdf_size_bytes: p.pdf_size_bytes || 0,
      pdf_page_count: p.pdf_page_count || 0,
      pdf_sha256: p.pdf_sha256,
      digital_filename: p.digital_filename,
      word_count: p.word_count,
    }));

    const documentsManifest = fileEntries.map((fe) => ({
      productId: fe.productId,
      docUid: fe.docUid,
      kind: fe.kind,
      archivePath: fe.zipPath,
      sizeBytes: fe.approxSize,
      sha256: fe.sha256,
    }));

    // Export sanitized user-library relationships for complete_library transfers (excludes password hashes & secret tokens)
    const relationshipsManifest =
      scope === 'complete_library'
        ? {
            exportedAt: new Date().toISOString(),
            users: db
              .prepare(
                'SELECT id, name, nickname, email, role, status, preferred_currency, email_verified, firebase_uid, reader_prefs_json, created_at FROM users ORDER BY id ASC'
              )
              .all(),
            affiliates: db
              .prepare(
                'SELECT id, user_id, referral_code, country, bank_name, account_number, account_name, status, custom_commission_pct, total_clicks, created_at FROM affiliates ORDER BY id ASC'
              )
              .all(),
            orders: db
              .prepare(
                'SELECT id, order_number, user_id, product_id, subscription_plan_id, amount, currency, base_amount_ngn, discount_code, discount_amount, payment_provider, payment_reference, payment_status, referral_code, affiliate_id, verified_at, created_at FROM orders ORDER BY id ASC'
              )
              .all(),
            library_access: db
              .prepare(
                'SELECT id, user_id, product_id, order_id, granted_at, download_count, last_downloaded_at, is_saved, reading_progress_pct FROM library_access ORDER BY id ASC'
              )
              .all(),
            saved_products: db
              .prepare('SELECT id, user_id, product_id, created_at FROM saved_products ORDER BY id ASC')
              .all(),
            reading_progress: db
              .prepare(
                'SELECT id, user_id, product_slug, current_page, total_pages, status, updated_at FROM reading_progress ORDER BY id ASC'
              )
              .all(),
            digital_bookmarks: db
              .prepare(
                'SELECT id, user_id, product_slug, chapter_index, section_id, note, excerpt, created_at FROM digital_bookmarks ORDER BY id ASC'
              )
              .all(),
            subscription_plans: db.prepare('SELECT * FROM subscription_plans ORDER BY id ASC').all(),
            user_subscriptions: db.prepare('SELECT * FROM user_subscriptions ORDER BY id ASC').all(),
          }
        : null;

    // Split into numbered volumes if total exceeds maxVolumeBytes
    const batches: Array<typeof fileEntries> = [];
    let currentBatch: typeof fileEntries = [];
    let currentBytes = 0;
    for (const fe of fileEntries) {
      if (currentBatch.length > 0 && currentBytes + fe.approxSize > maxVolumeBytes) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBytes = 0;
      }
      currentBatch.push(fe);
      currentBytes += fe.approxSize;
    }
    if (currentBatch.length > 0 || batches.length === 0) {
      batches.push(currentBatch);
    }

    const exportReport = {
      exportJobUid: jobUid,
      generatedAt: new Date().toISOString(),
      scope,
      totalBooks: products.length,
      totalExportedFiles: fileEntries.length,
      failedFileCount: failedFiles.length,
      failedFiles,
      volumeCount: batches.length,
      files: documentsManifest,
    };

    const readmeTxt = [
      'SKILLVAULT CENTRAL LIBRARY COMPLETE EXPORT ARCHIVE',
      '==================================================',
      `Export Job UID : ${jobUid}`,
      `Generated At   : ${exportReport.generatedAt}`,
      `Scope          : ${scope}`,
      `Total Books    : ${products.length}`,
      `Exported Files : ${fileEntries.length}`,
      `Failed Files   : ${failedFiles.length}`,
      `ZIP Volumes    : ${batches.length}`,
      '',
      'Directory Structure:',
      '  PDFs/              - Original unmodified PDF books organized by subject shelf',
      '  DIGITAL_BOOKS/     - Full interactive digital manuscripts (JSON)',
      '  BOOK_COVERS/       - Custom uploaded cover images',
      '  PREVIEWS/          - Pre-generated preview excerpts',
      '  GENERAL_DOCUMENTS/ - Standalone Admin Document Library files',
      '  VERSIONS/          - Preserved historical file revisions',
      '  MANIFEST/          - books.json, documents.json, categories.json, authors.json, user_library_relationships.json, export_report.json',
      '',
      'All files include SHA-256 checksums in MANIFEST/documents.json and MANIFEST/export_report.json.',
    ].join('\n');

    const rootManifest = {
      platform: 'SkillVault',
      exportJobUid: jobUid,
      generatedAt: exportReport.generatedAt,
      scope,
      includeUnpublished: options.includeUnpublished !== false,
      totalBooks: products.length,
      totalManagedDocuments: managedDocsManifest.length,
      totalExportedFiles: fileEntries.length,
      failedFileCount: failedFiles.length,
      volumeCount: batches.length,
      books: booksManifest,
      managedDocuments: managedDocsManifest,
      files: documentsManifest,
    };

    const manifestJsonBuffers = [
      { zipPath: 'manifest.json', buffer: Buffer.from(JSON.stringify(rootManifest, null, 2), 'utf8') },
      { zipPath: 'README.txt', buffer: Buffer.from(readmeTxt, 'utf8') },
      { zipPath: 'MANIFEST/books.json', buffer: Buffer.from(JSON.stringify(booksManifest, null, 2), 'utf8') },
      { zipPath: 'MANIFEST/documents.json', buffer: Buffer.from(JSON.stringify(documentsManifest, null, 2), 'utf8') },
      { zipPath: 'MANIFEST/categories.json', buffer: Buffer.from(JSON.stringify(categories, null, 2), 'utf8') },
      { zipPath: 'MANIFEST/authors.json', buffer: Buffer.from(JSON.stringify(authors, null, 2), 'utf8') },
      { zipPath: 'MANIFEST/export_report.json', buffer: Buffer.from(JSON.stringify(exportReport, null, 2), 'utf8') },
      { zipPath: 'MANIFEST/README.txt', buffer: Buffer.from(readmeTxt, 'utf8') },
      { zipPath: 'MANIFEST/managed_documents.json', buffer: Buffer.from(JSON.stringify(managedDocsManifest, null, 2), 'utf8') },
    ];
    if (relationshipsManifest) {
      manifestJsonBuffers.push({
        zipPath: 'MANIFEST/user_library_relationships.json',
        buffer: Buffer.from(JSON.stringify(relationshipsManifest, null, 2), 'utf8'),
      });
    }

    const volumes: ExportManifestVolume[] = [];
    let totalZipSize = 0;

    for (let vIdx = 0; vIdx < batches.length; vIdx++) {
      const partNum = vIdx + 1;
      const filename =
        batches.length === 1
          ? scope === 'single_document' && products[0]
            ? `SKILLVAULT_${products[0].slug}.zip`
            : 'SKILLVAULT_COMPLETE_BACKUP.zip'
          : `SKILLVAULT_COMPLETE_BACKUP_part${partNum}.zip`;

      const zipPath = path.join(jobDir, filename);
      const written = await writeVolumeZip(
        zipPath,
        batches[vIdx],
        vIdx === 0 ? manifestJsonBuffers : [manifestJsonBuffers[0], manifestJsonBuffers[1], manifestJsonBuffers[6], manifestJsonBuffers[7]]
      );
      void VAULT_GENERAL_DOCUMENTS_DIR;
      volumes.push({
        partNumber: partNum,
        filename,
        archivePath: path.relative(SKILLVAULT_ROOT, zipPath).replace(/\\/g, '/'),
        sizeBytes: written.sizeBytes,
        sha256: written.sha256,
        fileCount: written.fileCount,
      });
      totalZipSize += written.sizeBytes;
    }

    const reportSha = crypto
      .createHash('sha256')
      .update(manifestJsonBuffers[6].buffer)
      .digest('hex');

    db.prepare(`
      UPDATE export_jobs SET
        status = 'completed',
        progress_pct = 100,
        total_files = ?,
        processed_files = ?,
        succeeded_files = ?,
        failed_files = ?,
        volume_count = ?,
        volumes_json = ?,
        manifest_sha256 = ?,
        archive_path = ?,
        total_size_bytes = ?,
        completed_at = datetime('now')
      WHERE job_uid = ?
    `).run(
      products.length,
      products.length,
      fileEntries.length,
      failedFiles.length,
      volumes.length,
      JSON.stringify(volumes),
      reportSha,
      volumes[0]?.archivePath || '',
      totalZipSize,
      jobUid
    );

    setSetting('last_export_at', new Date().toISOString());
    recordAuditLog({
      actorRole: 'admin',
      action: 'library_export_completed',
      targetType: 'export_job',
      targetId: jobUid,
      details: { scope, volumes: volumes.length, exportedFiles: fileEntries.length, failedFiles: failedFiles.length, totalZipSize },
    });

    return db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(jobUid);
  } catch (err: any) {
    const msg = err?.message || 'Export job failed';
    db.prepare(`
      UPDATE export_jobs SET status = 'failed', error_message = ?, completed_at = datetime('now') WHERE job_uid = ?
    `).run(msg, jobUid);
    recordAuditLog({
      actorRole: 'admin',
      action: 'library_export_failed',
      targetType: 'export_job',
      targetId: jobUid,
      details: { error: msg },
    });
    return db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(jobUid);
  }
}

export function createAndStartExportJob(options: ExportOptions = {}): { job: any; completionPromise: Promise<any> } {
  const jobUid = `EXP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  db.prepare(`
    INSERT INTO export_jobs (job_uid, scope, status, progress_pct, simulate_failure, created_by)
    VALUES (?, ?, 'queued', 0, ?, ?)
  `).run(jobUid, options.scope || 'complete_library', options.simulateFailure ? 1 : 0, options.createdBy || 'admin');

  const job = db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(jobUid);
  const completionPromise = runExportJob(jobUid, options);
  return { job, completionPromise };
}

export async function retryExportJob(jobUid: string): Promise<any> {
  const existing = db.prepare('SELECT * FROM export_jobs WHERE job_uid = ?').get(jobUid) as any;
  if (!existing) throw new Error('Export job not found');
  return runExportJob(jobUid, {
    scope: existing.scope,
    simulateFailure: false,
    createdBy: existing.created_by,
  });
}

export function markInterruptedExportJobsOnBoot(): void {
  db.prepare(`
    UPDATE export_jobs
    SET status = 'failed', error_message = 'Export interrupted by server restart. Click Retry to resume cleanly.'
    WHERE status IN ('queued', 'running')
  `).run();
}
