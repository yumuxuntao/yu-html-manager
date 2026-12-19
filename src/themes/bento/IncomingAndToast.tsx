import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Info, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel, HtmlDocument } from '../../core/types';
import { AiBadge } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import { formatBytes } from './helpers';

const AUTO_DISMISS_MS = 4000;

interface IncomingClassifySheetProps {
  controller: AppController;
}

export const IncomingClassifySheet: React.FC<IncomingClassifySheetProps> = ({ controller }) => {
  const { state, actions } = controller;
  const prompt = state.pendingClassify;

  const firstUserCat =
    state.categories.find((c) => c.id !== INBOX_CATEGORY_ID)?.id ?? INBOX_CATEGORY_ID;

  const [categoryId, setCategoryId] = useState(firstUserCat);
  const [createBinding, setCreateBinding] = useState(true);
  const [level, setLevel] = useState<BindingLevel>('L3');
  const [label, setLabel] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!prompt) return;
    const doc = state.documents.find((d) => d.id === prompt.docId);
    const defaultCat =
      doc && doc.categoryId !== INBOX_CATEGORY_ID ? doc.categoryId : firstUserCat;
    const isRelayed = Boolean(prompt.fingerprint.relayAppId);
    const isUnknown =
      prompt.fingerprint.appId === 'unknown' || prompt.fingerprint.appId === 'manual';

    setCategoryId(defaultCat);
    setLabel(prompt.suggestedLabel || prompt.fingerprint.conversationTitle || '');
    setKeywordsText(prompt.fingerprint.keywords.slice(0, 3).join(', '));

    // Never default-bind L3 for relayed or low-confidence sources.
    if (isRelayed || isUnknown) {
      setCreateBinding(Boolean(prompt.fingerprint.conversationKey));
      setLevel(prompt.fingerprint.conversationKey ? 'L1' : 'L2');
    } else {
      setCreateBinding(prompt.fingerprint.confidence !== 'low');
      setLevel(prompt.suggestedLevel);
    }
    // Intentionally depend only on prompt.docId so inline category creation won't reset selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt?.docId]);

  if (!prompt) return null;

  const doc = state.documents.find((d) => d.id === prompt.docId);
  const fp = prompt.fingerprint;
  const hasConversationKey = Boolean(fp.conversationKey);
  const isRelayed = Boolean(fp.relayAppId);
  const isUnknown = fp.appId === 'unknown' || fp.appId === 'manual';
  const app = getAppDescriptor(fp.appId);
  const relayApp = fp.relayAppId ? getAppDescriptor(fp.relayAppId) : null;

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const parsedKeywords = keywordsText
        .split(/[,，|]/)
        .map((s) => s.trim())
        .filter(Boolean);

      await actions.classifyIncomingDoc({
        docId: prompt.docId,
        categoryId,
        createBinding: createBinding && categoryId !== INBOX_CATEGORY_ID,
        bindingLevel: level,
        bindingLabel: label.trim() || `${app.name} 对话`,
        titleKeywords: level === 'L2' ? parsedKeywords : undefined,
        filenamePattern: level === 'L2' ? fp.filenamePattern : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ backgroundColor: 'var(--bento-scrim)' }}
      onClick={actions.dismissPendingClassify}
    >
      <div
        className="bento-sheet-in flex max-h-[82dvh] w-full max-w-lg flex-col rounded-t-[14px] border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          boxShadow: 'var(--bento-shadow-sheet)',
          color: 'var(--bento-text)',
          paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: 'var(--bento-border)' }}
        >
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">
              {doc ? doc.title : '选择保存分类'}
            </div>
            <div
              className="mt-0.5 flex items-center gap-1.5 text-[12px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <AiBadge appId={fp.appId} size="xs" />
              <span className="truncate">
                来自 {app.name}
                {relayApp ? `（经 ${relayApp.name} 转发）` : ''}
                {doc ? ` · ${formatBytes(doc.sizeBytes)}` : ''}
                {prompt.isVersionUpdate && doc ? ` · 更新为第 ${doc.version} 版` : ''}
                {prompt.isDuplicate ? ' · 已有相同内容' : ''}
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label="暂存未分类"
            onClick={actions.dismissPendingClassify}
            className="rounded-[6px] p-1"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5">
          <div>
            <div className="mb-2 text-[12px]" style={{ color: 'var(--bento-text-muted)' }}>
              已先保存到未分类，请选择要归入的分类：
            </div>
            <CategoryPicker
              compact
              categories={state.categories}
              selectedId={categoryId}
              onSelect={setCategoryId}
              onCreateCategory={(name, color) => actions.createCategory(name, color)}
            />
          </div>

          {categoryId !== INBOX_CATEGORY_ID && (
            <div
              className="space-y-2.5 rounded-[10px] border p-3"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setCreateBinding((v) => !v)}
                className="flex w-full items-center gap-2 text-left"
              >
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border"
                  style={
                    createBinding
                      ? {
                          backgroundColor: 'var(--bento-accent)',
                          borderColor: 'var(--bento-accent)',
                          color: 'var(--bento-accent-fg)',
                        }
                      : {
                          backgroundColor: 'var(--bento-surface)',
                          borderColor: 'var(--bento-border-strong)',
                        }
                  }
                >
                  {createBinding && <Check className="h-3 w-3" />}
                </span>
                <span className="text-[12.5px] font-medium">
                  记住此对话，下次自动存入此分类
                </span>
              </button>

              {createBinding && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['L1', '精确对话', !hasConversationKey],
                        ['L2', '标题关键词', false],
                        ['L3', '该应用默认', isRelayed || isUnknown],
                      ] as const
                    ).map(([lvl, txt, disabled]) => (
                      <button
                        key={lvl}
                        type="button"
                        disabled={disabled}
                        onClick={() => setLevel(lvl)}
                        className="h-[28px] rounded-[6px] border text-[11px] font-medium disabled:opacity-35"
                        style={
                          level === lvl
                            ? {
                                backgroundColor: 'var(--bento-surface)',
                                borderColor: 'var(--bento-accent)',
                                color: 'var(--bento-text)',
                              }
                            : {
                                backgroundColor: 'transparent',
                                borderColor: 'var(--bento-border)',
                                color: 'var(--bento-text-muted)',
                              }
                        }
                      >
                        {txt}
                      </button>
                    ))}
                  </div>

                  {(isRelayed || isUnknown) && (
                    <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      {isRelayed
                        ? '转发来的文件不支持设为应用默认，可使用精确对话或关键词'
                        : '未知或本地文件不支持设为应用默认，可使用关键词匹配'}
                    </div>
                  )}

                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="备注名称（可选）"
                    className="h-[32px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                    style={{
                      backgroundColor: 'var(--bento-surface)',
                      borderColor: 'var(--bento-border)',
                    }}
                  />

                  {level === 'L2' && (
                    <input
                      value={keywordsText}
                      onChange={(e) => setKeywordsText(e.target.value)}
                      placeholder="匹配关键词（逗号分隔）"
                      className="h-[32px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--bento-surface)',
                        borderColor: 'var(--bento-border)',
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="h-[42px] w-full rounded-[8px] text-[13.5px] font-medium disabled:opacity-60"
            style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};

interface QuickBindDocSheetProps {
  controller: AppController;
  doc: HtmlDocument | null;
  onClose: () => void;
}

export const QuickBindDocSheet: React.FC<QuickBindDocSheetProps> = ({
  controller,
  doc,
  onClose,
}) => {
  const { state, actions } = controller;
  const firstUserCat =
    state.categories.find((c) => c.id !== INBOX_CATEGORY_ID)?.id ?? INBOX_CATEGORY_ID;

  const [categoryId, setCategoryId] = useState(firstUserCat);
  const [level, setLevel] = useState<BindingLevel>('L3');
  const [label, setLabel] = useState('');
  const [keywordsText, setKeywordsText] = useState('');

  useEffect(() => {
    if (!doc) return;
    const isUnknownSrc = doc.sourceAppId === 'unknown' || doc.sourceAppId === 'manual';
    setCategoryId(doc.categoryId !== INBOX_CATEGORY_ID ? doc.categoryId : firstUserCat);
    setLabel(doc.conversationTitle || doc.title);
    setKeywordsText(doc.title.slice(0, 8));
    if (doc.conversationKey) {
      setLevel('L1');
    } else if (doc.relayAppId || isUnknownSrc) {
      setLevel('L2');
    } else {
      setLevel('L3');
    }
    // Intentionally depend only on doc.id so inline category creation won't reset selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id]);

  if (!doc) return null;

  const isRelayed = Boolean(doc.relayAppId);
  const isUnknown = doc.sourceAppId === 'unknown' || doc.sourceAppId === 'manual';
  const hasKey = Boolean(doc.conversationKey);
  const app = getAppDescriptor(doc.sourceAppId);

  const handleSave = async () => {
    if (categoryId === INBOX_CATEGORY_ID) return;
    const ruleLabel = label.trim() || `${app.name} · ${doc.title.slice(0, 12)}`;
    if (level === 'L3') {
      await actions.setActiveSessionBinding(doc.sourceAppId, categoryId, ruleLabel);
    } else {
      await actions.createBinding({
        appId: doc.sourceAppId,
        categoryId,
        level,
        label: ruleLabel,
        conversationKey: level === 'L1' ? doc.conversationKey : undefined,
        titleKeywords:
          level === 'L2'
            ? keywordsText
                .split(/[,，|]/)
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
      });
    }
    await actions.reassignDocumentCategory(doc.id, categoryId);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ backgroundColor: 'var(--bento-scrim)' }}
      onClick={onClose}
    >
      <div
        className="bento-sheet-in w-full max-w-lg space-y-3 rounded-t-[14px] border-t p-4"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          boxShadow: 'var(--bento-shadow-sheet)',
          paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AiBadge appId={doc.sourceAppId} size="md" />
            <span className="text-[13.5px] font-semibold">绑定 {app.name} 对话</span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ['L1', '精确对话', !hasKey],
              ['L2', '标题关键词', false],
              ['L3', '该应用默认', isRelayed || isUnknown],
            ] as const
          ).map(([lvl, txt, disabled]) => (
            <button
              key={lvl}
              type="button"
              disabled={disabled}
              onClick={() => setLevel(lvl)}
              className="h-[30px] rounded-[6px] border text-[11.5px] font-medium disabled:opacity-35"
              style={
                level === lvl
                  ? {
                      backgroundColor: 'var(--bento-accent-soft)',
                      borderColor: 'var(--bento-accent)',
                      color: 'var(--bento-text)',
                    }
                  : {
                      backgroundColor: 'var(--bento-surface-2)',
                      borderColor: 'var(--bento-border)',
                      color: 'var(--bento-text-muted)',
                    }
              }
            >
              {txt}
            </button>
          ))}
        </div>

        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="备注名称（可选）"
          className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
          style={{ backgroundColor: 'var(--bento-surface-2)', borderColor: 'var(--bento-border)' }}
        />

        {level === 'L2' && (
          <input
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            placeholder="匹配关键词（逗号分隔）"
            className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
            style={{ backgroundColor: 'var(--bento-surface-2)', borderColor: 'var(--bento-border)' }}
          />
        )}

        <CategoryPicker
          compact
          categories={state.categories.filter((c) => c.id !== INBOX_CATEGORY_ID)}
          selectedId={categoryId}
          onSelect={setCategoryId}
          onCreateCategory={(name, color) => actions.createCategory(name, color)}
        />

        <button
          type="button"
          disabled={categoryId === INBOX_CATEGORY_ID}
          onClick={() => void handleSave()}
          className="h-[42px] w-full rounded-[8px] text-[13.5px] font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
        >
          保存绑定
        </button>
      </div>
    </div>
  );
};

