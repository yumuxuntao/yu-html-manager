import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  MoreHorizontal,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_APP_REGISTRY,
  getAppDescriptor,
  INBOX_CATEGORY_ID,
  PRIMARY_AI_APPS,
} from '../../core/binding/aiRegistry';
import type { AiConversationBinding, AppController, BindingLevel, HtmlDocument } from '../../core/types';
import { CATEGORY_PRESET_COLORS, formatRelTime } from './format';
import { SemanticCover, StackedPreview } from './SemanticCover';

/* -------------------------------------------------------------------------- */
/*                                1. Gallery Tab                              */
/* -------------------------------------------------------------------------- */

interface GalleryTabProps {
  controller: AppController;
  onOpenMenu: () => void;
}

export const GalleryTab: React.FC<GalleryTabProps> = ({ controller, onOpenMenu }) => {
  const { state, actions } = controller;
  const [actionDoc, setActionDoc] = useState<HtmlDocument | null>(null);
  const longPressRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (longPressRef.current !== null) {
        window.clearTimeout(longPressRef.current);
        longPressRef.current = null;
      }
    };
  }, []);

  const docs = state.filteredDocuments;
  const hasFilter = Boolean(
    state.selectedCategoryId || state.selectedAppId || state.onlyStarred || state.searchQuery.trim()
  );

  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of state.documents) {
      m.set(d.categoryId, (m.get(d.categoryId) ?? 0) + 1);
    }
    return m;
  }, [state.documents]);

  const startPress = (doc: HtmlDocument) => {
    if (longPressRef.current !== null) window.clearTimeout(longPressRef.current);
    longPressRef.current = window.setTimeout(() => {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(10);
        } catch {
          // Ignore unsupported vibrate
        }
      }
      setActionDoc(doc);
    }, 380);
  };

  const cancelPress = () => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  const activeApp = state.selectedAppId ? getAppDescriptor(state.selectedAppId) : null;

  return (
    <div className="sg-feed-bottom-pad mx-auto w-full max-w-5xl px-4">
      {/* Comfortable 56px mobile header */}
      <header
        className="flex h-14 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <div className="flex items-baseline gap-2">
          <h1 className="text-[20px] font-bold tracking-tight">Yu's HTML</h1>
          <span className="text-[13.5px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
            {state.documents.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-[14px] font-medium"
            style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
          >
            <Plus className="h-4 w-4" />
            导入
          </button>
          <button
            type="button"
            aria-label="更多"
            onClick={onOpenMenu}
            className="flex h-10 w-10 items-center justify-center rounded-xl border"
            style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-secondary)' }}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Inline comfortable search field */}
      <div className="mt-1">
        <div
          className="flex h-11 items-center gap-2.5 rounded-xl border px-3.5"
          style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
        >
          <Search className="h-[18px] w-[18px] shrink-0" style={{ color: 'var(--sg-text-muted)' }} />
          <input
            value={state.searchQuery}
            onChange={(e) => actions.setSearchQuery(e.target.value)}
            placeholder="搜索标题、来源或正文…"
            className="w-full bg-transparent text-[15px] outline-none"
            style={{ color: 'var(--sg-text)' }}
          />
          {state.searchQuery && (
            <button
              type="button"
              aria-label="清空"
              onClick={() => actions.setSearchQuery('')}
              className="opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Minimal horizontal text category tabs */}
      <div
        className="no-scrollbar mt-2 flex items-center gap-4 overflow-x-auto border-b"
        style={{ borderColor: 'var(--sg-border)' }}
      >
        <button
          type="button"
          onClick={() => {
            actions.setSelectedCategoryId(null);
            actions.setSelectedAppId(null);
            actions.setOnlyStarred(false);
          }}
          className="shrink-0 border-b-2 pb-2 text-xs font-medium transition-colors"
          style={
            !state.selectedCategoryId && !state.selectedAppId && !state.onlyStarred
              ? { borderColor: 'var(--sg-text)', color: 'var(--sg-text)' }
              : { borderColor: 'transparent', color: 'var(--sg-text-muted)' }
          }
        >
          全部
        </button>

        <button
          type="button"
          onClick={() => {
            actions.setSelectedCategoryId(null);
            actions.setOnlyStarred(!state.onlyStarred);
          }}
          className="shrink-0 border-b-2 pb-2 text-xs font-medium transition-colors"
          style={
            state.onlyStarred
              ? { borderColor: 'var(--sg-text)', color: 'var(--sg-text)' }
              : { borderColor: 'transparent', color: 'var(--sg-text-muted)' }
          }
        >
          星标
        </button>

        {state.categories.map((cat) => {
          const active = state.selectedCategoryId === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                actions.setOnlyStarred(false);
                actions.setSelectedCategoryId(active ? null : cat.id);
              }}
              className="inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-2 text-xs font-medium tabular-nums transition-colors"
              style={
                active
                  ? { borderColor: 'var(--sg-text)', color: 'var(--sg-text)' }
                  : { borderColor: 'transparent', color: 'var(--sg-text-muted)' }
              }
            >
              <span>{cat.name}</span>
              <span className="opacity-55">{categoryCounts.get(cat.id) ?? 0}</span>
            </button>
          );
        })}

        {activeApp && (
          <button
            type="button"
            onClick={() => actions.setSelectedAppId(null)}
            className="inline-flex shrink-0 items-center gap-1 border-b-2 pb-2 text-xs font-medium"
            style={{ borderColor: 'var(--sg-text)', color: 'var(--sg-text)' }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: activeApp.brandColor }} />
            {activeApp.name}
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Empty state */}
      {docs.length === 0 ? (
        <div
          className="mt-6 flex flex-col items-center justify-center rounded-[12px] border border-dashed px-6 py-16 text-center"
          style={{ borderColor: 'var(--sg-border)', background: 'var(--sg-bg-subtle)' }}
        >
          <p className="text-sm font-medium">没有匹配的 HTML 文档</p>
          <p className="mt-1 max-w-xs text-xs" style={{ color: 'var(--sg-text-muted)' }}>
            从其他应用点「用其他应用打开」即可保存，也可点右上角「导入」体验。
          </p>
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                actions.setSearchQuery('');
                actions.setSelectedCategoryId(null);
                actions.setSelectedAppId(null);
                actions.setOnlyStarred(false);
              }}
              className="mt-4 rounded-[8px] border px-3.5 py-1.5 text-xs font-medium"
              style={{ borderColor: 'var(--sg-border)', background: 'var(--sg-surface)' }}
            >
              重置筛选
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {docs.map((doc) => {
            const app = getAppDescriptor(doc.sourceAppId);
            return (
              <article
                key={doc.id}
                role="button"
                tabIndex={0}
                onClick={() => void actions.openDocument(doc.id)}
                onKeyDown={(e) => e.key === 'Enter' && void actions.openDocument(doc.id)}
                onTouchStart={() => startPress(doc)}
                onTouchEnd={cancelPress}
                onTouchMove={cancelPress}
                className="sg-card flex cursor-pointer flex-col p-2 select-none"
              >
                <SemanticCover
                  cover={doc.cover}
                  title={doc.title}
                  aspect="card"
                  starred={doc.starred}
                />
                <div className="flex flex-1 flex-col justify-between px-0.5 pt-2 pb-0.5">
                  <h3 className="line-clamp-2 text-[13px] leading-snug font-medium">
                    {doc.title}
                  </h3>
                  <div
                    className="mt-1.5 flex items-center justify-between gap-1 text-[11px]"
                    style={{ color: 'var(--sg-text-muted)' }}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: app.brandColor }}
                      />
                      <span className="truncate">{app.name}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatRelTime(doc.updatedAt)}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick actions sheet */}
      {actionDoc && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setActionDoc(null)}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="truncate text-sm font-semibold">{actionDoc.title}</div>
              <button type="button" aria-label="关闭" onClick={() => setActionDoc(null)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {state.categories.map((cat) => {
                const active = actionDoc.categoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={async () => {
                      await actions.reassignDocumentCategory(actionDoc.id, cat.id);
                      setActionDoc(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-xs font-medium"
                    style={
                      active
                        ? {
                            background: 'var(--sg-primary)',
                            borderColor: 'var(--sg-primary)',
                            color: 'var(--sg-primary-fg)',
                          }
                        : { background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }
                    }
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: cat.color }} />
                    {cat.name}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await actions.toggleStar(actionDoc.id);
                  setActionDoc(null);
                }}
                className="flex items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Star className={`h-3.5 w-3.5 ${actionDoc.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                {actionDoc.starred ? '取消星标' : '星标'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = actionDoc.id;
                  setActionDoc(null);
                  void actions.exportDocumentHtml(id);
                }}
                className="flex items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Download className="h-3.5 w-3.5" />
                导出
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = actionDoc.id;
                  setActionDoc(null);
                  await actions.deleteDocument(id);
                }}
                className="flex items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
                style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-danger)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                               2. Bindings Tab                              */
