import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Database,
  Download,
  ExternalLink,
  FileUp,
  FolderInput,
  GripVertical,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import { DOCUMENT_FILE_ACCEPT, getDocumentFormat, getFormatMeta } from '../../core/doc';
import { sanitizeCoverImageUrl } from '../../core/html';
import type { AppController, Category, HtmlDocument } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useXiaomiReorder } from '../../shared/useXiaomiReorder';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { ZEN_CATEGORY_SWATCHES, formatShortTime, groupDocumentsByTime, renderCategoryIcon } from './helpers';

interface PaperLibraryViewProps {
  controller: AppController;
  variant: 'desktop-sidebar' | 'mobile-page';
  onVisibleDocIdsChange?: (ids: string[]) => void;
  hideHomeHeader?: boolean;
  enterBatchNonce?: number;
  onExitFolderDetail?: () => void;
  onBatchModeChange?: (active: boolean) => void;
  onReorderDraggingChange?: (dragging: boolean) => void;
  quickImportCategoryId?: string | null;
  onFinishQuickImport?: () => void;
}

interface DesktopCategoryDocListProps {
  items: HtmlDocument[];
  batchMode: boolean;
  batchBusy: boolean;
  canReorder: boolean;
  activeDocId: string | null;
  selectedIds: Set<string>;
  exitingDocIds: Set<string>;
  exitingDocIdsRef: React.RefObject<Set<string>>;
  starPopMap: Record<string, number>;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onEnterBatchMode: (docId: string) => void;
  onToggleSelect: (docId: string) => void;
  onOpenDoc: (docId: string) => void;
  onActionDoc: (doc: HtmlDocument) => void;
  onReorder: (orderedIds: string[]) => Promise<void>;
  renderSelectDot: (checked: boolean, size?: 'sm' | 'md') => React.ReactNode;
}

