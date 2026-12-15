import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db, getSetting, setSetting } from '../db.ts';
import { resolveConfinedPath } from '../security.ts';
import { COVER_STORAGE_DIR, DIGITAL_STORAGE_DIR, PDF_STORAGE_DIR, STORAGE_ROOT, verifyPdfOnDisk } from '../storage.ts';
import { createStorageAdapter, type StorageProviderRecord } from './adapters.ts';

export const SKILLVAULT_ROOT = path.join(STORAGE_ROOT, 'SKILLVAULT');
export const VAULT_DOCUMENT_LIBRARY_DIR = path.join(SKILLVAULT_ROOT, 'DOCUMENT_LIBRARY');
export const VAULT_BOOK_COVERS_DIR = path.join(SKILLVAULT_ROOT, 'BOOK_COVERS');
export const VAULT_DOCUMENT_PREVIEWS_DIR = path.join(SKILLVAULT_ROOT, 'DOCUMENT_PREVIEWS');
export const VAULT_EXTRACTED_TEXT_DIR = path.join(SKILLVAULT_ROOT, 'EXTRACTED_TEXT');
export const VAULT_BACKUP_ARCHIVES_DIR = path.join(SKILLVAULT_ROOT, 'BACKUP_ARCHIVES');
export const VAULT_EXPORT_MANIFESTS_DIR = path.join(SKILLVAULT_ROOT, 'EXPORT_MANIFESTS');
export const VAULT_VERSIONS_DIR = path.join(SKILLVAULT_ROOT, 'VERSIONS');
export const VAULT_GENERAL_DOCUMENTS_DIR = path.join(SKILLVAULT_ROOT, 'GENERAL_DOCUMENTS');

export const VAULT_SUBJECT_SHELVES = [
  'Business_Finance',
  'Wealth_Stories',
  'Technology_Programming',
  'Engineering_Sciences',
  'Academic_Textbooks',
  'Career_Skills',
  'Personal_Development',
  'Marketing_Sales',
  'General_Knowledge',
] as const;

const CATEGORY_TO_SHELF: Record<string, string> = {
  'business-entrepreneurship': 'Business_Finance',
  'personal-finance-productivity': 'Business_Finance',
  'wealth-stories-billionaire-journeys': 'Wealth_Stories',
  'artificial-intelligence-technology': 'Technology_Programming',
  'education-learning-study-skills': 'Academic_Textbooks',
  'career-professional-development': 'Career_Skills',
  'communication-leadership-management': 'Career_Skills',
  'personal-development-productivity': 'Personal_Development',
  'marketing-sales-ecommerce': 'Marketing_Sales',
  'make-money-online': 'Marketing_Sales',
  'creative-skills-content-creation': 'General_Knowledge',
  'lifestyle-organisation-practical-living': 'General_Knowledge',
};

export function mapCategoryToVaultShelf(categorySlug: string, customShelf?: string): string {
  if (customShelf && /^[A-Za-z0-9_-]{2,48}$/.test(customShelf.trim())) {
    return customShelf.trim();
  }
  return CATEGORY_TO_SHELF[categorySlug] || 'General_Knowledge';
}

