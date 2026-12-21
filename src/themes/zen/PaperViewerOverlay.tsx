import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Code2,
  Download,
  ExternalLink,
  FolderInput,
  Info,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type { AppController, ViewportMode } from '../../core/types';
import { htmlIntentBridge } from '../../native/htmlIntentBridge';
import { BACK_PRIORITY, PdfViewer, SandboxFrame, SourceDrawer, useBackHandler } from '../../shared';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { formatBytes, formatShortTime } from './helpers';

interface PaperViewerOverlayProps {
  controller: AppController;
  embedded?: boolean;
}

export const PaperViewerOverlay: React.FC<PaperViewerOverlayProps> = ({
  controller,
  embedded = false,
}) => {
  const { state, actions } = controller;
  const doc = state.activeDocId
    ? state.documents.find((d) => d.id === state.activeDocId) ?? null
    : null;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(state.settings.defaultViewport);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);

  const edgeStartXRef = useRef<number | null>(null);

  const handleSwitchCompatibleMode = useCallback(() => {
    void actions.setSecurityMode('compatible');
  }, [actions]);

  const versionChain = useMemo(() => {
    if (!doc) return [];
    const byId = new Map(state.documents.map((d) => [d.id, d]));
    const relatedIds = new Set<string>([doc.id]);

    // Walk up parentDocId chain
    let cursor = doc.parentDocId;
    while (cursor && !relatedIds.has(cursor) && byId.has(cursor)) {
      relatedIds.add(cursor);
      cursor = byId.get(cursor)?.parentDocId;
    }

    // Walk down descendants & match same non-empty conversationKey within the same source app
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of state.documents) {
        if (relatedIds.has(candidate.id)) continue;
        const linkedByParent = candidate.parentDocId ? relatedIds.has(candidate.parentDocId) : false;
        const linkedByConv = Boolean(
          doc.conversationKey &&
            candidate.conversationKey === doc.conversationKey &&
            candidate.sourceAppId === doc.sourceAppId
        );
        if (linkedByParent || linkedByConv) {
          relatedIds.add(candidate.id);
          changed = true;
        }
      }
    }

    return Array.from(relatedIds)
      .map((id) => byId.get(id)!)
      .sort((a, b) => a.version - b.version || a.createdAt - b.createdAt);
  }, [doc, state.documents]);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setSourceOpen(false);
    setMenuOpen(false);
    setInfoOpen(false);
    setMoveOpen(false);
    setRenaming(false);
    setConfirmDelete(false);
    setVersionMenuOpen(false);
  }, [state.activeDocId, state.settings.defaultViewport]);

  const viewerActive = Boolean(doc);
  useBackHandler(!embedded && viewerActive, () => actions.closeDocument(), BACK_PRIORITY.VIEWER);
  useBackHandler(viewerActive && versionMenuOpen, () => setVersionMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && menuOpen, () => setMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && moveOpen, () => setMoveOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && sourceOpen, () => setSourceOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && infoOpen, () => setInfoOpen(false), BACK_PRIORITY.MODAL);
  useBackHandler(viewerActive && renaming, () => setRenaming(false), BACK_PRIORITY.MODAL);
  useBackHandler(viewerActive && confirmDelete, () => setConfirmDelete(false), BACK_PRIORITY.MODAL);

  if (!doc) {
    if (!embedded) return null;
    return (
      <div
        className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center"
        style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-secondary)' }}
      >
        <p className="text-[14px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
          选择一篇文档预览
        </p>
        <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed">
          点击左侧列表查看文档，或直接导入本地文件（HTML / PDF / Word）与链接。
        </p>
        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-[14px] font-medium"
            style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
          >
            <Plus className="h-4 w-4" />
            导入文档
          </button>
        </div>
      </div>
    );
  }

  const app = getAppDescriptor(doc.sourceAppId);
  const relayApp = doc.relayAppId ? getAppDescriptor(doc.relayAppId) : null;
  const category = state.categories.find((c) => c.id === doc.categoryId);
  const docFormat = getDocumentFormat(doc);
  const isHtml = docFormat === 'html';
  const formatMeta = getFormatMeta(docFormat);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameDraft.trim()) return;
    await actions.renameDocument(doc.id, renameDraft.trim());
    setRenaming(false);
  };

  return (
    <div
      className={
        embedded
          ? 'relative flex h-full min-w-0 flex-1 flex-col'
          : 'fixed inset-0 z-40 flex flex-col zp-anim-fade'
      }
      style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-primary)' }}
    >
      {/* Mobile left edge swipe-to-back */}
      {!embedded && (
        <div
          className="fixed inset-y-0 left-0 z-[45] w-5"
          aria-hidden="true"
          onTouchStart={(e) => {
            edgeStartXRef.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (edgeStartXRef.current === null) return;
            if (e.changedTouches[0].clientX - edgeStartXRef.current > 68) {
              actions.closeDocument();
            }
            edgeStartXRef.current = null;
          }}
        />
      )}

      {/* Comfortable mobile 54px / desktop 44px top bar */}
      <header
        className="relative z-[42] flex shrink-0 items-center justify-between gap-2 border-b px-2 md:px-3.5"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: embedded ? 0 : 'var(--hv-safe-top)',
          height: embedded ? '44px' : 'calc(54px + var(--hv-safe-top))',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {!embedded && (
            <button
              type="button"
              aria-label="返回"
              onClick={() => actions.closeDocument()}
              className="zp-ghost flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-2">
            <h2 className={`truncate font-semibold ${embedded ? 'text-[14px]' : 'text-[16px]'}`} style={{ color: 'var(--zp-ink-primary)' }}>
              {doc.title}
            </h2>
            {!isHtml && (
              <span
                className="shrink-0 rounded px-1.5 py-[1px] text-[10.5px] font-semibold tracking-wide"
                style={{
                  backgroundColor: formatMeta.badgeBg,
                  color: formatMeta.badgeColor,
                }}
              >
                {formatMeta.label}
              </span>
            )}
            {versionChain.length >= 2 && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label="切换版本历史"
                  onClick={() => setVersionMenuOpen((v) => !v)}
                  className="zp-ghost inline-flex h-7 items-center gap-0.5 rounded-lg border px-2 text-[12.5px] font-medium tabular-nums"
                  style={{
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-secondary)',
                    backgroundColor: 'var(--zp-sidebar)',
                  }}
                >
                  v{doc.version}
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </button>
                {versionMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-[43]" onClick={() => setVersionMenuOpen(false)} />
                    <div
                      className="absolute left-0 top-[calc(100%+4px)] z-[44] w-56 rounded-[10px] border p-1 zp-float zp-anim-fade"
                      style={{
                        backgroundColor: 'var(--zp-surface-elevated)',
                        borderColor: 'var(--zp-border)',
                      }}
                    >
                      <div
                        className="px-2.5 pb-1 pt-1 text-[11px] font-medium"
                        style={{ color: 'var(--zp-ink-tertiary)' }}
                      >
                        版本历史（{versionChain.length}）
                      </div>
                      <div className="max-h-56 overflow-y-auto no-scrollbar">
                        {[...versionChain].reverse().map((ver) => {
                          const isCurrent = ver.id === doc.id;
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              onClick={() => {
                                setVersionMenuOpen(false);
                                if (!isCurrent) void actions.openDocument(ver.id);
                              }}
                              className="zp-ghost flex min-h-[38px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left"
                              style={{
                                backgroundColor: isCurrent ? 'var(--zp-surface-subtle)' : 'transparent',
                              }}
                            >
                              <span
                                className="shrink-0 rounded px-1 py-0.5 text-[10.5px] font-semibold tabular-nums"
                                style={{
                                  backgroundColor: isCurrent ? 'var(--zp-accent)' : 'var(--zp-sidebar)',
                                  color: isCurrent ? 'var(--zp-accent-fg)' : 'var(--zp-ink-secondary)',
                                }}
                              >
                                v{ver.version}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div
                                  className="truncate text-[12px] font-medium"
                                  style={{ color: 'var(--zp-ink-primary)' }}
                                >
                                  {ver.title}
                                </div>
                                <div
                                  className="text-[10.5px] tabular-nums"
                                  style={{ color: 'var(--zp-ink-tertiary)' }}
                                >
                                  {formatShortTime(ver.createdAt)} · {formatBytes(ver.sizeBytes)}
                                </div>
                              </div>
                              {isCurrent && (
                                <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zp-ink-primary)' }} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            <span
              className="hidden shrink-0 items-center gap-1.5 text-[12px] sm:inline-flex"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
              {app.name}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {embedded && (
            <>
              <button
                type="button"
                onClick={() => setMoveOpen(true)}
                className="zp-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border px-2 text-[12px]"
                style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-secondary)' }}
              >
                <FolderInput className="h-3.5 w-3.5" />
                {category?.name ?? '未分类'}
              </button>

              {isHtml && (
                <div
                  className="ml-1 inline-flex rounded-[6px] border p-0.5"
                  style={{ borderColor: 'var(--zp-border)', backgroundColor: 'var(--zp-sidebar)' }}
                >
                  {(
                    [
                      ['mobile', Smartphone, '手机视口'],
                      ['desktop', Monitor, '桌面视口'],
                    ] as const
                  ).map(([mode, Icon, label]) => {
                    const active = viewportMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-label={label}
                        title={label}
                        onClick={() => {
                          setViewportMode(mode);
                          void actions.setDefaultViewport(mode);
                        }}
                        className={`flex h-[24px] w-[26px] items-center justify-center rounded-[4px] transition-colors ${active ? 'zp-seg-active' : ''}`}
                        style={!active ? { color: 'var(--zp-ink-tertiary)' } : undefined}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    );
                  })}
                </div>
              )}

              {isHtml && (
                <button
                  type="button"
                  aria-label="查看源码"
                  title="查看源码"
                  onClick={() => setSourceOpen(true)}
                  className="zp-ghost flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Code2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                aria-label="用其他应用打开"
                title="用其他应用打开"
                onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
                className="zp-ghost flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <ExternalLink className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="导出文件"
                title="导出文件"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="zp-ghost flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-4 w-4" />
              </button>
            </>
          )}

          <button
            type="button"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
            className={`zp-ghost flex items-center justify-center rounded-xl ${embedded ? 'h-8 w-8' : 'h-11 w-11'}`}
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <MoreHorizontal className={embedded ? 'h-4 w-4' : 'h-5 w-5'} />
          </button>
        </div>

        {menuOpen && embedded && (
          <>
            <div className="fixed inset-0 z-[43]" onClick={() => setMenuOpen(false)} />
            <div
              className="absolute right-2 top-[calc(100%+4px)] z-[44] w-52 rounded-2xl border p-1.5 zp-float zp-anim-fade"
              style={{
                backgroundColor: 'var(--zp-surface-elevated)',
                borderColor: 'var(--zp-border)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setRenameDraft(doc.title);
                  setRenaming(true);
                }}
                className="zp-ghost flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
              >
                <Pencil className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                重命名
              </button>
              <button
                type="button"
                onClick={async () => {
                  setMenuOpen(false);
                  await actions.toggleStar(doc.id);
                }}
                className="zp-ghost flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
              >
                <Star
                  className="h-4 w-4"
                  style={{ color: doc.starred ? '#D97706' : 'var(--zp-ink-secondary)' }}
                  fill={doc.starred ? 'currentColor' : 'none'}
                />
                {doc.starred ? '取消收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setInfoOpen(true);
                }}
                className="zp-ghost flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
              >
                <Info className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                文档信息
              </button>
              <div className="my-1 border-t" style={{ borderColor: 'var(--zp-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete(true);
                }}
                className="zp-ghost flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ color: 'var(--zp-danger)' }}
              >
                <Trash2 className="h-4 w-4" />
                删除
              </button>
            </div>
          </>
        )}

      </header>

      {/* Live document preview */}
      <div className="relative min-h-0 flex-1">
        {docFormat === 'pdf' ? (
          state.activeDocLoading || !state.activeDocBytes ? (
            <div
              className="flex h-full items-center justify-center text-[13px]"
              style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-tertiary)' }}
            >
              加载中…
            </div>
          ) : (
            <PdfViewer
              docKey={doc.id}
              bytes={state.activeDocBytes}
              title={doc.title}
              onOpenWithExternalApp={() => void actions.openDocumentWithExternalApp(doc.id)}
            />
          )
        ) : state.activeDocLoading || !state.activeDocNormalizedHtml ? (
          <div
            className="flex h-full items-center justify-center text-[13px]"
            style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-tertiary)' }}
          >
            加载中…
          </div>
        ) : (
          <SandboxFrame
            docKey={doc.id}
            html={state.activeDocNormalizedHtml}
            title={doc.title}
            viewportMode={isHtml ? viewportMode : 'mobile'}
            onSwitchCompatibleMode={
              isHtml && state.settings.securityMode === 'strict-offline'
                ? handleSwitchCompatibleMode
                : undefined
            }
          />
        )}
      </div>

      {/* Comfortable 60px mobile bottom toolbar */}
      {!embedded && (
        <footer
          className="relative z-[42] grid shrink-0 grid-cols-4 items-stretch border-t px-1"
          style={{
            backgroundColor: 'var(--zp-bg)',
            borderColor: 'var(--zp-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
            height: 'calc(60px + var(--hv-safe-bottom))',
          }}
        >
          <button
            type="button"
            onClick={() => setMoveOpen(true)}
            className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <FolderInput className="h-[19px] w-[19px]" />
            <span>分类</span>
          </button>

          {isHtml ? (
            <>
              <button
                type="button"
                onClick={() => setSourceOpen(true)}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Code2 className="h-[19px] w-[19px]" />
                <span>源码</span>
              </button>

              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-[19px] w-[19px]" />
                <span>分享</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMode: ViewportMode = viewportMode === 'mobile' ? 'desktop' : 'mobile';
                  setViewportMode(nextMode);
                  void actions.setDefaultViewport(nextMode);
                }}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: viewportMode === 'desktop' ? 'var(--zp-ink-primary)' : 'var(--zp-ink-secondary)' }}
              >
                {viewportMode === 'mobile' ? (
                  <Smartphone className="h-[19px] w-[19px]" />
                ) : (
                  <Monitor className="h-[19px] w-[19px]" />
                )}
                <span>{viewportMode === 'mobile' ? '手机' : '桌面'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <ExternalLink className="h-[19px] w-[19px]" />
                <span>其他应用</span>
              </button>

              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-[19px] w-[19px]" />
                <span>分享</span>
              </button>

              <button
                type="button"
                onClick={() => setInfoOpen(true)}
                className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[12px] font-medium active:opacity-70"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Info className="h-[19px] w-[19px]" />
                <span>信息</span>
              </button>
            </>
          )}
        </footer>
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

      <CategoryPickerSheet
        open={moveOpen}
        title="移动到分类"
        subtitle={doc.title}
        categories={state.categories}
        selectedId={doc.categoryId}
        onSelect={(catId) => actions.reassignDocumentCategory(doc.id, catId)}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setMoveOpen(false)}
      />

      {menuOpen && !embedded && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-4 pt-2.5 zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-2 border-b px-2 pb-3" style={{ borderColor: 'var(--zp-border)' }}>
              <div className="truncate text-[17.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                {doc.title}
              </div>
              <div className="mt-1 truncate text-[13.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                {app.name} · {category?.name ?? '未分类'} · {formatBytes(doc.sizeBytes)}
              </div>
            </div>
            <div className="space-y-0.5 py-1">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setRenameDraft(doc.title);
                  setRenaming(true);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
              >
                <Pencil className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                重命名
              </button>
              <button
                type="button"
                onClick={async () => {
                  setMenuOpen(false);
                  await actions.toggleStar(doc.id);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
              >
                <Star
                  className="h-[22px] w-[22px] shrink-0"
                  style={{ color: doc.starred ? '#D97706' : 'var(--zp-ink-secondary)' }}
                  fill={doc.starred ? 'currentColor' : 'none'}
                />
                {doc.starred ? '取消收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.openDocumentWithExternalApp(doc.id);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
              >
                <ExternalLink className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                用其他应用打开
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setInfoOpen(true);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
              >
                <Info className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                文档信息
              </button>
              <div className="my-1.5 border-t" style={{ borderColor: 'var(--zp-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete(true);
                }}
                className="zp-ghost flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ color: 'var(--zp-danger)' }}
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
                backgroundColor: 'var(--zp-surface-subtle)',
                color: 'var(--zp-ink-secondary)',
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {renaming && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setRenaming(false)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
          >
            <h3 className="text-[17px] font-semibold">重命名</h3>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="mt-3 h-12 w-full rounded-xl border px-3.5 text-[15.5px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="h-11 rounded-xl px-5 text-[15px] font-medium"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      {infoOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center md:items-center md:p-4 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setInfoOpen(false)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-5 pt-3 md:max-w-sm md:rounded-2xl md:border zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(20px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20 md:hidden" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[17.5px] font-semibold">文档信息</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setInfoOpen(false)}
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="text-[15px]">
              {[
                ['文件名', doc.fileName],
                [
                  '格式',
                  docFormat === 'pdf' && doc.pageCount
                    ? `${formatMeta.label}（${doc.pageCount} 页）`
                    : formatMeta.label,
                ],
                ['来源', relayApp ? `${app.name}（经 ${relayApp.name} 转发）` : app.name],
                ['分类', category?.name ?? '未分类'],
                isHtml
                  ? ['大小与编码', `${formatBytes(doc.sizeBytes)} · ${doc.encoding.toUpperCase()}`]
                  : ['文件大小', formatBytes(doc.sizeBytes)],
                ['保存时间', formatShortTime(doc.createdAt)],
              ].map(([k, v], idx) => (
                <div
                  key={k}
                  className={`flex items-start justify-between gap-4 py-3 ${idx > 0 ? 'border-t' : ''}`}
                  style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
                >
                  <dt className="shrink-0" style={{ color: 'var(--zp-ink-secondary)' }}>
                    {k}
                  </dt>
                  <dd className="min-w-0 break-all text-right tabular-nums" style={{ color: 'var(--zp-ink-primary)' }}>
                    {v}
                  </dd>
                </div>
              ))}
              {doc.sourceUrl && (
                <div
                  className="flex items-start justify-between gap-4 border-t py-3"
                  style={{ borderColor: 'var(--zp-border)' }}
                >
                  <dt className="shrink-0" style={{ color: 'var(--zp-ink-secondary)' }}>
                    来源链接
                  </dt>
                  <dd className="min-w-0 text-right">
                    <button
                      type="button"
                      onClick={() => void htmlIntentBridge.openExternalUrl(doc.sourceUrl!)}
                      className="inline-flex max-w-full items-center gap-1 break-all text-right underline underline-offset-2"
                      style={{ color: 'var(--zp-ink-primary)' }}
                    >
                      <span className="truncate">{doc.sourceUrl}</span>
                      <ExternalLink className="h-4 w-4 shrink-0 opacity-70" />
                    </button>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setConfirmDelete(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold">删除文档？</h3>
            <p className="mt-1.5 text-[14.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              将永久删除「{doc.title}」，删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmDelete(false);
                  await actions.deleteDocument(doc.id);
                }}
                className="h-11 rounded-xl px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
