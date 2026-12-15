import React, { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Eye, EyeOff } from 'lucide-react';
import { auth, googleProvider } from '../firebase.ts';
import { apiRequest, loginWithFirebaseIdToken, setMemoryUserToken } from '../lib/api.ts';
import { CURRENCIES, CURRENCY_CODES } from '../lib/currencies.ts';
import { syncFirebaseUserToFirestore } from '../lib/firebaseSync.ts';
import type { AuthUser, CurrencyCode } from '../types.ts';

interface AuthCardProps {
  initialMode?: 'signin' | 'signup' | 'forgot' | 'reset';
  defaultCurrency: CurrencyCode;
  returnTo?: string;
  onAuthSuccess: (user: AuthUser, token: string, redirect?: string) => void;
  onNavigate: (path: string) => void;
}

export const AuthCard: React.FC<AuthCardProps> = ({
  initialMode = 'signup',
  defaultCurrency,
  returnTo,
  onAuthSuccess,
  onNavigate,
}) => {
  const [tab, setTab] = useState<'signin' | 'signup' | 'forgot' | 'reset'>(initialMode);
  const [name, setName] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredCurrency, setPreferredCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [rememberMe, setRememberMe] = useState(true);
  const [acceptLiability, setAcceptLiability] = useState(false);
  const [acceptDigitalTerms, setAcceptDigitalTerms] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setTab(initialMode);
    setError('');
    setNotice('');
  }, [initialMode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (tab === 'forgot') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('Enter a valid email address.');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        });
        setNotice(res.message);
      } catch (err: any) {
        setError(err?.message || 'Unable to process password recovery.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'reset') {
      if (password.length < 8) {
        setError('New password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            resetCode: resetCode.trim().toUpperCase(),
            newPassword: password,
            confirmPassword,
          }),
        });
        setNotice('Password updated! You can now sign in with your new password.');
        setTab('signin');
      } catch (err: any) {
        setError(err?.message || 'Unable to reset password.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'signup') {
      if (name.trim().length < 2) {
        setError('Please enter your full name.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('Please enter a valid email address.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (confirmPassword && password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      if (!acceptLiability || !acceptDigitalTerms) {
        setError('Please accept both Terms & Conditions checkboxes to create your account.');
        return;
      }

      setLoading(true);
      try {
        const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            nickname: nickname.trim() || name.trim().split(' ')[0],
            email: email.trim().toLowerCase(),
            password,
            confirmPassword: confirmPassword || password,
            acceptTerms: true,
            preferredCurrency,
          }),
        });
        setMemoryUserToken(res.token);
        onAuthSuccess(res.user, res.token, returnTo || '/dashboard');
      } catch (err: any) {
        setError(err?.message || 'Registration failed.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Sign In
    setLoading(true);
    try {
      const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), password, rememberMe }),
      });
      setMemoryUserToken(res.token);
      onAuthSuccess(res.user, res.token, returnTo || '/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const res = await loginWithFirebaseIdToken(idToken, preferredCurrency, rememberMe);
      setMemoryUserToken(res.token);
      syncFirebaseUserToFirestore({
        uid: cred.user.uid,
        displayName: res.user.name || cred.user.displayName || 'SkillVault Reader',
        nickname: res.user.nickname || 'Reader',
        email: res.user.email || cred.user.email || '',
        preferredCurrency: res.user.preferred_currency || preferredCurrency,
        role: res.user.role,
        providerId: cred.providerId || 'google.com',
      }).catch(() => {});
      onAuthSuccess(res.user, res.token, returnTo || '/dashboard');
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setError(err?.message || 'Google sign-in could not be completed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-[#E6DFD3] bg-white shadow-sm">
      <div className="border-b border-[#E6DFD3] bg-[#F4EFE6] px-6 py-5 sm:px-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">SkillVault Account</p>
        <h2 className="mt-1 font-display text-2xl font-bold text-[#111B2E]">
          {tab === 'signup'
            ? 'Create your SkillVault account'
            : tab === 'forgot'
            ? 'Recover your password'
            : tab === 'reset'
            ? 'Set a new password'
            : 'Sign in to your SkillVault library'}
        </h2>

        {(tab === 'signin' || tab === 'signup') && (
          <div className="mt-4 inline-flex rounded-lg border border-[#DCD4C6] bg-white p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab('signup');
                setError('');
              }}
              className={`rounded-md px-4 py-2 transition-colors ${
                tab === 'signup' ? 'bg-[#0D7A5F] text-white' : 'text-[#4A5568] hover:text-[#111B2E]'
              }`}
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('signin');
                setError('');
              }}
              className={`rounded-md px-4 py-2 transition-colors ${
                tab === 'signin' ? 'bg-[#0D7A5F] text-white' : 'text-[#4A5568] hover:text-[#111B2E]'
              }`}
            >
              Sign in
            </button>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 p-6 sm:p-8">
        {tab === 'signup' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="sv-auth-name" className="block text-xs font-semibold text-[#111B2E]">
                Full name
              </label>
              <input
                id="sv-auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Adaeze Okafor"
                className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-sm text-[#111B2E] placeholder:text-[#8A94A6] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="sv-auth-nickname" className="block text-xs font-semibold text-[#111B2E]">
                Nickname / username
              </label>
              <input
                id="sv-auth-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="adaeze_skills"
                className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-sm text-[#111B2E] placeholder:text-[#8A94A6] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className={tab === 'signin' || tab === 'forgot' ? 'sm:col-span-2' : ''}>
            <label htmlFor="sv-auth-email" className="block text-xs font-semibold text-[#111B2E]">
              Email address
            </label>
            <input
              id="sv-auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-sm text-[#111B2E] placeholder:text-[#8A94A6] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
            />
          </div>

          {tab === 'signup' && (
            <div>
              <label htmlFor="sv-auth-currency" className="block text-xs font-semibold text-[#111B2E]">
                Preferred currency
              </label>
              <select
                id="sv-auth-currency"
                value={preferredCurrency}
                onChange={(e) => setPreferredCurrency(e.target.value as CurrencyCode)}
                className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-sm text-[#111B2E] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
              >
                {CURRENCY_CODES.map((code) => (
                  <option key={code} value={code}>
                    {CURRENCIES[code].symbol.trim()} {code} · {CURRENCIES[code].countryLabel}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {tab === 'reset' && (
          <div>
            <label htmlFor="sv-auth-code" className="block text-xs font-semibold text-[#111B2E]">
              Recovery code
            </label>
            <input
              id="sv-auth-code"
              type="text"
              required
              value={resetCode}
              onChange={(e) => setResetCode(e.target.value.toUpperCase())}
              placeholder="8-character recovery code"
              className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 font-mono text-sm uppercase text-[#111B2E] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
            />
          </div>
        )}

        {tab !== 'forgot' && (
          <div className={tab === 'signup' || tab === 'reset' ? 'grid gap-4 sm:grid-cols-2' : ''}>
            <div>
              <label htmlFor="sv-auth-pass" className="block text-xs font-semibold text-[#111B2E]">
                Password {tab === 'signup' ? '(min 8 chars)' : ''}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="sv-auth-pass"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={tab === 'signin' ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 pr-10 text-sm text-[#111B2E] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label="Toggle password visibility"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5A6577]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {(tab === 'signup' || tab === 'reset') && (
              <div>
                <label htmlFor="sv-auth-confirm" className="block text-xs font-semibold text-[#111B2E]">
                  Confirm password
                </label>
                <input
                  id="sv-auth-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-sm text-[#111B2E] focus:border-[#0D7A5F] focus:bg-white focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        {tab === 'signin' && (
          <div className="flex items-center justify-between text-xs">
            <label className="flex items-center gap-2 text-[#4A5568] cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 accent-[#0D7A5F]"
              />
              <span>Remember me on this browser</span>
            </label>
            <button
              type="button"
              onClick={() => {
                setTab('forgot');
                setError('');
              }}
              className="font-semibold text-[#0D7A5F] hover:underline"
            >
              Forgot password?
            </button>
          </div>
        )}

        {tab === 'signup' && (
          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-2.5 text-xs leading-relaxed text-[#2D3748] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptLiability}
                onChange={(e) => setAcceptLiability(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#0D7A5F]"
              />
              <span>
                I have read and agree to the SkillVault Terms &amp; Conditions. I understand the platform and its owner
                are not liable for any financial loss, missed earnings, payment delays, or indirect damages.
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs leading-relaxed text-[#2D3748] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptDigitalTerms}
                onChange={(e) => setAcceptDigitalTerms(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#0D7A5F]"
              />
              <span>
                I understand all digital PDF &amp; digital book sales are final once unlocked, and affiliate commissions
                apply only to verified paid orders meeting approved rules.
              </span>
            </label>
          </div>
        )}

        {notice && (
          <div className="rounded-lg border border-[#0D7A5F]/30 bg-[#0D7A5F]/10 px-3.5 py-2.5 text-xs text-[#095C47]">
            <p>{notice}</p>
            {tab === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setTab('reset');
                  setError('');
                }}
                className="mt-2 font-semibold underline"
              >
                I have a recovery code — set new password
              </button>
            )}
          </div>
        )}

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0D7A5F] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#095C47] disabled:opacity-50"
        >
          {loading
            ? 'Please wait...'
            : tab === 'signin'
            ? 'Sign in'
            : tab === 'forgot'
            ? 'Request recovery code'
            : tab === 'reset'
            ? 'Update password & sign in'
            : 'Create account'}
        </button>

        {(tab === 'signin' || tab === 'signup') && (
          <div className="space-y-3 pt-1">
            <div className="relative flex items-center justify-center text-[11px] uppercase tracking-wider text-[#8A94A6]">
              <span className="h-px flex-1 bg-[#EAE3D7]" />
              <span className="px-3">or</span>
              <span className="h-px flex-1 bg-[#EAE3D7]" />
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-5 text-sm font-semibold text-[#111B2E] transition-colors hover:border-[#0D7A5F] hover:bg-white disabled:opacity-50"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
          </div>
        )}

        {(tab === 'forgot' || tab === 'reset') && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('signin');
                setError('');
                setNotice('');
              }}
              className="font-semibold text-[#4A5568] hover:text-[#111B2E]"
            >
              Back to Sign in
            </button>
            <button
              type="button"
              onClick={() => setTab(tab === 'forgot' ? 'reset' : 'forgot')}
              className="font-semibold text-[#0D7A5F] hover:underline"
            >
              {tab === 'forgot' ? 'Already have a recovery code?' : 'Request another recovery code'}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EAE0] pt-4 text-xs text-[#5A6577]">
          <span>Platform owner or site administrator?</span>
          <button
            type="button"
            onClick={() => onNavigate('/admin-login')}
            className="font-semibold text-[#111B2E] underline decoration-[#DCD4C6] underline-offset-4 hover:text-[#0D7A5F] hover:decoration-[#0D7A5F]"
          >
            Administrator Login
          </button>
        </div>
      </form>
    </div>
  );
};
