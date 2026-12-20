import React, { useEffect } from 'react';
import { AlertCircle, Info, X } from 'lucide-react';
import type { AppController } from '../../core/types';

interface NoticeToastProps {
  controller: AppController;
  viewerOpen: boolean;
}

export const NoticeToast: React.FC<NoticeToastProps> = ({ controller, viewerOpen }) => {
  const { state, actions } = controller;
  const notice = state.lastNotice;

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => actions.dismissNotice(), 2800);
    return () => clearTimeout(t);
  }, [notice?.id, actions]);

  if (!notice) return null;

  const Icon = notice.tone === 'error' || notice.tone === 'warning' ? AlertCircle : Info;

  return (
    <div
      className="bento-fade-in fixed inset-x-4 z-50 mx-auto flex max-w-md items-center gap-2 rounded-[9px] border px-3 py-2 shadow-md"
      style={{
        bottom: viewerOpen
          ? 'calc(44px + var(--hv-safe-bottom))'
          : 'calc(60px + var(--hv-safe-bottom))',
        backgroundColor: 'var(--bento-surface)',
        borderColor: 'var(--bento-border)',
        color: 'var(--bento-text)',
      }}
    >
      <Icon
        className="h-3.5 w-3.5 shrink-0"
        style={{
          color:
            notice.tone === 'error'
              ? 'var(--bento-danger)'
              : notice.tone === 'success'
                ? 'var(--bento-live)'
                : 'var(--bento-text-muted)',
        }}
      />
      <span className="min-w-0 flex-1 truncate text-[12px]">{notice.text}</span>
      <button
        type="button"
        aria-label="关闭通知"
        onClick={actions.dismissNotice}
        style={{ color: 'var(--bento-text-subtle)' }}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
