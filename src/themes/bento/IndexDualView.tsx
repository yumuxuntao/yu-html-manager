import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_APP_REGISTRY,
  INBOX_CATEGORY_ID,
  getAppDescriptor,
} from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type { AppController } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useLongPress } from '../../shared/useLongPress';
import { AiBadge } from './components/AiBadge';
import {
  BentoBatchEditHeader,
  BentoBatchEditOverlays,
  BentoSelectDot,
} from './components/BatchEditOverlays';
import {
  CATEGORY_COLOR_SWATCHES,
  findCategoryName,
  formatRelativeTime,
  getCategoryDocStats,
  getSortedCategories,
} from './helpers';

interface IndexDualViewProps {
  controller: AppController;
  mode: 'categories' | 'channels';
  onModeChange: (mode: 'categories' | 'channels') => void;
}

export const IndexDualView: React.FC<IndexDualViewProps> = ({
  controller,
  mode,
  onModeChange,
}) => {
  const { state, actions } = controller;
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [localFilter, setLocalFilter] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>(CATEGORY_COLOR_SWATCHES[0]);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);

  const hasDocFilter =
    state.selectedCategoryId !== null || state.selectedAppId !== null || state.onlyStarred;

  useBackHandler(
    hasDocFilter,
    () => {
      actions.setSelectedCategoryId(null);
      actions.setSelectedAppId(null);
      actions.setOnlyStarred(false);
    },
    BACK_PRIORITY.SUB_VIEW
  );
  useBackHandler(
    !hasDocFilter && mode === 'categories' && creatingCat,
    () => setCreatingCat(false),
    BACK_PRIORITY.SUB_VIEW
  );

  useEffect(() => {
    if (hasDocFilter || mode !== 'categories') {
      setCreatingCat(false);
    }
  }, [hasDocFilter, mode]);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchMoveOpen(false);
    setBatchDeleteConfirm(false);
  };

  const { getBindProps, consumeSuppressedClick } = useLongPress<string>(
    (docId) => {
      setBatchMode(true);
      setSelectedIds(new Set([docId]));
    },
    { enabled: hasDocFilter && !batchMode }
  );

  useEffect(() => {
    if (!hasDocFilter && batchMode) {
      exitBatchMode();
    }
  }, [hasDocFilter, batchMode]);

  useEffect(() => {
    if (!batchMode) return;
    if (state.filteredDocuments.length === 0) {
      exitBatchMode();
      return;
    }
    const existing = new Set(state.filteredDocuments.map((d) => d.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [batchMode, state.filteredDocuments]);

  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !batchMoveOpen &&
        !batchDeleteConfirm &&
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

  const catStats = useMemo(
    () => getCategoryDocStats(state.documents, state.categories),
    [state.documents, state.categories]
  );

  const sortedCategories = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    return getSortedCategories(state.categories).filter((c) =>
      q ? c.name.toLowerCase().includes(q) : true
    );
  }, [state.categories, localFilter]);

  const channelEntries = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    const list = AI_APP_REGISTRY.filter((app) => app.id !== 'unknown').map((app) => {
      const appDocs = state.documents.filter((d) => d.sourceAppId === app.id);
      return {
        app,
        docCount: appDocs.length,
      };
    });
    return list.filter((e) =>
      q ? e.app.name.toLowerCase().includes(q) : true
    );
  }, [state.documents, localFilter]);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    await actions.createCategory(trimmed, newCatColor);
    setNewCatName('');
    setCreatingCat(false);
  };

  // Filtered Document List
  if (hasDocFilter) {
    const activeLabel = state.selectedCategoryId
      ? findCategoryName(state.categories, state.selectedCategoryId)
      : state.selectedAppId
        ? getAppDescriptor(state.selectedAppId).name
        : '星标';
    const docs = state.filteredDocuments;
    const isInboxView = state.selectedCategoryId === INBOX_CATEGORY_ID;
    const docIds = docs.map((d) => d.id);
    const allSelected = docIds.length > 0 && docIds.every((id) => selectedIds.has(id));

    return (
      <div className="space-y-3 px-3.5 pb-5 pt-3">
        {batchMode ? (
          <BentoBatchEditHeader
            selectedCount={selectedIds.size}
            allSelected={allSelected}
            canSelectAll={docIds.length > 0}
            onCancel={exitBatchMode}
            onToggleSelectAll={() =>
              setSelectedIds(allSelected ? new Set() : new Set(docIds))
            }
          />
        ) : (
          <div
            className="flex items-center gap-2 rounded-[10px] border px-2.5 py-2"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
            }}
          >
            <button
              type="button"
              aria-label="返回"
              onClick={() => {
                actions.setSelectedCategoryId(null);
                actions.setSelectedAppId(null);
                actions.setOnlyStarred(false);
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {state.selectedAppId && <AiBadge appId={state.selectedAppId} size="sm" />}
              <span className="truncate text-[13.5px] font-semibold">{activeLabel}</span>
              <span
                className="tabular-nums text-[12px]"
                style={{ color: 'var(--bento-text-subtle)' }}
              >
                {docs.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => actions.setOnlyStarred(!state.onlyStarred)}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium"
              style={
                state.onlyStarred
                  ? {
                      borderColor: 'var(--bento-accent)',
                      backgroundColor: 'var(--bento-accent-soft)',
                      color: 'var(--bento-text)',
                    }
                  : { borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }
              }
            >
              <Star className={`h-3 w-3 ${state.onlyStarred ? 'fill-current' : ''}`} />
              星标
            </button>
          </div>
        )}

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {docs.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px]" style={{ color: 'var(--bento-text-muted)' }}>
              暂无内容
            </div>
          ) : (
            docs.map((doc, idx) => {
              const checked = selectedIds.has(doc.id);
              const docFormat = getDocumentFormat(doc);
              const formatMeta = docFormat !== 'html' ? getFormatMeta(docFormat) : null;
              return (
                <div
                  key={doc.id}
                  className={`bento-row-cv flex items-center gap-2 px-3.5 py-2.5 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{
                    borderColor: 'var(--bento-border)',
                    backgroundColor: batchMode && checked ? 'var(--bento-accent-soft)' : undefined,
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={batchMode ? checked : undefined}
                    {...getBindProps(doc.id)}
                    onClick={() => {
                      if (consumeSuppressedClick()) return;
                      if (batchMode) toggleSelectDoc(doc.id);
                      else void actions.openDocument(doc.id);
                    }}
                    className="flex min-w-0 flex-1 select-none items-center gap-3 text-left"
                    style={{ WebkitTouchCallout: 'none' }}
                  >
                    {batchMode && <BentoSelectDot checked={checked} />}
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <div className="truncate text-[13.5px] font-medium">{doc.title}</div>
                        {formatMeta && (
                          <span
                            className="shrink-0 rounded px-1.5 py-[1px] text-[10px] font-semibold tracking-wide"
                            style={{ backgroundColor: formatMeta.badgeBg, color: formatMeta.badgeColor }}
                          >
                            {formatMeta.label}
                          </span>
                        )}
                      </div>
                      <div
                        className="flex items-center gap-1.5 text-[11.5px]"
                        style={{ color: 'var(--bento-text-muted)' }}
                      >
                        <AiBadge appId={doc.sourceAppId} size="xs" />
                        <span className="truncate">
                          {getAppDescriptor(doc.sourceAppId).name}
                          {docFormat === 'pdf' && doc.pageCount ? ` · ${doc.pageCount} 页` : ''} ·{' '}
                          {findCategoryName(state.categories, doc.categoryId)} ·{' '}
                          {formatRelativeTime(doc.updatedAt)}
                        </span>
                      </div>
                    </div>
                  </button>

                  {!batchMode && isInboxView && (
                    <select
                      aria-label={`归类 ${doc.title}`}
                      value={doc.categoryId}
                      onChange={(e) => void actions.reassignDocumentCategory(doc.id, e.target.value)}
                      className="max-w-[96px] shrink-0 rounded-[6px] border px-1.5 py-1 text-[11.5px] outline-none"
                      style={{
                        backgroundColor: 'var(--bento-surface-2)',
                        borderColor: 'var(--bento-border)',
                        color: 'var(--bento-text)',
                      }}
                    >
                      {getSortedCategories(state.categories).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })
          )}
        </div>

        {batchMode && (
          <BentoBatchEditOverlays
            controller={controller}
            selectedIds={selectedIds}
            moveOpen={batchMoveOpen}
            deleteConfirmOpen={batchDeleteConfirm}
            onOpenMove={() => setBatchMoveOpen(true)}
            onCloseMove={() => setBatchMoveOpen(false)}
            onOpenDeleteConfirm={() => setBatchDeleteConfirm(true)}
            onCloseDeleteConfirm={() => setBatchDeleteConfirm(false)}
            onExitBatchMode={exitBatchMode}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 px-3.5 pb-5 pt-3">
      {/* Segmented Dual View Switch */}
      <div
        className="grid grid-cols-2 gap-1 rounded-[9px] border p-1"
        style={{
          backgroundColor: 'var(--bento-surface-2)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onModeChange('categories')}
          className="h-[30px] rounded-[6px] text-[12.5px] font-medium transition-colors"
          style={
            mode === 'categories'
              ? {
                  backgroundColor: 'var(--bento-surface)',
                  color: 'var(--bento-text)',
                  border: '1px solid var(--bento-border)',
                }
              : { color: 'var(--bento-text-muted)', border: '1px solid transparent' }
          }
        >
          分类
        </button>
        <button
          type="button"
          onClick={() => onModeChange('channels')}
          className="h-[30px] rounded-[6px] text-[12.5px] font-medium transition-colors"
          style={
            mode === 'channels'
              ? {
                  backgroundColor: 'var(--bento-surface)',
                  color: 'var(--bento-text)',
                  border: '1px solid var(--bento-border)',
                }
              : { color: 'var(--bento-text-muted)', border: '1px solid transparent' }
          }
        >
          来源
        </button>
      </div>

      {/* Inline filter bar */}
      <div className="flex items-center gap-1.5">
        <div
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[8px] border px-2.5"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--bento-text-subtle)' }} />
          <input
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder={mode === 'categories' ? '筛选分类...' : '筛选来源应用...'}
            className="h-[34px] min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
          />
          {localFilter && (
            <button
              type="button"
              aria-label="清空"
              onClick={() => setLocalFilter('')}
              style={{ color: 'var(--bento-text-subtle)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {mode === 'categories' && (
          <>
            <button
              type="button"
              aria-label="切换布局"
              onClick={() => setLayout((l) => (l === 'grid' ? 'list' : 'grid'))}
              className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[8px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
                color: 'var(--bento-text-muted)',
              }}
            >
              {layout === 'grid' ? <List className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}
            </button>
            <button
              type="button"
              aria-label="新建分类"
              onClick={() => setCreatingCat((v) => !v)}
              className="flex h-[36px] shrink-0 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-medium"
              style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </>
        )}
      </div>

      {/* Category View */}
      {mode === 'categories' && (
        <div className="space-y-2">
          {creatingCat && (
            <form
              onSubmit={handleCreateCategory}
              className="space-y-2.5 rounded-[10px] border p-3"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border-strong)',
              }}
            >
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="新分类名称"
                  className="h-[34px] min-w-0 flex-1 rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
                <button
                  type="submit"
                  className="h-[34px] rounded-[6px] px-3 text-[12px] font-medium"
                  style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingCat(false)}
                  className="h-[34px] rounded-[6px] border px-2 text-[12px]"
                  style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
                >
                  取消
                </button>
              </div>
              <div className="flex items-center gap-2">
                {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`颜色 ${swatch}`}
                    onClick={() => setNewCatColor(swatch)}
                    className="h-4 w-4 rounded-full border"
                    style={{
                      backgroundColor: swatch,
                      borderColor: newCatColor === swatch ? 'var(--bento-text)' : 'transparent',
                      boxShadow: newCatColor === swatch ? '0 0 0 1.5px var(--bento-surface) inset' : 'none',
                    }}
                  />
                ))}
              </div>
            </form>
          )}

          {layout === 'grid' ? (
            <div className="grid grid-cols-2 gap-2">
              {sortedCategories.map((cat) => {
                const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
                return (
                  <div
                    key={cat.id}
                    className="flex min-h-[72px] flex-col justify-between rounded-[10px] border p-3"
                    style={{
                      backgroundColor: 'var(--bento-surface)',
                      borderColor: 'var(--bento-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedAppId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedCategoryId(cat.id);
                      }}
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-[6px] w-[6px] shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="truncate text-[13px] font-medium">{cat.name}</span>
                      </div>
                      <span
                        className="tabular-nums shrink-0 text-[12px]"
                        style={{ color: 'var(--bento-text-subtle)' }}
                      >
                        {stat.count}
                      </span>
                    </button>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[11px]" style={{ color: 'var(--bento-text-subtle)' }}>
                        {stat.count === 0 ? '暂无' : `${stat.count} 个文件`}
                      </span>
                      {!cat.isSystem && (
                        <button
                          type="button"
                          aria-label={`删除分类 ${cat.name}`}
                          onClick={() => void actions.deleteCategory(cat.id)}
                          className="rounded-[5px] p-1 opacity-55 hover:opacity-100"
                          style={{ color: 'var(--bento-danger)' }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="overflow-hidden rounded-[10px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              {sortedCategories.map((cat, idx) => {
                const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
                return (
                  <div
                    key={cat.id}
                    className={`flex items-center gap-2 px-3.5 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedAppId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedCategoryId(cat.id);
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-[6px] w-[6px] shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="truncate text-[13.5px] font-medium">{cat.name}</span>
                      </div>
                      <span
                        className="tabular-nums shrink-0 text-[12px]"
                        style={{ color: 'var(--bento-text-subtle)' }}
                      >
                        {stat.count}
                      </span>
                    </button>
                    {!cat.isSystem && (
                      <button
                        type="button"
                        aria-label={`删除分类 ${cat.name}`}
                        onClick={() => void actions.deleteCategory(cat.id)}
                        className="rounded-[5px] p-1 opacity-55"
                        style={{ color: 'var(--bento-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--bento-text-subtle)' }} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Source Channels View */}
      {mode === 'channels' && (
        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {channelEntries.map((entry, idx) => (
            <button
              key={entry.app.id}
              type="button"
              onClick={() => {
                actions.setSelectedCategoryId(null);
                actions.setOnlyStarred(false);
                actions.setSelectedAppId(entry.app.id);
              }}
              className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left ${idx > 0 ? 'border-t' : ''}`}
              style={{ borderColor: 'var(--bento-border)' }}
            >
              <AiBadge appId={entry.app.id} size="md" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-medium">{entry.app.name}</div>
              </div>
              {entry.docCount > 0 && (
                <span
                  className="tabular-nums text-[12px]"
                  style={{ color: 'var(--bento-text-subtle)' }}
                >
                  {entry.docCount}
                </span>
              )}
              <ChevronRight
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--bento-text-subtle)' }}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
