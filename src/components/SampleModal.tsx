import React, { useEffect, useState } from 'react';
import { BookOpen, FileText, Lock, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatMoney, getProductPriceInCurrency } from '../lib/currencies.ts';
import type { CurrencyCode, PlatformPublicSettings, Product } from '../types.ts';

interface SampleModalProps {
  product: Product | null;
  currency: CurrencyCode;
  settings?: PlatformPublicSettings | null;
  onClose: () => void;
  onNavigate: (path: string) => void;
}

interface SampleResponse {
  product: Product;
  freeSample: {
    hook: string;
    introParagraphs: string[];
    firstChapterHeading: string;
    firstChapterExcerpt: string[];
    keyInsight: string;
    pageNote: string;
  };
}

export const SampleModal: React.FC<SampleModalProps> = ({
  product,
  currency,
  settings,
  onClose,
  onNavigate,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleData, setSampleData] = useState<SampleResponse | null>(null);

  useEffect(() => {
    if (!product) {
      setSampleData(null);
      return;
    }
    setLoading(true);
    setError(null);
    apiRequest<SampleResponse>(`/api/products/${encodeURIComponent(product.slug)}/sample`)
      .then((res) => setSampleData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load sample preview.'))
      .finally(() => setLoading(false));
  }, [product?.slug]);

  useEffect(() => {
    if (!product) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [product, onClose]);

  if (!product) return null;

  const p = sampleData?.product ? { ...product, ...sampleData.product } : product;
  const fallbackExcerpt = (p.sample_preview_text || '').split(/\n{2,}/).filter(Boolean);
  const freeSample = sampleData?.freeSample || {
    hook: p.tagline || p.subtitle || p.title,
    introParagraphs: fallbackExcerpt.slice(0, 2).length > 0 ? fallbackExcerpt.slice(0, 2) : [p.description],
    firstChapterHeading: p.chapters_outline[0] ? `Chapter 1: ${p.chapters_outline[0].title}` : 'Opening Chapter Preview',
    firstChapterExcerpt: p.chapters_outline[0]
      ? [p.chapters_outline[0].summary, ...(p.chapters_outline[0].keyTakeaways || []).slice(0, 3)].filter(Boolean)
      : fallbackExcerpt.slice(2),
    keyInsight: p.what_you_learn[0] || 'Actionable framework ready for immediate execution.',
    pageNote: `Free Page-1 Preview · Complete edition includes ${
      p.pdf_page_count > 0 ? `${p.pdf_page_count} PDF pages` : `${p.word_count.toLocaleString()} words`
    } and instant library access.`,
  };

  const price = getProductPriceInCurrency(p, currency, settings?.currency_rates);
  const formattedPrice = p.is_free || price === 0 ? 'Free Edition' : formatMoney(price, currency);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B2E]/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="free-sample-title"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#DFC793] bg-[#FAF7F2] text-[#111B2E] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E6DFD3] bg-[#F4EFE6] px-6 py-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0D7A5F]">
              Free Page-1 Preview · {p.category_name}
            </p>
            <h2 id="free-sample-title" className="mt-1 font-display text-xl font-bold text-[#111B2E] sm:text-2xl">
              {p.title}
            </h2>
            {p.subtitle && <p className="mt-0.5 text-xs text-[#4A5568]">{p.subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sample preview"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] text-[#111B2E] hover:border-[#0D7A5F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#FAF7F2] px-6 py-6 sm:px-8">
          {error && !sampleData && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              Showing cached edition preview ({error}).
            </div>
          )}

          <div className="space-y-5 text-sm leading-relaxed text-[#1E293B]">
            <div className="rounded-xl border border-[#B8DEC9] bg-[#EAF6F0] px-5 py-4">
              <p className="font-display text-base font-semibold text-[#111B2E]">{freeSample.hook}</p>
            </div>

            <div className="space-y-3 text-[#2D3748]">
              {freeSample.introParagraphs.map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
            </div>

            <div className="rounded-xl border border-[#DFD6C5] bg-[#F4EFE6] p-5 sm:p-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#DFD6C5] pb-2.5 text-xs text-[#4A5568]">
                <span className="flex items-center gap-1.5 font-semibold text-[#111B2E]">
                  <BookOpen className="h-3.5 w-3.5 text-[#0D7A5F]" aria-hidden="true" />
                  {freeSample.firstChapterHeading}
                </span>
                <span className="numeric font-mono">
                  {loading
                    ? 'Loading...'
                    : p.pdf_page_count > 0
                    ? `${p.pdf_page_count} total pages`
                    : `${p.word_count.toLocaleString()} words`}
                </span>
              </div>

              <div className="space-y-3 text-[#111B2E]">
                {freeSample.firstChapterExcerpt.map((line, idx) => (
                  <p key={idx}>{line}</p>
                ))}
              </div>

              {freeSample.keyInsight && (
                <div className="mt-4 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-4 py-3 text-xs">
                  <span className="font-semibold text-[#9A6D1C]">Core Takeaway: </span>
                  <span className="text-[#111B2E]">{freeSample.keyInsight}</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-[#4A5568]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[#9A6D1C]" aria-hidden="true" />
              <span>{freeSample.pageNote}</span>
            </div>
          </div>
        </div>

        <div className="border-t border-[#E6DFD3] bg-[#F4EFE6] px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#4A5568]">
              <FileText className="h-4 w-4 text-[#0D7A5F]" aria-hidden="true" />
              <span>Full edition:</span>
              <span className="numeric font-mono font-bold text-[#111B2E]">{formattedPrice}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(`/library/${p.slug}`);
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-5 text-xs font-semibold text-white hover:bg-[#095C47]"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {p.is_free ? 'Open Book & Download Free' : 'Inspect Full Edition & Unlock'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg border border-[#DCD4C6] bg-white px-4 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
