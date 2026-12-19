import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { AppController } from '../../core/types';
import { LEVEL_LABELS } from './helpers';

interface PaperAutoToastProps {
  controller: AppController;
  onRequestChangeCategory: (docId: string, currentCategoryId: string) => void;
  pausedByExternalModal?: boolean;
  hasBottomSearchBar?: boolean;
}

const AUTO_DISMISS_MS = 4000;

export const PaperAutoToast: React.FC<PaperAutoToastProps> = ({
  controller,
  onRequestChangeCategory,
  pausedByExternalModal = false,
  hasBottomSearchBar = false,
}) => {
  const { state, actions } = controller;
  const evt = state.lastAutoSaveEvent;
  const notice = state.lastNotice;

  const [paused, setPaused] = useState(false);
  const remainingRef = useRef<number>(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number>(Date.now());
  const timerRef = useRef<number | null>(null);
  const eventIdRef = useRef<string | null>(null);

  const effectivePaused = paused || pausedByExternalModal;

  useEffect(() => {
    if (!evt) {
      eventIdRef.current = null;
      return;
    }
    if (eventIdRef.current !== evt.eventId) {
      eventIdRef.current = evt.eventId;
      remainingRef.current = AUTO_DISMISS_MS;
      setPaused(false);
    }

    if (effectivePaused) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
        remainingRef.current = Math.max(200, remainingRef.current - (Date.now() - startedAtRef.current));
      }
      return;
    }

    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      actions.dismissAutoSaveEvent();
    }, remainingRef.current);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [evt, effectivePaused, actions]);

  // Also auto-dismiss lightweight system notices after 3.2s
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => actions.dismissNotice(), 3200);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  const bottomOffset = state.activeDocId
    ? 'calc(68px + var(--hv-safe-bottom))'
    : hasBottomSearchBar
      ? 'calc(120px + var(--hv-safe-bottom))'
      : 'calc(70px + var(--hv-safe-bottom))';

  return (
    <>
      {evt && (
        <div
          key={evt.eventId}
          className="fixed inset-x-4 z-[60] mx-auto max-w-md overflow-hidden rounded-[12px] border zp-float zp-anim-toast"
          style={{
            bottom: bottomOffset,
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor: 'var(--zp-border-strong)',
          }}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onTouchStart={() => setPaused(true)}
          onTouchEnd={() => setPaused(false)}
        >
          <div className="flex items-center">
            <div className="w-[3px] self-stretch shrink-0" style={{ backgroundColor: 'var(--zp-moss)' }} />
            <div className="min-w-0 flex-1 py-2.5 pl-3 pr-1">
              <div className="truncate text-[13px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                {evt.isVersionUpdate
                  ? `已更新至 v${evt.version} · 归入「${evt.categoryName}」`
                  : `已归入「${evt.categoryName}」· ${evt.appName}`}
              </div>
              <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                {LEVEL_LABELS[evt.bindingLevel]}命中 · {evt.bindingLabel}
              </div>
            </div>
            <div className="flex shrink-0 items-center pr-1.5">
              <button
                type="button"
                onClick={() => {
                  setPaused(true);
                  onRequestChangeCategory(evt.docId, evt.categoryId);
                }}
                className="min-h-[44px] px-2.5 text-[12.5px] font-medium"
                style={{ color: 'var(--zp-accent)' }}
              >
                更改
              </button>
              <button
                type="button"
                onClick={() => void actions.undoLastAutoSave()}
                className="min-h-[44px] px-2.5 text-[12.5px] font-medium"
                style={{ color: 'var(--zp-seal)' }}
              >
                撤销
              </button>
            </div>
          </div>
          <div className="h-[2px] w-full" style={{ backgroundColor: 'var(--zp-moss-soft)' }}>
            <div
              className="h-full w-full zp-toast-bar"
              data-paused={effectivePaused ? 'true' : 'false'}
              style={{ backgroundColor: 'var(--zp-moss)' }}
            />
          </div>
        </div>
      )}

      {notice && !evt && (
        <div
          key={notice.id}
          className="fixed inset-x-4 z-[59] mx-auto flex max-w-md items-center gap-2 rounded-[10px] border px-3 py-2 zp-float zp-anim-toast"
          style={{
            bottom: bottomOffset,
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor:
              notice.tone === 'error'
                ? 'var(--zp-seal)'
                : notice.tone === 'success'
                  ? 'var(--zp-moss)'
                  : 'var(--zp-border-strong)',
            color:
              notice.tone === 'error'
                ? 'var(--zp-seal)'
                : notice.tone === 'success'
                  ? 'var(--zp-moss)'
                  : 'var(--zp-ink-primary)',
          }}
        >
          <span className="min-w-0 flex-1 text-[12.5px] font-medium">{notice.text}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => actions.dismissNotice()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-70"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
};
