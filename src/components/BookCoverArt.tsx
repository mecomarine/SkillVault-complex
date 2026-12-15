import React, { useState } from 'react';
import { ArrowRight, BookOpen, Eye, Star } from 'lucide-react';
import { formatMoney, getProductPriceInCurrency } from '../lib/currencies.ts';
import type { CurrencyCode, PlatformPublicSettings, Product } from '../types.ts';

export const COVER_PALETTES: Record<
  string,
  { bg: string; spine: string; ink: string; accent: string; svgBg: string; svgBand: string; svgAccent: string; svgText: string; svgMuted: string; svgBorder: string; label: string }
> = {
  emerald: {
    label: 'Emerald Folio',
    bg: 'from-[#0D7A5F] to-[#085340]',
    spine: 'bg-[#063E30]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#E8C574]',
    svgBg: '#0D7A5F',
    svgBand: '#085340',
    svgAccent: '#E8C574',
    svgText: '#FAF7F2',
    svgMuted: '#CBEAD9',
    svgBorder: '#168E70',
  },
  navy: {
    label: 'Midnight Navy',
    bg: 'from-[#162744] to-[#0E192D]',
    spine: 'bg-[#09111F]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#E8C574]',
    svgBg: '#162744',
    svgBand: '#0E192D',
    svgAccent: '#E8C574',
    svgText: '#FAF7F2',
    svgMuted: '#CBD5E1',
    svgBorder: '#243C66',
  },
  gold: {
    label: 'Burnished Gold',
    bg: 'from-[#9A6D1C] to-[#745012]',
    spine: 'bg-[#5B3E0B]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#FBF3E0]',
    svgBg: '#9A6D1C',
    svgBand: '#745012',
    svgAccent: '#FBF3E0',
    svgText: '#FFFDF8',
    svgMuted: '#F3DFC1',
    svgBorder: '#B68425',
  },
  charcoal: {
    label: 'Obsidian Slate',
    bg: 'from-[#28313E] to-[#1A2029]',
    spine: 'bg-[#12161D]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#E8C574]',
    svgBg: '#1E242B',
    svgBand: '#12161B',
    svgAccent: '#34D399',
    svgText: '#F9FAFB',
    svgMuted: '#CBD5E1',
    svgBorder: '#334155',
  },
  plum: {
    label: 'Imperial Plum',
    bg: 'from-[#5A3566] to-[#3E2247]',
    spine: 'bg-[#2C1733]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#F3D7A0]',
    svgBg: '#3B1E3D',
    svgBand: '#261128',
    svgAccent: '#F1C27D',
    svgText: '#FFFDF9',
    svgMuted: '#E4CEE5',
    svgBorder: '#5E3261',
  },
  teal: {
    label: 'Deep Aegean',
    bg: 'from-[#0E646E] to-[#08464E]',
    spine: 'bg-[#053339]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#E8C574]',
    svgBg: '#0B5360',
    svgBand: '#073E4A',
    svgAccent: '#F6DF9F',
    svgText: '#FFFFFF',
    svgMuted: '#CBE5EA',
    svgBorder: '#197D92',
  },
  ochre: {
    label: 'Warm Ochre',
    bg: 'from-[#9C4E30] to-[#74371F]',
    spine: 'bg-[#5A2916]',
    ink: 'text-[#FAF7F2]',
    accent: 'text-[#F7E3BC]',
    svgBg: '#7C4A15',
    svgBand: '#52300C',
    svgAccent: '#FAF0D7',
    svgText: '#FFFDF8',
    svgMuted: '#F3DFC1',
    svgBorder: '#A46623',
  },
  ivory: {
    label: 'Classic Ivory',
    bg: 'from-[#EFE8DA] to-[#E2D8C5]',
    spine: 'bg-[#D3C6AE]',
    ink: 'text-[#111B2E]',
    accent: 'text-[#0D7A5F]',
    svgBg: '#F4EFE6',
    svgBand: '#E6DFD3',
    svgAccent: '#0D7A5F',
    svgText: '#111B2E',
    svgMuted: '#4A5568',
    svgBorder: '#D4CBB8',
  },
};

