import crypto from 'node:crypto';

interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = any>(colName?: string): Promise<T | null>;
  all<T = any>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta: { last_row_id?: number; changes?: number } }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = any>(statements: D1PreparedStatement[]): Promise<T[]>;
}

interface R2ObjectBody {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
}

interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
}

export interface Env {
  DB: D1Database;
  VAULT_BUCKET?: R2Bucket;
  APP_URL?: string;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_STORAGE_BUCKET?: string;
  PAYSTACK_MODE?: string;
  PAYSTACK_SECRET_KEY?: string;
  PAYSTACK_PUBLIC_KEY?: string;
  PAYSTACK_TEST_SECRET_KEY?: string;
  PAYSTACK_TEST_PUBLIC_KEY?: string;
  PAYSTACK_LIVE_SECRET_KEY?: string;
  PAYSTACK_LIVE_PUBLIC_KEY?: string;
  GEMINI_API_KEY?: string;
}

async function fetchFromFirebaseStorage(
  env: Env,
  candidatePaths: string[],
  directUrl?: string | null
): Promise<Response | null> {
  if (directUrl && directUrl.startsWith('https://firebasestorage.googleapis.com/')) {
    const directRes = await fetch(directUrl);
    if (directRes.ok && directRes.body) return directRes;
  }
  const bucket = String(env.FIREBASE_STORAGE_BUCKET || 'ageless-being-j4cnq.firebasestorage.app').trim();
  if (!bucket) return null;
  const seen = new Set<string>();
  for (const rawKey of candidatePaths) {
    const cleanKey = String(rawKey || '').replace(/^\/+/, '');
    if (!cleanKey || seen.has(cleanKey)) continue;
    seen.add(cleanKey);
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(cleanKey)}?alt=media`;
    const res = await fetch(url);
    if (res.ok && res.body) return res;
  }
  return null;
}

async function fetchFromR2OrFirebaseStorage(
  env: Env,
  candidatePaths: string[],
  directUrl?: string | null
): Promise<Response | null> {
  if (env.VAULT_BUCKET) {
    for (const rawKey of candidatePaths) {
      const cleanKey = String(rawKey || '').replace(/^\/+/, '');
      if (!cleanKey) continue;
      const obj = await env.VAULT_BUCKET.get(cleanKey);
      if (obj && obj.body) {
        const headers = new Headers();
        if (obj.httpMetadata?.contentType) {
          headers.set('Content-Type', obj.httpMetadata.contentType);
        }
        return new Response(obj.body, { headers });
      }
    }
  }
  return fetchFromFirebaseStorage(env, candidatePaths, directUrl);
}

interface EventContext {
  request: Request;
  env: Env;
  params: { path?: string | string[] };
}

const SUPPORTED_CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR', 'CAD', 'AUD', 'GHS', 'ZAR', 'KES', 'TZS', 'XOF'] as const;

const DEFAULT_CURRENCY_RATES: Record<string, number> = {
  NGN: 1,
  USD: 0.001,
  GBP: 0.0008,
  EUR: 0.00092,
  CAD: 0.00136,
  AUD: 0.00152,
  GHS: 0.0155,
  ZAR: 0.0185,
  KES: 0.13,
  TZS: 2.65,
  XOF: 0.61,
};

const NIGERIAN_BANKS = [
  'Access Bank',
  'Citibank Nigeria',
  'Ecobank Nigeria',
  'Fidelity Bank',
  'First Bank of Nigeria',
  'First City Monument Bank (FCMB)',
  'Globus Bank',
  'Guaranty Trust Bank (GTBank)',
  'Heritage Bank',
  'Keystone Bank',
  'Kuda Microfinance Bank',
  'Moniepoint Microfinance Bank',
  'OPay Digital Services',
  'PalmPay',
  'Parallex Bank',
  'Polaris Bank',
  'PremiumTrust Bank',
  'Providus Bank',
  'Stanbic IBTC Bank',
  'Standard Chartered Bank Nigeria',
  'Sterling Bank',
  'SunTrust Bank',
  'Titan Trust Bank',
  'Union Bank of Nigeria',
  'United Bank for Africa (UBA)',
  'Unity Bank',
  'VFD Microfinance Bank',
  'Wema Bank',
  'Zenith Bank',
];

const PUBLISHED_FILTER_SQL = `
  publication_status = 'published'
  AND COALESCE(is_archived, 0) = 0
  AND COALESCE(quality_status, 'Published') = 'Published'
`;

function publishedFilterAlias(alias: string): string {
  const p = alias ? `${alias}.` : '';
  return `
    ${p}publication_status = 'published'
    AND COALESCE(${p}is_archived, 0) = 0
    AND COALESCE(${p}quality_status, 'Published') = 'Published'
  `;
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeCurrency(code: string | undefined | null): string {
  const up = String(code || 'NGN').trim().toUpperCase();
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(up) ? up : 'NGN';
}

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function getPriceInCurrency(product: any, currency: string, customRates: Record<string, number>): number {
  if (product.is_free || Number(product.price_ngn) <= 0) return 0;
  const code = normalizeCurrency(currency);
  if (code === 'NGN') return Number(product.price_ngn);
  if (code === 'USD' && Number(product.price_usd) > 0) return Number(product.price_usd);
  if (code === 'GBP' && Number(product.price_gbp) > 0) return Number(product.price_gbp);
  const rate = customRates[code] ?? DEFAULT_CURRENCY_RATES[code] ?? 1;
  const converted = Number(product.price_ngn) * rate;
  if (code === 'TZS' || code === 'XOF') return Math.max(100, Math.round(converted));
  if (code === 'KES' || code === 'ZAR' || code === 'GHS') return Math.max(1, Math.round(converted * 10) / 10);
  return Math.max(1, Math.round(converted * 100) / 100);
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}

function makeCookieHeader(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

async function getSetting(env: Env, key: string, fallback = ''): Promise<string> {
  const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row ? row.value : fallback;
}

async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
    .bind(key, value)
    .run();
}

function isAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'authorized_admin';
}

function isSuperAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin';
}

async function resolveSessionUser(request: Request, env: Env, adminMode = false) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const auth = request.headers.get('Authorization');
  const bearer = auth && auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
  const adminHdr = request.headers.get('X-Admin-Token');
  const token = adminMode
    ? adminHdr || cookies['sv_admin_session'] || bearer || cookies['sv_session'] || null
    : bearer || cookies['sv_session'] || cookies['sv_admin_session'] || null;
  if (!token) return null;

  const row = await env.DB.prepare(`
    SELECT u.id, u.name, u.nickname, u.email, u.role, u.status, u.preferred_currency, u.email_verified, u.created_at,
           s.role as session_role, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `)
    .bind(hashToken(token))
    .first<any>();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hashToken(token)).run();
    return null;
  }
  if (row.status === 'suspended') return null;
  if (adminMode && !isAdminRole(row.role) && !isAdminRole(row.session_role)) return null;
  return {
    id: row.id,
    name: row.name,
    nickname: row.nickname || String(row.name || '').split(' ')[0],
    email: row.email,
    role: row.role,
    session_role: row.session_role,
    status: row.status,
    preferred_currency: normalizeCurrency(row.preferred_currency),
    email_verified: Boolean(row.email_verified),
    created_at: row.created_at,
  };
}

async function getPaystackConfig(env: Env) {
  const fallbackSec = env.PAYSTACK_SECRET_KEY?.trim() || '';
  const fallbackPub = env.PAYSTACK_PUBLIC_KEY?.trim() || '';
  const testSec = env.PAYSTACK_TEST_SECRET_KEY?.trim() || (fallbackSec.startsWith('sk_test_') ? fallbackSec : '');
  const testPub = env.PAYSTACK_TEST_PUBLIC_KEY?.trim() || (fallbackPub.startsWith('pk_test_') ? fallbackPub : '');
  const liveSec = env.PAYSTACK_LIVE_SECRET_KEY?.trim() || (fallbackSec.startsWith('sk_live_') ? fallbackSec : '');
  const livePub = env.PAYSTACK_LIVE_PUBLIC_KEY?.trim() || (fallbackPub.startsWith('pk_live_') ? fallbackPub : '');

  const envSuggestsLive =
    (env.PAYSTACK_MODE || '').trim().toLowerCase() === 'live' ||
    fallbackSec.startsWith('sk_live_') ||
    fallbackPub.startsWith('pk_live_');

  const hasLive = Boolean(liveSec && livePub);
  const hasTest = Boolean(testSec && testPub);

  const modeSettingRaw = await getSetting(env, 'paystack_mode', envSuggestsLive ? 'live' : 'test');
  const modeSetting = String(modeSettingRaw || '').toLowerCase() === 'live' ? 'live' : 'test';
  const liveConfirmed = (await getSetting(env, 'paystack_live_confirmed', envSuggestsLive ? '1' : '0')) === '1';

  let effectiveMode: 'test' | 'live' = 'test';
  if (hasLive && (!hasTest || envSuggestsLive || (modeSetting === 'live' && liveConfirmed))) {
    effectiveMode = 'live';
  }
  if (modeSetting === 'test' && hasTest && (env.PAYSTACK_MODE || '').trim().toLowerCase() !== 'live' && !fallbackSec.startsWith('sk_live_')) {
    effectiveMode = 'test';
  }

  const secretKey = effectiveMode === 'live' ? liveSec || fallbackSec : testSec || fallbackSec;
  const publicKey = effectiveMode === 'live' ? livePub || fallbackPub : testPub || fallbackPub;
  return {
    mode: effectiveMode,
    liveConfirmed: effectiveMode === 'live' || liveConfirmed,
    transfersEnabled: (await getSetting(env, 'paystack_transfers_enabled', '0')) === '1',
    businessMode: (await getSetting(env, 'paystack_transfers_enabled', '0')) === '1' ? 'registered_transfers' : 'starter_manual',
    secretKey,
    publicKey,
    configured: Boolean(secretKey && publicKey),
    testConfigured: hasTest,
    liveConfigured: hasLive,
  };
}

async function getPublicSettings(env: Env) {
  const paystackCfg = await getPaystackConfig(env);
  const commPct = Number(await getSetting(env, 'affiliate_commission_pct', '30')) || 30;
  return {
    brand_name: await getSetting(env, 'brand_name', 'SkillVault'),
    tagline: await getSetting(env, 'tagline', 'No Knowledge Is a Waste'),
    motto_heading: await getSetting(env, 'motto_heading', 'NO KNOWLEDGE IS A WASTE'),
    motto_subheading: await getSetting(
      env,
      'motto_subheading',
      'Learn Something. Build Something. Become Something.'
    ),
    default_currency: normalizeCurrency(await getSetting(env, 'default_currency', 'NGN')),
    supported_currencies: [...SUPPORTED_CURRENCIES],
    currency_rates: parseJsonSafe(await getSetting(env, 'currency_rates', '{}'), DEFAULT_CURRENCY_RATES),
    hero_headline: await getSetting(env, 'hero_headline', 'Practical knowledge. Built for real life.'),
    hero_subheadline: await getSetting(
      env,
      'hero_subheadline',
      'SkillVault curates deeply researched, structured PDF guides & digital books across income generation, AI engineering, business strategy, personal finance, and global career growth.'
    ),
    affiliate_commission_pct: commPct,
    platform_share_pct: Number((100 - commPct).toFixed(2)),
    paystack_enabled: paystackCfg.configured,
    paystack_public_key: paystackCfg.publicKey,
    paystack_mode: paystackCfg.mode,
  };
}

function getSigningSecret(env: Env): string {
  return env.SESSION_SECRET?.trim() || hashToken(env.ADMIN_PASSCODE?.trim() || 'skillvault-cf-runtime-key');
}

function createSignedDownloadToken(env: Env, userId: number, productId: number, slug: string, ttlSeconds = 300) {
  const ttl = Math.max(60, Math.min(900, ttlSeconds));
  const expiresAtUnix = Math.floor(Date.now() / 1000) + ttl;
  const sig = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(`${userId}:${productId}:${slug}:${expiresAtUnix}`)
    .digest('hex');
  return { expiresAtUnix, expiresAtIso: new Date(expiresAtUnix * 1000).toISOString(), signature: sig };
}

function verifySignedDownloadToken(
  env: Env,
  userId: number,
  productId: number,
  slug: string,
  expiresAtUnix: number,
  sig: string
): boolean {
  if (!Number.isFinite(expiresAtUnix) || Math.floor(Date.now() / 1000) > expiresAtUnix) return false;
  if (!/^[a-f0-9]{64}$/i.test(sig)) return false;
  const expected = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(`${userId}:${productId}:${slug}:${expiresAtUnix}`)
    .digest('hex');
  const a = Buffer.from(sig.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function hasActiveSubscription(env: Env, userId: number) {
  const row = await env.DB.prepare(`
    SELECT us.*, sp.slug as plan_slug, sp.name as plan_name, sp.interval as plan_interval
    FROM user_subscriptions us
    JOIN subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = ? AND us.status IN ('active', 'non_renewing') AND datetime(us.current_period_end) > datetime('now')
    ORDER BY datetime(us.current_period_end) DESC
    LIMIT 1
  `)
    .bind(userId)
    .first<any>();
  return { active: Boolean(row), subscription: row || null };
}

async function getAffiliateLedgerSummaryD1(env: Env, affiliateId: number) {
  const commRows = await env.DB.prepare(`
    SELECT status, COALESCE(SUM(commission_amount_ngn), 0) as total, COUNT(*) as cnt
    FROM affiliate_commissions
    WHERE affiliate_id = ?
    GROUP BY status
  `)
    .bind(affiliateId)
    .all<{ status: string; total: number; cnt: number }>();

  let pendingNgn = 0;
  let approvedOrPaid = 0;
  let reversedNgn = 0;
  let refundedOrdersCount = 0;

  for (const r of commRows.results || []) {
    if (r.status === 'pending') pendingNgn += Number(r.total);
    else if (r.status === 'approved' || r.status === 'paid') approvedOrPaid += Number(r.total);
    else if (r.status === 'reversed' || r.status === 'rejected') {
      reversedNgn += Number(r.total);
      if (r.status === 'reversed') refundedOrdersCount += Number(r.cnt);
    }
  }

  const payoutRows = await env.DB.prepare(`
    SELECT status, COALESCE(SUM(amount_ngn), 0) as total
    FROM payout_requests
    WHERE affiliate_id = ?
    GROUP BY status
  `)
    .bind(affiliateId)
    .all<{ status: string; total: number }>();

  let withdrawalRequestedNgn = 0;
  let paidNgn = 0;
  for (const p of payoutRows.results || []) {
    if (p.status === 'pending' || p.status === 'approved') withdrawalRequestedNgn += Number(p.total);
    else if (p.status === 'paid') paidNgn += Number(p.total);
  }

  const availableNgn = Math.max(0, round2(approvedOrPaid - withdrawalRequestedNgn - paidNgn));
  return {
    totalEarnedNgn: round2(approvedOrPaid + pendingNgn),
    pendingNgn: round2(pendingNgn),
    availableNgn,
    withdrawalRequestedNgn: round2(withdrawalRequestedNgn),
    paidNgn: round2(paidNgn),
    reversedNgn: round2(reversedNgn),
    refundedOrdersCount,
  };
}

async function finalizeOrderD1(
  env: Env,
  orderId: number,
  subMeta?: { paystackCustomerCode?: string; paystackSubscriptionCode?: string }
) {
  const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<any>();
  if (!order) return null;

  if (order.payment_status !== 'completed') {
    await env.DB.prepare(
      "UPDATE orders SET payment_status = 'completed', verified_at = COALESCE(verified_at, datetime('now')) WHERE id = ?"
    )
      .bind(orderId)
      .run();

    if (order.discount_code) {
      await env.DB.prepare('UPDATE discounts SET uses_count = uses_count + 1 WHERE UPPER(code) = UPPER(?)')
        .bind(order.discount_code)
        .run();
    }
  }

  if (order.subscription_plan_id) {
    const plan = await env.DB.prepare('SELECT * FROM subscription_plans WHERE id = ?').bind(order.subscription_plan_id).first<any>();
    const days = plan?.interval === 'annual' ? 365 : 30;
    const endIso = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(`
      INSERT INTO user_subscriptions (
        user_id, plan_id, paystack_subscription_code, paystack_customer_code,
        payment_reference, status, current_period_start, current_period_end, auto_renew
      ) VALUES (?, ?, ?, ?, ?, 'active', datetime('now'), ?, 1)
      ON CONFLICT(payment_reference) DO UPDATE SET
        status = 'active',
        paystack_subscription_code = COALESCE(NULLIF(excluded.paystack_subscription_code, ''), user_subscriptions.paystack_subscription_code),
        paystack_customer_code = COALESCE(NULLIF(excluded.paystack_customer_code, ''), user_subscriptions.paystack_customer_code),
        current_period_end = excluded.current_period_end,
        updated_at = datetime('now')
    `)
      .bind(
        order.user_id,
        order.subscription_plan_id,
        subMeta?.paystackSubscriptionCode || '',
        subMeta?.paystackCustomerCode || '',
        order.payment_reference,
        endIso
      )
      .run();
  } else {
    await env.DB.prepare(
      'INSERT INTO library_access (user_id, product_id, order_id) VALUES (?, ?, ?) ON CONFLICT(user_id, product_id) DO NOTHING'
    )
      .bind(order.user_id, order.product_id, order.id)
      .run();
  }

  let commAmt = 0;
  let commPct = 0;
  if (order.affiliate_id && Number(order.base_amount_ngn) > 0) {
    const aff = await env.DB.prepare("SELECT * FROM affiliates WHERE id = ? AND status = 'active'")
      .bind(order.affiliate_id)
      .first<any>();
    if (aff && aff.user_id !== order.user_id) {
      const existingComm = await env.DB.prepare('SELECT id, commission_amount_ngn, commission_pct FROM affiliate_commissions WHERE order_id = ?')
        .bind(order.id)
        .first<any>();
      if (!existingComm) {
        const globalPct = Number(await getSetting(env, 'affiliate_commission_pct', '30')) || 30;
        commPct =
          aff.custom_commission_pct !== null && aff.custom_commission_pct !== undefined
            ? Number(aff.custom_commission_pct)
            : globalPct;
        commAmt = round2((Number(order.base_amount_ngn) * commPct) / 100);
        await env.DB.prepare(`
          INSERT INTO affiliate_commissions (affiliate_id, order_id, buyer_user_id, order_amount_ngn, commission_pct, commission_amount_ngn, status)
          VALUES (?, ?, ?, ?, ?, ?, 'approved')
        `)
          .bind(aff.id, order.id, order.user_id, Number(order.base_amount_ngn), commPct, commAmt)
          .run();
      } else {
        commAmt = Number(existingComm.commission_amount_ngn || 0);
        commPct = Number(existingComm.commission_pct || 0);
      }
    }
  }

  const gross = round2(Number(order.base_amount_ngn || 0));
  const txRef = `SALE-ORD-${order.id}`;
  const hasLedger = await env.DB.prepare('SELECT id FROM ledger_entries WHERE tx_ref = ? LIMIT 1').bind(txRef).first();
  if (gross > 0 && !hasLedger) {
    const platformShare = round2(gross - commAmt);
    const batchStmts = [
      env.DB.prepare(
        "INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, order_id, description) VALUES (?, 'PLATFORM_GROSS', 'debit', ?, ?, ?)"
      ).bind(txRef, gross, order.id, `Verified customer payment for order #${order.id}`),
      env.DB.prepare(
        "INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, order_id, description) VALUES (?, 'PLATFORM_REVENUE_70', 'credit', ?, ?, ?)"
      ).bind(txRef, platformShare, order.id, `Platform revenue share (${round2(100 - commPct)}%)`),
    ];
    if (commAmt > 0 && order.affiliate_id) {
      batchStmts.push(
        env.DB.prepare(
          "INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, affiliate_id, order_id, description) VALUES (?, 'AFFILIATE_AVAILABLE', 'credit', ?, ?, ?, ?)"
        ).bind(txRef, commAmt, order.affiliate_id, order.id, `Affiliate commission (${commPct}%) credited`)
      );
    }
    await env.DB.batch(batchStmts);
  }

  return await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first();
}

