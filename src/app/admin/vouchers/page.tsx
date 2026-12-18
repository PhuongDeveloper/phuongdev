import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/auth/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import VoucherAdmin from './VoucherAdmin';

export default async function VoucherPage() {
  if (!await getAdminSession()) redirect('/');
  const { data, error } = await createAdminClient().from('store_vouchers').select('*')
    .order('created_at', { ascending: false });
  return (
    <div className="max-w-6xl space-y-6">
      <header>
        <h2 className="text-3xl font-black tracking-tight">Voucher</h2>
        <p className="mt-1 text-sm text-slate-600">Quản lý mã giảm giá cho cửa hàng và Ninja School.</p>
      </header>
      {error
        ? <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Chưa tải được voucher. Kiểm tra kết nối Supabase và migration 018_store_vouchers.sql.</p>
        : <VoucherAdmin initialVouchers={data ?? []} />}
    </div>
  );
}
