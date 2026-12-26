import { createHmac, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { ensureUserProfile } from '@/lib/auth/ensure-user-profile';
import { syncAcbTransactions } from '@/lib/payments/acb';
import { getPaymentSettings } from '@/lib/payments/config';
import { matchesSecret, readStudioPayment } from '@/lib/payments/studio';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const maxDuration = 30;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const shareToken = /^[0-9a-f]{64}$/;
const reply = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error: string, status: number) => reply({ error }, status);

export async function POST(request: Request) {
  if (!process.env.STUDIO_API_SECRET) return fail('Kết nối Studio chưa được cấu hình.', 503);
  if (!matchesSecret(request.headers.get('x-studio-secret'), process.env.STUDIO_API_SECRET)) {
    return fail('Không có quyền truy cập.', 403);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return fail('Dữ liệu không hợp lệ.', 400);

  try {
    const admin = createAdminClient();
    if (body.action === 'plans') {
      const { data, error } = await admin.from('studio_plans').select('id,label,amount').order('sort_order');
      if (error) throw error;
      return reply({ plans: data });
    }
    if (body.action === 'snapshot') {
      if (!shareToken.test(body.token)) return fail('Liên kết không hợp lệ.', 404);
      const { data, error } = await admin.from('studio_snapshots').select('bundle')
        .eq('token', body.token).gt('expires_at', new Date().toISOString()).maybeSingle();
      if (error) throw error;
      return data ? reply(data.bundle) : fail('Liên kết đã hết hạn hoặc bị thu hồi.', 404);
    }
    if (body.action === 'settle') {
      if (!uuid.test(body.id) || !uuid.test(body.userId)) return fail('Mã lượt xuất không hợp lệ.', 400);
      const update = body.completed === true
        ? admin.from('studio_exports').update({ completed_at: new Date().toISOString() })
        : admin.from('studio_exports').delete();
      const { error } = await update.eq('id', body.id).eq('user_id', body.userId).is('completed_at', null);
      if (error) throw error;
      return reply({ success: true });
    }

    const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    }).auth;
    if (body.action === 'login' || body.action === 'register') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || Buffer.byteLength(password) > 72) {
        return fail('Kiểm tra lại email và mật khẩu.', 422);
      }
      if (body.action === 'register' && password.length < 8) return fail('Mật khẩu cần ít nhất 8 ký tự.', 422);
      const fullName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      const source = typeof body.client === 'string' ? body.client.slice(0, 64) : 'unknown';
      const identity = body.action === 'register' ? source : `${source}:${email}`;
      const key = createHmac('sha256', process.env.STUDIO_API_SECRET).update(identity).digest('hex');
      const { data: permitted, error: limitError } = await admin.rpc('studio_limit_auth', { p_scope: body.action, p_key: key });
      if (limitError) throw limitError;
      if (!permitted) return fail('Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại.', 429);

      if (body.action === 'register') {
        const { data: created, error: registerError } = await admin.auth.admin.createUser({
          email, password, email_confirm: true,
          user_metadata: { full_name: fullName || email.split('@')[0] },
        });
        if (!created.user || registerError) {
          if (registerError?.code === 'email_exists' || registerError?.code === 'user_already_exists') {
            return fail('Tài khoản này đã tồn tại. Dùng mật khẩu WebPhuongDev để đăng nhập.', 409);
          }
          if (registerError?.status === 429) return fail('Quá nhiều yêu cầu. Thử lại sau.', 429);
          return fail('Chưa tạo được tài khoản. Kiểm tra email và mật khẩu rồi thử lại.', 422);
        }
        await ensureUserProfile(admin, created.user);
      }
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error) {
        if (error.status === 429) return fail('Quá nhiều yêu cầu. Vui lòng đợi rồi thử lại.', 429);
        if (body.action === 'register') return fail('Tài khoản đã tạo. Mở Đăng nhập để vào Studio.', 409);
        return fail('Email hoặc mật khẩu PhuongDev chưa đúng.', 401);
      }
      return reply({ session: data.session });
    }
    if (body.action === 'refresh') {
      if (typeof body.refreshToken !== 'string' || !body.refreshToken) return fail('Hãy đăng nhập lại.', 401);
      const { data, error } = await auth.refreshSession({ refresh_token: body.refreshToken });
      if (error || !data.session) return fail('Phiên đăng nhập đã hết hạn.', 401);
      return reply({ session: data.session });
    }

    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) return fail('Đăng nhập để tiếp tục.', 401);
    if (body.action === 'logout') {
      const { error } = await admin.auth.admin.signOut(token, 'local');
      if (error && error.status !== 401 && error.status !== 403) throw error;
      return reply({ success: true });
    }
    const { data: { user }, error: authError } = await auth.getUser(token);
    if (authError || !user) return fail('Phiên đăng nhập đã hết hạn.', 401);
    if (!user.email || user.is_anonymous) return fail('Dùng tài khoản PhuongDev để tiếp tục.', 403);
    const profile = await ensureUserProfile(admin, user);

    const access = async () => {
      const { data, error } = await admin.rpc('studio_access', { p_user: user.id });
      if (error) throw error;
      return data;
    };
    if (body.action === 'account') {
      return reply({ user: { id: profile.id, name: profile.display_name, email: user.email }, access: await access() });
    }
    if (body.action === 'export' || body.action === 'reserve') {
      const bundle = body.action === 'export' ? body.bundle : null;
      if (body.action === 'export' && (!bundle?.project || !uuid.test(bundle.project.id) || !shareToken.test(body.token))) {
        return fail('Gói dự án không hợp lệ.', 422);
      }
      if (!uuid.test(body.id)) return fail('Mã lượt xuất không hợp lệ.', 422);
      const { data, error } = await admin.rpc('studio_start_export', {
        p_user: user.id, p_id: body.id, p_token: bundle ? body.token : null,
        p_project: bundle?.project?.id ?? null, p_bundle: bundle,
      });
      if (error) throw error;
      if (data?.conflict) return fail('Lượt xuất này đã hết hạn. Hãy xuất lại.', 409);
      if (!data?.success) return fail('Bạn đã dùng hết 3 lượt miễn phí. Chọn gói để tiếp tục.', 402);
      return reply({ access: data.access, userId: user.id, token: data.token, bundle: data.bundle });
    }
    if (body.action === 'revoke') {
      const { error } = await admin.from('studio_snapshots').delete()
        .eq('user_id', user.id).eq('project_id', body.projectId);
      if (error) throw error;
      return reply({ success: true });
    }
    if (body.action === 'checkout') {
      if (!['week', 'month', 'year', 'lifetime'].includes(body.plan)) return fail('Chọn gói hợp lệ.', 422);
      const bank = await getPaymentSettings();
      if (!bank.apiUrl && !process.env.SEPAY_WEBHOOK_SECRET) return fail('Thanh toán đang được bảo trì.', 503);
      const { data: id, error } = await admin.rpc('studio_create_payment', {
        p_user: user.id, p_plan: body.plan, p_code: 'PDS' + randomBytes(5).toString('hex').toUpperCase(),
        p_bank_id: bank.bankId, p_bank_account: bank.accountNumber, p_bank_name: bank.accountName,
      });
      if (error?.message === 'studio_lifetime_active') return fail('Bạn đã có gói vĩnh viễn.', 409);
      if (error) throw error;
      return reply({ payment: await readStudioPayment(admin, user.id, id, true) });
    }
    if (body.action === 'payment') {
      if (!uuid.test(body.id)) return fail('Mã thanh toán không hợp lệ.', 422);
      let payment = await readStudioPayment(admin, user.id, body.id, false);
      if (!payment) return fail('Không tìm thấy giao dịch.', 404);
      if (payment.status === 'pending' && (await getPaymentSettings()).apiUrl) {
        await syncAcbTransactions();
        payment = await readStudioPayment(admin, user.id, body.id, false);
      }
      return reply({ payment, access: await access() });
    }
    return fail('Không tìm thấy chức năng.', 404);
  } catch (error) {
    console.error('[Studio] Request failed', body.action, error);
    return fail('Dịch vụ Studio đang bận. Thử lại sau.', 503);
  }
}
