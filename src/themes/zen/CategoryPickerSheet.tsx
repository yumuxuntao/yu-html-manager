import React, { useState } from 'react';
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
  clearLabel = '解除绑定',
  onSelect,
  onClear,
  onCreateCategory,
  onClose,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<string>(ZEN_CATEGORY_SWATCHES[0]);
  const [busy, setBusy] = useState(false);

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
      className="fixed inset-0 z-[70] flex items-end justify-center zp-anim-fade"
      style={{ backgroundColor: 'var(--zp-scrim)' }}
      onClick={onClose}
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
        <div className="mx-auto mb-3 h-1 w-9 rounded-full" style={{ backgroundColor: 'var(--zp-border-strong)' }} />
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 truncate text-xs" style={{ color: 'var(--zp-ink-tertiary)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="zp-tap -mr-2 -mt-2 flex items-center justify-center rounded-full"
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[46dvh] space-y-1.5 overflow-y-auto no-scrollbar">
          {sorted.map((cat) => {
            const active = selectedId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={async () => {
                  await onSelect(cat.id);
                  onClose();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-[10px] border px-3 py-2 text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--zp-accent-soft)' : 'var(--zp-surface)',
                  borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                  color: 'var(--zp-ink-primary)',
                }}
              >
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: 'var(--zp-surface-subtle)' }}
                >
                  {renderCategoryIcon(cat.icon, 'h-4 w-4', cat.color)}
                </span>
                <span className="flex-1 truncate text-sm font-medium">
                  {cat.name}
                  {cat.isSystem && (
                    <span className="ml-1.5 text-[11px] font-normal" style={{ color: 'var(--zp-ink-tertiary)' }}>
                      默认
                    </span>
                  )}
                </span>
                {active && <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--zp-accent)' }} />}
              </button>
            );
          })}

          {onCreateCategory && !creating && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[10px] border border-dashed px-3 py-2 text-[13px] font-medium"
              style={{
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-secondary)',
                backgroundColor: 'transparent',
              }}
            >
              <Plus className="h-4 w-4" />
              新建分类并选定
            </button>
          )}

          {onCreateCategory && creating && (
            <form
              onSubmit={handleCreate}
              className="space-y-2.5 rounded-[10px] border p-3"
              style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border-strong)' }}
            >
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="输入新分类名称（如：前端工具）"
                maxLength={24}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--zp-surface-subtle)',
                  borderColor: 'var(--zp-border)',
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
                      className="flex h-6 w-6 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: c,
                        outline: newColor === c ? '2px solid var(--zp-ink-primary)' : 'none',
                        outlineOffset: '2px',
                      }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="rounded-lg px-2.5 py-1.5 text-xs"
                    style={{ color: 'var(--zp-ink-secondary)' }}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!newName.trim() || busy}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-45"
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
            className="mt-3 min-h-[44px] w-full rounded-[10px] border text-[13px] font-medium"
            style={{
              borderColor: 'var(--zp-seal)',
              color: 'var(--zp-seal)',
              backgroundColor: 'var(--zp-seal-soft)',
            }}
          >
            {clearLabel}
          </button>
        )}
      </div>
    </div>
  );
};
