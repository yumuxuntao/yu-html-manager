import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Monitor,
  MoreHorizontal,
  Pencil,
  Search,
  Smartphone,
  Star,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type { AppController, DocRenderMode, ViewportMode } from '../../core/types';
import { BACK_PRIORITY, PdfViewer, SandboxFrame, SourceDrawer, useBackHandler } from '../../shared';
import { AiBadge } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import { findCategoryName, formatBytes } from './helpers';

interface SpeedViewerProps {
  controller: AppController;
}

export const SpeedViewer: React.FC<SpeedViewerProps> = ({ controller }) => {
  const { state, actions } = controller;
  const doc = state.documents.find((d) => d.id === state.activeDocId) ?? null;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(state.settings.defaultViewport);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [statusExpanded, setStatusExpanded] = useState(true);
  const [findTriggerNonce, setFindTriggerNonce] = useState(0);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setMenuOpen(false);
    setCatPickerOpen(false);
    setRenaming(false);
    setSourceOpen(false);
  }, [state.activeDocId, state.settings.defaultViewport]);

  const viewerActive = Boolean(doc);
  useBackHandler(viewerActive, () => actions.closeDocument(), BACK_PRIORITY.VIEWER);
  useBackHandler(viewerActive && menuOpen, () => setMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && catPickerOpen, () => setCatPickerOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && sourceOpen, () => setSourceOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && renaming, () => setRenaming(false), BACK_PRIORITY.MODAL);

  const handleSwitchCompatible = React.useCallback(() => {
    void actions.setSecurityMode('compatible');
  }, [actions]);

  const handleHideFloatingTools = React.useCallback(() => {
    void actions.setHideReaderFloatingTool(true);
  }, [actions]);

  const floatingToolsHidden = Boolean(state.settings.hideReaderFloatingTool);

  if (!doc) return null;

  const catName = findCategoryName(state.categories, doc.categoryId);
  const app = getAppDescriptor(doc.sourceAppId);
  const docFormat = getDocumentFormat(doc);
  const isHtml = docFormat === 'html';
  const isWordDoc = docFormat === 'doc' || docFormat === 'docx';
  const docRenderMode: DocRenderMode =
    state.settings.docRenderMode === 'mobile' ? 'mobile' : 'native';
  const formatMeta = getFormatMeta(docFormat);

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
      {/* Clean 44px docked header */}
      <header
        className="flex h-[44px] shrink-0 items-center gap-1.5 border-b px-2.5"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <button
          type="button"
          aria-label="返回"
          onClick={actions.closeDocument}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px]"
          style={{ color: 'var(--bento-text)' }}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <AiBadge appId={doc.sourceAppId} size="xs" />
            <span className="truncate text-[13px] font-medium leading-tight">{doc.title}</span>
            {!isHtml && (
              <span
                className={`shrink-0 rounded px-1.5 py-[1px] text-[10px] font-semibold tracking-wide ${
                  isWordDoc ? 'hidden sm:inline-flex' : ''
                }`}
                style={{ backgroundColor: formatMeta.badgeBg, color: formatMeta.badgeColor }}
              >
                {formatMeta.label}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCatPickerOpen(true)}
            className="inline-flex max-w-full items-center gap-0.5 text-[11px] leading-tight"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <span className="truncate">{catName}</span>
            <ChevronDown className="h-3 w-3 shrink-0" />
          </button>
        </div>

        {isHtml ? (
          <>
            <button
              type="button"
              aria-label="查看源码"
              onClick={() => setSourceOpen(true)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <Code2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              aria-label={viewportMode === 'mobile' ? '切换桌面宽度' : '切换手机宽度'}
              onClick={() => setViewportMode((v) => (v === 'mobile' ? 'desktop' : 'mobile'))}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px]"
              style={{
                color: viewportMode === 'desktop' ? 'var(--bento-text)' : 'var(--bento-text-muted)',
                backgroundColor: viewportMode === 'desktop' ? 'var(--bento-surface-2)' : 'transparent',
              }}
            >
              {viewportMode === 'mobile' ? (
                <Smartphone className="h-4 w-4" />
              ) : (
                <Monitor className="h-4 w-4" />
              )}
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label="用其他应用打开"
            title="用其他应用打开"
            onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px]"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <ExternalLink className="h-4 w-4" />
          </button>
        )}

        {isWordDoc && (
          <div
            role="radiogroup"
            aria-label="文档排版模式"
            className="inline-flex h-[28px] shrink-0 items-center rounded-lg border p-0.5"
            style={{
              borderColor: 'var(--bento-border)',
              backgroundColor: 'var(--bento-surface-2)',
            }}
          >
            {(
              [
                ['native', '原版'],
                ['mobile', '大字'],
              ] as const
            ).map(([mode, label]) => {
              const active = docRenderMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    if (!active) void actions.setDocRenderMode(mode);
                  }}
                  className="inline-flex h-full items-center justify-center rounded-[6px] px-2 text-[12px] font-medium leading-none transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--hv-seg-pill-bg)',
                          color: 'var(--bento-text)',
                          border: '1px solid var(--hv-seg-pill-border)',
                          boxShadow: 'var(--hv-seg-pill-shadow)',
                        }
                      : { color: 'var(--bento-text-muted)', border: '1px solid transparent' }
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          aria-label="更多操作"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          style={{ color: 'var(--bento-text-muted)' }}
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </header>

      {/* Main document preview */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {docFormat === 'pdf' ? (
          state.activeDocLoading || !state.activeDocBytes ? (
            <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
              正在加载文档...
            </div>
          ) : (
            <PdfViewer
              docKey={doc.id}
              bytes={state.activeDocBytes}
              title={doc.title}
              hideFloatingTools={floatingToolsHidden}
              onHideFloatingTools={handleHideFloatingTools}
              findTriggerNonce={findTriggerNonce}
              onOpenWithExternalApp={() => void actions.openDocumentWithExternalApp(doc.id)}
            />
          )
        ) : state.activeDocLoading || state.activeDocNormalizedHtml === null ? (
          <div className="flex h-full items-center justify-center text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            正在加载页面...
          </div>
        ) : (
          <SandboxFrame
            docKey={doc.id}
            html={state.activeDocNormalizedHtml}
            title={doc.title}
            viewportMode={isHtml ? viewportMode : 'mobile'}
            docRenderMode={isWordDoc ? docRenderMode : undefined}
            hideFloatingTools={floatingToolsHidden}
            onHideFloatingTools={handleHideFloatingTools}
            findTriggerNonce={findTriggerNonce}
            onSwitchCompatibleMode={
              isHtml && state.settings.securityMode === 'strict-offline'
                ? handleSwitchCompatible
                : undefined
            }
          />
        )}
      </main>

      {/* Collapsible bottom status strip */}
      <footer
        className="shrink-0 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        {statusExpanded ? (
          <div className="flex h-[34px] items-center justify-between gap-2 px-3">
            <button
              type="button"
              onClick={() => setStatusExpanded(false)}
              className="flex min-w-0 items-center gap-1.5 text-[11px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <ChevronDown className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {isHtml
                  ? `来自 ${app.name} · ${formatBytes(doc.sizeBytes)} · ${doc.encoding.toUpperCase()}`
                  : `来自 ${app.name} · ${formatMeta.label}${docFormat === 'pdf' && doc.pageCount ? ` · ${doc.pageCount} 页` : ''} · ${formatBytes(doc.sizeBytes)}`}
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCatPickerOpen(true)}
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--bento-text)' }}
              >
                分类
              </button>
              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="text-[11.5px]"
                style={{ color: 'var(--bento-text-muted)' }}
              >
                导出文件
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setStatusExpanded(true)}
            className="flex h-[20px] w-full items-center justify-center gap-1 text-[10px]"
            style={{ color: 'var(--bento-text-subtle)' }}
          >
            <ChevronUp className="h-3 w-3" />
          </button>
        )}
      </footer>

      {/* More actions bottom sheet (rendered at root after footer so it clears SandboxFrame & footer) */}
      {menuOpen && (
        <div
          className="bento-fade-in fixed inset-0 z-[60] flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bento-sheet-in max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border-t px-4 pt-3 no-scrollbar"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
              boxShadow: 'var(--bento-shadow-sheet)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ backgroundColor: 'var(--bento-text)' }} />
            <div className="mb-2 border-b px-2 pb-3" style={{ borderColor: 'var(--bento-border)' }}>
              <div className="truncate text-[17.5px] font-semibold">{doc.title}</div>
              <div className="mt-1 truncate text-[13.5px]" style={{ color: 'var(--bento-text-muted)' }}>
                {app.name} · {formatBytes(doc.sizeBytes)}
              </div>
            </div>
            <div className="space-y-0.5 py-1">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setFindTriggerNonce((n) => n + 1);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                <Search className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                页内查找
              </button>
              {isWordDoc && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.setDocRenderMode(docRenderMode === 'native' ? 'mobile' : 'native');
                  }}
                  className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
                >
                  {docRenderMode === 'native' ? (
                    <Type className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                  ) : (
                    <FileText className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                  )}
                  {docRenderMode === 'native' ? '切换为大字版' : '切换为原版排版'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setHideReaderFloatingTool(!floatingToolsHidden);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                {floatingToolsHidden ? (
                  <Eye className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                ) : (
                  <EyeOff className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                )}
                {floatingToolsHidden ? '显示右下角工具' : '隐藏右下角工具'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.toggleStar(doc.id);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                <Star
                  className={`h-[22px] w-[22px] shrink-0 ${doc.starred ? 'fill-current' : ''}`}
                  style={{ color: doc.starred ? '#D97706' : 'var(--bento-text-muted)' }}
                />
                {doc.starred ? '取消星标' : '加星标'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setRenameText(doc.title);
                  setRenaming(true);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                <Pencil className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                重命名
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.openDocumentWithExternalApp(doc.id);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                <ExternalLink className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                用其他应用打开
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.exportDocumentHtml(doc.id);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
              >
                <Download className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--bento-text-muted)' }} />
                导出文件
              </button>
              <div className="my-1.5 border-t" style={{ borderColor: 'var(--bento-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.deleteDocument(doc.id);
                }}
                className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium active:opacity-75"
                style={{ color: 'var(--bento-danger)' }}
              >
                <Trash2 className="h-[22px] w-[22px] shrink-0" />
                删除
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium active:opacity-80"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                color: 'var(--bento-text-muted)',
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Category quick move sheet */}
      {catPickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setCatPickerOpen(false)}
        >
          <div
            className="bento-sheet-in w-full max-w-lg rounded-t-[12px] border-t p-4"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
              boxShadow: 'var(--bento-shadow-sheet)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13.5px] font-semibold">移动到分类</span>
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
          </div>
        </div>
      )}

      {/* Rename modal */}
      {renaming && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-5"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setRenaming(false)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-2xl border p-5"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
            }}
          >
            <div className="text-[17px] font-semibold">重命名</div>
            <input
              autoFocus
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              className="h-12 w-full rounded-xl border px-3.5 text-[15.5px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="h-11 rounded-xl border px-4 text-[15px]"
                style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="h-11 rounded-xl px-5 text-[15px] font-medium"
                style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      <SourceDrawer
        open={isHtml && sourceOpen}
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
