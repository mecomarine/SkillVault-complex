import fs from 'fs';
import { db } from '../db.ts';
import { renderGuidePdf } from '../pdf-engine.ts';
import {
  computeWordCountFromDigital,
  DIGITAL_STORAGE_DIR,
  PDF_STORAGE_DIR,
  readDigitalContentFromDisk,
  saveDigitalContentToDisk,
  verifyPdfOnDisk,
  type DigitalBookPackage,
} from '../storage.ts';
import { resolveConfinedPath } from '../security.ts';
import { compileBlueprintToManuscript, type GuideBlueprint } from './types.ts';
import { ALL_CATALOG_BOOKS, DUPLICATE_SLUG_MERGE_MAP } from './all-books.ts';
import { validateBookQuality, type ValidationContext } from './validator.ts';
import type { QualityStatus } from '../../src/types.ts';

export interface BatchDefinition {
  batchNumber: number;
  name: string;
  startIndex: number; // 0-based inclusive
  endIndex: number;   // 0-based inclusive
}

export interface SyncProgressSummary {
  total: number;
  published: number;
  failed: number;
  generatedNow: number;
  duplicatesCleaned: number;
}

export interface BatchRunResult {
  batchNumber: number;
  name: string;
  total: number;
  published: number;
  failed: number;
  generatedNow: number;
  failures: Array<{ slug: string; title: string; status: QualityStatus; issues: string[] }>;
}

const TOTAL_BOOKS = ALL_CATALOG_BOOKS.length;
const BATCH_COUNT = 8;

export const BATCH_DEFINITIONS: BatchDefinition[] = Array.from({ length: BATCH_COUNT }, (_, idx) => {
  const chunkSize = Math.ceil(TOTAL_BOOKS / BATCH_COUNT);
  const startIndex = idx * chunkSize;
  const endIndex = Math.min(TOTAL_BOOKS - 1, (idx + 1) * chunkSize - 1);
  return {
    batchNumber: idx + 1,
    name: `Batch ${idx + 1}: Guides #${startIndex + 1}–#${endIndex + 1}`,
    startIndex,
    endIndex,
  };
}).filter((b) => b.startIndex <= b.endIndex);

export function ensureCatalogBatchesSeeded() {
  const upsert = db.prepare(`
    INSERT INTO catalog_batches (batch_number, name, start_index, end_index, total_books, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(batch_number) DO UPDATE SET
      name = excluded.name,
      start_index = excluded.start_index,
      end_index = excluded.end_index,
      total_books = excluded.total_books
  `);
  for (const b of BATCH_DEFINITIONS) {
    upsert.run(b.batchNumber, b.name, b.startIndex, b.endIndex, b.endIndex - b.startIndex + 1);
  }
}

