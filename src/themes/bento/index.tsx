import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  HelpCircle,
  Layers,
  LayoutGrid,
  Monitor,
  Moon,
  Palette,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { SchemeViewProps, ThemeScheme } from '../../core/types';
import { BindingRulesView } from './BindingRulesView';
import { CommandPalette } from './CommandPalette';
import { DashboardView } from './DashboardView';
import {
  AutoSavedToast,
  IncomingClassifySheet,
  NoticeToast,
  QuickBindDocSheet,
} from './IncomingAndToast';
import { IndexDualView } from './IndexDualView';
import { SpeedViewer } from './SpeedViewer';
import { getActiveL3BindingMap } from './helpers';
import './tokens.css';

type BentoTab = 'dashboard' | 'index' | 'bindings' | 'more';

const SCHEME_OPTIONS: Array<{ id: ThemeScheme; label: string; desc: string }> = [
  { id: 'zen', label: '素笺 Zen', desc: '极简纸感阅读流' },
  { id: 'glass', label: '流光 Glass', desc: '柔光封面画廊' },
  { id: 'bento', label: '方格 Bento', desc: '高密看板控制台' },
];

export const BentoThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [tab, setTab] = useState<BentoTab>('dashboard');
  const [indexMode, setIndexMode] = useState<'categories' | 'channels'>('categories');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickBindDocId, setQuickBindDocId] = useState<string | null>(null);

  const activeL3Count = useMemo(
    () => getActiveL3BindingMap(state.bindings).size,
    [state.bindings]
  );

  const quickBindDoc = quickBindDocId
    ? state.documents.find((d) => d.id === quickBindDocId) ?? null
    : null;

  const viewerOpen = state.activeDocId !== null;

  const handleJumpToIndex = (
    mode: 'categories' | 'channels',
    filter?: { categoryId?: string | null; appId?: string | null }
  ) => {
    setIndexMode(mode);
    actions.setOnlyStarred(false);
    actions.setSelectedCategoryId(filter?.categoryId ?? null);
    actions.setSelectedAppId(filter?.appId ?? null);
    setTab('index');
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
      {/* Compact 44px sticky top bar */}
      <header
        className="sticky top-0 z-30 shrink-0 border-b"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingTop: 'var(--hv-safe-top)',
        }}
      >
        <div className="mx-auto flex h-[44px] w-full max-w-2xl items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="bento-mono flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] text-[12px] font-bold"
              style={{
                backgroundColor: 'var(--bento-text)',
                color: 'var(--bento-surface)',
              }}
            >
              V
            </span>
            <span className="truncate text-[14px] font-semibold tracking-[-0.01em]">
              HTML Vault
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('bindings')}
              aria-label={`当前活跃 AI 绑定 ${activeL3Count} 个`}
              className="bento-mono inline-flex h-[28px] items-center gap-1 rounded-[6px] border px-1.5 text-[10.5px] font-bold"
              style={
                activeL3Count > 0
                  ? {
                      backgroundColor: 'var(--bento-live-soft)',
                      borderColor: 'color-mix(in srgb, var(--bento-live) 40%, var(--bento-border))',
                      color: 'var(--bento-live)',
                    }
                  : {
                      backgroundColor: 'var(--bento-surface-2)',
                      borderColor: 'var(--bento-border)',
                      color: 'var(--bento-text-subtle)',
                    }
              }
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: activeL3Count > 0 ? 'var(--bento-live)' : 'var(--bento-text-subtle)',
                }}
              />
              {activeL3Count}
            </button>

            <button
              type="button"
              aria-label="全局搜索"
              onClick={() => setPaletteOpen(true)}
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
                color: 'var(--bento-text-muted)',
              }}
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              aria-label="导入或模拟接收 HTML"
              onClick={() => actions.setSimulatorOpen(true)}
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
              style={{
                backgroundColor: 'var(--bento-accent)',
                color: 'var(--bento-accent-fg)',
              }}
            >
              <Plus className="h-4 w-4" />
            </button>

            <button
              type="button"
              aria-label="外观与设置"
              onClick={() => actions.setGuideModalOpen(true)}
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
                color: 'var(--bento-text-muted)',
              }}
            >
              <Palette className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main content area */}
      <main
        className="mx-auto w-full max-w-2xl flex-1"
        style={{ paddingBottom: 'calc(54px + var(--hv-safe-bottom))' }}
      >
        {tab === 'dashboard' && (
          <DashboardView
            controller={controller}
            onJumpToIndex={handleJumpToIndex}
            onJumpToBindings={() => setTab('bindings')}
          />
        )}

        {tab === 'index' && (
          <IndexDualView
            controller={controller}
            mode={indexMode}
            onModeChange={setIndexMode}
          />
        )}

        {tab === 'bindings' && <BindingRulesView controller={controller} />}

        {tab === 'more' && (
          <div className="space-y-3 px-3 pb-4 pt-2.5">
            {/* Theme scheme switcher */}
            <section
              className="overflow-hidden rounded-[10px] border p-3"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold">
                <Palette className="h-3.5 w-3.5" style={{ color: 'var(--bento-accent)' }} />
                前端方案热切换（共享同一资料库）
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {SCHEME_OPTIONS.map((opt) => {
                  const active = state.settings.scheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void actions.setScheme(opt.id)}
                      className="rounded-[7px] border px-2 py-2 text-left"
                      style={{
                        backgroundColor: active ? 'var(--bento-accent-soft)' : 'var(--bento-surface-2)',
                        borderColor: active ? 'var(--bento-accent)' : 'var(--bento-border)',
                      }}
                    >
                      <div className="text-[11.5px] font-semibold">{opt.label}</div>
                      <div className="mt-0.5 text-[10px]" style={{ color: 'var(--bento-text-muted)' }}>
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Quick preferences grid */}
            <section className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light')
                }
                className="flex items-center gap-2 rounded-[10px] border p-3 text-left"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border)',
                }}
              >
                {state.settings.colorMode === 'light' ? (
                  <Moon className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-accent)' }} />
                ) : (
                  <Sun className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-warn)' }} />
                )}
                <div>
                  <div className="text-[12.5px] font-semibold">色彩模式</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    {state.settings.colorMode === 'light' ? '浅色 Swiss' : '深色 Graphite'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  void actions.setSecurityMode(
                    state.settings.securityMode === 'compatible' ? 'strict-offline' : 'compatible'
                  )
                }
                className="flex items-center gap-2 rounded-[10px] border p-3 text-left"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border)',
                }}
              >
                <Shield className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-live)' }} />
                <div>
                  <div className="text-[12.5px] font-semibold">渲染沙箱</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    {state.settings.securityMode === 'compatible' ? '兼容模式' : '严格离线'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  void actions.setDefaultViewport(
                    state.settings.defaultViewport === 'mobile' ? 'desktop' : 'mobile'
                  )
                }
                className="flex items-center gap-2 rounded-[10px] border p-3 text-left"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border)',
                }}
              >
                {state.settings.defaultViewport === 'mobile' ? (
                  <Smartphone className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                ) : (
                  <Monitor className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-accent)' }} />
                )}
                <div>
                  <div className="text-[12.5px] font-semibold">默认视口</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    {state.settings.defaultViewport === 'mobile' ? '移动适配' : '桌面 1280px'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  void actions.setFallbackAliasEnabled(!state.settings.fallbackAliasEnabled)
                }
                className="flex items-center gap-2 rounded-[10px] border p-3 text-left"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: state.settings.fallbackAliasEnabled
                    ? 'color-mix(in srgb, var(--bento-live) 45%, var(--bento-border))'
                    : 'var(--bento-border)',
                }}
              >
                <span
                  className="bento-mono inline-flex h-5 w-8 shrink-0 items-center justify-center rounded-[4px] border text-[9.5px] font-bold"
                  style={
                    state.settings.fallbackAliasEnabled
                      ? {
                          backgroundColor: 'var(--bento-live-soft)',
                          borderColor: 'color-mix(in srgb, var(--bento-live) 45%, transparent)',
                          color: 'var(--bento-live)',
                        }
                      : {
                          backgroundColor: 'var(--bento-surface-2)',
                          borderColor: 'var(--bento-border)',
                          color: 'var(--bento-text-subtle)',
                        }
                  }
                >
                  {state.settings.fallbackAliasEnabled ? 'ON' : 'OFF'}
                </span>
                <div>
                  <div className="text-[12.5px] font-semibold">微信兜底</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    未知流接管
                  </div>
                </div>
              </button>
            </section>

            {/* Tools list */}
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
                className="flex w-full items-center gap-2.5 px-3 py-3 text-left"
              >
                <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-accent)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold">导入 HTML / AI 分享模拟器</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    支持本地文件、粘贴源码、或实测 8 个 AI 应用分享场景
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => actions.setBackupModalOpen(true)}
                className="flex w-full items-center gap-2.5 border-t px-3 py-3 text-left"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <Archive className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold">JSON 备份与恢复</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    导出/导入全部 HTML 文档、分类及 AI 对话绑定规则
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => actions.setGuideModalOpen(true)}
                className="flex w-full items-center gap-2.5 border-t px-3 py-3 text-left"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <HelpCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold">手机端全应用接入指引</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    运行环境：{state.isNativeAndroid ? 'Android 原生桥接' : 'Web / PWA 预览'}
                  </div>
                </div>
              </button>
            </section>
          </div>
        )}
      </main>

      {/* Solid 4-slot bottom tab bar (crisp 1px top border, zero glass blur) */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        <div className="mx-auto grid h-[48px] max-w-2xl grid-cols-4">
          {(
            [
              ['dashboard', '看板', LayoutGrid],
              ['index', '索引', Layers],
              ['bindings', '绑定', ArrowLeftRight],
              ['more', '更多', SlidersHorizontal],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors"
                style={{
                  color: active ? 'var(--bento-accent)' : 'var(--bento-text-muted)',
                }}
              >
                <Icon className="h-[17px] w-[17px]" strokeWidth={active ? 2.1 : 1.75} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Fullscreen Speed HTML Viewer */}
      {viewerOpen && (
        <SpeedViewer
          controller={controller}
          onQuickBindFromDoc={(docId) => setQuickBindDocId(docId)}
        />
      )}

      {/* Overlays & Toasts */}
      <CommandPalette
        open={paletteOpen}
        controller={controller}
        onClose={() => setPaletteOpen(false)}
        onOpenCategory={(categoryId) => handleJumpToIndex('categories', { categoryId })}
        onOpenBindings={() => setTab('bindings')}
      />

      <IncomingClassifySheet controller={controller} />

      <QuickBindDocSheet
        controller={controller}
        doc={quickBindDoc}
        onClose={() => setQuickBindDocId(null)}
      />

      <AutoSavedToast controller={controller} viewerOpen={viewerOpen} />
      <NoticeToast controller={controller} viewerOpen={viewerOpen} />
    </div>
  );
};
