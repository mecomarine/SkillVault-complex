import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { db, getSetting, recordAuditLog, setSetting } from './server/db.ts';
import { ensureEducationalWorkbooksSeeded } from './server/catalog/workbooks-seed.ts';
import {
  ADMIN_SESSION_COOKIE,
  type AuthenticatedRequest,
  changeAdminPassword,
  claimInitialAdminPasscode,
  clearSessionCookie,
  createSession,
  createSignedDownloadToken,
  deleteSession,
  extractBearerOrCookie,
  hashPassword,
  hashToken,
  isAdminConfigured,
  isAdminRole,
  isSessionSecretEnvConfigured,
  isSuperAdminRole,
  parseCookies,
  requireAdmin,
  requireAuth,
  requireSuperAdmin,
  resolveConfinedPath,
  resolveUserFromToken,
  setSessionCookie,
  USER_SESSION_COOKIE,
  type UserRole,
  verifyAdminPasscode,
  verifyCsrfIfCookieAuth,
  verifyPassword,
  verifySignedDownloadToken,
} from './server/security.ts';
import {
  computeWordCountFromDigital,
  COVER_STORAGE_DIR,
  detectImageExtension,
  parseDigitalBookUpload,
  PDF_STORAGE_DIR,
  readDigitalContentFromDisk,
  saveDigitalContentToDisk,
  verifyPdfOnDisk,
  type DigitalBookPackage,
} from './server/storage.ts';
import {
  getFirebaseStatusSummary,
  isFirebaseConfigured,
  verifyFirebaseIdToken,
} from './server/firebase-auth.ts';
import {
  BATCH_DEFINITIONS,
  cleanupDuplicateCatalogRows,
  ensureCatalogBatchesSeeded,
  findBlueprintBySlug,
  generateAndSyncGuide,
  getCatalogBatchSyncStatus,
  syncAllCatalogBatches,
  syncAllCatalogPdfs,
  syncCatalogBatch,
  syncRemainingCatalogBatches,
} from './server/catalog/sync.ts';
import { ALL_CATALOG_BOOKS } from './server/catalog/all-books.ts';
import { validateBookQuality } from './server/catalog/validator.ts';
import { generateFullGuideManuscript, researchTopicWithGemini } from './server/gemini.ts';
import { renderGuidePdf } from './server/pdf-engine.ts';
import { CURRENCY_CODES, getProductPriceInCurrency, normalizeCurrency } from './src/lib/currencies.ts';
import type { CurrencyCode, QualityReport } from './src/types.ts';
import {
  ensureDefaultStorageProvider,
  ensureVaultDirectoryStructure,
  reconcileVaultInventory,
  resolveProductPdfPath,
  syncProductToVault,
} from './server/vault/vault-service.ts';
import { startBackupScheduler } from './server/vault/backup-service.ts';
import { markInterruptedExportJobsOnBoot } from './server/vault/export-service.ts';
import { ensureUniversityCurriculumSeeded } from './server/vault/university-seed.ts';
import { registerVaultAndPlatformRoutes, streamFileWithRange } from './server/vault/routes.ts';
import { registerPdfAndDocumentLibraryRoutes } from './server/vault/pdf-document-routes.ts';
import { searchInsideProductText } from './server/vault/pdf-intelligence.ts';
import {
  backfillHistoricalLedgerEntries,
  calculateWithdrawalBreakdown,
  getAllPaystackWebhookSecrets,
  getAffiliateLedgerSummary,
  getFinancialSummary,
  getPaystackRuntimeConfig,
  hasActiveUserSubscription,
  NIGERIAN_BANKS,
  processAdminPayoutAction,
  recordSaleLedgerEntries,
  requestAffiliateWithdrawal,
  validateNigerianBankDetails,
} from './server/finance/ledger.ts';
import { activateSubscriptionFromVerification, registerFinanceAndSubscriptionRoutes } from './server/finance/routes.ts';

// Ensure saved_products table exists separately from purchased library_access
db.exec(`
  CREATE TABLE IF NOT EXISTS saved_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, product_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );
`);

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function publishedFilter(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `
    ${p}publication_status = 'published'
    AND COALESCE(${p}is_archived, 0) = 0
    AND COALESCE(${p}deleted_at, '') = ''
    AND COALESCE(${p}quality_status, 'Published') = 'Published'
    AND (
      (COALESCE(${p}product_format, 'both') = 'pdf_guide' AND ${p}pdf_verified = 1)
      OR (COALESCE(${p}product_format, 'both') = 'digital_book' AND ${p}digital_reading_enabled = 1 AND (length(COALESCE(${p}digital_content_json, '')) > 10 OR length(COALESCE(${p}digital_filename, '')) > 0))
      OR (COALESCE(${p}product_format, 'both') = 'both' AND ${p}pdf_verified = 1 AND ${p}digital_reading_enabled = 1 AND (length(COALESCE(${p}digital_content_json, '')) > 10 OR length(COALESCE(${p}digital_filename, '')) > 0))
    )
  `;
}

const PUBLISHED_FILTER_SQL = publishedFilter();

const SUMMARY_SELECT_COLUMNS = `
  p.id, p.guide_number, p.slug, p.title, p.subtitle, p.tagline, p.author,
  p.category_slug, p.category_name, p.subcategory, p.subcollection, p.description,
  p.what_you_learn, p.who_is_it_for, p.chapters_outline,
  p.price_ngn, p.price_usd, p.price_gbp, p.currency, p.cover_image,
  p.cover_template, p.cover_palette, p.pdf_filename, p.pdf_size_bytes, p.pdf_page_count,
  p.pdf_verified, p.product_format, p.digital_filename, p.digital_reading_enabled,
  p.word_count, p.publication_status, p.generation_status, p.upload_status,
  p.download_verified_at, p.is_featured, p.is_free, p.quality_status, p.quality_report_json,
  p.batch_number, p.created_at, p.updated_at,
  COALESCE(p.content_rights_status, 'owned') as content_rights_status,
  p.publication_year, p.edition, p.course_tags, COALESCE(p.is_archived, 0) as is_archived,
  (SELECT d.doc_uid FROM documents d WHERE d.product_id = p.id LIMIT 1) as doc_uid,
  (SELECT d.folder_shelf FROM documents d WHERE d.product_id = p.id LIMIT 1) as folder_shelf,
  (SELECT d.processing_status FROM documents d WHERE d.product_id = p.id LIMIT 1) as processing_status,
  (SELECT d.is_scanned FROM documents d WHERE d.product_id = p.id LIMIT 1) as is_scanned,
  (SELECT d.ocr_status FROM documents d WHERE d.product_id = p.id LIMIT 1) as ocr_status,
  (SELECT d.sha256 FROM documents d WHERE d.product_id = p.id LIMIT 1) as vault_sha256,
  (length(COALESCE(p.digital_content_json, '')) > 10 OR length(COALESCE(p.digital_filename, '')) > 0) as has_digital_blob
`;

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
    subtitle: row.subtitle,
    tagline: row.tagline || row.subtitle || '',
    author: row.author || 'SkillVault Editorial',
    category_slug: row.category_slug,
    category_name: row.category_name,
    subcategory: row.subcategory || 'General',
    subcollection: row.subcollection || 'classic',
    description: row.description,
    what_you_learn: parseJsonSafe<string[]>(row.what_you_learn, []),
    who_is_it_for: parseJsonSafe<string[]>(row.who_is_it_for, []),
    chapters_outline: parseJsonSafe<any[]>(row.chapters_outline, []),
    sample_preview_text: summaryOnly ? '' : row.sample_preview_text || '',
    price_ngn: Number(row.price_ngn),
    price_usd: Number(row.price_usd),
    price_gbp: Number(row.price_gbp),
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
    quality_status: (row.quality_status || 'Published') as any,
    quality_report: parseJsonSafe<QualityReport | undefined>(row.quality_report_json, undefined),
    batch_number: Number(row.batch_number || 0),
    rating_avg: row.rating_avg ? Number(Number(row.rating_avg).toFixed(1)) : 0,
    rating_count: Number(row.rating_count || 0),
    content_rights_status: row.content_rights_status || 'owned',
    publication_year: row.publication_year ? Number(row.publication_year) : null,
    edition: row.edition || '1st Edition',
    course_tags: parseJsonSafe<string[]>(row.course_tags, []),
    is_archived: Boolean(row.is_archived),
    doc_uid: row.doc_uid || undefined,
    folder_shelf: row.folder_shelf || undefined,
    processing_status: row.processing_status || undefined,
    is_scanned: row.is_scanned !== undefined && row.is_scanned !== null ? Boolean(row.is_scanned) : undefined,
    ocr_status: row.ocr_status || undefined,
    vault_sha256: row.vault_sha256 || undefined,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function getCustomCurrencyRates(): Partial<Record<CurrencyCode, number>> {
  return parseJsonSafe<Partial<Record<CurrencyCode, number>>>(getSetting('currency_rates', '{}'), {});
}

