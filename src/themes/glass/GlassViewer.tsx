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
import { formatBytes, formatRelTime, hexToRgba } from './format';

interface GlassViewerProps {
  controller: AppController;
  quickCatDocId: string | null;
  onQuickCatClose: () => void;
  onOpenQuickCat: (docId: string) => void;
}

/**
 * Full-screen edge-to-edge HTML viewer with a single floating L2 frosted action capsule.
 * Left 20px edge-swipe right returns to Gallery without fighting iframe touch/charts.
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
  const [topPillVisible, setTopPillVisible] = useState(true);
  const edgeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setMoreOpen(false);
    setSourceOpen(false);
    setRenaming(false);
    setTopPillVisible(true);
  }, [state.activeDocId, state.settings.defaultViewport]);

  if (!doc) return null;

  const app = getAppDescriptor(doc.sourceAppId);
  const category = state.categories.find((c) => c.id === doc.categoryId);
  const isSheetOpen = moreOpen || sourceOpen || quickCatDocId !== null || Boolean(state.pendingClassify);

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
    if (trimmed) {
      await actions.renameDocument(doc.id, trimmed);
    }
    setRenaming(false);
  };

  const handleQuickBindAi = async () => {
    if (app.kind !== 'ai' || doc.categoryId === INBOX_CATEGORY_ID) return;
    await actions.setActiveSessionBinding(app.id, doc.categoryId, doc.conversationTitle || doc.title);
    onQuickCatClose();
  };

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col"
      style={{ background: '#ffffff' }}
    >
      {/* Left 20px edge-swipe-back hotzone (never steals iframe horizontal scroll) */}
      <div
        className="fixed top-0 bottom-0 left-0 z-30 w-5"
        onTouchStart={handleEdgeStart}
        onTouchEnd={handleEdgeEnd}
      />

      {/* Subtle collapsible top title badge */}
      {topPillVisible && !state.pendingClassify && (
        <button
          type="button"
          onClick={() => setTopPillVisible(false)}
          className="sg-glass-float fixed left-1/2 z-30 flex max-w-[78vw] -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium"
          style={{
            top: 'calc(8px + var(--hv-safe-top))',
            color: 'var(--sg-text)',
          }}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: app.brandColor }} />
          <span className="truncate">{doc.title}</span>
          <span className="shrink-0 opacity-60">· {app.shortCode}</span>
        </button>
      )}

      {/* Full-screen HTML Sandbox viewport */}
      <div className="relative h-full w-full flex-1 overflow-hidden">
        {state.activeDocLoading ? (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-3"
            style={{ background: 'var(--sg-bg-base)', color: 'var(--sg-text-muted)' }}
          >
            <div
              className="h-7 w-7 animate-spin rounded-full border-2 border-t-transparent"
              style={{ borderColor: 'var(--sg-accent)', borderTopColor: 'transparent' }}
            />
            <span className="text-xs font-medium">正在安全渲染 HTML…</span>
          </div>
        ) : (
          <SandboxFrame
            html={state.activeDocNormalizedHtml ?? ''}
            title={doc.title}
            viewportMode={viewportMode}
          />
        )}
      </div>

      {/* Bottom L2 frosted floating action capsule */}
      {!state.pendingClassify && (
        <div
          className="fixed inset-x-3 z-30 mx-auto flex max-w-md items-center justify-center"
          style={{ bottom: 'calc(14px + var(--hv-safe-bottom))' }}
        >
          <div className="sg-glass-float flex w-full items-center justify-between gap-1 rounded-full px-2 py-1.5">
            <button
              type="button"
              aria-label="返回画廊"
              onClick={actions.closeDocument}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90"
              style={{ color: 'var(--sg-text)' }}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <button
              type="button"
              aria-label="切换手机或桌面视口"
              onClick={() => setViewportMode((m) => (m === 'mobile' ? 'desktop' : 'mobile'))}
              className="inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold"
              style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
            >
              {viewportMode === 'mobile' ? (
                <>
                  <Smartphone className="h-3.5 w-3.5" /> 移动
                </>
              ) : (
                <>
                  <Monitor className="h-3.5 w-3.5" /> 桌面
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenQuickCat(doc.id)}
              className="flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold"
              style={{
                background: hexToRgba(category?.color ?? '#64748b', 0.14),
                color: 'var(--sg-text)',
              }}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: category?.color ?? '#64748b' }}
              />
              <span className="truncate">{category?.name ?? '未分类'}</span>
              {doc.bindingLevel && (
                <span
                  className="shrink-0 rounded-md px-1 text-[9.5px] font-bold"
                  style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
                >
                  {doc.bindingLevel}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-label="更多操作"
              onClick={() => setMoreOpen(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90"
              style={{ color: 'var(--sg-text)' }}
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* Quick category reassign & L3 bind sheet */}
      {quickCatDocId === doc.id && (
        <div
          className="fixed inset-0 z-40 flex flex-col justify-end"
          style={{ background: 'var(--sg-scrim)' }}
          onClick={onQuickCatClose}
        >
          <div
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))', color: 'var(--sg-text)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">移动分类与绑定状态</div>
              <button type="button" aria-label="关闭" onClick={onQuickCatClose} className="p-1 opacity-70">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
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
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold"
                    style={
                      active
                        ? { background: cat.color, color: '#fff' }
                        : {
                            background: 'var(--sg-card-bg)',
                            border: '1px solid var(--sg-hairline)',
                            color: 'var(--sg-text)',
                          }
                    }
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: active ? '#fff' : cat.color }}
                    />
                    {cat.name}
                  </button>
                );
              })}
            </div>
            {app.kind === 'ai' && !doc.relayAppId && doc.categoryId !== INBOX_CATEGORY_ID && (
              <button
                type="button"
                onClick={() => void handleQuickBindAi()}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-xs font-semibold"
                style={{ background: 'var(--sg-accent-soft)', color: 'var(--sg-accent)' }}
              >
                <Link2 className="h-3.5 w-3.5" />
                将 {app.name} 当前活跃会话置顶绑定到「{category?.name}」
              </button>
            )}
          </div>
        </div>
      )}

      {/* More Actions Bottom Sheet */}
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
            className="sg-glass-sheet sg-sheet-enter mx-auto w-full max-w-lg rounded-t-[28px] px-4 pt-4"
            style={{ paddingBottom: 'calc(18px + var(--hv-safe-bottom))', color: 'var(--sg-text)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{doc.title}</div>
                <div className="truncate text-[11px]" style={{ color: 'var(--sg-text-muted)' }}>
                  {app.name} · v{doc.version} · {formatBytes(doc.sizeBytes)} · {doc.encoding.toUpperCase()} · {formatRelTime(doc.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setMoreOpen(false)}
                className="rounded-full p-1 opacity-70"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {renaming ? (
              <div className="mb-3 flex gap-2">
                <input
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                  className="flex-1 rounded-full border px-3 py-2 text-xs outline-none"
                  style={{
                    background: 'var(--sg-card-bg)',
                    borderColor: 'var(--sg-hairline)',
                    color: 'var(--sg-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleConfirmRename()}
                  className="rounded-full px-4 py-2 text-xs font-semibold"
                  style={{ background: 'var(--sg-accent)', color: 'var(--sg-accent-fg)' }}
                >
                  保存
                </button>
              </div>
            ) : null}

            <div className="grid grid-cols-4 gap-2 pb-3">
              <button
                type="button"
                onClick={() => void actions.toggleStar(doc.id)}
                className="flex flex-col items-center gap-1.5 rounded-2xl py-3 text-[11px] font-medium"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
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
                className="flex flex-col items-center gap-1.5 rounded-2xl py-3 text-[11px] font-medium"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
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
                className="flex flex-col items-center gap-1.5 rounded-2xl py-3 text-[11px] font-medium"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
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
                className="flex flex-col items-center gap-1.5 rounded-2xl py-3 text-[11px] font-medium"
                style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)' }}
              >
                <Download className="h-4 w-4" />
                导出
              </button>
            </div>

            <div
              className="mb-3 rounded-2xl p-3 text-[11px] leading-relaxed"
              style={{ background: 'var(--sg-card-bg)', border: '1px solid var(--sg-hairline)', color: 'var(--sg-text-muted)' }}
            >
              <div>文件：{doc.fileName}</div>
              <div className="truncate font-mono">SHA-256：{doc.contentHash.slice(0, 20)}…</div>
              {doc.conversationTitle && <div>对话：{doc.conversationTitle}</div>}
            </div>

            <button
              type="button"
              onClick={async () => {
                setMoreOpen(false);
                await actions.deleteDocument(doc.id);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold"
              style={{ background: 'rgba(225, 29, 72, 0.12)', color: 'var(--sg-danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除此文档
            </button>
          </div>
        </div>
      )}

      {/* Re-open top pill tiny hint if user collapsed it and no sheet is active */}
      {!topPillVisible && !isSheetOpen && (
        <button
          type="button"
          aria-label="显示标题浮标"
          onClick={() => setTopPillVisible(true)}
          className="fixed top-2 right-3 z-30 h-2.5 w-10 rounded-full opacity-35"
          style={{
            top: 'calc(6px + var(--hv-safe-top))',
            background: 'var(--sg-text-muted)',
          }}
        />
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
