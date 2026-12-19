import React, { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { Category } from '../../../core/types';
import { CATEGORY_COLOR_SWATCHES, getSortedCategories } from '../helpers';

interface CategoryPickerProps {
  categories: Category[];
  selectedId: string;
  onSelect: (categoryId: string) => void;
  onCreateCategory?: (name: string, color: string) => Promise<Category>;
  compact?: boolean;
}

export const CategoryPicker: React.FC<CategoryPickerProps> = ({
  categories,
  selectedId,
  onSelect,
  onCreateCategory,
  compact = false,
}) => {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(CATEGORY_COLOR_SWATCHES[0]);
  const [submitting, setSubmitting] = useState(false);

  const sorted = getSortedCategories(categories);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !onCreateCategory || submitting) return;
    setSubmitting(true);
    try {
      const created = await onCreateCategory(trimmed, color);
      setName('');
      setCreating(false);
      onSelect(created.id);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className={`grid grid-cols-2 ${compact ? 'gap-1.5' : 'gap-2'}`}>
        {sorted.map((cat) => {
          const active = cat.id === selectedId;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelect(cat.id)}
              className={`flex min-h-[40px] items-center gap-2 rounded-[8px] border px-2.5 text-left transition-colors ${
                compact ? 'py-1.5' : 'py-2'
              }`}
              style={{
                backgroundColor: active ? 'var(--bento-accent-soft)' : 'var(--bento-surface-2)',
                borderColor: active ? 'var(--bento-accent)' : 'var(--bento-border)',
                color: 'var(--bento-text)',
              }}
            >
              <span
                className="h-3.5 w-[3px] shrink-0 rounded-full"
                style={{ backgroundColor: cat.color }}
              />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{cat.name}</span>
              {active && (
                <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--bento-accent)' }} />
              )}
            </button>
          );
        })}

        {onCreateCategory && !creating && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex min-h-[40px] items-center justify-center gap-1 rounded-[8px] border border-dashed px-2.5 py-1.5 text-[12px] font-medium transition-colors"
            style={{
              borderColor: 'var(--bento-border-strong)',
              color: 'var(--bento-text-muted)',
              backgroundColor: 'var(--bento-surface)',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建分类
          </button>
        )}
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="space-y-2 rounded-[8px] border p-2.5"
          style={{
            backgroundColor: 'var(--bento-surface-2)',
            borderColor: 'var(--bento-border-strong)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="输入新分类名称"
              className="min-w-0 flex-1 rounded-[6px] border px-2.5 py-1.5 text-[12.5px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface)',
                borderColor: 'var(--bento-border)',
                color: 'var(--bento-text)',
              }}
            />
            <button
              type="submit"
              disabled={!name.trim() || submitting}
              className="shrink-0 rounded-[6px] px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
              style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
            >
              创建
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="shrink-0 rounded-[6px] border px-2 py-1.5 text-[12px]"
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
                aria-label={`选择颜色 ${swatch}`}
                onClick={() => setColor(swatch)}
                className="h-5 w-5 rounded-[5px] border"
                style={{
                  backgroundColor: swatch,
                  borderColor: color === swatch ? 'var(--bento-text)' : 'transparent',
                  boxShadow: color === swatch ? '0 0 0 1px var(--bento-surface) inset' : 'none',
                }}
              />
            ))}
          </div>
        </form>
      )}
    </div>
  );
};
