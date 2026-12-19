import React, { useState } from 'react';
import { Check, Code2, Copy, Download, X } from 'lucide-react';

interface SourceDrawerProps {
  open: boolean;
  title: string;
  fileName: string;
  encoding: string;
  rawHtml: string;
  onClose: () => void;
  onExport: () => void;
}

export const SourceDrawer: React.FC<SourceDrawerProps> = ({
  open,
  title,
  fileName,
  encoding,
  rawHtml,
  onClose,
  onExport,
}) => {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawHtml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored on restricted webviews
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/45"
      onClick={onClose}
    >
      <div
        className="mx-auto flex h-[82dvh] w-full max-w-2xl flex-col rounded-t-3xl border-t shadow-2xl"
        style={{
          background: 'var(--hv-surface)',
          borderColor: 'var(--hv-border)',
          color: 'var(--hv-text)',
          paddingBottom: 'var(--hv-safe-bottom)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Code2 className="h-4 w-4 shrink-0" style={{ color: 'var(--hv-accent)' }} />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{title}</div>
              <div className="truncate text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                {fileName} · {encoding.toUpperCase()} · {(rawHtml.length / 1024).toFixed(1)} KB
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium"
              style={{ borderColor: 'var(--hv-border)' }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={onExport}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </button>
            <button
              type="button"
              aria-label="关闭源码"
              onClick={onClose}
              className="rounded-xl p-1.5 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <pre
          className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all"
          style={{ background: 'var(--hv-bg)', color: 'var(--hv-text)' }}
        >
          {rawHtml}
        </pre>
      </div>
    </div>
  );
};
