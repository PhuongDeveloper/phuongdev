'use client';

import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useContext } from 'react';
import type { CSSProperties } from 'react';
import { assetUrl, themes } from '@/lib/campaigns/config';
import { CampaignContext } from './context';

export function SeasonalCorner({ placement = 'home' }: { placement?: 'home' | 'footer' }) {
  const pathname = usePathname();
  const { theme, effects_enabled } = useContext(CampaignContext);
  if (theme === 'none' || (placement === 'footer' && pathname === '/')) return null;
  const { art, motionArt, detailArt } = themes[theme];

  return (
    <div className="seasonal-corner" data-season={theme} data-placement={placement} aria-hidden="true">
      <picture className="seasonal-corner__art">
        {motionArt && effects_enabled && (
          <source srcSet={assetUrl(motionArt)} media="(prefers-reduced-motion: no-preference)" />
        )}
        <Image src={assetUrl(art)} alt="" width={124} height={124} unoptimized />
      </picture>
      {detailArt && (
        <Image className="seasonal-corner__detail" src={assetUrl(detailArt)} alt="" width={45} height={45} unoptimized />
      )}
    </div>
  );
}

export function SeasonalButtonTrim({ secondary = false }: { secondary?: boolean }) {
  const { theme } = useContext(CampaignContext);
  if (theme === 'none') return null;
  const sticker = secondary ? themes[theme].secondaryArt : themes[theme].buttonArt;
  if (!sticker) return null;

  return (
    <span className="seasonal-button-trim" data-season={theme} aria-hidden="true">
      <Image className="seasonal-button-trim__sticker" src={assetUrl(sticker)} alt="" width={24} height={24} unoptimized />
    </span>
  );
}

export function SeasonalSnow({ edges = false }: { edges?: boolean }) {
  const { theme, effects_enabled } = useContext(CampaignContext);
  if (theme !== 'noel' || !effects_enabled) return null;

  return (
    <div className="seasonal-snow" data-edges={edges} aria-hidden="true">
      {Array.from({ length: edges ? 12 : 34 }, (_, index) => {
        const duration = 12 + (index * 7) % 15;
        const gutter = 2 + (index * 7) % 12;
        const x = edges ? (index % 2 === 0 ? gutter : 100 - gutter) : (index * 37 + 4) % 100;
        return (
          <i key={index} style={{
            '--x': `${x}%`,
            '--size': `${index % 6 === 0 ? 9 : 2 + (index % 4)}px`,
            '--duration': `${duration}s`,
            '--delay': `-${(index * 53 % 100) * duration / 100}s`,
            '--drift': `${(index * 31 % 72) - 36}px`,
          } as CSSProperties} />
        );
      })}
    </div>
  );
}
