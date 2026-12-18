import { createAdminClient } from '@/lib/supabase/admin';
import { defaultCampaignSettings } from '@/lib/campaigns/config';
import { getCampaignSettings } from '@/lib/campaigns/server';
import { displayStatKeys, readDisplayMultipliers } from '@/lib/display-stats';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const admin = createAdminClient();
    const now = new Date().toISOString();
    const [settings, { data }, { data: ratios }] = await Promise.all([
      getCampaignSettings(admin).catch(() => defaultCampaignSettings),
      admin.from('site_announcements')
        .select('id, kind, title, body, banner_url')
        .eq('is_published', true)
        .or(`and(or(starts_at.is.null,starts_at.lte.${now}),or(ends_at.is.null,ends_at.gt.${now}))`)
        .order('priority', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
      admin.from('site_config').select('key,value').in('key', Object.values(displayStatKeys)),
    ]);
    return Response.json({ settings, announcements: data ?? [], multipliers: readDisplayMultipliers(ratios ?? []) }, { headers });
  } catch {
    return Response.json({ settings: defaultCampaignSettings, announcements: [] }, { headers });
  }
}
