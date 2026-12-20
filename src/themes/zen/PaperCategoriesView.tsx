import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AppController, Category, HomePrimaryView } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useLongPress } from '../../shared/useLongPress';
import { ZenHomeSwitcherBar, type SwitcherPillAnim } from './ZenHomeSwitcherBar';
import { ZEN_CATEGORY_SWATCHES, ZEN_ICON_KEYS, formatShortTime, renderCategoryIcon } from './helpers';

interface PaperCategoriesViewProps {
  controller: AppController;
  primaryView: HomePrimaryView;
  activeView: HomePrimaryView;
  foldersCount: number;
  onSelectView: (view: HomePrimaryView) => void;
  onSwapOrder: () => void;
  pillAnim?: SwitcherPillAnim | null;
  swapSpinNonce?: number;
  onOpenCategoryInLibrary: (categoryId: string) => void;
  onStartQuickImport: (categoryId: string) => void;
  onBatchModeChange?: (active: boolean) => void;
}

export const PaperCategoriesView: React.FC<PaperCategoriesViewProps> = ({
  controller,
  primaryView,
  activeView,
  foldersCount,
  onSelectView,
  onSwapOrder,
  pillAnim = null,
  swapSpinNonce = 0,
  onOpenCategoryInLibrary,
  onStartQuickImport,
  onBatchModeChange,
}) => {
  const { state, actions } = controller;
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [colorDraft, setColorDraft] = useState<string>(ZEN_CATEGORY_SWATCHES[0]);
  const [iconDraft, setIconDraft] = useState<string>('folder');
  const [menuTarget, setMenuTarget] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchDeleteConfirm(false);
    setBatchBusy(false);
  };

  useEffect(() => {
    onBatchModeChange?.(batchMode);
    return () => {
      onBatchModeChange?.(false);
    };
  }, [batchMode, onBatchModeChange]);

  useBackHandler(
    batchMode,
    () => {
      if (!batchBusy) exitBatchMode();
    },
    BACK_PRIORITY.BATCH_MODE
  );
  useBackHandler(Boolean(menuTarget), () => setMenuTarget(null), BACK_PRIORITY.SHEET);
  useBackHandler(
    batchDeleteConfirm,
    () => {
      if (!batchBusy) setBatchDeleteConfirm(false);
    },
    BACK_PRIORITY.MODAL
  );
  useBackHandler(
    Boolean(editorMode),
    () => {
      setEditorMode(null);
      setEditingCat(null);
    },
    BACK_PRIORITY.MODAL
  );
  useBackHandler(Boolean(deleteTarget), () => setDeleteTarget(null), BACK_PRIORITY.MODAL);

  const folderStats = useMemo(() => {
    const map = new Map<string, { count: number; latestAt: number }>();
    for (const d of state.documents) {
      const prev = map.get(d.categoryId);
      if (!prev) {
        map.set(d.categoryId, { count: 1, latestAt: d.updatedAt });
      } else {
        prev.count += 1;
        if (d.updatedAt > prev.latestAt) prev.latestAt = d.updatedAt;
      }
    }
    return map;
  }, [state.documents]);

  const inboxCategory = useMemo(
    () => state.categories.find((c) => c.id === INBOX_CATEGORY_ID || c.isSystem) ?? null,
    [state.categories]
  );

  const customCategories = useMemo(
    () =>
      state.categories
        .filter((c) => c.id !== INBOX_CATEGORY_ID && !c.isSystem)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const customCatIds = useMemo(() => customCategories.map((c) => c.id), [customCategories]);

  // Prune deleted folder ids from selection and auto-exit when no custom folders remain
  useEffect(() => {
    if (!batchMode) return;
    if (customCategories.length === 0) {
      exitBatchMode();
      return;
    }
    const existing = new Set(customCatIds);
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [batchMode, customCategories.length, customCatIds]);

  // Allow Escape to exit folder multi-select when no overlay is above it
  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !batchDeleteConfirm &&
        !batchBusy &&
        !editorMode &&
        !deleteTarget &&
        !menuTarget &&
        !state.activeDocId &&
        !state.importingUrl &&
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
    batchDeleteConfirm,
    batchBusy,
    editorMode,
    deleteTarget,
    menuTarget,
    state.activeDocId,
    state.importingUrl,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
  ]);

  const enterBatchModeWith = (catId: string) => {
    setMenuTarget(null);
    setBatchMode(true);
    setSelectedIds(new Set([catId]));
  };

  const { getBindProps, consumeSuppressedClick } = useLongPress<string>(enterBatchModeWith, {
    enabled: !batchMode,
  });

  const toggleSelectFolder = (catId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const allSelected =
    customCatIds.length > 0 && customCatIds.every((id) => selectedIds.has(id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(customCatIds));
    }
  };

  const selectedDocCount = useMemo(() => {
    let total = 0;
    for (const id of selectedIds) {
      total += folderStats.get(id)?.count ?? 0;
    }
    return total;
  }, [selectedIds, folderStats]);

  const inboxStats = inboxCategory ? folderStats.get(inboxCategory.id) : undefined;
  const hasAnyFolder = customCategories.length > 0 || Boolean(inboxStats && inboxStats.count > 0);

  const openCreate = () => {
    setEditorMode('create');
    setEditingCat(null);
    setNameDraft('');
    setColorDraft(ZEN_CATEGORY_SWATCHES[customCategories.length % ZEN_CATEGORY_SWATCHES.length]);
    setIconDraft('folder');
  };

  const openEdit = (cat: Category) => {
    setEditorMode('edit');
    setEditingCat(cat);
    setNameDraft(cat.name);
    setColorDraft(cat.color);
    setIconDraft(cat.icon || 'folder');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameDraft.trim()) return;
    if (editorMode === 'create') {
      await actions.createCategory(nameDraft.trim(), colorDraft, iconDraft);
    } else if (editorMode === 'edit' && editingCat) {
      await actions.updateCategory(editingCat.id, {
        name: nameDraft.trim(),
        color: colorDraft,
        icon: iconDraft,
      });
    }
    setEditorMode(null);
    setEditingCat(null);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col" style={{ backgroundColor: 'var(--zp-bg)' }}>
      <header
        className="sticky top-0 z-20 border-b"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: 'var(--hv-safe-top)',
        }}
      >
        {batchMode ? (
          <div className="flex h-14 items-center justify-between gap-2 px-4">
            <button
              type="button"
              disabled={batchBusy}
              onClick={exitBatchMode}
              className="-ml-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              取消
            </button>
            <span
              className="text-[16px] font-semibold tabular-nums"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              已选 {selectedIds.size} 个文件夹
            </span>
            <button
              type="button"
              disabled={customCatIds.length === 0 || batchBusy}
              onClick={toggleSelectAll}
              className="-mr-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
          </div>
        ) : (
          <>
            <div className="flex h-14 items-center justify-between gap-2 px-4">
              <h1 className="text-[20px] font-bold tracking-tight" style={{ color: 'var(--zp-ink-primary)' }}>
                Yu's HTML
              </h1>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={openCreate}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium active:opacity-80"
                  style={{
                    borderColor: 'var(--zp-border-strong)',
                    backgroundColor: 'var(--zp-surface-subtle)',
                    color: 'var(--zp-ink-primary)',
                  }}
                >
                  <FolderPlus className="h-4 w-4" />
                  新建文件夹
                </button>
                <button
                  type="button"
                  aria-label="外观与设置"
                  onClick={() => actions.setGuideModalOpen(true)}
                  className="zp-ghost -mr-2 flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Settings className="h-[21px] w-[21px]" />
                </button>
              </div>
            </div>

            <ZenHomeSwitcherBar
              primaryView={primaryView}
              activeView={activeView}
              docsCount={state.documents.length}
              foldersCount={foldersCount}
              onSelectView={onSelectView}
              onSwapOrder={onSwapOrder}
              pillAnim={pillAnim}
              swapSpinNonce={swapSpinNonce}
            />
          </>
        )}
      </header>

      <div className="flex-1 px-4 pt-4" style={{ paddingBottom: 'calc(88px + var(--hv-safe-bottom))' }}>
        {!hasAnyFolder ? (
          <div
            className="mt-6 flex flex-col items-center rounded-3xl border px-6 py-12 text-center"
            style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
          >
            <div
              className="flex h-14 w-14 items-center justify-center rounded-2xl"
              style={{ backgroundColor: 'var(--zp-surface-subtle)', color: 'var(--zp-ink-secondary)' }}
            >
              <FolderPlus className="h-7 w-7" />
            </div>
            <p className="mt-4 text-[17px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
              还没有文件夹
            </p>
            <p className="mt-1.5 max-w-[260px] text-[14px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              新建文件夹后，可以把保存的 HTML 按主题放进不同大分类里查看。
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl px-6 text-[15px] font-semibold active:opacity-90"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              <Plus className="h-5 w-5" />
              新建文件夹
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {customCategories.map((cat) => {
              const stats = folderStats.get(cat.id);
              const count = stats?.count ?? 0;
              const checked = selectedIds.has(cat.id);
              return (
                <div
                  key={cat.id}
                  className="relative flex min-h-[132px] min-w-0 flex-col overflow-hidden rounded-2xl border transition-colors"
                  style={{
                    backgroundColor:
                      batchMode && checked ? 'var(--zp-surface-subtle)' : 'var(--zp-surface)',
                    borderColor:
                      batchMode && checked ? 'var(--zp-ink-primary)' : 'var(--zp-border)',
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={batchMode ? checked : undefined}
                    {...getBindProps(cat.id)}
                    onClick={() => {
                      if (consumeSuppressedClick()) return;
                      if (batchMode) {
                        toggleSelectFolder(cat.id);
                      } else {
                        onOpenCategoryInLibrary(cat.id);
                      }
                    }}
                    className="flex w-full min-w-0 flex-1 select-none flex-col justify-between p-4 text-left active:opacity-75"
                    style={{ WebkitTouchCallout: 'none' }}
                  >
                    <div className="flex items-start justify-between pr-7">
                      <span
                        className="flex h-11 w-11 items-center justify-center rounded-2xl"
                        style={{ backgroundColor: `${cat.color}1A` }}
                      >
                        {renderCategoryIcon(cat.icon, 'h-6 w-6', cat.color)}
                      </span>
                    </div>
                    <div className="mt-4 min-w-0">
                      <div
                        className="truncate text-[16px] font-semibold leading-snug"
                        style={{ color: 'var(--zp-ink-primary)' }}
                      >
                        {cat.name}
                      </div>
                      <div
                        className="mt-1 flex items-center gap-1.5 truncate text-[12.5px] tabular-nums"
                        style={{ color: 'var(--zp-ink-secondary)' }}
                      >
                        <span>{count} 篇</span>
                        {stats?.latestAt ? (
                          <>
                            <span>·</span>
                            <span className="truncate">{formatShortTime(stats.latestAt)}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </button>

                  {batchMode ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3.5 top-3.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors"
                      style={
                        checked
                          ? {
                              backgroundColor: 'var(--zp-accent)',
                              borderColor: 'var(--zp-accent)',
                              color: 'var(--zp-accent-fg)',
                            }
                          : {
                              backgroundColor: 'var(--zp-surface)',
                              borderColor: 'var(--zp-border-strong)',
                            }
                      }
                    >
                      {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`${cat.name} 操作`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuTarget(cat);
                      }}
                      className="absolute right-2 top-2.5 flex h-9 w-9 items-center justify-center rounded-xl active:opacity-70"
                      style={{ color: 'var(--zp-ink-tertiary)' }}
                    >
                      <MoreHorizontal className="h-[18px] w-[18px]" />
                    </button>
                  )}
                </div>
              );
            })}

            {inboxCategory && inboxStats && inboxStats.count > 0 && (
              <button
                type="button"
                disabled={batchMode}
                onClick={() => {
                  if (!batchMode) onOpenCategoryInLibrary(inboxCategory.id);
                }}
                className={`flex min-h-[132px] min-w-0 flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left transition-all ${
                  batchMode ? 'pointer-events-none opacity-45' : 'active:opacity-75'
                }`}
                style={{
                  backgroundColor: 'var(--zp-surface)',
                  borderColor: 'var(--zp-border)',
                }}
              >
                <span
                  className="flex h-11 w-11 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
                >
                  {renderCategoryIcon(inboxCategory.icon || 'inbox', 'h-6 w-6', 'var(--zp-ink-secondary)')}
                </span>
                <div className="mt-4 min-w-0">
                  <div
                    className="truncate text-[16px] font-semibold leading-snug"
                    style={{ color: 'var(--zp-ink-primary)' }}
                  >
                    {inboxCategory.name}
                  </div>
                  <div
                    className="mt-1 flex items-center gap-1.5 truncate text-[12.5px] tabular-nums"
                    style={{ color: 'var(--zp-ink-secondary)' }}
                  >
                    <span>{inboxStats.count} 篇</span>
                    <span>·</span>
                    <span className="truncate">{formatShortTime(inboxStats.latestAt)}</span>
                  </div>
                </div>
              </button>
            )}

            {!batchMode && (
              <button
                type="button"
                onClick={openCreate}
                className="flex min-h-[132px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-4 text-center active:opacity-75"
                style={{
                  borderColor: 'var(--zp-border-strong)',
                  color: 'var(--zp-ink-secondary)',
                }}
              >
                <Plus className="h-6 w-6" />
                <span className="text-[14.5px] font-medium">新建文件夹</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Multi-select bottom action bar (overlays z-30 bottom nav) */}
      {batchMode && (
        <div
          data-no-swipe="true"
          className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t zp-anim-fade"
          style={{
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor: 'var(--zp-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
            height: 'calc(64px + var(--hv-safe-bottom))',
          }}
        >
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchBusy}
            onClick={() => setBatchDeleteConfirm(true)}
            className="flex flex-1 items-center justify-center gap-2 text-[15px] font-semibold transition-opacity active:opacity-70 disabled:opacity-35"
            style={{ color: 'var(--zp-danger)' }}
          >
            <Trash2 className="h-[20px] w-[20px]" />
            <span>删除所选文件夹（{selectedIds.size}）</span>
          </button>
        </div>
      )}

      {/* Batch delete folders confirmation */}
      {batchDeleteConfirm && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => {
            if (!batchBusy) setBatchDeleteConfirm(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold">删除所选 {selectedIds.size} 个文件夹？</h3>
            <p className="mt-1.5 text-[14.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              {selectedDocCount > 0
                ? `所含 ${selectedDocCount} 篇 HTML 不会丢失，会自动移入「未分类」。`
                : '删除后无法恢复。'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setBatchDeleteConfirm(false)}
                className="h-11 rounded-xl px-4 text-[15px] disabled:opacity-40"
                style={{ color: 'var(--zp-ink-secondary)' }}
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
                      await actions.batchDeleteCategories(ids);
                    }
                  } finally {
                    exitBatchMode();
                  }
                }}
                className="h-11 rounded-xl px-5 text-[15px] font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                {batchBusy ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Folder action sheet */}
      {menuTarget && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setMenuTarget(null)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-4 pt-2.5 zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-1.5 border-b px-2 pb-3" style={{ borderColor: 'var(--zp-border)' }}>
              <div className="truncate text-[17.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                {menuTarget.name}
              </div>
              <div className="mt-0.5 text-[13px] tabular-nums" style={{ color: 'var(--zp-ink-secondary)' }}>
                {folderStats.get(menuTarget.id)?.count ?? 0} 篇 HTML
              </div>
            </div>
            <div className="space-y-0.5 py-1">
              <button
                type="button"
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  onStartQuickImport(target.id);
                }}
                className="zp-ghost flex min-h-[60px] w-full items-center gap-4 rounded-2xl px-3.5 py-2 text-left"
              >
                <FolderInput className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-primary)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[16.5px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
                    快速导入 HTML
                  </div>
                  <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                    从已有 HTML 中多选导入到此文件夹
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  openEdit(target);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
              >
                <Pencil className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                编辑名称与配色
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  setDeleteTarget(target);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ color: 'var(--zp-danger)' }}
              >
                <Trash2 className="h-[22px] w-[22px] shrink-0" />
                删除文件夹
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMenuTarget(null)}
              className="mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium active:opacity-80"
              style={{
                backgroundColor: 'var(--zp-surface-subtle)',
                color: 'var(--zp-ink-secondary)',
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {editorMode && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setEditorMode(null)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border-t px-5 pt-4 zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-semibold">
                {editorMode === 'create' ? '新建文件夹' : '编辑文件夹'}
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setEditorMode(null)}
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <input
              autoFocus
              required
              maxLength={24}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="文件夹名称"
              className="h-12 w-full rounded-xl border px-4 text-[15.5px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />

            <div className="flex flex-wrap gap-3">
              {ZEN_CATEGORY_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`选择颜色 ${swatch}`}
                  onClick={() => setColorDraft(swatch)}
                  className="h-8 w-8 rounded-full"
                  style={{
                    backgroundColor: swatch,
                    outline: colorDraft === swatch ? '2.5px solid var(--zp-ink-primary)' : 'none',
                    outlineOffset: '2px',
                  }}
                />
              ))}
            </div>

            <div className="grid grid-cols-6 gap-2">
              {ZEN_ICON_KEYS.map((key) => {
                const active = iconDraft === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={`选择图标 ${key}`}
                    onClick={() => setIconDraft(key)}
                    className="flex h-11 items-center justify-center rounded-xl border"
                    style={{
                      backgroundColor: active ? 'var(--zp-surface-active)' : 'transparent',
                      borderColor: active ? 'var(--zp-border-strong)' : 'var(--zp-border)',
                    }}
                  >
                    {renderCategoryIcon(key, 'h-5 w-5', active ? colorDraft : 'var(--zp-ink-secondary)')}
                  </button>
                );
              })}
            </div>

            <button
              type="submit"
              className="min-h-[48px] w-full rounded-2xl text-[15.5px] font-semibold"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {editorMode === 'create' ? '创建' : '保存'}
            </button>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold">删除文件夹「{deleteTarget.name}」？</h3>
            <p className="mt-1.5 text-[14.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              文件夹下 {folderStats.get(deleteTarget.id)?.count ?? 0} 篇文档会移入「未分类」。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteTarget.id;
                  setDeleteTarget(null);
                  await actions.deleteCategory(id);
                }}
                className="h-11 rounded-xl px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
