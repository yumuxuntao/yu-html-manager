import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ClipboardPaste,
  Clock,
  Database,
  FileUp,
  FolderPlus,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import { DOCUMENT_FILE_ACCEPT } from '../../core/doc';
import type { HomePrimaryView, SchemeViewProps } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useHorizontalSwipe } from '../../shared/useHorizontalSwipe';
import { PaperAutoToast } from './PaperAutoToast';
import { PaperCategoriesView } from './PaperCategoriesView';
import { PaperLibraryView } from './PaperLibraryView';
import { PaperViewerOverlay, type ViewerMotionEvent } from './PaperViewerOverlay';
import { ZenHomeSwitcherBar } from './ZenHomeSwitcherBar';
import './zen.css';

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

type PageFlipDir = 'from-right' | 'from-left';

export const ZenThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const isDesktop = useIsDesktop();
  const primaryView: HomePrimaryView = state.settings.homePrimaryView ?? 'docs';
  const [activeMobileView, setActiveMobileView] = useState<HomePrimaryView>(primaryView);
  const [libraryBatchMode, setLibraryBatchMode] = useState(false);
  const [libraryReordering, setLibraryReordering] = useState(false);
  const [folderBatchMode, setFolderBatchMode] = useState(false);
  const [quickImportCategoryId, setQuickImportCategoryId] = useState<string | null>(null);
  const [pageAnim, setPageAnim] = useState<{ dir: PageFlipDir; nonce: number } | null>(null);
  const [swapSpinNonce, setSwapSpinNonce] = useState(0);
  const [createFolderNonce, setCreateFolderNonce] = useState(0);
  const [enterBatchNonce, setEnterBatchNonce] = useState(0);
  const [homeMoreOpen, setHomeMoreOpen] = useState(false);
  const [viewerBusy, setViewerBusy] = useState(false);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isRebounding, setIsRebounding] = useState(false);
  const didAutoSelectRef = useRef(false);
  const didSyncInitialViewRef = useRef(false);
  const userNavigatedRef = useRef(false);
  const folderReturnViewRef = useRef<HomePrimaryView>('folders');
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapSpinCounterRef = useRef(0);
  const reboundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const homeFileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const visibleDocIdsRef = useRef<string[]>([]);
  const homeLayerRef = useRef<HTMLDivElement | null>(null);
  const homeScrimRef = useRef<HTMLDivElement | null>(null);

  const hasCategoryDetail = Boolean(
    state.selectedCategoryId || state.onlyStarred || state.selectedAppId
  );

  useBackHandler(!isDesktop && homeMoreOpen, () => setHomeMoreOpen(false), BACK_PRIORITY.SHEET);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      if (reboundTimerRef.current) clearTimeout(reboundTimerRef.current);
    };
  }, []);

  const triggerSwapSpin = useCallback(() => {
    swapSpinCounterRef.current += 1;
    setSwapSpinNonce(swapSpinCounterRef.current);
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
    swapTimerRef.current = setTimeout(() => {
      setSwapSpinNonce(0);
      swapTimerRef.current = null;
    }, 280);
  }, []);

  const handleHomeClipboardImport = useCallback(async () => {
    const res = await actions.importFromClipboard();
    if (res !== 'imported' && res !== 'fetch-failed') {
      actions.setSimulatorOpen(true);
    }
  }, [actions]);

  const triggerPageFlip = useCallback((dir: PageFlipDir) => {
    if (reboundTimerRef.current) {
      clearTimeout(reboundTimerRef.current);
      reboundTimerRef.current = null;
    }
    setIsRebounding(false);
    setDragOffsetX(0);
    setPageAnim((prev) => ({ dir, nonce: (prev?.nonce ?? 0) + 1 }));
    if (animTimerRef.current) clearTimeout(animTimerRef.current);
    animTimerRef.current = setTimeout(() => {
      setPageAnim(null);
      animTimerRef.current = null;
    }, 280);
  }, []);

  // Sync initial home tab with persisted homePrimaryView once IndexedDB finishes loading
  useEffect(() => {
    if (!state.ready || didSyncInitialViewRef.current) return;
    didSyncInitialViewRef.current = true;
    if (!userNavigatedRef.current) {
      setActiveMobileView(primaryView);
    }
  }, [state.ready, primaryView]);

  const handleVisibleDocIdsChange = useCallback((ids: string[]) => {
    visibleDocIdsRef.current = ids;
  }, []);

  const handleSelectMobileView = useCallback(
    (view: HomePrimaryView, explicitDir?: PageFlipDir) => {
      userNavigatedRef.current = true;
      const leavingSubView = Boolean(
        quickImportCategoryId || state.selectedCategoryId || state.onlyStarred || state.selectedAppId
      );
      if (quickImportCategoryId) {
        setQuickImportCategoryId(null);
        actions.setSearchQuery('');
      }
      if (state.selectedCategoryId || state.onlyStarred || state.selectedAppId) {
        actions.setSelectedCategoryId(null);
        actions.setSelectedAppId(null);
        actions.setOnlyStarred(false);
        actions.setSearchQuery('');
      }
      const ordered: HomePrimaryView[] =
        primaryView === 'docs' ? ['docs', 'folders'] : ['folders', 'docs'];
      const fromIdx = ordered.indexOf(activeMobileView);
      const toIdx = ordered.indexOf(view);
      if (explicitDir) {
        triggerPageFlip(explicitDir);
      } else if (leavingSubView) {
        triggerPageFlip('from-left');
      } else if (view !== activeMobileView) {
        triggerPageFlip(toIdx > fromIdx ? 'from-right' : 'from-left');
      }
      setActiveMobileView(view);
    },
    [
      actions,
      activeMobileView,
      primaryView,
      quickImportCategoryId,
      state.onlyStarred,
      state.selectedAppId,
      state.selectedCategoryId,
      triggerPageFlip,
    ]
  );

  const handleSwapHomeOrder = useCallback(() => {
    const nextPrimary: HomePrimaryView = primaryView === 'docs' ? 'folders' : 'docs';
    userNavigatedRef.current = true;
    const leavingSubView = Boolean(
      quickImportCategoryId || state.selectedCategoryId || state.onlyStarred || state.selectedAppId
    );
    if (quickImportCategoryId) {
      setQuickImportCategoryId(null);
      actions.setSearchQuery('');
    }
    if (state.selectedCategoryId || state.onlyStarred || state.selectedAppId) {
      actions.setSelectedCategoryId(null);
      actions.setSelectedAppId(null);
      actions.setOnlyStarred(false);
      actions.setSearchQuery('');
    }
    triggerSwapSpin();
    if (leavingSubView || activeMobileView !== nextPrimary) {
      triggerPageFlip('from-right');
    }
    setActiveMobileView(nextPrimary);
    void actions.setHomePrimaryView(nextPrimary);
  }, [
    actions,
    activeMobileView,
    primaryView,
    quickImportCategoryId,
    state.onlyStarred,
    state.selectedAppId,
    state.selectedCategoryId,
    triggerPageFlip,
    triggerSwapSpin,
  ]);

  const handleStartQuickImport = useCallback(
    (categoryId: string) => {
      userNavigatedRef.current = true;
      actions.setSelectedCategoryId(null);
      actions.setSelectedAppId(null);
      actions.setOnlyStarred(false);
      actions.setSearchQuery('');
      triggerPageFlip('from-right');
      setQuickImportCategoryId(categoryId);
      setActiveMobileView('docs');
    },
    [actions, triggerPageFlip]
  );

  const handleFinishQuickImport = useCallback(() => {
    actions.setSearchQuery('');
    triggerPageFlip('from-left');
    setQuickImportCategoryId(null);
    setActiveMobileView('folders');
  }, [actions, triggerPageFlip]);

  // Guard against a deleted quick-import target category
  useEffect(() => {
    if (!quickImportCategoryId) return;
    const exists = state.categories.some((c) => c.id === quickImportCategoryId);
    if (!exists) {
      handleFinishQuickImport();
    }
  }, [quickImportCategoryId, state.categories, handleFinishQuickImport]);

  const handleOpenCategory = useCallback(
    (categoryId: string) => {
      userNavigatedRef.current = true;
      folderReturnViewRef.current = 'folders';
      actions.setSearchQuery('');
      actions.setOnlyStarred(false);
      actions.setSelectedAppId(null);
      actions.setSelectedCategoryId(categoryId);
      triggerPageFlip('from-right');
      setActiveMobileView('docs');
    },
    [actions, triggerPageFlip]
  );

  const handleExitFolderDetail = useCallback(() => {
    actions.setSelectedCategoryId(null);
    actions.setSelectedAppId(null);
    actions.setOnlyStarred(false);
    actions.setSearchQuery('');
    triggerPageFlip('from-left');
    setActiveMobileView(folderReturnViewRef.current);
  }, [actions, triggerPageFlip]);

  // Back inside a folder detail returns to the folder overview instead of exiting the app
  useBackHandler(
    !isDesktop && !quickImportCategoryId && hasCategoryDetail,
    handleExitFolderDetail,
    BACK_PRIORITY.SUB_VIEW
  );

  // Back on the secondary home view returns to the user's primary home view
  useBackHandler(
    !isDesktop && !quickImportCategoryId && !hasCategoryDetail && activeMobileView !== primaryView,
    () => {
      triggerPageFlip('from-left');
      setActiveMobileView(primaryView);
    },
    BACK_PRIORITY.TAB
  );

  const handleMobileViewerMotion = useCallback((event: ViewerMotionEvent) => {
    const home = homeLayerRef.current;
    const scrim = homeScrimRef.current;
    const EASE_OUT = 'cubic-bezier(0.32, 0.72, 0, 1)';

    switch (event.type) {
      case 'prepare-enter':
        setViewerBusy(true);
        if (home) {
          home.style.willChange = 'transform';
          home.style.transition = 'none';
          home.style.transform = 'translate3d(0, 0, 0)';
        }
        if (scrim) {
          scrim.style.display = 'block';
          scrim.style.transition = 'none';
          scrim.style.opacity = '0';
        }
        break;
      case 'enter':
        if (home) {
          home.style.transition = `transform 280ms ${EASE_OUT}`;
          home.style.transform = 'translate3d(-20%, 0, 0)';
        }
        if (scrim) {
          scrim.style.transition = `opacity 280ms ${EASE_OUT}`;
          scrim.style.opacity = '1';
        }
        break;
      case 'open':
        setViewerBusy(true);
        if (home) {
          home.style.willChange = '';
          home.style.transition = '';
          home.style.transform = 'translate3d(-20%, 0, 0)';
        }
        if (scrim) {
          scrim.style.display = 'block';
          scrim.style.transition = '';
          scrim.style.opacity = '1';
        }
        break;
      case 'drag': {
        const p = Math.max(0, Math.min(1, event.progress));
        if (home) {
          home.style.willChange = 'transform';
          home.style.transition = 'none';
          home.style.transform = `translate3d(${(-20 * (1 - p)).toFixed(3)}%, 0, 0)`;
        }
        if (scrim) {
          scrim.style.display = 'block';
          scrim.style.transition = 'none';
          scrim.style.opacity = String(1 - p);
        }
        break;
      }
      case 'snap-open':
        if (home) {
          home.style.transition = `transform 240ms ${EASE_OUT}`;
          home.style.transform = 'translate3d(-20%, 0, 0)';
        }
        if (scrim) {
          scrim.style.display = 'block';
          scrim.style.transition = `opacity 240ms ${EASE_OUT}`;
          scrim.style.opacity = '1';
        }
        break;
      case 'close':
        setViewerBusy(true);
        if (home) {
          home.style.willChange = 'transform';
          home.style.transition = `transform 250ms ${EASE_OUT}`;
          home.style.transform = 'translate3d(0, 0, 0)';
        }
        if (scrim) {
          scrim.style.display = 'block';
          scrim.style.transition = `opacity 250ms ${EASE_OUT}`;
          scrim.style.opacity = '0';
        }
        break;
      case 'idle':
        setViewerBusy(false);
        if (home) {
          home.style.transition = '';
          home.style.transform = '';
          home.style.willChange = '';
        }
        if (scrim) {
          scrim.style.transition = '';
          scrim.style.opacity = '0';
          scrim.style.display = 'none';
        }
        break;
    }
  }, []);

  useEffect(() => {
    if (isDesktop) {
      setViewerBusy(false);
    }
  }, [isDesktop]);

  const swipeEnabled =
    !isDesktop &&
    !hasCategoryDetail &&
    !quickImportCategoryId &&
    !libraryBatchMode &&
    !libraryReordering &&
    !folderBatchMode &&
    !homeMoreOpen &&
    !viewerBusy &&
    !state.activeDocId &&
    !state.simulatorOpen &&
    !state.backupModalOpen &&
    !state.guideModalOpen &&
    !state.importingUrl;

  const handleDragMove = useCallback((offsetX: number) => {
    if (animTimerRef.current) {
      clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    setPageAnim(null);
    if (reboundTimerRef.current) {
      clearTimeout(reboundTimerRef.current);
      reboundTimerRef.current = null;
    }
    setIsRebounding(false);
    setDragOffsetX(offsetX);
  }, []);

  const handleDragEnd = useCallback((committed: boolean) => {
    if (committed) {
      if (reboundTimerRef.current) {
        clearTimeout(reboundTimerRef.current);
        reboundTimerRef.current = null;
      }
      setIsRebounding(false);
      setDragOffsetX(0);
      return;
    }
    setIsRebounding(true);
    setDragOffsetX(0);
    if (reboundTimerRef.current) clearTimeout(reboundTimerRef.current);
    reboundTimerRef.current = setTimeout(() => {
      setIsRebounding(false);
      reboundTimerRef.current = null;
    }, 210);
  }, []);

  const swipeHandlers = useHorizontalSwipe({
    enabled: swipeEnabled,
    onDragMove: handleDragMove,
    onDragEnd: handleDragEnd,
    onSwipeLeft: () =>
      handleSelectMobileView(activeMobileView === 'docs' ? 'folders' : 'docs', 'from-right'),
    onSwipeRight: () =>
      handleSelectMobileView(activeMobileView === 'docs' ? 'folders' : 'docs', 'from-left'),
  });

  const pageAnimClass =
    dragOffsetX !== 0 || isRebounding
      ? isRebounding
        ? 'zp-page-rebound'
        : ''
      : pageAnim
        ? pageAnim.dir === 'from-right'
          ? pageAnim.nonce % 2 === 0
            ? 'zp-page-from-right'
            : 'zp-page-from-right-alt'
          : pageAnim.nonce % 2 === 0
            ? 'zp-page-from-left'
            : 'zp-page-from-left-alt'
        : '';

  const pageDragStyle: React.CSSProperties | undefined =
    dragOffsetX !== 0
      ? {
          transform: `translate3d(${dragOffsetX}px, 0, 0)`,
          opacity: Math.max(0.76, 1 - Math.abs(dragOffsetX) / 560),
        }
      : isRebounding
        ? {
            transform: 'translate3d(0, 0, 0)',
            opacity: 1,
          }
        : undefined;

  const foldersCount = useMemo(() => {
    const customCount = state.categories.filter(
      (c) => c.id !== INBOX_CATEGORY_ID && !c.isSystem
    ).length;
    const hasInboxDocs = state.documents.some((d) => d.categoryId === INBOX_CATEGORY_ID);
    return customCount + (hasInboxDocs ? 1 : 0);
  }, [state.categories, state.documents]);

  // Desktop keyboard shortcuts: Cmd/Ctrl+K focuses sidebar search, ↑/↓ navigates documents
  useEffect(() => {
    if (!isDesktop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (state.simulatorOpen || state.backupModalOpen || state.guideModalOpen) {
        return;
      }

      const ids = visibleDocIdsRef.current;
      if (ids.length === 0) return;
      e.preventDefault();

      const curIdx = state.activeDocId ? ids.indexOf(state.activeDocId) : -1;
      const nextIdx =
        e.key === 'ArrowDown'
          ? curIdx < ids.length - 1
            ? curIdx + 1
            : 0
          : curIdx > 0
            ? curIdx - 1
            : ids.length - 1;
      const nextId = ids[nextIdx];
      if (!nextId) return;
      void actions.openDocument(nextId);
      const row = document.querySelector(`[data-doc-row-id="${nextId}"]`);
      row?.scrollIntoView({ block: 'nearest' });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isDesktop,
    state.activeDocId,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
    actions,
  ]);

  // On desktop initial load, auto-open the first document once for instant Orca dual-pane preview
  useEffect(() => {
    if (!isDesktop || !state.ready || didAutoSelectRef.current) return;
    if (state.activeDocId) {
      didAutoSelectRef.current = true;
      return;
    }
    if (state.documents.length > 0) {
      didAutoSelectRef.current = true;
      void actions.openDocument(state.documents[0].id);
    }
  }, [isDesktop, state.ready, state.activeDocId, state.documents, actions]);

  return (
    <div
      data-scheme="zen"
      data-color-mode={state.settings.colorMode}
      className="zp-root relative flex min-h-[100dvh] w-full flex-col"
    >
      {isDesktop ? (
        /* ==================== DESKTOP: Orca Dual-Pane Workspace ==================== */
        <div className="flex h-[100dvh] w-full overflow-hidden">
          <aside
            className="flex h-full w-[320px] shrink-0 flex-col border-r"
            style={{ backgroundColor: 'var(--zp-sidebar)', borderColor: 'var(--zp-border)' }}
          >
            {/* 44px minimal header */}
            <div className="flex h-[44px] shrink-0 items-center justify-between px-3">
              <span className="text-[14px] font-semibold tracking-tight" style={{ color: 'var(--zp-ink-primary)' }}>
                Yu's HTML
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="导入文档"
                  title="导入文档"
                  onClick={() => actions.setSimulatorOpen(true)}
                  className="zp-ghost zp-btn-press flex h-7 w-7 items-center justify-center rounded-md"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="设置"
                  title="设置与外观切换"
                  data-open={state.guideModalOpen ? 'true' : 'false'}
                  onClick={() => actions.setGuideModalOpen(true)}
                  className="zp-ghost zp-btn-press zp-gear-btn flex h-7 w-7 items-center justify-center rounded-md"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Settings className="h-[15px] w-[15px]" />
                </button>
              </div>
            </div>

            {/* 34px inset search input */}
            <div className="shrink-0 px-3 pb-2.5">
              <div
                className="flex h-[34px] items-center gap-2 rounded-[7px] border px-2.5"
                style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
              >
                <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={state.searchQuery}
                  onChange={(e) => actions.setSearchQuery(e.target.value)}
                  placeholder="搜索文档…"
                  className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
                  style={{ color: 'var(--zp-ink-primary)' }}
                />
                {state.searchQuery && (
                  <button
                    type="button"
                    aria-label="清空"
                    onClick={() => actions.setSearchQuery('')}
                    className="flex h-4 w-4 items-center justify-center rounded-full"
                    style={{ color: 'var(--zp-ink-tertiary)' }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Sidebar content */}
            <PaperLibraryView
              controller={controller}
              variant="desktop-sidebar"
              onVisibleDocIdsChange={handleVisibleDocIdsChange}
            />
          </aside>

          {/* Right flex-1 live preview pane */}
          <main className="flex h-full min-w-0 flex-1 flex-col">
            <PaperViewerOverlay controller={controller} embedded />
          </main>
        </div>
      ) : (
        /* ==================== MOBILE: Clean Single-Pane Orca Layout ==================== */
        <>
          <input
            ref={homeFileInputRef}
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

          {/* Mobile home layer — transform stays `none` while idle so sticky header works normally */}
          <div ref={homeLayerRef} className="flex min-h-[100dvh] flex-1 flex-col">
            {/* Steady mobile home header — stays completely anchored while only content below flips */}
            {!hasCategoryDetail && !quickImportCategoryId && !libraryBatchMode && !folderBatchMode && (
              <header
                className="sticky top-0 z-20 border-b"
                style={{
                  backgroundColor: 'var(--zp-bg)',
                  borderColor: 'var(--zp-border)',
                  paddingTop: 'var(--hv-safe-top)',
                }}
              >
                <div className="flex h-14 items-center justify-between gap-2 px-4">
                  <h1 className="text-[20px] font-bold tracking-tight" style={{ color: 'var(--zp-ink-primary)' }}>
                    Yu's HTML
                  </h1>
                  <div className="flex items-center gap-1">
                    <div key={activeMobileView} className="zp-action-swap flex items-center gap-1">
                      {activeMobileView === 'docs' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleHomeClipboardImport()}
                            className="zp-btn-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium"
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
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCreateFolderNonce((n) => n + 1)}
                          className="zp-btn-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-medium"
                          style={{
                            borderColor: 'var(--zp-border-strong)',
                            backgroundColor: 'var(--zp-surface-subtle)',
                            color: 'var(--zp-ink-primary)',
                          }}
                        >
                          <FolderPlus className="h-4 w-4" />
                          新建文件夹
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="更多设置"
                      data-open={homeMoreOpen || state.guideModalOpen ? 'true' : 'false'}
                      onClick={() => setHomeMoreOpen(true)}
                      className="zp-ghost zp-btn-press zp-gear-btn -mr-2 flex h-11 w-11 items-center justify-center rounded-xl"
                      style={{ color: 'var(--zp-ink-secondary)' }}
                    >
                      <Settings className="h-[21px] w-[21px]" />
                    </button>
                  </div>
                </div>

                <ZenHomeSwitcherBar
                  primaryView={primaryView}
                  activeView={activeMobileView}
                  docsCount={state.documents.length}
                  foldersCount={foldersCount}
                  onSelectView={handleSelectMobileView}
                  onSwapOrder={handleSwapHomeOrder}
                  swapSpinNonce={swapSpinNonce}
                />
              </header>
            )}

            <main className="zp-page-stage flex flex-1 flex-col" {...swipeHandlers}>
              <div
                className={`flex flex-1 flex-col ${pageAnimClass}`}
                style={pageDragStyle}
                onAnimationEnd={(e) => {
                  if (e.target === e.currentTarget) {
                    setPageAnim(null);
                    if (animTimerRef.current) {
                      clearTimeout(animTimerRef.current);
                      animTimerRef.current = null;
                    }
                  }
                }}
              >
                {activeMobileView === 'docs' || hasCategoryDetail || Boolean(quickImportCategoryId) ? (
                  <PaperLibraryView
                    controller={controller}
                    variant="mobile-page"
                    hideHomeHeader
                    enterBatchNonce={enterBatchNonce}
                    onExitFolderDetail={handleExitFolderDetail}
                    onBatchModeChange={setLibraryBatchMode}
                    onReorderDraggingChange={setLibraryReordering}
                    quickImportCategoryId={quickImportCategoryId}
                    onFinishQuickImport={handleFinishQuickImport}
                  />
                ) : (
                  <PaperCategoriesView
                    controller={controller}
                    hideHomeHeader
                    createFolderNonce={createFolderNonce}
                    onOpenCategoryInLibrary={handleOpenCategory}
                    onStartQuickImport={handleStartQuickImport}
                    onBatchModeChange={setFolderBatchMode}
                  />
                )}
              </div>
            </main>
          </div>

          {/* Subtle dim scrim synchronized with mobile viewer slide transition */}
          <div
            ref={homeScrimRef}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-30"
            style={{
              backgroundColor: 'var(--zp-viewer-scrim)',
              opacity: 0,
              display: 'none',
            }}
          />

          {/* Unified mobile "More" action sheet anchored to steady Settings button */}
          {homeMoreOpen && (
            <div
              data-no-swipe="true"
              className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
              style={{ backgroundColor: 'var(--zp-scrim)' }}
              onClick={() => setHomeMoreOpen(false)}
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
                    const showBatch = activeMobileView === 'docs' && state.documents.length > 0;
                    const showResetSort = state.settings.docSortMode === 'manual';
                    const offset = (showBatch ? 1 : 0) + (showResetSort ? 1 : 0);
                    return (
                      <>
                        {showBatch && (
                          <button
                            type="button"
                            onClick={() => {
                              setHomeMoreOpen(false);
                              setEnterBatchNonce((n) => n + 1);
                            }}
                            className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                            style={{ '--stagger-i': 0 } as React.CSSProperties}
                          >
                            <CheckSquare className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                            批量整理
                          </button>
                        )}
                        {showResetSort && (
                          <button
                            type="button"
                            onClick={() => {
                              setHomeMoreOpen(false);
                              void actions.setDocSortMode('time');
                            }}
                            className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                            style={{ '--stagger-i': showBatch ? 1 : 0 } as React.CSSProperties}
                          >
                            <Clock className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                            恢复按时间排序
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setHomeMoreOpen(false);
                            void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                          }}
                          className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                          style={{ '--stagger-i': offset } as React.CSSProperties}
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
                            setHomeMoreOpen(false);
                            homeFileInputRef.current?.click();
                          }}
                          className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                          style={{ '--stagger-i': offset + 1 } as React.CSSProperties}
                        >
                          <FileUp className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                          导入本地文件
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHomeMoreOpen(false);
                            actions.setBackupModalOpen(true);
                          }}
                          className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                          style={{ '--stagger-i': offset + 2 } as React.CSSProperties}
                        >
                          <Database className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                          备份与恢复
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHomeMoreOpen(false);
                            actions.setGuideModalOpen(true);
                          }}
                          className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                          style={{ '--stagger-i': offset + 3 } as React.CSSProperties}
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
                  onClick={() => setHomeMoreOpen(false)}
                  className="zp-btn-press mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium"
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

          <PaperViewerOverlay controller={controller} onMobileMotion={handleMobileViewerMotion} />
        </>
      )}

      {/* Minimal dark capsule notice toast */}
      <PaperAutoToast
        controller={controller}
        hasBottomBar={!isDesktop && (libraryBatchMode || folderBatchMode || Boolean(quickImportCategoryId))}
      />
    </div>
  );
};
