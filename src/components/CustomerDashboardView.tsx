import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  Crown,
  Download,
  ExternalLink,
  FileText,
  LogOut,
  Printer,
  Receipt,
  Search,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, fetchMySubscription, fetchSubscriptionPlans, initializeSubscriptionCheckout } from '../lib/api.ts';
import { CURRENCIES, CURRENCY_CODES, formatMoney, getProductPriceInCurrency } from '../lib/currencies.ts';
import type {
  AuthUser,
  CurrencyCode,
  DownloadHistoryItem,
  LibraryItem,
  OrderRecord,
  PlatformPublicSettings,
  Product,
  SubscriptionPlan,
  UserSubscription,
} from '../types.ts';
import { BookCoverArt } from './BookCoverArt.tsx';

interface CustomerDashboardViewProps {
  user: AuthUser;
  currency: CurrencyCode;
  publicSettings: PlatformPublicSettings;
  onCurrencyChange: (code: CurrencyCode) => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  onDownload: (product: Product) => void;
  onNavigate: (path: string) => void;
}

export const CustomerDashboardView: React.FC<CustomerDashboardViewProps> = ({
  user,
  currency,
  publicSettings,
  onCurrencyChange,
  onUserUpdated,
  onLogout,
  onDownload,
  onNavigate,
}) => {
  const [tab, setTab] = useState<'library' | 'saved' | 'history' | 'orders' | 'settings'>('library');
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [librarySearch, setLibrarySearch] = useState('');
  const [savedProducts, setSavedProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<Array<{ last_action: string; viewed_at: string; product: Product }>>([]);
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryItem[]>([]);
  const [standaloneDocsCount, setStandaloneDocsCount] = useState(24);
  const [receiptOrder, setReceiptOrder] = useState<OrderRecord | null>(null);

  const [name, setName] = useState(user.name);
  const [preferredCurrency, setPreferredCurrency] = useState<CurrencyCode>(user.preferred_currency);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [activeSub, setActiveSub] = useState<UserSubscription | null>(null);
  const [hasActiveSub, setHasActiveSub] = useState(false);
  const [subLoadingId, setSubLoadingId] = useState<number | null>(null);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [subCheckoutUrl, setSubCheckoutUrl] = useState<string | null>(null);

  const loadLibrary = async () => {
    setLoading(true);
    try {
      const [data, plansRes, mySubRes] = await Promise.all([
        apiRequest<{
          items: LibraryItem[];
          savedProducts: Product[];
          orders: OrderRecord[];
          recentlyViewed?: Array<{ last_action: string; viewed_at: string; product: Product }>;
          downloadHistory?: DownloadHistoryItem[];
          standaloneDocumentsCount?: number;
        }>('/api/library'),
        fetchSubscriptionPlans().catch(() => ({ plans: [] })),
        fetchMySubscription().catch(() => ({ hasActiveSubscription: false, activeSubscription: null, history: [] })),
      ]);
      setItems(data.items);
      setSavedProducts(data.savedProducts);
      setOrders(data.orders);
      setRecentlyViewed(data.recentlyViewed || []);
      setDownloadHistory(data.downloadHistory || []);
      if (typeof data.standaloneDocumentsCount === 'number') {
        setStandaloneDocsCount(data.standaloneDocumentsCount);
      }
      setPlans(plansRes.plans || []);
      setHasActiveSub(Boolean(mySubRes.hasActiveSubscription));
      setActiveSub(mySubRes.activeSubscription || null);
    } catch {
      // handled silently
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLibrary();
  }, [user.id]);

  const handleSubscribePlan = async (plan: SubscriptionPlan) => {
    setSubLoadingId(plan.id);
    setSubNotice(null);
    setSubCheckoutUrl(null);
    try {
      const res = await initializeSubscriptionCheckout(plan.id, currency);
      setSubCheckoutUrl(res.authorizationUrl);
      setSubNotice(`Subscription checkout ready for ${plan.name}. Complete Paystack payment to unlock all editions.`);
    } catch (err: any) {
      setSubNotice(err?.message || 'Unable to start subscription checkout.');
    } finally {
      setSubLoadingId(null);
    }
  };

  const handleProgressUpdate = async (productId: number, pct: number) => {
    setItems((prev) =>
      prev.map((it) => (it.product_id === productId ? { ...it, reading_progress_pct: pct } : it))
    );
    try {
      await apiRequest(`/api/library/${productId}/progress`, {
        method: 'PATCH',
        body: JSON.stringify({ readingProgressPct: pct }),
      });
    } catch {
      // ignore transient error
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    setProfileError(null);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          preferredCurrency,
          currentPassword: currentPassword || undefined,
          newPassword: newPassword || undefined,
        }),
      });
      onUserUpdated(res.user);
      onCurrencyChange(preferredCurrency);
      setCurrentPassword('');
      setNewPassword('');
      setProfileNotice('Account preferences updated successfully.');
    } catch (err: any) {
      setProfileError(err?.message || 'Unable to update settings.');
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10">
      {/* Welcome Banner */}
      <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-[#0D7A5F]">
            Customer Library &amp; Account
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#111B2E]">
            Welcome back, {user.nickname || user.name}
          </h1>
          <p className="mt-1 text-sm text-[#4A5568]">
            {user.email} · {items.length} Unlocked Book{items.length === 1 ? '' : 's'} · {savedProducts.length} Saved
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('/documents')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-4 py-2.5 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
          >
            <FileText className="h-4 w-4" />
            <span>Workbooks ({standaloneDocsCount})</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/affiliate')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-4 py-2.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
          >
            <Users className="h-4 w-4 text-[#0D7A5F]" />
            <span>Affiliate Portal</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/support')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-4 py-2.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
          >
            <Shield className="h-4 w-4 text-[#0D7A5F]" />
            <span>Support</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCD4C6] bg-white px-4 py-2.5 text-xs font-semibold text-[#334155] hover:border-red-400 hover:text-red-700"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {/* All-Access Subscription Pass */}
      <div id="subscription" className="mt-6 rounded-xl border border-[#DFC793] bg-white p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-[#9A6D1C]">
              <Crown className="h-3.5 w-3.5" />
              <span>All-Access Library Pass</span>
            </p>
            {hasActiveSub && activeSub ? (
              <>
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  Active: {activeSub.plan_name || 'SkillVault All-Access Pass'}
                </h2>
                <p className="text-xs text-[#0D7A5F] font-medium inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    All 800+ PDF guides &amp; digital books unlocked until{' '}
                    {new Date(activeSub.current_period_end).toLocaleDateString()}
                  </span>
                </p>
              </>
            ) : (
              <>
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  Unlock Every PDF &amp; Digital Edition with One Pass
                </h2>
                <p className="text-xs text-[#4A5568]">
                  Full online reading + verified PDF downloads across all categories while your pass is active.
                </p>
              </>
            )}
          </div>

          {!hasActiveSub && plans.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {plans.map((plan) => {
                const planPrice = getProductPriceInCurrency(
                  { price_ngn: plan.price_ngn, price_usd: plan.price_usd, price_gbp: plan.price_gbp, is_free: false } as any,
                  currency,
                  publicSettings.currency_rates
                );
                return (
                  <button
                    key={plan.id}
                    type="button"
                    disabled={subLoadingId === plan.id}
                    onClick={() => handleSubscribePlan(plan)}
                    className="rounded-lg border border-[#0D7A5F] bg-[#FAF7F2] px-4 py-2.5 text-left hover:bg-[#0D7A5F] hover:text-white transition-colors disabled:opacity-50"
                  >
                    <span className="block font-mono text-[10px] uppercase tracking-wider opacity-80">
                      {plan.interval}
                    </span>
                    <span className="block font-semibold text-xs">{plan.name}</span>
                    <span className="numeric block font-mono text-sm font-bold">
                      {formatMoney(planPrice, currency)}/{plan.interval === 'annual' ? 'yr' : 'mo'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {subNotice && (
          <div className="mt-4 rounded-lg border border-[#D3E5DE] bg-[#F4FAF7] p-3 text-xs text-[#095C47]">
            <p>{subNotice}</p>
            {subCheckoutUrl && (
              <a
                href={subCheckoutUrl}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3.5 py-1.5 font-semibold text-white hover:bg-[#095C47]"
              >
                <span>Complete Subscription Payment on Paystack</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="mt-8 flex flex-wrap border-b border-[#E6DFD3] gap-2">
        {[
          { id: 'library', label: `My Library (${items.length})`, icon: BookOpen },
          { id: 'saved', label: `Saved Guides (${savedProducts.length})`, icon: Bookmark },
          { id: 'history', label: `Activity & Downloads (${downloadHistory.length + recentlyViewed.length})`, icon: Download },
          { id: 'orders', label: `Orders & Receipts (${orders.length})`, icon: Receipt },
          { id: 'settings', label: 'Account Settings', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as any)}
              className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                active
                  ? 'border-[#0D7A5F] text-[#0D7A5F]'
                  : 'border-transparent text-[#4A5568] hover:text-[#111B2E]'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-8">
        {tab === 'library' && (
          loading ? (
            <div className="h-48 animate-pulse rounded-xl border border-[#E6DFD3] bg-white" />
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-10 text-center">
              <h2 className="font-display text-xl font-bold text-[#111B2E]">
                Your Digital Library Is Empty
              </h2>
              <p className="mt-2 text-sm text-[#4A5568]">
                Browse the SkillVault PDF &amp; Digital Book library to unlock your first verified edition.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/pdf-library')}
                  className="rounded-lg bg-[#0D7A5F] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#095C47]"
                >
                  Browse PDF Library
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/digital-books')}
                  className="rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-6 py-2.5 text-sm font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                >
                  Browse Digital Books
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="search"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Filter your unlocked editions..."
                    className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-white pl-9 pr-3 text-xs text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                  />
                </div>
                <span className="font-mono text-xs text-[#5A6577]">
                  Permanent lifetime re-download access
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {items
                  .filter((entry) => {
                    const q = librarySearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      entry.product.title.toLowerCase().includes(q) ||
                      entry.product.category_name.toLowerCase().includes(q)
                    );
                  })
                  .map((entry) => {
                    const canReadDigital = Boolean(
                      entry.product.has_digital &&
                        entry.product.digital_reading_enabled &&
                        entry.product.product_format !== 'pdf_guide'
                    );
                    const canDownloadPdf = Boolean(
                      entry.product.has_pdf &&
                        entry.product.pdf_verified &&
                        entry.product.product_format !== 'digital_book'
                    );
                    return (
                      <div key={entry.access_id} className="rounded-xl border border-[#E6DFD3] bg-white flex flex-col overflow-hidden">
                        <div className="p-4 flex gap-4 border-b border-[#F2ECE1]">
                          <div
                            onClick={() => onNavigate(`/library/${entry.product.slug}`)}
                            className="w-20 aspect-[3/4] shrink-0 cursor-pointer overflow-hidden rounded-lg"
                          >
                            <BookCoverArt product={entry.product} className="h-full w-full" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-mono text-[10px] text-[#0D7A5F] uppercase">
                              {entry.product.category_name}
                            </p>
                            <button
                              type="button"
                              onClick={() => onNavigate(`/library/${entry.product.slug}`)}
                              className="mt-1 text-left font-display text-base font-bold text-[#111B2E] hover:text-[#0D7A5F] line-clamp-2"
                            >
                              {entry.product.title}
                            </button>
                            <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                              {entry.product.pdf_page_count > 0 ? `${entry.product.pdf_page_count}p` : 'Digital'} · {entry.download_count} downloads
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] text-[#94A3B8]">
                              Unlocked {new Date(entry.granted_at).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                        <div className="p-4 space-y-3.5 mt-auto">
                          <div>
                            <div className="flex justify-between text-xs text-[#4A5568] mb-1">
                              <span>Reading Progress</span>
                              <span className="font-mono font-semibold text-[#111B2E]">
                                {entry.reading_progress_pct}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={entry.reading_progress_pct}
                              onChange={(e) => handleProgressUpdate(entry.product_id, Number(e.target.value))}
                              className="w-full accent-[#0D7A5F]"
                            />
                          </div>
                          <div className="flex flex-col gap-2">
                            {canReadDigital && (
                              <button
                                type="button"
                                onClick={() => onNavigate(`/read/${entry.product.slug}`)}
                                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#111B2E] py-2.5 text-xs font-semibold text-white hover:bg-[#0D7A5F]"
                              >
                                <BookOpen className="h-4 w-4" />
                                <span>Read Digital Book</span>
                              </button>
                            )}
                            {canDownloadPdf && (
                              <button
                                type="button"
                                onClick={() => onDownload(entry.product)}
                                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0D7A5F] py-2.5 text-xs font-semibold text-white hover:bg-[#095C47]"
                              >
                                <Download className="h-4 w-4" />
                                <span>Download PDF ({(entry.product.pdf_size_bytes / 1024).toFixed(0)} KB)</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )
        )}

        {tab === 'saved' && (
          savedProducts.length === 0 ? (
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-10 text-center text-sm text-[#4A5568]">
              No saved guides yet. Bookmark any book from its detail page to find it quickly here.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {savedProducts.map((prod) => {
                const price = getProductPriceInCurrency(prod, currency, publicSettings.currency_rates);
                return (
                  <div key={prod.id} className="rounded-xl border border-[#E6DFD3] bg-white p-5 flex flex-col justify-between">
                    <div>
                      <p className="font-mono text-[11px] text-[#0D7A5F]">
                        Vol. {String(prod.guide_number).padStart(3, '0')} · {prod.pdf_page_count || 'Digital'} pp
                      </p>
                      <h3 className="mt-1 font-display text-lg font-bold text-[#111B2E]">{prod.title}</h3>
                      <p className="mt-2 text-xs text-[#4A5568] line-clamp-2">{prod.description}</p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-[#F2ECE1] flex items-center justify-between">
                      <span className="numeric font-mono font-bold text-sm text-[#111B2E]">
                        {prod.is_free || price === 0 ? 'Free' : formatMoney(price, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/library/${prod.slug}`)}
                        className="text-xs font-semibold text-[#0D7A5F] hover:underline"
                      >
                        Open Edition →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {tab === 'history' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <div className="border-b border-[#E6DFD3] bg-[#FAF7F2] px-4 py-3 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#111B2E]">
                  Verified Download History ({downloadHistory.length})
                </h2>
                <span className="font-mono text-[11px] text-[#5A6577]">
                  Every PDF &amp; reader unlock is logged for re-download support
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-4 py-2.5">Edition</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Method</th>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {downloadHistory.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">
                        No file downloads recorded yet.
                      </td>
                    </tr>
                  ) : (
                    downloadHistory.map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 font-semibold text-[#111B2E]">{log.product_title}</td>
                        <td className="px-4 py-2.5 text-[#5A6577]">{log.category_name || 'Guide'}</td>
                        <td className="px-4 py-2.5 font-mono uppercase text-[#0D7A5F]">{log.access_method}</td>
                        <td className="px-4 py-2.5 font-mono text-[#5A6577]">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onNavigate(`/library/${log.product_slug}`)}
                            className="font-semibold text-[#0D7A5F] hover:underline"
                          >
                            Open →
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {recentlyViewed.length > 0 && (
              <div className="space-y-3">
                <h2 className="font-display text-lg font-bold text-[#111B2E]">Recently Viewed Editions</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {recentlyViewed.map((entry) => (
                    <div key={entry.product.id} className="rounded-xl border border-[#E6DFD3] bg-white p-5 flex flex-col justify-between">
                      <div>
                        <p className="font-mono text-[11px] uppercase text-[#0D7A5F]">
                          {entry.last_action === 'downloaded' ? 'Downloaded' : 'Recently Viewed'} · {new Date(entry.viewed_at).toLocaleDateString()}
                        </p>
                        <h3 className="mt-1 font-display text-lg font-bold text-[#111B2E]">{entry.product.title}</h3>
                        <p className="mt-2 text-xs text-[#4A5568] line-clamp-2">{entry.product.description}</p>
                      </div>
                      <div className="mt-4 pt-3 border-t border-[#F2ECE1] flex items-center justify-between">
                        <span className="font-mono text-xs text-[#5A6577]">{entry.product.category_name}</span>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/library/${entry.product.slug}`)}
                          className="text-xs font-semibold text-[#0D7A5F] hover:underline"
                        >
                          Open Edition →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'orders' && (
          <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono text-xs uppercase text-[#4A5568]">
                <tr>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Edition</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#64748B]">
                      No purchases recorded yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#111B2E]">
                        {ord.order_number}
                      </td>
                      <td className="px-4 py-3">
                        {ord.product_slug ? (
                          <button
                            type="button"
                            onClick={() => onNavigate(`/library/${ord.product_slug}`)}
                            className="text-left font-medium text-[#111B2E] hover:text-[#0D7A5F]"
                          >
                            {ord.product_title}
                          </button>
                        ) : (
                          <span className="font-medium text-[#111B2E]">{ord.product_title}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {ord.currency} {Number(ord.amount).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#4A5568]">
                        {ord.payment_reference}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs uppercase">
                        <span
                          className={
                            ord.payment_status === 'completed'
                              ? 'text-[#0D7A5F] font-semibold'
                              : ord.payment_status === 'failed' || ord.payment_status === 'refunded'
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-700'
                          }
                        >
                          {ord.payment_status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64748B]">
                        {new Date(ord.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setReceiptOrder(ord)}
                          className="inline-flex items-center gap-1 rounded border border-[#DCD4C6] px-2.5 py-1 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                        >
                          <Receipt className="h-3.5 w-3.5 text-[#0D7A5F]" />
                          <span>Receipt</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="max-w-xl rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
            <h2 className="font-display text-xl font-bold text-[#111B2E]">Account Preferences</h2>
            {profileNotice && (
              <div className="rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] p-3 text-xs text-[#085340]">
                {profileNotice}
              </div>
            )}
            {profileError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                {profileError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#111B2E]">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#111B2E]">Preferred Display Currency</label>
              <select
                value={preferredCurrency}
                onChange={(e) => setPreferredCurrency(e.target.value as CurrencyCode)}
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code} — {CURRENCIES[code].name}
                  </option>
                ))}
              </select>
            </div>

            <div className="pt-4 border-t border-[#F2ECE1] space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5568]">
                Change Password (Optional)
              </h3>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 8 characters)"
                className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              className="rounded-lg bg-[#0D7A5F] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#095C47]"
            >
              Save Changes
            </button>
          </form>
        )}
      </div>

      {receiptOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between border-b border-[#E6DFD3] pb-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-[#0D7A5F]">
                  SkillVault Payment Receipt
                </p>
                <h3 className="mt-0.5 font-display text-xl font-bold text-[#111B2E]">
                  Order {receiptOrder.order_number}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReceiptOrder(null)}
                className="rounded-lg border border-[#DCD4C6] p-1.5 text-[#111B2E]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 rounded-xl border border-[#F0EAE0] bg-[#FAF7F2] p-4 font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Customer</span>
                <span className="text-right font-semibold text-[#111B2E]">{user.name} ({user.email})</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Edition</span>
                <span className="text-right font-semibold text-[#111B2E]">{receiptOrder.product_title}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Amount Paid</span>
                <span className="font-bold text-[#111B2E]">
                  {receiptOrder.currency} {Number(receiptOrder.amount).toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Payment Provider</span>
                <span className="uppercase">{receiptOrder.payment_provider || 'paystack'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Paystack Ref</span>
                <span>{receiptOrder.payment_reference}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Status</span>
                <span className="uppercase font-bold text-[#0D7A5F]">{receiptOrder.payment_status}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#5A6577]">Timestamp</span>
                <span>{new Date(receiptOrder.verified_at || receiptOrder.created_at).toLocaleString()}</span>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const receiptText = [
                    'SKILLVAULT DIGITAL KNOWLEDGE MARKETPLACE - RECEIPT',
                    `Order Number: ${receiptOrder.order_number}`,
                    `Customer: ${user.name} <${user.email}>`,
                    `Edition: ${receiptOrder.product_title || 'Digital Edition'}`,
                    `Amount: ${receiptOrder.currency} ${Number(receiptOrder.amount).toLocaleString()}`,
                    `Provider: ${receiptOrder.payment_provider || 'paystack'}`,
                    `Reference: ${receiptOrder.payment_reference}`,
                    `Status: ${receiptOrder.payment_status.toUpperCase()}`,
                    `Date: ${new Date(receiptOrder.verified_at || receiptOrder.created_at).toISOString()}`,
                  ].join('\n');
                  const blob = new Blob([receiptText], { type: 'text/plain;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `skillvault-receipt-${receiptOrder.order_number}.txt`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] px-3.5 py-2 font-semibold text-[#111B2E]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .TXT</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#111B2E] px-4 py-2 font-semibold text-white hover:bg-[#0D7A5F]"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print Receipt</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
