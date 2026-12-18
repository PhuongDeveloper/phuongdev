import { getAdminSession } from '@/lib/auth/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { uuidPattern } from '@/lib/nso-builder/validation';
import { voucherCode, voucherCodePattern } from '@/lib/vouchers/config';

export async function POST(request: Request) {
  if (!await getAdminSession()) return Response.json({ error: 'Phiên quản trị không hợp lệ.' }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== 'object') return Response.json({ error: 'Thiếu nội dung voucher.' }, { status: 422 });
  const { id, visibility, discount_type, discount_value, minimum_amount, first_order_only, is_active } = input;
  const code = voucherCode(input.code);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if ((id !== undefined && (typeof id !== 'string' || !uuidPattern.test(id)))
    || !voucherCodePattern.test(code) || !title || title.length > 100
    || !['public', 'hidden'].includes(visibility) || !['fixed', 'percent'].includes(discount_type)
    || !Number.isInteger(discount_value) || discount_value < 1 || discount_value > (discount_type === 'percent' ? 100 : 2_000_000_000)
    || !Number.isSafeInteger(minimum_amount) || minimum_amount < 0
    || typeof first_order_only !== 'boolean' || typeof is_active !== 'boolean') {
    return Response.json({ error: 'Thông tin voucher không hợp lệ. Kiểm tra mã, giá trị giảm và mức mua tối thiểu.' }, { status: 422 });
  }
  const fields = { code, title, visibility, discount_type, discount_value, minimum_amount, first_order_only, is_active };
  const table = createAdminClient().from('store_vouchers');
  const write = id ? table.update(fields).eq('id', id) : table.insert(fields);
  const { data, error } = await write.select('*').maybeSingle();
  if (error?.code === '23505') return Response.json({ error: 'Mã voucher đã tồn tại.' }, { status: 409 });
  if (error) return Response.json({ error: 'Không thể lưu voucher.' }, { status: 500 });
  if (!data) return Response.json({ error: 'Không tìm thấy voucher.' }, { status: 404 });
  return Response.json({ voucher: data });
}
