import React, { useState } from 'react';
import {
  Archive,
  Folder,
  LayoutGrid,
  Link2,
  Moon,
  Palette,
  Plus,
  Sun,
  X,
} from 'lucide-react';
import type { SchemeViewProps } from '../../core/types';
import './glass.css';
import { AutoSaveCapsule, CaptureBindSheet, NoticePill } from './GlassOverlays';
import { BindingsTab, GalleryTab, SpacesTab } from './GlassTabs';
import { GlassViewer } from './GlassViewer';

type GlassTab = 'gallery' | 'bindings' | 'spaces';

/**
 * Scheme B: 极简卡片画廊 (Orca-inspired quiet neutral gallery)
 * Pure UI shell consuming shared AppController; zero duplicate global modals.
 */
export const GlassThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [activeTab, setActiveTab] = useState<GlassTab>('gallery');
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickCatDocId, setQuickCatDocId] = useState<string | null>(null);

  const isViewing = Boolean(state.activeDocId);

  return (
    <div className="sg-root">
      {!isViewing && activeTab === 'gallery' && (
        <GalleryTab controller={controller} onOpenMenu={() => setMenuOpen(true)} />
      )}
      {!isViewing && activeTab === 'bindings' && <BindingsTab controller={controller} />}
      {!isViewing && activeTab === 'spaces' && (
        <SpacesTab controller={controller} onJumpToGallery={() => setActiveTab('gallery')} />
      )}

      {/* Clean flat frosted 52px bottom tab bar */}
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
                ['bindings', 'AI 绑定', Link2],
                ['spaces', '分类', Folder],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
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
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">更多</div>
              <button type="button" aria-label="关闭" onClick={() => setMenuOpen(false)} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div
              className="divide-y overflow-hidden rounded-[12px] border"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setSimulatorOpen(true);
                }}
                className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Plus className="h-5 w-5 opacity-70" />
                导入 HTML（粘贴 / 文件）
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-xs font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                {state.settings.colorMode === 'light' ? (
                  <>
                    <Moon className="h-4 w-4 opacity-70" /> 切至深色
                  </>
                ) : (
                  <>
                    <Sun className="h-4 w-4 opacity-70" /> 切至浅色
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-xs font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Archive className="h-4 w-4 opacity-70" />
                备份与恢复
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  actions.setGuideModalOpen(true);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-xs font-medium"
                style={{ borderColor: 'var(--sg-border)' }}
              >
                <Palette className="h-4 w-4 opacity-70" />
                外观切换与手机说明
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-time classify & bind sheet */}
      <CaptureBindSheet controller={controller} />

      {/* 4000ms auto-filing feedback capsule */}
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

      {/* Transient notice */}
      <NoticePill controller={controller} />
    </div>
  );
};
