import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Folder, Link2, List, Plus, Search, Settings, X } from 'lucide-react';
import type { SchemeViewProps } from '../../core/types';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { PaperAutoToast } from './PaperAutoToast';
import { PaperBindingsView } from './PaperBindingsView';
import { PaperCategoriesView } from './PaperCategoriesView';
import { PaperIncomingSheet } from './PaperIncomingSheet';
import { PaperLibraryView } from './PaperLibraryView';
import { PaperViewerOverlay } from './PaperViewerOverlay';
import './zen.css';

type MobileTab = 'library' | 'bindings' | 'categories';
type SidebarTab = 'library' | 'bindings';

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

const MOBILE_TABS: Array<{ id: MobileTab; label: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'library', label: '文库', Icon: List },
  { id: 'bindings', label: 'AI 绑定', Icon: Link2 },
  { id: 'categories', label: '分类', Icon: Folder },
];

export const ZenThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const isDesktop = useIsDesktop();
  const [mobileTab, setMobileTab] = useState<MobileTab>('library');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('library');
  const [toastReassign, setToastReassign] = useState<{ docId: string; currentCategoryId: string } | null>(null);
  const didAutoSelectRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const visibleDocIdsRef = useRef<string[]>([]);

  const handleVisibleDocIdsChange = useCallback((ids: string[]) => {
    visibleDocIdsRef.current = ids;
  }, []);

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

      if (
        sidebarTab !== 'library' ||
        state.simulatorOpen ||
        state.backupModalOpen ||
        state.guideModalOpen ||
        state.pendingClassify !== null ||
        toastReassign !== null
      ) {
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
    sidebarTab,
    state.activeDocId,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
    state.pendingClassify,
    toastReassign,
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

  const handleOpenCategory = (categoryId: string) => {
    actions.setOnlyStarred(false);
    actions.setSelectedAppId(null);
    actions.setSelectedCategoryId(categoryId);
    setMobileTab('library');
  };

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
                HTML Vault
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="导入或模拟外部打开"
                  title="导入 / 模拟外部打开"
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
                  placeholder={sidebarTab === 'library' ? '搜索文档…' : '筛选绑定…'}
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

            {/* 2-item segmented switch */}
            <div className="shrink-0 px-3 pb-2.5">
              <div
                className="grid grid-cols-2 rounded-[7px] p-0.5"
                style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
              >
                {(
                  [
                    ['library', '文库'],
                    ['bindings', 'AI 绑定'],
                  ] as const
                ).map(([tab, label]) => {
                  const active = sidebarTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setSidebarTab(tab)}
                      className={`h-[26px] rounded-[5px] text-[12px] font-medium transition-colors ${active ? 'zp-seg-active' : ''}`}
                      style={!active ? { color: 'var(--zp-ink-secondary)' } : undefined}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sidebar content */}
            {sidebarTab === 'library' ? (
              <PaperLibraryView
                controller={controller}
                variant="desktop-sidebar"
                onVisibleDocIdsChange={handleVisibleDocIdsChange}
              />
            ) : (
              <PaperBindingsView controller={controller} variant="desktop-sidebar" />
            )}
          </aside>

          {/* Right flex-1 live preview pane */}
          <main className="flex h-full min-w-0 flex-1 flex-col">
            <PaperViewerOverlay controller={controller} embedded />
          </main>
        </div>
      ) : (
        /* ==================== MOBILE: Clean Single-Pane Orca Layout ==================== */
        <>
          <main className="flex-1">
            {mobileTab === 'library' && (
              <PaperLibraryView controller={controller} variant="mobile-page" />
            )}
            {mobileTab === 'bindings' && (
              <PaperBindingsView controller={controller} variant="mobile-page" />
            )}
            {mobileTab === 'categories' && (
              <PaperCategoriesView
                controller={controller}
                onOpenCategoryInLibrary={handleOpenCategory}
              />
            )}
          </main>

          <nav
            aria-label="主导航"
            className="fixed inset-x-0 bottom-0 z-30 flex items-stretch border-t"
            style={{
              backgroundColor: 'var(--zp-bg)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'var(--hv-safe-bottom)',
              height: 'calc(52px + var(--hv-safe-bottom))',
            }}
          >
            {MOBILE_TABS.map(({ id, label, Icon }) => {
              const active = mobileTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMobileTab(id)}
                  className="flex flex-1 flex-col items-center justify-center gap-0.5 transition-colors"
                  style={{ color: active ? 'var(--zp-ink-primary)' : 'var(--zp-ink-tertiary)' }}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="text-[10.5px] font-medium">{label}</span>
                </button>
              );
            })}
          </nav>

          <PaperViewerOverlay controller={controller} />
        </>
      )}

      {/* First-time incoming classify sheet */}
      <PaperIncomingSheet controller={controller} />

      {/* 4000ms minimal dark capsule toast */}
      <PaperAutoToast
        controller={controller}
        pausedByExternalModal={toastReassign !== null}
        onRequestChangeCategory={(docId, currentCategoryId) =>
          setToastReassign({ docId, currentCategoryId })
        }
      />

      {/* Reassign sheet opened from capsule [更改] */}
      <CategoryPickerSheet
        open={toastReassign !== null}
        title="更改分类"
        subtitle="仅调整这篇文档，不影响已有绑定"
        categories={state.categories}
        selectedId={toastReassign?.currentCategoryId}
        onSelect={async (catId) => {
          if (toastReassign) {
            await actions.reassignDocumentCategory(toastReassign.docId, catId);
            actions.dismissAutoSaveEvent();
          }
        }}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setToastReassign(null)}
      />
    </div>
  );
};
