import crypto from 'crypto';
import { db, getSetting, recordAuditLog } from '../db.ts';

export const NIGERIAN_BANKS = [
  'Access Bank',
  'Citibank Nigeria',
  'Ecobank Nigeria',
  'Fidelity Bank',
  'First Bank of Nigeria',
  'First City Monument Bank (FCMB)',
  'Globus Bank',
  'Guaranty Trust Bank (GTBank)',
  'Keystone Bank',
  'Kuda Microfinance Bank',
  'Moniepoint Microfinance Bank',
  'OPay Digital Services',
  'Optimus Bank',
  'PalmPay',
  'Parallex Bank',
  'Polaris Bank',
  'PremiumTrust Bank',
  'Providus Bank',
  'Signature Bank',
  'Stanbic IBTC Bank',
  'Standard Chartered Bank Nigeria',
  'Sterling Bank',
  'SunTrust Bank',
  'TAJBank',
  'Titan Trust Bank',
  'Union Bank of Nigeria',
  'United Bank for Africa (UBA)',
  'Unity Bank',
  'Wema Bank',
  'Zenith Bank',
  'Other Bank',
] as const;

export interface PaystackRuntimeConfig {
  mode: 'test' | 'live';
  liveConfirmed: boolean;
  secretKey: string;
  publicKey: string;
  configured: boolean;
  transfersEnabled: boolean;
  businessMode: 'starter_business' | 'registered_business';
  warning: string | null;
}

export function getPaystackRuntimeConfig(): PaystackRuntimeConfig {
  const transfersEnabled = getSetting('paystack_transfers_enabled', '0') === '1';

  const primarySecret = process.env.PAYSTACK_SECRET_KEY?.trim() || '';
  const primaryPublic = process.env.PAYSTACK_PUBLIC_KEY?.trim() || '';
  const liveSecret = primarySecret || process.env.PAYSTACK_LIVE_SECRET_KEY?.trim() || '';
  const livePublic = primaryPublic || process.env.PAYSTACK_LIVE_PUBLIC_KEY?.trim() || '';
  const testSecret = process.env.PAYSTACK_TEST_SECRET_KEY?.trim() || '';
  const testPublic = process.env.PAYSTACK_TEST_PUBLIC_KEY?.trim() || '';

  const secretKey = liveSecret || testSecret;
  const publicKey = livePublic || testPublic;

  const isLive = secretKey.startsWith('sk_live_') || publicKey.startsWith('pk_live_');
  const effectiveMode: 'test' | 'live' = isLive ? 'live' : 'test';
  const configured = Boolean(secretKey && publicKey);

  let warning: string | null = null;
  if (!configured) {
    warning = 'Paystack keys are not configured yet (set PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY in Secrets).';
  }

  return {
    mode: effectiveMode,
    liveConfirmed: isLive,
    secretKey,
    publicKey,
    configured,
    transfersEnabled,
    businessMode: transfersEnabled ? 'registered_business' : 'starter_business',
    warning,
  };
}

export function getAllPaystackWebhookSecrets(): string[] {
  const keys = new Set<string>();
  const cfg = getPaystackRuntimeConfig();
  if (cfg.secretKey) keys.add(cfg.secretKey);
  for (const envName of ['PAYSTACK_SECRET_KEY', 'PAYSTACK_TEST_SECRET_KEY', 'PAYSTACK_LIVE_SECRET_KEY']) {
    const val = process.env[envName]?.trim();
    if (val) keys.add(val);
  }
  return Array.from(keys);
}

export function hasActiveUserSubscription(userId: number): {
  active: boolean;
  subscription: any | null;
} {
  const row = db
    .prepare(`
      SELECT us.*, sp.slug as plan_slug, sp.name as plan_name, sp.interval as plan_interval
      FROM user_subscriptions us
      JOIN subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = ?
        AND us.status IN ('active', 'non_renewing')
        AND datetime(us.current_period_end) > datetime('now')
      ORDER BY datetime(us.current_period_end) DESC
      LIMIT 1
    `)
    .get(userId) as any;

  return { active: Boolean(row), subscription: row || null };
}

