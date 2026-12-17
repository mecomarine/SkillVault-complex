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
  previewCount: number;
  generalDocCount: number;
  versionCount: number;
  hasDbSnapshot: boolean;
  manifestDocuments: any[];
  manifestBooks: any[];
  manifestCategories: any[];
  manifestManagedDocs: any[];
  manifestRelationships: any | null;
  expectedBackupShas: Map<string, string>;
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
  let manifestRelationships: any | null = null;
  const expectedBackupShas = new Map<string, string>();

  const fileRecords: Array<{ entryName: string; sha256: string; size: number }> = [];
  const corruptedPdfs: string[] = [];
  const extractedHashes = new Map<string, string>();
  let pdfCount = 0;
  let digitalCount = 0;
  let coverCount = 0;
  let previewCount = 0;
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
              } else if (name === 'MANIFEST/user_library_relationships.json') {
                manifestRelationships = JSON.parse(data.toString('utf8'));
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
              } else if (name.startsWith('PREVIEWS/')) {
                const base = path.basename(name);
                fs.writeFileSync(resolveSafeTarget(path.join(vaultRoot, 'DOCUMENT_PREVIEWS'), [base]), data);
                previewCount++;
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

  return {
    extractedCount: fileRecords.length,
    checksumMismatches: [],
    corruptedPdfs,
    pdfCount,
    digitalCount,
    coverCount,
    previewCount,
    generalDocCount,
    versionCount,
    hasDbSnapshot,
    manifestDocuments,
    manifestBooks,
    manifestCategories,
    manifestManagedDocs,
    manifestRelationships,
    expectedBackupShas,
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
  let totalPreviews = 0;
  let totalGeneralDocs = 0;
  let totalVersions = 0;
  let hasDbSnapshot = false;
  const allCorruptedPdfs: string[] = [];
  let manifestDocuments: any[] = [];
  let manifestBooks: any[] = [];
  let manifestCategories: any[] = [];
  let manifestManagedDocs: any[] = [];
  let manifestRelationships: any | null = null;
  const expectedBackupShas = new Map<string, string>();
  const allHashes = new Map<string, string>();

  for (const zp of zipPaths) {
    const r = await extractZip(zp, targetRoot);
    totalExtracted += r.extractedCount;
    totalPdfs += r.pdfCount;
    totalDigital += r.digitalCount;
    totalCovers += r.coverCount;
    totalPreviews += r.previewCount;
    totalGeneralDocs += r.generalDocCount;
    totalVersions += r.versionCount;
    hasDbSnapshot = hasDbSnapshot || r.hasDbSnapshot;
    allCorruptedPdfs.push(...r.corruptedPdfs);
    if (r.manifestDocuments.length > 0) manifestDocuments = r.manifestDocuments;
    if (r.manifestBooks.length > 0) manifestBooks = r.manifestBooks;
    if (r.manifestCategories.length > 0) manifestCategories = r.manifestCategories;
    if (r.manifestManagedDocs.length > 0) manifestManagedDocs = r.manifestManagedDocs;
    if (r.manifestRelationships) manifestRelationships = r.manifestRelationships;
    for (const [k, v] of r.expectedBackupShas.entries()) {
      expectedBackupShas.set(k, v);
    }
    for (const [k, v] of r.extractedHashes.entries()) {
      allHashes.set(k, v);
    }
  }

  // Verify SHA-256 checksums across all extracted ZIP volumes
  const allMismatches: Array<{ file: string; expected: string; actual: string }> = [];
  let verifiedChecksumsCount = 0;

  for (const [archPath, expSha] of expectedBackupShas.entries()) {
    const act = allHashes.get(archPath);
    if (!act || act !== expSha) {
      allMismatches.push({ file: archPath, expected: expSha, actual: act || 'MISSING_FROM_ARCHIVE' });
    } else {
      verifiedChecksumsCount++;
    }
  }

  for (const d of manifestDocuments) {
    if (!d.sha256) continue;
    const candidatePath = d.archivePath
      ? String(d.archivePath)
      : d.zipPath
        ? String(d.zipPath)
        : d.original_filename
          ? `PDFs/${d.folder_shelf || 'General_Knowledge'}/${d.original_filename}`
          : '';
    if (!candidatePath) continue;
    const act = allHashes.get(candidatePath);
    if (!act || act !== d.sha256) {
      allMismatches.push({ file: candidatePath, expected: d.sha256, actual: act || 'MISSING_FROM_ARCHIVE' });
    } else {
      verifiedChecksumsCount++;
    }
  }

  for (const md of manifestManagedDocs) {
    if (!md.sha256) continue;
    const key = md.archivePath || md.storage_rel_path;
    if (!key) continue;
    const act = allHashes.get(key);
    if (!act || act !== md.sha256) {
      allMismatches.push({ file: key, expected: md.sha256, actual: act || 'MISSING_FROM_ARCHIVE' });
    } else {
      verifiedChecksumsCount++;
    }
  }

  // Verify every manifest book PDF exists on disk in targetRoot (preserving original filenames)
  const missingManifestBooks: string[] = [];
  for (const book of manifestBooks) {
    if (!book.pdf_filename || book.product_format === 'digital_book') continue;
    const basePdf = path.basename(book.pdf_filename);
    const baseOrig = book.original_filename ? path.basename(book.original_filename) : basePdf;
    const shelf = book.folder_shelf || 'General_Knowledge';
    const found =
      fs.existsSync(path.join(targetRoot, 'storage', 'pdfs', basePdf)) ||
      fs.existsSync(path.join(targetRoot, 'storage', 'pdfs', baseOrig)) ||
      fs.existsSync(path.join(targetRoot, 'storage', 'SKILLVAULT', 'DOCUMENT_LIBRARY', shelf, baseOrig)) ||
      fs.existsSync(path.join(targetRoot, 'storage', 'SKILLVAULT', 'DOCUMENT_LIBRARY', shelf, basePdf));
    if (!found) {
      missingManifestBooks.push(book.slug || book.pdf_filename);
    }
  }

  // Verify restored SQLite DB integrity or reconstruct portable catalog & relationships DB from manifest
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
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT, nickname TEXT, email TEXT UNIQUE, role TEXT, status TEXT, preferred_currency TEXT, email_verified INTEGER, firebase_uid TEXT, reader_prefs_json TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS affiliates (id INTEGER PRIMARY KEY, user_id INTEGER, referral_code TEXT UNIQUE, country TEXT, bank_name TEXT, account_number TEXT, account_name TEXT, status TEXT, custom_commission_pct REAL, total_clicks INTEGER, created_at TEXT);
      CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, order_number TEXT UNIQUE, user_id INTEGER, product_id INTEGER, subscription_plan_id INTEGER, amount REAL, currency TEXT, base_amount_ngn REAL, discount_code TEXT, discount_amount REAL, payment_provider TEXT, payment_reference TEXT, payment_status TEXT, referral_code TEXT, affiliate_id INTEGER, verified_at TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS library_access (id INTEGER PRIMARY KEY, user_id INTEGER, product_id INTEGER, order_id INTEGER, granted_at TEXT, download_count INTEGER, last_downloaded_at TEXT, is_saved INTEGER, reading_progress_pct INTEGER);
      CREATE TABLE IF NOT EXISTS saved_products (id INTEGER PRIMARY KEY, user_id INTEGER, product_id INTEGER, created_at TEXT);
      CREATE TABLE IF NOT EXISTS reading_progress (id INTEGER PRIMARY KEY, user_id INTEGER, product_slug TEXT, current_page INTEGER, total_pages INTEGER, status TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS digital_bookmarks (id INTEGER PRIMARY KEY, user_id INTEGER, product_slug TEXT, chapter_index INTEGER, section_id TEXT, note TEXT, excerpt TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS subscription_plans (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, description TEXT, interval TEXT, price_ngn REAL, price_usd REAL, price_gbp REAL, paystack_plan_code TEXT, is_active INTEGER);
      CREATE TABLE IF NOT EXISTS user_subscriptions (id INTEGER PRIMARY KEY, user_id INTEGER, plan_id INTEGER, paystack_subscription_code TEXT, paystack_customer_code TEXT, payment_reference TEXT, status TEXT, current_period_start TEXT, current_period_end TEXT, auto_renew INTEGER);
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
      const arch = String(d.archivePath || d.zipPath || '');
      const origName = String(d.original_filename || (arch ? path.basename(arch) : ''));
      const shelf = String(d.folder_shelf || (arch ? arch.split('/')[1] || 'General_Knowledge' : 'General_Knowledge'));
      const relPath = String(d.vault_relative_path || arch || '');
      insDoc.run(
        uid,
        Number(d.product_id ?? d.productId ?? 0),
        origName,
        shelf,
        relPath,
        String(d.sha256 || ''),
        Number(d.file_size_bytes ?? d.sizeBytes ?? d.approxSize ?? 0)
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
    if (manifestRelationships) {
      const insUser = db.prepare('INSERT OR REPLACE INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const u of manifestRelationships.users || []) {
        insUser.run(
          Number(u.id),
          String(u.name || ''),
          String(u.nickname || ''),
          String(u.email || ''),
          String(u.role || 'customer'),
          String(u.status || 'active'),
          String(u.preferred_currency || 'NGN'),
          u.email_verified ? 1 : 0,
          String(u.firebase_uid || ''),
          String(u.reader_prefs_json || '{}'),
          String(u.created_at || '')
        );
      }
      const insAff = db.prepare('INSERT OR REPLACE INTO affiliates VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const a of manifestRelationships.affiliates || []) {
        insAff.run(
          Number(a.id),
          Number(a.user_id),
          String(a.referral_code || ''),
          String(a.country || 'Nigeria'),
          String(a.bank_name || ''),
          String(a.account_number || ''),
          String(a.account_name || ''),
          String(a.status || 'active'),
          a.custom_commission_pct ?? null,
          Number(a.total_clicks || 0),
          String(a.created_at || '')
        );
      }
      const insOrd = db.prepare('INSERT OR REPLACE INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const o of manifestRelationships.orders || []) {
        insOrd.run(
          Number(o.id),
          String(o.order_number || ''),
          Number(o.user_id),
          Number(o.product_id),
          o.subscription_plan_id ?? null,
          Number(o.amount || 0),
          String(o.currency || 'NGN'),
          Number(o.base_amount_ngn || 0),
          o.discount_code ?? null,
          Number(o.discount_amount || 0),
          String(o.payment_provider || 'paystack'),
          String(o.payment_reference || ''),
          String(o.payment_status || 'pending'),
          o.referral_code ?? null,
          o.affiliate_id ?? null,
          o.verified_at ?? null,
          String(o.created_at || '')
        );
      }
      const insAcc = db.prepare('INSERT OR REPLACE INTO library_access VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const la of manifestRelationships.library_access || []) {
        insAcc.run(
          Number(la.id),
          Number(la.user_id),
          Number(la.product_id),
          la.order_id ?? null,
          String(la.granted_at || ''),
          Number(la.download_count || 0),
          la.last_downloaded_at ?? null,
          la.is_saved ? 1 : 0,
          Number(la.reading_progress_pct || 0)
        );
      }
      const insSaved = db.prepare('INSERT OR REPLACE INTO saved_products VALUES (?, ?, ?, ?)');
      for (const sp of manifestRelationships.saved_products || []) {
        insSaved.run(Number(sp.id), Number(sp.user_id), Number(sp.product_id), String(sp.created_at || ''));
      }
      const insProg = db.prepare('INSERT OR REPLACE INTO reading_progress VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const rp of manifestRelationships.reading_progress || []) {
        insProg.run(
          Number(rp.id),
          Number(rp.user_id),
          String(rp.product_slug || ''),
          Number(rp.current_page || 1),
          Number(rp.total_pages || 1),
          String(rp.status || 'reading'),
          String(rp.updated_at || '')
        );
      }
      const insBm = db.prepare('INSERT OR REPLACE INTO digital_bookmarks VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const bm of manifestRelationships.digital_bookmarks || []) {
        insBm.run(
          Number(bm.id),
          Number(bm.user_id),
          String(bm.product_slug || ''),
          Number(bm.chapter_index || 0),
          String(bm.section_id || ''),
          String(bm.note || ''),
          String(bm.excerpt || ''),
          String(bm.created_at || '')
        );
      }
      const insPlan = db.prepare('INSERT OR REPLACE INTO subscription_plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const sp of manifestRelationships.subscription_plans || []) {
        insPlan.run(
          Number(sp.id),
          String(sp.slug || ''),
          String(sp.name || ''),
          String(sp.description || ''),
          String(sp.interval || 'monthly'),
          Number(sp.price_ngn || 0),
          Number(sp.price_usd || 0),
          Number(sp.price_gbp || 0),
          String(sp.paystack_plan_code || ''),
          sp.is_active ? 1 : 0
        );
      }
      const insSub = db.prepare('INSERT OR REPLACE INTO user_subscriptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const us of manifestRelationships.user_subscriptions || []) {
        insSub.run(
          Number(us.id),
          Number(us.user_id),
          Number(us.plan_id),
          String(us.paystack_subscription_code || ''),
          String(us.paystack_customer_code || ''),
          String(us.payment_reference || ''),
          String(us.status || 'active'),
          String(us.current_period_start || ''),
          String(us.current_period_end || ''),
          us.auto_renew ? 1 : 0
        );
      }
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
    verifiedChecksumsCount,
    counts: {
      pdfsRestored: totalPdfs,
      digitalBooksRestored: totalDigital,
      coversRestored: totalCovers,
      previewsRestored: totalPreviews,
      generalDocumentsRestored: totalGeneralDocs,
      versionArchivesRestored: totalVersions,
      manifestBooksExpected: manifestBooks.length,
      manifestDocumentsExpected: manifestDocuments.length,
      manifestManagedDocsExpected: manifestManagedDocs.length,
      usersRelationshipsRestored: manifestRelationships?.users?.length || 0,
      libraryAccessRestored: manifestRelationships?.library_access?.length || 0,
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
