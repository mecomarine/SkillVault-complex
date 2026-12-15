import crypto from 'crypto';
import type { GeneratedGuideManuscript } from '../gemini.ts';
import type { DigitalBookPackage, PdfVerificationResult } from '../storage.ts';
import type { QualityReport, QualityStatus } from '../../src/types.ts';

export const BANNED_FILLER_PHRASES = [
  'lorem ipsum',
  'insert text here',
  'todo:',
  'tbd',
  'coming soon',
  'placeholder content',
  'requires separating repeatable systems from short-term guesswork',
  'verify every item in the readiness checklist below against your current workspace',
];

export interface ValidationContext {
  existingTitlesBySlug?: Map<string, string>;
  existingHashesBySlug?: Map<string, string>;
}

export interface BookValidationInput {
  slug: string;
  title: string;
  description: string;
  productFormat: 'pdf_guide' | 'digital_book' | 'both';
  digitalReadingEnabled: boolean;
  manuscript?: GeneratedGuideManuscript;
  digitalPkg?: DigitalBookPackage | null;
  pdfVerification?: PdfVerificationResult | null;
  shortReferenceManual?: boolean;
  context?: ValidationContext;
}

export interface BookValidationOutcome {
  status: QualityStatus;
  report: QualityReport;
  contentHash: string;
}

