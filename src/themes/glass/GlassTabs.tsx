import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  MoreHorizontal,
  Plus,
  Sparkles,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  AI_APP_REGISTRY,
  getAppDescriptor,
  INBOX_CATEGORY_ID,
  PRIMARY_AI_APPS,
} from '../../core/binding/aiRegistry';
import type { AiConversationBinding, AppController, BindingLevel, HtmlDocument } from '../../core/types';
import { CATEGORY_PRESET_COLORS, formatRelTime, hexToRgba } from './format';
import { SemanticCover, StackedFanPreview } from './SemanticCover';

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
  const hasFilter = Boolean(state.selectedCategoryId || state.selectedAppId || state.onlyStarred || state.searchQuery.trim());
  const heroDoc = !hasFilter && docs.length > 0 ? docs[0] : null;
  const gridDocs = heroDoc ? docs.slice(1) : docs;

  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of state.documents) {
      m.set(d.categoryId, (m.get(d.categoryId) ?? 0) + 1);
    }
    return m;
  }, [state.documents]);

  const startPress = (doc: HtmlDocument) => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current);
    longPressRef.current = window.setTimeout(() => {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(10);
        } catch {
          // Ignore restricted vibrate
        }
      }
      setActionDoc(doc);
    }, 380);
  };

  const cancelPress = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  const activeApp = state.selectedAppId ? getAppDescriptor(state.selectedAppId) : null;

  return (
    <div className="relative z-10 mx-auto max-w-2xl px-4 sg-feed-bottom-pad">
      {/* Lightweight header */}
      <header
        className="flex h-12 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <div className="flex items-center gap-2">
          <h1 className="text-[21px] font-bold tracking-tight">HTML Vault</h1>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums"
            style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
          >
            {state.documents.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="sg-chip inline-flex h-8 items-center gap-1 px-3 text-[11px] font-semibold"
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--sg-accent)' }} />
            接收
          </button>
          <button
            type="button"
            aria-label="更多设置"
            onClick={onOpenMenu}
            className="sg-chip flex h-8 w-8 items-center justify-center"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Horizontal filter pills (strictly NO backdrop-filter) */}
      <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-2">
        <button
          type="button"
          onClick={() => {
            actions.setSelectedCategoryId(null);
            actions.setSelectedAppId(null);
            actions.setOnlyStarred(false);
          }}
          className={`sg-chip shrink-0 px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
            !state.selectedCategoryId && !state.selectedAppId && !state.onlyStarred
              ? 'sg-chip-active'
              : ''
          }`}
        >
          全部 {state.documents.length}
        </button>

        <button
          type="button"
          onClick={() => {
            actions.setSelectedCategoryId(null);
            actions.setOnlyStarred(!state.onlyStarred);
          }}
          className={`sg-chip inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-xs font-semibold ${
            state.onlyStarred ? 'sg-chip-active' : ''
          }`}
        >
          <Star className={`h-3 w-3 ${state.onlyStarred ? 'fill-current' : ''}`} />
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
              className={`sg-chip inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tabular-nums ${
                active ? 'sg-chip-active' : ''
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: active ? '#ffffff' : cat.color }}
              />
              {cat.name}
              <span className="opacity-70">{categoryCounts.get(cat.id) ?? 0}</span>
            </button>
          );
        })}

        {activeApp && (
          <button
            type="button"
            onClick={() => actions.setSelectedAppId(null)}
            className="sg-chip inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-xs font-semibold"
            style={{
              background: hexToRgba(activeApp.brandColor, 0.16),
              color: activeApp.brandColor,
              borderColor: 'transparent',
            }}
          >
            {activeApp.name}
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Empty state */}
      {docs.length === 0 ? (
        <div className="sg-card mt-6 flex flex-col items-center justify-center px-6 py-14 text-center">
          <Sparkles className="mb-3 h-7 w-7 opacity-65" style={{ color: 'var(--sg-accent)' }} />
          <p className="text-sm font-semibold">这里还没有匹配的 HTML</p>
          <p className="mt-1 max-w-xs text-xs leading-relaxed" style={{ color: 'var(--sg-text-muted)' }}>
            在其他 App 点击「用其他应用打开」即可保存并全屏浏览，也可点上方「接收」体验多 AI 模拟。
          </p>
          {hasFilter ? (
            <button
              type="button"
              onClick={() => {
                actions.setSearchQuery('');
                actions.setSelectedCategoryId(null);
                actions.setSelectedAppId(null);
                actions.setOnlyStarred(false);
              }}
              className="mt-4 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
            >
              清空筛选
            </button>
          ) : (
            <button
              type="button"
              onClick={() => actions.setSimulatorOpen(true)}
              className="mt-4 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
            >
              导入 / 模拟捕获
            </button>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-3">
          {/* Hero spotlight card */}
          {heroDoc && (
            <article
              role="button"
              tabIndex={0}
              onClick={() => void actions.openDocument(heroDoc.id)}
              onKeyDown={(e) => e.key === 'Enter' && void actions.openDocument(heroDoc.id)}
              onTouchStart={() => startPress(heroDoc)}
              onTouchEnd={cancelPress}
              onTouchMove={cancelPress}
              className="sg-card cursor-pointer p-2.5 select-none"
            >
              <SemanticCover cover={heroDoc.cover} title={heroDoc.title} aspect="hero" starred={heroDoc.starred} />
              <div className="flex items-start justify-between gap-2 px-1 pt-2.5 pb-1">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[15px] font-semibold">{heroDoc.title}</h2>
                  <div
                    className="mt-1 flex items-center gap-1.5 text-[11px] font-medium"
                    style={{ color: 'var(--sg-text-muted)' }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: getAppDescriptor(heroDoc.sourceAppId).brandColor }}
                    />
                    <span className="truncate">
                      {getAppDescriptor(heroDoc.sourceAppId).name}
                      {heroDoc.bindingLevel ? ` · 自动归类` : ''}
                    </span>
                    <span className="opacity-50">·</span>
                    <span className="shrink-0 tabular-nums">{formatRelTime(heroDoc.updatedAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="卡片菜单"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActionDoc(heroDoc);
                  }}
                  className="rounded-full p-1.5 opacity-60 hover:opacity-100"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            </article>
          )}

          {/* 2-column 4:3 visual card masonry */}
          <div className="grid grid-cols-2 gap-3">
            {gridDocs.map((doc) => {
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
                  <SemanticCover cover={doc.cover} title={doc.title} aspect="card" starred={doc.starred} />
                  <div className="flex flex-1 flex-col justify-between px-1 pt-2 pb-0.5">
                    <h3 className="line-clamp-2 text-[13px] leading-snug font-semibold">
                      {doc.title}
                    </h3>
                    <div
                      className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] font-medium"
                      style={{ color: 'var(--sg-text-muted)' }}
                    >
                      <span className="flex min-w-0 items-center gap-1">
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
        </div>
      )}

      {/* Long-press / quick card actions sheet */}
      {actionDoc && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setActionDoc(null)}
        >
          <div
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="truncate text-sm font-semibold">{actionDoc.title}</div>
              <button type="button" aria-label="关闭" onClick={() => setActionDoc(null)} className="p-1 opacity-70">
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
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold"
                    style={
                      active
                        ? { background: cat.color, color: '#fff' }
                        : { background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }
                    }
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: active ? '#fff' : cat.color }}
                    />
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
                className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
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
                className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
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
                className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
                style={{ background: 'rgba(225,29,72,0.12)', color: 'var(--sg-danger)' }}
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

  const activeChannels = useMemo(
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
    <div className="relative z-10 mx-auto max-w-2xl px-4 sg-feed-bottom-pad">
      <header
        className="flex h-12 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <div>
          <h1 className="text-[21px] font-bold tracking-tight">AI 对话绑定</h1>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
          style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
        >
          <Plus className="h-3.5 w-3.5" /> 新建
        </button>
      </header>
      <p className="mt-0.5 text-xs" style={{ color: 'var(--sg-text-muted)' }}>
        绑定的 AI 对话再次导出 HTML 将自动归类保存，零选类阻断。
      </p>

      {/* L3 Active Session Channels */}
      <section className="mt-4 space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--sg-text-muted)' }}>
            活跃会话通道 · L3（当前正在聊）
          </span>
          <span className="text-[10.5px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
            {activeChannels.filter((b) => b.enabled).length} 启用
          </span>
        </div>

        {activeChannels.length === 0 ? (
          <div className="sg-card p-5 text-center text-xs" style={{ color: 'var(--sg-text-muted)' }}>
            还没有置顶 AI 会话通道，点右上角「新建」或首次保存时勾选绑定。
          </div>
        ) : (
          activeChannels.map((b) => {
            const app = getAppDescriptor(b.appId);
            const cat = state.categories.find((c) => c.id === b.categoryId);
            return (
              <div
                key={b.id}
                className="sg-card p-3.5"
                style={{
                  borderColor: b.enabled ? hexToRgba(app.brandColor, 0.34) : 'var(--sg-card-border)',
                }}
              >
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xs font-bold"
                    style={{
                      background: hexToRgba(app.brandColor, 0.14),
                      color: app.brandColor,
                    }}
                  >
                    {app.shortCode}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">{app.name}</span>
                      <span className="truncate text-xs" style={{ color: 'var(--sg-text-muted)' }}>
                        · {b.label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                      <span>自动归入</span>
                      <button
                        type="button"
                        onClick={() => setEditTarget(b)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold"
                        style={{ background: hexToRgba(cat?.color ?? '#64748b', 0.14), color: 'var(--sg-text)' }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ background: cat?.color ?? '#64748b' }}
                        />
                        {cat?.name ?? '未分类'}
                      </button>
                      <span className="tabular-nums">命中 {b.hitCount}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={b.enabled}
                    onClick={() => void actions.toggleBindingEnabled(b.id)}
                    className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
                    style={{ background: b.enabled ? app.brandColor : 'var(--sg-hairline)' }}
                  >
                    <span
                      className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
                      style={{
                        left: '2px',
                        transform: b.enabled ? 'translateX(20px)' : 'translateX(0)',
                      }}
                    />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* L1 / L2 exact & keyword rules */}
      <section className="mt-5 space-y-2.5">
        <div className="px-0.5 text-[11px] font-semibold tracking-wide" style={{ color: 'var(--sg-text-muted)' }}>
          精确与关键词规则 · L1 / L2
        </div>
        {rules.length === 0 ? (
          <div className="sg-card p-5 text-center text-xs" style={{ color: 'var(--sg-text-muted)' }}>
            暂无 L1/L2 规则。
          </div>
        ) : (
          rules.map((b) => {
            const app = getAppDescriptor(b.appId);
            const cat = state.categories.find((c) => c.id === b.categoryId);
            return (
              <div key={b.id} className="sg-card flex items-center gap-3 p-3">
                <span
                  className="shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-bold"
                  style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
                >
                  {b.level}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: app.brandColor }}
                    />
                    <span className="truncate text-xs font-semibold">
                      {app.name} · {b.label}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                    → {cat?.name ?? '未分类'}
                    {b.titleKeywords?.length ? ` · 含 ${b.titleKeywords.join(' / ')}` : ''}
                    {b.conversationKey ? ` · ID:${b.conversationKey.slice(0, 10)}` : ''}
                    {' · '}命中 {b.hitCount}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void actions.toggleBindingEnabled(b.id)}
                  className="rounded-full px-2.5 py-1 text-[10.5px] font-semibold"
                  style={
                    b.enabled
                      ? { background: hexToRgba(app.brandColor, 0.14), color: app.brandColor }
                      : { background: 'var(--sg-hairline)', color: 'var(--sg-text-muted)' }
                  }
                >
                  {b.enabled ? '启用' : '暂停'}
                </button>
                <button
                  type="button"
                  aria-label="编辑规则"
                  onClick={() => setEditTarget(b)}
                  className="rounded-full p-1 opacity-60 hover:opacity-100"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            );
          })
        )}
      </section>

      {/* Intent Simulator quick trigger */}
      <button
        type="button"
        onClick={() => actions.setSimulatorOpen(true)}
        className="sg-card mt-5 flex w-full items-center justify-center gap-2 py-3 text-xs font-semibold"
        style={{ color: 'var(--sg-accent)' }}
      >
        <Zap className="h-4 w-4" />
        打开多 AI 应用 Intent 模拟器实测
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
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">新建 AI 对话绑定</div>
              <button type="button" aria-label="关闭" onClick={() => setCreateOpen(false)} className="p-1 opacity-70">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={newAppId}
                onChange={(e) => setNewAppId(e.target.value)}
                className="rounded-2xl border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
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
                className="rounded-2xl border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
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

            <div className="flex gap-1.5">
              {(['L3', 'L2', 'L1'] as BindingLevel[]).map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => setNewLevel(lv)}
                  className="flex-1 rounded-full py-1.5 text-xs font-semibold"
                  style={
                    newLevel === lv
                      ? { background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }
                      : { background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }
                  }
                >
                  {lv === 'L3' ? 'L3 活跃会话' : lv === 'L2' ? 'L2 关键词' : 'L1 精确ID'}
                </button>
              ))}
            </div>

            <input
              required
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="规则备注名（如：数据可视化对话）"
              className="w-full rounded-2xl border px-3 py-2 text-xs outline-none"
              style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
            />

            {newLevel !== 'L3' && (
              <input
                value={newPattern}
                onChange={(e) => setNewPattern(e.target.value)}
                placeholder={newLevel === 'L1' ? '对话 ID 或分享 UUID' : '关键词，空格或逗号分隔'}
                className="w-full rounded-2xl border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
              />
            )}

            <button
              type="submit"
              className="w-full rounded-full py-2.5 text-xs font-semibold"
              style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
            >
              创建并启用
            </button>
          </form>
        </div>
      )}

      {/* Quick Edit Binding Sheet */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setEditTarget(null)}
        >
          <div
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">
                {getAppDescriptor(editTarget.appId).name} · {editTarget.label}
              </div>
              <button type="button" aria-label="关闭" onClick={() => setEditTarget(null)} className="p-1 opacity-70">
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
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold"
                      style={
                        active
                          ? { background: cat.color, color: '#fff' }
                          : { background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }
                      }
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: active ? '#fff' : cat.color }}
                      />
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
              className="flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
              style={{ background: 'rgba(225,29,72,0.12)', color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              解除绑定
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                                3. Spaces Tab                               */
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
    () => AI_APP_REGISTRY.filter((a) => a.kind === 'ai' || a.id === 'wechat' || a.id === 'qq' || a.id === 'browser'),
    []
  );

  const handleCreateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await actions.createCategory(name.trim(), color, 'folder');
    setName('');
    setNewOpen(false);
  };

  const inboxCount = (docsByCat.get(INBOX_CATEGORY_ID) ?? []).length;
  const starredCount = state.documents.filter((d) => d.starred).length;
  const editingCat = state.categories.find((c) => c.id === editCatId) ?? null;

  return (
    <div className="relative z-10 mx-auto max-w-2xl px-4 sg-feed-bottom-pad">
      <header
        className="flex h-12 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        <h1 className="text-[21px] font-bold tracking-tight">分类空间</h1>
        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
          style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
        >
          <Plus className="h-3.5 w-3.5" /> 新建
        </button>
      </header>

      {/* Stacked card category grid */}
      <div className="mt-3 grid grid-cols-2 gap-3">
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
              className="sg-card relative flex cursor-pointer flex-col gap-2.5 p-3"
              style={{ borderColor: hexToRgba(cat.color, 0.24) }}
            >
              <StackedFanPreview docs={catDocs} color={cat.color} />
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: cat.color }} />
                    <span className="truncate text-[13px] font-semibold">{cat.name}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[10.5px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
                    <span>{catDocs.length} 篇</span>
                    {boundIds.length > 0 && (
                      <>
                        <span>·</span>
                        <span>
                          {boundIds
                            .slice(0, 2)
                            .map((id) => getAppDescriptor(id).shortCode)
                            .join(' ')}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                {!cat.isSystem && (
                  <button
                    type="button"
                    aria-label="管理分类"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditCatId(cat.id);
                      setEditName(cat.name);
                    }}
                    className="rounded-full p-1 opacity-60 hover:opacity-100"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="flex min-h-[126px] flex-col items-center justify-center gap-1.5 rounded-[20px] border border-dashed text-xs font-medium"
          style={{ borderColor: 'var(--sg-hairline)', color: 'var(--sg-text-muted)' }}
        >
          <Plus className="h-5 w-5" />
          新建分类
        </button>
      </div>

      {/* Quick filters */}
      <section className="mt-5">
        <div className="mb-2 px-0.5 text-[11px] font-semibold" style={{ color: 'var(--sg-text-muted)' }}>
          快捷筛选
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              actions.setOnlyStarred(false);
              actions.setSelectedAppId(null);
              actions.setSelectedCategoryId(INBOX_CATEGORY_ID);
              onJumpToGallery();
            }}
            className="sg-chip px-3.5 py-2 text-xs font-semibold tabular-nums"
          >
            未分类 ({inboxCount})
          </button>
          <button
            type="button"
            onClick={() => {
              actions.setSelectedCategoryId(null);
              actions.setSelectedAppId(null);
              actions.setOnlyStarred(true);
              onJumpToGallery();
            }}
            className="sg-chip inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold tabular-nums"
          >
            <Star className="h-3 w-3 text-amber-400 fill-amber-400" />
            星标 ({starredCount})
          </button>
        </div>
      </section>

      {/* Filter by AI / relay source */}
      <section className="mt-5">
        <div className="mb-2 px-0.5 text-[11px] font-semibold" style={{ color: 'var(--sg-text-muted)' }}>
          按来源筛选
        </div>
        <div className="flex flex-wrap gap-2">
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
              className="sg-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold"
            >
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold text-white"
                style={{ background: app.brandColor }}
              >
                {app.shortCode}
              </span>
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
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">新建分类空间</div>
              <button type="button" aria-label="关闭" onClick={() => setNewOpen(false)} className="p-1 opacity-70">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：AI 图表 / 前端参考 / 学习卡"
              className="w-full rounded-2xl border px-3 py-2.5 text-xs outline-none"
              style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
            />
            <div className="flex gap-2">
              {CATEGORY_PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`选择颜色 ${c}`}
                  onClick={() => setColor(c)}
                  className="h-7 w-7 rounded-full transition-transform"
                  style={{
                    background: c,
                    transform: color === c ? 'scale(1.18)' : 'scale(1)',
                    boxShadow: color === c ? `0 0 0 2px var(--sg-card-bg), 0 0 0 4px ${c}` : 'none',
                  }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="w-full rounded-full py-2.5 text-xs font-semibold"
              style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
            >
              创建分类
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
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg space-y-3 rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">编辑分类</div>
              <button type="button" aria-label="关闭" onClick={() => setEditCatId(null)} className="p-1 opacity-70">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="flex-1 rounded-2xl border px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--sg-card-bg)', borderColor: 'var(--sg-hairline)', color: 'var(--sg-text)' }}
              />
              <button
                type="button"
                onClick={async () => {
                  if (editName.trim()) {
                    await actions.updateCategory(editingCat.id, { name: editName.trim() });
                  }
                  setEditCatId(null);
                }}
                className="rounded-full px-4 py-2 text-xs font-semibold"
                style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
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
              className="flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
              style={{ background: 'rgba(225,29,72,0.12)', color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除分类（文档自动保留在未分类）
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
