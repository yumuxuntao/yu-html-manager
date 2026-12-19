import React, { useEffect, useRef, useState } from 'react';
import { Check, Link2, Plus, Undo2, X } from 'lucide-react';
import { getAppDescriptor, INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { CATEGORY_PRESET_COLORS, hexToRgba } from './format';

interface CaptureBindSheetProps {
  controller: AppController;
}

const LEVEL_META: Record<BindingLevel, { title: string; hint: string }> = {
  L1: { title: '精确对话ID', hint: '同一链接/对话跨中转也生效' },
  L2: { title: '关键词规则', hint: '标题或文件名匹配自动归类' },
  L3: { title: '当前活跃会话', hint: '该 AI 后续直接导出免选类' },
};

/**
 * L3 frosted bottom sheet over the already-saved, live-rendered HTML viewer.
 * Height capped ~58% so the top ~42% HTML preview remains visible.
 * Swiping down or dismissing safely keeps the doc in 'inbox' (zero data loss).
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
  const canBindAi = app.id !== 'unknown' && app.id !== 'manual' && !relay;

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
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end"
      style={{ background: 'transparent', pointerEvents: 'none' }}
    >
      <div
        className="pointer-events-auto sg-glass-sheet sg-sheet-enter mx-auto flex max-h-[60dvh] w-full max-w-lg flex-col rounded-t-[28px] px-4 pt-2"
        style={{
          paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragStartRef.current ? 'none' : 'transform 220ms cubic-bezier(0.22,1,0.36,1)',
        }}
      >
        {/* Drag handle */}
        <div
          className="flex touch-none justify-center py-1.5"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <span className="h-1 w-10 rounded-full" style={{ background: 'var(--sg-hairline)' }} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar space-y-3 pb-2">
          {/* Source fingerprint header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  style={{ background: hexToRgba(app.brandColor, 0.14), color: app.brandColor }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: app.brandColor }}
                  />
                  {app.name}
                  {relay ? ` · 经${relay.name}` : ''}
                </span>
                {prompt.isVersionUpdate && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
                  >
                    新版本
                  </span>
                )}
                {prompt.isDuplicate && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                    style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-text-secondary)' }}
                  >
                    已存在相同内容
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-sm font-semibold">
                {doc?.title || prompt.suggestedLabel}
              </p>
              <p className="truncate text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                已永久保存在「未分类」，可随时整理
              </p>
            </div>
            <button
              type="button"
              aria-label="稍后整理"
              onClick={actions.dismissPendingClassify}
              className="rounded-full p-1.5 opacity-70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Category pill grid */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold" style={{ color: 'var(--sg-text-muted)' }}>
              归入分类
            </div>
            <div className="flex flex-wrap gap-2">
              {state.categories.map((cat) => {
                const active = selectedCatId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCatId(cat.id)}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-transform active:scale-95"
                    style={
                      active
                        ? {
                            background: cat.color,
                            color: '#ffffff',
                            boxShadow: `0 4px 12px -4px ${hexToRgba(cat.color, 0.55)}`,
                          }
                        : {
                            background: 'var(--sg-card-bg)',
                            border: '1px solid var(--sg-hairline)',
                            color: 'var(--sg-text)',
                          }
                    }
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: active ? '#ffffff' : cat.color }}
                    />
                    {cat.name}
                    {active && <Check className="h-3 w-3" />}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setNewCatOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--sg-accent)', color: 'var(--sg-accent)' }}
              >
                <Plus className="h-3 w-3" /> 新建
              </button>
            </div>
            {newCatOpen && (
              <div className="mt-2 flex gap-2">
                <input
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="输入新分类名称"
                  className="flex-1 rounded-full border px-3 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--sg-card-bg)',
                    borderColor: 'var(--sg-hairline)',
                    color: 'var(--sg-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleCreateCategory()}
                  className="rounded-full px-3.5 py-1.5 text-xs font-semibold"
                  style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
                >
                  添加
                </button>
              </div>
            )}
          </div>

          {/* Core Highlight: One-tap AI conversation binding toggle */}
          {app.kind === 'ai' && (
            <div
              className="rounded-2xl border p-3"
              style={{
                background: createBinding ? 'var(--sg-accent-soft)' : 'var(--sg-card-bg)',
                borderColor: createBinding ? hexToRgba(app.brandColor, 0.35) : 'var(--sg-hairline)',
              }}
            >
              <button
                type="button"
                onClick={() => setCreateBinding((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Link2 className="h-4 w-4 shrink-0" style={{ color: 'var(--sg-accent)' }} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">绑定此对话 · 下次自动归类</div>
                    <div className="truncate text-[10.5px]" style={{ color: 'var(--sg-text-muted)' }}>
                      {relay
                        ? `中转文件推荐用 L1/L2 规则绑定`
                        : '下次从该对话打开 HTML 跳过选类直接保存'}
                    </div>
                  </div>
                </div>
                <span
                  className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
                  style={{
                    background: createBinding ? 'var(--sg-accent)' : 'var(--sg-hairline)',
                  }}
                >
                  <span
                    className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
                    style={{
                      left: '2px',
                      transform: createBinding ? 'translateX(20px)' : 'translateX(0)',
                    }}
                  />
                </span>
              </button>

              {createBinding && (
                <div className="mt-2.5 space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--sg-hairline)' }}>
                  <div className="flex gap-1.5">
                    {(['L1', 'L2', 'L3'] as BindingLevel[])
                      .filter((lv) => (lv === 'L3' ? canBindAi : true))
                      .map((lv) => {
                        const active = level === lv;
                        const disabled = lv === 'L1' && !prompt.fingerprint.conversationKey;
                        return (
                          <button
                            key={lv}
                            type="button"
                            disabled={disabled}
                            onClick={() => setLevel(lv)}
                            className="flex-1 rounded-xl px-2 py-1 text-[10.5px] font-semibold disabled:opacity-40"
                            style={
                              active
                                ? { background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }
                                : { background: 'var(--sg-card-bg)', color: 'var(--sg-text-secondary)' }
                            }
                          >
                            {lv} · {LEVEL_META[lv].title}
                          </button>
                        );
                      })}
                  </div>
                  <p className="text-[10.5px]" style={{ color: 'var(--sg-text-muted)' }}>
                    {LEVEL_META[level].hint}
                  </p>
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="给这条对话绑定起个备注名"
                    className="w-full rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      background: 'var(--sg-card-bg)',
                      borderColor: 'var(--sg-hairline)',
                      color: 'var(--sg-text)',
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom CTA row */}
        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={actions.dismissPendingClassify}
            className="rounded-full px-4 py-2.5 text-xs font-semibold"
            style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
          >
            稍后整理
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            className="flex-1 rounded-full py-2.5 text-xs font-semibold shadow-md transition-transform active:scale-[0.98]"
            style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
          >
            {createBinding && selectedCatId !== INBOX_CATEGORY_ID && app.kind === 'ai'
              ? '保存归类并绑定对话'
              : '保存并继续查看'}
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
 * L4 high-contrast frosted toast capsule for 4000ms auto-save feedback.
 * Zero interruption: pauses timer on press/hover, swipe left/right to dismiss,
 * one-tap Undo back to inbox or reassign category.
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

  const app = getAppDescriptor(event.appId);

  return (
    <div
      className="fixed inset-x-3 z-50 mx-auto max-w-md sg-pop-enter"
      style={{
        bottom: elevated
          ? 'calc(84px + var(--hv-safe-bottom))'
          : 'calc(88px + var(--hv-safe-bottom))',
        transform: swipeX !== 0 ? `translateX(${swipeX}px)` : undefined,
        opacity: swipeX !== 0 ? Math.max(0.25, 1 - Math.abs(swipeX) / 180) : 1,
        transition: startXRef.current !== null ? 'none' : 'transform 180ms ease, opacity 180ms ease',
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
      <div className="sg-glass-toast relative overflow-hidden rounded-full px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
            style={{ background: app.brandColor }}
          >
            {app.shortCode}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium">
            {event.appName} → <b>{event.categoryName}</b>
            <span className="ml-1 text-[10px] opacity-70">
              ({event.bindingLevel}
              {event.isVersionUpdate ? `·v${event.version}` : ''})
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChangeCategory(event.docId)}
            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
            style={{ background: 'rgba(129, 140, 248, 0.25)' }}
          >
            改类
          </button>
          <button
            type="button"
            onClick={() => void actions.undoLastAutoSave()}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold opacity-90"
            style={{ background: 'rgba(148, 163, 184, 0.22)' }}
          >
            <Undo2 className="h-3 w-3" />
            撤销
          </button>
        </div>
        {/* 4000ms transform-only countdown hairline */}
        <div
          key={event.eventId}
          className={`sg-countdown-bar absolute right-0 bottom-0 left-0 h-[2.5px] ${
            paused ? 'sg-countdown-paused' : ''
          }`}
          style={{ background: app.brandColor }}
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
    const t = window.setTimeout(() => actions.dismissNotice(), 2800);
    return () => window.clearTimeout(t);
  }, [notice, actions]);

  if (!notice) return null;

  const dotColor =
    notice.tone === 'success'
      ? 'var(--sg-success)'
      : notice.tone === 'warning'
        ? 'var(--sg-warning)'
        : notice.tone === 'error'
          ? 'var(--sg-danger)'
          : 'var(--sg-accent)';

  return (
    <div
      className="fixed inset-x-4 z-50 mx-auto flex max-w-sm justify-center sg-pop-enter"
      style={{ top: 'calc(12px + var(--hv-safe-top))' }}
    >
      <button
        type="button"
        onClick={actions.dismissNotice}
        className="sg-glass-toast inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium"
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dotColor }} />
        <span className="truncate">{notice.text}</span>
      </button>
    </div>
  );
};
