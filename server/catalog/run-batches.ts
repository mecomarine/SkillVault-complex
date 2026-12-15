import { db } from '../db.ts';
import {
  BATCH_DEFINITIONS,
  cleanupDuplicateCatalogRows,
  ensureCatalogBatchesSeeded,
  syncCatalogBatch,
} from './sync.ts';

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const batchArgIdx = args.indexOf('--batch');
  const singleBatch = batchArgIdx >= 0 ? Number(args[batchArgIdx + 1]) : null;

  ensureCatalogBatchesSeeded();
  const cleaned = cleanupDuplicateCatalogRows();
  console.log(`[SkillVault Catalog] Duplicate rows cleaned: ${cleaned}`);

  const targets = singleBatch
    ? BATCH_DEFINITIONS.filter((b) => b.batchNumber === singleBatch)
    : BATCH_DEFINITIONS;

  if (targets.length === 0) {
    console.error(`No matching batch found for --batch ${singleBatch}`);
    process.exit(1);
  }

  let totalPublished = 0;
  let totalFailed = 0;
  let totalGeneratedNow = 0;

  for (const def of targets) {
    const start = Date.now();
    const res = await syncCatalogBatch(def.batchNumber, force);
    const secs = ((Date.now() - start) / 1000).toFixed(1);
    totalPublished += res.published;
    totalFailed += res.failed;
    totalGeneratedNow += res.generatedNow;
    console.log(
      `[Batch ${res.batchNumber}/8] ${res.name} -> published=${res.published}/${res.total}, failed=${res.failed}, builtNow=${res.generatedNow} (${secs}s)`
    );
    if (res.failures.length > 0) {
      for (const f of res.failures.slice(0, 10)) {
        console.warn(`  ! FAIL ${f.slug} (${f.status}): ${f.issues.join(' | ')}`);
      }
    }
  }

  const byCategory = db
    .prepare(
      `SELECT category_slug, COUNT(*) as total,
              SUM(CASE WHEN quality_status = 'Published' THEN 1 ELSE 0 END) as published
       FROM products
       GROUP BY category_slug
       ORDER BY category_slug`
    )
    .all() as Array<{ category_slug: string; total: number; published: number }>;

  const byFormat = db
    .prepare(
      `SELECT product_format, COUNT(*) as count
       FROM products
       WHERE publication_status = 'published'
       GROUP BY product_format`
    )
    .all() as Array<{ product_format: string; count: number }>;

  console.log('\n=== SUMMARY ===');
  console.log(`Batch run totals: published=${totalPublished}, failed=${totalFailed}, generatedNow=${totalGeneratedNow}`);
  console.log('By Category:');
  for (const row of byCategory) {
    console.log(`  - ${row.category_slug}: ${row.published}/${row.total} published`);
  }
  console.log('By Published Format:');
  for (const row of byFormat) {
    console.log(`  - ${row.product_format}: ${row.count}`);
  }

  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Batch runner failed:', err);
  process.exit(1);
});
