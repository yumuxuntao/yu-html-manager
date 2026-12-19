import React, { useState } from 'react';
import { BookText, FolderKanban, Link2 } from 'lucide-react';
import type { SchemeViewProps } from '../../core/types';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { PaperAutoToast } from './PaperAutoToast';
import { PaperBindingsView } from './PaperBindingsView';
import { PaperCategoriesView } from './PaperCategoriesView';
import { PaperIncomingSheet } from './PaperIncomingSheet';
import { PaperLibraryView, type ZenSortMode } from './PaperLibraryView';
import { PaperViewerOverlay } from './PaperViewerOverlay';
import './zen.css';

type ZenTab = 'library' | 'bindings' | 'categories';

const TABS: Array<{ id: ZenTab; label: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'library', label: '文库', Icon: BookText },
  { id: 'bindings', label: '绑定', Icon: Link2 },
  { id: 'categories', label: '分类', Icon: FolderKanban },
];

export const ZenThemeShell: React.FC<SchemeViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [activeTab, setActiveTab] = useState<ZenTab>('library');
  const [sortMode, setSortMode] = useState<ZenSortMode>('updated');
  const [toastReassign, setToastReassign] = useState<{ docId: string; currentCategoryId: string } | null>(null);

  const handleOpenCategory = (categoryId: string) => {
    actions.setOnlyStarred(false);
    actions.setSelectedAppId(null);
    actions.setSelectedCategoryId(categoryId);
    setActiveTab('library');
  };

  return (
    <div
      data-scheme="zen"
      data-color-mode={state.settings.colorMode}
      className="zp-root relative mx-auto flex min-h-[100dvh] w-full max-w-lg flex-col"
    >
      {/* Active tab page */}
      <main className="flex-1">
        {activeTab === 'library' && (
          <PaperLibraryView
            controller={controller}
            sortMode={sortMode}
            onChangeSort={setSortMode}
          />
        )}
        {activeTab === 'bindings' && <PaperBindingsView controller={controller} />}
        {activeTab === 'categories' && (
          <PaperCategoriesView
            controller={controller}
            onOpenCategoryInLibrary={handleOpenCategory}
          />
        )}
      </main>

      {/* Minimal 3-Tab bottom bar (solid paper surface, 0 backdrop-filter) */}
      <nav
        aria-label="主导航"
        className="fixed inset-x-0 bottom-0 z-30 mx-auto flex w-full max-w-lg items-stretch border-t"
        style={{
          backgroundColor: 'var(--zp-surface-elevated)',
          borderColor: 'var(--zp-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
          height: 'calc(56px + var(--hv-safe-bottom))',
        }}
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setActiveTab(id)}
              className="relative flex flex-1 flex-col items-center justify-center gap-0.5 transition-colors"
              style={{ color: active ? 'var(--zp-accent)' : 'var(--zp-ink-tertiary)' }}
            >
              <Icon className="h-[19px] w-[19px]" />
              <span className="text-[11px] font-medium">{label}</span>
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-[2px] w-7 rounded-full"
                  style={{ backgroundColor: 'var(--zp-accent)' }}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Full-bleed HTML immersive viewer */}
      <PaperViewerOverlay controller={controller} />

      {/* First-time incoming classify & one-tap conversation bind sheet */}
      <PaperIncomingSheet controller={controller} />

      {/* 4000ms silent auto-classify paper slip + system notices */}
      <PaperAutoToast
        controller={controller}
        pausedByExternalModal={toastReassign !== null}
        hasBottomSearchBar={activeTab === 'library' && !state.activeDocId}
        onRequestChangeCategory={(docId, currentCategoryId) =>
          setToastReassign({ docId, currentCategoryId })
        }
      />

      {/* Reassign sheet opened from AutoToast [更改] */}
      <CategoryPickerSheet
        open={toastReassign !== null}
        title="更改本篇分类"
        subtitle="仅调整这篇文档，不破坏原有 AI 对话绑定规则"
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
