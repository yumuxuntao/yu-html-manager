import React, { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { AiBadge } from './components/AiBadge';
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

  return (
    <div className="space-y-4 px-3.5 pb-5 pt-3">
      {/* Section 1: Quick Category tiles */}
      {featuredCategories.length > 0 && (
        <section className="space-y-1.5">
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
                还没有保存的 HTML 文件
              </p>
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="mt-3 rounded-[7px] px-3.5 py-1.5 text-[12px] font-medium"
                style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
              >
                导入 HTML
              </button>
            </div>
          ) : (
            recentDocs.map((doc, idx) => {
              const catName = findCategoryName(state.categories, doc.categoryId);
              const sourceName = getAppDescriptor(doc.sourceAppId).name;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => void actions.openDocument(doc.id)}
                  className={`bento-row-cv flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left transition-colors active:opacity-75 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{ borderColor: 'var(--bento-border)' }}
                >
                  <div className="truncate text-[13.5px] font-medium">{doc.title}</div>
                  <div
                    className="flex items-center gap-1.5 text-[11.5px]"
                    style={{ color: 'var(--bento-text-muted)' }}
                  >
                    <AiBadge appId={doc.sourceAppId} size="xs" />
                    <span className="truncate">
                      {sourceName} · {catName} · {formatRelativeTime(doc.updatedAt)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
