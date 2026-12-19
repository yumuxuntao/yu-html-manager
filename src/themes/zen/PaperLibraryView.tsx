import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Database,
  Download,
  FileUp,
  FolderInput,
  Moon,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Search,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { INBOX_CATEGORY_ID, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AppController, HtmlDocument } from '../../core/types';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { formatBytes, formatShortTime, groupDocumentsByTime } from './helpers';

export type ZenSortMode = 'updated' | 'opened' | 'title';

interface PaperLibraryViewProps {
  controller: AppController;
  sortMode: ZenSortMode;
  onChangeSort: (mode: ZenSortMode) => void;
}

const SORT_LABELS: Record<ZenSortMode, string> = {
  updated: '更新',
  opened: '常看',
  title: '标题',
};

const SORT_ORDER: ZenSortMode[] = ['updated', 'opened', 'title'];

export const PaperLibraryView: React.FC<PaperLibraryViewProps> = ({
  controller,
  sortMode,
  onChangeSort,
}) => {
  const { state, actions } = controller;
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [swipedDocId, setSwipedDocId] = useState<string | null>(null);
  const [actionDoc, setActionDoc] = useState<HtmlDocument | null>(null);
  const [moveDoc, setMoveDoc] = useState<HtmlDocument | null>(null);
  const [renameDoc, setRenameDoc] = useState<HtmlDocument | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteDoc, setDeleteDoc] = useState<HtmlDocument | null>(null);

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const categoryMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of state.documents) {
      map.set(d.categoryId, (map.get(d.categoryId) ?? 0) + 1);
    }
    return map;
  }, [state.documents]);

  const sortedCategories = useMemo(
    () =>
      [...state.categories].sort((a, b) => {
        if (a.id === INBOX_CATEGORY_ID) return 1;
        if (b.id === INBOX_CATEGORY_ID) return -1;
        return a.sortOrder - b.sortOrder;
      }),
    [state.categories]
  );

  const presentApps = useMemo(() => {
    const seen = new Set<string>();
    for (const d of state.documents) {
      if (d.sourceAppId && d.sourceAppId !== 'unknown') seen.add(d.sourceAppId);
    }
    return Array.from(seen).map((id) => getAppDescriptor(id));
  }, [state.documents]);

  const sortedDocs = useMemo(() => {
    const list = [...state.filteredDocuments];
    if (sortMode === 'title') {
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    }
    const field = sortMode === 'opened' ? 'lastOpenedAt' : 'updatedAt';
    return list.sort((a, b) => (b[field] || b.createdAt) - (a[field] || a.createdAt));
  }, [state.filteredDocuments, sortMode]);

  const groups = useMemo(() => {
    if (sortMode === 'title') {
      return sortedDocs.length ? [{ label: `按标题排序 · ${sortedDocs.length}`, items: sortedDocs }] : [];
    }
    return groupDocumentsByTime(sortedDocs, sortMode === 'opened' ? 'lastOpenedAt' : 'updatedAt');
  }, [sortedDocs, sortMode]);

  const starredCount = useMemo(() => state.documents.filter((d) => d.starred).length, [state.documents]);
  const hasFilters = Boolean(
    state.searchQuery.trim() || state.selectedCategoryId || state.selectedAppId || state.onlyStarred
  );

  const cycleSort = () => {
    const idx = SORT_ORDER.indexOf(sortMode);
    onChangeSort(SORT_ORDER[(idx + 1) % SORT_ORDER.length]);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col">
      {/* Header */}
      <header
        className="sticky top-0 z-20 border-b"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: 'var(--hv-safe-top)',
        }}
      >
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="zp-serif text-[23px] font-semibold tracking-wide" style={{ color: 'var(--zp-ink-primary)' }}>
              素笺
            </h1>
            <span className="text-[12px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
              {state.documents.length} 篇
            </span>
          </div>

          <div className="flex items-center">
            <button
              type="button"
              onClick={cycleSort}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-2 text-[12px] font-medium"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              {SORT_LABELS[sortMode]}
            </button>
            <button
              type="button"
              aria-label="接收或导入 HTML"
              onClick={() => actions.setSimulatorOpen(true)}
              className="zp-tap flex items-center justify-center rounded-full"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              <Plus className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="更多菜单"
              onClick={() => setMoreOpen((v) => !v)}
              className="zp-tap -mr-2 flex items-center justify-center rounded-full"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Hidden local file quick input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".html,.htm,.xhtml,.mhtml,.mht,text/html"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void actions.importLocalFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {/* Dropdown menu */}
        {moreOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMoreOpen(false)} />
            <div
              className="fixed right-3 z-40 w-52 overflow-hidden rounded-[12px] border py-1 zp-float zp-anim-fade"
              style={{
                top: 'calc(52px + var(--hv-safe-top))',
                backgroundColor: 'var(--zp-surface-elevated)',
                borderColor: 'var(--zp-border-strong)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  void actions.setColorMode(state.settings.colorMode === 'light' ? 'dark' : 'light');
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
              >
                {state.settings.colorMode === 'light' ? (
                  <Moon className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                ) : (
                  <Sun className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                )}
                {state.settings.colorMode === 'light' ? '切换玄墨暗色' : '切换宣纸亮色'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  fileInputRef.current?.click();
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
              >
                <FileUp className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                导入本地 HTML 文件
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  actions.setBackupModalOpen(true);
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
              >
                <Database className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                JSON 备份与恢复
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  actions.setGuideModalOpen(true);
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 px-3.5 text-left text-[13px]"
              >
                <Palette className="h-4 w-4" style={{ color: 'var(--zp-accent)' }} />
                主题切换 · 安全与接入
              </button>
            </div>
          </>
        )}

        {/* Horizontal single-row category chips */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-4 pb-2.5 pt-0.5">
          <button
            type="button"
            onClick={() => {
              actions.setSelectedCategoryId(null);
              actions.setOnlyStarred(false);
            }}
            className="shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium tabular-nums transition-colors"
            style={
              !state.selectedCategoryId && !state.onlyStarred
                ? {
                    backgroundColor: 'var(--zp-accent-soft)',
                    borderColor: 'var(--zp-accent)',
                    color: 'var(--zp-accent)',
                  }
                : {
                    backgroundColor: 'var(--zp-surface-subtle)',
                    borderColor: 'transparent',
                    color: 'var(--zp-ink-secondary)',
                  }
            }
          >
            全部 {state.documents.length}
          </button>

          {starredCount > 0 && (
            <button
              type="button"
              onClick={() => {
                actions.setSelectedCategoryId(null);
                actions.setOnlyStarred(!state.onlyStarred);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-medium tabular-nums transition-colors"
              style={
                state.onlyStarred
                  ? {
                      backgroundColor: 'var(--zp-seal-soft)',
                      borderColor: 'var(--zp-seal)',
                      color: 'var(--zp-seal)',
                    }
                  : {
                      backgroundColor: 'var(--zp-surface-subtle)',
                      borderColor: 'transparent',
                      color: 'var(--zp-ink-secondary)',
                    }
              }
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--zp-seal)' }} />
              置顶 {starredCount}
            </button>
          )}

          {sortedCategories.map((cat) => {
            const count = categoryCounts.get(cat.id) ?? 0;
            const active = state.selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  actions.setOnlyStarred(false);
                  actions.setSelectedCategoryId(active ? null : cat.id);
                }}
                className="shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium tabular-nums transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--zp-accent-soft)',
                        borderColor: 'var(--zp-accent)',
                        color: 'var(--zp-accent)',
                      }
                    : {
                        backgroundColor: 'var(--zp-surface-subtle)',
                        borderColor: 'transparent',
                        color: 'var(--zp-ink-secondary)',
                      }
                }
              >
                {cat.name}
                {count > 0 && <span className="ml-1 opacity-75">{count}</span>}
              </button>
            );
          })}
        </div>

        {/* Active source filter pill when filtered by app */}
        {state.selectedAppId && (
          <div className="flex items-center gap-2 px-4 pb-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: getAppDescriptor(state.selectedAppId).brandColor }}
              />
              仅看来源：{getAppDescriptor(state.selectedAppId).name}
              <button
                type="button"
                aria-label="清除来源筛选"
                onClick={() => actions.setSelectedAppId(null)}
                className="ml-0.5 opacity-70"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          </div>
        )}
      </header>

      {/* Main document card stream */}
      <div
        className="flex-1 px-4 pt-3"
        style={{ paddingBottom: 'calc(132px + var(--hv-safe-bottom))' }}
        onClick={() => {
          if (swipedDocId) setSwipedDocId(null);
        }}
      >
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <p className="zp-serif text-[19px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
              {hasFilters ? '未寻得匹配笺页' : '文库尚空'}
            </p>
            <p className="mt-2 max-w-[260px] text-[13px] leading-relaxed" style={{ color: 'var(--zp-ink-tertiary)' }}>
              {hasFilters
                ? '可尝试更换关键词，或清除当前分类/来源筛选。'
                : '从 AI 应用、微信或浏览器点「用其他应用打开 HTML」即可永久落盘至此。'}
            </p>
            <div className="mt-5 flex items-center gap-2.5">
              {hasFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    actions.setSearchQuery('');
                    actions.setSelectedCategoryId(null);
                    actions.setSelectedAppId(null);
                    actions.setOnlyStarred(false);
                  }}
                  className="min-h-[42px] rounded-[10px] border px-4 text-[13px] font-medium"
                  style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
                >
                  清除筛选
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => actions.setSimulatorOpen(true)}
                  className="min-h-[42px] rounded-[10px] px-4 text-[13px] font-semibold"
                  style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
                >
                  模拟接收 / 导入 HTML
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {groups.map((group) => (
              <section key={group.label}>
                <h2
                  className="mb-2 px-0.5 text-[11.5px] font-medium tracking-[0.04em]"
                  style={{ color: 'var(--zp-ink-tertiary)' }}
                >
                  {group.label}
                </h2>
                <div className="space-y-2.5">
                  {group.items.map((doc) => {
                    const app = getAppDescriptor(doc.sourceAppId);
                    const relay = doc.relayAppId ? getAppDescriptor(doc.relayAppId) : null;
                    const cat = categoryMap.get(doc.categoryId);
                    const swiped = swipedDocId === doc.id;

                    return (
                      <div key={doc.id} className="relative overflow-hidden rounded-[12px]">
                        {/* Swipe-left micro actions */}
                        <div className="absolute inset-y-0 right-0 flex">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSwipedDocId(null);
                              setMoveDoc(doc);
                            }}
                            className="flex w-[64px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-white"
                            style={{ backgroundColor: 'var(--zp-accent)' }}
                          >
                            <FolderInput className="h-4 w-4" />
                            换类
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSwipedDocId(null);
                              setDeleteDoc(doc);
                            }}
                            className="flex w-[64px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-white"
                            style={{ backgroundColor: 'var(--zp-seal)' }}
                          >
                            <Trash2 className="h-4 w-4" />
                            删除
                          </button>
                        </div>

                        {/* Pure-text calm paper card */}
                        <article
                          role="button"
                          tabIndex={0}
                          className="zp-card relative rounded-[12px] border px-3.5 py-3 text-left"
                          style={{
                            backgroundColor: 'var(--zp-surface)',
                            borderColor: 'var(--zp-border)',
                            transform: swiped ? 'translateX(-128px)' : 'translateX(0)',
                            transition: 'transform 180ms var(--zp-ease)',
                          }}
                          onTouchStart={(e) => {
                            touchStartXRef.current = e.touches[0].clientX;
                            touchStartYRef.current = e.touches[0].clientY;
                          }}
                          onTouchEnd={(e) => {
                            if (touchStartXRef.current === null || touchStartYRef.current === null) return;
                            const dx = e.changedTouches[0].clientX - touchStartXRef.current;
                            const dy = Math.abs(e.changedTouches[0].clientY - touchStartYRef.current);
                            if (dy < 28) {
                              if (dx < -48) setSwipedDocId(doc.id);
                              else if (dx > 36 && swiped) setSwipedDocId(null);
                            }
                            touchStartXRef.current = null;
                            touchStartYRef.current = null;
                          }}
                          onClick={() => {
                            if (swiped) {
                              setSwipedDocId(null);
                              return;
                            }
                            void actions.openDocument(doc.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void actions.openDocument(doc.id);
                            }
                          }}
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <h3
                              className="line-clamp-2 flex-1 text-[15px] font-semibold leading-[21px]"
                              style={{ color: 'var(--zp-ink-primary)' }}
                            >
                              {doc.title}
                            </h3>
                            <span
                              className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                backgroundColor: 'var(--zp-surface-subtle)',
                                borderColor: 'var(--zp-border)',
                                color: 'var(--zp-ink-secondary)',
                              }}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: app.brandColor }}
                              />
                              {app.name}
                            </span>
                          </div>

                          <p
                            className="mt-1 line-clamp-1 text-[12.5px] leading-[18px]"
                            style={{ color: 'var(--zp-ink-secondary)' }}
                          >
                            {doc.excerpt || doc.fileName}
                          </p>

                          <div className="mt-2 flex items-center justify-between gap-2">
                            <div
                              className="flex min-w-0 items-center gap-1.5 truncate text-[11.5px] tabular-nums"
                              style={{ color: 'var(--zp-ink-tertiary)' }}
                            >
                              <span>{cat?.name ?? '未分类'}</span>
                              <span>·</span>
                              <span>{formatShortTime(doc.updatedAt)}</span>
                              <span>·</span>
                              <span>{formatBytes(doc.sizeBytes)}</span>
                              {doc.version > 1 && (
                                <span
                                  className="rounded px-1 font-mono text-[10px] font-semibold"
                                  style={{ backgroundColor: 'var(--zp-accent-soft)', color: 'var(--zp-accent)' }}
                                >
                                  v{doc.version}
                                </span>
                              )}
                              {doc.bindingLevel && (
                                <span
                                  className="rounded px-1 font-mono text-[10px]"
                                  style={{ backgroundColor: 'var(--zp-moss-soft)', color: 'var(--zp-moss)' }}
                                >
                                  {doc.bindingLevel}
                                </span>
                              )}
                              {relay && <span className="truncate">· 经{relay.name}</span>}
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {doc.starred && (
                                <span
                                  aria-label="已置顶"
                                  className="h-1.5 w-1.5 rounded-[2px]"
                                  style={{ backgroundColor: 'var(--zp-seal)' }}
                                />
                              )}
                              <button
                                type="button"
                                aria-label="文档菜单"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActionDoc(doc);
                                }}
                                className="-my-2 -mr-1.5 flex h-8 w-8 items-center justify-center rounded-full"
                                style={{ color: 'var(--zp-ink-tertiary)' }}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </article>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Thumb-zone floating search bar */}
      <div
        className="fixed inset-x-0 z-20 mx-auto max-w-lg px-4"
        style={{ bottom: 'calc(66px + var(--hv-safe-bottom))' }}
      >
        {searchFocused && presentApps.length > 0 && (
          <div className="no-scrollbar mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 zp-anim-fade">
            {presentApps.map((app) => {
              const active = state.selectedAppId === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => actions.setSelectedAppId(active ? null : app.id)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-medium zp-float"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--zp-accent-soft)',
                          borderColor: 'var(--zp-accent)',
                          color: 'var(--zp-accent)',
                        }
                      : {
                          backgroundColor: 'var(--zp-surface-elevated)',
                          borderColor: 'var(--zp-border-strong)',
                          color: 'var(--zp-ink-secondary)',
                        }
                  }
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
                  {app.name}
                </button>
              );
            })}
          </div>
        )}

        <div
          className="flex min-h-[44px] items-center gap-2 rounded-[12px] border px-3 zp-float"
          style={{
            backgroundColor: 'var(--zp-surface-elevated)',
            borderColor: searchFocused ? 'var(--zp-border-strong)' : 'var(--zp-border)',
          }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
          <input
            type="search"
            value={state.searchQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onChange={(e) => actions.setSearchQuery(e.target.value)}
            placeholder="搜索标题、正文、来源或对话…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
            style={{ color: 'var(--zp-ink-primary)' }}
          />
          {state.searchQuery && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => actions.setSearchQuery('')}
              className="flex h-7 w-7 items-center justify-center rounded-full"
              style={{ color: 'var(--zp-ink-tertiary)' }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Document action sheet */}
      {actionDoc && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setActionDoc(null)}
        >
          <div
            className="w-full max-w-lg rounded-t-[20px] border-t px-4 pt-2.5 zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(14px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-2.5 h-1 w-9 rounded-full" style={{ backgroundColor: 'var(--zp-border-strong)' }} />
            <div className="mb-2 truncate text-[14px] font-semibold">{actionDoc.title}</div>
            <div>
              {[
                {
                  icon: <Star className="h-4 w-4" style={{ color: actionDoc.starred ? 'var(--zp-seal)' : 'var(--zp-ink-secondary)' }} fill={actionDoc.starred ? 'currentColor' : 'none'} />,
                  label: actionDoc.starred ? '取消置顶' : '置顶收藏',
                  onClick: () => void actions.toggleStar(actionDoc.id),
                },
                {
                  icon: <Pencil className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '重命名',
                  onClick: () => {
                    setRenameDraft(actionDoc.title);
                    setRenameDoc(actionDoc);
                  },
                },
                {
                  icon: <FolderInput className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '更改分类',
                  onClick: () => setMoveDoc(actionDoc),
                },
                {
                  icon: <Download className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />,
                  label: '导出 HTML 文件',
                  onClick: () => void actions.exportDocumentHtml(actionDoc.id),
                },
                {
                  icon: <Trash2 className="h-4 w-4" style={{ color: 'var(--zp-seal)' }} />,
                  label: '删除文档',
                  danger: true,
                  onClick: () => setDeleteDoc(actionDoc),
                },
              ].map((item, idx) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setActionDoc(null);
                    item.onClick();
                  }}
                  className={`flex min-h-[46px] w-full items-center gap-3 text-left text-[14px] ${idx > 0 ? 'border-t' : ''}`}
                  style={{
                    color: item.danger ? 'var(--zp-seal)' : 'var(--zp-ink-primary)',
                    ...(idx > 0 ? { borderColor: 'var(--zp-border)' } : {}),
                  }}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Move category sheet */}
      <CategoryPickerSheet
        open={moveDoc !== null}
        title="更改所属分类"
        subtitle={moveDoc?.title}
        categories={state.categories}
        selectedId={moveDoc?.categoryId}
        onSelect={(catId) => {
          if (moveDoc) return actions.reassignDocumentCategory(moveDoc.id, catId);
        }}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setMoveDoc(null)}
      />

      {/* Rename modal */}
      {renameDoc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setRenameDoc(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renameDraft.trim()) return;
              await actions.renameDocument(renameDoc.id, renameDraft.trim());
              setRenameDoc(null);
            }}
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
                onClick={() => setRenameDoc(null)}
                className="min-h-[40px] px-3 text-xs font-medium"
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

      {/* Delete confirm */}
      {deleteDoc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteDoc(null)}
        >
          <div
            className="w-full max-w-xs rounded-[14px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold">确认删除？</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              「{deleteDoc.title}」将被永久移除，不会影响 AI 对话绑定规则。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteDoc(null)}
                className="min-h-[40px] px-3 text-xs font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteDoc.id;
                  setDeleteDoc(null);
                  await actions.deleteDocument(id);
                }}
                className="min-h-[40px] rounded-[10px] px-4 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--zp-seal)' }}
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
