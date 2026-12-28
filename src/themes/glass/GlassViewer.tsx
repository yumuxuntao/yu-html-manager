import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Code2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Monitor,
  MoreHorizontal,
  Search,
  Smartphone,
  Star,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type { AppController, DocRenderMode } from '../../core/types';
import { BACK_PRIORITY, PdfViewer, SandboxFrame, SourceDrawer, useBackHandler } from '../../shared';
import { formatBytes, formatRelTime } from './format';

interface GlassViewerProps {
  controller: AppController;
  quickCatDocId: string | null;
  onQuickCatClose: () => void;
  onOpenQuickCat: (docId: string) => void;
}

/**
 * Quiet full-screen HTML viewer with a single flat 44px frosted top bar.
 * Left 20px edge-swipe right returns without interfering with iframe touch/charts.
 */
export const GlassViewer: React.FC<GlassViewerProps> = ({
  controller,
  quickCatDocId,
  onQuickCatClose,
  onOpenQuickCat,
}) => {
  const { state, actions } = controller;
  const doc = state.documents.find((d) => d.id === state.activeDocId) ?? null;

  const [viewportMode, setViewportMode] = useState(state.settings.defaultViewport);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const [findTriggerNonce, setFindTriggerNonce] = useState(0);
  const edgeStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleSwitchCompatible = React.useCallback(() => {
    void actions.setSecurityMode('compatible');
  }, [actions]);

  const handleHideFloatingTools = React.useCallback(() => {
    void actions.setHideReaderFloatingTool(true);
  }, [actions]);

  const floatingToolsHidden = Boolean(state.settings.hideReaderFloatingTool);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setMoreOpen(false);
    setSourceOpen(false);
    setRenaming(false);
  }, [state.activeDocId, state.settings.defaultViewport]);

  const viewerActive = Boolean(doc);
  useBackHandler(viewerActive, () => actions.closeDocument(), BACK_PRIORITY.VIEWER);
  useBackHandler(viewerActive && moreOpen, () => setMoreOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && sourceOpen, () => setSourceOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && renaming, () => setRenaming(false), BACK_PRIORITY.MODAL);

  if (!doc) return null;

  const app = getAppDescriptor(doc.sourceAppId);
  const category = state.categories.find((c) => c.id === doc.categoryId);
  const docFormat = getDocumentFormat(doc);
  const isHtml = docFormat === 'html';
  const isWordDoc = docFormat === 'doc' || docFormat === 'docx';
  const docRenderMode: DocRenderMode =
    state.settings.docRenderMode === 'mobile' ? 'mobile' : 'native';
  const formatMeta = getFormatMeta(docFormat);

  const handleEdgeStart = (e: React.TouchEvent) => {
    edgeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleEdgeEnd = (e: React.TouchEvent) => {
    if (!edgeStartRef.current) return;
    const dx = e.changedTouches[0].clientX - edgeStartRef.current.x;
    const dy = Math.abs(e.changedTouches[0].clientY - edgeStartRef.current.y);
    edgeStartRef.current = null;
    if (dx > 72 && dy < 48) {
      actions.closeDocument();
    }
  };

  const handleConfirmRename = async () => {
    const trimmed = renameVal.trim();
    if (trimmed) await actions.renameDocument(doc.id, trimmed);
    setRenaming(false);
  };

  return (
    <div className="fixed inset-0 z-30 flex flex-col" style={{ background: 'var(--sg-bg)' }}>
      {/* Clean 44px top bar */}
      <header
        className="flex shrink-0 items-center justify-between gap-2 border-b px-2"
        style={{
          paddingTop: 'var(--hv-safe-top)',
          minHeight: 'calc(44px + var(--hv-safe-top))',
          background: 'var(--sg-bg)',
          borderColor: 'var(--sg-border)',
        }}
      >
        <button
          type="button"
          aria-label="返回画廊"
          onClick={actions.closeDocument}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] opacity-75 hover:opacity-100"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <div className="truncate text-[13px] font-medium">{doc.title}</div>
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
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: 'var(--sg-text-muted)' }}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: app.brandColor }} />
            <span className="truncate">
              来自 {app.name} · {category?.name ?? '未分类'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenQuickCat(doc.id)}
          className="hidden h-7 shrink-0 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11px] font-medium sm:inline-flex"
          style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-secondary)' }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: category?.color ?? 'var(--sg-text-muted)' }}
          />
          {category?.name ?? '未分类'}
        </button>

        {isHtml ? (
          <button
            type="button"
            aria-label="切换手机或桌面视口"
            onClick={() => setViewportMode((m) => (m === 'mobile' ? 'desktop' : 'mobile'))}
            className="flex h-8 items-center gap-1 rounded-[8px] border px-2 text-[11px] font-medium"
            style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-secondary)' }}
          >
            {viewportMode === 'mobile' ? (
              <>
                <Smartphone className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">手机</span>
              </>
            ) : (
              <>
                <Monitor className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">桌面</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            aria-label="用其他应用打开"
            onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
            className="flex h-8 items-center gap-1 rounded-[8px] border px-2 text-[11px] font-medium"
            style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-secondary)' }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">其他应用</span>
          </button>
        )}

        {isWordDoc && (
          <div
            role="radiogroup"
            aria-label="文档排版模式"
            className="inline-flex h-[30px] shrink-0 items-center rounded-lg border p-0.5"
            style={{ borderColor: 'var(--sg-border)', background: 'var(--sg-bg-subtle)' }}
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
                          background: 'var(--hv-seg-pill-bg)',
                          color: 'var(--sg-text)',
                          border: '1px solid var(--hv-seg-pill-border)',
                          boxShadow: 'var(--hv-seg-pill-shadow)',
                        }
                      : { color: 'var(--sg-text-secondary)', border: '1px solid transparent' }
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
          onClick={() => setMoreOpen(true)}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl opacity-75 hover:opacity-100"
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </header>

      {/* Left 20px edge-swipe-back hotzone */}
      <div
        className="fixed top-12 bottom-0 left-0 z-30 w-5"
        onTouchStart={handleEdgeStart}
        onTouchEnd={handleEdgeEnd}
      />

      {/* Full-screen document viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {docFormat === 'pdf' ? (
          state.activeDocLoading || !state.activeDocBytes ? (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-2.5"
              style={{ background: 'var(--sg-bg-subtle)', color: 'var(--sg-text-muted)' }}
            >
              <div
                className="h-5 w-5 animate-spin rounded-full border-2 border-t-transparent"
                style={{ borderColor: 'var(--sg-border-strong)', borderTopColor: 'transparent' }}
              />
              <span className="text-xs">正在加载文档…</span>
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
        ) : state.activeDocLoading ? (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-2.5"
            style={{ background: 'var(--sg-bg-subtle)', color: 'var(--sg-text-muted)' }}
          >
            <div
              className="h-5 w-5 animate-spin rounded-full border-2 border-t-transparent"
              style={{ borderColor: 'var(--sg-border-strong)', borderTopColor: 'transparent' }}
            />
            <span className="text-xs">正在加载文档…</span>
          </div>
        ) : (
          <SandboxFrame
            docKey={doc.id}
            html={state.activeDocNormalizedHtml ?? ''}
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
      </div>

      {/* Quick category reassign sheet */}
      {quickCatDocId === doc.id && (
        <div
          className="fixed inset-0 z-40 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={onQuickCatClose}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">移动分类</div>
              <button type="button" aria-label="关闭" onClick={onQuickCatClose} className="p-1 opacity-60">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {state.categories.map((cat) => {
                const active = cat.id === doc.categoryId;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={async () => {
                      await actions.reassignDocumentCategory(doc.id, cat.id);
                      onQuickCatClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-xs font-medium"
                    style={
                      active
                        ? {
                            background: 'var(--sg-primary)',
                            borderColor: 'var(--sg-primary)',
                            color: 'var(--sg-primary-fg)',
                          }
                        : {
                            background: 'var(--sg-bg-subtle)',
                            borderColor: 'var(--sg-border)',
                            color: 'var(--sg-text)',
                          }
                    }
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: cat.color }} />
                    {cat.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* More Actions Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => {
            setMoreOpen(false);
            setRenaming(false);
          }}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl px-5 pt-3 no-scrollbar"
            style={{ paddingBottom: 'calc(20px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ background: 'var(--sg-text)' }} />
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[17.5px] font-semibold">{doc.title}</div>
                <div className="mt-0.5 truncate text-[13.5px]" style={{ color: 'var(--sg-text-muted)' }}>
                  {app.name} · {isHtml ? `v${doc.version}` : formatMeta.label}
                  {docFormat === 'pdf' && doc.pageCount ? ` · ${doc.pageCount} 页` : ''} · {formatBytes(doc.sizeBytes)} · {formatRelTime(doc.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                }}
                className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full opacity-70"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {renaming && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleConfirmRename();
                }}
                className="mb-3.5 flex gap-2"
              >
                <input
                  autoFocus
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                  className="h-12 flex-1 rounded-xl border px-3.5 text-[15.5px] outline-none"
                  style={{
                    background: 'var(--sg-bg)',
                    borderColor: 'var(--sg-border)',
                    color: 'var(--sg-text)',
                  }}
                />
                <button
                  type="submit"
                  className="h-12 shrink-0 rounded-xl px-5 text-[15px] font-medium"
                  style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
                >
                  保存
                </button>
              </form>
            )}

            <div className="mb-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                  setFindTriggerNonce((n) => n + 1);
                }}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl border px-3 text-[14.5px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Search className="h-4 w-4 opacity-75" />
                页内查找
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                  void actions.setHideReaderFloatingTool(!floatingToolsHidden);
                }}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl border px-3 text-[14.5px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                {floatingToolsHidden ? (
                  <Eye className="h-4 w-4 opacity-75" />
                ) : (
                  <EyeOff className="h-4 w-4 opacity-75" />
                )}
                {floatingToolsHidden ? '显示右下角工具' : '隐藏右下角工具'}
              </button>
            </div>

            {isWordDoc && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                  void actions.setDocRenderMode(docRenderMode === 'native' ? 'mobile' : 'native');
                }}
                className="mb-3 flex min-h-[54px] w-full items-center justify-between rounded-2xl border px-4 text-[16px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <span className="flex items-center gap-2.5">
                  {docRenderMode === 'native' ? (
                    <Type className="h-4 w-4 opacity-75" />
                  ) : (
                    <FileText className="h-4 w-4 opacity-75" />
                  )}
                  {docRenderMode === 'native' ? '切换为大字版' : '切换为原版排版'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                setRenaming(false);
                onOpenQuickCat(doc.id);
              }}
              className="mb-3 flex min-h-[54px] w-full items-center justify-between rounded-2xl border px-4 text-[16px] font-medium"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <span>移动分类</span>
              <span className="flex items-center gap-2 text-[14.5px]" style={{ color: 'var(--sg-text-secondary)' }}>
                <span className="h-2 w-2 rounded-full" style={{ background: category?.color ?? 'var(--sg-text-muted)' }} />
                {category?.name ?? '未分类'}
              </span>
            </button>

            {isHtml && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                  void actions.openDocumentWithExternalApp(doc.id);
                }}
                className="mb-3 flex min-h-[54px] w-full items-center justify-between rounded-2xl border px-4 text-[16px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <span>用其他应用打开</span>
                <ExternalLink className="h-4 w-4 opacity-70" />
              </button>
            )}

            <div className="grid grid-cols-4 gap-2.5 pb-3.5">
              <button
                type="button"
                onClick={() => void actions.toggleStar(doc.id)}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13.5px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Star className={`h-5 w-5 ${doc.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                {doc.starred ? '已星标' : '星标'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenameVal(doc.title);
                  setRenaming(true);
                }}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13.5px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Edit3 className="h-5 w-5" />
                重命名
              </button>
              {isHtml ? (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setRenaming(false);
                    setSourceOpen(true);
                  }}
                  className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13.5px] font-medium"
                  style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
                >
                  <Code2 className="h-5 w-5" />
                  源码
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setRenaming(false);
                    void actions.openDocumentWithExternalApp(doc.id);
                  }}
                  className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13.5px] font-medium"
                  style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
                >
                  <ExternalLink className="h-5 w-5" />
                  其他应用
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(false);
                  void actions.exportDocumentHtml(doc.id);
                }}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border text-[13.5px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Download className="h-5 w-5" />
                导出文件
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                setMoreOpen(false);
                setRenaming(false);
                await actions.deleteDocument(doc.id);
              }}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border text-[16px] font-medium"
              style={{
                borderColor: 'var(--sg-border)',
                color: 'var(--sg-danger)',
              }}
            >
              <Trash2 className="h-5 w-5" />
              删除文档
            </button>
          </div>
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
