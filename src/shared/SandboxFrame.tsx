import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, ShieldAlert, X } from 'lucide-react';
import type { ViewportMode } from '../core/types';
import { htmlIntentBridge } from '../native/htmlIntentBridge';

interface SandboxFrameProps {
  html: string;
  title: string;
  viewportMode: ViewportMode;
  className?: string;
  onOpenExternalUrl?: (url: string) => void;
}

const TWO_MB = 2 * 1024 * 1024;
const TEN_MB = 10 * 1024 * 1024;

/**
 * Single canonical HTML Sandbox viewer shared by all 3 UI themes.
 * Strictly forbids `allow-same-origin` and `allow-top-navigation`.
 */
export const SandboxFrame: React.FC<SandboxFrameProps> = ({
  html,
  title,
  viewportMode,
  className = '',
  onOpenExternalUrl,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);

  const byteSize = useMemo(() => new Blob([html]).size, [html]);
  const isTooLarge = byteSize > TEN_MB;
  const useBlobUrl = !isTooLarge && byteSize > TWO_MB;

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
          // Ignore malformed or relative non-http URLs
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  if (isTooLarge) {
    return (
      <div
        className={`flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center ${className}`}
        style={{ background: 'var(--hv-bg)', color: 'var(--hv-text)' }}
      >
        <ShieldAlert className="h-10 w-10 opacity-75" />
        <p className="text-base font-semibold">文档超过 10 MB 渲染护栏</p>
        <p className="max-w-xs text-sm" style={{ color: 'var(--hv-text-muted)' }}>
          为防止移动端 WebView 内存溢出，已自动保护。你仍可在右上角导出或查看源码。
        </p>
      </div>
    );
  }

  return (
    <div
      className={`relative h-full w-full overflow-auto ${className}`}
      style={{ background: '#ffffff' }}
    >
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
          className="h-full w-full border-0 bg-white"
        />
      </div>

      {pendingUrl && (
        <div
          className="fixed inset-x-4 bottom-6 z-50 mx-auto flex max-w-md items-center gap-2 rounded-2xl border px-3.5 py-2.5 shadow-xl"
          style={{
            background: 'var(--hv-surface)',
            borderColor: 'var(--hv-border)',
            color: 'var(--hv-text)',
          }}
        >
          <ExternalLink className="h-4 w-4 shrink-0 opacity-70" />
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
            className="rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
};
