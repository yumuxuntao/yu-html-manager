import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Minus,
  Moon,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ViewportMode } from '../core/types';
import { htmlIntentBridge } from '../native/htmlIntentBridge';

interface SandboxFrameProps {
  docKey?: string;
  html: string;
  title: string;
  viewportMode: ViewportMode;
  className?: string;
  onOpenExternalUrl?: (url: string) => void;
  onSwitchCompatibleMode?: () => void;
}

const SRCDOC_MAX_CHARS = 1_500_000;
const SOFT_LIMIT_CHARS = 40_000_000;
const ZOOM_STEPS = [85, 100, 115, 130] as const;
const MAX_SCROLL_MEMORY = 60;
const scrollMemory = new Map<string, number>();

function rememberScroll(key: string, ratio: number): void {
  if (!key || !Number.isFinite(ratio)) return;
  const clamped = Math.max(0, Math.min(1, ratio));
  if (scrollMemory.has(key)) scrollMemory.delete(key);
  scrollMemory.set(key, clamped);
  if (scrollMemory.size > MAX_SCROLL_MEMORY) {
    const oldest = scrollMemory.keys().next().value;
    if (oldest !== undefined) scrollMemory.delete(oldest);
  }
}

/**
 * Single canonical HTML Sandbox viewer shared by all 3 UI themes.
 * Memoized to prevent iframe flicker/remount on unrelated UI state changes.
 * Strictly forbids `allow-same-origin` and `allow-top-navigation`.
 */
