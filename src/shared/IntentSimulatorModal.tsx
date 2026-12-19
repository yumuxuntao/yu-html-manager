import React, { useRef, useState } from 'react';
import { ArrowUpRight, Code2, FileUp, X } from 'lucide-react';
import { getAppDescriptor, PRIMARY_AI_APPS } from '../core/binding/aiRegistry';
import type { AppController } from '../core/types';

interface IntentSimulatorModalProps {
  controller: AppController;
}

export const IntentSimulatorModal: React.FC<IntentSimulatorModalProps> = ({ controller }) => {
  const { state, actions, scenarios } = controller;
  const [tab, setTab] = useState<'file' | 'paste' | 'simulate'>('file');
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={() => actions.setSimulatorOpen(false)}
    >
      <div
        className="flex max-h-[84dvh] w-full max-w-md flex-col rounded-t-2xl border shadow-xl sm:rounded-2xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <h3 className="text-[14px] font-semibold">导入 HTML</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setSimulatorOpen(false)}
            className="rounded-lg p-1 transition-opacity opacity-60 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 pt-3">
          <div
            className="grid grid-cols-3 rounded-lg p-0.5"
            style={{ background: 'var(--hv-surface-2)' }}
          >
            {(
              [
                ['file', '本地文件'],
                ['paste', '粘贴代码'],
                ['simulate', '模拟外部打开'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className="rounded-md py-1.5 text-[12px] font-medium transition-colors"
                style={
                  tab === key
                    ? { background: 'var(--hv-surface)', color: 'var(--hv-text)', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }
                    : { color: 'var(--hv-text-muted)' }
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'file' && (
            <div
              className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center"
              style={{ borderColor: 'var(--hv-border)', background: 'var(--hv-bg)' }}
            >
              <FileUp className="mb-2.5 h-6 w-6 opacity-60" />
              <p className="text-[13px] font-medium">选择本地 HTML / HTM / MHTML 文件</p>
              <p className="mt-1 text-[12px]" style={{ color: 'var(--hv-text-muted)' }}>
                自动识别 UTF-8 与 GBK 编码，导入后离线永久保存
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
                className="mt-4 rounded-lg px-4 py-2 text-[12px] font-medium"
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
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                    标题（可选）
                  </label>
                  <input
                    value={pasteTitle}
                    onChange={(e) => setPasteTitle(e.target.value)}
                    placeholder="默认取页面标题"
                    className="w-full rounded-lg border px-2.5 py-1.5 text-[12.5px] outline-none"
                    style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                    来源应用
                  </label>
                  <select
                    value={pasteAppId}
                    onChange={(e) => setPasteAppId(e.target.value)}
                    className="w-full rounded-lg border px-2 py-1.5 text-[12.5px] outline-none"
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
                <label className="mb-1 flex items-center gap-1 text-[11.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                  <Code2 className="h-3.5 w-3.5" />
                  HTML 代码或片段
                </label>
                <textarea
                  rows={7}
                  required
                  value={pasteHtml}
                  onChange={(e) => setPasteHtml(e.target.value)}
                  placeholder="<!doctype html>..."
                  className="w-full rounded-lg border p-2.5 font-mono text-[12px] outline-none"
                  style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg py-2 text-[12.5px] font-medium"
                style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
              >
                保存并打开
              </button>
            </form>
          )}

          {tab === 'simulate' && (
            <div className="space-y-1">
              <p className="mb-2.5 text-[12px] leading-relaxed" style={{ color: 'var(--hv-text-muted)' }}>
                在桌面端模拟从手机 App 点击「用其他应用打开 HTML」，测试绑定与自动归类效果：
              </p>
              <div
                className="overflow-hidden rounded-xl border"
                style={{ borderColor: 'var(--hv-border)', background: 'var(--hv-bg)' }}
              >
                {scenarios.map((sc, idx) => {
                  const app = getAppDescriptor(sc.appId);
                  const relay = sc.relayAppId ? getAppDescriptor(sc.relayAppId) : null;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => handleRunScenario(sc.id)}
                      className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:opacity-80 ${
                        idx > 0 ? 'border-t' : ''
                      }`}
                      style={{ borderColor: 'var(--hv-border)' }}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: app.brandColor }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{sc.title}</div>
                        <div className="truncate text-[11.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                          {app.name}
                          {relay ? `（经${relay.name}）` : ''} · {sc.description}
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-45" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
