import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { defaultCampaignSettings, isThemeId } from './config';
import type { CampaignSettings } from './config';

export async function getCampaignSettings(admin: ReturnType<typeof createAdminClient>): Promise<CampaignSettings> {
  const { data, error } = await admin
    .from('site_campaign_settings')
    .select('theme, effects_enabled')
    .eq('id', true)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || !isThemeId(data.theme)) return defaultCampaignSettings;

  return { theme: data.theme, effects_enabled: data.effects_enabled };
}
