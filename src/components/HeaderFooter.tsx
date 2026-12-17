import React, { useState } from 'react';
import { Globe, Menu, ShieldCheck, X } from 'lucide-react';
import { CURRENCIES, CURRENCY_CODES } from '../lib/currencies.ts';
import type { AuthUser, CatalogCounts, CurrencyCode, PlatformPublicSettings } from '../types.ts';

interface HeaderFooterProps {
  currentPath: string;
  user: AuthUser | null;
  isAdmin: boolean;
  currency: CurrencyCode;
  onChangeCurrency: (code: CurrencyCode) => void;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  catalogCounts?: CatalogCounts | null;
  settings?: PlatformPublicSettings | null;
  children: React.ReactNode;
}

export const SiteLayout: React.FC<HeaderFooterProps> = ({
  currentPath,
  user,
  isAdmin,
  currency,
  onChangeCurrency,
  onNavigate,
  onLogout,
  catalogCounts,
  settings,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigate = (to: string) => {
    setMobileMenuOpen(false);
    onNavigate(to);
  };

  const brandName = (settings?.brand_name || 'SkillVault').toUpperCase();
  const displayNickname = user?.nickname || user?.name?.split(' ')[0] || 'Account';

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF7F2] text-[#111B2E]">
      <header className="sticky top-0 z-40 border-b border-[#E6DFD3] bg-[#FAF7F2]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="font-display text-lg font-bold tracking-tight text-[#111B2E] whitespace-nowrap shrink-0 hover:text-[#0D7A5F] transition-colors"
          >
            {brandName}
          </button>

          <nav className="hidden items-center gap-6 text-xs font-semibold text-[#4A5568] md:flex">
            <button
              type="button"
              onClick={() => navigate('/pdf-library')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/pdf-library' || currentPath === '/library'
                  ? 'text-[#0D7A5F] underline underline-offset-8'
                  : ''
              }`}
            >
              PDF Library
            </button>
            <button
              type="button"
              onClick={() => navigate('/digital-books')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/digital-books' ? 'text-[#0D7A5F] underline underline-offset-8' : ''
              }`}
            >
              Digital Books
            </button>
            <button
              type="button"
              onClick={() => navigate('/documents')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/documents' ? 'text-[#0D7A5F] underline underline-offset-8' : ''
              }`}
            >
              Workbooks &amp; Docs
            </button>
            <button
              type="button"
              onClick={() => navigate('/#guides')}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E]"
            >
              Core Guides
            </button>
            <button
              type="button"
              onClick={() => navigate('/affiliate')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/affiliate' ? 'text-[#0D7A5F] underline underline-offset-8' : ''
              }`}
            >
              Affiliate
            </button>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/dashboard' ? 'text-[#0D7A5F] underline underline-offset-8' : ''
              }`}
            >
              My Library
            </button>
            <button
              type="button"
              onClick={() => navigate('/support')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#111B2E] ${
                currentPath === '/support' ? 'text-[#0D7A5F] underline underline-offset-8' : ''
              }`}
            >
              Support
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg border border-[#DCD4C6] bg-white px-2 py-1 text-xs">
              <Globe className="mr-1.5 h-3.5 w-3.5 text-[#0D7A5F] hidden sm:block" aria-hidden="true" />
              <select
                aria-label="Country and currency selector"
                value={currency}
                onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
                className="bg-transparent pr-1 font-mono text-[11px] font-semibold text-[#111B2E] focus:outline-none cursor-pointer"
              >
                {CURRENCY_CODES.map((code) => {
                  const meta = CURRENCIES[code];
                  return (
                    <option key={code} value={code}>
                      {meta.symbol.trim()} {code} · {meta.countryLabel}
                    </option>
                  );
                })}
              </select>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="hidden md:inline-flex items-center gap-1 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-3 py-2 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C] whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Admin
              </button>
            )}

            {user ? (
              <div className="hidden items-center gap-2 md:flex">
                <button
                  type="button"
                  onClick={() => navigate('/dashboard')}
                  className="rounded-lg bg-[#111B2E] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E2B45] whitespace-nowrap shrink-0"
                >
                  {displayNickname}
                </button>
              </div>
            ) : (
              <div className="hidden items-center gap-2 md:flex">
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="rounded-lg border border-[#DCD4C6] bg-white px-3.5 py-2 text-xs font-semibold text-[#111B2E] transition-colors hover:border-[#0D7A5F] hover:text-[#0D7A5F] whitespace-nowrap shrink-0"
                >
                  Sign up
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/login')}
                  className="rounded-lg bg-[#0D7A5F] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#095C47] whitespace-nowrap shrink-0"
                >
                  Sign in
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E6DFD3] bg-white text-[#111B2E] md:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-[#E6DFD3] bg-white px-4 py-4 md:hidden">
            <div className="flex flex-col gap-2 text-sm font-medium">
              <button type="button" onClick={() => navigate('/pdf-library')} className="py-2 text-left hover:text-[#0D7A5F]">
                PDF Library
              </button>
              <button type="button" onClick={() => navigate('/digital-books')} className="py-2 text-left hover:text-[#0D7A5F]">
                Digital Books
              </button>
              <button type="button" onClick={() => navigate('/documents')} className="py-2 text-left hover:text-[#0D7A5F]">
                Workbooks &amp; Docs
              </button>
              <button type="button" onClick={() => navigate('/#guides')} className="py-2 text-left hover:text-[#0D7A5F]">
                Core Guides
              </button>
              <button type="button" onClick={() => navigate('/affiliate')} className="py-2 text-left hover:text-[#0D7A5F]">
                Affiliate Dashboard
              </button>
              <button type="button" onClick={() => navigate('/dashboard')} className="py-2 text-left hover:text-[#0D7A5F]">
                My Library
              </button>
              <button type="button" onClick={() => navigate('/support')} className="py-2 text-left hover:text-[#0D7A5F]">
                Help &amp; Support
              </button>
              <button type="button" onClick={() => navigate('/terms')} className="py-2 text-left hover:text-[#0D7A5F]">
                Terms &amp; Conditions
              </button>
              <button
                type="button"
                onClick={() => navigate(isAdmin ? '/admin' : '/admin-login')}
                className="py-2 text-left font-semibold text-[#111B2E] hover:text-[#0D7A5F]"
              >
                {isAdmin ? 'Admin Console' : 'Admin Login'}
              </button>

              <div className="mt-2 flex items-center gap-2 border-t border-[#F0EAE0] pt-3">
                {user ? (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate('/dashboard')}
                      className="flex-1 rounded-lg bg-[#111B2E] py-2.5 text-center text-xs font-semibold text-white"
                    >
                      {user.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onLogout();
                      }}
                      className="rounded-lg border border-[#E6DFD3] px-4 py-2.5 text-xs font-semibold text-[#4A5568]"
                    >
                      Sign out
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate('/register')}
                      className="flex-1 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] py-2.5 text-center text-xs font-semibold text-[#111B2E]"
                    >
                      Sign up
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/login')}
                      className="flex-1 rounded-lg bg-[#0D7A5F] py-2.5 text-center text-xs font-semibold text-white"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-[#E6DFD3] bg-[#F4EFE6]">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
          <div>
            <p className="font-display text-lg font-bold tracking-tight text-[#111B2E]">{brandName}</p>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-[#4A5568]">
              {(catalogCounts?.published ?? 859).toLocaleString()} verified PDF manuals and online digital editions
              {catalogCounts?.standaloneDocuments ? ` plus ${catalogCounts.standaloneDocuments} downloadable workbooks & templates` : ''} built for real-world execution worldwide.
            </p>
          </div>

          <div className="text-sm">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#5A6577]">
              Marketplace &amp; Policies
            </p>
            <ul className="space-y-2 text-[#2D3748]">
              <li>
                <button type="button" onClick={() => navigate('/pdf-library')} className="hover:text-[#0D7A5F]">
                  PDF Handbooks &amp; Manuals
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/digital-books')} className="hover:text-[#0D7A5F]">
                  Online Digital Books
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/documents')} className="hover:text-[#0D7A5F]">
                  Workbooks, Templates &amp; Docs
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/support')} className="hover:text-[#0D7A5F]">
                  About, FAQ &amp; Contact Support
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/terms')} className="hover:text-[#0D7A5F]">
                  Terms, Privacy &amp; Refund Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/terms#affiliate-terms')} className="hover:text-[#0D7A5F]">
                  Affiliate Terms &amp; Conditions
                </button>
              </li>
            </ul>
          </div>

          <div className="text-sm">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#5A6577]">
              Customer Library
            </p>
            <ul className="space-y-2 text-[#2D3748]">
              <li>
                <button type="button" onClick={() => navigate('/dashboard')} className="hover:text-[#0D7A5F]">
                  My Purchased Books
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/affiliate')} className="hover:text-[#0D7A5F]">
                  Affiliate Portal
                </button>
              </li>
              {user && (
                <li>
                  <button type="button" onClick={onLogout} className="text-red-700 hover:underline">
                    Sign out ({displayNickname})
                  </button>
                </li>
              )}
              <li className="pt-1">
                <button
                  type="button"
                  onClick={() => navigate(isAdmin ? '/admin' : '/admin-login')}
                  className="font-semibold text-[#111B2E] hover:text-[#0D7A5F] hover:underline"
                >
                  {isAdmin ? 'Open Admin Console' : 'Admin Login'}
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-[#E6DFD3] bg-[#EFE8DA]">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5 sm:px-6">
            <nav aria-label="Footer navigation" className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2D9C8] pb-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-[#2D3748]">
                <button type="button" onClick={() => navigate('/')} className="min-h-[36px] touch-manipulation hover:text-[#0D7A5F] hover:underline">
                  Home
                </button>
                <button type="button" onClick={() => navigate('/about')} className="min-h-[36px] touch-manipulation hover:text-[#0D7A5F] hover:underline">
                  About
                </button>
                <button type="button" onClick={() => navigate('/support#contact')} className="min-h-[36px] touch-manipulation hover:text-[#0D7A5F] hover:underline">
                  Contact
                </button>
                <button type="button" onClick={() => navigate('/terms#terms')} className="min-h-[36px] touch-manipulation hover:text-[#0D7A5F] hover:underline">
                  Terms and Conditions
                </button>
                <button type="button" onClick={() => navigate('/terms#privacy')} className="min-h-[36px] touch-manipulation hover:text-[#0D7A5F] hover:underline">
                  Privacy Policy
                </button>
              </div>
              <button
                type="button"
                onClick={() => navigate(isAdmin ? '/admin' : '/admin-login')}
                className="inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg bg-[#111B2E] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0D7A5F]"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {isAdmin ? 'Admin Console' : 'Admin Login'}
              </button>
            </nav>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5A6577]">
              <span>© {new Date().getFullYear()} SkillVault Digital Knowledge Marketplace · No Knowledge Is a Waste</span>
              <span>Paystack Verified Settlements · 11 Regional Currencies</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
