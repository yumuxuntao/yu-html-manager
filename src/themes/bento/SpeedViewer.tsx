import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  Link2,
  Monitor,
  MoreHorizontal,
  Pencil,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, ViewportMode } from '../../core/types';
import { SandboxFrame, SourceDrawer } from '../../shared';
import { AiBadge } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import { findCategoryColor, findCategoryName, formatBytes } from './helpers';

interface SpeedViewerProps {
  controller: AppController;
  onQuickBindFromDoc: (docId: string) => void;
}

export const SpeedViewer: React.FC<SpeedViewerProps> = ({
  controller,
  onQuickBindFromDoc,
}) => {
  const { state, actions } = controller;
  const doc = state.documents.find((d) => d.id === state.activeDocId) ?? null;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(state.settings.defaultViewport);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [statusExpanded, setStatusExpanded] = useState(true);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
  }, [state.activeDocId, state.settings.defaultViewport]);

  if (!doc) return null;

  const catName = findCategoryName(state.categories, doc.categoryId);
  const catColor = findCategoryColor(state.categories, doc.categoryId);
  const app = getAppDescriptor(doc.sourceAppId);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = renameText.trim();
    if (trimmed) {
      await actions.renameDocument(doc.id, trimmed);
    }
    setRenaming(false);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col"
      style={{
        backgroundColor: 'var(--bento-bg)',
        color: 'var(--bento-text)',
        paddingTop: 'var(--hv-safe-top)',
      }}
    >
      {/* Razor-thin 44px docked header */}
      <header
        className="flex h-[44px] shrink-0 items-center gap-1.5 border-b px-2"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <button
          type="button"
          aria-label="返回"
          onClick={actions.closeDocument}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border"
          style={{ borderColor: 'var(--bento-border)', backgroundColor: 'var(--bento-surface-2)' }}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <AiBadge appId={doc.sourceAppId} size="sm" live={Boolean(doc.bindingId)} />

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold leading-tight">{doc.title}</div>
          <button
            type="button"
            onClick={() => setCatPickerOpen(true)}
            className="inline-flex max-w-full items-center gap-1 text-[10.5px] leading-tight"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: catColor }}
            />
            <span className="truncate">{catName}</span>
            <ChevronDown className="h-2.5 w-2.5 shrink-0" />
          </button>
        </div>

        <button
          type="button"
          aria-label="查看源码"
          onClick={() => setSourceOpen(true)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border"
          style={{ borderColor: 'var(--bento-border)' }}
        >
          <Code2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label={viewportMode === 'mobile' ? '切换桌面视口' : '切换移动视口'}
          onClick={() => setViewportMode((v) => (v === 'mobile' ? 'desktop' : 'mobile'))}
          className="bento-mono flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border text-[11px] font-bold"
          style={
            viewportMode === 'desktop'
              ? {
                  borderColor: 'var(--bento-accent)',
                  backgroundColor: 'var(--bento-accent-soft)',
                  color: 'var(--bento-accent)',
                }
              : { borderColor: 'var(--bento-border)' }
          }
        >
          {viewportMode === 'mobile' ? (
            <Smartphone className="h-3.5 w-3.5" />
          ) : (
            <Monitor className="h-3.5 w-3.5" />
          )}
        </button>

        <div className="relative">
          <button
            type="button"
            aria-label="更多操作"
            onClick={() => setMenuOpen((o) => !o)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border"
            style={{ borderColor: 'var(--bento-border)' }}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
              <div
                className="bento-fade-in absolute right-0 top-[38px] z-50 w-[168px] overflow-hidden rounded-[8px] border shadow-lg"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border-strong)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.toggleStar(doc.id);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px]"
                >
                  <Star
                    className={`h-3.5 w-3.5 ${doc.starred ? 'fill-current' : ''}`}
                    style={{ color: doc.starred ? 'var(--bento-warn)' : 'var(--bento-text-muted)' }}
                  />
                  {doc.starred ? '取消星标' : '设为星标'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setRenameText(doc.title);
                    setRenaming(true);
                  }}
                  className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[12px]"
                  style={{ borderColor: 'var(--bento-border)' }}
                >
                  <Pencil className="h-3.5 w-3.5" style={{ color: 'var(--bento-text-muted)' }} />
                  重命名
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onQuickBindFromDoc(doc.id);
                  }}
                  className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[12px]"
                  style={{ borderColor: 'var(--bento-border)' }}
                >
                  <Link2 className="h-3.5 w-3.5" style={{ color: 'var(--bento-accent)' }} />
                  绑定此对话规则
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.exportDocumentHtml(doc.id);
                  }}
                  className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[12px]"
                  style={{ borderColor: 'var(--bento-border)' }}
                >
                  <Download className="h-3.5 w-3.5" style={{ color: 'var(--bento-text-muted)' }} />
                  导出 .html
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.deleteDocument(doc.id);
                  }}
                  className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-[12px]"
                  style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-danger)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除文档
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Main sandboxed preview */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {state.activeDocLoading || state.activeDocNormalizedHtml === null ? (
          <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            正在安全解码渲染...
          </div>
        ) : (
          <SandboxFrame
            html={state.activeDocNormalizedHtml}
            title={doc.title}
            viewportMode={viewportMode}
          />
        )}
      </main>

      {/* Collapsible 30px bottom inspector bar */}
      <footer
        className="shrink-0 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        {statusExpanded ? (
          <div className="flex h-[32px] items-center justify-between gap-2 px-2.5">
            <button
              type="button"
              onClick={() => setStatusExpanded(false)}
              className="bento-mono flex min-w-0 items-center gap-1.5 text-[10.5px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <ChevronDown className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {doc.encoding.toUpperCase()} · {formatBytes(doc.sizeBytes)} · v{doc.version} ·{' '}
                {doc.bindingLevel ? `${doc.bindingLevel}·` : ''}
                {app.name}
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onQuickBindFromDoc(doc.id)}
                className="bento-mono rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  borderColor: 'var(--bento-border)',
                  color: doc.bindingLevel ? 'var(--bento-live)' : 'var(--bento-accent)',
                }}
              >
                ⇄ 绑定
              </button>
              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="bento-mono rounded-[4px] border px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
              >
                导出
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setStatusExpanded(true)}
            className="bento-mono flex h-[20px] w-full items-center justify-center gap-1 text-[9.5px]"
            style={{ color: 'var(--bento-text-subtle)' }}
          >
            <ChevronUp className="h-3 w-3" />
            信息条
          </button>
        )}
      </footer>

      {/* Category quick reassign sheet */}
      {catPickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setCatPickerOpen(false)}
        >
          <div
            className="bento-sheet-in w-full max-w-lg rounded-t-[12px] border-t p-3.5"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border-strong)',
              boxShadow: 'var(--bento-shadow-sheet)',
              paddingBottom: 'calc(14px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[13px] font-semibold">移动至分类</span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setCatPickerOpen(false)}
                style={{ color: 'var(--bento-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <CategoryPicker
              categories={state.categories}
              selectedId={doc.categoryId}
              onSelect={async (catId) => {
                await actions.reassignDocumentCategory(doc.id, catId);
                setCatPickerOpen(false);
              }}
              onCreateCategory={(name, color) => actions.createCategory(name, color)}
            />
            {doc.categoryId !== INBOX_CATEGORY_ID && (
              <button
                type="button"
                onClick={() => {
                  setCatPickerOpen(false);
                  onQuickBindFromDoc(doc.id);
                }}
                className="mt-2.5 w-full rounded-[7px] border py-2 text-[12px] font-semibold"
                style={{
                  borderColor: 'var(--bento-border-strong)',
                  backgroundColor: 'var(--bento-surface-2)',
                  color: 'var(--bento-accent)',
                }}
              >
                同步为此对话设置自动绑定规则
              </button>
            )}
          </div>
        </div>
      )}

      {/* Rename inline modal */}
      {renaming && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setRenaming(false)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs space-y-2.5 rounded-[10px] border p-3.5"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border-strong)',
            }}
          >
            <div className="text-[13px] font-semibold">重命名文档</div>
            <input
              autoFocus
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              className="h-[36px] w-full rounded-[6px] border px-2.5 text-[13px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="rounded-[6px] border px-3 py-1.5 text-[12px]"
                style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold"
                style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      <SourceDrawer
        open={sourceOpen}
        title={doc.title}
        fileName={doc.fileName}
        encoding={doc.encoding}
        rawHtml={state.activeDocHtml ?? ''}
        onClose={() => setSourceOpen(false)}
        onExport={() => void actions.exportDocumentHtml(doc.id)}
      />
    </div>
  );
};