export function validateNigerianBankDetails(params: {
  country: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}): { ok: boolean; error?: string } {
  const country = params.country.trim();
  const bankName = params.bankName.trim();
  const accountNumber = params.accountNumber.replace(/\s+/g, '');
  const accountName = params.accountName.trim();

  if (bankName.length < 2) {
    return { ok: false, error: 'Select or enter a valid bank name.' };
  }
  if (accountName.length < 3) {
    return { ok: false, error: 'Enter the exact beneficiary account holder name.' };
  }
  if (country.toLowerCase() === 'nigeria') {
    if (!/^\d{10}$/.test(accountNumber)) {
      return { ok: false, error: 'Nigerian NUBAN bank account numbers must be exactly 10 digits.' };
    }
  } else if (accountNumber.length < 6 || accountNumber.length > 34) {
    return { ok: false, error: 'Enter a valid international account number or IBAN (6–34 characters).' };
  }
  return { ok: true };
}

function round2(val: number): number {
  return Number(Number(val || 0).toFixed(2));
}

function insertBalancedEntries(
  txRef: string,
  entries: Array<{
    accountCode: string;
    entryType: 'debit' | 'credit';
    amountNgn: number;
    affiliateId?: number | null;
    orderId?: number | null;
    payoutId?: number | null;
    description: string;
  }>
): void {
  const totalDebit = round2(entries.filter((e) => e.entryType === 'debit').reduce((s, e) => s + e.amountNgn, 0));
  const totalCredit = round2(entries.filter((e) => e.entryType === 'credit').reduce((s, e) => s + e.amountNgn, 0));
  if (Math.abs(totalDebit - totalCredit) > 0.02) {
    throw new Error(`Unbalanced ledger transaction ${txRef}: debit=${totalDebit} credit=${totalCredit}`);
  }
  const stmt = db.prepare(`
    INSERT INTO ledger_entries (tx_ref, account_code, entry_type, amount_ngn, affiliate_id, order_id, payout_id, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const e of entries) {
    if (e.amountNgn <= 0) continue;
    stmt.run(
      txRef,
      e.accountCode,
      e.entryType,
      round2(e.amountNgn),
      e.affiliateId ?? null,
      e.orderId ?? null,
      e.payoutId ?? null,
      e.description
    );
  }
}

export function recordSaleLedgerEntries(params: {
  orderId: number;
  grossNgn: number;
  affiliateId?: number | null;
  commissionPct?: number;
  commissionNgn?: number;
}): { recorded: boolean; txRef: string } {
  const gross = round2(params.grossNgn);
  if (gross <= 0) return { recorded: false, txRef: '' };

  const txRef = `SALE-ORD-${params.orderId}`;
  const existing = db.prepare('SELECT id FROM ledger_entries WHERE tx_ref = ? LIMIT 1').get(txRef);
  if (existing) return { recorded: false, txRef };

  const affAmount = params.affiliateId && params.commissionNgn && params.commissionNgn > 0 ? round2(params.commissionNgn) : 0;
  const platformShare = round2(gross - affAmount);

  const lines: Array<{
    accountCode: string;
    entryType: 'debit' | 'credit';
    amountNgn: number;
    affiliateId?: number | null;
    orderId?: number | null;
    description: string;
  }> = [
    {
      accountCode: 'PLATFORM_GROSS',
      entryType: 'debit',
      amountNgn: gross,
      orderId: params.orderId,
      description: `Verified customer gross payment for order #${params.orderId}`,
    },
    {
      accountCode: 'PLATFORM_REVENUE_70',
      entryType: 'credit',
      amountNgn: platformShare,
      orderId: params.orderId,
      description: affAmount > 0 ? `Platform revenue share (${round2(100 - (params.commissionPct || 30))}%)` : 'Direct 100% platform revenue',
    },
  ];

  if (affAmount > 0 && params.affiliateId) {
    lines.push({
      accountCode: 'AFFILIATE_AVAILABLE',
      entryType: 'credit',
      amountNgn: affAmount,
      affiliateId: params.affiliateId,
      orderId: params.orderId,
      description: `Affiliate commission (${params.commissionPct || 30}%) credited`,
    });
  }

  insertBalancedEntries(txRef, lines);
  return { recorded: true, txRef };
}