function getPublicSettings() {
  const paystackCfg = getPaystackRuntimeConfig();
  const commPct = Number(getSetting('affiliate_commission_pct', '30')) || 30;
  return {
    brand_name: getSetting('brand_name', 'SkillVault'),
    tagline: getSetting('tagline', 'No Knowledge Is a Waste'),
    motto_heading: getSetting('motto_heading', 'NO KNOWLEDGE IS A WASTE'),
    motto_subheading: getSetting('motto_subheading', 'Learn Something. Build Something. Become Something.'),
    default_currency: normalizeCurrency(getSetting('default_currency', 'NGN')),
    supported_currencies: parseJsonSafe<CurrencyCode[]>(getSetting('supported_currencies', '[]'), CURRENCY_CODES),
    currency_rates: getCustomCurrencyRates() as Record<CurrencyCode, number>,
    hero_headline: getSetting('hero_headline', 'Practical knowledge. Built for real life.'),
    hero_subheadline: getSetting(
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

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

function ensureAdminSystemUser(): number {
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get() as
    | { id: number }
    | undefined;
  if (existing) return existing.id;

  const placeholderHash = hashPassword(crypto.randomBytes(24).toString('hex'));
  const res = db.prepare(`
    INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified)
    VALUES ('SkillVault Administrator', 'Admin', 'admin@skillvault.local', ?, 'admin', 'active', 'NGN', 1)
  `).run(placeholderHash);
  return Number(res.lastInsertRowid);
}

function finalizeVerifiedOrder(orderId: number): { order: any; granted: boolean; commissionCreated: boolean } {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as any;
  if (!order) {
    throw new Error('Order not found');
  }
  const alreadyCompleted = order.payment_status === 'completed';

  if (!alreadyCompleted) {
    db.prepare(`
      UPDATE orders
      SET payment_status = 'completed', verified_at = COALESCE(verified_at, datetime('now'))
      WHERE id = ?
    `).run(orderId);

    if (order.discount_code) {
      db.prepare(`
        UPDATE discounts
        SET uses_count = uses_count + 1
        WHERE UPPER(code) = UPPER(?)
      `).run(order.discount_code);
    }
  }

  // Idempotent library access grant
  const existingAccess = db.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?').get(
    order.user_id,
    order.product_id
  ) as { id: number } | undefined;

  let granted = false;
  if (!existingAccess) {
    db.prepare(`
      INSERT INTO library_access (user_id, product_id, order_id)
      VALUES (?, ?, ?)
    `).run(order.user_id, order.product_id, order.id);
    granted = true;
  }

  // Idempotent affiliate commission (30% admin-controlled rate, never self-referral) + Double-Entry Ledger
  let commissionCreated = false;
  let commAmountNgn = 0;
  let commPctUsed = 0;
  if (order.affiliate_id && Number(order.base_amount_ngn) > 0) {
    const affiliate = db.prepare('SELECT * FROM affiliates WHERE id = ? AND status = ?').get(
      order.affiliate_id,
      'active'
    ) as any;

    if (affiliate && affiliate.user_id !== order.user_id) {
      const existingComm = db.prepare('SELECT id, commission_pct, commission_amount_ngn FROM affiliate_commissions WHERE order_id = ?').get(order.id) as any;
      if (!existingComm) {
        const globalRate = Number(getSetting('affiliate_commission_pct', '30')) || 30;
        const rate = affiliate.custom_commission_pct !== null && affiliate.custom_commission_pct !== undefined
          ? Number(affiliate.custom_commission_pct)
          : globalRate;
        const commissionAmountNgn = Number(((Number(order.base_amount_ngn) * rate) / 100).toFixed(2));
        db.prepare(`
          INSERT INTO affiliate_commissions (
            affiliate_id, order_id, buyer_user_id, order_amount_ngn, commission_pct, commission_amount_ngn, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'approved')
        `).run(affiliate.id, order.id, order.user_id, Number(order.base_amount_ngn), rate, commissionAmountNgn);
        commissionCreated = true;
        commAmountNgn = commissionAmountNgn;
        commPctUsed = rate;
      } else {
        commAmountNgn = Number(existingComm.commission_amount_ngn || 0);
        commPctUsed = Number(existingComm.commission_pct || 0);
      }
    }
  }

  recordSaleLedgerEntries({
    orderId: order.id,
    grossNgn: Number(order.base_amount_ngn),
    affiliateId: commAmountNgn > 0 ? order.affiliate_id : null,
    commissionPct: commPctUsed,
    commissionNgn: commAmountNgn,
  });

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  return { order: updated, granted, commissionCreated };
}

function getOptionalUser(req: Request) {
  const token = extractBearerOrCookie(req, USER_SESSION_COOKIE) || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE);
  const user = resolveUserFromToken(token);
  if (!user || user.status === 'suspended') return null;
  return user;
}

async function startServer() {
  ensureCatalogBatchesSeeded();
  ensureVaultDirectoryStructure();
  ensureDefaultStorageProvider();
  markInterruptedExportJobsOnBoot();

  const app = express();
  app.set('trust proxy', 1);

  // Paystack webhook requires raw body BEFORE JSON parsing (with Test/Live HMAC-SHA512 + Idempotency)
  app.post('/api/payments/paystack/webhook', express.raw({ type: 'application/json' }), (req: Request, res: Response) => {
    const secrets = getAllPaystackWebhookSecrets();
    if (secrets.length === 0) {
      res.status(503).json({ error: 'Paystack secret key not configured' });
      return;
    }
    const sig = String(req.headers['x-paystack-signature'] || '');
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    const sigBuf = Buffer.from(sig);

    const signatureValid = secrets.some((secret) => {
      const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
      const expBuf = Buffer.from(expected);
      return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    });

    if (!signatureValid) {
      res.status(401).json({ error: 'Invalid Paystack webhook signature' });
      return;
    }

    try {
      const event = JSON.parse(rawBody.toString('utf8'));
      const eventType = String(event?.event || 'unknown');
      const reference = String(event?.data?.reference || event?.data?.subscription_code || '');
      const eventId = event?.data?.id ? String(event.data.id) : '';
      const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
      const eventKey = `${eventType}:${reference || eventId || payloadHash}`;

      const alreadyProcessed = db.prepare('SELECT id FROM webhook_events WHERE event_key = ?').get(eventKey);
      if (alreadyProcessed) {
        res.json({ received: true, duplicateIgnored: true });
        return;
      }

      if (eventType === 'charge.success' && reference) {
        const order = db.prepare('SELECT * FROM orders WHERE payment_reference = ?').get(reference) as any;
        if (order && Number(event?.data?.amount || 0) >= Math.round(Number(order.amount) * 100)) {
          if (order.subscription_plan_id) {
            activateSubscriptionFromVerification({
              reference,
              paystackCustomerCode: event?.data?.customer?.customer_code || '',
              paystackSubscriptionCode: event?.data?.plan_object?.plan_code || '',
            });
          } else {
            finalizeVerifiedOrder(order.id);
          }
        }
      } else if (eventType === 'charge.failed' && reference) {
        db.prepare("UPDATE orders SET payment_status = 'failed' WHERE payment_reference = ? AND payment_status = 'pending'").run(reference);
      } else if (eventType === 'subscription.create' && event?.data?.subscription_code) {
        const subCode = String(event.data.subscription_code);
        const custCode = String(event?.data?.customer?.customer_code || '');
        const customerEmail = String(event?.data?.customer?.email || '').trim().toLowerCase();
        const planCode = String(event?.data?.plan?.plan_code || '');
        if (customerEmail) {
          const targetUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(customerEmail) as { id: number } | undefined;
          if (targetUser) {
            db.prepare(`
              UPDATE user_subscriptions
              SET paystack_subscription_code = ?,
                  paystack_customer_code = COALESCE(NULLIF(?, ''), paystack_customer_code),
                  auto_renew = 1,
                  updated_at = datetime('now')
              WHERE id = (
                SELECT us.id
                FROM user_subscriptions us
                LEFT JOIN subscription_plans sp ON sp.id = us.plan_id
                WHERE us.user_id = ?
                  AND (? = '' OR sp.paystack_plan_code = ?)
                ORDER BY us.id DESC
                LIMIT 1
              )
            `).run(subCode, custCode, targetUser.id, planCode, planCode);
          }
        }
      } else if (eventType === 'subscription.disable' && event?.data?.subscription_code) {
        db.prepare("UPDATE user_subscriptions SET status = 'non_renewing', auto_renew = 0, updated_at = datetime('now') WHERE paystack_subscription_code = ?").run(
          String(event.data.subscription_code)
        );
      } else if (eventType === 'invoice.payment_succeeded' && event?.data?.subscription?.subscription_code) {
        const subCode = String(event.data.subscription.subscription_code);
        const existingSub = db
          .prepare(`
            SELECT us.*, sp.interval as plan_interval
            FROM user_subscriptions us
            JOIN subscription_plans sp ON sp.id = us.plan_id
            WHERE us.paystack_subscription_code = ?
            ORDER BY us.id DESC LIMIT 1
          `)
          .get(subCode) as any;
        const durationDays = existingSub?.plan_interval === 'annual' ? 365 : 30;
        const baseMs = existingSub?.current_period_end
          ? Math.max(Date.now(), new Date(existingSub.current_period_end).getTime())
          : Date.now();
        const nextEnd = new Date(baseMs + durationDays * 24 * 60 * 60 * 1000).toISOString();
        db.prepare("UPDATE user_subscriptions SET status = 'active', current_period_end = ?, updated_at = datetime('now') WHERE paystack_subscription_code = ?").run(
          nextEnd,
          subCode
        );
      }

      db.prepare(`
        INSERT OR IGNORE INTO webhook_events (provider, event_key, event_type, reference, status, payload_hash)
        VALUES ('paystack', ?, ?, ?, 'processed', ?)
      `).run(eventKey, eventType, reference, payloadHash);

      res.json({ received: true });
    } catch {
      res.status(400).json({ error: 'Malformed webhook payload' });
    }
  });

  app.use(express.json({ limit: '120mb' }));
  app.use('/api', verifyCsrfIfCookieAuth);

  // =========================================================================
  // COVERS, HEALTH & BOOTSTRAP
  // =========================================================================
  app.get('/api/covers/:filename', (req, res) => {
    try {
      const target = resolveConfinedPath(COVER_STORAGE_DIR, req.params.filename);
      if (!fs.existsSync(target)) {
        res.status(404).end();
        return;
      }
      res.sendFile(target);
    } catch {
      res.status(400).end();
    }
  });

  app.get('/api/health', (_req, res) => {
    const counts = db
      .prepare(`SELECT COUNT(*) as total, SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published FROM products`)
      .get() as { total: number; published: number };
    res.json({ status: 'ok', productsTotal: counts.total, productsPublished: counts.published });
  });

  app.get('/api/bootstrap', (req, res) => {
    const user = getOptionalUser(req);
    const categoriesRaw = db
      .prepare(`
        SELECT c.*, COUNT(p.id) as product_count
        FROM categories c
        LEFT JOIN products p ON p.category_slug = c.slug AND ${publishedFilter('p')}
        GROUP BY c.id
        ORDER BY c.sort_order ASC
      `)
      .all() as any[];

    const subcatRows = db
      .prepare(`
        SELECT category_slug, subcategory, COUNT(*) as count
        FROM products p
        WHERE ${publishedFilter('p')}
        GROUP BY category_slug, subcategory
        ORDER BY count DESC, subcategory ASC
      `)
      .all() as Array<{ category_slug: string; subcategory: string; count: number }>;

    const subcatByCat = new Map<string, Array<{ name: string; count: number }>>();
    for (const row of subcatRows) {
      if (!row.subcategory) continue;
      const arr = subcatByCat.get(row.category_slug) || [];
      arr.push({ name: row.subcategory, count: Number(row.count) });
      subcatByCat.set(row.category_slug, arr);
    }

    const categories = categoriesRaw.map((c) => ({
      ...c,
      product_count: Number(c.product_count || 0),
      subcategories: subcatByCat.get(c.slug) || [],
    }));

    const featuredProducts = db
      .prepare(`
        SELECT ${SUMMARY_SELECT_COLUMNS},
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        WHERE ${publishedFilter('p')}
        ORDER BY p.is_featured DESC, p.guide_number ASC, p.id DESC
        LIMIT 24
      `)
      .all()
      .map((r) => serializeProduct(r, true));

    const wealthStories = db
      .prepare(`
        SELECT ${SUMMARY_SELECT_COLUMNS},
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        WHERE ${publishedFilter('p')}
          AND (p.category_slug = 'wealth-stories-billionaire-journeys' OR COALESCE(p.subcollection, '') = 'wealth_stories')
        ORDER BY p.is_featured DESC, p.guide_number ASC, p.id ASC
        LIMIT 30
      `)
      .all()
      .map((r) => serializeProduct(r, true));

    const agg = db
      .prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') IN ('pdf_guide','both') AND pdf_verified = 1 THEN 1 ELSE 0 END) as pdf_guides,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') IN ('digital_book','both') AND digital_reading_enabled = 1 THEN 1 ELSE 0 END) as digital_books,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'pdf_guide' THEN 1 ELSE 0 END) as pdf_only,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'digital_book' THEN 1 ELSE 0 END) as digital_only,
          SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'both' THEN 1 ELSE 0 END) as both_formats,
          SUM(CASE WHEN COALESCE(deleted_at, '') = '' AND (quality_status != 'Published' OR publication_status != 'published') THEN 1 ELSE 0 END) as awaiting_review,
          SUM(CASE WHEN COALESCE(deleted_at, '') = '' AND quality_status = 'Missing File' THEN 1 ELSE 0 END) as missing_files
        FROM products
      `)
      .get() as any;

    const cookies = parseCookies(req.headers.cookie);
    const refCode = cookies['sv_ref'] || null;

    let ownedProductIds: number[] = [];
    let savedProductIds: number[] = [];
    if (user) {
      ownedProductIds = (
        db.prepare('SELECT product_id FROM library_access WHERE user_id = ?').all(user.id) as Array<{ product_id: number }>
      ).map((r) => r.product_id);
      savedProductIds = (
        db.prepare('SELECT product_id FROM saved_products WHERE user_id = ?').all(user.id) as Array<{ product_id: number }>
      ).map((r) => r.product_id);
    }

    const managedDocsRow = db
      .prepare("SELECT COUNT(*) as cnt FROM managed_documents WHERE is_deleted = 0 AND publication_status = 'published'")
      .get() as { cnt: number };

    res.json({
      categories,
      products: featuredProducts,
      featuredProducts,
      wealthStories,
      catalogCounts: {
        total: Number(agg.total || 0),
        published: Number(agg.published || 0),
        pdfGuides: Number(agg.pdf_guides || 0),
        digitalBooks: Number(agg.digital_books || 0),
        pdfOnlyCount: Number(agg.pdf_only || 0),
        digitalOnlyCount: Number(agg.digital_only || 0),
        bothFormatsCount: Number(agg.both_formats || 0),
        standaloneDocuments: Number(managedDocsRow?.cnt || 0),
        awaitingReview: Number(agg.awaiting_review || 0),
        missingFilesCount: Number(agg.missing_files || 0),
        wealthStoriesCount: wealthStories.length,
        plannedLibraryTarget: ALL_CATALOG_BOOKS.length,
      },
      publicSettings: getPublicSettings(),
      user: user
        ? {
            id: user.id,
            name: user.name,
            nickname: user.nickname || user.name.split(' ')[0],
            email: user.email,
            role: user.role,
            status: user.status,
            preferred_currency: normalizeCurrency(user.preferred_currency),
            email_verified: Boolean(user.email_verified),
            created_at: user.created_at,
          }
        : null,
      ownedProductIds,
      savedProductIds,
      activeReferralCode: refCode,
      adminConfigured: isAdminConfigured(),
    });
  });

  // =========================================================================
  // PUBLIC CATALOG, PAGE-1 SAMPLE & REVIEWS
  // =========================================================================
  app.get('/api/products', (req, res) => {
    const category = String(req.query.category || '').trim();
    const subcategory = String(req.query.subcategory || '').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const format = String(req.query.format || 'all').trim();
    const sort = String(req.query.sort || 'popular').trim();
    const featured = req.query.featured === '1';
    const freeOnly = req.query.freeOnly === '1';
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    const academicLevel = String(req.query.academicLevel || '').trim();
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(60, Math.max(1, Number.parseInt(String(req.query.limit || '24'), 10) || 24));
    const offset = (page - 1) * limit;

    let whereSql = ` WHERE ${publishedFilter('p')} `;
    const params: any[] = [];
    if (category && category !== 'all') {
      whereSql += ` AND p.category_slug = ?`;
      params.push(category);
    }
    if (subcategory && subcategory !== 'all') {
      whereSql += ` AND p.subcategory = ?`;
      params.push(subcategory);
    }
    if (format === 'pdf_guide') {
      whereSql += ` AND COALESCE(p.product_format, 'both') IN ('pdf_guide', 'both') AND p.pdf_verified = 1`;
    } else if (format === 'digital_book') {
      whereSql += ` AND COALESCE(p.product_format, 'both') IN ('digital_book', 'both') AND p.digital_reading_enabled = 1`;
    } else if (format === 'pdf_only') {
      whereSql += ` AND COALESCE(p.product_format, 'both') = 'pdf_guide'`;
    } else if (format === 'digital_only') {
      whereSql += ` AND COALESCE(p.product_format, 'both') = 'digital_book'`;
    } else if (format === 'both') {
      whereSql += ` AND COALESCE(p.product_format, 'both') = 'both'`;
    }
    if (featured) {
      whereSql += ` AND p.is_featured = 1`;
    }
    if (freeOnly) {
      whereSql += ` AND (p.is_free = 1 OR p.price_ngn = 0)`;
    }
    if (courseId && Number.isInteger(courseId)) {
      whereSql += ` AND EXISTS (SELECT 1 FROM course_recommendations cr WHERE cr.product_id = p.id AND cr.course_id = ?)`;
      params.push(courseId);
    }
    if (academicLevel && academicLevel !== 'all') {
      whereSql += ` AND EXISTS (SELECT 1 FROM course_recommendations cr JOIN courses c ON c.id = cr.course_id WHERE cr.product_id = p.id AND c.academic_level = ?)`;
      params.push(academicLevel);
    }
    if (search) {
      whereSql += ` AND (
        LOWER(p.title) LIKE ? OR LOWER(p.subtitle) LIKE ? OR LOWER(p.description) LIKE ?
        OR LOWER(p.category_name) LIKE ? OR LOWER(p.subcategory) LIKE ? OR LOWER(p.author) LIKE ?
        OR LOWER(COALESCE(p.course_tags, '')) LIKE ? OR LOWER(COALESCE(p.edition, '')) LIKE ?
        OR EXISTS (SELECT 1 FROM documents d WHERE d.product_id = p.id AND (LOWER(d.doc_uid) LIKE ? OR LOWER(d.original_filename) LIKE ?))
        OR EXISTS (SELECT 1 FROM extracted_text et WHERE et.product_id = p.id AND LOWER(et.text_content) LIKE ?)
      )`;
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like, like, like, like, like);
    }

    let orderClause = `ORDER BY p.is_featured DESC, p.guide_number ASC, p.id DESC`;
    if (sort === 'newest') orderClause = `ORDER BY p.guide_number DESC, p.id DESC`;
    else if (sort === 'price_asc') orderClause = `ORDER BY p.is_free DESC, p.price_ngn ASC, p.guide_number ASC`;
    else if (sort === 'price_desc') orderClause = `ORDER BY p.price_ngn DESC, p.guide_number ASC`;
    else if (sort === 'words_desc') orderClause = `ORDER BY p.word_count DESC, p.guide_number ASC`;
    else if (sort === 'title') orderClause = `ORDER BY LOWER(p.title) ASC`;

    const countRow = db.prepare(`SELECT COUNT(*) as total FROM products p ${whereSql}`).get(...params) as { total: number };
    const total = Number(countRow?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const sql = `
      SELECT ${SUMMARY_SELECT_COLUMNS},
             (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
             (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
      FROM products p
      ${whereSql}
      ${orderClause}
      LIMIT ? OFFSET ?
    `;
    const items = db
      .prepare(sql)
      .all(...params, limit, offset)
      .map((r) => {
        const s = serializeProduct(r, true);
        if (search && search.length >= 2) {
          const hits = searchInsideProductText(s.id, search, 1);
          if (hits.length > 0) {
            return { ...s, search_match: hits[0] };
          }
        }
        return s;
      });

    res.json({
      products: items,
      items,
      total,
      page,
      pageSize: limit,
      totalPages,
    });
  });

  app.get('/api/products/:slug/sample', (req, res) => {
    const row = db.prepare(`SELECT * FROM products WHERE slug = ? AND ${PUBLISHED_FILTER_SQL}`).get(req.params.slug) as any;
    if (!row) {
      res.status(404).json({ error: 'Book sample not found.' });
      return;
    }
    const serialized = serializeProduct(row);
    const ch1 = serialized.chapters_outline[0];
    const sampleLines = String(serialized.sample_preview_text || '')
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);

    res.json({
      product: serialized,
      freeSample: {
        hook: serialized.tagline || serialized.subtitle || serialized.title,
        introParagraphs: sampleLines.slice(0, 2).length > 0 ? sampleLines.slice(0, 2) : [serialized.description],
        firstChapterHeading: ch1 ? `Chapter 1: ${ch1.title}` : 'Opening Chapter Preview',
        firstChapterExcerpt:
          ch1
            ? [ch1.summary, ...(ch1.keyTakeaways || []).slice(0, 3)].filter(Boolean)
            : sampleLines.slice(2),
        keyInsight: serialized.what_you_learn[0] || ch1?.keyTakeaways?.[0] || 'Actionable implementation guide ready for immediate use.',
        pageNote: `Free Page-1 Preview · Complete edition includes ${serialized.pdf_page_count > 0 ? `${serialized.pdf_page_count} PDF pages` : `${serialized.word_count.toLocaleString()} words`} and instant library access.`,
      },
    });
  });

  app.get('/api/products/:slug', (req, res) => {
    const row = db
      .prepare(`
        SELECT p.*,
               (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id) as rating_avg,
               (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) as rating_count
        FROM products p
        WHERE p.slug = ? AND ${PUBLISHED_FILTER_SQL}
      `)
      .get(req.params.slug) as any;
    if (!row) {
      res.status(404).json({ error: 'Guide not found or not published yet.' });
      return;
    }

    const reviews = db
      .prepare(`
        SELECT r.id, r.product_id, r.user_id, u.name as user_name, r.rating, r.comment, r.verified_purchase, r.created_at
        FROM reviews r
        JOIN users u ON u.id = r.user_id
        WHERE r.product_id = ?
        ORDER BY r.created_at DESC
      `)
      .all(row.id)
      .map((r: any) => ({ ...r, verified_purchase: Boolean(r.verified_purchase) }));

    const user = getOptionalUser(req);
    let hasAccess = Boolean(row.is_free || Number(row.price_ngn) <= 0);
    let isSaved = false;
    if (user) {
      if (isAdminRole(user.role)) {
        hasAccess = true;
      } else {
        const owned = Boolean(
          db.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?').get(user.id, row.id)
        );
        const subActive = hasActiveUserSubscription(user.id).active;
        if (owned || subActive) hasAccess = true;
      }
      isSaved = Boolean(
        db.prepare('SELECT id FROM saved_products WHERE user_id = ? AND product_id = ?').get(user.id, row.id)
      );
      db.prepare(`
        INSERT INTO reading_history (user_id, product_id, last_action, viewed_at)
        VALUES (?, ?, 'viewed', datetime('now'))
        ON CONFLICT(user_id, product_id) DO UPDATE SET
          last_action = CASE WHEN reading_history.last_action = 'downloaded' THEN 'downloaded' ELSE 'viewed' END,
          viewed_at = datetime('now')
      `).run(user.id, row.id);
    }

    const documentMeta = db
      .prepare(`
        SELECT doc_uid, folder_shelf, original_filename, sha256, file_size_bytes, page_count,
               processing_status, is_scanned, ocr_status, extracted_title, extracted_author,
               extracted_year, extraction_method, content_rights_status
        FROM documents WHERE product_id = ? LIMIT 1
      `)
      .get(row.id) as any;

    const matchedCourses = db
      .prepare(`
        SELECT c.id, c.code, c.title, c.academic_level, c.department, c.faculty,
               cr.match_type, cr.is_official_verified,
               u.name as university_name, u.short_name as university_short
        FROM course_recommendations cr
        JOIN courses c ON c.id = cr.course_id
        LEFT JOIN universities u ON u.id = c.university_id
        WHERE cr.product_id = ?
        ORDER BY cr.is_official_verified DESC, c.code ASC
      `)
      .all(row.id)
      .map((c: any) => ({ ...c, is_official_verified: Boolean(c.is_official_verified) }));

    res.json({
      product: serializeProduct(row),
      reviews,
      hasAccess,
      isSaved,
      documentMeta: documentMeta || null,
      matchedCourses,
    });
  });

  app.post('/api/reviews', requireAuth, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.body?.productId);
    const rating = Number(req.body?.rating);
    const comment = String(req.body?.comment || '').trim();

    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ error: 'Invalid product.' });
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be between 1 and 5.' });
      return;
    }
    if (comment.length < 8) {
      res.status(400).json({ error: 'Please write at least 8 characters for your review.' });
      return;
    }

    const owns = db.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?').get(req.user!.id, productId);
    if (!owns) {
      res.status(403).json({ error: 'Only verified purchasers who own this guide can leave a review.' });
      return;
    }

    db.prepare(`
      INSERT INTO reviews (product_id, user_id, rating, comment, verified_purchase)
      VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(product_id, user_id) DO UPDATE SET
        rating = excluded.rating,
        comment = excluded.comment,
        created_at = datetime('now')
    `).run(productId, req.user!.id, rating, comment);

    res.json({ ok: true });
  });

  // =========================================================================
  // AUTHENTICATION
  // =========================================================================
  app.post('/api/auth/register', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const nicknameRaw = String(req.body?.nickname || '').trim();
    const nickname = (nicknameRaw || name.split(' ')[0] || 'Reader').slice(0, 28);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirmPassword ?? password);
    const acceptTerms = Boolean(req.body?.acceptTerms);
    const preferredCurrency = normalizeCurrency(req.body?.preferredCurrency || 'NGN');

    if (name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password confirmation does not match.' });
      return;
    }
    if (!acceptTerms) {
      res.status(400).json({ error: 'You must accept the Terms & Conditions to register.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const pwHash = hashPassword(password);
    const info = db
      .prepare(`
        INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified)
        VALUES (?, ?, ?, ?, 'customer', 'active', ?, 1)
      `)
      .run(name, nickname, email, pwHash, preferredCurrency);

    const userId = Number(info.lastInsertRowid);
    const user = db
      .prepare('SELECT id, name, nickname, email, role, status, preferred_currency, email_verified, created_at FROM users WHERE id = ?')
      .get(userId) as any;
    const rawToken = createSession(userId, 'customer', 14);
    setSessionCookie(res, USER_SESSION_COOKIE, rawToken, 14 * 24 * 3600);

    res.status(201).json({
      user: { ...user, nickname: user.nickname || user.name.split(' ')[0], email_verified: Boolean(user.email_verified) },
      token: rawToken,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const rememberMe = Boolean(req.body?.rememberMe);

    const row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as any;
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (row.status === 'suspended') {
      res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
      return;
    }

    const ttlDays = rememberMe ? 30 : 7;
    const sessionRole: UserRole = isAdminRole(row.role) ? (row.role as UserRole) : row.role === 'affiliate' ? 'affiliate' : 'customer';
    const rawToken = createSession(row.id, sessionRole, ttlDays);
    setSessionCookie(res, USER_SESSION_COOKIE, rawToken, ttlDays * 24 * 3600);

    res.json({
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
        preferred_currency: normalizeCurrency(row.preferred_currency),
        email_verified: Boolean(row.email_verified),
        created_at: row.created_at,
      },
      token: rawToken,
    });
  });

  app.post('/api/auth/firebase', async (req, res) => {
    try {
      const idToken = String(req.body?.idToken || '').trim();
      const preferredCurrency = normalizeCurrency(req.body?.preferredCurrency || 'NGN');
      const rememberMe = Boolean(req.body?.rememberMe ?? true);
      if (!idToken) {
        res.status(400).json({ error: 'Missing Firebase ID token.' });
        return;
      }
      if (!isFirebaseConfigured()) {
        res.status(503).json({ error: 'Firebase Authentication is not configured.' });
        return;
      }

      const decoded = await verifyFirebaseIdToken(idToken);
      const firebaseUid = String(decoded.uid || '').trim();
      const email = String(decoded.email || '').trim().toLowerCase();
      if (!firebaseUid || !email) {
        res.status(400).json({ error: 'Firebase account must include a verified email address.' });
        return;
      }

      const emailVerified = Boolean(decoded.email_verified);
      const isBootstrapOwner = email === 'egbosionuanthonia@gmail.com' && emailVerified;
      const displayName = String(decoded.name || email.split('@')[0] || 'SkillVault Reader').trim().slice(0, 120);
      const nickname = displayName.split(' ')[0] || 'Reader';

      let userRow =
        (db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(firebaseUid) as any) ||
        (db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as any);

      if (!userRow) {
        const placeholderPw = hashPassword(crypto.randomBytes(24).toString('hex'));
        const assignedRole: UserRole = isBootstrapOwner ? 'super_admin' : 'customer';
        const ins = db
          .prepare(`
            INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified, firebase_uid)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
          `)
          .run(displayName, nickname, email, placeholderPw, assignedRole, preferredCurrency, emailVerified ? 1 : 0, firebaseUid);
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(ins.lastInsertRowid)) as any;
      } else {
        if (userRow.status === 'suspended') {
          res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
          return;
        }
        const nextRole: UserRole = isBootstrapOwner ? 'super_admin' : (userRow.role as UserRole);
        db.prepare(`
          UPDATE users
          SET firebase_uid = COALESCE(NULLIF(firebase_uid, ''), ?),
              name = COALESCE(NULLIF(name, ''), ?),
              email_verified = CASE WHEN ? = 1 THEN 1 ELSE email_verified END,
              role = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(firebaseUid, displayName, emailVerified ? 1 : 0, nextRole, userRow.id);
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id) as any;
      }

      const ttlDays = rememberMe ? 30 : 7;
      const sessionRole: UserRole = isAdminRole(userRow.role)
        ? (userRow.role as UserRole)
        : userRow.role === 'affiliate'
        ? 'affiliate'
        : 'customer';
      const rawToken = createSession(userRow.id, sessionRole, ttlDays);
      setSessionCookie(res, USER_SESSION_COOKIE, rawToken, ttlDays * 24 * 3600);

      res.json({
        user: {
          id: userRow.id,
          name: userRow.name,
          nickname: userRow.nickname || String(userRow.name || '').split(' ')[0],
          email: userRow.email,
          role: userRow.role,
          status: userRow.status,
          preferred_currency: normalizeCurrency(userRow.preferred_currency),
          email_verified: Boolean(userRow.email_verified),
          created_at: userRow.created_at,
        },
        token: rawToken,
      });
    } catch (err: any) {
      res.status(401).json({ error: err?.message || 'Firebase token verification failed.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerOrCookie(req, USER_SESSION_COOKIE);
    if (token) deleteSession(token);
    clearSessionCookie(res, USER_SESSION_COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getOptionalUser(req);
    res.json({
      user: user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            status: user.status,
            preferred_currency: normalizeCurrency(user.preferred_currency),
            email_verified: Boolean(user.email_verified),
            created_at: user.created_at,
          }
        : null,
    });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name || req.user!.name).trim();
    const preferredCurrency = normalizeCurrency(req.body?.preferredCurrency || req.user!.preferred_currency);
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (name.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters.' });
      return;
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string };
      if (!currentPassword || !verifyPassword(currentPassword, userRow.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      db.prepare(`
        UPDATE users SET name = ?, preferred_currency = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?
      `).run(name, preferredCurrency, hashPassword(newPassword), req.user!.id);
    } else {
      db.prepare(`
        UPDATE users SET name = ?, preferred_currency = ?, updated_at = datetime('now') WHERE id = ?
      `).run(name, preferredCurrency, req.user!.id);
    }

    const updated = db
      .prepare('SELECT id, name, email, role, status, preferred_currency, email_verified, created_at FROM users WHERE id = ?')
      .get(req.user!.id) as any;

    res.json({ user: { ...updated, email_verified: Boolean(updated.email_verified) } });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const user = db.prepare('SELECT id, name, email FROM users WHERE LOWER(email) = ?').get(email) as any;
    if (user) {
      const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      db.prepare(`
        UPDATE users SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?
      `).run(hashToken(resetCode), expiresAt, user.id);

      // Log support notice so Admin can assist if automated email transport is not configured
      db.prepare(`
        INSERT INTO support_tickets (user_id, name, email, subject, category, message, status)
        VALUES (?, ?, ?, 'Password Reset Assistance Request', 'general', 'User requested a password reset. Issue a one-time recovery code from User Management if automated SMTP is not active.', 'open')
      `).run(user.id, user.name, user.email);
    }

    res.json({
      ok: true,
      message:
        'If an account matches that email, a password reset request has been logged. Enter your recovery code below once received from email or SkillVault support.',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const resetCode = String(req.body?.resetCode || '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!email || !resetCode || newPassword.length < 8 || newPassword !== confirmPassword) {
      res.status(400).json({ error: 'Provide a valid email, recovery code, and matching 8+ character password.' });
      return;
    }

    const row = db.prepare('SELECT id, reset_token_hash, reset_token_expires_at FROM users WHERE LOWER(email) = ?').get(email) as any;
    if (!row || !row.reset_token_hash || !row.reset_token_expires_at) {
      res.status(400).json({ error: 'Invalid or expired password recovery code.' });
      return;
    }
    if (new Date(row.reset_token_expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'This recovery code has expired. Please request a new one.' });
      return;
    }
    const providedHash = Buffer.from(hashToken(resetCode));
    const storedHash = Buffer.from(row.reset_token_hash);
    if (providedHash.length !== storedHash.length || !crypto.timingSafeEqual(providedHash, storedHash)) {
      res.status(400).json({ error: 'Invalid password recovery code.' });
      return;
    }

    db.prepare(`
      UPDATE users
      SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = datetime('now')
      WHERE id = ?
    `).run(hashPassword(newPassword), row.id);

    res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
  });

  // =========================================================================
  // CUSTOMER LIBRARY, SAVED GUIDES & SECURE DOWNLOADS
  // =========================================================================
  app.get('/api/library', requireAuth, (req: AuthenticatedRequest, res) => {
    const ownedRows = db
      .prepare(`
        SELECT la.id as access_id, la.product_id, la.order_id, la.granted_at, la.download_count, la.last_downloaded_at, la.is_saved, la.reading_progress_pct,
               p.*
        FROM library_access la
        JOIN products p ON p.id = la.product_id
        WHERE la.user_id = ?
        ORDER BY la.granted_at DESC
      `)
      .all(req.user!.id) as any[];

    const items = ownedRows.map((row) => ({
      access_id: row.access_id,
      product_id: row.product_id,
      order_id: row.order_id,
      granted_at: row.granted_at,
      download_count: row.download_count,
      last_downloaded_at: row.last_downloaded_at,
      is_saved: Boolean(row.is_saved),
      reading_progress_pct: row.reading_progress_pct,
      product: serializeProduct(row),
    }));

    const savedProducts = db
      .prepare(`
        SELECT ${SUMMARY_SELECT_COLUMNS}
        FROM saved_products sp
        JOIN products p ON p.id = sp.product_id
        WHERE sp.user_id = ? AND ${publishedFilter('p')}
        ORDER BY sp.created_at DESC
      `)
      .all(req.user!.id)
      .map((r) => serializeProduct(r, true));

    const orders = db
      .prepare(`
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
      .all(req.user!.id);

    const recentlyViewed = db
      .prepare(`
        SELECT rh.last_action, rh.viewed_at, ${SUMMARY_SELECT_COLUMNS}
        FROM reading_history rh
        JOIN products p ON p.id = rh.product_id
        WHERE rh.user_id = ? AND ${publishedFilter('p')}
        ORDER BY rh.viewed_at DESC
        LIMIT 12
      `)
      .all(req.user!.id)
      .map((r: any) => ({
        last_action: r.last_action,
        viewed_at: r.viewed_at,
        product: serializeProduct(r, true),
      }));

    const downloadHistory = db
      .prepare(`
        SELECT dal.id, dal.access_method, dal.created_at, p.id as product_id, p.slug as product_slug,
               p.title as product_title, p.pdf_filename, p.category_name
        FROM document_access_logs dal
        JOIN products p ON p.id = dal.product_id
        WHERE dal.user_id = ?
        ORDER BY dal.created_at DESC
        LIMIT 50
      `)
      .all(req.user!.id);

    const standaloneDocsRow = db
      .prepare("SELECT COUNT(*) as cnt FROM managed_documents WHERE is_deleted = 0 AND publication_status = 'published'")
      .get() as { cnt: number };

    res.json({
      items,
      savedProducts,
      orders,
      recentlyViewed,
      downloadHistory,
      standaloneDocumentsCount: Number(standaloneDocsRow?.cnt || 0),
    });
  });

  app.post('/api/library/:productId/save', requireAuth, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ error: 'Invalid product ID.' });
      return;
    }
    const exists = db.prepare('SELECT id FROM saved_products WHERE user_id = ? AND product_id = ?').get(req.user!.id, productId);
    if (exists) {
      db.prepare('DELETE FROM saved_products WHERE user_id = ? AND product_id = ?').run(req.user!.id, productId);
      res.json({ saved: false });
    } else {
      db.prepare('INSERT INTO saved_products (user_id, product_id) VALUES (?, ?)').run(req.user!.id, productId);
      res.json({ saved: true });
    }
  });

  app.patch('/api/library/:productId/progress', requireAuth, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const pct = Math.max(0, Math.min(100, Number(req.body?.readingProgressPct || 0)));
    db.prepare('UPDATE library_access SET reading_progress_pct = ? WHERE user_id = ? AND product_id = ?').run(
      pct,
      req.user!.id,
      productId
    );
    res.json({ ok: true, readingProgressPct: pct });
  });

  app.post('/api/library/:productId/claim-free', requireAuth, (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.productId);
    const product = db
      .prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
      .get(productId) as any;
    if (!product) {
      res.status(404).json({ error: 'Guide not found.' });
      return;
    }
    if (!product.is_free && Number(product.price_ngn) > 0) {
      res.status(403).json({ error: 'This guide requires checkout payment before access is granted.' });
      return;
    }
    db.prepare(`
      INSERT INTO library_access (user_id, product_id)
      VALUES (?, ?)
      ON CONFLICT(user_id, product_id) DO NOTHING
    `).run(req.user!.id, productId);

    res.json({ ok: true });
  });

  app.post('/api/user/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const preferredCurrency = normalizeCurrency(req.body?.preferred_currency || req.user!.preferred_currency);
    db.prepare("UPDATE users SET preferred_currency = ?, updated_at = datetime('now') WHERE id = ?").run(
      preferredCurrency,
      req.user!.id
    );
    res.json({ ok: true, preferred_currency: preferredCurrency });
  });

  app.post('/api/user/reader-prefs', requireAuth, (req: AuthenticatedRequest, res) => {
    const theme = ['light', 'sepia', 'dark'].includes(req.body?.theme) ? req.body.theme : 'light';
    const fontSize = Math.max(14, Math.min(26, Number(req.body?.fontSize || 18)));
    const lineHeight = Math.max(1.3, Math.min(2.2, Number(req.body?.lineHeight || 1.75)));
    const prefs = { theme, font_size: fontSize, line_height: lineHeight };
    db.prepare("UPDATE users SET reader_prefs_json = ?, updated_at = datetime('now') WHERE id = ?").run(
      JSON.stringify(prefs),
      req.user!.id
    );
    res.json({ ok: true, preferences: prefs });
  });

  // =========================================================================
  // INTERACTIVE DIGITAL BOOK READER
  // =========================================================================
  app.get('/api/digital-books/:slug/read', (req, res) => {
    const row = db
      .prepare(`SELECT * FROM products WHERE slug = ? AND ${PUBLISHED_FILTER_SQL}`)
      .get(req.params.slug) as any;
    if (!row) {
      res.status(404).json({ error: 'Digital edition not found.' });
      return;
    }
    if (row.product_format === 'pdf_guide' || !Number(row.digital_reading_enabled ?? 1)) {
      res.status(403).json({ error: 'This book is distributed strictly as a downloadable PDF manual.' });
      return;
    }

    const user = getOptionalUser(req);
    const isFreeBook = Boolean(row.is_free || Number(row.price_ngn) <= 0);
    if (!isFreeBook) {
      if (!user) {
        res.status(401).json({ error: 'Please sign in and purchase this book to read the full digital edition.' });
        return;
      }
      const isAdmin = isAdminRole(user.role);
      const access = db
        .prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
        .get(user.id, row.id);
      const subActive = hasActiveUserSubscription(user.id).active;
      if (!isAdmin && !access && !subActive) {
        res.status(403).json({ error: 'Purchase this book or activate All-Access pass first to unlock full online reading.' });
        return;
      }
    }

    let content: DigitalBookPackage | null = parseJsonSafe<DigitalBookPackage | null>(row.digital_content_json, null);
    if ((!content || !Array.isArray(content.chapters) || content.chapters.length === 0) && row.digital_filename) {
      content = readDigitalContentFromDisk(row.digital_filename);
    }
    if (!content || !Array.isArray(content.chapters) || content.chapters.length === 0) {
      res.status(404).json({ error: 'Digital manuscript content has not been uploaded for this book yet.' });
      return;
    }

    let progress = null;
    let bookmarks: any[] = [];
    let preferences = { theme: 'light', font_size: 18, line_height: 1.75 };

    if (user) {
      progress = db
        .prepare('SELECT * FROM reading_progress WHERE user_id = ? AND product_slug = ?')
        .get(user.id, row.slug);
      bookmarks = db
        .prepare('SELECT * FROM digital_bookmarks WHERE user_id = ? AND product_slug = ? ORDER BY created_at DESC')
        .all(user.id, row.slug);
      const userPrefsRow = db.prepare('SELECT reader_prefs_json FROM users WHERE id = ?').get(user.id) as
        | { reader_prefs_json: string }
        | undefined;
      if (userPrefsRow?.reader_prefs_json) {
        preferences = parseJsonSafe(userPrefsRow.reader_prefs_json, preferences);
      }
    }

    res.json({
      product: serializeProduct(row),
      content,
      progress,
      bookmarks,
      preferences,
    });
  });

  app.post('/api/reading-progress', requireAuth, (req: AuthenticatedRequest, res) => {
    const slug = String(req.body?.slug || '').trim();
    const currentPage = Math.max(1, Number(req.body?.current_page || 1));
    const totalPages = Math.max(1, Number(req.body?.total_pages || 1));
    const status = req.body?.status === 'completed' ? 'completed' : 'reading';
    if (!slug) {
      res.status(400).json({ error: 'Book slug required.' });
      return;
    }

    db.prepare(`
      INSERT INTO reading_progress (user_id, product_slug, current_page, total_pages, status, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, product_slug) DO UPDATE SET
        current_page = excluded.current_page,
        total_pages = excluded.total_pages,
        status = excluded.status,
        updated_at = datetime('now')
    `).run(req.user!.id, slug, currentPage, totalPages, status);

    const pct = Math.min(100, Math.round((currentPage / totalPages) * 100));
    const prod = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug) as { id: number } | undefined;
    if (prod) {
      db.prepare('UPDATE library_access SET reading_progress_pct = ? WHERE user_id = ? AND product_id = ?').run(
        pct,
        req.user!.id,
        prod.id
      );
    }

    res.json({ ok: true, readingProgressPct: pct });
  });

  app.post('/api/digital-books/:slug/bookmarks', requireAuth, (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug || '').trim();
    const chapterIndex = Math.max(0, Number(req.body?.chapterIndex || 0));
    const sectionId = String(req.body?.sectionId || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 280);
    const excerpt = String(req.body?.excerpt || '').trim().slice(0, 300);

    const info = db
      .prepare(`
        INSERT INTO digital_bookmarks (user_id, product_slug, chapter_index, section_id, note, excerpt)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(req.user!.id, slug, chapterIndex, sectionId, note || `Bookmark Ch. ${chapterIndex + 1}`, excerpt);

    const created = db.prepare('SELECT * FROM digital_bookmarks WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ bookmark: created });
  });

  app.delete('/api/digital-books/:slug/bookmarks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('DELETE FROM digital_bookmarks WHERE id = ? AND user_id = ? AND product_slug = ?').run(
      Number(req.params.id),
      req.user!.id,
      String(req.params.slug)
    );
    res.json({ ok: true });
  });

  // Issue HMAC-SHA256 expiring download URL (default 300s / 5 min TTL)
  app.get('/api/library/signed-url/:slug', requireAuth, (req: AuthenticatedRequest, res) => {
    const product = db.prepare('SELECT * FROM products WHERE slug = ?').get(req.params.slug) as any;
    if (!product) {
      res.status(404).json({ error: 'Guide not found.' });
      return;
    }
    if (product.product_format === 'digital_book' || !product.pdf_verified || !product.pdf_filename) {
      res.status(403).json({ error: 'This title is an online-only Digital Book edition. Open it in the SkillVault Digital Reader.' });
      return;
    }

    const isAdmin = isAdminRole(req.user!.role);
    const isFree = Boolean(product.is_free || Number(product.price_ngn) <= 0);
    const access = db
      .prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
      .get(req.user!.id, product.id);
    const subActive = hasActiveUserSubscription(req.user!.id).active;

    if (!isAdmin && !access && !subActive && !isFree) {
      res.status(403).json({ error: 'Purchase this guide or activate an All-Access Subscription to generate a protected download link.' });
      return;
    }

    const ttlSeconds = Math.max(60, Math.min(900, Number(req.query.ttl || 300)));
    const signed = createSignedDownloadToken({
      userId: req.user!.id,
      productId: product.id,
      slug: product.slug,
      ttlSeconds,
    });

    const url = `/api/library/download/${encodeURIComponent(product.slug)}?uid=${req.user!.id}&expires=${signed.expiresAtUnix}&sig=${signed.signature}`;
    res.json({
      url,
      expiresAt: signed.expiresAtIso,
      expiresAtUnix: signed.expiresAtUnix,
      ttlSeconds,
      filename: path.basename(product.pdf_filename),
    });
  });

  app.get('/api/library/download/:slug', (req: AuthenticatedRequest, res) => {
    const product = db.prepare('SELECT * FROM products WHERE slug = ?').get(req.params.slug) as any;
    if (!product) {
      res.status(404).json({ error: 'Guide not found.' });
      return;
    }
    if (product.product_format === 'digital_book' || !product.pdf_verified || !product.pdf_filename) {
      res.status(403).json({ error: 'This title is an online-only Digital Book edition. Open it in the SkillVault Digital Reader.' });
      return;
    }

    let user = getOptionalUser(req);
    const sigParam = String(req.query.sig || '').trim();
    const uidParam = Number(req.query.uid || 0);
    const expiresParam = Number(req.query.expires || 0);

    if (sigParam || req.query.expires !== undefined || req.query.uid !== undefined) {
      const check = verifySignedDownloadToken({
        userId: uidParam,
        productId: product.id,
        slug: product.slug,
        expiresAtUnix: expiresParam,
        signature: sigParam,
      });
      if (!check.ok) {
        res.status(403).json({ error: check.error || 'Invalid or expired download link.' });
        return;
      }
      if (!user) {
        const uRow = db
          .prepare('SELECT id, name, email, role, status, preferred_currency, email_verified, created_at FROM users WHERE id = ?')
          .get(uidParam) as any;
        if (!uRow || uRow.status === 'suspended') {
          res.status(403).json({ error: 'User account unavailable.' });
          return;
        }
        user = uRow;
      } else if (user.id !== uidParam && !isAdminRole(user.role)) {
        res.status(403).json({ error: 'Signed download link does not belong to current session user.' });
        return;
      }
    }

    if (!user) {
      res.status(401).json({ error: 'Please sign in to download this guide.' });
      return;
    }

    const isAdmin = isAdminRole(user.role);
    const isFree = Boolean(product.is_free || Number(product.price_ngn) <= 0);
    const access = db
      .prepare('SELECT * FROM library_access WHERE user_id = ? AND product_id = ?')
      .get(user.id, product.id) as any;
    const subActive = hasActiveUserSubscription(user.id).active;

    if (!isAdmin && !access && !subActive && !isFree) {
      res.status(403).json({ error: 'Purchase this guide first to unlock your verified PDF download.' });
      return;
    }

    if (isFree && !access && !isAdmin) {
      db.prepare(`
        INSERT INTO library_access (user_id, product_id) VALUES (?, ?)
        ON CONFLICT(user_id, product_id) DO NOTHING
      `).run(user.id, product.id);
    }

    const filePath = resolveProductPdfPath(product);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'PDF file is missing on server storage.' });
      return;
    }

    const headBuf = Buffer.alloc(5);
    const fd = fs.openSync(filePath, 'r');
    try {
      fs.readSync(fd, headBuf, 0, 5, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (headBuf.toString('ascii') !== '%PDF-') {
      res.status(404).json({ error: 'PDF file failed integrity verification on server storage.' });
      return;
    }

    if (access) {
      db.prepare(`
        UPDATE library_access
        SET download_count = download_count + 1, last_downloaded_at = datetime('now')
        WHERE id = ?
      `).run(access.id);
    }

    db.prepare(`
      INSERT INTO reading_history (user_id, product_id, last_action, viewed_at)
      VALUES (?, ?, 'downloaded', datetime('now'))
      ON CONFLICT(user_id, product_id) DO UPDATE SET
        last_action = 'downloaded',
        viewed_at = datetime('now')
    `).run(user.id, product.id);

    db.prepare(`
      INSERT INTO document_access_logs (user_id, product_id, access_method, ip_address, user_agent)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      user.id,
      product.id,
      sigParam ? 'signed_pdf_token' : 'authenticated_pdf',
      req.ip || '',
      String(req.headers['user-agent'] || '').slice(0, 200)
    );

    const downloadName = path.basename(product.pdf_filename);
    streamFileWithRange(req, res, filePath, 'application/pdf', `attachment; filename="${downloadName}"`);
  });

  // =========================================================================
  // AFFILIATE REFERRALS, CHECKOUT & PAYSTACK VERIFICATION
  // =========================================================================
  app.post('/api/referrals/click', (req, res) => {
    const code = String(req.body?.referralCode || '').trim().toUpperCase();
    const productSlug = String(req.body?.productSlug || '').trim() || null;
    if (!code) {
      res.status(400).json({ error: 'Referral code required' });
      return;
    }

    const affiliate = db.prepare("SELECT * FROM affiliates WHERE UPPER(referral_code) = ? AND status = 'active'").get(code) as any;
    if (!affiliate) {
      res.status(404).json({ error: 'Active affiliate code not found' });
      return;
    }

    const user = getOptionalUser(req);
    if (user && user.id === affiliate.user_id) {
      res.json({ ok: true, attributed: false, reason: 'self_referral_ignored' });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    let visitorToken = cookies['sv_visitor'];
    if (!visitorToken) {
      visitorToken = crypto.randomBytes(12).toString('hex');
      setSessionCookie(res, 'sv_visitor', visitorToken, 30 * 24 * 3600);
    }

    const days = Number(getSetting('affiliate_attribution_days', '30')) || 30;
    setSessionCookie(res, 'sv_ref', affiliate.referral_code, days * 24 * 3600);

    db.prepare(`
      INSERT INTO referral_clicks (affiliate_id, referral_code, visitor_token, product_slug)
      VALUES (?, ?, ?, ?)
    `).run(affiliate.id, affiliate.referral_code, visitorToken, productSlug);

    db.prepare('UPDATE affiliates SET total_clicks = total_clicks + 1 WHERE id = ?').run(affiliate.id);

    res.json({ ok: true, attributed: true, referralCode: affiliate.referral_code });
  });

  app.post('/api/discounts/validate', (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const productId = Number(req.body?.productId);
    const currency = normalizeCurrency(req.body?.currency || 'NGN');

    if (!code || !Number.isInteger(productId)) {
      res.status(400).json({ error: 'Invalid discount check parameters.' });
      return;
    }

    const product = db
      .prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
      .get(productId) as any;
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const discount = db.prepare('SELECT * FROM discounts WHERE UPPER(code) = ? AND active = 1').get(code) as any;
    if (!discount || discount.uses_count >= discount.max_uses) {
      res.status(404).json({ error: 'Promo code is invalid or has expired.' });
      return;
    }

    const basePrice = getProductPriceInCurrency(serializeProduct(product), currency, getCustomCurrencyRates());
    const discountAmount = Number(((basePrice * Number(discount.discount_pct)) / 100).toFixed(2));
    const finalAmount = Math.max(0, Number((basePrice - discountAmount).toFixed(2)));

    res.json({
      valid: true,
      code: discount.code,
      discountPct: Number(discount.discount_pct),
      basePrice,
      discountAmount,
      finalAmount,
      currency,
    });
  });

  app.post('/api/checkout/initialize', requireAuth, async (req: AuthenticatedRequest, res) => {
    const productId = Number(req.body?.productId);
    const currency = normalizeCurrency(req.body?.currency || req.user!.preferred_currency || 'NGN');
    const promoCode = String(req.body?.discountCode || '').trim().toUpperCase();
    const cookies = parseCookies(req.headers.cookie);
    const suppliedRef = String(req.body?.referralCode || cookies['sv_ref'] || '').trim().toUpperCase();

    const product = db
      .prepare(`SELECT * FROM products WHERE id = ? AND ${PUBLISHED_FILTER_SQL}`)
      .get(productId) as any;
    if (!product) {
      res.status(404).json({ error: 'Guide not found or unavailable.' });
      return;
    }

    const alreadyOwned = db.prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?').get(req.user!.id, product.id);
    if (alreadyOwned) {
      res.status(409).json({ error: 'You already own this guide. Open My Library to download your PDF.' });
      return;
    }

    const recentPending = db
      .prepare(`
        SELECT id, order_number FROM orders
        WHERE user_id = ? AND product_id = ? AND currency = ? AND payment_status = 'pending'
          AND created_at >= datetime('now', '-15 seconds')
        LIMIT 1
      `)
      .get(req.user!.id, product.id, currency) as { id: number; order_number: string } | undefined;
    if (recentPending) {
      res.status(409).json({
        error: `Checkout order ${recentPending.order_number} was just initialized. Complete payment or retry in a few seconds.`,
      });
      return;
    }

    const rates = getCustomCurrencyRates();
    const priceInCurrency = getProductPriceInCurrency(serializeProduct(product), currency, rates);
    let discountPct = 0;
    let appliedCode: string | null = null;
    if (promoCode) {
      const disc = db.prepare('SELECT * FROM discounts WHERE UPPER(code) = ? AND active = 1').get(promoCode) as any;
      if (!disc || disc.uses_count >= disc.max_uses) {
        res.status(400).json({ error: 'Promo code is invalid or usage limit has been reached.' });
        return;
      }
      discountPct = Number(disc.discount_pct);
      appliedCode = disc.code;
    }

    const discountAmount = Number(((priceInCurrency * discountPct) / 100).toFixed(2));
    const finalAmount = Math.max(0, Number((priceInCurrency - discountAmount).toFixed(2)));
    const baseNgnAfterDiscount = Math.max(0, Number((Number(product.price_ngn) * (1 - discountPct / 100)).toFixed(2)));

    // Affiliate resolution with strict anti-self-referral check
    let affiliateId: number | null = null;
    let resolvedRefCode: string | null = null;
    if (suppliedRef) {
      const aff = db.prepare("SELECT * FROM affiliates WHERE UPPER(referral_code) = ? AND status = 'active'").get(suppliedRef) as any;
      if (aff && aff.user_id !== req.user!.id) {
        affiliateId = aff.id;
        resolvedRefCode = aff.referral_code;
      }
    }

    const orderNumber = `SV-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const paymentReference = `svref_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    const insertRes = db.prepare(`
      INSERT INTO orders (
        order_number, user_id, product_id, amount, currency, base_amount_ngn,
        discount_code, discount_amount, payment_provider, payment_reference,
        payment_status, referral_code, affiliate_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paystack', ?, 'pending', ?, ?)
    `).run(
      orderNumber,
      req.user!.id,
      product.id,
      finalAmount,
      currency,
      baseNgnAfterDiscount,
      appliedCode,
      discountAmount,
      paymentReference,
      resolvedRefCode,
      affiliateId
    );
    const orderId = Number(insertRes.lastInsertRowid);

    if (finalAmount <= 0) {
      const finalized = finalizeVerifiedOrder(orderId);
      res.json({ freeGranted: true, order: finalized.order });
      return;
    }

    const paystackCfg = getPaystackRuntimeConfig();
    if (!paystackCfg.configured) {
      db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(orderId);
      res.status(503).json({
        error:
          paystackCfg.warning ||
          'Paystack checkout requires PAYSTACK_TEST_* or PAYSTACK_LIVE_* keys configured in server secrets. Unverified payments are never marked successful.',
      });
      return;
    }

    // Paystack supports NGN, USD, GHS, ZAR, KES cleanly; fallback to NGN charge when currency isn't supported directly by merchant
    const paystackSupported = ['NGN', 'USD', 'GHS', 'ZAR', 'KES'];
    const chargeCurrency = paystackSupported.includes(currency) ? currency : 'NGN';
    const chargeAmount = chargeCurrency === currency ? finalAmount : baseNgnAfterDiscount;
    const subunitAmount = Math.round(chargeAmount * 100);

    const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    try {
      const pRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${paystackCfg.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: req.user!.email,
          amount: subunitAmount,
          currency: chargeCurrency,
          reference: paymentReference,
          callback_url: `${appUrl}/?paystack_ref=${encodeURIComponent(paymentReference)}`,
          metadata: {
            order_id: orderId,
            order_number: orderNumber,
            product_id: product.id,
            user_id: req.user!.id,
            paystack_mode: paystackCfg.mode,
          },
        }),
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || !pJson?.data?.authorization_url) {
        db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(orderId);
        res.status(502).json({ error: pJson?.message || 'Paystack initialization failed.' });
        return;
      }

      res.json({
        freeGranted: false,
        authorizationUrl: pJson.data.authorization_url,
        accessCode: pJson.data.access_code,
        reference: paymentReference,
        publicKey: paystackCfg.publicKey,
        paystackMode: paystackCfg.mode,
        chargeCurrency,
        chargeAmount,
        order: db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId),
      });
    } catch (err: any) {
      db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(orderId);
      res.status(502).json({ error: err?.message || 'Could not reach Paystack payment API.' });
    }
  });

  app.get('/api/checkout/verify/:reference', requireAuth, async (req: AuthenticatedRequest, res) => {
    const reference = String(req.params.reference || '').trim();
    const order = db.prepare('SELECT * FROM orders WHERE payment_reference = ?').get(reference) as any;
    if (!order) {
      res.status(404).json({ error: 'Order reference not found.' });
      return;
    }
    if (order.user_id !== req.user!.id && !isAdminRole(req.user!.role)) {
      res.status(403).json({ error: 'Access denied for this order.' });
      return;
    }
    if (order.payment_status === 'completed') {
      res.json({ verified: true, order });
      return;
    }

    const paystackCfg = getPaystackRuntimeConfig();
    if (!paystackCfg.secretKey) {
      res.status(503).json({ error: 'Paystack secret key is not configured.' });
      return;
    }

    try {
      const pRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { Authorization: `Bearer ${paystackCfg.secretKey}` },
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || pJson?.data?.status !== 'success') {
        const paystackState = String(pJson?.data?.status || 'failed').toLowerCase();
        const dbStatus = paystackState === 'abandoned' ? 'abandoned' : 'failed';
        if (order.payment_status === 'pending') {
          db.prepare("UPDATE orders SET payment_status = ? WHERE id = ?").run(dbStatus, order.id);
        }
        res.status(400).json({
          verified: false,
          status: dbStatus,
          error: pJson?.data?.gateway_response || pJson?.message || 'Payment not verified as successful by Paystack.',
        });
        return;
      }

      const paidSubunits = Number(pJson.data.amount || 0);
      if (paidSubunits < Math.round(Number(order.amount) * 100) && String(pJson.data.currency) === order.currency) {
        if (order.payment_status === 'pending') {
          db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(order.id);
        }
        res.status(400).json({ verified: false, error: 'Verified payment amount is lower than order total.' });
        return;
      }

      const finalized = finalizeVerifiedOrder(order.id);
      res.json({ verified: true, order: finalized.order });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Failed to verify payment with Paystack.' });
    }
  });

  app.get('/api/affiliate/catalog', requireAuth, (req: AuthenticatedRequest, res) => {
    const globalRate = Number(getSetting('affiliate_commission_pct', '30')) || 30;
    const aff = db.prepare('SELECT referral_code, custom_commission_pct FROM affiliates WHERE user_id = ?').get(req.user!.id) as any;
    const effectiveRate =
      aff?.custom_commission_pct !== null && aff?.custom_commission_pct !== undefined
        ? Number(aff.custom_commission_pct)
        : globalRate;

    const search = String(req.query.search || '').trim().toLowerCase();
    const category = String(req.query.category || 'all').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(60, Math.max(1, Number(req.query.limit || 24)));
    const offset = (page - 1) * limit;

    let where = `WHERE ${publishedFilter('p')} AND p.is_free = 0 AND p.price_ngn > 0`;
    const params: any[] = [];
    if (category && category !== 'all') {
      where += ' AND p.category_slug = ?';
      params.push(category);
    }
    if (search) {
      where += ' AND (LOWER(p.title) LIKE ? OR LOWER(p.subtitle) LIKE ? OR LOWER(p.category_name) LIKE ? OR LOWER(p.subcategory) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const totalRow = db.prepare(`SELECT COUNT(*) as total FROM products p ${where}`).get(...params) as { total: number };
    const total = Number(totalRow?.total || 0);
    const rows = db
      .prepare(`
        SELECT ${SUMMARY_SELECT_COLUMNS}
        FROM products p
        ${where}
        ORDER BY p.is_featured DESC, p.guide_number DESC, p.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset) as any[];

    const items = rows.map((r) => {
      const s = serializeProduct(r, true);
      const commissionNgn = Number(((Number(s.price_ngn) * effectiveRate) / 100).toFixed(0));
      return {
        ...s,
        commission_pct: effectiveRate,
        estimated_commission_ngn: commissionNgn,
        referral_path: aff?.referral_code ? `/library/${s.slug}?ref=${encodeURIComponent(aff.referral_code)}` : `/library/${s.slug}`,
      };
    });

    res.json({
      items,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      commissionPct: effectiveRate,
      referralCode: aff?.referral_code || null,
    });
  });

  // =========================================================================
  // AFFILIATE PORTAL (CUSTOMER-FACING)
  // =========================================================================
  app.get('/api/affiliate/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
    const globalRate = Number(getSetting('affiliate_commission_pct', '30')) || 30;
    const minPayoutNgn = Number(getSetting('affiliate_min_payout_ngn', '5000')) || 5000;
    const feePct = Number(getSetting('affiliate_withdrawal_fee_pct', '1.5'));
    const feeFlatNgn = Number(getSetting('affiliate_withdrawal_fee_flat_ngn', '100'));
    const aff = db.prepare('SELECT * FROM affiliates WHERE user_id = ?').get(req.user!.id) as any;
    if (!aff) {
      res.json({
        registered: false,
        commissionPct: globalRate,
        minPayoutNgn,
        withdrawalFeePct: feePct,
        withdrawalFeeFlatNgn: feeFlatNgn,
        banks: NIGERIAN_BANKS,
      });
      return;
    }

    const effectiveRate = aff.custom_commission_pct !== null && aff.custom_commission_pct !== undefined
      ? Number(aff.custom_commission_pct)
      : globalRate;

    const commissions = db
      .prepare(`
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
      .all(aff.id) as any[];

    const payouts = db
      .prepare('SELECT * FROM payout_requests WHERE affiliate_id = ? ORDER BY created_at DESC')
      .all(aff.id)
      .map((p: any) => ({
        ...p,
        bank_details: parseJsonSafe(p.bank_details_json, {}),
      }));

    const ledger = getAffiliateLedgerSummary(aff.id);

    res.json({
      registered: true,
      commissionPct: effectiveRate,
      minPayoutNgn,
      withdrawalFeePct: feePct,
      withdrawalFeeFlatNgn: feeFlatNgn,
      banks: NIGERIAN_BANKS,
      affiliate: {
        id: aff.id,
        user_id: aff.user_id,
        referral_code: aff.referral_code,
        country: aff.country,
        bank_name: aff.bank_name,
        account_number: aff.account_number,
        account_name: aff.account_name,
        status: aff.status,
        commission_pct: effectiveRate,
        total_clicks: aff.total_clicks,
        created_at: aff.created_at,
      },
      summary: {
        totalConversions: commissions.filter((c) => c.status !== 'reversed' && c.status !== 'rejected').length,
        approvedTotalNgn: ledger.totalEarnedNgn,
        pendingTotalNgn: ledger.pendingNgn,
        paidOutTotalNgn: ledger.paidNgn,
        availableForPayoutNgn: ledger.availableNgn,
        withdrawalRequestedNgn: ledger.withdrawalRequestedNgn,
        reversedTotalNgn: ledger.reversedNgn,
        refundedOrdersCount: ledger.refundedOrdersCount,
      },
      commissions,
      payouts,
    });
  });

  app.post('/api/affiliate/register', requireAuth, (req: AuthenticatedRequest, res) => {
    const existing = db.prepare('SELECT id FROM affiliates WHERE user_id = ?').get(req.user!.id);
    if (existing) {
      res.status(409).json({ error: 'You are already registered as a SkillVault affiliate.' });
      return;
    }

    const country = String(req.body?.country || 'Nigeria').trim();
    const bankName = String(req.body?.bankName || '').trim();
    const accountNumber = String(req.body?.accountNumber || '').replace(/\s+/g, '');
    const accountName = String(req.body?.accountName || '').trim();

    const bankValidation = validateNigerianBankDetails({ country, bankName, accountNumber, accountName });
    if (!bankValidation.ok) {
      res.status(400).json({ error: bankValidation.error });
      return;
    }

    const prefix = req.user!.name
      .replace(/[^A-Za-z]/g, '')
      .toUpperCase()
      .slice(0, 4)
      .padEnd(3, 'V');
    const code = `SV-${prefix}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    db.prepare(`
      INSERT INTO affiliates (user_id, referral_code, country, bank_name, account_number, account_name, status)
      VALUES (?, ?, ?, ?, ?, ?, 'active')
    `).run(req.user!.id, code, country, bankName, accountNumber, accountName);

    res.status(201).json({ ok: true, referralCode: code });
  });

  app.patch('/api/affiliate/bank', requireAuth, (req: AuthenticatedRequest, res) => {
    const country = String(req.body?.country || 'Nigeria').trim();
    const bankName = String(req.body?.bankName || '').trim();
    const accountNumber = String(req.body?.accountNumber || '').replace(/\s+/g, '');
    const accountName = String(req.body?.accountName || '').trim();
    const bankValidation = validateNigerianBankDetails({ country, bankName, accountNumber, accountName });
    if (!bankValidation.ok) {
      res.status(400).json({ error: bankValidation.error });
      return;
    }
    db.prepare(`
      UPDATE affiliates SET country = ?, bank_name = ?, account_number = ?, account_name = ? WHERE user_id = ?
    `).run(country, bankName, accountNumber, accountName, req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/affiliate/payout', requireAuth, (req: AuthenticatedRequest, res) => {
    const aff = db.prepare('SELECT * FROM affiliates WHERE user_id = ? AND status = ?').get(req.user!.id, 'active') as any;
    if (!aff) {
      res.status(403).json({ error: 'Active affiliate registration required.' });
      return;
    }
    const requestedAmount = req.body?.amountNgn !== undefined ? Number(req.body.amountNgn) : undefined;
    const outcome = requestAffiliateWithdrawal({ affiliateId: aff.id, requestedAmountNgn: requestedAmount });
    if (!outcome.ok) {
      res.status(400).json({ error: outcome.error });
      return;
    }
    const breakdown = calculateWithdrawalBreakdown(Number(outcome.payout.amount_ngn));
    res.status(201).json({
      ok: true,
      amountNgn: outcome.payout.amount_ngn,
      feeNgn: breakdown.feeNgn,
      netAmountNgn: breakdown.netPayoutNgn,
      withdrawalRef: outcome.payout.withdrawal_ref,
      payout: outcome.payout,
    });
  });

  // =========================================================================
  // SUPPORT TICKETS
  // =========================================================================
  app.post('/api/support', (req, res) => {
    const user = getOptionalUser(req);
    const name = String(req.body?.name || user?.name || '').trim();
    const email = String(req.body?.email || user?.email || '').trim().toLowerCase();
    const subject = String(req.body?.subject || '').trim();
    const category = ['download', 'purchase', 'affiliate', 'general'].includes(req.body?.category)
      ? req.body.category
      : 'general';
    const message = String(req.body?.message || '').trim();

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || subject.length < 3 || message.length < 10) {
      res.status(400).json({ error: 'Please complete your name, valid email, subject, and detailed message.' });
      return;
    }

    db.prepare(`
      INSERT INTO support_tickets (user_id, name, email, subject, category, message, status)
      VALUES (?, ?, ?, ?, ?, ?, 'open')
    `).run(user?.id || null, name, email, subject, category, message);

    res.status(201).json({ ok: true });
  });

  app.get('/api/support/my', requireAuth, (req: AuthenticatedRequest, res) => {
    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? OR LOWER(email) = LOWER(?) ORDER BY created_at DESC')
      .all(req.user!.id, req.user!.email);
    res.json({ tickets });
  });

  // =========================================================================
  // ADMIN AUTH & DASHBOARD (PROTECTED)
  // =========================================================================
  app.get('/api/admin/status', (req, res) => {
    const token =
      (req.headers['x-admin-token'] as string | undefined) ||
      extractBearerOrCookie(req, ADMIN_SESSION_COOKIE) ||
      extractBearerOrCookie(req, USER_SESSION_COOKIE);
    const adminUser = resolveUserFromToken(token || null);
    const isAuthenticated = Boolean(adminUser && (isAdminRole(adminUser.role) || isAdminRole(adminUser.session_role)));
    res.json({
      configured: isAdminConfigured(),
      authenticated: isAuthenticated,
      role: adminUser?.role || null,
      isSuperAdmin: Boolean(adminUser && (isSuperAdminRole(adminUser.role) || isSuperAdminRole(adminUser.session_role))),
    });
  });

  app.post('/api/admin/first-setup', (req, res) => {
    if (isAdminConfigured()) {
      res.status(409).json({ error: 'Administrator passcode is already configured. Please sign in.' });
      return;
    }
    const passcode = String(req.body?.passcode || '').trim();
    const confirmPasscode = String(req.body?.confirmPasscode || '').trim();
    if (passcode.length < 8) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters long.' });
      return;
    }
    if (passcode !== confirmPasscode) {
      res.status(400).json({ error: 'Passcode confirmation does not match.' });
      return;
    }

    const claimed = claimInitialAdminPasscode(passcode);
    if (!claimed) {
      res.status(409).json({ error: 'Admin passcode already claimed.' });
      return;
    }

    const adminUserId = ensureAdminSystemUser();
    const rawToken = createSession(adminUserId, 'admin', 3);
    setSessionCookie(res, ADMIN_SESSION_COOKIE, rawToken, 3 * 24 * 3600);
    res.status(201).json({ ok: true, adminToken: rawToken });
  });

  app.post('/api/admin/login', (req, res) => {
    const passcode = String(req.body?.passcode || '').trim();
    if (!isAdminConfigured()) {
      res.status(400).json({ error: 'Admin passcode has not been initialized yet.' });
      return;
    }
    if (!verifyAdminPasscode(passcode)) {
      res.status(401).json({ error: 'Invalid administrator passcode.' });
      return;
    }
    const adminUserId = ensureAdminSystemUser();
    const rawToken = createSession(adminUserId, 'admin', 3);
    setSessionCookie(res, ADMIN_SESSION_COOKIE, rawToken, 3 * 24 * 3600);
    res.json({ ok: true, adminToken: rawToken });
  });

  app.post('/api/admin/firebase-login', async (req, res) => {
    try {
      const idToken = String(req.body?.idToken || '').trim();
      if (!idToken) {
        res.status(400).json({ error: 'Missing Firebase ID token.' });
        return;
      }
      if (!isFirebaseConfigured()) {
        res.status(503).json({ error: 'Firebase Authentication is not configured.' });
        return;
      }
      const decoded = await verifyFirebaseIdToken(idToken);
      const firebaseUid = String(decoded.uid || '').trim();
      const email = String(decoded.email || '').trim().toLowerCase();
      const emailVerified = Boolean(decoded.email_verified);
      if (!firebaseUid || !email || !emailVerified) {
        res.status(403).json({ error: 'Verified Firebase email is required for administrator access.' });
        return;
      }

      const isBootstrapOwner = email === 'egbosionuanthonia@gmail.com';
      let userRow =
        (db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(firebaseUid) as any) ||
        (db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as any);

      if (!userRow && isBootstrapOwner) {
        const displayName = String(decoded.name || 'SkillVault Owner').trim().slice(0, 120);
        const placeholderPw = hashPassword(crypto.randomBytes(24).toString('hex'));
        const ins = db
          .prepare(`
            INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified, firebase_uid)
            VALUES (?, ?, ?, ?, 'super_admin', 'active', 'NGN', 1, ?)
          `)
          .run(displayName, displayName.split(' ')[0] || 'Owner', email, placeholderPw, firebaseUid);
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(ins.lastInsertRowid)) as any;
      }

      if (!userRow || userRow.status === 'suspended') {
        res.status(403).json({ error: 'Account is not authorized for SkillVault administrator access.' });
        return;
      }

      const effectiveRole: UserRole = isBootstrapOwner ? 'super_admin' : (userRow.role as UserRole);
      if (!isAdminRole(effectiveRole)) {
        res.status(403).json({ error: 'Administrator privileges are required for this portal.' });
        return;
      }

      db.prepare(`
        UPDATE users
        SET firebase_uid = COALESCE(NULLIF(firebase_uid, ''), ?),
            role = ?,
            email_verified = 1,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(firebaseUid, effectiveRole, userRow.id);

      const rawToken = createSession(userRow.id, effectiveRole, 3);
      setSessionCookie(res, ADMIN_SESSION_COOKIE, rawToken, 3 * 24 * 3600);
      res.json({
        ok: true,
        adminToken: rawToken,
        user: {
          id: userRow.id,
          name: userRow.name,
          email: userRow.email,
          role: effectiveRole,
        },
      });
    } catch (err: any) {
      res.status(401).json({ error: err?.message || 'Firebase administrator verification failed.' });
    }
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = (req.headers['x-admin-token'] as string | undefined) || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE);
    if (token) deleteSession(token);
    clearSessionCookie(res, ADMIN_SESSION_COOKIE);
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', requireAdmin, (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'New password confirmation does not match.' });
      return;
    }
    const token = (req.headers['x-admin-token'] as string | undefined) || extractBearerOrCookie(req, ADMIN_SESSION_COOKIE);
    const result = changeAdminPassword(currentPassword, newPassword, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not update administrator password.' });
      return;
    }
    res.json({ ok: true, message: 'Administrator password updated. Other admin sessions have been signed out.' });
  });

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const users = db.prepare("SELECT COUNT(*) as total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active FROM users WHERE role = 'customer'").get() as any;
    const products = db
      .prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} THEN 1 ELSE 0 END) as published,
               SUM(CASE WHEN publication_status = 'draft' THEN 1 ELSE 0 END) as draft,
               SUM(CASE WHEN quality_status = 'Needs Review' THEN 1 ELSE 0 END) as needs_review,
               SUM(CASE WHEN quality_status IN ('Failed Validation', 'Missing File') OR publication_status = 'failed' THEN 1 ELSE 0 END) as failed,
               SUM(CASE WHEN generation_status = 'generating' THEN 1 ELSE 0 END) as generating,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'pdf_guide' THEN 1 ELSE 0 END) as pdf_only,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'digital_book' THEN 1 ELSE 0 END) as digital_only,
               SUM(CASE WHEN ${PUBLISHED_FILTER_SQL} AND COALESCE(product_format,'both') = 'both' THEN 1 ELSE 0 END) as both_formats
        FROM products
      `)
      .get() as any;

    const orders = db
      .prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN payment_status = 'completed' THEN 1 ELSE 0 END) as completed,
               SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) as pending,
               COALESCE(SUM(CASE WHEN payment_status = 'completed' THEN base_amount_ngn ELSE 0 END), 0) as revenue_ngn
        FROM orders
      `)
      .get() as any;

    const affiliates = db.prepare('SELECT COUNT(*) as total, COALESCE(SUM(total_clicks), 0) as clicks FROM affiliates').get() as any;
    const commissions = db
      .prepare(`
        SELECT COALESCE(SUM(CASE WHEN status = 'pending' THEN commission_amount_ngn ELSE 0 END), 0) as pending_ngn,
               COALESCE(SUM(CASE WHEN status = 'approved' THEN commission_amount_ngn ELSE 0 END), 0) as approved_ngn,
               COALESCE(SUM(CASE WHEN status = 'paid' THEN commission_amount_ngn ELSE 0 END), 0) as paid_ngn
        FROM affiliate_commissions
      `)
      .get() as any;

    const payoutsPending = db.prepare("SELECT COUNT(*) as cnt FROM payout_requests WHERE status = 'pending'").get() as any;
    const ticketsOpen = db.prepare("SELECT COUNT(*) as cnt FROM support_tickets WHERE status = 'open'").get() as any;
    const fin = getFinancialSummary();

    res.json({
      usersTotal: Number(users.total || 0),
      usersActive: Number(users.active || 0),
      productsTotal: Number(products.total || 0),
      productsPublished: Number(products.published || 0),
      productsDraft: Number(products.draft || 0),
      productsNeedsReview: Number(products.needs_review || 0),
      productsFailed: Number(products.failed || 0),
      productsGenerating: Number(products.generating || 0),
      pdfOnlyCount: Number(products.pdf_only || 0),
      digitalOnlyCount: Number(products.digital_only || 0),
      bothFormatsCount: Number(products.both_formats || 0),
      plannedLibraryTarget: ALL_CATALOG_BOOKS.length,
      ordersTotal: Number(orders.total || 0),
      ordersCompleted: Number(orders.completed || 0),
      ordersPending: Number(orders.pending || 0),
      ordersFailed: fin.failedOrdersCount,
      refundsCount: fin.refundsCount,
      refundsTotalNgn: fin.refundsTotalNgn,
      revenueNgn: fin.grossRevenueNgn,
      platformShareNgn: fin.totalPlatformShareNgn,
      platformSharePct: fin.platformSharePct,
      affiliateCommissionPct: fin.affiliateCommissionPct,
      outstandingAffiliateLiabilitiesNgn: fin.outstandingAffiliateLiabilitiesNgn,
      totalWithdrawalsPaidNgn: fin.totalWithdrawalsPaidNgn,
      withdrawalFeeIncomeNgn: fin.withdrawalFeeIncomeNgn,
      activeSubscriptionsCount: fin.activeSubscriptionsCount,
      paystackMode: fin.paystackConfig.mode,
      paystackBusinessMode: fin.paystackConfig.businessMode,
      affiliatesTotal: Number(affiliates.total || 0),
      affiliateClicks: Number(affiliates.clicks || 0),
      commissionsPendingNgn: Number(commissions.pending_ngn || 0),
      commissionsApprovedNgn: Number(commissions.approved_ngn || 0),
      commissionsPaidNgn: Number(commissions.paid_ngn || 0),
      payoutsPendingCount: Number(payoutsPending.cnt || 0),
      ticketsOpenCount: Number(ticketsOpen.cnt || 0),
    });
  });

  app.get('/api/admin/products', requireAdmin, (req, res) => {
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '40'), 10) || 40));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim().toLowerCase();
    const category = String(req.query.category || 'all').trim();
    const format = String(req.query.format || 'all').trim();
    const filter = String(req.query.filter || 'all').trim();
    const qualityStatus = String(req.query.qualityStatus || 'all').trim();

    let whereSql = ' WHERE 1=1 ';
    const params: any[] = [];
    if (category && category !== 'all') {
      whereSql += ' AND p.category_slug = ?';
      params.push(category);
    }
    if (format && format !== 'all') {
      whereSql += ` AND COALESCE(p.product_format, 'both') = ?`;
      params.push(format);
    }
    if (qualityStatus && qualityStatus !== 'all') {
      whereSql += ` AND COALESCE(p.quality_status, 'Published') = ?`;
      params.push(qualityStatus);
    }
    if (filter === 'published') {
      whereSql += ` AND ${publishedFilter('p')}`;
    } else if (filter === 'draft') {
      whereSql += ` AND p.publication_status = 'draft'`;
    } else if (filter === 'failed') {
      whereSql += ` AND (p.quality_status IN ('Failed Validation', 'Missing File') OR p.publication_status = 'failed')`;
    } else if (filter === 'missing_files') {
      whereSql += ` AND ((COALESCE(p.product_format,'both') IN ('pdf_guide','both') AND p.pdf_verified = 0) OR (COALESCE(p.product_format,'both') IN ('digital_book','both') AND (p.digital_reading_enabled = 0 OR p.word_count = 0)))`;
    }
    if (search) {
      whereSql += ` AND (LOWER(p.title) LIKE ? OR LOWER(p.slug) LIKE ? OR LOWER(p.category_name) LIKE ? OR LOWER(p.subcategory) LIKE ? OR LOWER(p.author) LIKE ?)`;
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const totalRow = db.prepare(`SELECT COUNT(*) as total FROM products p ${whereSql}`).get(...params) as { total: number };
    const total = Number(totalRow?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const rows = db
      .prepare(`
        SELECT ${SUMMARY_SELECT_COLUMNS},
               (SELECT d.doc_uid FROM documents d WHERE d.product_id = p.id LIMIT 1) as doc_uid,
               (SELECT COUNT(*) FROM orders o WHERE o.product_id = p.id AND o.payment_status = 'completed') as purchases_count,
               (SELECT COUNT(*) FROM document_access_logs dal WHERE dal.product_id = p.id) as downloads_count
        FROM products p ${whereSql}
        ORDER BY p.guide_number ASC, p.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const products = rows.map((r: any) => {
      const needsPdf = (r.product_format || 'both') !== 'digital_book';
      const disk = needsPdf && r.pdf_filename ? verifyPdfOnDisk(r.pdf_filename) : { verified: !needsPdf, exists: !needsPdf, sizeBytes: 0, pageCount: 0 };
      const s = serializeProduct(r, true);
      return {
        ...s,
        doc_uid: r.doc_uid || '',
        purchases_count: Number(r.purchases_count || 0),
        downloads_count: Number(r.downloads_count || 0),
        disk_exists: disk.exists,
        disk_verified: disk.verified,
        missing_file: !s.has_file,
      };
    });

    res.json({ products, items: products, total, page, pageSize: limit, totalPages });
  });

  app.post('/api/admin/categories', requireAdmin, (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const coverImage = String(req.body?.coverImage || '/src/assets/images/cover_business_growth_1796315020818.jpg').trim();

    if (name.length < 3 || description.length < 8) {
      res.status(400).json({ error: 'Category name (min 3 chars) and description (min 8 chars) are required.' });
      return;
    }

    const slug = slugifyTitle(name);
    const existing = db.prepare('SELECT id FROM categories WHERE slug = ? OR LOWER(name) = LOWER(?)').get(slug, name);
    if (existing) {
      res.status(409).json({ error: 'A category with this name or slug already exists.' });
      return;
    }

    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as mx, COUNT(*) as cnt FROM categories').get() as { mx: number; cnt: number };
    const nextCode = String.fromCharCode(65 + (Number(maxSort.cnt || 0) % 26));
    const ins = db
      .prepare('INSERT INTO categories (slug, code, name, description, cover_image, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
      .run(slug, nextCode, name, description, coverImage, Number(maxSort.mx || 0) + 1);

    const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(ins.lastInsertRowid));
    recordAuditLog({
      actorUserId: req.user?.id,
      actorRole: req.user?.role || 'admin',
      action: 'admin_category_created',
      targetType: 'category',
      targetId: slug,
      details: { name },
      ipAddress: req.ip,
    });
    res.status(201).json({ category: created });
  });

  app.get('/api/admin/products/:id/download', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!product || !product.pdf_filename) {
      res.status(404).json({ error: 'PDF edition not found for this record.' });
      return;
    }
    const filePath = resolveProductPdfPath(product);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'PDF file missing on disk.' });
      return;
    }
    const downloadName = path.basename(product.pdf_filename);
    streamFileWithRange(req, res, filePath, 'application/pdf', `attachment; filename="${downloadName}"`);
  });

  app.get('/api/admin/vault/export-inventory', requireAdmin, (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase();
    const rows = db
      .prepare(`
        SELECT p.id, p.guide_number, p.slug, p.title, p.author, p.category_slug, p.category_name, p.subcategory,
               p.product_format, p.price_ngn, p.price_usd, p.price_gbp, p.is_free, p.publication_status, p.quality_status,
               p.pdf_filename, p.pdf_page_count, p.pdf_size_bytes, p.word_count,
               (SELECT COUNT(*) FROM orders o WHERE o.product_id = p.id AND o.payment_status = 'completed') as purchases_count,
               (SELECT COUNT(*) FROM document_access_logs dal WHERE dal.product_id = p.id) as downloads_count,
               (SELECT d.doc_uid FROM documents d WHERE d.product_id = p.id LIMIT 1) as doc_uid
        FROM products p
        WHERE COALESCE(p.deleted_at, '') = ''
        ORDER BY p.guide_number ASC, p.id ASC
      `)
      .all() as any[];

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="skillvault-catalog-inventory.json"');
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, items: rows }, null, 2));
      return;
    }

    const escapeCsv = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'id',
      'doc_uid',
      'guide_number',
      'slug',
      'title',
      'author',
      'category_slug',
      'category_name',
      'subcategory',
      'product_format',
      'price_ngn',
      'price_usd',
      'price_gbp',
      'publication_status',
      'quality_status',
      'pdf_page_count',
      'word_count',
      'purchases_count',
      'downloads_count',
    ];
    const lines = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="skillvault-catalog-inventory.csv"');
    res.send(lines.join('\n'));
  });

  app.post('/api/admin/products', requireAdmin, async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const subtitle = String(req.body?.subtitle || '').trim();
    const tagline = String(req.body?.tagline || subtitle).trim();
    const author = String(req.body?.author || 'SkillVault Editorial').trim();
    const categorySlug = String(req.body?.categorySlug || 'make-money-online').trim();
    const subcategory = String(req.body?.subcategory || 'General').trim();
    const description = String(req.body?.description || '').trim();
    const productFormat = ['pdf_guide', 'digital_book', 'both'].includes(req.body?.productFormat)
      ? req.body.productFormat
      : 'pdf_guide';
    const priceNgn = Math.max(0, Number(req.body?.priceNgn ?? 5000));
    const priceUsd = Math.max(0, Number(req.body?.priceUsd ?? 5));
    const priceGbp = Math.max(0, Number(req.body?.priceGbp ?? 4));
    const isFree = Boolean(req.body?.isFree) || priceNgn === 0;
    const isFeatured = Boolean(req.body?.isFeatured);
    const digitalReadingEnabled = req.body?.digitalReadingEnabled !== false;
    const coverTemplate = String(req.body?.coverTemplate || 'editorial_folio');
    const coverPalette = String(req.body?.coverPalette || 'emerald');
    const pdfBase64 = String(req.body?.pdfBase64 || '').trim();
    const digitalText = String(req.body?.digitalText || '').trim();
    const digitalBase64 = String(req.body?.digitalBase64 || '').trim();
    const coverBase64 = String(req.body?.coverBase64 || '').trim();

    if (title.length < 3 || description.length < 10) {
      res.status(400).json({ error: 'Provide a book title and clear description (min 10 chars).' });
      return;
    }

    const cat = db.prepare('SELECT * FROM categories WHERE slug = ?').get(categorySlug) as any;
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }

    let slug = slugifyTitle(title);
    if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
      slug = `${slug}-${Date.now().toString(36)}`;
    }

    const maxGuideRow = db.prepare('SELECT COALESCE(MAX(guide_number), 50) as mx FROM products').get() as { mx: number };
    const nextGuideNum = Number(maxGuideRow.mx) + 1;
    const pdfFilename = `${slug}.pdf`;
    const digitalFilename = `${slug}.json`;

    let verifiedPdf = false;
    let sizeBytes = 0;
    let pageCount = 0;
    let sha256 = '';

    if (pdfBase64) {
      const cleaned = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded file is not a valid PDF document (%PDF- header missing).' });
        return;
      }
      const target = resolveConfinedPath(PDF_STORAGE_DIR, pdfFilename);
      fs.writeFileSync(target, buf);
      const v = verifyPdfOnDisk(pdfFilename);
      verifiedPdf = v.verified;
      sizeBytes = v.sizeBytes;
      pageCount = v.pageCount;
      sha256 = v.sha256;
    }

    let digitalContentJson = '';
    let wordCount = 0;
    let outlineJson = '[]';
    let sampleText = description;
    const rawDigitalSource = digitalBase64
      ? Buffer.from(digitalBase64.replace(/^data:[^;]+;base64,/, ''), 'base64').toString('utf8')
      : digitalText;

    if (rawDigitalSource.trim()) {
      try {
        const pkg = parseDigitalBookUpload(rawDigitalSource, title);
        saveDigitalContentToDisk(digitalFilename, pkg);
        digitalContentJson = JSON.stringify(pkg);
        wordCount = pkg.wordCount;
        outlineJson = JSON.stringify(
          pkg.chapters.map((c) => ({
            number: c.number,
            title: c.title,
            summary: c.summary,
            keyTakeaways: c.keyTakeaways || [],
          }))
        );
        sampleText = [
          pkg.epigraph,
          '',
          `Chapter 1: ${pkg.chapters[0]?.title || title}`,
          ...(pkg.chapters[0]?.paragraphs || []).slice(0, 2),
        ]
          .join('\n\n')
          .trim();
      } catch (err: any) {
        res.status(400).json({ error: err?.message || 'Could not parse uploaded digital book content.' });
        return;
      }
    }

    let coverImage = cat.cover_image;
    if (coverBase64) {
      const cleanedCover = coverBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const coverBuf = Buffer.from(cleanedCover, 'base64');
      const ext = detectImageExtension(coverBuf);
      if (!ext) {
        res.status(400).json({ error: 'Uploaded cover must be a valid PNG, JPEG, or WebP image.' });
        return;
      }
      const coverName = `${slug}-cover.${ext}`;
      const coverPath = resolveConfinedPath(COVER_STORAGE_DIR, coverName);
      fs.writeFileSync(coverPath, coverBuf);
      coverImage = `/api/covers/${coverName}`;
    }

    const hasRequiredFile =
      productFormat === 'pdf_guide' ? verifiedPdf : productFormat === 'digital_book' ? wordCount > 0 : verifiedPdf || wordCount > 0;
    const requestedPublish = req.body?.publicationStatus === 'draft' ? 'draft' : 'published';
    const pubStatus = requestedPublish === 'published' && hasRequiredFile ? 'published' : 'draft';
    const upStatus = hasRequiredFile ? 'uploaded' : 'pending';
    const genStatus = hasRequiredFile ? 'completed' : 'pending';

    const insert = db
      .prepare(`
        INSERT INTO products (
          guide_number, slug, title, subtitle, tagline, author, category_slug, category_name, subcategory, description,
          chapters_outline, sample_preview_text,
          price_ngn, price_usd, price_gbp, cover_image, cover_template, cover_palette,
          pdf_filename, pdf_storage_path, pdf_size_bytes, pdf_page_count, pdf_sha256, pdf_verified,
          product_format, digital_filename, digital_content_json, digital_reading_enabled, word_count,
          publication_status, generation_status, upload_status, quality_status, download_verified_at,
          is_featured, is_free
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        nextGuideNum,
        slug,
        title,
        subtitle,
        tagline,
        author,
        cat.slug,
        cat.name,
        subcategory,
        description,
        outlineJson,
        sampleText,
        isFree ? 0 : priceNgn,
        isFree ? 0 : priceUsd,
        isFree ? 0 : priceGbp,
        coverImage,
        coverTemplate,
        coverPalette,
        verifiedPdf ? pdfFilename : '',
        verifiedPdf ? `storage/pdfs/${pdfFilename}` : '',
        sizeBytes,
        pageCount,
        sha256,
        verifiedPdf ? 1 : 0,
        productFormat,
        wordCount > 0 ? digitalFilename : '',
        digitalContentJson,
        digitalReadingEnabled ? 1 : 0,
        wordCount,
        pubStatus,
        genStatus,
        upStatus,
        pubStatus === 'published' ? 'Published' : 'Draft',
        hasRequiredFile ? new Date().toISOString() : null,
        isFeatured ? 1 : 0,
        isFree ? 1 : 0
      );

    const newProductId = Number(insert.lastInsertRowid);
    syncProductToVault(newProductId, { changeNote: 'Initial creation via Admin Console', actor: 'admin', createNewVersion: true });
    const created = db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId);
    res.status(201).json({ product: serializeProduct(created) });
  });

  app.patch('/api/admin/products/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
    const subtitle = req.body?.subtitle !== undefined ? String(req.body.subtitle).trim() : existing.subtitle;
    const tagline = req.body?.tagline !== undefined ? String(req.body.tagline).trim() : existing.tagline;
    const author = req.body?.author !== undefined ? String(req.body.author).trim() : existing.author;
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
    const categorySlug = req.body?.categorySlug ? String(req.body.categorySlug).trim() : existing.category_slug;
    const subcategory = req.body?.subcategory !== undefined ? String(req.body.subcategory).trim() : existing.subcategory || 'General';
    const cat = db.prepare('SELECT slug, name FROM categories WHERE slug = ?').get(categorySlug) as any;
    const resolvedCategorySlug = cat ? cat.slug : existing.category_slug;
    const resolvedCategoryName = cat ? cat.name : existing.category_name;

    const productFormat = ['pdf_guide', 'digital_book', 'both'].includes(req.body?.productFormat)
      ? req.body.productFormat
      : existing.product_format || 'both';
    const isFree = req.body?.isFree !== undefined ? (req.body.isFree ? 1 : 0) : existing.is_free;
    const priceNgn = isFree ? 0 : req.body?.priceNgn !== undefined ? Math.max(0, Number(req.body.priceNgn)) : Number(existing.price_ngn);
    const priceUsd = isFree ? 0 : req.body?.priceUsd !== undefined ? Math.max(0, Number(req.body.priceUsd)) : Number(existing.price_usd);
    const priceGbp = isFree ? 0 : req.body?.priceGbp !== undefined ? Math.max(0, Number(req.body.priceGbp)) : Number(existing.price_gbp);
    const isFeatured = req.body?.isFeatured !== undefined ? (req.body.isFeatured ? 1 : 0) : existing.is_featured;
    const digitalReadingEnabled =
      req.body?.digitalReadingEnabled !== undefined ? (req.body.digitalReadingEnabled ? 1 : 0) : Number(existing.digital_reading_enabled ?? 1);
    const coverTemplate = req.body?.coverTemplate ? String(req.body.coverTemplate) : existing.cover_template || 'editorial_folio';
    const coverPalette = req.body?.coverPalette ? String(req.body.coverPalette) : existing.cover_palette || 'emerald';
    const nextStatus = req.body?.publicationStatus ? String(req.body.publicationStatus) : existing.publication_status;

    if (nextStatus === 'published') {
      const pdfOk = existing.pdf_filename ? verifyPdfOnDisk(existing.pdf_filename).verified : false;
      const digOk = Boolean(existing.digital_content_json && String(existing.digital_content_json).length > 10);
      if (productFormat === 'pdf_guide' && !pdfOk) {
        res.status(400).json({ error: 'Cannot publish PDF edition until a valid PDF file is uploaded.' });
        return;
      }
      if (productFormat === 'digital_book' && !digOk) {
        res.status(400).json({ error: 'Cannot publish Digital Book until its manuscript file is uploaded.' });
        return;
      }
      if (productFormat === 'both' && (!pdfOk || !digOk)) {
        res.status(400).json({ error: 'Upload both a verified PDF and Digital manuscript before publishing as dual format.' });
        return;
      }
    }

    const nextQuality = nextStatus === 'published' ? 'Published' : existing.quality_status === 'Published' ? 'Draft' : existing.quality_status || 'Draft';

    db.prepare(`
      UPDATE products SET
        title = ?, subtitle = ?, tagline = ?, author = ?,
        category_slug = ?, category_name = ?, subcategory = ?, description = ?,
        product_format = ?, price_ngn = ?, price_usd = ?, price_gbp = ?,
        is_featured = ?, is_free = ?, digital_reading_enabled = ?,
        cover_template = ?, cover_palette = ?, publication_status = ?, quality_status = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      title,
      subtitle,
      tagline,
      author,
      resolvedCategorySlug,
      resolvedCategoryName,
      subcategory,
      description,
      productFormat,
      priceNgn,
      priceUsd,
      priceGbp,
      isFeatured,
      isFree,
      digitalReadingEnabled,
      coverTemplate,
      coverPalette,
      nextStatus,
      nextQuality,
      id
    );

    syncProductToVault(id, { changeNote: 'Product metadata updated', actor: 'admin' });
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json({ product: serializeProduct(updated) });
  });

  app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  app.post('/api/admin/products/:id/upload', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const pdfBase64 = String(req.body?.pdfBase64 || '').trim();
    const digitalBase64 = String(req.body?.digitalBase64 || '').trim();
    const digitalText = String(req.body?.digitalText || '').trim();
    const coverBase64 = String(req.body?.coverBase64 || '').trim();

    if (!pdfBase64 && !digitalBase64 && !digitalText && !coverBase64) {
      res.status(400).json({ error: 'Provide a PDF file, Digital manuscript file, or Cover image to upload.' });
      return;
    }

    if (pdfBase64) {
      const cleaned = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Uploaded file failed %PDF- signature validation.' });
        return;
      }

      const pdfFilename = existing.pdf_filename || `${existing.slug}.pdf`;
      const target = resolveConfinedPath(PDF_STORAGE_DIR, pdfFilename);
      fs.writeFileSync(target, buf);
      const v = verifyPdfOnDisk(pdfFilename);
      if (!v.verified) {
        res.status(400).json({ error: v.error || 'Uploaded PDF failed structural verification.' });
        return;
      }

      db.prepare(`
        UPDATE products SET
          pdf_filename = ?, pdf_storage_path = ?, pdf_size_bytes = ?, pdf_page_count = ?, pdf_sha256 = ?,
          pdf_verified = 1, upload_status = 'uploaded', generation_status = 'completed',
          publication_status = 'published', quality_status = 'Published', download_verified_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(pdfFilename, `storage/pdfs/${pdfFilename}`, v.sizeBytes, v.pageCount, v.sha256, id);
    }

    if (digitalBase64 || digitalText) {
      const rawDigital = digitalBase64
        ? Buffer.from(digitalBase64.replace(/^data:[^;]+;base64,/, ''), 'base64').toString('utf8')
        : digitalText;
      const pkg = parseDigitalBookUpload(rawDigital, existing.title);
      const digFile = existing.digital_filename || `${existing.slug}.json`;
      saveDigitalContentToDisk(digFile, pkg);
      const outlineJson = JSON.stringify(
        pkg.chapters.map((c) => ({ number: c.number, title: c.title, summary: c.summary, keyTakeaways: c.keyTakeaways || [] }))
      );
      db.prepare(`
        UPDATE products SET
          digital_filename = ?, digital_content_json = ?, word_count = ?, chapters_outline = ?,
          digital_reading_enabled = 1, upload_status = 'uploaded', publication_status = 'published',
          quality_status = 'Published', updated_at = datetime('now')
        WHERE id = ?
      `).run(digFile, JSON.stringify(pkg), pkg.wordCount, outlineJson, id);
    }

    if (coverBase64) {
      const cleanedCover = coverBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const coverBuf = Buffer.from(cleanedCover, 'base64');
      const ext = detectImageExtension(coverBuf);
      if (!ext) {
        res.status(400).json({ error: 'Uploaded cover must be a valid PNG, JPEG, or WebP image.' });
        return;
      }
      const coverName = `${existing.slug}-cover-${Date.now().toString(36)}.${ext}`;
      const coverPath = resolveConfinedPath(COVER_STORAGE_DIR, coverName);
      fs.writeFileSync(coverPath, coverBuf);
      db.prepare("UPDATE products SET cover_image = ?, updated_at = datetime('now') WHERE id = ?").run(
        `/api/covers/${coverName}`,
        id
      );
    }

    syncProductToVault(id, { changeNote: 'Uploaded updated media/document', actor: 'admin', createNewVersion: Boolean(pdfBase64) });
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json({ product: serializeProduct(updated) });
  });

  app.post('/api/admin/products/:id/regenerate', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const bp = findBlueprintBySlug(existing.slug);
    if (bp) {
      await generateAndSyncGuide(bp, true);
      const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      res.json({ product: serializeProduct(updated) });
      return;
    }

    // Custom AI-generated guide fallback regeneration via Gemini
    try {
      const research = await researchTopicWithGemini(existing.title, existing.category_name);
      const manuscript = await generateFullGuideManuscript(existing.title, existing.category_name, research.researchSummary);
      const out = await renderGuidePdf({
        slug: existing.slug,
        guideNumber: existing.guide_number,
        categoryCode: 'AI',
        categoryName: existing.category_name,
        manuscript,
      });
      const v = verifyPdfOnDisk(out.filename);
      db.prepare(`
        UPDATE products SET
          pdf_size_bytes = ?, pdf_page_count = ?, pdf_sha256 = ?, pdf_verified = ?,
          generation_status = ?, upload_status = ?, publication_status = ?, download_verified_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(
        v.sizeBytes,
        v.pageCount,
        v.sha256,
        v.verified ? 1 : 0,
        v.verified ? 'completed' : 'failed',
        v.verified ? 'uploaded' : 'failed',
        v.verified ? 'published' : 'failed',
        id
      );
      syncProductToVault(id, { changeNote: 'Regenerated PDF edition', actor: 'admin', createNewVersion: true });
      const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      res.json({ product: serializeProduct(updated) });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'PDF regeneration failed.' });
    }
  });

  app.get('/api/admin/products/:id/preview', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!product || !product.pdf_filename) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }
    const v = verifyPdfOnDisk(product.pdf_filename);
    if (!v.verified) {
      res.status(404).json({ error: 'PDF file is missing or unverified.' });
      return;
    }
    const filePath = resolveConfinedPath(PDF_STORAGE_DIR, product.pdf_filename);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(product.pdf_filename)}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/admin/products/:id/digital', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    let content = parseJsonSafe<DigitalBookPackage | null>(product.digital_content_json, null);
    if ((!content || !Array.isArray(content.chapters)) && product.digital_filename) {
      content = readDigitalContentFromDisk(product.digital_filename);
    }
    res.json({
      product: serializeProduct(product),
      content: content || { epigraph: product.subtitle || product.title, wordCount: 0, readingMinutes: 0, chapters: [] },
    });
  });

  app.put('/api/admin/products/:id/digital-chapters', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const rawChapters = req.body?.chapters;
    if (!Array.isArray(rawChapters) || rawChapters.length === 0) {
      res.status(400).json({ error: 'Provide at least one chapter to save.' });
      return;
    }

    let currentPkg = parseJsonSafe<DigitalBookPackage | null>(existing.digital_content_json, null);
    if (!currentPkg && existing.digital_filename) {
      currentPkg = readDigitalContentFromDisk(existing.digital_filename);
    }

    const normalizedChapters = rawChapters.map((c: any, idx: number) => ({
      number: Number(c.number || idx + 1),
      title: String(c.title || `Chapter ${idx + 1}`).trim(),
      summary: String(c.summary || '').trim(),
      paragraphs: Array.isArray(c.paragraphs)
        ? c.paragraphs.map((p: any) => String(p).trim()).filter(Boolean)
        : [],
      sections: Array.isArray(c.sections)
        ? c.sections.map((s: any, sIdx: number) => ({
            id: String(s.id || `ch-${idx + 1}-sec-${sIdx + 1}`),
            heading: String(s.heading || `Section ${sIdx + 1}`).trim(),
            paragraphs: Array.isArray(s.paragraphs)
              ? s.paragraphs.map((p: any) => String(p).trim()).filter(Boolean)
              : typeof s.text === 'string'
                ? s.text.split(/\n{2,}/).map((p: string) => p.trim()).filter(Boolean)
                : [],
          }))
        : [],
      checklist: Array.isArray(c.checklist) ? c.checklist.map((x: any) => String(x).trim()).filter(Boolean) : undefined,
      keyTakeaways: Array.isArray(c.keyTakeaways)
        ? c.keyTakeaways.map((x: any) => String(x).trim()).filter(Boolean)
        : undefined,
    }));

    const nextPkg: DigitalBookPackage = {
      ...(currentPkg || { epigraph: existing.subtitle || existing.title, wordCount: 0, readingMinutes: 0, chapters: [] }),
      epigraph: req.body?.epigraph !== undefined ? String(req.body.epigraph).trim() : currentPkg?.epigraph || existing.title,
      introduction: req.body?.introduction !== undefined ? String(req.body.introduction).trim() : currentPkg?.introduction,
      conclusion: req.body?.conclusion !== undefined ? String(req.body.conclusion).trim() : currentPkg?.conclusion,
      chapters: normalizedChapters,
    };
    nextPkg.wordCount = computeWordCountFromDigital(nextPkg);
    nextPkg.readingMinutes = Math.max(5, Math.ceil(nextPkg.wordCount / 220));

    const digFilename = existing.digital_filename || `${existing.slug}.json`;
    saveDigitalContentToDisk(digFilename, nextPkg);

    if (req.body?.regeneratePdf && (existing.product_format || 'both') !== 'digital_book') {
      const cat = db.prepare('SELECT code FROM categories WHERE slug = ?').get(existing.category_slug) as { code: string } | undefined;
      await renderGuidePdf({
        slug: existing.slug,
        guideNumber: Number(existing.guide_number || 1),
        categoryCode: cat?.code || 'SV',
        categoryName: existing.category_name,
        coverPalette: existing.cover_palette || 'emerald',
        author: existing.author || 'SkillVault Editorial',
        manuscript: {
          title: existing.title,
          subtitle: existing.subtitle || '',
          description: existing.description || '',
          whatYouLearn: parseJsonSafe<string[]>(existing.what_you_learn, []),
          whoIsItFor: parseJsonSafe<string[]>(existing.who_is_it_for, []),
          disclaimer: existing.disclaimer || '',
          introduction: nextPkg.introduction || existing.description || '',
          chapters: normalizedChapters.map((ch) => ({
            number: ch.number,
            title: ch.title,
            summary: ch.summary,
            keyTakeaways: ch.keyTakeaways || [],
            sections:
              ch.sections && ch.sections.length > 0
                ? ch.sections.map((s: { heading: string; paragraphs: string[] }) => ({
                    heading: s.heading,
                    paragraphs: s.paragraphs,
                  }))
                : [{ heading: ch.title, paragraphs: ch.paragraphs }],
          })),
          illustrativeCaseStudy: nextPkg.illustrativeCaseStudy || {
            title: `Applying ${existing.title}`,
            context: nextPkg.introduction || existing.description || '',
            executionSteps: normalizedChapters.slice(0, 4).map((c) => c.title),
            realisticOutcomes: nextPkg.conclusion || existing.subtitle || '',
          },
          actionPlan30Days: nextPkg.actionPlan30Days || [
            { week: 'Weeks 1–2', focus: 'Foundation', tasks: normalizedChapters.slice(0, 3).map((c) => c.title) },
            { week: 'Weeks 3–4', focus: 'Consolidation', tasks: normalizedChapters.slice(3, 6).map((c) => c.title) },
          ],
          conclusion: nextPkg.conclusion || existing.description || '',
          references: parseJsonSafe<any[]>(existing.references_json, []),
        },
      });
    }

    const pdfCheck = (existing.product_format || 'both') !== 'digital_book' && existing.pdf_filename ? verifyPdfOnDisk(existing.pdf_filename) : null;
    const validation = validateBookQuality({
      slug: existing.slug,
      title: existing.title,
      description: existing.description,
      productFormat: (existing.product_format || 'both') as any,
      digitalReadingEnabled: true,
      digitalPkg: nextPkg,
      pdfVerification: pdfCheck,
    });

    const outlineJson = JSON.stringify(
      nextPkg.chapters.map((c) => ({ number: c.number, title: c.title, summary: c.summary, keyTakeaways: c.keyTakeaways || [] }))
    );

    db.prepare(`
      UPDATE products SET
        digital_filename = ?,
        digital_content_json = ?,
        digital_reading_enabled = 1,
        word_count = ?,
        chapters_outline = ?,
        pdf_verified = COALESCE(?, pdf_verified),
        pdf_size_bytes = COALESCE(?, pdf_size_bytes),
        pdf_page_count = COALESCE(?, pdf_page_count),
        quality_status = ?,
        quality_report_json = ?,
        content_hash = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      digFilename,
      JSON.stringify(nextPkg),
      nextPkg.wordCount,
      outlineJson,
      pdfCheck ? (pdfCheck.verified ? 1 : 0) : null,
      pdfCheck ? pdfCheck.sizeBytes : null,
      pdfCheck ? pdfCheck.pageCount : null,
      validation.status,
      JSON.stringify(validation.report),
      validation.contentHash,
      id
    );

    syncProductToVault(id, { changeNote: 'Digital chapters updated', actor: 'admin', createNewVersion: Boolean(req.body?.regeneratePdf) });
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json({ product: serializeProduct(updated), content: nextPkg, validation });
  });

  function serializeCatalogBatch(row: any) {
    return {
      batch_number: Number(row.batch_number),
      title: row.name || `Batch ${row.batch_number}`,
      name: row.name || `Batch ${row.batch_number}`,
      start_index: Number(row.start_index || 0),
      end_index: Number(row.end_index || 0),
      target_count: Number(row.total_books || 0),
      total_books: Number(row.total_books || 0),
      completed_count: Number(row.completed_books || 0),
      completed_books: Number(row.completed_books || 0),
      failed_count: Number(row.failed_books || 0),
      failed_books: Number(row.failed_books || 0),
      status: row.status || 'pending',
      last_completed_slug: row.last_completed_slug || null,
      updated_at: row.updated_at || null,
    };
  }

  app.get('/api/admin/catalog/batches', requireAdmin, (_req, res) => {
    ensureCatalogBatchesSeeded();
    const batches = db.prepare('SELECT * FROM catalog_batches ORDER BY batch_number ASC').all().map(serializeCatalogBatch);
    res.json({ batches, catalogTargetCount: ALL_CATALOG_BOOKS.length, syncStatus: getCatalogBatchSyncStatus() });
  });

  app.post('/api/admin/catalog/run-batch', requireAdmin, async (req, res) => {
    const syncStatus = getCatalogBatchSyncStatus();
    if (syncStatus.running) {
      res.status(409).json({
        error: `Catalog sync (${syncStatus.activeLabel || 'background task'}) is already running. Wait for it to finish and refresh batches.`,
      });
      return;
    }
    const batchNumber = req.body?.batchNumber === 'all' ? 'all' : Number(req.body?.batchNumber || 1);
    const forceRegenerate = Boolean(req.body?.forceRegenerate);
    try {
      if (batchNumber === 'all') {
        const summary = await syncAllCatalogBatches(forceRegenerate);
        reconcileVaultInventory(false);
        const batches = db.prepare('SELECT * FROM catalog_batches ORDER BY batch_number ASC').all().map(serializeCatalogBatch);
        res.json({ summary, batches });
      } else {
        const result = await syncCatalogBatch(batchNumber, forceRegenerate);
        reconcileVaultInventory(false);
        const batches = db.prepare('SELECT * FROM catalog_batches ORDER BY batch_number ASC').all().map(serializeCatalogBatch);
        res.json({ result, batches });
      }
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Batch execution failed.' });
    }
  });

  app.post('/api/admin/catalog/validate-all', requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT id, slug, title, description, product_format, digital_reading_enabled, pdf_filename, digital_filename, digital_content_json, publication_status FROM products')
      .all() as any[];

    const existingTitlesBySlug = new Map<string, string>();
    const existingHashesBySlug = new Map<string, string>();
    for (const r of rows) {
      existingTitlesBySlug.set(r.slug, r.title);
    }

    const summary: Record<string, number> = {
      Published: 0,
      'Needs Review': 0,
      Draft: 0,
      'Missing File': 0,
      'Failed Validation': 0,
    };

    const updateStmt = db.prepare(`
      UPDATE products
      SET quality_status = ?, quality_report_json = ?, content_hash = ?, publication_status = ?, updated_at = datetime('now')
      WHERE id = ?
    `);

    for (const r of rows) {
      const fmt = (r.product_format || 'both') as 'pdf_guide' | 'digital_book' | 'both';
      let pkg = parseJsonSafe<DigitalBookPackage | null>(r.digital_content_json, null);
      if (!pkg && r.digital_filename) {
        pkg = readDigitalContentFromDisk(r.digital_filename);
      }
      const pdfCheck = fmt !== 'digital_book' && r.pdf_filename ? verifyPdfOnDisk(r.pdf_filename) : null;
      const outcome = validateBookQuality({
        slug: r.slug,
        title: r.title,
        description: r.description || '',
        productFormat: fmt,
        digitalReadingEnabled: Boolean(r.digital_reading_enabled ?? 1),
        digitalPkg: pkg,
        pdfVerification: pdfCheck,
        context: { existingTitlesBySlug, existingHashesBySlug },
      });
      if (outcome.contentHash) existingHashesBySlug.set(r.slug, outcome.contentHash);
      const nextPub = outcome.status === 'Published' ? 'published' : 'draft';
      updateStmt.run(outcome.status, JSON.stringify(outcome.report), outcome.contentHash, nextPub, r.id);
      summary[outcome.status] = (summary[outcome.status] || 0) + 1;
    }

    res.json({ totalChecked: rows.length, summary });
  });

  app.post('/api/admin/catalog/import-bulk', requireAdmin, async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const autoPublish = Boolean(req.body?.autoPublish);
    if (rows.length === 0) {
      res.status(400).json({ error: 'Provide an array of book rows to import.' });
      return;
    }
    if (rows.length > 200) {
      res.status(400).json({ error: 'Maximum 200 rows per bulk import batch.' });
      return;
    }

    const categories = db.prepare('SELECT slug, code, name, cover_image FROM categories').all() as Array<{
      slug: string;
      code: string;
      name: string;
      cover_image: string;
    }>;
    const catMap = new Map(categories.map((c) => [c.slug, c]));

    const maxGuideRow = db.prepare('SELECT COALESCE(MAX(guide_number), 808) as mx FROM products').get() as { mx: number };
    let nextGuideNum = Number(maxGuideRow.mx) + 1;

    const results: Array<{ index: number; title: string; slug: string; status: string; message: string }> = [];
    let importedCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const item = rows[i] || {};
      const title = String(item.title || '').trim();
      const subtitle = String(item.subtitle || '').trim();
      const description = String(item.description || '').trim();
      const categorySlug = String(item.categorySlug || 'business-entrepreneurship').trim();
      const subcategory = String(item.subcategory || 'General').trim();
      const productFormat = ['pdf_guide', 'digital_book', 'both'].includes(item.productFormat) ? item.productFormat : 'digital_book';
      const author = String(item.author || 'SkillVault Editorial Team').trim();
      const priceNgn = Math.max(0, Number(item.priceNgn ?? 4500));
      const isFree = Boolean(item.isFree) || priceNgn === 0;
      const cat = catMap.get(categorySlug);

      if (!cat) {
        results.push({ index: i + 1, title: title || `Row ${i + 1}`, slug: '', status: 'skipped', message: `Unknown categorySlug "${categorySlug}"` });
        continue;
      }
      if (title.length < 6 || description.length < 40) {
        results.push({ index: i + 1, title: title || `Row ${i + 1}`, slug: '', status: 'skipped', message: 'Title (<6 chars) or description (<40 chars) incomplete.' });
        continue;
      }

      let slug = slugifyTitle(title);
      if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
        results.push({ index: i + 1, title, slug, status: 'skipped', message: 'Duplicate slug already exists in catalog.' });
        continue;
      }

      const rawDigital = typeof item.digitalText === 'string' && item.digitalText.trim()
        ? item.digitalText
        : Array.isArray(item.chapters)
          ? JSON.stringify({ epigraph: subtitle || title, chapters: item.chapters })
          : '';

      let pkg: DigitalBookPackage | null = null;
      let digitalFilename = '';
      if (rawDigital.trim()) {
        try {
          pkg = parseDigitalBookUpload(rawDigital, title);
          digitalFilename = `${slug}.json`;
          saveDigitalContentToDisk(digitalFilename, pkg);
        } catch {
          pkg = null;
        }
      }

      let pdfFilename = '';
      let pdfCheck = null;
      if ((productFormat === 'pdf_guide' || productFormat === 'both') && pkg && pkg.chapters.length >= 6) {
        const out = await renderGuidePdf({
          slug,
          guideNumber: nextGuideNum,
          categoryCode: cat.code,
          categoryName: cat.name,
          author,
          manuscript: {
            title,
            subtitle: subtitle || title,
            description,
            whatYouLearn: pkg.whatYouLearn || [description],
            whoIsItFor: pkg.whoIsItFor || ['Self-directed learners and practitioners'],
            disclaimer: 'Educational purpose manual.',
            introduction: pkg.introduction || description,
            chapters: pkg.chapters.map((c) => ({
              number: c.number,
              title: c.title,
              summary: c.summary || c.title,
              keyTakeaways: c.keyTakeaways || [],
              sections: c.sections && c.sections.length > 0 ? c.sections.map((s) => ({ heading: s.heading, paragraphs: s.paragraphs })) : [{ heading: c.title, paragraphs: c.paragraphs }],
            })),
            illustrativeCaseStudy: pkg.illustrativeCaseStudy || {
              title: `Applying ${title}`,
              context: description,
              executionSteps: pkg.chapters.slice(0, 4).map((c) => c.title),
              realisticOutcomes: subtitle || title,
            },
            actionPlan30Days: pkg.actionPlan30Days || [{ week: 'Month 1', focus: 'Implementation', tasks: pkg.chapters.slice(0, 4).map((c) => c.title) }],
            conclusion: pkg.conclusion || description,
            references: [],
          },
        });
        pdfFilename = out.filename;
        pdfCheck = verifyPdfOnDisk(pdfFilename);
      }

      const validation = validateBookQuality({
        slug,
        title,
        description,
        productFormat: productFormat as any,
        digitalReadingEnabled: productFormat !== 'pdf_guide' && Boolean(pkg),
        digitalPkg: pkg,
        pdfVerification: pdfCheck,
      });

      const finalQualityStatus = pkg ? validation.status : 'Draft';
      const pubStatus = autoPublish && finalQualityStatus === 'Published' ? 'published' : 'draft';
      const outlineJson = pkg
        ? JSON.stringify(pkg.chapters.map((c) => ({ number: c.number, title: c.title, summary: c.summary, keyTakeaways: c.keyTakeaways || [] })))
        : '[]';

      db.prepare(`
        INSERT INTO products (
          guide_number, slug, title, subtitle, tagline, author, category_slug, category_name, subcategory,
          description, chapters_outline, sample_preview_text,
          price_ngn, price_usd, price_gbp, cover_image,
          pdf_filename, pdf_storage_path, pdf_size_bytes, pdf_page_count, pdf_sha256, pdf_verified,
          product_format, digital_filename, digital_content_json, digital_reading_enabled, word_count,
          publication_status, generation_status, upload_status, quality_status, quality_report_json, content_hash,
          is_free
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        nextGuideNum++,
        slug,
        title,
        subtitle || title,
        subtitle || title,
        author,
        cat.slug,
        cat.name,
        subcategory,
        description,
        outlineJson,
        description,
        isFree ? 0 : priceNgn,
        isFree ? 0 : Math.max(3, Math.round(priceNgn / 1000)),
        isFree ? 0 : Math.max(2, Math.round(priceNgn / 1250)),
        cat.cover_image,
        pdfFilename,
        pdfFilename ? `storage/pdfs/${pdfFilename}` : '',
        pdfCheck?.sizeBytes || 0,
        pdfCheck?.pageCount || 0,
        pdfCheck?.sha256 || '',
        pdfCheck?.verified ? 1 : 0,
        productFormat,
        digitalFilename,
        pkg ? JSON.stringify(pkg) : '',
        productFormat !== 'pdf_guide' && Boolean(pkg) ? 1 : 0,
        pkg?.wordCount || 0,
        pubStatus,
        pubStatus === 'published' ? 'completed' : 'pending',
        pkg || pdfCheck?.verified ? 'uploaded' : 'pending',
        finalQualityStatus,
        JSON.stringify(validation.report),
        validation.contentHash,
        isFree ? 1 : 0
      );

      const importedId = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug) as { id: number } | undefined;
      if (importedId) {
        syncProductToVault(importedId.id, { changeNote: 'Bulk imported to catalog', actor: 'admin', createNewVersion: true });
      }
      importedCount++;
      results.push({ index: i + 1, title, slug, status: finalQualityStatus, message: pubStatus === 'published' ? 'Imported & Published' : 'Imported as Draft / Review' });
    }

    res.status(201).json({ importedCount, totalSubmitted: rows.length, results });
  });

  app.get('/api/admin/queue', requireAdmin, (_req, res) => {
    const jobs = db.prepare('SELECT * FROM generation_jobs ORDER BY id DESC LIMIT 100').all();
    res.json({ jobs, catalogTargetCount: ALL_CATALOG_BOOKS.length });
  });

  app.post('/api/admin/queue/produce-missing', requireAdmin, async (_req, res) => {
    const summary = await syncAllCatalogPdfs(false);
    res.json({ summary });
  });

  app.post('/api/admin/ai/generate', requireAdmin, async (req, res) => {
    const topic = String(req.body?.topic || '').trim();
    const categorySlug = String(req.body?.categorySlug || 'artificial-intelligence-technology').trim();
    const priceNgn = Math.max(0, Number(req.body?.priceNgn ?? 5000));
    const priceUsd = Math.max(0, Number(req.body?.priceUsd ?? 5));
    const priceGbp = Math.max(0, Number(req.body?.priceGbp ?? 4));
    const productFormat = ['pdf_guide', 'digital_book', 'both'].includes(req.body?.productFormat)
      ? req.body.productFormat
      : 'both';
    const autoPublish = req.body?.autoPublish !== false;

    if (topic.length < 5) {
      res.status(400).json({ error: 'Enter a clear topic or book title (at least 5 characters).' });
      return;
    }
    const cat = db.prepare('SELECT * FROM categories WHERE slug = ?').get(categorySlug) as any;
    if (!cat) {
      res.status(400).json({ error: 'Invalid category selected.' });
      return;
    }

    const jobInsert = db
      .prepare(`
        INSERT INTO generation_jobs (title, category_slug, topic, stage, status, progress_pct)
        VALUES (?, ?, ?, 'researching', 'running', 20)
      `)
      .run(topic, cat.slug, topic);
    const jobId = Number(jobInsert.lastInsertRowid);

    try {
      const research = await researchTopicWithGemini(topic, cat.name);
      db.prepare(`UPDATE generation_jobs SET stage = 'writing', progress_pct = 55, research_notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
        research.researchSummary,
        jobId
      );

      const manuscript = await generateFullGuideManuscript(topic, cat.name, research.researchSummary);
      db.prepare(`UPDATE generation_jobs SET stage = 'rendering', progress_pct = 80, outline_json = ?, updated_at = datetime('now') WHERE id = ?`).run(
        JSON.stringify(manuscript.chapters.map((c) => ({ number: c.number, title: c.title, summary: c.summary, keyTakeaways: c.keyTakeaways }))),
        jobId
      );

      let slug = slugifyTitle(manuscript.title || topic);
      if (db.prepare('SELECT id FROM products WHERE slug = ?').get(slug)) {
        slug = `${slug}-${Date.now().toString(36)}`;
      }
      const maxGuideRow = db.prepare('SELECT COALESCE(MAX(guide_number), 50) as mx FROM products').get() as { mx: number };
      const nextGuideNum = Number(maxGuideRow.mx) + 1;

      const needsPdf = productFormat !== 'digital_book';
      const needsDigital = productFormat !== 'pdf_guide';

      let renderedFilename = '';
      let sizeBytes = 0;
      let pageCount = 0;
      let sha256 = '';
      let pdfOk = !needsPdf;
      let pdfVerification: ReturnType<typeof verifyPdfOnDisk> | null = null;

      if (needsPdf) {
        const rendered = await renderGuidePdf({
          slug,
          guideNumber: nextGuideNum,
          categoryCode: cat.code,
          categoryName: cat.name,
          author: 'SkillVault Editorial Studio',
          manuscript,
        });
        renderedFilename = rendered.filename;
        const v = verifyPdfOnDisk(rendered.filename);
        pdfVerification = v;
        pdfOk = v.verified;
        sizeBytes = v.sizeBytes;
        pageCount = v.pageCount;
        sha256 = v.sha256;
      }

      const digitalFilename = `${slug}.json`;
      const digitalPkg: DigitalBookPackage = {
        epigraph: manuscript.subtitle || manuscript.title || topic,
        introduction: manuscript.introduction || '',
        chapters: (manuscript.chapters || []).map((c, idx) => ({
          number: Number(c.number || idx + 1),
          title: c.title,
          summary: c.summary || '',
          keyTakeaways: c.keyTakeaways || [],
          paragraphs: (c.sections || []).flatMap((s) => s.paragraphs || []),
          sections: (c.sections || []).map((s, sIdx) => ({
            id: `ch-${idx + 1}-sec-${sIdx + 1}`,
            heading: s.heading || `Section ${sIdx + 1}`,
            paragraphs: s.paragraphs || [],
            bulletPoints: s.bulletPoints,
            checklist: s.checklist,
            callout: s.callout,
            table: s.table,
          })),
        })),
        illustrativeCaseStudy: manuscript.illustrativeCaseStudy,
        actionPlan30Days: manuscript.actionPlan30Days,
        conclusion: manuscript.conclusion || '',
        wordCount: 0,
        readingMinutes: 10,
      };
      digitalPkg.wordCount = computeWordCountFromDigital(digitalPkg);
      digitalPkg.readingMinutes = Math.max(5, Math.ceil(digitalPkg.wordCount / 220));
      if (needsDigital) {
        saveDigitalContentToDisk(digitalFilename, digitalPkg);
      }

      const validation = validateBookQuality({
        slug,
        title: manuscript.title || topic,
        description: manuscript.description || research.researchSummary,
        productFormat: productFormat as any,
        digitalReadingEnabled: needsDigital,
        manuscript,
        digitalPkg: needsDigital ? digitalPkg : null,
        pdfVerification,
      });

      const outline = (manuscript.chapters || []).map((c) => ({
        number: c.number,
        title: c.title,
        summary: c.summary,
        keyTakeaways: c.keyTakeaways,
      }));
      const sampleText = [manuscript.introduction, '', `Chapter 1: ${manuscript.chapters[0]?.title || ''}`, manuscript.chapters[0]?.summary || '']
        .join('\n')
        .trim();

      const filesReady = (needsPdf ? pdfOk : true) && (needsDigital ? digitalPkg.wordCount > 0 : true);
      const pubStatus = filesReady && autoPublish ? 'published' : 'draft';
      const qualityStatus = !filesReady ? 'Missing File' : validation.status;

      const prodRes = db
        .prepare(`
          INSERT INTO products (
            guide_number, slug, title, subtitle, category_slug, category_name, subcategory, description,
            what_you_learn, who_is_it_for, chapters_outline, sample_preview_text,
            price_ngn, price_usd, price_gbp, cover_image,
            pdf_filename, pdf_storage_path, pdf_size_bytes, pdf_page_count, pdf_sha256, pdf_verified,
            product_format, digital_filename, digital_content_json, digital_reading_enabled, word_count,
            publication_status, generation_status, upload_status, quality_status, quality_report_json, download_verified_at,
            is_featured, is_free, disclaimer, references_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        `)
        .run(
          nextGuideNum,
          slug,
          manuscript.title || topic,
          manuscript.subtitle || '',
          cat.slug,
          cat.name,
          'AI Studio Releases',
          manuscript.description || research.researchSummary,
          JSON.stringify(manuscript.whatYouLearn || []),
          JSON.stringify(manuscript.whoIsItFor || []),
          JSON.stringify(outline),
          sampleText,
          priceNgn,
          priceUsd,
          priceGbp,
          cat.cover_image,
          renderedFilename,
          renderedFilename ? `storage/pdfs/${renderedFilename}` : '',
          sizeBytes,
          pageCount,
          sha256,
          pdfOk ? 1 : 0,
          productFormat,
          needsDigital ? digitalFilename : '',
          needsDigital ? JSON.stringify(digitalPkg) : '',
          needsDigital ? 1 : 0,
          digitalPkg.wordCount,
          pubStatus,
          filesReady ? 'completed' : 'failed',
          filesReady ? 'uploaded' : 'failed',
          qualityStatus,
          JSON.stringify(validation.report),
          filesReady ? new Date().toISOString() : null,
          priceNgn === 0 ? 1 : 0,
          manuscript.disclaimer || '',
          JSON.stringify(manuscript.references || research.keySources || [])
        );

      const productId = Number(prodRes.lastInsertRowid);
      db.prepare(`
        UPDATE generation_jobs
        SET product_id = ?, title = ?, stage = 'verified', status = 'completed', progress_pct = 100, pdf_filename = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(productId, manuscript.title || topic, renderedFilename || digitalFilename, jobId);

      syncProductToVault(productId, { changeNote: 'AI PDF Studio generation', actor: 'admin', createNewVersion: true });
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      res.status(201).json({
        jobId,
        validation,
        product: serializeProduct(product),
      });
    } catch (err: any) {
      db.prepare(`
        UPDATE generation_jobs
        SET stage = 'failed', status = 'failed', error_message = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(err?.message || 'AI generation failed', jobId);
      res.status(500).json({ error: err?.message || 'AI PDF generation failed.' });
    }
  });

  app.get('/api/admin/users', requireAdmin, (_req, res) => {
    const users = db
      .prepare(`
        SELECT u.id, u.name, u.email, u.role, u.status, u.preferred_currency,
               COALESCE(u.publisher_approved, 0) as publisher_approved,
               u.publisher_commission_pct,
               u.created_at,
               (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.payment_status = 'completed') as orders_count,
               (SELECT COUNT(*) FROM library_access la WHERE la.user_id = u.id) as library_count,
               EXISTS(SELECT 1 FROM affiliates a WHERE a.user_id = u.id) as is_affiliate
        FROM users u
        ORDER BY CASE WHEN u.role IN ('super_admin', 'admin', 'authorized_admin') THEN 0 ELSE 1 END, u.created_at DESC
      `)
      .all();
    res.json({ users });
  });

  app.patch('/api/admin/users/:id/status', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as any;
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (isSuperAdminRole(target.role) && target.id === req.user?.id) {
      res.status(400).json({ error: 'Cannot suspend the active super administrator.' });
      return;
    }
    const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
    db.prepare("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
    res.json({ ok: true, status });
  });

  app.patch('/api/admin/users/:id/role', requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const nextRole = String(req.body?.role || '').trim();
    const allowed: UserRole[] = ['customer', 'affiliate', 'authorized_admin', 'super_admin'];
    if (!allowed.includes(nextRole as UserRole)) {
      res.status(400).json({ error: 'Role must be customer, affiliate, authorized_admin, or super_admin.' });
      return;
    }
    const target = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id) as any;
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (target.id === req.user?.id && nextRole !== 'super_admin' && target.role !== 'admin') {
      res.status(400).json({ error: 'You cannot demote your own active administrator account.' });
      return;
    }
    db.prepare("UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?").run(nextRole, id);
    res.json({ ok: true, id, role: nextRole });
  });

  app.post('/api/admin/users/:id/reset-token', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(id) as any;
    if (!user) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE users SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?').run(
      hashToken(resetCode),
      expiresAt,
      user.id
    );
    res.json({ ok: true, email: user.email, resetCode, expiresAt });
  });

  app.get('/api/admin/orders', requireAdmin, (_req, res) => {
    const orders = db
      .prepare(`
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
      `)
      .all();
    res.json({ orders });
  });

  app.post('/api/admin/orders/:id/verify-paystack', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as any;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.payment_status === 'completed') {
      res.json({ verified: true, order });
      return;
    }
    const paystackCfg = getPaystackRuntimeConfig();
    if (!paystackCfg.secretKey) {
      res.status(503).json({ error: 'Paystack secret key is not configured for the active mode.' });
      return;
    }
    try {
      const pRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(order.payment_reference)}`, {
        headers: { Authorization: `Bearer ${paystackCfg.secretKey}` },
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || pJson?.data?.status !== 'success') {
        res.status(400).json({ verified: false, error: pJson?.data?.gateway_response || 'Not verified successful by Paystack.' });
        return;
      }
      if (order.subscription_plan_id) {
        activateSubscriptionFromVerification({
          reference: order.payment_reference,
          paystackCustomerCode: pJson?.data?.customer?.customer_code || '',
          paystackSubscriptionCode: pJson?.data?.plan_object?.plan_code || '',
        });
        const updatedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
        res.json({ verified: true, order: updatedOrder });
        return;
      }
      const finalized = finalizeVerifiedOrder(order.id);
      res.json({ verified: true, order: finalized.order });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Paystack check failed.' });
    }
  });

  app.get('/api/admin/affiliates', requireAdmin, (_req, res) => {
    const affiliatesRaw = db
      .prepare(`
        SELECT a.*, u.name as user_name, u.email as user_email,
               (SELECT COUNT(*) FROM affiliate_commissions c WHERE c.affiliate_id = a.id AND c.status != 'reversed') as conversions_count,
               (SELECT COALESCE(SUM(commission_amount_ngn), 0) FROM affiliate_commissions c WHERE c.affiliate_id = a.id AND c.status IN ('approved', 'paid')) as earned_ngn
        FROM affiliates a
        JOIN users u ON u.id = a.user_id
        ORDER BY a.created_at DESC
      `)
      .all() as any[];

    const affiliates = affiliatesRaw.map((a) => ({
      ...a,
      ledger: getAffiliateLedgerSummary(a.id),
    }));

    const commissions = db
      .prepare(`
        SELECT c.*, o.order_number,
               CASE WHEN o.subscription_plan_id IS NOT NULL
                 THEN COALESCE(sp.name, 'All-Access Subscription')
                 ELSE COALESCE(p.title, 'SkillVault Guide')
               END as product_title,
               u.email as buyer_email, a.referral_code
        FROM affiliate_commissions c
        JOIN affiliates a ON a.id = c.affiliate_id
        JOIN orders o ON o.id = c.order_id
        LEFT JOIN products p ON p.id = o.product_id
        LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
        JOIN users u ON u.id = c.buyer_user_id
        ORDER BY c.created_at DESC
      `)
      .all();

    const payouts = db
      .prepare(`
        SELECT pr.*, a.referral_code as affiliate_code, u.name as user_name, u.email as user_email
        FROM payout_requests pr
        JOIN affiliates a ON a.id = pr.affiliate_id
        JOIN users u ON u.id = a.user_id
        ORDER BY pr.created_at DESC
      `)
      .all()
      .map((p: any) => ({
        ...p,
        bank_details: parseJsonSafe(p.bank_details_json, {}),
      }));

    res.json({ affiliates, commissions, payouts, financialSummary: getFinancialSummary() });
  });

  app.patch('/api/admin/affiliates/:id/status', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
    const customPct = req.body?.customCommissionPct;
    if (customPct !== undefined && customPct !== null && customPct !== '') {
      db.prepare('UPDATE affiliates SET status = ?, custom_commission_pct = ? WHERE id = ?').run(status, Number(customPct), id);
    } else {
      db.prepare('UPDATE affiliates SET status = ? WHERE id = ?').run(status, id);
    }
    res.json({ ok: true });
  });

  app.patch('/api/admin/commissions/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const status = ['pending', 'approved', 'paid', 'rejected', 'reversed'].includes(req.body?.status) ? req.body.status : 'approved';
    db.prepare("UPDATE affiliate_commissions SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
    res.json({ ok: true });
  });

  app.patch('/api/admin/payouts/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const status = ['pending', 'approved', 'paid', 'rejected'].includes(req.body?.status) ? req.body.status : 'approved';
    const note = String(req.body?.adminNote || '').trim();
    const manualPaymentRef = String(req.body?.manualPaymentRef || '').trim();
    const triggerTransfer = Boolean(req.body?.triggerTransfer);

    const outcome = processAdminPayoutAction({
      payoutId: id,
      status: status as 'pending' | 'approved' | 'paid' | 'rejected',
      manualPaymentRef,
      adminNote: note,
      adminUserId: req.user?.id ?? null,
      triggerTransfer,
    });
    if (!outcome.ok) {
      res.status(400).json({ error: outcome.error });
      return;
    }
    res.json({ ok: true, payout: outcome.payout });
  });

  app.get('/api/admin/discounts', requireAdmin, (_req, res) => {
    const discounts = db.prepare('SELECT * FROM discounts ORDER BY created_at DESC').all();
    res.json({ discounts });
  });

  app.post('/api/admin/discounts', requireAdmin, (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const discountPct = Math.max(1, Math.min(100, Number(req.body?.discountPct || 10)));
    const maxUses = Math.max(1, Number(req.body?.maxUses || 500));
    if (code.length < 3) {
      res.status(400).json({ error: 'Promo code must be at least 3 alphanumeric characters.' });
      return;
    }
    try {
      db.prepare('INSERT INTO discounts (code, discount_pct, active, max_uses) VALUES (?, ?, 1, ?)').run(code, discountPct, maxUses);
      res.status(201).json({ ok: true });
    } catch {
      res.status(409).json({ error: 'Discount code already exists.' });
    }
  });

  app.delete('/api/admin/discounts/:id', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM discounts WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/admin/support', requireAdmin, (_req, res) => {
    const tickets = db.prepare('SELECT * FROM support_tickets ORDER BY created_at DESC').all();
    res.json({ tickets });
  });

  app.patch('/api/admin/support/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status === 'resolved' ? 'resolved' : 'open';
    const adminReply = String(req.body?.adminReply || '').trim() || null;
    db.prepare('UPDATE support_tickets SET status = ?, admin_reply = ? WHERE id = ?').run(status, adminReply, id);
    res.json({ ok: true });
  });

  app.get('/api/admin/settings', requireAdmin, (_req, res) => {
    const paystackCfg = getPaystackRuntimeConfig();
    res.json({
      settings: {
        ...getPublicSettings(),
        affiliate_commission_pct: Number(getSetting('affiliate_commission_pct', '30')),
        platform_share_pct: Number((100 - Number(getSetting('affiliate_commission_pct', '30'))).toFixed(2)),
        affiliate_min_payout_ngn: Number(getSetting('affiliate_min_payout_ngn', '5000')),
        affiliate_withdrawal_fee_pct: Number(getSetting('affiliate_withdrawal_fee_pct', '1.5')),
        affiliate_withdrawal_fee_flat_ngn: Number(getSetting('affiliate_withdrawal_fee_flat_ngn', '100')),
        affiliate_attribution_days: Number(getSetting('affiliate_attribution_days', '30')),
        paystack_mode: paystackCfg.mode,
        paystack_live_confirmed: paystackCfg.liveConfirmed,
        paystack_transfers_enabled: paystackCfg.transfersEnabled,
        paystack_business_mode: paystackCfg.businessMode,
        ai_assistant_enabled: getSetting('ai_assistant_enabled', '1') === '1',
        ai_assistant_daily_limit: Number(getSetting('ai_assistant_daily_limit', '25')),
        ai_assistant_require_access: getSetting('ai_assistant_require_access', '1') === '1',
        backup_schedule_tier: getSetting('backup_schedule_tier', 'weekly'),
        allow_third_party_publishers: getSetting('allow_third_party_publishers', '0') === '1',
      },
      integrations: {
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        paystackConfigured: paystackCfg.configured,
        paystackMode: paystackCfg.mode,
        paystackWarning: paystackCfg.warning,
        paystackPublicKeyConfigured: Boolean(process.env.PAYSTACK_PUBLIC_KEY?.trim() || process.env.PAYSTACK_LIVE_PUBLIC_KEY?.trim() || process.env.PAYSTACK_TEST_PUBLIC_KEY?.trim()),
        paystackSecretKeyConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim() || process.env.PAYSTACK_LIVE_SECRET_KEY?.trim() || process.env.PAYSTACK_TEST_SECRET_KEY?.trim()),
        sessionSecretConfigured: isSessionSecretEnvConfigured(),
        backupEncryptionConfigured: Boolean(process.env.BACKUP_ENCRYPTION_KEY?.trim()),
        firebaseConfigured: getFirebaseStatusSummary().configured,
        firebaseProjectId: getFirebaseStatusSummary().projectId,
        firestoreDatabaseId: getFirebaseStatusSummary().firestoreDatabaseId,
        firebaseStorageBucket: getFirebaseStatusSummary().storageBucket,
        adminEnvPasscodeConfigured: Boolean(process.env.ADMIN_PASSCODE?.trim()),
      },
    });
  });

  app.patch('/api/admin/settings', requireAdmin, (req, res) => {
    const body = req.body || {};
    if (body.brand_name) setSetting('brand_name', String(body.brand_name).trim());
    if (body.tagline) setSetting('tagline', String(body.tagline).trim());
    if (body.hero_headline) setSetting('hero_headline', String(body.hero_headline).trim());
    if (body.hero_subheadline) setSetting('hero_subheadline', String(body.hero_subheadline).trim());
    if (body.default_currency) setSetting('default_currency', normalizeCurrency(body.default_currency));
    if (body.affiliate_commission_pct !== undefined) {
      const pct = Math.max(0, Math.min(80, Number(body.affiliate_commission_pct)));
      setSetting('affiliate_commission_pct', String(pct));
      setSetting('platform_share_pct', String(Number((100 - pct).toFixed(2))));
    } else if (body.platform_share_pct !== undefined) {
      const share = Math.max(20, Math.min(100, Number(body.platform_share_pct)));
      setSetting('platform_share_pct', String(share));
      setSetting('affiliate_commission_pct', String(Number((100 - share).toFixed(2))));
    }
    if (body.affiliate_min_payout_ngn !== undefined) {
      setSetting('affiliate_min_payout_ngn', String(Math.max(500, Number(body.affiliate_min_payout_ngn))));
    }
    if (body.affiliate_withdrawal_fee_pct !== undefined) {
      setSetting('affiliate_withdrawal_fee_pct', String(Math.max(0, Math.min(20, Number(body.affiliate_withdrawal_fee_pct)))));
    }
    if (body.affiliate_withdrawal_fee_flat_ngn !== undefined) {
      setSetting('affiliate_withdrawal_fee_flat_ngn', String(Math.max(0, Math.min(5000, Number(body.affiliate_withdrawal_fee_flat_ngn)))));
    }
    if (body.affiliate_attribution_days !== undefined) {
      setSetting('affiliate_attribution_days', String(Math.max(1, Math.min(90, Number(body.affiliate_attribution_days)))));
    }
    if (body.currency_rates && typeof body.currency_rates === 'object') {
      setSetting('currency_rates', JSON.stringify(body.currency_rates));
    }
    if (body.ai_assistant_enabled !== undefined) {
      setSetting('ai_assistant_enabled', body.ai_assistant_enabled ? '1' : '0');
    }
    if (body.ai_assistant_daily_limit !== undefined) {
      setSetting('ai_assistant_daily_limit', String(Math.max(1, Math.min(500, Number(body.ai_assistant_daily_limit)))));
    }
    if (body.ai_assistant_require_access !== undefined) {
      setSetting('ai_assistant_require_access', body.ai_assistant_require_access ? '1' : '0');
    }
    res.json({ ok: true });
  });

  // Register Financial Ledger, Paystack Mode, Refunds & Subscriptions routes
  registerFinanceAndSubscriptionRoutes(app);

  // Register Central Document Vault, Zip Export, Backup/Restore, Migration, PDF Intelligence, AI Study & University routes
  registerVaultAndPlatformRoutes(app);

  // Register Admin PDF Library Management & Document Library Management routes
  registerPdfAndDocumentLibraryRoutes(app);

  // =========================================================================
  // VITE / STATIC SERVING ON PORT 3000
  // =========================================================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`[SkillVault] Server listening on http://0.0.0.0:${port}`);

    setTimeout(async () => {
      try {
        cleanupDuplicateCatalogRows();
        ensureUniversityCurriculumSeeded();
        await ensureEducationalWorkbooksSeeded();
        reconcileVaultInventory(false);
        backfillHistoricalLedgerEntries();
        startBackupScheduler();
      } catch (bootErr) {
        console.error('[SkillVault] Post-listen initialization warning:', bootErr);
      }

      // Auto-complete any missing or remaining catalog batches in background on fresh or partial DB boots
      const incompleteBatchRow = db
        .prepare("SELECT COUNT(*) as cnt FROM catalog_batches WHERE status != 'completed' OR completed_books < total_books")
        .get() as { cnt: number };
      const totalPublishedRow = db
        .prepare(`SELECT COUNT(*) as cnt FROM products WHERE ${PUBLISHED_FILTER_SQL}`)
        .get() as { cnt: number };

      if ((incompleteBatchRow?.cnt || 0) > 0 || (totalPublishedRow?.cnt || 0) < ALL_CATALOG_BOOKS.length) {
        syncRemainingCatalogBatches()
          .then((summary) => {
            if (summary.batchesRun > 0) {
              reconcileVaultInventory(false);
              console.log(
                `[SkillVault] Auto-completed remaining ${summary.batchesRun} catalog batch(es): ${summary.published}/${summary.total} books published.`
              );
            }
          })
          .catch((err) => {
            console.error('[SkillVault] Background catalog completion warning:', err);
          });
      }
    }, 100);
  });
}

startServer().catch((err) => {
  console.error('[SkillVault] Fatal server boot error:', err);
  process.exit(1);
});
