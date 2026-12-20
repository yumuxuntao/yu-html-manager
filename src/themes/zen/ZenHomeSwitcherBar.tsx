import React from 'react';
import { ArrowLeftRight, Folder, List } from 'lucide-react';
import type { HomePrimaryView } from '../../core/types';

export interface SwitcherPillAnim {
  dir: 'to-right' | 'to-left';
  nonce: number;
}

interface ZenHomeSwitcherBarProps {
  primaryView: HomePrimaryView;
  activeView: HomePrimaryView;
  docsCount: number;
  foldersCount: number;
  onSelectView: (view: HomePrimaryView) => void;
  onSwapOrder: () => void;
  pillAnim?: SwitcherPillAnim | null;
  swapSpinNonce?: number;
}

export const ZenHomeSwitcherBar: React.FC<ZenHomeSwitcherBarProps> = ({
  primaryView,
  activeView,
  docsCount,
  foldersCount,
  onSelectView,
  onSwapOrder,
  pillAnim = null,
  swapSpinNonce = 0,
}) => {
  const orderedViews: HomePrimaryView[] =
    primaryView === 'docs' ? ['docs', 'folders'] : ['folders', 'docs'];
  const activeIdx = orderedViews[0] === activeView ? 0 : 1;

  const pillAnimClass = pillAnim
    ? pillAnim.dir === 'to-right'
      ? pillAnim.nonce % 2 === 0
        ? 'zp-pill-slide-right'
        : 'zp-pill-slide-right-alt'
      : pillAnim.nonce % 2 === 0
        ? 'zp-pill-slide-left'
        : 'zp-pill-slide-left-alt'
    : '';

  const swapSpinClass =
    swapSpinNonce > 0
      ? swapSpinNonce % 2 === 0
        ? 'zp-swap-icon-spin'
        : 'zp-swap-icon-spin-alt'
      : '';

  return (
    <div className="flex items-center gap-2 px-4 pb-2.5" data-no-swipe="true">
      <div
        role="tablist"
        aria-label="主页视图切换"
        className="relative flex min-w-0 flex-1 items-center rounded-xl p-1"
        style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
      >
        {/* Sliding active pill indicator — keyframe-driven so it animates even across tab remounts */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-[9px] ${pillAnimClass}`}
          style={{
            backgroundColor: 'var(--zp-surface-elevated)',
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.06)',
            transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
          }}
        />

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
              className="relative z-10 flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[9px] px-2 text-[14px] font-medium transition-colors active:opacity-80"
              style={{
                color: active ? 'var(--zp-ink-primary)' : 'var(--zp-ink-secondary)',
              }}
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
        <ArrowLeftRight className={`h-[16px] w-[16px] shrink-0 ${swapSpinClass}`} />
        <span>换位</span>
      </button>
    </div>
  );
};
