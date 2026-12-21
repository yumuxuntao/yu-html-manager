import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  FolderInput,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_APP_REGISTRY,
  INBOX_CATEGORY_ID,
  getAppDescriptor,
} from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import { sanitizeCoverImageUrl } from '../../core/html';
import type { AppController, HtmlDocument } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useLongPress } from '../../shared/useLongPress';
import { CATEGORY_PRESET_COLORS, formatRelTime } from './format';
import { SemanticCover, StackedPreview } from './SemanticCover';

/* -------------------------------------------------------------------------- */
/*                                1. Gallery Tab                              */
/* -------------------------------------------------------------------------- */

interface GalleryTabProps {
  controller: AppController;
  onOpenMenu: () => void;
  onExitCategoryFilter?: () => void;
}

export const GalleryTab: React.FC<GalleryTabProps> = ({
  controller,
  onOpenMenu,
  onExitCategoryFilter,
}) => {
  const { state, actions } = controller;
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [creatingMoveCat, setCreatingMoveCat] = useState(false);
  const [newMoveCatName, setNewMoveCatName] = useState('');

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

  const sortedCategories = useMemo(
    () =>
      [...state.categories].sort((a, b) => {
        if (a.id === INBOX_CATEGORY_ID) return 1;
        if (b.id === INBOX_CATEGORY_ID) return -1;
        return a.sortOrder - b.sortOrder;
      }),
    [state.categories]
  );

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchMoveOpen(false);
    setBatchDeleteConfirm(false);
    setBatchBusy(false);
    setCreatingMoveCat(false);
    setNewMoveCatName('');
  };

  useBackHandler(batchMode, () => { if (!batchBusy) exitBatchMode(); }, BACK_PRIORITY.BATCH_MODE);
  useBackHandler(
    batchMoveOpen,
    () => {
      if (!batchBusy) {
        setBatchMoveOpen(false);
        setCreatingMoveCat(false);
        setNewMoveCatName('');
      }
    },
    BACK_PRIORITY.SHEET
  );
  useBackHandler(
    batchDeleteConfirm,
    () => { if (!batchBusy) setBatchDeleteConfirm(false); },
    BACK_PRIORITY.MODAL
  );

  const enterBatchModeWith = (docId: string) => {
    setBatchMode(true);
    setSelectedIds(new Set([docId]));
  };

  const { getBindProps, consumeSuppressedClick } = useLongPress<string>(enterBatchModeWith, {
    enabled: !batchMode,
  });

  // Prune off-filter / deleted selections so hidden cards can never be deleted unseen
  useEffect(() => {
    if (!batchMode) return;
    if (state.documents.length === 0) {
      exitBatchMode();
      return;
    }
    const visible = new Set(docs.map((d) => d.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visible.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [batchMode, state.documents.length, docs]);

  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !batchMoveOpen &&
        !batchDeleteConfirm &&
        !batchBusy &&
        !state.simulatorOpen &&
        !state.backupModalOpen &&
        !state.guideModalOpen
      ) {
        exitBatchMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    batchMode,
    batchMoveOpen,
    batchDeleteConfirm,
    batchBusy,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
  ]);

  const toggleSelectDoc = (docId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const visibleDocIds = useMemo(() => docs.map((d) => d.id), [docs]);
  const allVisibleSelected =
    visibleDocIds.length > 0 && visibleDocIds.every((id) => selectedIds.has(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(visibleDocIds));
  };

  const activeApp = state.selectedAppId ? getAppDescriptor(state.selectedAppId) : null;

  return (
    <div className="sg-feed-bottom-pad mx-auto w-full max-w-5xl px-4">
      {/* Comfortable 56px mobile header — transforms into multi-select edit bar */}
      <header
        className="flex h-14 items-center justify-between"
        style={{ marginTop: 'var(--hv-safe-top)' }}
      >
        {batchMode ? (
          <>
            <button
              type="button"
              onClick={exitBatchMode}
              className="-ml-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium"
              style={{ color: 'var(--sg-text-secondary)' }}
            >
              取消
            </button>
            <span className="text-[16px] font-semibold tabular-nums">
              已选 {selectedIds.size} 项
            </span>
            <button
              type="button"
              disabled={visibleDocIds.length === 0}
              onClick={toggleSelectAllVisible}
              className="-mr-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium disabled:opacity-40"
              style={{ color: 'var(--sg-text)' }}
            >
              {allVisibleSelected ? '取消全选' : '全选'}
            </button>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-1.5">
              {(state.selectedCategoryId || state.selectedAppId || state.onlyStarred) &&
                onExitCategoryFilter && (
                  <button
                    type="button"
                    aria-label="返回分类"
                    onClick={onExitCategoryFilter}
                    className="-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                    style={{ color: 'var(--sg-text)' }}
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                )}
              <div className="flex min-w-0 items-baseline gap-2">
                <h1 className="truncate text-[20px] font-bold tracking-tight">
                  {state.selectedCategoryId
                    ? state.categories.find((c) => c.id === state.selectedCategoryId)?.name ?? "Yu's HTML"
                    : state.onlyStarred
                      ? '星标'
                      : activeApp
                        ? activeApp.name
                        : "Yu's HTML"}
                </h1>
                <span className="shrink-0 text-[13.5px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
                  {state.selectedCategoryId || state.selectedAppId || state.onlyStarred
                    ? docs.length
                    : state.documents.length}
                </span>
              </div>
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
          </>
        )}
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
          <p className="text-sm font-medium">没有匹配的文档</p>
          <p className="mt-1 max-w-xs text-xs" style={{ color: 'var(--sg-text-muted)' }}>
            支持 HTML、PDF 与 Word 文档，从其他应用分享打开或点右上角「导入」。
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
            const docFormat = getDocumentFormat(doc);
            const formatMeta = docFormat !== 'html' ? getFormatMeta(docFormat) : null;
            const checked = selectedIds.has(doc.id);
            return (
              <article
                key={doc.id}
                role="button"
                tabIndex={0}
                aria-pressed={batchMode ? checked : undefined}
                {...getBindProps(doc.id)}
                onClick={() => {
                  if (consumeSuppressedClick()) return;
                  if (batchMode) toggleSelectDoc(doc.id);
                  else void actions.openDocument(doc.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (batchMode) toggleSelectDoc(doc.id);
                    else void actions.openDocument(doc.id);
                  }
                }}
                className="sg-card relative flex cursor-pointer flex-col p-2 select-none"
                style={{
                  WebkitTouchCallout: 'none',
                  borderColor: batchMode && checked ? 'var(--sg-primary)' : undefined,
                  boxShadow: batchMode && checked ? '0 0 0 1.5px var(--sg-primary)' : undefined,
                }}
              >
                {batchMode && (
                  <span
                    className="absolute left-3.5 top-3.5 z-10 flex h-6 w-6 items-center justify-center rounded-full border shadow-sm transition-colors"
                    style={
                      checked
                        ? {
                            background: 'var(--sg-primary)',
                            borderColor: 'var(--sg-primary)',
                            color: 'var(--sg-primary-fg)',
                          }
                        : {
                            background: 'var(--sg-surface)',
                            borderColor: 'var(--sg-border)',
                          }
                    }
                  >
                    {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.6} />}
                  </span>
                )}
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
                      {formatMeta ? (
                        <span
                          className="shrink-0 rounded px-1.5 py-[1px] text-[9.5px] font-semibold tracking-wide"
                          style={{ backgroundColor: formatMeta.badgeBg, color: formatMeta.badgeColor }}
                        >
                          {formatMeta.label}
                        </span>
                      ) : (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: app.brandColor }}
                        />
                      )}
                      <span className="truncate">
                        {docFormat === 'pdf' && doc.pageCount ? `${doc.pageCount} 页 · ${app.name}` : app.name}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatRelTime(doc.updatedAt)}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Opaque bottom edit toolbar (cleanly covers z-30 bottom nav with zero ghost bleed-through) */}
      {batchMode && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t"
          style={{
            background: 'var(--sg-surface)',
            borderColor: 'var(--sg-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
          }}
        >
          <div className="mx-auto flex h-16 max-w-md items-stretch px-4">
            <button
              type="button"
              disabled={selectedIds.size === 0 || batchBusy}
              onClick={() => setBatchMoveOpen(true)}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium transition-opacity active:opacity-70 disabled:opacity-35"
              style={{ color: 'var(--sg-text)' }}
            >
              <FolderInput className="h-[22px] w-[22px]" />
              <span>移到分类</span>
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0 || batchBusy}
              onClick={() => setBatchDeleteConfirm(true)}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium transition-opacity active:opacity-70 disabled:opacity-35"
              style={{ color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-[22px] w-[22px]" />
              <span>删除</span>
            </button>
          </div>
        </div>
      )}

      {/* Batch move category sheet */}
      {batchMoveOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => {
            if (batchBusy) return;
            setBatchMoveOpen(false);
            setCreatingMoveCat(false);
            setNewMoveCatName('');
          }}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-3xl px-5 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="text-[16px] font-semibold">移动 {selectedIds.size} 篇文档到分类</div>
              <button
                type="button"
                aria-label="关闭"
                disabled={batchBusy}
                onClick={() => {
                  setBatchMoveOpen(false);
                  setCreatingMoveCat(false);
                  setNewMoveCatName('');
                }}
                className="flex h-10 w-10 items-center justify-center rounded-full opacity-70 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[45dvh] space-y-1.5 overflow-y-auto no-scrollbar">
              {sortedCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  disabled={batchBusy}
                  onClick={async () => {
                    if (batchBusy) return;
                    const ids = Array.from(selectedIds);
                    setBatchBusy(true);
                    try {
                      if (ids.length > 0) {
                        await actions.batchMoveDocuments(ids, cat.id);
                      }
                    } finally {
                      exitBatchMode();
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-[15px] font-medium active:opacity-75 disabled:opacity-45"
                  style={{ background: 'var(--sg-bg-subtle)' }}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: cat.color }} />
                  <span className="flex-1 truncate">{cat.name}</span>
                </button>
              ))}
              {!creatingMoveCat ? (
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={() => setCreatingMoveCat(true)}
                  className="flex min-h-[48px] w-full items-center gap-2.5 rounded-xl px-3.5 text-[15px] font-medium disabled:opacity-45"
                  style={{ color: 'var(--sg-text-secondary)' }}
                >
                  <Plus className="h-5 w-5" />
                  新建分类并移入
                </button>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const trimmed = newMoveCatName.trim();
                    if (!trimmed || batchBusy) return;
                    const ids = Array.from(selectedIds);
                    setBatchBusy(true);
                    try {
                      const created = await actions.createCategory(
                        trimmed,
                        CATEGORY_PRESET_COLORS[state.categories.length % CATEGORY_PRESET_COLORS.length],
                        'folder'
                      );
                      if (ids.length > 0) {
                        await actions.batchMoveDocuments(ids, created.id);
                      }
                    } finally {
                      exitBatchMode();
                    }
                  }}
                  className="flex gap-2 pt-1"
                >
                  <input
                    autoFocus
                    maxLength={24}
                    disabled={batchBusy}
                    value={newMoveCatName}
                    onChange={(e) => setNewMoveCatName(e.target.value)}
                    placeholder="新分类名称"
                    className="h-11 min-w-0 flex-1 rounded-xl border px-3 text-[15px] outline-none"
                    style={{ background: 'var(--sg-bg)', borderColor: 'var(--sg-border)', color: 'var(--sg-text)' }}
                  />
                  <button
                    type="submit"
                    disabled={!newMoveCatName.trim() || batchBusy}
                    className="h-11 shrink-0 rounded-xl px-4 text-[14.5px] font-medium disabled:opacity-40"
                    style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
                  >
                    {batchBusy ? '处理中…' : '创建'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Batch delete confirmation */}
      {batchDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-5"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => {
            if (!batchBusy) setBatchDeleteConfirm(false);
          }}
        >
          <div
            className="sg-sheet w-full max-w-sm rounded-2xl border p-5"
            style={{ borderColor: 'var(--sg-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[16px] font-semibold">删除所选 {selectedIds.size} 篇文档？</h3>
            <p className="mt-1.5 text-[14px]" style={{ color: 'var(--sg-text-secondary)' }}>
              删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setBatchDeleteConfirm(false)}
                className="h-10 rounded-xl px-4 text-[14.5px] disabled:opacity-40"
                style={{ color: 'var(--sg-text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={async () => {
                  if (batchBusy) return;
                  const ids = Array.from(selectedIds);
                  setBatchBusy(true);
                  try {
                    if (ids.length > 0) {
                      await actions.batchDeleteDocuments(ids);
                    }
                  } finally {
                    exitBatchMode();
                  }
                }}
                className="h-10 rounded-xl px-5 text-[14.5px] font-medium text-white disabled:opacity-50"
                style={{ background: 'var(--sg-danger)' }}
              >
                {batchBusy ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                               2. Categories Tab                            */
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

  useBackHandler(newOpen, () => setNewOpen(false), BACK_PRIORITY.MODAL);
  useBackHandler(Boolean(editCatId), () => setEditCatId(null), BACK_PRIORITY.MODAL);

  const docsByCat = useMemo(() => {
    const map = new Map<string, HtmlDocument[]>();
    for (const d of state.documents) {
      const list = map.get(d.categoryId) ?? [];
      list.push(d);
      map.set(d.categoryId, list);
    }
    return map;
  }, [state.documents]);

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
                  actions.setOnlyStarred(false);
                  actions.setSelectedAppId(null);
                  actions.setSelectedCategoryId(cat.id);
                  onJumpToGallery();
                }
              }}
              className="sg-card flex cursor-pointer flex-col gap-2.5 p-2.5"
            >
              {(() => {
                const coverUrl = sanitizeCoverImageUrl(cat.coverImage);
                if (coverUrl) {
                  return (
                    <div
                      className="aspect-[16/10] w-full overflow-hidden rounded-[8px] border"
                      style={{ borderColor: 'var(--sg-border)' }}
                    >
                      <img
                        src={coverUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  );
                }
                return <StackedPreview docs={catDocs} />;
              })()}
              <div className="flex items-start justify-between gap-1 px-0.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: cat.color }} />
                    <span className="truncate text-[13px] font-medium">{cat.name}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--sg-text-muted)' }}>
                    {catDocs.length} 篇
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
