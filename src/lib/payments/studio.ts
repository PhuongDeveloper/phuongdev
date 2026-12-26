import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { generateVietQR } from '@viet-qr/core';
import QRCode from 'qrcode';
import type { SupabaseClient } from '@supabase/supabase-js';

export const studioCodePattern = /\bPDS[0-9A-F]{10}\b/i;

export function matchesSecret(received: string | null, expected: string | undefined) {
  if (!received || !expected) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function readStudioPayment(admin: SupabaseClient, userId: string, id: string, includeQr: boolean) {
  const { data: transaction, error } = await admin.from('transactions')
    .select('id,amount,status,transaction_code,expires_at,studio_payments(plan_id,bank_id,bank_account,bank_name)')
    .eq('id', id).eq('user_id', userId).eq('purpose', 'studio_subscription').maybeSingle();
  if (error) throw error;
  const payment = Array.isArray(transaction?.studio_payments) ? transaction.studio_payments[0] : transaction?.studio_payments;
  if (!transaction || !payment) return null;

  const status = transaction.status === 'pending' && Date.parse(transaction.expires_at) <= Date.now()
    ? 'expired'
    : transaction.status;
  const amount = Number(transaction.amount);
  const code = transaction.transaction_code;
  const qr = includeQr && status === 'pending'
    ? await QRCode.toDataURL(generateVietQR({
      bankId: payment.bank_id, accountNo: payment.bank_account, accountName: payment.bank_name, amount, content: code,
    }), { width: 360, margin: 3, errorCorrectionLevel: 'M' })
    : null;
  return {
    id, amount, code, status, qr, plan: payment.plan_id,
    expiresAt: transaction.expires_at,
    bank: { id: payment.bank_id, account: payment.bank_account, name: payment.bank_name },
  };
}

export async function matchStudioTransfer(admin: SupabaseClient, transfer: {
  provider: 'acb' | 'sepay'; id: string; code: string; amount: number; paidAt: number;
  account?: string; reference?: string; payload: object;
}) {
  const { data, error } = await admin.rpc('studio_match_payment', {
    p_provider: transfer.provider,
    p_provider_id: transfer.id,
    p_code: transfer.code,
    p_amount: transfer.amount,
    p_paid_at: new Date(transfer.paidAt).toISOString(),
    p_account: transfer.account ?? null,
    p_bank_ref: transfer.reference || transfer.id,
    p_payload: transfer.payload,
  });
  if (error) throw error;
  return data as string;
}