function normalizeParagraph(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSignificantWords(text: string): string[] {
  const stop = new Set([
    'a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'from', 'by', 'at', 'as',
    'your', 'you', 'how', 'guide', 'complete', 'practical', 'manual', 'book', 'introduction', 'building',
  ]);
  return normalizeTitle(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !stop.has(w));
}

export function extractAllTextFromDigital(pkg: DigitalBookPackage): string[] {
  const blocks: string[] = [];
  if (pkg.epigraph) blocks.push(pkg.epigraph);
  if (pkg.introduction) blocks.push(pkg.introduction);
  for (const ch of pkg.chapters || []) {
    if (ch.summary) blocks.push(ch.summary);
    for (const p of ch.paragraphs || []) {
      if (p && p.trim()) blocks.push(p.trim());
    }
    for (const s of ch.sections || []) {
      for (const p of s.paragraphs || []) {
        if (p && p.trim()) blocks.push(p.trim());
      }
    }
  }
  if (pkg.illustrativeCaseStudy) {
    if (pkg.illustrativeCaseStudy.context) blocks.push(pkg.illustrativeCaseStudy.context);
    if (pkg.illustrativeCaseStudy.realisticOutcomes) blocks.push(pkg.illustrativeCaseStudy.realisticOutcomes);
  }
  if (pkg.conclusion) blocks.push(pkg.conclusion);
  return blocks;
}

export function computeContentHash(pkg: DigitalBookPackage | null | undefined): string {
  if (!pkg) return '';
  const canonical = (pkg.chapters || [])
    .map((c) => `${c.title}::${(c.sections || []).map((s) => s.paragraphs.join(' ')).join(' ')}`)
    .join('\n');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function validateBookQuality(input: BookValidationInput): BookValidationOutcome {
  const issues: string[] = [];
  const warnings: string[] = [];

  const titleClean = (input.title || '').trim();
  const descClean = (input.description || '').trim();

  if (titleClean.length < 6) {
    issues.push('Title is missing or too short.');
  }
  if (descClean.length < 40) {
    issues.push('Description is missing or too brief.');
  }

  const pkg = input.digitalPkg;
  const wordCount = pkg?.wordCount || 0;
  const chapterCount = pkg?.chapters?.length || 0;
  const minWords = input.shortReferenceManual ? 1400 : 2200;

  if (!pkg || chapterCount < 6) {
    issues.push(`Insufficient chapter structure (${chapterCount} chapters; minimum 6 required).`);
  }
  if (wordCount < minWords) {
    issues.push(`Word count (${wordCount}) is below quality floor (${minWords} words).`);
  }

  // Distinct chapter titles & minimum words per chapter check
  if (pkg?.chapters) {
    const chTitles = new Set<string>();
    for (const ch of pkg.chapters) {
      const norm = normalizeTitle(ch.title || '');
      if (!norm) {
        issues.push(`Chapter ${ch.number} is missing a heading.`);
      } else if (chTitles.has(norm)) {
        issues.push(`Duplicate chapter heading detected: "${ch.title}".`);
      }
      chTitles.add(norm);

      const chWords = [
        ch.summary || '',
        ...(ch.paragraphs || []),
        ...(ch.sections || []).flatMap((s) => [s.heading, ...(s.paragraphs || [])]),
      ]
        .join(' ')
        .split(/\s+/)
        .filter(Boolean).length;
      if (chWords < 160) {
        warnings.push(`Chapter ${ch.number} ("${ch.title}") is concise (${chWords} words).`);
      }
    }
  }

  // Paragraph uniqueness & banned filler check
  const blocks = pkg ? extractAllTextFromDigital(pkg) : [];
  const allLower = blocks.join('\n').toLowerCase();
  for (const banned of BANNED_FILLER_PHRASES) {
    if (allLower.includes(banned)) {
      issues.push(`Detected banned boilerplate or placeholder phrase: "${banned}".`);
    }
  }

  const normalizedParas = blocks
    .filter((b) => b.split(/\s+/).length >= 12)
    .map(normalizeParagraph)
    .filter(Boolean);
  const uniqueParaCount = new Set(normalizedParas).size;
  const uniqueRatio = normalizedParas.length > 0 ? Number((uniqueParaCount / normalizedParas.length).toFixed(3)) : 0;

  if (normalizedParas.length > 0 && uniqueRatio < 0.88) {
    issues.push(`Excessive repeated paragraphs detected (uniqueness ratio ${uniqueRatio}).`);
  }

  // Title & topic alignment check
  const titleTokens = tokenizeSignificantWords(titleClean);
  if (titleTokens.length > 0 && blocks.length > 0) {
    const combinedContentLower = [
      descClean,
      ...(pkg?.chapters || []).map((c) => c.title),
      ...blocks.slice(0, 8),
    ]
      .join(' ')
      .toLowerCase();
    const matched = titleTokens.filter((t) => combinedContentLower.includes(t));
    if (matched.length === 0) {
      issues.push('Title keywords do not match book chapters or introductory content.');
    }
  }

  // PDF format verification
  const needsPdf = input.productFormat === 'pdf_guide' || input.productFormat === 'both';
  const pdfOk = Boolean(
    input.pdfVerification &&
      input.pdfVerification.exists &&
      input.pdfVerification.validHeader &&
      input.pdfVerification.sizeBytes >= 4096 &&
      input.pdfVerification.pageCount >= 6
  );

  // Digital reading format verification
  const needsDigital = input.productFormat === 'digital_book' || input.productFormat === 'both';
  const digitalOk = Boolean(pkg && input.digitalReadingEnabled && chapterCount >= 6 && wordCount >= minWords);

  // Chapter heading parity when format === 'both'
  if (input.productFormat === 'both' && input.manuscript && pkg) {
    const msTitles = input.manuscript.chapters.map((c) => normalizeTitle(c.title)).join('|');
    const digTitles = pkg.chapters.map((c) => normalizeTitle(c.title)).join('|');
    if (msTitles && digTitles && msTitles !== digTitles) {
      warnings.push('Digital and PDF chapter titles differ slightly.');
    }
  }

  // Catalog-wide anti-duplicate check
  const contentHash = computeContentHash(pkg);
  if (input.context?.existingTitlesBySlug) {
    const normSelf = normalizeTitle(titleClean);
    for (const [otherSlug, otherTitle] of input.context.existingTitlesBySlug.entries()) {
      if (otherSlug !== input.slug && normalizeTitle(otherTitle) === normSelf) {
        issues.push(`Duplicate title conflicts with slug "${otherSlug}".`);
        break;
      }
    }
  }
  if (contentHash && input.context?.existingHashesBySlug) {
    for (const [otherSlug, otherHash] of input.context.existingHashesBySlug.entries()) {
      if (otherSlug !== input.slug && otherHash === contentHash) {
        issues.push(`Duplicate book content matches "${otherSlug}".`);
        break;
      }
    }
  }

  let status: QualityStatus = 'Published';
  if ((needsPdf && !input.pdfVerification?.exists) || (needsDigital && !pkg)) {
    status = 'Missing File';
    if (needsPdf && !input.pdfVerification?.exists) issues.push('Required PDF file is missing on disk.');
    if (needsDigital && !pkg) issues.push('Required digital book file is missing.');
  } else if ((needsPdf && !pdfOk) || (needsDigital && !digitalOk) || issues.length > 0) {
    status = 'Failed Validation';
    if (needsPdf && !pdfOk && input.pdfVerification?.error) {
      issues.push(input.pdfVerification.error);
    }
  } else if (warnings.length >= 3) {
    status = 'Needs Review';
  }

  const report: QualityReport = {
    wordCount,
    chapterCount,
    pdfOk: needsPdf ? pdfOk : true,
    digitalOk: needsDigital ? digitalOk : true,
    uniqueParagraphRatio: uniqueRatio,
    issues,
    warnings,
    checkedAt: new Date().toISOString(),
  };

  return {
    status,
    report,
    contentHash,
  };
}