function serializeProduct(row: any, summaryOnly = false) {
  const hasPdf = Boolean(row.pdf_verified);
  const hasDigitalBlob =
    row.has_digital_blob !== undefined
      ? Boolean(row.has_digital_blob)
      : Boolean(
          (row.digital_content_json && String(row.digital_content_json).length > 10) ||
            (row.digital_filename && String(row.digital_filename).length > 0)
        );
  const hasDigital = Boolean(Number(row.digital_reading_enabled ?? 1) === 1 && hasDigitalBlob);
  const format = (row.product_format || 'both') as 'pdf_guide' | 'digital_book' | 'both';
  const hasFile = format === 'pdf_guide' ? hasPdf : format === 'digital_book' ? hasDigital : hasPdf && hasDigital;

  return {
    id: row.id,
    guide_number: row.guide_number,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle || '',
    tagline: row.tagline || row.subtitle || '',
    author: row.author || 'SkillVault Editorial Team',
    category_slug: row.category_slug,
    category_name: row.category_name,
    subcategory: row.subcategory || 'General',
    subcollection: row.subcollection || 'classic',
    description: row.description || '',
    what_you_learn: parseJsonSafe<string[]>(row.what_you_learn, []),
    who_is_it_for: parseJsonSafe<string[]>(row.who_is_it_for, []),
    chapters_outline: parseJsonSafe<Array<{ title?: string; summary?: string; keyTakeaways?: string[] }>>(
      row.chapters_outline,
      []
    ),
    sample_preview_text: summaryOnly ? '' : row.sample_preview_text || '',
    price_ngn: Number(row.price_ngn || 0),
    price_usd: Number(row.price_usd || 0),
    price_gbp: Number(row.price_gbp || 0),
    currency: row.currency || 'NGN',
    cover_image: row.cover_image,
    cover_template: row.cover_template || 'editorial_folio',
    cover_palette: row.cover_palette || 'emerald',
    pdf_filename: row.pdf_filename || '',
    pdf_size_bytes: Number(row.pdf_size_bytes || 0),
    pdf_page_count: Number(row.pdf_page_count || 0),
    pdf_verified: hasPdf,
    has_pdf: hasPdf,
    has_digital: hasDigital,
    has_file: hasFile,
    product_format: format,
    digital_filename: row.digital_filename || '',
    digital_reading_enabled: Boolean(row.digital_reading_enabled ?? 1),
    word_count: Number(row.word_count || 0),
    publication_status: row.publication_status,
    generation_status: row.generation_status,
    upload_status: row.upload_status,
    download_verified_at: row.download_verified_at || null,
    is_featured: Boolean(row.is_featured),
    is_free: Boolean(row.is_free),
    disclaimer: summaryOnly ? '' : row.disclaimer || '',
    references_list: summaryOnly ? [] : parseJsonSafe<any[]>(row.references_json, []),
    quality_status: row.quality_status || 'Published',
    rating_avg: row.rating_avg ? Number(Number(row.rating_avg).toFixed(1)) : 0,
    rating_count: Number(row.rating_count || 0),
    content_rights_status: row.content_rights_status || 'owned',
    publication_year: row.publication_year ? Number(row.publication_year) : null,
    edition: row.edition || '1st Edition',
    course_tags: parseJsonSafe<string[]>(row.course_tags, []),
    is_archived: Boolean(row.is_archived),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function validateNigerianBank(params: { country: string; bankName: string; accountNumber: string; accountName: string }) {
  const country = params.country.trim() || 'Nigeria';
  const bankName = params.bankName.trim();
  const acct = params.accountNumber.trim().replace(/\s+/g, '');
  const acctName = params.accountName.trim();
  if (bankName.length < 2) return { ok: false, error: 'Select or enter a valid bank name.' };
  if (acctName.length < 3) return { ok: false, error: 'Enter the account holder full name.' };
  if (country.toLowerCase() === 'nigeria') {
    if (!/^\d{10}$/.test(acct)) {
      return { ok: false, error: 'Nigerian bank payout accounts require an exact 10-digit NUBAN account number.' };
    }
  } else if (acct.length < 6) {
    return { ok: false, error: 'Enter a valid account number or IBAN (min 6 characters).' };
  }
  return { ok: true, bankName, accountNumber: acct, accountName: acctName, country };
}

export async function onRequest(context: EventContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  try {
    // =========================================================================
    // HEALTH & BOOTSTRAP
    // =========================================================================
    if (path === '/api/health' && method === 'GET') {
      const counts = await env.DB.prepare(
        `SELECT COUNT(*) as total, SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published FROM products`
      ).first<{ total: number; published: number }>();
      return json({
        status: 'ok',
        runtime: 'cloudflare-pages-functions',
        productsTotal: Number(counts?.total || 0),
        productsPublished: Number(counts?.published || 0),
      });
    }

    if (path === '/api/bootstrap' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      const categoriesRes = await env.DB.prepare(`
        SELECT c.*, COUNT(p.id) as product_count
        FROM categories c
        LEFT JOIN products p ON p.category_slug = c.slug AND ${publishedFilterAlias('p')}
        GROUP BY c.id
        ORDER BY c.sort_order ASC
      `).all<any>();

      const subcatRes = await env.DB.prepare(`
        SELECT category_slug, subcategory, COUNT(*) as count
        FROM products p
        WHERE ${publishedFilterAlias('p')}
        GROUP BY category_slug, subcategory
        ORDER BY count DESC, subcategory ASC
      `).all<{ category_slug: string; subcategory: string; count: number }>();

      const subcatMap = new Map<string, Array<{ name: string; count: number }>>();
      for (const r of subcatRes.results || []) {
        if (!r.subcategory) continue;
        const arr = subcatMap.get(r.category_slug) || [];
        arr.push({ name: r.subcategory, count: Number(r.count) });
        subcatMap.set(r.category_slug, arr);
      }

      const categories = (categoriesRes.results || []).map((c: any) => ({
        ...c,
        product_count: Number(c.product_count || 0),
        subcategories: subcatMap.get(c.slug) || [],
      }));

      const featuredRows = await env.DB.prepare(`
        SELECT p.*,
               (length(COALESCE(p.digital_content_json, '')) > 10 OR length(COALESCE(p.digital_filename, '')) > 0) as has_digital_blob,
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        WHERE ${publishedFilterAlias('p')}
        ORDER BY p.is_featured DESC, p.guide_number ASC, p.id DESC
        LIMIT 24
      `).all<any>();
      const featuredProducts = (featuredRows.results || []).map((r) => serializeProduct(r, true));

      const counts = await env.DB.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') IN ('pdf_guide','both') AND pdf_verified = 1 THEN 1 ELSE 0 END) as pdf_guides,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') IN ('digital_book','both') AND digital_reading_enabled = 1 THEN 1 ELSE 0 END) as digital_books,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'pdf_guide' THEN 1 ELSE 0 END) as pdf_only,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'digital_book' THEN 1 ELSE 0 END) as digital_only,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'both' THEN 1 ELSE 0 END) as both_formats,
          SUM(CASE WHEN quality_status != 'Published' OR publication_status != 'published' THEN 1 ELSE 0 END) as awaiting_review,
          SUM(CASE WHEN quality_status = 'Missing File' THEN 1 ELSE 0 END) as missing_files
        FROM products
      `).first<any>();

      let ownedProductIds: number[] = [];
      let savedProductIds: number[] = [];
      if (user) {
        const owned = await env.DB.prepare('SELECT product_id FROM library_access WHERE user_id = ?')
          .bind(user.id)
          .all<{ product_id: number }>();
        ownedProductIds = (owned.results || []).map((r) => r.product_id);
        const saved = await env.DB.prepare('SELECT product_id FROM saved_products WHERE user_id = ?')
          .bind(user.id)
          .all<{ product_id: number }>();
        savedProductIds = (saved.results || []).map((r) => r.product_id);
      }

      const cookies = parseCookies(request.headers.get('Cookie'));
      const activeReferralCode = cookies['sv_ref'] || null;
      const adminHash = await getSetting(env, 'admin_passcode_hash', '');
      const adminConfigured = Boolean(env.ADMIN_PASSCODE?.trim() || adminHash);

      return json({
        categories,
        products: featuredProducts,
        featuredProducts,
        catalogCounts: {
          total: Number(counts?.total || 0),
          published: Number(counts?.published || 0),
          pdfGuides: Number(counts?.pdf_guides || 0),
          digitalBooks: Number(counts?.digital_books || 0),
          pdfOnlyCount: Number(counts?.pdf_only || 0),
          digitalOnlyCount: Number(counts?.digital_only || 0),
          bothFormatsCount: Number(counts?.both_formats || 0),
          awaitingReview: Number(counts?.awaiting_review || 0),
          missingFilesCount: Number(counts?.missing_files || 0),
          plannedLibraryTarget: 805,
        },
        publicSettings: await getPublicSettings(env),
        user,
        ownedProductIds,
        savedProductIds,
        activeReferralCode,
        adminConfigured,
      });
    }

    // Cover image from Cloudflare R2 or Firebase Storage
    if (path.startsWith('/api/covers/') && method === 'GET') {
      const name = path.slice('/api/covers/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
      const fbRes = await fetchFromR2OrFirebaseStorage(env, [
        `BOOK_COVERS/${name}`,
        `SKILLVAULT/BOOK_COVERS/${name}`,
        `vault/covers/${name}`,
        `skillvault/covers/${name}`,
        `covers/${name}`,
      ]);
      if (!fbRes) return new Response('Not found', { status: 404 });
      return new Response(fbRes.body, {
        headers: {
          'Content-Type': fbRes.headers.get('content-type') || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    // =========================================================================
    // CATALOG, SEARCH, SAMPLE & DETAIL
    // =========================================================================
    if (path === '/api/products' && method === 'GET') {
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') || 24)));
      const offset = (page - 1) * limit;
      const category = (url.searchParams.get('category') || '').trim();
      const subcategory = (url.searchParams.get('subcategory') || '').trim();
      const format = (url.searchParams.get('format') || 'all').trim();
      const sort = (url.searchParams.get('sort') || 'featured').trim();
      const featured = url.searchParams.get('featured') === '1';
      const freeOnly = url.searchParams.get('freeOnly') === '1';
      const courseId = url.searchParams.get('courseId') ? Number(url.searchParams.get('courseId')) : null;
      const academicLevel = (url.searchParams.get('academicLevel') || '').trim();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();

      let where = ` WHERE ${publishedFilterAlias('p')} `;
      const binds: any[] = [];
      if (category && category !== 'all') {
        where += ' AND p.category_slug = ? ';
        binds.push(category);
      }
      if (subcategory && subcategory !== 'all') {
        where += ' AND p.subcategory = ? ';
        binds.push(subcategory);
      }
      if (format === 'pdf_guide') {
        where += ` AND COALESCE(p.product_format, 'both') IN ('pdf_guide', 'both') AND p.pdf_verified = 1 `;
      } else if (format === 'digital_book') {
        where += ` AND COALESCE(p.product_format, 'both') IN ('digital_book', 'both') AND p.digital_reading_enabled = 1 `;
      } else if (format === 'pdf_only') {
        where += ` AND COALESCE(p.product_format, 'both') = 'pdf_guide' `;
      } else if (format === 'digital_only') {
        where += ` AND COALESCE(p.product_format, 'both') = 'digital_book' `;
      } else if (format === 'both') {
        where += ` AND COALESCE(p.product_format, 'both') = 'both' `;
      }
      if (featured) where += ' AND p.is_featured = 1 ';
      if (freeOnly) where += ' AND (p.is_free = 1 OR p.price_ngn = 0) ';
      if (courseId && Number.isInteger(courseId)) {
        where += ' AND EXISTS (SELECT 1 FROM course_recommendations cr WHERE cr.product_id = p.id AND cr.course_id = ?) ';
        binds.push(courseId);
      }
      if (academicLevel && academicLevel !== 'all') {
        where +=
          ' AND EXISTS (SELECT 1 FROM course_recommendations cr JOIN courses c ON c.id = cr.course_id WHERE cr.product_id = p.id AND c.academic_level = ?) ';
        binds.push(academicLevel);
      }
      if (search) {
        where += ` AND (
          LOWER(p.title) LIKE ? OR LOWER(p.subtitle) LIKE ? OR LOWER(p.description) LIKE ?
          OR LOWER(p.category_name) LIKE ? OR LOWER(p.subcategory) LIKE ? OR LOWER(p.author) LIKE ?
          OR LOWER(COALESCE(p.course_tags, '')) LIKE ?
          OR EXISTS (SELECT 1 FROM documents d WHERE d.product_id = p.id AND (LOWER(d.doc_uid) LIKE ? OR LOWER(d.original_filename) LIKE ?))
        ) `;
        const like = `%${search}%`;
        binds.push(like, like, like, like, like, like, like, like, like);
      }

      let orderClause = ' ORDER BY p.is_featured DESC, p.guide_number ASC, p.id DESC ';
      if (sort === 'newest') orderClause = ' ORDER BY p.guide_number DESC, p.id DESC ';
      else if (sort === 'price_asc') orderClause = ' ORDER BY p.is_free DESC, p.price_ngn ASC, p.guide_number ASC ';
      else if (sort === 'price_desc') orderClause = ' ORDER BY p.price_ngn DESC, p.guide_number ASC ';
      else if (sort === 'words_desc') orderClause = ' ORDER BY p.word_count DESC, p.guide_number ASC ';
      else if (sort === 'title') orderClause = ' ORDER BY LOWER(p.title) ASC ';

      const countRow = await env.DB.prepare(`SELECT COUNT(*) as total FROM products p ${where}`)
        .bind(...binds)
        .first<{ total: number }>();
      const total = Number(countRow?.total || 0);
      const rows = await env.DB.prepare(`
        SELECT p.*,
               (length(COALESCE(p.digital_content_json, '')) > 10 OR length(COALESCE(p.digital_filename, '')) > 0) as has_digital_blob,
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        ${where}
        ${orderClause}
        LIMIT ? OFFSET ?
      `)
        .bind(...binds, limit, offset)
        .all<any>();

      const items = (rows.results || []).map((r) => serializeProduct(r, true));
      return json({
        products: items,
        items,
        total,
        page,
        pageSize: limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    if (path.startsWith('/api/products/') && path.endsWith('/sample') && method === 'GET') {
      const slug = decodeURIComponent(path.slice('/api/products/'.length, -'/sample'.length));
      const row = await env.DB.prepare(`SELECT * FROM products WHERE slug = ? AND ${PUBLISHED_FILTER_SQL}`)
        .bind(slug)
        .first<any>();
      if (!row) return json({ error: 'Book sample not found.' }, 404);
      const serialized = serializeProduct(row);
      const ch1 = serialized.chapters_outline[0];
      const sampleLines = String(serialized.sample_preview_text || '')
        .split(/\n{2,}/)
        .map((s) => s.trim())
        .filter(Boolean);

      return json({
        product: serialized,
        freeSample: {
          hook: serialized.tagline || serialized.subtitle || serialized.title,
          introParagraphs: sampleLines.slice(0, 2).length > 0 ? sampleLines.slice(0, 2) : [serialized.description],
          firstChapterHeading: ch1 ? `Chapter 1: ${ch1.title}` : 'Opening Chapter Preview',
          firstChapterExcerpt: ch1
            ? [ch1.summary, ...(ch1.keyTakeaways || []).slice(0, 3)].filter(Boolean)
            : sampleLines.slice(2),
          keyInsight:
            serialized.what_you_learn[0] || ch1?.keyTakeaways?.[0] || 'Actionable implementation guide ready for immediate use.',
          pageNote: `Free Page-1 Preview · Complete edition includes ${
            serialized.pdf_page_count > 0
              ? `${serialized.pdf_page_count} PDF pages`
              : `${serialized.word_count.toLocaleString()} words`
          } and instant library access.`,
        },
      });
    }

    if (path.startsWith('/api/products/') && method === 'GET') {
      const slug = decodeURIComponent(path.slice('/api/products/'.length));
      const row = await env.DB.prepare(`
        SELECT p.*,
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        WHERE p.slug = ? AND ${publishedFilterAlias('p')}
      `)
        .bind(slug)
        .first<any>();
      if (!row) return json({ error: 'Guide not found.' }, 404);

      const reviewsRes = await env.DB.prepare(`
        SELECT r.id, r.product_id, r.user_id, u.name as user_name, r.rating, r.comment, r.verified_purchase, r.created_at
        FROM reviews r
        JOIN users u ON u.id = r.user_id
        WHERE r.product_id = ?
        ORDER BY r.created_at DESC
      `)
        .bind(row.id)
        .all<any>();
      const reviews = (reviewsRes.results || []).map((r) => ({ ...r, verified_purchase: Boolean(r.verified_purchase) }));

      const user = await resolveSessionUser(request, env, false);
      let hasAccess = Boolean(row.is_free || Number(row.price_ngn) <= 0);
      let isSaved = false;
      if (user) {
        if (isAdminRole(user.role)) {
          hasAccess = true;
        } else {
          const owned = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
            .bind(user.id, row.id)
            .first();
          const sub = await hasActiveSubscription(env, user.id);
          if (owned || sub.active) hasAccess = true;
        }
        const savedRow = await env.DB.prepare('SELECT id FROM saved_products WHERE user_id = ? AND product_id = ?')
          .bind(user.id, row.id)
          .first();
        isSaved = Boolean(savedRow);
      }

      const docMeta = await env.DB.prepare(
        'SELECT doc_uid, folder_shelf, original_filename, sha256, file_size_bytes, page_count, academic_level, course_subject FROM documents WHERE product_id = ?'
      )
        .bind(row.id)
        .first();

      const matchedCoursesRes = await env.DB.prepare(`
        SELECT c.id, c.code, c.title, c.academic_level, c.semester, cr.match_type, cr.is_official_verified, u.short_name as university_short
        FROM course_recommendations cr
        JOIN courses c ON c.id = cr.course_id
        LEFT JOIN universities u ON u.id = c.university_id
        WHERE cr.product_id = ?
        LIMIT 8
      `)
        .bind(row.id)
        .all<any>();

      return json({
        product: serializeProduct(row),
        reviews,
        hasAccess,
        isSaved,
        documentMeta: docMeta || null,
        matchedCourses: matchedCoursesRes.results || [],
      });
    }

    // =========================================================================
    // AUTHENTICATION & USER PREFERENCES
    // =========================================================================
    if (path === '/api/auth/login' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const user = await env.DB.prepare('SELECT * FROM users WHERE LOWER(email) = ?').bind(email).first<any>();
      if (!user || !verifyPassword(password, user.password_hash)) {
        return json({ error: 'Invalid email or password.' }, 401);
      }
      if (user.status === 'suspended') {
        return json({ error: 'This account is suspended. Contact SkillVault support.' }, 403);
      }
      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
      await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, ?, ?)')
        .bind(hashToken(rawToken), user.id, user.role || 'customer', expiresAt)
        .run();
      return json(
        {
          token: rawToken,
          user: {
            id: user.id,
            name: user.name,
            nickname: user.nickname || String(user.name).split(' ')[0],
            email: user.email,
            role: user.role,
            status: user.status,
            preferred_currency: normalizeCurrency(user.preferred_currency),
            email_verified: Boolean(user.email_verified),
            created_at: user.created_at,
          },
        },
        200,
        { 'Set-Cookie': makeCookieHeader('sv_session', rawToken, 7 * 86400) }
      );
    }

    if (path === '/api/auth/register' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const name = String(body.name || '').trim();
      const nickname = String(body.nickname || name.split(' ')[0]).trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const preferredCurrency = normalizeCurrency(body.preferredCurrency || 'NGN');
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
        return json({ error: 'Enter name, valid email, and 8+ character password.' }, 400);
      }
      const exists = await env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = ?').bind(email).first();
      if (exists) return json({ error: 'An account with that email already exists.' }, 409);

      const ins = await env.DB.prepare(
        "INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified) VALUES (?, ?, ?, ?, 'customer', 'active', ?, 1)"
      )
        .bind(name, nickname || name.split(' ')[0], email, hashPassword(password), preferredCurrency)
        .run();
      const userId = Number(ins.meta.last_row_id);
      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
      await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, 'customer', ?)")
        .bind(hashToken(rawToken), userId, expiresAt)
        .run();
      const user = await env.DB.prepare(
        'SELECT id, name, nickname, email, role, status, preferred_currency, email_verified, created_at FROM users WHERE id = ?'
      )
        .bind(userId)
        .first<any>();
      return json(
        { token: rawToken, user: { ...user, email_verified: Boolean(user?.email_verified) } },
        201,
        { 'Set-Cookie': makeCookieHeader('sv_session', rawToken, 7 * 86400) }
      );
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      const cookies = parseCookies(request.headers.get('Cookie'));
      const auth = request.headers.get('Authorization');
      const token = (auth && auth.startsWith('Bearer ') ? auth.slice(7).trim() : null) || cookies['sv_session'];
      if (token) {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hashToken(token)).run();
      }
      return json({ ok: true }, 200, { 'Set-Cookie': makeCookieHeader('sv_session', '', 0) });
    }

    if (path === '/api/auth/me' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ user: null }, 401);
      return json({ user });
    }

    if (path === '/api/auth/profile' && method === 'PATCH') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const name = String(body.name || user.name).trim();
      const preferredCurrency = normalizeCurrency(body.preferredCurrency || user.preferred_currency);
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');

      if (name.length < 2) return json({ error: 'Name must be at least 2 characters.' }, 400);

      if (newPassword) {
        if (newPassword.length < 8) return json({ error: 'New password must be at least 8 characters.' }, 400);
        const fullUser = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>();
        if (!fullUser || !verifyPassword(currentPassword, fullUser.password_hash)) {
          return json({ error: 'Current password is incorrect.' }, 400);
        }
        await env.DB.prepare(
          "UPDATE users SET name = ?, preferred_currency = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?"
        )
          .bind(name, preferredCurrency, hashPassword(newPassword), user.id)
          .run();
      } else {
        await env.DB.prepare("UPDATE users SET name = ?, preferred_currency = ?, updated_at = datetime('now') WHERE id = ?")
          .bind(name, preferredCurrency, user.id)
          .run();
      }
      const updated = await env.DB.prepare(
        'SELECT id, name, nickname, email, role, status, preferred_currency, email_verified, created_at FROM users WHERE id = ?'
      )
        .bind(user.id)
        .first<any>();
      return json({ user: { ...updated, email_verified: Boolean(updated?.email_verified) } });
    }

    if (path === '/api/auth/forgot-password' && method === 'POST') {
      return json({
        ok: true,
        message: 'If an account matches this email, contact SkillVault Admin Support for a verified reset code.',
      });
    }

    if (path === '/api/auth/reset-password' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const email = String(body.email || '').trim().toLowerCase();
      const resetCode = String(body.resetCode || '').trim().toUpperCase();
      const newPassword = String(body.newPassword || '');
      if (!email || !resetCode || newPassword.length < 8) {
        return json({ error: 'Valid email, reset code, and 8+ character password required.' }, 400);
      }
      const row = await env.DB.prepare('SELECT id, reset_token_hash, reset_token_expires_at FROM users WHERE LOWER(email) = ?')
        .bind(email)
        .first<any>();
      if (
        !row ||
        !row.reset_token_hash ||
        row.reset_token_hash !== hashToken(resetCode) ||
        new Date(row.reset_token_expires_at || 0).getTime() < Date.now()
      ) {
        return json({ error: 'Invalid or expired reset code.' }, 400);
      }
      await env.DB.prepare(
        "UPDATE users SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = datetime('now') WHERE id = ?"
      )
        .bind(hashPassword(newPassword), row.id)
        .run();
      return json({ ok: true, message: 'Password updated successfully.' });
    }

    if (path === '/api/user/preferences' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const preferredCurrency = normalizeCurrency(body.preferred_currency || user.preferred_currency);
      await env.DB.prepare("UPDATE users SET preferred_currency = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(preferredCurrency, user.id)
        .run();
      return json({ ok: true, preferred_currency: preferredCurrency });
    }

    if (path === '/api/user/reader-prefs' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const theme = ['light', 'sepia', 'dark'].includes(body.theme) ? body.theme : 'light';
      const fontSize = Math.max(14, Math.min(26, Number(body.fontSize || 18)));
      const lineHeight = Math.max(1.3, Math.min(2.2, Number(body.lineHeight || 1.75)));
      const prefs = { theme, font_size: fontSize, line_height: lineHeight };
      await env.DB.prepare("UPDATE users SET reader_prefs_json = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(JSON.stringify(prefs), user.id)
        .run();
      return json({ ok: true, preferences: prefs });
    }

    // =========================================================================
    // USER LIBRARY, SAVED GUIDES, FREE CLAIMS & DIGITAL READER
    // =========================================================================
    if (path === '/api/library' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);

      const ownedRes = await env.DB.prepare(`
        SELECT la.id as access_id, la.product_id, la.order_id, la.granted_at, la.download_count, la.last_downloaded_at, la.is_saved, la.reading_progress_pct,
               p.*
        FROM library_access la
        JOIN products p ON p.id = la.product_id
        WHERE la.user_id = ?
        ORDER BY la.granted_at DESC
      `)
        .bind(user.id)
        .all<any>();
      const items = (ownedRes.results || []).map((row) => ({
        access_id: row.access_id,
        product_id: row.product_id,
        order_id: row.order_id,
        granted_at: row.granted_at,
        download_count: row.download_count,
        last_downloaded_at: row.last_downloaded_at,
        is_saved: Boolean(row.is_saved),
        reading_progress_pct: row.reading_progress_pct,
        product: serializeProduct(row, true),
      }));

      const savedRes = await env.DB.prepare(`
        SELECT p.*
        FROM saved_products sp
        JOIN products p ON p.id = sp.product_id
        WHERE sp.user_id = ? AND ${publishedFilterAlias('p')}
        ORDER BY sp.created_at DESC
      `)
        .bind(user.id)
        .all<any>();
      const savedProducts = (savedRes.results || []).map((r) => serializeProduct(r, true));

      const ordersRes = await env.DB.prepare(`
        SELECT o.*,
               CASE WHEN o.subscription_plan_id IS NOT NULL
                 THEN COALESCE(sp.name, 'All-Access Subscription')
                 ELSE COALESCE(p.title, 'SkillVault Guide')
               END as product_title,
               CASE WHEN o.subscription_plan_id IS NOT NULL THEN NULL ELSE p.slug END as product_slug
        FROM orders o
        LEFT JOIN products p ON p.id = o.product_id
        LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
        WHERE o.user_id = ?
        ORDER BY o.created_at DESC
      `)
        .bind(user.id)
        .all<any>();

      const recentRes = await env.DB.prepare(`
        SELECT rh.last_action, rh.viewed_at, p.*
        FROM reading_history rh
        JOIN products p ON p.id = rh.product_id
        WHERE rh.user_id = ? AND ${publishedFilterAlias('p')}
        ORDER BY rh.viewed_at DESC
        LIMIT 12
      `)
        .bind(user.id)
        .all<any>();
      const recentlyViewed = (recentRes.results || []).map((r) => ({
        last_action: r.last_action,
        viewed_at: r.viewed_at,
        product: serializeProduct(r, true),
      }));

      return json({
        items,
        savedProducts,
        orders: ordersRes.results || [],
        recentlyViewed,
      });
    }

    if (path.startsWith('/api/library/') && path.endsWith('/save') && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const productId = Number(path.slice('/api/library/'.length, -'/save'.length));
      if (!Number.isInteger(productId) || productId <= 0) return json({ error: 'Invalid product ID.' }, 400);
      const exists = await env.DB.prepare('SELECT id FROM saved_products WHERE user_id = ? AND product_id = ?')
        .bind(user.id, productId)
        .first();
      if (exists) {
        await env.DB.prepare('DELETE FROM saved_products WHERE user_id = ? AND product_id = ?').bind(user.id, productId).run();
        return json({ saved: false });
      }
      await env.DB.prepare('INSERT INTO saved_products (user_id, product_id) VALUES (?, ?)').bind(user.id, productId).run();
      return json({ saved: true });
    }

    if (path.startsWith('/api/library/') && path.endsWith('/progress') && method === 'PATCH') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const productId = Number(path.slice('/api/library/'.length, -'/progress'.length));
      const body = (await request.json().catch(() => ({}))) as any;
      const pct = Math.max(0, Math.min(100, Number(body.readingProgressPct || 0)));
      await env.DB.prepare('UPDATE library_access SET reading_progress_pct = ? WHERE user_id = ? AND product_id = ?')
        .bind(pct, user.id, productId)
        .run();
      return json({ ok: true, readingProgressPct: pct });
    }

    if (path.startsWith('/api/library/') && path.endsWith('/claim-free') && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const productId = Number(path.slice('/api/library/'.length, -'/claim-free'.length));
      const product = await env.DB.prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
        .bind(productId)
        .first<any>();
      if (!product) return json({ error: 'Guide not found.' }, 404);
      if (!product.is_free && Number(product.price_ngn) > 0) {
        return json({ error: 'This guide requires checkout payment before access is granted.' }, 403);
      }
      await env.DB.prepare(
        'INSERT INTO library_access (user_id, product_id) VALUES (?, ?) ON CONFLICT(user_id, product_id) DO NOTHING'
      )
        .bind(user.id, productId)
        .run();
      return json({ ok: true });
    }

    // Digital Book Reader
    if (path.startsWith('/api/digital-books/') && path.endsWith('/read') && method === 'GET') {
      const slug = decodeURIComponent(path.slice('/api/digital-books/'.length, -'/read'.length));
      const row = await env.DB.prepare(`SELECT * FROM products WHERE slug = ? AND ${PUBLISHED_FILTER_SQL}`)
        .bind(slug)
        .first<any>();
      if (!row) return json({ error: 'Digital edition not found.' }, 404);
      if (row.product_format === 'pdf_guide' || !Number(row.digital_reading_enabled ?? 1)) {
        return json({ error: 'This book is distributed strictly as a downloadable PDF manual.' }, 403);
      }

      const user = await resolveSessionUser(request, env, false);
      const isFreeBook = Boolean(row.is_free || Number(row.price_ngn) <= 0);
      if (!isFreeBook) {
        if (!user) return json({ error: 'Please sign in and purchase this book to read the full digital edition.' }, 401);
        const access = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
          .bind(user.id, row.id)
          .first();
        const sub = await hasActiveSubscription(env, user.id);
        if (!isAdminRole(user.role) && !access && !sub.active) {
          return json({ error: 'Purchase this book or activate All-Access pass first to unlock full online reading.' }, 403);
        }
      }

      let content = parseJsonSafe<any>(row.digital_content_json, null);
      if (!content || !Array.isArray(content.chapters) || content.chapters.length === 0) {
        const candidateKeys = [
          row.digital_filename ? `DIGITAL_BOOKS/${row.digital_filename}` : '',
          row.digital_filename ? `digital/${row.digital_filename}` : '',
          `DIGITAL_BOOKS/${row.slug}.json`,
          `digital_books/${row.slug}.json`,
        ].filter(Boolean);
        const fbRes = await fetchFromR2OrFirebaseStorage(env, candidateKeys);
        if (fbRes) {
          content = parseJsonSafe(await fbRes.text(), null);
        }
      }
      if (!content || !Array.isArray(content.chapters) || content.chapters.length === 0) {
        return json({ error: 'Digital manuscript content has not been uploaded to Edge storage yet.' }, 404);
      }

      let progress: any = null;
      let bookmarks: any[] = [];
      let preferences = { theme: 'light', font_size: 18, line_height: 1.75 };
      if (user) {
        progress = await env.DB.prepare('SELECT * FROM reading_progress WHERE user_id = ? AND product_slug = ?')
          .bind(user.id, row.slug)
          .first();
        const bmRes = await env.DB.prepare(
          'SELECT * FROM digital_bookmarks WHERE user_id = ? AND product_slug = ? ORDER BY created_at DESC'
        )
          .bind(user.id, row.slug)
          .all();
        bookmarks = bmRes.results || [];
        const prefsRow = await env.DB.prepare('SELECT reader_prefs_json FROM users WHERE id = ?')
          .bind(user.id)
          .first<{ reader_prefs_json: string }>();
        if (prefsRow?.reader_prefs_json) {
          preferences = parseJsonSafe(prefsRow.reader_prefs_json, preferences);
        }
      }

      return json({
        product: serializeProduct(row),
        content,
        progress,
        bookmarks,
        preferences,
      });
    }

    if (path === '/api/reading-progress' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const slug = String(body.slug || '').trim();
      const currentPage = Math.max(1, Number(body.current_page || 1));
      const totalPages = Math.max(1, Number(body.total_pages || 1));
      const status = body.status === 'completed' ? 'completed' : 'reading';
      if (!slug) return json({ error: 'Book slug required.' }, 400);

      await env.DB.prepare(`
        INSERT INTO reading_progress (user_id, product_slug, current_page, total_pages, status, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, product_slug) DO UPDATE SET
          current_page = excluded.current_page,
          total_pages = excluded.total_pages,
          status = excluded.status,
          updated_at = datetime('now')
      `)
        .bind(user.id, slug, currentPage, totalPages, status)
        .run();

      const pct = Math.min(100, Math.round((currentPage / totalPages) * 100));
      const prod = await env.DB.prepare('SELECT id FROM products WHERE slug = ?').bind(slug).first<{ id: number }>();
      if (prod) {
        await env.DB.prepare('UPDATE library_access SET reading_progress_pct = ? WHERE user_id = ? AND product_id = ?')
          .bind(pct, user.id, prod.id)
          .run();
      }
      return json({ ok: true, readingProgressPct: pct });
    }

    if (path.startsWith('/api/digital-books/') && path.endsWith('/bookmarks') && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const slug = decodeURIComponent(path.slice('/api/digital-books/'.length, -'/bookmarks'.length));
      const body = (await request.json().catch(() => ({}))) as any;
      const chapterIndex = Math.max(0, Number(body.chapterIndex || 0));
      const sectionId = String(body.sectionId || '').trim();
      const note = String(body.note || '').trim().slice(0, 280);
      const excerpt = String(body.excerpt || '').trim().slice(0, 300);

      const ins = await env.DB.prepare(
        'INSERT INTO digital_bookmarks (user_id, product_slug, chapter_index, section_id, note, excerpt) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(user.id, slug, chapterIndex, sectionId, note || `Bookmark Ch. ${chapterIndex + 1}`, excerpt)
        .run();
      const created = await env.DB.prepare('SELECT * FROM digital_bookmarks WHERE id = ?').bind(ins.meta.last_row_id).first();
      return json({ bookmark: created }, 201);
    }

    if (path.startsWith('/api/digital-books/') && path.includes('/bookmarks/') && method === 'DELETE') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const rest = path.slice('/api/digital-books/'.length);
      const parts = rest.split('/bookmarks/');
      const slug = decodeURIComponent(parts[0] || '');
      const bmId = Number(parts[1] || 0);
      await env.DB.prepare('DELETE FROM digital_bookmarks WHERE id = ? AND user_id = ? AND product_slug = ?')
        .bind(bmId, user.id, slug)
        .run();
      return json({ ok: true });
    }

    // Signed PDF Download URL + Firebase Storage Download
    if (path.startsWith('/api/library/signed-url/') && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Please sign in to download.' }, 401);
      const slug = decodeURIComponent(path.slice('/api/library/signed-url/'.length));
      const product = await env.DB.prepare('SELECT * FROM products WHERE slug = ?').bind(slug).first<any>();
      if (!product || product.product_format === 'digital_book' || !product.pdf_filename) {
        return json({ error: 'PDF unavailable for this edition.' }, 404);
      }

      const isFree = Boolean(product.is_free || Number(product.price_ngn) <= 0);
      const owned = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
        .bind(user.id, product.id)
        .first();
      const sub = await hasActiveSubscription(env, user.id);
      if (!isAdminRole(user.role) && !isFree && !owned && !sub.active) {
        return json({ error: 'Purchase this guide or activate All-Access Pass first.' }, 403);
      }
      const ttlSeconds = Math.max(60, Math.min(900, Number(url.searchParams.get('ttl') || 300)));
      const signed = createSignedDownloadToken(env, user.id, product.id, product.slug, ttlSeconds);
      return json({
        url: `/api/library/download/${encodeURIComponent(product.slug)}?uid=${user.id}&expires=${signed.expiresAtUnix}&sig=${signed.signature}`,
        expiresAt: signed.expiresAtIso,
        expiresAtUnix: signed.expiresAtUnix,
        ttlSeconds,
        filename: product.pdf_filename,
      });
    }

    if (path.startsWith('/api/library/download/') && method === 'GET') {
      const slug = decodeURIComponent(path.slice('/api/library/download/'.length));
      const product = await env.DB.prepare('SELECT * FROM products WHERE slug = ?').bind(slug).first<any>();
      if (!product || product.product_format === 'digital_book' || !product.pdf_filename) {
        return json({ error: 'PDF not found.' }, 404);
      }

      let user = await resolveSessionUser(request, env, false);
      const sig = url.searchParams.get('sig') || '';
      const uid = Number(url.searchParams.get('uid') || 0);
      const expires = Number(url.searchParams.get('expires') || 0);
      if (sig || url.searchParams.has('expires') || url.searchParams.has('uid')) {
        if (!verifySignedDownloadToken(env, uid, product.id, product.slug, expires, sig)) {
          return json({ error: 'Invalid or expired download link.' }, 403);
        }
        if (!user) {
          const uRow = await env.DB.prepare('SELECT id, role, status FROM users WHERE id = ?').bind(uid).first<any>();
          if (!uRow || uRow.status === 'suspended') return json({ error: 'Account unavailable.' }, 403);
          user = uRow;
        }
      }
      if (!user || user.status === 'suspended') return json({ error: 'Authentication required.' }, 401);

      const isFree = Boolean(product.is_free || Number(product.price_ngn) <= 0);
      const owned = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
        .bind(user.id, product.id)
        .first<any>();
      const sub = await hasActiveSubscription(env, user.id);
      if (!isAdminRole(user.role) && !isFree && !owned && !sub.active) {
        return json({ error: 'Purchase required for download.' }, 403);
      }

      const doc = await env.DB.prepare('SELECT vault_relative_path, folder_shelf, original_filename FROM documents WHERE product_id = ?')
        .bind(product.id)
        .first<{ vault_relative_path: string; folder_shelf: string; original_filename?: string }>();
      const candidateKeys = [
        (product as any).firebase_storage_path,
        doc?.vault_relative_path,
        doc?.vault_relative_path ? `SKILLVAULT/${String(doc.vault_relative_path).replace(/^\/+/, '')}` : '',
        doc?.folder_shelf && product.pdf_filename ? `SKILLVAULT/DOCUMENT_LIBRARY/${doc.folder_shelf}/${product.pdf_filename}` : '',
        doc?.folder_shelf && doc?.original_filename ? `SKILLVAULT/DOCUMENT_LIBRARY/${doc.folder_shelf}/${doc.original_filename}` : '',
        doc?.folder_shelf && product.pdf_filename ? `DOCUMENT_LIBRARY/${doc.folder_shelf}/${product.pdf_filename}` : '',
        doc?.folder_shelf && product.pdf_filename ? `PDFs/${doc.folder_shelf}/${product.pdf_filename}` : '',
        `vault/pdfs/${product.pdf_filename}`,
        `vault/pdfs/${product.slug}.pdf`,
        `skillvault/pdfs/${product.pdf_filename}`,
        `pdfs/${product.pdf_filename}`,
        product.pdf_filename,
      ].filter(Boolean) as string[];
      const fbRes = await fetchFromR2OrFirebaseStorage(
        env,
        candidateKeys,
        (product as any).firebase_download_url || null
      );
      if (!fbRes) return json({ error: 'PDF object not found in Cloudflare R2 or Firebase Storage.' }, 404);

      if (owned) {
        await env.DB.prepare("UPDATE library_access SET download_count = download_count + 1, last_downloaded_at = datetime('now') WHERE id = ?")
          .bind(owned.id)
          .run();
      }
      await env.DB.prepare(
        "INSERT INTO reading_history (user_id, product_id, last_action, viewed_at) VALUES (?, ?, 'downloaded', datetime('now')) ON CONFLICT(user_id, product_id) DO UPDATE SET last_action = 'downloaded', viewed_at = datetime('now')"
      )
        .bind(user.id, product.id)
        .run();
      await env.DB.prepare(
        'INSERT INTO document_access_logs (user_id, product_id, access_method, ip_address) VALUES (?, ?, ?, ?)'
      )
        .bind(user.id, product.id, sig ? 'firebase_signed_token' : 'firebase_authenticated', request.headers.get('CF-Connecting-IP') || '')
        .run();

      const respHeaders: Record<string, string> = {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${product.pdf_filename}"`,
      };
      const contentLen = fbRes.headers.get('content-length');
      if (contentLen) respHeaders['Content-Length'] = contentLen;
      return new Response(fbRes.body, { headers: respHeaders });
    }

    // =========================================================================
    // SUBSCRIPTIONS, CHECKOUT, DISCOUNTS, REFERRALS & PAYSTACK WEBHOOK
    // =========================================================================
    if (path === '/api/subscriptions/plans' && method === 'GET') {
      const plans = await env.DB.prepare('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY price_ngn ASC').all();
      return json({ plans: (plans.results || []).map((p: any) => ({ ...p, is_active: Boolean(p.is_active) })) });
    }

    if (path === '/api/subscriptions/me' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const active = await hasActiveSubscription(env, user.id);
      const historyRes = await env.DB.prepare(`
        SELECT us.*, sp.slug as plan_slug, sp.name as plan_name, sp.interval as plan_interval, sp.price_ngn
        FROM user_subscriptions us
        JOIN subscription_plans sp ON sp.id = us.plan_id
        WHERE us.user_id = ?
        ORDER BY us.created_at DESC
      `)
        .bind(user.id)
        .all();
      return json({
        hasActiveSubscription: active.active,
        activeSubscription: active.subscription,
        history: historyRes.results || [],
      });
    }

    if (path === '/api/subscriptions/initialize' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const planId = Number(body.planId);
      const currency = normalizeCurrency(body.currency || user.preferred_currency || 'NGN');

      const plan = await env.DB.prepare('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1')
        .bind(planId)
        .first<any>();
      if (!plan) return json({ error: 'Subscription plan not found.' }, 404);

      const active = await hasActiveSubscription(env, user.id);
      if (active.active) return json({ error: 'You already have an active All-Access SkillVault subscription.' }, 409);

      const anchor = await env.DB.prepare("SELECT id FROM products WHERE publication_status = 'published' ORDER BY id ASC LIMIT 1").first<{ id: number }>();
      if (!anchor) return json({ error: 'Catalog not initialized yet.' }, 503);

      const cfg = await getPaystackConfig(env);
      if (!cfg.configured) return json({ error: 'Paystack keys are not configured for subscription checkout.' }, 503);

      const rates = parseJsonSafe(await getSetting(env, 'currency_rates', '{}'), DEFAULT_CURRENCY_RATES);
      const converted = getPriceInCurrency({ price_ngn: plan.price_ngn, price_usd: plan.price_usd, price_gbp: plan.price_gbp }, currency, rates);

      const orderNumber = `SVSUB-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const paymentReference = `svsub_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

      const ins = await env.DB.prepare(`
        INSERT INTO orders (
          order_number, user_id, product_id, subscription_plan_id, amount, currency, base_amount_ngn,
          payment_provider, payment_reference, payment_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'paystack', ?, 'pending')
      `)
        .bind(orderNumber, user.id, anchor.id, plan.id, converted, currency, Number(plan.price_ngn), paymentReference)
        .run();
      const orderId = Number(ins.meta.last_row_id);

      const paystackSupported = ['NGN', 'USD', 'GHS', 'ZAR', 'KES'];
      const chargeCurrency = paystackSupported.includes(currency) ? currency : 'NGN';
      const chargeAmount = chargeCurrency === currency ? converted : Number(plan.price_ngn);
      const appUrl = (env.APP_URL || url.origin).replace(/\/$/, '');

      const payload: Record<string, any> = {
        email: user.email,
        amount: Math.round(chargeAmount * 100),
        currency: chargeCurrency,
        reference: paymentReference,
        callback_url: `${appUrl}/?paystack_sub_ref=${encodeURIComponent(paymentReference)}`,
        metadata: { type: 'subscription', order_id: orderId, plan_id: plan.id, user_id: user.id },
      };
      if (plan.paystack_plan_code && chargeCurrency === 'NGN') payload.plan = plan.paystack_plan_code;

      const pRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.secretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || !pJson?.data?.authorization_url) {
        await env.DB.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").bind(orderId).run();
        return json({ error: pJson?.message || 'Paystack subscription initialization failed.' }, 502);
      }

      return json({
        authorizationUrl: pJson.data.authorization_url,
        reference: paymentReference,
        publicKey: cfg.publicKey,
        mode: cfg.mode,
        plan,
      });
    }

    if (path.startsWith('/api/subscriptions/verify/') && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const reference = decodeURIComponent(path.slice('/api/subscriptions/verify/'.length));
      const order = await env.DB.prepare('SELECT * FROM orders WHERE payment_reference = ? AND subscription_plan_id IS NOT NULL')
        .bind(reference)
        .first<any>();
      if (!order) return json({ error: 'Subscription order reference not found.' }, 404);
      if (order.user_id !== user.id && !isAdminRole(user.role)) return json({ error: 'Access denied.' }, 403);

      if (order.payment_status !== 'completed') {
        const cfg = await getPaystackConfig(env);
        if (!cfg.secretKey) return json({ error: 'Paystack secret key not configured.' }, 503);
        const pRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
          headers: { Authorization: `Bearer ${cfg.secretKey}` },
        });
        const pJson = (await pRes.json()) as any;
        if (!pRes.ok || !pJson?.status || pJson?.data?.status !== 'success') {
          return json({ verified: false, error: pJson?.data?.gateway_response || 'Subscription payment not verified.' }, 400);
        }
        await finalizeOrderD1(env, order.id, {
          paystackCustomerCode: pJson?.data?.customer?.customer_code || '',
          paystackSubscriptionCode: pJson?.data?.plan_object?.plan_code || '',
        });
      }
      const sub = await hasActiveSubscription(env, order.user_id);
      return json({ verified: true, subscription: sub.subscription });
    }

    if (path === '/api/referrals/click' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const code = String(body.referralCode || '').trim().toUpperCase();
      const productSlug = String(body.productSlug || '').trim() || null;
      if (!code) return json({ error: 'Referral code required.' }, 400);

      const aff = await env.DB.prepare("SELECT * FROM affiliates WHERE UPPER(referral_code) = ? AND status = 'active'")
        .bind(code)
        .first<any>();
      if (!aff) return json({ error: 'Active affiliate code not found.' }, 404);

      const user = await resolveSessionUser(request, env, false);
      if (user && user.id === aff.user_id) {
        return json({ ok: true, attributed: false, reason: 'self_referral_ignored' });
      }

      const cookies = parseCookies(request.headers.get('Cookie'));
      const visitorToken = cookies['sv_visitor'] || crypto.randomBytes(12).toString('hex');
      const days = Number(await getSetting(env, 'affiliate_attribution_days', '30')) || 30;

      await env.DB.prepare('INSERT INTO referral_clicks (affiliate_id, referral_code, visitor_token, product_slug) VALUES (?, ?, ?, ?)')
        .bind(aff.id, aff.referral_code, visitorToken, productSlug)
        .run();
      await env.DB.prepare('UPDATE affiliates SET total_clicks = total_clicks + 1 WHERE id = ?').bind(aff.id).run();

      const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      headers.append('Set-Cookie', makeCookieHeader('sv_visitor', visitorToken, 30 * 86400));
      headers.append('Set-Cookie', makeCookieHeader('sv_ref', aff.referral_code, days * 86400));
      return new Response(JSON.stringify({ ok: true, attributed: true, referralCode: aff.referral_code }), { status: 200, headers });
    }

    if (path === '/api/discounts/validate' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const code = String(body.code || '').trim().toUpperCase();
      const productId = Number(body.productId);
      const currency = normalizeCurrency(body.currency || 'NGN');
      if (!code || !Number.isInteger(productId)) return json({ error: 'Invalid discount parameters.' }, 400);

      const product = await env.DB.prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
        .bind(productId)
        .first<any>();
      if (!product) return json({ error: 'Product not found.' }, 404);

      const discount = await env.DB.prepare('SELECT * FROM discounts WHERE UPPER(code) = ? AND active = 1')
        .bind(code)
        .first<any>();
      if (!discount || Number(discount.uses_count) >= Number(discount.max_uses)) {
        return json({ error: 'Promo code is invalid or expired.' }, 404);
      }

      const rates = parseJsonSafe(await getSetting(env, 'currency_rates', '{}'), DEFAULT_CURRENCY_RATES);
      const basePrice = getPriceInCurrency(product, currency, rates);
      const discountAmount = round2((basePrice * Number(discount.discount_pct)) / 100);
      const finalAmount = Math.max(0, round2(basePrice - discountAmount));
      return json({
        valid: true,
        code: discount.code,
        discountPct: Number(discount.discount_pct),
        basePrice,
        discountAmount,
        finalAmount,
        currency,
      });
    }

    if (path === '/api/checkout/initialize' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const productId = Number(body.productId);
      const currency = normalizeCurrency(body.currency || user.preferred_currency || 'NGN');
      const promoCode = String(body.discountCode || '').trim().toUpperCase();
      const cookies = parseCookies(request.headers.get('Cookie'));
      const suppliedRef = String(body.referralCode || cookies['sv_ref'] || '').trim().toUpperCase();

      const product = await env.DB.prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
        .bind(productId)
        .first<any>();
      if (!product) return json({ error: 'Guide not found or unavailable.' }, 404);

      const owned = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
        .bind(user.id, product.id)
        .first();
      if (owned) return json({ error: 'You already own this guide.' }, 409);

      const rates = parseJsonSafe(await getSetting(env, 'currency_rates', '{}'), DEFAULT_CURRENCY_RATES);
      const priceInCurrency = getPriceInCurrency(product, currency, rates);
      let discountPct = 0;
      let appliedCode: string | null = null;
      if (promoCode) {
        const disc = await env.DB.prepare('SELECT * FROM discounts WHERE UPPER(code) = ? AND active = 1')
          .bind(promoCode)
          .first<any>();
        if (!disc || Number(disc.uses_count) >= Number(disc.max_uses)) {
          return json({ error: 'Promo code is invalid or usage limit reached.' }, 400);
        }
        discountPct = Number(disc.discount_pct);
        appliedCode = disc.code;
      }

      const discountAmount = round2((priceInCurrency * discountPct) / 100);
      const finalAmount = Math.max(0, round2(priceInCurrency - discountAmount));
      const baseNgnAfterDiscount = Math.max(0, round2(Number(product.price_ngn) * (1 - discountPct / 100)));

      let affiliateId: number | null = null;
      let resolvedRefCode: string | null = null;
      if (suppliedRef) {
        const aff = await env.DB.prepare("SELECT * FROM affiliates WHERE UPPER(referral_code) = ? AND status = 'active'")
          .bind(suppliedRef)
          .first<any>();
        if (aff && aff.user_id !== user.id) {
          affiliateId = aff.id;
          resolvedRefCode = aff.referral_code;
        }
      }

      const orderNumber = `SV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const paymentReference = `svref_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

      const ins = await env.DB.prepare(`
        INSERT INTO orders (
          order_number, user_id, product_id, amount, currency, base_amount_ngn,
          discount_code, discount_amount, payment_provider, payment_reference,
          payment_status, referral_code, affiliate_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paystack', ?, 'pending', ?, ?)
      `)
        .bind(
          orderNumber,
          user.id,
          product.id,
          finalAmount,
          currency,
          baseNgnAfterDiscount,
          appliedCode,
          discountAmount,
          paymentReference,
          resolvedRefCode,
          affiliateId
        )
        .run();
      const orderId = Number(ins.meta.last_row_id);

      if (finalAmount <= 0) {
        const finalized = await finalizeOrderD1(env, orderId);
        return json({ freeGranted: true, order: finalized });
      }

      const cfg = await getPaystackConfig(env);
      if (!cfg.configured) {
        await env.DB.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").bind(orderId).run();
        return json({ error: 'Paystack keys are not configured on Edge runtime.' }, 503);
      }

      const paystackSupported = ['NGN', 'USD', 'GHS', 'ZAR', 'KES'];
      const chargeCurrency = paystackSupported.includes(currency) ? currency : 'NGN';
      const chargeAmount = chargeCurrency === currency ? finalAmount : baseNgnAfterDiscount;
      const appUrl = (env.APP_URL || url.origin).replace(/\/$/, '');

      const pRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.secretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: user.email,
          amount: Math.round(chargeAmount * 100),
          currency: chargeCurrency,
          reference: paymentReference,
          callback_url: `${appUrl}/?paystack_ref=${encodeURIComponent(paymentReference)}`,
          metadata: { order_id: orderId, order_number: orderNumber, product_id: product.id, user_id: user.id },
        }),
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || !pJson?.data?.authorization_url) {
        await env.DB.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").bind(orderId).run();
        return json({ error: pJson?.message || 'Paystack initialization failed.' }, 502);
      }

      const createdOrder = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first();
      return json({
        freeGranted: false,
        authorizationUrl: pJson.data.authorization_url,
        accessCode: pJson.data.access_code,
        reference: paymentReference,
        publicKey: cfg.publicKey,
        paystackMode: cfg.mode,
        chargeCurrency,
        chargeAmount,
        order: createdOrder,
      });
    }

    if (path.startsWith('/api/checkout/verify/') && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const reference = decodeURIComponent(path.slice('/api/checkout/verify/'.length));
      const order = await env.DB.prepare('SELECT * FROM orders WHERE payment_reference = ?').bind(reference).first<any>();
      if (!order) return json({ error: 'Order not found.' }, 404);
      if (order.user_id !== user.id && !isAdminRole(user.role)) return json({ error: 'Access denied.' }, 403);
      if (order.payment_status === 'completed') return json({ verified: true, order });

      const cfg = await getPaystackConfig(env);
      if (!cfg.secretKey) return json({ error: 'Paystack secret key is not configured.' }, 503);
      const pRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { Authorization: `Bearer ${cfg.secretKey}` },
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || pJson?.data?.status !== 'success') {
        return json({ verified: false, error: pJson?.data?.gateway_response || 'Payment not verified by Paystack.' }, 400);
      }
      const finalized = await finalizeOrderD1(env, order.id);
      return json({ verified: true, order: finalized });
    }

    if ((path === '/api/payments/paystack/webhook' || path === '/api/paystack/webhook') && method === 'POST') {
      const rawText = await request.text();
      const sig = request.headers.get('x-paystack-signature') || '';
      const secrets = [env.PAYSTACK_TEST_SECRET_KEY, env.PAYSTACK_LIVE_SECRET_KEY, env.PAYSTACK_SECRET_KEY].filter(
        (x): x is string => Boolean(x && x.trim())
      );
      if (secrets.length === 0) return json({ error: 'Paystack secrets not configured.' }, 503);

      const sigBuf = Buffer.from(sig);
      const valid = secrets.some((sec) => {
        const exp = crypto.createHmac('sha512', sec.trim()).update(rawText).digest('hex');
        const expBuf = Buffer.from(exp);
        return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
      });
      if (!valid) return json({ error: 'Invalid Paystack signature.' }, 401);

      const event = JSON.parse(rawText);
      const eventType = String(event?.event || 'unknown');
      const reference = String(event?.data?.reference || event?.data?.subscription_code || '');
      const eventKey = `${eventType}:${reference || hashToken(rawText)}`;
      const dup = await env.DB.prepare('SELECT id FROM webhook_events WHERE event_key = ?').bind(eventKey).first();
      if (dup) return json({ received: true, duplicateIgnored: true });

      if (eventType === 'charge.success' && reference) {
        const ord = await env.DB.prepare('SELECT * FROM orders WHERE payment_reference = ?').bind(reference).first<any>();
        if (ord && Number(event?.data?.amount || 0) >= Math.round(Number(ord.amount) * 100)) {
          await finalizeOrderD1(env, ord.id, {
            paystackCustomerCode: event?.data?.customer?.customer_code || '',
            paystackSubscriptionCode: event?.data?.plan_object?.plan_code || '',
          });
        }
      } else if (eventType === 'charge.failed' && reference) {
        await env.DB.prepare("UPDATE orders SET payment_status = 'failed' WHERE payment_reference = ? AND payment_status = 'pending'")
          .bind(reference)
          .run();
      } else if (eventType === 'subscription.create' && event?.data?.subscription_code) {
        const subCode = String(event.data.subscription_code);
        const custCode = String(event?.data?.customer?.customer_code || '');
        const customerEmail = String(event?.data?.customer?.email || '').trim().toLowerCase();
        const planCode = String(event?.data?.plan?.plan_code || '');
        if (customerEmail) {
          const targetUser = await env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = ?')
            .bind(customerEmail)
            .first<{ id: number }>();
          if (targetUser) {
            await env.DB.prepare(`
              UPDATE user_subscriptions
              SET paystack_subscription_code = ?,
                  paystack_customer_code = COALESCE(NULLIF(?, ''), paystack_customer_code),
                  auto_renew = 1,
                  updated_at = datetime('now')
              WHERE id = (
                SELECT us.id FROM user_subscriptions us
                LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
                WHERE us.user_id = ? AND (? = '' OR sp.paystack_plan_code = ?)
                ORDER BY us.id DESC LIMIT 1
              )
            `)
              .bind(subCode, custCode, targetUser.id, planCode, planCode)
              .run();
          }
        }
      } else if (eventType === 'subscription.disable' && event?.data?.subscription_code) {
        await env.DB.prepare(
          "UPDATE user_subscriptions SET status = 'non_renewing', auto_renew = 0, updated_at = datetime('now') WHERE paystack_subscription_code = ?"
        )
          .bind(String(event.data.subscription_code))
          .run();
      } else if (eventType === 'invoice.payment_succeeded' && event?.data?.subscription?.subscription_code) {
        const subCode = String(event.data.subscription.subscription_code);
        const existingSub = await env.DB.prepare(`
          SELECT us.*, sp.interval as plan_interval
          FROM user_subscriptions us
          JOIN subscription_plans sp ON sp.id = us.plan_id
          WHERE us.paystack_subscription_code = ?
          ORDER BY us.id DESC LIMIT 1
        `)
          .bind(subCode)
          .first<any>();
        const days = existingSub?.plan_interval === 'annual' ? 365 : 30;
        const baseMs = existingSub?.current_period_end
          ? Math.max(Date.now(), new Date(existingSub.current_period_end).getTime())
          : Date.now();
        const nextEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
        await env.DB.prepare(
          "UPDATE user_subscriptions SET status = 'active', current_period_end = ?, updated_at = datetime('now') WHERE paystack_subscription_code = ?"
        )
          .bind(nextEnd, subCode)
          .run();
      }

      await env.DB.prepare(
        "INSERT OR IGNORE INTO webhook_events (provider, event_key, event_type, reference, status, payload_hash) VALUES ('paystack', ?, ?, ?, 'processed', ?)"
      )
        .bind(eventKey, eventType, reference, hashToken(rawText))
        .run();

      return json({ received: true });
    }

    // =========================================================================
    // AFFILIATE PORTAL & BANKS
    // =========================================================================
    if (path === '/api/finance/banks' && method === 'GET') {
      return json({ banks: NIGERIAN_BANKS });
    }

    if (path === '/api/affiliate/dashboard' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const globalRate = Number(await getSetting(env, 'affiliate_commission_pct', '30')) || 30;
      const minPayoutNgn = Number(await getSetting(env, 'affiliate_min_payout_ngn', '5000')) || 5000;
      const feePct = Number(await getSetting(env, 'affiliate_withdrawal_fee_pct', '1.5'));
      const feeFlatNgn = Number(await getSetting(env, 'affiliate_withdrawal_fee_flat_ngn', '100'));

      const aff = await env.DB.prepare('SELECT * FROM affiliates WHERE user_id = ?').bind(user.id).first<any>();
      if (!aff) {
        return json({
          registered: false,
          commissionPct: globalRate,
          minPayoutNgn,
          withdrawalFeePct: feePct,
          withdrawalFeeFlatNgn: feeFlatNgn,
          banks: NIGERIAN_BANKS,
        });
      }

      const effectiveRate =
        aff.custom_commission_pct !== null && aff.custom_commission_pct !== undefined
          ? Number(aff.custom_commission_pct)
          : globalRate;

      const commRes = await env.DB.prepare(`
        SELECT c.*, o.order_number,
               CASE WHEN o.subscription_plan_id IS NOT NULL
                 THEN COALESCE(sp.name, 'All-Access Subscription')
                 ELSE COALESCE(p.title, 'SkillVault Guide')
               END as product_title
        FROM affiliate_commissions c
        JOIN orders o ON o.id = c.order_id
        LEFT JOIN products p ON p.id = o.product_id
        LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
        WHERE c.affiliate_id = ?
        ORDER BY c.created_at DESC
      `)
        .bind(aff.id)
        .all<any>();

      const payoutRes = await env.DB.prepare('SELECT * FROM payout_requests WHERE affiliate_id = ? ORDER BY created_at DESC')
        .bind(aff.id)
        .all<any>();
      const payouts = (payoutRes.results || []).map((p) => ({
        ...p,
        bank_details: parseJsonSafe(p.bank_details_json, {}),
      }));

      const ledger = await getAffiliateLedgerSummaryD1(env, aff.id);
      return json({
        registered: true,
        commissionPct: effectiveRate,
        minPayoutNgn,
        withdrawalFeePct: feePct,
        withdrawalFeeFlatNgn: feeFlatNgn,
        banks: NIGERIAN_BANKS,
        affiliate: { ...aff, commission_pct: effectiveRate },
        summary: {
          totalConversions: (commRes.results || []).filter((c: any) => c.status !== 'reversed').length,
          totalEarnedNgn: ledger.totalEarnedNgn,
          pendingTotalNgn: ledger.pendingNgn,
          availableForPayoutNgn: ledger.availableNgn,
          withdrawalRequestedNgn: ledger.withdrawalRequestedNgn,
          paidOutTotalNgn: ledger.paidNgn,
          reversedNgn: ledger.reversedNgn,
          refundedOrdersCount: ledger.refundedOrdersCount,
        },
        commissions: commRes.results || [],
        payouts,
      });
    }

    if (path === '/api/affiliate/register' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const exists = await env.DB.prepare('SELECT id FROM affiliates WHERE user_id = ?').bind(user.id).first();
      if (exists) return json({ error: 'You are already registered as an affiliate.' }, 409);

      const body = (await request.json().catch(() => ({}))) as any;
      const check = validateNigerianBank({
        country: String(body.country || 'Nigeria'),
        bankName: String(body.bankName || ''),
        accountNumber: String(body.accountNumber || ''),
        accountName: String(body.accountName || ''),
      });
      if (!check.ok) return json({ error: check.error }, 400);

      const base = (user.name || 'PARTNER').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'SV';
      const referralCode = `${base}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      await env.DB.prepare(`
        INSERT INTO affiliates (user_id, referral_code, country, bank_name, account_number, account_name, status)
        VALUES (?, ?, ?, ?, ?, ?, 'active')
      `)
        .bind(user.id, referralCode, check.country, check.bankName, check.accountNumber, check.accountName)
        .run();

      const created = await env.DB.prepare('SELECT * FROM affiliates WHERE user_id = ?').bind(user.id).first();
      return json({ affiliate: created }, 201);
    }

    if (path === '/api/affiliate/bank' && method === 'PATCH') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const check = validateNigerianBank({
        country: String(body.country || 'Nigeria'),
        bankName: String(body.bankName || ''),
        accountNumber: String(body.accountNumber || ''),
        accountName: String(body.accountName || ''),
      });
      if (!check.ok) return json({ error: check.error }, 400);
      await env.DB.prepare('UPDATE affiliates SET country = ?, bank_name = ?, account_number = ?, account_name = ? WHERE user_id = ?')
        .bind(check.country, check.bankName, check.accountNumber, check.accountName, user.id)
        .run();
      return json({ ok: true });
    }

    if (path === '/api/affiliate/payout' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const aff = await env.DB.prepare("SELECT * FROM affiliates WHERE user_id = ? AND status = 'active'").bind(user.id).first<any>();
      if (!aff) return json({ error: 'Active affiliate profile required.' }, 404);

      const bankCheck = validateNigerianBank({
        country: aff.country || 'Nigeria',
        bankName: aff.bank_name || '',
        accountNumber: aff.account_number || '',
        accountName: aff.account_name || '',
      });
      if (!bankCheck.ok) return json({ error: `Update your bank details first: ${bankCheck.error}` }, 400);

      const body = (await request.json().catch(() => ({}))) as any;
      const minPayout = Math.max(500, Number(await getSetting(env, 'affiliate_min_payout_ngn', '5000')));
      const ledger = await getAffiliateLedgerSummaryD1(env, aff.id);
      const amount = body.amountNgn !== undefined ? round2(Number(body.amountNgn)) : ledger.availableNgn;
      if (!Number.isFinite(amount) || amount < minPayout) {
        return json({ error: `Minimum withdrawal threshold is ₦${minPayout.toLocaleString()}.` }, 400);
      }
      if (amount > ledger.availableNgn + 0.01) {
        return json({ error: `Requested amount exceeds available balance (₦${ledger.availableNgn.toLocaleString()}).` }, 400);
      }

      const feePct = Math.max(0, Number(await getSetting(env, 'affiliate_withdrawal_fee_pct', '1.5')));
      const feeFlat = Math.max(0, Number(await getSetting(env, 'affiliate_withdrawal_fee_flat_ngn', '100')));
      const feeNgn = Math.min(amount, round2((amount * feePct) / 100 + feeFlat));
      const netNgn = Math.max(0, round2(amount - feeNgn));
      const withdrawalRef = `WDL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const bankDetails = {
        country: aff.country || 'Nigeria',
        bank_name: aff.bank_name,
        account_number: aff.account_number,
        account_name: aff.account_name,
      };
      const ins = await env.DB.prepare(`
        INSERT INTO payout_requests (
          affiliate_id, amount_ngn, fee_ngn, net_amount_ngn, fee_pct, withdrawal_ref, payout_mode, bank_details_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, 'pending')
      `)
        .bind(aff.id, amount, feeNgn, netNgn, feePct, withdrawalRef, JSON.stringify(bankDetails))
        .run();
      const payoutId = Number(ins.meta.last_row_id);

      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, affiliate_id, payout_id, description) VALUES (?, 'AFFILIATE_AVAILABLE', 'debit', ?, ?, ?, ?)"
        ).bind(`WDL-HOLD-${payoutId}`, amount, aff.id, payoutId, `Reserve withdrawal ${withdrawalRef}`),
        env.DB.prepare(
          "INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, affiliate_id, payout_id, description) VALUES (?, 'AFFILIATE_HOLD', 'credit', ?, ?, ?, ?)"
        ).bind(`WDL-HOLD-${payoutId}`, amount, aff.id, payoutId, `Held pending admin verification (${withdrawalRef})`),
      ]);

      const payout = await env.DB.prepare('SELECT * FROM payout_requests WHERE id = ?').bind(payoutId).first();
      return json({ payout }, 201);
    }

    // =========================================================================
    // REVIEWS, SUPPORT, REPORTS & UNIVERSITIES
    // =========================================================================
    if (path === '/api/reviews' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const productId = Number(body.productId);
      const rating = Math.min(5, Math.max(1, Math.round(Number(body.rating || 5))));
      const comment = String(body.comment || '').trim();
      if (!Number.isInteger(productId) || comment.length < 4) {
        return json({ error: 'Write a short review comment (min 4 chars).' }, 400);
      }
      const owned = await env.DB.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
        .bind(user.id, productId)
        .first();
      await env.DB.prepare(`
        INSERT INTO reviews (product_id, user_id, rating, comment, verified_purchase)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(product_id, user_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment
      `)
        .bind(productId, user.id, rating, comment, owned ? 1 : 0)
        .run();
      return json({ ok: true }, 201);
    }

    if (path === '/api/support' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      const body = (await request.json().catch(() => ({}))) as any;
      const name = String(body.name || user?.name || '').trim();
      const email = String(body.email || user?.email || '').trim().toLowerCase();
      const subject = String(body.subject || '').trim();
      const category = String(body.category || 'general').trim();
      const message = String(body.message || '').trim();
      if (name.length < 2 || !email.includes('@') || subject.length < 3 || message.length < 8) {
        return json({ error: 'Complete name, email, subject, and message (min 8 chars).' }, 400);
      }
      const ins = await env.DB.prepare(
        "INSERT INTO support_tickets (user_id, name, email, subject, category, message, status) VALUES (?, ?, ?, ?, ?, ?, 'open')"
      )
        .bind(user?.id ?? null, name, email, subject, category, message)
        .run();
      return json({ ticketId: Number(ins.meta.last_row_id), ok: true }, 201);
    }

    if (path === '/api/support/my' && method === 'GET') {
      const user = await resolveSessionUser(request, env, false);
      if (!user) return json({ error: 'Authentication required.' }, 401);
      const res = await env.DB.prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
        .bind(user.id)
        .all();
      return json({ tickets: res.results || [] });
    }

    if (path === '/api/reports' && method === 'POST') {
      const user = await resolveSessionUser(request, env, false);
      const body = (await request.json().catch(() => ({}))) as any;
      const productId = Number(body.productId);
      const reason = String(body.reason || 'other').trim();
      const details = String(body.details || '').trim();
      if (!Number.isInteger(productId) || details.length < 5) {
        return json({ error: 'Provide report reason and details (min 5 chars).' }, 400);
      }
      await env.DB.prepare(
        "INSERT INTO content_reports (user_id, product_id, reason, details, status) VALUES (?, ?, ?, ?, 'open')"
      )
        .bind(user?.id ?? null, productId, reason, details)
        .run();
      return json({ ok: true }, 201);
    }

    if (path === '/api/universities' && method === 'GET') {
      const universityId = url.searchParams.get('universityId') ? Number(url.searchParams.get('universityId')) : null;
      const academicLevel = (url.searchParams.get('academicLevel') || '').trim();
      const universitiesRes = await env.DB.prepare('SELECT * FROM universities ORDER BY name ASC').all();
      let where = ' WHERE 1=1 ';
      const binds: any[] = [];
      if (universityId && Number.isInteger(universityId)) {
        where += ' AND (c.university_id = ? OR c.university_id IS NULL) ';
        binds.push(universityId);
      }
      if (academicLevel && academicLevel !== 'all') {
        where += ' AND c.academic_level = ? ';
        binds.push(academicLevel);
      }
      const coursesRes = await env.DB.prepare(`
        SELECT c.*, u.short_name as university_short, u.name as university_name
        FROM courses c
        LEFT JOIN universities u ON u.id = c.university_id
        ${where}
        ORDER BY c.academic_level ASC, c.code ASC
      `)
        .bind(...binds)
        .all<any>();
      const levels = Array.from(new Set((coursesRes.results || []).map((c: any) => String(c.academic_level)).filter(Boolean)));
      return json({
        universities: universitiesRes.results || [],
        courses: coursesRes.results || [],
        academicLevels: levels,
      });
    }

    // =========================================================================
    // ADMIN AUTHENTICATION & CORE MANAGEMENT ON EDGE
    // =========================================================================
    if (path === '/api/admin/status' && method === 'GET') {
      const adminUser = await resolveSessionUser(request, env, true);
      const storedHash = await getSetting(env, 'admin_passcode_hash', '');
      return json({
        configured: Boolean(env.ADMIN_PASSCODE?.trim() || storedHash),
        authenticated: Boolean(adminUser),
        role: adminUser?.role || null,
        isSuperAdmin: Boolean(adminUser && (isSuperAdminRole(adminUser.role) || isSuperAdminRole(adminUser.session_role))),
      });
    }

    if (path === '/api/admin/login' && method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as any;
      const passcode = String(body.passcode || '');
      const envCode = env.ADMIN_PASSCODE?.trim() || '';
      const storedHash = await getSetting(env, 'admin_passcode_hash', '');
      const passwordChangedInApp = (await getSetting(env, 'admin_password_changed', '0')) === '1';

      let ok = false;
      if (passwordChangedInApp && storedHash) {
        ok = verifyPassword(passcode, storedHash);
      } else if (envCode && passcode.length === envCode.length) {
        ok = crypto.timingSafeEqual(Buffer.from(passcode), Buffer.from(envCode));
      } else if (storedHash) {
        ok = verifyPassword(passcode, storedHash);
      }

      if (!ok) return json({ error: 'Invalid administrator password.' }, 401);

      let adminUser = await env.DB.prepare("SELECT id, role FROM users WHERE role IN ('super_admin', 'admin', 'authorized_admin') ORDER BY id ASC LIMIT 1").first<{ id: number; role: string }>();
      if (!adminUser) {
        const ins = await env.DB.prepare(
          "INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified) VALUES ('SkillVault Administrator', 'Admin', 'admin@skillvault.local', ?, 'admin', 'active', 'NGN', 1)"
        )
          .bind(hashPassword(crypto.randomBytes(24).toString('hex')))
          .run();
        adminUser = { id: Number(ins.meta.last_row_id), role: 'admin' };
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 3 * 86400 * 1000).toISOString();
      await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, ?, ?)')
        .bind(hashToken(rawToken), adminUser.id, adminUser.role || 'admin', expiresAt)
        .run();

      return json({ ok: true, adminToken: rawToken }, 200, {
        'Set-Cookie': makeCookieHeader('sv_admin_session', rawToken, 3 * 86400),
      });
    }

    if (path === '/api/admin/logout' && method === 'POST') {
      const cookies = parseCookies(request.headers.get('Cookie'));
      const token = request.headers.get('X-Admin-Token') || cookies['sv_admin_session'];
      if (token) {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hashToken(token)).run();
      }
      return json({ ok: true }, 200, { 'Set-Cookie': makeCookieHeader('sv_admin_session', '', 0) });
    }

    if (path === '/api/admin/overview' && method === 'GET') {
      const admin = await resolveSessionUser(request, env, true);
      if (!admin) return json({ error: 'Administrator session required.' }, 401);

      const users = await env.DB.prepare(
        "SELECT COUNT(*) as total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active FROM users WHERE role = 'customer'"
      ).first<any>();
      const products = await env.DB.prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published,
               SUM(CASE WHEN publication_status = 'draft' THEN 1 ELSE 0 END) as draft,
               SUM(CASE WHEN quality_status = 'Needs Review' THEN 1 ELSE 0 END) as needs_review,
               SUM(CASE WHEN quality_status IN ('Failed Validation', 'Missing File') OR publication_status = 'failed' THEN 1 ELSE 0 END) as failed,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'pdf_guide' THEN 1 ELSE 0 END) as pdf_only,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'digital_book' THEN 1 ELSE 0 END) as digital_only,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'both' THEN 1 ELSE 0 END) as both_formats
        FROM products
      `).first<any>();
      const orders = await env.DB.prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN payment_status = 'completed' THEN 1 ELSE 0 END) as completed,
               SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) as pending,
               SUM(CASE WHEN payment_status = 'failed' THEN 1 ELSE 0 END) as failed,
               COALESCE(SUM(CASE WHEN payment_status = 'completed' THEN base_amount_ngn ELSE 0 END), 0) as revenue_ngn
        FROM orders
      `).first<any>();
      const refunds = await env.DB.prepare(
        'SELECT COUNT(*) as cnt, COALESCE(SUM(amount_ngn), 0) as total_ngn FROM refunds'
      ).first<any>();
      const payoutsPending = await env.DB.prepare("SELECT COUNT(*) as cnt FROM payout_requests WHERE status = 'pending'").first<any>();
      const ticketsOpen = await env.DB.prepare("SELECT COUNT(*) as cnt FROM support_tickets WHERE status = 'open'").first<any>();
      const aff = await env.DB.prepare('SELECT COUNT(*) as total, COALESCE(SUM(total_clicks), 0) as clicks FROM affiliates').first<any>();
      const paystackCfg = await getPaystackConfig(env);
      const commPct = Number(await getSetting(env, 'affiliate_commission_pct', '30')) || 30;

      return json({
        usersTotal: Number(users?.total || 0),
        usersActive: Number(users?.active || 0),
        productsTotal: Number(products?.total || 0),
        productsPublished: Number(products?.published || 0),
        productsDraft: Number(products?.draft || 0),
        productsNeedsReview: Number(products?.needs_review || 0),
        productsFailed: Number(products?.failed || 0),
        productsGenerating: 0,
        pdfOnlyCount: Number(products?.pdf_only || 0),
        digitalOnlyCount: Number(products?.digital_only || 0),
        bothFormatsCount: Number(products?.both_formats || 0),
        plannedLibraryTarget: 805,
        ordersTotal: Number(orders?.total || 0),
        ordersCompleted: Number(orders?.completed || 0),
        ordersPending: Number(orders?.pending || 0),
        ordersFailed: Number(orders?.failed || 0),
        refundsCount: Number(refunds?.cnt || 0),
        refundsTotalNgn: Number(refunds?.total_ngn || 0),
        revenueNgn: Number(orders?.revenue_ngn || 0),
        affiliateCommissionPct: commPct,
        platformSharePct: Number((100 - commPct).toFixed(2)),
        paystackMode: paystackCfg.mode,
        paystackBusinessMode: paystackCfg.businessMode,
        affiliatesTotal: Number(aff?.total || 0),
        affiliateClicks: Number(aff?.clicks || 0),
        payoutsPendingCount: Number(payoutsPending?.cnt || 0),
        ticketsOpenCount: Number(ticketsOpen?.cnt || 0),
      });
    }

    if (path === '/api/admin/orders' && method === 'GET') {
      const admin = await resolveSessionUser(request, env, true);
      if (!admin) return json({ error: 'Administrator session required.' }, 401);
      const ordersRes = await env.DB.prepare(`
        SELECT o.*, u.name as user_name, u.email as user_email,
               CASE WHEN o.subscription_plan_id IS NOT NULL
                 THEN COALESCE(sp.name, 'All-Access Subscription')
                 ELSE COALESCE(p.title, 'SkillVault Guide')
               END as product_title,
               CASE WHEN o.subscription_plan_id IS NOT NULL THEN NULL ELSE p.slug END as product_slug
        FROM orders o
        JOIN users u ON u.id = o.user_id
        LEFT JOIN products p ON p.id = o.product_id
        LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
        ORDER BY o.created_at DESC
        LIMIT 200
      `).all();
      return json({ orders: ordersRes.results || [] });
    }

    if (path === '/api/admin/settings' && method === 'GET') {
      const admin = await resolveSessionUser(request, env, true);
      if (!admin) return json({ error: 'Administrator session required.' }, 401);
      const paystackCfg = await getPaystackConfig(env);
      const commPct = Number(await getSetting(env, 'affiliate_commission_pct', '30')) || 30;
      return json({
        settings: {
          ...(await getPublicSettings(env)),
          affiliate_commission_pct: commPct,
          platform_share_pct: Number((100 - commPct).toFixed(2)),
          affiliate_min_payout_ngn: Number(await getSetting(env, 'affiliate_min_payout_ngn', '5000')),
          affiliate_withdrawal_fee_pct: Number(await getSetting(env, 'affiliate_withdrawal_fee_pct', '1.5')),
          affiliate_withdrawal_fee_flat_ngn: Number(await getSetting(env, 'affiliate_withdrawal_fee_flat_ngn', '100')),
          affiliate_attribution_days: Number(await getSetting(env, 'affiliate_attribution_days', '30')),
          paystack_mode: paystackCfg.mode,
          paystack_live_confirmed: paystackCfg.liveConfirmed,
          paystack_transfers_enabled: paystackCfg.transfersEnabled,
          paystack_business_mode: paystackCfg.businessMode,
        },
        integrations: {
          geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
          paystackConfigured: paystackCfg.configured,
          paystackMode: paystackCfg.mode,
          paystackTestConfigured: paystackCfg.testConfigured,
          paystackLiveConfigured: paystackCfg.liveConfigured,
          firebaseConfigured: Boolean(env.FIREBASE_PROJECT_ID?.trim() || 'ageless-being-j4cnq'),
          firebaseProjectId: env.FIREBASE_PROJECT_ID || 'ageless-being-j4cnq',
          firebaseStorageBucket: env.FIREBASE_STORAGE_BUCKET || 'ageless-being-j4cnq.firebasestorage.app',
          r2BucketConfigured: Boolean(env.VAULT_BUCKET),
          adminEnvPasscodeConfigured: Boolean(env.ADMIN_PASSCODE?.trim()),
        },
      });
    }

    if (path === '/api/admin/settings' && method === 'PATCH') {
      const admin = await resolveSessionUser(request, env, true);
      if (!admin) return json({ error: 'Administrator session required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      if (body.brand_name) await setSetting(env, 'brand_name', String(body.brand_name).trim());
      if (body.tagline) await setSetting(env, 'tagline', String(body.tagline).trim());
      if (body.hero_headline) await setSetting(env, 'hero_headline', String(body.hero_headline).trim());
      if (body.hero_subheadline) await setSetting(env, 'hero_subheadline', String(body.hero_subheadline).trim());
      if (body.default_currency) await setSetting(env, 'default_currency', normalizeCurrency(body.default_currency));
      if (body.affiliate_commission_pct !== undefined) {
        const pct = Math.max(0, Math.min(80, Number(body.affiliate_commission_pct)));
        await setSetting(env, 'affiliate_commission_pct', String(pct));
        await setSetting(env, 'platform_share_pct', String(round2(100 - pct)));
      }
      if (body.affiliate_min_payout_ngn !== undefined) {
        await setSetting(env, 'affiliate_min_payout_ngn', String(Math.max(500, Number(body.affiliate_min_payout_ngn))));
      }
      if (body.affiliate_withdrawal_fee_pct !== undefined) {
        await setSetting(env, 'affiliate_withdrawal_fee_pct', String(Math.max(0, Math.min(20, Number(body.affiliate_withdrawal_fee_pct)))));
      }
      if (body.affiliate_withdrawal_fee_flat_ngn !== undefined) {
        await setSetting(
          env,
          'affiliate_withdrawal_fee_flat_ngn',
          String(Math.max(0, Math.min(5000, Number(body.affiliate_withdrawal_fee_flat_ngn))))
        );
      }
      return json({ ok: true });
    }

    if (path === '/api/admin/settings/paystack-mode' && method === 'PATCH') {
      const admin = await resolveSessionUser(request, env, true);
      if (!admin) return json({ error: 'Administrator session required.' }, 401);
      const body = (await request.json().catch(() => ({}))) as any;
      const requestedMode = body.mode === 'live' ? 'live' : 'test';
      if (requestedMode === 'live') {
        if (!body.confirmLive) {
          return json({ error: 'Explicit live-mode confirmation is required.' }, 400);
        }
        const liveSec = env.PAYSTACK_LIVE_SECRET_KEY?.trim() || (env.PAYSTACK_SECRET_KEY?.startsWith('sk_live_') ? env.PAYSTACK_SECRET_KEY : '');
        const livePub = env.PAYSTACK_LIVE_PUBLIC_KEY?.trim() || (env.PAYSTACK_PUBLIC_KEY?.startsWith('pk_live_') ? env.PAYSTACK_PUBLIC_KEY : '');
        if (!liveSec || !livePub) {
          return json({ error: 'PAYSTACK_LIVE_SECRET_KEY and PAYSTACK_LIVE_PUBLIC_KEY are not configured.' }, 400);
        }
        await setSetting(env, 'paystack_mode', 'live');
        await setSetting(env, 'paystack_live_confirmed', '1');
      } else {
        await setSetting(env, 'paystack_mode', 'test');
        await setSetting(env, 'paystack_live_confirmed', '0');
      }
      return json({ ok: true, paystack: await getPaystackConfig(env) });
    }

    return json({ error: `Route not implemented on Edge Worker: ${method} ${path}` }, 404);
  } catch (err: any) {
    return json({ error: err?.message || 'Cloudflare Worker execution error.' }, 500);
  }
}
