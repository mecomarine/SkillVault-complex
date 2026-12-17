import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSearch,
  FileText,
  Flag,
  GraduationCap,
  Lock,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
} from 'lucide-react';
import { apiRequest, searchProductExtractedText, submitContentReport } from '../lib/api.ts';
import { formatMoney, getProductPriceInCurrency } from '../lib/currencies.ts';
import type { AuthUser, CurrencyCode, PlatformPublicSettings, Product, ReviewItem, TextSearchMatch } from '../types.ts';
import { BookCoverArt } from './BookCoverArt.tsx';
import { SampleModal } from './SampleModal.tsx';
import { StudyAssistantPanel } from './StudyAssistantPanel.tsx';

interface ProductDetailViewProps {
  slug: string;
  user: AuthUser | null;
  currency: CurrencyCode;
  publicSettings: PlatformPublicSettings;
  activeReferralCode: string | null;
  onNavigate: (path: string) => void;
  onOwnedUpdated: () => void;
  onDownload: (product: Product) => void;
  onToggleSave: (productId: number) => void;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  slug,
  user,
  currency,
  publicSettings,
  activeReferralCode,
  onNavigate,
  onOwnedUpdated,
  onDownload,
  onToggleSave,
}) => {
  const [loading, setLoading] = useState(true);
  const [product, setProduct] = useState<Product | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [hasAccess, setHasAccess] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSampleModal, setShowSampleModal] = useState(false);

  const [promoCode, setPromoCode] = useState('');
  const [promoResult, setPromoResult] = useState<{ code: string; discountPct: number; finalAmount: number } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [paystackUrl, setPaystackUrl] = useState<string | null>(null);

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);

  const [documentMeta, setDocumentMeta] = useState<any>(null);
  const [matchedCourses, setMatchedCourses] = useState<any[]>([]);
  const [showStudyAssistant, setShowStudyAssistant] = useState(false);
  const [textQuery, setTextQuery] = useState('');
  const [textSearchResults, setTextSearchResults] = useState<{
    matches: TextSearchMatch[];
    processingStatus: string;
    isScanned: boolean;
  } | null>(null);
  const [searchingText, setSearchingText] = useState(false);

  const [showReportBox, setShowReportBox] = useState(false);
  const [reportReason, setReportReason] = useState('broken_file');
  const [reportDetails, setReportDetails] = useState('');
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  const loadProduct = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{
        product: Product;
        reviews: ReviewItem[];
        hasAccess: boolean;
        isSaved: boolean;
        documentMeta?: any;
        matchedCourses?: any[];
      }>(`/api/products/${encodeURIComponent(slug)}`);
      setProduct(data.product);
      setReviews(data.reviews);
      setHasAccess(data.hasAccess);
      setIsSaved(data.isSaved);
      setDocumentMeta(data.documentMeta || null);
      setMatchedCourses(data.matchedCourses || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load guide details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProduct();
    setPromoResult(null);
    setPromoError(null);
    setCheckoutNotice(null);
    setPaystackUrl(null);
    setTextSearchResults(null);
    setReportNotice(null);
  }, [slug, user?.id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16">
        <div className="h-96 animate-pulse rounded-xl border border-[#E6DFD3] bg-white" />
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16">
        <button
          type="button"
          onClick={() => onNavigate('/pdf-library')}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#0D7A5F] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Library</span>
        </button>
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-8 text-red-900">
          {error || 'Edition not found.'}
        </div>
      </div>
    );
  }

  const basePrice = getProductPriceInCurrency(product, currency, publicSettings.currency_rates);
  const displayPrice = promoResult ? promoResult.finalAmount : basePrice;

  const handleApplyPromo = async () => {
    if (!promoCode.trim()) return;
    setPromoError(null);
    try {
      const res = await apiRequest<any>('/api/discounts/validate', {
        method: 'POST',
        body: JSON.stringify({ code: promoCode.trim(), productId: product.id, currency }),
      });
      setPromoResult({ code: res.code, discountPct: res.discountPct, finalAmount: res.finalAmount });
    } catch (err: any) {
      setPromoResult(null);
      setPromoError(err?.message || 'Invalid promo code.');
    }
  };

  const handleCheckout = async () => {
    if (!user) {
      onNavigate(`/login?returnTo=${encodeURIComponent(`/library/${product.slug}`)}`);
      return;
    }
    setCheckoutLoading(true);
    setCheckoutNotice(null);
    setPaystackUrl(null);
    try {
      if (displayPrice <= 0 && !promoResult) {
        await apiRequest(`/api/library/${product.id}/claim-free`, { method: 'POST' });
        setHasAccess(true);
        setCheckoutNotice('Free edition unlocked in your library. You can now read online or download your PDF.');
        onOwnedUpdated();
        return;
      }

      const res = await apiRequest<any>('/api/checkout/initialize', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          currency,
          discountCode: promoResult?.code || undefined,
          referralCode: activeReferralCode || undefined,
        }),
      });

      if (res.freeGranted) {
        setHasAccess(true);
        setCheckoutNotice('Access unlocked! Ready to read and download.');
        onOwnedUpdated();
      } else if (res.authorizationUrl) {
        setPaystackUrl(res.authorizationUrl);
        setCheckoutNotice(`Order ${res.order?.order_number} initialized. Complete Paystack verification to unlock.`);
      }
    } catch (err: any) {
      setCheckoutNotice(err?.message || 'Unable to start checkout.');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewSaving(true);
    setReviewNotice(null);
    try {
      await apiRequest('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id, rating, comment }),
      });
      setComment('');
      setReviewNotice('Thank you! Your verified buyer review has been published.');
      await loadProduct();
    } catch (err: any) {
      setReviewNotice(err?.message || 'Unable to post review.');
    } finally {
      setReviewSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <button
        type="button"
        onClick={() => onNavigate(product.product_format === 'digital_book' ? '/digital-books' : '/pdf-library')}
        className="mb-8 inline-flex items-center gap-2 text-xs font-semibold text-[#0D7A5F] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to {product.product_format === 'digital_book' ? 'Digital Books' : 'PDF Library'}</span>
      </button>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 items-start">
        {/* Left: Cover + Specs */}
        <div className="lg:col-span-4 space-y-4">
          <div className="overflow-hidden rounded-2xl border border-[#E6DFD3] shadow-sm">
            <BookCoverArt product={product} className="aspect-[3/4] w-full" />
          </div>

          <div className="rounded-xl border border-[#E6DFD3] bg-white p-4 space-y-2.5 text-xs text-[#4A5568]">
            <div className="flex justify-between gap-2">
              <span>Format</span>
              <span className="text-right font-mono font-semibold text-[#111B2E]">
                {product.product_format === 'both'
                  ? `PDF (${product.pdf_page_count || 'Full'} pp) + Online Book`
                  : product.product_format === 'digital_book'
                  ? 'Interactive Digital Book Only'
                  : 'Downloadable PDF Manual Only'}
              </span>
            </div>
            {product.subcategory && (
              <div className="flex justify-between gap-2">
                <span>Topic Shelf</span>
                <span className="text-right font-semibold text-[#111B2E]">{product.subcategory}</span>
              </div>
            )}
            {product.pdf_page_count > 0 && product.product_format !== 'digital_book' && (
              <div className="flex justify-between">
                <span>PDF Length</span>
                <span className="numeric font-mono font-semibold text-[#111B2E]">{product.pdf_page_count} Pages</span>
              </div>
            )}
            {product.word_count > 0 && (
              <div className="flex justify-between">
                <span>Word Count</span>
                <span className="numeric font-mono font-semibold text-[#111B2E]">
                  {product.word_count.toLocaleString()} words
                </span>
              </div>
            )}
            {product.pdf_size_bytes > 0 && product.product_format !== 'digital_book' && (
              <div className="flex justify-between">
                <span>PDF Size</span>
                <span className="numeric font-mono font-semibold text-[#111B2E]">
                  {(product.pdf_size_bytes / 1024).toFixed(1)} KB
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Verification</span>
              <span className="font-mono font-semibold text-[#0D7A5F]">
                {product.quality_status === 'Published' ? 'Quality & File Verified' : 'Verified File'}
              </span>
            </div>
            {(documentMeta?.doc_uid || product.doc_uid) && (
              <div className="flex justify-between">
                <span>Vault ID</span>
                <span className="font-mono text-[#111B2E]">{documentMeta?.doc_uid || product.doc_uid}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Edition / Rights</span>
              <span className="font-mono text-[#111B2E]">
                {product.edition || '1st Ed.'} · {documentMeta?.content_rights_status || product.content_rights_status || 'owned'}
              </span>
            </div>
            {documentMeta?.sha256 && (
              <div className="flex justify-between">
                <span>SHA-256</span>
                <span className="font-mono text-[11px] text-[#5A6577]">{String(documentMeta.sha256).slice(0, 14)}…</span>
              </div>
            )}
          </div>

          {matchedCourses.length > 0 && (
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#111B2E]">
                <GraduationCap className="h-4 w-4 text-[#0D7A5F]" />
                <span>Course Alignment</span>
              </div>
              <div className="space-y-2">
                {matchedCourses.slice(0, 4).map((mc) => (
                  <div key={mc.id} className="rounded-lg border border-[#F0EAE0] bg-[#FAF7F2] p-2">
                    <p className="font-mono font-semibold text-[#0D7A5F]">
                      {mc.code} · {mc.academic_level}
                    </p>
                    <p className="font-medium text-[#111B2E]">{mc.title}</p>
                    <p className="text-[10px] text-[#5A6577]">
                      {mc.is_official_verified ? 'Officially Verified Reading List' : 'Curriculum Match'}
                      {mc.university_short ? ` · ${mc.university_short}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {user && (
            <button
              type="button"
              onClick={() => setShowReportBox((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A6577] hover:text-[#111B2E]"
            >
              <Flag className="h-3.5 w-3.5" />
              <span>Report a broken file, copyright concern, or issue</span>
            </button>
          )}
        </div>

        {/* Right: Title, Purchase Box, Chapters, Reviews */}
        <div className="lg:col-span-8 space-y-8">
          <div className="border-b border-[#E6DFD3] pb-6">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-[#0D7A5F]">
              {product.category_name}
              {product.subcategory ? ` · ${product.subcategory}` : ''} · Edition #{String(product.guide_number).padStart(3, '0')}
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold leading-tight text-[#111B2E]">
              {product.title}
            </h1>
            {product.subtitle && (
              <p className="mt-3 text-base sm:text-lg leading-relaxed text-[#4A5568]">{product.subtitle}</p>
            )}
          </div>

          <p className="text-base leading-relaxed text-[#334155]">{product.description}</p>

          {/* Purchase & Reader Actions Box */}
          <div className="rounded-xl border border-[#DFC793] bg-white p-6 space-y-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-mono text-xs uppercase tracking-wider text-[#5A6577]">
                  Full Lifetime Digital Access
                </span>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="numeric font-mono text-3xl font-bold text-[#111B2E]">
                    {displayPrice <= 0 ? 'Free' : formatMoney(displayPrice, currency)}
                  </span>
                  {promoResult && (
                    <span className="numeric font-mono text-sm text-[#718096] line-through">
                      {formatMoney(basePrice, currency)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowSampleModal(true)}
                  className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-4 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
                >
                  <Eye className="h-4 w-4" />
                  Read Free Sample (Page 1)
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    if (!user) {
                      onNavigate(`/login?returnTo=${encodeURIComponent(`/library/${product.slug}`)}`);
                      return;
                    }
                    await onToggleSave(product.id);
                    setIsSaved(!isSaved);
                  }}
                  className={`inline-flex h-11 items-center gap-2 rounded-lg border px-4 text-xs font-semibold transition-colors ${
                    isSaved
                      ? 'border-[#B68425] bg-[#FBF6EC] text-[#9A6D1C]'
                      : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
                  }`}
                >
                  <Bookmark className="h-4 w-4" fill={isSaved ? 'currentColor' : 'none'} />
                  <span>{isSaved ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {hasAccess ? (
                <>
                  {product.has_digital && product.digital_reading_enabled && product.product_format !== 'pdf_guide' && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/read/${product.slug}`)}
                      className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#111B2E] px-5 text-xs font-semibold text-white hover:bg-[#1E2B45]"
                    >
                      <BookOpen className="h-4 w-4" />
                      Read Digital Book Online
                    </button>
                  )}
                  {product.has_pdf && product.product_format !== 'digital_book' && (
                    <button
                      type="button"
                      onClick={() => onDownload(product)}
                      className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#0D7A5F] px-6 text-xs font-semibold text-white hover:bg-[#095C47]"
                    >
                      <Download className="h-4 w-4" />
                      Download Verified PDF
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowStudyAssistant((v) => !v)}
                    className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-4 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{showStudyAssistant ? 'Hide AI Study Assistant' : 'AI Study Assistant'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={checkoutLoading}
                  onClick={handleCheckout}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#0D7A5F] px-6 text-sm font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  <Lock className="h-4 w-4" />
                  <span>
                    {checkoutLoading
                      ? 'Preparing Checkout...'
                      : displayPrice <= 0
                      ? 'Unlock Free Edition'
                      : 'Buy & Unlock Instant Access'}
                  </span>
                </button>
              )}
              {!hasAccess && basePrice > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate(user ? '/dashboard#subscription' : '/login?returnTo=/dashboard%23subscription')}
                  className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-4 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Or Unlock All 800+ Books with Pass</span>
                </button>
              )}
            </div>

            {!hasAccess && basePrice > 0 && (
              <div className="border-t border-[#F0EAE0] pt-4">
                <div className="flex flex-col sm:flex-row gap-2 max-w-md">
                  <div className="relative flex-1">
                    <Tag className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#5A6577]" />
                    <input
                      type="text"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                      placeholder="Promo code (optional)"
                      className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] pl-9 pr-3 font-mono text-xs uppercase text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    className="h-10 rounded-lg border border-[#111B2E] px-4 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white transition-colors"
                  >
                    Apply Code
                  </button>
                </div>
                {promoResult && (
                  <p className="mt-2 text-xs font-medium text-[#0D7A5F]">
                    Promo code {promoResult.code} applied ({promoResult.discountPct}% off).
                  </p>
                )}
                {promoError && <p className="mt-2 text-xs text-red-700">{promoError}</p>}
              </div>
            )}

            {checkoutNotice && (
              <div
                className={`rounded-lg border p-4 text-xs ${
                  paystackUrl || hasAccess
                    ? 'border-[#D3E5DE] bg-[#F4FAF7] text-[#095C47]'
                    : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}
              >
                <p>{checkoutNotice}</p>
                {paystackUrl ? (
                  <a
                    href={paystackUrl}
                    className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#0D7A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#095C47]"
                  >
                    <span>Continue to Paystack Secure Payment</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : !hasAccess && (
                  <button
                    type="button"
                    disabled={checkoutLoading}
                    onClick={handleCheckout}
                    className="mt-2.5 inline-flex items-center rounded-lg border border-amber-700 bg-white px-3.5 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {checkoutLoading ? 'Retrying...' : 'Retry Checkout'}
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#5A6577]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-[#0D7A5F]" />
                Paystack Verified · Supports NGN, USD, GBP, GHS, ZAR, KES &amp; International Cards
              </span>
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-4 w-4 text-[#0D7A5F]" />
                Permanent Library Access &amp; Re-Downloads
              </span>
            </div>
          </div>

          {showStudyAssistant && (
            <StudyAssistantPanel
              productId={product.id}
              productTitle={product.title}
              user={user}
              hasAccess={hasAccess}
              chaptersOutline={product.chapters_outline}
              onNavigate={onNavigate}
              onClose={() => setShowStudyAssistant(false)}
            />
          )}

          {showReportBox && user && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setReportNotice(null);
                try {
                  await submitContentReport({ productId: product.id, reason: reportReason, details: reportDetails });
                  setReportDetails('');
                  setReportNotice('Thank you. Your report has been logged for administrator review.');
                } catch (err: any) {
                  setReportNotice(err?.message || 'Could not submit report.');
                }
              }}
              className="rounded-xl border border-[#DFC793] bg-white p-5 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-[#111B2E]">Report an Issue with This Edition</h3>
                <button type="button" onClick={() => setShowReportBox(false)} className="text-[#5A6577]">Close</button>
              </div>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3"
              >
                <option value="broken_file">Broken or Unreadable File</option>
                <option value="corrupted_pages">Missing or Corrupted Pages</option>
                <option value="inaccurate_content">Factual / Technical Issue</option>
                <option value="copyright_concern">Copyright / Rights Concern</option>
                <option value="wrong_category">Wrong Subject Category</option>
                <option value="other">Other Issue</option>
              </select>
              <textarea
                required
                minLength={10}
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Describe the page numbers or issue in detail (min 10 characters)..."
                className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-3"
              />
              {reportNotice && <p className="font-medium text-[#0D7A5F]">{reportNotice}</p>}
              <button type="submit" className="rounded-lg bg-[#111B2E] px-4 py-2 font-semibold text-white hover:bg-[#0D7A5F]">
                Submit Report
              </button>
            </form>
          )}

          {/* In-Book Extracted Text Search */}
          <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-3">
            <div className="flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-[#0D7A5F]" />
              <h2 className="font-display text-lg font-bold text-[#111B2E]">Search Inside This Book</h2>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (textQuery.trim().length < 2) return;
                setSearchingText(true);
                try {
                  const res = await searchProductExtractedText(product.slug, textQuery.trim());
                  setTextSearchResults(res);
                } finally {
                  setSearchingText(false);
                }
              }}
              className="flex gap-2"
            >
              <input
                type="search"
                value={textQuery}
                onChange={(e) => setTextQuery(e.target.value)}
                placeholder="Search any keyword, concept, or formula across extracted pages..."
                className="h-10 flex-1 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              />
              <button
                type="submit"
                disabled={searchingText}
                className="h-10 rounded-lg bg-[#111B2E] px-4 text-xs font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
              >
                {searchingText ? 'Searching...' : 'Find Pages'}
              </button>
            </form>
            {textSearchResults && (
              <div className="space-y-2 text-xs">
                {textSearchResults.isScanned ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                    This PDF appears to be scanned without a selectable text layer (`ocr_needed`). Full-text search requires OCR indexing first.
                  </p>
                ) : textSearchResults.matches.length === 0 ? (
                  <p className="text-[#5A6577]">
                    No indexed matches found for “{textQuery}” (Index status: {textSearchResults.processingStatus}).
                  </p>
                ) : (
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {textSearchResults.matches.map((m, idx) => (
                      <div key={idx} className="rounded-lg border border-[#F0EAE0] bg-[#FAF7F2] p-3">
                        <p className="font-mono font-semibold text-[#0D7A5F]">
                          Page {m.pageNumber}{m.chapterLabel ? ` · ${m.chapterLabel}` : ''}
                        </p>
                        <p className="mt-1 text-[#334155]">{m.snippet}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {(product.what_you_learn.length > 0 || product.who_is_it_for.length > 0) && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {product.what_you_learn.length > 0 && (
                <div className="rounded-xl border border-[#E6DFD3] bg-white p-6">
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">What You Will Learn</h2>
                  <ul className="mt-4 space-y-3 text-sm text-[#334155]">
                    {product.what_you_learn.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0D7A5F]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {product.who_is_it_for.length > 0 && (
                <div className="rounded-xl border border-[#E6DFD3] bg-white p-6">
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">Who This Guide Is For</h2>
                  <ul className="mt-4 space-y-3 text-sm text-[#334155]">
                    {product.who_is_it_for.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[#9A6D1C]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {product.chapters_outline.length > 0 && (
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-6">
              <h2 className="font-display text-2xl font-bold text-[#111B2E]">Table of Contents</h2>
              <div className="mt-5 divide-y divide-[#F0EAE0]">
                {product.chapters_outline.map((ch) => (
                  <div key={ch.number} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex items-baseline gap-3">
                      <span className="font-mono text-xs font-bold text-[#0D7A5F]">
                        CH {String(ch.number).padStart(2, '0')}
                      </span>
                      <h3 className="font-display text-base font-semibold text-[#111B2E]">{ch.title}</h3>
                    </div>
                    {ch.summary && <p className="mt-1 pl-12 text-sm text-[#4A5568]">{ch.summary}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Reviews */}
          <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#111B2E]">Verified Reader Reviews</h2>
              <p className="mt-1 text-xs text-[#5A6577]">
                Reviews are restricted strictly to verified readers and purchasers.
              </p>
            </div>

            {reviews.length === 0 ? (
              <p className="text-sm text-[#4A5568]">No verified buyer reviews yet.</p>
            ) : (
              <div className="space-y-4">
                {reviews.map((rev) => (
                  <div key={rev.id} className="border-t border-[#F0EAE0] pt-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-[#111B2E]">{rev.user_name}</span>
                      <span className="font-mono text-xs text-[#0D7A5F]">{rev.rating}/5 · Verified Buyer</span>
                    </div>
                    <p className="mt-1.5 text-sm text-[#334155]">{rev.comment}</p>
                  </div>
                ))}
              </div>
            )}

            {hasAccess && user && (
              <form onSubmit={handleSubmitReview} className="border-t border-[#E6DFD3] pt-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#111B2E]">Leave Your Verified Review</h3>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button key={star} type="button" onClick={() => setRating(star)} className="p-1">
                      <Star
                        className={`h-5 w-5 ${
                          star <= rating ? 'fill-[#B68425] text-[#B68425]' : 'text-[#CBD5E1]'
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share how practical and helpful this manual was..."
                  className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-3 text-sm text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                />
                {reviewNotice && <p className="text-xs text-[#0D7A5F]">{reviewNotice}</p>}
                <button
                  type="submit"
                  disabled={reviewSaving}
                  className="rounded-lg bg-[#111B2E] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
                >
                  {reviewSaving ? 'Submitting...' : 'Submit Review'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      <SampleModal
        product={showSampleModal ? product : null}
        currency={currency}
        settings={publicSettings}
        onClose={() => setShowSampleModal(false)}
        onNavigate={onNavigate}
      />
    </div>
  );
};
