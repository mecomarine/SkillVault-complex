import crypto from 'crypto';
import type { Express } from 'express';
import { db, getSetting, recordAuditLog, setSetting } from '../db.ts';
import { type AuthenticatedRequest, isAdminRole, requireAdmin, requireAuth } from '../security.ts';
import { getProductPriceInCurrency, normalizeCurrency } from '../../src/lib/currencies.ts';
import type { CurrencyCode } from '../../src/types.ts';
import {
  getFinancialSummary,
  getPaystackRuntimeConfig,
  hasActiveUserSubscription,
  NIGERIAN_BANKS,
  recordRefundAndReversal,
  recordSaleLedgerEntries,
} from './ledger.ts';

function parseRates(): Partial<Record<CurrencyCode, number>> {
  try {
    return JSON.parse(getSetting('currency_rates', '{}'));
  } catch {
    return {};
  }
}

export function activateSubscriptionFromVerification(params: {
  reference: string;
  paystackSubscriptionCode?: string;
  paystackCustomerCode?: string;
}): { activated: boolean; subscription: any | null } {
  const existingSub = db
    .prepare('SELECT * FROM user_subscriptions WHERE payment_reference = ?')
    .get(params.reference) as any;
  if (existingSub && existingSub.status === 'active') {
    return { activated: false, subscription: existingSub };
  }

  const order = db
    .prepare('SELECT * FROM orders WHERE payment_reference = ?')
    .get(params.reference) as any;
  if (!order || !order.subscription_plan_id) {
    return { activated: false, subscription: null };
  }

  const plan = db
    .prepare('SELECT * FROM subscription_plans WHERE id = ?')
    .get(order.subscription_plan_id) as any;
  if (!plan) {
    return { activated: false, subscription: null };
  }

  const durationDays = plan.interval === 'annual' ? 365 : 30;
  const periodEnd = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    if (order.payment_status !== 'completed') {
      db.prepare(`
        UPDATE orders
        SET payment_status = 'completed', verified_at = COALESCE(verified_at, datetime('now'))
        WHERE id = ?
      `).run(order.id);
    }

    db.prepare(`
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
    `).run(
      order.user_id,
      plan.id,
      params.paystackSubscriptionCode || '',
      params.paystackCustomerCode || '',
      params.reference,
      periodEnd
    );

    // Also compute affiliate commission if subscription order was referred
    let commAmount = 0;
    let commPct = 0;
    if (order.affiliate_id && Number(order.base_amount_ngn) > 0) {
      const aff = db
        .prepare("SELECT * FROM affiliates WHERE id = ? AND status = 'active'")
        .get(order.affiliate_id) as any;
      if (aff && aff.user_id !== order.user_id) {
        const existingComm = db.prepare('SELECT id FROM affiliate_commissions WHERE order_id = ?').get(order.id);
        if (!existingComm) {
          const globalRate = Number(getSetting('affiliate_commission_pct', '30')) || 30;
          commPct = aff.custom_commission_pct !== null && aff.custom_commission_pct !== undefined
            ? Number(aff.custom_commission_pct)
            : globalRate;
          commAmount = Number(((Number(order.base_amount_ngn) * commPct) / 100).toFixed(2));
          db.prepare(`
            INSERT INTO affiliate_commissions (
              affiliate_id, order_id, buyer_user_id, order_amount_ngn, commission_pct, commission_amount_ngn, status
            ) VALUES (?, ?, ?, ?, ?, ?, 'approved')
          `).run(aff.id, order.id, order.user_id, Number(order.base_amount_ngn), commPct, commAmount);
        }
      }
    }

    recordSaleLedgerEntries({
      orderId: order.id,
      grossNgn: Number(order.base_amount_ngn),
      affiliateId: order.affiliate_id,
      commissionPct: commPct,
      commissionNgn: commAmount,
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const sub = db
    .prepare(`
      SELECT us.*, sp.slug as plan_slug, sp.name as plan_name, sp.interval as plan_interval
      FROM user_subscriptions us
      JOIN subscription_plans sp ON sp.id = us.plan_id
      WHERE us.payment_reference = ?
    `)
    .get(params.reference);
  return { activated: true, subscription: sub };
}

export function registerFinanceAndSubscriptionRoutes(app: Express): void {
  // Public subscription plans
  app.get('/api/subscriptions/plans', (_req, res) => {
    const plans = db
      .prepare('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY price_ngn ASC')
      .all()
      .map((p: any) => ({ ...p, is_active: Boolean(p.is_active) }));
    res.json({ plans });
  });

  // Current user's active subscription & history
  app.get('/api/subscriptions/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const activeInfo = hasActiveUserSubscription(req.user!.id);
    const history = db
      .prepare(`
        SELECT us.*, sp.slug as plan_slug, sp.name as plan_name, sp.interval as plan_interval, sp.price_ngn
        FROM user_subscriptions us
        JOIN subscription_plans sp ON sp.id = us.plan_id
        WHERE us.user_id = ?
        ORDER BY us.created_at DESC
      `)
      .all(req.user!.id);
    res.json({
      hasActiveSubscription: activeInfo.active,
      activeSubscription: activeInfo.subscription,
      history,
    });
  });

  // Initialize All-Access subscription checkout via Paystack
  app.post('/api/subscriptions/initialize', requireAuth, async (req: AuthenticatedRequest, res) => {
    const planId = Number(req.body?.planId);
    const currency = normalizeCurrency(req.body?.currency || req.user!.preferred_currency || 'NGN');
    const plan = db
      .prepare('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1')
      .get(planId) as any;
    if (!plan) {
      res.status(404).json({ error: 'Subscription plan not found.' });
      return;
    }

    const existing = hasActiveUserSubscription(req.user!.id);
    if (existing.active) {
      res.status(409).json({ error: 'You already have an active All-Access SkillVault subscription.' });
      return;
    }

    // Subscriptions require a reference anchor product or nullable product; attach to first published product if FK requires it
    const anchorProduct = db
      .prepare("SELECT id FROM products WHERE publication_status = 'published' ORDER BY id ASC LIMIT 1")
      .get() as { id: number } | undefined;
    if (!anchorProduct) {
      res.status(503).json({ error: 'Catalog not initialized yet.' });
      return;
    }

    const rates = parseRates();
    const convertedAmount = getProductPriceInCurrency(
      {
        price_ngn: Number(plan.price_ngn),
        price_usd: Number(plan.price_usd),
        price_gbp: Number(plan.price_gbp),
        is_free: false,
      } as any,
      currency,
      rates
    );

    const cfg = getPaystackRuntimeConfig();
    if (!cfg.configured) {
      res.status(503).json({
        error: cfg.warning || 'Paystack keys are not configured for subscription checkout.',
      });
      return;
    }

    const orderNumber = `SVSUB-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const paymentReference = `svsub_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    const ins = db
      .prepare(`
        INSERT INTO orders (
          order_number, user_id, product_id, subscription_plan_id, amount, currency, base_amount_ngn,
          payment_provider, payment_reference, payment_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'paystack', ?, 'pending')
      `)
      .run(
        orderNumber,
        req.user!.id,
        anchorProduct.id,
        plan.id,
        convertedAmount,
        currency,
        Number(plan.price_ngn),
        paymentReference
      );

    const orderId = Number(ins.lastInsertRowid);
    const paystackSupported = ['NGN', 'USD', 'GHS', 'ZAR', 'KES'];
    const chargeCurrency = paystackSupported.includes(currency) ? currency : 'NGN';
    const chargeAmount = chargeCurrency === currency ? convertedAmount : Number(plan.price_ngn);
    const subunitAmount = Math.round(chargeAmount * 100);
    const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    try {
      const payload: Record<string, any> = {
        email: req.user!.email,
        amount: subunitAmount,
        currency: chargeCurrency,
        reference: paymentReference,
        callback_url: `${appUrl}/?paystack_sub_ref=${encodeURIComponent(paymentReference)}`,
        metadata: {
          type: 'subscription',
          order_id: orderId,
          order_number: orderNumber,
          plan_id: plan.id,
          plan_slug: plan.slug,
          user_id: req.user!.id,
        },
      };
      if (plan.paystack_plan_code && chargeCurrency === 'NGN') {
        payload.plan = plan.paystack_plan_code;
      }

      const pRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || !pJson?.data?.authorization_url) {
        db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(orderId);
        res.status(502).json({ error: pJson?.message || 'Paystack subscription initialization failed.' });
        return;
      }

      res.json({
        authorizationUrl: pJson.data.authorization_url,
        reference: paymentReference,
        publicKey: cfg.publicKey,
        mode: cfg.mode,
        plan,
      });
    } catch (err: any) {
      db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(orderId);
      res.status(502).json({ error: err?.message || 'Could not contact Paystack subscription API.' });
    }
  });

  app.get('/api/subscriptions/verify/:reference', requireAuth, async (req: AuthenticatedRequest, res) => {
    const reference = String(req.params.reference || '').trim();
    const order = db
      .prepare('SELECT * FROM orders WHERE payment_reference = ? AND subscription_plan_id IS NOT NULL')
      .get(reference) as any;
    if (!order) {
      res.status(404).json({ error: 'Subscription order reference not found.' });
      return;
    }
    if (order.user_id !== req.user!.id && !isAdminRole(req.user!.role)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (order.payment_status === 'completed') {
      const sub = activateSubscriptionFromVerification({ reference });
      res.json({ verified: true, subscription: sub.subscription });
      return;
    }

    const cfg = getPaystackRuntimeConfig();
    if (!cfg.secretKey) {
      res.status(503).json({ error: 'Paystack secret key is not configured.' });
      return;
    }

    try {
      const pRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { Authorization: `Bearer ${cfg.secretKey}` },
      });
      const pJson = (await pRes.json()) as any;
      if (!pRes.ok || !pJson?.status || pJson?.data?.status !== 'success') {
        res.status(400).json({ verified: false, error: pJson?.data?.gateway_response || 'Subscription payment not verified.' });
        return;
      }

      const subRes = activateSubscriptionFromVerification({
        reference,
        paystackCustomerCode: pJson?.data?.customer?.customer_code || '',
        paystackSubscriptionCode: pJson?.data?.plan_object?.plan_code || '',
      });
      res.json({ verified: true, subscription: subRes.subscription });
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Subscription verification error.' });
    }
  });

  // Public helper for bank names
  app.get('/api/finance/banks', (_req, res) => {
    res.json({ banks: NIGERIAN_BANKS });
  });

  // Admin Financial Control Centre
  app.get('/api/admin/finance/summary', requireAdmin, (_req, res) => {
    const summary = getFinancialSummary();
    const recentLedger = db
      .prepare(`
        SELECT le.*, la.name as account_name, la.account_type
        FROM ledger_entries le
        LEFT JOIN ledger_accounts la ON la.code = le.account_code
        ORDER BY le.id DESC
        LIMIT 80
      `)
      .all();
    const refunds = db
      .prepare(`
        SELECT r.*, o.order_number, o.subscription_plan_id, u.email as user_email,
               CASE WHEN o.subscription_plan_id IS NOT NULL
                 THEN COALESCE(sp.name, 'All-Access Subscription')
                 ELSE COALESCE(p.title, 'SkillVault Guide')
               END as product_title
        FROM refunds r
        JOIN orders o ON o.id = r.order_id
        JOIN users u ON u.id = r.user_id
        LEFT JOIN products p ON p.id = o.product_id
        LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
        ORDER BY r.id DESC
        LIMIT 50
      `)
      .all();
    const webhookEvents = db
      .prepare('SELECT * FROM webhook_events ORDER BY id DESC LIMIT 40')
      .all();
    const subscriptions = db
      .prepare(`
        SELECT us.*, sp.name as plan_name, sp.interval as plan_interval, sp.price_ngn,
               u.name as user_name, u.email as user_email
        FROM user_subscriptions us
        JOIN subscription_plans sp ON sp.id = us.plan_id
        JOIN users u ON u.id = us.user_id
        ORDER BY us.id DESC
        LIMIT 50
      `)
      .all();
    const plans = db.prepare('SELECT * FROM subscription_plans ORDER BY price_ngn ASC').all();

    res.json({
      summary,
      recentLedger,
      refunds,
      webhookEvents,
      subscriptions,
      plans,
      banks: NIGERIAN_BANKS,
    });
  });

  app.post('/api/admin/orders/:id/refund', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const orderId = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim() || 'Administrative refund';
    const callPaystack = req.body?.callPaystackRefundApi !== false;
    const result = await recordRefundAndReversal({
      orderId,
      reason,
      actorUserId: req.user?.id ?? null,
      callPaystackRefundApi: callPaystack,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, refund: result.refund, summary: getFinancialSummary() });
  });

  app.patch('/api/admin/settings/paystack-mode', requireAdmin, (req: AuthenticatedRequest, res) => {
    const requestedMode = req.body?.mode === 'live' ? 'live' : 'test';
    const confirmLive = Boolean(req.body?.confirmLive);

    if (requestedMode === 'live') {
      if (!confirmLive) {
        res.status(400).json({
          error: 'Explicit live-mode confirmation is required before enabling Paystack Live processing.',
        });
        return;
      }
      const liveSecret = process.env.PAYSTACK_LIVE_SECRET_KEY?.trim() ||
        (process.env.PAYSTACK_SECRET_KEY?.trim()?.startsWith('sk_live_') ? process.env.PAYSTACK_SECRET_KEY.trim() : '');
      const livePublic = process.env.PAYSTACK_LIVE_PUBLIC_KEY?.trim() ||
        (process.env.PAYSTACK_PUBLIC_KEY?.trim()?.startsWith('pk_live_') ? process.env.PAYSTACK_PUBLIC_KEY.trim() : '');
      if (!liveSecret || !livePublic) {
        res.status(400).json({
          error: 'Cannot activate Live mode: PAYSTACK_LIVE_SECRET_KEY and PAYSTACK_LIVE_PUBLIC_KEY are not configured on the server.',
        });
        return;
      }
      setSetting('paystack_mode', 'live');
      setSetting('paystack_live_confirmed', '1');
    } else {
      setSetting('paystack_mode', 'test');
      setSetting('paystack_live_confirmed', '0');
    }

    if (req.body?.paystackTransfersEnabled !== undefined) {
      // Only allow if explicitly passed (default Starter Business stays false)
      setSetting('paystack_transfers_enabled', req.body.paystackTransfersEnabled ? '1' : '0');
    }

    recordAuditLog({
      actorUserId: req.user?.id ?? null,
      actorRole: 'admin',
      action: 'paystack_mode_updated',
      targetType: 'settings',
      details: { mode: requestedMode, confirmLive },
      ipAddress: req.ip,
    });

    const cfg = getPaystackRuntimeConfig();
    res.json({
      ok: true,
      paystack: {
        mode: cfg.mode,
        liveConfirmed: cfg.liveConfirmed,
        configured: cfg.configured,
        businessMode: cfg.businessMode,
        transfersEnabled: cfg.transfersEnabled,
        warning: cfg.warning,
      },
    });
  });

  app.patch('/api/admin/subscriptions/plans/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const plan = db.prepare('SELECT * FROM subscription_plans WHERE id = ?').get(id) as any;
    if (!plan) {
      res.status(404).json({ error: 'Subscription plan not found.' });
      return;
    }
    const priceNgn = req.body?.priceNgn !== undefined ? Math.max(500, Number(req.body.priceNgn)) : Number(plan.price_ngn);
    const priceUsd = req.body?.priceUsd !== undefined ? Math.max(1, Number(req.body.priceUsd)) : Number(plan.price_usd);
    const priceGbp = req.body?.priceGbp !== undefined ? Math.max(1, Number(req.body.priceGbp)) : Number(plan.price_gbp);
    const paystackPlanCode = req.body?.paystackPlanCode !== undefined ? String(req.body.paystackPlanCode).trim() : plan.paystack_plan_code;
    const isActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : plan.is_active;

    db.prepare(`
      UPDATE subscription_plans
      SET price_ngn = ?, price_usd = ?, price_gbp = ?, paystack_plan_code = ?, is_active = ?
      WHERE id = ?
    `).run(priceNgn, priceUsd, priceGbp, paystackPlanCode, isActive, id);

    recordAuditLog({
      actorUserId: req.user?.id ?? null,
      actorRole: 'admin',
      action: 'subscription_plan_updated',
      targetType: 'subscription_plan',
      targetId: id,
      details: { priceNgn, paystackPlanCode, isActive },
      ipAddress: req.ip,
    });

    res.json({ ok: true, plan: db.prepare('SELECT * FROM subscription_plans WHERE id = ?').get(id) });
  });
}
