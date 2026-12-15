import crypto from 'crypto';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import yauzl from 'yauzl';

function parseArg(prefix: string): string | undefined {
  const hit = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function resolveSafeTarget(baseDir: string, relParts: string[]): string {
  const joined = path.resolve(baseDir, ...relParts);
  const normalizedBase = path.resolve(baseDir);
  if (joined !== normalizedBase && !joined.startsWith(normalizedBase + path.sep)) {
    throw new Error(`Unsafe ZIP extraction path blocked: ${relParts.join('/')}`);
  }
  return joined;
}

async function extractZip(zipPath: string, targetRoot: string): Promise<{
  extractedCount: number;
  checksumMismatches: Array<{ file: string; expected: string; actual: string }>;
  corruptedPdfs: string[];
  pdfCount: number;
  digitalCount: number;
  coverCount: number;
  generalDocCount: number;
  versionCount: number;
  hasDbSnapshot: boolean;
  manifestDocuments: any[];
  manifestBooks: any[];
  manifestCategories: any[];
  manifestManagedDocs: any[];
  extractedHashes: Map<string, string>;
}> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Archive not found: ${zipPath}`);
  }

  const vaultRoot = path.join(targetRoot, 'storage', 'SKILLVAULT');
  const legacyPdfDir = path.join(targetRoot, 'storage', 'pdfs');
  const legacyDigitalDir = path.join(targetRoot, 'storage', 'digital');
  const legacyCoverDir = path.join(targetRoot, 'storage', 'covers');
  const dataDir = path.join(targetRoot, 'data');

  for (const d of [
    vaultRoot,
    path.join(vaultRoot, 'DOCUMENT_LIBRARY'),
    path.join(vaultRoot, 'BOOK_COVERS'),
    path.join(vaultRoot, 'DOCUMENT_PREVIEWS'),
    path.join(vaultRoot, 'GENERAL_DOCUMENTS'),
    path.join(vaultRoot, 'VERSIONS'),
    path.join(vaultRoot, 'EXPORT_MANIFESTS'),
    legacyPdfDir,
    legacyDigitalDir,
    legacyCoverDir,
    dataDir,
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  let manifestDocuments: any[] = [];
  let manifestBooks: any[] = [];
  let manifestCategories: any[] = [];
  let manifestManagedDocs: any[] = [];
  const expectedBackupShas = new Map<string, string>();

  const fileRecords: Array<{ entryName: string; sha256: string; size: number }> = [];
  const corruptedPdfs: string[] = [];
  const extractedHashes = new Map<string, string>();
  let pdfCount = 0;
  let digitalCount = 0;
  let coverCount = 0;
  let generalDocCount = 0;
  let versionCount = 0;
  let hasDbSnapshot = false;

  await new Promise<void>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err || new Error('Failed to open archive'));
        return;
      }

      zipfile.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (sErr, stream) => {
          if (sErr || !stream) {
            reject(sErr || new Error('Failed reading entry'));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          stream.on('error', reject);
          stream.on('end', () => {
            try {
              const data = Buffer.concat(chunks);
              const sha256 = crypto.createHash('sha256').update(data).digest('hex');
              const name = entry.fileName.replace(/\\/g, '/');
              fileRecords.push({ entryName: name, sha256, size: data.length });
              extractedHashes.set(name, sha256);

              if (name === 'MANIFEST/documents.json') {
                const parsed = JSON.parse(data.toString('utf8'));
                manifestDocuments = Array.isArray(parsed) ? parsed : parsed?.documents || [];
              } else if (name === 'MANIFEST/books.json') {
                const parsed = JSON.parse(data.toString('utf8'));
                manifestBooks = Array.isArray(parsed) ? parsed : parsed?.books || [];
              } else if (name === 'MANIFEST/categories.json') {
                const parsed = JSON.parse(data.toString('utf8'));
                manifestCategories = Array.isArray(parsed) ? parsed : parsed?.categories || [];
              } else if (name === 'MANIFEST/managed_documents.json') {
                const parsed = JSON.parse(data.toString('utf8'));
                manifestManagedDocs = Array.isArray(parsed) ? parsed : parsed?.documents || [];
              } else if (name === 'MANIFEST/backup_manifest.json') {
                const parsed = JSON.parse(data.toString('utf8'));
                for (const item of parsed?.entries || []) {
                  if (item.archivePath && item.sha256) {
                    expectedBackupShas.set(item.archivePath, item.sha256);
                  }
                }
              }

              if (name === 'DATABASE/skillvault.db') {
                fs.writeFileSync(resolveSafeTarget(dataDir, ['skillvault.db']), data);
                hasDbSnapshot = true;
              } else if (name.startsWith('MANIFEST/')) {
                const out = resolveSafeTarget(path.join(vaultRoot, 'EXPORT_MANIFESTS'), [path.basename(name)]);
                fs.writeFileSync(out, data);
              } else if (name.startsWith('PDFs/')) {
                const parts = name.split('/');
                const shelf = parts.length >= 3 ? path.basename(parts[1]) : 'General_Knowledge';
                const base = path.basename(name);
                if (data.subarray(0, 5).toString('ascii') !== '%PDF-' || data.length < 512) {
                  corruptedPdfs.push(name);
                }
                const shelfDir = resolveSafeTarget(path.join(vaultRoot, 'DOCUMENT_LIBRARY'), [shelf]);
                fs.mkdirSync(shelfDir, { recursive: true });
                fs.writeFileSync(resolveSafeTarget(shelfDir, [base]), data);
                fs.writeFileSync(resolveSafeTarget(legacyPdfDir, [base]), data);
                pdfCount++;
              } else if (name.startsWith('DIGITAL_BOOKS/')) {
                const parts = name.split('/');
                const shelf = parts.length >= 3 ? path.basename(parts[1]) : 'General_Knowledge';
                const base = path.basename(name);
                const shelfDir = resolveSafeTarget(path.join(vaultRoot, 'DOCUMENT_LIBRARY'), [shelf]);
                fs.mkdirSync(shelfDir, { recursive: true });
                fs.writeFileSync(resolveSafeTarget(shelfDir, [base]), data);
                fs.writeFileSync(resolveSafeTarget(legacyDigitalDir, [base]), data);
                digitalCount++;
              } else if (name.startsWith('BOOK_COVERS/')) {
                const base = path.basename(name);
                fs.writeFileSync(resolveSafeTarget(path.join(vaultRoot, 'BOOK_COVERS'), [base]), data);
                fs.writeFileSync(resolveSafeTarget(legacyCoverDir, [base]), data);
                coverCount++;
              } else if (name.startsWith('GENERAL_DOCUMENTS/')) {
                const base = path.basename(name);
                fs.writeFileSync(resolveSafeTarget(path.join(vaultRoot, 'GENERAL_DOCUMENTS'), [base]), data);
                generalDocCount++;
              } else if (name.startsWith('VERSIONS/')) {
                const parts = name.split('/');
                if (parts.length >= 3) {
                  const vDir = resolveSafeTarget(path.join(vaultRoot, 'VERSIONS'), [path.basename(parts[1])]);
                  fs.mkdirSync(vDir, { recursive: true });
                  fs.writeFileSync(resolveSafeTarget(vDir, [path.basename(parts[2])]), data);
                  versionCount++;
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

  const checksumMismatches: Array<{ file: string; expected: string; actual: string }> = [];

  for (const [archPath, expSha] of expectedBackupShas.entries()) {
    const act = extractedHashes.get(archPath);
    if (act && act !== expSha) {
      checksumMismatches.push({ file: archPath, expected: expSha, actual: act });
    }
  }

  for (const d of manifestDocuments) {
    if (!d.sha256) continue;
    const candidatePath = d.zipPath
      ? String(d.zipPath)
      : d.original_filename
        ? `PDFs/${d.folder_shelf || 'General_Knowledge'}/${d.original_filename}`
        : '';
    if (!candidatePath) continue;
    const act = extractedHashes.get(candidatePath);
    if (act && act !== d.sha256) {
      checksumMismatches.push({ file: candidatePath, expected: d.sha256, actual: act });
    }
  }

  for (const md of manifestManagedDocs) {
    if (!md.sha256 || !md.storage_rel_path) continue;
    const act = extractedHashes.get(md.storage_rel_path);
    if (act && act !== md.sha256) {
      checksumMismatches.push({ file: md.storage_rel_path, expected: md.sha256, actual: act });
    }
  }

  return {
    extractedCount: fileRecords.length,
    checksumMismatches,
    corruptedPdfs,
    pdfCount,
    digitalCount,
    coverCount,
    generalDocCount,
    versionCount,
    hasDbSnapshot,
    manifestDocuments,
    manifestBooks,
    manifestCategories,
    manifestManagedDocs,
    extractedHashes,
  };
}

async function main() {
  const zipArg = parseArg('--zip=');
  const targetArg = parseArg('--target=');
  if (!zipArg || !targetArg) {
    console.error('Usage: npm run vault:restore -- --zip=<path-to-export.zip> --target=<target-directory>');
    process.exit(1);
  }

  const zipPaths = zipArg.split(',').map((s) => path.resolve(s.trim())).filter(Boolean);
  const targetRoot = path.resolve(targetArg);
  fs.mkdirSync(targetRoot, { recursive: true });

  let totalExtracted = 0;
  let totalPdfs = 0;
  let totalDigital = 0;
  let totalCovers = 0;
  let totalGeneralDocs = 0;
  let totalVersions = 0;
  let hasDbSnapshot = false;
  const allMismatches: Array<{ file: string; expected: string; actual: string }> = [];
  const allCorruptedPdfs: string[] = [];
  let manifestDocuments: any[] = [];
  let manifestBooks: any[] = [];
  let manifestCategories: any[] = [];
  let manifestManagedDocs: any[] = [];
  const allHashes = new Map<string, string>();

  for (const zp of zipPaths) {
    const r = await extractZip(zp, targetRoot);
    totalExtracted += r.extractedCount;
    totalPdfs += r.pdfCount;
    totalDigital += r.digitalCount;
    totalCovers += r.coverCount;
    totalGeneralDocs += r.generalDocCount;
    totalVersions += r.versionCount;
    hasDbSnapshot = hasDbSnapshot || r.hasDbSnapshot;
    allMismatches.push(...r.checksumMismatches);
    allCorruptedPdfs.push(...r.corruptedPdfs);
    if (r.manifestDocuments.length > 0) manifestDocuments = r.manifestDocuments;
    if (r.manifestBooks.length > 0) manifestBooks = r.manifestBooks;
    if (r.manifestCategories.length > 0) manifestCategories = r.manifestCategories;
    if (r.manifestManagedDocs.length > 0) manifestManagedDocs = r.manifestManagedDocs;
    for (const [k, v] of r.extractedHashes.entries()) {
      allHashes.set(k, v);
    }
  }

  // Verify every manifest book PDF exists on disk in targetRoot
  const missingManifestBooks: string[] = [];
  for (const book of manifestBooks) {
    if (!book.pdf_filename) continue;
    const expectedLegacy = path.join(targetRoot, 'storage', 'pdfs', path.basename(book.pdf_filename));
    if (!fs.existsSync(expectedLegacy)) {
      missingManifestBooks.push(book.slug || book.pdf_filename);
    }
  }

  // Verify restored SQLite DB integrity or reconstruct minimal portable catalog DB from manifest
  let sqliteIntegrity = 'not_checked';
  const targetDbPath = path.join(targetRoot, 'data', 'skillvault.db');
  if (hasDbSnapshot && fs.existsSync(targetDbPath)) {
    const db = new DatabaseSync(targetDbPath, { readOnly: true });
    try {
      const integ = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      sqliteIntegrity = integ?.integrity_check || 'unknown';
    } finally {
      db.close();
    }
  } else if (manifestBooks.length > 0) {
    const db = new DatabaseSync(targetDbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS categories (slug TEXT PRIMARY KEY, name TEXT, description TEXT, cover_image TEXT, sort_order INTEGER);
      CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, guide_number INTEGER, slug TEXT UNIQUE, title TEXT, subtitle TEXT, category_slug TEXT, category_name TEXT, description TEXT, price_ngn REAL, price_usd REAL, price_gbp REAL, cover_image TEXT, pdf_filename TEXT, pdf_size_bytes INTEGER, pdf_page_count INTEGER, pdf_sha256 TEXT, publication_status TEXT, is_featured INTEGER, is_free INTEGER);
      CREATE TABLE IF NOT EXISTS documents (doc_uid TEXT PRIMARY KEY, product_id INTEGER, original_filename TEXT, folder_shelf TEXT, vault_relative_path TEXT, sha256 TEXT, file_size_bytes INTEGER);
      CREATE TABLE IF NOT EXISTS managed_documents (doc_uid TEXT PRIMARY KEY, title TEXT, file_format TEXT, original_filename TEXT, storage_rel_path TEXT, sha256 TEXT, file_size_bytes INTEGER, publication_status TEXT);
    `);
    const insCat = db.prepare('INSERT OR REPLACE INTO categories VALUES (?, ?, ?, ?, ?)');
    for (const c of manifestCategories) {
      insCat.run(
        String(c.slug || ''),
        String(c.name || ''),
        String(c.description || ''),
        String(c.cover_image || ''),
        Number(c.sort_order || 0)
      );
    }
    const insProd = db.prepare('INSERT OR REPLACE INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const b of manifestBooks) {
      insProd.run(
        Number(b.id || 0),
        Number(b.guide_number || 0),
        String(b.slug || ''),
        String(b.title || ''),
        String(b.subtitle || ''),
        String(b.category_slug || ''),
        String(b.category_name || ''),
        String(b.description || ''),
        Number(b.price_ngn || 0),
        Number(b.price_usd || 0),
        Number(b.price_gbp || 0),
        String(b.cover_image || ''),
        String(b.pdf_filename || ''),
        Number(b.pdf_size_bytes || 0),
        Number(b.pdf_page_count || 0),
        String(b.pdf_sha256 || ''),
        String(b.publication_status || 'published'),
        b.is_featured ? 1 : 0,
        b.is_free ? 1 : 0
      );
    }
    const insDoc = db.prepare('INSERT OR REPLACE INTO documents VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const d of manifestDocuments) {
      const uid = String(d.doc_uid || d.docUid || '');
      if (!uid) continue;
      if (d.kind && d.kind !== 'pdf') continue;
      const origName = String(d.original_filename || (d.zipPath ? path.basename(d.zipPath) : ''));
      const shelf = String(d.folder_shelf || (d.zipPath ? String(d.zipPath).split('/')[1] || 'General_Knowledge' : 'General_Knowledge'));
      const relPath = String(d.vault_relative_path || d.zipPath || '');
      insDoc.run(
        uid,
        Number(d.product_id ?? d.productId ?? 0),
        origName,
        shelf,
        relPath,
        String(d.sha256 || ''),
        Number(d.file_size_bytes ?? d.approxSize ?? 0)
      );
    }
    const insManaged = db.prepare('INSERT OR REPLACE INTO managed_documents VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const m of manifestManagedDocs) {
      insManaged.run(
        String(m.doc_uid || ''),
        String(m.title || ''),
        String(m.file_format || ''),
        String(m.original_filename || ''),
        String(m.storage_rel_path || m.archivePath || ''),
        String(m.sha256 || ''),
        Number(m.file_size_bytes || 0),
        String(m.publication_status || 'published')
      );
    }
    const integ = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    sqliteIntegrity = integ?.integrity_check || 'ok';
    db.close();
  }

  // Scan duplicate PDF hashes across extracted PDFs
  const pdfShaToPaths = new Map<string, string[]>();
  for (const [k, sha] of allHashes.entries()) {
    if (k.startsWith('PDFs/') && k.endsWith('.pdf')) {
      const list = pdfShaToPaths.get(sha) || [];
      list.push(k);
      pdfShaToPaths.set(sha, list);
    }
  }
  const duplicatePdfHashes = Array.from(pdfShaToPaths.entries())
    .filter(([, paths]) => paths.length > 1)
    .map(([sha, paths]) => ({ sha, paths }));

  const ok =
    allMismatches.length === 0 &&
    allCorruptedPdfs.length === 0 &&
    missingManifestBooks.length === 0 &&
    (sqliteIntegrity === 'ok' || sqliteIntegrity === 'not_checked');

  const report = {
    ok,
    verifiedAt: new Date().toISOString(),
    targetRoot,
    totalExtractedEntries: totalExtracted,
    counts: {
      pdfsRestored: totalPdfs,
      digitalBooksRestored: totalDigital,
      coversRestored: totalCovers,
      generalDocumentsRestored: totalGeneralDocs,
      versionArchivesRestored: totalVersions,
      manifestBooksExpected: manifestBooks.length,
      manifestDocumentsExpected: manifestDocuments.length,
      manifestManagedDocsExpected: manifestManagedDocs.length,
    },
    missingManifestBooksCount: missingManifestBooks.length,
    missingManifestBooks: missingManifestBooks.slice(0, 20),
    checksumMismatchesCount: allMismatches.length,
    checksumMismatches: allMismatches.slice(0, 20),
    corruptedPdfsCount: allCorruptedPdfs.length,
    corruptedPdfs: allCorruptedPdfs.slice(0, 20),
    duplicatePdfHashGroupsCount: duplicatePdfHashes.length,
    sqliteIntegrity,
  };

  fs.writeFileSync(path.join(targetRoot, 'RESTORE_VERIFICATION_REPORT.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
