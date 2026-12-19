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
import { AiBadge, SwitchPill } from './components/AiBadge';
import { CategoryPicker } from './components/CategoryPicker';
import {
  CATEGORY_COLOR_SWATCHES,
  findCategoryName,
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
      const activeL3 = activeL3Map.get(app.id) ?? null;
      return {
        app,
        docCount: appDocs.length,
        ruleCount: appBindings.filter((b) => b.level !== 'L3' && b.enabled).length,
        activeL3,
        isRelay: isRelayKind(app.kind),
      };
    });
    return list.filter((e) =>
      q ? e.app.name.toLowerCase().includes(q) : true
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

  const handleDisableAll = async () => {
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

  // Filtered Document List
  if (hasDocFilter) {
    const activeLabel = state.selectedCategoryId
      ? findCategoryName(state.categories, state.selectedCategoryId)
      : state.selectedAppId
        ? getAppDescriptor(state.selectedAppId).name
        : '星标';
    const docs = state.filteredDocuments;
    const isInboxView = state.selectedCategoryId === INBOX_CATEGORY_ID;

    return (
      <div className="space-y-3 px-3.5 pb-5 pt-3">
        <div
          className="flex items-center gap-2 rounded-[10px] border px-2.5 py-2"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          <button
            type="button"
            aria-label="返回"
            onClick={() => {
              actions.setSelectedCategoryId(null);
              actions.setSelectedAppId(null);
              actions.setOnlyStarred(false);
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]"
            style={{ color: 'var(--bento-text-muted)' }}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {state.selectedAppId && <AiBadge appId={state.selectedAppId} size="sm" />}
            <span className="truncate text-[13.5px] font-semibold">{activeLabel}</span>
            <span
              className="tabular-nums text-[12px]"
              style={{ color: 'var(--bento-text-subtle)' }}
            >
              {docs.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => actions.setOnlyStarred(!state.onlyStarred)}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium"
            style={
              state.onlyStarred
                ? {
                    borderColor: 'var(--bento-accent)',
                    backgroundColor: 'var(--bento-accent-soft)',
                    color: 'var(--bento-text)',
                  }
                : { borderColor: 'var(--bento-border)', color: 'var(--bento-text-muted)' }
            }
          >
            <Star className={`h-3 w-3 ${state.onlyStarred ? 'fill-current' : ''}`} />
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
            <div className="px-4 py-10 text-center text-[13px]" style={{ color: 'var(--bento-text-muted)' }}>
              暂无内容
            </div>
          ) : (
            docs.map((doc, idx) => (
              <div
                key={doc.id}
                className={`bento-row-cv flex items-center gap-2 px-3.5 py-2.5 ${
                  idx > 0 ? 'border-t' : ''
                }`}
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <button
                  type="button"
                  onClick={() => void actions.openDocument(doc.id)}
                  className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                >
                  <div className="truncate text-[13.5px] font-medium">{doc.title}</div>
                  <div
                    className="flex items-center gap-1.5 text-[11.5px]"
                    style={{ color: 'var(--bento-text-muted)' }}
                  >
                    <AiBadge appId={doc.sourceAppId} size="xs" />
                    <span className="truncate">
                      {getAppDescriptor(doc.sourceAppId).name} ·{' '}
                      {findCategoryName(state.categories, doc.categoryId)} ·{' '}
                      {formatRelativeTime(doc.updatedAt)}
                    </span>
                  </div>
                </button>

                {isInboxView && (
                  <select
                    aria-label={`归类 ${doc.title}`}
                    value={doc.categoryId}
                    onChange={(e) => void actions.reassignDocumentCategory(doc.id, e.target.value)}
                    className="max-w-[96px] shrink-0 rounded-[6px] border px-1.5 py-1 text-[11.5px] outline-none"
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
    <div className="space-y-3 px-3.5 pb-5 pt-3">
      {/* Segmented Dual View Switch */}
      <div
        className="grid grid-cols-2 gap-1 rounded-[9px] border p-1"
        style={{
          backgroundColor: 'var(--bento-surface-2)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <button
          type="button"
          onClick={() => onModeChange('categories')}
          className="h-[30px] rounded-[6px] text-[12.5px] font-medium transition-colors"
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
          分类
        </button>
        <button
          type="button"
          onClick={() => onModeChange('channels')}
          className="h-[30px] rounded-[6px] text-[12.5px] font-medium transition-colors"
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
          来源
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
            placeholder={mode === 'categories' ? '筛选分类...' : '筛选来源应用...'}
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
              aria-label="切换布局"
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
              className="flex h-[36px] shrink-0 items-center gap-1 rounded-[8px] px-2.5 text-[12px] font-medium"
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
              className="space-y-2.5 rounded-[10px] border p-3"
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
                  placeholder="新分类名称"
                  className="h-[34px] min-w-0 flex-1 rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
                <button
                  type="submit"
                  className="h-[34px] rounded-[6px] px-3 text-[12px] font-medium"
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
                    className="h-4 w-4 rounded-full border"
                    style={{
                      backgroundColor: swatch,
                      borderColor: newCatColor === swatch ? 'var(--bento-text)' : 'transparent',
                      boxShadow: newCatColor === swatch ? '0 0 0 1.5px var(--bento-surface) inset' : 'none',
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
                    className="flex min-h-[72px] flex-col justify-between rounded-[10px] border p-3"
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
                      className="flex w-full items-center justify-between gap-2 text-left"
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
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[11px]" style={{ color: 'var(--bento-text-subtle)' }}>
                        {stat.count === 0 ? '暂无' : `${stat.count} 个文件`}
                      </span>
                      {!cat.isSystem && (
                        <button
                          type="button"
                          aria-label={`删除分类 ${cat.name}`}
                          onClick={() => void actions.deleteCategory(cat.id)}
                          className="rounded-[5px] p-1 opacity-55 hover:opacity-100"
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
                    className={`flex items-center gap-2 px-3.5 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedAppId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedCategoryId(cat.id);
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-[6px] w-[6px] shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="truncate text-[13.5px] font-medium">{cat.name}</span>
                      </div>
                      <span
                        className="tabular-nums shrink-0 text-[12px]"
                        style={{ color: 'var(--bento-text-subtle)' }}
                      >
                        {stat.count}
                      </span>
                    </button>
                    {!cat.isSystem && (
                      <button
                        type="button"
                        aria-label={`删除分类 ${cat.name}`}
                        onClick={() => void actions.deleteCategory(cat.id)}
                        className="rounded-[5px] p-1 opacity-55"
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

      {/* Source Channels View */}
      {mode === 'channels' && (
        <div className="space-y-3.5">
          {activeChannels.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
                  已开启自动归类
                </span>
                <button
                  type="button"
                  onClick={() => void handleDisableAll()}
                  className="text-[11.5px]"
                  style={{ color: 'var(--bento-text-muted)' }}
                >
                  全部关闭
                </button>
              </div>
              <div
                className="overflow-hidden rounded-[10px] border"
                style={{
                  backgroundColor: 'var(--bento-surface)',
                  borderColor: 'var(--bento-border)',
                }}
              >
                {activeChannels.map((entry, idx) => (
                  <div
                    key={entry.app.id}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                    style={{ borderColor: 'var(--bento-border)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        actions.setSelectedCategoryId(null);
                        actions.setOnlyStarred(false);
                        actions.setSelectedAppId(entry.app.id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <AiBadge appId={entry.app.id} size="md" live />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">{entry.app.name}</div>
                        <div
                          className="truncate text-[11.5px]"
                          style={{ color: 'var(--bento-text-muted)' }}
                        >
                          自动存入「{findCategoryName(state.categories, entry.activeL3!.categoryId)}」
                        </div>
                      </div>
                    </button>
                    <SwitchPill
                      checked={true}
                      onChange={() => void handleToggleChannel(entry.app.id)}
                      label={`${entry.app.name} 自动归类开关`}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="px-0.5 text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
              其他应用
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
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          actions.setSelectedCategoryId(null);
                          actions.setOnlyStarred(false);
                          actions.setSelectedAppId(entry.app.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <AiBadge appId={entry.app.id} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-medium">
                              {entry.app.name}
                            </span>
                            {entry.docCount > 0 && (
                              <span
                                className="tabular-nums text-[11.5px]"
                                style={{ color: 'var(--bento-text-subtle)' }}
                              >
                                {entry.docCount}
                              </span>
                            )}
                          </div>
                          <div
                            className="truncate text-[11.5px]"
                            style={{ color: 'var(--bento-text-muted)' }}
                          >
                            {entry.isRelay
                              ? '转发来的文件不会触发默认分类'
                              : entry.ruleCount > 0
                                ? `已设 ${entry.ruleCount} 条对话规则`
                                : '未开启自动归类'}
                          </div>
                        </div>
                      </button>

                      {!entry.isRelay && entry.app.kind !== 'manual' ? (
                        <SwitchPill
                          checked={false}
                          onChange={() => void handleToggleChannel(entry.app.id)}
                          label={`${entry.app.name} 自动归类开关`}
                        />
                      ) : (
                        <ChevronRight
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--bento-text-subtle)' }}
                        />
                      )}
                    </div>

                    {expanded && (
                      <div
                        className="border-t px-3.5 pb-3 pt-2.5"
                        style={{
                          backgroundColor: 'var(--bento-surface-2)',
                          borderColor: 'var(--bento-border)',
                        }}
                      >
                        <div className="mb-2 text-[11.5px]" style={{ color: 'var(--bento-text-muted)' }}>
                          选择 {entry.app.name} 的默认分类
                        </div>
                        <CategoryPicker
                          compact
                          categories={state.categories}
                          selectedId=""
                          onSelect={async (catId) => {
                            await actions.setActiveSessionBinding(
                              entry.app.id,
                              catId,
                              `${entry.app.name} 默认分类`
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
