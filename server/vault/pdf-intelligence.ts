import fs from 'fs';
import path from 'path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { db } from '../db.ts';
import { readDigitalContentFromDisk, type DigitalBookPackage } from '../storage.ts';
import { resolveProductPdfPath, syncProductToVault, VAULT_EXTRACTED_TEXT_DIR } from './vault-service.ts';

export interface ExtractedPageEntry {
  pageNumber: number;
  chapterLabel: string;
  textContent: string;
  wordCount: number;
}

export interface DocumentExtractionResult {
  documentId: number;
  productId: number;
  status: 'text_extracted' | 'ocr_needed' | 'failed';
  extractionMethod: 'pdf_text' | 'digital_manuscript' | 'none';
  pageCount: number;
  totalWords: number;
  isScanned: boolean;
  ocrStatus: 'not_needed' | 'ocr_needed' | 'completed';
  extractedTitle: string;
  extractedAuthor: string;
  extractedYear: number | null;
  error?: string;
}

function detectChapterLabel(text: string, fallback = ''): string {
  const m = text.match(/\b(?:CHAPTER|Chapter)\s+(\d{1,2})\s*[:.\-–]?\s*([^\n]{3,70})?/);
  if (m) {
    const num = m[1];
    const title = m[2] ? m[2].trim().slice(0, 60) : '';
    return title ? `Chapter ${num}: ${title}` : `Chapter ${num}`;
  }
  return fallback;
}

function parsePdfYear(creationDate: unknown): number | null {
  if (typeof creationDate !== 'string') return null;
  const m = creationDate.match(/D:(\d{4})/);
  if (m) {
    const yr = Number(m[1]);
    if (yr >= 1950 && yr <= 2100) return yr;
  }
  return null;
}

