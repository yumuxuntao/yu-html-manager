import React, { useMemo } from 'react';
import { Folder, Palette, Play, Search, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { AiBadge } from './components/AiBadge';
import { findCategoryName, formatRelativeTime } from './helpers';

interface CommandPaletteProps {
  open: boolean;
  controller: AppController;
  onClose: () => void;
  onOpenCategory: (categoryId: string) => void;
  onOpenBindings: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  controller,
  onClose,
  onOpenCategory,
  onOpenBindings,
}) => {
  const { state, actions } = controller;
  const q = state.searchQuery.trim().toLowerCase();

  const matchingDocs = useMemo(() => {
    const source = q
      ? state.filteredDocuments
      : [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt);
    return source.slice(0, 8);
  }, [q, state.filteredDocuments, state.documents]);

  const matchingCategories = useMemo(
    () => state.categories.filter((c) => (!q ? true : c.name.toLowerCase().includes(q))).slice(0, 6),
    [q, state.categories]
  );

  const matchingBindings = useMemo(
    () =>
      state.bindings
        .filter((b) =>
          !q
            ? true
            : b.label.toLowerCase().includes(q) || b.appName.toLowerCase().includes(q)
        )
        .slice(0, 5),
    [q, state.bindings]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-start px-3 pt-[calc(20px+var(--hv-safe-top))]"
      style={{ backgroundColor: 'var(--bento-scrim)' }}
      onClick={onClose}
    >
      <div
        className="bento-fade-in mx-auto flex max-h-[78dvh] w-full max-w-lg flex-col overflow-hidden rounded-[12px] border shadow-2xl"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          color: 'var(--bento-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search input */}
        <div
          className="flex h-[46px] shrink-0 items-center gap-2 border-b px-3.5"
          style={{ borderColor: 'var(--bento-border)' }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--bento-text-subtle)' }} />
          <input
            autoFocus
            value={state.searchQuery}
            onChange={(e) => actions.setSearchQuery(e.target.value)}
            placeholder="搜索标题、正文、分类或绑定..."
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
          />
          {state.searchQuery && (
            <button
              type="button"
              onClick={() => actions.setSearchQuery('')}
              className="text-[11.5px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              清空
            </button>
          )}
          <button
            type="button"
            aria-label="关闭搜索"
            onClick={onClose}
            className="p-1"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Results */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
          <div>
            <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--bento-text-subtle)' }}>
              文档
            </div>
            {matchingDocs.length === 0 ? (
              <div className="py-2 text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
                没有找到匹配的页面
              </div>
            ) : (
              <div className="space-y-0.5">
                {matchingDocs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => {
                      void actions.openDocument(doc.id);
                      onClose();
                    }}
                    className="flex w-full flex-col gap-0.5 rounded-[7px] px-2.5 py-2 text-left transition-colors active:opacity-75"
                    style={{ backgroundColor: 'var(--bento-surface-2)' }}
                  >
                    <span className="truncate text-[13px] font-medium">{doc.title}</span>
                    <span
                      className="flex items-center gap-1.5 text-[11px]"
                      style={{ color: 'var(--bento-text-muted)' }}
                    >
                      <AiBadge appId={doc.sourceAppId} size="xs" />
                      <span className="truncate">
                        {getAppDescriptor(doc.sourceAppId).name} ·{' '}
                        {findCategoryName(state.categories, doc.categoryId)} ·{' '}
                        {formatRelativeTime(doc.updatedAt)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {matchingCategories.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--bento-text-subtle)' }}>
                分类
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {matchingCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      onOpenCategory(cat.id);
                      onClose();
                    }}
                    className="flex items-center gap-2 rounded-[7px] border px-2.5 py-2 text-left text-[12.5px]"
                    style={{
                      backgroundColor: 'var(--bento-surface)',
                      borderColor: 'var(--bento-border)',
                    }}
                  >
                    <span
                      className="h-[6px] w-[6px] shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="truncate">{cat.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchingBindings.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--bento-text-subtle)' }}>
                自动归类规则
              </div>
              <div className="space-y-1">
                {matchingBindings.map((rule) => (
                  <button
                    key={rule.id}
                    type="button"
                    onClick={() => {
                      onOpenBindings();
                      onClose();
                    }}
                    className="flex w-full items-center gap-2 rounded-[7px] border px-2.5 py-2 text-left"
                    style={{
                      backgroundColor: 'var(--bento-surface)',
                      borderColor: 'var(--bento-border)',
                    }}
                  >
                    <AiBadge appId={rule.appId} size="xs" live={rule.enabled} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px]">{rule.label}</span>
                    <span className="shrink-0 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      {findCategoryName(state.categories, rule.categoryId)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5 border-t pt-3" style={{ borderColor: 'var(--bento-border)' }}>
            <button
              type="button"
              onClick={() => {
                onClose();
                actions.setSimulatorOpen(true);
              }}
              className="flex flex-col items-center gap-1 rounded-[7px] border px-2 py-2 text-[11px]"
              style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
            >
              <Play className="h-3.5 w-3.5" />
              模拟外部打开
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCategory(INBOX_CATEGORY_ID);
              }}
              className="flex flex-col items-center gap-1 rounded-[7px] border px-2 py-2 text-[11px]"
              style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
            >
              <Folder className="h-3.5 w-3.5" />
              查看未分类
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                actions.setGuideModalOpen(true);
              }}
              className="flex flex-col items-center gap-1 rounded-[7px] border px-2 py-2 text-[11px]"
              style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
            >
              <Palette className="h-3.5 w-3.5" />
              切换外观
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
