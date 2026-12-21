import React, { useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { Category } from '../../core/types';
import { ZEN_CATEGORY_SWATCHES, renderCategoryIcon } from './helpers';

interface CategoryPickerSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  categories: Category[];
  selectedId?: string | null;
  allowClear?: boolean;
  clearLabel?: string;
  onSelect: (categoryId: string) => void | Promise<void>;
  onClear?: () => void | Promise<void>;
  onCreateCategory?: (name: string, color: string) => Promise<Category>;
  onClose: () => void;
}

export const CategoryPickerSheet: React.FC<CategoryPickerSheetProps> = ({
  open,
  title,
  subtitle,
  categories,
  selectedId,
  allowClear,
  clearLabel = '清除',
  onSelect,
  onClear,
  onCreateCategory,
  onClose,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<string>(ZEN_CATEGORY_SWATCHES[0]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setNewName('');
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const sorted = [...categories].sort((a, b) => {
    if (a.id === INBOX_CATEGORY_ID) return 1;
    if (b.id === INBOX_CATEGORY_ID) return -1;
    return a.sortOrder - b.sortOrder;
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateCategory || !newName.trim() || busy) return;
    setBusy(true);
    try {
      const cat = await onCreateCategory(newName.trim(), newColor);
      setNewName('');
      setCreating(false);
      await onSelect(cat.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-no-swipe="true"
      className="fixed inset-0 z-[70] flex items-end justify-center md:items-center md:p-4 zp-anim-fade"
      style={{ backgroundColor: 'var(--zp-scrim)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl border-t px-5 pt-4 md:max-w-sm md:rounded-2xl md:border zp-float zp-anim-sheet"
        style={{
          backgroundColor: 'var(--zp-surface-elevated)',
          borderColor: 'var(--zp-border)',
          paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3.5 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
              {title}
            </h3>
            {subtitle && (
              <p className="mt-1 truncate text-[13.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="zp-ghost zp-btn-press -mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[48dvh] space-y-1 overflow-y-auto no-scrollbar">
          {sorted.map((cat, idx) => {
            const active = selectedId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  setBusy(true);
                  try {
                    await onSelect(cat.id);
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
                className="zp-press zp-sheet-item flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2 text-left disabled:opacity-50"
                style={
                  {
                    backgroundColor: active ? 'var(--zp-surface-subtle)' : 'transparent',
                    color: 'var(--zp-ink-primary)',
                    '--stagger-i': Math.min(idx, 10),
                  } as React.CSSProperties
                }
              >
                <span className="shrink-0 opacity-80">
                  {renderCategoryIcon(cat.icon, 'h-[18px] w-[18px]', cat.color)}
                </span>
                <span className="flex-1 truncate text-[15px] font-medium">
                  {cat.name}
                  {cat.isSystem && (
                    <span className="ml-1.5 text-[12.5px] font-normal" style={{ color: 'var(--zp-ink-tertiary)' }}>
                      默认
                    </span>
                  )}
                </span>
                {active && (
                  <Check className="zp-check-pop h-4 w-4 shrink-0" style={{ color: 'var(--zp-ink-primary)' }} />
                )}
              </button>
            );
          })}

          {onCreateCategory && !creating && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="zp-ghost zp-btn-press zp-sheet-item mt-1 flex min-h-[48px] w-full items-center gap-2.5 rounded-xl px-3.5 text-[15px] font-medium"
              style={
                {
                  color: 'var(--zp-ink-secondary)',
                  '--stagger-i': Math.min(sorted.length, 10),
                } as React.CSSProperties
              }
            >
              <Plus className="h-5 w-5" />
              新建分类
            </button>
          )}

          {onCreateCategory && creating && (
            <form
              onSubmit={handleCreate}
              className="mt-2 space-y-2 rounded-[8px] border p-2.5"
              style={{ backgroundColor: 'var(--zp-sidebar)', borderColor: 'var(--zp-border)' }}
            >
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="分类名称"
                maxLength={24}
                className="h-[34px] w-full rounded-[6px] border px-2.5 text-[13px] outline-none"
                style={{
                  backgroundColor: 'var(--zp-surface)',
                  borderColor: 'var(--zp-border-strong)',
                  color: 'var(--zp-ink-primary)',
                }}
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {ZEN_CATEGORY_SWATCHES.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`选择颜色 ${c}`}
                      onClick={() => setNewColor(c)}
                      className="zp-btn-press h-4 w-4 rounded-full"
                      style={{
                        backgroundColor: c,
                        outline: newColor === c ? '2px solid var(--zp-ink-primary)' : 'none',
                        outlineOffset: '2px',
                      }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="zp-btn-press rounded-md px-2 py-1 text-[12px]"
                    style={{ color: 'var(--zp-ink-secondary)' }}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!newName.trim() || busy}
                    className="zp-btn-press rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-40"
                    style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
                  >
                    创建
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>

        {allowClear && onClear && (
          <button
            type="button"
            onClick={async () => {
              await onClear();
              onClose();
            }}
            className="zp-btn-press mt-2.5 min-h-[36px] w-full rounded-[8px] border text-[12.5px] font-medium"
            style={{
              borderColor: 'var(--zp-border)',
              color: 'var(--zp-danger)',
              backgroundColor: 'transparent',
            }}
          >
            {clearLabel}
          </button>
        )}
      </div>
    </div>
  );
};