export function getAffiliateLedgerSummary(affiliateId: number): {
  totalEarnedNgn: number;
  pendingNgn: number;
  availableNgn: number;
  withdrawalRequestedNgn: number;
  paidNgn: number;
  reversedNgn: number;
  refundedOrdersCount: number;
} {
  const commRows = db
    .prepare(`
      SELECT status, COALESCE(SUM(commission_amount_ngn), 0) as total, COUNT(*) as cnt
      FROM affiliate_commissions
      WHERE affiliate_id = ?
      GROUP BY status
    `)
    .all(affiliateId) as Array<{ status: string; total: number; cnt: number }>;

  let pendingNgn = 0;
  let approvedOrPaidCommNgn = 0;
  let reversedNgn = 0;
  let refundedOrdersCount = 0;

  for (const r of commRows) {
    if (r.status === 'pending') pendingNgn += Number(r.total);
    else if (r.status === 'approved' || r.status === 'paid') approvedOrPaidCommNgn += Number(r.total);
    else if (r.status === 'reversed' || r.status === 'rejected') {
      reversedNgn += Number(r.total);
      if (r.status === 'reversed') refundedOrdersCount += Number(r.cnt);
    }
  }

  const payoutRows = db
    .prepare(`
      SELECT status, COALESCE(SUM(amount_ngn), 0) as total
      FROM payout_requests
      WHERE affiliate_id = ?
      GROUP BY status
    `)
    .all(affiliateId) as Array<{ status: string; total: number }>;

  let requestedPendingOrApproved = 0;
  let paidNgn = 0;

  for (const p of payoutRows) {
    if (p.status === 'pending' || p.status === 'approved') requestedPendingOrApproved += Number(p.total);
    else if (p.status === 'paid') paidNgn += Number(p.total);
  }

  const availableNgn = Math.max(0, round2(approvedOrPaidCommNgn - requestedPendingOrApproved - paidNgn));

  return {
    totalEarnedNgn: round2(approvedOrPaidCommNgn + pendingNgn),
    pendingNgn: round2(pendingNgn),
    availableNgn,
    withdrawalRequestedNgn: round2(requestedPendingOrApproved),
    paidNgn: round2(paidNgn),
    reversedNgn: round2(reversedNgn),
    refundedOrdersCount,
  };
}

export function calculateWithdrawalBreakdown(requestedAmountNgn: number): {
  grossAmountNgn: number;
  feePct: number;
  feeFlatNgn: number;
  feeNgn: number;
  netPayoutNgn: number;
} {
  const gross = round2(requestedAmountNgn);
  const feePct = Math.max(0, Number(getSetting('affiliate_withdrawal_fee_pct', '1.5')));
  const feeFlatNgn = Math.max(0, Number(getSetting('affiliate_withdrawal_fee_flat_ngn', '100')));
  const feeNgn = gross <= 0 ? 0 : Math.min(gross, round2((gross * feePct) / 100 + feeFlatNgn));
  const netPayoutNgn = Math.max(0, round2(gross - feeNgn));
  return {
    grossAmountNgn: gross,
    feePct,
    feeFlatNgn,
    feeNgn,
    netPayoutNgn,
  };
}

