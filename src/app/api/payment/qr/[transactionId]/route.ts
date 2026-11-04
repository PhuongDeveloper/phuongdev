import { generateVietQR } from '@viet-qr/core';
import QRCode from 'qrcode';

import { getPaymentSettings } from '@/lib/payments/config';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = {
  params: Promise<{ transactionId: string }>;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, context: RouteContext) {
  const { transactionId } = await context.params;
  if (!uuidPattern.test(transactionId)) {
    return Response.json({ error: 'Mã giao dịch không hợp lệ.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: transaction, error } = await admin
    .from('transactions')
    .select('amount, transaction_code, status, expires_at')
    .eq('id', transactionId)
    .maybeSingle();

  if (error || !transaction) {
    return Response.json({ error: 'Không tìm thấy giao dịch.' }, { status: 404 });
  }
  if (transaction.status !== 'pending') {
    return Response.json({ error: 'Giao dịch không còn chờ thanh toán.' }, { status: 410 });
  }
  if (transaction.expires_at && new Date(transaction.expires_at).getTime() <= Date.now()) {
    return Response.json({ error: 'Mã thanh toán đã hết hạn.' }, { status: 410 });
  }

  const amount = Number(transaction.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return Response.json({ error: 'Số tiền giao dịch không hợp lệ.' }, { status: 422 });
  }

  try {
    const settings = await getPaymentSettings();
    const payload = generateVietQR({
      bankId: settings.bankId,
      accountNo: settings.accountNumber,
      accountName: settings.accountName,
      amount,
      content: transaction.transaction_code,
    });
    const png = await QRCode.toBuffer(payload, {
      type: 'png',
      width: 560,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    return new Response(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, no-store, max-age=0',
        'Content-Disposition': `inline; filename="payment-${transactionId}.png"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (qrError) {
    console.error('[Payment QR] Could not generate local QR', qrError);
    return Response.json({ error: 'Không thể tạo mã QR thanh toán.' }, { status: 500 });
  }
}
