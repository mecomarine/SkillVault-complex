import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, FileText, GraduationCap, Info, Search } from 'lucide-react';
import { fetchPaginatedProducts, fetchUniversitiesAndCourses } from '../lib/api.ts';
import type { CatalogCounts, Category, CourseItem, CurrencyCode, PlatformPublicSettings, Product, UniversityItem } from '../types.ts';
import { BookCard } from './BookCoverArt.tsx';
import { SampleModal } from './SampleModal.tsx';

export type MarketplaceFormatFilter = 'all' | 'pdf_guide' | 'digital_book' | 'both' | 'pdf_only' | 'digital_only';

interface MarketplaceViewProps {
  products: Product[];
  categories: Category[];
  catalogCounts: CatalogCounts | null;
  currency: CurrencyCode;
  settings: PlatformPublicSettings | null;
  ownedProductIds: number[];
  defaultFormat?: MarketplaceFormatFilter;
  initialCategory?: string;
  initialSubcategory?: string;
  onNavigate: (path: string) => void;
}

const PAGE_SIZE = 24;

export const MarketplaceView: React.FC<MarketplaceViewProps> = ({
  products,
  categories,
  catalogCounts,
  currency,
  settings,
  ownedProductIds,
  defaultFormat = 'all',
  initialCategory = 'all',
  initialSubcategory = 'all',
  onNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState(initialCategory || 'all');
  const [selectedSubcategory, setSelectedSubcategory] = useState(initialSubcategory || 'all');
  const [formatFilter, setFormatFilter] = useState<MarketplaceFormatFilter>(defaultFormat);
  const [freeOnly, setFreeOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'featured' | 'newest' | 'price_asc' | 'price_desc' | 'words_desc' | 'title'>('featured');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<Product[]>(products.slice(0, PAGE_SIZE));
  const [total, setTotal] = useState(catalogCounts?.published ?? products.length);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [sampleProduct, setSampleProduct] = useState<Product | null>(null);

  const [showCourseFinder, setShowCourseFinder] = useState(false);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [academicLevels, setAcademicLevels] = useState<string[]>([]);
  const [selectedUniversityId, setSelectedUniversityId] = useState<number | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<string>('all');
  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null);

  useEffect(() => {
    setFormatFilter(defaultFormat);
    setPage(1);
  }, [defaultFormat]);

  useEffect(() => {
    setSelectedCategory(initialCategory || 'all');
    setSelectedSubcategory(initialSubcategory || 'all');
    setPage(1);
  }, [initialCategory, initialSubcategory]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  const activeCategoryObj = useMemo(
    () => categories.find((c) => c.slug === selectedCategory) || null,
    [categories, selectedCategory]
  );

  const availableSubcategories = useMemo(
    () => activeCategoryObj?.subcategories || [],
    [activeCategoryObj]
  );

  useEffect(() => {
    fetchUniversitiesAndCourses({
      universityId: selectedUniversityId,
      academicLevel: selectedLevel,
    })
      .then((res) => {
        setUniversities(res.universities || []);
        setCourses(res.courses || []);
        setAcademicLevels(res.academicLevels || []);
      })
      .catch(() => {});
  }, [selectedUniversityId, selectedLevel]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFetchError(null);

    fetchPaginatedProducts({
      page,
      limit: PAGE_SIZE,
      category: selectedCategory,
      subcategory: selectedSubcategory,
      format: formatFilter,
      sort: sortBy,
      freeOnly,
      courseId: selectedCourseId,
      academicLevel: selectedLevel,
      search: debouncedSearch,
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items || res.products || []);
        setTotal(res.total);
        setTotalPages(res.totalPages || 1);
      })
      .catch((err) => {
        if (cancelled) return;
        setFetchError(err instanceof Error ? err.message : 'Unable to load catalog page.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, selectedCategory, selectedSubcategory, formatFilter, sortBy, freeOnly, selectedCourseId, selectedLevel, debouncedSearch]);

  const isDigitalPage = formatFilter === 'digital_book' || formatFilter === 'digital_only';
  const isPdfPage = formatFilter === 'pdf_guide' || formatFilter === 'pdf_only';

  const totalPublished = catalogCounts?.published ?? total;
  const totalPdfCount = catalogCounts?.pdfGuides ?? 0;
  const totalDigitalCount = catalogCounts?.digitalBooks ?? 0;
  const bothCount = catalogCounts?.bothFormatsCount ?? 0;
  const pdfOnlyCount = catalogCounts?.pdfOnlyCount ?? 0;
  const digitalOnlyCount = catalogCounts?.digitalOnlyCount ?? 0;

  const startNum = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endNum = Math.min(total, page * PAGE_SIZE);

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    const maxButtons = 5;
    let start = Math.max(1, page - 2);
    const end = Math.min(totalPages, start + maxButtons - 1);
    start = Math.max(1, end - maxButtons + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  }, [page, totalPages]);

  const handleSelectCategory = (slug: string) => {
    setSelectedCategory(slug);
    setSelectedSubcategory('all');
    setPage(1);
  };

  return (
    <div className="bg-[#FAF7F2]">
      {/* Library Header Strip */}
      <section className="border-b border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">
                {isDigitalPage
                  ? 'SkillVault Interactive Digital Books'
                  : isPdfPage
                  ? 'SkillVault Verified PDF Library'
                  : 'SkillVault Complete Library'}
              </p>
              <h1 className="mt-1.5 font-display text-3xl font-bold text-[#111B2E]">
                {isDigitalPage
                  ? 'Read Practical Digital Books Online'
                  : isPdfPage
                  ? 'Downloadable PDF Handbooks & Manuals'
                  : 'Explore Verified SkillVault Editions'}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#4A5568]">
                Every listed book includes a real, verified file on SkillVault servers — no placeholder cards or broken
                links. Preview Page 1 free before unlocking.
              </p>
            </div>

            <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] px-4 py-3 text-xs text-[#111B2E]">
              <div className="flex items-center gap-1.5 font-semibold text-[#9A6D1C]">
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verified Catalog Status</span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-[#4A5568]">
                {totalPublished.toLocaleString()} live editions connected · {catalogCounts?.missingFilesCount ?? 0} pending files
              </p>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="mt-6 grid gap-3 sm:grid-cols-12">
            <div className="relative sm:col-span-4">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6577]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search titles, topics, skills, authors..."
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white pl-10 pr-4 text-sm text-[#111B2E] placeholder:text-[#8A94A6] focus:border-[#0D7A5F] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <select
                value={formatFilter}
                onChange={(e) => {
                  setFormatFilter(e.target.value as MarketplaceFormatFilter);
                  setPage(1);
                }}
                aria-label="Filter by book format"
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                <option value="all">All Formats ({totalPublished.toLocaleString()})</option>
                <option value="pdf_guide">Downloadable PDF ({totalPdfCount.toLocaleString()})</option>
                <option value="digital_book">Online Digital Books ({totalDigitalCount.toLocaleString()})</option>
                <option value="both">PDF + Digital Bundle ({bothCount.toLocaleString()})</option>
                <option value="pdf_only">PDF Manual Only ({pdfOnlyCount.toLocaleString()})</option>
                <option value="digital_only">Digital Reader Only ({digitalOnlyCount.toLocaleString()})</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <select
                value={selectedCategory}
                onChange={(e) => handleSelectCategory(e.target.value)}
                aria-label="Filter by category"
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                <option value="all">All Categories ({categories.length})</option>
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name} ({cat.product_count ?? 0})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as any);
                  setPage(1);
                }}
                aria-label="Sort books"
                className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                <option value="featured">Featured Order</option>
                <option value="newest">Newest Volume</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="words_desc">Longest Depth</option>
                <option value="title">Title: A–Z</option>
              </select>
            </div>
          </div>

          {/* Subcategory & Free Toggle Row */}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {availableSubcategories.length > 0 && (
              <select
                value={selectedSubcategory}
                onChange={(e) => {
                  setSelectedSubcategory(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by subcategory"
                className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
              >
                <option value="all">All {activeCategoryObj?.name} Topics</option>
                {availableSubcategories.map((sub) => (
                  <option key={sub.name} value={sub.name}>
                    {sub.name} ({sub.count})
                  </option>
                ))}
              </select>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 text-xs font-semibold text-[#111B2E]">
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => {
                  setFreeOnly(e.target.checked);
                  setPage(1);
                }}
                className="accent-[#0D7A5F]"
              />
              <span>Free Editions Only</span>
            </label>

            <button
              type="button"
              onClick={() => setShowCourseFinder((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                showCourseFinder || selectedCourseId || selectedLevel !== 'all'
                  ? 'border-[#0D7A5F] bg-[#EAF4F0] text-[#095C47]'
                  : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5 text-[#0D7A5F]" />
              <span>University &amp; Course Finder</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('/documents')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-3 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Workbooks &amp; Templates ({catalogCounts?.standaloneDocuments ?? 24})</span>
            </button>
          </div>

          {showCourseFinder && (
            <div className="mt-3 rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#111B2E]">
                  Discover Textbooks &amp; Guides by University, Level &amp; Course
                </p>
                <span className="text-[11px] text-[#7A5512]">
                  {courses.find((c) => c.id === selectedCourseId)?.is_official_verified
                    ? 'Officially Verified University Reading List'
                    : 'Curriculum Match Recommendations'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={selectedUniversityId || ''}
                  onChange={(e) => {
                    setSelectedUniversityId(e.target.value ? Number(e.target.value) : null);
                    setSelectedCourseId(null);
                    setPage(1);
                  }}
                  aria-label="Filter by university"
                  className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-2.5"
                >
                  <option value="">All Universities &amp; Institutions</option>
                  {universities.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.short_name} — {u.name}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedLevel}
                  onChange={(e) => {
                    setSelectedLevel(e.target.value);
                    setSelectedCourseId(null);
                    setPage(1);
                  }}
                  aria-label="Filter by academic level"
                  className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-2.5"
                >
                  <option value="all">All Academic Levels</option>
                  {academicLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>{lvl}</option>
                  ))}
                </select>
                <select
                  value={selectedCourseId || ''}
                  onChange={(e) => {
                    setSelectedCourseId(e.target.value ? Number(e.target.value) : null);
                    setPage(1);
                  }}
                  aria-label="Filter by course"
                  className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-2.5"
                >
                  <option value="">All Courses ({courses.length})</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}: {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Category Quick Chips */}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleSelectCategory('all')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                selectedCategory === 'all'
                  ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                  : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
              }`}
            >
              All ({totalPublished.toLocaleString()})
            </button>
            {categories.map((cat) => (
              <button
                key={cat.slug}
                type="button"
                onClick={() => handleSelectCategory(cat.slug)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selectedCategory === cat.slug
                    ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                    : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
                }`}
              >
                {cat.name} ({cat.product_count ?? 0})
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Catalog Grid */}
      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A6577]">
          <p className="flex items-center gap-2 font-medium">
            {isDigitalPage ? (
              <BookOpen className="h-4 w-4 text-[#0D7A5F]" aria-hidden="true" />
            ) : (
              <FileText className="h-4 w-4 text-[#0D7A5F]" aria-hidden="true" />
            )}
            Showing{' '}
            <span className="font-mono font-semibold text-[#111B2E]">
              {startNum}–{endNum}
            </span>{' '}
            of <span className="font-mono font-semibold text-[#111B2E]">{total.toLocaleString()}</span> verified books
          </p>
          <p className="text-[11px] text-[#718096]">
            Page {page} of {totalPages} · Every book validated for word depth, unique structure &amp; working delivery
          </p>
        </div>

        {fetchError && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
            {fetchError}
          </div>
        )}

        {loading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-96 animate-pulse rounded-xl border border-[#E6DFD3] bg-white" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-[#E6DFD3] bg-white p-12 text-center">
            <h2 className="font-display text-xl font-bold text-[#111B2E]">No matching editions found</h2>
            <p className="mt-2 text-sm text-[#4A5568]">
              Try clearing your search keyword or switching category/format filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDebouncedSearch('');
                setSelectedCategory('all');
                setSelectedSubcategory('all');
                setFormatFilter('all');
                setFreeOnly(false);
                setSelectedUniversityId(null);
                setSelectedLevel('all');
                setSelectedCourseId(null);
                setPage(1);
              }}
              className="mt-5 inline-flex h-10 items-center rounded-lg bg-[#0D7A5F] px-5 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {items.map((product) => (
                <div key={product.id} className="flex flex-col">
                  <BookCard
                    product={product}
                    currency={currency}
                    settings={settings}
                    owned={ownedProductIds.includes(product.id)}
                    onNavigate={onNavigate}
                    onSelectSample={setSampleProduct}
                  />
                  {product.search_match && (
                    <div className="mt-1.5 rounded-lg border border-[#D3E5DE] bg-[#F4FAF7] px-3 py-2 text-[11px] text-[#1E2B45]">
                      <span className="font-mono font-semibold text-[#0D7A5F]">
                        Match p.{product.search_match.pageNumber}:
                      </span>{' '}
                      {product.search_match.snippet}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <nav
                aria-label="Library pagination"
                className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-[#E6DFD3] pt-6"
              >
                <p className="text-xs text-[#5A6577]">
                  Page <span className="font-mono font-semibold text-[#111B2E]">{page}</span> of{' '}
                  <span className="font-mono font-semibold text-[#111B2E]">{totalPages}</span>
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F] disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </button>

                  {pageNumbers[0] > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setPage(1);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 min-w-[36px] rounded-lg border border-[#DCD4C6] bg-white px-2.5 font-mono text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                      >
                        1
                      </button>
                      {pageNumbers[0] > 2 && <span className="px-1 text-xs text-[#718096]">…</span>}
                    </>
                  )}

                  {pageNumbers.map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        setPage(num);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`h-9 min-w-[36px] rounded-lg border px-2.5 font-mono text-xs font-semibold transition-colors ${
                        num === page
                          ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                          : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
                      }`}
                    >
                      {num}
                    </button>
                  ))}

                  {pageNumbers[pageNumbers.length - 1] < totalPages && (
                    <>
                      {pageNumbers[pageNumbers.length - 1] < totalPages - 1 && (
                        <span className="px-1 text-xs text-[#718096]">…</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPage(totalPages);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 min-w-[36px] rounded-lg border border-[#DCD4C6] bg-white px-2.5 font-mono text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                      >
                        {totalPages}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(totalPages, p + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F] disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </nav>
            )}
          </>
        )}
      </section>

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
