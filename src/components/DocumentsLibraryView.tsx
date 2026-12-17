import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Lock,
  Search,
  X,
} from 'lucide-react';
import { downloadMemberDocument, fetchPublicDocuments, previewPublicDocument } from '../lib/api.ts';
import type { AuthUser, Category, ManagedDocumentItem } from '../types.ts';

interface DocumentsLibraryViewProps {
  user: AuthUser | null;
  categories: Category[];
  onNavigate: (path: string) => void;
}

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatLabel(fmt: string): string {
  switch (fmt.toLowerCase()) {
    case 'docx':
      return 'Word Workbook (.DOCX)';
    case 'doc':
      return 'Word Document (.DOC)';
    case 'md':
      return 'Markdown Template (.MD)';
    case 'txt':
      return 'Plain Text Checklist (.TXT)';
    case 'json':
      return 'Structured JSON (.JSON)';
    default:
      return `${fmt.toUpperCase()} File`;
  }
}

export const DocumentsLibraryView: React.FC<DocumentsLibraryViewProps> = ({ user, categories, onNavigate }) => {
  const [items, setItems] = useState<ManagedDocumentItem[]>([]);
  const [formatStats, setFormatStats] = useState<Array<{ file_format: string; count: number }>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingUid, setDownloadingUid] = useState<string | null>(null);

  const [previewData, setPreviewData] = useState<{
    document: ManagedDocumentItem & { fileExists?: boolean };
    previewExcerpt: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchPublicDocuments({
      page,
      limit: 24,
      format: formatFilter,
      category: categoryFilter,
      search: debouncedSearch,
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items || []);
        setTotal(res.total || 0);
        setTotalPages(res.totalPages || 1);
        setFormatStats(res.formatStats || []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load Workbooks & Templates.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, formatFilter, categoryFilter, debouncedSearch]);

  const docCategories = useMemo(() => {
    const known = new Map<string, string>();
    for (const c of categories) {
      known.set(c.slug, c.name);
    }
    known.set('general-documents', 'General Documents');
    return [
      { slug: 'all', name: 'All Subject Areas' },
      { slug: 'education-learning-study-skills', name: known.get('education-learning-study-skills') || 'Education & Study Skills' },
      { slug: 'marketing-sales-ecommerce', name: known.get('marketing-sales-ecommerce') || 'Marketing, Sales & Affiliate' },
      { slug: 'career-personal-development', name: known.get('career-personal-development') || 'Career & Personal Development' },
      { slug: 'artificial-intelligence-technology', name: known.get('artificial-intelligence-technology') || 'AI & Technology' },
      { slug: 'business-entrepreneurship', name: known.get('business-entrepreneurship') || 'Business & Entrepreneurship' },
      { slug: 'general-documents', name: 'General Documents' },
    ];
  }, [categories]);

  const totalAllFormats = useMemo(
    () => formatStats.reduce((sum, s) => sum + Number(s.count || 0), 0),
    [formatStats]
  );

  const handlePreview = async (doc: ManagedDocumentItem) => {
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await previewPublicDocument(doc.doc_uid);
      setPreviewData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to preview document.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownload = async (doc: ManagedDocumentItem) => {
    if (!user) {
      onNavigate(`/login?returnTo=${encodeURIComponent('/documents')}`);
      return;
    }
    setDownloadingUid(doc.doc_uid);
    setError(null);
    setNotice(null);
    try {
      await downloadMemberDocument(doc.doc_uid, doc.original_filename);
      setNotice(`Downloaded "${doc.original_filename}".`);
    } catch (err: any) {
      setError(err?.message || 'Download failed.');
    } finally {
      setDownloadingUid(null);
    }
  };

  return (
    <div className="bg-[#FAF7F2]">
      <section className="border-b border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">
                SkillVault Companion Resource Library
              </p>
              <h1 className="mt-1.5 font-display text-3xl font-bold text-[#111B2E]">
                Workbooks, Templates &amp; Checklists
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#4A5568]">
                Practical downloadable Word workbooks (.DOCX), Markdown templates (.MD), checklists (.TXT), and
                structured reference datasets (.JSON) stored directly in the SkillVault library. Preview any file and
                sign in with your SkillVault account to download.
              </p>
            </div>
            <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] px-4 py-3 text-xs text-[#111B2E]">
              <p className="font-semibold text-[#9A6D1C]">Active Member Resource Files</p>
              <p className="mt-1 font-mono text-[11px] text-[#4A5568]">
                {(totalAllFormats || total).toLocaleString()} verified workbooks &amp; templates ready
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-12">
            <div className="relative sm:col-span-5">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6577]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search study planners, affiliate trackers, CV templates..."
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white pl-10 pr-4 text-sm text-[#111B2E] placeholder:text-[#8A94A6] focus:border-[#0D7A5F] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <select
                value={formatFilter}
                onChange={(e) => {
                  setFormatFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by document format"
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                <option value="all">All File Formats ({totalAllFormats || total})</option>
                {formatStats.map((st) => (
                  <option key={st.file_format} value={st.file_format}>
                    .{st.file_format.toUpperCase()} Files ({st.count})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by subject area"
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                {docCategories.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 space-y-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}><X className="h-4 w-4" /></button>
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] px-4 py-3 text-xs text-[#085340] flex items-center justify-between">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)}><X className="h-4 w-4" /></button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A6577]">
          <p className="flex items-center gap-2 font-medium">
            <FileSpreadsheet className="h-4 w-4 text-[#0D7A5F]" />
            Showing <span className="font-mono font-semibold text-[#111B2E]">{items.length}</span> of{' '}
            <span className="font-mono font-semibold text-[#111B2E]">{total}</span> standalone documents
          </p>
          {!user && (
            <button
              type="button"
              onClick={() => onNavigate('/login?returnTo=/documents')}
              className="font-semibold text-[#0D7A5F] hover:underline"
            >
              Sign in for one-click downloads →
            </button>
          )}
        </div>

        {loading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-56 animate-pulse rounded-xl border border-[#E6DFD3] bg-white" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-[#E6DFD3] bg-white p-10 text-center">
            <h2 className="font-display text-xl font-bold text-[#111B2E]">No matching workbooks found</h2>
            <p className="mt-2 text-sm text-[#4A5568]">Try resetting your format or subject filters.</p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDebouncedSearch('');
                setFormatFilter('all');
                setCategoryFilter('all');
                setPage(1);
              }}
              className="mt-4 rounded-lg bg-[#0D7A5F] px-5 py-2 text-xs font-semibold text-white"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((doc) => {
              const Icon =
                doc.file_format === 'json'
                  ? FileCode2
                  : doc.file_format === 'docx' || doc.file_format === 'doc'
                  ? BookOpen
                  : FileText;
              return (
                <article
                  key={doc.doc_uid}
                  className="flex flex-col justify-between rounded-xl border border-[#E6DFD3] bg-white p-5 transition-shadow hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded bg-[#111B2E] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                        <Icon className="h-3 w-3" />
                        .{doc.file_format}
                      </span>
                      <span className="font-mono text-[11px] text-[#5A6577]">
                        {formatBytes(doc.file_size_bytes)}
                      </span>
                    </div>
                    <h2 className="mt-3 font-display text-lg font-bold leading-snug text-[#111B2E]">
                      {doc.title}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#4A5568] line-clamp-3">
                      {doc.description}
                    </p>
                    <p className="mt-3 font-mono text-[10px] text-[#0D7A5F]">
                      {doc.doc_uid} · {formatLabel(doc.file_format)}
                    </p>
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-2 border-t border-[#F0EAE0] pt-4">
                    <button
                      type="button"
                      disabled={previewLoading}
                      onClick={() => handlePreview(doc)}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      disabled={downloadingUid === doc.doc_uid}
                      onClick={() => handleDownload(doc)}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                    >
                      {user ? <Download className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      <span>
                        {downloadingUid === doc.doc_uid
                          ? 'Downloading...'
                          : user
                          ? 'Download'
                          : 'Sign in'}
                      </span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E6DFD3] pt-5 text-xs text-[#4A5568]">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[#DCD4C6] bg-white px-3.5 py-1.5 font-semibold disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-[#DCD4C6] bg-white px-3.5 py-1.5 font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {previewData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E6DFD3] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6DFD3] bg-[#FAF7F2] px-5 py-4">
              <div>
                <p className="font-mono text-[11px] uppercase text-[#0D7A5F]">
                  {previewData.document.doc_uid} · .{previewData.document.file_format.toUpperCase()} ·{' '}
                  {formatBytes(previewData.document.file_size_bytes)}
                </p>
                <h3 className="mt-0.5 font-display text-lg font-bold text-[#111B2E]">
                  {previewData.document.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="rounded-lg border border-[#DCD4C6] bg-white p-1.5 text-[#111B2E]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-[#FAF7F2] p-5 font-mono text-xs leading-relaxed text-[#1E293B] whitespace-pre-wrap">
              {previewData.previewExcerpt}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6DFD3] bg-white px-5 py-3.5 text-xs">
              <span className="text-[#5A6577]">File: {previewData.document.original_filename}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewData(null)}
                  className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold text-[#111B2E]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(previewData.document)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 py-2 font-semibold text-white hover:bg-[#095C47]"
                >
                  {user ? <Download className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  <span>{user ? 'Download Complete File' : 'Sign in to Download'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
