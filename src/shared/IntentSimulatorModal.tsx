import React, { useRef, useState } from 'react';
import { FileCode2, FileUp, Play, Sparkles, X } from 'lucide-react';
import { getAppDescriptor, PRIMARY_AI_APPS } from '../core/binding/aiRegistry';
import type { AppController } from '../core/types';

interface IntentSimulatorModalProps {
  controller: AppController;
}

export const IntentSimulatorModal: React.FC<IntentSimulatorModalProps> = ({ controller }) => {
  const { state, actions, scenarios } = controller;
  const [tab, setTab] = useState<'simulate' | 'file' | 'paste'>('simulate');
  const [pasteHtml, setPasteHtml] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteAppId, setPasteAppId] = useState('deepseek');
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!state.simulatorOpen) return null;

  const handleRunScenario = async (scenarioId: string) => {
    setBusyId(scenarioId);
    try {
      await actions.runSimulatorScenario(scenarioId);
      actions.setSimulatorOpen(false);
    } finally {
      setBusyId(null);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteHtml.trim()) return;
    await actions.importRawHtml(pasteHtml, pasteTitle.trim() || undefined, pasteAppId);
    setPasteHtml('');
    setPasteTitle('');
    actions.setSimulatorOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={() => actions.setSimulatorOpen(false)}
    >
      <div
        className="flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-3xl border shadow-2xl sm:rounded-3xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3.5"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" style={{ color: 'var(--hv-accent)' }} />
            <h3 className="text-sm font-semibold">接收 / 导入 HTML</h3>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setSimulatorOpen(false)}
            className="rounded-full p-1.5 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1.5 px-4 pt-3">
          {(
            [
              ['simulate', '模拟 AI 应用打开'],
              ['file', '本地文件导入'],
              ['paste', '粘贴 HTML 代码'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="flex-1 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors"
              style={
                tab === key
                  ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                  : { background: 'var(--hv-surface-2)', color: 'var(--hv-text-muted)' }
              }
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'simulate' && (
            <div className="space-y-2.5">
              <p className="text-xs leading-relaxed" style={{ color: 'var(--hv-text-muted)' }}>
                点击任一场景，即可真实模拟从手机端各大 AI 应用 / 微信点击「用其他应用打开 HTML」进入本软件，测试首次绑定与下次零选类自动归类：
              </p>
              {scenarios.map((sc) => {
                const app = getAppDescriptor(sc.appId);
                const relay = sc.relayAppId ? getAppDescriptor(sc.relayAppId) : null;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => handleRunScenario(sc.id)}
                    className="flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-transform active:scale-[0.99]"
                    style={{
                      background: 'var(--hv-bg)',
                      borderColor: 'var(--hv-border)',
                    }}
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                      style={{ backgroundColor: app.brandColor }}
                    >
                      {app.shortCode}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold">{sc.title}</span>
                        <span
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{ background: 'var(--hv-surface-2)', color: 'var(--hv-text-muted)' }}
                        >
                          {sc.badge}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                        {relay ? `经 ${relay.name} 转发 · ` : ''}
                        {sc.description}
                      </p>
                    </div>
                    <Play className="h-4 w-4 shrink-0 opacity-70" />
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'file' && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed p-8 text-center" style={{ borderColor: 'var(--hv-border)' }}>
              <FileUp className="mb-3 h-8 w-8 opacity-70" style={{ color: 'var(--hv-accent)' }} />
              <p className="text-sm font-semibold">选择本地 HTML / HTM / MHTML 文件</p>
              <p className="mt-1 text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                支持 UTF-8 / GBK 自动转码与批量导入，立即永久保存
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".html,.htm,.xhtml,.mhtml,.mht,text/html"
                className="hidden"
                onChange={async (e) => {
                  if (e.target.files?.length) {
                    await actions.importLocalFiles(e.target.files);
                    actions.setSimulatorOpen(false);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 rounded-xl px-4 py-2 text-xs font-semibold"
                style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
              >
                选择文件
              </button>
            </div>
          )}

          {tab === 'paste' && (
            <form onSubmit={handlePasteSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                    文档标题（可选）
                  </label>
                  <input
                    value={pasteTitle}
                    onChange={(e) => setPasteTitle(e.target.value)}
                    placeholder="自动提取 <title>"
                    className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                    来源 AI 应用
                  </label>
                  <select
                    value={pasteAppId}
                    onChange={(e) => setPasteAppId(e.target.value)}
                    className="w-full rounded-xl border px-2.5 py-2 text-xs outline-none"
                    style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
                  >
                    {PRIMARY_AI_APPS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                    <option value="manual">本地导入</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 flex items-center gap-1 text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                  <FileCode2 className="h-3.5 w-3.5" />
                  粘贴完整 HTML 或任意片段代码
                </label>
                <textarea
                  rows={7}
                  required
                  value={pasteHtml}
                  onChange={(e) => setPasteHtml(e.target.value)}
                  placeholder="<!doctype html><html>...</html> 或 <div>片段</div>"
                  className="w-full rounded-xl border p-3 font-mono text-xs outline-none"
                  style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-xl py-2.5 text-xs font-semibold"
                style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
              >
                立即保存并打开
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
