import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { AppController } from '../../core/types';

interface PaperAutoToastProps {
  controller: AppController;
  hasBottomBar?: boolean;
}

export const PaperAutoToast: React.FC<PaperAutoToastProps> = ({
  controller,
  hasBottomBar = false,
}) => {
  const { state, actions } = controller;
  const notice = state.lastNotice;

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => actions.dismissNotice(), 3200);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  if (!notice) return null;

  const bottomClass = state.activeDocId
    ? 'bottom-[74px] md:bottom-5'
    : hasBottomBar
      ? 'bottom-[80px] md:bottom-5'
      : 'bottom-5';

  return (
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
        className="zp-btn-press flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
