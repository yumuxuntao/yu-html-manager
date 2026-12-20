import React, { useState } from 'react';
import { Check, FolderInput, Trash2, X } from 'lucide-react';
import type { AppController } from '../../../core/types';
import { BACK_PRIORITY, useBackHandler } from '../../../shared/useBackHandler';
import { CategoryPicker } from './CategoryPicker';

interface BentoSelectDotProps {
  checked: boolean;
}

export const BentoSelectDot: React.FC<BentoSelectDotProps> = ({ checked }) => (
  <span
    className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border transition-colors"
    style={
      checked
        ? {
            backgroundColor: 'var(--bento-accent)',
            borderColor: 'var(--bento-accent)',
            color: 'var(--bento-accent-fg)',
          }
        : {
            backgroundColor: 'transparent',
            borderColor: 'var(--bento-border-strong)',
          }
    }
  >
    {checked && <Check className="h-3 w-3" strokeWidth={2.6} />}
  </span>
);

interface BentoBatchEditBarProps {
  selectedCount: number;
  allSelected: boolean;
  canSelectAll: boolean;
  onCancel: () => void;
  onToggleSelectAll: () => void;
}

export const BentoBatchEditHeader: React.FC<BentoBatchEditBarProps> = ({
  selectedCount,
  allSelected,
  canSelectAll,
  onCancel,
  onToggleSelectAll,
}) => (
  <div
    className="flex h-11 items-center justify-between gap-2 rounded-[10px] border px-3"
    style={{
      backgroundColor: 'var(--bento-surface)',
      borderColor: 'var(--bento-border-strong)',
    }}
  >
    <button
      type="button"
      onClick={onCancel}
      className="min-h-[36px] px-1 text-[13.5px] font-medium"
      style={{ color: 'var(--bento-text-muted)' }}
    >
      取消
    </button>
    <span className="text-[14px] font-semibold tabular-nums">已选 {selectedCount} 项</span>
    <button
      type="button"
      disabled={!canSelectAll}
      onClick={onToggleSelectAll}
      className="min-h-[36px] px-1 text-[13.5px] font-medium disabled:opacity-40"
      style={{ color: 'var(--bento-text)' }}
    >
      {allSelected ? '取消全选' : '全选'}
    </button>
  </div>
);

interface BentoBatchEditOverlaysProps {
  controller: AppController;
  selectedIds: Set<string>;
  moveOpen: boolean;
  deleteConfirmOpen: boolean;
  onOpenMove: () => void;
  onCloseMove: () => void;
  onOpenDeleteConfirm: () => void;
  onCloseDeleteConfirm: () => void;
  onExitBatchMode: () => void;
}

export const BentoBatchEditOverlays: React.FC<BentoBatchEditOverlaysProps> = ({
  controller,
  selectedIds,
  moveOpen,
  deleteConfirmOpen,
  onOpenMove,
  onCloseMove,
  onOpenDeleteConfirm,
  onCloseDeleteConfirm,
  onExitBatchMode,
}) => {
  const { state, actions } = controller;
  const [busy, setBusy] = useState(false);

  useBackHandler(true, () => { if (!busy) onExitBatchMode(); }, BACK_PRIORITY.BATCH_MODE);
  useBackHandler(moveOpen, () => { if (!busy) onCloseMove(); }, BACK_PRIORITY.SHEET);
  useBackHandler(deleteConfirmOpen, () => { if (!busy) onCloseDeleteConfirm(); }, BACK_PRIORITY.MODAL);

  return (
    <>
      {/* Fixed bottom action bar overlaying Bento's z-30 bottom tab bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
      >
        <div className="mx-auto flex h-16 max-w-2xl items-stretch">
          <button
            type="button"
            disabled={selectedIds.size === 0 || busy}
            onClick={onOpenMove}
            className="flex flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium transition-opacity active:opacity-70 disabled:opacity-35"
            style={{ color: 'var(--bento-text)' }}
          >
            <FolderInput className="h-[22px] w-[22px]" />
            <span>移到分类</span>
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || busy}
            onClick={onOpenDeleteConfirm}
            className="flex flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium transition-opacity active:opacity-70 disabled:opacity-35"
            style={{ color: 'var(--bento-danger)' }}
          >
            <Trash2 className="h-[22px] w-[22px]" />
            <span>删除</span>
          </button>
        </div>
      </div>

      {/* Category move bottom sheet */}
      {moveOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
          onClick={() => {
            if (!busy) onCloseMove();
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto flex max-h-[72dvh] w-full max-w-lg flex-col rounded-t-3xl border-t px-5 pt-4"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
          >
            <div className="mb-3 flex shrink-0 items-center justify-between">
              <h3 className="text-[16px] font-semibold">移动 {selectedIds.size} 篇文档到分类</h3>
              <button
                type="button"
                aria-label="关闭"
                disabled={busy}
                onClick={onCloseMove}
                className="flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-40"
                style={{ color: 'var(--bento-text-muted)' }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar">
              <CategoryPicker
                categories={state.categories}
                selectedId=""
                onSelect={async (catId) => {
                  if (busy) return;
                  const ids = Array.from(selectedIds);
                  setBusy(true);
                  try {
                    if (ids.length > 0) {
                      await actions.batchMoveDocuments(ids, catId);
                    }
                  } finally {
                    setBusy(false);
                    onExitBatchMode();
                  }
                }}
                onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
              />
            </div>
          </div>
        </div>
      )}

      {/* Batch delete confirmation */}
      {deleteConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-5"
          style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}
          onClick={() => {
            if (!busy) onCloseDeleteConfirm();
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
            }}
          >
            <h3 className="text-[16px] font-semibold">删除所选 {selectedIds.size} 篇文档？</h3>
            <p className="mt-1.5 text-[14px]" style={{ color: 'var(--bento-text-muted)' }}>
              删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCloseDeleteConfirm}
                className="h-10 rounded-xl px-4 text-[14.5px] disabled:opacity-40"
                style={{ color: 'var(--bento-text-muted)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  const ids = Array.from(selectedIds);
                  setBusy(true);
                  try {
                    if (ids.length > 0) {
                      await actions.batchDeleteDocuments(ids);
                    }
                  } finally {
                    setBusy(false);
                    onExitBatchMode();
                  }
                }}
                className="h-10 rounded-xl px-5 text-[14.5px] font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--bento-danger)' }}
              >
                {busy ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
