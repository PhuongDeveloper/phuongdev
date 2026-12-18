'use client';

import { useEffect, useRef, useState } from 'react';
import { TicketPercent } from 'lucide-react';
import { voucherCode } from '@/lib/vouchers/config';
import type { VoucherOffer, VoucherQuote, VoucherTarget } from '@/lib/vouchers/config';

export function voucherTargetKey(target: VoucherTarget | null) {
  return JSON.stringify(target);
}

export type VoucherSelection = { targetKey: string; quote: VoucherQuote } | null;
const money = (amount: number) => Number(amount).toLocaleString('vi-VN') + 'đ';

export default function VoucherPicker({ target, subtotal, disabled, applied, onApply, onBusy }: {
  target: VoucherTarget;
  subtotal: number;
  disabled: boolean;
  applied: VoucherQuote | null;
  onApply: (selection: VoucherSelection) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [offers, setOffers] = useState<VoucherOffer[]>([]);
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [lastTarget, setLastTarget] = useState('');
  const lastRequest = useRef(0);
  const targetKey = voucherTargetKey(target);

  useEffect(() => {
    const signal = new AbortController();
    fetch('/api/vouchers', { signal: signal.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => { if (!signal.signal.aborted && result) setOffers(result.vouchers); })
      .catch(() => {});
    return () => signal.abort();
  }, []);

  async function apply(value: string) {
    const request = ++lastRequest.current;
    setPending(true);
    setLastTarget(targetKey);
    onBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/vouchers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, code: value }),
      });
      const result = await response.json();
      if (request !== lastRequest.current) return;
      if (response.status === 401) document.getElementById('navbar-login-btn')?.click();
      if (!response.ok) throw new Error(result.error || 'Không thể áp dụng voucher.');
      onApply({ targetKey, quote: result });
    } catch (error) {
      if (request === lastRequest.current) setFeedback(error instanceof Error ? error.message : 'Không thể áp dụng voucher.');
    } finally {
      if (request === lastRequest.current) {
        setPending(false);
        onBusy(false);
      }
    }
  }

  return (
    <section className="space-y-2.5 rounded-xl border border-rose-100 bg-rose-50/50 p-3" aria-label="Voucher">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><TicketPercent size={16} className="text-rose-600" /> Voucher</h3>
      {offers.length > 0 && <div className="max-h-40 space-y-1.5 overflow-y-auto">
        {offers.map((offer) => (
          <label key={offer.code} className="flex items-start gap-2 rounded-lg border border-rose-100 bg-white px-2.5 py-2 text-xs">
            <input type="checkbox" checked={applied?.code === offer.code} className="mt-0.5 accent-rose-600"
              disabled={disabled || pending || subtotal < offer.minimum_amount}
              onChange={(event) => { if (event.target.checked) void apply(offer.code); else onApply(null); }} />
            <span>
              <b>{offer.title} · {offer.discount_type === 'percent' ? offer.discount_value + '%' : money(offer.discount_value)}</b>
              <span className="mt-0.5 block text-slate-600">
                {offer.minimum_amount > 0 ? 'Đơn từ ' + money(offer.minimum_amount) : 'Mọi giá trị đơn'}
                {offer.first_order_only && ' · Đơn đầu tiên'}
              </span>
            </span>
          </label>
        ))}
      </div>}
      <div className="flex gap-2">
        <input aria-label="Mã voucher" placeholder="Nhập mã voucher" maxLength={32} value={code}
          disabled={disabled || pending} onChange={(event) => setCode(voucherCode(event.target.value))}
          className="min-w-0 flex-1 rounded-lg border border-rose-200 bg-white px-2.5 py-2 text-xs font-semibold focus:outline-rose-500" />
        <button type="button" disabled={disabled || pending || !code}
          onClick={() => void apply(code)} className="rounded-lg bg-rose-700 px-3 text-xs font-bold text-white disabled:opacity-50">
          {pending ? 'Đang kiểm tra…' : 'Áp dụng'}
        </button>
      </div>
      {applied && <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-emerald-800">{applied.code} · Giảm {money(applied.discount)}</span>
        <button type="button" className="font-semibold text-slate-600 underline" disabled={disabled || pending}
          onClick={() => { onApply(null); setFeedback(''); }}>Bỏ áp dụng</button>
      </div>}
      {feedback && lastTarget === targetKey && <p role="alert" className="text-xs text-rose-800">{feedback}</p>}
    </section>
  );
}
