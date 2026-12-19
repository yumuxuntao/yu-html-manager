import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Code2,
  Download,
  Edit3,
  Link2,
  Monitor,
  MoreHorizontal,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { getAppDescriptor, INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { SandboxFrame, SourceDrawer } from '../../shared';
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
  const edgeStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleSwitchCompatible = React.useCallback(() => {
    void actions.setSecurityMode('compatible');
  }, [actions]);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setMoreOpen(false);
    setSourceOpen(false);
    setRenaming(false);
  }, [state.activeDocId, state.settings.defaultViewport]);

  if (!doc) return null;

  const app = getAppDescriptor(doc.sourceAppId);
  const category = state.categories.find((c) => c.id === doc.categoryId);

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

  const handleQuickBindAi = async () => {
    if (app.kind !== 'ai' || doc.categoryId === INBOX_CATEGORY_ID) return;
    await actions.setActiveSessionBinding(app.id, doc.categoryId, doc.conversationTitle || doc.title);
    onQuickCatClose();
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
          <div className="truncate text-[13px] font-medium">{doc.title}</div>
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
          {doc.bindingLevel && (
            <span
              className="h-1.5 w-1.5 rounded-full"
              title="已开启自动归类"
              style={{ background: 'var(--sg-emerald)' }}
            />
          )}
        </button>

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

        <button
          type="button"
          aria-label="更多操作"
          onClick={() => setMoreOpen(true)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] opacity-75 hover:opacity-100"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </header>

      {/* Left 20px edge-swipe-back hotzone */}
      <div
        className="fixed top-12 bottom-0 left-0 z-30 w-5"
        onTouchStart={handleEdgeStart}
        onTouchEnd={handleEdgeEnd}
      />

      {/* Full-screen HTML Sandbox viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {state.activeDocLoading ? (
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
            viewportMode={viewportMode}
            onSwitchCompatibleMode={
              state.settings.securityMode === 'strict-offline' ? handleSwitchCompatible : undefined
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
            {app.kind === 'ai' && !doc.relayAppId && doc.categoryId !== INBOX_CATEGORY_ID && (
              <button
                type="button"
                onClick={() => void handleQuickBindAi()}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-[8px] border py-2 text-xs font-medium"
                style={{
                  background: 'var(--sg-bg-subtle)',
                  borderColor: 'var(--sg-border)',
                  color: 'var(--sg-text)',
                }}
              >
                <Link2 className="h-3.5 w-3.5" style={{ color: 'var(--sg-emerald)' }} />
                将 {app.name} 后续文件自动存入「{category?.name}」
              </button>
            )}
          </div>
        </div>
      )}

      {/* More Actions Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={() => {
            setMoreOpen(false);
            setRenaming(false);
          }}
        >
          <div
            className="sg-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[16px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{doc.title}</div>
                <div className="truncate text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                  {app.name} · v{doc.version} · {formatBytes(doc.sizeBytes)} · {formatRelTime(doc.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setMoreOpen(false)}
                className="rounded-[8px] p-1 opacity-60"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {renaming && (
              <div className="mb-3 flex gap-2">
                <input
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                  className="flex-1 rounded-[8px] border px-3 py-1.5 text-xs outline-none"
                  style={{
                    background: 'var(--sg-bg)',
                    borderColor: 'var(--sg-border)',
                    color: 'var(--sg-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleConfirmRename()}
                  className="rounded-[8px] px-3.5 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--sg-primary)', color: 'var(--sg-primary-fg)' }}
                >
                  保存
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onOpenQuickCat(doc.id);
              }}
              className="mb-2 flex w-full items-center justify-between rounded-[8px] border px-3 py-2 text-xs font-medium"
              style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
            >
              <span>移动分类 / 绑定规则</span>
              <span className="flex items-center gap-1.5" style={{ color: 'var(--sg-text-secondary)' }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: category?.color ?? 'var(--sg-text-muted)' }} />
                {category?.name ?? '未分类'}
              </span>
            </button>

            <div className="grid grid-cols-4 gap-2 pb-3">
              <button
                type="button"
                onClick={() => void actions.toggleStar(doc.id)}
                className="flex flex-col items-center gap-1 rounded-[8px] border py-2.5 text-[11px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Star className={`h-4 w-4 ${doc.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                {doc.starred ? '已星标' : '星标'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenameVal(doc.title);
                  setRenaming(true);
                }}
                className="flex flex-col items-center gap-1 rounded-[8px] border py-2.5 text-[11px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Edit3 className="h-4 w-4" />
                重命名
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setSourceOpen(true);
                }}
                className="flex flex-col items-center gap-1 rounded-[8px] border py-2.5 text-[11px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Code2 className="h-4 w-4" />
                源码
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  void actions.exportDocumentHtml(doc.id);
                }}
                className="flex flex-col items-center gap-1 rounded-[8px] border py-2.5 text-[11px] font-medium"
                style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
              >
                <Download className="h-4 w-4" />
                导出
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                setMoreOpen(false);
                await actions.deleteDocument(doc.id);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--sg-border)',
                color: 'var(--sg-danger)',
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除文档
            </button>
          </div>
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
