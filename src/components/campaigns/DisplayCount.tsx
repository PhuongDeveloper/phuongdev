'use client';

import { createContext, useContext } from 'react';
import type { DisplayMultipliers, DisplayStat } from '@/lib/display-stats';

export const defaultMultipliers: DisplayMultipliers = { blog: 1, service: 1, product: 1 };
export const DisplayMultipliersContext = createContext(defaultMultipliers);

export default function DisplayCount({ type, value, label }: { type: DisplayStat; value?: number | null; label?: string }) {
  const multiplier = useContext(DisplayMultipliersContext)[type];
  const description = label ?? (type === 'product' ? 'lượt bán' : 'lượt xem');
  return <span>{Math.round(Number(value ?? 0) * multiplier).toLocaleString('vi-VN')} {description}{type !== 'product' && multiplier !== 1 && ' quy đổi'}</span>;
}