interface AutoSavedToastProps {
  controller: AppController;
  viewerOpen: boolean;
}

export const AutoSavedToast: React.FC<AutoSavedToastProps> = ({ controller, viewerOpen }) => {
  const { state, actions } = controller;
  const event = state.lastAutoSaveEvent;
  const [paused, setPaused] = useState(false);
  const [changingCategory, setChangingCategory] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remainingRef = useRef<number>(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!event) return;
    remainingRef.current = AUTO_DISMISS_MS;
    setPaused(false);
    setChangingCategory(false);
  }, [event?.eventId]);

  useEffect(() => {
    if (!event) return;
    if (paused || changingCategory) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      actions.dismissAutoSaveEvent();
    }, remainingRef.current);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [event?.eventId, paused, changingCategory, actions]);

  if (!event) return null;

  const pauseCountdown = () => {
    if (paused) return;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(800, remainingRef.current - elapsed);
    setPaused(true);
  };

  const resumeCountdown = () => {
    if (!paused) return;
    setPaused(false);
  };

  return (
    <>
      <div
        className="bento-sheet-in fixed inset-x-3 z-50 mx-auto max-w-md overflow-hidden rounded-[10px] shadow-lg"
        style={{
          bottom: viewerOpen
            ? 'calc(44px + var(--hv-safe-bottom))'
            : 'calc(60px + var(--hv-safe-bottom))',
          backgroundColor: 'var(--bento-toast-bg)',
          color: 'var(--bento-toast-fg)',
        }}
        onPointerEnter={pauseCountdown}
        onPointerLeave={resumeCountdown}
        onPointerDown={pauseCountdown}
        onPointerUp={resumeCountdown}
        onPointerCancel={resumeCountdown}
      >
        <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12.5px]">
          <span
            className="h-[6px] w-[6px] shrink-0 rounded-full"
            style={{ backgroundColor: 'var(--bento-live)' }}
          />
          <span className="min-w-0 flex-1 truncate">
            已自动存入「{event.categoryName}」
          </span>
          <button
            type="button"
            onClick={() => setChangingCategory(true)}
            className="shrink-0 font-medium opacity-90 hover:opacity-100"
          >
            更改
          </button>
          <span style={{ color: 'var(--bento-toast-muted)' }}>·</span>
          <button
            type="button"
            onClick={() => void actions.undoLastAutoSave()}
            className="shrink-0 font-medium opacity-90 hover:opacity-100"
          >
            撤销
          </button>
        </div>
        <div
          key={event.eventId}
          className="h-[2px] w-full origin-left opacity-80"
          style={{
            backgroundColor: 'var(--bento-live)',
            animation: `bento-countdown ${AUTO_DISMISS_MS}ms linear forwards`,
            animationPlayState: paused || changingCategory ? 'paused' : 'running',
          }}
        />
      </div>

      {changingCategory && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setChangingCategory(false)}
        >
          <div
            className="bento-sheet-in w-full max-w-lg rounded-t-[14px] border-t p-4"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
              boxShadow: 'var(--bento-shadow-sheet)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13.5px] font-semibold">改为其他分类</span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setChangingCategory(false)}
                style={{ color: 'var(--bento-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <CategoryPicker
              compact
              categories={state.categories}
              selectedId={event.categoryId}
              onSelect={async (catId) => {
                await actions.reassignDocumentCategory(event.docId, catId);
                setChangingCategory(false);
                actions.dismissAutoSaveEvent();
              }}
              onCreateCategory={(name, color) => actions.createCategory(name, color)}
            />
          </div>
        </div>
      )}
    </>
  );
};

