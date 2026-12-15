import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { db, getSetting } from '../db.ts';
import { readDigitalContentFromDisk, type DigitalBookPackage } from '../storage.ts';
import { extractDocumentIntelligence } from './pdf-intelligence.ts';

export type StudyMode =
  | 'summary'
  | 'explain'
  | 'notes'
  | 'practice_questions'
  | 'mcq'
  | 'flashcards'
  | 'step_by_step'
  | 'study_guide'
  | 'exam_prep'
  | 'ask';

export interface StudyAssistantRequest {
  userId: number;
  userRole: string;
  productId: number;
  mode: StudyMode;
  prompt?: string;
  chapterOrTopic?: string;
}

export interface StudyAssistantResponse {
  mode: StudyMode;
  bookTitle: string;
  docUid: string;
  extractionMethod: string;
  documentGroundedAnswer: string;
  keyPoints: string[];
  citations: Array<{ pageNumber?: number; chapterLabel: string; quoteExcerpt: string }>;
  quizItems?: Array<{
    question: string;
    options?: string[];
    correctAnswer: string;
    explanation: string;
    citation?: string;
  }>;
  flashcards?: Array<{ front: string; back: string; citation?: string }>;
  generalKnowledgeSupplement: string;
  remainingDailyUses: number;
}

function getStudyGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'SkillVault AI Study Assistant requires GEMINI_API_KEY configured in server Settings -> Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function collectRelevantExcerpts(
  product: any,
  queryHint: string
): {
  excerpts: Array<{ label: string; pageNumber?: number; text: string }>;
  extractionMethod: string;
  isScannedWithoutText: boolean;
} {
  const doc = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(product.id) as any;
  if (doc?.is_scanned === 1 || doc?.processing_status === 'ocr_needed') {
    return { excerpts: [], extractionMethod: doc.extraction_method || 'pdf_text', isScannedWithoutText: true };
  }

  const textRows = db
    .prepare('SELECT page_number, chapter_label, text_content FROM extracted_text WHERE product_id = ? ORDER BY page_number ASC')
    .all(product.id) as Array<{ page_number: number; chapter_label: string; text_content: string }>;

  // Fallback to digital manuscript sections if PDF extraction hasn't been run yet
  if (textRows.length > 0) {
    const terms = queryHint
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 3);

    const scored = textRows.map((row) => {
      const hay = `${row.chapter_label} ${row.text_content}`.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (hay.includes(t)) score += 3;
      }
      if (row.page_number <= 3) score += 1;
      return { row, score };
    });

    scored.sort((a, b) => b.score - a.score || a.row.page_number - b.row.page_number);
    const chosen = scored.slice(0, 8).map(({ row }) => ({
      label: doc?.extraction_method === 'pdf_text' ? `PDF Page ${row.page_number}${row.chapter_label ? ` (${row.chapter_label})` : ''}` : row.chapter_label || `Section ${row.page_number}`,
      pageNumber: doc?.extraction_method === 'pdf_text' ? row.page_number : undefined,
      text: row.text_content.slice(0, 2200),
    }));

    return {
      excerpts: chosen,
      extractionMethod: doc?.extraction_method || 'pdf_text',
      isScannedWithoutText: false,
    };
  }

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
    const excerpts = pkg.chapters.slice(0, 6).map((ch) => ({
      label: `Chapter ${ch.number}: ${ch.title}`,
      text: [ch.summary, ...(ch.paragraphs || []), ...(ch.keyTakeaways || [])].filter(Boolean).join('\n').slice(0, 2000),
    }));
    return { excerpts, extractionMethod: 'digital_manuscript', isScannedWithoutText: false };
  }

  return { excerpts: [], extractionMethod: 'none', isScannedWithoutText: false };
}

