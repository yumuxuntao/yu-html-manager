import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
  FileWarning,
  Loader2,
  Minus,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type * as PdfJsTypes from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPdfLoadParams, loadPdfJs } from '../core/doc/pdfParser';
import { BACK_PRIORITY, useBackHandler } from './useBackHandler';

export interface PdfViewerProps {
  docKey?: string;
  bytes: Uint8Array;
  title: string;
  className?: string;
  hideFloatingTools?: boolean;
  onHideFloatingTools?: () => void;
  findTriggerNonce?: number;
  onPageCountResolved?: (pageCount: number) => void;
  onOpenWithExternalApp?: () => void;
  onZoomedChange?: (zoomed: boolean) => void;
}

type PdfJsModule = typeof PdfJsTypes;
type PdfDocumentProxy = PdfJsTypes.PDFDocumentProxy;
type PdfRenderTask = PdfJsTypes.RenderTask;

interface PageNaturalSize {
  width: number;
  height: number;
}

interface SearchMatchRect {
  /** Normalized 0..1 coordinates relative to page width & height */
  left: number;
  top: number;
  width: number;
  height: number;
}

interface SearchMatch {
  pageNum: number;
  rects: SearchMatchRect[];
}

interface CachedPageTextItem {
  str: string;
  /** Normalized 0..1 bounding box in top-left page coordinates */
  left: number;
  top: number;
  width: number;
  height: number;
}

const ZOOM_STEPS = [100, 125, 150, 200, 250, 300, 400] as const;
const MIN_PINCH_ZOOM = 100;
const MAX_PINCH_ZOOM = 400;
const RB_MIN_ZOOM = 86;
const RB_MAX_ZOOM = 440;
const SPRING_DURATION_MS = 220;
const SPRING_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EVICT_PAGE_DISTANCE = 8;

function applyPdfZoomRubberband(rawZoom: number): number {
  if (rawZoom >= MIN_PINCH_ZOOM && rawZoom <= MAX_PINCH_ZOOM) return rawZoom;
  if (rawZoom < MIN_PINCH_ZOOM) {
    const o = MIN_PINCH_ZOOM - rawZoom;
    return Math.max(RB_MIN_ZOOM, MIN_PINCH_ZOOM - ((MIN_PINCH_ZOOM - RB_MIN_ZOOM) * o) / (o + 35));
  }
  const hi = rawZoom - MAX_PINCH_ZOOM;
  return Math.min(RB_MAX_ZOOM, MAX_PINCH_ZOOM + ((RB_MAX_ZOOM - MAX_PINCH_ZOOM) * hi) / (hi + 120));
}

function isPdfInteractiveTarget(target: EventTarget | null): boolean {
  const node = target as Node | null;
  const el = node && node.nodeType === 3 ? node.parentElement : (node as HTMLElement | null);
  if (!el || el.nodeType !== 1) return false;
  return Boolean(el.closest('a,button,input,textarea,select,label,summary,[role="button"],[contenteditable]'));
}

interface PinchRestoreTarget {
  anchorPageNum: number | null;
  pageFracX: number;
  pageFracY: number;
  contentFracX: number;
  contentFracY: number;
  lastViewX: number;
  lastViewY: number;
}
const MAX_SCROLL_MEMORY = 60;
const DEFAULT_PAGE_SIZE: PageNaturalSize = { width: 595, height: 842 };

const pdfScrollMemory = new Map<string, number>();

function rememberPdfScroll(key: string, ratio: number): void {
  if (!key || !Number.isFinite(ratio)) return;
  const clamped = Math.max(0, Math.min(1, ratio));
  if (pdfScrollMemory.has(key)) pdfScrollMemory.delete(key);
  pdfScrollMemory.set(key, clamped);
  if (pdfScrollMemory.size > MAX_SCROLL_MEMORY) {
    const oldest = pdfScrollMemory.keys().next().value;
    if (oldest !== undefined) pdfScrollMemory.delete(oldest);
  }
}

function isCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'RenderingCancelledException' || name === 'AbortException';
}

function describePdfLoadError(err: unknown): { title: string; detail: string } {
  const name = (err as { name?: string } | null)?.name ?? '';
  const message = (err as { message?: string } | null)?.message ?? '';
  if (name === 'PasswordException' || /password/i.test(message)) {
    return {
      title: '该 PDF 已受密码保护',
      detail: '离线内置阅读器暂不支持输入密码解密，可使用系统其他应用打开查看。',
    };
  }
  return {
    title: 'PDF 无法渲染',
    detail: '文件可能已损坏、不完整或包含暂不支持的编码格式，可尝试用其他应用打开。',
  };
}