export const BookCoverArt: React.FC<{
  product: Partial<Product> & { title: string; category_name?: string; guide_number?: number };
  className?: string;
}> = ({ product, className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const customCoverUrl =
    product.cover_image && (product.cover_image.startsWith('/api/covers/') || product.cover_image.startsWith('data:image/'))
      ? product.cover_image
      : null;

  const palette = COVER_PALETTES[product.cover_palette || 'emerald'] || COVER_PALETTES.emerald;

  if (customCoverUrl && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-[#F4EFE6] ${className}`}>
        <img
          src={customCoverUrl}
          alt={product.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const formatLabel =
    product.product_format === 'digital_book'
      ? 'Digital Book'
      : product.product_format === 'both'
      ? 'PDF & Digital'
      : 'PDF Edition';

  return (
    <div className={`relative flex overflow-hidden bg-gradient-to-br ${palette.bg} ${palette.ink} select-none ${className}`}>
      <div className={`w-3 shrink-0 ${palette.spine} opacity-80`} aria-hidden="true" />
      <div className="flex flex-1 flex-col justify-between p-4">
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium tracking-wide opacity-80">
          <span className="truncate">{product.category_name || 'SkillVault Library'}</span>
          {product.guide_number ? (
            <span className={`font-mono tabular-nums ${palette.accent}`}>
              #{String(product.guide_number).padStart(3, '0')}
            </span>
          ) : null}
        </div>

        <div className="my-auto py-3">
          <div className="mb-2.5 h-px w-8 bg-current opacity-35" />
          <p className="font-display text-base font-semibold leading-snug line-clamp-3">{product.title}</p>
        </div>

        <div className="flex items-center justify-between text-[11px] opacity-75">
          <span>{formatLabel}</span>
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};

interface BookCardProps {
  product: Product;
  currency: CurrencyCode;
  settings?: PlatformPublicSettings | null;
  owned?: boolean;
  compact?: boolean;
  onNavigate: (path: string) => void;
  onSelectSample?: (product: Product) => void;
}

export const BookCard: React.FC<BookCardProps> = ({
  product,
  currency,
  settings,
  owned = false,
  compact = false,
  onNavigate,
  onSelectSample,
}) => {
  const price = getProductPriceInCurrency(product, currency, settings?.currency_rates);
  const priceLabel = product.is_free || price === 0 ? 'Free' : formatMoney(price, currency);
  const badge =
    product.product_format === 'digital_book'
      ? product.word_count > 0
        ? `${(product.word_count / 1000).toFixed(1).replace(/\.0$/, '')}k words`
        : 'Digital Book'
      : product.pdf_page_count > 0
      ? product.has_digital
        ? `${product.pdf_page_count}p PDF · Digital`
        : `${product.pdf_page_count}p PDF`
      : product.has_pdf
      ? 'PDF Ready'
      : product.has_digital
      ? 'Digital Ready'
      : 'Pending File';

  const hasRating = (product.rating_count ?? 0) > 0 && (product.rating_avg ?? 0) > 0;

  return (
    <article
      onClick={() => onNavigate(`/library/${product.slug}`)}
      className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-[#E6DFD3] bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#C9BFA9] hover:shadow-md"
    >
      <div className="aspect-[3/4] w-full">
        <BookCoverArt product={product} className="h-full w-full" />
      </div>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-center justify-between gap-1.5 text-xs text-[#5A6577]">
          <span className="truncate">{product.subcategory || product.category_name}</span>
          <span className="shrink-0 font-mono text-[11px]">{badge}</span>
        </div>

        <h3 className="mt-1.5 font-display text-base font-bold leading-snug text-[#111B2E] line-clamp-2 group-hover:text-[#0D7A5F]">
          {product.title}
        </h3>

        {!compact && (product.tagline || product.subtitle) && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#4A5568]">
            {product.tagline || product.subtitle}
          </p>
        )}

        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
          {hasRating ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#111B2E]">
              <Star className="h-3 w-3 fill-[#B68425] text-[#B68425]" aria-hidden="true" />
              {product.rating_avg} ({product.rating_count})
            </span>
          ) : (
            <span className="text-[11px] text-[#718096]">
              {product.product_format === 'digital_book'
                ? 'Interactive Digital Edition'
                : product.pdf_page_count > 0
                ? `${product.pdf_page_count}p verified edition`
                : 'Verified edition'}
            </span>
          )}
          {owned ? (
            <span className="font-mono text-[11px] font-semibold text-[#0D7A5F]">Owned</span>
          ) : null}
        </div>

        <div className="mt-auto border-t border-[#F0EAE0] pt-3.5 mt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="numeric font-mono text-lg font-bold text-[#111B2E]">{priceLabel}</span>
            <div className="flex items-center gap-2">
              {onSelectSample && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSample(product);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 py-1 text-[11px] font-semibold text-[#111B2E] hover:border-[#0D7A5F] hover:text-[#0D7A5F]"
                >
                  <Eye className="h-3 w-3" aria-hidden="true" />
                  Preview
                </button>
              )}
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D7A5F]">
                Inspect
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
};
