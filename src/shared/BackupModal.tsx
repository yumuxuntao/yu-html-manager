import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2, Upload, X } from 'lucide-react';
import type { AppController } from '../core/types';

interface BackupModalProps {
  controller: AppController;
}

type OpState = 'idle' | 'loading' | 'done' | 'error';

const CheckDrawIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path className="hv-check-draw" pathLength="100" d="M5 12.5l4.2 4.2L19 7" />
  </svg>
);

export const BackupModal: React.FC<BackupModalProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [status, setStatus] = useState<{ text: string; tone: 'success' | 'error'; seq: number } | null>(null);
  const [exportState, setExportState] = useState<OpState>('idle');
  const [importState, setImportState] = useState<OpState>('idle');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const exportTimerRef = useRef<number | null>(null);
  const importTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
      if (importTimerRef.current !== null) window.clearTimeout(importTimerRef.current);
    };
  }, []);

  if (!state.backupModalOpen) return null;

  const scheduleReset = (
    timerRef: React.MutableRefObject<number | null>,
    setter: React.Dispatch<React.SetStateAction<OpState>>,
    delay: number
  ) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current) setter('idle');
    }, delay);
  };

  const handleExport = async () => {
    if (exportState === 'loading') return;
    if (exportTimerRef.current !== null) {
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = null;
    }
    setExportState('loading');
    try {
      const json = await actions.exportLibraryJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `html-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (!mountedRef.current) return;
      setExportState('done');
      setStatus((prev) => ({
        text: `已导出 ${state.documents.length} 篇 HTML、${state.categories.length} 个分类。`,
        tone: 'success',
        seq: (prev?.seq ?? 0) + 1,
      }));
      scheduleReset(exportTimerRef, setExportState, 1800);
    } catch (err) {
      if (!mountedRef.current) return;
      setExportState('error');
      setStatus((prev) => ({
        text: `导出失败：${err instanceof Error ? err.message : '请稍后重试'}`,
        tone: 'error',
        seq: (prev?.seq ?? 0) + 1,
      }));
      scheduleReset(exportTimerRef, setExportState, 2200);
    }
  };

  const handleImport = async (file: File) => {
    if (importState === 'loading') return;
    if (importTimerRef.current !== null) {
      window.clearTimeout(importTimerRef.current);
      importTimerRef.current = null;
    }
    setImportState('loading');
    try {
      const text = await file.text();
      const res = await actions.importLibraryJson(text, mode);
      if (!mountedRef.current) return;
      setImportState('done');
      setStatus((prev) => ({
        text: `恢复完成：导入 ${res.docs} 篇文档、${res.categories} 个分类。`,
        tone: 'success',
        seq: (prev?.seq ?? 0) + 1,
      }));
      scheduleReset(importTimerRef, setImportState, 1800);
    } catch (err) {
      if (!mountedRef.current) return;
      setImportState('error');
      setStatus((prev) => ({
        text: `导入失败：${err instanceof Error ? err.message : '备份文件格式无效'}`,
        tone: 'error',
        seq: (prev?.seq ?? 0) + 1,
      }));
      scheduleReset(importTimerRef, setImportState, 2200);
    }
  };

  return (
    <div
      className="hv-modal-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={() => actions.setBackupModalOpen(false)}
    >
      <div
        className="hv-modal-panel w-full max-w-md rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'calc(1.25rem + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex justify-center sm:hidden">
          <span className="h-1 w-9 rounded-full opacity-20" style={{ background: 'var(--hv-text)' }} />
        </div>

        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[17px] font-semibold">文库备份与恢复</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setBackupModalOpen(false)}
            className="hv-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70 hover:opacity-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <button
            type="button"
            disabled={exportState === 'loading'}
            onClick={() => void handleExport()}
            className="hv-btn-press flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-semibold disabled:opacity-75"
            style={
              exportState === 'done'
                ? { background: 'var(--hv-jade)', color: 'var(--hv-jade-fg)' }
                : { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
            }
          >
            <span key={`exp-${exportState}`} className="hv-status-swap inline-flex items-center gap-2">
              {exportState === 'loading' ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>正在导出…</span>
                </>
              ) : exportState === 'done' ? (
                <>
                  <CheckDrawIcon className="h-5 w-5" />
                  <span>已完成</span>
                </>
              ) : exportState === 'error' ? (
                <>
                  <Download className="h-5 w-5" />
                  <span>导出失败，重试</span>
                </>
              ) : (
                <>
                  <Download className="h-5 w-5" />
                  <span>导出全量 JSON 备份</span>
                </>
              )}
            </span>
          </button>

          <div
            className="rounded-2xl border p-4"
            style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14px]">
              <span className="font-medium">导入模式</span>
              <div
                role="radiogroup"
                aria-label="导入模式"
                className="hv-seg-track w-[198px] shrink-0"
                style={
                  {
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    '--hv-seg-count': 2,
                    '--hv-seg-index': mode === 'merge' ? 0 : 1,
                  } as React.CSSProperties
                }
              >
                <span aria-hidden="true" className="hv-seg-pill" />
                {(['merge', 'replace'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    data-active={mode === m}
                    onClick={() => setMode(m)}
                    className="hv-seg-btn min-h-[34px] whitespace-nowrap px-2 text-[12.5px] font-medium"
                  >
                    {m === 'merge' ? '合并保留现有' : '覆盖重建'}
                  </button>
                ))}
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleImport(file);
              }}
            />
            <button
              type="button"
              disabled={importState === 'loading'}
              onClick={() => fileRef.current?.click()}
              className="hv-btn-press flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border text-[15px] font-medium disabled:opacity-70"
              style={
                importState === 'done'
                  ? {
                      borderColor: 'var(--hv-jade)',
                      background: 'var(--hv-jade-soft)',
                      color: 'var(--hv-jade)',
                    }
                  : { borderColor: 'var(--hv-border)', background: 'var(--hv-surface)' }
              }
            >
              <span key={`imp-${importState}`} className="hv-status-swap inline-flex items-center gap-2">
                {importState === 'loading' ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin opacity-75" />
                    <span>正在恢复…</span>
                  </>
                ) : importState === 'done' ? (
                  <>
                    <CheckDrawIcon className="h-5 w-5" />
                    <span>已完成</span>
                  </>
                ) : importState === 'error' ? (
                  <>
                    <Upload className="h-5 w-5 opacity-75" />
                    <span>导入失败，重试</span>
                  </>
                ) : (
                  <>
                    <Upload className="h-5 w-5" />
                    <span>选择备份文件导入</span>
                  </>
                )}
              </span>
            </button>
          </div>

          {status && (
            <p
              key={status.seq}
              className="hv-status-swap flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[13.5px]"
              style={{
                background: 'var(--hv-surface-2)',
                borderColor: status.tone === 'error' ? 'var(--hv-danger)' : 'var(--hv-border)',
                color: status.tone === 'error' ? 'var(--hv-danger)' : 'var(--hv-text)',
              }}
            >
              <span
                aria-hidden="true"
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: status.tone === 'error' ? 'var(--hv-danger)' : 'var(--hv-jade)' }}
              />
              <span>{status.text}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
