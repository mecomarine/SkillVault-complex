import type { CurrencyCode, CurrencyMeta, Product } from '../types.ts';

export const CURRENCIES: Record<CurrencyCode, CurrencyMeta> = {
  NGN: { code: 'NGN', symbol: '₦', locale: 'en-NG', name: 'Nigerian Naira', countryLabel: 'Nigeria', rateFromNgn: 1 },
  USD: { code: 'USD', symbol: '$', locale: 'en-US', name: 'US Dollar', countryLabel: 'United States', rateFromNgn: 0.00065 },
  GBP: { code: 'GBP', symbol: '£', locale: 'en-GB', name: 'British Pound', countryLabel: 'United Kingdom', rateFromNgn: 0.00051 },
  EUR: { code: 'EUR', symbol: '€', locale: 'en-IE', name: 'Euro', countryLabel: 'Europe', rateFromNgn: 0.0006 },
  CAD: { code: 'CAD', symbol: 'CA$', locale: 'en-CA', name: 'Canadian Dollar', countryLabel: 'Canada', rateFromNgn: 0.0009 },
  AUD: { code: 'AUD', symbol: 'A$', locale: 'en-AU', name: 'Australian Dollar', countryLabel: 'Australia', rateFromNgn: 0.001 },
  GHS: { code: 'GHS', symbol: 'GH₵', locale: 'en-GH', name: 'Ghanaian Cedi', countryLabel: 'Ghana', rateFromNgn: 0.01 },
  ZAR: { code: 'ZAR', symbol: 'R', locale: 'en-ZA', name: 'South African Rand', countryLabel: 'South Africa', rateFromNgn: 0.012 },
  KES: { code: 'KES', symbol: 'KSh ', locale: 'en-KE', name: 'Kenyan Shilling', countryLabel: 'Kenya', rateFromNgn: 0.084 },
  TZS: { code: 'TZS', symbol: 'TSh ', locale: 'en-TZ', name: 'Tanzanian Shilling', countryLabel: 'Tanzania', rateFromNgn: 1.72 },
  XOF: { code: 'XOF', symbol: 'CFA ', locale: 'fr-SN', name: 'West African CFA', countryLabel: 'West Africa (CFA)', rateFromNgn: 0.4 },
};

export const CURRENCY_CODES: CurrencyCode[] = [
  'NGN',
  'USD',
  'GBP',
  'EUR',
  'CAD',
  'AUD',
  'GHS',
  'ZAR',
  'KES',
  'TZS',
  'XOF',
];

export function normalizeCurrency(code?: string | null): CurrencyCode {
  const upper = String(code || 'NGN').trim().toUpperCase();
  return upper in CURRENCIES ? (upper as CurrencyCode) : 'NGN';
}

export function getProductPriceInCurrency(
  product: Pick<Product, 'price_ngn' | 'price_usd' | 'price_gbp' | 'is_free'>,
  currency: CurrencyCode,
  customRates?: Partial<Record<CurrencyCode, number>>
): number {
  if (product.is_free || product.price_ngn <= 0) return 0;
  if (currency === 'NGN') return Math.round(product.price_ngn);
  if (currency === 'USD') return Number(product.price_usd.toFixed(2));
  if (currency === 'GBP') return Number(product.price_gbp.toFixed(2));
  const rate = customRates?.[currency] ?? CURRENCIES[currency].rateFromNgn;
  const raw = product.price_ngn * rate;
  if (currency === 'TZS' || currency === 'XOF' || currency === 'KES') {
    return Math.max(10, Math.round(raw));
  }
  return Number(Math.max(1, raw).toFixed(2));
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const meta = CURRENCIES[currency] || CURRENCIES.NGN;
  if (amount <= 0) return 'Free';
  const isZeroDecimal = currency === 'NGN' || currency === 'TZS' || currency === 'XOF' || currency === 'KES';
  const formatted = new Intl.NumberFormat(meta.locale, {
    minimumFractionDigits: isZeroDecimal ? 0 : 2,
    maximumFractionDigits: isZeroDecimal ? 0 : 2,
  }).format(amount);
  return `${meta.symbol}${formatted}`;
}
