import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderInput,
  FolderPlus,
  ImageOff,
  ImagePlus,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import { compressFolderCoverFile, sanitizeCoverImageUrl } from '../../core/html';
import type { AppController, Category } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useLongPress } from '../../shared/useLongPress';
import { ZEN_CATEGORY_SWATCHES, ZEN_ICON_KEYS, formatShortTime, renderCategoryIcon } from './helpers';

interface PaperCategoriesViewProps {
  controller: AppController;
  hideHomeHeader?: boolean;
  createFolderNonce?: number;
  onOpenCategoryInLibrary: (categoryId: string) => void;
  onStartQuickImport: (categoryId: string) => void;
  onBatchModeChange?: (active: boolean) => void;
}

type CoverPickTarget = { kind: 'editor' } | { kind: 'direct'; catId: string };

export const PaperCategoriesView: React.FC<PaperCategoriesViewProps> = ({
  controller,
  hideHomeHeader = false,
  createFolderNonce = 0,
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
  const [coverDraft, setCoverDraft] = useState<string | undefined>(undefined);
  const [coverLoading, setCoverLoading] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [menuTarget, setMenuTarget] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const [exitingCatIds, setExitingCatIds] = useState<Set<string>>(() => new Set());
  const exitingCatIdsRef = useRef<Set<string>>(new Set());
  const exitTimersRef = useRef<Set<number>>(new Set());
  const pendingDeletesRef = useRef<Set<() => void>>(new Set());

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const coverPickTargetRef = useRef<CoverPickTarget>({ kind: 'editor' });
  const coverRequestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timerId of exitTimersRef.current) {
        window.clearTimeout(timerId);
      }
      exitTimersRef.current.clear();
      const pending = Array.from(pendingDeletesRef.current);
      pendingDeletesRef.current.clear();
      for (const commit of pending) {
        commit();
      }
    };
  }, []);

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const scheduleExitTimer = (fn: () => void, delayMs: number) => {
    const timerId = window.setTimeout(() => {
      exitTimersRef.current.delete(timerId);
      fn();
    }, delayMs);
    exitTimersRef.current.add(timerId);
    return timerId;
  };

  const handleDeleteCategoryWithAnim = (catId: string) => {
    if (catId === INBOX_CATEGORY_ID || exitingCatIdsRef.current.has(catId)) return;
    const commitDelete = () => {
      pendingDeletesRef.current.delete(commitDelete);
      void (async () => {
        try {
          await actions.deleteCategory(catId);
        } finally {
          exitingCatIdsRef.current.delete(catId);
          if (mountedRef.current) {
            setExitingCatIds(new Set(exitingCatIdsRef.current));
          }
        }
      })();
    };
    exitingCatIdsRef.current.add(catId);
    if (prefersReducedMotion()) {
      commitDelete();
      return;
    }
    setExitingCatIds(new Set(exitingCatIdsRef.current));
    pendingDeletesRef.current.add(commitDelete);
    scheduleExitTimer(commitDelete, 210);
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchDeleteConfirm(false);
    setBatchBusy(false);
  };

  useLayoutEffect(() => {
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
      if (!coverLoading) {
        coverRequestSeqRef.current += 1;
        setEditorMode(null);
        setEditingCat(null);
      }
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

  const openCreate = useCallback(() => {
    coverRequestSeqRef.current += 1;
    setEditorMode('create');
    setEditingCat(null);
    setNameDraft('');
    setColorDraft(ZEN_CATEGORY_SWATCHES[customCategories.length % ZEN_CATEGORY_SWATCHES.length]);
    setIconDraft('folder');
    setCoverDraft(undefined);
    setCoverError(null);
    setCoverLoading(false);
  }, [customCategories.length]);

  const lastCreateNonceRef = useRef(createFolderNonce);
  useEffect(() => {
    if (createFolderNonce > lastCreateNonceRef.current) {
      lastCreateNonceRef.current = createFolderNonce;
      openCreate();
    }
  }, [createFolderNonce, openCreate]);

  const openEdit = (cat: Category) => {
    coverRequestSeqRef.current += 1;
    setEditorMode('edit');
    setEditingCat(cat);
    setNameDraft(cat.name);
    setColorDraft(cat.color);
    setIconDraft(cat.icon || 'folder');
    setCoverDraft(sanitizeCoverImageUrl(cat.coverImage));
    setCoverError(null);
    setCoverLoading(false);
  };

  const triggerCoverPicker = (target: CoverPickTarget) => {
    coverPickTargetRef.current = target;
    setCoverError(null);
    if (coverInputRef.current) {
      coverInputRef.current.value = '';
      coverInputRef.current.click();
    }
  };

  const handleCoverFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const target = coverPickTargetRef.current;
    const reqSeq = ++coverRequestSeqRef.current;
    setCoverLoading(true);
    setCoverError(null);

    try {
      const dataUrl = await compressFolderCoverFile(file);
      if (!mountedRef.current || reqSeq !== coverRequestSeqRef.current) return;

      if (target.kind === 'editor') {
        setCoverDraft(dataUrl);
      } else {
        await actions.updateCategory(target.catId, { coverImage: dataUrl });
      }
    } catch (err) {
      if (!mountedRef.current || reqSeq !== coverRequestSeqRef.current) return;
      setCoverError(err instanceof Error ? err.message : '封面处理失败，请换一张照片重试');
    } finally {
      if (mountedRef.current && reqSeq === coverRequestSeqRef.current) {
        setCoverLoading(false);
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameDraft.trim() || coverLoading) return;
    if (editorMode === 'create') {
      await actions.createCategory(nameDraft.trim(), colorDraft, iconDraft, coverDraft);
    } else if (editorMode === 'edit' && editingCat) {
      await actions.updateCategory(editingCat.id, {
        name: nameDraft.trim(),
        color: colorDraft,
        icon: iconDraft,
        coverImage: coverDraft,
      });
    }
    setEditorMode(null);
    setEditingCat(null);
  };

  const handleBatchDeleteCategoriesWithAnim = () => {
    if (batchBusy) return;
    const ids = customCatIds.filter(
      (id) => selectedIds.has(id) && id !== INBOX_CATEGORY_ID && !exitingCatIdsRef.current.has(id)
    );
    if (ids.length === 0) {
      exitBatchMode();
      return;
    }

    setBatchBusy(true);
    setBatchDeleteConfirm(false);
    for (const id of ids) {
      exitingCatIdsRef.current.add(id);
    }
    setExitingCatIds(new Set(exitingCatIdsRef.current));

    const commitBatchDelete = () => {
      pendingDeletesRef.current.delete(commitBatchDelete);
      void (async () => {
        try {
          await actions.batchDeleteCategories(ids);
        } finally {
          for (const id of ids) {
            exitingCatIdsRef.current.delete(id);
          }
          if (mountedRef.current) {
            setExitingCatIds(new Set(exitingCatIdsRef.current));
            exitBatchMode();
          }
        }
      })();
    };

    if (prefersReducedMotion()) {
      commitBatchDelete();
      return;
    }

    pendingDeletesRef.current.add(commitBatchDelete);
    scheduleExitTimer(commitBatchDelete, 210);
  };

  const showOwnHeader = !hideHomeHeader || batchMode;
  const menuTargetCover = menuTarget ? sanitizeCoverImageUrl(menuTarget.coverImage) : undefined;

  return (
    <div
      className={`flex flex-col ${showOwnHeader ? 'min-h-[100dvh]' : 'flex-1'}`}
      style={{ backgroundColor: 'var(--zp-bg)' }}
    >
      {/* Hidden album picker — no `capture` attribute so Android opens gallery / photo picker */}
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleCoverFileSelected(e)}
      />

      {showOwnHeader && (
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
                className="zp-btn-press -ml-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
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
                className="zp-btn-press -mr-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
                style={{ color: 'var(--zp-ink-primary)' }}
              >
                {allSelected ? '取消全选' : '全选'}
              </button>
            </div>
          ) : (
            <div className="flex h-14 items-center justify-between gap-2 px-4">
              <h1 className="text-[20px] font-bold tracking-tight" style={{ color: 'var(--zp-ink-primary)' }}>
                Yu's HTML
              </h1>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={openCreate}
                  className="zp-btn-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium active:opacity-80"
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
                  className="zp-ghost zp-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Settings className="h-[21px] w-[21px]" />
                </button>
              </div>
            </div>
          )}
        </header>
      )}

      {/* Subtle inline error banner when direct album cover selection fails */}
      {!editorMode && coverError && (
        <div className="px-4 pt-3">
          <div
            className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[13px]"
            style={{
              backgroundColor: 'var(--zp-danger-soft)',
              borderColor: 'var(--zp-danger)',
              color: 'var(--zp-danger)',
            }}
          >
            <span className="min-w-0 flex-1">{coverError}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setCoverError(null)}
              className="zp-btn-press flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div
        className="flex-1 px-4 pt-4"
        style={{
          paddingBottom: batchMode
            ? 'calc(84px + var(--hv-safe-bottom))'
            : 'calc(28px + var(--hv-safe-bottom))',
        }}
      >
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
              className="zp-btn-press mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-2xl px-6 text-[15px] font-semibold active:opacity-90"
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
              const coverUrl = sanitizeCoverImageUrl(cat.coverImage);
              const hasCover = Boolean(coverUrl);
              const isExiting = exitingCatIds.has(cat.id);
              return (
                <div
                  key={cat.id}
                  className={`${isExiting ? '' : 'zp-press '}relative flex min-h-[138px] min-w-0 flex-col overflow-hidden rounded-2xl border transition-colors`}
                  style={{
                    backgroundColor: hasCover
                      ? '#111113'
                      : batchMode && checked
                        ? 'var(--zp-surface-subtle)'
                        : 'var(--zp-surface)',
                    borderColor:
                      batchMode && checked ? 'var(--zp-ink-primary)' : 'var(--zp-border)',
                    boxShadow:
                      batchMode && checked ? '0 0 0 1.5px var(--zp-ink-primary)' : undefined,
                    opacity: isExiting ? 0 : undefined,
                    transform: isExiting ? 'scale(0.92)' : undefined,
                    transition: isExiting
                      ? 'opacity 200ms var(--zp-ease), transform 200ms var(--zp-ease)'
                      : undefined,
                    pointerEvents: isExiting ? 'none' : undefined,
                  }}
                >
                  {hasCover && (
                    <>
                      <img
                        src={coverUrl}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(0,0,0,0.16) 0%, rgba(0,0,0,0.22) 40%, rgba(0,0,0,0.78) 100%)',
                        }}
                      />
                    </>
                  )}

                  <button
                    type="button"
                    disabled={isExiting}
                    aria-pressed={batchMode ? checked : undefined}
                    {...getBindProps(cat.id)}
                    onClick={() => {
                      if (exitingCatIdsRef.current.has(cat.id)) return;
                      if (consumeSuppressedClick()) return;
                      if (batchMode) {
                        toggleSelectFolder(cat.id);
                      } else {
                        onOpenCategoryInLibrary(cat.id);
                      }
                    }}
                    className="relative z-10 flex w-full min-w-0 flex-1 select-none flex-col justify-between p-4 text-left active:opacity-80"
                    style={{ WebkitTouchCallout: 'none' }}
                  >
                    <div className="flex items-start justify-between pr-7">
                      {hasCover ? (
                        <span
                          className="flex h-8 w-8 items-center justify-center rounded-xl"
                          style={{ backgroundColor: 'rgba(0,0,0,0.36)' }}
                        >
                          {renderCategoryIcon(cat.icon, 'h-[18px] w-[18px]', '#ffffff')}
                        </span>
                      ) : (
                        <span
                          className="flex h-11 w-11 items-center justify-center rounded-2xl"
                          style={{ backgroundColor: `${cat.color}1A` }}
                        >
                          {renderCategoryIcon(cat.icon, 'h-6 w-6', cat.color)}
                        </span>
                      )}
                    </div>
                    <div className="mt-4 min-w-0">
                      <div
                        className="truncate text-[16px] font-semibold leading-snug"
                        style={{
                          color: hasCover ? '#ffffff' : 'var(--zp-ink-primary)',
                          textShadow: hasCover ? '0 1px 2px rgba(0,0,0,0.45)' : undefined,
                        }}
                      >
                        {cat.name}
                      </div>
                      <div
                        className="mt-1 flex items-center gap-1.5 truncate text-[12.5px] tabular-nums"
                        style={{
                          color: hasCover ? 'rgba(255,255,255,0.84)' : 'var(--zp-ink-secondary)',
                          textShadow: hasCover ? '0 1px 2px rgba(0,0,0,0.35)' : undefined,
                        }}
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
                      className="zp-check-pop pointer-events-none absolute right-3.5 top-3.5 z-20 flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors"
                      style={
                        checked
                          ? {
                              backgroundColor: 'var(--zp-accent)',
                              borderColor: 'var(--zp-accent)',
                              color: 'var(--zp-accent-fg)',
                              boxShadow: hasCover
                                ? '0 0 0 1.5px rgba(255,255,255,0.75)'
                                : undefined,
                            }
                          : {
                              backgroundColor: hasCover ? 'rgba(0,0,0,0.38)' : 'var(--zp-surface)',
                              borderColor: hasCover
                                ? 'rgba(255,255,255,0.8)'
                                : 'var(--zp-border-strong)',
                            }
                      }
                    >
                      {checked && <Check className="zp-check-pop h-3.5 w-3.5" strokeWidth={2.5} />}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isExiting}
                      aria-label={`${cat.name} 操作`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!exitingCatIdsRef.current.has(cat.id)) {
                          setMenuTarget(cat);
                        }
                      }}
                      className="zp-btn-press absolute right-2 top-2.5 z-20 flex h-9 w-9 items-center justify-center rounded-xl active:opacity-75"
                      style={
                        hasCover
                          ? {
                              backgroundColor: 'rgba(0,0,0,0.36)',
                              color: '#ffffff',
                            }
                          : {
                              color: 'var(--zp-ink-tertiary)',
                            }
                      }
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
                className={`flex min-h-[138px] min-w-0 flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left transition-all ${
                  batchMode ? 'pointer-events-none opacity-45' : 'zp-press active:opacity-75'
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
                className="zp-press flex min-h-[138px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-4 text-center active:opacity-75"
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

      {/* Multi-select bottom action bar */}
      {batchMode && (
        <div
          data-no-swipe="true"
          className="zp-bar-up fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t"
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
            className="zp-btn-press flex flex-1 items-center justify-center gap-2 text-[15px] font-semibold transition-opacity active:opacity-70 disabled:opacity-35"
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
                className="zp-btn-press h-11 rounded-xl px-4 text-[15px] disabled:opacity-40"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDeleteCategoriesWithAnim}
                className="zp-btn-press h-11 rounded-xl px-5 text-[15px] font-medium text-white disabled:opacity-50"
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
            <div className="mb-1.5 flex items-center gap-3 border-b px-2 pb-3" style={{ borderColor: 'var(--zp-border)' }}>
              {menuTargetCover ? (
                <img
                  src={menuTargetCover}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-xl object-cover"
                />
              ) : (
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: `${menuTarget.color}1A` }}
                >
                  {renderCategoryIcon(menuTarget.icon, 'h-5 w-5', menuTarget.color)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[17.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                  {menuTarget.name}
                </div>
                <div className="mt-0.5 text-[13px] tabular-nums" style={{ color: 'var(--zp-ink-secondary)' }}>
                  {folderStats.get(menuTarget.id)?.count ?? 0} 篇 HTML
                </div>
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
                className="zp-ghost zp-sheet-item flex min-h-[60px] w-full items-center gap-4 rounded-2xl px-3.5 py-2 text-left"
                style={{ '--stagger-i': 0 } as React.CSSProperties}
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
                disabled={coverLoading}
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  triggerCoverPicker({ kind: 'direct', catId: target.id });
                }}
                className="zp-ghost zp-sheet-item flex min-h-[58px] w-full items-center gap-4 rounded-2xl px-3.5 py-2 text-left disabled:opacity-50"
                style={{ '--stagger-i': 1 } as React.CSSProperties}
              >
                <ImagePlus className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[16.5px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
                    {menuTargetCover ? '更换相册封面' : '从相册设置封面'}
                  </div>
                  <div className="mt-0.5 text-[12.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                    挑选一张照片作为该文件夹封面
                  </div>
                </div>
              </button>
              {menuTargetCover && (
                <button
                  type="button"
                  onClick={() => {
                    const id = menuTarget.id;
                    coverRequestSeqRef.current += 1;
                    setMenuTarget(null);
                    void actions.updateCategory(id, { coverImage: undefined });
                  }}
                  className="zp-ghost zp-sheet-item flex min-h-[54px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16px] font-medium"
                  style={
                    {
                      color: 'var(--zp-ink-secondary)',
                      '--stagger-i': 2,
                    } as React.CSSProperties
                  }
                >
                  <ImageOff className="h-[22px] w-[22px] shrink-0" />
                  移除自定义封面
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  openEdit(target);
                }}
                className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': menuTargetCover ? 3 : 2 } as React.CSSProperties}
              >
                <Pencil className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                编辑名称与配色
              </button>
              <button
                type="button"
                disabled={exitingCatIds.has(menuTarget.id)}
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  if (!exitingCatIdsRef.current.has(target.id)) {
                    setDeleteTarget(target);
                  }
                }}
                className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium disabled:opacity-40"
                style={
                  {
                    color: 'var(--zp-danger)',
                    '--stagger-i': menuTargetCover ? 4 : 3,
                  } as React.CSSProperties
                }
              >
                <Trash2 className="h-[22px] w-[22px] shrink-0" />
                删除文件夹
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMenuTarget(null)}
              className="zp-btn-press mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium active:opacity-80"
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
          onClick={() => {
            if (!coverLoading) {
              coverRequestSeqRef.current += 1;
              setEditorMode(null);
              setEditingCat(null);
            }
          }}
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
                disabled={coverLoading}
                onClick={() => {
                  coverRequestSeqRef.current += 1;
                  setEditorMode(null);
                  setEditingCat(null);
                }}
                className="zp-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40"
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

            {/* Custom album cover picker & live preview */}
            <div className="space-y-2">
              <div className="text-[13px] font-medium" style={{ color: 'var(--zp-ink-secondary)' }}>
                文件夹封面（可选）
              </div>
              {coverDraft ? (
                <div className="space-y-2">
                  <div className="relative h-32 w-full overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--zp-border)' }}>
                    <img
                      src={coverDraft}
                      alt="文件夹封面预览"
                      className="h-full w-full object-cover"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.68) 100%)',
                      }}
                    />
                    <div className="absolute inset-x-3.5 bottom-2.5 flex items-center gap-2 text-white">
                      {renderCategoryIcon(iconDraft, 'h-4 w-4 shrink-0', '#ffffff')}
                      <span className="truncate text-[14.5px] font-semibold">
                        {nameDraft.trim() || '文件夹预览'}
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={coverLoading}
                      onClick={() => triggerCoverPicker({ kind: 'editor' })}
                      className="zp-btn-press flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border text-[13.5px] font-medium active:opacity-80 disabled:opacity-45"
                      style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                    >
                      {coverLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-4 w-4" />
                      )}
                      {coverLoading ? '处理中…' : '更换照片'}
                    </button>
                    <button
                      type="button"
                      disabled={coverLoading}
                      onClick={() => {
                        setCoverDraft(undefined);
                        setCoverError(null);
                      }}
                      className="zp-btn-press flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-[13.5px] font-medium active:opacity-80 disabled:opacity-45"
                      style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-secondary)' }}
                    >
                      <ImageOff className="h-4 w-4" />
                      移除
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={coverLoading}
                  onClick={() => triggerCoverPicker({ kind: 'editor' })}
                  className="zp-btn-press flex h-16 w-full items-center justify-center gap-2 rounded-2xl border border-dashed text-[14px] font-medium active:opacity-80 disabled:opacity-50"
                  style={{
                    borderColor: 'var(--zp-border-strong)',
                    backgroundColor: 'var(--zp-surface)',
                    color: 'var(--zp-ink-secondary)',
                  }}
                >
                  {coverLoading ? (
                    <Loader2 className="h-[18px] w-[18px] animate-spin" />
                  ) : (
                    <ImagePlus className="h-[18px] w-[18px]" />
                  )}
                  <span>{coverLoading ? '正在压缩照片…' : '从相册选择照片作为封面'}</span>
                </button>
              )}
              {coverError && (
                <p className="text-[12.5px]" style={{ color: 'var(--zp-danger)' }}>
                  {coverError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              {ZEN_CATEGORY_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`选择颜色 ${swatch}`}
                  onClick={() => setColorDraft(swatch)}
                  className="zp-btn-press h-8 w-8 rounded-full"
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
                    className="zp-btn-press flex h-11 items-center justify-center rounded-xl border"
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
              disabled={coverLoading}
              className="zp-btn-press min-h-[48px] w-full rounded-2xl text-[15.5px] font-semibold disabled:opacity-50"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {coverLoading ? '封面处理中…' : editorMode === 'create' ? '创建' : '保存'}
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
                className="zp-btn-press h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={exitingCatIds.has(deleteTarget.id)}
                onClick={() => {
                  const id = deleteTarget.id;
                  if (id === INBOX_CATEGORY_ID || exitingCatIdsRef.current.has(id)) return;
                  setDeleteTarget(null);
                  handleDeleteCategoryWithAnim(id);
                }}
                className="zp-btn-press h-11 rounded-xl px-5 text-[15px] font-medium text-white disabled:opacity-50"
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
