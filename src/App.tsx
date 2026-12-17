import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { AffiliatePortalView } from './components/AffiliatePortalView.tsx';
import { AuthCard } from './components/AuthViews.tsx';
import { CustomerDashboardView } from './components/CustomerDashboardView.tsx';
import { DigitalReaderView } from './components/DigitalReaderView.tsx';
import { DocumentsLibraryView } from './components/DocumentsLibraryView.tsx';
import { SiteLayout } from './components/HeaderFooter.tsx';
import { HomepageView } from './components/HomepageView.tsx';
import { MarketplaceView } from './components/MarketplaceView.tsx';
import { ProductDetailView } from './components/ProductDetailView.tsx';
import { SupportLegalView } from './components/SupportLegalView.tsx';
import { auth } from './firebase.ts';
import { apiRequest, downloadProtectedPdf, loginWithFirebaseIdToken, setMemoryUserToken } from './lib/api.ts';
import { normalizeCurrency } from './lib/currencies.ts';
import { syncUserLibraryProgressToFirestore } from './lib/firebaseSync.ts';
import type {
  AuthUser,
  CatalogCounts,
  Category,
  CurrencyCode,
  PlatformPublicSettings,
  Product,
} from './types.ts';

interface BootstrapPayload {
  categories: Category[];
  products: Product[];
  wealthStories?: Product[];
  wealthStoriesCount?: number;
  catalogCounts: CatalogCounts;
  publicSettings: PlatformPublicSettings;
  user: AuthUser | null;
  ownedProductIds: number[];
  savedProductIds: number[];
  activeReferralCode: string | null;
  adminConfigured: boolean;
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [wealthStories, setWealthStories] = useState<Product[]>([]);
  const [catalogCounts, setCatalogCounts] = useState<CatalogCounts | null>(null);
  const [publicSettings, setPublicSettings] = useState<PlatformPublicSettings>({
    brand_name: 'SkillVault',
    tagline: 'No Knowledge Is a Waste',
    default_currency: 'NGN',
    supported_currencies: ['NGN', 'USD', 'GBP'],
    currency_rates: {} as Record<CurrencyCode, number>,
    hero_headline: 'Practical knowledge. Built for real life.',
    hero_subheadline:
      'SkillVault curates deeply researched, structured PDF manuals and interactive digital editions across income generation, AI engineering, business strategy, and personal finance.',
    paystack_enabled: false,
    paystack_public_key: '',
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [ownedProductIds, setOwnedProductIds] = useState<number[]>([]);
  const [savedProductIds, setSavedProductIds] = useState<number[]>([]);
  const [activeReferralCode, setActiveReferralCode] = useState<string | null>(null);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [authReady, setAuthReady] = useState(false);
  const [globalNotice, setGlobalNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const restoredFirebaseUidRef = useRef<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        restoredFirebaseUidRef.current = null;
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const [locationKey, setLocationKey] = useState<string>(
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  );

  const navigate = useCallback((to: string) => {
    setGlobalNotice(null);
    const url = new URL(to, window.location.origin);
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentFull) {
      window.history.pushState({}, '', nextUrl);
    }
    setLocationKey(nextUrl);

    if (url.hash) {
      const targetId = url.hash.slice(1);
      setTimeout(() => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 80);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      setLocationKey(`${window.location.pathname}${window.location.search}${window.location.hash}`);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const [data, adminStat] = await Promise.all([
        apiRequest<BootstrapPayload>('/api/bootstrap'),
        apiRequest<{ configured: boolean; authenticated: boolean }>('/api/admin/status').catch(() => ({
          configured: true,
          authenticated: false,
        })),
      ]);
      setCategories(data.categories);
      setProducts(data.products);
      setWealthStories(data.wealthStories || []);
      setCatalogCounts(data.catalogCounts);
      setPublicSettings(data.publicSettings);
      setUser(data.user);
      setOwnedProductIds(data.ownedProductIds);
      setSavedProductIds(data.savedProductIds);
      setActiveReferralCode(data.activeReferralCode);
      setAdminConfigured(data.adminConfigured);
      setIsAdmin(Boolean(adminStat.authenticated));

      if (data.user?.preferred_currency) {
        setCurrency(normalizeCurrency(data.user.preferred_currency));
      } else {
        setCurrency(normalizeCurrency(data.publicSettings.default_currency));
      }
    } catch (err: any) {
      setGlobalNotice({ text: err?.message || 'Unable to connect to SkillVault server.', tone: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get('ref');
    const paystackSubRef = params.get('paystack_sub_ref');
    const paystackRef = params.get('paystack_ref') || params.get('reference');

    (async () => {
      if (refParam) {
        try {
          const path = window.location.pathname;
          const productSlug = path.startsWith('/library/') ? decodeURIComponent(path.slice('/library/'.length)) : undefined;
          await apiRequest('/api/referrals/click', {
            method: 'POST',
            body: JSON.stringify({ referralCode: refParam, productSlug }),
          });
        } catch {
          // ignore invalid referral code
        }
      }

      if (paystackSubRef) {
        try {
          await apiRequest(`/api/subscriptions/verify/${encodeURIComponent(paystackSubRef)}`);
          setGlobalNotice({
            text: 'All-Access Subscription activated. Every published edition is now unlocked for you.',
            tone: 'success',
          });
          window.history.replaceState({}, '', '/dashboard');
          setLocationKey('/dashboard');
        } catch (err: any) {
          setGlobalNotice({
            text: err?.message || 'Could not automatically verify subscription payment.',
            tone: 'error',
          });
        }
      } else if (paystackRef) {
        try {
          await apiRequest(`/api/checkout/verify/${encodeURIComponent(paystackRef)}`);
          setGlobalNotice({
            text: 'Payment verified. Your edition is unlocked in My Library.',
            tone: 'success',
          });
          window.history.replaceState({}, '', '/dashboard');
          setLocationKey('/dashboard');
        } catch (err: any) {
          setGlobalNotice({
            text: err?.message || 'Could not automatically verify Paystack payment.',
            tone: 'error',
          });
        }
      }

      await loadBootstrap();
    })();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!authReady || loading || user) return;
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return;
    if (restoredFirebaseUidRef.current === fbUser.uid) return;
    restoredFirebaseUidRef.current = fbUser.uid;
    (async () => {
      try {
        const idToken = await fbUser.getIdToken();
        const res = await loginWithFirebaseIdToken(idToken, currency, true);
        setMemoryUserToken(res.token);
        await loadBootstrap();
      } catch {
        // Non-fatal if session restoration is rejected
      }
    })();
  }, [authReady, loading, user, currency, loadBootstrap]);

  const handleChangeCurrency = async (code: CurrencyCode) => {
    setCurrency(code);
    if (user) {
      try {
        await apiRequest('/api/user/preferences', {
          method: 'POST',
          body: JSON.stringify({ preferred_currency: code }),
        });
      } catch {
        // non-blocking
      }
    }
  };

  const handleToggleSave = async (productId: number) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await apiRequest<{ saved: boolean }>(`/api/library/${productId}/save`, {
        method: 'POST',
      });
      setSavedProductIds((prev) =>
        res.saved ? [...new Set([...prev, productId])] : prev.filter((id) => id !== productId)
      );
      if (res.saved && auth.currentUser) {
        const matched = products.find((p) => p.id === productId);
        if (matched) {
          syncUserLibraryProgressToFirestore({
            slug: matched.slug,
            title: matched.title,
            accessType: matched.is_free ? 'free' : 'saved',
            readingProgressPct: 0,
            lastPage: 1,
          }).catch(() => {});
        }
      }
    } catch (err: any) {
      setGlobalNotice({ text: err?.message || 'Unable to update saved state.', tone: 'error' });
    }
  };

  const handleDownloadProduct = async (product: Product) => {
    setGlobalNotice(null);
    try {
      await downloadProtectedPdf(product.slug, product.pdf_filename || `${product.slug}.pdf`);
    } catch (err: any) {
      setGlobalNotice({ text: err?.message || 'Download failed.', tone: 'error' });
    }
  };

  const handleAuthSuccess = async (loggedInUser: AuthUser, token: string, redirect?: string) => {
    setMemoryUserToken(token);
    setUser(loggedInUser);
    await loadBootstrap();
    navigate(redirect || '/dashboard');
  };

  const handleLogout = async () => {
    restoredFirebaseUidRef.current = null;
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await signOut(auth).catch(() => {});
    setMemoryUserToken(null);
    setUser(null);
    setOwnedProductIds([]);
    setSavedProductIds([]);
    navigate('/');
  };

  const parsedUrl = new URL(locationKey || '/', window.location.origin);
  const currentPath = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  const searchParams = parsedUrl.searchParams;
  const hashSection = parsedUrl.hash.replace('#', '');

  // Full-bleed routes (Admin & Digital Book Reader)
  if (currentPath === '/admin' || currentPath === '/admin-login') {
    return (
      <AdminDashboardView
        categories={categories}
        adminConfiguredInitial={adminConfigured}
        onCatalogUpdated={loadBootstrap}
        onNavigate={navigate}
      />
    );
  }

  if (currentPath.startsWith('/read/')) {
    const readSlug = decodeURIComponent(currentPath.slice('/read/'.length));
    return <DigitalReaderView slug={readSlug} user={user} onNavigate={navigate} />;
  }

  const renderMainContent = () => {
    if (loading || !authReady) {
      return (
        <div className="mx-auto max-w-6xl px-4 py-16">
          <div className="h-72 animate-pulse rounded-2xl border border-[#E6DFD3] bg-white" />
        </div>
      );
    }

    if (currentPath === '/') {
      return (
        <HomepageView
          products={products}
          wealthStories={wealthStories}
          categories={categories}
          catalogCounts={catalogCounts}
          currency={currency}
          settings={publicSettings}
          user={user}
          ownedProductIds={ownedProductIds}
          onNavigate={navigate}
          onAuthSuccess={handleAuthSuccess}
        />
      );
    }

    if (currentPath === '/pdf-library' || currentPath === '/library') {
      return (
        <MarketplaceView
          products={products}
          categories={categories}
          catalogCounts={catalogCounts}
          currency={currency}
          settings={publicSettings}
          ownedProductIds={ownedProductIds}
          defaultFormat={currentPath === '/library' ? 'all' : 'pdf_guide'}
          initialCategory={searchParams.get('category') || 'all'}
          initialSubcategory={searchParams.get('subcategory') || 'all'}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/digital-books') {
      return (
        <MarketplaceView
          products={products}
          categories={categories}
          catalogCounts={catalogCounts}
          currency={currency}
          settings={publicSettings}
          ownedProductIds={ownedProductIds}
          defaultFormat="digital_book"
          initialCategory={searchParams.get('category') || 'all'}
          initialSubcategory={searchParams.get('subcategory') || 'all'}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/documents') {
      return <DocumentsLibraryView user={user} categories={categories} onNavigate={navigate} />;
    }

    if (currentPath.startsWith('/library/')) {
      const slug = decodeURIComponent(currentPath.slice('/library/'.length));
      return (
        <ProductDetailView
          slug={slug}
          user={user}
          currency={currency}
          publicSettings={publicSettings}
          activeReferralCode={activeReferralCode}
          onNavigate={navigate}
          onOwnedUpdated={loadBootstrap}
          onDownload={handleDownloadProduct}
          onToggleSave={handleToggleSave}
        />
      );
    }

    if (
      currentPath === '/login' ||
      currentPath === '/signin' ||
      currentPath === '/register' ||
      currentPath === '/signup' ||
      currentPath === '/forgot-password' ||
      currentPath === '/reset-password'
    ) {
      const initialMode =
        currentPath === '/register' || currentPath === '/signup'
          ? 'signup'
          : currentPath === '/forgot-password'
          ? 'forgot'
          : currentPath === '/reset-password'
          ? 'reset'
          : 'signin';
      const rawRedirect = searchParams.get('redirect') || searchParams.get('returnTo') || '/dashboard';
      const safeRedirect = rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : '/dashboard';
      return (
        <div className="mx-auto max-w-lg px-4 py-12">
          <AuthCard
            initialMode={initialMode}
            defaultCurrency={currency}
            returnTo={safeRedirect}
            onAuthSuccess={handleAuthSuccess}
            onNavigate={navigate}
          />
        </div>
      );
    }

    if (currentPath === '/dashboard') {
      if (!user) {
        return (
          <div className="mx-auto max-w-lg px-4 py-12">
            <AuthCard
              initialMode="signin"
              defaultCurrency={currency}
              returnTo="/dashboard"
              onAuthSuccess={handleAuthSuccess}
              onNavigate={navigate}
            />
          </div>
        );
      }
      return (
        <CustomerDashboardView
          user={user}
          currency={currency}
          publicSettings={publicSettings}
          onCurrencyChange={handleChangeCurrency}
          onUserUpdated={(u) => setUser(u)}
          onLogout={handleLogout}
          onDownload={handleDownloadProduct}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/affiliate') {
      return (
        <AffiliatePortalView
          user={user}
          categories={categories}
          wealthStories={wealthStories}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/about') {
      return (
        <SupportLegalView
          mode="about"
          user={user}
          catalogCounts={catalogCounts}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/terms') {
      return (
        <SupportLegalView
          mode="terms"
          initialSection={hashSection || 'terms'}
          user={user}
          catalogCounts={catalogCounts}
          onNavigate={navigate}
        />
      );
    }

    if (currentPath === '/support') {
      return (
        <SupportLegalView
          mode="support"
          user={user}
          catalogCounts={catalogCounts}
          onNavigate={navigate}
        />
      );
    }

    // Fallback to Homepage
    return (
      <HomepageView
        products={products}
        wealthStories={wealthStories}
        categories={categories}
        catalogCounts={catalogCounts}
        currency={currency}
        settings={publicSettings}
        user={user}
        ownedProductIds={ownedProductIds}
        onNavigate={navigate}
        onAuthSuccess={handleAuthSuccess}
      />
    );
  };

  return (
    <SiteLayout
      currentPath={currentPath}
      user={user}
      isAdmin={isAdmin}
      currency={currency}
      onChangeCurrency={handleChangeCurrency}
      onNavigate={navigate}
      onLogout={handleLogout}
      catalogCounts={catalogCounts}
      settings={publicSettings}
    >
      {globalNotice && (
        <div
          className={`border-b px-4 py-3 text-center text-sm font-medium ${
            globalNotice.tone === 'success'
              ? 'border-[#0D7A5F] bg-[#EAF4F0] text-[#085340]'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          <span>{globalNotice.text}</span>
          <button
            type="button"
            onClick={() => setGlobalNotice(null)}
            className="ml-4 font-mono text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}
      {renderMainContent()}
    </SiteLayout>
  );
}
