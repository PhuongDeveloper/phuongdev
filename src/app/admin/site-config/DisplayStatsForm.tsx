'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { displayStatTypes, parseDisplayMultiplier } from '@/lib/display-stats';
import type { DisplayMultipliers } from '@/lib/display-stats';

const labels = { blog: 'Bài viết · lượt xem', service: 'Dịch vụ · lượt xem', product: 'Sản phẩm · lượt bán' };

export default function DisplayStatsForm({ initial }: { initial: DisplayMultipliers }) {
  const [values, setValues] = useState({ blog: String(initial.blog), service: String(initial.service), product: String(initial.product) });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/display-stats', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không thể lưu hệ số.');
      setNotice({ message: 'Đã lưu hệ số hiển thị.' });
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Không thể lưu hệ số.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div>
        <h3 className="text-lg font-black text-slate-900">Hệ số hiển thị</h3>
        <p className="mt-1 text-sm text-slate-600">Hệ số 1 hiển thị số thực. Số nhân với hệ số khác 1 sẽ có nhãn “quy đổi”.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {displayStatTypes.map((key) => {
          const factor = parseDisplayMultiplier(values[key]);
          return <label key={key} className="text-sm font-semibold text-slate-800">{labels[key]}
            <input type="text" inputMode="decimal" value={values[key]} disabled={busy} required maxLength={6}
              className="mt-1.5 block w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-rose-500"
              onChange={(e) => { setValues({ ...values, [key]: e.target.value }); setNotice(null); }} />
            {factor !== null && <span className="mt-1 block text-xs font-normal text-slate-600">10 lượt → {Math.round(10 * factor).toLocaleString('vi-VN')} lượt</span>}
          </label>;
        })}
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-sm text-rose-800' : 'text-sm text-emerald-800'}>{notice.message}</p>}
      <button type="submit" disabled={busy || displayStatTypes.some((key) => parseDisplayMultiplier(values[key]) === null)}
        className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">{busy ? 'Đang lưu…' : 'Lưu hệ số'}</button>
    </form>
  );
}