export async function extractDocumentIntelligence(productId: number): Promise<DocumentExtractionResult> {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
  if (!product) {
    throw new Error('Product not found');
  }

  let doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
  if (!doc) {
    syncProductToVault(productId);
    doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(productId) as any;
  }
  if (!doc) {
    throw new Error('Unable to register document in vault before extraction');
  }

  const jobInfo = db
    .prepare(`
      INSERT INTO document_processing_jobs (document_id, product_id, job_type, status, progress_pct, started_at)
      VALUES (?, ?, 'extract_text', 'running', 10, datetime('now'))
    `)
    .run(doc.id, productId);
  const jobId = Number(jobInfo.lastInsertRowid);

  try {
    const pdfPath = (product.product_format || 'both') !== 'digital_book' ? resolveProductPdfPath(product) : null;
    const pages: ExtractedPageEntry[] = [];
    let extractedTitle = '';
    let extractedAuthor = '';
    let extractedYear: number | null = null;
    let totalWords = 0;
    let pageCount = 0;
    let method: 'pdf_text' | 'digital_manuscript' | 'none' = 'none';

    if (pdfPath && fs.existsSync(pdfPath)) {
      const buf = fs.readFileSync(pdfPath);
      const pdfDoc = await getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
      pageCount = pdfDoc.numPages;

      try {
        const meta = await pdfDoc.getMetadata();
        const info = (meta?.info || {}) as Record<string, any>;
        extractedTitle = String(info.Title || '').trim();
        extractedAuthor = String(info.Author || '').trim();
        extractedYear = parsePdfYear(info.CreationDate);
      } catch {
        // Metadata optional
      }

      let activeChapter = '';
      for (let pNum = 1; pNum <= pageCount; pNum++) {
        const page = await pdfDoc.getPage(pNum);
        const textContent = await page.getTextContent();
        const rawText = textContent.items
          .map((item: any) => (typeof item?.str === 'string' ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();

        const detected = detectChapterLabel(rawText, activeChapter);
        if (detected) activeChapter = detected;

        const wordCount = rawText ? rawText.split(/\s+/).filter(Boolean).length : 0;
        totalWords += wordCount;

        if (rawText) {
          pages.push({
            pageNumber: pNum,
            chapterLabel: activeChapter,
            textContent: rawText,
            wordCount,
          });
        }
      }

      await (pdfDoc as unknown as { destroy?: () => Promise<void> }).destroy?.();
      method = 'pdf_text';

      // Detect scanned / image-only PDF honestly (and clear any stale extracted text from previous versions)
      if (pageCount > 0 && totalWords < 15) {
        db.prepare('DELETE FROM extracted_text WHERE document_id = ?').run(doc.id);
        const staleJson = path.join(VAULT_EXTRACTED_TEXT_DIR, `${product.slug}.json`);
        if (fs.existsSync(staleJson)) {
          try { fs.unlinkSync(staleJson); } catch {}
        }
        db.prepare(`
          UPDATE documents SET
            processing_status = 'ocr_needed',
            extraction_method = 'pdf_text',
            page_count = ?,
            extracted_title = ?,
            extracted_author = ?,
            extracted_year = ?,
            is_scanned = 1,
            ocr_status = 'ocr_needed',
            updated_at = datetime('now')
          WHERE id = ?
        `).run(pageCount, extractedTitle, extractedAuthor, extractedYear, doc.id);

        db.prepare(`
          UPDATE document_processing_jobs SET
            status = 'completed',
            progress_pct = 100,
            pages_processed = ?,
            total_pages = ?,
            error_message = 'No selectable text layer detected (scanned or image-only PDF). OCR needed before text search.',
            completed_at = datetime('now')
          WHERE id = ?
        `).run(pageCount, pageCount, jobId);

        return {
          documentId: doc.id,
          productId,
          status: 'ocr_needed',
          extractionMethod: 'pdf_text',
          pageCount,
          totalWords,
          isScanned: true,
          ocrStatus: 'ocr_needed',
          extractedTitle,
          extractedAuthor,
          extractedYear,
        };
      }
    } else {
      // Digital book manuscript indexing (preserving section labels instead of fake PDF page numbers)
      let pkg: DigitalBookPackage | null = null;
      if (product.digital_content_json && String(product.digital_content_json).length > 10) {
        try {
          pkg = JSON.parse(product.digital_content_json);
        } catch {
          pkg = null;
        }
      }
      if (!pkg && product.digital_filename) {
        pkg = readDigitalContentFromDisk(product.digital_filename);
      }

      if (pkg && Array.isArray(pkg.chapters) && pkg.chapters.length > 0) {
        method = 'digital_manuscript';
        extractedTitle = product.title;
        extractedAuthor = product.author || '';
        pkg.chapters.forEach((ch, idx) => {
          const sectionTexts = (ch.sections || []).flatMap((s) => [s.heading, ...(s.paragraphs || [])]);
          const combined = [ch.title, ch.summary, ...(ch.paragraphs || []), ...sectionTexts, ...(ch.keyTakeaways || [])]
            .filter(Boolean)
            .join('\n')
            .trim();
          const wc = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
          totalWords += wc;
          pages.push({
            pageNumber: idx + 1,
            chapterLabel: `Chapter ${ch.number}: ${ch.title}`,
            textContent: combined,
            wordCount: wc,
          });
        });
        pageCount = pages.length;
      }
    }

    if (pages.length === 0) {
      db.prepare(`
        UPDATE documents SET processing_status = 'failed', extraction_method = ?, updated_at = datetime('now') WHERE id = ?
      `).run(method, doc.id);
      db.prepare(`
        UPDATE document_processing_jobs SET status = 'failed', error_message = 'No extractable text or manuscript sections found.', completed_at = datetime('now') WHERE id = ?
      `).run(jobId);

      return {
        documentId: doc.id,
        productId,
        status: 'failed',
        extractionMethod: method,
        pageCount,
        totalWords: 0,
        isScanned: false,
        ocrStatus: 'not_needed',
        extractedTitle,
        extractedAuthor,
        extractedYear,
        error: 'No readable PDF or digital content available for extraction.',
      };
    }

    // Store extracted text in SQLite & separate EXTRACTED_TEXT folder (never modifies original PDF)
    db.prepare('DELETE FROM extracted_text WHERE document_id = ?').run(doc.id);
    const ins = db.prepare(`
      INSERT INTO extracted_text (document_id, product_id, page_number, chapter_label, text_content, word_count)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const pg of pages) {
      ins.run(doc.id, productId, pg.pageNumber, pg.chapterLabel, pg.textContent, pg.wordCount);
    }

    if (!fs.existsSync(VAULT_EXTRACTED_TEXT_DIR)) {
      fs.mkdirSync(VAULT_EXTRACTED_TEXT_DIR, { recursive: true });
    }
    const extractedFilename = `${product.slug}.json`;
    const extractedAbs = path.join(VAULT_EXTRACTED_TEXT_DIR, extractedFilename);
    fs.writeFileSync(
      extractedAbs,
      JSON.stringify(
        {
          docUid: doc.doc_uid,
          productId,
          slug: product.slug,
          extractionMethod: method,
          extractedTitle: extractedTitle || product.title,
          extractedAuthor: extractedAuthor || product.author,
          extractedYear,
          pageCount,
          totalWords,
          extractedAt: new Date().toISOString(),
          pages,
        },
        null,
        2
      ),
      'utf8'
    );

    const relTextPath = `EXTRACTED_TEXT/${extractedFilename}`;
    db.prepare(`
      UPDATE documents SET
        extracted_text_relative_path = ?,
        processing_status = 'text_extracted',
        extraction_method = ?,
        page_count = CASE WHEN page_count > 0 THEN page_count ELSE ? END,
        extracted_title = ?,
        extracted_author = ?,
        extracted_year = ?,
        is_scanned = 0,
        ocr_status = 'not_needed',
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      relTextPath,
      method,
      pageCount,
      extractedTitle || product.title,
      extractedAuthor || product.author || '',
      extractedYear,
      doc.id
    );

    if (extractedYear && !product.publication_year) {
      db.prepare('UPDATE products SET publication_year = ? WHERE id = ?').run(extractedYear, productId);
    }

    db.prepare(`
      UPDATE document_processing_jobs SET
        status = 'completed', progress_pct = 100, pages_processed = ?, total_pages = ?, completed_at = datetime('now')
      WHERE id = ?
    `).run(pageCount, pageCount, jobId);

    return {
      documentId: doc.id,
      productId,
      status: 'text_extracted',
      extractionMethod: method,
      pageCount,
      totalWords,
      isScanned: false,
      ocrStatus: 'not_needed',
      extractedTitle: extractedTitle || product.title,
      extractedAuthor: extractedAuthor || product.author || '',
      extractedYear,
    };
  } catch (err: any) {
    const msg = err?.message || 'Extraction error';
    db.prepare(`UPDATE documents SET processing_status = 'failed', updated_at = datetime('now') WHERE id = ?`).run(doc.id);
    db.prepare(`UPDATE document_processing_jobs SET status = 'failed', error_message = ?, completed_at = datetime('now') WHERE id = ?`).run(
      msg,
      jobId
    );
    return {
      documentId: doc.id,
      productId,
      status: 'failed',
      extractionMethod: 'none',
      pageCount: 0,
      totalWords: 0,
      isScanned: false,
      ocrStatus: 'not_needed',
      extractedTitle: '',
      extractedAuthor: '',
      extractedYear: null,
      error: msg,
    };
  }
}

export async function batchExtractPendingDocuments(limit = 25): Promise<{ processed: number; extracted: number; ocrNeeded: number; failed: number }> {
  const rows = db
    .prepare(`
      SELECT p.id
      FROM products p
      LEFT JOIN documents d ON d.product_id = p.id
      WHERE COALESCE(d.processing_status, 'pending') IN ('pending', 'failed')
      ORDER BY p.is_featured DESC, p.guide_number ASC
      LIMIT ?
    `)
    .all(Math.max(1, Math.min(200, limit))) as Array<{ id: number }>;

  let extracted = 0;
  let ocrNeeded = 0;
  let failed = 0;

  for (const row of rows) {
    const res = await extractDocumentIntelligence(row.id);
    if (res.status === 'text_extracted') extracted++;
    else if (res.status === 'ocr_needed') ocrNeeded++;
    else failed++;
  }

  return { processed: rows.length, extracted, ocrNeeded, failed };
}

export function buildSnippet(text: string, query: string): string {
  const lower = text.toLowerCase();
  const qLower = query.toLowerCase();
  const pos = lower.indexOf(qLower);
  if (pos === -1) return text.slice(0, 180) + (text.length > 180 ? '...' : '');
  const start = Math.max(0, pos - 60);
  const end = Math.min(text.length, pos + qLower.length + 120);
  return `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`;
}

export function searchInsideProductText(productId: number, query: string, limit = 15) {
  const q = query.trim();
  if (q.length < 2) return [];
  const doc = db.prepare('SELECT extraction_method FROM documents WHERE product_id = ?').get(productId) as
    | { extraction_method: string }
    | undefined;
  const rows = db
    .prepare(`
      SELECT page_number, chapter_label, text_content
      FROM extracted_text
      WHERE product_id = ? AND LOWER(text_content) LIKE ?
      ORDER BY page_number ASC
      LIMIT ?
    `)
    .all(productId, `%${q.toLowerCase()}%`, limit) as Array<{ page_number: number; chapter_label: string; text_content: string }>;

  return rows.map((r) => ({
    pageNumber: r.page_number,
    chapterLabel: r.chapter_label,
    isPdfPage: doc?.extraction_method === 'pdf_text',
    snippet: buildSnippet(r.text_content, q),
  }));
}
