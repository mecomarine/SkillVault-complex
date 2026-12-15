import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Search,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import { apiRequest, downloadProtectedPdf } from '../lib/api.ts';
import { syncUserLibraryProgressToFirestore } from '../lib/firebaseSync.ts';
import type {
  AuthUser,
  DigitalBookPackage,
  DigitalBookmarkItem,
  DigitalChapterContent,
  Product,
  ReaderPreferences,
} from '../types.ts';
import { StudyAssistantPanel } from './StudyAssistantPanel.tsx';

interface DigitalReaderViewProps {
  slug: string;
  user: AuthUser | null;
  onNavigate: (path: string) => void;
}

const READER_THEMES = {
  light: {
    label: 'Paper (Cream)',
    pageBg: 'bg-[#FAF7F2]',
    surfaceBg: 'bg-white',
    border: 'border-[#E6DFD3]',
    text: 'text-[#111B2E]',
    muted: 'text-[#5A6577]',
    accent: 'text-[#0D7A5F]',
    calloutBg: 'bg-[#F4FAF7]',
  },
  sepia: {
    label: 'Sepia',
    pageBg: 'bg-[#F3E9D7]',
    surfaceBg: 'bg-[#FAF2E3]',
    border: 'border-[#DFD1B7]',
    text: 'text-[#2B2115]',
    muted: 'text-[#6A5742]',
    accent: 'text-[#8C5A1B]',
    calloutBg: 'bg-[#EFE3CC]',
  },
  dark: {
    label: 'Night',
    pageBg: 'bg-[#12161E]',
    surfaceBg: 'bg-[#1A202C]',
    border: 'border-[#2B3445]',
    text: 'text-[#EAECEF]',
    muted: 'text-[#9AA5B4]',
    accent: 'text-[#4FD1A5]',
    calloutBg: 'bg-[#202938]',
  },
};

