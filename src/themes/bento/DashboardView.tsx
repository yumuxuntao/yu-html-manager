import React, { useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { AiBadge } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import {
  findCategoryColor,
  findCategoryName,
  formatBytes,
  formatRelativeTime,
  getActiveL3BindingMap,
  getCategoryDocStats,
  getSortedCategories,
  isToday,
} from './helpers';

interface DashboardViewProps {
  controller: AppController;
  onJumpToIndex: (mode: 'categories' | 'channels', filter?: { categoryId?: string | null; appId?: string | null }) => void;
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

  const totalDocs = state.documents.length;
  const todayCount = useMemo(
    () => state.documents.filter((d) => isToday(d.createdAt)).length,
    [state.documents]
  );
  const autoBoundCount = useMemo(
    () => state.documents.filter((d) => Boolean(d.bindingId)).length,
    [state.documents]
  );
  const autoRate = totalDocs > 0 ? Math.round((autoBoundCount / totalDocs) * 100) : 0;

  const hitCountByApp = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of state.bindings) {
      counts.set(b.appId, (counts.get(b.appId) ?? 0) + b.hitCount);
    }
    return counts;
  }, [state.bindings]);

  // First-screen AI channels: prioritize active L3 sessions, then highest-hit AI apps, always showing 4 slots.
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
    () => [...state.documents].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6),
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
    <div className="space-y-3 px-3 pb-4 pt-2.5">
      {/* KPI Strip */}
      <section
        className="grid grid-cols-3 overflow-hidden rounded-[10px] border"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <div
          className="border-r px-3 py-2.5"
          style={{ borderColor: 'var(--bento-border)' }}
        >
          <div className="flex items-baseline gap-1.5">
            <span className="bento-mono tabular-nums text-[20px] font-bold leading-none">
              {totalDocs}
            </span>
            {todayCount > 0 && (
              <span
                className="bento-mono tabular-nums text-[10.5px] font-semibold"
                style={{ color: 'var(--bento-live)' }}
              >
                +{todayCount}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
            已存 HTML
          </div>
        </div>

        <div
          className="border-r px-3 py-2.5"
          style={{ borderColor: 'var(--bento-border)' }}
        >
          <div className="flex items-baseline gap-1">
            <span className="bento-mono tabular-nums text-[20px] font-bold leading-none">
              {autoRate}%
            </span>
            <span
              className="bento-mono text-[9.5px] font-semibold tracking-wide"
              style={{ color: 'var(--bento-accent)' }}
            >
              AUTO
            </span>
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
            免选命中率
          </div>
        </div>

        <button
          type="button"
          onClick={onJumpToBindings}
          className="px-3 py-2.5 text-left transition-colors active:opacity-80"
        >
          <div className="flex items-baseline gap-1">
            <span
              className="bento-mono tabular-nums text-[20px] font-bold leading-none"
              style={{ color: activeL3Map.size > 0 ? 'var(--bento-live)' : 'var(--bento-text)' }}
            >
              {activeL3Map.size}
            </span>
            <span
              className="bento-mono tabular-nums text-[11px] font-medium"
              style={{ color: 'var(--bento-text-subtle)' }}
            >
              /{PRIMARY_AI_APPS.length}
            </span>
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
            活跃 AI 通道
          </div>
        </button>
      </section>

      {/* Active AI Channels Matrix (1-tap ON/OFF, 2-tap change target) */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[12px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
            活跃 AI 通道（直控 L3 置顶自动归类）
          </h2>
          <button
            type="button"
            onClick={() => onJumpToIndex('channels')}
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium"
            style={{ color: 'var(--bento-accent)' }}
          >
            全部
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {featuredChannels.map(({ app, isLive, hits }) => {
            const binding = activeL3Map.get(app.id);
            const targetName = binding ? findCategoryName(state.categories, binding.categoryId) : null;
            return (
              <div
                key={app.id}
                className="flex flex-col justify-between rounded-[10px] border p-2.5"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: isLive ? 'color-mix(in srgb, var(--bento-live) 42%, var(--bento-border))' : 'var(--bento-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setPickingChannelAppId(app.id)}
                  className="w-full text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <AiBadge appId={app.id} size="sm" live={isLive} />
                    <span className="truncate text-[13px] font-semibold">{app.name}</span>
                  </div>
                  <div
                    className="mt-1.5 truncate text-[11.5px]"
                    style={{ color: targetName ? 'var(--bento-text)' : 'var(--bento-text-subtle)' }}
                  >
                    {targetName ? `→ ${targetName}` : '点按绑定目标分类'}
                  </div>
                </button>

                <div className="mt-2 flex items-center justify-between gap-1">
                  <span
                    className="bento-mono tabular-nums text-[10.5px]"
                    style={{ color: 'var(--bento-text-subtle)' }}
                  >
                    命中 {hits}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isLive}
                    aria-label={`${app.name} 置顶绑定开关`}
                    onClick={() => void handleToggleChannel(app.id)}
                    className="bento-mono inline-flex h-[24px] items-center gap-1 rounded-[5px] border px-1.5 text-[10px] font-bold transition-colors"
                    style={
                      isLive
                        ? {
                            backgroundColor: 'var(--bento-live-soft)',
                            borderColor: 'color-mix(in srgb, var(--bento-live) 45%, transparent)',
                            color: 'var(--bento-live)',
                          }
                        : {
                            backgroundColor: 'var(--bento-surface-2)',
                            borderColor: 'var(--bento-border)',
                            color: 'var(--bento-text-subtle)',
                          }
                    }
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: isLive ? 'var(--bento-live)' : 'var(--bento-text-subtle)',
                      }}
                    />
                    {isLive ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Frequent Categories 2x2 Bento Grid */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[12px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
            常用分类
          </h2>
          <button
            type="button"
            onClick={() => onJumpToIndex('categories')}
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium"
            style={{ color: 'var(--bento-accent)' }}
          >
            管理
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {featuredCategories.map((cat) => {
            const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
            const isInboxAlert = cat.id === INBOX_CATEGORY_ID && stat.count > 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onJumpToIndex('categories', { categoryId: cat.id, appId: null })}
                className="flex min-h-[70px] flex-col justify-between rounded-[10px] border p-2.5 text-left transition-colors active:opacity-80"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: isInboxAlert
                    ? 'color-mix(in srgb, var(--bento-warn) 50%, var(--bento-border))'
                    : 'var(--bento-border)',
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-3.5 w-[3px] shrink-0 rounded-full"
                    style={{ backgroundColor: isInboxAlert ? 'var(--bento-warn)' : cat.color }}
                  />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                    {cat.name}
                  </span>
                  <span className="bento-mono tabular-nums text-[13px] font-bold">
                    {stat.count}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    {stat.appIds.length > 0 ? (
                      stat.appIds.slice(0, 3).map((aid) => (
                        <AiBadge key={aid} appId={aid} size="xs" />
                      ))
                    ) : (
                      <span className="text-[10.5px]" style={{ color: 'var(--bento-text-subtle)' }}>
                        暂无文档
                      </span>
                    )}
                  </div>
                  <span
                    className="bento-mono tabular-nums text-[10px]"
                    style={{ color: isInboxAlert ? 'var(--bento-warn)' : 'var(--bento-text-subtle)' }}
                  >
                    {isInboxAlert ? '待快分' : formatBytes(stat.bytes)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Saves Compact Table */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[12px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
            最近保存
          </h2>
          <button
            type="button"
            onClick={() => onJumpToIndex('categories', { categoryId: null, appId: null })}
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium"
            style={{ color: 'var(--bento-accent)' }}
          >
            全部 ({totalDocs})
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
            <div className="px-4 py-7 text-center">
              <p className="text-[13px] font-medium">暂无已保存的 HTML</p>
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="mt-2.5 rounded-[6px] px-3 py-1.5 text-[12px] font-semibold"
                style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
              >
                导入或模拟 AI 分享
              </button>
            </div>
          ) : (
            recentDocs.map((doc, idx) => {
              const catColor = findCategoryColor(state.categories, doc.categoryId);
              const catName = findCategoryName(state.categories, doc.categoryId);
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => void actions.openDocument(doc.id)}
                  className={`bento-row-cv flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors active:opacity-80 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{ borderColor: 'var(--bento-border)' }}
                >
                  <AiBadge
                    appId={doc.sourceAppId}
                    size="sm"
                    live={activeL3Map.has(doc.sourceAppId) && !doc.relayAppId}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold">{doc.title}</span>
                      {doc.version > 1 && (
                        <span
                          className="bento-mono shrink-0 rounded-[4px] border px-1 py-px text-[9.5px] font-semibold"
                          style={{
                            borderColor: 'var(--bento-border-strong)',
                            color: 'var(--bento-text-muted)',
                          }}
                        >
                          v{doc.version}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                      <span
                        className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: catColor }}
                      />
                      <span className="truncate">{catName}</span>
                      {doc.bindingLevel ? (
                        <span
                          className="bento-mono shrink-0 font-semibold"
                          style={{ color: 'var(--bento-live)' }}
                        >
                          · {doc.bindingLevel} 自动
                        </span>
                      ) : doc.relayAppId ? (
                        <span className="shrink-0">· 经{getAppDescriptor(doc.relayAppId).name}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div
                      className="bento-mono tabular-nums text-[11px]"
                      style={{ color: 'var(--bento-text-muted)' }}
                    >
                      {formatRelativeTime(doc.updatedAt)}
                    </div>
                    <div
                      className="bento-mono tabular-nums text-[10px]"
                      style={{ color: 'var(--bento-text-subtle)' }}
                    >
                      {formatBytes(doc.sizeBytes)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Inline target-category picker sheet for dashboard AI channel tiles */}
      {pickingApp && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: 'var(--bento-scrim)' }}
          onClick={() => setPickingChannelAppId(null)}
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
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AiBadge appId={pickingApp.id} size="md" live={activeL3Map.has(pickingApp.id)} />
                <div>
                  <div className="text-[13.5px] font-semibold">
                    {pickingApp.name} · 选择 L3 置顶目标分类
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    绑定后，从 {pickingApp.name} 直接打开 HTML 将免选类自动归入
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
                await actions.setActiveSessionBinding(pickingApp.id, catId, `${pickingApp.name} 置顶会话`);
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
                className="mt-2.5 w-full rounded-[8px] border py-2 text-[12px] font-semibold"
                style={{
                  borderColor: 'color-mix(in srgb, var(--bento-danger) 40%, var(--bento-border))',
                  backgroundColor: 'var(--bento-danger-soft)',
                  color: 'var(--bento-danger)',
                }}
              >
                暂停 {pickingApp.name} 的置顶绑定
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
