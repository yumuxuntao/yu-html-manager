import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, List, Plus, Search, Settings, X } from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { HomePrimaryView, SchemeViewProps } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import { useHorizontalSwipe } from '../../shared/useHorizontalSwipe';
import { PaperAutoToast } from './PaperAutoToast';
import { PaperCategoriesView } from './PaperCategoriesView';
import { PaperLibraryView } from './PaperLibraryView';
import { PaperViewerOverlay } from './PaperViewerOverlay';
import type { SwitcherPillAnim } from './ZenHomeSwitcherBar';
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

const VIEW_META: Record<HomePrimaryView, { label: string; Icon: React.FC<{ className?: string }> }> = {
  docs: { label: '全部 HTML', Icon: List },
  folders: { label: '文件夹', Icon: Folder },
};

type PageFlipDir = 'from-right' | 'from-left';

const FIXED_BOTTOM_TABS: HomePrimaryView[] = ['docs', 'folders'];

export const ZenThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const isDesktop = useIsDesktop();
  const primaryView: HomePrimaryView = state.settings.homePrimaryView ?? 'docs';
  const [activeMobileView, setActiveMobileView] = useState<HomePrimaryView>(primaryView);
  const [libraryBatchMode, setLibraryBatchMode] = useState(false);
  const [folderBatchMode, setFolderBatchMode] = useState(false);
  const [quickImportCategoryId, setQuickImportCategoryId] = useState<string | null>(null);
  const [pageAnim, setPageAnim] = useState<{ dir: PageFlipDir; nonce: number } | null>(null);
  const [pillAnim, setPillAnim] = useState<SwitcherPillAnim | null>(null);
  const [swapSpinNonce, setSwapSpinNonce] = useState(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isRebounding, setIsRebounding] = useState(false);
  const didAutoSelectRef = useRef(false);
  const didSyncInitialViewRef = useRef(false);
  const userNavigatedRef = useRef(false);
  const folderReturnViewRef = useRef<HomePrimaryView>('folders');
  const animTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapSpinCounterRef = useRef(0);
  const reboundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const visibleDocIdsRef = useRef<string[]>([]);

  const hasCategoryDetail = Boolean(
    state.selectedCategoryId || state.onlyStarred || state.selectedAppId
  );

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
      if (pillTimerRef.current) clearTimeout(pillTimerRef.current);
      if (swapTimerRef.current) clearTimeout(swapTimerRef.current);
      if (reboundTimerRef.current) clearTimeout(reboundTimerRef.current);
    };
  }, []);

  const triggerPillSlide = useCallback((dir: 'to-right' | 'to-left') => {
    setPillAnim((prev) => ({ dir, nonce: (prev?.nonce ?? 0) + 1 }));
    if (pillTimerRef.current) clearTimeout(pillTimerRef.current);
    pillTimerRef.current = setTimeout(() => {
      setPillAnim(null);
      pillTimerRef.current = null;
    }, 260);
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
      if (!leavingSubView && view !== activeMobileView) {
        triggerPillSlide(toIdx > fromIdx ? 'to-right' : 'to-left');
      }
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
      triggerPillSlide,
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
    if (!leavingSubView && activeMobileView === nextPrimary) {
      // User was on slot 1 (right) and swapped it to slot 0 (left) — animate pill sliding left
      triggerPillSlide('to-left');
    } else {
      if (pillTimerRef.current) {
        clearTimeout(pillTimerRef.current);
        pillTimerRef.current = null;
      }
      setPillAnim(null);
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
    triggerPillSlide,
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
      triggerPillSlide('to-left');
      triggerPageFlip('from-left');
      setActiveMobileView(primaryView);
    },
    BACK_PRIORITY.TAB
  );

  const swipeEnabled =
    !isDesktop &&
    !hasCategoryDetail &&
    !quickImportCategoryId &&
    !libraryBatchMode &&
    !folderBatchMode &&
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
                  aria-label="导入 HTML"
                  title="导入 HTML"
                  onClick={() => actions.setSimulatorOpen(true)}
                  className="zp-ghost flex h-7 w-7 items-center justify-center rounded-md"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Plus className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="设置"
                  title="设置与外观切换"
                  onClick={() => actions.setGuideModalOpen(true)}
                  className="zp-ghost flex h-7 w-7 items-center justify-center rounded-md"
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
          <main className="zp-page-stage flex-1" {...swipeHandlers}>
            <div
              className={`min-h-[100dvh] ${pageAnimClass}`}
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
                  primaryView={primaryView}
                  activeView={activeMobileView}
                  foldersCount={foldersCount}
                  onSelectView={handleSelectMobileView}
                  onSwapOrder={handleSwapHomeOrder}
                  pillAnim={pillAnim}
                  swapSpinNonce={swapSpinNonce}
                  onExitFolderDetail={handleExitFolderDetail}
                  onBatchModeChange={setLibraryBatchMode}
                  quickImportCategoryId={quickImportCategoryId}
                  onFinishQuickImport={handleFinishQuickImport}
                />
              ) : (
                <PaperCategoriesView
                  controller={controller}
                  primaryView={primaryView}
                  activeView={activeMobileView}
                  foldersCount={foldersCount}
                  onSelectView={handleSelectMobileView}
                  onSwapOrder={handleSwapHomeOrder}
                  pillAnim={pillAnim}
                  swapSpinNonce={swapSpinNonce}
                  onOpenCategoryInLibrary={handleOpenCategory}
                  onStartQuickImport={handleStartQuickImport}
                  onBatchModeChange={setFolderBatchMode}
                />
              )}
            </div>
          </main>

          <nav
            aria-label="主导航"
            className="fixed inset-x-0 bottom-0 z-30 flex items-stretch border-t"
            style={{
              backgroundColor: 'var(--zp-bg)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'var(--hv-safe-bottom)',
              height: 'calc(64px + var(--hv-safe-bottom))',
            }}
          >
            {FIXED_BOTTOM_TABS.map((id) => {
              const { label, Icon } = VIEW_META[id];
              const active =
                hasCategoryDetail || Boolean(quickImportCategoryId)
                  ? id === 'folders'
                  : activeMobileView === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectMobileView(id)}
                  className="flex flex-1 flex-col items-center justify-center gap-1 transition-colors"
                  style={{ color: active ? 'var(--zp-ink-primary)' : 'var(--zp-ink-tertiary)' }}
                >
                  <Icon className="h-[22px] w-[22px]" />
                  <span className="text-[12px] font-medium">{label}</span>
                </button>
              );
            })}
          </nav>

          <PaperViewerOverlay controller={controller} />
        </>
      )}

      {/* Minimal dark capsule notice toast */}
      <PaperAutoToast controller={controller} />
    </div>
  );
};
