'use client';

import Image from 'next/image';
import { Bell, ChevronLeft, ChevronRight, ChevronUp, Pause, Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { announcementLabels } from '@/lib/campaigns/config';
import type { AnnouncementSlide } from '@/lib/campaigns/config';

const dismissalKey = 'phuongdev:announcements:until';
const quietFor = 30 * 60 * 1000;

function recentlyDismissed() {
  try { return Number(window.localStorage.getItem(dismissalKey)) > Date.now(); }
  catch { return false; }
}

export default function AnnouncementBoard({ slides }: { slides: AnnouncementSlide[] }) {
  const [view, setView] = useState<'open' | 'closing' | 'ticker'>(() => recentlyDismissed() ? 'ticker' : 'open');
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const ticker = useRef<HTMLButtonElement>(null);
  const flight = useRef<Animation | null>(null);
  const shouldFocusTicker = useRef(false);
  const activeIndex = index % slides.length;
  const slide = slides[activeIndex];

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (view === 'open' && !node.open) {
      node.showModal();
      heading.current?.focus({ preventScroll: true });
    }
    if (view === 'ticker') {
      if (node.open) node.close();
      if (shouldFocusTicker.current) ticker.current?.focus({ preventScroll: true });
      shouldFocusTicker.current = false;
    }
  }, [view]);

  useEffect(() => () => flight.current?.cancel(), []);

  useEffect(() => {
    if (view !== 'open' || !playing || slides.length < 2) return;
    const timer = window.setInterval(() => {
      const focus = document.activeElement;
      if (!document.hidden && (focus === heading.current || !panel.current?.contains(focus))) {
        setIndex((value) => value + 1);
      }
    }, 7500);
    return () => window.clearInterval(timer);
  }, [playing, slides.length, view]);

  function shift(direction: number) {
    setPlaying(false);
    setIndex((value) => (value + direction + slides.length) % slides.length);
  }

  function dismiss() {
    if (view !== 'open') return;
    try { window.localStorage.setItem(dismissalKey, String(Date.now() + quietFor)); }
    catch { /* The ticker still works for the current visit. */ }
    shouldFocusTicker.current = true;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !panel.current?.animate || !ticker.current) {
      setView('ticker');
      return;
    }

    const from = panel.current.getBoundingClientRect();
    const to = ticker.current.getBoundingClientRect();
    const x = to.x + to.width / 2 - (from.x + from.width / 2);
    const y = to.y + to.height / 2 - (from.y + from.height / 2);
    setView('closing');
    flight.current = panel.current.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${x * 0.35}px, ${y * 0.57}px) scale(.76, .55)`, opacity: 0.96, offset: 0.55 },
      { transform: `translate(${x}px, ${y}px) scale(.38, .08)`, opacity: 0 },
    ], { duration: 480, easing: 'cubic-bezier(.3,.05,.25,1)', fill: 'forwards' });
    void flight.current.finished.then(() => {
      setView('ticker');
    }).catch(() => {});
  }

  function reopen() {
    flight.current?.cancel();
    flight.current = null;
    setView('open');
  }

  return (
    <>
      <div className="campaign-ticker" data-visible={view === 'ticker'}>
        <button ref={ticker} type="button" onClick={reopen} tabIndex={view === 'ticker' ? 0 : -1}
          aria-label="Mở bảng tin">
          <span className="campaign-ticker__label"><Bell size={14} /> Bảng tin</span>
          <span className="campaign-ticker__window" aria-hidden="true">
            <span className="campaign-ticker__track">
              {[0, 1].map((copy) => (
                <span className="campaign-ticker__group" key={copy}>
                  {slides.map((item) => <span key={item.id}>{item.title}</span>)}
                </span>
              ))}
            </span>
          </span>
          <ChevronUp size={17} className="shrink-0" />
        </button>
      </div>
      <dialog ref={dialog} className="campaign-dialog" data-closing={view === 'closing'}
        aria-labelledby="campaign-title" onCancel={(event) => { event.preventDefault(); dismiss(); }}>
        <div className="campaign-panel" ref={panel}>
          <div className="campaign-panel__header">
            <div className="flex items-center gap-2"><Bell size={16} aria-hidden="true" /> Bảng tin PhuongDev</div>
            <button className="campaign-icon-button" aria-label="Thu nhỏ bảng tin trong 30 phút" type="button" onClick={dismiss}><X size={20} /></button>
          </div>
          <div className="campaign-panel__scroll">
            <div key={slide.id} className="campaign-slide">
              <div data-seasonal-cover="" data-seasonal-ornament="bells" className="campaign-panel__banner">
                <Image src={slide.banner_url} alt="" fill sizes="(max-width: 660px) 94vw, 640px" unoptimized />
              </div>
              <div className="campaign-panel__copy">
                <p className="campaign-panel__kind">{announcementLabels[slide.kind]}</p>
                <h2 ref={heading} tabIndex={-1} id="campaign-title">{slide.title}</h2>
                <p className="campaign-panel__body">{slide.body}</p>
              </div>
            </div>
          </div>
          {slides.length > 1 && (
            <div className="campaign-panel__controls">
              <span aria-live={playing ? 'off' : 'polite'}>{activeIndex + 1} / {slides.length}</span>
              <div className="flex gap-1.5">
                <button type="button" className="campaign-icon-button" onClick={() => shift(-1)} aria-label="Tin trước"><ChevronLeft size={18} /></button>
                <button type="button" className="campaign-icon-button" onClick={() => setPlaying(!playing)}
                  aria-label={playing ? 'Tạm dừng trình chiếu' : 'Tiếp tục trình chiếu'}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
                <button type="button" className="campaign-icon-button" onClick={() => shift(1)} aria-label="Tin tiếp theo"><ChevronRight size={18} /></button>
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
