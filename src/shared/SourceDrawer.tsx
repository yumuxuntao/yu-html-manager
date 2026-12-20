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
          className="flex min-h-[60px] items-center justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: 'var(--hv-border)' }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Code2 className="h-5 w-5 shrink-0" style={{ color: 'var(--hv-accent)' }} />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold">{title}</div>
              <div className="truncate text-[12.5px]" style={{ color: 'var(--hv-text-muted)' }}>
                {fileName} · {encoding.toUpperCase()} · {(rawHtml.length / 1024).toFixed(1)} KB
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-[13.5px] font-medium"
              style={{ borderColor: 'var(--hv-border)' }}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? '已复制' : '复制'}
            </button>
            <button
              type="button"
              onClick={onExport}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-[13.5px] font-medium"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              <Download className="h-4 w-4" />
              分享
            </button>
            <button
              type="button"
              aria-label="关闭源码"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full opacity-70 hover:opacity-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <pre
          className="flex-1 overflow-auto p-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap break-all"
          style={{ background: 'var(--hv-bg)', color: 'var(--hv-text)' }}
        >
          {rawHtml}
        </pre>
      </div>
    </div>
  );
};
