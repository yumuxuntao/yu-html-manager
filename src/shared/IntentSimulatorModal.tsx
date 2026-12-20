import React, { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp, ClipboardPaste, Code2, FileUp, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../core/binding/aiRegistry';
import type { AppController } from '../core/types';
import { htmlIntentBridge } from '../native/htmlIntentBridge';

interface IntentSimulatorModalProps {
  controller: AppController;
}

export const IntentSimulatorModal: React.FC<IntentSimulatorModalProps> = ({ controller }) => {
  const { state, actions, scenarios } = controller;
  const [pasteHtml, setPasteHtml] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [selectedCatId, setSelectedCatId] = useState<string>(
    state.selectedCategoryId || INBOX_CATEGORY_ID
  );
  const [showSim, setShowSim] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clipHint, setClipHint] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const customCategories = useMemo(
    () =>
      state.categories
        .filter((c) => !c.isSystem && c.id !== INBOX_CATEGORY_ID)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  if (!state.simulatorOpen) return null;

  const targetCat =
    selectedCatId !== INBOX_CATEGORY_ID && customCategories.some((c) => c.id === selectedCatId)
      ? selectedCatId
      : undefined;

  const handleClose = () => {
    setClipHint(null);
    actions.setSimulatorOpen(false);
  };

  const handleOneTapClipboard = async () => {
    setClipHint(null);
    const status = await actions.importFromClipboard(targetCat);
    if (status === 'imported') {
      setPasteHtml('');
      setPasteTitle('');
      actions.setSimulatorOpen(false);
      return;
    }
    if (status === 'denied') {
      setClipHint('当前浏览器限制自动读取剪贴板，请直接长按下方输入框粘贴');
      textareaRef.current?.focus();
    } else if (status === 'not-html') {
      const clip = await htmlIntentBridge.readClipboardText();
      if (clip.ok && clip.text.trim()) {
        setPasteHtml(clip.text);
      }
      setClipHint('未识别为 HTML 代码，可在下方手动编辑后再保存');
      textareaRef.current?.focus();
    } else {
      setClipHint('剪贴板为空，请先复制 HTML 代码后再试');
    }
  };

  const handleFillFromClipboard = async () => {
    setClipHint(null);
    const clip = await htmlIntentBridge.readClipboardText();
    if (!clip.ok) {
      setClipHint('请直接长按下方输入框粘贴代码');
      textareaRef.current?.focus();
      return;
    }
    if (!clip.text.trim()) {
      setClipHint('剪贴板为空');
      return;
    }
    setPasteHtml(clip.text);
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteHtml.trim()) return;
    const ok = await actions.importRawHtml(pasteHtml, pasteTitle.trim() || undefined, 'manual', targetCat);
    if (ok) {
      setPasteHtml('');
      setPasteTitle('');
      setClipHint(null);
      actions.setSimulatorOpen(false);
    }
  };

  const handleRunScenario = async (scenarioId: string) => {
    setBusyId(scenarioId);
    try {
      await actions.runSimulatorScenario(scenarioId);
      actions.setSimulatorOpen(false);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-4"
      onClick={handleClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-3xl border shadow-2xl sm:rounded-3xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'calc(12px + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full opacity-25" style={{ background: 'var(--hv-text)' }} />
        </div>

        <div
          className="flex h-14 shrink-0 items-center justify-between border-b px-5"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <h3 className="text-[17px] font-semibold">导入 HTML</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={handleClose}
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70 hover:opacity-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Top one-tap actions */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void handleOneTapClipboard()}
              className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl px-3 text-[15px] font-semibold active:opacity-90"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              <ClipboardPaste className="h-5 w-5 shrink-0" />
              <span>剪贴板导入</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border px-3 text-[15px] font-semibold active:opacity-80"
              style={{ borderColor: 'var(--hv-border)', background: 'var(--hv-surface-2)' }}
            >
              <FileUp className="h-5 w-5 shrink-0" />
              <span>选择文件</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".html,.htm,.xhtml,.mhtml,.mht,.svg,text/html"
              className="hidden"
              onChange={async (e) => {
                if (e.target.files?.length) {
                  await actions.importLocalFiles(e.target.files, targetCat);
                  e.target.value = '';
                  actions.setSimulatorOpen(false);
                }
              }}
            />
          </div>

          {clipHint && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-[13.5px]"
              style={{ background: 'var(--hv-surface-2)', color: 'var(--hv-text-muted)' }}
            >
              {clipHint}
            </div>
          )}

          {/* Optional category pills if user created categories */}
          {customCategories.length > 0 && (
            <div>
              <div className="mb-2 text-[13px] font-medium" style={{ color: 'var(--hv-text-muted)' }}>
                存入分类
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCatId(INBOX_CATEGORY_ID)}
                  className="min-h-[38px] rounded-xl border px-3.5 text-[14px] font-medium"
                  style={
                    selectedCatId === INBOX_CATEGORY_ID
                      ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)', borderColor: 'var(--hv-accent)' }
                      : { borderColor: 'var(--hv-border)', color: 'var(--hv-text)' }
                  }
                >
                  未分类
                </button>
                {customCategories.map((cat) => {
                  const active = selectedCatId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCatId(cat.id)}
                      className="min-h-[38px] rounded-xl border px-3.5 text-[14px] font-medium"
                      style={
                        active
                          ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)', borderColor: 'var(--hv-accent)' }
                          : { borderColor: 'var(--hv-border)', color: 'var(--hv-text)' }
                      }
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct code paste box */}
          <form onSubmit={handlePasteSubmit} className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--hv-border)' }}>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[14px] font-medium">
                <Code2 className="h-4 w-4 opacity-70" />
                粘贴 HTML 代码
              </label>
              <button
                type="button"
                onClick={() => void handleFillFromClipboard()}
                className="min-h-[36px] rounded-lg px-2.5 text-[13.5px] font-medium"
                style={{ background: 'var(--hv-surface-2)', color: 'var(--hv-text)' }}
              >
                填入剪贴板
              </button>
            </div>

            <input
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="标题（可选，默认自动提取）"
              className="h-11 w-full rounded-xl border px-3.5 text-[15px] outline-none"
              style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
            />

            <textarea
              ref={textareaRef}
              rows={6}
              required
              value={pasteHtml}
              onChange={(e) => setPasteHtml(e.target.value)}
              placeholder="粘贴完整 HTML、片段、SVG 或 AI 对话里的 ```html 代码块…"
              className="w-full rounded-xl border p-3.5 font-mono text-[13.5px] leading-relaxed outline-none"
              style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
            />

            <button
              type="submit"
              disabled={!pasteHtml.trim()}
              className="h-12 w-full rounded-2xl text-[15.5px] font-semibold transition-opacity active:opacity-90 disabled:opacity-40"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              保存并打开
            </button>
          </form>

          {/* Browser-only developer test section (never shown on Android phone) */}
          {!state.isNativeAndroid && (
            <div className="border-t pt-3" style={{ borderColor: 'var(--hv-border)' }}>
              <button
                type="button"
                onClick={() => setShowSim((v) => !v)}
                className="flex min-h-[40px] w-full items-center justify-between text-[13.5px]"
                style={{ color: 'var(--hv-text-muted)' }}
              >
                <span>浏览器调试：模拟外部应用打开</span>
                {showSim ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              {showSim && (
                <div
                  className="mt-2 overflow-hidden rounded-xl border"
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
                        onClick={() => void handleRunScenario(sc.id)}
                        className={`flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 text-left ${
                          idx > 0 ? 'border-t' : ''
                        }`}
                        style={{ borderColor: 'var(--hv-border)' }}
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: app.brandColor }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-medium">{sc.title}</div>
                          <div className="truncate text-[12.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                            {app.name}
                            {relay ? `（经${relay.name}）` : ''}
                          </div>
                        </div>
                        <ArrowUpRight className="h-4 w-4 shrink-0 opacity-45" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
