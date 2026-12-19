import React, { useEffect, useRef, useState } from 'react';
import { Check, Plus, Undo2, X } from 'lucide-react';
import { getAppDescriptor, INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { CATEGORY_PRESET_COLORS } from './format';

interface CaptureBindSheetProps {
  controller: AppController;
}

const LEVEL_COPY: Record<BindingLevel, { label: string; desc: string }> = {
  L1: { label: '此对话链接', desc: '下次来自同一对话链接时自动归入' },
  L2: { label: '标题关键词', desc: '标题或文件名包含关键词时自动归入' },
  L3: { label: '该应用后续全部', desc: '下次从该应用打开时自动归入，可随时关闭' },
};

/**
 * Clean monochrome bottom sheet shown over the already-saved, live HTML preview.
 * Keeps top ~42% visible; dismissing safely preserves the document in 'inbox'.
 */
export const CaptureBindSheet: React.FC<CaptureBindSheetProps> = ({ controller }) => {
  const { state, actions } = controller;
  const prompt = state.pendingClassify;

  const [selectedCatId, setSelectedCatId] = useState<string>(INBOX_CATEGORY_ID);
  const [createBinding, setCreateBinding] = useState<boolean>(true);
  const [level, setLevel] = useState<BindingLevel>('L3');
  const [label, setLabel] = useState<string>('');
  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [dragY, setDragY] = useState(0);
  const dragStartRef = useRef<{ y: number; t: number } | null>(null);

  const promptDocId = prompt?.docId ?? null;
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const categoriesRef = useRef(state.categories);
  categoriesRef.current = state.categories;

  useEffect(() => {
    const activePrompt = promptRef.current;
    if (!promptDocId || !activePrompt) return;
    const nonInbox = categoriesRef.current.find((c) => c.id !== INBOX_CATEGORY_ID);
    setSelectedCatId(nonInbox?.id ?? INBOX_CATEGORY_ID);
    const relayExists = Boolean(activePrompt.fingerprint.relayAppId);
    setLevel(activePrompt.suggestedLevel === 'L3' && relayExists ? 'L2' : activePrompt.suggestedLevel);
    setLabel(activePrompt.suggestedLabel);
    setCreateBinding(
      Boolean(
        activePrompt.fingerprint.appId &&
          activePrompt.fingerprint.appId !== 'unknown' &&
          activePrompt.fingerprint.appId !== 'manual'
      )
    );
    setNewCatOpen(false);
    setNewCatName('');
    setDragY(0);
  }, [promptDocId]);

  if (!prompt) return null;

  const doc = state.documents.find((d) => d.id === prompt.docId);
  const app = getAppDescriptor(prompt.fingerprint.appId);
  const relay = prompt.fingerprint.relayAppId ? getAppDescriptor(prompt.fingerprint.relayAppId) : null;
  const canBindAllFromApp = app.id !== 'unknown' && app.id !== 'manual' && !relay;

  const handleTouchStart = (e: React.TouchEvent) => {
    dragStartRef.current = { y: e.touches[0].clientY, t: Date.now() };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!dragStartRef.current) return;
    const dy = e.touches[0].clientY - dragStartRef.current.y;
    if (dy > 0) setDragY(dy);
  };

  const handleTouchEnd = () => {
    if (!dragStartRef.current) return;
    const elapsed = Math.max(1, Date.now() - dragStartRef.current.t);
    const velocity = (dragY / elapsed) * 1000;
    dragStartRef.current = null;
    if (dragY > 110 || velocity > 520) {
      actions.dismissPendingClassify();
    } else {
      setDragY(0);
    }
  };

  const handleCreateCategory = async () => {
    const name = newCatName.trim();
    if (!name) return;
    const color = CATEGORY_PRESET_COLORS[state.categories.length % CATEGORY_PRESET_COLORS.length];
    const cat = await actions.createCategory(name, color, 'folder');
    setSelectedCatId(cat.id);
    setNewCatName('');
    setNewCatOpen(false);
  };

  const handleSubmit = async () => {
    await actions.classifyIncomingDoc({
      docId: prompt.docId,
      categoryId: selectedCatId,
      createBinding: createBinding && selectedCatId !== INBOX_CATEGORY_ID && app.kind === 'ai',
      bindingLevel: level,
      bindingLabel: label.trim() || prompt.suggestedLabel,
      titleKeywords: prompt.fingerprint.keywords.slice(0, 3),
      filenamePattern: prompt.fingerprint.filenamePattern,
    });
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex flex-col justify-end">
      <div
        className="pointer-events-auto sg-sheet sg-sheet-enter mx-auto flex max-h-[60dvh] w-full max-w-lg flex-col rounded-t-[16px] px-4 pt-2"
        style={{
          paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragStartRef.current ? 'none' : 'transform 180ms ease',
        }}
      >
        <div
          className="flex touch-none justify-center py-1.5"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <span className="h-1 w-9 rounded-full" style={{ background: 'var(--sg-border-strong)' }} />
        </div>

        <div className="no-scrollbar min-h-0 flex-1 space-y-3.5 overflow-y-auto pb-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--sg-text-secondary)' }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: app.brandColor }} />
                <span>
                  来自 {app.name}
                  {relay ? `（经${relay.name}转发）` : ''}
                </span>
                {prompt.isVersionUpdate && <span>· 更新版本</span>}
                {prompt.isDuplicate && <span>· 内容已存在</span>}
              </div>
              <p className="mt-0.5 truncate text-sm font-semibold">
                {doc?.title || prompt.suggestedLabel}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                已保存至未分类，选个分类即可整理
              </p>
            </div>
            <button
              type="button"
              aria-label="稍后整理"
              onClick={actions.dismissPendingClassify}
              className="rounded-[8px] p-1.5 opacity-60 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--sg-text-muted)' }}>
              选择分类
            </div>
            <div className="flex flex-wrap gap-1.5">
              {state.categories.map((cat) => {
                const active = selectedCatId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCatId(cat.id)}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-xs font-medium"
                    style={
                      active
                        ? {
                            background: 'var(--sg-primary)',
                            borderColor: 'var(--sg-primary)',
                            color: 'var(--sg-primary-fg)',
                          }
                        : {
                            background: 'var(--sg-bg-subtle)',
                            borderColor: 'var(--sg-border)',
                            color: 'var(--sg-text)',
                          }
                    }
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: cat.color }} />
                    {cat.name}
                    {active && <Check className="h-3 w-3" />}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setNewCatOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-[8px] border border-dashed px-2.5 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--sg-border-strong)', color: 'var(--sg-text-secondary)' }}
              >
                <Plus className="h-3 w-3" /> 新建
              </button>
            </div>
            {newCatOpen && (
              <div className="mt-2 flex gap-2">
                <input
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="分类名称"
                  className="flex-1 rounded-[8px] border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--sg-bg)',
                    borderColor: 'var(--sg-border)',
                    color: 'var(--sg-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleCreateCategory()}
                  className="rounded-[8px] px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
                >
                  添加
                </button>
              </div>
            )}
          </div>

          {app.kind === 'ai' && (
            <div
              className="rounded-[10px] border p-3"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <button
                type="button"
                onClick={() => setCreateBinding((v) => !v)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium">记住此对话，下次自动存入该分类</div>
                  <div className="truncate text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                    {relay ? '转发文件建议按链接或关键词匹配' : '下次无需再选分类'}
                  </div>
                </div>
                <span
                  className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                  style={{ background: createBinding ? 'var(--sg-emerald)' : 'var(--sg-border-strong)' }}
                >
                  <span
                    className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                    style={{
                      left: '2px',
                      transform: createBinding ? 'translateX(16px)' : 'translateX(0)',
                    }}
                  />
                </span>
              </button>

              {createBinding && (
                <div
                  className="mt-2.5 space-y-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--sg-border)' }}
                >
                  <div className="flex flex-wrap gap-1.5">
                    {(['L1', 'L2', 'L3'] as BindingLevel[])
                      .filter((lv) => (lv === 'L3' ? canBindAllFromApp : true))
                      .map((lv) => {
                        const active = level === lv;
                        const disabled = lv === 'L1' && !prompt.fingerprint.conversationKey;
                        return (
                          <button
                            key={lv}
                            type="button"
                            disabled={disabled}
                            onClick={() => setLevel(lv)}
                            className="rounded-[6px] border px-2 py-1 text-[11px] font-medium disabled:opacity-40"
                            style={
                              active
                                ? {
                                    background: 'var(--sg-primary)',
                                    borderColor: 'var(--sg-primary)',
                                    color: 'var(--sg-primary-fg)',
                                  }
                                : {
                                    background: 'var(--sg-surface)',
                                    borderColor: 'var(--sg-border)',
                                    color: 'var(--sg-text-secondary)',
                                  }
                            }
                          >
                            {LEVEL_COPY[lv].label}
                          </button>
                        );
                      })}
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                    {LEVEL_COPY[level].desc}
                  </p>
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="备注名称（可选）"
                    className="w-full rounded-[8px] border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      background: 'var(--sg-surface)',
                      borderColor: 'var(--sg-border)',
                      color: 'var(--sg-text)',
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={actions.dismissPendingClassify}
            className="rounded-[8px] border px-4 py-2 text-xs font-medium"
            style={{
              background: 'var(--sg-surface)',
              borderColor: 'var(--sg-border)',
              color: 'var(--sg-text-secondary)',
            }}
          >
            稍后
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            className="flex-1 rounded-[8px] py-2 text-xs font-medium"
            style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};

interface AutoSaveCapsuleProps {
  controller: AppController;
  onChangeCategory: (docId: string) => void;
  elevated?: boolean;
}

/**
 * Quiet high-contrast capsule confirming automatic filing for 4000ms.
 * Pauses on hover/touch; swipe horizontally to dismiss; tap 更改 or 撤销.
 */
export const AutoSaveCapsule: React.FC<AutoSaveCapsuleProps> = ({
  controller,
  onChangeCategory,
  elevated = false,
}) => {
  const { state, actions } = controller;
  const event = state.lastAutoSaveEvent;
  const [paused, setPaused] = useState(false);
  const [swipeX, setSwipeX] = useState(0);
  const startXRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(4000);
  const timerStartRef = useRef<number>(0);

  useEffect(() => {
    setPaused(false);
    setSwipeX(0);
    remainingRef.current = 4000;
  }, [event?.eventId]);

  useEffect(() => {
    if (!event || paused) return;
    timerStartRef.current = Date.now();
    const timer = window.setTimeout(() => {
      actions.dismissAutoSaveEvent();
    }, remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - timerStartRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [event, paused, actions]);

  if (!event) return null;

  return (
    <div
      className="sg-pop-enter fixed inset-x-4 z-50 mx-auto max-w-md"
      style={{
        bottom: elevated
          ? 'calc(20px + var(--hv-safe-bottom))'
          : 'calc(68px + var(--hv-safe-bottom))',
        transform: swipeX !== 0 ? `translateX(${swipeX}px)` : undefined,
        opacity: swipeX !== 0 ? Math.max(0.25, 1 - Math.abs(swipeX) / 180) : 1,
        transition: startXRef.current !== null ? 'none' : 'transform 160ms ease, opacity 160ms ease',
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        setPaused(true);
        startXRef.current = e.touches[0].clientX;
      }}
      onTouchMove={(e) => {
        if (startXRef.current === null) return;
        setSwipeX(e.touches[0].clientX - startXRef.current);
      }}
      onTouchEnd={() => {
        startXRef.current = null;
        if (Math.abs(swipeX) > 90) {
          actions.dismissAutoSaveEvent();
        } else {
          setSwipeX(0);
          setPaused(false);
        }
      }}
    >
      <div className="sg-toast relative overflow-hidden rounded-[10px] px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 text-xs">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: 'var(--sg-emerald)' }}
          />
          <span className="min-w-0 flex-1 truncate">
            已自动存入「{event.categoryName}」
            {event.isVersionUpdate ? ` · v${event.version}` : ''}
          </span>
          <button
            type="button"
            onClick={() => onChangeCategory(event.docId)}
            className="shrink-0 font-medium underline-offset-2 hover:underline opacity-90"
          >
            更改
          </button>
          <button
            type="button"
            onClick={() => void actions.undoLastAutoSave()}
            className="inline-flex shrink-0 items-center gap-0.5 font-medium opacity-75 hover:opacity-100"
          >
            <Undo2 className="h-3 w-3" />
            撤销
          </button>
        </div>
        <div
          key={event.eventId}
          className={`sg-countdown-bar absolute right-0 bottom-0 left-0 h-[2px] ${
            paused ? 'sg-countdown-paused' : ''
          }`}
          style={{ background: 'var(--sg-emerald)' }}
        />
      </div>
    </div>
  );
};

interface NoticePillProps {
  controller: AppController;
}

export const NoticePill: React.FC<NoticePillProps> = ({ controller }) => {
  const { state, actions } = controller;
  const notice = state.lastNotice;

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => actions.dismissNotice(), 2600);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  if (!notice) return null;

  const dotColor =
    notice.tone === 'success'
      ? 'var(--sg-emerald)'
      : notice.tone === 'error'
        ? 'var(--sg-danger)'
        : 'currentColor';

  return (
    <div
      className="sg-pop-enter fixed inset-x-4 z-50 mx-auto flex max-w-sm justify-center"
      style={{ top: 'calc(12px + var(--hv-safe-top))' }}
    >
      <button
        type="button"
        onClick={actions.dismissNotice}
        className="sg-toast inline-flex items-center gap-2 rounded-[10px] px-3 py-1.5 text-xs font-medium"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: dotColor }} />
        <span className="truncate">{notice.text}</span>
      </button>
    </div>
  );
};
