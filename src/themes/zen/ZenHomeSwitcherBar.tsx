import React from 'react';
import { ArrowLeftRight, Folder, List } from 'lucide-react';
import type { HomePrimaryView } from '../../core/types';

interface ZenHomeSwitcherBarProps {
  primaryView: HomePrimaryView;
  activeView: HomePrimaryView;
  docsCount: number;
  foldersCount: number;
  onSelectView: (view: HomePrimaryView) => void;
  onSwapOrder: () => void;
}

export const ZenHomeSwitcherBar: React.FC<ZenHomeSwitcherBarProps> = ({
  primaryView,
  activeView,
  docsCount,
  foldersCount,
  onSelectView,
  onSwapOrder,
}) => {
  const orderedViews: HomePrimaryView[] =
    primaryView === 'docs' ? ['docs', 'folders'] : ['folders', 'docs'];

  return (
    <div className="flex items-center gap-2 px-4 pb-2.5" data-no-swipe="true">
      <div
        role="tablist"
        aria-label="主页视图切换"
        className="flex min-w-0 flex-1 items-center rounded-xl p-1"
        style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
      >
        {orderedViews.map((view) => {
          const isDocs = view === 'docs';
          const active = activeView === view;
          const Icon = isDocs ? List : Folder;
          const label = isDocs ? '全部 HTML' : '文件夹';
          const count = isDocs ? docsCount : foldersCount;

          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectView(view)}
              className="flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[9px] px-2 text-[14px] font-medium transition-all active:opacity-80"
              style={
                active
                  ? {
                      backgroundColor: 'var(--zp-surface-elevated)',
                      color: 'var(--zp-ink-primary)',
                      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.06)',
                    }
                  : {
                      color: 'var(--zp-ink-secondary)',
                    }
              }
            >
              <Icon className="h-[16px] w-[16px] shrink-0" />
              <span className="truncate">{label}</span>
              <span
                className="shrink-0 text-[12px] tabular-nums"
                style={{ color: active ? 'var(--zp-ink-secondary)' : 'var(--zp-ink-tertiary)' }}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        aria-label="交换全部 HTML 与文件夹位置"
        title="交换首页第一栏位置"
        onClick={onSwapOrder}
        className="zp-ghost flex h-[46px] shrink-0 items-center justify-center gap-1 rounded-xl border px-3 text-[13px] font-medium active:scale-[0.97]"
        style={{
          backgroundColor: 'var(--zp-surface)',
          borderColor: 'var(--zp-border-strong)',
          color: 'var(--zp-ink-primary)',
        }}
      >
        <ArrowLeftRight className="h-[16px] w-[16px] shrink-0" />
        <span>换位</span>
      </button>
    </div>
  );
};
