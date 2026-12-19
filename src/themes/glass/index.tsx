import React, { useMemo, useState } from 'react';
import {
  Archive,
  FolderKanban,
  LayoutGrid,
  Link2,
  Moon,
  Palette,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import type { SchemeViewProps } from '../../core/types';
import { hexToRgba } from './format';
import './glass.css';
import { AutoSaveCapsule, CaptureBindSheet, NoticePill } from './GlassOverlays';
import { BindingsTab, GalleryTab, SpacesTab } from './GlassTabs';
import { GlassViewer } from './GlassViewer';

type GlassTab = 'gallery' | 'bindings' | 'spaces';

/**
 * Scheme B: 「流光 Spatial Glass」
 * Visual-first semantic cover gallery + restrained frosted floating controls.
 * Strictly consumes shared AppController with zero business logic inside UI.
 */
export const GlassThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [activeTab, setActiveTab] = useState<GlassTab>('gallery');
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickCatDocId, setQuickCatDocId] = useState<string | null>(null);

  // Semantic ambient aura tinted softly by active AI app or category filter
  const dynamicAura = useMemo(() => {
    const isDark = state.settings.colorMode === 'dark';
    const alpha = isDark ? 0.18 : 0.13;
    if (state.selectedAppId) {
      return hexToRgba(getAppDescriptor(state.selectedAppId).brandColor, alpha);
    }
    if (state.selectedCategoryId) {
      const cat = state.categories.find((c) => c.id === state.selectedCategoryId);
      if (cat) return hexToRgba(cat.color, alpha);
    }
    return undefined;
  }, [state.selectedAppId, state.selectedCategoryId, state.categories, state.settings.colorMode]);

  const isViewing = Boolean(state.activeDocId);

  return (
    <div
      className="sg-root"
      style={dynamicAura ? ({ '--sg-aura-dynamic': dynamicAura } as React.CSSProperties) : undefined}
    >
      {/* L0 static ambient aura (zero blur/filter animation) */}
      <div className="sg-aura" />

      {/* Main content views */}
      {!isViewing && activeTab === 'gallery' && (
        <GalleryTab controller={controller} onOpenMenu={() => setMenuOpen(true)} />
      )}
      {!isViewing && activeTab === 'bindings' && <BindingsTab controller={controller} />}
      {!isViewing && activeTab === 'spaces' && (
        <SpacesTab controller={controller} onJumpToGallery={() => setActiveTab('gallery')} />
      )}

      {/* Inline frosted search capsule expanded right above Dock */}
      {!isViewing && searchOpen && (
        <div
          className="fixed inset-x-4 z-30 mx-auto max-w-md sg-pop-enter"
          style={{ bottom: 'calc(78px + var(--hv-safe-bottom))' }}
        >
          <div className="sg-glass-float flex items-center gap-2 rounded-full px-3.5 py-2">
            <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--sg-accent)' }} />
            <input
              autoFocus
              value={state.searchQuery}
              onChange={(e) => {
                if (activeTab !== 'gallery') setActiveTab('gallery');
                actions.setSearchQuery(e.target.value);
              }}
              placeholder="搜索标题、正文、AI 来源或文件名…"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--sg-text)' }}
            />
            {state.searchQuery && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => actions.setSearchQuery('')}
                className="rounded-full p-0.5 opacity-60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              aria-label="收起搜索"
              onClick={() => setSearchOpen(false)}
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{ color: 'var(--sg-text-muted)' }}
            >
              收起
            </button>
          </div>
        </div>
      )}

      {/* L2 Floating Glass Pill Dock + Standalone Search Button */}
      {!isViewing && (
        <nav
          aria-label="主导航"
          className="fixed inset-x-3 z-30 mx-auto flex max-w-md items-center justify-center gap-2.5"
          style={{ bottom: 'calc(14px + var(--hv-safe-bottom))' }}
        >
          <div className="sg-glass-float flex flex-1 items-center justify-between rounded-full p-1">
            {(
              [
                ['gallery', '画廊', LayoutGrid],
                ['bindings', '绑定', Link2],
                ['spaces', '分类', FolderKanban],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-colors"
                  style={
                    active
                      ? { background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }
                      : { color: 'var(--sg-text-secondary)' }
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="快捷搜索"
            onClick={() => setSearchOpen((v) => !v)}
            className="sg-glass-float flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
            style={{
              color: searchOpen || state.searchQuery ? 'var(--sg-accent)' : 'var(--sg-text)',
            }}
          >
            <Search className="h-4 w-4" />
          </button>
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

      {/* Utility quick menu sheet */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => setMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">快捷操作</div>
              <button type="button" aria-label="关闭" onClick={() => setMenuOpen(false)} className="p-1 opacity-70">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setSimulatorOpen(true);
                }}
                className="flex items-center gap-2 rounded-2xl px-3.5 py-3 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
              >
                <Sparkles className="h-4 w-4" style={{ color: 'var(--sg-accent)' }} />
                导入 / 模拟接收
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                }}
                className="flex items-center gap-2 rounded-2xl px-3.5 py-3 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
              >
                {state.settings.colorMode === 'light' ? (
                  <>
                    <Moon className="h-4 w-4" /> 切至深色曜雾
                  </>
                ) : (
                  <>
                    <Sun className="h-4 w-4" /> 切至浅色珍珠雾
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="flex items-center gap-2 rounded-2xl px-3.5 py-3 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
              >
                <Archive className="h-4 w-4" />
                备份与恢复
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setGuideModalOpen(true);
                }}
                className="flex items-center gap-2 rounded-2xl px-3.5 py-3 text-xs font-semibold"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
              >
                <Palette className="h-4 w-4" style={{ color: 'var(--sg-accent)' }} />
                切换皮肤 / 接入指南
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-time classify & one-tap bind drawer */}
      <CaptureBindSheet controller={controller} />

      {/* 4000ms auto-save whisper capsule */}
      <AutoSaveCapsule
        controller={controller}
        elevated={isViewing}
        onChangeCategory={(docId) => {
          actions.dismissAutoSaveEvent();
          if (state.activeDocId !== docId) {
            void actions.openDocument(docId);
          }
          setQuickCatDocId(docId);
        }}
      />

      {/* General status notice pill */}
      <NoticePill controller={controller} />
    </div>
  );
};
