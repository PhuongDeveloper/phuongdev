import { getAdminSession } from '@/lib/auth/admin';
import { createClient } from '@/lib/supabase/server';
import { displayStatKeys, displayStatTypes, parseDisplayMultiplier } from '@/lib/display-stats';

export async function PATCH(request: Request) {
  if (!await getAdminSession()) return Response.json({ error: 'Phiên quản trị không hợp lệ.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const rows = [];
  for (const type of displayStatTypes) {
    const factor = parseDisplayMultiplier(body?.[type]);
    if (factor === null) {
      return Response.json({ error: 'Nhập hệ số từ 1 đến 100, tối đa hai chữ số thập phân.' }, { status: 422 });
    }
    rows.push({ key: displayStatKeys[type], value: String(factor) });
  }
  const supabase = await createClient();
  const { error } = await supabase.from('site_config').upsert(rows, { onConflict: 'key' });
  if (error) return Response.json({ error: 'Không thể lưu hệ số hiển thị.' }, { status: 500 });
  return Response.json({ success: true });
}
