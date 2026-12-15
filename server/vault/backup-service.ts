import { ZipArchive } from 'archiver';
import crypto from 'crypto';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import yauzl from 'yauzl';
import { db, DB_PATH, getSetting, recordAuditLog, setSetting } from '../db.ts';
import { COVER_STORAGE_DIR, DIGITAL_STORAGE_DIR, PDF_STORAGE_DIR, verifyPdfOnDisk } from '../storage.ts';
import { createStorageAdapter, type StorageProviderRecord } from './adapters.ts';
import { extractZipEntryBuffer, verifyZipArchiveEntries } from './export-service.ts';
import {
  getActiveStorageProvider,
  mapCategoryToVaultShelf,
  reconcileVaultInventory,
  resolveProductPdfPath,
  resolveVaultShelfFilePath,
  SKILLVAULT_ROOT,
  syncProductToVault,
  VAULT_BACKUP_ARCHIVES_DIR,
  VAULT_VERSIONS_DIR,
} from './vault-service.ts';

let schedulerHandle: NodeJS.Timeout | null = null;

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (c) => hash.update(c));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function getDerivedBackupEncryptionKey(): Buffer | null {
  const raw = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

export function isBackupEncryptionConfigured(): boolean {
  return Boolean(getDerivedBackupEncryptionKey());
}

function encryptBackupFileAesGcm(plainZipPath: string, encryptedOutPath: string, key: Buffer): void {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plainBuf = fs.readFileSync(plainZipPath);
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(encryptedOutPath, Buffer.concat([Buffer.from('SVENC1', 'ascii'), iv, tag, ciphertext]));
}

export function decryptBackupFileAesGcm(encryptedPath: string, plainZipOutPath: string, key: Buffer): void {
  const buf = fs.readFileSync(encryptedPath);
  if (buf.subarray(0, 6).toString('ascii') !== 'SVENC1' || buf.length < 35) {
    throw new Error('Encrypted backup header invalid.');
  }
  const iv = buf.subarray(6, 18);
  const tag = buf.subarray(18, 34);
  const ciphertext = buf.subarray(34);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(plainZipOutPath, plain);
}

function createSafeDbSnapshot(snapshotPath: string): void {
  const parent = path.dirname(snapshotPath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  if (fs.existsSync(snapshotPath)) {
    fs.unlinkSync(snapshotPath);
  }
  try {
    db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);
  } catch {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(DB_PATH, snapshotPath);
  }
}

export async function createPlatformBackup(options: {
  backupType?: 'manual' | 'scheduled';
  scheduleTier?: 'manual' | 'daily' | 'weekly' | 'monthly';
  targetProviderId?: number | null;
  createdBy?: string;
} = {}): Promise<any> {
  reconcileVaultInventory(false);
  const backupUid = `BKP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const backupDir = path.join(VAULT_BACKUP_ARCHIVES_DIR, backupUid);
  fs.mkdirSync(backupDir, { recursive: true });

  const backupType = options.backupType || 'manual';
  const scheduleTier = options.scheduleTier || 'manual';
  const activeProv = getActiveStorageProvider();
  const targetProviderId = options.targetProviderId || activeProv.id;

  db.prepare(`
    INSERT INTO backup_jobs (
      backup_uid, backup_type, schedule_tier, status, target_provider_id, created_by
    ) VALUES (?, ?, ?, 'running', ?, ?)
  `).run(backupUid, backupType, scheduleTier, targetProviderId, options.createdBy || 'admin');

  try {
    const dbSnapshotPath = path.join(backupDir, `skillvault_db_${backupUid}.db`);
    createSafeDbSnapshot(dbSnapshotPath);
    const dbSha = await sha256File(dbSnapshotPath);

    const archiveFile = path.join(backupDir, `SKILLVAULT_BACKUP_${backupUid}.zip`);
    const products = db.prepare('SELECT * FROM products ORDER BY id ASC').all() as any[];

    const manifestEntries: Array<{ kind: string; productId?: number; slug?: string; archivePath: string; sha256: string; sizeBytes: number }> = [
      {
        kind: 'database',
        archivePath: 'DATABASE/skillvault.db',
        sha256: dbSha,
        sizeBytes: fs.statSync(dbSnapshotPath).size,
      },
    ];

    const filesToZip: Array<{ sourcePath: string; zipPath: string }> = [
      { sourcePath: dbSnapshotPath, zipPath: 'DATABASE/skillvault.db' },
    ];

    for (const p of products) {
      const shelf = mapCategoryToVaultShelf(p.category_slug);
      if ((p.product_format || 'both') !== 'digital_book' && p.pdf_filename) {
        const pdfPath = resolveProductPdfPath(p);
        if (pdfPath && fs.existsSync(pdfPath)) {
          const hash = await sha256File(pdfPath);
          const zPath = `PDFs/${shelf}/${path.basename(p.pdf_filename)}`;
          filesToZip.push({ sourcePath: pdfPath, zipPath: zPath });
          manifestEntries.push({
            kind: 'pdf',
            productId: p.id,
            slug: p.slug,
            archivePath: zPath,
            sha256: hash,
            sizeBytes: fs.statSync(pdfPath).size,
          });
        }
      }
      if ((p.product_format || 'both') !== 'pdf_guide' && p.digital_filename) {
        const digPath = path.join(DIGITAL_STORAGE_DIR, path.basename(p.digital_filename));
        if (fs.existsSync(digPath)) {
          const hash = await sha256File(digPath);
          const zPath = `DIGITAL_BOOKS/${shelf}/${path.basename(p.digital_filename)}`;
          filesToZip.push({ sourcePath: digPath, zipPath: zPath });
          manifestEntries.push({
            kind: 'digital',
            productId: p.id,
            slug: p.slug,
            archivePath: zPath,
            sha256: hash,
            sizeBytes: fs.statSync(digPath).size,
          });
        }
      }
      if (p.cover_image && String(p.cover_image).startsWith('/api/covers/')) {
        const covName = path.basename(String(p.cover_image).slice('/api/covers/'.length));
        const covPath = path.join(COVER_STORAGE_DIR, covName);
        if (fs.existsSync(covPath)) {
          const hash = await sha256File(covPath);
          const zPath = `BOOK_COVERS/${covName}`;
          filesToZip.push({ sourcePath: covPath, zipPath: zPath });
          manifestEntries.push({
            kind: 'cover',
            productId: p.id,
            slug: p.slug,
            archivePath: zPath,
            sha256: hash,
            sizeBytes: fs.statSync(covPath).size,
          });
        }
      }
    }

    // Include standalone managed documents (PDF, DOCX, TXT, MD, JSON)
    const managedDocs = db.prepare('SELECT * FROM managed_documents ORDER BY id ASC').all() as any[];
    for (const md of managedDocs) {
      const absMd = path.resolve(SKILLVAULT_ROOT, md.storage_rel_path);
      if (absMd.startsWith(SKILLVAULT_ROOT + path.sep) && fs.existsSync(absMd)) {
        const hash = await sha256File(absMd);
        const zPath = `GENERAL_DOCUMENTS/${md.doc_uid}_${path.basename(md.original_filename)}`;
        filesToZip.push({ sourcePath: absMd, zipPath: zPath });
        manifestEntries.push({
          kind: 'managed_document',
          productId: md.id,
          slug: md.doc_uid,
          archivePath: zPath,
          sha256: hash,
          sizeBytes: fs.statSync(absMd).size,
        });
      }
    }

    // Include preserved version archives
    if (fs.existsSync(VAULT_VERSIONS_DIR)) {
      for (const vd of fs.readdirSync(VAULT_VERSIONS_DIR)) {
        const subAbs = path.join(VAULT_VERSIONS_DIR, vd);
        if (!fs.statSync(subAbs).isDirectory()) continue;
        for (const vf of fs.readdirSync(subAbs)) {
          const vfAbs = path.join(subAbs, vf);
          if (!fs.statSync(vfAbs).isFile()) continue;
          const hash = await sha256File(vfAbs);
          const zPath = `VERSIONS/${vd}/${vf}`;
          filesToZip.push({ sourcePath: vfAbs, zipPath: zPath });
          manifestEntries.push({
            kind: 'version_archive',
            slug: vd,
            archivePath: zPath,
            sha256: hash,
            sizeBytes: fs.statSync(vfAbs).size,
          });
        }
      }
    }

    const backupManifest = {
      backupUid,
      createdAt: new Date().toISOString(),
      backupType,
      scheduleTier,
      totalRecords: products.length,
      managedDocumentsCount: managedDocs.length,
      fileCount: manifestEntries.length,
      entries: manifestEntries,
    };
    const manifestBuffer = Buffer.from(JSON.stringify(backupManifest, null, 2), 'utf8');
    const manifestSha = crypto.createHash('sha256').update(manifestBuffer).digest('hex');

    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(archiveFile);
      const archive = new ZipArchive({ zlib: { level: 6 } });
      out.on('close', () => resolve());
      out.on('error', reject);
      archive.on('error', reject);
      archive.pipe(outputStream(out));
      for (const f of filesToZip) {
        archive.file(f.sourcePath, { name: f.zipPath });
      }
      archive.append(manifestBuffer, { name: 'MANIFEST/backup_manifest.json' });
      archive.finalize().catch(reject);
    });

    const zipCheck = await verifyZipArchiveEntries(archiveFile);
    if (!zipCheck.valid) {
      throw new Error(`Backup archive integrity verification failed: ${zipCheck.error || 'empty zip'}`);
    }

    // Optional AES-256-GCM encryption at rest when BACKUP_ENCRYPTION_KEY is configured
    let finalArchiveFile = archiveFile;
    let encryptedFlag = 0;
    const encKey = getDerivedBackupEncryptionKey();
    if (encKey) {
      const encPath = `${archiveFile}.enc`;
      encryptBackupFileAesGcm(archiveFile, encPath, encKey);
      fs.unlinkSync(archiveFile);
      finalArchiveFile = encPath;
      encryptedFlag = 1;
    }

    const targetProv = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(targetProviderId) as StorageProviderRecord | undefined;
    if (targetProv && targetProv.provider_type !== 'local_vault' && targetProv.is_active) {
      const adapter = createStorageAdapter(targetProv);
      await adapter.putObject(
        `BACKUP_ARCHIVES/${backupUid}/${path.basename(finalArchiveFile)}`,
        fs.readFileSync(finalArchiveFile),
        encryptedFlag ? 'application/octet-stream' : 'application/zip'
      );
    }

    const totalSize = fs.statSync(finalArchiveFile).size;
    const relArchive = path.relative(SKILLVAULT_ROOT, finalArchiveFile).replace(/\\/g, '/');
    const relSnap = path.relative(SKILLVAULT_ROOT, dbSnapshotPath).replace(/\\/g, '/');

    db.prepare(`
      UPDATE backup_jobs SET
        status = 'verified',
        archive_path = ?,
        db_snapshot_path = ?,
        manifest_sha256 = ?,
        file_count = ?,
        total_size_bytes = ?,
        verified_ok = 1,
        encrypted = ?,
        completed_at = datetime('now')
      WHERE backup_uid = ?
    `).run(relArchive, relSnap, manifestSha, manifestEntries.length, totalSize, encryptedFlag, backupUid);

    setSetting('last_backup_at', new Date().toISOString());
    recordAuditLog({
      actorRole: options.createdBy || 'admin',
      action: 'backup_created_and_verified',
      targetType: 'backup_job',
      targetId: backupUid,
      details: { fileCount: manifestEntries.length, totalSize, backupType, scheduleTier, encrypted: Boolean(encryptedFlag) },
    });

    return db.prepare('SELECT * FROM backup_jobs WHERE backup_uid = ?').get(backupUid);
  } catch (err: any) {
    db.prepare(`
      UPDATE backup_jobs SET status = 'failed', error_message = ?, completed_at = datetime('now') WHERE backup_uid = ?
    `).run(err?.message || 'Backup failed', backupUid);
    throw err;
  }
}

function outputStream(s: fs.WriteStream): fs.WriteStream {
  return s;
}

export function resolveReadableBackupZipPath(backupUid: string): { zipPath: string; cleanupTemp?: string } {
  const bkp = db.prepare('SELECT * FROM backup_jobs WHERE backup_uid = ?').get(backupUid) as any;
  if (!bkp || !bkp.archive_path) {
    throw new Error('Backup job or archive path not found.');
  }
  const absPath = path.resolve(SKILLVAULT_ROOT, bkp.archive_path);
  if (!absPath.startsWith(SKILLVAULT_ROOT + path.sep) || !fs.existsSync(absPath)) {
    throw new Error('Backup archive file missing from disk.');
  }
  if (absPath.endsWith('.enc') || Number(bkp.encrypted) === 1) {
    const key = getDerivedBackupEncryptionKey();
    if (!key) {
      throw new Error('Backup archive is encrypted. Configure BACKUP_ENCRYPTION_KEY to decrypt it.');
    }
    const tmpZip = path.join(os.tmpdir(), `sv_dec_${backupUid}_${Date.now()}.zip`);
    decryptBackupFileAesGcm(absPath, tmpZip, key);
    return { zipPath: tmpZip, cleanupTemp: tmpZip };
  }
  return { zipPath: absPath };
}

export async function runNonDestructiveBackupVerificationTest(backupUid?: string): Promise<{
  ok: boolean;
  backupUid: string;
  testedAt: string;
  verifiedFiles: number;
  checksumMismatches: number;
  missingManifestFiles: number;
  sqliteIntegrity: string;
  dbRowCounts: Record<string, number>;
  samplePdfsChecked: number;
  samplePdfsValid: number;
  error?: string;
}> {
  const targetRow = backupUid
    ? (db.prepare('SELECT * FROM backup_jobs WHERE backup_uid = ?').get(backupUid) as any)
    : (db.prepare("SELECT * FROM backup_jobs WHERE status IN ('completed', 'verified') ORDER BY id DESC LIMIT 1").get() as any);

  if (!targetRow) {
    throw new Error('No completed backup found to test.');
  }

  const testedAt = new Date().toISOString();
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), `sv-restore-test-${targetRow.backup_uid}-`));
  let cleanupDecrypted: string | undefined;

  try {
    const resolved = resolveReadableBackupZipPath(targetRow.backup_uid);
    cleanupDecrypted = resolved.cleanupTemp;
    const zipPath = resolved.zipPath;

    const zipCheck = await verifyZipArchiveEntries(zipPath);
    if (!zipCheck.valid) {
      throw new Error(zipCheck.error || 'Backup ZIP unreadable.');
    }

    const manifestBuf = await extractZipEntryBuffer(zipPath, 'MANIFEST/backup_manifest.json');
    const manifest = JSON.parse(manifestBuf.toString('utf8')) as {
      entries: Array<{ kind: string; archivePath: string; sha256: string; sizeBytes: number }>;
    };

    const manifestMap = new Map<string, string>();
    for (const e of manifest.entries || []) {
      manifestMap.set(e.archivePath, e.sha256);
    }

    let verifiedFiles = 0;
    let checksumMismatches = 0;
    let samplePdfsChecked = 0;
    let samplePdfsValid = 0;
    const seenEntries = new Set<string>();
    const dbTempFile = path.join(sandboxDir, 'skillvault_restored.db');

    await new Promise<void>((resolve, reject) => {
      yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
        if (err || !zipfile) {
          reject(err || new Error('Failed opening ZIP'));
          return;
        }
        zipfile.on('entry', (entry) => {
          if (/\/$/.test(entry.fileName)) {
            zipfile.readEntry();
            return;
          }
          seenEntries.add(entry.fileName);
          zipfile.openReadStream(entry, (sErr, readStream) => {
            if (sErr || !readStream) {
              reject(sErr || new Error('Stream error'));
              return;
            }
            const chunks: Buffer[] = [];
            readStream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            readStream.on('error', reject);
            readStream.on('end', () => {
              try {
                const data = Buffer.concat(chunks);
                const expectedSha = manifestMap.get(entry.fileName);
                if (expectedSha) {
                  const actualSha = crypto.createHash('sha256').update(data).digest('hex');
                  if (actualSha === expectedSha) {
                    verifiedFiles++;
                  } else {
                    checksumMismatches++;
                  }
                }
                if (entry.fileName === 'DATABASE/skillvault.db') {
                  fs.writeFileSync(dbTempFile, data);
                }
                if (entry.fileName.startsWith('PDFs/') && entry.fileName.endsWith('.pdf') && samplePdfsChecked < 25) {
                  samplePdfsChecked++;
                  if (data.subarray(0, 5).toString('ascii') === '%PDF-' && data.length > 1024) {
                    samplePdfsValid++;
                  }
                }
                zipfile.readEntry();
              } catch (e) {
                reject(e);
              }
            });
          });
        });
        zipfile.on('end', () => resolve());
        zipfile.on('error', reject);
        zipfile.readEntry();
      });
    });

    let missingManifestFiles = 0;
    for (const archPath of manifestMap.keys()) {
      if (!seenEntries.has(archPath)) {
        missingManifestFiles++;
      }
    }

    let sqliteIntegrity = 'missing_db_snapshot';
    const dbRowCounts: Record<string, number> = {};
    if (fs.existsSync(dbTempFile)) {
      const testDb = new DatabaseSync(dbTempFile, { readOnly: true });
      try {
        const integ = testDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
        sqliteIntegrity = integ?.integrity_check || 'unknown';
        for (const tbl of ['products', 'users', 'orders', 'affiliates', 'documents', 'managed_documents']) {
          try {
            const c = testDb.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number };
            dbRowCounts[tbl] = Number(c?.c || 0);
          } catch {
            dbRowCounts[tbl] = 0;
          }
        }
      } finally {
        testDb.close();
      }
    }

    const ok =
      checksumMismatches === 0 &&
      missingManifestFiles === 0 &&
      sqliteIntegrity === 'ok' &&
      samplePdfsChecked === samplePdfsValid;

    const summary = {
      ok,
      backupUid: targetRow.backup_uid,
      testedAt,
      verifiedFiles,
      checksumMismatches,
      missingManifestFiles,
      sqliteIntegrity,
      dbRowCounts,
      samplePdfsChecked,
      samplePdfsValid,
    };

    setSetting('last_restoration_test_at', testedAt);
    setSetting('last_restoration_test_status', ok ? 'passed' : 'failed');
    setSetting('last_restoration_test_summary', JSON.stringify(summary));
    db.prepare('UPDATE backup_jobs SET verification_report_json = ? WHERE backup_uid = ?').run(
      JSON.stringify(summary),
      targetRow.backup_uid
    );

    recordAuditLog({
      actorRole: 'admin',
      action: ok ? 'backup_test_restore_passed' : 'backup_test_restore_failed',
      targetType: 'backup_job',
      targetId: targetRow.backup_uid,
      details: summary,
    });

    return summary;
  } catch (err: any) {
    const failedSummary = {
      ok: false,
      backupUid: targetRow.backup_uid,
      testedAt,
      verifiedFiles: 0,
      checksumMismatches: 0,
      missingManifestFiles: 0,
      sqliteIntegrity: 'error',
      dbRowCounts: {},
      samplePdfsChecked: 0,
      samplePdfsValid: 0,
      error: err?.message || 'Restoration verification failed',
    };
    setSetting('last_restoration_test_at', testedAt);
    setSetting('last_restoration_test_status', 'failed');
    setSetting('last_restoration_test_summary', JSON.stringify(failedSummary));
    return failedSummary;
  } finally {
    if (cleanupDecrypted && fs.existsSync(cleanupDecrypted)) {
      fs.unlinkSync(cleanupDecrypted);
    }
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

export function getBackupStatusOverview() {
  const lastVerified = db
    .prepare("SELECT * FROM backup_jobs WHERE status IN ('completed', 'verified') ORDER BY id DESC LIMIT 1")
    .get() as any;
  const lastAny = db.prepare('SELECT * FROM backup_jobs ORDER BY id DESC LIMIT 1').get() as any;
  const failedRecent = db
    .prepare("SELECT COUNT(*) as cnt FROM backup_jobs WHERE status = 'failed' AND datetime(created_at) >= datetime('now', '-7 days')")
    .get() as { cnt: number };

  const scheduleTier = getSetting('backup_schedule_tier', 'weekly');
  const lastBackupAt = lastVerified?.completed_at || getSetting('last_backup_at', '') || null;
  const lastTestAt = getSetting('last_restoration_test_at', '') || null;
  const lastTestStatus = getSetting('last_restoration_test_status', 'never_run');
  let lastTestSummary = null;
  try {
    const raw = getSetting('last_restoration_test_summary', '{}');
    lastTestSummary = raw && raw !== '{}' ? JSON.parse(raw) : null;
  } catch {
    lastTestSummary = null;
  }

  let overdueWarning = false;
  if (scheduleTier !== 'manual' && lastBackupAt) {
    const ageMs = Date.now() - new Date(lastBackupAt).getTime();
    const limitMs = scheduleTier === 'daily' ? 48 * 3600 * 1000 : scheduleTier === 'monthly' ? 35 * 24 * 3600 * 1000 : 10 * 24 * 3600 * 1000;
    if (ageMs > limitMs) overdueWarning = true;
  }

  const alerts: Array<{ level: 'warning' | 'error' | 'info'; message: string }> = [];
  if (!lastVerified) {
    alerts.push({ level: 'warning', message: 'No verified platform backup has been completed yet. Run a manual backup now.' });
  }
  if (lastAny?.status === 'failed') {
    alerts.push({ level: 'error', message: `Most recent backup (${lastAny.backup_uid}) failed: ${lastAny.error_message || 'Unknown error'}` });
  }
  if (Number(failedRecent?.cnt || 0) > 0 && lastAny?.status !== 'failed') {
    alerts.push({ level: 'warning', message: `${failedRecent.cnt} backup job(s) failed in the last 7 days.` });
  }
  if (overdueWarning) {
    alerts.push({ level: 'warning', message: `Scheduled ${scheduleTier} backup is overdue.` });
  }
  if (lastTestStatus === 'never_run') {
    alerts.push({ level: 'info', message: 'Run a non-destructive Test Restore to verify archive integrity end to end.' });
  } else if (lastTestStatus === 'failed') {
    alerts.push({ level: 'error', message: 'Latest non-destructive restoration verification failed. Inspect backup details immediately.' });
  }

  return {
    scheduleTier,
    encryptionEnabled: isBackupEncryptionConfigured(),
    lastBackupAt,
    lastBackupUid: lastVerified?.backup_uid || null,
    lastBackupFilesCount: Number(lastVerified?.file_count || 0),
    lastBackupSizeBytes: Number(lastVerified?.total_size_bytes || 0),
    lastBackupVerified: Boolean(lastVerified?.verified_ok),
    lastBackupEncrypted: Boolean(lastVerified?.encrypted),
    lastRestorationTestAt: lastTestAt,
    lastRestorationTestStatus: lastTestStatus,
    lastRestorationTestSummary: lastTestSummary,
    failedRecentCount: Number(failedRecent?.cnt || 0),
    alerts,
  };
}

export async function restoreFromBackupArchive(params: {
  backupUid?: string;
  zipPath?: string;
  targetProviderId?: number | null;
  confirmOverwrite: boolean;
  actor?: string;
}): Promise<{ restoredFiles: number; verifiedChecksums: number; preRestoreBackupUid: string }> {
  if (!params.confirmOverwrite) {
    throw new Error('Explicit overwrite confirmation is required before restoring a backup.');
  }

  let archivePath = params.zipPath || '';
  let cleanupDecrypted: string | undefined;
  if (params.backupUid) {
    const resPath = resolveReadableBackupZipPath(params.backupUid);
    archivePath = resPath.zipPath;
    cleanupDecrypted = resPath.cleanupTemp;
  }
  if (!archivePath || !fs.existsSync(archivePath)) {
    throw new Error('Backup ZIP archive file does not exist on disk.');
  }

  try {
    const zipCheck = await verifyZipArchiveEntries(archivePath);
    if (!zipCheck.valid) {
      throw new Error(`Backup archive failed integrity verification: ${zipCheck.error}`);
    }

    const safetyUid = `PRE-RESTORE-${Date.now().toString(36).toUpperCase()}`;
    const safetyDir = path.join(VAULT_BACKUP_ARCHIVES_DIR, safetyUid);
    fs.mkdirSync(safetyDir, { recursive: true });
    createSafeDbSnapshot(path.join(safetyDir, `pre_restore_${safetyUid}.db`));

    const manifestMap = new Map<string, string>();
    const hasBackupManifest = zipCheck.entries.includes('MANIFEST/backup_manifest.json');
    const hasExportManifest = zipCheck.entries.includes('MANIFEST/documents.json');
    if (hasBackupManifest) {
      const buf = await extractZipEntryBuffer(archivePath, 'MANIFEST/backup_manifest.json');
      const parsed = JSON.parse(buf.toString('utf8'));
      for (const e of parsed.entries || []) {
        if (e.archivePath && e.sha256) manifestMap.set(e.archivePath, e.sha256);
      }
    } else if (hasExportManifest) {
      const buf = await extractZipEntryBuffer(archivePath, 'MANIFEST/documents.json');
      const parsed = JSON.parse(buf.toString('utf8'));
      for (const e of Array.isArray(parsed) ? parsed : []) {
        if (e.archivePath && e.sha256) manifestMap.set(e.archivePath, e.sha256);
      }
    }

    const targetProv = params.targetProviderId
      ? (db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(params.targetProviderId) as StorageProviderRecord | undefined)
      : undefined;
    const targetAdapter = targetProv && targetProv.provider_type !== 'local_vault' ? createStorageAdapter(targetProv) : null;

    let restoredFiles = 0;
    let verifiedChecksums = 0;

    await new Promise<void>((resolve, reject) => {
      yauzl.open(archivePath, { lazyEntries: true }, (err, zipfile) => {
        if (err || !zipfile) {
          reject(err || new Error('Unable to open backup ZIP'));
          return;
        }

        zipfile.on('entry', (entry) => {
          if (/\/$/.test(entry.fileName)) {
            zipfile.readEntry();
            return;
          }
          zipfile.openReadStream(entry, async (sErr, readStream) => {
            if (sErr || !readStream) {
              reject(sErr || new Error('Unable to read ZIP entry'));
              return;
            }
            const chunks: Buffer[] = [];
            readStream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            readStream.on('error', reject);
            readStream.on('end', async () => {
              try {
                const data = Buffer.concat(chunks);
                const expectedHash = manifestMap.get(entry.fileName);
                if (expectedHash) {
                  const actualHash = crypto.createHash('sha256').update(data).digest('hex');
                  if (actualHash !== expectedHash) {
                    throw new Error(`Checksum mismatch during restore for ${entry.fileName}`);
                  }
                  verifiedChecksums++;
                }

                if (entry.fileName.startsWith('PDFs/')) {
                  const parts = entry.fileName.split('/');
                  const shelf = parts.length >= 3 ? parts[1] : 'General_Knowledge';
                  const base = path.basename(entry.fileName);
                  const legacyPath = path.resolve(PDF_STORAGE_DIR, base);
                  if (legacyPath.startsWith(PDF_STORAGE_DIR + path.sep)) {
                    fs.writeFileSync(legacyPath, data);
                  }
                  const vaultPath = resolveVaultShelfFilePath(shelf, base);
                  fs.writeFileSync(vaultPath, data);
                  if (targetAdapter) {
                    await targetAdapter.putObject(`DOCUMENT_LIBRARY/${shelf}/${base}`, data, 'application/pdf');
                  }
                  restoredFiles++;
                } else if (entry.fileName.startsWith('DIGITAL_BOOKS/')) {
                  const parts = entry.fileName.split('/');
                  const shelf = parts.length >= 3 ? parts[1] : 'General_Knowledge';
                  const base = path.basename(entry.fileName);
                  const digPath = path.resolve(DIGITAL_STORAGE_DIR, base);
                  if (digPath.startsWith(DIGITAL_STORAGE_DIR + path.sep)) {
                    fs.writeFileSync(digPath, data);
                  }
                  const vaultPath = resolveVaultShelfFilePath(shelf, base);
                  fs.writeFileSync(vaultPath, data);
                  if (targetAdapter) {
                    await targetAdapter.putObject(`DOCUMENT_LIBRARY/${shelf}/${base}`, data, 'application/json');
                  }
                  restoredFiles++;
                } else if (entry.fileName.startsWith('BOOK_COVERS/')) {
                  const base = path.basename(entry.fileName);
                  const covPath = path.resolve(COVER_STORAGE_DIR, base);
                  if (covPath.startsWith(COVER_STORAGE_DIR + path.sep)) {
                    fs.writeFileSync(covPath, data);
                  }
                  restoredFiles++;
                } else if (entry.fileName.startsWith('VERSIONS/')) {
                  const parts = entry.fileName.split('/');
                  if (parts.length >= 3) {
                    const verDir = path.resolve(VAULT_VERSIONS_DIR, path.basename(parts[1]));
                    if (verDir.startsWith(VAULT_VERSIONS_DIR + path.sep)) {
                      fs.mkdirSync(verDir, { recursive: true });
                      fs.writeFileSync(path.join(verDir, path.basename(parts[2])), data);
                      restoredFiles++;
                    }
                  }
                }
                zipfile.readEntry();
              } catch (procErr) {
                reject(procErr);
              }
            });
          });
        });
        zipfile.on('end', () => resolve());
        zipfile.on('error', reject);
        zipfile.readEntry();
      });
    });

    const prods = db.prepare('SELECT id, pdf_filename FROM products').all() as Array<{ id: number; pdf_filename: string }>;
    for (const pr of prods) {
      if (pr.pdf_filename) {
        const v = verifyPdfOnDisk(pr.pdf_filename);
        if (v.verified) {
          db.prepare('UPDATE products SET pdf_verified = 1, pdf_size_bytes = ?, pdf_page_count = ?, pdf_sha256 = ? WHERE id = ?').run(
            v.sizeBytes,
            v.pageCount,
            v.sha256,
            pr.id
          );
        }
      }
      syncProductToVault(pr.id);
    }

    recordAuditLog({
      actorRole: params.actor || 'admin',
      action: 'backup_restored',
      targetType: 'backup',
      targetId: params.backupUid || path.basename(archivePath),
      details: { restoredFiles, verifiedChecksums, preRestoreBackupUid: safetyUid, targetProviderId: params.targetProviderId || null },
    });

    return { restoredFiles, verifiedChecksums, preRestoreBackupUid: safetyUid };
  } finally {
    if (cleanupDecrypted && fs.existsSync(cleanupDecrypted)) {
      fs.unlinkSync(cleanupDecrypted);
    }
  }
}

export function startBackupScheduler(): void {
  if (schedulerHandle) return;
  schedulerHandle = setInterval(() => {
    const tier = getSetting('backup_schedule_tier', 'weekly');
    if (tier === 'manual') return;
    const last = getSetting('last_backup_at', '');
    const lastMs = last ? new Date(last).getTime() : 0;
    const intervalMs =
      tier === 'daily'
        ? 24 * 3600 * 1000
        : tier === 'monthly'
          ? 30 * 24 * 3600 * 1000
          : 7 * 24 * 3600 * 1000;

    if (!lastMs || Date.now() - lastMs >= intervalMs) {
      createPlatformBackup({
        backupType: 'scheduled',
        scheduleTier: tier as 'daily' | 'weekly' | 'monthly',
        createdBy: 'scheduler',
      }).catch((err) => {
        console.error('[SkillVault] Scheduled backup failed:', err?.message || err);
      });
    }
  }, 60 * 60 * 1000);
}

