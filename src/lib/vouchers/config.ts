export const voucherCodePattern = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

export function voucherCode(value: unknown) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export type VoucherOffer = {
  code: string;
  title: string;
  discount_type: 'percent' | 'fixed';
  discount_value: number;
  minimum_amount: number;
  first_order_only: boolean;
};

export type VoucherRecord = VoucherOffer & {
  id: string;
  visibility: 'public' | 'hidden';
  is_active: boolean;
};

export type VoucherQuote = { code: string; subtotal: number; discount: number; total: number };
export type VoucherTarget =
  | { kind: 'product'; variant_id: string; quantity: number }
  | { kind: 'jar'; version_code: string; output_kind: 'single' | 'clone_bundle' }
  | { kind: 'access'; offer_id: string };