export function requestAffiliateWithdrawal(params: {
  affiliateId: number;
  requestedAmountNgn?: number;
}): {
  ok: boolean;
  error?: string;
  payout?: any;
} {
  const aff = db.prepare("SELECT * FROM affiliates WHERE id = ? AND status = 'active'").get(params.affiliateId) as any;
  if (!aff) return { ok: false, error: 'Active affiliate profile required.' };

  const bankCheck = validateNigerianBankDetails({
    country: aff.country || 'Nigeria',
    bankName: aff.bank_name || '',
    accountNumber: aff.account_number || '',
    accountName: aff.account_name || '',
  });
  if (!bankCheck.ok) {
    return { ok: false, error: `Update your bank details first: ${bankCheck.error}` };
  }

  const minPayout = Math.max(500, Number(getSetting('affiliate_min_payout_ngn', '5000')));
  const ledger = getAffiliateLedgerSummary(aff.id);
  const amount = params.requestedAmountNgn !== undefined ? round2(params.requestedAmountNgn) : ledger.availableNgn;

  if (!Number.isFinite(amount) || amount < minPayout) {
    return { ok: false, error: `Minimum withdrawal threshold is ₦${minPayout.toLocaleString()}.` };
  }
  if (amount > ledger.availableNgn + 0.01) {
    return { ok: false, error: `Requested amount exceeds available balance (₦${ledger.availableNgn.toLocaleString()}).` };
  }

  const breakdown = calculateWithdrawalBreakdown(amount);
  if (breakdown.netPayoutNgn <= 0) {
    return { ok: false, error: 'Net payout after processing fee must be greater than zero.' };
  }

  const withdrawalRef = `WDL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const bankDetails = {
    country: aff.country || 'Nigeria',
    bank_name: aff.bank_name,
    account_number: aff.account_number,
    account_name: aff.account_name,
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    const ins = db
      .prepare(`
        INSERT INTO payout_requests (
          affiliate_id, amount_ngn, fee_ngn, net_amount_ngn, fee_pct,
          withdrawal_ref, payout_mode, bank_details_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, 'pending')
      `)
      .run(
        aff.id,
        breakdown.grossAmountNgn,
        breakdown.feeNgn,
        breakdown.netPayoutNgn,
        breakdown.feePct,
        withdrawalRef,
        JSON.stringify(bankDetails)
      );

    const payoutId = Number(ins.lastInsertRowid);
    insertBalancedEntries(`WDL-HOLD-${payoutId}`, [
      {
        accountCode: 'AFFILIATE_AVAILABLE',
        entryType: 'debit',
        amountNgn: breakdown.grossAmountNgn,
        affiliateId: aff.id,
        payoutId,
        description: `Reserve withdrawal ${withdrawalRef} from available balance`,
      },
      {
        accountCode: 'AFFILIATE_HOLD',
        entryType: 'credit',
        amountNgn: breakdown.grossAmountNgn,
        affiliateId: aff.id,
        payoutId,
        description: `Held pending admin payout verification (${withdrawalRef})`,
      },
    ]);

    db.exec('COMMIT');
    const created = db.prepare('SELECT * FROM payout_requests WHERE id = ?').get(payoutId);
    return { ok: true, payout: created };
  } catch (err: any) {
    db.exec('ROLLBACK');
    return { ok: false, error: err?.message || 'Withdrawal request failed.' };
  }
}

export function processAdminPayoutAction(params: {
  payoutId: number;
  status: 'approved' | 'paid' | 'rejected' | 'pending';
  manualPaymentRef?: string;
  adminNote?: string;
  adminUserId?: number | null;
  triggerTransfer?: boolean;
}): { ok: boolean; error?: string; payout?: any } {
  const payout = db.prepare('SELECT * FROM payout_requests WHERE id = ?').get(params.payoutId) as any;
  if (!payout) return { ok: false, error: 'Withdrawal request not found.' };

  if (params.triggerTransfer) {
    const cfg = getPaystackRuntimeConfig();
    if (!cfg.transfersEnabled) {
      return {
        ok: false,
        error:
          'Automated Paystack Transfers are disabled on Starter Business accounts. Verify the bank transfer manually and enter the bank settlement reference.',
      };
    }
  }

  const manualRef = String(params.manualPaymentRef || '').trim();
  if (params.status === 'paid' && manualRef.length < 4) {
    return {
      ok: false,
      error: 'Enter the verified manual bank transfer / NIP reference (min 4 characters) before marking as Paid.',
    };
  }

  if (payout.status === 'paid' && params.status !== 'paid') {
    return { ok: false, error: 'Settled payouts cannot be reverted directly.' };
  }

  const amount = round2(Number(payout.amount_ngn));
  const fee = round2(Number(payout.fee_ngn || 0));
  const net = round2(Number(payout.net_amount_ngn || amount - fee));

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE payout_requests
      SET status = ?,
          manual_payment_ref = CASE WHEN ? != '' THEN ? ELSE manual_payment_ref END,
          admin_note = COALESCE(?, admin_note),
          processed_at = datetime('now')
      WHERE id = ?
    `).run(params.status, manualRef, manualRef, params.adminNote?.trim() || null, payout.id);

    if (params.status === 'paid' && payout.status !== 'paid') {
      const txRef = `WDL-PAID-${payout.id}`;
      const existingTx = db.prepare('SELECT id FROM ledger_entries WHERE tx_ref = ? LIMIT 1').get(txRef);
      if (!existingTx) {
        const lines: Array<{
          accountCode: string;
          entryType: 'debit' | 'credit';
          amountNgn: number;
          affiliateId: number;
          payoutId: number;
          description: string;
        }> = [
          {
            accountCode: 'AFFILIATE_HOLD',
            entryType: 'debit',
            amountNgn: amount,
            affiliateId: payout.affiliate_id,
            payoutId: payout.id,
            description: `Release hold on settlement of ${payout.withdrawal_ref || payout.id}`,
          },
          {
            accountCode: 'AFFILIATE_PAID_CASH',
            entryType: 'credit',
            amountNgn: net,
            affiliateId: payout.affiliate_id,
            payoutId: payout.id,
            description: `Manual bank settlement Ref: ${manualRef}`,
          },
        ];
        if (fee > 0) {
          lines.push({
            accountCode: 'WITHDRAWAL_FEE_INCOME',
            entryType: 'credit',
            amountNgn: fee,
            affiliateId: payout.affiliate_id,
            payoutId: payout.id,
            description: `Withdrawal fee retained on ${payout.withdrawal_ref || payout.id}`,
          });
        }
        insertBalancedEntries(txRef, lines);
      }

      const paidTotalsRow = db
        .prepare("SELECT COALESCE(SUM(amount_ngn), 0) as total_paid FROM payout_requests WHERE affiliate_id = ? AND status = 'paid'")
        .get(payout.affiliate_id) as { total_paid: number } | undefined;
      const alreadyMarkedCommRow = db
        .prepare("SELECT COALESCE(SUM(commission_amount_ngn), 0) as total_comm_paid FROM affiliate_commissions WHERE affiliate_id = ? AND status = 'paid'")
        .get(payout.affiliate_id) as { total_comm_paid: number } | undefined;

      const totalPaidPayouts = round2(Number(paidTotalsRow?.total_paid || 0));
      let runningMarked = round2(Number(alreadyMarkedCommRow?.total_comm_paid || 0));
      let remainingToAllocate = round2(Math.max(0, totalPaidPayouts - runningMarked));

      if (remainingToAllocate > 0) {
        const approvedComms = db
          .prepare(`
            SELECT id, commission_amount_ngn
            FROM affiliate_commissions
            WHERE affiliate_id = ? AND status = 'approved'
            ORDER BY created_at ASC, id ASC
          `)
          .all(payout.affiliate_id) as Array<{ id: number; commission_amount_ngn: number }>;

        const markPaidStmt = db.prepare(
          "UPDATE affiliate_commissions SET status = 'paid', updated_at = datetime('now') WHERE id = ?"
        );
        for (const commRow of approvedComms) {
          const commAmt = round2(Number(commRow.commission_amount_ngn || 0));
          if (commAmt <= 0) continue;
          if (commAmt <= remainingToAllocate + 0.01) {
            markPaidStmt.run(commRow.id);
            remainingToAllocate = round2(Math.max(0, remainingToAllocate - commAmt));
          } else {
            break;
          }
        }
      }
    } else if (params.status === 'rejected' && (payout.status === 'pending' || payout.status === 'approved')) {
      const txRef = `WDL-REL-${payout.id}`;
      const existingTx = db.prepare('SELECT id FROM ledger_entries WHERE tx_ref = ? LIMIT 1').get(txRef);
      if (!existingTx) {
        insertBalancedEntries(txRef, [
          {
            accountCode: 'AFFILIATE_HOLD',
            entryType: 'debit',
            amountNgn: amount,
            affiliateId: payout.affiliate_id,
            payoutId: payout.id,
            description: `Release rejected withdrawal ${payout.withdrawal_ref || payout.id}`,
          },
          {
            accountCode: 'AFFILIATE_AVAILABLE',
            entryType: 'credit',
            amountNgn: amount,
            affiliateId: payout.affiliate_id,
            payoutId: payout.id,
            description: `Restored funds after withdrawal rejection`,
          },
        ]);
      }
    }

    db.exec('COMMIT');
    recordAuditLog({
      actorUserId: params.adminUserId ?? null,
      actorRole: 'admin',
      action: `affiliate_payout_${params.status}`,
      targetType: 'payout_request',
      targetId: payout.id,
      details: { withdrawalRef: payout.withdrawal_ref, amount, net, fee, manualRef },
    });
    return { ok: true, payout: db.prepare('SELECT * FROM payout_requests WHERE id = ?').get(payout.id) };
  } catch (err: any) {
    db.exec('ROLLBACK');
    return { ok: false, error: err?.message || 'Failed to update payout status.' };
  }
}

