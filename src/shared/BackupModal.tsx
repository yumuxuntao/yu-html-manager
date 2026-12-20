import React, { useRef, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import type { AppController } from '../core/types';

interface BackupModalProps {
  controller: AppController;
}

export const BackupModal: React.FC<BackupModalProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [status, setStatus] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!state.backupModalOpen) return null;

  const handleExport = async () => {
    const json = await actions.exportLibraryJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `html-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus(`已导出 ${state.documents.length} 篇 HTML、${state.categories.length} 个分类、${state.bindings.length} 条绑定规则。`);
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const res = await actions.importLibraryJson(text, mode);
      setStatus(`恢复完成：导入 ${res.docs} 篇文档、${res.categories} 个分类、${res.bindings} 条绑定规则。`);
    } catch (err) {
      setStatus(`导入失败：${err instanceof Error ? err.message : '备份文件格式无效'}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={() => actions.setBackupModalOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'calc(1.25rem + var(--hv-safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[17px] font-semibold">文库备份与恢复</h3>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => actions.setBackupModalOpen(false)}
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full opacity-70 hover:opacity-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <button
            type="button"
            onClick={handleExport}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-semibold"
            style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
          >
            <Download className="h-5 w-5" />
            导出全量 JSON 备份
          </button>

          <div
            className="rounded-2xl border p-4"
            style={{ background: 'var(--hv-bg)', borderColor: 'var(--hv-border)' }}
          >
            <div className="mb-3 flex items-center justify-between text-[14px]">
              <span className="font-medium">导入模式</span>
              <div className="flex gap-1.5">
                {(['merge', 'replace'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className="min-h-[36px] rounded-xl px-3 text-[13px] font-medium"
                    style={
                      mode === m
                        ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                        : { background: 'var(--hv-surface-2)', color: 'var(--hv-text-muted)' }
                    }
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
                if (file) void handleImport(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border text-[15px] font-medium"
              style={{ borderColor: 'var(--hv-border)' }}
            >
              <Upload className="h-5 w-5" />
              选择备份文件导入
            </button>
          </div>

          {status && (
            <p
              className="rounded-xl px-3.5 py-2.5 text-[13.5px]"
              style={{ background: 'var(--hv-surface-2)', color: 'var(--hv-text)' }}
            >
              {status}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
