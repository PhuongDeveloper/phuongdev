import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { uuidPattern } from '@/lib/nso-builder/validation';
import { voucherCode, voucherCodePattern } from '@/lib/vouchers/config';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
type Admin = ReturnType<typeof createAdminClient>;

export async function GET() {
  const { data, error } = await createAdminClient().from('store_vouchers')
    .select('code,title,discount_type,discount_value,minimum_amount,first_order_only')
    .eq('visibility', 'public').eq('is_active', true).order('created_at', { ascending: false });
  return Response.json({ vouchers: data ?? [] }, { headers, status: error ? 503 : 200 });
}

async function getSubtotal(admin: Admin, input: Record<string, unknown>) {
  if (input.kind === 'product' && typeof input.variant_id === 'string' && uuidPattern.test(input.variant_id)
    && typeof input.quantity === 'number' && Number.isInteger(input.quantity) && input.quantity >= 1 && input.quantity <= 100) {
    const { data } = await admin.from('product_variants').select('price,purchase_limit,products!inner(is_active)')
      .eq('id', input.variant_id).eq('is_active', true).eq('products.is_active', true).maybeSingle();
    if (data && input.quantity <= data.purchase_limit) return Number(data.price) * input.quantity;
  } else if (input.kind === 'jar' && typeof input.version_code === 'string'
    && /^[a-zA-Z0-9._-]{1,24}$/.test(input.version_code) && ['single', 'clone_bundle'].includes(String(input.output_kind))) {
    const { data } = await admin.from('nso_build_versions').select('price,clone_bundle_price')
      .eq('code', input.version_code).eq('is_active', true).maybeSingle();
    if (data) return Number(data.price) + (input.output_kind === 'clone_bundle' ? Number(data.clone_bundle_price) : 0);
  } else if (input.kind === 'access' && typeof input.offer_id === 'string' && uuidPattern.test(input.offer_id)) {
    const { data } = await admin.from('nso_platform_offers').select('price')
      .eq('id', input.offer_id).eq('is_active', true).maybeSingle();
    if (data) return Number(data.price);
  }
  return null;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: 'Đăng nhập để áp dụng voucher.' }, { status: 401, headers });
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const code = voucherCode(input?.code);
  if (!input || !voucherCodePattern.test(code)) {
    return Response.json({ error: 'Mã voucher không hợp lệ.' }, { status: 422, headers });
  }
  const admin = createAdminClient();
  const subtotal = await getSubtotal(admin, input);
  if (subtotal === null) return Response.json({ error: 'Gói hoặc số lượng không hợp lệ.' }, { status: 422, headers });
  const { data, error } = await admin.rpc('quote_store_voucher', {
    p_user_id: user.id, p_code: code, p_subtotal: subtotal, p_lock: false,
  });
  if (error || !data) return Response.json({ error: 'Chưa kiểm tra được voucher.' }, { status: 503, headers });
  if (data.error) return Response.json({ error: data.error }, { status: 422, headers });
  const { code: appliedCode, discount, total } = data;
  return Response.json({ code: appliedCode, subtotal, discount, total }, { headers });
}
