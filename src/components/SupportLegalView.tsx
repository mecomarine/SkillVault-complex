import React, { useEffect, useState } from 'react';
import { HelpCircle, LifeBuoy, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthUser, CatalogCounts } from '../types.ts';

interface SupportLegalViewProps {
  mode: 'support' | 'about' | 'terms';
  initialSection?: string;
  user: AuthUser | null;
  catalogCounts?: CatalogCounts | null;
  onNavigate: (path: string) => void;
}

const FAQ_ITEMS = [
  {
    q: 'How do I download my PDF or read my Digital Book after purchase?',
    a: 'As soon as Paystack confirms your payment on our server, the book unlocks inside My Library. Open My Library from the header to launch the interactive online Digital Reader or click Download PDF anytime.',
  },
  {
    q: 'What formats do SkillVault books include?',
    a: 'Depending on the edition, SkillVault books are published as DRM-free downloadable PDF handbooks, interactive online Digital Books with dark/sepia/paper themes and bookmarks, or Dual-Format bundles containing both.',
  },
  {
    q: 'How does the Affiliate Partner Programme work?',
    a: 'Registered affiliates earn a 30% commission on verified referred sales (excluding self-referrals). Payout requests open once approved earnings reach ₦5,000.',
  },
  {
    q: 'What if my Paystack window closed before redirecting back?',
    a: 'Open Orders & Receipts inside My Library or submit a ticket below with your Paystack transaction reference so an administrator can verify your payment directly against Paystack.',
  },
];