interface NoticeToastProps {
  controller: AppController;
  viewerOpen: boolean;
}

export const NoticeToast: React.FC<NoticeToastProps> = ({ controller, viewerOpen }) => {
  const { state, actions } = controller;
  const notice = state.lastNotice;

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => actions.dismissNotice(), 2800);
    return () => clearTimeout(t);
  }, [notice?.id, actions]);

  if (!notice || state.lastAutoSaveEvent) return null;

  const Icon = notice.tone === 'error' || notice.tone === 'warning' ? AlertCircle : Info;

  return (
    <div
      className="bento-fade-in fixed inset-x-4 z-50 mx-auto flex max-w-md items-center gap-2 rounded-[9px] border px-3 py-2 shadow-md"
      style={{
        bottom: viewerOpen
          ? 'calc(44px + var(--hv-safe-bottom))'
          : 'calc(60px + var(--hv-safe-bottom))',
        backgroundColor: 'var(--bento-surface)',
        borderColor: 'var(--bento-border)',
        color: 'var(--bento-text)',
      }}
    >
      <Icon
        className="h-3.5 w-3.5 shrink-0"
        style={{
          color:
            notice.tone === 'error'
              ? 'var(--bento-danger)'
              : notice.tone === 'success'
                ? 'var(--bento-live)'
                : 'var(--bento-text-muted)',
        }}
      />
      <span className="min-w-0 flex-1 truncate text-[12px]">{notice.text}</span>
      <button
        type="button"
        aria-label="关闭通知"
        onClick={actions.dismissNotice}
        style={{ color: 'var(--bento-text-subtle)' }}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
