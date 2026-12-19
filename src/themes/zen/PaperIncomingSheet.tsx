import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Link2, Plus, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { LEVEL_HINTS, LEVEL_LABELS, ZEN_CATEGORY_SWATCHES, formatBytes } from './helpers';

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
    () => state.categories.filter((c) => !c.isSystem && c.id !== INBOX_CATEGORY_ID).sort((a, b) => a.sortOrder - b.sortOrder),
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
  const selectedCategory = state.categories.find((c) => c.id === selectedCatId);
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

  const handleDragStart = (clientY: number) => {
    dragStartYRef.current = clientY;
  };
  const handleDragMove = (clientY: number) => {
    if (dragStartYRef.current === null) return;
    const delta = Math.max(0, clientY - dragStartYRef.current);
    setDragOffset(delta);
  };
  const handleDragEnd = () => {
    if (dragStartYRef.current === null) return;
    if (dragOffset > 72) {
      actions.dismissPendingClassify();
    } else {
      setDragOffset(0);
    }
    dragStartYRef.current = null;
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-[55] mx-auto w-full max-w-lg zp-anim-sheet"
      style={{ transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined }}
    >
      <div
        className="rounded-t-[20px] border-x border-t px-4 pt-2 zp-float"
        style={{
          backgroundColor: 'var(--zp-surface-elevated)',
          borderColor: 'var(--zp-border-strong)',
          paddingBottom: 'calc(14px + var(--hv-safe-bottom))',
        }}
      >
        {/* Drag handle */}
        <div
          className="mb-2 flex cursor-grab touch-none justify-center py-1.5 active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            handleDragStart(e.clientY);
          }}
          onPointerMove={(e) => handleDragMove(e.clientY)}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
        >
          <span className="h-1 w-10 rounded-full" style={{ backgroundColor: 'var(--zp-border-strong)' }} />
        </div>

        {/* Status header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--zp-moss)' }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--zp-moss)' }} />
              {prompt.isDuplicate
                ? '内容已存在，已定位到原文档'
                : prompt.isVersionUpdate
                  ? `已保存为新版本 v${doc.version}（先存入未分类）`
                  : '已永久保存至「未分类」'}
            </div>
            <p
              className="mt-1 truncate text-[14.5px] font-semibold"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              {doc.title}
            </p>
            <p className="mt-0.5 truncate text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
              {doc.fileName} · {formatBytes(doc.sizeBytes)} · {doc.encoding.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            aria-label="暂不归类"
            onClick={() => actions.dismissPendingClassify()}
            className="zp-tap -mr-2 -mt-2 flex items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-tertiary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source clue */}
        <div
          className="mt-2.5 flex flex-wrap items-center gap-1.5 border-b pb-2.5 text-[12px]"
          style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-secondary)' }}
        >
          <span>来源：</span>
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium"
            style={{
              backgroundColor: 'var(--zp-surface)',
              borderColor: 'var(--zp-border)',
              color: 'var(--zp-ink-primary)',
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
            {app.name}
          </span>
          {relayApp && (
            <span className="text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
              经 {relayApp.name} 转发
            </span>
          )}
          {(fp.conversationTitle || fp.conversationKey) && (
            <span className="truncate text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
              · {fp.conversationTitle ?? `#${fp.conversationKey!.slice(0, 10)}`}
            </span>
          )}
        </div>

        {/* Category pills */}
        <div className="mt-3">
          <div className="mb-2 text-[11.5px] font-medium" style={{ color: 'var(--zp-ink-secondary)' }}>
            归入分类（下滑关闭仍保留在未分类）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {nonInboxCategories.map((cat) => {
              const active = selectedCatId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCatId(cat.id)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--zp-accent-soft)' : 'var(--zp-surface)',
                    borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                    color: active ? 'var(--zp-accent)' : 'var(--zp-ink-primary)',
                  }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: cat.color }} />
                  {cat.name}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedCatId(INBOX_CATEGORY_ID)}
              className="inline-flex min-h-[36px] items-center rounded-full border px-3 py-1 text-[12.5px]"
              style={{
                backgroundColor: selectedCatId === INBOX_CATEGORY_ID ? 'var(--zp-surface-subtle)' : 'var(--zp-surface)',
                borderColor: selectedCatId === INBOX_CATEGORY_ID ? 'var(--zp-border-strong)' : 'var(--zp-border)',
                color: 'var(--zp-ink-secondary)',
              }}
            >
              仅存未分类
            </button>
            {!showNewCat && (
              <button
                type="button"
                onClick={() => setShowNewCat(true)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-[12px]"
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
                placeholder="新分类名称"
                maxLength={24}
                className="flex-1 rounded-[10px] border px-3 py-2 text-[13px] outline-none"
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
                className="min-h-[38px] rounded-[10px] px-3 text-xs font-semibold disabled:opacity-45"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                添加
              </button>
              <button
                type="button"
                onClick={() => setShowNewCat(false)}
                className="px-2 text-xs"
                style={{ color: 'var(--zp-ink-tertiary)' }}
              >
                取消
              </button>
            </div>
          )}
        </div>

        {/* One-tap conversation binding toggle */}
        {canBindThisCat && (
          <div
            className="mt-3 rounded-[10px] border p-2.5"
            style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
          >
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={bindEnabled}
                onChange={(e) => setBindEnabled(e.target.checked)}
                className="h-4 w-4 rounded"
                style={{ accentColor: 'var(--zp-accent)' }}
              />
              <Link2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zp-accent)' }} />
              <span className="flex-1 text-[12.5px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
                绑定此对话，下次自动归入「{selectedCategory?.name ?? '该分类'}」
              </span>
            </label>

            {bindEnabled && (
              <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--zp-border)' }}>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="flex w-full items-center justify-between text-[11.5px]"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <span>
                    匹配方式：{LEVEL_LABELS[level]} ({level})
                    {relayApp && level !== 'L1' ? ' · 中转仅限精确/关键词' : ''}
                  </span>
                  <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--zp-accent)' }}>
                    {showAdvanced ? '收起' : '更改'}
                    {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>

                {showAdvanced && (
                  <div className="mt-2 space-y-2">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['L1', 'L2', 'L3'] as const).map((lv) => {
                        const disabled = (lv === 'L1' && !canUseL1) || (lv === 'L3' && !canUseL3);
                        const active = level === lv;
                        return (
                          <button
                            key={lv}
                            type="button"
                            disabled={disabled}
                            onClick={() => setLevel(lv)}
                            className="rounded-lg border px-2 py-1.5 text-center text-[11.5px] font-medium disabled:opacity-40"
                            style={{
                              backgroundColor: active ? 'var(--zp-accent-soft)' : 'var(--zp-bg)',
                              borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                              color: active ? 'var(--zp-accent)' : 'var(--zp-ink-secondary)',
                            }}
                          >
                            {lv} · {LEVEL_LABELS[lv]}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                      {relayApp && !canUseL3
                        ? '已识别为转发来源：禁用 L3 置顶会话以防误吞他人文件，仅支持 L1/L2。'
                        : LEVEL_HINTS[level]}
                    </p>
                    <input
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="规则名称（便于在绑定页识别）"
                      className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--zp-surface-subtle)',
                        borderColor: 'var(--zp-border)',
                        color: 'var(--zp-ink-primary)',
                      }}
                    />
                    {level === 'L2' && (
                      <input
                        value={keywordsText}
                        onChange={(e) => setKeywordsText(e.target.value)}
                        placeholder="关键词，用逗号分隔（如：复利, 计算器）"
                        className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--zp-surface-subtle)',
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

        {/* Primary CTA */}
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleConfirm()}
          className="mt-3 min-h-[48px] w-full rounded-[10px] text-[14px] font-semibold transition-opacity active:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
        >
          {selectedCatId === INBOX_CATEGORY_ID
            ? '保留在「未分类」'
            : bindEnabled && canBindThisCat
              ? `归入「${selectedCategory?.name ?? ''}」并绑定`
              : `确认归入「${selectedCategory?.name ?? ''}」`}
        </button>
      </div>
    </div>
  );
};