export const SandboxFrame: React.FC<SandboxFrameProps> = memo(
  ({ docKey, html, title, viewportMode, className = '', onOpenExternalUrl, onSwitchCompatibleMode }) => {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const findInputRef = useRef<HTMLInputElement | null>(null);
    const [pendingUrl, setPendingUrl] = useState<string | null>(null);
    const [copiedNotice, setCopiedNotice] = useState(false);
    const [forceRenderLarge, setForceRenderLarge] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [toolsOpen, setToolsOpen] = useState(false);
    const [findOpen, setFindOpen] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [findStatus, setFindStatus] = useState<{ index: number; total: number }>({
      index: 0,
      total: 0,
    });
    const [zoomPct, setZoomPct] = useState<number>(100);
    const [nightFilter, setNightFilter] = useState(false);
    const [blockedCount, setBlockedCount] = useState(0);
    const copyTimerRef = useRef<number | null>(null);

    const charLen = html.length;
    const exceedsSoftLimit = charLen > SOFT_LIMIT_CHARS && !forceRenderLarge;
    const canBlobUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    const useBlobUrl = !exceedsSoftLimit && charLen > SRCDOC_MAX_CHARS && canBlobUrl;

    const postToIframe = useCallback((payload: Record<string, unknown>) => {
      try {
        iframeRef.current?.contentWindow?.postMessage(payload, '*');
      } catch {
        // Ignore cross-frame timing errors before load
      }
    }, []);

    useEffect(() => {
      setForceRenderLarge(false);
      setLoaded(false);
      setBlockedCount(0);
      setFindStatus({ index: 0, total: 0 });
      setFindQuery('');
      setFindOpen(false);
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
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setToolsOpen(true);
          setFindOpen(true);
          requestAnimationFrame(() => {
            findInputRef.current?.focus();
            findInputRef.current?.select();
          });
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      };
    }, []);

    // Restore last reading scroll position for this document once loaded
    useEffect(() => {
      if (!loaded || !docKey) return;
      const savedRatio = scrollMemory.get(docKey);
      if (savedRatio && savedRatio > 0.01) {
        postToIframe({ type: 'hv:restore-scroll', ratio: savedRatio });
      }
    }, [loaded, docKey, postToIframe]);

    // Sync zoom & night filter once iframe loads or when toggled
    useEffect(() => {
      if (!loaded) return;
      postToIframe({ type: 'hv:set-zoom', zoom: zoomPct / 100 });
    }, [loaded, zoomPct, postToIframe]);

    useEffect(() => {
      if (!loaded) return;
      postToIframe({ type: 'hv:set-night-filter', enabled: nightFilter });
    }, [loaded, nightFilter, postToIframe]);

    useEffect(() => {
      if (!loaded) return;
      postToIframe({ type: 'hv:find', query: findQuery, step: 0 });
    }, [loaded, findQuery, postToIframe]);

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
          return;
        }

        if (
          data.type === 'hv:find-result' &&
          typeof data.total === 'number' &&
          typeof data.index === 'number'
        ) {
          setFindStatus({ index: data.index, total: data.total });
          return;
        }

        if (data.type === 'hv:csp-blocked' && typeof data.count === 'number') {
          setBlockedCount(data.count);
          return;
        }

        if (data.type === 'hv:scroll' && typeof data.ratio === 'number' && docKey) {
          rememberScroll(docKey, data.ratio);
        }
      };
      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, [docKey]);

    const stepZoom = (delta: number) => {
      const idx = ZOOM_STEPS.indexOf(zoomPct as (typeof ZOOM_STEPS)[number]);
      const baseIdx = idx === -1 ? 1 : idx;
      const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, baseIdx + delta));
      setZoomPct(ZOOM_STEPS[nextIdx]);
    };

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
        className={`relative h-full w-full overflow-hidden ${className}`}
        style={{ background: '#ffffff' }}
      >
        {!loaded && (
          <div
            className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-150"
            style={{ background: 'var(--hv-bg)' }}
          />
        )}

        {/* Quiet in-page find bar */}
        {findOpen && (
          <div
            className="absolute inset-x-3 top-2.5 z-20 mx-auto flex h-12 max-w-md items-center gap-1.5 rounded-2xl border px-3 shadow-lg"
            style={{
              background: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            <Search className="h-4 w-4 shrink-0 opacity-55" />
            <input
              ref={findInputRef}
              autoFocus
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  postToIframe({ type: 'hv:find', query: findQuery, step: e.shiftKey ? -1 : 1 });
                } else if (e.key === 'Escape') {
                  setFindQuery('');
                  setFindOpen(false);
                }
              }}
              placeholder="页内查找…"
              className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            />
            {findQuery && (
              <span className="tabular-nums text-[13px]" style={{ color: 'var(--hv-text-muted)' }}>
                {findStatus.total > 0 ? `${findStatus.index}/${findStatus.total}` : '0/0'}
              </span>
            )}
            <button
              type="button"
              aria-label="上一个匹配"
              onClick={() => postToIframe({ type: 'hv:find', query: findQuery, step: -1 })}
              className="flex h-9 w-9 items-center justify-center rounded-lg opacity-75 hover:opacity-100"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="下一个匹配"
              onClick={() => postToIframe({ type: 'hv:find', query: findQuery, step: 1 })}
              className="flex h-9 w-9 items-center justify-center rounded-lg opacity-75 hover:opacity-100"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="关闭页内查找"
              onClick={() => {
                setFindQuery('');
                setFindOpen(false);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-lg opacity-75 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div
          className="h-full w-full overflow-auto"
          style={{ WebkitOverflowScrolling: 'touch' }}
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
              onLoad={() => setLoaded(true)}
              className="h-full w-full border-0 bg-white"
            />
          </div>
        </div>

        {/* Comfortable bottom-right reader tools anchored inside the frame */}
        <div className="pointer-events-auto absolute bottom-3.5 right-3.5 z-20 flex items-center gap-1.5">
          {toolsOpen && (
            <div
              className="flex items-center gap-1 rounded-full border px-2 py-1 shadow-lg"
              style={{
                background: 'var(--hv-surface)',
                borderColor: 'var(--hv-border)',
                color: 'var(--hv-text)',
              }}
            >
              <button
                type="button"
                aria-label="页内查找"
                onClick={() => setFindOpen((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-full opacity-80 hover:opacity-100"
              >
                <Search className="h-[18px] w-[18px]" />
              </button>
              <button
                type="button"
                aria-label="缩小页面"
                disabled={zoomPct <= ZOOM_STEPS[0]}
                onClick={() => stepZoom(-1)}
                className="flex h-10 w-10 items-center justify-center rounded-full opacity-80 hover:opacity-100 disabled:opacity-30"
              >
                <Minus className="h-[18px] w-[18px]" />
              </button>
              <span className="min-w-[40px] text-center text-[13px] font-medium tabular-nums">
                {zoomPct}%
              </span>
              <button
                type="button"
                aria-label="放大页面"
                disabled={zoomPct >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                onClick={() => stepZoom(1)}
                className="flex h-10 w-10 items-center justify-center rounded-full opacity-80 hover:opacity-100 disabled:opacity-30"
              >
                <Plus className="h-[18px] w-[18px]" />
              </button>
              <button
                type="button"
                aria-label="暗夜阅读滤镜"
                onClick={() => setNightFilter((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-full transition-colors"
                style={
                  nightFilter
                    ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                    : { opacity: 0.8 }
                }
              >
                <Moon className="h-[18px] w-[18px]" />
              </button>
            </div>
          )}
          <button
            type="button"
            aria-label="阅读辅助工具"
            onClick={() => setToolsOpen((v) => !v)}
            className="flex h-11 w-11 items-center justify-center rounded-full border shadow-md transition-opacity opacity-85 hover:opacity-100"
            style={{
              background: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            {toolsOpen ? <X className="h-5 w-5" /> : <SlidersHorizontal className="h-5 w-5" />}
          </button>
        </div>

        {blockedCount > 0 && (
          <div
            className="absolute bottom-3.5 left-3.5 z-20 flex min-h-[38px] items-center gap-2 rounded-full border px-3.5 py-1.5 text-[13px] shadow-md"
            style={{
              background: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text-muted)',
            }}
          >
            <span>已拦截 {blockedCount} 项离线外链资源</span>
            {onSwitchCompatibleMode && (
              <button
                type="button"
                onClick={onSwitchCompatibleMode}
                className="font-semibold underline underline-offset-2"
                style={{ color: 'var(--hv-text)' }}
              >
                允许加载
              </button>
            )}
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setBlockedCount(0)}
              className="flex h-7 w-7 items-center justify-center opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {copiedNotice && (
          <div
            className="fixed bottom-16 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-[14px] font-medium shadow-lg"
            style={{ background: '#18181b', color: '#ffffff' }}
          >
            <Check className="h-4 w-4 text-emerald-400" />
            已复制到剪贴板
          </div>
        )}

        {pendingUrl && (
          <div
            className="fixed inset-x-4 bottom-8 z-50 mx-auto flex max-w-md items-center gap-2.5 rounded-2xl border px-4 py-3 shadow-2xl"
            style={{
              background: 'var(--hv-surface)',
              borderColor: 'var(--hv-border)',
              color: 'var(--hv-text)',
            }}
          >
            <ExternalLink className="h-5 w-5 shrink-0 opacity-65" />
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">打开外部链接？</div>
              <div className="truncate text-[13px]" style={{ color: 'var(--hv-text-muted)' }}>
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
              className="min-h-[38px] rounded-xl px-4 text-[14px] font-medium"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              打开
            </button>
            <button
              type="button"
              aria-label="取消"
              onClick={() => setPendingUrl(null)}
              className="flex h-10 w-10 items-center justify-center rounded-xl opacity-70 hover:opacity-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>
    );
  }
);

SandboxFrame.displayName = 'SandboxFrame';
