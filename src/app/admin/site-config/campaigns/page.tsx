import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

import { getAdminSession } from '@/lib/auth/admin';
import { getCampaignSettings } from '@/lib/campaigns/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AnnouncementRecord, CampaignSettings } from '@/lib/campaigns/config';
import CampaignsAdmin from './CampaignsAdmin';

export default async function CampaignsPage() {
  if (!await getAdminSession()) redirect('/');

  let campaign: { settings: CampaignSettings; announcements: AnnouncementRecord[] } | null = null;
  try {
    const admin = createAdminClient();
    const [settings, { data, error }] = await Promise.all([
      getCampaignSettings(admin),
      admin.from('site_announcements').select('*')
        .order('priority', { ascending: false }).order('created_at', { ascending: false }),
    ]);
    if (error) throw new Error(error.message);
    campaign = { settings, announcements: data ?? [] };
  } catch {
    // Show a recoverable setup message while the database is unavailable.
  }

  return (
    <div className="max-w-6xl space-y-6">
      <header>
        <Link href="/admin/site-config" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-rose-700">
          <ArrowLeft size={16} /> Cấu hình website
        </Link>
        <h2 className="mt-3 text-3xl font-black tracking-tight text-slate-900">Giao diện &amp; bảng tin</h2>
      </header>
      {campaign
        ? <CampaignsAdmin initialSettings={campaign.settings} initialAnnouncements={campaign.announcements} />
        : <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          Chưa tải được cài đặt. Kiểm tra kết nối Supabase và migration 017_site_campaigns.sql.
        </p>}
    </div>
  );
}