export const DigitalReaderView: React.FC<DigitalReaderViewProps> = ({ slug, user, onNavigate }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [authBlocked, setAuthBlocked] = useState(false);

  const [product, setProduct] = useState<Product | null>(null);
  const [contentMeta, setContentMeta] = useState<DigitalBookPackage | null>(null);
  const [chapters, setChapters] = useState<DigitalChapterContent[]>([]);
  const [wordCount, setWordCount] = useState(0);
  const [readingMinutes, setReadingMinutes] = useState(0);
  const [epigraph, setEpigraph] = useState('');

  const [prefs, setPrefs] = useState<ReaderPreferences>({ theme: 'light', font_size: 18, line_height: 1.75 });
  const [bookmarks, setBookmarks] = useState<DigitalBookmarkItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [drawer, setDrawer] = useState<'none' | 'toc' | 'bookmarks' | 'search' | 'settings' | 'ai'>('none');
  const [searchQuery, setSearchQuery] = useState('');
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setAuthBlocked(false);

    apiRequest<{
      product: Product;
      content: DigitalBookPackage;
      progress?: { current_page: number; total_pages: number; status: string } | null;
      bookmarks?: DigitalBookmarkItem[];
      preferences?: ReaderPreferences;
    }>(`/api/digital-books/${encodeURIComponent(slug)}/read`)
      .then((res) => {
        if (cancelled) return;
        setProduct(res.product);
        setContentMeta(res.content || null);
        const list = res.content?.chapters || [];
        setChapters(list);
        setWordCount(res.content?.wordCount || res.product.word_count || 0);
        setReadingMinutes(res.content?.readingMinutes || Math.max(8, Math.ceil((res.product.word_count || 1500) / 220)));
        setEpigraph(res.content?.epigraph || '');
        if (res.preferences) setPrefs(res.preferences);
        setBookmarks(res.bookmarks || []);
        if (res.progress && res.progress.current_page > 0 && list.length > 0) {
          setCurrentIndex(Math.min(list.length - 1, Math.max(0, res.progress.current_page - 1)));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to open this digital book.';
        if (msg.toLowerCase().includes('sign in') || msg.toLowerCase().includes('purchase')) {
          setAuthBlocked(true);
        }
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, user?.id]);

  const updatePrefs = async (next: ReaderPreferences) => {
    setPrefs(next);
    if (user) {
      apiRequest('/api/user/reader-prefs', {
        method: 'POST',
        body: JSON.stringify({ theme: next.theme, fontSize: next.font_size, lineHeight: next.line_height }),
      }).catch(() => {});
    }
  };

  const goToChapter = async (nextIndex: number) => {
    if (!chapters.length) return;
    const clamped = Math.max(0, Math.min(chapters.length - 1, nextIndex));
    setCurrentIndex(clamped);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (user) {
      const status = clamped === chapters.length - 1 ? 'completed' : 'reading';
      apiRequest('/api/reading-progress', {
        method: 'POST',
        body: JSON.stringify({
          slug,
          current_page: clamped + 1,
          total_pages: chapters.length,
          status,
        }),
      }).catch(() => {});

      if (auth.currentUser) {
        syncUserLibraryProgressToFirestore({
          slug,
          title: product?.title || slug,
          accessType: product?.is_free ? 'free' : 'saved',
          readingProgressPct: Math.round(((clamped + 1) / chapters.length) * 100),
          lastPage: clamped + 1,
        }).catch(() => {});
      }
    }
  };

  const addBookmark = async () => {
    if (!chapters[currentIndex] || !user) return;
    setSavingBookmark(true);
    setStatusNotice('');
    try {
      const ch = chapters[currentIndex];
      const firstPara = ch.sections?.[0]?.paragraphs?.[0] || ch.paragraphs?.[0] || ch.summary;
      const res = await apiRequest<{ bookmark: DigitalBookmarkItem }>(
        `/api/digital-books/${encodeURIComponent(slug)}/bookmarks`,
        {
          method: 'POST',
          body: JSON.stringify({
            chapterIndex: currentIndex,
            sectionId: ch.sections?.[0]?.id || `ch-${ch.number}`,
            note: bookmarkNote.trim() || `Chapter ${ch.number}: ${ch.title}`,
            excerpt: firstPara ? firstPara.slice(0, 140) : '',
          }),
        }
      );
      setBookmarks((prev) => [res.bookmark, ...prev]);
      setBookmarkNote('');
      setStatusNotice(`Saved bookmark at Chapter ${ch.number}.`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Unable to save bookmark.');
    } finally {
      setSavingBookmark(false);
    }
  };

  const removeBookmark = async (id: number) => {
    await apiRequest(`/api/digital-books/${encodeURIComponent(slug)}/bookmarks/${id}`, { method: 'DELETE' }).catch(() => {});
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: Array<{ chapterIndex: number; chapterTitle: string; snippet: string }> = [];
    chapters.forEach((ch, idx) => {
      const texts = [
        ch.title,
        ch.summary,
        ...(ch.paragraphs || []),
        ...(ch.sections || []).flatMap((s) => [s.heading, ...s.paragraphs]),
      ];
      for (const text of texts) {
        const pos = text.toLowerCase().indexOf(q);
        if (pos !== -1) {
          const start = Math.max(0, pos - 40);
          const end = Math.min(text.length, pos + 110);
          hits.push({
            chapterIndex: idx,
            chapterTitle: `Ch. ${ch.number}: ${ch.title}`,
            snippet: `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`,
          });
          break;
        }
      }
    });
    return hits;
  }, [chapters, searchQuery]);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16">
        <div className="h-96 animate-pulse rounded-2xl border border-[#E6DFD3] bg-[#F4EFE6]" />
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <h1 className="font-display text-2xl font-bold text-[#111B2E]">
          {authBlocked ? 'Edition Access Required' : 'Unable to Open Book'}
        </h1>
        <p className="mt-2 text-sm text-[#4A5568]">{error || 'Digital book content could not be loaded.'}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {!user && (
            <button
              type="button"
              onClick={() => onNavigate(`/login?returnTo=${encodeURIComponent(`/read/${slug}`)}`)}
              className="rounded-lg bg-[#0D7A5F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              Sign in to Read
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate(`/library/${slug}`)}
            className="rounded-lg border border-[#DCD4C6] bg-white px-5 py-2.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
          >
            View Product Details
          </button>
        </div>
      </div>
    );
  }

  const theme = READER_THEMES[prefs.theme] || READER_THEMES.light;
  const activeChapter = chapters[currentIndex];
  const progressPct = chapters.length ? Math.round(((currentIndex + 1) / chapters.length) * 100) : 0;

  return (
    <div className={`min-h-screen ${theme.pageBg} ${theme.text} transition-colors`}>
      {/* Sticky Reader Toolbar */}
      <header className={`sticky top-0 z-30 border-b ${theme.border} ${theme.surfaceBg}/95 backdrop-blur-sm`}>
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate(`/library/${slug}`)}
              className={`inline-flex items-center gap-1 rounded-lg border ${theme.border} px-2.5 py-1.5 text-xs font-semibold hover:opacity-80 shrink-0`}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Back</span>
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold">{product.title}</p>
              <p className={`text-[11px] font-mono ${theme.muted}`}>
                Chapter {currentIndex + 1} of {chapters.length} · {progressPct}%
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'toc' ? 'none' : 'toc')}
              aria-label="Chapters"
              className={`inline-flex h-9 items-center gap-1 rounded-lg border ${theme.border} px-2.5 text-xs font-semibold`}
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Chapters</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'search' ? 'none' : 'search')}
              aria-label="Search inside book"
              className={`inline-flex h-9 items-center gap-1 rounded-lg border ${theme.border} px-2.5 text-xs font-semibold`}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'bookmarks' ? 'none' : 'bookmarks')}
              aria-label="Bookmarks"
              className={`inline-flex h-9 items-center gap-1 rounded-lg border ${theme.border} px-2.5 text-xs font-semibold`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              <span className="hidden sm:inline font-mono">{bookmarks.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'settings' ? 'none' : 'settings')}
              aria-label="Typography settings"
              className={`inline-flex h-9 items-center gap-1 rounded-lg border ${theme.border} px-2.5 text-xs font-semibold`}
            >
              <Type className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'ai' ? 'none' : 'ai')}
              aria-label="AI Study Assistant"
              className={`inline-flex h-9 items-center gap-1 rounded-lg border ${theme.border} px-2.5 text-xs font-semibold`}
            >
              <Sparkles className="h-3.5 w-3.5 text-[#0D7A5F]" />
              <span className="hidden md:inline">AI Study</span>
            </button>
            {product.has_pdf && product.product_format !== 'digital_book' && (
              <button
                type="button"
                onClick={() => downloadProtectedPdf(product.slug, product.pdf_filename || `${product.slug}.pdf`)}
                className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-white hover:bg-[#095C47]"
              >
                <Download className="h-3.5 w-3.5" />
                PDF
              </button>
            )}
          </div>
        </div>
        <div className="h-0.5 w-full bg-black/10">
          <div className="h-full bg-[#0D7A5F] transition-all duration-300" style={{ width: `${progressPct}%` }} />
        </div>
      </header>

      {/* Collapsible Side / Top Panel */}
      {drawer !== 'none' && (
        <div className={`border-b ${theme.border} ${theme.surfaceBg}`}>
          <div className="mx-auto max-w-4xl px-4 py-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider">
                {drawer === 'toc'
                  ? 'Table of Contents'
                  : drawer === 'bookmarks'
                  ? 'Your Bookmarks'
                  : drawer === 'search'
                  ? 'Search Inside Book'
                  : drawer === 'ai'
                  ? 'AI Study Assistant'
                  : 'Reading Appearance'}
              </p>
              <button type="button" onClick={() => setDrawer('none')} aria-label="Close drawer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {drawer === 'toc' && (
              <div className="grid max-h-72 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {chapters.map((ch, idx) => (
                  <button
                    key={ch.number}
                    type="button"
                    onClick={() => {
                      goToChapter(idx);
                      setDrawer('none');
                    }}
                    className={`rounded-lg border ${theme.border} px-3 py-2 text-left text-xs transition ${
                      idx === currentIndex ? 'border-[#0D7A5F] bg-[#0D7A5F]/10 font-semibold' : ''
                    }`}
                  >
                    <span className={`font-mono mr-2 ${theme.accent}`}>Ch. {ch.number}</span>
                    {ch.title}
                  </button>
                ))}
              </div>
            )}

            {drawer === 'settings' && (
              <div className="flex flex-wrap items-center gap-6 text-xs">
                <div>
                  <p className="mb-1.5 font-semibold">Theme</p>
                  <div className="flex gap-2">
                    {(['light', 'sepia', 'dark'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => updatePrefs({ ...prefs, theme: t })}
                        className={`rounded-lg border px-3 py-1.5 font-semibold ${
                          prefs.theme === t ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white' : theme.border
                        }`}
                      >
                        {READER_THEMES[t].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 font-semibold">Font Size ({prefs.font_size}px)</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updatePrefs({ ...prefs, font_size: Math.max(14, prefs.font_size - 1) })}
                      className={`rounded border ${theme.border} px-3 py-1 font-bold`}
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePrefs({ ...prefs, font_size: Math.min(24, prefs.font_size + 1) })}
                      className={`rounded border ${theme.border} px-3 py-1 font-bold`}
                    >
                      A+
                    </button>
                  </div>
                </div>
              </div>
            )}

            {drawer === 'search' && (
              <div className="space-y-3">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Type at least 2 characters to search across chapters..."
                  className={`h-10 w-full rounded-lg border ${theme.border} bg-transparent px-3 text-xs focus:border-[#0D7A5F] focus:outline-none`}
                />
                {searchResults.length > 0 && (
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {searchResults.map((hit, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          goToChapter(hit.chapterIndex);
                          setDrawer('none');
                        }}
                        className={`block w-full rounded-lg border ${theme.border} p-2.5 text-left text-xs hover:border-[#0D7A5F]`}
                      >
                        <p className={`font-semibold ${theme.accent}`}>{hit.chapterTitle}</p>
                        <p className={`mt-0.5 ${theme.muted}`}>{hit.snippet}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {drawer === 'bookmarks' && (
              <div className="space-y-3">
                {user ? (
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={bookmarkNote}
                      onChange={(e) => setBookmarkNote(e.target.value)}
                      placeholder={`Note for Chapter ${currentIndex + 1} (optional)...`}
                      className={`h-9 flex-1 rounded-lg border ${theme.border} bg-transparent px-3 text-xs focus:outline-none`}
                    />
                    <button
                      type="button"
                      disabled={savingBookmark}
                      onClick={addBookmark}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 text-xs font-semibold text-white"
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      Save Current Chapter
                    </button>
                  </div>
                ) : (
                  <p className="text-xs">Sign in to save reading bookmarks across sessions.</p>
                )}

                {bookmarks.length > 0 && (
                  <div className="max-h-52 space-y-2 overflow-y-auto">
                    {bookmarks.map((bm) => (
                      <div key={bm.id} className={`flex items-start justify-between gap-3 rounded-lg border ${theme.border} p-2.5 text-xs`}>
                        <button
                          type="button"
                          onClick={() => {
                            goToChapter(bm.chapter_index);
                            setDrawer('none');
                          }}
                          className="text-left flex-1"
                        >
                          <p className="font-semibold">{bm.note}</p>
                          {bm.excerpt && <p className={`mt-0.5 line-clamp-1 ${theme.muted}`}>{bm.excerpt}</p>}
                        </button>
                        <button type="button" onClick={() => removeBookmark(bm.id)} aria-label="Remove bookmark" className="text-red-500">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {drawer === 'ai' && (
              <StudyAssistantPanel
                productId={product.id}
                productTitle={product.title}
                user={user}
                hasAccess={true}
                chaptersOutline={chapters.map((c) => ({
                  number: c.number,
                  title: c.title,
                  summary: c.summary,
                  keyTakeaways: c.keyTakeaways || [],
                }))}
                onNavigate={onNavigate}
                compact
              />
            )}
          </div>
        </div>
      )}

      {/* Main Reading Canvas */}
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        {currentIndex === 0 && (
          <div className={`mb-8 rounded-2xl border ${theme.border} ${theme.calloutBg} p-6 space-y-4`}>
            <div>
              <p className={`text-xs font-semibold uppercase tracking-widest ${theme.accent}`}>
                {product.category_name}
                {product.subcategory ? ` · ${product.subcategory}` : ''} · {wordCount.toLocaleString()} words · ~
                {readingMinutes} min read
              </p>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold">{product.title}</h1>
              {epigraph && <p className={`mt-2 text-sm italic ${theme.muted}`}>{epigraph}</p>}
            </div>

            {contentMeta?.introduction && (
              <div className={`border-t ${theme.border} pt-4 text-sm leading-relaxed space-y-2`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${theme.accent}`}>Introduction</p>
                <p>{contentMeta.introduction}</p>
              </div>
            )}

            {contentMeta?.whatYouLearn && contentMeta.whatYouLearn.length > 0 && (
              <div className={`border-t ${theme.border} pt-4`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${theme.accent} mb-2`}>
                  What You Will Master
                </p>
                <ul className="grid gap-1.5 sm:grid-cols-2 text-xs">
                  {contentMeta.whatYouLearn.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${theme.accent}`} />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {statusNotice && (
          <div className="mb-4 rounded-lg border border-[#0D7A5F]/40 bg-[#0D7A5F]/10 px-4 py-2.5 text-xs font-medium text-[#0D7A5F]">
            {statusNotice}
          </div>
        )}

        {activeChapter ? (
          <article className="space-y-6">
            <header className={`border-b ${theme.border} pb-5`}>
              <p className={`font-mono text-xs font-semibold uppercase tracking-widest ${theme.accent}`}>
                Chapter {activeChapter.number} of {chapters.length}
              </p>
              <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold leading-tight">
                {activeChapter.title}
              </h2>
              {activeChapter.summary && (
                <p className={`mt-3 text-base leading-relaxed ${theme.muted}`}>{activeChapter.summary}</p>
              )}
            </header>

            <div style={{ fontSize: `${prefs.font_size}px`, lineHeight: prefs.line_height }} className="space-y-5">
              {(activeChapter.paragraphs || []).map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}

              {(activeChapter.sections || []).map((sec) => (
                <section key={sec.id} className="pt-4 space-y-3">
                  <h3 className="font-display text-xl font-bold">{sec.heading}</h3>
                  {sec.paragraphs.map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                </section>
              ))}
            </div>

            {activeChapter.checklist && activeChapter.checklist.length > 0 && (
              <div className={`rounded-xl border ${theme.border} ${theme.calloutBg} p-5 space-y-2.5`}>
                <p className={`text-xs font-semibold uppercase tracking-wider ${theme.accent}`}>
                  Chapter Execution Checklist
                </p>
                <ul className="space-y-2 text-sm">
                  {activeChapter.checklist.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className={`mt-0.5 h-4 w-4 shrink-0 ${theme.accent}`} />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeChapter.keyTakeaways && activeChapter.keyTakeaways.length > 0 && (
              <div className={`rounded-xl border ${theme.border} ${theme.surfaceBg} p-5 space-y-2`}>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#9A6D1C]">Key Takeaways</p>
                <ul className="list-disc pl-5 space-y-1.5 text-sm">
                  {activeChapter.keyTakeaways.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {currentIndex === chapters.length - 1 && (
              <div className="space-y-6 pt-4">
                {contentMeta?.illustrativeCaseStudy && (
                  <section className={`rounded-xl border ${theme.border} ${theme.calloutBg} p-5 space-y-3`}>
                    <p className={`text-xs font-semibold uppercase tracking-wider ${theme.accent}`}>
                      Applied Case Study — {contentMeta.illustrativeCaseStudy.title}
                    </p>
                    <p className="text-sm leading-relaxed">{contentMeta.illustrativeCaseStudy.context}</p>
                    {contentMeta.illustrativeCaseStudy.executionSteps?.length > 0 && (
                      <ol className="list-decimal pl-5 space-y-1 text-sm">
                        {contentMeta.illustrativeCaseStudy.executionSteps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                    )}
                    <p className={`text-sm font-medium ${theme.muted}`}>
                      Expected Outcomes: {contentMeta.illustrativeCaseStudy.realisticOutcomes}
                    </p>
                  </section>
                )}

                {contentMeta?.actionPlan30Days && contentMeta.actionPlan30Days.length > 0 && (
                  <section className={`rounded-xl border ${theme.border} ${theme.surfaceBg} p-5 space-y-3`}>
                    <p className={`text-xs font-semibold uppercase tracking-wider ${theme.accent}`}>
                      30-Day Execution Roadmap
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {contentMeta.actionPlan30Days.map((wk, idx) => (
                        <div key={idx} className={`rounded-lg border ${theme.border} p-3 text-xs space-y-1.5`}>
                          <p className="font-mono font-semibold">{wk.week} — {wk.focus}</p>
                          <ul className="list-disc pl-4 space-y-1">
                            {wk.tasks.map((t, tIdx) => (
                              <li key={tIdx}>{t}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {contentMeta?.conclusion && (
                  <section className={`rounded-xl border ${theme.border} ${theme.surfaceBg} p-5 space-y-2`}>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#9A6D1C]">Final Synthesis</p>
                    <p style={{ fontSize: `${prefs.font_size}px`, lineHeight: prefs.line_height }}>
                      {contentMeta.conclusion}
                    </p>
                  </section>
                )}

                {contentMeta?.references && contentMeta.references.length > 0 && (
                  <section className={`rounded-xl border ${theme.border} ${theme.surfaceBg} p-5 space-y-2`}>
                    <p className={`text-xs font-semibold uppercase tracking-wider ${theme.muted}`}>
                      Further Reading &amp; References
                    </p>
                    <ul className="space-y-1.5 text-xs">
                      {contentMeta.references.map((ref, idx) => (
                        <li key={idx}>
                          <span className="font-semibold">{ref.title}</span> — {ref.publisher}
                          {ref.note ? ` (${ref.note})` : ''}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </article>
        ) : (
          <div className="py-12 text-center">
            <BookOpen className="mx-auto h-8 w-8 opacity-40" />
            <p className="mt-2 text-sm">No chapters found in this edition.</p>
          </div>
        )}

        {/* Chapter Navigation Controls */}
        <footer className={`mt-12 flex flex-wrap items-center justify-between gap-3 border-t ${theme.border} pt-6`}>
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={() => goToChapter(currentIndex - 1)}
            className={`inline-flex h-11 items-center gap-2 rounded-lg border ${theme.border} ${theme.surfaceBg} px-4 text-xs font-semibold disabled:opacity-40`}
          >
            <ChevronLeft className="h-4 w-4" />
            Previous Chapter
          </button>

          <span className={`font-mono text-xs ${theme.muted}`}>
            {currentIndex + 1} / {chapters.length}
          </span>

          <button
            type="button"
            disabled={currentIndex >= chapters.length - 1}
            onClick={() => goToChapter(currentIndex + 1)}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#0D7A5F] px-5 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-40"
          >
            Next Chapter
            <ChevronRight className="h-4 w-4" />
          </button>
        </footer>
      </main>
    </div>
  );
};
