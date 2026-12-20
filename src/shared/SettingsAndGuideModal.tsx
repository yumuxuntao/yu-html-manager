import React from 'react';
import { Check, Database, Moon, Shield, Sun, X } from 'lucide-react';
import type { AppController, ThemeScheme } from '../core/types';

interface SettingsAndGuideModalProps {
  controller: AppController;
}

const SCHEMES: Array<{ id: ThemeScheme; title: string; desc: string }> = [
  { id: 'zen', title: '极简列表（默认）', desc: '安静克制的分栏与列表视图，专注内容本身' },
  { id: 'glass', title: '卡片画廊', desc: '双列封面卡片流，适合直观浏览图表与页面' },
  { id: 'bento', title: '工作台看板', desc: '模块化首屏布局，快速直达常用分类与最近文档' },
];

export const SettingsAndGuideModal: React.FC<SettingsAndGuideModalProps> = ({ controller }) => {
  const { state, actions } = controller;

  if (!state.guideModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={() => actions.setGuideModalOpen(false)}
    >
      <div
        className="max-h-[86dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border shadow-xl sm:rounded-2xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex h-14 items-center justify-between border-b px-5"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <h3 className="text-[17px] font-semibold">设置</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setGuideModalOpen(false)}
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70 hover:opacity-100"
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
            <div
              className="overflow-hidden rounded-2xl border"
              style={{ borderColor: 'var(--hv-border)', background: 'var(--hv-bg)' }}
            >
              {SCHEMES.map((item, idx) => {
                const active = state.settings.scheme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void actions.setScheme(item.id)}
                    className={`flex min-h-[58px] w-full items-center justify-between px-4 py-3 text-left ${
                      idx > 0 ? 'border-t' : ''
                    }`}
                    style={{ borderColor: 'var(--hv-border)' }}
                  >
                    <div>
                      <div className="text-[15px] font-medium">{item.title}</div>
                      <div className="mt-0.5 text-[13px]" style={{ color: 'var(--hv-text-muted)' }}>
                        {item.desc}
                      </div>
                    </div>
                    {active && <Check className="h-5 w-5 shrink-0" />}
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
              <button
                type="button"
                onClick={() =>
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light')
                }
                className="flex min-h-[52px] w-full items-center justify-between px-4 py-3 text-[15px]"
              >
                <span className="flex items-center gap-2.5">
                  {state.settings.colorMode === 'light' ? (
                    <Moon className="h-[18px] w-[18px] opacity-65" />
                  ) : (
                    <Sun className="h-[18px] w-[18px] opacity-65" />
                  )}
                  外观模式
                </span>
                <span className="text-[14px]" style={{ color: 'var(--hv-text-muted)' }}>
                  {state.settings.colorMode === 'light' ? '浅色' : '深色'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void actions.setSecurityMode(
                    state.settings.securityMode === 'compatible' ? 'strict-offline' : 'compatible'
                  )
                }
                className="flex min-h-[52px] w-full items-center justify-between border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex items-center gap-2.5">
                  <Shield className="h-[18px] w-[18px] opacity-65" />
                  页面沙箱策略
                </span>
                <span className="text-[14px]" style={{ color: 'var(--hv-text-muted)' }}>
                  {state.settings.securityMode === 'compatible' ? '标准兼容' : '严格离线'}
                </span>
              </button>

              <div
                className="flex min-h-[52px] items-center justify-between border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span>微信 / QQ 未知类型兼容打开</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.settings.fallbackAliasEnabled}
                  onClick={() =>
                    void actions.setFallbackAliasEnabled(!state.settings.fallbackAliasEnabled)
                  }
                  className="relative h-7 w-12 shrink-0 rounded-full transition-colors"
                  style={{
                    background: state.settings.fallbackAliasEnabled
                      ? 'var(--hv-live, #10b981)'
                      : 'var(--hv-border)',
                  }}
                >
                  <span
                    className="absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-sm transition-transform"
                    style={{
                      left: '2px',
                      transform: state.settings.fallbackAliasEnabled
                        ? 'translateX(20px)'
                        : 'translateX(0)',
                    }}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  actions.setGuideModalOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="flex min-h-[52px] w-full items-center justify-between border-t px-4 py-3 text-[15px]"
                style={{ borderColor: 'var(--hv-border)' }}
              >
                <span className="flex items-center gap-2.5">
                  <Database className="h-[18px] w-[18px] opacity-65" />
                  导出与恢复备份
                </span>
                <span className="text-[14px]" style={{ color: 'var(--hv-text-muted)' }}>
                  JSON
                </span>
              </button>
            </div>
          </section>

          <section
            className="rounded-2xl border px-4 py-3.5 text-[13.5px] leading-relaxed"
            style={{ background: 'var(--hv-surface-2)', borderColor: 'var(--hv-border)', color: 'var(--hv-text-muted)' }}
          >
            在 Gemini、浏览器或其他应用中查看 HTML 时，点「分享」选 <b>Yu's HTML</b> 即可直接导入分享链接或文件；也支持复制链接或 HTML 代码后回到本应用一键粘贴导入。
          </section>
        </div>
      </div>
    </div>
  );
};