export function cleanupDuplicateCatalogRows(): number {
  let cleaned = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [dupSlug, canonicalSlug] of Object.entries(DUPLICATE_SLUG_MERGE_MAP)) {
      const dupRow = db.prepare('SELECT id FROM products WHERE slug = ?').get(dupSlug) as { id: number } | undefined;
      if (!dupRow) continue;

      const canonRow = db.prepare('SELECT id FROM products WHERE slug = ?').get(canonicalSlug) as { id: number } | undefined;
      if (canonRow) {
        db.prepare('UPDATE orders SET product_id = ? WHERE product_id = ?').run(canonRow.id, dupRow.id);

        const libRows = db
          .prepare('SELECT user_id, order_id, download_count, last_downloaded_at, is_saved, reading_progress_pct FROM library_access WHERE product_id = ?')
          .all(dupRow.id) as Array<{
          user_id: number;
          order_id: number | null;
          download_count: number;
          last_downloaded_at: string | null;
          is_saved: number;
          reading_progress_pct: number;
        }>;
        for (const lr of libRows) {
          db.prepare(`
            INSERT OR IGNORE INTO library_access (user_id, product_id, order_id, download_count, last_downloaded_at, is_saved, reading_progress_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(lr.user_id, canonRow.id, lr.order_id, lr.download_count, lr.last_downloaded_at, lr.is_saved, lr.reading_progress_pct);
        }
        db.prepare('DELETE FROM library_access WHERE product_id = ?').run(dupRow.id);

        const revRows = db.prepare('SELECT id, user_id FROM reviews WHERE product_id = ?').all(dupRow.id) as Array<{
          id: number;
          user_id: number;
        }>;
        for (const rr of revRows) {
          const existsCanon = db.prepare('SELECT id FROM reviews WHERE product_id = ? AND user_id = ?').get(canonRow.id, rr.user_id);
          if (!existsCanon) {
            db.prepare('UPDATE reviews SET product_id = ? WHERE id = ?').run(canonRow.id, rr.id);
          } else {
            db.prepare('DELETE FROM reviews WHERE id = ?').run(rr.id);
          }
        }
      }

      db.prepare('UPDATE digital_bookmarks SET product_slug = ? WHERE product_slug = ?').run(canonicalSlug, dupSlug);
      db.prepare('DELETE FROM reading_progress WHERE product_slug = ?').run(dupSlug);
      db.prepare('DELETE FROM generation_jobs WHERE product_id = ?').run(dupRow.id);
      db.prepare('DELETE FROM products WHERE id = ?').run(dupRow.id);
      cleaned++;

      for (const [dir, ext] of [
        [PDF_STORAGE_DIR, '.pdf'],
        [DIGITAL_STORAGE_DIR, '.json'],
      ] as const) {
        try {
          const file = resolveConfinedPath(dir, `${dupSlug}${ext}`);
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } catch {
          // ignore path cleanup error
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return cleaned;
}

export function buildDigitalPackageFromBlueprint(bp: GuideBlueprint, compiled?: ReturnType<typeof compileBlueprintToManuscript>): DigitalBookPackage {
  const manuscript = compiled || compileBlueprintToManuscript(bp);
  const chapters = manuscript.chapters.map((ch) => ({
    number: ch.number,
    title: ch.title,
    summary: ch.summary,
    paragraphs: [],
    sections: ch.sections.map((s, idx) => ({
      id: `ch-${ch.number}-sec-${idx + 1}`,
      heading: s.heading,
      paragraphs: s.paragraphs,
    })),
    checklist: ch.sections.flatMap((s) => s.checklist || []),
    keyTakeaways: ch.keyTakeaways,
  }));

  const pkg: DigitalBookPackage = {
    epigraph: `SkillVault Volume #${String(bp.guideNumber).padStart(3, '0')} — ${bp.author || 'SkillVault Editorial Team'}`,
    wordCount: 0,
    readingMinutes: 0,
    introduction: manuscript.introduction,
    whatYouLearn: manuscript.whatYouLearn,
    whoIsItFor: manuscript.whoIsItFor,
    chapters,
    illustrativeCaseStudy: manuscript.illustrativeCaseStudy,
    actionPlan30Days: manuscript.actionPlan30Days,
    conclusion: manuscript.conclusion,
    references: bp.references,
  };
  pkg.wordCount = computeWordCountFromDigital(pkg);
  pkg.readingMinutes = Math.max(8, Math.ceil(pkg.wordCount / 220));
  return pkg;
}

function buildSamplePreviewText(bp: GuideBlueprint): string {
  const ch1 = bp.chapters[0];
  const lines = [
    bp.introduction,
    '',
    `Chapter 1: ${ch1.title}`,
    ch1.coreMechanism,
    '',
    'Key Action Takeaways:',
    ...ch1.keyTakeaways.map((k, idx) => `${idx + 1}. ${k}`),
  ];
  return lines.join('\n').trim();
}

function buildValidationContextFromDb(): ValidationContext {
  const rows = db.prepare('SELECT slug, title, content_hash FROM products').all() as Array<{
    slug: string;
    title: string;
    content_hash: string;
  }>;
  const existingTitlesBySlug = new Map<string, string>();
  const existingHashesBySlug = new Map<string, string>();
  for (const r of rows) {
    existingTitlesBySlug.set(r.slug, r.title);
    if (r.content_hash) existingHashesBySlug.set(r.slug, r.content_hash);
  }
  return { existingTitlesBySlug, existingHashesBySlug };
}

export async function generateAndSyncGuide(
  bp: GuideBlueprint,
  options: boolean | { forceRegenerate?: boolean; batchNumber?: number; validationContext?: ValidationContext } = false
): Promise<{
  productId: number;
  verified: boolean;
  qualityStatus: QualityStatus;
  pageCount: number;
  sizeBytes: number;
  issues: string[];
}> {
  const forceRegenerate = typeof options === 'boolean' ? options : Boolean(options.forceRegenerate);
  const batchNumber = typeof options === 'object' ? options.batchNumber ?? 1 : 1;
  const validationContext = typeof options === 'object' ? options.validationContext : undefined;

  const productFormat = bp.productFormat || 'both';
  const needsPdf = productFormat === 'both' || productFormat === 'pdf_guide';
  const needsDigital = productFormat === 'both' || productFormat === 'digital_book';

  const pdfFilename = needsPdf ? `${bp.slug}.pdf` : '';
  const digitalFilename = needsDigital ? `${bp.slug}.json` : '';

  const existing = db.prepare('SELECT id, pdf_verified, cover_image FROM products WHERE slug = ?').get(bp.slug) as
    | { id: number; pdf_verified: number; cover_image: string }
    | undefined;

  const manuscript = compileBlueprintToManuscript(bp);
  const fullPkg = buildDigitalPackageFromBlueprint(bp, manuscript);

  let pdfVerification = needsPdf ? verifyPdfOnDisk(pdfFilename) : null;
  if (needsPdf && (forceRegenerate || !pdfVerification?.verified)) {
    await renderGuidePdf({
      slug: bp.slug,
      guideNumber: bp.guideNumber,
      categoryCode: bp.categoryCode,
      categoryName: bp.categoryName,
      coverPalette: bp.coverPalette,
      author: bp.author,
      manuscript,
      frameworkSteps: bp.frameworkSteps,
    });
    pdfVerification = verifyPdfOnDisk(pdfFilename);
  } else if (!needsPdf) {
    try {
      const leftoverPdf = resolveConfinedPath(PDF_STORAGE_DIR, `${bp.slug}.pdf`);
      if (fs.existsSync(leftoverPdf)) fs.unlinkSync(leftoverPdf);
    } catch {
      // ignore
    }
  }

  let digitalOnDisk: DigitalBookPackage | null = fullPkg;
  if (needsDigital) {
    const existingDisk = !forceRegenerate ? readDigitalContentFromDisk(digitalFilename) : null;
    if (!existingDisk || computeWordCountFromDigital(existingDisk) !== fullPkg.wordCount) {
      saveDigitalContentToDisk(digitalFilename, fullPkg);
    }
    digitalOnDisk = readDigitalContentFromDisk(digitalFilename) || fullPkg;
  } else {
    try {
      const leftoverDig = resolveConfinedPath(DIGITAL_STORAGE_DIR, `${bp.slug}.json`);
      if (fs.existsSync(leftoverDig)) fs.unlinkSync(leftoverDig);
    } catch {
      // ignore
    }
  }

  const validation = validateBookQuality({
    slug: bp.slug,
    title: bp.title,
    description: bp.description,
    productFormat,
    digitalReadingEnabled: needsDigital,
    manuscript,
    digitalPkg: digitalOnDisk,
    pdfVerification,
    context: validationContext,
  });

  if (validationContext) {
    validationContext.existingTitlesBySlug?.set(bp.slug, bp.title);
    if (validation.contentHash) {
      validationContext.existingHashesBySlug?.set(bp.slug, validation.contentHash);
    }
  }

  const isPublished = validation.status === 'Published';
  const outline = bp.chapters.map((ch) => ({
    number: ch.number,
    title: ch.title,
    summary: ch.summary,
    keyTakeaways: ch.keyTakeaways,
  }));

  const sampleText = buildSamplePreviewText(bp);
  const now = new Date().toISOString();
  const pubStatus = isPublished ? 'published' : 'draft';
  const genStatus = isPublished ? 'completed' : 'failed';
  const upStatus = needsPdf ? (pdfVerification?.verified ? 'uploaded' : 'failed') : isPublished ? 'uploaded' : 'failed';

  const palette = bp.coverPalette || 'emerald';
  const template = bp.coverTemplate || 'editorial_folio';
  const subcollection = bp.subcollection || 'classic';
  const author = bp.author || 'SkillVault Editorial Team';
  const subcategory = bp.subcategory || 'General';
  const storedDigitalJson = needsDigital ? JSON.stringify(digitalOnDisk) : '';
  const storedPdfVerified = needsPdf && pdfVerification?.verified ? 1 : 0;

  if (existing) {
    const keepCover = existing.cover_image && existing.cover_image.startsWith('/api/covers/') ? existing.cover_image : bp.coverImage;
    db.prepare(`
      UPDATE products SET
        guide_number = ?,
        title = ?,
        subtitle = ?,
        tagline = ?,
        category_slug = ?,
        category_name = ?,
        subcategory = ?,
        description = ?,
        what_you_learn = ?,
        who_is_it_for = ?,
        chapters_outline = ?,
        sample_preview_text = ?,
        price_ngn = ?,
        price_usd = ?,
        price_gbp = ?,
        cover_image = ?,
        pdf_filename = ?,
        pdf_storage_path = ?,
        pdf_size_bytes = ?,
        pdf_page_count = ?,
        pdf_sha256 = ?,
        pdf_verified = ?,
        product_format = ?,
        digital_filename = ?,
        digital_content_json = ?,
        digital_reading_enabled = ?,
        word_count = ?,
        subcollection = ?,
        cover_template = ?,
        cover_palette = ?,
        author = ?,
        publication_status = ?,
        generation_status = ?,
        upload_status = ?,
        download_verified_at = ?,
        is_featured = ?,
        is_free = ?,
        disclaimer = ?,
        references_json = ?,
        quality_status = ?,
        quality_report_json = ?,
        batch_number = ?,
        content_hash = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      bp.guideNumber,
      bp.title,
      bp.subtitle,
      bp.subtitle,
      bp.categorySlug,
      bp.categoryName,
      subcategory,
      bp.description,
      JSON.stringify(bp.whatYouLearn),
      JSON.stringify(bp.whoIsItFor),
      JSON.stringify(outline),
      sampleText,
      bp.priceNgn,
      bp.priceUsd,
      bp.priceGbp,
      keepCover,
      pdfFilename,
      needsPdf ? `storage/pdfs/${pdfFilename}` : '',
      pdfVerification?.sizeBytes || 0,
      pdfVerification?.pageCount || 0,
      pdfVerification?.sha256 || '',
      storedPdfVerified,
      productFormat,
      digitalFilename,
      storedDigitalJson,
      needsDigital ? 1 : 0,
      fullPkg.wordCount,
      subcollection,
      template,
      palette,
      author,
      pubStatus,
      genStatus,
      upStatus,
      isPublished ? now : null,
      bp.isFeatured ? 1 : 0,
      bp.isFree ? 1 : 0,
      bp.disclaimer,
      JSON.stringify(bp.references),
      validation.status,
      JSON.stringify(validation.report),
      batchNumber,
      validation.contentHash,
      existing.id
    );

    const existingJob = db.prepare('SELECT id FROM generation_jobs WHERE product_id = ?').get(existing.id) as
      | { id: number }
      | undefined;
    const errText = validation.report.issues.join('; ') || null;
    if (existingJob) {
      db.prepare(`
        UPDATE generation_jobs
        SET stage = ?, status = ?, progress_pct = ?, pdf_filename = ?, error_message = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        isPublished ? 'verified' : 'failed',
        isPublished ? 'completed' : 'failed',
        isPublished ? 100 : 0,
        pdfFilename || digitalFilename,
        errText,
        existingJob.id
      );
    } else {
      db.prepare(`
        INSERT INTO generation_jobs (product_id, title, category_slug, topic, stage, status, progress_pct, outline_json, pdf_filename, error_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        existing.id,
        bp.title,
        bp.categorySlug,
        bp.title,
        isPublished ? 'verified' : 'failed',
        isPublished ? 'completed' : 'failed',
        isPublished ? 100 : 0,
        JSON.stringify(outline),
        pdfFilename || digitalFilename,
        errText
      );
    }

    return {
      productId: existing.id,
      verified: isPublished,
      qualityStatus: validation.status,
      pageCount: pdfVerification?.pageCount || Math.max(8, Math.ceil(fullPkg.wordCount / 320)),
      sizeBytes: pdfVerification?.sizeBytes || 0,
      issues: validation.report.issues,
    };
  }

  const res = db.prepare(`
    INSERT INTO products (
      guide_number, slug, title, subtitle, tagline, category_slug, category_name, subcategory, description,
      what_you_learn, who_is_it_for, chapters_outline, sample_preview_text,
      price_ngn, price_usd, price_gbp, currency, cover_image,
      pdf_filename, pdf_storage_path, pdf_size_bytes, pdf_page_count, pdf_sha256, pdf_verified,
      product_format, digital_filename, digital_content_json, digital_reading_enabled, word_count,
      subcollection, cover_template, cover_palette, author,
      publication_status, generation_status, upload_status, download_verified_at,
      is_featured, is_free, disclaimer, references_json,
      quality_status, quality_report_json, batch_number, content_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NGN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    bp.guideNumber,
    bp.slug,
    bp.title,
    bp.subtitle,
    bp.subtitle,
    bp.categorySlug,
    bp.categoryName,
    subcategory,
    bp.description,
    JSON.stringify(bp.whatYouLearn),
    JSON.stringify(bp.whoIsItFor),
    JSON.stringify(outline),
    sampleText,
    bp.priceNgn,
    bp.priceUsd,
    bp.priceGbp,
    bp.coverImage,
    pdfFilename,
    needsPdf ? `storage/pdfs/${pdfFilename}` : '',
    pdfVerification?.sizeBytes || 0,
    pdfVerification?.pageCount || 0,
    pdfVerification?.sha256 || '',
    storedPdfVerified,
    productFormat,
    digitalFilename,
    storedDigitalJson,
    needsDigital ? 1 : 0,
    fullPkg.wordCount,
    subcollection,
    template,
    palette,
    author,
    pubStatus,
    genStatus,
    upStatus,
    isPublished ? now : null,
    bp.isFeatured ? 1 : 0,
    bp.isFree ? 1 : 0,
    bp.disclaimer,
    JSON.stringify(bp.references),
    validation.status,
    JSON.stringify(validation.report),
    batchNumber,
    validation.contentHash
  );

  const productId = Number(res.lastInsertRowid);
  db.prepare(`
    INSERT INTO generation_jobs (product_id, title, category_slug, topic, stage, status, progress_pct, outline_json, pdf_filename, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    productId,
    bp.title,
    bp.categorySlug,
    bp.title,
    isPublished ? 'verified' : 'failed',
    isPublished ? 'completed' : 'failed',
    isPublished ? 100 : 0,
    JSON.stringify(outline),
    pdfFilename || digitalFilename,
    validation.report.issues.join('; ') || null
  );

  return {
    productId,
    verified: isPublished,
    qualityStatus: validation.status,
    pageCount: pdfVerification?.pageCount || Math.max(8, Math.ceil(fullPkg.wordCount / 320)),
    sizeBytes: pdfVerification?.sizeBytes || 0,
    issues: validation.report.issues,
  };
}

let activeBatchSyncPromise: Promise<any> | null = null;
let activeBatchSyncLabel: string | null = null;

export function getCatalogBatchSyncStatus(): { running: boolean; activeLabel: string | null } {
  return {
    running: Boolean(activeBatchSyncPromise),
    activeLabel: activeBatchSyncLabel,
  };
}

function runWithBatchLock<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (activeBatchSyncPromise) {
    throw new Error(`Catalog batch synchronization (${activeBatchSyncLabel || 'active job'}) is already running.`);
  }
  activeBatchSyncLabel = label;
  const p = fn().finally(() => {
    activeBatchSyncPromise = null;
    activeBatchSyncLabel = null;
  });
  activeBatchSyncPromise = p;
  return p;
}

async function runSingleBatchInternal(batchNumber: number, forceRegenerate = false): Promise<BatchRunResult> {
  ensureCatalogBatchesSeeded();
  cleanupDuplicateCatalogRows();

  const def = BATCH_DEFINITIONS.find((b) => b.batchNumber === batchNumber);
  if (!def) {
    throw new Error(`Invalid batch number ${batchNumber}. Expected 1..${BATCH_DEFINITIONS.length}.`);
  }

  db.prepare(`UPDATE catalog_batches SET status = 'running', updated_at = datetime('now') WHERE batch_number = ?`).run(
    batchNumber
  );

  const slice = ALL_CATALOG_BOOKS.slice(def.startIndex, def.endIndex + 1);
  const validationContext = buildValidationContextFromDb();
  let published = 0;
  let failed = 0;
  let generatedNow = 0;
  let lastSlug = '';
  const failures: BatchRunResult['failures'] = [];

  for (const bp of slice) {
    const needsPdf = (bp.productFormat || 'both') !== 'digital_book';
    const preCheck = needsPdf ? verifyPdfOnDisk(`${bp.slug}.pdf`).verified : true;
    const result = await generateAndSyncGuide(bp, {
      forceRegenerate,
      batchNumber,
      validationContext,
    });
    if ((!preCheck || forceRegenerate) && result.verified) generatedNow++;
    if (result.verified) published++;
    else {
      failed++;
      failures.push({
        slug: bp.slug,
        title: bp.title,
        status: result.qualityStatus,
        issues: result.issues,
      });
    }
    lastSlug = bp.slug;
  }

  db.prepare(`
    UPDATE catalog_batches
    SET completed_books = ?, failed_books = ?, status = ?, last_completed_slug = ?, updated_at = datetime('now')
    WHERE batch_number = ?
  `).run(published, failed, failed === 0 ? 'completed' : 'completed_with_warnings', lastSlug, batchNumber);

  return {
    batchNumber,
    name: def.name,
    total: slice.length,
    published,
    failed,
    generatedNow,
    failures,
  };
}

export async function syncCatalogBatch(batchNumber: number, forceRegenerate = false): Promise<BatchRunResult> {
  return runWithBatchLock(`Batch ${batchNumber}`, () => runSingleBatchInternal(batchNumber, forceRegenerate));
}

export async function syncAllCatalogBatches(forceRegenerate = false): Promise<SyncProgressSummary & { batches: BatchRunResult[] }> {
  return runWithBatchLock('All Batches', async () => {
    ensureCatalogBatchesSeeded();
    const duplicatesCleaned = cleanupDuplicateCatalogRows();
    const batches: BatchRunResult[] = [];
    let published = 0;
    let failed = 0;
    let generatedNow = 0;

    for (const def of BATCH_DEFINITIONS) {
      const res = await runSingleBatchInternal(def.batchNumber, forceRegenerate);
      batches.push(res);
      published += res.published;
      failed += res.failed;
      generatedNow += res.generatedNow;
    }

    return {
      total: ALL_CATALOG_BOOKS.length,
      published,
      failed,
      generatedNow,
      duplicatesCleaned,
      batches,
    };
  });
}

export async function syncRemainingCatalogBatches(): Promise<{
  total: number;
  published: number;
  failed: number;
  generatedNow: number;
  batchesRun: number;
}> {
  return runWithBatchLock('Auto-Complete Remaining Batches', async () => {
    ensureCatalogBatchesSeeded();
    cleanupDuplicateCatalogRows();

    const rows = db
      .prepare('SELECT batch_number, status, completed_books, total_books FROM catalog_batches ORDER BY batch_number ASC')
      .all() as Array<{ batch_number: number; status: string; completed_books: number; total_books: number }>;

    let published = 0;
    let failed = 0;
    let generatedNow = 0;
    let batchesRun = 0;

    for (const def of BATCH_DEFINITIONS) {
      const row = rows.find((r) => r.batch_number === def.batchNumber);
      const needsRun =
        !row ||
        row.status !== 'completed' ||
        Number(row.completed_books || 0) < Number(row.total_books || 0);
      if (!needsRun) {
        published += Number(row.completed_books || 0);
        continue;
      }
      const res = await runSingleBatchInternal(def.batchNumber, false);
      published += res.published;
      failed += res.failed;
      generatedNow += res.generatedNow;
      batchesRun++;
    }

    return {
      total: ALL_CATALOG_BOOKS.length,
      published,
      failed,
      generatedNow,
      batchesRun,
    };
  });
}

export async function syncAllCatalogPdfs(forceRegenerate = false): Promise<SyncProgressSummary> {
  const res = await syncAllCatalogBatches(forceRegenerate);
  return {
    total: res.total,
    published: res.published,
    failed: res.failed,
    generatedNow: res.generatedNow,
    duplicatesCleaned: res.duplicatesCleaned,
  };
}

export function findBlueprintBySlug(slug: string): GuideBlueprint | undefined {
  return ALL_CATALOG_BOOKS.find((g) => g.slug === slug);
}
