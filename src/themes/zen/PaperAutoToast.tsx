import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { AppController } from '../../core/types';

interface PaperAutoToastProps {
  controller: AppController;
  onRequestChangeCategory: (docId: string, currentCategoryId: string) => void;
  pausedByExternalModal?: boolean;
}

const AUTO_DISMISS_MS = 4000;

export const PaperAutoToast: React.FC<PaperAutoToastProps> = ({
  controller,
  onRequestChangeCategory,
  pausedByExternalModal = false,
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

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => actions.dismissNotice(), 3200);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  const bottomClass = state.activeDocId
    ? 'bottom-[74px] md:bottom-5'
    : 'bottom-[76px] md:bottom-5';

  return (
    <>
      {evt && (
        <div
          key={evt.eventId}
          className={`fixed left-1/2 z-[60] max-w-[calc(100vw-28px)] -translate-x-1/2 overflow-hidden rounded-full zp-float zp-anim-toast ${bottomClass}`}
          style={{
            backgroundColor: 'var(--zp-toast-bg)',
            color: 'var(--zp-toast-fg)',
            marginBottom: 'var(--hv-safe-bottom)',
          }}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onTouchStart={() => setPaused(true)}
          onTouchEnd={() => setPaused(false)}
        >
          <div className="flex min-h-[44px] items-center gap-3 whitespace-nowrap px-4 py-2 text-[14px]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: 'var(--zp-emerald)' }}
            />
            <span className="max-w-[190px] truncate font-medium md:max-w-[260px]">
              {evt.isVersionUpdate
                ? `已更新 v${evt.version} 至「${evt.categoryName}」`
                : `已自动存入「${evt.categoryName}」`}
            </span>
            <span style={{ color: 'var(--zp-toast-muted)' }}>·</span>
            <button
              type="button"
              onClick={() => {
                setPaused(true);
                onRequestChangeCategory(evt.docId, evt.categoryId);
              }}
              className="font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--zp-toast-fg)' }}
            >
              更改
            </button>
            <span style={{ color: 'var(--zp-toast-muted)' }}>·</span>
            <button
              type="button"
              onClick={() => void actions.undoLastAutoSave()}
              className="font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--zp-toast-muted)' }}
            >
              撤销
            </button>
          </div>
          <div className="h-[2px] w-full bg-white/10">
            <div
              className="h-full w-full zp-toast-bar"
              data-paused={effectivePaused ? 'true' : 'false'}
              style={{ backgroundColor: 'var(--zp-emerald)', opacity: 0.75 }}
            />
          </div>
        </div>
      )}

      {notice && !evt && (
        <div
          key={notice.id}
          className={`fixed left-1/2 z-[59] flex min-h-[44px] max-w-[calc(100vw-28px)] -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-2 text-[14px] zp-float zp-anim-toast ${bottomClass}`}
          style={{
            backgroundColor: 'var(--zp-toast-bg)',
            color: 'var(--zp-toast-fg)',
            marginBottom: 'var(--hv-safe-bottom)',
          }}
        >
          <span className="truncate">{notice.text}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => actions.dismissNotice()}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full opacity-70 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </>
  );
};
