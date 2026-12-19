import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Code2,
  Download,
  FolderInput,
  Info,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  MoreHorizontal,
  Pencil,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, ViewportMode } from '../../core/types';
import { SandboxFrame, SourceDrawer } from '../../shared';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { LEVEL_LABELS, formatBytes, formatShortTime } from './helpers';

interface PaperViewerOverlayProps {
  controller: AppController;
}

export const PaperViewerOverlay: React.FC<PaperViewerOverlayProps> = ({ controller }) => {
  const { state, actions } = controller;
  const doc = state.activeDocId
    ? state.documents.find((d) => d.id === state.activeDocId) ?? null
    : null;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(state.settings.defaultViewport);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [bindOpen, setBindOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const edgeStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    setChromeVisible(true);
    setSourceOpen(false);
    setMenuOpen(false);
    setInfoOpen(false);
    setMoveOpen(false);
    setBindOpen(false);
    setRenaming(false);
    setConfirmDelete(false);
  }, [state.activeDocId, state.settings.defaultViewport]);

  if (!doc) return null;

  const app = getAppDescriptor(doc.sourceAppId);
  const relayApp = doc.relayAppId ? getAppDescriptor(doc.relayAppId) : null;
  const category = state.categories.find((c) => c.id === doc.categoryId);
  const canBindL3 = !doc.relayAppId && doc.sourceAppId !== 'manual' && doc.sourceAppId !== 'unknown';

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameDraft.trim()) return;
    await actions.renameDocument(doc.id, renameDraft.trim());
    setRenaming(false);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col zp-anim-viewer"
      style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-primary)' }}
    >
      {/* Left 20px edge swipe-to-back zone (avoids hijacking iframe horizontal controls) */}
      <div
        className="fixed inset-y-0 left-0 z-[45] w-5"
        aria-hidden="true"
        onTouchStart={(e) => {
          edgeStartXRef.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (edgeStartXRef.current === null) return;
          const endX = e.changedTouches[0].clientX;
          if (endX - edgeStartXRef.current > 68) {
            actions.closeDocument();
          }
          edgeStartXRef.current = null;
        }}
      />

      {/* Minimal paper header */}
      {chromeVisible && (
        <header
          className="relative z-[42] flex shrink-0 items-center gap-1 border-b px-2"
          style={{
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor: 'var(--zp-border)',
            paddingTop: 'var(--hv-safe-top)',
            minHeight: 'calc(48px + var(--hv-safe-top))',
          }}
        >
          <button
            type="button"
            aria-label="返回文库"
            onClick={() => actions.closeDocument()}
            className="zp-tap flex items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-primary)' }}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1 px-0.5">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-[14.5px] font-semibold leading-tight">{doc.title}</h2>
              {doc.version > 1 && (
                <span
                  className="shrink-0 rounded px-1 py-0.5 font-mono text-[10px] font-semibold tabular-nums"
                  style={{ backgroundColor: 'var(--zp-accent-soft)', color: 'var(--zp-accent)' }}
                >
                  v{doc.version}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: app.brandColor }} />
              <span>{app.name}</span>
              {category && <span>· {category.name}</span>}
            </div>
          </div>

          <button
            type="button"
            aria-label="沉浸全屏"
            onClick={() => setChromeVisible(false)}
            className="zp-tap flex items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <Maximize2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
            className="zp-tap flex items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-primary)' }}
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-[43]" onClick={() => setMenuOpen(false)} />
              <div
                className="fixed right-3 z-[44] w-48 overflow-hidden rounded-[12px] border py-1 zp-float zp-anim-fade"
                style={{
                  top: 'calc(50px + var(--hv-safe-top))',
                  backgroundColor: 'var(--zp-surface-elevated)',
                  borderColor: 'var(--zp-border-strong)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setRenameDraft(doc.title);
                    setRenaming(true);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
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
                  className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
                >
                  <Star
                    className="h-4 w-4"
                    style={{ color: doc.starred ? 'var(--zp-seal)' : 'var(--zp-ink-secondary)' }}
                    fill={doc.starred ? 'currentColor' : 'none'}
                  />
                  {doc.starred ? '取消置顶' : '置顶收藏'}
                </button>
                {doc.sourceAppId !== 'unknown' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setBindOpen(true);
                    }}
                    className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
                  >
                    <Link2 className="h-4 w-4" style={{ color: 'var(--zp-accent)' }} />
                    绑定此对话到分类
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setInfoOpen(true);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
                >
                  <Info className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                  文档详情
                </button>
                <div className="my-1 border-t" style={{ borderColor: 'var(--zp-border)' }} />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmDelete(true);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
                  style={{ color: 'var(--zp-seal)' }}
                >
                  <Trash2 className="h-4 w-4" />
                  删除文档
                </button>
              </div>
            </>
          )}
        </header>
      )}

      {/* Full-bleed sandboxed HTML frame */}
      <main className="relative min-h-0 flex-1">
        {state.activeDocLoading || !state.activeDocNormalizedHtml ? (
          <div
            className="flex h-full items-center justify-center text-sm"
            style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-tertiary)' }}
          >
            正在展开素笺…
          </div>
        ) : (
          <SandboxFrame
            html={state.activeDocNormalizedHtml}
            title={doc.title}
            viewportMode={viewportMode}
          />
        )}

        {/* Restore toolbar button when in zero-chrome immersive mode */}
        {!chromeVisible && (
          <button
            type="button"
            aria-label="显示阅读工具栏"
            onClick={() => setChromeVisible(true)}
            className="fixed right-4 z-[46] flex h-11 w-11 items-center justify-center rounded-full border opacity-60 transition-opacity active:opacity-100 zp-float"
            style={{
              bottom: 'calc(18px + var(--hv-safe-bottom))',
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border-strong)',
              color: 'var(--zp-ink-primary)',
            }}
          >
            <Minimize2 className="h-4 w-4" />
          </button>
        )}
      </main>

      {/* Bottom solid paper action bar */}
      {chromeVisible && (
        <footer
          className="relative z-[42] flex shrink-0 items-center justify-between border-t px-3"
          style={{
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor: 'var(--zp-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
            minHeight: 'calc(52px + var(--hv-safe-bottom))',
          }}
        >
          <div
            className="inline-flex rounded-full border p-0.5"
            style={{ backgroundColor: 'var(--zp-surface-subtle)', borderColor: 'var(--zp-border)' }}
          >
            {(
              [
                ['mobile', '移动', Smartphone],
                ['desktop', '桌面', Monitor],
              ] as const
            ).map(([mode, label, Icon]) => {
              const active = viewportMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setViewportMode(mode);
                    void actions.setDefaultViewport(mode);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors"
                  style={
                    active
                      ? { backgroundColor: 'var(--zp-surface)', color: 'var(--zp-accent)' }
                      : { color: 'var(--zp-ink-secondary)' }
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label="查看源码"
              onClick={() => setSourceOpen(true)}
              className="zp-tap flex flex-col items-center justify-center rounded-lg px-2 text-[10.5px]"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <Code2 className="h-4 w-4" />
              <span className="mt-0.5">源码</span>
            </button>
            <button
              type="button"
              aria-label="调整分类"
              onClick={() => setMoveOpen(true)}
              className="zp-tap flex flex-col items-center justify-center rounded-lg px-2 text-[10.5px]"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <FolderInput className="h-4 w-4" />
              <span className="mt-0.5">分类</span>
            </button>
            <button
              type="button"
              aria-label="导出 HTML"
              onClick={() => void actions.exportDocumentHtml(doc.id)}
              className="zp-tap flex flex-col items-center justify-center rounded-lg px-2 text-[10.5px]"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <Download className="h-4 w-4" />
              <span className="mt-0.5">导出</span>
            </button>
          </div>
        </footer>
      )}

      {/* Shared SourceDrawer */}
      <SourceDrawer
        open={sourceOpen}
        title={doc.title}
        fileName={doc.fileName}
        encoding={doc.encoding}
        rawHtml={state.activeDocHtml ?? ''}
        onClose={() => setSourceOpen(false)}
        onExport={() => void actions.exportDocumentHtml(doc.id)}
      />

      {/* Category reassign picker */}
      <CategoryPickerSheet
        open={moveOpen}
        title="调整所属分类"
        subtitle={doc.title}
        categories={state.categories}
        selectedId={doc.categoryId}
        onSelect={(catId) => actions.reassignDocumentCategory(doc.id, catId)}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setMoveOpen(false)}
      />

      {/* Bind current document's conversation to a category */}
      <CategoryPickerSheet
        open={bindOpen}
        title={`绑定「${app.name}」此对话`}
        subtitle={
          doc.conversationKey
            ? `将按 L1 精确对话 (#${doc.conversationKey.slice(0, 10)}) 自动归类`
            : canBindL3
              ? '将设为该应用 L3 活跃置顶会话，下次自动归类'
              : '转发来源将按当前标题建立 L2 规则'
        }
        categories={state.categories.filter((c) => !c.isSystem)}
        selectedId={doc.categoryId}
        onSelect={async (catId) => {
          if (doc.conversationKey) {
            await actions.createBinding({
              appId: doc.sourceAppId,
              categoryId: catId,
              level: 'L1',
              label: doc.conversationTitle ?? doc.title,
              conversationKey: doc.conversationKey,
            });
          } else if (canBindL3) {
            await actions.setActiveSessionBinding(doc.sourceAppId, catId, doc.conversationTitle ?? doc.title);
          } else {
            await actions.createBinding({
              appId: doc.sourceAppId,
              categoryId: catId,
              level: 'L2',
              label: doc.title,
              titleKeywords: [doc.title.slice(0, 8)],
            });
          }
          await actions.reassignDocumentCategory(doc.id, catId);
        }}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setBindOpen(false)}
      />

      {/* Rename dialog */}
      {renaming && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setRenaming(false)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-[14px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border-strong)' }}
          >
            <h3 className="text-[15px] font-semibold">重命名文档</h3>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="mt-3 w-full rounded-[10px] border px-3 py-2.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="min-h-[40px] rounded-[10px] px-3 text-xs font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-[10px] px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Document metadata info sheet */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setInfoOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-[20px] border-t px-4 pt-3 zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border-strong)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">文档详情</h3>
              <button
                type="button"
                aria-label="关闭详情"
                onClick={() => setInfoOpen(false)}
                className="zp-tap -mr-2 flex items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="text-[12.5px]">
              {[
                ['文件名', doc.fileName],
                ['来源应用', relayApp ? `${app.name}（经 ${relayApp.name} 转发）` : app.name],
                ['归类方式', doc.bindingLevel ? `${LEVEL_LABELS[doc.bindingLevel]} (${doc.bindingLevel})` : '手动/默认收件箱'],
                ...(doc.conversationKey ? [['对话标识', doc.conversationKey]] : []),
                ['体积与编码', `${formatBytes(doc.sizeBytes)} · ${doc.encoding.toUpperCase()}`],
                ['格式特征', [doc.isMhtml ? 'MHTML' : 'HTML', doc.isFragment ? '片段补齐' : '完整页', `v${doc.version}`].join(' · ')],
                ['内容指纹', doc.contentHash.slice(0, 16) + '…'],
                ['保存时间', formatShortTime(doc.createdAt)],
              ].map(([k, v], idx) => (
                <div
                  key={k}
                  className={`flex items-start justify-between gap-4 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                  style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
                >
                  <dt className="shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }}>
                    {k}
                  </dt>
                  <dd className="min-w-0 break-all text-right font-mono text-[12px] tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {/* Delete confirm dialog */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setConfirmDelete(false)}
        >
          <div
            className="w-full max-w-xs rounded-[14px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold">删除这篇 HTML？</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              「{doc.title}」将从本机文库永久移除，不会影响已有 AI 对话绑定规则。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[40px] rounded-[10px] px-3 text-xs font-medium"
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
                className="min-h-[40px] rounded-[10px] px-4 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--zp-seal)' }}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
