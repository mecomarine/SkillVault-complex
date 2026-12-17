import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Exports rows from local SQLite (data/skillvault.db) into chunked SQL files
 * ready for `npx wrangler d1 execute skillvault-db --remote --file=...`.
 * Run: npx tsx cloudflare/d1/export-sqlite-to-d1.ts
 */
const DB_PATH = path.resolve(process.cwd(), 'data', 'skillvault.db');
const OUT_DIR = path.resolve(process.cwd(), 'cloudflare', 'd1');

if (!fs.existsSync(DB_PATH)) {
  console.error('Local SQLite database not found at:', DB_PATH);
  process.exit(1);
}

const TABLES_IN_ORDER = [
  'platform_settings',
  'categories',
  'authors',
  'catalog_batches',
  'storage_providers',
  'users',
  'products',
  'documents',
  'document_versions',
  'managed_documents',
  'managed_document_versions',
  'storage_objects',
  'extracted_text',
  'universities',
  'courses',
  'course_recommendations',
  'discounts',
  'affiliates',
  'referral_clicks',
  'orders',
  'library_access',
  'saved_products',
  'reviews',
  'support_tickets',
  'reading_progress',
  'digital_bookmarks',
  'reading_history',
  'affiliate_commissions',
  'payout_requests',
  'ledger_accounts',
  'ledger_entries',
  'subscription_plans',
  'user_subscriptions',
  'refunds',
  'webhook_events',
  'content_reports',
  'audit_logs',
  'document_access_logs',
];

function escapeSqlValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? '1' : '0';
  const s = String(v).replace(/'/g, "''");
  return `'${s}'`;
}

// Clean stale export files so removed/renamed parts are never accidentally re-imported
for (const entry of fs.readdirSync(OUT_DIR)) {
  if (/^seed-export-part-\d+\.sql$/i.test(entry)) {
    fs.unlinkSync(path.join(OUT_DIR, entry));
  }
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });

try {
  const MAX_CHUNK_BYTES = 1800 * 1024; // ~1.8MB per SQL file to stay comfortably under Wrangler D1 request limits
  let partNum = 1;
  let currentSql = '-- SkillVault SQLite -> Cloudflare D1 Data Export\n';
  let totalRows = 0;

  const flushChunk = () => {
    const outFile = path.join(OUT_DIR, `seed-export-part-${String(partNum).padStart(3, '0')}.sql`);
    fs.writeFileSync(outFile, currentSql, 'utf8');
    console.log(`Wrote ${path.basename(outFile)} (${(Buffer.byteLength(currentSql) / 1024).toFixed(1)} KB)`);
    partNum++;
    currentSql = '-- SkillVault SQLite -> Cloudflare D1 Data Export (cont.)\n';
  };

  for (const table of TABLES_IN_ORDER) {
    const exists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
      .get(table);
    if (!exists) continue;

    const colsInfo = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    const cols = colsInfo.map((c) => c.name);
    if (cols.length === 0) continue;

    const rows = db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
    for (const row of rows) {
      const vals = cols.map((c) => escapeSqlValue(row[c]));
      const stmt = `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${vals.join(', ')});\n`;
      if (Buffer.byteLength(currentSql) + Buffer.byteLength(stmt) > MAX_CHUNK_BYTES && currentSql.length > 80) {
        flushChunk();
      }
      currentSql += stmt;
      totalRows++;
    }
  }

  if (currentSql.length > 80) {
    flushChunk();
  }

  console.log(`Export complete: ${totalRows} rows written across ${partNum - 1} SQL migration file(s).`);
} finally {
  db.close();
}
