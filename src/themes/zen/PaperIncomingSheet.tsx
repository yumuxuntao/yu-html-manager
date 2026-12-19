import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { LEVEL_HINTS, LEVEL_LABELS, ZEN_CATEGORY_SWATCHES } from './helpers';

interface PaperIncomingSheetProps {
  controller: AppController;
}

export const PaperIncomingSheet: React.FC<PaperIncomingSheetProps> = ({ controller }) => {
  const { state, actions } = controller;
  const prompt = state.pendingClassify;

  const doc = useMemo(
    () => (prompt ? state.documents.find((d) => d.id === prompt.docId) ?? null : null),
    [prompt, state.documents]
  );

  const nonInboxCategories = useMemo(
    () =>
      state.categories
        .filter((c) => !c.isSystem && c.id !== INBOX_CATEGORY_ID)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const [selectedCatId, setSelectedCatId] = useState<string>(INBOX_CATEGORY_ID);
  const [bindEnabled, setBindEnabled] = useState(true);
  const [level, setLevel] = useState<BindingLevel>('L3');
  const [label, setLabel] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const dragStartYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!prompt) return;
    const fp = prompt.fingerprint;
    const fallbackCat = nonInboxCategories[0]?.id ?? INBOX_CATEGORY_ID;
    const initialCat = doc && doc.categoryId !== INBOX_CATEGORY_ID ? doc.categoryId : fallbackCat;
    setSelectedCatId(initialCat);
    setLevel(prompt.suggestedLevel);
    setLabel(prompt.suggestedLabel || fp.conversationTitle || doc?.title || '');
    setKeywordsText(fp.keywords.slice(0, 3).join(', '));
    const canAutoBind = !prompt.isDuplicate && fp.appId !== 'manual' && fp.appId !== 'unknown';
    setBindEnabled(canAutoBind && initialCat !== INBOX_CATEGORY_ID);
    setShowAdvanced(false);
    setShowNewCat(false);
    setNewCatName('');
    setDragOffset(0);
  }, [prompt?.docId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!prompt || !doc) return null;

  const fp = prompt.fingerprint;
  const app = getAppDescriptor(fp.appId);
  const relayApp = fp.relayAppId ? getAppDescriptor(fp.relayAppId) : null;
  const canUseL1 = Boolean(fp.conversationKey);
  const canUseL3 = !fp.relayAppId && fp.appId !== 'manual' && fp.appId !== 'unknown';
  const canBindThisCat = selectedCatId !== INBOX_CATEGORY_ID && fp.appId !== 'unknown';

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const parsedKeywords = keywordsText
        .split(/[,，/\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const effectiveLevel: BindingLevel =
        level === 'L1' && !canUseL1 ? (canUseL3 ? 'L3' : 'L2') : level === 'L3' && !canUseL3 ? 'L2' : level;

      await actions.classifyIncomingDoc({
        docId: doc.id,
        categoryId: selectedCatId,
        createBinding: Boolean(bindEnabled && canBindThisCat),
        bindingLevel: effectiveLevel,
        bindingLabel: label.trim() || fp.conversationTitle || doc.title,
        titleKeywords: effectiveLevel === 'L2' ? parsedKeywords : undefined,
        filenamePattern: effectiveLevel === 'L2' ? fp.filenamePattern : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateInlineCategory = async () => {
    if (!newCatName.trim()) return;
    const color = ZEN_CATEGORY_SWATCHES[nonInboxCategories.length % ZEN_CATEGORY_SWATCHES.length];
    const created = await actions.createCategory(newCatName.trim(), color, 'folder');
    setSelectedCatId(created.id);
    if (!prompt.isDuplicate && fp.appId !== 'manual' && fp.appId !== 'unknown') {
      setBindEnabled(true);
    }
    setNewCatName('');
    setShowNewCat(false);
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-[55] mx-auto w-full max-w-md md:bottom-5 md:left-auto md:right-5 zp-anim-sheet"
      style={{ transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined }}
    >
      <div
        className="rounded-t-[14px] border px-4 pt-2 md:rounded-[12px] zp-float"
        style={{
          backgroundColor: 'var(--zp-surface-elevated)',
          borderColor: 'var(--zp-border-strong)',
          paddingBottom: 'calc(14px + var(--hv-safe-bottom))',
        }}
      >
        {/* Subtle drag bar (mobile) */}
        <div
          className="mb-1.5 flex cursor-grab touch-none justify-center py-1 md:hidden"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragStartYRef.current = e.clientY;
          }}
          onPointerMove={(e) => {
            if (dragStartYRef.current === null) return;
            setDragOffset(Math.max(0, e.clientY - dragStartYRef.current));
          }}
          onPointerUp={() => {
            if (dragStartYRef.current === null) return;
            if (dragOffset > 72) actions.dismissPendingClassify();
            else setDragOffset(0);
            dragStartYRef.current = null;
          }}
          onPointerCancel={() => {
            setDragOffset(0);
            dragStartYRef.current = null;
          }}
        >
          <span className="h-1 w-9 rounded-full" style={{ backgroundColor: 'var(--zp-border-strong)' }} />
        </div>

        {/* Clean header */}
        <div className="flex items-start justify-between gap-2 pt-1">
          <div className="min-w-0">
            <h3 className="truncate text-[14.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
              {doc.title}
            </h3>
            <div
              className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: app.brandColor }} />
              <span>来自 {app.name}</span>
              {relayApp && <span>· 经 {relayApp.name} 转发</span>}
              <span>·</span>
              <span>
                {prompt.isDuplicate
                  ? '内容已存在'
                  : prompt.isVersionUpdate
                    ? `已存为 v${doc.version}`
                    : '已保存至未分类'}
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.dismissPendingClassify()}
            className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md"
            style={{ color: 'var(--zp-ink-tertiary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category selector */}
        <div className="mt-3.5">
          <div className="mb-2 text-[11.5px] font-medium" style={{ color: 'var(--zp-ink-secondary)' }}>
            存入分类
          </div>
          <div className="flex flex-wrap gap-1.5">
            {nonInboxCategories.map((cat) => {
              const active = selectedCatId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCatId(cat.id)}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[7px] border px-2.5 text-[12.5px] font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--zp-accent)' : 'var(--zp-sidebar)',
                    borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                    color: active ? 'var(--zp-accent-fg)' : 'var(--zp-ink-primary)',
                  }}
                >
                  {cat.name}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedCatId(INBOX_CATEGORY_ID)}
              className="inline-flex min-h-[32px] items-center rounded-[7px] border px-2.5 text-[12.5px]"
              style={{
                backgroundColor: selectedCatId === INBOX_CATEGORY_ID ? 'var(--zp-surface-active)' : 'transparent',
                borderColor: 'var(--zp-border)',
                color: 'var(--zp-ink-secondary)',
              }}
            >
              未分类
            </button>
            {!showNewCat && (
              <button
                type="button"
                onClick={() => setShowNewCat(true)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-[7px] border border-dashed px-2 text-[12px]"
                style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-secondary)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建
              </button>
            )}
          </div>

          {showNewCat && (
            <div className="mt-2 flex items-center gap-1.5">
              <input
                autoFocus
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateInlineCategory();
                }}
                placeholder="输入分类名称"
                maxLength={24}
                className="h-[34px] flex-1 rounded-[7px] border px-2.5 text-[13px] outline-none"
                style={{
                  backgroundColor: 'var(--zp-surface)',
                  borderColor: 'var(--zp-border-strong)',
                  color: 'var(--zp-ink-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleCreateInlineCategory()}
                disabled={!newCatName.trim()}
                className="h-[34px] rounded-[7px] px-3 text-[12.5px] font-medium disabled:opacity-40"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                添加
              </button>
            </div>
          )}
        </div>

        {/* Single clean remember-conversation checkbox */}
        {canBindThisCat && (
          <div className="mt-3.5 border-t pt-3" style={{ borderColor: 'var(--zp-border)' }}>
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={bindEnabled}
                onChange={(e) => setBindEnabled(e.target.checked)}
                className="h-4 w-4 rounded"
                style={{ accentColor: 'var(--zp-emerald)' }}
              />
              <span className="flex-1 text-[13px]" style={{ color: 'var(--zp-ink-primary)' }}>
                记住此对话，下次自动存入该分类
              </span>
            </label>

            {bindEnabled && (
              <div className="mt-1.5 pl-6">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11.5px]"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  匹配方式：{LEVEL_LABELS[level]}
                  {showAdvanced ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>

                {showAdvanced && (
                  <div className="mt-2 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(['L1', 'L2', 'L3'] as const).map((lv) => {
                        const disabled = (lv === 'L1' && !canUseL1) || (lv === 'L3' && !canUseL3);
                        const active = level === lv;
                        return (
                          <button
                            key={lv}
                            type="button"
                            disabled={disabled}
                            onClick={() => setLevel(lv)}
                            className="rounded-[6px] border px-2 py-1 text-[11.5px] font-medium disabled:opacity-35"
                            style={{
                              backgroundColor: active ? 'var(--zp-surface-active)' : 'transparent',
                              borderColor: active ? 'var(--zp-border-strong)' : 'var(--zp-border)',
                              color: active ? 'var(--zp-ink-primary)' : 'var(--zp-ink-secondary)',
                            }}
                          >
                            {LEVEL_LABELS[lv]}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                      {relayApp && !canUseL3
                        ? '转发文件不支持按最新对话自动归类，避免误归入他人文件'
                        : LEVEL_HINTS[level]}
                    </p>
                    <input
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="备注名称"
                      className="h-[32px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--zp-surface)',
                        borderColor: 'var(--zp-border)',
                        color: 'var(--zp-ink-primary)',
                      }}
                    />
                    {level === 'L2' && (
                      <input
                        value={keywordsText}
                        onChange={(e) => setKeywordsText(e.target.value)}
                        placeholder="关键词，用逗号分隔"
                        className="h-[32px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--zp-surface)',
                          borderColor: 'var(--zp-border)',
                          color: 'var(--zp-ink-primary)',
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Single black primary button */}
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleConfirm()}
          className="mt-4 min-h-[40px] w-full rounded-[8px] text-[13.5px] font-medium transition-opacity active:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
        >
          完成
        </button>
      </div>
    </div>
  );
};