/* -------------------------------------------------------------------------- */

interface BindingsTabProps {
  controller: AppController;
}

const RULE_LEVEL_TEXT: Record<BindingLevel, string> = {
  L1: '精确对话',
  L2: '关键词',
  L3: '后续全部',
};

export const BindingsTab: React.FC<BindingsTabProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AiConversationBinding | null>(null);
  const [newAppId, setNewAppId] = useState<string>(PRIMARY_AI_APPS[0].id);
  const [newLevel, setNewLevel] = useState<BindingLevel>('L3');
  const [newCatId, setNewCatId] = useState<string>(
    state.categories.find((c) => c.id !== INBOX_CATEGORY_ID)?.id ?? INBOX_CATEGORY_ID
  );
  const [newLabel, setNewLabel] = useState('');
  const [newPattern, setNewPattern] = useState('');

  const appSwitches = useMemo(
    () => state.bindings.filter((b) => b.level === 'L3' || b.isActive),
    [state.bindings]
  );
  const rules = useMemo(
    () => state.bindings.filter((b) => b.level !== 'L3' && !b.isActive),
    [state.bindings]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    if (newLevel === 'L3') {
      await actions.setActiveSessionBinding(newAppId, newCatId, newLabel.trim());
    } else {
      await actions.createBinding({
        appId: newAppId,
        categoryId: newCatId,
        level: newLevel,
        label: newLabel.trim(),
        conversationKey: newLevel === 'L1' ? newPattern.trim() || undefined : undefined,
        titleKeywords:
          newLevel === 'L2'
            ? newPattern
                .split(/[,，\s]+/)
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
      });
    }
    setNewLabel('');
    setNewPattern('');
    setCreateOpen(false);
  };

  return (
    <div className="sg-feed-bottom-pad mx-auto w-full max-w-3xl px-4">
      <header
        className="flex h-12 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <h1 className="text-[17px] font-semibold tracking-tight">AI 绑定</h1>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-xs font-medium"
          style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
        >
          <Plus className="h-3.5 w-3.5" /> 新建规则
        </button>
      </header>
      <p className="text-xs" style={{ color: 'var(--sg-text-muted)' }}>
        绑定后的对话再次打开 HTML 时会自动归类，跳过选择步骤。
      </p>

      {/* Auto-filing app toggles */}
      <section className="mt-4">
        <div
          className="mb-2 text-[11px] font-medium"
          style={{ color: 'var(--sg-text-muted)' }}
        >
          按应用自动归类
        </div>
        {appSwitches.length === 0 ? (
          <div
            className="rounded-[12px] border border-dashed p-6 text-center text-xs"
            style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-muted)' }}
          >
            暂无已开启的应用自动归类
          </div>
        ) : (
          <div
            className="divide-y overflow-hidden rounded-[12px] border"
            style={{
              background: 'var(--sg-surface)',
              borderColor: 'var(--sg-border)',
            }}
          >
            {appSwitches.map((b) => {
              const app = getAppDescriptor(b.appId);
              const cat = state.categories.find((c) => c.id === b.categoryId);
              return (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-3"
                  style={{ borderColor: 'var(--sg-border)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: b.enabled ? 'var(--sg-emerald)' : app.brandColor }}
                      />
                      <span className="truncate text-[13px] font-medium">{app.name}</span>
                      <span className="truncate text-xs" style={{ color: 'var(--sg-text-muted)' }}>
                        {b.label}
                      </span>
                    </div>
                    <div
                      className="mt-0.5 flex items-center gap-1.5 pl-4 text-[11px]"
                      style={{ color: 'var(--sg-text-muted)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setEditTarget(b)}
                        className="underline-offset-2 hover:underline"
                        style={{ color: 'var(--sg-text-secondary)' }}
                      >
                        存入「{cat?.name ?? '未分类'}」
                      </button>
                      <span>·</span>
                      <span className="tabular-nums">已归类 {b.hitCount} 次</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={b.enabled}
                    onClick={() => void actions.toggleBindingEnabled(b.id)}
                    className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                    style={{ background: b.enabled ? 'var(--sg-emerald)' : 'var(--sg-border-strong)' }}
                  >
                    <span
                      className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                      style={{
                        left: '2px',
                        transform: b.enabled ? 'translateX(16px)' : 'translateX(0)',
                      }}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Conversation & keyword rules */}
      <section className="mt-5">
        <div className="mb-2 text-[11px] font-medium" style={{ color: 'var(--sg-text-muted)' }}>
          对话与关键词规则
        </div>
        {rules.length === 0 ? (
          <div
            className="rounded-[12px] border border-dashed p-6 text-center text-xs"
            style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-muted)' }}
          >
            暂无规则
          </div>
        ) : (
          <div
            className="divide-y overflow-hidden rounded-[12px] border"
            style={{ background: 'var(--sg-surface)', borderColor: 'var(--sg-border)' }}
          >
            {rules.map((b) => {
              const app = getAppDescriptor(b.appId);
              const cat = state.categories.find((c) => c.id === b.categoryId);
              return (
                <div
                  key={b.id}
                  className="flex items-center gap-3 px-3.5 py-2.5"
                  style={{ borderColor: 'var(--sg-border)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: b.enabled ? 'var(--sg-emerald)' : 'var(--sg-text-muted)' }}
                      />
                      <span className="truncate text-[13px] font-medium">
                        {app.name} · {b.label}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate pl-3.5 text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                      {RULE_LEVEL_TEXT[b.level]} · 存入「{cat?.name ?? '未分类'}」 · {b.hitCount} 次
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={b.enabled}
                    onClick={() => void actions.toggleBindingEnabled(b.id)}
                    className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                    style={{ background: b.enabled ? 'var(--sg-emerald)' : 'var(--sg-border-strong)' }}
                  >
                    <span
                      className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                      style={{
                        left: '2px',
                        transform: b.enabled ? 'translateX(16px)' : 'translateX(0)',
                      }}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label="编辑"
                    onClick={() => setEditTarget(b)}
                    className="rounded-[6px] p-1 opacity-60 hover:opacity-100"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <button
        type="button"
        onClick={() => actions.setSimulatorOpen(true)}
        className="mt-4 flex min-h-[46px] w-full items-center justify-center rounded-xl border text-[14.5px] font-medium"
        style={{
          background: 'var(--sg-bg-subtle)',
          borderColor: 'var(--sg-border)',
          color: 'var(--sg-text-secondary)',
        }}
      >
        导入 HTML（粘贴代码 / 选择文件）
      </button>

      {/* Create Rule Sheet */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreate(e)}
            onClick={(e) => e.stopPropagation()}
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">新建自动归类规则</div>
              <button type="button" aria-label="关闭" onClick={() => setCreateOpen(false)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={newAppId}
                onChange={(e) => setNewAppId(e.target.value)}
                className="rounded-[8px] border px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
              >
                {PRIMARY_AI_APPS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={newCatId}
                onChange={(e) => setNewCatId(e.target.value)}
                className="rounded-[8px] border px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
              >
                {state.categories
                  .filter((c) => c.id !== INBOX_CATEGORY_ID)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(['L3', 'L2', 'L1'] as BindingLevel[]).map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => setNewLevel(lv)}
                  className="rounded-[8px] border py-1.5 text-xs font-medium"
                  style={
                    newLevel === lv
                      ? {
                          background: 'var(--sg-primary)',
                          borderColor: 'var(--sg-primary)',
                          color: 'var(--sg-primary-fg)',
                        }
                      : { background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }
                  }
                >
                  {RULE_LEVEL_TEXT[lv]}
                </button>
              ))}
            </div>

            <input
              required
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="备注名称（如：工作周报）"
              className="w-full rounded-[8px] border px-3 py-2 text-xs outline-none"
              style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
            />

            {newLevel !== 'L3' && (
              <input
                value={newPattern}
                onChange={(e) => setNewPattern(e.target.value)}
                placeholder={newLevel === 'L1' ? '对话链接 ID' : '关键词，空格或逗号分隔'}
                className="w-full rounded-[8px] border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
              />
            )}

            <button
              type="submit"
              className="w-full rounded-[8px] py-2 text-xs font-medium"
              style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
            >
              保存规则
            </button>
          </form>
        </div>
      )}

      {/* Edit Binding Sheet */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setEditTarget(null)}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">
                {getAppDescriptor(editTarget.appId).name} · {editTarget.label}
              </div>
              <button type="button" aria-label="关闭" onClick={() => setEditTarget(null)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {state.categories
                .filter((c) => c.id !== INBOX_CATEGORY_ID)
                .map((cat) => {
                  const active = cat.id === editTarget.categoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={async () => {
                        await actions.updateBinding(editTarget.id, { categoryId: cat.id });
                        setEditTarget(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-xs font-medium"
                      style={
                        active
                          ? {
                              background: 'var(--sg-primary)',
                              borderColor: 'var(--sg-primary)',
                              color: 'var(--sg-primary-fg)',
                            }
                          : { background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }
                      }
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: cat.color }} />
                      {cat.name}
                    </button>
                  );
                })}
            </div>
            <button
              type="button"
              onClick={async () => {
                await actions.deleteBinding(editTarget.id);
                setEditTarget(null);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
              style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              移除此绑定
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                               3. Categories Tab                            */
/* -------------------------------------------------------------------------- */

interface SpacesTabProps {
  controller: AppController;
  onJumpToGallery: () => void;
}

export const SpacesTab: React.FC<SpacesTabProps> = ({ controller, onJumpToGallery }) => {
  const { state, actions } = controller;
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(CATEGORY_PRESET_COLORS[0]);
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const docsByCat = useMemo(() => {
    const map = new Map<string, HtmlDocument[]>();
    for (const d of state.documents) {
      const list = map.get(d.categoryId) ?? [];
      list.push(d);
      map.set(d.categoryId, list);
    }
    return map;
  }, [state.documents]);

  const boundAppsByCat = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const b of state.bindings) {
      if (!b.enabled) continue;
      const list = map.get(b.categoryId) ?? [];
      if (!list.includes(b.appId)) list.push(b.appId);
      map.set(b.categoryId, list);
    }
    return map;
  }, [state.bindings]);

  const sourceApps = useMemo(
    () =>
      AI_APP_REGISTRY.filter(
        (a) => a.kind === 'ai' || a.id === 'wechat' || a.id === 'qq' || a.id === 'browser'
      ),
    []
  );

  const handleCreateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await actions.createCategory(name.trim(), color, 'folder');
    setName('');
    setNewOpen(false);
  };

  const editingCat = state.categories.find((c) => c.id === editCatId) ?? null;

  return (
    <div className="sg-feed-bottom-pad mx-auto w-full max-w-5xl px-4">
      <header
        className="flex h-12 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <h1 className="text-[17px] font-semibold tracking-tight">分类</h1>
        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-xs font-medium"
          style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
        >
          <Plus className="h-3.5 w-3.5" /> 新建
        </button>
      </header>

      <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {state.categories.map((cat) => {
          const catDocs = docsByCat.get(cat.id) ?? [];
          const boundIds = boundAppsByCat.get(cat.id) ?? [];
          return (
            <div
              key={cat.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                actions.setOnlyStarred(false);
                actions.setSelectedAppId(null);
                actions.setSelectedCategoryId(cat.id);
                onJumpToGallery();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  actions.setSelectedCategoryId(cat.id);
                  onJumpToGallery();
                }
              }}
              className="sg-card flex cursor-pointer flex-col gap-2.5 p-2.5"
            >
              <StackedPreview docs={catDocs} />
              <div className="flex items-start justify-between gap-1 px-0.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: cat.color }} />
                    <span className="truncate text-[13px] font-medium">{cat.name}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
                    {catDocs.length} 篇
                    {boundIds.length > 0 && ` · 已绑 ${boundIds.length} 个应用`}
                  </div>
                </div>
                {!cat.isSystem && (
                  <button
                    type="button"
                    aria-label="编辑分类"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditCatId(cat.id);
                      setEditName(cat.name);
                    }}
                    className="rounded-[6px] p-1 opacity-55 hover:opacity-100"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Filter by source */}
      <section className="mt-6">
        <div className="mb-2 text-[11px] font-medium" style={{ color: 'var(--sg-text-muted)' }}>
          按来源筛选
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sourceApps.map((app) => (
            <button
              key={app.id}
              type="button"
              onClick={() => {
                actions.setSelectedCategoryId(null);
                actions.setOnlyStarred(false);
                actions.setSelectedAppId(app.id);
                onJumpToGallery();
              }}
              className="inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-xs font-medium"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: app.brandColor }} />
              {app.name}
            </button>
          ))}
        </div>
      </section>

      {/* New Category Sheet */}
      {newOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setNewOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateCat(e)}
            onClick={(e) => e.stopPropagation()}
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">新建分类</div>
              <button type="button" aria-label="关闭" onClick={() => setNewOpen(false)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="分类名称"
              className="w-full rounded-[8px] border px-3 py-2 text-xs outline-none"
              style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
            />
            <div className="flex gap-2.5">
              {CATEGORY_PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`选择颜色 ${c}`}
                  onClick={() => setColor(c)}
                  className="h-6 w-6 rounded-full"
                  style={{
                    background: c,
                    boxShadow: color === c ? `0 0 0 2px var(--sg-surface), 0 0 0 3.5px ${c}` : 'none',
                  }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="w-full rounded-[8px] py-2 text-xs font-medium"
              style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
            >
              创建
            </button>
          </form>
        </div>
      )}

      {/* Edit / Delete Category Sheet */}
      {editingCat && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setEditCatId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">编辑分类</div>
              <button type="button" aria-label="关闭" onClick={() => setEditCatId(null)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="flex-1 rounded-[8px] border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
              />
              <button
                type="button"
                onClick={async () => {
                  if (editName.trim()) {
                    await actions.updateCategory(editingCat.id, { name: editName.trim() });
                  }
                  setEditCatId(null);
                }}
                className="rounded-[8px] px-4 py-2 text-xs font-medium"
                style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
              >
                保存
              </button>
            </div>
            <button
              type="button"
              onClick={async () => {
                await actions.deleteCategory(editingCat.id);
                setEditCatId(null);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
              style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除分类（文档保留在未分类）
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
