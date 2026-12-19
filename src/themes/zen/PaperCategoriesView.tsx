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
    <div className="flex min-h-[100dvh] flex-col" style={{ backgroundColor: 'var(--zp-bg)' }}>
      <header
        className="sticky top-0 z-20 flex items-center justify-between border-b px-4"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: 'var(--hv-safe-top)',
          height: 'calc(48px + var(--hv-safe-top))',
        }}
      >
        <h1 className="text-[16px] font-semibold tracking-tight">分类</h1>
        <button
          type="button"
          aria-label="新建分类"
          onClick={openCreate}
          className="-mr-1.5 flex h-9 w-9 items-center justify-center rounded-lg"
          style={{ color: 'var(--zp-ink-primary)' }}
        >
          <Plus className="h-[19px] w-[19px]" />
        </button>
      </header>

      <div className="flex-1 px-4 pt-3" style={{ paddingBottom: 'calc(76px + var(--hv-safe-bottom))' }}>
        {inboxCategory && (
          <section className="mb-5">
            <div className="mb-1.5 px-0.5 text-[11.5px] font-medium" style={{ color: 'var(--zp-ink-secondary)' }}>
              默认位置
            </div>
            <button
              type="button"
              onClick={() => onOpenCategoryInLibrary(inboxCategory.id)}
              className="zp-ghost flex min-h-[52px] w-full items-center gap-3 rounded-[9px] border px-3.5 text-left"
              style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
            >
              {renderCategoryIcon(inboxCategory.icon || 'inbox', 'h-4 w-4 shrink-0', 'var(--zp-ink-secondary)')}
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium">{inboxCategory.name}</div>
                <div className="text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-secondary)' }}>
                  {docCounts.get(inboxCategory.id) ?? 0} 篇 · 未绑定对话的文档先存入此
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--zp-ink-tertiary)' }} />
            </button>
          </section>
        )}

        <section>
          <div className="mb-1.5 px-0.5 text-[11.5px] font-medium" style={{ color: 'var(--zp-ink-secondary)' }}>
            自定义分类
          </div>
          <div
            className="overflow-hidden rounded-[9px] border"
            style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
          >
            {customCategories.map((cat, idx) => (
              <div
                key={cat.id}
                className={`flex min-h-[54px] items-center gap-2 px-3.5 ${idx > 0 ? 'border-t' : ''}`}
                style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
              >
                <button
                  type="button"
                  onClick={() => onOpenCategoryInLibrary(cat.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left"
                >
                  {renderCategoryIcon(cat.icon, 'h-4 w-4 shrink-0', cat.color)}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium">{cat.name}</div>
                    <div className="text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-secondary)' }}>
                      {docCounts.get(cat.id) ?? 0} 篇 · {bindCounts.get(cat.id) ?? 0} 个绑定
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`编辑 ${cat.name}`}
                  onClick={() => openEdit(cat)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${cat.name}`}
                  onClick={() => setDeleteTarget(cat)}
                  className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
                  style={{ color: 'var(--zp-ink-tertiary)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="mt-2.5 flex h-[42px] w-full items-center justify-center gap-1.5 rounded-[9px] border border-dashed text-[13px] font-medium"
            style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-secondary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建分类
          </button>
        </section>
      </div>

      {editorMode && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setEditorMode(null)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-3 rounded-t-[14px] border-t px-4 pt-3 zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">
                {editorMode === 'create' ? '新建分类' : '编辑分类'}
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setEditorMode(null)}
                className="flex h-7 w-7 items-center justify-center rounded-md"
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
              placeholder="分类名称"
              className="h-[38px] w-full rounded-[7px] border px-3 text-[13.5px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />

            <div className="flex flex-wrap gap-2">
              {ZEN_CATEGORY_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`选择颜色 ${swatch}`}
                  onClick={() => setColorDraft(swatch)}
                  className="h-6 w-6 rounded-full"
                  style={{
                    backgroundColor: swatch,
                    outline: colorDraft === swatch ? '2px solid var(--zp-ink-primary)' : 'none',
                    outlineOffset: '2px',
                  }}
                />
              ))}
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {ZEN_ICON_KEYS.map((key) => {
                const active = iconDraft === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={`选择图标 ${key}`}
                    onClick={() => setIconDraft(key)}
                    className="flex h-9 items-center justify-center rounded-[7px] border"
                    style={{
                      backgroundColor: active ? 'var(--zp-surface-active)' : 'transparent',
                      borderColor: active ? 'var(--zp-border-strong)' : 'var(--zp-border)',
                    }}
                  >
                    {renderCategoryIcon(key, 'h-4 w-4', active ? colorDraft : 'var(--zp-ink-secondary)')}
                  </button>
                );
              })}
            </div>

            <button
              type="submit"
              className="min-h-[40px] w-full rounded-[8px] text-[13.5px] font-medium"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {editorMode === 'create' ? '创建' : '保存'}
            </button>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-xs rounded-[12px] border p-4 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[14px] font-semibold">删除分类「{deleteTarget.name}」？</h3>
            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              分类下 {docCounts.get(deleteTarget.id) ?? 0} 篇文档会移入「未分类」，关联的{' '}
              {bindCounts.get(deleteTarget.id) ?? 0} 个绑定会暂停。
            </p>
            <div className="mt-3.5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-[32px] rounded-[6px] px-3 text-[12.5px]"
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
                className="h-[32px] rounded-[6px] px-3.5 text-[12.5px] font-medium text-white"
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