export const PdfViewer: React.FC<PdfViewerProps> = memo(
  ({
    docKey,
    bytes,
    title,
    className = '',
    hideFloatingTools = false,
    onHideFloatingTools,
    findTriggerNonce,
    onPageCountResolved,
    onOpenWithExternalApp,
    onZoomedChange,
  }) => {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const findInputRef = useRef<HTMLInputElement | null>(null);
    const pageInputRef = useRef<HTMLInputElement | null>(null);

    const onPageCountRef = useRef(onPageCountResolved);
    onPageCountRef.current = onPageCountResolved;

    const pdfDocRef = useRef<PdfDocumentProxy | null>(null);
    const pdfJsRef = useRef<PdfJsModule | null>(null);
    const pageElMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
    const renderTasksRef = useRef<Map<number, PdfRenderTask>>(new Map());
    const renderedKeyRef = useRef<Map<number, string>>(new Map());
    const visiblePagesRef = useRef<Set<number>>(new Set());
    const textCacheRef = useRef<Map<number, CachedPageTextItem[]>>(new Map());
    const scrollRestoredForKeyRef = useRef<string | null>(null);
    const searchSeqRef = useRef(0);

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<{ title: string; detail: string } | null>(null);
    const [pageCount, setPageCount] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    const [activePages, setActivePages] = useState<number[]>([1, 2]);
    const [pageSizes, setPageSizes] = useState<Record<number, PageNaturalSize>>({});
    const [defaultPageSize, setDefaultPageSize] = useState<PageNaturalSize>(DEFAULT_PAGE_SIZE);
    const [containerWidth, setContainerWidth] = useState<number>(360);

    // Reader toolbar states
    const [zoomPct, setZoomPct] = useState<number>(100);
    const [pinchCommitNonce, setPinchCommitNonce] = useState(0);
    const [nightFilter, setNightFilter] = useState(false);
    const [toolsOpen, setToolsOpen] = useState(false);
    const [pageJumpOpen, setPageJumpOpen] = useState(false);
    const [pageJumpInput, setPageJumpInput] = useState('1');

    const zoomPctRef = useRef<number>(100);
    zoomPctRef.current = zoomPct;
    const onZoomedChangeRef = useRef(onZoomedChange);
    onZoomedChangeRef.current = onZoomedChange;
    const lastReportedZoomedRef = useRef<boolean>(false);
    const springTimerRef = useRef<number | null>(null);
    const pendingPinchRestoreRef = useRef<PinchRestoreTarget | null>(null);
    const prevFindTriggerRef = useRef<number>(findTriggerNonce ?? 0);

    const isZoomed = zoomPct > MIN_PINCH_ZOOM;

    // In-page cross-page search states
    const [findOpen, setFindOpen] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [searching, setSearching] = useState(false);
    const [matches, setMatches] = useState<SearchMatch[]>([]);
    const [activeMatchIdx, setActiveMatchIdx] = useState<number>(-1);

    useBackHandler(
      findOpen,
      () => {
        setFindQuery('');
        setFindOpen(false);
      },
      BACK_PRIORITY.SHEET
    );
    useBackHandler(pageJumpOpen, () => setPageJumpOpen(false), BACK_PRIORITY.SHEET);

    const cancelAllRenderTasks = useCallback(() => {
      renderTasksRef.current.forEach((task) => {
        try {
          task.cancel();
        } catch {
          // Ignore already completed render tasks
        }
      });
      renderTasksRef.current.clear();
    }, []);

    // Track scroll container width for responsive fit-to-width rendering
    const hasLoadError = Boolean(loadError);
    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      const updateWidth = () => {
        const w = Math.max(260, Math.floor(el.clientWidth - 24));
        setContainerWidth(w);
      };
      updateWidth();

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(updateWidth);
        ro.observe(el);
        return () => ro.disconnect();
      }
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }, [hasLoadError]);

    // Load PDF document when bytes change, with full cancellation & destroy cleanup
    useEffect(() => {
      let disposed = false;
      let loadingTask: ReturnType<PdfJsModule['getDocument']> | null = null;
      let loadedDoc: PdfDocumentProxy | null = null;

      cancelAllRenderTasks();
      renderedKeyRef.current.clear();
      visiblePagesRef.current.clear();
      textCacheRef.current.clear();
      scrollRestoredForKeyRef.current = null;
      searchSeqRef.current++;

      setLoading(true);
      setLoadError(null);
      setPageCount(0);
      setCurrentPage(1);
      setActivePages([1, 2]);
      setPageSizes({});
      setDefaultPageSize(DEFAULT_PAGE_SIZE);
      setMatches([]);
      setActiveMatchIdx(-1);
      setFindQuery('');
      setFindOpen(false);
      setPageJumpOpen(false);
      zoomPctRef.current = 100;
      setZoomPct(100);
      pendingPinchRestoreRef.current = null;
      if (springTimerRef.current !== null) {
        window.clearTimeout(springTimerRef.current);
        springTimerRef.current = null;
      }

      (async () => {
        try {
          const pdfjs = await loadPdfJs();
          if (disposed) return;
          pdfJsRef.current = pdfjs;

          loadingTask = pdfjs.getDocument(buildPdfLoadParams(bytes));
          const doc = await loadingTask.promise;
          if (disposed) {
            await doc.destroy().catch(() => {});
            return;
          }
          loadedDoc = doc;
          pdfDocRef.current = doc;

          const count = doc.numPages || 0;
          if (count > 0) {
            try {
              const p1 = await doc.getPage(1);
              if (!disposed) {
                const vp = p1.getViewport({ scale: 1 });
                if (vp.width > 0 && vp.height > 0) {
                  const s = { width: vp.width, height: vp.height };
                  setDefaultPageSize(s);
                  setPageSizes({ 1: s });
                }
              }
              p1.cleanup();
            } catch {
              // Keep default A4 aspect ratio if page 1 probe fails
            }
          }

          if (disposed) return;
          setPageCount(count);
          setActivePages(count > 1 ? [1, 2] : count === 1 ? [1] : []);
          setLoading(false);
          onPageCountRef.current?.(count);
        } catch (err) {
          if (disposed || isCancelledError(err)) return;
          setLoading(false);
          setLoadError(describePdfLoadError(err));
        }
      })();

      return () => {
        disposed = true;
        cancelAllRenderTasks();
        renderedKeyRef.current.clear();
        pdfDocRef.current = null;
        if (loadedDoc) {
          void loadedDoc.destroy().catch(() => {});
        } else if (loadingTask) {
          void loadingTask.destroy().catch(() => {});
        }
      };
    }, [bytes, cancelAllRenderTasks]);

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

    useEffect(() => {
      if (lastReportedZoomedRef.current !== isZoomed) {
        lastReportedZoomedRef.current = isZoomed;
        onZoomedChangeRef.current?.(isZoomed);
      }
    }, [isZoomed]);

    useEffect(() => {
      return () => {
        if (springTimerRef.current !== null) {
          window.clearTimeout(springTimerRef.current);
          springTimerRef.current = null;
        }
        if (lastReportedZoomedRef.current) {
          lastReportedZoomedRef.current = false;
          onZoomedChangeRef.current?.(false);
        }
      };
    }, []);

    // Restore scroll anchor & clear GPU preview transform synchronously after zoomPct layout updates
    useLayoutEffect(() => {
      const pending = pendingPinchRestoreRef.current;
      if (!pending) return;
      pendingPinchRestoreRef.current = null;

      const scrollEl = scrollRef.current;
      const contentEl = contentRef.current;
      if (contentEl) {
        contentEl.style.transition = '';
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      }
      if (!scrollEl) return;

      const scrollRect = scrollEl.getBoundingClientRect();
      const anchorEl =
        pending.anchorPageNum !== null ? pageElMapRef.current.get(pending.anchorPageNum) : undefined;
      if (anchorEl) {
        const pageRect = anchorEl.getBoundingClientRect();
        const curFocalViewX = pageRect.left - scrollRect.left + pending.pageFracX * pageRect.width;
        const curFocalViewY = pageRect.top - scrollRect.top + pending.pageFracY * pageRect.height;
        scrollEl.scrollLeft = Math.max(0, Math.round(scrollEl.scrollLeft + curFocalViewX - pending.lastViewX));
        scrollEl.scrollTop = Math.max(0, Math.round(scrollEl.scrollTop + curFocalViewY - pending.lastViewY));
      } else if (contentEl) {
        const contentRect = contentEl.getBoundingClientRect();
        const curFocalViewX = contentRect.left - scrollRect.left + pending.contentFracX * contentRect.width;
        const curFocalViewY = contentRect.top - scrollRect.top + pending.contentFracY * contentRect.height;
        scrollEl.scrollLeft = Math.max(0, Math.round(scrollEl.scrollLeft + curFocalViewX - pending.lastViewX));
        scrollEl.scrollTop = Math.max(0, Math.round(scrollEl.scrollTop + curFocalViewY - pending.lastViewY));
      }
    }, [zoomPct, pinchCommitNonce]);

    // Smooth 60fps GPU-composited two-finger pinch-to-zoom (100% ~ 400%, rubberband + spring) & double-tap (100% <-> 200%)
    useEffect(() => {
      const scrollEl = scrollRef.current;
      const contentEl = contentRef.current;
      if (!scrollEl || !contentEl || hasLoadError || pageCount <= 0) return;

      let active = false;
      let ready = false;
      let moved = false;
      let startDist = 0;
      let startZoom = 100;
      let startViewX = 0;
      let startViewY = 0;
      let lastViewX = 0;
      let lastViewY = 0;
      let originX = 0;
      let originY = 0;
      let anchorPageNum: number | null = null;
      let pageFracX = 0.5;
      let pageFracY = 0.5;
      let contentFracX = 0.5;
      let contentFracY = 0.5;
      let targetZoom = 100;
      let panX = 0;
      let panY = 0;
      let rafId: number | null = null;

      // Non-interactive double-tap tracking
      let tapStartTime = 0;
      let tapStartX = 0;
      let tapStartY = 0;
      let tapMoved = false;
      let tapTarget: EventTarget | null = null;
      let wasMultiTouch = false;
      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      let flushPendingSpring: (() => void) | null = null;

      const clearSpringTimer = () => {
        if (springTimerRef.current !== null) {
          window.clearTimeout(springTimerRef.current);
          springTimerRef.current = null;
        }
        flushPendingSpring = null;
      };

      const clearPreviewStyles = () => {
        contentEl.style.transition = '';
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      };

      const calcDist = (t0: Touch, t1: Touch) =>
        Math.hypot(t1.screenX - t0.screenX, t1.screenY - t0.screenY);

      const captureAnchorAtClientPoint = (clientX: number, clientY: number) => {
        const scrollRect = scrollEl.getBoundingClientRect();
        const contentRect = contentEl.getBoundingClientRect();
        const viewX = clientX - scrollRect.left;
        const viewY = clientY - scrollRect.top;
        const origX = clientX - contentRect.left;
        const origY = clientY - contentRect.top;
        const cFracX = origX / Math.max(1, contentRect.width);
        const cFracY = origY / Math.max(1, contentRect.height);

        let bestPage: number | null = null;
        let pFracX = 0.5;
        let pFracY = 0.5;
        let bestDist = Number.POSITIVE_INFINITY;
        pageElMapRef.current.forEach((node, pNum) => {
          const r = node.getBoundingClientRect();
          const distY = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
          if (distY < bestDist) {
            bestDist = distY;
            bestPage = pNum;
            pFracX = (clientX - r.left) / Math.max(1, r.width);
            pFracY = (clientY - r.top) / Math.max(1, r.height);
          }
        });

        return {
          viewX,
          viewY,
          origX,
          origY,
          cFracX,
          cFracY,
          bestPage,
          pFracX,
          pFracY,
        };
      };

      const initGesture = (t0: Touch, t1: Touch): boolean => {
        const d = calcDist(t0, t1);
        if (d < 10) return false;
        clearSpringTimer();
        if (contentEl.style.transform || contentEl.style.transition) {
          clearPreviewStyles();
        }
        pendingPinchRestoreRef.current = null;

        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const anchor = captureAnchorAtClientPoint(midX, midY);

        startDist = d;
        startZoom = zoomPctRef.current;
        targetZoom = startZoom;
        startViewX = anchor.viewX;
        startViewY = anchor.viewY;
        lastViewX = anchor.viewX;
        lastViewY = anchor.viewY;
        originX = anchor.origX;
        originY = anchor.origY;
        contentFracX = anchor.cFracX;
        contentFracY = anchor.cFracY;
        anchorPageNum = anchor.bestPage;
        pageFracX = anchor.pFracX;
        pageFracY = anchor.pFracY;
        panX = 0;
        panY = 0;

        ready = true;
        return true;
      };

      const applyTransformFrame = () => {
        rafId = null;
        if (!active || !ready) return;
        const liveScale = targetZoom / Math.max(1, startZoom);
        contentEl.style.transition = 'none';
        contentEl.style.willChange = 'transform';
        contentEl.style.transformOrigin = `${originX}px ${originY}px`;
        contentEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${liveScale})`;
      };

      const commitFinalZoom = (
        finalZoom: number,
        restore: PinchRestoreTarget | null,
        sameAsStart: boolean,
        panOffsetX: number,
        panOffsetY: number
      ) => {
        zoomPctRef.current = finalZoom;
        if (sameAsStart) {
          clearPreviewStyles();
          if (panOffsetX !== 0 || panOffsetY !== 0) {
            scrollEl.scrollLeft = Math.max(0, Math.round(scrollEl.scrollLeft - panOffsetX));
            scrollEl.scrollTop = Math.max(0, Math.round(scrollEl.scrollTop - panOffsetY));
          }
          return;
        }
        pendingPinchRestoreRef.current = restore;
        setZoomPct(finalZoom);
        setPinchCommitNonce((n) => n + 1);
      };

      const finishGesture = () => {
        if (!active) return;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        const didMove = moved;
        active = false;
        ready = false;
        moved = false;

        if (!didMove) {
          clearPreviewStyles();
          return;
        }

        const isOvershot = targetZoom < MIN_PINCH_ZOOM || targetZoom > MAX_PINCH_ZOOM;
        const finalZoom = Math.max(
          MIN_PINCH_ZOOM,
          Math.min(MAX_PINCH_ZOOM, Math.round(targetZoom))
        );
        const snapBackToMin = isOvershot && finalZoom === MIN_PINCH_ZOOM;
        const restore: PinchRestoreTarget = {
          anchorPageNum,
          pageFracX,
          pageFracY,
          contentFracX,
          contentFracY,
          lastViewX: snapBackToMin ? startViewX : lastViewX,
          lastViewY: snapBackToMin ? startViewY : lastViewY,
        };

        if (isOvershot) {
          const settledScale = finalZoom / Math.max(1, startZoom);
          const springPanX = snapBackToMin ? 0 : panX;
          const springPanY = snapBackToMin ? 0 : panY;
          contentEl.style.willChange = 'transform';
          contentEl.style.transformOrigin = `${originX}px ${originY}px`;
          contentEl.style.transition = `transform ${SPRING_DURATION_MS}ms ${SPRING_EASE}`;
          contentEl.style.transform = `translate3d(${springPanX}px, ${springPanY}px, 0) scale(${settledScale})`;
          clearSpringTimer();
          const runCommit = () => {
            springTimerRef.current = null;
            flushPendingSpring = null;
            commitFinalZoom(
              finalZoom,
              restore,
              finalZoom === startZoom,
              springPanX,
              springPanY
            );
          };
          flushPendingSpring = runCommit;
          springTimerRef.current = window.setTimeout(runCommit, SPRING_DURATION_MS);
          return;
        }

        commitFinalZoom(finalZoom, restore, finalZoom === startZoom, panX, panY);
      };

      const triggerDoubleTapZoom = (clientX: number, clientY: number) => {
        clearSpringTimer();
        clearPreviewStyles();
        pendingPinchRestoreRef.current = null;

        const baseZoom = zoomPctRef.current;
        const nextZoom = baseZoom <= 105 ? 200 : 100;
        if (nextZoom === baseZoom) return;

        const anchor = captureAnchorAtClientPoint(clientX, clientY);
        const scaleRatio = nextZoom / Math.max(1, baseZoom);
        const scrollRect = scrollEl.getBoundingClientRect();
        const contentRect = contentEl.getBoundingClientRect();
        let targetTx = 0;
        if (nextZoom === MIN_PINCH_ZOOM) {
          const contentCenterX = contentRect.width / 2;
          const scaledCenterViewX =
            contentRect.left - scrollRect.left + anchor.origX + (contentCenterX - anchor.origX) * scaleRatio;
          targetTx = scrollRect.width / 2 - scaledCenterViewX;
        }
        const restore: PinchRestoreTarget = {
          anchorPageNum: anchor.bestPage,
          pageFracX: anchor.pFracX,
          pageFracY: anchor.pFracY,
          contentFracX: anchor.cFracX,
          contentFracY: anchor.cFracY,
          lastViewX: nextZoom === MIN_PINCH_ZOOM ? scrollRect.width / 2 : anchor.viewX,
          lastViewY: anchor.viewY,
        };

        contentEl.style.willChange = 'transform';
        contentEl.style.transformOrigin = `${anchor.origX}px ${anchor.origY}px`;
        contentEl.style.transition = 'none';
        contentEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
        void contentEl.getBoundingClientRect();
        contentEl.style.transition = `transform ${SPRING_DURATION_MS}ms ${SPRING_EASE}`;
        contentEl.style.transform = `translate3d(${targetTx}px, 0, 0) scale(${scaleRatio})`;

        const runCommit = () => {
          springTimerRef.current = null;
          flushPendingSpring = null;
          commitFinalZoom(nextZoom, restore, false, 0, 0);
        };
        flushPendingSpring = runCommit;
        springTimerRef.current = window.setTimeout(runCommit, SPRING_DURATION_MS);
      };

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          wasMultiTouch = true;
          lastTapTime = 0;
          active = true;
          ready = false;
          moved = false;
          initGesture(e.touches[0], e.touches[1]);
        } else if (e.touches.length === 1) {
          if (active) {
            finishGesture();
            return;
          }
          if (flushPendingSpring) {
            const flush = flushPendingSpring;
            clearSpringTimer();
            flush();
          }
          wasMultiTouch = false;
          const t = e.touches[0];
          tapStartTime = performance.now();
          tapStartX = t.clientX;
          tapStartY = t.clientY;
          tapMoved = false;
          tapTarget = e.target;
        } else if (active) {
          wasMultiTouch = true;
          finishGesture();
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 1 && !active) {
          const t = e.touches[0];
          if (Math.hypot(t.clientX - tapStartX, t.clientY - tapStartY) >= 8) {
            tapMoved = true;
          }
          return;
        }
        if (e.touches.length !== 2) return;
        if (e.cancelable) e.preventDefault();
        if (!active) {
          active = true;
          ready = false;
          moved = false;
        }
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        if (!ready && !initGesture(t0, t1)) return;

        const d = calcDist(t0, t1);
        if (d < 4) return;
        const rawZoom = startZoom * (d / startDist);
        const nextZoom = applyPdfZoomRubberband(rawZoom);
        if (!moved && Math.abs(d - startDist) < 3 && Math.abs(nextZoom - startZoom) < 0.5) return;

        const scrollRect = scrollEl.getBoundingClientRect();
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        moved = true;
        targetZoom = nextZoom;
        lastViewX = midX - scrollRect.left;
        lastViewY = midY - scrollRect.top;
        panX = lastViewX - startViewX;
        panY = lastViewY - startViewY;

        if (rafId === null) {
          rafId = requestAnimationFrame(applyTransformFrame);
        }
      };

      const onTouchEnd = (e: TouchEvent) => {
        if (active && e.touches.length < 2) {
          finishGesture();
          return;
        }
        if (e.touches.length === 0) {
          if (!tapMoved && !wasMultiTouch) {
            const now = performance.now();
            if (now - tapStartTime < 300 && !isPdfInteractiveTarget(tapTarget)) {
              if (
                lastTapTime > 0 &&
                now - lastTapTime < 260 &&
                Math.hypot(tapStartX - lastTapX, tapStartY - lastTapY) < 28
              ) {
                lastTapTime = 0;
                triggerDoubleTapZoom(tapStartX, tapStartY);
              } else {
                lastTapTime = now;
                lastTapX = tapStartX;
                lastTapY = tapStartY;
              }
            }
          }
          wasMultiTouch = false;
        }
      };

      const onTouchCancel = () => {
        if (active) finishGesture();
        wasMultiTouch = false;
      };

      scrollEl.addEventListener('touchstart', onTouchStart, { passive: true });
      scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
      scrollEl.addEventListener('touchend', onTouchEnd, { passive: true });
      scrollEl.addEventListener('touchcancel', onTouchCancel, { passive: true });

      return () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        clearSpringTimer();
        clearPreviewStyles();
        scrollEl.removeEventListener('touchstart', onTouchStart);
        scrollEl.removeEventListener('touchmove', onTouchMove);
        scrollEl.removeEventListener('touchend', onTouchEnd);
        scrollEl.removeEventListener('touchcancel', onTouchCancel);
      };
    }, [hasLoadError, pageCount]);

    // Keyboard shortcut Ctrl/Cmd + F for in-PDF search
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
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

    // Restore remembered scroll ratio for this docKey once pages mount
    useEffect(() => {
      if (!docKey || pageCount <= 0 || loading) return;
      if (scrollRestoredForKeyRef.current === docKey) return;
      scrollRestoredForKeyRef.current = docKey;

      const savedRatio = pdfScrollMemory.get(docKey);
      if (!savedRatio || savedRatio <= 0.01) return;

      const el = scrollRef.current;
      if (!el) return;
      const raf = requestAnimationFrame(() => {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        if (maxScroll > 0) {
          el.scrollTop = Math.round(savedRatio * maxScroll);
        }
      });
      return () => cancelAnimationFrame(raf);
    }, [docKey, pageCount, loading]);

    // Persist reading scroll position
    const handleScroll = useCallback(() => {
      const el = scrollRef.current;
      if (!el || !docKey) return;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll > 0) {
        rememberPdfScroll(docKey, el.scrollTop / maxScroll);
      }
    }, [docKey]);

    // IntersectionObserver for lazy rendering (visible ±1) and page tracking
    useEffect(() => {
      const root = scrollRef.current;
      if (!root || pageCount <= 0 || typeof IntersectionObserver === 'undefined') return;

      const observer = new IntersectionObserver(
        (entries) => {
          const visible = visiblePagesRef.current;
          for (const entry of entries) {
            const pAttr = (entry.target as HTMLElement).dataset.pageNum;
            const p = pAttr ? Number(pAttr) : 0;
            if (!p) continue;
            if (entry.isIntersecting) {
              visible.add(p);
            } else {
              visible.delete(p);
            }
          }

          if (visible.size === 0) return;
          const sorted = Array.from(visible).sort((a, b) => a - b);
          const anchor = sorted[0];
          setCurrentPage(anchor);

          const nextSet = new Set<number>();
          for (const p of sorted) {
            if (p - 1 >= 1) nextSet.add(p - 1);
            nextSet.add(p);
            if (p + 1 <= pageCount) nextSet.add(p + 1);
          }
          const nextArr = Array.from(nextSet).sort((a, b) => a - b);
          setActivePages((prev) => {
            if (prev.length === nextArr.length && prev.every((v, idx) => v === nextArr[idx])) {
              return prev;
            }
            return nextArr;
          });
        },
        {
          root,
          rootMargin: '240px 0px 240px 0px',
          threshold: [0, 0.15, 0.5],
        }
      );

      pageElMapRef.current.forEach((node) => observer.observe(node));
      return () => observer.disconnect();
    }, [pageCount]);

    const computePageDisplayBox = useCallback(
      (pageNum: number): { cssWidth: number; cssHeight: number; scale: number } => {
        const natural = pageSizes[pageNum] ?? defaultPageSize;
        const maxFitWidth = Math.min(containerWidth, 920);
        const fitScale = maxFitWidth / Math.max(1, natural.width);
        const scale = fitScale * (zoomPct / 100);
        return {
          cssWidth: Math.max(120, Math.round(natural.width * scale)),
          cssHeight: Math.max(120, Math.round(natural.height * scale)),
          scale,
        };
      },
      [pageSizes, defaultPageSize, containerWidth, zoomPct]
    );

    // Render active pages onto HiDPI canvases and recycle distant canvases (>8 pages away)
    useEffect(() => {
      const doc = pdfDocRef.current;
      if (!doc || pageCount <= 0) return;

      const activeSet = new Set(activePages);

      // 1) Recycle far-away canvases (> 8 pages from currentPage) to free mobile memory
      renderedKeyRef.current.forEach((_, p) => {
        if (!activeSet.has(p) && Math.abs(p - currentPage) > EVICT_PAGE_DISTANCE) {
          const running = renderTasksRef.current.get(p);
          if (running) {
            try {
              running.cancel();
            } catch {
              // Ignore
            }
            renderTasksRef.current.delete(p);
          }
          const canvas = canvasMapRef.current.get(p);
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
          renderedKeyRef.current.delete(p);
        }
      });

      // Cancel in-flight render tasks for pages that scrolled out of activeSet
      Array.from(renderTasksRef.current.entries()).forEach(([p, task]) => {
        if (!activeSet.has(p)) {
          try {
            task.cancel();
          } catch {
            // Ignore
          }
          renderTasksRef.current.delete(p);
        }
      });

      let cancelled = false;
      const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

      const renderPage = async (pageNum: number) => {
        const canvas = canvasMapRef.current.get(pageNum);
        if (!canvas || cancelled) return;

        const { cssWidth, cssHeight } = computePageDisplayBox(pageNum);
        const renderKey = `${cssWidth}x${cssHeight}@${dpr}`;
        if (renderedKeyRef.current.get(pageNum) === renderKey) return;

        // Cancel any previous in-flight render task for this page
        const prevTask = renderTasksRef.current.get(pageNum);
        if (prevTask) {
          try {
            prevTask.cancel();
          } catch {
            // Ignore
          }
          renderTasksRef.current.delete(pageNum);
        }

        let page: Awaited<ReturnType<PdfDocumentProxy['getPage']>> | null = null;
        let renderTask: PdfRenderTask | null = null;
        try {
          page = await doc.getPage(pageNum);
          if (cancelled || pdfDocRef.current !== doc) {
            return;
          }

          const baseVp = page.getViewport({ scale: 1 });
          if (baseVp.width > 0 && baseVp.height > 0) {
            setPageSizes((prev) => {
              const existing = prev[pageNum];
              if (
                existing &&
                Math.abs(existing.width - baseVp.width) < 1 &&
                Math.abs(existing.height - baseVp.height) < 1
              ) {
                return prev;
              }
              return { ...prev, [pageNum]: { width: baseVp.width, height: baseVp.height } };
            });
          }

          const effectiveFitWidth = Math.min(containerWidth, 920);
          const actualScale = (effectiveFitWidth / Math.max(1, baseVp.width)) * (zoomPct / 100);
          const renderViewport = page.getViewport({ scale: actualScale * dpr });
          const targetCssW = Math.max(120, Math.round(baseVp.width * actualScale));
          const targetCssH = Math.max(120, Math.round(baseVp.height * actualScale));
          const actualRenderKey = `${targetCssW}x${targetCssH}@${dpr}`;

          const targetCanvas = canvasMapRef.current.get(pageNum);
          if (!targetCanvas || cancelled || pdfDocRef.current !== doc) {
            return;
          }

          targetCanvas.width = Math.max(1, Math.floor(renderViewport.width));
          targetCanvas.height = Math.max(1, Math.floor(renderViewport.height));

          const ctx = targetCanvas.getContext('2d', { alpha: false });
          if (!ctx) {
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

          renderTask = page.render({
            canvasContext: ctx,
            viewport: renderViewport,
          });
          renderTasksRef.current.set(pageNum, renderTask);

          await renderTask.promise;
          if (!cancelled && renderTasksRef.current.get(pageNum) === renderTask) {
            renderedKeyRef.current.set(pageNum, actualRenderKey);
          }
        } catch (err) {
          if (!isCancelledError(err)) {
            // Non-fatal single-page render error
          }
        } finally {
          if (renderTask && renderTasksRef.current.get(pageNum) === renderTask) {
            renderTasksRef.current.delete(pageNum);
          }
          if (page) {
            try {
              page.cleanup();
            } catch {
              // Ignore cleanup error
            }
          }
        }
      };

      for (const p of activePages) {
        void renderPage(p);
      }

      return () => {
        cancelled = true;
      };
    }, [activePages, currentPage, pageCount, containerWidth, zoomPct, computePageDisplayBox]);

    // Jump to a specific 1-based page number
    const scrollToPage = useCallback(
      (targetPage: number, smooth = false) => {
        const clamped = Math.max(1, Math.min(pageCount, Math.floor(targetPage)));
        const pageEl = pageElMapRef.current.get(clamped);
        const container = scrollRef.current;
        if (!pageEl || !container) return;

        setCurrentPage(clamped);
        setActivePages(() => {
          const arr: number[] = [];
          if (clamped - 1 >= 1) arr.push(clamped - 1);
          arr.push(clamped);
          if (clamped + 1 <= pageCount) arr.push(clamped + 1);
          return arr;
        });

        const top = Math.max(0, pageEl.offsetTop - 12);
        container.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
      },
      [pageCount]
    );

    const handlePageJumpSubmit = useCallback(
      (e?: React.FormEvent) => {
        e?.preventDefault();
        const parsed = parseInt(pageJumpInput.trim(), 10);
        if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= pageCount) {
          scrollToPage(parsed, false);
        }
        setPageJumpOpen(false);
      },
      [pageJumpInput, pageCount, scrollToPage]
    );

    const applyToolbarZoom = useCallback((nextZoom: number) => {
      if (springTimerRef.current !== null) {
        window.clearTimeout(springTimerRef.current);
        springTimerRef.current = null;
      }
      pendingPinchRestoreRef.current = null;
      if (contentRef.current) {
        contentRef.current.style.transition = '';
        contentRef.current.style.transform = '';
        contentRef.current.style.transformOrigin = '';
        contentRef.current.style.willChange = '';
      }
      const clamped = Math.max(MIN_PINCH_ZOOM, Math.min(MAX_PINCH_ZOOM, Math.round(nextZoom)));
      zoomPctRef.current = clamped;
      setZoomPct(clamped);
    }, []);

    const stepZoom = useCallback(
      (delta: number) => {
        const prev = zoomPctRef.current;
        if (delta > 0) {
          applyToolbarZoom(ZOOM_STEPS.find((s) => s > prev) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]);
          return;
        }
        for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
          if (ZOOM_STEPS[i] < prev) {
            applyToolbarZoom(ZOOM_STEPS[i]);
            return;
          }
        }
        applyToolbarZoom(ZOOM_STEPS[0]);
      },
      [applyToolbarZoom]
    );

    // Cross-page PDF text extraction & search
    const getOrExtractPageText = useCallback(async (doc: PdfDocumentProxy, pageNum: number) => {
      const cached = textCacheRef.current.get(pageNum);
      if (cached) return cached;

      const pdfjs = pdfJsRef.current;
      const page = await doc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: CachedPageTextItem[] = [];
        const vpW = Math.max(1, viewport.width);
        const vpH = Math.max(1, viewport.height);

        for (const rawItem of content.items) {
          if (!('str' in rawItem) || !rawItem.str) continue;
          const str = rawItem.str;
          const tx = pdfjs?.Util?.transform
            ? pdfjs.Util.transform(viewport.transform, rawItem.transform)
            : [1, 0, 0, 1, rawItem.transform[4], vpH - rawItem.transform[5]];
          const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(rawItem.height) || 12;
          const itemWidth = Math.max(rawItem.width || fontHeight * str.length * 0.5, 4);
          const left = Math.max(0, Math.min(1, tx[4] / vpW));
          const top = Math.max(0, Math.min(1, (tx[5] - fontHeight * 0.85) / vpH));
          const width = Math.max(0.005, Math.min(1 - left, itemWidth / vpW));
          const height = Math.max(0.008, Math.min(1 - top, (fontHeight * 1.15) / vpH));
          items.push({ str, left, top, width, height });
        }

        textCacheRef.current.set(pageNum, items);
        return items;
      } finally {
        page.cleanup();
      }
    }, []);

    useEffect(() => {
      const doc = pdfDocRef.current;
      const query = findQuery.trim().toLowerCase();
      const seq = ++searchSeqRef.current;

      if (!findOpen || !query || !doc || pageCount <= 0) {
        setSearching(false);
        setMatches([]);
        setActiveMatchIdx(-1);
        return;
      }

      setSearching(true);
      const timer = window.setTimeout(() => {
        (async () => {
          const found: SearchMatch[] = [];
          const MAX_MATCHES = 500;

          for (let p = 1; p <= pageCount && found.length < MAX_MATCHES; p++) {
            if (searchSeqRef.current !== seq || pdfDocRef.current !== doc) return;
            try {
              const items = await getOrExtractPageText(doc, p);
              if (searchSeqRef.current !== seq) return;

              // Search within individual items and across adjacent items on the same page
              let joined = '';
              const charToItem: Array<{ itemIdx: number; offsetInItem: number }> = [];
              for (let idx = 0; idx < items.length; idx++) {
                const s = items[idx].str;
                for (let c = 0; c < s.length; c++) {
                  charToItem.push({ itemIdx: idx, offsetInItem: c });
                }
                joined += s;
              }

              const lowerJoined = joined.toLowerCase();
              let pos = 0;
              while (pos < lowerJoined.length && found.length < MAX_MATCHES) {
                const hit = lowerJoined.indexOf(query, pos);
                if (hit === -1) break;
                const end = hit + query.length;

                // Collect bounding rects for the matched character span
                const rectsByItem = new Map<number, { start: number; end: number }>();
                for (let k = hit; k < end && k < charToItem.length; k++) {
                  const mapping = charToItem[k];
                  const prev = rectsByItem.get(mapping.itemIdx);
                  if (!prev) {
                    rectsByItem.set(mapping.itemIdx, {
                      start: mapping.offsetInItem,
                      end: mapping.offsetInItem + 1,
                    });
                  } else {
                    prev.end = mapping.offsetInItem + 1;
                  }
                }

                const rects: SearchMatchRect[] = [];
                rectsByItem.forEach((span, itemIdx) => {
                  const item = items[itemIdx];
                  const totalLen = Math.max(1, item.str.length);
                  const startFrac = span.start / totalLen;
                  const lenFrac = Math.max(1, span.end - span.start) / totalLen;
                  rects.push({
                    left: item.left + item.width * startFrac,
                    top: item.top,
                    width: Math.max(0.01, item.width * lenFrac),
                    height: item.height,
                  });
                });

                found.push({ pageNum: p, rects });
                pos = hit + Math.max(1, query.length);
              }
            } catch {
              // Skip unreadable page during search
            }
          }

          if (searchSeqRef.current !== seq) return;
          setSearching(false);
          setMatches(found);
          if (found.length > 0) {
            setActiveMatchIdx(0);
            scrollToPage(found[0].pageNum, true);
          } else {
            setActiveMatchIdx(-1);
          }
        })();
      }, 180);

      return () => window.clearTimeout(timer);
    }, [findOpen, findQuery, pageCount, getOrExtractPageText, scrollToPage]);

    const stepMatch = useCallback(
      (delta: number) => {
        if (matches.length === 0) return;
        const next = (activeMatchIdx + delta + matches.length) % matches.length;
        setActiveMatchIdx(next);
        scrollToPage(matches[next].pageNum, true);
      },
      [matches, activeMatchIdx, scrollToPage]
    );

    const matchesByPage = useMemo(() => {
      const map = new Map<number, Array<{ matchIdx: number; rects: SearchMatchRect[] }>>();
      matches.forEach((m, idx) => {
        const list = map.get(m.pageNum);
        if (list) {
          list.push({ matchIdx: idx, rects: m.rects });
        } else {
          map.set(m.pageNum, [{ matchIdx: idx, rects: m.rects }]);
        }
      });
      return map;
    }, [matches]);

    const pageNumbers = useMemo(
      () => Array.from({ length: pageCount }, (_, i) => i + 1),
      [pageCount]
    );

    if (loadError) {
      return (
        <div
          className={`flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center ${className}`}
          style={{ background: 'var(--hv-bg)', color: 'var(--hv-text)' }}
        >
          <FileWarning className="h-10 w-10 opacity-65" />
          <div className="max-w-sm text-[15px] font-semibold">{loadError.title}</div>
          <p className="max-w-xs text-[13px] leading-relaxed" style={{ color: 'var(--hv-text-muted)' }}>
            {loadError.detail}
          </p>
          {title && (
            <p className="max-w-xs truncate text-xs opacity-60" title={title}>
              {title}
            </p>
          )}
          {onOpenWithExternalApp && (
            <button
              type="button"
              onClick={onOpenWithExternalApp}
              className="mt-2 inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-[14px] font-medium shadow-sm"
              style={{ background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }}
            >
              <ExternalLink className="h-4 w-4" />
              用其他应用打开
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        data-hv-zoomed={isZoomed ? 'true' : 'false'}
        className={`relative h-full w-full overflow-hidden ${className}`}
        style={{ background: 'var(--hv-bg, #e5e7eb)', color: 'var(--hv-text)' }}
      >
        {/* Top floating cross-page PDF search bar */}
        {findOpen && (
          <div
            className="absolute inset-x-3 top-2.5 z-30 mx-auto flex h-12 max-w-md items-center gap-1.5 rounded-2xl border px-3 shadow-lg"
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
                  stepMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  setFindQuery('');
                  setFindOpen(false);
                }
              }}
              placeholder="PDF 跨页搜索…"
              className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            />
            {searching ? (
              <Loader2 className="h-4 w-4 animate-spin opacity-60" />
            ) : (
              findQuery.trim() && (
                <span className="tabular-nums text-[13px]" style={{ color: 'var(--hv-text-muted)' }}>
                  {matches.length > 0 ? `${activeMatchIdx + 1}/${matches.length}` : '0/0'}
                </span>
              )
            )}
            <button
              type="button"
              aria-label="上一个匹配"
              disabled={matches.length === 0}
              onClick={() => stepMatch(-1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg opacity-75 hover:opacity-100 disabled:opacity-30"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="下一个匹配"
              disabled={matches.length === 0}
              onClick={() => stepMatch(1)}
              className="flex h-9 w-9 items-center justify-center rounded-lg opacity-75 hover:opacity-100 disabled:opacity-30"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="关闭搜索"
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

        {/* Loading overlay */}
        {loading && (
          <div
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5"
            style={{ background: 'var(--hv-bg)' }}
          >
            <Loader2 className="h-7 w-7 animate-spin opacity-65" />
            <span className="text-[13px]" style={{ color: 'var(--hv-text-muted)' }}>
              正在离线解析 PDF…
            </span>
          </div>
        )}

        {/* Scrollable vertical page stream */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full w-full overflow-auto px-3 pb-24 pt-3"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div
            ref={contentRef}
            className="mx-auto flex flex-col items-center gap-3"
            style={{
              minWidth: 'min-content',
              filter: nightFilter ? 'invert(0.9) hue-rotate(180deg)' : undefined,
            }}
          >
            {pageNumbers.map((pageNum) => {
              const { cssWidth, cssHeight } = computePageDisplayBox(pageNum);
              const pageMatches = matchesByPage.get(pageNum);

              return (
                <div
                  key={pageNum}
                  data-page-num={pageNum}
                  ref={(el) => {
                    if (el) {
                      pageElMapRef.current.set(pageNum, el);
                    } else {
                      pageElMapRef.current.delete(pageNum);
                    }
                  }}
                  className="relative shrink-0 overflow-hidden rounded-md bg-white shadow-sm ring-1 ring-black/10"
                  style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
                >
                  <canvas
                    ref={(el) => {
                      if (el) {
                        canvasMapRef.current.set(pageNum, el);
                      } else {
                        canvasMapRef.current.delete(pageNum);
                      }
                    }}
                    className="block h-full w-full"
                    aria-label={`${title} 第 ${pageNum} 页`}
                  />

                  {/* Search match highlight overlay */}
                  {pageMatches && pageMatches.length > 0 && (
                    <div className="pointer-events-none absolute inset-0">
                      {pageMatches.map(({ matchIdx, rects }) => {
                        const isActive = matchIdx === activeMatchIdx;
                        return rects.map((r, rIdx) => (
                          <div
                            key={`${matchIdx}-${rIdx}`}
                            className="absolute rounded-[2px]"
                            style={{
                              left: `${r.left * 100}%`,
                              top: `${r.top * 100}%`,
                              width: `${r.width * 100}%`,
                              height: `${r.height * 100}%`,
                              background: isActive
                                ? 'rgba(249, 115, 22, 0.48)'
                                : 'rgba(250, 204, 21, 0.42)',
                              boxShadow: isActive ? '0 0 0 1.5px rgba(234, 88, 12, 0.85)' : undefined,
                            }}
                          />
                        ));
                      })}
                    </div>
                  )}

                  {/* Subtle bottom-right page badge */}
                  <div className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white/90">
                    {pageNum}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom floating toolbar (SandboxFrame style) */}
        {!hideFloatingTools && pageCount > 0 && (
          <div
            className="pointer-events-auto absolute right-3.5 z-20 flex max-w-[calc(100%-28px)] items-center gap-1.5"
            style={{ bottom: 'calc(14px + var(--hv-safe-bottom))' }}
          >
            {toolsOpen && (
              <div
                className="flex flex-wrap items-center gap-0.5 rounded-2xl border px-2 py-1 shadow-lg"
                style={{
                  background: 'var(--hv-surface)',
                  borderColor: 'var(--hv-border)',
                  color: 'var(--hv-text)',
                }}
              >
                {/* Page indicator / direct jump */}
                {pageJumpOpen ? (
                  <form onSubmit={handlePageJumpSubmit} className="flex items-center gap-1 px-1.5">
                    <input
                      ref={pageInputRef}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={pageCount}
                      value={pageJumpInput}
                      onChange={(e) => setPageJumpInput(e.target.value)}
                      onBlur={() => handlePageJumpSubmit()}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setPageJumpOpen(false);
                      }}
                      className="h-8 w-14 rounded-lg border bg-transparent px-1.5 text-center text-[13px] font-medium tabular-nums outline-none"
                      style={{ borderColor: 'var(--hv-border)' }}
                      aria-label="输入目标页码"
                    />
                    <span className="text-[12px] tabular-nums" style={{ color: 'var(--hv-text-muted)' }}>
                      / {pageCount}
                    </span>
                  </form>
                ) : (
                  <button
                    type="button"
                    aria-label="跳转到指定页码"
                    onClick={() => {
                      setPageJumpInput(String(currentPage));
                      setPageJumpOpen(true);
                      requestAnimationFrame(() => {
                        pageInputRef.current?.focus();
                        pageInputRef.current?.select();
                      });
                    }}
                    className="flex h-10 items-center rounded-full px-2.5 text-[13px] font-medium tabular-nums opacity-85 hover:opacity-100"
                  >
                    {currentPage} / {pageCount}
                  </button>
                )}

                <span className="h-4 w-px opacity-20" style={{ background: 'var(--hv-text)' }} />

                {/* Cross-page text search */}
                <button
                  type="button"
                  aria-label="PDF 文本搜索"
                  onClick={() => {
                    setFindOpen((v) => {
                      const next = !v;
                      if (next) {
                        requestAnimationFrame(() => {
                          findInputRef.current?.focus();
                          findInputRef.current?.select();
                        });
                      }
                      return next;
                    });
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full transition-colors"
                  style={
                    findOpen
                      ? { background: 'var(--hv-accent)', color: 'var(--hv-accent-fg)' }
                      : { opacity: 0.8 }
                  }
                >
                  <Search className="h-[18px] w-[18px]" />
                </button>

                {/* Zoom controls: 100% / 125% / 150% / 200% / 250% / 300% / 400% */}
                <button
                  type="button"
                  aria-label="缩小页面"
                  disabled={zoomPct <= ZOOM_STEPS[0]}
                  onClick={() => stepZoom(-1)}
                  className="flex h-10 w-9 items-center justify-center rounded-full opacity-80 hover:opacity-100 disabled:opacity-30"
                >
                  <Minus className="h-[18px] w-[18px]" />
                </button>
                <button
                  type="button"
                  aria-label="重置缩放为 100%"
                  title="点击重置为 100%"
                  onClick={() => applyToolbarZoom(100)}
                  className="min-w-[42px] text-center text-[13px] font-medium tabular-nums opacity-90 hover:opacity-100"
                >
                  {zoomPct}%
                </button>
                <button
                  type="button"
                  aria-label="放大页面"
                  disabled={zoomPct >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                  onClick={() => stepZoom(1)}
                  className="flex h-10 w-9 items-center justify-center rounded-full opacity-80 hover:opacity-100 disabled:opacity-30"
                >
                  <Plus className="h-[18px] w-[18px]" />
                </button>

                {/* Night invert filter */}
                <button
                  type="button"
                  aria-label="暗夜反色滤镜"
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
              aria-label="PDF 阅读工具栏"
              onClick={() => setToolsOpen((v) => !v)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border shadow-md transition-opacity opacity-85 hover:opacity-100"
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
      </div>
    );
  }
);

PdfViewer.displayName = 'PdfViewer';