export async function recordRefundAndReversal(params: {
  orderId: number;
  reason: string;
  actorUserId?: number | null;
  callPaystackRefundApi?: boolean;
}): Promise<{ ok: boolean; error?: string; refund?: any }> {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(params.orderId) as any;
  if (!order) return { ok: false, error: 'Order not found.' };
  if (order.payment_status === 'refunded') {
    return { ok: false, error: 'This order has already been refunded.' };
  }
  if (order.payment_status !== 'completed') {
    return { ok: false, error: 'Only completed orders can be refunded.' };
  }

  let providerRefundRef = `MANUAL-REF-${Date.now().toString(36).toUpperCase()}`;
  const cfg = getPaystackRuntimeConfig();
  if (params.callPaystackRefundApi && cfg.secretKey && order.payment_reference && !order.payment_reference.startsWith('free_')) {
    try {
      const res = await fetch('https://api.paystack.co/refund', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transaction: order.payment_reference,
          merchant_note: params.reason || 'SkillVault administrative refund',
        }),
      });
      const json = (await res.json()) as any;
      if (res.ok && json?.status && json?.data?.id) {
        providerRefundRef = `PS-REF-${json.data.id}`;
      }
    } catch {
      // Fallback to local refund record if Paystack sandbox ref isn't refundable on test API
    }
  }

  const refundUid = `RFD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const grossNgn = round2(Number(order.base_amount_ngn));
  const comm = db.prepare('SELECT * FROM affiliate_commissions WHERE order_id = ?').get(order.id) as any;
  const commAmount = comm && comm.status !== 'reversed' ? round2(Number(comm.commission_amount_ngn)) : 0;
  const platformShareReversed = round2(grossNgn - commAmount);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE orders SET payment_status = 'refunded' WHERE id = ?").run(order.id);
    if (order.subscription_plan_id) {
      db.prepare('DELETE FROM library_access WHERE order_id = ?').run(order.id);
      db.prepare("UPDATE user_subscriptions SET status = 'cancelled', updated_at = datetime('now') WHERE payment_reference = ?").run(
        order.payment_reference
      );
    } else {
      db.prepare('DELETE FROM library_access WHERE order_id = ? OR (user_id = ? AND product_id = ? AND order_id IS NULL)').run(
        order.id,
        order.user_id,
        order.product_id
      );
    }

    let reversedCommFlag = 0;
    if (comm && comm.status !== 'reversed') {
      db.prepare("UPDATE affiliate_commissions SET status = 'reversed', updated_at = datetime('now') WHERE id = ?").run(comm.id);
      reversedCommFlag = 1;
    }

    db.prepare(`
      INSERT INTO refunds (
        refund_uid, order_id, user_id, amount_ngn, reason, provider_refund_ref,
        status, affiliate_commission_reversed, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?)
    `).run(refundUid, order.id, order.user_id, grossNgn, params.reason || 'Customer refund', providerRefundRef, reversedCommFlag, params.actorUserId ?? null);

    if (grossNgn > 0) {
      const txRef = `REFUND-ORD-${order.id}`;
      const existingTx = db.prepare('SELECT id FROM ledger_entries WHERE tx_ref = ? LIMIT 1').get(txRef);
      if (!existingTx) {
        const lines: Array<{
          accountCode: string;
          entryType: 'debit' | 'credit';
          amountNgn: number;
          affiliateId?: number | null;
          orderId: number;
          description: string;
        }> = [
          {
            accountCode: 'PLATFORM_REVENUE_70',
            entryType: 'debit',
            amountNgn: platformShareReversed,
            orderId: order.id,
            description: `Reverse platform share on refund ${refundUid}`,
          },
          {
            accountCode: 'REFUND_REVERSAL',
            entryType: 'credit',
            amountNgn: grossNgn,
            orderId: order.id,
            description: `Customer refund issued (${refundUid})`,
          },
        ];
        if (commAmount > 0 && comm) {
          lines.push({
            accountCode: 'AFFILIATE_AVAILABLE',
            entryType: 'debit',
            amountNgn: commAmount,
            affiliateId: comm.affiliate_id,
            orderId: order.id,
            description: `Commission reversed on refunded order #${order.order_number}`,
          });
        }
        insertBalancedEntries(txRef, lines);
      }
    }

    db.exec('COMMIT');
    recordAuditLog({
      actorUserId: params.actorUserId ?? null,
      actorRole: 'admin',
      action: 'order_refunded_and_commission_reversed',
      targetType: 'order',
      targetId: order.id,
      details: { refundUid, orderNumber: order.order_number, grossNgn, commAmountReversed: commAmount, providerRefundRef },
    });

    return { ok: true, refund: db.prepare('SELECT * FROM refunds WHERE refund_uid = ?').get(refundUid) };
  } catch (err: any) {
    db.exec('ROLLBACK');
    return { ok: false, error: err?.message || 'Refund processing failed.' };
  }
}

