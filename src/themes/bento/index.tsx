import React, { useMemo, useState } from 'react';
import {
  Archive,
  FolderOpen,
  HelpCircle,
  LayoutGrid,
  Link2,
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
import { SwitchPill } from './components/AiBadge';
import { getActiveL3BindingMap } from './helpers';
import './tokens.css';

type BentoTab = 'dashboard' | 'index' | 'bindings' | 'more';

const SCHEME_OPTIONS: Array<{ id: ThemeScheme; label: string; desc: string }> = [
  { id: 'zen', label: '双栏列表', desc: '安静高效的阅读工作区' },
  { id: 'glass', label: '卡片画廊', desc: '双列封面浏览视图' },
  { id: 'bento', label: '工作台看板', desc: '常用开关与分类直达' },
];

export const BentoThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [tab, setTab] = useState<BentoTab>('dashboard');
  const [indexMode, setIndexMode] = useState<'categories' | 'channels'>('categories');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickBindDocId, setQuickBindDocId] = useState<string | null>(null);

  const hasActiveBinding = useMemo(
    () => getActiveL3BindingMap(state.bindings).size > 0,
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
      {/* Quiet 44px sticky top bar */}
      <header
        className="sticky top-0 z-30 shrink-0 border-b"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingTop: 'var(--hv-safe-top)',
        }}
      >
        <div className="mx-auto flex h-[44px] w-full max-w-2xl items-center justify-between gap-2 px-3.5">
          <span className="truncate text-[14.5px] font-semibold tracking-[-0.015em]">
            HTML Vault
          </span>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="搜索"
              onClick={() => setPaletteOpen(true)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Search className="h-[17px] w-[17px]" />
            </button>

            <button
              type="button"
              aria-label="导入"
              onClick={() => actions.setSimulatorOpen(true)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Plus className="h-[18px] w-[18px]" />
            </button>

            <button
              type="button"
              aria-label="外观与设置"
              onClick={() => actions.setGuideModalOpen(true)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Settings className="h-[16px] w-[16px]" />
            </button>
          </div>
        </div>
      </header>

      {/* Main content area */}
      <main
        className="mx-auto w-full max-w-2xl flex-1"
        style={{ paddingBottom: 'calc(56px + var(--hv-safe-bottom))' }}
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

              <div
                className="flex items-center justify-between border-t px-3.5 py-3"
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <div className="flex items-center gap-2.5">
                  <Archive className="h-4 w-4" style={{ color: 'var(--bento-text-muted)' }} />
                  <div>
                    <div className="text-[13px] font-medium">兼容微信/QQ 未知文件</div>
                    <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      在系统打开列表中接管通用二进制流
                    </div>
                  </div>
                </div>
                <SwitchPill
                  checked={state.settings.fallbackAliasEnabled}
                  onChange={() =>
                    void actions.setFallbackAliasEnabled(!state.settings.fallbackAliasEnabled)
                  }
                  label="切换微信兼容开关"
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
                  <div className="text-[13px] font-medium">导入或模拟外部打开</div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    导入本地 HTML、粘贴代码或测试多应用打开流程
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
                    导出或导入全部文件、分类与绑定规则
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
      </main>

      {/* Solid 4-slot bottom tab bar */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        <div className="mx-auto grid h-[50px] max-w-2xl grid-cols-4">
          {(
            [
              ['dashboard', '工作台', LayoutGrid],
              ['index', '文库', FolderOpen],
              ['bindings', '绑定', Link2],
              ['more', '设置', Settings],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="relative flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors"
                style={{
                  color: active ? 'var(--bento-text)' : 'var(--bento-text-muted)',
                }}
              >
                <span className="relative">
                  <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2 : 1.65} />
                  {id === 'bindings' && hasActiveBinding && (
                    <span
                      className="absolute -right-1 -top-0.5 h-[6px] w-[6px] rounded-full"
                      style={{
                        backgroundColor: 'var(--bento-live)',
                        boxShadow: '0 0 0 1.5px var(--bento-surface)',
                      }}
                    />
                  )}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Fullscreen Viewer */}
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
