import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  FolderOpen,
  HelpCircle,
  LayoutGrid,
  Monitor,
  Moon,
  Palette,
  Play,
  Plus,
  Search,
  Settings,
  Shield,
  Smartphone,
  Sun,
} from 'lucide-react';
import type { SchemeViewProps, ThemeScheme } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { CommandPalette } from './CommandPalette';
import { DashboardView } from './DashboardView';
import { NoticeToast } from './IncomingAndToast';
import { IndexDualView } from './IndexDualView';
import { SpeedViewer } from './SpeedViewer';
import { SwitchPill } from './components/AiBadge';
import './tokens.css';

type BentoTab = 'dashboard' | 'index' | 'more';

const SCHEME_OPTIONS: Array<{ id: ThemeScheme; label: string; desc: string }> = [
  { id: 'zen', label: '双栏列表', desc: '安静高效的阅读工作区' },
  { id: 'glass', label: '卡片画廊', desc: '双列封面浏览视图' },
  { id: 'bento', label: '工作台看板', desc: '常用分类与最近文档直达' },
];

const BENTO_TAB_ORDER: BentoTab[] = ['dashboard', 'index', 'more'];

export const BentoThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [tab, setTab] = useState<BentoTab>('dashboard');
  const [indexMode, setIndexMode] = useState<'categories' | 'channels'>('categories');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pageAnim, setPageAnim] = useState<{ dir: 'from-right' | 'from-left'; nonce: number } | null>(null);
  const pageAnimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const viewerOpen = state.activeDocId !== null;

  useEffect(() => {
    return () => {
      if (pageAnimTimerRef.current) clearTimeout(pageAnimTimerRef.current);
    };
  }, []);

  const switchTab = (next: BentoTab) => {
    if (next === tab) return;
    const fromIdx = BENTO_TAB_ORDER.indexOf(tab);
    const toIdx = BENTO_TAB_ORDER.indexOf(next);
    const dir = toIdx > fromIdx ? 'from-right' : 'from-left';
    setPageAnim((prev) => ({ dir, nonce: (prev?.nonce ?? 0) + 1 }));
    if (pageAnimTimerRef.current) clearTimeout(pageAnimTimerRef.current);
    pageAnimTimerRef.current = setTimeout(() => {
      setPageAnim(null);
      pageAnimTimerRef.current = null;
    }, 260);
    setTab(next);
  };

  useBackHandler(
    !viewerOpen && tab !== 'dashboard',
    () => switchTab('dashboard'),
    BACK_PRIORITY.TAB
  );
  useBackHandler(paletteOpen, () => setPaletteOpen(false), BACK_PRIORITY.MODAL);

  const handleJumpToIndex = (
    mode: 'categories' | 'channels',
    filter?: { categoryId?: string | null; appId?: string | null }
  ) => {
    setIndexMode(mode);
    actions.setOnlyStarred(false);
    actions.setSelectedCategoryId(filter?.categoryId ?? null);
    actions.setSelectedAppId(filter?.appId ?? null);
    switchTab('index');
  };

  return (
    <div
      data-scheme="bento"
      data-color-mode={state.settings.colorMode}
      className="flex min-h-[100dvh] flex-col"
      style={{
        backgroundColor: 'var(--bento-bg)',
        color: 'var(--bento-text)',
      }}
    >
      {/* Quiet 44px sticky top bar */}
      <header
        className="sticky top-0 z-30 shrink-0 border-b"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingTop: 'var(--hv-safe-top)',
        }}
      >
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between gap-2 px-4">
          <span className="truncate text-[19px] font-bold tracking-[-0.015em]">
            Yu's HTML
          </span>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="搜索"
              onClick={() => setPaletteOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-xl"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Search className="h-5 w-5" />
            </button>

            <button
              type="button"
              aria-label="导入"
              onClick={() => actions.setSimulatorOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-xl"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Plus className="h-[22px] w-[22px]" />
            </button>

            <button
              type="button"
              aria-label="外观与设置"
              onClick={() => actions.setGuideModalOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-xl"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main content area */}
      <main
        className="bento-page-stage mx-auto w-full max-w-2xl flex-1"
        style={{ paddingBottom: 'calc(56px + var(--hv-safe-bottom))' }}
      >
        <div
          className={
            pageAnim
              ? pageAnim.dir === 'from-right'
                ? pageAnim.nonce % 2 === 0
                  ? 'bento-page-from-right'
                  : 'bento-page-from-right-alt'
                : pageAnim.nonce % 2 === 0
                  ? 'bento-page-from-left'
                  : 'bento-page-from-left-alt'
              : ''
          }
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) {
              setPageAnim(null);
              if (pageAnimTimerRef.current) {
                clearTimeout(pageAnimTimerRef.current);
                pageAnimTimerRef.current = null;
              }
            }
          }}
        >
        {tab === 'dashboard' && (
          <DashboardView
            controller={controller}
            onJumpToIndex={handleJumpToIndex}
          />
        )}

        {tab === 'index' && (
          <IndexDualView
            controller={controller}
            mode={indexMode}
            onModeChange={setIndexMode}
          />
        )}

        {tab === 'more' && (
          <div className="space-y-3.5 px-3.5 pb-5 pt-3">
            {/* Appearance switcher */}
            <section
              className="rounded-[10px] border p-3.5"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              <div className="mb-2.5 flex items-center gap-1.5 text-[12.5px] font-medium">
                <Palette className="h-3.5 w-3.5" style={{ color: 'var(--bento-text-muted)' }} />
                界面布局
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {SCHEME_OPTIONS.map((opt) => {
                  const active = state.settings.scheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void actions.setScheme(opt.id)}
                      className="rounded-[7px] border px-2.5 py-2 text-left"
                      style={{
                        backgroundColor: active ? 'var(--bento-accent-soft)' : 'transparent',
                        borderColor: active ? 'var(--bento-accent)' : 'var(--bento-border)',
                      }}
                    >
                      <div className="text-[12px] font-medium">{opt.label}</div>
                      <div className="mt-0.5 text-[10px]" style={{ color: 'var(--bento-text-muted)' }}>
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Preferences */}
            <section
              className="overflow-hidden rounded-[10px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              <div className="flex items-center justify-between px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  {state.settings.colorMode === 'light' ? (
                    <Moon className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  ) : (
                    <Sun className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  )}
                  <span className="text-[13px] font-medium">深色模式</span>
                </div>
                <SwitchPill
                  checked={state.settings.colorMode === 'dark'}
                  onChange={() =>
                    void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light')
                  }
                  label="切换深色模式"
                />
              </div>

              <div
                className="flex items-center justify-between border-t px-3.5 py-3"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <div className="flex items-center gap-2.5">
                  <Shield className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  <div>
                    <div className="text-[13px] font-medium">严格离线沙箱</div>
                    <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      阻止页面加载外部网络资源
                    </div>
                  </div>
                </div>
                <SwitchPill
                  checked={state.settings.securityMode === 'strict-offline'}
                  onChange={() =>
                    void actions.setSecurityMode(
                      state.settings.securityMode === 'compatible' ? 'strict-offline' : 'compatible'
                    )
                  }
                  label="切换严格离线沙箱"
                />
              </div>

              <div
                className="flex items-center justify-between border-t px-3.5 py-3"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <div className="flex items-center gap-2.5">
                  {state.settings.defaultViewport === 'mobile' ? (
                    <Smartphone className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  ) : (
                    <Monitor className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  )}
                  <div>
                    <div className="text-[13px] font-medium">默认桌面宽度预览</div>
                    <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      适合宽表格与网页报表
                    </div>
                  </div>
                </div>
                <SwitchPill
                  checked={state.settings.defaultViewport === 'desktop'}
                  onChange={() =>
                    void actions.setDefaultViewport(
                      state.settings.defaultViewport === 'mobile' ? 'desktop' : 'mobile'
                    )
                  }
                  label="切换默认桌面宽度"
                />
              </div>
            </section>

            {/* Tools */}
            <section
              className="overflow-hidden rounded-[10px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left"
              >
                <Play className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[14.5px] font-medium">导入 HTML</div>
                  <div className="text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
                    链接导入、剪贴板粘贴或选择本地文件
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => actions.setBackupModalOpen(true)}
                className="flex w-full items-center gap-2.5 border-t px-3.5 py-3 text-left"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <Archive className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">备份与恢复</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    导出或导入全部文件与分类
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => actions.setGuideModalOpen(true)}
                className="flex w-full items-center gap-2.5 border-t px-3.5 py-3 text-left"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <HelpCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">手机端使用说明</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    {state.isNativeAndroid ? 'Android 应用模式' : '浏览器预览模式'}
                  </div>
                </div>
              </button>
            </section>
          </div>
        )}
        </div>
      </main>

      {/* Solid 3-slot bottom tab bar */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        <div className="mx-auto grid h-16 max-w-2xl grid-cols-3">
          {(
            [
              ['dashboard', '工作台', LayoutGrid],
              ['index', '文库', FolderOpen],
              ['more', '设置', Settings],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => switchTab(id)}
                className="relative flex flex-col items-center justify-center gap-1 text-[12px] font-medium transition-colors"
                style={{
                  color: active ? 'var(--bento-text)' : 'var(--bento-text-muted)',
                }}
              >
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2 : 1.65} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Fullscreen Viewer */}
      {viewerOpen && <SpeedViewer controller={controller} />}

      {/* Overlays & Toasts */}
      <CommandPalette
        open={paletteOpen}
        controller={controller}
        onClose={() => setPaletteOpen(false)}
        onOpenCategory={(categoryId) => handleJumpToIndex('categories', { categoryId })}
      />

      <NoticeToast controller={controller} viewerOpen={viewerOpen} />
    </div>
  );
};