export async function runStudyAssistant(req: StudyAssistantRequest): Promise<StudyAssistantResponse> {
  if (getSetting('ai_assistant_enabled', '1') !== '1') {
    throw new Error('The AI Study Assistant is currently disabled by the SkillVault administrator.');
  }

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.productId) as any;
  if (!product) {
    throw new Error('Book not found.');
  }

  const requireAccess = getSetting('ai_assistant_require_access', '1') === '1';
  const isFree = Boolean(product.is_free || Number(product.price_ngn) <= 0);
  if (requireAccess && !isFree && req.userRole !== 'admin') {
    const owns = db.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?').get(req.userId, req.productId);
    if (!owns) {
      throw new Error('Unlock or purchase this book first to use the full AI Study Assistant on its contents.');
    }
  }

  const dailyLimit = Math.max(1, Number(getSetting('ai_assistant_daily_limit', '25')));
  const usedTodayRow = db
    .prepare("SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE user_id = ? AND date(created_at) = date('now')")
    .get(req.userId) as { cnt: number };
  const usedToday = Number(usedTodayRow?.cnt || 0);

  if (req.userRole !== 'admin' && usedToday >= dailyLimit) {
    throw new Error(`Daily AI Study Assistant limit (${dailyLimit} queries/day) reached. Please try again tomorrow.`);
  }

  const docBefore = db.prepare('SELECT * FROM documents WHERE product_id = ?').get(product.id) as any;
  if (!docBefore || docBefore.processing_status === 'pending') {
    await extractDocumentIntelligence(product.id);
  }

  const hint = `${req.chapterOrTopic || ''} ${req.prompt || ''}`.trim();
  const context = collectRelevantExcerpts(product, hint);

  if (context.isScannedWithoutText) {
    throw new Error(
      'This PDF appears to be scanned/image-only without an extracted text layer yet. The AI Study Assistant cannot claim to read unextracted pages.'
    );
  }
  if (context.excerpts.length === 0) {
    throw new Error('Readable text for this document has not been extracted yet. Ask the administrator to run PDF text extraction.');
  }

  const ai = getStudyGeminiClient();
  const modeDescriptions: Record<StudyMode, string> = {
    summary: 'Produce a crisp, faithful executive summary of the relevant chapters/pages from the book.',
    explain: 'Explain the difficult concepts in plain, intuitive language using examples grounded in the excerpts.',
    notes: 'Generate structured revision notes, bullet takeaways, and key definitions from the book.',
    practice_questions: 'Create 5 practical short-answer practice questions with model answers and citations.',
    mcq: 'Create 5 multiple-choice questions (4 options each A-D), specifying the exact correct answer and explanation.',
    flashcards: 'Create 6 concise Q&A study flashcards based strictly on concepts in the document.',
    step_by_step: 'Break down the technical, mathematical, or step-by-step workflow systematically.',
    study_guide: 'Organize a focused topic study guide and recommended study sequence from the chapters.',
    exam_prep: 'Provide exam-preparation highlights, common pitfalls, and high-yield checkpoints from the material.',
    ask: 'Answer the student question directly using the provided document excerpts first.',
  };

  const sourceBlock = context.excerpts
    .map((ex, idx) => `[SOURCE ${idx + 1} — ${ex.label}]\n${ex.text}`)
    .join('\n\n');

  const promptText = `You are the SkillVault AI Study Assistant helping a student learn from the book "${product.title}".
Study Mode: ${req.mode} — ${modeDescriptions[req.mode]}
Focus Topic / Chapter: ${req.chapterOrTopic || 'Overall / Key Chapters'}
Student Question: ${req.prompt || 'Help me master the core material cleanly.'}

CRITICAL ACCURACY RULES:
1. Ground your primary answer strictly in the PROVIDED DOCUMENT EXCERPTS below.
2. Cite the exact source label (e.g., "PDF Page 4" or "Chapter 2: ...") in every citation item. NEVER invent page numbers not listed in the source headers.
3. Keep "documentGroundedAnswer" strictly limited to what the document excerpts support.
4. Put any broader context or helpful background not explicitly printed in the excerpts into "generalKnowledgeSupplement", clearly explaining it is supplemental context outside the excerpted pages.

PROVIDED DOCUMENT EXCERPTS:
${sourceBlock}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: promptText,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          documentGroundedAnswer: { type: Type.STRING },
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          citations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                pageNumber: { type: Type.INTEGER },
                chapterLabel: { type: Type.STRING },
                quoteExcerpt: { type: Type.STRING },
              },
            },
          },
          quizItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctAnswer: { type: Type.STRING },
                explanation: { type: Type.STRING },
                citation: { type: Type.STRING },
              },
            },
          },
          flashcards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                front: { type: Type.STRING },
                back: { type: Type.STRING },
                citation: { type: Type.STRING },
              },
            },
          },
          generalKnowledgeSupplement: { type: Type.STRING },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim());
  const docRow = db.prepare('SELECT doc_uid FROM documents WHERE product_id = ?').get(product.id) as { doc_uid: string } | undefined;

  const citationCount = Array.isArray(parsed.citations) ? parsed.citations.length : 0;
  db.prepare(`
    INSERT INTO ai_usage_logs (user_id, product_id, study_mode, prompt_excerpt, citation_count, model_used, tokens_used, status)
    VALUES (?, ?, ?, ?, ?, 'gemini-4-hydrogen', ?, 'completed')
  `).run(req.userId, req.productId, req.mode, (req.prompt || req.mode).slice(0, 200), citationCount, promptText.length);

  return {
    mode: req.mode,
    bookTitle: product.title,
    docUid: docRow?.doc_uid || `SVDOC-${product.id}`,
    extractionMethod: context.extractionMethod,
    documentGroundedAnswer: String(parsed.documentGroundedAnswer || ''),
    keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
    citations: Array.isArray(parsed.citations) ? parsed.citations : [],
    quizItems: Array.isArray(parsed.quizItems) ? parsed.quizItems : undefined,
    flashcards: Array.isArray(parsed.flashcards) ? parsed.flashcards : undefined,
    generalKnowledgeSupplement: String(parsed.generalKnowledgeSupplement || ''),
    remainingDailyUses: req.userRole === 'admin' ? 999 : Math.max(0, dailyLimit - (usedToday + 1)),
  };
}
