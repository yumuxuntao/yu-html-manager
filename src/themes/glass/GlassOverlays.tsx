import React, { useEffect } from 'react';
import type { AppController } from '../../core/types';

interface NoticePillProps {
  controller: AppController;
}

export const NoticePill: React.FC<NoticePillProps> = ({ controller }) => {
  const { state, actions } = controller;
  const notice = state.lastNotice;

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => actions.dismissNotice(), 2600);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  if (!notice) return null;

  const dotColor =
    notice.tone === 'success'
      ? 'var(--sg-emerald)'
      : notice.tone === 'error'
        ? 'var(--sg-danger)'
        : 'currentColor';

  return (
    <div
      className="sg-pop-enter fixed inset-x-4 z-50 mx-auto flex max-w-sm justify-center"
      style={{ top: 'calc(12px + var(--hv-safe-top))' }}
    >
      <button
        type="button"
        onClick={actions.dismissNotice}
        className="sg-toast inline-flex items-center gap-2 rounded-[10px] px-3 py-1.5 text-xs font-medium"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dotColor }} />
        <span className="truncate">{notice.text}</span>
      </button>
    </div>
  );
};