export function backfillHistoricalLedgerEntries(): void {
  const completedOrders = db
    .prepare(`
      SELECT o.id, o.base_amount_ngn, o.affiliate_id,
             ac.commission_pct, ac.commission_amount_ngn
      FROM orders o
      LEFT JOIN affiliate_commissions ac ON ac.order_id = o.id AND ac.status != 'reversed'
      WHERE o.payment_status = 'completed' AND o.base_amount_ngn > 0
    `)
    .all() as any[];

  for (const row of completedOrders) {
    recordSaleLedgerEntries({
      orderId: row.id,
      grossNgn: Number(row.base_amount_ngn),
      affiliateId: row.affiliate_id,
      commissionPct: row.commission_pct || Number(getSetting('affiliate_commission_pct', '30')) || 30,
      commissionNgn: row.commission_amount_ngn || 0,
    });
  }
}

export function getFinancialSummary() {
  const orderStats = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN payment_status = 'completed' THEN base_amount_ngn ELSE 0 END), 0) as completed_revenue_ngn,
        COUNT(CASE WHEN payment_status = 'completed' THEN 1 END) as completed_count,
        COUNT(CASE WHEN payment_status = 'pending' THEN 1 END) as pending_count,
        COUNT(CASE WHEN payment_status IN ('failed', 'abandoned') THEN 1 END) as failed_count,
        COUNT(CASE WHEN payment_status = 'refunded' THEN 1 END) as refunded_count
      FROM orders
    `)
    .get() as any;

  const refundStats = db
    .prepare("SELECT COUNT(*) as cnt, COALESCE(SUM(amount_ngn), 0) as total_ngn FROM refunds WHERE status = 'completed'")
    .get() as any;

  const commStats = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('approved', 'paid') THEN commission_amount_ngn ELSE 0 END), 0) as total_earned_ngn,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN commission_amount_ngn ELSE 0 END), 0) as pending_ngn,
        COALESCE(SUM(CASE WHEN status = 'reversed' THEN commission_amount_ngn ELSE 0 END), 0) as reversed_ngn
      FROM affiliate_commissions
    `)
    .get() as any;

  const payoutStats = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status IN ('pending', 'approved') THEN amount_ngn ELSE 0 END), 0) as requested_hold_ngn,
        COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_ngn ELSE 0 END), 0) as paid_gross_ngn,
        COALESCE(SUM(CASE WHEN status = 'paid' THEN COALESCE(NULLIF(net_amount_ngn, 0), amount_ngn) ELSE 0 END), 0) as paid_net_ngn,
        COALESCE(SUM(CASE WHEN status = 'paid' THEN fee_ngn ELSE 0 END), 0) as withdrawal_fees_ngn,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_requests_count
      FROM payout_requests
    `)
    .get() as any;

  const activeSubs = db
    .prepare(`
      SELECT COUNT(*) as cnt
      FROM user_subscriptions
      WHERE status IN ('active', 'non_renewing') AND datetime(current_period_end) > datetime('now')
    `)
    .get() as { cnt: number };

  const grossRevenueNgn = round2(Number(orderStats.completed_revenue_ngn || 0));
  const totalAffiliateCommissionsNgn = round2(Number(commStats.total_earned_ngn || 0));
  const totalPlatformShareNgn = round2(grossRevenueNgn - totalAffiliateCommissionsNgn);
  const totalWithdrawalsPaidNgn = round2(Number(payoutStats.paid_gross_ngn || 0));
  const outstandingAffiliateLiabilitiesNgn = Math.max(0, round2(totalAffiliateCommissionsNgn - totalWithdrawalsPaidNgn));
  const totalCommissionPct = Number(getSetting('affiliate_commission_pct', '30')) || 30;
  const platformSharePct = round2(100 - totalCommissionPct);

  return {
    grossRevenueNgn,
    platformSharePct,
    affiliateCommissionPct: totalCommissionPct,
    totalPlatformShareNgn,
    totalAffiliateCommissionsNgn,
    pendingAffiliateCommissionsNgn: round2(Number(commStats.pending_ngn || 0)),
    reversedCommissionsNgn: round2(Number(commStats.reversed_ngn || 0)),
    outstandingAffiliateLiabilitiesNgn,
    withdrawalHoldNgn: round2(Number(payoutStats.requested_hold_ngn || 0)),
    totalWithdrawalsPaidNgn,
    totalWithdrawalsNetPaidNgn: round2(Number(payoutStats.paid_net_ngn || 0)),
    withdrawalFeeIncomeNgn: round2(Number(payoutStats.withdrawal_fees_ngn || 0)),
    pendingWithdrawalCount: Number(payoutStats.pending_requests_count || 0),
    completedOrdersCount: Number(orderStats.completed_count || 0),
    pendingOrdersCount: Number(orderStats.pending_count || 0),
    failedOrdersCount: Number(orderStats.failed_count || 0),
    refundsCount: Number(refundStats.cnt || orderStats.refunded_count || 0),
    refundsTotalNgn: round2(Number(refundStats.total_ngn || 0)),
    activeSubscriptionsCount: Number(activeSubs.cnt || 0),
    paystackConfig: (() => {
      const cfg = getPaystackRuntimeConfig();
      return {
        mode: cfg.mode,
        liveConfirmed: cfg.liveConfirmed,
        configured: cfg.configured,
        transfersEnabled: cfg.transfersEnabled,
        businessMode: cfg.businessMode,
        warning: cfg.warning,
      };
    })(),
  };
}
