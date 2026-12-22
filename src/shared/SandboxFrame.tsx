import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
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
  hideFloatingTools?: boolean;
  onHideFloatingTools?: () => void;
  findTriggerNonce?: number;
  onOpenExternalUrl?: (url: string) => void;
  onSwitchCompatibleMode?: () => void;
}

const SRCDOC_MAX_CHARS = 1_500_000;
const SOFT_LIMIT_CHARS = 40_000_000;
const ZOOM_STEPS = [75, 85, 100, 115, 130, 150, 200, 250, 300] as const;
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
  ({
    docKey,
    html,
    title,
    viewportMode,
    className = '',
    hideFloatingTools = false,
    onHideFloatingTools,
    findTriggerNonce,
    onOpenExternalUrl,
    onSwitchCompatibleMode,
  }) => {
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
    const [zoomPillVisible, setZoomPillVisible] = useState(false);
    const [nightFilter, setNightFilter] = useState(false);
    const [blockedCount, setBlockedCount] = useState(0);
    const copyTimerRef = useRef<number | null>(null);
    const zoomPillTimerRef = useRef<number | null>(null);
    const zoomPctRef = useRef<number>(100);
    zoomPctRef.current = zoomPct;
    const prevFindTriggerRef = useRef<number>(findTriggerNonce ?? 0);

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

    const scheduleZoomPillHide = useCallback((delayMs = 1400) => {
      if (zoomPillTimerRef.current !== null) {
        window.clearTimeout(zoomPillTimerRef.current);
      }
      zoomPillTimerRef.current = window.setTimeout(() => {
        zoomPillTimerRef.current = null;
        setZoomPillVisible(false);
      }, delayMs);
    }, []);

    const applyUiZoom = useCallback(
      (nextPct: number, showPill = false) => {
        const clamped = Math.max(50, Math.min(350, Math.round(nextPct)));
        zoomPctRef.current = clamped;
        setZoomPct(clamped);
        postToIframe({ type: 'hv:set-zoom', zoom: clamped / 100 });
        if (showPill) {
          setZoomPillVisible(true);
          scheduleZoomPillHide(1000);
        }
      },
      [postToIframe, scheduleZoomPillHide]
    );

    useEffect(() => {
      setForceRenderLarge(false);
      setLoaded(false);
      setBlockedCount(0);
      setFindStatus({ index: 0, total: 0 });
      setFindQuery('');
      setFindOpen(false);
      zoomPctRef.current = 100;
      setZoomPct(100);
      setZoomPillVisible(false);
      if (zoomPillTimerRef.current !== null) {
        window.clearTimeout(zoomPillTimerRef.current);
        zoomPillTimerRef.current = null;
      }
    }, [html]);

    useEffect(() => {
      if (hideFloatingTools) {
        setToolsOpen(false);
      }
    }, [hideFloatingTools]);

    useEffect(() => {
      if (findTriggerNonce && findTriggerNonce !== prevFindTriggerRef.current) {
        prevFindTriggerRef.current = findTriggerNonce;
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
      }
    }, [findTriggerNonce]);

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
          if (!hideFloatingTools) setToolsOpen(true);
          setFindOpen(true);
          requestAnimationFrame(() => {
            findInputRef.current?.focus();
            findInputRef.current?.select();
          });
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [hideFloatingTools]);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        if (zoomPillTimerRef.current !== null) window.clearTimeout(zoomPillTimerRef.current);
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

    // Sync initial zoom once iframe loads (subsequent UI changes post directly via applyUiZoom)
    useEffect(() => {
      if (!loaded) return;
      if (zoomPctRef.current !== 100) {
        postToIframe({ type: 'hv:set-zoom', zoom: zoomPctRef.current / 100 });
      }
    }, [loaded, postToIframe]);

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

        if (data.type === 'hv:zoom-changed' && typeof data.zoom === 'number' && Number.isFinite(data.zoom)) {
          const pct = Math.max(50, Math.min(350, Math.round(data.zoom * 100)));
          zoomPctRef.current = pct;
          setZoomPct(pct);
          setZoomPillVisible(true);
          if (zoomPillTimerRef.current !== null) {
            window.clearTimeout(zoomPillTimerRef.current);
            zoomPillTimerRef.current = null;
          }
          if (!data.gesturing) {
            scheduleZoomPillHide(1400);
          }
          return;
        }

        if (data.type === 'hv:scroll' && typeof data.ratio === 'number' && docKey) {
          rememberScroll(docKey, data.ratio);
        }
      };
      window.addEventListener('message', handleMessage);
      return () => window.removeEventListener('message', handleMessage);
    }, [docKey, scheduleZoomPillHide]);

    const stepZoom = (delta: number) => {
      const current = zoomPctRef.current;
      let next: number;
      if (delta > 0) {
        const found = ZOOM_STEPS.find((s) => s > current);
        next = found ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
      } else {
        let found: number = ZOOM_STEPS[0];
        for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
          if (ZOOM_STEPS[i] < current) {
            found = ZOOM_STEPS[i];
            break;
          }
        }
        next = found;
      }
      applyUiZoom(next);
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

        {/* Minimal pinch zoom indicator pill */}
        {zoomPillVisible && (
          <button
            type="button"
            disabled={zoomPct === 100}
            onClick={() => applyUiZoom(100, true)}
            aria-label={zoomPct !== 100 ? '重置缩放为 100%' : `当前缩放 ${zoomPct}%`}
            className={`absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium tabular-nums shadow-md backdrop-blur-md transition-all duration-150 ${
              findOpen ? 'top-16' : 'top-3'
            } ${zoomPct !== 100 ? 'cursor-pointer active:scale-95' : 'pointer-events-none'}`}
            style={{
              background: 'rgba(24, 24, 27, 0.72)',
              color: '#ffffff',
            }}
          >
            <span>{zoomPct}%</span>
            {zoomPct !== 100 && <span className="text-[11px] opacity-75">· 重置</span>}
          </button>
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
        {!hideFloatingTools && (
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
                <button
                  type="button"
                  aria-label="重置缩放为 100%"
                  title="点击重置为 100%"
                  onClick={() => applyUiZoom(100)}
                  className="min-w-[42px] text-center text-[13px] font-medium tabular-nums opacity-90 hover:opacity-100"
                >
                  {zoomPct}%
                </button>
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
                {onHideFloatingTools && (
                  <button
                    type="button"
                    aria-label="隐藏右下角悬浮按钮"
                    title="隐藏悬浮按钮"
                    onClick={() => {
                      setToolsOpen(false);
                      onHideFloatingTools();
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-full opacity-75 hover:opacity-100"
                  >
                    <EyeOff className="h-[18px] w-[18px]" />
                  </button>
                )}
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
        )}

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
