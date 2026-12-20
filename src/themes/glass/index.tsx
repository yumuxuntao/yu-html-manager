import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Folder,
  LayoutGrid,
  Moon,
  Palette,
  Plus,
  Sun,
  X,
} from 'lucide-react';
import type { SchemeViewProps } from '../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../shared/useBackHandler';
import './glass.css';
import { NoticePill } from './GlassOverlays';
import { GalleryTab, SpacesTab } from './GlassTabs';
import { GlassViewer } from './GlassViewer';

type GlassTab = 'gallery' | 'spaces';

/**
 * Scheme B: 极简卡片画廊 (Orca-inspired quiet neutral gallery)
 * Pure UI shell consuming shared AppController; zero duplicate global modals.
 */
export const GlassThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [activeTab, setActiveTab] = useState<GlassTab>('gallery');
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickCatDocId, setQuickCatDocId] = useState<string | null>(null);
  const [pageAnim, setPageAnim] = useState<{ dir: 'from-right' | 'from-left'; nonce: number } | null>(null);
  const filterOriginTabRef = useRef<GlassTab>('gallery');
  const pageAnimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isViewing = Boolean(state.activeDocId);
  const hasCategoryFilter = Boolean(
    state.selectedCategoryId || state.selectedAppId || state.onlyStarred
  );

  useEffect(() => {
    return () => {
      if (pageAnimTimerRef.current) clearTimeout(pageAnimTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isViewing) {
      if (pageAnimTimerRef.current) {
        clearTimeout(pageAnimTimerRef.current);
        pageAnimTimerRef.current = null;
      }
      setPageAnim(null);
    }
  }, [isViewing]);

  const switchTab = useCallback((next: GlassTab, dir?: 'from-right' | 'from-left') => {
    const resolvedDir = dir ?? (next === 'spaces' ? 'from-right' : 'from-left');
    setPageAnim((prev) => ({ dir: resolvedDir, nonce: (prev?.nonce ?? 0) + 1 }));
    if (pageAnimTimerRef.current) clearTimeout(pageAnimTimerRef.current);
    pageAnimTimerRef.current = setTimeout(() => {
      setPageAnim(null);
      pageAnimTimerRef.current = null;
    }, 260);
    setActiveTab(next);
  }, []);

  const handleExitCategoryFilter = useCallback(() => {
    actions.setSelectedCategoryId(null);
    actions.setSelectedAppId(null);
    actions.setOnlyStarred(false);
    if (filterOriginTabRef.current === 'spaces') {
      actions.setSearchQuery('');
    }
    switchTab(filterOriginTabRef.current, 'from-left');
  }, [actions, switchTab]);

  useEffect(() => {
    setQuickCatDocId(null);
  }, [state.activeDocId]);

  useEffect(() => {
    if (!hasCategoryFilter && activeTab === 'gallery') {
      filterOriginTabRef.current = 'gallery';
    }
  }, [hasCategoryFilter, activeTab]);

  useBackHandler(
    !isViewing && hasCategoryFilter,
    handleExitCategoryFilter,
    BACK_PRIORITY.SUB_VIEW
  );
  useBackHandler(
    !isViewing && !hasCategoryFilter && activeTab !== 'gallery',
    () => switchTab('gallery', 'from-left'),
    BACK_PRIORITY.TAB
  );
  useBackHandler(menuOpen, () => setMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(
    isViewing && quickCatDocId === state.activeDocId,
    () => setQuickCatDocId(null),
    BACK_PRIORITY.SHEET
  );

  return (
    <div className="sg-root sg-page-stage">
      {!isViewing && (
        <div
          className={
            pageAnim
              ? pageAnim.dir === 'from-right'
                ? pageAnim.nonce % 2 === 0
                  ? 'sg-page-from-right'
                  : 'sg-page-from-right-alt'
                : pageAnim.nonce % 2 === 0
                  ? 'sg-page-from-left'
                  : 'sg-page-from-left-alt'
              : ''
          }
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) {
              setPageAnim(null);
              if (pageAnimTimerRef.current) {
                clearTimeout(pageAnimTimerRef.current);
                pageAnimTimerRef.current = null;
              }
            }
          }}
        >
          {activeTab === 'gallery' && (
            <GalleryTab
              controller={controller}
              onOpenMenu={() => setMenuOpen(true)}
              onExitCategoryFilter={handleExitCategoryFilter}
            />
          )}
          {activeTab === 'spaces' && (
            <SpacesTab
              controller={controller}
              onJumpToGallery={() => {
                filterOriginTabRef.current = 'spaces';
                switchTab('gallery', 'from-right');
              }}
            />
          )}
        </div>
      )}

      {/* Clean flat frosted bottom tab bar */}
      {!isViewing && (
        <nav
          aria-label="主导航"
          className="sg-bar-frost fixed inset-x-0 bottom-0 z-30 border-t"
          style={{
            borderColor: 'var(--sg-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
          }}
        >
          <div className="mx-auto flex h-16 max-w-md items-center justify-around px-4">
            {(
              [
                ['gallery', '画廊', LayoutGrid],
                ['spaces', '分类', Folder],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    filterOriginTabRef.current = id;
                    if (hasCategoryFilter) {
                      actions.setSelectedCategoryId(null);
                      actions.setSelectedAppId(null);
                      actions.setOnlyStarred(false);
                    }
                    if (id !== activeTab) {
                      switchTab(id);
                    }
                  }}
                  className="flex flex-1 flex-col items-center justify-center gap-1 py-1 text-[12px] font-medium transition-colors"
                  style={{ color: active ? 'var(--sg-text)' : 'var(--sg-text-muted)' }}
                >
                  <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2 : 1.7} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Full-screen HTML viewer */}
      {isViewing && (
        <GlassViewer
          controller={controller}
          quickCatDocId={quickCatDocId}
          onQuickCatClose={() => setQuickCatDocId(null)}
          onOpenQuickCat={(docId) => setQuickCatDocId(docId)}
        />
      )}

      {/* Minimal utility menu sheet */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sg-sheet sg-sheet-enter mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl px-5 pt-3 no-scrollbar"
            style={{ paddingBottom: 'calc(20px + var(--hv-safe-bottom))' }}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ background: 'var(--sg-text)' }} />
            <div className="mb-3 flex items-center justify-between">
              <div className="text-[17.5px] font-semibold">更多</div>
              <button type="button" aria-label="关闭" onClick={() => setMenuOpen(false)} className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div
              className="divide-y overflow-hidden rounded-2xl border"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setSimulatorOpen(true);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 px-4 py-3 text-left text-[16px] font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Plus className="h-[22px] w-[22px] shrink-0 opacity-75" />
                <span>导入 HTML（链接 / 粘贴 / 文件）</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                }}
                className="flex min-h-[56px] w-full items-center gap-4 px-4 py-3 text-left text-[16px] font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                {state.settings.colorMode === 'light' ? (
                  <>
                    <Moon className="h-[22px] w-[22px] shrink-0 opacity-75" /> <span>切至深色</span>
                  </>
                ) : (
                  <>
                    <Sun className="h-[22px] w-[22px] shrink-0 opacity-75" /> <span>切至浅色</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 px-4 py-3 text-left text-[16px] font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Archive className="h-[22px] w-[22px] shrink-0 opacity-75" />
                <span>备份与恢复</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setGuideModalOpen(true);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 px-4 py-3 text-left text-[16px] font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Palette className="h-[22px] w-[22px] shrink-0 opacity-75" />
                <span>外观切换与手机说明</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transient notice */}
      <NoticePill controller={controller} />
    </div>
  );
};
