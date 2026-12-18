export const displayStatKeys = {
  blog: 'display_multiplier_blog',
  service: 'display_multiplier_service',
  product: 'display_multiplier_product',
} as const;

export type DisplayStat = keyof typeof displayStatKeys;
export type DisplayMultipliers = Record<DisplayStat, number>;
export const displayStatTypes = Object.keys(displayStatKeys) as DisplayStat[];

export function parseDisplayMultiplier(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const input = String(value).trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null;
  const parsed = Number(input);
  return parsed >= 1 && parsed <= 100 ? parsed : null;
}

export function readDisplayMultipliers(rows: { key: string; value: string }[]): DisplayMultipliers {
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return {
    blog: parseDisplayMultiplier(values.get(displayStatKeys.blog)) ?? 1,
    service: parseDisplayMultiplier(values.get(displayStatKeys.service)) ?? 1,
    product: parseDisplayMultiplier(values.get(displayStatKeys.product)) ?? 1,
  };
}