const DesktopCategoryDocList: React.FC<DesktopCategoryDocListProps> = ({
  items,
  batchMode,
  batchBusy,
  canReorder,
  activeDocId,
  selectedIds,
  exitingDocIds,
  exitingDocIdsRef,
  starPopMap,
  scrollContainerRef,
  onEnterBatchMode,
  onToggleSelect,
  onOpenDoc,
  onActionDoc,
  onReorder,
  renderSelectDot,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemIds = useMemo(() => items.map((d) => d.id), [items]);
  const reorder = useXiaomiReorder({
    itemIds,
    reorderEnabled: canReorder && !batchBusy && exitingDocIds.size === 0,
    longPressEnabled: !batchMode && !batchBusy,
    scrollContainerRef,
    listContainerRef: listRef,
    onLongPressTap: onEnterBatchMode,
    onReorder,
  });

  return (
    <div
      ref={listRef}
      className="zp-reorder-list"
      data-variant="sidebar"
      data-reordering={reorder.isActive ? 'true' : 'false'}
    >
      {reorder.isActive && (
        <div
          ref={reorder.setPlaceholderRef}
          aria-hidden="true"
          className="zp-reorder-placeholder"
        />
      )}
      {items.map((doc) => {
        const app = getAppDescriptor(doc.sourceAppId);
        const docFormat = getDocumentFormat(doc);
        const formatMeta = docFormat !== 'html' ? getFormatMeta(docFormat) : null;
        const active = !batchMode && activeDocId === doc.id;
        const checked = selectedIds.has(doc.id);
        const isExiting = exitingDocIds.has(doc.id);
        const starNonce = starPopMap[doc.id] ?? 0;
        const isThisActive = reorder.activeId === doc.id;
        const isLifted = isThisActive && (reorder.phase === 'armed' || reorder.phase === 'dragging');
        const isSettling = isThisActive && reorder.phase === 'settling';
        return (
          <div
            key={doc.id}
            ref={(el) => reorder.setItemRef(doc.id, el)}
            className="zp-collapse-wrap"
            data-exiting={isExiting ? 'true' : 'false'}
          >
            <div className="zp-collapse-inner">
              <div
                data-doc-row-id={doc.id}
                data-lifted={isLifted ? 'true' : 'false'}
                data-settling={isSettling ? 'true' : 'false'}
                className="zp-row zp-press zp-reorder-card group relative my-[1px] flex items-center rounded-[7px]"
                style={{
                  backgroundColor:
                    active || (batchMode && checked)
                      ? 'var(--zp-surface-active)'
                      : undefined,
                }}
              >
                <button
                  type="button"
                  disabled={isExiting || batchBusy}
                  aria-pressed={batchMode ? checked : undefined}
                  {...reorder.getRowBindProps(doc.id)}
                  onClick={() => {
                    if (exitingDocIdsRef.current.has(doc.id)) return;
                    if (reorder.consumeSuppressedClick(doc.id)) return;
                    if (batchMode) onToggleSelect(doc.id);
                    else onOpenDoc(doc.id);
                  }}
                  className={`flex min-w-0 flex-1 select-none items-center gap-2 py-2 pr-1 text-left ${batchMode ? 'pl-2.5' : 'pl-5'}`}
                  style={{ WebkitTouchCallout: 'none' }}
                >
                  {batchMode && renderSelectDot(checked, 'sm')}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <div
                        className="truncate text-[13px] font-medium leading-[18px]"
                        style={{ color: 'var(--zp-ink-primary)' }}
                      >
                        {doc.title}
                      </div>
                      {doc.starred && (
                        <Star
                          key={starNonce}
                          className={`h-3 w-3 shrink-0 ${starNonce > 0 ? 'zp-star-pop' : ''}`}
                          style={{ color: '#D97706' }}
                          fill="currentColor"
                        />
                      )}
                      {formatMeta && (
                        <span
                          className="shrink-0 rounded px-1.5 py-[1px] text-[10px] font-semibold tracking-wide"
                          style={{
                            backgroundColor: formatMeta.badgeBg,
                            color: formatMeta.badgeColor,
                          }}
                        >
                          {formatMeta.label}
                        </span>
                      )}
                    </div>
                    <div
                      className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] tabular-nums"
                      style={{ color: 'var(--zp-ink-secondary)' }}
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: app.brandColor }}
                      />
                      <span className="truncate">{app.name}</span>
                      {docFormat === 'pdf' && doc.pageCount ? (
                        <>
                          <span>·</span>
                          <span className="shrink-0">{doc.pageCount} 页</span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span className="shrink-0">{formatShortTime(doc.updatedAt)}</span>
                    </div>
                  </div>
                </button>
                {batchMode && canReorder && (
                  <div
                    role="button"
                    tabIndex={-1}
                    aria-label={`拖动排序 ${doc.title}`}
                    {...reorder.getHandleBindProps(doc.id)}
                    className="zp-drag-handle mr-1 flex h-7 w-7 shrink-0 cursor-grab items-center justify-center rounded active:cursor-grabbing"
                    style={{ color: 'var(--zp-ink-tertiary)' }}
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </div>
                )}
                {!batchMode && (
                  <button
                    type="button"
                    disabled={isExiting}
                    aria-label="文档操作"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!exitingDocIdsRef.current.has(doc.id)) {
                        onActionDoc(doc);
                      }
                    }}
                    className="zp-ghost zp-btn-press mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100"
                    style={{ color: 'var(--zp-ink-tertiary)' }}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const PaperLibraryView: React.FC<PaperLibraryViewProps> = ({
  controller,
  variant,
  onVisibleDocIdsChange,
  hideHomeHeader = false,
  enterBatchNonce = 0,
  onExitFolderDetail,
  onBatchModeChange,
  onReorderDraggingChange,
  quickImportCategoryId = null,
  onFinishQuickImport,
}) => {
  const { state, actions } = controller;
  const isSidebar = variant === 'desktop-sidebar';

  const [collapsedCatIds, setCollapsedCatIds] = useState<Set<string>>(() => new Set());
  const [moreOpen, setMoreOpen] = useState(false);
  const [catMenuId, setCatMenuId] = useState<string | null>(null);
  const [creatingCat, setCreatingCat] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catNameDraft, setCatNameDraft] = useState('');
  const [deleteCatTarget, setDeleteCatTarget] = useState<Category | null>(null);

  const [actionDoc, setActionDoc] = useState<HtmlDocument | null>(null);
  const [moveDoc, setMoveDoc] = useState<HtmlDocument | null>(null);
  const [renameDoc, setRenameDoc] = useState<HtmlDocument | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteDoc, setDeleteDoc] = useState<HtmlDocument | null>(null);

  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const [exitingDocIds, setExitingDocIds] = useState<Set<string>>(() => new Set());
  const exitingDocIdsRef = useRef<Set<string>>(new Set());
  const exitTimersRef = useRef<Set<number>>(new Set());
  const pendingDeletesRef = useRef<Set<() => void>>(new Set());
  const mountedRef = useRef(true);
  const [starPopMap, setStarPopMap] = useState<Record<string, number>>({});

  const [quickImportSelectedIds, setQuickImportSelectedIds] = useState<Set<string>>(() => new Set());
  const [quickImportBusy, setQuickImportBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileListRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const lastEnterBatchNonceRef = useRef(enterBatchNonce);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timerId of exitTimersRef.current) {
        window.clearTimeout(timerId);
      }
      exitTimersRef.current.clear();
      // Flush any confirmed pending deletes immediately so navigating away mid-collapse never drops them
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

  const triggerStarPop = (docId: string) => {
    setStarPopMap((prev) => ({ ...prev, [docId]: (prev[docId] ?? 0) + 1 }));
  };

  const handleDeleteDocWithCollapse = (docId: string) => {
    if (exitingDocIdsRef.current.has(docId)) return;
    const commitDelete = () => {
      pendingDeletesRef.current.delete(commitDelete);
      void (async () => {
        try {
          await actions.deleteDocument(docId);
        } finally {
          exitingDocIdsRef.current.delete(docId);
          if (mountedRef.current) {
            setExitingDocIds(new Set(exitingDocIdsRef.current));
          }
        }
      })();
    };
    exitingDocIdsRef.current.add(docId);
    if (prefersReducedMotion()) {
      commitDelete();
      return;
    }
    setExitingDocIds(new Set(exitingDocIdsRef.current));
    pendingDeletesRef.current.add(commitDelete);
    scheduleExitTimer(commitDelete, 210);
  };

  useEffect(() => {
    if (enterBatchNonce > lastEnterBatchNonceRef.current) {
      lastEnterBatchNonceRef.current = enterBatchNonce;
      if (!quickImportCategoryId) {
        setBatchMode(true);
      }
    }
  }, [enterBatchNonce, quickImportCategoryId]);

  const categoryMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const sortedCategories = useMemo(
    () =>
      [...state.categories].sort((a, b) => {
        if (a.id === INBOX_CATEGORY_ID) return 1;
        if (b.id === INBOX_CATEGORY_ID) return -1;
        return a.sortOrder - b.sortOrder;
      }),
    [state.categories]
  );

  const quickImportCategory =
    !isSidebar && quickImportCategoryId
      ? categoryMap.get(quickImportCategoryId) ?? null
      : null;
  const inQuickImport = Boolean(quickImportCategory);

  const activeCategory = state.selectedCategoryId
    ? categoryMap.get(state.selectedCategoryId) ?? null
    : null;
  const activeSourceApp = state.selectedAppId
    ? getAppDescriptor(state.selectedAppId)
    : null;
  const inFolderDetail =
    !isSidebar &&
    !inQuickImport &&
    Boolean(state.selectedCategoryId || state.onlyStarred || state.selectedAppId);
  const activeFolderTitle = activeCategory
    ? activeCategory.name
    : state.onlyStarred
      ? '星标文档'
      : activeSourceApp
        ? activeSourceApp.name
        : '文件夹';

  const handleQuickClipboardImport = async () => {
    const targetCat =
      state.selectedCategoryId && state.selectedCategoryId !== INBOX_CATEGORY_ID
        ? state.selectedCategoryId
        : undefined;
    const res = await actions.importFromClipboard(targetCat);
    if (res !== 'imported' && res !== 'fetch-failed') {
      actions.setSimulatorOpen(true);
    }
  };

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of state.documents) map.set(d.categoryId, (map.get(d.categoryId) ?? 0) + 1);
    return map;
  }, [state.documents]);

  const docsByCategory = useMemo(() => {
    const map = new Map<string, HtmlDocument[]>();
    for (const doc of state.filteredDocuments) {
      const list = map.get(doc.categoryId) ?? [];
      list.push(doc);
      map.set(doc.categoryId, list);
    }
    return map;
  }, [state.filteredDocuments]);

  const mobileGroups = useMemo(
    () => groupDocumentsByTime(state.filteredDocuments, 'updatedAt'),
    [state.filteredDocuments]
  );

  const hasSearch = state.searchQuery.trim().length > 0;
  const isManualSort = state.settings.docSortMode === 'manual';

  const mobileFlatDocs = useMemo(
    () => (isManualSort ? state.filteredDocuments : mobileGroups.flatMap((g) => g.items)),
    [isManualSort, state.filteredDocuments, mobileGroups]
  );

  const mobileFlatDocIds = useMemo(
    () => mobileFlatDocs.map((d) => d.id),
    [mobileFlatDocs]
  );

  // Publish visible ordered document IDs for desktop ↑/↓ keyboard navigation
  useEffect(() => {
    if (!isSidebar || !onVisibleDocIdsChange) return;
    const ordered: string[] = [];
    for (const cat of sortedCategories) {
      if (collapsedCatIds.has(cat.id)) continue;
      const items = docsByCategory.get(cat.id);
      if (items) {
        for (const item of items) ordered.push(item.id);
      }
    }
    onVisibleDocIdsChange(ordered);
  }, [isSidebar, onVisibleDocIdsChange, sortedCategories, docsByCategory, collapsedCatIds]);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchMoveOpen(false);
    setBatchDeleteConfirm(false);
    setBatchBusy(false);
  };

  useEffect(() => {
    setQuickImportSelectedIds(new Set());
    setQuickImportBusy(false);
    if (quickImportCategoryId) {
      setBatchMode(false);
      setSelectedIds(new Set());
      setMoreOpen(false);
      setActionDoc(null);
    }
  }, [quickImportCategoryId]);

  useLayoutEffect(() => {
    onBatchModeChange?.(batchMode || inQuickImport);
    return () => {
      onBatchModeChange?.(false);
    };
  }, [batchMode, inQuickImport, onBatchModeChange]);

  useBackHandler(
    inQuickImport,
    () => {
      if (!quickImportBusy) onFinishQuickImport?.();
    },
    BACK_PRIORITY.BATCH_MODE
  );
  useBackHandler(batchMode && !inQuickImport, () => { if (!batchBusy) exitBatchMode(); }, BACK_PRIORITY.BATCH_MODE);
  useBackHandler(moreOpen, () => setMoreOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(Boolean(catMenuId), () => setCatMenuId(null), BACK_PRIORITY.SHEET);
  useBackHandler(Boolean(actionDoc), () => setActionDoc(null), BACK_PRIORITY.SHEET);
  useBackHandler(Boolean(moveDoc), () => setMoveDoc(null), BACK_PRIORITY.SHEET);
  useBackHandler(batchMoveOpen, () => { if (!batchBusy) setBatchMoveOpen(false); }, BACK_PRIORITY.SHEET);
  useBackHandler(batchDeleteConfirm, () => { if (!batchBusy) setBatchDeleteConfirm(false); }, BACK_PRIORITY.MODAL);
  useBackHandler(Boolean(renameDoc), () => setRenameDoc(null), BACK_PRIORITY.MODAL);
  useBackHandler(Boolean(deleteDoc), () => setDeleteDoc(null), BACK_PRIORITY.MODAL);
  useBackHandler(
    creatingCat || Boolean(editingCat),
    () => {
      setCreatingCat(false);
      setEditingCat(null);
    },
    BACK_PRIORITY.MODAL
  );
  useBackHandler(Boolean(deleteCatTarget), () => setDeleteCatTarget(null), BACK_PRIORITY.MODAL);

  const enterBatchModeWith = (docId: string) => {
    setMoreOpen(false);
    setActionDoc(null);
    setBatchMode(true);
    setSelectedIds(new Set([docId]));
  };

  const canReorderMobile = !isSidebar && !hasSearch && !inQuickImport && !batchBusy && exitingDocIds.size === 0;

  const mobileReorder = useXiaomiReorder({
    itemIds: mobileFlatDocIds,
    reorderEnabled: canReorderMobile,
    longPressEnabled: !isSidebar && !batchMode && !inQuickImport && !batchBusy,
    listContainerRef: mobileListRef,
    onLongPressTap: enterBatchModeWith,
    onReorder: (orderedIds) => actions.reorderDocuments(orderedIds),
    onDraggingChange: onReorderDraggingChange,
  });

  useBackHandler(mobileReorder.isActive, mobileReorder.cancelDrag, BACK_PRIORITY.SHEET);

  const useFlatMobileList = isManualSort || mobileReorder.isDragging;

  const mobileDisplayEntries = useMemo(() => {
    if (useFlatMobileList) {
      return mobileFlatDocs.map((doc) => ({ kind: 'doc' as const, key: doc.id, doc }));
    }
    const entries: Array<
      | { kind: 'header'; key: string; label: string }
      | { kind: 'doc'; key: string; doc: HtmlDocument }
    > = [];
    for (const group of mobileGroups) {
      entries.push({ kind: 'header', key: `__grp_${group.label}`, label: group.label });
      for (const doc of group.items) {
        entries.push({ kind: 'doc', key: doc.id, doc });
      }
    }
    return entries;
  }, [useFlatMobileList, mobileFlatDocs, mobileGroups]);

  const importableDocIds = useMemo(
    () =>
      inQuickImport && quickImportCategoryId
        ? state.filteredDocuments
            .filter((d) => d.categoryId !== quickImportCategoryId)
            .map((d) => d.id)
        : [],
    [inQuickImport, quickImportCategoryId, state.filteredDocuments]
  );

  const allImportableSelected =
    importableDocIds.length > 0 && importableDocIds.every((id) => quickImportSelectedIds.has(id));

  const toggleQuickImportDoc = (docId: string) => {
    setQuickImportSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const toggleSelectAllImportable = () => {
    if (allImportableSelected) {
      setQuickImportSelectedIds(new Set());
    } else {
      setQuickImportSelectedIds(new Set(importableDocIds));
    }
  };

  // Prune off-filter / already-in-folder selections during quick import
  useEffect(() => {
    if (!inQuickImport) return;
    const allowed = new Set(importableDocIds);
    setQuickImportSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (allowed.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [inQuickImport, importableDocIds]);

  // Allow Escape to cancel quick-import multi-select mode
  useEffect(() => {
    if (!inQuickImport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !quickImportBusy &&
        !state.activeDocId &&
        !state.importingUrl &&
        !state.simulatorOpen &&
        !state.backupModalOpen &&
        !state.guideModalOpen
      ) {
        onFinishQuickImport?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    inQuickImport,
    quickImportBusy,
    onFinishQuickImport,
    state.activeDocId,
    state.importingUrl,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
  ]);

  // Prune off-filter / deleted selections so hidden items can never be deleted unseen;
  // auto-exit cleanly when library becomes empty.
  useEffect(() => {
    if (!batchMode) return;
    if (state.documents.length === 0) {
      exitBatchMode();
      return;
    }
    const visible = new Set(state.filteredDocuments.map((d) => d.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visible.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [batchMode, state.documents.length, state.filteredDocuments]);

  // Allow Escape to exit multi-select edit mode only when no modal/sheet is open above it
  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !batchMoveOpen &&
        !batchDeleteConfirm &&
        !batchBusy &&
        !creatingCat &&
        !editingCat &&
        !deleteCatTarget &&
        (isSidebar || !state.activeDocId) &&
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
    isSidebar,
    batchMode,
    batchMoveOpen,
    batchDeleteConfirm,
    batchBusy,
    creatingCat,
    editingCat,
    deleteCatTarget,
    state.activeDocId,
    state.importingUrl,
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

  const visibleDocIds = useMemo(
    () => state.filteredDocuments.map((d) => d.id),
    [state.filteredDocuments]
  );

  const allVisibleSelected =
    visibleDocIds.length > 0 && visibleDocIds.every((id) => selectedIds.has(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleDocIds));
    }
  };

  const handleBatchDeleteWithCascade = () => {
    if (batchBusy) return;
    const baseOrder = isSidebar
      ? sortedCategories.flatMap((cat) => (docsByCategory.get(cat.id) ?? []).map((d) => d.id))
      : mobileFlatDocs.map((d) => d.id);
    const ordered = baseOrder.filter(
      (id) => selectedIds.has(id) && !exitingDocIdsRef.current.has(id)
    );
    const seen = new Set(ordered);
    for (const id of selectedIds) {
      if (!seen.has(id) && !exitingDocIdsRef.current.has(id)) {
        ordered.push(id);
      }
    }
    if (ordered.length === 0) {
      exitBatchMode();
      return;
    }

    setBatchBusy(true);
    setBatchDeleteConfirm(false);

    const rawTotal = ordered.length > 1 ? (ordered.length - 1) * 26 : 0;
    const staggerTotal = Math.min(rawTotal, 150);

    const markExiting = (docId: string) => {
      exitingDocIdsRef.current.add(docId);
      if (mountedRef.current) {
        setExitingDocIds(new Set(exitingDocIdsRef.current));
      }
    };

    const commitBatchDelete = () => {
      pendingDeletesRef.current.delete(commitBatchDelete);
      void (async () => {
        try {
          await actions.batchDeleteDocuments(ordered);
        } finally {
          for (const id of ordered) {
            exitingDocIdsRef.current.delete(id);
          }
          if (mountedRef.current) {
            setExitingDocIds(new Set(exitingDocIdsRef.current));
            exitBatchMode();
          }
        }
      })();
    };

    if (prefersReducedMotion()) {
      for (const id of ordered) exitingDocIdsRef.current.add(id);
      commitBatchDelete();
      return;
    }

    ordered.forEach((id, idx) => {
      const delay =
        idx === 0
          ? 0
          : rawTotal <= 150
            ? idx * 26
            : Math.round((idx / (ordered.length - 1)) * 150);
      if (delay === 0) {
        markExiting(id);
      } else {
        scheduleExitTimer(() => markExiting(id), delay);
      }
    });

    pendingDeletesRef.current.add(commitBatchDelete);
    scheduleExitTimer(commitBatchDelete, 220 + staggerTotal);
  };

  const renderSelectDot = (checked: boolean, size: 'sm' | 'md' = 'sm') => (
    <span
      className={`zp-check-pop flex shrink-0 items-center justify-center rounded-full border transition-colors ${
        size === 'md' ? 'h-[22px] w-[22px]' : 'h-[17px] w-[17px]'
      }`}
      style={
        checked
          ? {
              backgroundColor: 'var(--zp-accent)',
              borderColor: 'var(--zp-accent)',
              color: 'var(--zp-accent-fg)',
            }
          : {
              backgroundColor: 'transparent',
              borderColor: 'var(--zp-border-strong)',
            }
      }
    >
      {checked && (
        <Check
          className={`zp-check-pop ${size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'}`}
          strokeWidth={2.5}
        />
      )}
    </span>
  );

  const hasFilters = Boolean(
    state.searchQuery.trim() || state.selectedCategoryId || state.selectedAppId || state.onlyStarred
  );

  const toggleCollapse = (catId: string) => {
    setCollapsedCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = catNameDraft.trim();
    if (!trimmed) return;
    if (editingCat) {
      await actions.updateCategory(editingCat.id, { name: trimmed });
    } else {
      const color = ZEN_CATEGORY_SWATCHES[state.categories.length % ZEN_CATEGORY_SWATCHES.length];
      await actions.createCategory(trimmed, color, 'folder');
    }
    setCreatingCat(false);
    setEditingCat(null);
    setCatNameDraft('');
  };

  // Shared inline modals (actions / move / rename / delete / category edit)
  const renderSharedSheets = () => (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOCUMENT_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void actions.importLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {actionDoc && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[65] flex items-end justify-center md:items-center md:p-4 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setActionDoc(null)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-4 pt-2.5 md:max-w-sm md:rounded-2xl md:border md:pt-4 zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20 md:hidden" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-2 border-b px-2 pb-3" style={{ borderColor: 'var(--zp-border)' }}>
              <div className="truncate text-[17.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                {actionDoc.title}
              </div>
              <div className="mt-1 truncate text-[13.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                {getAppDescriptor(actionDoc.sourceAppId).name} · {formatShortTime(actionDoc.updatedAt)}
              </div>
            </div>
            <div className="space-y-0.5 py-1">
              {[
                {
                  icon: (
                    <Star
                      key={starPopMap[actionDoc.id] ?? 0}
                      className={`h-[22px] w-[22px] ${(starPopMap[actionDoc.id] ?? 0) > 0 ? 'zp-star-pop' : ''}`}
                      style={{ color: actionDoc.starred ? '#D97706' : 'var(--zp-ink-secondary)' }}
                      fill={actionDoc.starred ? 'currentColor' : 'none'}
                    />
                  ),
                  label: actionDoc.starred ? '取消收藏' : '收藏',
                  onClick: () => {
                    triggerStarPop(actionDoc.id);
                    void actions.toggleStar(actionDoc.id);
                  },
                },
                {
                  icon: <Pencil className="h-[22px] w-[22px]" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '重命名',
                  onClick: () => {
                    setRenameDraft(actionDoc.title);
                    setRenameDoc(actionDoc);
                  },
                },
                {
                  icon: <FolderInput className="h-[22px] w-[22px]" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '移动到分类',
                  onClick: () => setMoveDoc(actionDoc),
                },
                {
                  icon: <ExternalLink className="h-[22px] w-[22px]" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '用其他应用打开',
                  onClick: () => void actions.openDocumentWithExternalApp(actionDoc.id),
                },
                {
                  icon: <Download className="h-[22px] w-[22px]" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '分享 / 导出文件',
                  onClick: () => void actions.exportDocumentHtml(actionDoc.id),
                },
                {
                  icon: <Trash2 className="h-[22px] w-[22px]" style={{ color: 'var(--zp-danger)' }} />,
                  label: '删除',
                  danger: true,
                  disabled: exitingDocIds.has(actionDoc.id),
                  onClick: () => {
                    if (!exitingDocIdsRef.current.has(actionDoc.id)) {
                      setDeleteDoc(actionDoc);
                    }
                  },
                },
              ].map((item, idx) => (
                <React.Fragment key={item.label}>
                  {item.danger && (
                    <div className="my-1.5 border-t" style={{ borderColor: 'var(--zp-border)' }} />
                  )}
                  <button
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      setActionDoc(null);
                      item.onClick();
                    }}
                    className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium disabled:opacity-40"
                    style={
                      {
                        color: item.danger ? 'var(--zp-danger)' : 'var(--zp-ink-primary)',
                        '--stagger-i': idx,
                      } as React.CSSProperties
                    }
                  >
                    {item.icon}
                    {item.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setActionDoc(null)}
              className="zp-btn-press mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium active:opacity-80 md:hidden"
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

      <CategoryPickerSheet
        open={moveDoc !== null}
        title="移动到分类"
        subtitle={moveDoc?.title}
        categories={state.categories}
        selectedId={moveDoc?.categoryId}
        onSelect={(catId) => {
          if (moveDoc) return actions.reassignDocumentCategory(moveDoc.id, catId);
        }}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setMoveDoc(null)}
      />

      {renameDoc && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setRenameDoc(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renameDraft.trim()) return;
              await actions.renameDocument(renameDoc.id, renameDraft.trim());
              setRenameDoc(null);
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
          >
            <h3 className="text-[16px] font-semibold">重命名</h3>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="mt-3 h-11 w-full rounded-xl border px-3.5 text-[15px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameDoc(null)}
                className="zp-btn-press h-10 rounded-xl px-4 text-[14.5px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="zp-btn-press h-10 rounded-xl px-5 text-[14.5px] font-medium"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteDoc && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteDoc(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[16px] font-semibold">删除文档？</h3>
            <p className="mt-1.5 text-[14px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              将永久删除「{deleteDoc.title}」，删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteDoc(null)}
                className="zp-btn-press h-10 rounded-xl px-4 text-[14.5px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={exitingDocIds.has(deleteDoc.id)}
                onClick={() => {
                  const id = deleteDoc.id;
                  if (exitingDocIdsRef.current.has(id)) return;
                  setDeleteDoc(null);
                  handleDeleteDocWithCollapse(id);
                }}
                className="zp-btn-press h-10 rounded-xl px-5 text-[14.5px] font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {(creatingCat || editingCat) && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => {
            setCreatingCat(false);
            setEditingCat(null);
          }}
        >
          <form
            onSubmit={handleSaveCategory}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-[12px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
          >
            <h3 className="text-[14px] font-semibold">{editingCat ? '重命名分类' : '新建分类'}</h3>
            <input
              autoFocus
              required
              maxLength={24}
              value={catNameDraft}
              onChange={(e) => setCatNameDraft(e.target.value)}
              placeholder="分类名称"
              className="mt-2.5 h-[36px] w-full rounded-[7px] border px-2.5 text-[13px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreatingCat(false);
                  setEditingCat(null);
                }}
                className="zp-btn-press h-[32px] rounded-[6px] px-3 text-[12.5px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="zp-btn-press h-[32px] rounded-[6px] px-3.5 text-[12.5px] font-medium"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                {editingCat ? '保存' : '创建'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteCatTarget && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteCatTarget(null)}
        >
          <div
            className="w-full max-w-xs rounded-[12px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14px] font-semibold">删除分类「{deleteCatTarget.name}」？</h3>
            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              分类下 {categoryCounts.get(deleteCatTarget.id) ?? 0} 篇文档会移入「未分类」。
            </p>
            <div className="mt-3.5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteCatTarget(null)}
                className="zp-btn-press h-[32px] rounded-[6px] px-3 text-[12.5px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteCatTarget.id;
                  setDeleteCatTarget(null);
                  await actions.deleteCategory(id);
                }}
                className="zp-btn-press h-[32px] rounded-[6px] px-3.5 text-[12.5px] font-medium text-white"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
      <CategoryPickerSheet
        open={batchMoveOpen}
        title={`移动 ${selectedIds.size} 篇文档`}
        categories={state.categories}
        onSelect={async (catId) => {
          if (batchBusy) return;
          const ids = Array.from(selectedIds);
          setBatchBusy(true);
          try {
            if (ids.length > 0) {
              await actions.batchMoveDocuments(ids, catId);
            }
          } finally {
            exitBatchMode();
          }
        }}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => {
          if (!batchBusy) setBatchMoveOpen(false);
        }}
      />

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
            <h3 className="text-[16px] font-semibold">删除所选 {selectedIds.size} 篇文档？</h3>
            <p className="mt-1.5 text-[14px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setBatchDeleteConfirm(false)}
                className="zp-btn-press h-10 rounded-xl px-4 text-[14.5px] disabled:opacity-40"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDeleteWithCascade}
                className="zp-btn-press h-10 rounded-xl px-5 text-[14.5px] font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                {batchBusy ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // ==================== DESKTOP: Orca Repo→Worktree Sidebar List ====================
  if (isSidebar) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {(state.filteredDocuments.length > 0 || batchMode) && (
          <div className="flex h-[26px] shrink-0 items-center justify-between px-3.5">
            <span className="text-[11px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
              {batchMode ? `已选 ${selectedIds.size} 篇` : `${state.filteredDocuments.length} 篇`}
            </span>
            <div className="flex items-center gap-2.5">
              {isManualSort && (
                <button
                  type="button"
                  disabled={batchBusy}
                  title="恢复按时间排序"
                  onClick={() => void actions.setDocSortMode('time')}
                  className="zp-btn-press inline-flex items-center gap-1 text-[11.5px] font-medium transition-colors hover:underline disabled:opacity-40"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Clock className="h-3 w-3" />
                  按时间
                </button>
              )}
              {batchMode && (
                <button
                  type="button"
                  disabled={batchBusy}
                  onClick={toggleSelectAllVisible}
                  className="zp-btn-press text-[11.5px] font-medium transition-colors hover:underline disabled:opacity-40"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  {allVisibleSelected ? '取消全选' : '全选'}
                </button>
              )}
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
                className="zp-btn-press text-[11.5px] font-medium transition-colors hover:underline disabled:opacity-40"
                style={{ color: batchMode ? 'var(--zp-ink-primary)' : 'var(--zp-ink-secondary)' }}
              >
                {batchMode ? '完成' : '批量整理'}
              </button>
            </div>
          </div>
        )}
        <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto px-2 pb-4 pt-1 no-scrollbar">
          {state.filteredDocuments.length === 0 && hasFilters ? (
            <div className="px-3 py-10 text-center">
              <p className="text-[13px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                无匹配文档
              </p>
              <button
                type="button"
                onClick={() => {
                  actions.setSearchQuery('');
                  actions.setSelectedCategoryId(null);
                  actions.setSelectedAppId(null);
                  actions.setOnlyStarred(false);
                }}
                className="zp-btn-press mt-2 text-[12px] font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--zp-ink-primary)' }}
              >
                清除筛选
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedCategories.map((cat) => {
                const items = docsByCategory.get(cat.id) ?? [];
                // When filtering/searching, hide empty categories
                if (hasFilters && items.length === 0) return null;
                const isCollapsed = collapsedCatIds.has(cat.id);
                return (
                  <section key={cat.id}>
                    <div className="group flex h-[28px] items-center gap-1 px-1.5">
                      <button
                        type="button"
                        onClick={() => toggleCollapse(cat.id)}
                        className="flex min-w-0 flex-1 items-center gap-1 text-left"
                        style={{ color: 'var(--zp-ink-secondary)' }}
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        )}
                        <span className="truncate text-[11.5px] font-semibold tracking-tight">
                          {cat.name}
                        </span>
                        <span className="ml-0.5 text-[11px] tabular-nums opacity-65">
                          {items.length}
                        </span>
                      </button>
                      {!cat.isSystem && (
                        <div className="relative">
                          <button
                            type="button"
                            aria-label={`${cat.name} 菜单`}
                            onClick={() => setCatMenuId((cur) => (cur === cat.id ? null : cat.id))}
                            className="zp-ghost zp-btn-press flex h-6 w-6 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                          {catMenuId === cat.id && (
                            <>
                              <div className="fixed inset-0 z-30" onClick={() => setCatMenuId(null)} />
                              <div
                                className="absolute right-0 top-6 z-40 w-28 rounded-[8px] border p-1 zp-float"
                                style={{
                                  backgroundColor: 'var(--zp-surface-elevated)',
                                  borderColor: 'var(--zp-border)',
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCatMenuId(null);
                                    setEditingCat(cat);
                                    setCatNameDraft(cat.name);
                                  }}
                                  className="zp-ghost zp-btn-press flex h-[30px] w-full items-center rounded-[5px] px-2 text-left text-[12px]"
                                >
                                  重命名
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCatMenuId(null);
                                    setDeleteCatTarget(cat);
                                  }}
                                  className="zp-ghost zp-btn-press flex h-[30px] w-full items-center rounded-[5px] px-2 text-left text-[12px]"
                                  style={{ color: 'var(--zp-danger)' }}
                                >
                                  删除
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {!isCollapsed && (
                      <div className="mt-0.5">
                        {items.length === 0 ? (
                          <div
                            className="px-6 py-1.5 text-[11.5px]"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            暂无文档
                          </div>
                        ) : (
                          <DesktopCategoryDocList
                            items={items}
                            batchMode={batchMode}
                            batchBusy={batchBusy}
                            canReorder={!hasSearch}
                            activeDocId={state.activeDocId}
                            selectedIds={selectedIds}
                            exitingDocIds={exitingDocIds}
                            exitingDocIdsRef={exitingDocIdsRef}
                            starPopMap={starPopMap}
                            scrollContainerRef={sidebarScrollRef}
                            onEnterBatchMode={enterBatchModeWith}
                            onToggleSelect={toggleSelectDoc}
                            onOpenDoc={(docId) => void actions.openDocument(docId)}
                            onActionDoc={setActionDoc}
                            onReorder={(orderedIds) => actions.reorderDocuments(orderedIds)}
                            renderSelectDot={renderSelectDot}
                          />
                        )}
                      </div>
                    )}
                  </section>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setCreatingCat(true);
                  setEditingCat(null);
                  setCatNameDraft('');
                }}
                className="zp-ghost zp-btn-press flex h-[32px] w-full items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-tertiary)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建分类
              </button>
            </div>
          )}
        </div>

        {batchMode && (
          <div
            className="zp-bar-up flex shrink-0 items-center justify-between gap-1.5 border-t px-2.5 py-2"
            style={{
              backgroundColor: 'var(--zp-toast-bg)',
              color: 'var(--zp-toast-fg)',
              borderColor: 'var(--zp-border)',
            }}
          >
            <span className="truncate text-[12px] font-medium tabular-nums">
              已选 {selectedIds.size} 篇
            </span>
            <div className="flex shrink-0 items-center gap-2 text-[12px]">
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchBusy}
                onClick={() => setBatchMoveOpen(true)}
                className="zp-btn-press font-medium underline-offset-2 hover:underline disabled:opacity-40"
              >
                移到分类
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchBusy}
                onClick={() => setBatchDeleteConfirm(true)}
                className="zp-btn-press font-medium underline-offset-2 hover:underline disabled:opacity-40"
                style={{ color: 'var(--zp-toast-danger)' }}
              >
                删除
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={exitBatchMode}
                className="zp-btn-press opacity-75 hover:opacity-100 disabled:opacity-40"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {renderSharedSheets()}
      </div>
    );
  }

  // ==================== MOBILE: Comfortable Native-Scale Single-Pane List ====================
  const showOwnHeader = !hideHomeHeader || batchMode || inQuickImport || inFolderDetail;

  return (
    <div
      className={`flex flex-col ${showOwnHeader ? 'min-h-[100dvh]' : 'flex-1'}`}
      style={{ backgroundColor: 'var(--zp-bg)' }}
    >
      {showOwnHeader ? (
        <header
          className="sticky top-0 z-20 border-b"
          style={{
            backgroundColor: 'var(--zp-bg)',
            borderColor: 'var(--zp-border)',
            paddingTop: 'var(--hv-safe-top)',
          }}
        >
          {/* 56px mobile header — Quick Import / Edit Mode / Folder Detail / Standalone Home */}
          {inQuickImport && quickImportCategory ? (
            <div className="flex h-14 items-center justify-between gap-2 px-4">
              <button
                type="button"
                disabled={quickImportBusy}
                onClick={() => onFinishQuickImport?.()}
                className="zp-btn-press -ml-2 flex min-h-[44px] shrink-0 items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <div className="min-w-0 flex-1 text-center">
                <div
                  className="truncate text-[15.5px] font-semibold leading-tight"
                  style={{ color: 'var(--zp-ink-primary)' }}
                >
                  导入到「{quickImportCategory.name}」
                </div>
                <div
                  className="mt-0.5 text-[12px] tabular-nums"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  已选 {quickImportSelectedIds.size} 篇
                </div>
              </div>
              <button
                type="button"
                disabled={importableDocIds.length === 0 || quickImportBusy}
                onClick={toggleSelectAllImportable}
                className="zp-btn-press -mr-2 flex min-h-[44px] shrink-0 items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
                style={{ color: 'var(--zp-ink-primary)' }}
              >
                {allImportableSelected ? '取消全选' : '全选'}
              </button>
            </div>
          ) : batchMode ? (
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
                已选 {selectedIds.size} 项
              </span>
              <button
                type="button"
                disabled={visibleDocIds.length === 0 || batchBusy}
                onClick={toggleSelectAllVisible}
                className="zp-btn-press -mr-2 flex min-h-[44px] items-center rounded-xl px-2.5 text-[15px] font-medium active:opacity-70 disabled:opacity-40"
                style={{ color: 'var(--zp-ink-primary)' }}
              >
                {allVisibleSelected ? '取消全选' : '全选'}
              </button>
            </div>
          ) : inFolderDetail ? (
            <div className="flex h-14 items-center justify-between gap-2 px-3">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <button
                  type="button"
                  aria-label="返回文件夹总览"
                  onClick={() => {
                    if (onExitFolderDetail) {
                      onExitFolderDetail();
                    } else {
                      actions.setSelectedCategoryId(null);
                      actions.setSelectedAppId(null);
                      actions.setOnlyStarred(false);
                    }
                  }}
                  className="zp-ghost zp-btn-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-primary)' }}
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                {activeCategory &&
                  (() => {
                    const activeCover = sanitizeCoverImageUrl(activeCategory.coverImage);
                    if (activeCover) {
                      return (
                        <img
                          src={activeCover}
                          alt=""
                          className="h-9 w-9 shrink-0 rounded-xl border object-cover"
                          style={{ borderColor: 'var(--zp-border)' }}
                        />
                      );
                    }
                    return (
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: activeCategory.isSystem
                            ? 'var(--zp-surface-subtle)'
                            : `${activeCategory.color}1A`,
                        }}
                      >
                        {renderCategoryIcon(
                          activeCategory.icon || 'folder',
                          'h-[18px] w-[18px]',
                          activeCategory.isSystem ? 'var(--zp-ink-secondary)' : activeCategory.color
                        )}
                      </span>
                    );
                  })()}
                <div className="min-w-0 flex-1 pl-0.5">
                  <h1
                    className="truncate text-[17.5px] font-bold tracking-tight"
                    style={{ color: 'var(--zp-ink-primary)' }}
                  >
                    {activeFolderTitle}
                  </h1>
                </div>
                <span
                  className="shrink-0 pr-1 text-[13px] tabular-nums"
                  style={{ color: 'var(--zp-ink-tertiary)' }}
                >
                  {state.filteredDocuments.length} 篇
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {isManualSort && (
                  <button
                    type="button"
                    aria-label="恢复按时间排序"
                    title="恢复按时间排序"
                    onClick={() => void actions.setDocSortMode('time')}
                    className="zp-ghost zp-btn-press flex h-10 w-10 items-center justify-center rounded-xl"
                    style={{ color: 'var(--zp-ink-secondary)' }}
                  >
                    <Clock className="h-[19px] w-[19px]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleQuickClipboardImport()}
                  className="zp-btn-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium active:opacity-80"
                  style={{
                    borderColor: 'var(--zp-border-strong)',
                    backgroundColor: 'var(--zp-surface-subtle)',
                    color: 'var(--zp-ink-primary)',
                  }}
                >
                  <ClipboardPaste className="h-4 w-4" />
                  粘贴
                </button>
                <button
                  type="button"
                  aria-label="导入文档"
                  onClick={() => actions.setSimulatorOpen(true)}
                  className="zp-ghost zp-btn-press -mr-1 flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-primary)' }}
                >
                  <Plus className="h-[22px] w-[22px]" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-14 items-center justify-between gap-2 px-4">
              <h1 className="text-[20px] font-bold tracking-tight" style={{ color: 'var(--zp-ink-primary)' }}>
                Yu's HTML
              </h1>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleQuickClipboardImport()}
                  className="zp-btn-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium active:opacity-80"
                  style={{
                    borderColor: 'var(--zp-border-strong)',
                    backgroundColor: 'var(--zp-surface-subtle)',
                    color: 'var(--zp-ink-primary)',
                  }}
                >
                  <ClipboardPaste className="h-4 w-4" />
                  粘贴
                </button>
                <button
                  type="button"
                  aria-label="导入文档"
                  onClick={() => actions.setSimulatorOpen(true)}
                  className="zp-ghost zp-btn-press flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-primary)' }}
                >
                  <Plus className="h-[22px] w-[22px]" />
                </button>
                <button
                  type="button"
                  aria-label="更多设置"
                  onClick={() => setMoreOpen((v) => !v)}
                  className="zp-ghost zp-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Settings className="h-[21px] w-[21px]" />
                </button>
              </div>
            </div>
          )}

          {/* 44px mobile search input */}
          <div className="px-4 pb-3">
            <div
              className="flex h-11 items-center gap-2.5 rounded-xl px-3.5"
              style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
            >
              <Search className="h-[18px] w-[18px] shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
              <input
                type="search"
                value={state.searchQuery}
                onChange={(e) => actions.setSearchQuery(e.target.value)}
                placeholder={
                  inQuickImport
                    ? '搜索要导入的文档…'
                    : inFolderDetail
                      ? `在「${activeFolderTitle}」中搜索…`
                      : '搜索标题或正文…'
                }
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
                style={{ color: 'var(--zp-ink-primary)' }}
              />
              {state.searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => actions.setSearchQuery('')}
                  className="zp-btn-press flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ color: 'var(--zp-ink-tertiary)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </header>
      ) : (
        /* Search bar moves with the document list content while steady home header stays anchored above */
        <div
          className="border-b px-4 py-2.5"
          style={{ backgroundColor: 'var(--zp-bg)', borderColor: 'var(--zp-border)' }}
        >
          <div
            className="flex h-11 items-center gap-2.5 rounded-xl px-3.5"
            style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
          >
            <Search className="h-[18px] w-[18px] shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
            <input
              type="search"
              value={state.searchQuery}
              onChange={(e) => actions.setSearchQuery(e.target.value)}
              placeholder="搜索标题或正文…"
              className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
              style={{ color: 'var(--zp-ink-primary)' }}
            />
            {state.searchQuery && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => actions.setSearchQuery('')}
                className="zp-btn-press flex h-8 w-8 items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-tertiary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Clean mobile list */}
      <div
        className="flex-1"
        style={{
          paddingBottom:
            inQuickImport || batchMode
              ? 'calc(84px + var(--hv-safe-bottom))'
              : 'calc(24px + var(--hv-safe-bottom))',
        }}
      >
        {mobileFlatDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <p className="text-[17px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
              {state.searchQuery.trim()
                ? '没有找到匹配文档'
                : inQuickImport
                  ? '还没有可导入的文档'
                  : inFolderDetail
                    ? `「${activeFolderTitle}」里还没有文档`
                    : '还没有保存的文档'}
            </p>
            <p className="mt-2 max-w-[280px] text-[14px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              {state.searchQuery.trim()
                ? '换个关键词试试，或清空当前搜索。'
                : inQuickImport
                  ? '先导入 HTML、PDF 或 Word 文档后，就可以批量快速归入此文件夹。'
                  : inFolderDetail
                    ? '可直接粘贴导入到此文件夹，或在主页长按已有文档移进来。'
                    : '支持 HTML、PDF 与 Word 文档，可从其他应用分享打开，或复制链接后一键粘贴导入。'}
            </p>
            <div className="mt-6 flex w-full max-w-[280px] flex-col gap-2.5">
              {state.searchQuery.trim() ? (
                <button
                  type="button"
                  onClick={() => actions.setSearchQuery('')}
                  className="zp-btn-press h-12 w-full rounded-2xl border text-[15px] font-medium"
                  style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                >
                  清空搜索
                </button>
              ) : inQuickImport ? (
                <button
                  type="button"
                  onClick={() => onFinishQuickImport?.()}
                  className="zp-btn-press flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-[15px] font-medium active:opacity-80"
                  style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                >
                  返回文件夹总览
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleQuickClipboardImport()}
                    className="zp-btn-press flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15.5px] font-semibold active:opacity-90"
                    style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
                  >
                    <ClipboardPaste className="h-5 w-5" />
                    {inFolderDetail ? '粘贴导入到此文件夹' : '粘贴链接 / 代码导入'}
                  </button>
                  {inFolderDetail ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (onExitFolderDetail) {
                          onExitFolderDetail();
                        } else {
                          actions.setSelectedCategoryId(null);
                          actions.setSelectedAppId(null);
                          actions.setOnlyStarred(false);
                        }
                      }}
                      className="zp-btn-press flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-[15px] font-medium active:opacity-80"
                      style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                    >
                      返回文件夹总览
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="zp-btn-press flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-[15px] font-medium active:opacity-80"
                      style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                    >
                      <FileUp className="h-5 w-5" />
                      选择本地文件（HTML / PDF / Word）
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div
            ref={mobileListRef}
            className="zp-reorder-list"
            data-variant="mobile"
            data-reordering={mobileReorder.isActive ? 'true' : 'false'}
          >
            {mobileReorder.isActive && (
              <div
                ref={mobileReorder.setPlaceholderRef}
                aria-hidden="true"
                className="zp-reorder-placeholder"
              />
            )}
            {mobileDisplayEntries.map((entry) => {
              if (entry.kind === 'header') {
                return (
                  <div
                    key={entry.key}
                    className="border-b px-4 py-2 text-[13px] font-medium"
                    style={{
                      backgroundColor: 'var(--zp-sidebar)',
                      borderColor: 'var(--zp-border)',
                      color: 'var(--zp-ink-secondary)',
                    }}
                  >
                    {entry.label}
                  </div>
                );
              }
              const doc = entry.doc;
              const app = getAppDescriptor(doc.sourceAppId);
              const docFormat = getDocumentFormat(doc);
              const formatMeta = docFormat !== 'html' ? getFormatMeta(docFormat) : null;
              const cat = categoryMap.get(doc.categoryId);
              const alreadyInTarget =
                inQuickImport && quickImportCategoryId !== null && doc.categoryId === quickImportCategoryId;
              const checked = inQuickImport
                ? quickImportSelectedIds.has(doc.id)
                : selectedIds.has(doc.id);
              const isSelectRow = batchMode || inQuickImport;
              const isExiting = exitingDocIds.has(doc.id);
              const starNonce = starPopMap[doc.id] ?? 0;
              const isThisActive = mobileReorder.activeId === doc.id;
              const isLifted =
                isThisActive && (mobileReorder.phase === 'armed' || mobileReorder.phase === 'dragging');
              const isSettling = isThisActive && mobileReorder.phase === 'settling';
              return (
                <div
                  key={doc.id}
                  ref={(el) => mobileReorder.setItemRef(doc.id, el)}
                  className="zp-collapse-wrap"
                  data-exiting={isExiting ? 'true' : 'false'}
                >
                  <div className="zp-collapse-inner">
                    <div
                      data-doc-row-id={doc.id}
                      data-lifted={isLifted ? 'true' : 'false'}
                      data-settling={isSettling ? 'true' : 'false'}
                      className={`zp-row zp-press zp-reorder-card flex min-h-[72px] items-center border-b ${
                        alreadyInTarget ? 'opacity-55' : ''
                      }`}
                      style={{
                        borderColor: 'var(--zp-border)',
                        backgroundColor:
                          isSelectRow && checked ? 'var(--zp-surface-subtle)' : undefined,
                      }}
                    >
                      <button
                        type="button"
                        disabled={alreadyInTarget || quickImportBusy || batchBusy || isExiting}
                        aria-pressed={isSelectRow && !alreadyInTarget ? checked : undefined}
                        {...(inQuickImport ? {} : mobileReorder.getRowBindProps(doc.id))}
                        onClick={() => {
                          if (exitingDocIdsRef.current.has(doc.id)) return;
                          if (inQuickImport) {
                            if (!alreadyInTarget) toggleQuickImportDoc(doc.id);
                            return;
                          }
                          if (mobileReorder.consumeSuppressedClick(doc.id)) return;
                          if (batchMode) toggleSelectDoc(doc.id);
                          else void actions.openDocument(doc.id);
                        }}
                        className="flex min-w-0 flex-1 select-none items-center gap-3.5 py-3.5 pl-4 pr-3 text-left disabled:cursor-default"
                        style={{ WebkitTouchCallout: 'none' }}
                      >
                        {isSelectRow && renderSelectDot(alreadyInTarget || checked, 'md')}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <div
                              className="truncate text-[16px] font-medium leading-[22px]"
                              style={{ color: 'var(--zp-ink-primary)' }}
                            >
                              {doc.title}
                            </div>
                            {isSelectRow && doc.starred && (
                              <Star
                                key={starNonce}
                                className={`h-3.5 w-3.5 shrink-0 ${starNonce > 0 ? 'zp-star-pop' : ''}`}
                                style={{ color: '#D97706' }}
                                fill="currentColor"
                              />
                            )}
                            {formatMeta && (
                              <span
                                className="shrink-0 rounded-[5px] px-1.5 py-[1.5px] text-[10.5px] font-semibold tracking-wide"
                                style={{
                                  backgroundColor: formatMeta.badgeBg,
                                  color: formatMeta.badgeColor,
                                }}
                              >
                                {formatMeta.label}
                              </span>
                            )}
                          </div>
                          <div
                            className="mt-1.5 flex items-center gap-1.5 truncate text-[13px] tabular-nums"
                            style={{ color: 'var(--zp-ink-secondary)' }}
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: app.brandColor }}
                            />
                            <span className="truncate">{app.name}</span>
                            {docFormat === 'pdf' && doc.pageCount ? (
                              <>
                                <span>·</span>
                                <span className="shrink-0">{doc.pageCount} 页</span>
                              </>
                            ) : null}
                            {cat && !cat.isSystem && (
                              <>
                                <span>·</span>
                                <span className="truncate">{cat.name}</span>
                              </>
                            )}
                            <span>·</span>
                            <span className="shrink-0">{formatShortTime(doc.updatedAt)}</span>
                          </div>
                        </div>
                        {alreadyInTarget && (
                          <span
                            className="shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium"
                            style={{
                              backgroundColor: 'var(--zp-surface-subtle)',
                              color: 'var(--zp-ink-secondary)',
                            }}
                          >
                            已在此文件夹
                          </span>
                        )}
                      </button>
                      {batchMode && !inQuickImport && canReorderMobile && (
                        <div
                          role="button"
                          tabIndex={-1}
                          aria-label={`拖动排序 ${doc.title}`}
                          data-no-swipe="true"
                          {...mobileReorder.getHandleBindProps(doc.id)}
                          className="zp-drag-handle mr-1.5 flex h-11 w-11 shrink-0 cursor-grab items-center justify-center rounded-xl active:cursor-grabbing"
                          style={{ color: 'var(--zp-ink-tertiary)' }}
                        >
                          <GripVertical className="h-[19px] w-[19px]" />
                        </div>
                      )}
                      {!isSelectRow && (
                        <div className="mr-1.5 flex shrink-0 items-center">
                          {doc.starred && (
                            <button
                              type="button"
                              disabled={isExiting}
                              aria-label="取消收藏"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (exitingDocIdsRef.current.has(doc.id)) return;
                                triggerStarPop(doc.id);
                                void actions.toggleStar(doc.id);
                              }}
                              className="zp-btn-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                              style={{ color: '#D97706' }}
                            >
                              <Star
                                key={starNonce}
                                className={`h-[17px] w-[17px] ${starNonce > 0 ? 'zp-star-pop' : ''}`}
                                fill="currentColor"
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isExiting}
                            aria-label="文档菜单"
                            onClick={() => {
                              if (!exitingDocIdsRef.current.has(doc.id)) {
                                setActionDoc(doc);
                              }
                            }}
                            className="zp-btn-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            <MoreHorizontal className="h-5 w-5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {inQuickImport &&
        quickImportCategory &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-no-swipe="true"
            className="zp-bar-up fixed inset-x-0 bottom-0 z-40 flex items-center border-t px-4 py-2.5"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(10px + var(--hv-safe-bottom))',
            }}
          >
            <button
              type="button"
              disabled={quickImportSelectedIds.size === 0 || quickImportBusy}
              onClick={async () => {
                if (quickImportBusy) return;
                const ids = Array.from(quickImportSelectedIds);
                if (ids.length === 0) return;
                setQuickImportBusy(true);
                try {
                  await actions.batchMoveDocuments(ids, quickImportCategory.id);
                } finally {
                  setQuickImportBusy(false);
                  onFinishQuickImport?.();
                }
              }}
              className="zp-btn-press flex h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15.5px] font-semibold transition-opacity active:opacity-90 disabled:opacity-40"
              style={{
                backgroundColor: 'var(--zp-accent)',
                color: 'var(--zp-accent-fg)',
              }}
            >
              <FolderInput className="h-5 w-5 shrink-0" />
              <span className="truncate">
                {quickImportBusy
                  ? '正在导入…'
                  : quickImportSelectedIds.size > 0
                    ? `导入 ${quickImportSelectedIds.size} 篇到「${quickImportCategory.name}」`
                    : '请选择要导入的文档'}
              </span>
            </button>
          </div>,
          document.body
        )}

      {batchMode && !inQuickImport && (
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
            onClick={() => setBatchMoveOpen(true)}
            className="zp-btn-press flex flex-1 flex-col items-center justify-center gap-1 transition-opacity active:opacity-70 disabled:opacity-35"
            style={{ color: 'var(--zp-ink-primary)' }}
          >
            <FolderInput className="h-[22px] w-[22px]" />
            <span className="text-[12px] font-medium">移到分类</span>
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || batchBusy}
            onClick={() => setBatchDeleteConfirm(true)}
            className="zp-btn-press flex flex-1 flex-col items-center justify-center gap-1 transition-opacity active:opacity-70 disabled:opacity-35"
            style={{ color: 'var(--zp-danger)' }}
          >
            <Trash2 className="h-[22px] w-[22px]" />
            <span className="text-[12px] font-medium">删除</span>
          </button>
        </div>
      )}

      {moreOpen && (
        <div
          data-no-swipe="true"
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setMoreOpen(false)}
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
            <div className="mb-1.5 border-b px-2 pb-3 text-[17.5px] font-semibold" style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-primary)' }}>
              更多
            </div>
            <div className="space-y-0.5 py-1">
              {(() => {
                const offset = isManualSort ? 1 : 0;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        if (batchMode) exitBatchMode();
                        else setBatchMode(true);
                      }}
                      className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                      style={{ '--stagger-i': 0 } as React.CSSProperties}
                    >
                      <CheckSquare className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      {batchMode ? '退出批量整理' : '批量整理'}
                    </button>
                    {isManualSort && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          void actions.setDocSortMode('time');
                        }}
                        className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                        style={{ '--stagger-i': 1 } as React.CSSProperties}
                      >
                        <Clock className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                        恢复按时间排序
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                      }}
                      className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                      style={{ '--stagger-i': 1 + offset } as React.CSSProperties}
                    >
                      {state.settings.colorMode === 'light' ? (
                        <Moon className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      ) : (
                        <Sun className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      )}
                      {state.settings.colorMode === 'light' ? '深色模式' : '浅色模式'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                      style={{ '--stagger-i': 2 + offset } as React.CSSProperties}
                    >
                      <FileUp className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      导入本地文件
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        actions.setBackupModalOpen(true);
                      }}
                      className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                      style={{ '--stagger-i': 3 + offset } as React.CSSProperties}
                    >
                      <Database className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      备份与恢复
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        actions.setGuideModalOpen(true);
                      }}
                      className="zp-ghost zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                      style={{ '--stagger-i': 4 + offset } as React.CSSProperties}
                    >
                      <Settings className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                      界面与设置
                    </button>
                  </>
                );
              })()}
            </div>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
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

      {renderSharedSheets()}
    </div>
  );
};
