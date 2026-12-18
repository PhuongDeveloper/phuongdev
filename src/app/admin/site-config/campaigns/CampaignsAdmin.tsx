'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Bell, Check, Pencil, Plus, Trash2 } from 'lucide-react';

import ImageUpload from '@/components/ui/ImageUpload';
import { announcementLabels, assetUrl, themes } from '@/lib/campaigns/config';
import type { AnnouncementFields, AnnouncementRecord, CampaignSettings, ThemeId } from '@/lib/campaigns/config';

const endpoint = '/api/admin/site-campaigns';
const blank: AnnouncementFields = {
  kind: 'announcement', title: '', body: '', banner_url: '', is_published: false,
  starts_at: null, ends_at: null, priority: 0,
};
const field = 'mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-100';
const primary = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50';
const secondary = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';

async function saveRequest(method: string, data: object) {
  const response = await fetch(endpoint, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Không thể lưu thay đổi.');
  return result;
}

function formatDate(value: string | null) {
  if (!value) return '';
  return new Date(Date.parse(value) + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function dateInput(value: string) {
  return value ? new Date(value + '+07:00').toISOString() : null;
}

function statusFor(item: AnnouncementRecord) {
  const now = Date.now();
  if (!item.is_published) return 'Bản nháp';
  if (item.starts_at && Date.parse(item.starts_at) > now) return 'Đã lên lịch';
  if (item.ends_at && Date.parse(item.ends_at) <= now) return 'Đã kết thúc';
  return 'Đang hiển thị';
}

type Notice = { text: string; error?: boolean } | null;

function Feedback({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return <p role={notice.error ? 'alert' : 'status'} className={`rounded-xl px-3 py-2 text-sm ${notice.error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{notice.text}</p>;
}

export default function CampaignsAdmin({ initialSettings, initialAnnouncements }: {
  initialSettings: CampaignSettings;
  initialAnnouncements: AnnouncementRecord[];
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [themeBusy, setThemeBusy] = useState(false);
  const [themeNotice, setThemeNotice] = useState<Notice>(null);
  const [items, setItems] = useState(initialAnnouncements);
  const [draft, setDraft] = useState<AnnouncementFields & { id?: string }>(blank);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  function update<K extends keyof AnnouncementFields>(name: K, value: AnnouncementFields[K]) {
    setDraft((current) => ({ ...current, [name]: value }));
  }

  async function saveTheme(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setThemeBusy(true);
    setThemeNotice(null);
    try {
      await saveRequest('PATCH', settings);
      setThemeNotice({ text: 'Đã lưu giao diện.' });
    } catch (error) {
      setThemeNotice({ error: true, text: error instanceof Error ? error.message : 'Không thể lưu giao diện.' });
    } finally {
      setThemeBusy(false);
    }
  }

  async function saveAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const result = await saveRequest('POST', draft);
      const saved: AnnouncementRecord = result.announcement;
      setDraft(saved);
      setItems((current) => [saved, ...current.filter((item) => item.id !== saved.id)]
        .sort((a, b) => b.priority - a.priority || Date.parse(b.created_at) - Date.parse(a.created_at)));
      setNotice({ text: 'Đã lưu bảng tin.' });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'Không thể lưu bảng tin.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setNotice(null);
    try {
      await saveRequest('DELETE', { id });
      setItems((current) => current.filter((item) => item.id !== id));
      if (draft.id === id) setDraft(blank);
      setDeleteId(null);
      setNotice({ text: 'Đã xóa mục khỏi bảng tin.' });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'Không thể xóa mục này.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={saveTheme} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <fieldset disabled={themeBusy} className="space-y-4">
          <legend className="text-xl font-black text-slate-900">Chủ đề trang trí</legend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {(Object.keys(themes) as ThemeId[]).map((id) => {
              const choice = themes[id];
              return (
                <label key={id} className="relative block cursor-pointer">
                  <input name="theme" type="radio" value={id} checked={settings.theme === id}
                    onChange={() => { setSettings({ ...settings, theme: id }); setThemeNotice(null); }} className="peer sr-only" />
                  <div className="flex h-full min-h-36 flex-col overflow-hidden rounded-xl border border-slate-200 peer-checked:border-rose-500 peer-focus-visible:ring-2 peer-focus-visible:ring-rose-500">
                    <div className="relative flex min-h-20 items-center justify-between overflow-hidden px-3"
                      style={{ backgroundColor: choice.backdrop, color: choice.color }}>
                      <span className="max-w-32 text-base font-black leading-tight">{choice.label}</span>
                      {choice.art && <Image src={assetUrl(choice.art)} alt="" width={52} height={52} unoptimized className="h-12 w-12 shrink-0 rounded-lg bg-white/90 object-contain p-1" />}
                    </div>
                    <span className="px-3 py-2.5 text-xs leading-5 text-slate-600">{choice.summary}</span>
                  </div>
                  {settings.theme === id && <span className="absolute bottom-2 right-2 rounded-full bg-rose-100 p-1 text-rose-800"><Check size={13} /></span>}
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-slate-700">
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-rose-600"
              checked={settings.effects_enabled} onChange={(event) => setSettings({ ...settings, effects_enabled: event.target.checked })} /> Bật GIF và hiệu ứng rơi</label>
          </div>
          <Feedback notice={themeNotice} />
          <button type="submit" className={primary}>{themeBusy ? 'Đang lưu…' : 'Lưu giao diện'}</button>
        </fieldset>
      </form>
      <section className="grid items-start gap-5 xl:grid-cols-[.85fr_1.15fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-xl font-black"><Bell size={19} className="text-rose-600" /> Bảng tin</h3>
            <button className={secondary} type="button" disabled={busy} onClick={() => { setDraft(blank); setNotice(null); }}>
              <Plus size={16} /> Tạo mới
            </button>
          </div>
          {!items.length && <p className="mt-5 text-sm text-slate-600">Chưa có sự kiện hoặc thông báo.</p>}
          <ul className="mt-3 divide-y divide-slate-100">
            {items.map((item) => (
              <li key={item.id} className="py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold text-slate-900">{item.title}</p>
                    <p className="mt-1 text-xs text-slate-600">{announcementLabels[item.kind]} · {statusFor(item)}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button className={secondary} type="button" disabled={busy} aria-label={`Sửa ${item.title}`}
                      onClick={() => { setDraft(item); setNotice(null); setDeleteId(null); }}><Pencil size={15} /></button>
                    <button className={secondary} type="button" disabled={busy} aria-label={`Xóa ${item.title}`}
                      onClick={() => setDeleteId(item.id)}><Trash2 size={15} /></button>
                  </div>
                </div>
                {deleteId === item.id && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 p-2 text-sm">
                    <span className="mr-auto pl-1 text-rose-900">Xóa mục này?</span>
                    <button type="button" className={secondary} disabled={busy} onClick={() => setDeleteId(null)}>Hủy</button>
                    <button type="button" className={primary} disabled={busy} onClick={() => remove(item.id)}>Xóa</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
        <form onSubmit={saveAnnouncement} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <fieldset disabled={busy} className="space-y-3.5">
            <legend className="text-xl font-black text-slate-900">{draft.id ? 'Sửa nội dung' : 'Thêm vào bảng tin'}</legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <label className="text-sm font-semibold text-slate-700">Loại nội dung
                <select className={field} value={draft.kind} onChange={(e) => update('kind', e.target.value === 'event' ? 'event' : 'announcement')}>
                  <option value="announcement">Thông báo</option><option value="event">Sự kiện</option>
                </select>
              </label>
              <label className="text-sm font-semibold text-slate-700">Độ ưu tiên
                <input type="number" min={0} max={100} step={1} className={field} required value={draft.priority}
                  onChange={(e) => update('priority', Number(e.target.value))} />
              </label>
            </div>
            <label className="block text-sm font-semibold text-slate-700">Tiêu đề
              <input className={field} maxLength={100} required value={draft.title} onChange={(e) => update('title', e.target.value)} />
            </label>
            <label className="block text-sm font-semibold text-slate-700">Nội dung
              <textarea className={field} rows={4} maxLength={1500} required value={draft.body} onChange={(e) => update('body', e.target.value)} />
            </label>
            <ImageUpload key={draft.id ?? 'new'} value={draft.banner_url} onChange={(url) => update('banner_url', url || '')} label="Ảnh banner" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold text-slate-700">Bắt đầu
                <input type="datetime-local" className={field} value={formatDate(draft.starts_at)} onChange={(e) => update('starts_at', dateInput(e.target.value))} />
              </label>
              <label className="text-sm font-semibold text-slate-700">Kết thúc
                <input type="datetime-local" className={field} value={formatDate(draft.ends_at)} onChange={(e) => update('ends_at', dateInput(e.target.value))} />
              </label>
            </div>
            <p className="text-xs text-slate-600">Giờ Việt Nam. Để trống nếu không cần giới hạn thời gian. Số ưu tiên cao hiện trước.</p>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <input type="checkbox" className="accent-rose-600" checked={draft.is_published} onChange={(e) => update('is_published', e.target.checked)} /> Hiển thị trên website
            </label>
            <Feedback notice={notice} />
            <button className={primary} type="submit" disabled={!draft.banner_url}>{busy ? 'Đang lưu…' : 'Lưu nội dung'}</button>
          </fieldset>
        </form>
      </section>
    </>
  );
}
