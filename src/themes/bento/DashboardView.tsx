import React, { useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { AiBadge, SwitchPill } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import {
  findCategoryName,
  formatRelativeTime,
  getActiveL3BindingMap,
  getCategoryDocStats,
  getSortedCategories,
} from './helpers';

interface DashboardViewProps {
  controller: AppController;
  onJumpToIndex: (
    mode: 'categories' | 'channels',
    filter?: { categoryId?: string | null; appId?: string | null }
  ) => void;
  onJumpToBindings: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  controller,
  onJumpToIndex,
  onJumpToBindings,
}) => {
  const { state, actions } = controller;
  const [pickingChannelAppId, setPickingChannelAppId] = useState<string | null>(null);

  const activeL3Map = useMemo(() => getActiveL3BindingMap(state.bindings), [state.bindings]);
  const catStats = useMemo(
    () => getCategoryDocStats(state.documents, state.categories),
    [state.documents, state.categories]
  );

  const hitCountByApp = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of state.bindings) {
      counts.set(b.appId, (counts.get(b.appId) ?? 0) + b.hitCount);
    }
    return counts;
  }, [state.bindings]);

  // Show 4 commonly used AI apps for instant 1-tap auto-save toggle.
  const featuredChannels = useMemo(() => {
    const scored = PRIMARY_AI_APPS.map((app, idx) => ({
      app,
      isLive: activeL3Map.has(app.id),
      hits: hitCountByApp.get(app.id) ?? 0,
      docs: state.documents.filter((d) => d.sourceAppId === app.id).length,
      idx,
    }));
    scored.sort((a, b) => {
      if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
      if (a.hits !== b.hits) return b.hits - a.hits;
      if (a.docs !== b.docs) return b.docs - a.docs;
      return a.idx - b.idx;
    });
    return scored.slice(0, 4);
  }, [activeL3Map, hitCountByApp, state.documents]);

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
    () => [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8),
    [state.documents]
  );

  const handleToggleChannel = async (appId: string) => {
    const active = activeL3Map.get(appId);
    if (active) {
      await actions.setActiveSessionBinding(appId, null);
      return;
    }
    const previous = state.bindings.find(
      (b) => b.level === 'L3' && b.appId === appId && b.categoryId !== INBOX_CATEGORY_ID
    );
    if (previous) {
      await actions.setActiveSessionBinding(appId, previous.categoryId, previous.label);
      return;
    }
    setPickingChannelAppId(appId);
  };

  const pickingApp = pickingChannelAppId ? getAppDescriptor(pickingChannelAppId) : null;
  const pickingCurrentCatId = pickingChannelAppId
    ? activeL3Map.get(pickingChannelAppId)?.categoryId ?? ''
    : '';

  return (
    <div className="space-y-4 px-3.5 pb-5 pt-3">
      {/* Section 1: Quick AI auto-classify switches */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
            常用 AI 自动归类
          </h2>
          <button
            type="button"
            onClick={onJumpToBindings}
            className="inline-flex items-center gap-0.5 text-[11.5px]"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            管理绑定
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {featuredChannels.map(({ app, isLive }) => {
            const binding = activeL3Map.get(app.id);
            const targetName = binding ? findCategoryName(state.categories, binding.categoryId) : null;
            return (
              <div
                key={app.id}
                className="flex flex-col justify-between rounded-[10px] border p-3"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border)',
                }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <AiBadge appId={app.id} size="sm" live={isLive} />
                    <span className="truncate text-[13px] font-medium">{app.name}</span>
                  </div>
                  <SwitchPill
                    checked={isLive}
                    onChange={() => void handleToggleChannel(app.id)}
                    label={`${app.name} 自动归类开关`}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setPickingChannelAppId(app.id)}
                  className="mt-2.5 truncate text-left text-[11.5px]"
                  style={{ color: targetName ? 'var(--bento-text-muted)' : 'var(--bento-text-subtle)' }}
                >
                  {targetName ? `自动存入「${targetName}」` : '选择默认分类'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Quick Category tiles */}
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

      {/* Section 3: Recent Saves clean list */}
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
                导入文件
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

      {/* Pick target category for a quick AI auto-classify card */}
      {pickingApp && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setPickingChannelAppId(null)}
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
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AiBadge appId={pickingApp.id} size="md" live={activeL3Map.has(pickingApp.id)} />
                <div>
                  <div className="text-[13.5px] font-semibold">
                    {pickingApp.name} 自动存入哪个分类？
                  </div>
                  <div className="text-[11.5px]" style={{ color: 'var(--bento-text-muted)' }}>
                    下次从 {pickingApp.name} 打开 HTML 时自动归入
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setPickingChannelAppId(null)}
                className="rounded-[6px] p-1.5"
                style={{ color: 'var(--bento-text-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <CategoryPicker
              categories={state.categories}
              selectedId={pickingCurrentCatId}
              onSelect={async (catId) => {
                await actions.setActiveSessionBinding(pickingApp.id, catId, `${pickingApp.name} 默认分类`);
                setPickingChannelAppId(null);
              }}
              onCreateCategory={(name, color) => actions.createCategory(name, color)}
            />

            {activeL3Map.has(pickingApp.id) && (
              <button
                type="button"
                onClick={async () => {
                  await actions.setActiveSessionBinding(pickingApp.id, null);
                  setPickingChannelAppId(null);
                }}
                className="mt-3 w-full rounded-[8px] border py-2 text-[12px] font-medium"
                style={{
                  borderColor: 'var(--bento-border)',
                  color: 'var(--bento-danger)',
                }}
              >
                关闭自动归类
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
