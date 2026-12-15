import React, { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  FileText,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { queryStudyAssistant } from '../lib/api.ts';
import type { AuthUser, ChapterOutlineItem, StudyAssistantResult, StudyMode } from '../types.ts';

interface StudyAssistantPanelProps {
  productId: number;
  productTitle: string;
  user: AuthUser | null;
  hasAccess: boolean;
  chaptersOutline?: ChapterOutlineItem[];
  onNavigate: (path: string) => void;
  onClose?: () => void;
  compact?: boolean;
}

const STUDY_MODES: Array<{ id: StudyMode; label: string; description: string }> = [
  { id: 'summary', label: 'Summarize', description: 'Concise structured summary grounded in this book' },
  { id: 'explain', label: 'Simple Explanation', description: 'Explain difficult concepts clearly with examples' },
  { id: 'notes', label: 'Revision Notes', description: 'Compact high-retention study notes' },
  { id: 'practice_questions', label: 'Practice Q&A', description: 'Open-ended questions with model answers' },
  { id: 'mcq', label: 'Practice MCQs', description: 'Multiple-choice quiz with explanations' },
  { id: 'flashcards', label: 'Flashcards', description: 'Active-recall study cards from key concepts' },
  { id: 'step_by_step', label: 'Step-by-Step', description: 'Walk through the methodology or solution steps' },
  { id: 'study_guide', label: 'Study Guide', description: 'Structured session roadmap for mastering chapters' },
  { id: 'exam_prep', label: 'Exam Prep', description: 'High-yield exam focus areas and likely traps' },
  { id: 'ask', label: 'Ask Question', description: 'Ask anything specific about this document' },
];

export const StudyAssistantPanel: React.FC<StudyAssistantPanelProps> = ({
  productId,
  productTitle,
  user,
  hasAccess,
  chaptersOutline = [],
  onNavigate,
  onClose,
  compact = false,
}) => {
  const [mode, setMode] = useState<StudyMode>('summary');
  const [chapterOrTopic, setChapterOrTopic] = useState('');
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StudyAssistantResult | null>(null);
  const [selectedQuizAnswers, setSelectedQuizAnswers] = useState<Record<number, string>>({});
  const [revealedFlashcards, setRevealedFlashcards] = useState<Record<number, boolean>>({});

  const handleRun = async (e?: React.FormEvent, overrideMode?: StudyMode) => {
    if (e) e.preventDefault();
    if (!user) {
      onNavigate('/login');
      return;
    }
    const activeMode = overrideMode || mode;
    setLoading(true);
    setError(null);
    setSelectedQuizAnswers({});
    setRevealedFlashcards({});
    try {
      const res = await queryStudyAssistant({
        productId,
        mode: activeMode,
        prompt: prompt.trim() || undefined,
        chapterOrTopic: chapterOrTopic.trim() || undefined,
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to generate study assistance right now.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#DFC793] bg-white shadow-sm overflow-hidden">
      <div className="border-b border-[#E6DFD3] bg-[#FBF6EC] px-5 py-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#0D7A5F] shrink-0" />
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#0D7A5F]">
              SkillVault AI Study Assistant
            </p>
          </div>
          <h3 className="mt-0.5 font-display text-lg font-bold text-[#111B2E] truncate">
            {compact ? 'Study Companion' : `Studying: ${productTitle}`}
          </h3>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Study Assistant"
            className="rounded-lg border border-[#DCD4C6] bg-white p-1.5 text-[#4A5568] hover:text-[#111B2E]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="p-5 space-y-5">
        {!user ? (
          <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-5 text-center space-y-3">
            <p className="text-sm text-[#334155]">
              Sign in to your SkillVault student account to summarize chapters, generate practice MCQs, flashcards, and ask questions grounded in this book.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="rounded-lg bg-[#0D7A5F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              Sign In to Open Study Assistant
            </button>
          </div>
        ) : !hasAccess ? (
          <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-4 text-xs text-[#7A5512]">
            Unlock this edition first to run full-document AI study sessions with page-cited answers, practice quizzes, and flashcards.
          </div>
        ) : (
          <>
            {/* Mode Selector Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {STUDY_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id !== 'ask') {
                      handleRun(undefined, m.id);
                    }
                  }}
                  title={m.description}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                    mode === m.id
                      ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                      : 'border-[#DCD4C6] bg-[#FAF7F2] text-[#111B2E] hover:border-[#0D7A5F]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Chapter Focus + Custom Prompt Form */}
            <form onSubmit={(e) => handleRun(e)} className="grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                {chaptersOutline.length > 0 ? (
                  <select
                    value={chapterOrTopic}
                    onChange={(e) => setChapterOrTopic(e.target.value)}
                    aria-label="Focus chapter or topic"
                    className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs font-medium text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                  >
                    <option value="">Entire Book / All Chapters</option>
                    {chaptersOutline.map((c) => (
                      <option key={c.number} value={`Chapter ${c.number}: ${c.title}`}>
                        Ch. {c.number}: {c.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={chapterOrTopic}
                    onChange={(e) => setChapterOrTopic(e.target.value)}
                    placeholder="Chapter or topic focus (optional)"
                    className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                  />
                )}
              </div>

              <div className="sm:col-span-6">
                <input
                  type="text"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Ask a specific question or request focus (e.g., explain step 2)..."
                  className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#111B2E] px-4 text-xs font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
                >
                  {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  <span>{loading ? 'Thinking' : 'Run'}</span>
                </button>
              </div>
            </form>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                {error}
              </div>
            )}

            {result && (
              <div className="space-y-4 border-t border-[#E6DFD3] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#5A6577]">
                  <span>
                    Source: {result.docUid} · Method: {result.extractionMethod}
                  </span>
                  <span>Remaining daily study queries: {result.remainingDailyUses}</span>
                </div>

                {/* Book-Grounded Answer */}
                <div className="rounded-xl border border-[#D3E5DE] bg-[#F4FAF7] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#095C47]">
                    <BookOpen className="h-4 w-4" />
                    <span>From This Book (Document-Grounded Answer)</span>
                  </div>
                  <p className="text-sm leading-relaxed text-[#111B2E] whitespace-pre-line">
                    {result.documentGroundedAnswer}
                  </p>

                  {result.keyPoints && result.keyPoints.length > 0 && (
                    <ul className="space-y-1.5 border-t border-[#D3E5DE] pt-3 text-xs text-[#1E2B45]">
                      {result.keyPoints.map((kp, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D7A5F]" />
                          <span>{kp}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Page & Chapter Citations */}
                {result.citations && result.citations.length > 0 && (
                  <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#111B2E]">
                      <FileText className="h-3.5 w-3.5 text-[#0D7A5F]" />
                      <span>Cited Book Locations</span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {result.citations.map((cit, idx) => (
                        <div key={idx} className="rounded-lg border border-[#E6DFD3] bg-white p-2.5 text-xs">
                          <p className="font-mono font-semibold text-[#0D7A5F]">
                            {cit.pageNumber ? `PDF Page ${cit.pageNumber} · ` : ''}
                            {cit.chapterLabel}
                          </p>
                          <p className="mt-1 text-[#4A5568] italic">“{cit.quoteExcerpt}”</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Practice Questions / MCQs */}
                {result.quizItems && result.quizItems.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#111B2E]">
                      <HelpCircle className="h-4 w-4 text-[#0D7A5F]" />
                      <span>Practice Questions</span>
                    </div>
                    {result.quizItems.map((q, idx) => {
                      const picked = selectedQuizAnswers[idx];
                      return (
                        <div key={idx} className="rounded-xl border border-[#E6DFD3] bg-white p-4 space-y-2.5 text-xs">
                          <p className="font-semibold text-[#111B2E]">
                            {idx + 1}. {q.question}
                          </p>
                          {q.options && q.options.length > 0 && (
                            <div className="grid gap-1.5 sm:grid-cols-2">
                              {q.options.map((opt, oIdx) => {
                                const isSelected = picked === opt;
                                const isCorrect = opt === q.correctAnswer;
                                return (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    onClick={() => setSelectedQuizAnswers((prev) => ({ ...prev, [idx]: opt }))}
                                    className={`rounded-lg border px-3 py-2 text-left transition ${
                                      picked
                                        ? isCorrect
                                          ? 'border-[#0D7A5F] bg-[#EAF4F0] text-[#085340] font-semibold'
                                          : isSelected
                                          ? 'border-red-300 bg-red-50 text-red-900'
                                          : 'border-[#E6DFD3] bg-[#FAF7F2] text-[#4A5568]'
                                        : 'border-[#DCD4C6] bg-[#FAF7F2] hover:border-[#0D7A5F]'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          {(picked || !q.options || q.options.length === 0) && (
                            <div className="rounded-lg bg-[#F4FAF7] p-3 text-[#1E2B45]">
                              <p className="font-semibold text-[#0D7A5F]">Answer: {q.correctAnswer}</p>
                              <p className="mt-1">{q.explanation}</p>
                              {q.citation && <p className="mt-1 font-mono text-[10px] text-[#5A6577]">Source: {q.citation}</p>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Interactive Flashcards */}
                {result.flashcards && result.flashcards.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#111B2E]">
                      <Layers className="h-4 w-4 text-[#0D7A5F]" />
                      <span>Active-Recall Flashcards (Click card to reveal answer)</span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {result.flashcards.map((fc, idx) => {
                        const open = Boolean(revealedFlashcards[idx]);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setRevealedFlashcards((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                            className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-4 text-left text-xs transition hover:border-[#9A6D1C]"
                          >
                            <p className="font-mono text-[10px] uppercase text-[#9A6D1C]">
                              Card {idx + 1} · {open ? 'Answer' : 'Prompt'}
                            </p>
                            <p className="mt-1.5 font-semibold text-[#111B2E]">{fc.front}</p>
                            {open && (
                              <div className="mt-2 border-t border-[#DFC793] pt-2 text-[#334155]">
                                <p>{fc.back}</p>
                                {fc.citation && (
                                  <p className="mt-1 font-mono text-[10px] text-[#7A5512]">Ref: {fc.citation}</p>
                                )}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Clearly Labeled General Knowledge Supplement */}
                {result.generalKnowledgeSupplement && (
                  <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-1.5 text-xs text-[#4A5568]">
                    <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[#9A6D1C]">
                      <Lightbulb className="h-3.5 w-3.5" />
                      <span>General Knowledge Context (Beyond Source Excerpts)</span>
                    </div>
                    <p className="leading-relaxed">{result.generalKnowledgeSupplement}</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
