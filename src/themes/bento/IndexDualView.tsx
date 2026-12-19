import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_APP_REGISTRY,
  INBOX_CATEGORY_ID,
  getAppDescriptor,
  isRelayKind,
} from '../../core/binding/aiRegistry';
import type { AppController } from '../../core/types';
import { AiBadge } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import {
  CATEGORY_COLOR_SWATCHES,
  findCategoryName,
  formatBytes,
  formatRelativeTime,
  getActiveL3BindingMap,
  getCategoryDocStats,
  getSortedCategories,
} from './helpers';

interface IndexDualViewProps {
  controller: AppController;
  mode: 'categories' | 'channels';
  onModeChange: (mode: 'categories' | 'channels') => void;
}

export const IndexDualView: React.FC<IndexDualViewProps> = ({
  controller,
  mode,
  onModeChange,
}) => {
  const { state, actions } = controller;
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [localFilter, setLocalFilter] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>(CATEGORY_COLOR_SWATCHES[0]);
  const [expandChannelAppId, setExpandChannelAppId] = useState<string | null>(null);

  const hasDocFilter =
    state.selectedCategoryId !== null || state.selectedAppId !== null || state.onlyStarred;

  const activeL3Map = useMemo(() => getActiveL3BindingMap(state.bindings), [state.bindings]);
  const catStats = useMemo(
    () => getCategoryDocStats(state.documents, state.categories),
    [state.documents, state.categories]
  );

  const sortedCategories = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    return getSortedCategories(state.categories).filter((c) =>
      q ? c.name.toLowerCase().includes(q) : true
    );
  }, [state.categories, localFilter]);

  const channelEntries = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    const list = AI_APP_REGISTRY.filter((app) => app.id !== 'unknown').map((app) => {
      const appDocs = state.documents.filter((d) => d.sourceAppId === app.id);
      const appBindings = state.bindings.filter((b) => b.appId === app.id);
      const hits = appBindings.reduce((sum, b) => sum + b.hitCount, 0);
      const activeL3 = activeL3Map.get(app.id) ?? null;
      const latestAt = appDocs.reduce((m, d) => Math.max(m, d.updatedAt), 0);
      return {
        app,
        docCount: appDocs.length,
        ruleCount: appBindings.filter((b) => b.level !== 'L3' && b.enabled).length,
        hits,
        activeL3,
        latestAt,
        isRelay: isRelayKind(app.kind),
      };
    });
    return list.filter((e) =>
      q
        ? e.app.name.toLowerCase().includes(q) || e.app.shortCode.toLowerCase().includes(q)
        : true
    );
  }, [state.documents, state.bindings, activeL3Map, localFilter]);

  const activeChannels = channelEntries.filter((e) => e.activeL3 !== null);
  const inactiveChannels = channelEntries.filter((e) => e.activeL3 === null);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    await actions.createCategory(trimmed, newCatColor);
    setNewCatName('');
    setCreatingCat(false);
  };

  const handleDisableAllL3 = async () => {
    for (const ch of activeChannels) {
      await actions.setActiveSessionBinding(ch.app.id, null);
    }
  };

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
    setExpandChannelAppId((cur) => (cur === appId ? null : appId));
  };

  // Filtered Document Sub-view when drilled into a category, app, or starred list
  if (hasDocFilter) {
    const activeLabel = state.selectedCategoryId
      ? findCategoryName(state.categories, state.selectedCategoryId)
      : state.selectedAppId
        ? getAppDescriptor(state.selectedAppId).name
        : '星标文档';
    const docs = state.filteredDocuments;
    const isInboxView = state.selectedCategoryId === INBOX_CATEGORY_ID;

    return (
      <div className="space-y-2.5 px-3 pb-4 pt-2.5">
        <div
          className="flex items-center gap-2 rounded-[10px] border px-2.5 py-2"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          <button
            type="button"
            aria-label="返回索引"
            onClick={() => {
              actions.setSelectedCategoryId(null);
              actions.setSelectedAppId(null);
              actions.setOnlyStarred(false);
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border"
            style={{ borderColor: 'var(--bento-border)' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {state.selectedAppId && (
                <AiBadge
                  appId={state.selectedAppId}
                  size="xs"
                  live={activeL3Map.has(state.selectedAppId)}
                />
              )}
              <span className="truncate text-[13.5px] font-semibold">{activeLabel}</span>
              <span
                className="bento-mono tabular-nums text-[11px]"
                style={{ color: 'var(--bento-text-subtle)' }}
              >
                ({docs.length})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => actions.setOnlyStarred(!state.onlyStarred)}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium"
            style={
              state.onlyStarred
                ? {
                    borderColor: 'var(--bento-warn)',
                    backgroundColor: 'var(--bento-warn-soft)',
                    color: 'var(--bento-warn)',
                  }
                : { borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }
            }
          >
            <Star className="h-3 w-3" />
            星标
          </button>
        </div>

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {docs.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
              当前筛选下没有 HTML 文档
            </div>
          ) : (
            docs.map((doc, idx) => (
              <div
                key={doc.id}
                className={`bento-row-cv flex items-center gap-2 px-3 py-2.5 ${
                  idx > 0 ? 'border-t' : ''
                }`}
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <button
                  type="button"
                  onClick={() => void actions.openDocument(doc.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <AiBadge
                    appId={doc.sourceAppId}
                    size="sm"
                    live={activeL3Map.has(doc.sourceAppId) && !doc.relayAppId}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold">{doc.title}</span>
                      {doc.starred && (
                        <Star
                          className="h-3 w-3 shrink-0 fill-current"
                          style={{ color: 'var(--bento-warn)' }}
                        />
                      )}
                    </div>
                    <div
                      className="bento-mono mt-0.5 flex items-center gap-1.5 text-[10.5px]"
                      style={{ color: 'var(--bento-text-subtle)' }}
                    >
                      <span>{findCategoryName(state.categories, doc.categoryId)}</span>
                      <span>· {formatBytes(doc.sizeBytes)}</span>
                      <span>· {formatRelativeTime(doc.updatedAt)}</span>
                      {doc.bindingLevel && (
                        <span style={{ color: 'var(--bento-live)' }}>· {doc.bindingLevel}</span>
                      )}
                    </div>
                  </div>
                </button>

                {isInboxView && (
                  <select
                    aria-label={`归类 ${doc.title}`}
                    value={doc.categoryId}
                    onChange={(e) => void actions.reassignDocumentCategory(doc.id, e.target.value)}
                    className="max-w-[96px] shrink-0 rounded-[6px] border px-1.5 py-1 text-[11px] outline-none"
                    style={{
                      backgroundColor: 'var(--bento-surface-2)',
                      borderColor: 'var(--bento-border)',
                      color: 'var(--bento-text)',
                    }}
                  >
                    {getSortedCategories(state.categories).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 px-3 pb-4 pt-2.5">
      {/* Segmented Dual View Switch */}
      <div
        className="grid grid-cols-2 gap-1 rounded-[10px] border p-1"
        style={{
          backgroundColor: 'var(--bento-surface-2)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onModeChange('categories')}
          className="h-[32px] rounded-[7px] text-[12.5px] font-semibold transition-colors"
          style={
            mode === 'categories'
              ? {
                  backgroundColor: 'var(--bento-surface)',
                  color: 'var(--bento-text)',
                  border: '1px solid var(--bento-border)',
                }
              : { color: 'var(--bento-text-muted)', border: '1px solid transparent' }
          }
        >
          分类视图 ({state.categories.length})
        </button>
        <button
          type="button"
          onClick={() => onModeChange('channels')}
          className="h-[32px] rounded-[7px] text-[12.5px] font-semibold transition-colors"
          style={
            mode === 'channels'
              ? {
                  backgroundColor: 'var(--bento-surface)',
                  color: 'var(--bento-text)',
                  border: '1px solid var(--bento-border)',
                }
              : { color: 'var(--bento-text-muted)', border: '1px solid transparent' }
          }
        >
          AI 通道 ({channelEntries.length})
        </button>
      </div>

      {/* Inline filter bar */}
      <div className="flex items-center gap-1.5">
        <div
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[8px] border px-2.5"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--bento-text-subtle)' }} />
          <input
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder={mode === 'categories' ? '筛选分类...' : '筛选 AI 应用或来源...'}
            className="h-[34px] min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
          />
          {localFilter && (
            <button
              type="button"
              aria-label="清空"
              onClick={() => setLocalFilter('')}
              style={{ color: 'var(--bento-text-subtle)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {mode === 'categories' && (
          <>
            <button
              type="button"
              aria-label="切换网格或列表"
              onClick={() => setLayout((l) => (l === 'grid' ? 'list' : 'grid'))}
              className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[8px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
                color: 'var(--bento-text-muted)',
              }}
            >
              {layout === 'grid' ? <List className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}
            </button>
            <button
              type="button"
              aria-label="新建分类"
              onClick={() => setCreatingCat((v) => !v)}
              className="flex h-[36px] shrink-0 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-semibold"
              style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </>
        )}
      </div>

      {/* Category View */}
      {mode === 'categories' && (
        <div className="space-y-2">
          {creatingCat && (
            <form
              onSubmit={handleCreateCategory}
              className="space-y-2 rounded-[10px] border p-3"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border-strong)',
              }}
            >
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="新分类名称（如：前端动效）"
                  className="h-[34px] min-w-0 flex-1 rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
                <button
                  type="submit"
                  className="h-[34px] rounded-[6px] px-3 text-[12px] font-semibold"
                  style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingCat(false)}
                  className="h-[34px] rounded-[6px] border px-2 text-[12px]"
                  style={{ borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }}
                >
                  取消
                </button>
              </div>
              <div className="flex items-center gap-2">
                {CATEGORY_COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`颜色 ${swatch}`}
                    onClick={() => setNewCatColor(swatch)}
                    className="h-5 w-5 rounded-[5px] border"
                    style={{
                      backgroundColor: swatch,
                      borderColor: newCatColor === swatch ? 'var(--bento-text)' : 'transparent',
                    }}
                  />
                ))}
              </div>
            </form>
          )}

          {layout === 'grid' ? (
            <div className="grid grid-cols-2 gap-2">
              {sortedCategories.map((cat) => {
                const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
                return (
                  <div
                    key={cat.id}
                    className="flex min-h-[86px] flex-col justify-between rounded-[10px] border p-2.5"
                    style={{
                      backgroundColor: 'var(--bento-surface)',
                      borderColor: 'var(--bento-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedAppId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedCategoryId(cat.id);
                      }}
                      className="w-full text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-3.5 w-[3px] shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="truncate text-[13px] font-semibold">{cat.name}</span>
                      </div>
                      <div
                        className="bento-mono tabular-nums mt-1.5 text-[11px]"
                        style={{ color: 'var(--bento-text-muted)' }}
                      >
                        {stat.count} 篇 · {formatBytes(stat.bytes)}
                      </div>
                    </button>
                    <div className="mt-2 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        {stat.appIds.slice(0, 3).map((aid) => (
                          <AiBadge key={aid} appId={aid} size="xs" />
                        ))}
                      </div>
                      {!cat.isSystem && (
                        <button
                          type="button"
                          aria-label={`删除分类 ${cat.name}`}
                          onClick={() => void actions.deleteCategory(cat.id)}
                          className="rounded-[5px] p-1 opacity-60 hover:opacity-100"
                          style={{ color: 'var(--bento-danger)' }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="overflow-hidden rounded-[10px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              {sortedCategories.map((cat, idx) => {
                const stat = catStats.get(cat.id) ?? { count: 0, bytes: 0, latestAt: 0, appIds: [] };
                return (
                  <div
                    key={cat.id}
                    className={`flex items-center gap-2 px-3 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedAppId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedCategoryId(cat.id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span
                        className="h-4 w-[3px] shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate text-[13px] font-semibold">{cat.name}</span>
                      <span
                        className="bento-mono tabular-nums shrink-0 text-[11px]"
                        style={{ color: 'var(--bento-text-muted)' }}
                      >
                        {stat.count} 篇 · {formatBytes(stat.bytes)}
                      </span>
                    </button>
                    {!cat.isSystem && (
                      <button
                        type="button"
                        aria-label={`删除分类 ${cat.name}`}
                        onClick={() => void actions.deleteCategory(cat.id)}
                        className="rounded-[5px] p-1 opacity-60"
                        style={{ color: 'var(--bento-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--bento-text-subtle)' }} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* AI Channels View */}
      {mode === 'channels' && (
        <div className="space-y-3">
          {activeChannels.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11.5px] font-semibold" style={{ color: 'var(--bento-live)' }}>
                  ● 已开启置顶 ({activeChannels.length})
                </span>
                <button
                  type="button"
                  onClick={() => void handleDisableAllL3()}
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--bento-text-muted)' }}
                >
                  一键全关
                </button>
              </div>
              <div
                className="overflow-hidden rounded-[10px] border"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'color-mix(in srgb, var(--bento-live) 40%, var(--bento-border))',
                }}
              >
                {activeChannels.map((entry, idx) => (
                  <div
                    key={entry.app.id}
                    className={`px-3 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          actions.setSelectedCategoryId(null);
                          actions.setOnlyStarred(false);
                          actions.setSelectedAppId(entry.app.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <AiBadge appId={entry.app.id} size="md" live />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold">
                              {entry.app.name}
                            </span>
                            <span
                              className="bento-mono tabular-nums text-[10.5px]"
                              style={{ color: 'var(--bento-text-subtle)' }}
                            >
                              {entry.hits}次 · {entry.docCount}篇
                            </span>
                          </div>
                          <div
                            className="truncate text-[11px]"
                            style={{ color: 'var(--bento-text-muted)' }}
                          >
                            ↳ 置顶 → {findCategoryName(state.categories, entry.activeL3!.categoryId)}
                            {entry.ruleCount > 0 ? ` · 另 ${entry.ruleCount} 条规则` : ''}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={true}
                        onClick={() => void handleToggleChannel(entry.app.id)}
                        className="bento-mono h-[26px] shrink-0 rounded-[6px] border px-2 text-[10.5px] font-bold"
                        style={{
                          backgroundColor: 'var(--bento-live-soft)',
                          borderColor: 'color-mix(in srgb, var(--bento-live) 45%, transparent)',
                          color: 'var(--bento-live)',
                        }}
                      >
                        ● ON
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="px-0.5 text-[11.5px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
              ○ 其他来源 ({inactiveChannels.length})
            </div>
            <div
              className="overflow-hidden rounded-[10px] border"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
              }}
            >
              {inactiveChannels.map((entry, idx) => {
                const expanded = expandChannelAppId === entry.app.id;
                return (
                  <div
                    key={entry.app.id}
                    className={`${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <div className="flex items-center gap-2 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          actions.setSelectedCategoryId(null);
                          actions.setOnlyStarred(false);
                          actions.setSelectedAppId(entry.app.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <AiBadge appId={entry.app.id} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold">
                              {entry.app.name}
                            </span>
                            <span
                              className="bento-mono tabular-nums text-[10.5px]"
                              style={{ color: 'var(--bento-text-subtle)' }}
                            >
                              {entry.docCount}篇
                              {entry.hits > 0 ? ` · ${entry.hits}命中` : ''}
                            </span>
                          </div>
                          <div
                            className="truncate text-[11px]"
                            style={{ color: 'var(--bento-text-muted)' }}
                          >
                            {entry.isRelay
                              ? '中转来源（仅 L1/L2 生效，不抢占 L3）'
                              : entry.ruleCount > 0
                                ? `${entry.ruleCount} 条 L1/L2 规则生效中`
                                : '未置顶绑定'}
                          </div>
                        </div>
                      </button>

                      {!entry.isRelay && entry.app.kind !== 'manual' && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={false}
                          onClick={() => void handleToggleChannel(entry.app.id)}
                          className="bento-mono h-[26px] shrink-0 rounded-[6px] border px-2 text-[10.5px] font-bold"
                          style={{
                            backgroundColor: 'var(--bento-surface-2)',
                            borderColor: 'var(--bento-border)',
                            color: 'var(--bento-text-subtle)',
                          }}
                        >
                          OFF
                        </button>
                      )}
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--bento-text-subtle)' }}
                      />
                    </div>

                    {expanded && (
                      <div
                        className="border-t px-3 pb-3 pt-2"
                        style={{
                          backgroundColor: 'var(--bento-surface-2)',
                          borderColor: 'var(--bento-border)',
                        }}
                      >
                        <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
                          为 {entry.app.name} 选择置顶目标分类：
                        </div>
                        <CategoryPicker
                          compact
                          categories={state.categories}
                          selectedId=""
                          onSelect={async (catId) => {
                            await actions.setActiveSessionBinding(
                              entry.app.id,
                              catId,
                              `${entry.app.name} 置顶会话`
                            );
                            setExpandChannelAppId(null);
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
