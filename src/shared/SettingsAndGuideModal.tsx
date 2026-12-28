import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  HelpCircle,
  Monitor,
  Moon,
  Shield,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppController,
  ColorMode,
  DocRenderMode,
  SecurityMode,
  ThemeScheme,
  ViewportMode,
} from '../core/types';

interface SettingsAndGuideModalProps {
  controller: AppController;
}

const SCHEMES: Array<{ id: ThemeScheme; title: string; desc: string }> = [
  { id: 'zen', title: '极简列表（默认）', desc: '安静克制的分栏与列表视图，专注内容本身' },
  { id: 'glass', title: '卡片画廊', desc: '双列封面卡片流，适合直观浏览图表与页面' },
  { id: 'bento', title: '工作台看板', desc: '模块化首屏布局，快速直达常用分类与最近文档' },
];

const COLOR_OPTIONS: Array<{ id: ColorMode; label: string; Icon: typeof Sun }> = [
  { id: 'light', label: '浅色', Icon: Sun },
  { id: 'dark', label: '深色', Icon: Moon },
];

const VIEWPORT_OPTIONS: Array<{ id: ViewportMode; label: string; Icon: typeof Smartphone }> = [
  { id: 'mobile', label: '手机', Icon: Smartphone },
  { id: 'desktop', label: '桌面', Icon: Monitor },
];

const SECURITY_OPTIONS: Array<{ id: SecurityMode; label: string }> = [
  { id: 'compatible', label: '标准兼容' },
  { id: 'strict-offline', label: '严格离线' },
];

const DOC_RENDER_MODE_OPTIONS: Array<{ id: DocRenderMode; label: string }> = [
  { id: 'native', label: '原版' },
  { id: 'mobile', label: '大字' },
];

const SchemeThumbnail: React.FC<{ id: ThemeScheme; active: boolean }> = ({ id, active }) => {
  const barColor = active ? 'var(--hv-jade)' : 'var(--hv-text-muted)';
  const baseOpacity = active ? 0.52 : 0.28;
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-11 shrink-0 flex-col justify-center gap-1 rounded-lg border p-1.5 transition-colors duration-200"
      style={{
        background: 'var(--hv-surface-2)',
        borderColor: active ? 'var(--hv-jade-soft)' : 'var(--hv-border)',
      }}
    >
      {id === 'zen' && (
        <>
          <span className="h-1 w-full rounded-full" style={{ background: barColor, opacity: baseOpacity }} />
          <span className="h-1 w-4/5 rounded-full" style={{ background: barColor, opacity: baseOpacity * 0.72 }} />
          <span className="h-1 w-3/5 rounded-full" style={{ background: barColor, opacity: baseOpacity * 0.55 }} />
        </>
      )}
      {id === 'glass' && (
        <span className="grid h-full grid-cols-2 gap-1">
          <span className="rounded-[3px]" style={{ background: barColor, opacity: baseOpacity }} />
          <span className="rounded-[3px]" style={{ background: barColor, opacity: baseOpacity * 0.65 }} />
        </span>
      )}
      {id === 'bento' && (
        <span className="grid h-full grid-cols-3 grid-rows-2 gap-1">
          <span className="col-span-2 rounded-[2.5px]" style={{ background: barColor, opacity: baseOpacity }} />
          <span className="rounded-[2.5px]" style={{ background: barColor, opacity: baseOpacity * 0.6 }} />
          <span className="rounded-[2.5px]" style={{ background: barColor, opacity: baseOpacity * 0.55 }} />
          <span className="col-span-2 rounded-[2.5px]" style={{ background: barColor, opacity: baseOpacity * 0.78 }} />
        </span>
      )}
    </span>
  );
};

interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  Icon?: typeof Sun;
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
}: {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.id === value)
  );
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`hv-seg-track ${className}`}
      style={
        {
          gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
          '--hv-seg-count': options.length,
          '--hv-seg-index': activeIndex,
        } as React.CSSProperties
      }
    >
      <span aria-hidden="true" className="hv-seg-pill" />
      {options.map((opt) => {
        const active = opt.id === value;
        const Icon = opt.Icon;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-active={active}
            onClick={() => {
              if (!active) onChange(opt.id);
            }}
            className="hv-seg-btn min-h-[34px] whitespace-nowrap px-2.5 text-[13px] font-medium"
          >
            {Icon && (
              <Icon
                key={`${opt.id}-${active ? 'on' : 'off'}`}
                className={`hv-seg-icon h-3.5 w-3.5 shrink-0 ${active ? 'hv-icon-settle' : ''}`}
              />
            )}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const SettingsAndGuideModal: React.FC<SettingsAndGuideModalProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [guideOpen, setGuideOpen] = useState(false);

  if (!state.guideModalOpen) return null;

  const isLight = state.settings.colorMode === 'light';
  const isMobileViewport = state.settings.defaultViewport === 'mobile';

  return (
    <div
      className="hv-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={() => actions.setGuideModalOpen(false)}
    >
      <div
        className="hv-modal-panel max-h-[86dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border shadow-xl sm:rounded-2xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-9 rounded-full opacity-20" style={{ background: 'var(--hv-text)' }} />
        </div>

        <div
          className="flex h-14 items-center justify-between border-b px-5"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <h3 className="text-[17px] font-semibold">设置</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setGuideModalOpen(false)}
            className="hv-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70 hover:opacity-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Layout switcher */}
          <section>
            <div className="mb-2 text-[13px] font-medium" style={{ color: 'var(--hv-text-muted)' }}>
              界面布局
            </div>
            <div className="space-y-2">
              {SCHEMES.map((item) => {
                const active = state.settings.scheme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    data-active={active}
                    onClick={() => void actions.setScheme(item.id)}
                    className="hv-scheme-card flex min-h-[64px] w-full items-center gap-3 px-3.5 py-3 text-left"
                  >
                    <SchemeThumbnail id={item.id} active={active} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-medium">{item.title}</div>
                      <div className="mt-0.5 text-[12.5px] leading-snug" style={{ color: 'var(--hv-text-muted)' }}>
                        {item.desc}
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-200"
                      style={
                        active
                          ? {
                              background: 'var(--hv-jade)',
                              borderColor: 'var(--hv-jade)',
                              color: 'var(--hv-jade-fg)',
                            }
                          : {
                              borderColor: 'var(--hv-border-strong)',
                              background: 'transparent',
                            }
                      }
                    >
                      {active && (
                        <svg
                          key={`${item.id}-check`}
                          className="hv-check-circle h-3.5 w-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path className="hv-check-draw" pathLength="100" d="M5 12.5l4.2 4.2L19 7" />
                        </svg>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Preferences list */}
          <section>
            <div className="mb-2 text-[13px] font-medium" style={{ color: 'var(--hv-text-muted)' }}>
              偏好与安全
            </div>
            <div
              className="overflow-hidden rounded-2xl border"
              style={{ borderColor: 'var(--hv-border)', background: 'var(--hv-bg)' }}
            >
              {/* Color mode */}
              <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2.5 text-[15px]">
                <span className="flex shrink-0 items-center gap-2.5">
                  {isLight ? (
                    <Sun key="mode-sun" className="hv-icon-settle h-[18px] w-[18px] opacity-65" />
                  ) : (
                    <Moon key="mode-moon" className="hv-icon-settle h-[18px] w-[18px] opacity-65" />
                  )}
                  外观模式
                </span>
                <SegmentedControl
                  ariaLabel="外观模式"
                  value={state.settings.colorMode}
                  options={COLOR_OPTIONS}
                  onChange={(mode) => void actions.setColorMode(mode)}
                  className="w-[144px] shrink-0"
                />
              </div>

              {/* Default viewport */}
              <div
                className="flex min-h-[56px] items-center justify-between gap-3 border-t px-4 py-2.5 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex shrink-0 items-center gap-2.5">
                  {isMobileViewport ? (
                    <Smartphone key="vp-mobile" className="hv-icon-settle h-[18px] w-[18px] opacity-65" />
                  ) : (
                    <Monitor key="vp-desktop" className="hv-icon-settle h-[18px] w-[18px] opacity-65" />
                  )}
                  默认视图
                </span>
                <SegmentedControl
                  ariaLabel="默认视图"
                  value={state.settings.defaultViewport}
                  options={VIEWPORT_OPTIONS}
                  onChange={(vp) => void actions.setDefaultViewport(vp)}
                  className="w-[144px] shrink-0"
                />
              </div>

              {/* Word document render mode */}
              <div
                className="flex min-h-[56px] items-center justify-between gap-3 border-t px-4 py-2.5 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex shrink-0 items-center gap-2.5">
                  <FileText className="h-[18px] w-[18px] opacity-65" />
                  Word 排版
                </span>
                <SegmentedControl
                  ariaLabel="Word 排版"
                  value={state.settings.docRenderMode === 'mobile' ? 'mobile' : 'native'}
                  options={DOC_RENDER_MODE_OPTIONS}
                  onChange={(m) => void actions.setDocRenderMode(m)}
                  className="w-[144px] shrink-0"
                />
              </div>

              {/* Sandbox security mode */}
              <div
                className="flex min-h-[56px] flex-col gap-2.5 border-t px-4 py-3 text-[15px] sm:flex-row sm:items-center sm:justify-between"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex shrink-0 items-center gap-2.5">
                  <Shield className="h-[18px] w-[18px] opacity-65" />
                  页面沙箱策略
                </span>
                <SegmentedControl
                  ariaLabel="页面沙箱策略"
                  value={state.settings.securityMode}
                  options={SECURITY_OPTIONS}
                  onChange={(mode) => void actions.setSecurityMode(mode)}
                  className="w-full sm:w-[172px] sm:shrink-0"
                />
              </div>

              {/* Hide reader floating tool button toggle */}
              <div
                className="flex min-h-[56px] items-center justify-between gap-3 border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <div className="min-w-0">
                  <div>隐藏阅读悬浮按钮</div>
                  <div className="mt-0.5 text-[12px]" style={{ color: 'var(--hv-text-muted)' }}>
                    阅读文档时隐藏右下角工具球，可在右上角「⋯」恢复
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="隐藏阅读悬浮按钮"
                  aria-checked={Boolean(state.settings.hideReaderFloatingTool)}
                  onClick={() =>
                    void actions.setHideReaderFloatingTool(!state.settings.hideReaderFloatingTool)
                  }
                  className="hv-switch shrink-0"
                >
                  <span aria-hidden="true" className="hv-switch-thumb" />
                </button>
              </div>

              {/* Fallback system open-with alias toggle */}
              <div
                className="flex min-h-[56px] items-center justify-between gap-3 border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <div className="min-w-0">
                  <div>兜底分享入口</div>
                  <div className="mt-0.5 text-[12px]" style={{ color: 'var(--hv-text-muted)' }}>
                    在系统「打开方式」中保留兼容入口
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="兜底分享入口"
                  aria-checked={state.settings.fallbackAliasEnabled}
                  onClick={() =>
                    void actions.setFallbackAliasEnabled(!state.settings.fallbackAliasEnabled)
                  }
                  className="hv-switch shrink-0"
                >
                  <span aria-hidden="true" className="hv-switch-thumb" />
                </button>
              </div>

              {/* Backup entry */}
              <button
                type="button"
                onClick={() => {
                  actions.setGuideModalOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="hv-btn-press flex min-h-[52px] w-full items-center justify-between border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex items-center gap-2.5">
                  <Database className="h-[18px] w-[18px] opacity-65" />
                  导出与恢复备份
                </span>
                <span className="flex items-center gap-1 text-[13.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                  <span>JSON</span>
                  <ChevronRight className="h-4 w-4 opacity-60" />
                </span>
              </button>
            </div>
          </section>

          {/* Collapsible usage guide */}
          <section
            className="overflow-hidden rounded-2xl border"
            style={{ background: 'var(--hv-surface-2)', borderColor: 'var(--hv-border)' }}
          >
            <button
              type="button"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((v) => !v)}
              className="hv-btn-press flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-left text-[14px] font-medium"
              style={{ color: 'var(--hv-text)' }}
            >
              <span className="flex items-center gap-2">
                <HelpCircle className="h-[16px] w-[16px] opacity-65" />
                使用指南
              </span>
              <ChevronDown
                data-open={guideOpen}
                className="hv-chevron h-4 w-4 opacity-60"
              />
            </button>
            <div className="hv-accordion" data-open={guideOpen} aria-hidden={!guideOpen}>
              <div className="hv-accordion-inner">
                <div
                  className="border-t px-4 py-3.5 text-[13.5px] leading-relaxed"
                  style={{ borderColor: 'var(--hv-border)', color: 'var(--hv-text-muted)' }}
                >
                  在 Gemini、浏览器或其他应用中查看 HTML 时，点「分享」选 <b>Yu's HTML</b> 即可直接导入分享链接或文件；也支持复制链接或 HTML 代码后回到本应用一键粘贴导入。
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
