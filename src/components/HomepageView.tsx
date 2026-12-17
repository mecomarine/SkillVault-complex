import React, { useState } from 'react';
import { ArrowRight, BookOpen, Check, ShieldCheck } from 'lucide-react';
import heroDeskImg from '../assets/images/hero_editorial_desk_1795612892658.jpg';
import { formatMoney, getProductPriceInCurrency } from '../lib/currencies.ts';
import type { AuthUser, CatalogCounts, Category, CurrencyCode, PlatformPublicSettings, Product } from '../types.ts';
import { BookCard, BookCoverArt } from './BookCoverArt.tsx';
import { SampleModal } from './SampleModal.tsx';
import { AuthCard } from './AuthViews.tsx';

interface HomepageViewProps {
  products: Product[];
  wealthStories?: Product[];
  categories: Category[];
  catalogCounts: CatalogCounts | null;
  currency: CurrencyCode;
  settings: PlatformPublicSettings | null;
  user: AuthUser | null;
  ownedProductIds: number[];
  onNavigate: (path: string) => void;
  onAuthSuccess: (user: AuthUser, token: string, redirect?: string) => void;
}

export const HomepageView: React.FC<HomepageViewProps> = ({
  products,
  wealthStories = [],
  categories,
  catalogCounts,
  currency,
  settings,
  user,
  ownedProductIds,
  onNavigate,
  onAuthSuccess,
}) => {
  const [sampleProduct, setSampleProduct] = useState<Product | null>(null);
  const [wealthFilter, setWealthFilter] = useState<'all' | 'Founders & Titans' | 'Wealth Mindset & Strategy' | 'African Builders'>('all');

  const wealthLibraryList =
    wealthStories.length > 0
      ? wealthStories
      : products.filter((p) => p.category_slug === 'wealth-stories-billionaire-journeys');
  const filteredWealthStories =
    wealthFilter === 'all'
      ? wealthLibraryList.slice(0, 8)
      : wealthLibraryList.filter((p) => (p.subcategory || '').toLowerCase() === wealthFilter.toLowerCase()).slice(0, 8);

  const featuredGuides = products.filter((p) => p.is_featured && p.category_slug !== 'wealth-stories-billionaire-journeys').slice(0, 4);
  const coreCatalogue = products.slice(0, 3);
  const paidSchedule = products.filter((p) => !p.is_free && p.price_ngn > 0).slice(0, 5);

  const pdfCount = catalogCounts?.pdfGuides ?? products.filter((p) => p.has_pdf).length;
  const digitalCount = catalogCounts?.digitalBooks ?? products.filter((p) => p.has_digital).length;
  const totalPublished = catalogCounts?.published ?? products.length;
  const standaloneDocsCount = catalogCounts?.standaloneDocuments ?? 24;
  const commissionPct = settings?.affiliate_commission_pct ?? 30;

  return (
    <div>
      {/* HERO SECTION */}
      <section className="border-b border-[#E6DFD3] bg-[#FAF7F2]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="grid items-stretch gap-8 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">
                Global PDF Guides · Digital Books · Verified Downloads
              </p>
              <h1 className="mt-3 max-w-xl font-display text-[clamp(2.25rem,4.2vw,3.5rem)] font-bold leading-[1.08] text-[#111B2E] [text-wrap:balance]">
                Practical knowledge.{' '}
                <span className="text-[#0D7A5F]">Built for real life.</span>
              </h1>
              <p className="mt-4 max-w-lg text-base leading-relaxed text-[#4A5568]">
                {totalPublished.toLocaleString()} verified editions: {pdfCount.toLocaleString()} downloadable PDF manuals,{' '}
                {digitalCount.toLocaleString()} interactive online digital books, and global pricing across 11 currencies.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/pdf-library')}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-[#0D7A5F] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#095C47] whitespace-nowrap shrink-0"
                >
                  Explore PDF Library
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/digital-books')}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-[#D4CBB8] bg-white px-5 text-sm font-semibold text-[#111B2E] transition-colors hover:border-[#0D7A5F] hover:text-[#0D7A5F] whitespace-nowrap shrink-0"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  Read Digital Books
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/documents')}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-[#D4CBB8] bg-white px-4 text-sm font-semibold text-[#111B2E] transition-colors hover:border-[#0D7A5F] hover:text-[#0D7A5F] whitespace-nowrap shrink-0"
                >
                  Workbooks ({standaloneDocsCount})
                </button>
                <a
                  href="#affiliate"
                  className="inline-flex h-12 items-center justify-center gap-1.5 px-3 text-sm font-semibold text-[#0D7A5F] hover:underline whitespace-nowrap shrink-0"
                >
                  Earn {commissionPct}% affiliate
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full overflow-hidden rounded-2xl border border-[#E6DFD3] bg-[#F4EFE6]">
                <img
                  src={heroDeskImg}
                  alt="SkillVault editorial workspace with field guides on a travertine desk"
                  referrerPolicy="no-referrer"
                  className="h-full min-h-[260px] w-full object-cover"
                />
              </div>
            </div>
          </div>

          <dl className="mt-10 grid grid-cols-2 gap-4 border-t border-[#E6DFD3] pt-8 sm:grid-cols-4">
            <div>
              <dt className="text-xs font-medium text-[#5A6577]">PDF Handbooks</dt>
              <dd className="numeric mt-1 font-mono text-2xl font-semibold text-[#111B2E]">
                {pdfCount.toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[#5A6577]">Digital Books</dt>
              <dd className="numeric mt-1 font-mono text-2xl font-semibold text-[#111B2E]">
                {digitalCount.toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[#5A6577]">Affiliate Commission</dt>
              <dd className="numeric mt-1 font-mono text-2xl font-semibold text-[#0D7A5F]">{commissionPct}%</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[#5A6577]">Global Currencies</dt>
              <dd className="mt-1 font-display text-xl font-semibold text-[#111B2E]">11 Regions</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* ETHOS & COLLECTIONS STRIP */}
      <section className="border-b border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="grid gap-6 md:grid-cols-12 md:items-center">
            <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-6 md:col-span-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#9A6D1C]">
                {settings?.brand_name || 'SkillVault'} Ethos
              </p>
              <p className="mt-2 font-display text-2xl font-bold leading-tight text-[#111B2E]">
                {settings?.motto_heading || 'NO KNOWLEDGE IS A WASTE'}
              </p>
              <p className="mt-1.5 text-sm text-[#4A5568]">
                {settings?.motto_subheading || 'Learn Something. Build Something. Become Something.'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 md:col-span-7">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#0D7A5F]">
                Dedicated Collections &amp; Life Shelves
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold text-[#111B2E]">
                Browse {totalPublished.toLocaleString()} verified books &amp; guides across {categories.length} categories
              </h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {categories.map((cat) => (
                  <button
                    key={cat.slug}
                    type="button"
                    onClick={() => onNavigate(`/library?category=${encodeURIComponent(cat.slug)}`)}
                    className="rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] px-3 py-1.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F] hover:text-[#0D7A5F]"
                  >
                    {cat.name} ({cat.product_count ?? 0})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onNavigate('/digital-books')}
                  className="rounded-lg border border-[#D3E5DE] bg-[#F4FAF7] px-3 py-1.5 text-xs font-semibold text-[#0D7A5F] hover:border-[#0D7A5F]"
                >
                  Digital Books ({digitalCount.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/documents')}
                  className="rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-3 py-1.5 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
                >
                  Workbooks &amp; Templates ({standaloneDocsCount})
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* WEALTH STORIES & BILLIONAIRE JOURNEYS SHOWCASE */}
      {wealthLibraryList.length > 0 && (
        <section id="wealth-stories" className="border-b border-[#E6DFD3] bg-[#FAF7F2]">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#9A6D1C]">
                  Signature Collection · {wealthLibraryList.length} Verified Editions
                </p>
                <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#111B2E]">
                  Wealth Stories &amp; Billionaire Journeys
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm text-[#4A5568]">
                  In-depth case studies examining how global technology builders, industrialists, investors, and public-enterprise leaders compounded institutions, capital, and strategic leverage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/library?category=wealth-stories-billionaire-journeys')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-4 py-2 text-xs font-semibold text-[#0D7A5F] hover:bg-[#0D7A5F] hover:text-white transition-colors"
              >
                Explore all {wealthLibraryList.length} Wealth Stories
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {(['all', 'Founders & Titans', 'Wealth Mindset & Strategy', 'African Builders'] as const).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setWealthFilter(tabKey)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold border transition-colors ${
                    wealthFilter === tabKey
                      ? 'border-[#111B2E] bg-[#111B2E] text-white'
                      : 'border-[#DCD4C6] bg-white text-[#4A5568] hover:border-[#0D7A5F] hover:text-[#111B2E]'
                  }`}
                >
                  {tabKey === 'all' ? `Featured Highlights (${wealthLibraryList.length})` : tabKey}
                </button>
              ))}
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {filteredWealthStories.map((p) => (
                <BookCard
                  key={p.id}
                  product={p}
                  currency={currency}
                  settings={settings}
                  owned={ownedProductIds.includes(p.id)}
                  onNavigate={onNavigate}
                  onSelectSample={setSampleProduct}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* FEATURED SHOWCASE */}
      {featuredGuides.length > 0 && (
        <section className="border-b border-[#E6DFD3] bg-[#FAF7F2]">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#9A6D1C]">
                  Featured Editions
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold text-[#111B2E]">
                  High-impact manuals &amp; interactive digital books
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/library')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D7A5F] hover:underline"
              >
                Explore all {totalPublished.toLocaleString()} books
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {featuredGuides.map((p) => (
                <BookCard
                  key={p.id}
                  product={p}
                  currency={currency}
                  settings={settings}
                  owned={ownedProductIds.includes(p.id)}
                  onNavigate={onNavigate}
                  onSelectSample={setSampleProduct}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CORE CATALOGUE */}
      <section id="guides" className="scroll-mt-20 border-b border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">
                The Core Catalogue
              </p>
              <h2 className="mt-1.5 font-display text-3xl font-bold text-[#111B2E]">
                Choose your skill level
              </h2>
            </div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-[#4A5568]">
              <ShieldCheck className="h-4 w-4 text-[#0D7A5F]" aria-hidden="true" />
              Verified Paystack payment unlocks instant PDF &amp; digital reading access
            </p>
          </div>

          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {coreCatalogue.map((product) => {
              const price = getProductPriceInCurrency(product, currency, settings?.currency_rates);
              const formattedPrice = product.is_free || price === 0 ? 'Free' : formatMoney(price, currency);
              const highlights =
                product.what_you_learn.length > 0
                  ? product.what_you_learn.slice(0, 3)
                  : product.chapters_outline.slice(0, 3).map((c) => c.title);

              return (
                <article
                  key={product.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-[#E6DFD3] bg-white transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
                >
                  <div
                    onClick={() => onNavigate(`/library/${product.slug}`)}
                    className="group relative aspect-[3/4] w-full cursor-pointer overflow-hidden bg-[#F4EFE6]"
                  >
                    <BookCoverArt product={product} className="h-full w-full" />
                  </div>

                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center gap-1.5 text-xs text-[#5A6577]">
                      <span className="truncate">{product.category_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {product.pdf_page_count > 0
                          ? `${product.pdf_page_count} pages`
                          : `${product.word_count.toLocaleString()} words`}
                      </span>
                    </div>

                    <h3
                      onClick={() => onNavigate(`/library/${product.slug}`)}
                      className="mt-1.5 cursor-pointer font-display text-xl font-bold text-[#111B2E] hover:text-[#0D7A5F]"
                    >
                      {product.title}
                    </h3>

                    <p className="mt-1.5 text-sm leading-relaxed text-[#4A5568] line-clamp-2">
                      {product.tagline || product.subtitle || product.description}
                    </p>

                    <ul className="mt-4 space-y-1.5 border-t border-[#F0EAE0] pt-3.5 text-xs text-[#2D3748]">
                      {highlights.map((feat, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D7A5F]" aria-hidden="true" />
                          <span className="line-clamp-1">{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-auto pt-5">
                      <div className="flex items-baseline justify-between gap-2 pb-3">
                        <span className="numeric font-mono text-2xl font-bold text-[#111B2E]">
                          {formattedPrice}
                        </span>
                        {product.has_digital && (
                          <span className="text-xs font-semibold text-[#0D7A5F]">PDF + Digital Reader</span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSampleProduct(product)}
                          className="inline-flex h-10 items-center justify-center rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F] hover:text-[#0D7A5F]"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/library/${product.slug}`)}
                          className="inline-flex h-10 items-center justify-center rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-white hover:bg-[#095C47]"
                        >
                          {ownedProductIds.includes(product.id) || product.is_free ? 'Open Book' : 'Buy Edition'}
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="border-b border-[#E6DFD3] bg-[#FAF7F2]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">How it works</p>
          <h2 className="mt-1.5 font-display text-2xl font-bold text-[#111B2E]">Three steps, no fluff</h2>
          <div className="mt-6 grid gap-6 md:grid-cols-3">
            {[
              {
                num: '01',
                title: 'Pick your guide or digital book',
                desc: `Start with a free Page-1 Sample preview across ${totalPublished} verified PDF manuals and interactive digital editions.`,
              },
              {
                num: '02',
                title: 'Verified Paystack checkout',
                desc: 'Card, bank transfer, or USSD — plus promo code support across 11 global currencies. Access unlocks immediately after server verification.',
              },
              {
                num: '03',
                title: 'Read online or download PDF',
                desc: 'Download your verified PDF manual anytime from My Library or read inside the interactive chapter reader with saved progress.',
              },
            ].map((step) => (
              <div key={step.num} className="rounded-xl border border-[#E6DFD3] bg-white p-6">
                <span className="numeric font-mono text-sm font-semibold text-[#0D7A5F]">{step.num}</span>
                <h3 className="mt-2 font-display text-lg font-semibold text-[#111B2E]">{step.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4A5568]">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* AFFILIATE PROGRAMME */}
      <section id="affiliate" className="scroll-mt-20 border-b border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">Affiliate Programme</p>
              <h2 className="mt-2 font-display text-3xl font-bold text-[#111B2E]">
                Earn {commissionPct}% on every verified guide &amp; library sale
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#4A5568]">
                Promote any of our {pdfCount.toLocaleString()} PDF handbooks or {digitalCount.toLocaleString()} interactive digital books with unique
                product-specific referral links. When Paystack confirms settlement, your commission is credited automatically.
              </p>
              <p className="mt-3 text-xs leading-relaxed text-[#5A6577]">
                Direct visits credit no one. No commission is credited on free downloads, failed payments, or self-referrals.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/affiliate')}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#111B2E] px-5 text-xs font-semibold text-white hover:bg-[#1E2B45]"
                >
                  {user ? 'Open Affiliate Dashboard' : 'Join as an affiliate'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E6DFD3] bg-white lg:col-span-6">
              <div className="border-b border-[#F0EAE0] bg-[#FAF7F2] px-5 py-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#111B2E]">
                  Commission Schedule ({commissionPct}% Base Rate)
                </p>
              </div>
              <table className="w-full text-left text-sm">
                <tbody className="divide-y divide-[#F0EAE0]">
                  {paidSchedule.map((item) => {
                    const price = getProductPriceInCurrency(item, currency, settings?.currency_rates);
                    const commission = Math.round(price * (commissionPct / 100));
                    return (
                      <tr key={item.slug}>
                        <td className="px-5 py-3 font-medium text-[#111B2E]">{item.title}</td>
                        <td className="numeric px-5 py-3 font-mono text-xs text-[#5A6577]">
                          {formatMoney(price, currency)}
                        </td>
                        <td className="numeric px-5 py-3 text-right font-mono font-semibold text-[#0D7A5F]">
                          {formatMoney(commission, currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* BOTTOM INLINE AUTH SECTION WHEN LOGGED OUT */}
      {!user && (
        <section className="bg-[#FAF7F2] py-14">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <AuthCard
              initialMode="signup"
              defaultCurrency={currency}
              onAuthSuccess={onAuthSuccess}
              onNavigate={onNavigate}
            />
          </div>
        </section>
      )}

      <SampleModal
        product={sampleProduct}
        currency={currency}
        settings={settings}
        onClose={() => setSampleProduct(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
};
