import React from 'react';
import { Moon, Palette, Shield, Smartphone, Sun, X } from 'lucide-react';
import type { AppController, ThemeScheme } from '../core/types';

interface SettingsAndGuideModalProps {
  controller: AppController;
}

const SCHEMES: Array<{ id: ThemeScheme; title: string; desc: string }> = [
  { id: 'zen', title: '素笺 Zen Paper', desc: '温润纸感极简文档流，护眼耐看' },
  { id: 'glass', title: '流光 Spatial Glass', desc: '柔光悬浮玻璃 + 语义封面视觉画廊' },
  { id: 'bento', title: '方格 Bento Studio', desc: 'Swiss 模块看板，首屏直控 AI 通道' },
];

export const SettingsAndGuideModal: React.FC<SettingsAndGuideModalProps> = ({ controller }) => {
  const { state, actions } = controller;

  if (!state.guideModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={() => actions.setGuideModalOpen(false)}
    >
      <div
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'calc(1.25rem + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4" style={{ color: 'var(--hv-accent)' }} />
            <h3 className="text-sm font-semibold">外观切换 · 安全与手机接入</h3>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setGuideModalOpen(false)}
            className="rounded-full p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <section>
            <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--hv-text-muted)' }}>
              三套前端界面热切换（数据无损共享）
            </div>
            <div className="space-y-2">
              {SCHEMES.map((item) => {
                const active = state.settings.scheme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void actions.setScheme(item.id)}
                    className="flex w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left"
                    style={{
                      background: active ? 'var(--hv-surface-2)' : 'var(--hv-bg)',
                      borderColor: active ? 'var(--hv-accent)' : 'var(--hv-border)',
                    }}
                  >
                    <div>
                      <div className="text-xs font-semibold">{item.title}</div>
                      <div className="text-[11px]" style={{ color: 'var(--hv-text-muted)' }}>
                        {item.desc}
                      </div>
                    </div>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={
                        active
                          ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                          : { color: 'var(--hv-text-muted)' }
                      }
                    >
                      {active ? '使用中' : '切换'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light')
              }
              className="flex items-center justify-center gap-2 rounded-2xl border py-2.5 text-xs font-medium"
              style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
            >
              {state.settings.colorMode === 'light' ? (
                <>
                  <Moon className="h-3.5 w-3.5" /> 切换深色模式
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5" /> 切换浅色模式
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                void actions.setSecurityMode(
                  state.settings.securityMode === 'compatible' ? 'strict-offline' : 'compatible'
                )
              }
              className="flex items-center justify-center gap-2 rounded-2xl border py-2.5 text-xs font-medium"
              style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
            >
              <Shield className="h-3.5 w-3.5" />
              {state.settings.securityMode === 'compatible' ? '沙箱：兼容模式' : '沙箱：严格离线'}
            </button>
          </section>

          <section
            className="rounded-2xl border p-3.5"
            style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Smartphone className="h-3.5 w-3.5" style={{ color: 'var(--hv-accent)' }} />
                全手机 App「其他应用打开」兼容说明
              </div>
            </div>
            <ol className="space-y-1.5 pl-4 text-[11px] leading-relaxed list-decimal" style={{ color: 'var(--hv-text-muted)' }}>
              <li>在 DeepSeek、ChatGPT、Claude、Gemini、豆包、Kimi、微信、浏览器中打开 HTML 时，点右上角「用其他应用打开」或「分享」选择 <b>HTML Vault</b>。</li>
              <li>首次打开会自动永久落盘并弹出轻归类窗；勾选「绑定此对话」后，下次从同一 AI 对话打开将<b>跳过选类自动归入该分类</b>。</li>
              <li>若微信/QQ 将文件标记为通用二进制导致列表未出现本应用，请开启下方兜底接管开关：</li>
            </ol>
            <div className="mt-3 flex items-center justify-between border-t pt-2.5" style={{ borderColor: 'var(--hv-border)' }}>
              <span className="text-xs font-medium">未知二进制流兜底打开（微信/QQ 兼容）</span>
              <button
                type="button"
                role="switch"
                aria-checked={state.settings.fallbackAliasEnabled}
                onClick={() => void actions.setFallbackAliasEnabled(!state.settings.fallbackAliasEnabled)}
                className="rounded-full px-3 py-1 text-[11px] font-semibold"
                style={
                  state.settings.fallbackAliasEnabled
                    ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                    : { background: 'var(--hv-surface-2)', color: 'var(--hv-text-muted)' }
                }
              >
                {state.settings.fallbackAliasEnabled ? '已开启' : '已关闭'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
