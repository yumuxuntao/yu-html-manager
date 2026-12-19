import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, ShieldAlert, X } from 'lucide-react';
import type { ViewportMode } from '../core/types';
import { htmlIntentBridge } from '../native/htmlIntentBridge';

interface SandboxFrameProps {
  html: string;
  title: string;
  viewportMode: ViewportMode;
  className?: string;
  onOpenExternalUrl?: (url: string) => void;
}

const SRCDOC_MAX_CHARS = 1_500_000;
const SOFT_LIMIT_CHARS = 40_000_000;

/**
 * Single canonical HTML Sandbox viewer shared by all 3 UI themes.
 * Memoized to prevent iframe flicker/remount on unrelated UI state changes.
 * Strictly forbids `allow-same-origin` and `allow-top-navigation`.
 */
export const SandboxFrame: React.FC<SandboxFrameProps> = memo(
  ({ html, title, viewportMode, className = '', onOpenExternalUrl }) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const [pendingUrl, setPendingUrl] = useState<string | null>(null);
    const [copiedNotice, setCopiedNotice] = useState(false);
    const [forceRenderLarge, setForceRenderLarge] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const copyTimerRef = useRef<number | null>(null);

    const charLen = html.length;
    const exceedsSoftLimit = charLen > SOFT_LIMIT_CHARS && !forceRenderLarge;
    const canBlobUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    const useBlobUrl = !exceedsSoftLimit && charLen > SRCDOC_MAX_CHARS && canBlobUrl;

    useEffect(() => {
      setForceRenderLarge(false);
      setLoaded(false);
    }, [html]);

    const blobUrl = useMemo(() => {
      if (!useBlobUrl) return null;
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      return URL.createObjectURL(blob);
    }, [html, useBlobUrl]);

    useEffect(() => {
      return () => {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      };
    }, [blobUrl]);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      };
    }, []);

    useEffect(() => {
      const handleMessage = (event: MessageEvent) => {
        if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'hv:link-click' && typeof data.href === 'string') {
          try {
            const parsed = new URL(data.href);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
              setPendingUrl(parsed.toString());
            }
          } catch {
            // Ignore malformed URLs
          }
          return;
        }

        if (data.type === 'hv:copy-text' && typeof data.text === 'string') {
          const text = data.text.slice(0, 500_000);
          if (navigator.clipboard?.writeText) {
            navigator.clipboard
              .writeText(text)
              .then(() => {
                setCopiedNotice(true);
                if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                copyTimerRef.current = window.setTimeout(() => setCopiedNotice(false), 1800);
              })
              .catch(() => {
                // Clipboard write rejected by browser policy
              });
          }
        }
      };
      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, []);

    if (exceedsSoftLimit) {
      const approxMb = (charLen / (1024 * 1024)).toFixed(1);
      return (
        <div
          className={`flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center ${className}`}
          style={{ background: 'var(--hv-bg)', color: 'var(--hv-text)' }}
        >
          <ShieldAlert className="h-9 w-9 opacity-65" />
          <p className="text-sm font-semibold">文档体积较大（约 {approxMb} MB）</p>
          <p className="max-w-xs text-xs leading-relaxed" style={{ color: 'var(--hv-text-muted)' }}>
            为避免移动设备内存不足，已暂停自动加载。你可以点击下方继续渲染，或直接导出文件。
          </p>
          <button
            type="button"
            onClick={() => setForceRenderLarge(true)}
            className="mt-1 rounded-lg px-4 py-2 text-xs font-medium"
            style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
          >
            继续渲染此页面
          </button>
        </div>
      );
    }

    return (
      <div
        className={`relative h-full w-full overflow-auto ${className}`}
        style={{ background: '#ffffff', WebkitOverflowScrolling: 'touch' }}
      >
        {!loaded && (
          <div
            className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-150"
            style={{ background: 'var(--hv-bg)' }}
          />
        )}
        <div
          className="h-full"
          style={
            viewportMode === 'desktop'
              ? { width: '1280px', minWidth: '1280px', height: '100%' }
              : { width: '100%', height: '100%' }
          }
        >
          <iframe
            ref={iframeRef}
            title={title}
            sandbox="allow-scripts allow-forms allow-modals allow-downloads"
            src={useBlobUrl ? (blobUrl ?? undefined) : undefined}
            srcDoc={useBlobUrl ? undefined : html}
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            className="h-full w-full border-0 bg-white"
          />
        </div>

        {copiedNotice && (
          <div
            className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium shadow-lg"
            style={{ background: '#18181b', color: '#ffffff' }}
          >
            <Check className="h-3.5 w-3.5 text-emerald-400" />
            已复制到剪贴板
          </div>
        )}

        {pendingUrl && (
          <div
            className="fixed inset-x-4 bottom-6 z-50 mx-auto flex max-w-md items-center gap-2 rounded-xl border px-3.5 py-2.5 shadow-xl"
            style={{
              background: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            <ExternalLink className="h-4 w-4 shrink-0 opacity-65" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium">打开外部链接？</div>
              <div className="truncate text-xs" style={{ color: 'var(--hv-text-muted)' }}>
                {pendingUrl}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = pendingUrl;
                setPendingUrl(null);
                if (onOpenExternalUrl) {
                  onOpenExternalUrl(target);
                } else {
                  void htmlIntentBridge.openExternalUrl(target);
                }
              }}
              className="rounded-lg px-2.5 py-1 text-xs font-medium"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              打开
            </button>
            <button
              type="button"
              aria-label="取消"
              onClick={() => setPendingUrl(null)}
              className="rounded-lg p-1 opacity-65 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    );
  }
);

SandboxFrame.displayName = 'SandboxFrame';
