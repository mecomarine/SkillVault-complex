import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { resolveConfinedPath } from './security.ts';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const PDF_STORAGE_DIR = path.join(STORAGE_ROOT, 'pdfs');
export const DIGITAL_STORAGE_DIR = path.join(STORAGE_ROOT, 'digital');
export const COVER_STORAGE_DIR = path.join(STORAGE_ROOT, 'covers');

for (const dir of [STORAGE_ROOT, PDF_STORAGE_DIR, DIGITAL_STORAGE_DIR, COVER_STORAGE_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export interface DigitalChapter {
  number: number;
  title: string;
  summary: string;
  paragraphs: string[];
  sections?: Array<{ id: string; heading: string; paragraphs: string[] }>;
  checklist?: string[];
  keyTakeaways?: string[];
}

export interface DigitalBookPackage {
  epigraph: string;
  wordCount: number;
  readingMinutes: number;
  introduction?: string;
  whatYouLearn?: string[];
  whoIsItFor?: string[];
  chapters: DigitalChapter[];
  illustrativeCaseStudy?: {
    title: string;
    context: string;
    executionSteps: string[];
    realisticOutcomes: string;
  };
  actionPlan30Days?: Array<{ week: string; focus: string; tasks: string[] }>;
  conclusion?: string;
  glossary?: Array<{ term: string; definition: string }>;
  references?: Array<{ title: string; publisher?: string; url?: string }>;
}

export interface PdfVerificationResult {
  exists: boolean;
  validHeader: boolean;
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  verified: boolean;
  error?: string;
}

export function verifyPdfOnDisk(filename: string): PdfVerificationResult {
  try {
    const filePath = resolveConfinedPath(PDF_STORAGE_DIR, filename);
    if (!fs.existsSync(filePath)) {
      return {
        exists: false,
        validHeader: false,
        sizeBytes: 0,
        pageCount: 0,
        sha256: '',
        verified: false,
        error: 'PDF file does not exist on disk',
      };
    }
    const stat = fs.statSync(filePath);
    if (stat.size < 2048) {
      return {
        exists: true,
        validHeader: false,
        sizeBytes: stat.size,
        pageCount: 0,
        sha256: '',
        verified: false,
        error: 'PDF file is unexpectedly small or empty',
      };
    }

    const buf = fs.readFileSync(filePath);
    const header = buf.subarray(0, 5).toString('ascii');
    const validHeader = header === '%PDF-';
    const rawLatin = buf.toString('latin1');
    const pageMatches = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g);
    const pageCount = pageMatches ? pageMatches.length : 0;
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    const verified = validHeader && stat.size >= 4096 && pageCount >= 1;
    return {
      exists: true,
      validHeader,
      sizeBytes: stat.size,
      pageCount,
      sha256,
      verified,
      error: verified ? undefined : 'PDF failed structural verification',
    };
  } catch (err: any) {
    return {
      exists: false,
      validHeader: false,
      sizeBytes: 0,
      pageCount: 0,
      sha256: '',
      verified: false,
      error: err?.message || 'Verification failed',
    };
  }
}

function countWords(text: string | undefined): number {
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

export function computeWordCountFromDigital(pkg: DigitalBookPackage): number {
  let words = countWords(pkg.epigraph) + countWords(pkg.introduction) + countWords(pkg.conclusion);
  for (const item of pkg.whatYouLearn || []) words += countWords(item);
  for (const item of pkg.whoIsItFor || []) words += countWords(item);
  for (const ch of pkg.chapters || []) {
    words += countWords(ch.title) + countWords(ch.summary);
    for (const p of ch.paragraphs || []) words += countWords(p);
    for (const sec of ch.sections || []) {
      words += countWords(sec.heading);
      for (const p of sec.paragraphs || []) words += countWords(p);
    }
    for (const tk of ch.keyTakeaways || []) words += countWords(tk);
    for (const ck of ch.checklist || []) words += countWords(ck);
  }
  if (pkg.illustrativeCaseStudy) {
    words +=
      countWords(pkg.illustrativeCaseStudy.title) +
      countWords(pkg.illustrativeCaseStudy.context) +
      countWords(pkg.illustrativeCaseStudy.realisticOutcomes);
    for (const st of pkg.illustrativeCaseStudy.executionSteps || []) words += countWords(st);
  }
  for (const w of pkg.actionPlan30Days || []) {
    words += countWords(w.week) + countWords(w.focus);
    for (const t of w.tasks || []) words += countWords(t);
  }
  return words;
}

export function saveDigitalContentToDisk(filename: string, pkg: DigitalBookPackage): string {
  const safeFile = path.basename(filename);
  const target = resolveConfinedPath(DIGITAL_STORAGE_DIR, safeFile);
  fs.writeFileSync(target, JSON.stringify(pkg, null, 2), 'utf8');
  return safeFile;
}

export function readDigitalContentFromDisk(filename: string): DigitalBookPackage | null {
  try {
    if (!filename) return null;
    const target = resolveConfinedPath(DIGITAL_STORAGE_DIR, filename);
    if (!fs.existsSync(target)) return null;
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as DigitalBookPackage;
    if (!parsed || !Array.isArray(parsed.chapters) || parsed.chapters.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseDigitalBookUpload(rawText: string, fallbackTitle: string): DigitalBookPackage {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Digital book content cannot be empty.');
  }

  // Try structured JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const rawChapters = Array.isArray(parsed) ? parsed : parsed.chapters;
      if (Array.isArray(rawChapters) && rawChapters.length > 0) {
        const chapters: DigitalChapter[] = rawChapters.map((c: any, idx: number) => ({
          number: Number(c.number || idx + 1),
          title: String(c.title || `Chapter ${idx + 1}`).trim(),
          summary: String(c.summary || '').trim(),
          paragraphs: Array.isArray(c.paragraphs)
            ? c.paragraphs.map((p: any) => String(p).trim()).filter(Boolean)
            : typeof c.body === 'string'
              ? c.body.split(/\n{2,}/).map((p: string) => p.trim()).filter(Boolean)
              : [],
          sections: Array.isArray(c.sections) ? c.sections : undefined,
          checklist: Array.isArray(c.checklist) ? c.checklist : undefined,
          keyTakeaways: Array.isArray(c.keyTakeaways) ? c.keyTakeaways : undefined,
        }));
        const pkg: DigitalBookPackage = {
          epigraph: String(parsed.epigraph || 'SkillVault Digital Library Edition'),
          wordCount: 0,
          readingMinutes: 0,
          chapters,
          glossary: Array.isArray(parsed.glossary) ? parsed.glossary : undefined,
          references: Array.isArray(parsed.references) ? parsed.references : undefined,
        };
        pkg.wordCount = computeWordCountFromDigital(pkg);
        pkg.readingMinutes = Math.max(2, Math.ceil(pkg.wordCount / 220));
        return pkg;
      }
    } catch {
      // fall through to plain text/markdown splitting
    }
  }

  // Markdown / plain text parsing
  const blocks = trimmed.split(/\n(?=#{1,3}\s+|CHAPTER\s+\d+|Chapter\s+\d+)/);
  const chapters: DigitalChapter[] = [];
  blocks.forEach((blk, idx) => {
    const lines = blk.trim().split('\n');
    const first = lines[0]?.trim() || '';
    const isHeading = /^#{1,3}\s+/.test(first) || /^chapter\s+\d+/i.test(first);
    const title = isHeading ? first.replace(/^#{1,3}\s+/, '').trim() : idx === 0 ? fallbackTitle : `Chapter ${idx + 1}`;
    const bodyLines = isHeading ? lines.slice(1) : lines;
    const paragraphs = bodyLines
      .join('\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length > 0 || isHeading) {
      chapters.push({
        number: chapters.length + 1,
        title,
        summary: paragraphs[0]?.slice(0, 180) || '',
        paragraphs: paragraphs.length > 0 ? paragraphs : [title],
      });
    }
  });

  if (chapters.length === 0) {
    chapters.push({
      number: 1,
      title: fallbackTitle,
      summary: trimmed.slice(0, 180),
      paragraphs: trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean),
    });
  }

  const pkg: DigitalBookPackage = {
    epigraph: 'No Knowledge Is a Waste — SkillVault Digital Edition',
    wordCount: 0,
    readingMinutes: 0,
    chapters,
  };
  pkg.wordCount = computeWordCountFromDigital(pkg);
  pkg.readingMinutes = Math.max(2, Math.ceil(pkg.wordCount / 220));
  return pkg;
}

export function detectImageExtension(buf: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

