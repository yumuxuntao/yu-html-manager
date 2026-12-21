import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type { AppController } from '../../core/types';
import { useLongPress } from '../../shared/useLongPress';
import { AiBadge } from './components/AiBadge';
import {
  BentoBatchEditHeader,
  BentoBatchEditOverlays,
  BentoSelectDot,
} from './components/BatchEditOverlays';
import {
  findCategoryName,
  formatRelativeTime,
  getCategoryDocStats,
  getSortedCategories,
} from './helpers';

interface DashboardViewProps {
  controller: AppController;
  onJumpToIndex: (
    mode: 'categories' | 'channels',
    filter?: { categoryId?: string | null; appId?: string | null }
  ) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  controller,
  onJumpToIndex,
}) => {
  const { state, actions } = controller;

  const catStats = useMemo(
    () => getCategoryDocStats(state.documents, state.categories),
    [state.documents, state.categories]
  );

  const featuredCategories = useMemo(() => {
    const sorted = getSortedCategories(state.categories);
    const nonInbox = sorted.filter((c) => c.id !== INBOX_CATEGORY_ID);
    const inbox = sorted.find((c) => c.id === INBOX_CATEGORY_ID);
    const inboxCount = inbox ? (catStats.get(inbox.id)?.count ?? 0) : 0;
    const picked = nonInbox.slice(0, inboxCount > 0 ? 3 : 4);
    if (inbox && inboxCount > 0) picked.push(inbox);
    return picked;
  }, [state.categories, catStats]);

  const recentDocs = useMemo(
    () => [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12),
    [state.documents]
  );

  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchDeleteConfirm, setBatchDeleteConfirm] = useState(false);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setBatchMoveOpen(false);
    setBatchDeleteConfirm(false);
  };

  const { getBindProps, consumeSuppressedClick } = useLongPress<string>(
    (docId) => {
      setBatchMode(true);
      setSelectedIds(new Set([docId]));
    },
    { enabled: !batchMode }
  );

  useEffect(() => {
    if (!batchMode) return;
    if (recentDocs.length === 0) {
      exitBatchMode();
      return;
    }
    const existing = new Set(recentDocs.map((d) => d.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [batchMode, recentDocs]);

  useEffect(() => {
    if (!batchMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !batchMoveOpen &&
        !batchDeleteConfirm &&
        !state.simulatorOpen &&
        !state.backupModalOpen &&
        !state.guideModalOpen
      ) {
        exitBatchMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    batchMode,
    batchMoveOpen,
    batchDeleteConfirm,
    state.simulatorOpen,
    state.backupModalOpen,
    state.guideModalOpen,
  ]);

  const toggleSelectDoc = (docId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const recentIds = useMemo(() => recentDocs.map((d) => d.id), [recentDocs]);
  const allRecentSelected = recentIds.length > 0 && recentIds.every((id) => selectedIds.has(id));

  return (
    <div className="space-y-4 px-3.5 pb-5 pt-3">
      {/* Section 1: Quick Category tiles — kept mounted (dimmed in edit mode) to prevent vertical layout shift */}
      {featuredCategories.length > 0 && (
        <section className={`space-y-1.5 transition-opacity ${batchMode ? 'pointer-events-none opacity-45' : ''}`}>
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
              分类
            </h2>
            <button
              type="button"
              onClick={() => onJumpToIndex('categories')}
              className="inline-flex items-center gap-0.5 text-[11.5px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              全部
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {featuredCategories.map((cat) => {
              const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onJumpToIndex('categories', { categoryId: cat.id, appId: null })}
                  className="flex min-h-[48px] items-center justify-between gap-2 rounded-[10px] border px-3 py-2.5 text-left transition-colors active:opacity-80"
                  style={{
                    backgroundColor: 'var(--bento-surface)',
                    borderColor: 'var(--bento-border)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-[6px] w-[6px] shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="truncate text-[13px] font-medium">{cat.name}</span>
                  </div>
                  <span
                    className="tabular-nums shrink-0 text-[12px]"
                    style={{ color: 'var(--bento-text-subtle)' }}
                  >
                    {stat.count}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 2: Recent Saves clean list */}
      <section className="space-y-1.5">
        {batchMode ? (
          <BentoBatchEditHeader
            selectedCount={selectedIds.size}
            allSelected={allRecentSelected}
            canSelectAll={recentIds.length > 0}
            onCancel={exitBatchMode}
            onToggleSelectAll={() =>
              setSelectedIds(allRecentSelected ? new Set() : new Set(recentIds))
            }
          />
        ) : (
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
              最近保存
            </h2>
            <button
              type="button"
              onClick={() => onJumpToIndex('categories', { categoryId: null, appId: null })}
              className="inline-flex items-center gap-0.5 text-[11.5px]"
              style={{ color: 'var(--bento-text-muted)' }}
            >
              查看全部
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {recentDocs.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-[13px]" style={{ color: 'var(--bento-text-muted)' }}>
                还没有保存的文档（支持 HTML / PDF / Word）
              </p>
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="mt-3 rounded-[7px] px-3.5 py-1.5 text-[12px] font-medium"
                style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
              >
                导入文档
              </button>
            </div>
          ) : (
            recentDocs.map((doc, idx) => {
              const catName = findCategoryName(state.categories, doc.categoryId);
              const sourceName = getAppDescriptor(doc.sourceAppId).name;
              const docFormat = getDocumentFormat(doc);
              const formatMeta = docFormat !== 'html' ? getFormatMeta(docFormat) : null;
              const checked = selectedIds.has(doc.id);
              return (
                <button
                  key={doc.id}
                  type="button"
                  aria-pressed={batchMode ? checked : undefined}
                  {...getBindProps(doc.id)}
                  onClick={() => {
                    if (consumeSuppressedClick()) return;
                    if (batchMode) toggleSelectDoc(doc.id);
                    else void actions.openDocument(doc.id);
                  }}
                  className={`bento-row-cv flex w-full select-none items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:opacity-75 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{
                    borderColor: 'var(--bento-border)',
                    backgroundColor: batchMode && checked ? 'var(--bento-accent-soft)' : undefined,
                    WebkitTouchCallout: 'none',
                  }}
                >
                  {batchMode && <BentoSelectDot checked={checked} />}
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-1.5">
                      <div className="truncate text-[13.5px] font-medium">{doc.title}</div>
                      {formatMeta && (
                        <span
                          className="shrink-0 rounded px-1.5 py-[1px] text-[10px] font-semibold tracking-wide"
                          style={{ backgroundColor: formatMeta.badgeBg, color: formatMeta.badgeColor }}
                        >
                          {formatMeta.label}
                        </span>
                      )}
                    </div>
                    <div
                      className="flex items-center gap-1.5 text-[11.5px]"
                      style={{ color: 'var(--bento-text-muted)' }}
                    >
                      <AiBadge appId={doc.sourceAppId} size="xs" />
                      <span className="truncate">
                        {sourceName}
                        {docFormat === 'pdf' && doc.pageCount ? ` · ${doc.pageCount} 页` : ''} · {catName} · {formatRelativeTime(doc.updatedAt)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {batchMode && (
        <BentoBatchEditOverlays
          controller={controller}
          selectedIds={selectedIds}
          moveOpen={batchMoveOpen}
          deleteConfirmOpen={batchDeleteConfirm}
          onOpenMove={() => setBatchMoveOpen(true)}
          onCloseMove={() => setBatchMoveOpen(false)}
          onOpenDeleteConfirm={() => setBatchDeleteConfirm(true)}
          onCloseDeleteConfirm={() => setBatchDeleteConfirm(false)}
          onExitBatchMode={exitBatchMode}
        />
      )}
    </div>
  );
};
