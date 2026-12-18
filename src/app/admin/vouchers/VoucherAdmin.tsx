'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff, Pencil, Plus, TicketPercent } from 'lucide-react';
import { voucherCode, voucherCodePattern } from '@/lib/vouchers/config';
import type { VoucherRecord } from '@/lib/vouchers/config';

type Draft = Omit<VoucherRecord, 'id'> & { id?: string };
const blank: Draft = {
  title: '', code: '', visibility: 'hidden', discount_type: 'percent', discount_value: 10,
  minimum_amount: 0, first_order_only: false, is_active: true,
};
const field = 'mt-1.5 block w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:outline-rose-500';
const money = (amount: number) => Number(amount).toLocaleString('vi-VN') + 'đ';

export default function VoucherAdmin({ initialVouchers }: { initialVouchers: VoucherRecord[] }) {
  const [items, setItems] = useState(initialVouchers);
  const [draft, setDraft] = useState<Draft>(blank);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/vouchers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không thể lưu voucher.');
      const voucher: VoucherRecord = result.voucher;
      setItems((current) => draft.id
        ? current.map((item) => item.id === voucher.id ? voucher : item)
        : [voucher, ...current]);
      setDraft(voucher);
      setNotice({ text: 'Đã lưu voucher.' });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Không thể lưu voucher.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_1fr]">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-lg font-extrabold"><TicketPercent size={20} className="text-rose-600" /> Danh sách mã</h3>
          <button type="button" disabled={busy} onClick={() => { setDraft(blank); setNotice(null); }}
            className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold hover:bg-slate-50"><Plus size={15} /> Tạo mới</button>
        </div>
        {items.length === 0 && <p className="mt-4 text-sm text-slate-600">Chưa có voucher.</p>}
        <ul className="mt-3 divide-y divide-slate-100">
          {items.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="break-all font-bold text-rose-700">{item.code}</code>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-600">{item.visibility === 'public' ? <Eye size={13} /> : <EyeOff size={13} />}{item.visibility === 'public' ? 'Công khai' : 'Ẩn'}</span>
                  {!item.is_active && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">Đã tắt</span>}
                </div>
                <p className="break-words text-sm font-bold">{item.title}</p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Giảm {item.discount_type === 'percent' ? item.discount_value + '%' : money(item.discount_value)}
                  {item.minimum_amount > 0 && ' · Đơn từ ' + money(item.minimum_amount)}
                  {item.first_order_only && ' · Đơn đầu tiên'}
                </p>
              </div>
              <button type="button" disabled={busy} aria-label={`Sửa ${item.code}`}
                onClick={() => { setDraft(item); setNotice(null); }}
                className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"><Pencil size={15} /></button>
            </li>
          ))}
        </ul>
      </section>
      <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <fieldset disabled={busy} className="space-y-4">
          <legend className="text-lg font-extrabold">{draft.id ? 'Chỉnh sửa voucher' : 'Voucher mới'}</legend>
          <label className="block text-sm font-bold text-slate-700">Tên hiển thị
            <input className={field} maxLength={100} required value={draft.title} onChange={(e) => update('title', e.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-bold text-slate-700">Mã voucher
              <input className={field} placeholder="CHAO-BAN" minLength={3} maxLength={32} required value={draft.code}
                onChange={(e) => update('code', voucherCode(e.target.value))} />
            </label>
            <label className="text-sm font-bold text-slate-700">Hiển thị
              <select className={field} value={draft.visibility} onChange={(e) => update('visibility', e.target.value === 'public' ? 'public' : 'hidden')}>
                <option value="hidden">Ẩn · nhập mã</option><option value="public">Công khai · bấm chọn</option>
              </select>
            </label>
            <label className="text-sm font-bold text-slate-700">Hình thức giảm
              <select className={field} value={draft.discount_type} onChange={(e) => update('discount_type', e.target.value === 'percent' ? 'percent' : 'fixed')}>
                <option value="percent">Phần trăm</option><option value="fixed">Số tiền</option>
              </select>
            </label>
            <label className="text-sm font-bold text-slate-700">Mức giảm {draft.discount_type === 'percent' ? '(%)' : '(đ)'}
              <input className={field} type="number" min={1} max={draft.discount_type === 'percent' ? 100 : 2_000_000_000} step={1} required
                value={draft.discount_value} onChange={(e) => update('discount_value', Number(e.target.value))} />
            </label>
          </div>
          <label className="block text-sm font-bold text-slate-700">Giá trị đơn tối thiểu (đ)
            <input className={field} type="number" min={0} step={1} required value={draft.minimum_amount}
              onChange={(e) => update('minimum_amount', Number(e.target.value))} />
          </label>
          <p className="text-xs text-slate-600">Để 0 để áp dụng cho mọi giá trị đơn hàng.</p>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="accent-rose-600" checked={draft.first_order_only}
              onChange={(e) => update('first_order_only', e.target.checked)} /> Chỉ áp dụng cho đơn đầu tiên
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="accent-rose-600" checked={draft.is_active}
              onChange={(e) => update('is_active', e.target.checked)} /> Kích hoạt voucher
          </label>
          {notice && <p role={notice.error ? 'alert' : 'status'} className={`rounded-lg p-2 text-sm ${notice.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>}
          <p className="text-xs text-slate-600">Mã từ 3 đến 32 ký tự, dùng chữ, số, dấu gạch ngang hoặc gạch dưới.</p>
          <button type="submit" disabled={!voucherCodePattern.test(draft.code)} className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">{busy ? 'Đang lưu…' : 'Lưu voucher'}</button>
        </fieldset>
      </form>
    </div>
  );
}