export function ensureVaultDirectoryStructure(): void {
  const dirs = [
    SKILLVAULT_ROOT,
    VAULT_DOCUMENT_LIBRARY_DIR,
    VAULT_BOOK_COVERS_DIR,
    VAULT_DOCUMENT_PREVIEWS_DIR,
    VAULT_EXTRACTED_TEXT_DIR,
    VAULT_BACKUP_ARCHIVES_DIR,
    VAULT_EXPORT_MANIFESTS_DIR,
    VAULT_VERSIONS_DIR,
    VAULT_GENERAL_DOCUMENTS_DIR,
    ...VAULT_SUBJECT_SHELVES.map((shelf) => path.join(VAULT_DOCUMENT_LIBRARY_DIR, shelf)),
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function ensureDefaultStorageProvider(): StorageProviderRecord {
  ensureVaultDirectoryStructure();
  const existing = db
    .prepare("SELECT * FROM storage_providers WHERE provider_type = 'local_vault' ORDER BY id ASC LIMIT 1")
    .get() as StorageProviderRecord | undefined;

  if (existing) return existing;

  const info = db
    .prepare(`
      INSERT INTO storage_providers (
        name, provider_type, root_path_or_bucket, endpoint_url, region, env_secret_prefix,
        is_active, is_default, status, last_verified_at
      ) VALUES (
        'SkillVault Central Local Vault', 'local_vault', 'storage/SKILLVAULT', '', 'local', '',
        1, 1, 'active', datetime('now')
      )
    `)
    .run();

  const created = db
    .prepare('SELECT * FROM storage_providers WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as unknown as StorageProviderRecord;
  setSetting('active_storage_provider_id', String(created.id));
  return created;
}

export function getActiveStorageProvider(): StorageProviderRecord {
  const defaultLocal = ensureDefaultStorageProvider();
  const configuredId = Number(getSetting('active_storage_provider_id', String(defaultLocal.id)));
  if (configuredId > 0) {
    const row = db
      .prepare('SELECT * FROM storage_providers WHERE id = ? AND is_active = 1')
      .get(configuredId) as StorageProviderRecord | undefined;
    if (row) return row;
  }
  const markedDefault = db
    .prepare('SELECT * FROM storage_providers WHERE is_default = 1 AND is_active = 1 ORDER BY id ASC LIMIT 1')
    .get() as StorageProviderRecord | undefined;
  return markedDefault || defaultLocal;
}

function linkOrCopyFile(sourcePath: string, targetPath: string): void {
  const parent = path.dirname(targetPath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  if (fs.existsSync(targetPath)) {
    const srcStat = fs.statSync(sourcePath);
    const dstStat = fs.statSync(targetPath);
    if (srcStat.ino === dstStat.ino && srcStat.dev === dstStat.dev) return;
    if (srcStat.size === dstStat.size) {
      const srcHash = crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
      const dstHash = crypto.createHash('sha256').update(fs.readFileSync(targetPath)).digest('hex');
      if (srcHash === dstHash) return;
    }
    fs.unlinkSync(targetPath);
  }
  try {
    fs.linkSync(sourcePath, targetPath);
  } catch {
    fs.copyFileSync(sourcePath, targetPath);
  }
}

export function computeDocUid(productId: number, guideNumber: number): string {
  const base = Number(guideNumber || productId);
  return `SVDOC-${String(base).padStart(4, '0')}-${String(productId).padStart(4, '0')}`;
}

export function resolveVaultShelfFilePath(shelf: string, filename: string): string {
  const safeShelf = shelf.replace(/[^A-Za-z0-9_-]/g, '') || 'General_Knowledge';
  const shelfDir = path.join(VAULT_DOCUMENT_LIBRARY_DIR, safeShelf);
  if (!fs.existsSync(shelfDir)) {
    fs.mkdirSync(shelfDir, { recursive: true });
  }
  return resolveConfinedPath(shelfDir, filename);
}

/**
 * Resolves the authoritative readable PDF file path on disk for a product.
 * Checks Central Vault first, then legacy storage/pdfs directory.
 */
export function resolveProductPdfPath(product: {
  slug: string;
  category_slug: string;
  pdf_filename?: string;
  vault_relative_path?: string;
  folder_shelf?: string;
}): string | null {
  const filename = path.basename(String(product.pdf_filename || '').trim());
  if (!filename) return null;

  const doc = db
    .prepare('SELECT vault_relative_path, folder_shelf, original_filename FROM documents WHERE product_id = (SELECT id FROM products WHERE slug = ? LIMIT 1)')
    .get(product.slug) as { vault_relative_path: string; folder_shelf: string; original_filename: string } | undefined;

  if (doc?.vault_relative_path) {
    try {
      const parts = doc.vault_relative_path.replace(/^\/+/, '');
      const abs = path.resolve(SKILLVAULT_ROOT, parts);
      if (abs.startsWith(SKILLVAULT_ROOT + path.sep) && fs.existsSync(abs)) {
        return abs;
      }
    } catch {
      // fall through
    }
  }

  try {
    const legacy = resolveConfinedPath(PDF_STORAGE_DIR, filename);
    if (fs.existsSync(legacy)) return legacy;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Registers or updates a single product's PDF/digital/cover assets inside the
 * Central Document Vault without modifying original bytes or breaking legacy paths.
 */
export function syncProductToVault(
  productId: number,
  options?: { changeNote?: string; actor?: string; createNewVersion?: boolean }
): { docId: number; docUid: string; vaultRelativePath: string; sha256: string; isMissing: boolean } | null {
  ensureVaultDirectoryStructure();
  const provider = ensureDefaultStorageProvider();

  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
  if (!p) return null;

  // Register author cleanly
  const authorName = String(p.author || 'SkillVault Editorial Team').trim() || 'SkillVault Editorial Team';
  db.prepare('INSERT OR IGNORE INTO authors (name) VALUES (?)').run(authorName);

  const shelf = mapCategoryToVaultShelf(p.category_slug);
  const needsPdf = (p.product_format || 'both') !== 'digital_book';
  const originalFilename = p.pdf_filename
    ? path.basename(String(p.pdf_filename))
    : p.digital_filename
      ? path.basename(String(p.digital_filename))
      : `${p.slug}.pdf`;

  let legacyAbsPath = '';
  let vaultRelPath = '';
  let vaultAbsPath = '';
  let sizeBytes = 0;
  let sha256 = '';
  let pageCount = Number(p.pdf_page_count || 0);
  let isMissing = 0;

  if (needsPdf && p.pdf_filename) {
    try {
      const candidateLegacy = resolveConfinedPath(PDF_STORAGE_DIR, p.pdf_filename);
      if (fs.existsSync(candidateLegacy)) {
        legacyAbsPath = `storage/pdfs/${path.basename(p.pdf_filename)}`;
        vaultRelPath = `DOCUMENT_LIBRARY/${shelf}/${originalFilename}`;
        vaultAbsPath = resolveVaultShelfFilePath(shelf, originalFilename);
        linkOrCopyFile(candidateLegacy, vaultAbsPath);
        const v = verifyPdfOnDisk(p.pdf_filename);
        sizeBytes = v.sizeBytes;
        sha256 = v.sha256;
        pageCount = v.pageCount || pageCount;
        isMissing = v.verified ? 0 : 1;
      } else {
        // Also check if already in Vault directly (uploaded via Vault Manager)
        const directVault = resolveVaultShelfFilePath(shelf, originalFilename);
        if (fs.existsSync(directVault)) {
          linkOrCopyFile(directVault, candidateLegacy);
          const v = verifyPdfOnDisk(p.pdf_filename);
          vaultRelPath = `DOCUMENT_LIBRARY/${shelf}/${originalFilename}`;
          vaultAbsPath = directVault;
          legacyAbsPath = `storage/pdfs/${path.basename(p.pdf_filename)}`;
          sizeBytes = v.sizeBytes;
          sha256 = v.sha256;
          pageCount = v.pageCount || pageCount;
          isMissing = v.verified ? 0 : 1;
        } else {
          isMissing = 1;
        }
      }
    } catch {
      isMissing = 1;
    }
  } else if (p.product_format === 'digital_book') {
    const digFile = p.digital_filename ? path.basename(String(p.digital_filename)) : `${p.slug}.json`;
    try {
      const digPath = resolveConfinedPath(DIGITAL_STORAGE_DIR, digFile);
      if (fs.existsSync(digPath)) {
        const buf = fs.readFileSync(digPath);
        sizeBytes = buf.length;
        sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        legacyAbsPath = `storage/digital/${digFile}`;
        vaultRelPath = `DOCUMENT_LIBRARY/${shelf}/${digFile}`;
        vaultAbsPath = resolveVaultShelfFilePath(shelf, digFile);
        linkOrCopyFile(digPath, vaultAbsPath);
        isMissing = 0;
      } else if (p.digital_content_json && String(p.digital_content_json).length > 10) {
        const buf = Buffer.from(String(p.digital_content_json), 'utf8');
        sizeBytes = buf.length;
        sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        vaultRelPath = `DOCUMENT_LIBRARY/${shelf}/${digFile}`;
        vaultAbsPath = resolveVaultShelfFilePath(shelf, digFile);
        fs.writeFileSync(vaultAbsPath, buf);
        isMissing = 0;
      } else {
        isMissing = 1;
      }
    } catch {
      isMissing = 1;
    }
  } else {
    isMissing = 1;
  }

  // Handle optional local cover mirroring cleanly (never touches PDF!)
  let coverRelPath = '';
  if (p.cover_image && String(p.cover_image).startsWith('/api/covers/')) {
    const coverFilename = path.basename(String(p.cover_image).slice('/api/covers/'.length));
    try {
      const srcCover = resolveConfinedPath(COVER_STORAGE_DIR, coverFilename);
      if (fs.existsSync(srcCover)) {
        const dstCover = resolveConfinedPath(VAULT_BOOK_COVERS_DIR, coverFilename);
        linkOrCopyFile(srcCover, dstCover);
        coverRelPath = `BOOK_COVERS/${coverFilename}`;
      }
    } catch {
      // ignore invalid cover filename
    }
  }

  const docUid = computeDocUid(p.id, p.guide_number);
  const existingDoc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(p.id) as any;

  // Detect duplicate SHA-256 across other non-empty documents
  let duplicateOfId: number | null = null;
  if (sha256) {
    const dupRow = db
      .prepare('SELECT id FROM documents WHERE sha256 = ? AND product_id != ? ORDER BY id ASC LIMIT 1')
      .get(sha256, p.id) as { id: number } | undefined;
    if (dupRow) duplicateOfId = dupRow.id;
  }

  const mimeType = p.product_format === 'digital_book' ? 'application/json' : 'application/pdf';
  const rightsStatus = p.content_rights_status || 'owned';
  const isArchived = Number(p.is_archived || 0);

  let docId: number;
  if (!existingDoc) {
    const ins = db
      .prepare(`
        INSERT INTO documents (
          doc_uid, product_id, original_filename, mime_type, file_size_bytes, sha256, page_count,
          folder_shelf, vault_relative_path, legacy_storage_path, storage_provider_id,
          cover_relative_path, content_rights_status, duplicate_of_doc_id, is_archived, is_missing,
          last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `)
      .run(
        docUid,
        p.id,
        originalFilename,
        mimeType,
        sizeBytes,
        sha256,
        pageCount,
        shelf,
        vaultRelPath,
        legacyAbsPath,
        provider.id,
        coverRelPath,
        rightsStatus,
        duplicateOfId,
        isArchived,
        isMissing
      );
    docId = Number(ins.lastInsertRowid);
  } else {
    docId = existingDoc.id;
    db.prepare(`
      UPDATE documents SET
        original_filename = ?,
        mime_type = ?,
        file_size_bytes = ?,
        sha256 = ?,
        page_count = ?,
        folder_shelf = COALESCE(NULLIF(folder_shelf, ''), ?),
        vault_relative_path = ?,
        legacy_storage_path = ?,
        cover_relative_path = ?,
        content_rights_status = ?,
        duplicate_of_doc_id = ?,
        is_archived = ?,
        is_missing = ?,
        last_verified_at = datetime('now'),
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      originalFilename,
      mimeType,
      sizeBytes,
      sha256,
      pageCount,
      shelf,
      vaultRelPath || existingDoc.vault_relative_path,
      legacyAbsPath || existingDoc.legacy_storage_path,
      coverRelPath || existingDoc.cover_relative_path,
      rightsStatus,
      duplicateOfId,
      isArchived,
      isMissing,
      docId
    );
  }

  // Ensure document_versions tracks current version
  const latestVer = db
    .prepare('SELECT version_number, sha256 FROM document_versions WHERE document_id = ? ORDER BY version_number DESC LIMIT 1')
    .get(docId) as { version_number: number; sha256: string } | undefined;

  if (!latestVer || (options?.createNewVersion && sha256 && sha256 !== latestVer.sha256)) {
    const nextVer = latestVer ? latestVer.version_number + 1 : 1;
    db.prepare(`
      INSERT INTO document_versions (
        document_id, version_number, original_filename, vault_relative_path, file_size_bytes, sha256, change_note, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      nextVer,
      originalFilename,
      vaultRelPath || existingDoc?.vault_relative_path || '',
      sizeBytes,
      sha256,
      options?.changeNote || (nextVer === 1 ? 'Initial central vault registration' : 'Updated document file'),
      options?.actor || 'system'
    );
  }

  // Register primary storage object on local default vault provider
  if (vaultRelPath && sizeBytes > 0) {
    db.prepare(`
      INSERT INTO storage_objects (
        document_id, provider_id, object_key, object_kind, file_size_bytes, sha256, verification_status, last_verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(document_id, provider_id, object_kind) DO UPDATE SET
        object_key = excluded.object_key,
        file_size_bytes = excluded.file_size_bytes,
        sha256 = excluded.sha256,
        verification_status = excluded.verification_status,
        last_verified_at = datetime('now')
    `).run(
      docId,
      provider.id,
      vaultRelPath,
      p.product_format === 'digital_book' ? 'digital' : 'pdf',
      sizeBytes,
      sha256,
      isMissing ? 'missing' : 'verified'
    );
  }

  if (coverRelPath) {
    const coverAbs = path.join(SKILLVAULT_ROOT, coverRelPath);
    if (fs.existsSync(coverAbs)) {
      const cBuf = fs.readFileSync(coverAbs);
      const cHash = crypto.createHash('sha256').update(cBuf).digest('hex');
      db.prepare(`
        INSERT INTO storage_objects (
          document_id, provider_id, object_key, object_kind, file_size_bytes, sha256, verification_status, last_verified_at
        ) VALUES (?, ?, ?, 'cover', ?, ?, 'verified', datetime('now'))
        ON CONFLICT(document_id, provider_id, object_kind) DO UPDATE SET
          object_key = excluded.object_key,
          file_size_bytes = excluded.file_size_bytes,
          sha256 = excluded.sha256,
          verification_status = 'verified',
          last_verified_at = datetime('now')
      `).run(docId, provider.id, coverRelPath, cBuf.length, cHash);
    }
  }

  return {
    docId,
    docUid,
    vaultRelativePath: vaultRelPath,
    sha256,
    isMissing: Boolean(isMissing),
  };
}

let vaultReconciledOnce = false;

export function reconcileVaultInventory(force = false): {
  totalProducts: number;
  registeredDocs: number;
  missingFiles: number;
  duplicatesDetected: number;
  totalBytes: number;
} {
  ensureDefaultStorageProvider();
  const countProducts = (db.prepare('SELECT COUNT(*) as cnt FROM products').get() as { cnt: number }).cnt;
  const countDocs = (db.prepare('SELECT COUNT(*) as cnt FROM documents').get() as { cnt: number }).cnt;

  if (!force && vaultReconciledOnce && countDocs >= countProducts) {
    const stats = getVaultSummaryStats();
    return {
      totalProducts: countProducts,
      registeredDocs: stats.totalDocuments,
      missingFiles: stats.missingDocuments,
      duplicatesDetected: stats.duplicateDocuments,
      totalBytes: stats.totalStorageBytes,
    };
  }

  const productIds = (db.prepare('SELECT id FROM products ORDER BY id ASC').all() as Array<{ id: number }>).map((r) => r.id);
  let missingFiles = 0;
  for (const pid of productIds) {
    const res = syncProductToVault(pid);
    if (res?.isMissing) missingFiles++;
  }

  vaultReconciledOnce = true;
  const stats = getVaultSummaryStats();
  return {
    totalProducts: productIds.length,
    registeredDocs: stats.totalDocuments,
    missingFiles,
    duplicatesDetected: stats.duplicateDocuments,
    totalBytes: stats.totalStorageBytes,
  };
}

export function getVaultSummaryStats() {
  ensureDefaultStorageProvider();
  const docAgg = db
    .prepare(`
      SELECT
        COUNT(*) as total_docs,
        COALESCE(SUM(file_size_bytes), 0) as total_bytes,
        SUM(CASE WHEN is_missing = 1 THEN 1 ELSE 0 END) as missing_docs,
        SUM(CASE WHEN is_archived = 1 THEN 1 ELSE 0 END) as archived_docs,
        SUM(CASE WHEN duplicate_of_doc_id IS NOT NULL THEN 1 ELSE 0 END) as duplicate_docs,
        SUM(CASE WHEN processing_status = 'text_extracted' THEN 1 ELSE 0 END) as extracted_docs,
        SUM(CASE WHEN processing_status = 'ocr_needed' THEN 1 ELSE 0 END) as ocr_needed_docs
      FROM documents
    `)
    .get() as any;

  const prodAgg = db
    .prepare(`
      SELECT
        SUM(CASE WHEN publication_status = 'published' AND COALESCE(is_archived, 0) = 0 THEN 1 ELSE 0 END) as available_customers,
        SUM(CASE WHEN generation_status = 'failed' OR upload_status = 'failed' THEN 1 ELSE 0 END) as failed_uploads
      FROM products
    `)
    .get() as any;

  const lastBackup = db
    .prepare("SELECT completed_at, backup_uid, status FROM backup_jobs WHERE status IN ('completed', 'verified') ORDER BY id DESC LIMIT 1")
    .get() as any;

  const lastExport = db
    .prepare("SELECT completed_at, job_uid, status FROM export_jobs WHERE status = 'completed' ORDER BY id DESC LIMIT 1")
    .get() as any;

  let freeBytes: number | null = null;
  let quotaBytes: number | null = null;
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(SKILLVAULT_ROOT);
      freeBytes = Number(st.bavail) * Number(st.bsize);
      quotaBytes = Number(st.blocks) * Number(st.bsize);
    }
  } catch {
    // ignore
  }

  const shelves = db
    .prepare(`
      SELECT folder_shelf as shelf, COUNT(*) as count, COALESCE(SUM(file_size_bytes), 0) as size_bytes
      FROM documents
      GROUP BY folder_shelf
      ORDER BY count DESC
    `)
    .all();

  const activeProvider = getActiveStorageProvider();

  return {
    vaultRoot: 'storage/SKILLVAULT',
    activeProvider,
    totalDocuments: Number(docAgg?.total_docs || 0),
    totalStorageBytes: Number(docAgg?.total_bytes || 0),
    freeBytes,
    quotaBytes,
    availableToCustomers: Number(prodAgg?.available_customers || 0),
    archivedDocuments: Number(docAgg?.archived_docs || 0),
    failedUploads: Number(prodAgg?.failed_uploads || 0),
    missingDocuments: Number(docAgg?.missing_docs || 0),
    duplicateDocuments: Number(docAgg?.duplicate_docs || 0),
    extractedDocuments: Number(docAgg?.extracted_docs || 0),
    ocrNeededDocuments: Number(docAgg?.ocr_needed_docs || 0),
    lastSuccessfulBackupAt: lastBackup?.completed_at || getSetting('last_backup_at', '') || null,
    lastSuccessfulExportAt: lastExport?.completed_at || getSetting('last_export_at', '') || null,
    shelves,
  };
}

/**
 * Safely writes a file buffer to a document's storage path (both Vault and legacy paths)
 * and updates active remote storage provider if configured.
 */
export function archiveCurrentProductPdfVersion(productId: number): void {
  ensureVaultDirectoryStructure();
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
  if (!p) return;
  const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
  if (!doc) return;
  const existingPath = resolveProductPdfPath(p);
  if (!existingPath || !fs.existsSync(existingPath)) return;

  const latestVer = db
    .prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version_number DESC LIMIT 1')
    .get(doc.id) as any;
  const verNum = latestVer ? Number(latestVer.version_number) : 1;
  const baseName = path.basename(p.pdf_filename || doc.original_filename || `${p.slug}.pdf`);
  const verFolder = resolveConfinedPath(VAULT_VERSIONS_DIR, doc.doc_uid);
  if (!fs.existsSync(verFolder)) {
    fs.mkdirSync(verFolder, { recursive: true });
  }
  const archiveName = `v${verNum}_${baseName}`;
  const archiveAbs = resolveConfinedPath(verFolder, archiveName);
  if (!fs.existsSync(archiveAbs)) {
    fs.copyFileSync(existingPath, archiveAbs);
  }
  const relArchive = `VERSIONS/${doc.doc_uid}/${archiveName}`;
  if (latestVer) {
    db.prepare('UPDATE document_versions SET vault_relative_path = ? WHERE id = ?').run(relArchive, latestVer.id);
  }
}

export async function storeUpdatedDocumentPdf(params: {
  productId: number;
  pdfBuffer: Buffer;
  originalFilename: string;
  actor?: string;
  changeNote?: string;
}): Promise<{ ok: boolean; error?: string; sizeBytes?: number; pageCount?: number; sha256?: string }> {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(params.productId) as any;
  if (!p) return { ok: false, error: 'Product not found.' };
  if (params.pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { ok: false, error: 'File failed %PDF- signature validation.' };
  }

  // Archive existing active version before overwriting on disk
  const incomingSha = crypto.createHash('sha256').update(params.pdfBuffer).digest('hex');
  if (p.pdf_sha256 && p.pdf_sha256 !== incomingSha) {
    archiveCurrentProductPdfVersion(params.productId);
  }

  const cleanFilename = path.basename(params.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '-')) || `${p.slug}.pdf`;
  const finalFilename = cleanFilename.toLowerCase().endsWith('.pdf') ? cleanFilename : `${cleanFilename}.pdf`;
  const legacyTarget = resolveConfinedPath(PDF_STORAGE_DIR, finalFilename);
  fs.writeFileSync(legacyTarget, params.pdfBuffer);

  const v = verifyPdfOnDisk(finalFilename);
  if (!v.verified) {
    return { ok: false, error: v.error || 'Uploaded PDF failed structural verification.' };
  }

  const shelf = mapCategoryToVaultShelf(p.category_slug);
  const vaultTarget = resolveVaultShelfFilePath(shelf, finalFilename);
  linkOrCopyFile(legacyTarget, vaultTarget);

  db.prepare(`
    UPDATE products SET
      pdf_filename = ?,
      pdf_storage_path = ?,
      pdf_size_bytes = ?,
      pdf_page_count = ?,
      pdf_sha256 = ?,
      pdf_verified = 1,
      upload_status = 'uploaded',
      generation_status = 'completed',
      download_verified_at = datetime('now'),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(finalFilename, `storage/pdfs/${finalFilename}`, v.sizeBytes, v.pageCount, v.sha256, params.productId);

  const synced = syncProductToVault(params.productId, {
    changeNote: params.changeNote || `Uploaded ${finalFilename}`,
    actor: params.actor || 'admin',
    createNewVersion: true,
  });
  if (synced) {
    db.prepare('DELETE FROM extracted_text WHERE document_id = ?').run(synced.docId);
    db.prepare(`
      UPDATE documents SET
        processing_status = 'pending',
        is_scanned = 0,
        ocr_status = 'pending',
        extracted_text_relative_path = '',
        updated_at = datetime('now')
      WHERE id = ?
    `).run(synced.docId);
  }

  // Also mirror to active non-local provider if configured
  const activeProv = getActiveStorageProvider();
  if (activeProv.provider_type !== 'local_vault' && synced) {
    try {
      const adapter = createStorageAdapter(activeProv);
      await adapter.putObject(synced.vaultRelativePath, params.pdfBuffer, 'application/pdf');
      db.prepare(`
        INSERT INTO storage_objects (
          document_id, provider_id, object_key, object_kind, file_size_bytes, sha256, verification_status, last_verified_at
        ) VALUES (?, ?, ?, 'pdf', ?, ?, 'verified', datetime('now'))
        ON CONFLICT(document_id, provider_id, object_kind) DO UPDATE SET
          file_size_bytes = excluded.file_size_bytes,
          sha256 = excluded.sha256,
          verification_status = 'verified',
          last_verified_at = datetime('now')
      `).run(synced.docId, activeProv.id, synced.vaultRelativePath, v.sizeBytes, v.sha256);
    } catch {
      // Keep local copy verified even if remote mirror fails transiently
    }
  }

  return { ok: true, sizeBytes: v.sizeBytes, pageCount: v.pageCount, sha256: v.sha256 };
}
