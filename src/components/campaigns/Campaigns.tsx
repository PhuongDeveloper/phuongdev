'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { defaultCampaignSettings } from '@/lib/campaigns/config';
import type { AnnouncementSlide, CampaignSettings } from '@/lib/campaigns/config';
import AnnouncementBoard from './AnnouncementBoard';
import { CampaignContext } from './context';
import { defaultMultipliers, DisplayMultipliersContext } from './DisplayCount';
import type { DisplayMultipliers } from '@/lib/display-stats';
import { SeasonalSnow } from './SeasonalDecorations';

export default function Campaigns({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const publicPage = pathname !== '/admin' && !pathname.startsWith('/admin/') && pathname !== '/login';
  const [campaign, setCampaign] = useState<{
    settings: CampaignSettings;
    announcements: AnnouncementSlide[];
    multipliers?: DisplayMultipliers;
  } | null>(null);

  useEffect(() => {
    if (!publicPage) return;
    const controller = new AbortController();
    fetch('/api/site-campaigns', { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (data && !controller.signal.aborted) setCampaign(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [publicPage]);

  const settings = publicPage && campaign ? campaign.settings : defaultCampaignSettings;

  useEffect(() => {
    if (settings.theme === 'none') return;
    const root = document.documentElement;
    root.dataset.seasonalTheme = settings.theme;
    return () => { delete root.dataset.seasonalTheme; };
  }, [settings.theme]);

  return (
    <CampaignContext.Provider value={settings}>
      <DisplayMultipliersContext.Provider value={publicPage && campaign?.multipliers ? campaign.multipliers : defaultMultipliers}>
        {children}
      </DisplayMultipliersContext.Provider>
      {publicPage && <SeasonalSnow />}
      {publicPage && !!campaign?.announcements.length && (
        <AnnouncementBoard slides={campaign.announcements} />
      )}
    </CampaignContext.Provider>
  );
}
