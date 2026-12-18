import { getAdminSession } from '@/lib/auth/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { isThemeId } from '@/lib/campaigns/config';
import type { AnnouncementFields } from '@/lib/campaigns/config';

export const dynamic = 'force-dynamic';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const denied = () => Response.json({ error: 'Phiên quản trị không hợp lệ.' }, { status: 403 });
const invalid = (error: string) => Response.json({ error }, { status: 422 });
const failed = () => Response.json({ error: 'Không thể lưu thay đổi. Hãy kiểm tra kết nối Supabase và migration.' }, { status: 500 });
const missing = () => Response.json({ error: 'Không tìm thấy mục này.' }, { status: 404 });

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const value: unknown = await request.json().catch(() => null);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export async function PATCH(request: Request) {
  if (!await getAdminSession()) return denied();
  const { theme, effects_enabled } = await readBody(request);
  if (!isThemeId(theme) || typeof effects_enabled !== 'boolean') {
    return invalid('Cấu hình giao diện không hợp lệ.');
  }
  const admin = createAdminClient();
  const { error } = await admin.from('site_campaign_settings').upsert({
    id: true, theme, effects_enabled,
  });
  return error ? failed() : Response.json({ success: true });
}

function validImageUrl(url: string) {
  if (!url || url.length > 2048) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function dateValue(value: unknown) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return undefined;
  return new Date(value).toISOString();
}

export async function POST(request: Request) {
  if (!await getAdminSession()) return denied();
  const body = await readBody(request);
  const { id, kind, priority, is_published } = body;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const content = typeof body.body === 'string' ? body.body.trim() : '';
  const banner = typeof body.banner_url === 'string' ? body.banner_url.trim() : '';
  const startsAt = dateValue(body.starts_at);
  const endsAt = dateValue(body.ends_at);

  if (id !== undefined && (typeof id !== 'string' || !uuid.test(id))) return invalid('Mã thông báo không hợp lệ.');
  if (kind !== 'event' && kind !== 'announcement') return invalid('Chọn loại nội dung.');
  if (!title || title.length > 100 || !content || content.length > 1500) return invalid('Nhập tiêu đề và nội dung trong giới hạn ký tự.');
  if (!validImageUrl(banner)) return invalid('Thêm ảnh banner hoặc nhập đường dẫn ảnh HTTPS hợp lệ.');
  if (startsAt === undefined || endsAt === undefined || (startsAt && endsAt && startsAt >= endsAt)) {
    return invalid('Thời điểm kết thúc phải sau thời điểm bắt đầu.');
  }
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 100 || typeof is_published !== 'boolean') {
    return invalid('Độ ưu tiên phải là số nguyên từ 0 đến 100.');
  }

  const fields: AnnouncementFields = {
    kind, title, body: content, banner_url: banner, starts_at: startsAt,
    ends_at: endsAt, priority, is_published,
  };
  const table = createAdminClient().from('site_announcements');
  const write = typeof id === 'string' ? table.update(fields).eq('id', id) : table.insert(fields);
  const { data, error } = await write.select('*').maybeSingle();
  if (error) return failed();
  return data ? Response.json({ announcement: data }) : missing();
}

export async function DELETE(request: Request) {
  if (!await getAdminSession()) return denied();
  const { id } = await readBody(request);
  if (typeof id !== 'string' || !uuid.test(id)) return invalid('Mã thông báo không hợp lệ.');
  const { data, error } = await createAdminClient().from('site_announcements').delete().eq('id', id).select('id').maybeSingle();
  if (error) return failed();
  return data ? Response.json({ success: true }) : missing();
}