export const SupportLegalView: React.FC<SupportLegalViewProps> = ({
  mode,
  initialSection = 'terms',
  user,
  catalogCounts,
  onNavigate,
}) => {
  const [activeLegal, setActiveLegal] = useState(initialSection);
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [category, setCategory] = useState<'download' | 'purchase' | 'affiliate' | 'general'>('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setActiveLegal(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (user) {
      setName((prev) => prev || user.name || '');
      setEmail((prev) => prev || user.email || '');
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    setError(null);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({ name, email, category, subject, message }),
      });
      setSubject('');
      setMessage('');
      setNotice('Support request logged. An administrator will review your ticket shortly.');
    } catch (err: any) {
      setError(err?.message || 'Unable to submit support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'terms') {
    const sections: Record<string, { title: string; body: string[] }> = {
      terms: {
        title: 'Terms & Conditions',
        body: [
          '1. Digital License: Purchasing a SkillVault PDF or Digital Book grants a non-exclusive, non-transferable single-reader license for personal learning and practical application.',
          '2. Intellectual Property: You may not resell, mirror publicly, or commercially redistribute SkillVault handbooks.',
          '3. Practical Education Disclaimer: Guides teach workflows, business principles, financial literacy, and technical execution without guaranteeing individual revenue outcomes.',
          '4. Account Integrity: Readers agree to supply valid contact details and refrain from fraudulent payment chargebacks or self-referral manipulation.',
        ],
      },
      privacy: {
        title: 'Privacy Policy',
        body: [
          '1. Data Stored: SkillVault stores your name, nickname, email address, preferred display currency, order verification records, reading progress, bookmarks, and optional affiliate payout details strictly to operate the platform.',
          '2. Cookies & Sessions: Authentication uses secure HttpOnly cookies alongside server-side session tokens. Referral attribution uses a 30-day cookie.',
          '3. Card Processing: Payments are processed directly by Paystack. SkillVault never stores card numbers or security PINs.',
          '4. Support & Corrections: Use the Support desk anytime for account recovery or data inquiries.',
        ],
      },
      refund: {
        title: 'Refund Policy',
        body: [
          '1. Digital Delivery Policy: Completed digital book unlocks and PDF downloads are non-refundable once delivered.',
          '2. Duplicate Billing or File Faults: If a network error caused duplicate billing or a verified download fault occurs, submit your payment reference via Support within 7 days for resolution.',
        ],
      },
      'affiliate-terms': {
        title: 'Affiliate Terms & Conditions',
        body: [
          '1. Commission Rate: Approved partners earn the active platform rate (default 30%) on net verified purchases made through their tracking code within the 30-day attribution window.',
          '2. Self-Referrals: Self-referrals and automated bot clicks are excluded automatically.',
          '3. Payouts: Withdrawals are reviewed once your approved commission balance meets the ₦5,000 minimum threshold.',
        ],
      },
    };

    const current = sections[activeLegal] || sections.terms;

    return (
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-12">
        <div className="flex flex-wrap gap-2 border-b border-[#E6DFD3] pb-4 mb-8">
          {[
            { id: 'terms', label: 'Terms & Conditions' },
            { id: 'privacy', label: 'Privacy Policy' },
            { id: 'refund', label: 'Refund Policy' },
            { id: 'affiliate-terms', label: 'Affiliate Terms' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveLegal(item.id)}
              className={`rounded-lg px-4 py-2 text-xs font-semibold border transition-colors ${
                activeLegal === item.id
                  ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                  : 'border-[#DCD4C6] bg-white text-[#111B2E] hover:border-[#0D7A5F]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-[#E6DFD3] bg-white p-8 space-y-4">
          <h1 className="font-display text-3xl font-bold text-[#111B2E]">{current.title}</h1>
          <div className="space-y-3 text-sm leading-relaxed text-[#334155]">
            {current.body.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-12 space-y-10">
      {mode === 'about' && (
        <div className="rounded-2xl border border-[#E6DFD3] bg-white p-8 sm:p-10 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#0D7A5F]">
            <ShieldCheck className="h-4 w-4" />
            <span>No Knowledge Is a Waste</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111B2E]">
            About SkillVault Digital Knowledge Marketplace
          </h1>
          <p className="max-w-3xl text-base leading-relaxed text-[#4A5568]">
            SkillVault is built around practical, honest digital education: downloadable PDF handbooks and interactive
            online books authored across income generation, AI engineering, entrepreneurship, career readiness, and personal
            finance. Every listing in our public store has a verified file ready immediately upon unlock—currently{' '}
            <strong className="text-[#111B2E]">{(catalogCounts?.published ?? 805).toLocaleString()} verified editions</strong> across our{' '}
            {(catalogCounts?.plannedLibraryTarget ?? 805).toLocaleString()}-book catalogue.
          </p>
          <div className="pt-2 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/pdf-library')}
              className="rounded-lg bg-[#0D7A5F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              Browse PDF Library
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/digital-books')}
              className="rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-5 py-2.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
            >
              Open Digital Books
            </button>
          </div>
        </div>
      )}

      <div id="contact" className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-6 space-y-6">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-[#0D7A5F]">Help Centre</p>
            <h2 className="mt-1 font-display text-3xl font-bold text-[#111B2E]">
              Frequently Asked Questions
            </h2>
          </div>
          <div className="space-y-4">
            {FAQ_ITEMS.map((item, idx) => (
              <div key={idx} className="rounded-xl border border-[#E6DFD3] bg-white p-5">
                <h3 className="flex items-start gap-2.5 font-display text-base font-bold text-[#111B2E]">
                  <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#0D7A5F]" />
                  <span>{item.q}</span>
                </h3>
                <p className="mt-2 pl-6 text-sm leading-relaxed text-[#4A5568]">{item.a}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6">
          <form onSubmit={handleSubmit} className="rounded-xl border border-[#E6DFD3] bg-white p-6 sm:p-8 space-y-4">
            <div className="flex items-center gap-2.5">
              <LifeBuoy className="h-5 w-5 text-[#0D7A5F]" />
              <h2 className="font-display text-2xl font-bold text-[#111B2E]">Contact Support</h2>
            </div>
            <p className="text-xs text-[#4A5568]">
              Need assistance with a PDF download, online reader unlock, Paystack verification, or affiliate payout? Submit a ticket below.
            </p>

            {notice && (
              <div className="rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] p-3 text-xs text-[#085340]">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#111B2E]">Your Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111B2E]">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#111B2E]">Assistance Topic</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                <option value="download">Download / Reader Assistance</option>
                <option value="purchase">Purchase / Payment Verification</option>
                <option value="affiliate">Affiliate Partner Inquiry</option>
                <option value="general">General / Account Help</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#111B2E]">Subject</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary of your request"
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#111B2E]">Details</label>
              <textarea
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Include your order number or book title if relevant..."
                className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#0D7A5F] py-3 text-sm font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
            >
              {submitting ? 'Submitting Ticket...' : 'Submit Support Request'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
