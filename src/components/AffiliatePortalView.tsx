import React, { useEffect, useState } from 'react';
import { Check, Copy, Search, Share2, Wallet } from 'lucide-react';
import { apiRequest, fetchAffiliateCatalog } from '../lib/api.ts';
import type { AffiliateProfile, AuthUser, Category, CommissionRecord, PayoutRequest, Product } from '../types.ts';

interface AffiliatePortalViewProps {
  user: AuthUser | null;
  categories?: Category[];
  wealthStories?: Product[];
  onNavigate: (path: string) => void;
}

export const AffiliatePortalView: React.FC<AffiliatePortalViewProps> = ({
  user,
  categories = [],
  wealthStories = [],
  onNavigate,
}) => {
  const [loading, setLoading] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [commissionPct, setCommissionPct] = useState(30);
  const [minPayoutNgn, setMinPayoutNgn] = useState(5000);
  const [feePct, setFeePct] = useState(1.5);
  const [feeFlatNgn, setFeeFlatNgn] = useState(100);
  const [banks, setBanks] = useState<string[]>([]);
  const [affiliate, setAffiliate] = useState<AffiliateProfile | null>(null);
  const [summary, setSummary] = useState({
    totalConversions: 0,
    approvedTotalNgn: 0,
    pendingTotalNgn: 0,
    paidOutTotalNgn: 0,
    availableForPayoutNgn: 0,
    withdrawalRequestedNgn: 0,
    reversedTotalNgn: 0,
  });
  const [commissions, setCommissions] = useState<CommissionRecord[]>([]);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);

  const [country, setCountry] = useState('Nigeria');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');

  const [copied, setCopied] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [copiedPitchSlug, setCopiedPitchSlug] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [affCatalog, setAffCatalog] = useState<
    Array<Product & { commission_pct: number; estimated_commission_ngn: number; referral_path: string }>
  >([]);
  const [affCatSearch, setAffCatSearch] = useState('');
  const [affCatFilter, setAffCatFilter] = useState('all');
  const [affCatPage, setAffCatPage] = useState(1);
  const [affCatTotal, setAffCatTotal] = useState(0);
  const [affCatTotalPages, setAffCatTotalPages] = useState(1);

  const loadDashboard = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<any>('/api/affiliate/dashboard');
      setRegistered(Boolean(data.registered));
      setCommissionPct(data.commissionPct ?? 30);
      setMinPayoutNgn(data.minPayoutNgn ?? 5000);
      setFeePct(data.withdrawalFeePct ?? 1.5);
      setFeeFlatNgn(data.withdrawalFeeFlatNgn ?? 100);
      if (Array.isArray(data.banks)) setBanks(data.banks);
      if (data.registered) {
        setAffiliate(data.affiliate);
        setSummary(data.summary);
        setCommissions(data.commissions || []);
        setPayouts(data.payouts || []);
        setCountry(data.affiliate.country || 'Nigeria');
        setBankName(data.affiliate.bank_name || (data.banks?.[0] || ''));
        setAccountNumber(data.affiliate.account_number || '');
        setAccountName(data.affiliate.account_name || '');
        setWithdrawAmount(String(data.summary?.availableForPayoutNgn || ''));
      } else if (!bankName && Array.isArray(data.banks) && data.banks.length > 0) {
        setBankName(data.banks[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load affiliate dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [user?.id]);

  useEffect(() => {
    if (!user || !registered) return;
    let cancelled = false;
    const t = setTimeout(() => {
      fetchAffiliateCatalog({
        page: affCatPage,
        limit: 12,
        category: affCatFilter,
        search: affCatSearch,
      })
        .then((res) => {
          if (cancelled) return;
          setAffCatalog(res.items || []);
          setAffCatTotal(res.total || 0);
          setAffCatTotalPages(res.totalPages || 1);
        })
        .catch(() => {});
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [user?.id, registered, affCatPage, affCatFilter, affCatSearch]);

  const validateClientBank = (): string | null => {
    if (!bankName.trim()) return 'Please select or enter your bank name.';
    const cleanAcct = accountNumber.replace(/\s+/g, '');
    if (country.trim().toLowerCase() === 'nigeria' && !/^\d{10}$/.test(cleanAcct)) {
      return 'Nigerian bank accounts require a valid 10-digit NUBAN account number.';
    }
    if (accountName.trim().length < 2) return 'Please enter the exact account holder name.';
    return null;
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const bankErr = validateClientBank();
    if (bankErr) {
      setError(bankErr);
      return;
    }
    try {
      await apiRequest('/api/affiliate/register', {
        method: 'POST',
        body: JSON.stringify({ country, bankName, accountNumber: accountNumber.replace(/\s+/g, ''), accountName }),
      });
      setNotice('Affiliate registration complete. Your referral tracking link is active below.');
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || 'Registration failed.');
    }
  };

  const handleUpdateBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const bankErr = validateClientBank();
    if (bankErr) {
      setError(bankErr);
      return;
    }
    try {
      await apiRequest('/api/affiliate/bank', {
        method: 'PATCH',
        body: JSON.stringify({ country, bankName, accountNumber: accountNumber.replace(/\s+/g, ''), accountName }),
      });
      setNotice('Payout bank details updated.');
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || 'Could not update bank details.');
    }
  };

  const parsedWithdrawAmount = Math.max(0, Number(withdrawAmount) || 0);
  const previewFeeNgn =
    parsedWithdrawAmount > 0 ? Number(((parsedWithdrawAmount * feePct) / 100 + feeFlatNgn).toFixed(2)) : 0;
  const previewNetNgn = Math.max(0, Number((parsedWithdrawAmount - previewFeeNgn).toFixed(2)));

  const handleRequestPayout = async () => {
    setError(null);
    setNotice(null);
    try {
      const payload = parsedWithdrawAmount > 0 ? { amountNgn: parsedWithdrawAmount } : {};
      const res = await apiRequest<{
        amountNgn: number;
        feeNgn: number;
        netAmountNgn: number;
        withdrawalRef: string;
      }>('/api/affiliate/payout', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setNotice(
        `Withdrawal ${res.withdrawalRef} submitted: ₦${Number(res.amountNgn).toLocaleString()} requested (Fee ₦${Number(res.feeNgn).toLocaleString()}, Net ₦${Number(res.netAmountNgn).toLocaleString()}).`
      );
      await loadDashboard();
    } catch (err: any) {
      setError(err?.message || 'Unable to request payout.');
    }
  };

  const referralLink = affiliate
    ? `${window.location.origin}/?ref=${encodeURIComponent(affiliate.referral_code)}`
    : '';

  const copyLink = async () => {
    if (!referralLink) return;
    await navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!user) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-2xl border border-[#E6DFD3] bg-white p-8 sm:p-10 space-y-6">
          <p className="font-mono text-xs uppercase tracking-widest text-[#0D7A5F]">
            SkillVault Partner Programme
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111B2E]">
            Earn {commissionPct}% Commission Sharing Verified Practical Guides
          </h1>
          <p className="text-base leading-relaxed text-[#4A5568]">
            Join free as a SkillVault affiliate partner. Receive a personal referral link, share honest
            book recommendations with your readers, and earn {commissionPct}% on every verified purchase.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-b border-[#F2ECE1] py-6 text-sm">
            <div>
              <p className="font-mono text-xs text-[#0D7A5F]">STEP 01</p>
              <p className="mt-1 font-semibold text-[#111B2E]">Free Registration</p>
              <p className="mt-1 text-xs text-[#4A5568]">Sign in and register your payout bank account.</p>
            </div>
            <div>
              <p className="font-mono text-xs text-[#0D7A5F]">STEP 02</p>
              <p className="mt-1 font-semibold text-[#111B2E]">Share Your Link</p>
              <p className="mt-1 text-xs text-[#4A5568]">30-day session &amp; cookie click attribution.</p>
            </div>
            <div>
              <p className="font-mono text-xs text-[#0D7A5F]">STEP 03</p>
              <p className="mt-1 font-semibold text-[#111B2E]">Verified Payouts</p>
              <p className="mt-1 text-xs text-[#4A5568]">Withdraw once balance reaches ₦{minPayoutNgn.toLocaleString()}.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/login?redirect=/affiliate')}
              className="rounded-lg bg-[#0D7A5F] px-6 py-3 text-sm font-semibold text-white hover:bg-[#095C47]"
            >
              Sign in to Join Free
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/register?redirect=/affiliate')}
              className="rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-6 py-3 text-sm font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
            >
              Create Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10 space-y-8">
      <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 sm:p-8">
        <p className="font-mono text-xs uppercase tracking-widest text-[#0D7A5F]">
          Affiliate Partner Portal
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold text-[#111B2E]">
          {registered ? 'Referral & Commission Dashboard' : 'Complete Your Free Partner Registration'}
        </h1>
        <p className="mt-2 text-sm text-[#4A5568]">
          Current partner commission rate: <span className="font-mono font-bold text-[#0D7A5F]">{commissionPct}%</span> per verified sale · Minimum payout: ₦{minPayoutNgn.toLocaleString()}
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] p-4 text-sm text-[#085340]">{notice}</div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E6DFD3] bg-white" />
      ) : !registered ? (
        <form onSubmit={handleRegister} className="max-w-xl rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
          <h2 className="font-display text-xl font-bold text-[#111B2E]">Payout Bank Registration</h2>
          <div>
            <label className="block text-xs font-semibold text-[#111B2E]">Country</label>
            <input
              type="text"
              required
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111B2E]">Bank Name</label>
            {country.trim().toLowerCase() === 'nigeria' && banks.length > 0 ? (
              <select
                required
                value={banks.includes(bankName) ? bankName : ''}
                onChange={(e) => setBankName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                <option value="">Select Nigerian Bank...</option>
                {banks.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="e.g. Wise, Revolut, Monzo, Chase"
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111B2E]">
              {country.trim().toLowerCase() === 'nigeria' ? '10-Digit NUBAN Account Number' : 'Account Number / IBAN'}
            </label>
            <input
              type="text"
              required
              maxLength={country.trim().toLowerCase() === 'nigeria' ? 10 : 34}
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder={country.trim().toLowerCase() === 'nigeria' ? '0123456789' : 'Account / IBAN'}
              className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#111B2E]">Account Holder Name</label>
            <input
              type="text"
              required
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#0D7A5F] px-6 py-3 text-sm font-semibold text-white hover:bg-[#095C47]"
          >
            Activate Affiliate Account
          </button>
        </form>
      ) : (
        <>
          <div className="rounded-xl border border-[#0D7A5F] bg-[#0D7A5F] text-white p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-[#E8C574]">
                Your Referral Code: {affiliate?.referral_code}
              </p>
              <p className="mt-1 font-mono text-sm break-all text-[#EAF4F0]">{referralLink}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#111B2E] hover:bg-[#FAF7F2]"
              >
                {copied ? <Check className="h-4 w-4 text-[#0D7A5F]" /> : <Copy className="h-4 w-4" />}
                <span>{copied ? 'Copied' : 'Copy Link'}</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Explore practical research-backed digital guides on SkillVault: ${referralLink}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-white/30 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Clicks / Referrals', value: `${affiliate?.total_clicks || 0} / ${summary.totalConversions}` },
              { label: 'Available Balance', value: `₦${summary.availableForPayoutNgn.toLocaleString()}` },
              { label: 'Pending / Review', value: `₦${(summary.pendingTotalNgn || 0).toLocaleString()}` },
              { label: 'In Withdrawal Hold', value: `₦${(summary.withdrawalRequestedNgn || 0).toLocaleString()}` },
              { label: 'Paid Out (Lifetime)', value: `₦${summary.paidOutTotalNgn.toLocaleString()}` },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-[#E6DFD3] bg-white p-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">{stat.label}</p>
                <p className="numeric mt-2 font-mono text-xl font-bold text-[#111B2E]">{stat.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#111B2E]">Request Withdrawal</h2>
                <Wallet className="h-5 w-5 text-[#0D7A5F]" />
              </div>
              <p className="text-xs text-[#4A5568]">
                Available approved balance: <strong className="font-mono text-[#111B2E]">₦{summary.availableForPayoutNgn.toLocaleString()}</strong> · Minimum: ₦{minPayoutNgn.toLocaleString()}.
              </p>
              <div className="space-y-2 rounded-lg border border-[#F2ECE1] bg-[#FAF7F2] p-3 text-xs">
                <label className="block font-semibold text-[#111B2E]">Withdrawal Amount (NGN)</label>
                <input
                  type="number"
                  min={minPayoutNgn}
                  max={summary.availableForPayoutNgn || minPayoutNgn}
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD4C6] bg-white px-3 py-2 font-mono text-sm"
                />
                <div className="flex justify-between text-[#4A5568] pt-1">
                  <span>Transfer Fee ({feePct}% + ₦{feeFlatNgn})</span>
                  <span className="font-mono">₦{previewFeeNgn.toLocaleString()}</span>
                </div>
                <div className="flex justify-between font-semibold text-[#111B2E]">
                  <span>Estimated Net Payout</span>
                  <span className="font-mono text-[#0D7A5F]">₦{previewNetNgn.toLocaleString()}</span>
                </div>
              </div>
              <button
                type="button"
                disabled={summary.availableForPayoutNgn < minPayoutNgn || parsedWithdrawAmount < minPayoutNgn || parsedWithdrawAmount > summary.availableForPayoutNgn}
                onClick={handleRequestPayout}
                className="w-full rounded-lg bg-[#0D7A5F] py-2.5 text-sm font-semibold text-white hover:bg-[#095C47] disabled:opacity-45"
              >
                Submit Withdrawal Request
              </button>

              <form onSubmit={handleUpdateBank} className="pt-4 border-t border-[#F2ECE1] space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5568]">
                  Payout Bank Account ({country})
                </h3>
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Country (e.g. Nigeria)"
                  className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                />
                {country.trim().toLowerCase() === 'nigeria' && banks.length > 0 ? (
                  <select
                    value={banks.includes(bankName) ? bankName : ''}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                  >
                    <option value="">Select Nigerian Bank...</option>
                    {banks.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="Bank Name"
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                  />
                )}
                <input
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder={country.trim().toLowerCase() === 'nigeria' ? '10-Digit NUBAN Account Number' : 'Account Number / IBAN'}
                  className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-xs"
                />
                <input
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Account Name"
                  className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-[#111B2E] px-4 py-2 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white"
                >
                  Update Bank Details
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 space-y-6">
              <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
                <div className="border-b border-[#E6DFD3] px-4 py-3 font-display text-lg font-bold text-[#111B2E]">
                  Commission Earnings Ledger
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                    <tr>
                      <th className="px-4 py-2.5">Order</th>
                      <th className="px-4 py-2.5">Edition</th>
                      <th className="px-4 py-2.5">Rate</th>
                      <th className="px-4 py-2.5">Earned</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE1]">
                    {commissions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">
                          No verified referred sales yet.
                        </td>
                      </tr>
                    ) : (
                      commissions.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-mono">{c.order_number}</td>
                          <td className="px-4 py-2.5">{c.product_title}</td>
                          <td className="px-4 py-2.5 font-mono">{c.commission_pct}%</td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-[#0D7A5F]">
                            ₦{Number(c.commission_amount_ngn).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 font-mono uppercase">{c.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
                <div className="border-b border-[#E6DFD3] px-4 py-3 font-display text-lg font-bold text-[#111B2E]">
                  Payout Request History
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                    <tr>
                      <th className="px-4 py-2.5">Ref</th>
                      <th className="px-4 py-2.5">Gross / Net</th>
                      <th className="px-4 py-2.5">Destination</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE1]">
                    {payouts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">
                          No payout requests yet.
                        </td>
                      </tr>
                    ) : (
                      payouts.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#111B2E]">
                            {p.withdrawal_ref || `#${p.id}`}
                          </td>
                          <td className="px-4 py-2.5 font-mono">
                            <span className="font-semibold">₦{Number(p.amount_ngn).toLocaleString()}</span>
                            {p.net_amount_ngn !== undefined && (
                              <span className="block text-[10px] text-[#0D7A5F]">
                                Net ₦{Number(p.net_amount_ngn).toLocaleString()} (fee ₦{Number(p.fee_ngn || 0).toLocaleString()})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="block">{p.bank_details.bank_name} · {p.bank_details.account_number}</span>
                            {p.manual_payment_ref && (
                              <span className="font-mono text-[10px] text-[#0D7A5F]">
                                Settlement Ref: {p.manual_payment_ref}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono uppercase">{p.status}</td>
                          <td className="px-4 py-2.5 text-[#64748B]">
                            {new Date(p.created_at).toLocaleDateString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {affiliate && (
            <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#9A6D1C]">
                    Complete Partner Promotion Catalogue · {commissionPct}% Commission
                  </p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Search &amp; Generate Referral Links ({affCatTotal.toLocaleString()} Paid Editions)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('/pdf-library')}
                  className="text-xs font-semibold text-[#0D7A5F] hover:underline"
                >
                  Open Storefront Library →
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                <div className="relative sm:col-span-7">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5A6577]" />
                  <input
                    type="search"
                    value={affCatSearch}
                    onChange={(e) => {
                      setAffCatSearch(e.target.value);
                      setAffCatPage(1);
                    }}
                    placeholder="Search any guide, student handbook, affiliate book, or wealth story..."
                    className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-white pl-9 pr-3 text-xs text-[#111B2E]"
                  />
                </div>
                <div className="sm:col-span-5">
                  <select
                    value={affCatFilter}
                    onChange={(e) => {
                      setAffCatFilter(e.target.value);
                      setAffCatPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E]"
                  >
                    <option value="all">All Categories</option>
                    {categories.map((cat) => (
                      <option key={cat.slug} value={cat.slug}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {affCatalog.length === 0 && wealthStories.length > 0 ? (
                <p className="text-xs text-[#5A6577]">No matching paid books found for this filter.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {affCatalog.map((book) => {
                    const bookRefUrl = `${window.location.origin}${book.referral_path}`;
                    const isCopied = copiedSlug === book.slug;
                    const isPitchCopied = copiedPitchSlug === book.slug;
                    const pitchText = `Recommended practical guide: "${book.title}" — read Page 1 free and unlock full access here: ${bookRefUrl}`;
                    return (
                      <div key={book.id} className="rounded-lg border border-[#E6DFD3] bg-white p-3.5 text-xs flex flex-col justify-between gap-2.5">
                        <div>
                          <p className="font-mono text-[10px] uppercase text-[#0D7A5F]">{book.category_name}</p>
                          <p className="mt-0.5 font-semibold text-[#111B2E] line-clamp-2">{book.title}</p>
                          <p className="font-mono text-[11px] text-[#5A6577] mt-1">
                            ₦{Number(book.price_ngn).toLocaleString()} · Earns{' '}
                            <strong className="text-[#0D7A5F]">₦{Number(book.estimated_commission_ngn).toLocaleString()}</strong> ({book.commission_pct}%)
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(bookRefUrl);
                              setCopiedSlug(book.slug);
                              setTimeout(() => setCopiedSlug(null), 1800);
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded border border-[#0D7A5F] bg-[#EAF4F0] px-2.5 py-1.5 font-semibold text-[#0D7A5F] hover:bg-[#0D7A5F] hover:text-white transition-colors"
                          >
                            {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            <span>{isCopied ? 'Copied' : 'Copy Link'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(pitchText);
                              setCopiedPitchSlug(book.slug);
                              setTimeout(() => setCopiedPitchSlug(null), 1800);
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 py-1.5 font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                          >
                            {isPitchCopied ? <Check className="h-3 w-3 text-[#0D7A5F]" /> : <Share2 className="h-3 w-3" />}
                            <span>{isPitchCopied ? 'Copied' : 'Promo Note'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {affCatTotalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-[#4A5568]">
                  <span>Page {affCatPage} of {affCatTotalPages}</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={affCatPage <= 1}
                      onClick={() => setAffCatPage((p) => Math.max(1, p - 1))}
                      className="rounded border border-[#DCD4C6] bg-white px-3 py-1 font-semibold disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={affCatPage >= affCatTotalPages}
                      onClick={() => setAffCatPage((p) => Math.min(affCatTotalPages, p + 1))}
                      className="rounded border border-[#DCD4C6] bg-white px-3 py-1 font-semibold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
