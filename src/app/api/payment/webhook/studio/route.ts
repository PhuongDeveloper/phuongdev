import { createAdminClient } from '@/lib/supabase/admin';
import { matchesSecret, matchStudioTransfer, studioCodePattern } from '@/lib/payments/studio';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secret = process.env.SEPAY_WEBHOOK_SECRET;
  if (!secret) return Response.json({ success: false }, { status: 503 });
  if (!matchesSecret(request.headers.get('authorization'), `Apikey ${secret}`)) {
    return Response.json({ success: false }, { status: 401 });
  }

  let payload;
  try {
    const raw = await request.text();
    if (raw.length > 16_000) return Response.json({ success: false }, { status: 413 });
    payload = JSON.parse(raw);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
  } catch {
    return Response.json({ success: false }, { status: 400 });
  }

  const code = [payload.code, payload.content]
    .map((value) => typeof value === 'string' ? value.match(studioCodePattern)?.[0].toUpperCase() : undefined)
    .find(Boolean);
  if (payload.transferType !== 'in' || !code) return Response.json({ success: true });
  const id = String(payload.id ?? '');
  const account = String(payload.accountNumber ?? '');
  const amount = Number(payload.transferAmount);
  const timestamp = typeof payload.transactionDate === 'string' ? payload.transactionDate : '';
  const paidAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp)
    ? Date.parse(timestamp.replace(' ', 'T') + '+07:00')
    : Number.NaN;
  if (!/^\d{1,25}$/.test(id) || !/^\d{4,30}$/.test(account) || !Number.isSafeInteger(amount)
    || amount <= 0 || !Number.isFinite(paidAt)) {
    return Response.json({ success: false }, { status: 422 });
  }

  try {
    await matchStudioTransfer(createAdminClient(), {
      provider: 'sepay', id, code, amount, paidAt, account,
      reference: String(payload.referenceCode ?? '').slice(0, 120), payload,
    });
    return Response.json({ success: true });
  } catch (error) {
    console.error('[Studio payment] Webhook persistence failed', error);
    return Response.json({ success: false }, { status: 503 });
  }
}
