import React, { useMemo, useState } from 'react';
import { ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AppController, Category } from '../../core/types';
import { ZEN_CATEGORY_SWATCHES, ZEN_ICON_KEYS, renderCategoryIcon } from './helpers';

interface PaperCategoriesViewProps {
  controller: AppController;
  onOpenCategoryInLibrary: (categoryId: string) => void;
}

export const PaperCategoriesView: React.FC<PaperCategoriesViewProps> = ({
  controller,
  onOpenCategoryInLibrary,
}) => {
  const { state, actions } = controller;
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [colorDraft, setColorDraft] = useState<string>(ZEN_CATEGORY_SWATCHES[0]);
  const [iconDraft, setIconDraft] = useState<string>('folder');
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const docCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of state.documents) m.set(d.categoryId, (m.get(d.categoryId) ?? 0) + 1);
    return m;
  }, [state.documents]);

  const bindCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of state.bindings) m.set(b.categoryId, (m.get(b.categoryId) ?? 0) + 1);
    return m;
  }, [state.bindings]);

  const inboxCategory = useMemo(
    () => state.categories.find((c) => c.id === INBOX_CATEGORY_ID || c.isSystem) ?? null,
    [state.categories]
  );

  const customCategories = useMemo(
    () =>
      state.categories
        .filter((c) => c.id !== INBOX_CATEGORY_ID && !c.isSystem)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const openCreate = () => {
    setEditorMode('create');
    setEditingCat(null);
    setNameDraft('');
    setColorDraft(ZEN_CATEGORY_SWATCHES[customCategories.length % ZEN_CATEGORY_SWATCHES.length]);
    setIconDraft('folder');
  };

  const openEdit = (cat: Category) => {
    setEditorMode('edit');
    setEditingCat(cat);
    setNameDraft(cat.name);
    setColorDraft(cat.color);
    setIconDraft(cat.icon || 'folder');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameDraft.trim()) return;
    if (editorMode === 'create') {
      await actions.createCategory(nameDraft.trim(), colorDraft, iconDraft);
    } else if (editorMode === 'edit' && editingCat) {
      await actions.updateCategory(editingCat.id, {
        name: nameDraft.trim(),
        color: colorDraft,
        icon: iconDraft,
      });
    }
    setEditorMode(null);
    setEditingCat(null);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header
        className="sticky top-0 z-20 flex items-center justify-between border-b px-4 pb-3 pt-3"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: 'calc(12px + var(--hv-safe-top))',
        }}
      >
        <div className="flex items-baseline gap-2.5">
          <h1 className="zp-serif text-[22px] font-semibold tracking-wide">分类管理</h1>
          <span className="text-[12px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
            {customCategories.length} 类
          </span>
        </div>
        <button
          type="button"
          aria-label="新建分类"
          onClick={openCreate}
          className="zp-tap -mr-2 flex items-center justify-center rounded-full"
          style={{ color: 'var(--zp-ink-primary)' }}
        >
          <Plus className="h-5 w-5" />
        </button>
      </header>

      <div
        className="flex-1 space-y-5 px-4 pt-4"
        style={{ paddingBottom: 'calc(92px + var(--hv-safe-bottom))' }}
      >
        {/* Default Inbox bucket */}
        {inboxCategory && (
          <section>
            <h2 className="mb-2 px-0.5 text-[11.5px] font-medium tracking-[0.04em]" style={{ color: 'var(--zp-ink-tertiary)' }}>
              默认收件箱（未命中绑定时先落盘于此）
            </h2>
            <button
              type="button"
              onClick={() => onOpenCategoryInLibrary(inboxCategory.id)}
              className="flex min-h-[58px] w-full items-center gap-3 rounded-[12px] border px-3.5 py-3 text-left transition-colors"
              style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
                style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
              >
                {renderCategoryIcon(inboxCategory.icon || 'inbox', 'h-4 w-4', 'var(--zp-ink-secondary)')}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[14.5px] font-semibold">
                  <span className="truncate">{inboxCategory.name}</span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: 'var(--zp-surface-subtle)', color: 'var(--zp-ink-tertiary)' }}
                  >
                    默认
                  </span>
                </div>
                <div className="mt-0.5 text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
                  {docCounts.get(inboxCategory.id) ?? 0} 篇文档 · 兜底永久保存
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
            </button>
          </section>
        )}

        {/* Custom Categories */}
        <section>
          <h2 className="mb-2 px-0.5 text-[11.5px] font-medium tracking-[0.04em]" style={{ color: 'var(--zp-ink-tertiary)' }}>
            自定义分类
          </h2>

          <div className="space-y-2">
            {customCategories.map((cat) => {
              const docs = docCounts.get(cat.id) ?? 0;
              const binds = bindCounts.get(cat.id) ?? 0;
              return (
                <div
                  key={cat.id}
                  className="flex min-h-[60px] items-center gap-2 rounded-[12px] border px-3 py-2.5"
                  style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenCategoryInLibrary(cat.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
                      style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
                    >
                      {renderCategoryIcon(cat.icon, 'h-4 w-4', cat.color)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                        {cat.name}
                      </div>
                      <div className="mt-0.5 text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
                        {docs} 篇文档 · {binds} 条绑定
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-label={`编辑 ${cat.name}`}
                    onClick={() => openEdit(cat)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                    style={{ color: 'var(--zp-ink-secondary)' }}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${cat.name}`}
                    onClick={() => setDeleteTarget(cat)}
                    className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                    style={{ color: 'var(--zp-ink-tertiary)' }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={openCreate}
              className="flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-[12px] border border-dashed text-[13.5px] font-medium"
              style={{
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-secondary)',
                backgroundColor: 'transparent',
              }}
            >
              <Plus className="h-4 w-4" />
              新建分类
            </button>
          </div>
        </section>
      </div>

      {/* Create / Edit Category Sheet */}
      {editorMode && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setEditorMode(null)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-3.5 rounded-t-[20px] border-t px-4 pt-3 zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border-strong)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">
                {editorMode === 'create' ? '新建分类' : '编辑分类'}
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setEditorMode(null)}
                className="zp-tap -mr-2 flex items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              autoFocus
              required
              maxLength={24}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="分类名称（如：投资理财、行业研报）"
              className="min-h-[44px] w-full rounded-[10px] border px-3 text-sm outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />

            <div>
              <div className="mb-2 text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                印章色标
              </div>
              <div className="flex flex-wrap gap-2.5">
                {ZEN_CATEGORY_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`选择颜色 ${swatch}`}
                    onClick={() => setColorDraft(swatch)}
                    className="h-8 w-8 rounded-full transition-transform"
                    style={{
                      backgroundColor: swatch,
                      outline: colorDraft === swatch ? '2px solid var(--zp-ink-primary)' : 'none',
                      outlineOffset: '2px',
                      transform: colorDraft === swatch ? 'scale(1.06)' : undefined,
                    }}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                线性图标
              </div>
              <div className="grid grid-cols-6 gap-2">
                {ZEN_ICON_KEYS.map((key) => {
                  const active = iconDraft === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-label={`选择图标 ${key}`}
                      onClick={() => setIconDraft(key)}
                      className="flex h-10 items-center justify-center rounded-[10px] border"
                      style={{
                        backgroundColor: active ? 'var(--zp-accent-soft)' : 'var(--zp-surface)',
                        borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                      }}
                    >
                      {renderCategoryIcon(key, 'h-4 w-4', active ? colorDraft : 'var(--zp-ink-secondary)')}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              className="min-h-[46px] w-full rounded-[10px] text-[14px] font-semibold"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {editorMode === 'create' ? '创建分类' : '保存修改'}
            </button>
          </form>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-xs rounded-[14px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold">删除分类「{deleteTarget.name}」？</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              该分类下的 {docCounts.get(deleteTarget.id) ?? 0} 篇文档将自动移入「未分类」，关联的{' '}
              {bindCounts.get(deleteTarget.id) ?? 0} 条绑定规则将安全暂停。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-3 text-xs font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteTarget.id;
                  setDeleteTarget(null);
                  await actions.deleteCategory(id);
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
