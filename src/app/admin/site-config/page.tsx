/* ==========================================================================
   Trang Quản Trị Cấu Hình (/admin/site-config) - Server Component
   ========================================================================== */

import { createClient } from '@/lib/supabase/server';
import Link from 'next/link';
import SiteConfigClient from './SiteConfigClient';
import DisplayStatsForm from './DisplayStatsForm';
import { displayStatKeys, readDisplayMultipliers } from '@/lib/display-stats';

export default async function SiteConfigPage() {
  const supabase = await createClient();

  const { data: config } = await supabase
    .from('site_config')
    .select('*')
    .order('key', { ascending: true });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Cấu Hình Website</h2>
        <p className="text-slate-500">Quản lý các thông tin chung của website như tiêu đề, mô tả, liên kết mạng xã hội.</p>
        <Link href="/admin/site-config/campaigns" className="mt-3 inline-flex rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700">
          Giao diện &amp; bảng tin
        </Link>
      </div>

      <DisplayStatsForm initial={readDisplayMultipliers(config ?? [])} />
      <SiteConfigClient initialData={(config ?? []).filter((row) => !(Object.values(displayStatKeys) as string[]).includes(row.key))} />
    </div>
  );
}
