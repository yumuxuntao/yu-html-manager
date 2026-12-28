import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Code2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderInput,
  Info,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Smartphone,
  Star,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { getAppDescriptor } from '../../core/binding/aiRegistry';
import { getDocumentFormat, getFormatMeta } from '../../core/doc';
import type {
  AppController,
  DocRenderMode,
  DocumentFormat,
  HtmlDocument,
  ViewportMode,
} from '../../core/types';
import { htmlIntentBridge } from '../../native/htmlIntentBridge';
import { BACK_PRIORITY, PdfViewer, SandboxFrame, SourceDrawer, useBackHandler } from '../../shared';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { formatBytes, formatShortTime } from './helpers';

export type ViewerMotionEvent =
  | { type: 'prepare-enter' }
  | { type: 'enter' }
  | { type: 'open' }
  | { type: 'drag'; progress: number }
  | { type: 'snap-open' }
  | { type: 'close' }
  | { type: 'idle' };

interface ViewerDocSnapshot {
  doc: HtmlDocument;
  format: DocumentFormat;
  html: string | null;
  normalizedHtml: string | null;
  bytes: Uint8Array | null;
}

interface EdgeDragState {
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  velocityX: number;
  locked: boolean;
  cancelled: boolean;
  width: number;
}

type ViewerPhase = 'idle' | 'entering' | 'open' | 'dragging' | 'snapping' | 'closing';

const VIEWER_ENTER_MS = 280;
const VIEWER_CLOSE_MS = 250;
const VIEWER_SNAP_MS = 240;
const VIEWER_EASE_OUT = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EDGE_CAPTURE_PX = 24;
const EDGE_COMMIT_PX = 80;
const EDGE_FLICK_VX = 0.45; // px/ms

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface PaperViewerOverlayProps {
  controller: AppController;
  embedded?: boolean;
  onMobileMotion?: (event: ViewerMotionEvent) => void;
}

export const PaperViewerOverlay: React.FC<PaperViewerOverlayProps> = ({
  controller,
  embedded = false,
  onMobileMotion,
}) => {
  const { state, actions } = controller;
  const activeDoc = state.activeDocId
    ? state.documents.find((d) => d.id === state.activeDocId) ?? null
    : null;

  const [viewportMode, setViewportMode] = useState<ViewportMode>(state.settings.defaultViewport);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [closingSnapshot, setClosingSnapshot] = useState<ViewerDocSnapshot | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [, setIdleRevision] = useState(0);
  const [starPopNonce, setStarPopNonce] = useState(0);
  const [findTriggerNonce, setFindTriggerNonce] = useState(0);
  const [isZoomed, setIsZoomed] = useState(false);

  const viewerRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);
  const isZoomedRef = useRef(false);
  isZoomedRef.current = isZoomed;
  const lastActiveDocIdRef = useRef<string | null>(null);
  const phaseRef = useRef<ViewerPhase>('idle');
  const lastActiveSnapshotRef = useRef<ViewerDocSnapshot | null>(null);
  const enterRafRef = useRef<number | null>(null);
  const motionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<EdgeDragState | null>(null);
  const onMobileMotionRef = useRef(onMobileMotion);
  onMobileMotionRef.current = onMobileMotion;

  const clearMotionTimers = useCallback(() => {
    if (enterRafRef.current !== null) {
      cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
    if (motionTimerRef.current !== null) {
      clearTimeout(motionTimerRef.current);
      motionTimerRef.current = null;
    }
  }, []);

  const clearViewerInlineMotion = useCallback(() => {
    const el = viewerRef.current;
    if (!el) return;
    el.style.transition = '';
    el.style.transform = '';
    el.style.willChange = '';
    el.style.boxShadow = '';
  }, []);

  const finishClose = useCallback(() => {
    clearMotionTimers();
    dragRef.current = null;
    phaseRef.current = 'idle';
    lastActiveSnapshotRef.current = null;
    lastActiveDocIdRef.current = null;
    setClosingSnapshot(null);
    setIsClosing(false);
    setIsZoomed(false);
    setIdleRevision((r) => r + 1);
    clearViewerInlineMotion();
    onMobileMotionRef.current?.({ type: 'idle' });
  }, [clearMotionTimers, clearViewerInlineMotion]);

  const scheduleSettleOpen = useCallback(
    (delayMs: number) => {
      if (motionTimerRef.current !== null) clearTimeout(motionTimerRef.current);
      motionTimerRef.current = setTimeout(() => {
        motionTimerRef.current = null;
        if (phaseRef.current === 'entering' || phaseRef.current === 'snapping') {
          phaseRef.current = 'open';
          // Release transform at rest so sub-overlays/modals escape viewer's z-40 stacking context
          clearViewerInlineMotion();
          onMobileMotionRef.current?.({ type: 'open' });
        }
      }, delayMs);
    },
    [clearViewerInlineMotion]
  );

  const resetTransientOverlays = useCallback(() => {
    setSourceOpen(false);
    setMenuOpen(false);
    setInfoOpen(false);
    setMoveOpen(false);
    setRenaming(false);
    setConfirmDelete(false);
    setVersionMenuOpen(false);
  }, []);

  const beginCloseAnimation = useCallback(
    (snapshot: ViewerDocSnapshot) => {
      clearMotionTimers();
      dragRef.current = null;
      resetTransientOverlays();
      if (prefersReducedMotion()) {
        finishClose();
        return;
      }
      phaseRef.current = 'closing';
      setClosingSnapshot(snapshot);
      setIsClosing(true);

      const el = viewerRef.current;
      if (el) {
        el.style.willChange = 'transform';
        el.style.boxShadow = 'var(--zp-viewer-shadow)';
        if (!el.style.transform) {
          el.style.transition = 'none';
          el.style.transform = 'translate3d(0, 0, 0)';
        }
        // Force layout commit so transitions always start from the current resting/dragged offset
        void el.getBoundingClientRect();
        el.style.transition = `transform ${VIEWER_CLOSE_MS}ms ${VIEWER_EASE_OUT}`;
        el.style.transform = 'translate3d(100%, 0, 0)';
      }
      onMobileMotionRef.current?.({ type: 'close' });

      motionTimerRef.current = setTimeout(() => {
        motionTimerRef.current = null;
        if (phaseRef.current === 'closing') {
          finishClose();
        }
      }, VIEWER_CLOSE_MS);
    },
    [clearMotionTimers, finishClose, resetTransientOverlays]
  );

  const requestClose = useCallback(() => {
    if (embedded) {
      actions.closeDocument();
      return;
    }
    if (phaseRef.current === 'closing') return;
    const snap =
      lastActiveSnapshotRef.current ??
      (activeDoc
        ? {
            doc: activeDoc,
            format: getDocumentFormat(activeDoc),
            html: state.activeDocHtml,
            normalizedHtml: state.activeDocNormalizedHtml,
            bytes: state.activeDocBytes,
          }
        : null);

    resetTransientOverlays();
    if (!snap || prefersReducedMotion()) {
      finishClose();
      actions.closeDocument();
      return;
    }
    beginCloseAnimation(snap);
    actions.closeDocument();
  }, [
    embedded,
    actions,
    activeDoc,
    state.activeDocHtml,
    state.activeDocNormalizedHtml,
    state.activeDocBytes,
    resetTransientOverlays,
    beginCloseAnimation,
    finishClose,
  ]);

  // Keep latest live snapshot while open; fallback to it during the synchronous frame of external close/delete
  const activeSnapshot: ViewerDocSnapshot | null = activeDoc
    ? {
        doc: activeDoc,
        format: getDocumentFormat(activeDoc),
        html: state.activeDocHtml,
        normalizedHtml: state.activeDocNormalizedHtml,
        bytes: state.activeDocBytes,
      }
    : null;

  const displaySnapshot: ViewerDocSnapshot | null = embedded
    ? activeSnapshot
    : activeSnapshot ?? closingSnapshot ?? (phaseRef.current !== 'idle' ? lastActiveSnapshotRef.current : null);

  const doc = displaySnapshot?.doc ?? null;
  const displayHtml = displaySnapshot?.html ?? null;
  const displayNormalizedHtml = displaySnapshot?.normalizedHtml ?? null;
  const displayBytes = displaySnapshot?.bytes ?? null;
  const displayFormat: DocumentFormat = displaySnapshot?.format ?? 'html';

  const anySubOverlayOpen =
    menuOpen || sourceOpen || moveOpen || infoOpen || renaming || confirmDelete || versionMenuOpen;
  const anySubOverlayOpenRef = useRef(anySubOverlayOpen);
  anySubOverlayOpenRef.current = anySubOverlayOpen;

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // Drive mobile enter / cancel-close / external-close transitions cleanly before paint
  useLayoutEffect(() => {
    if (embedded) {
      clearMotionTimers();
      dragRef.current = null;
      phaseRef.current = 'idle';
      lastActiveSnapshotRef.current = null;
      if (closingSnapshot) setClosingSnapshot(null);
      if (isClosing) setIsClosing(false);
      clearViewerInlineMotion();
      onMobileMotionRef.current?.({ type: 'idle' });
      return;
    }

    if (activeSnapshot) {
      lastActiveSnapshotRef.current = activeSnapshot;
      const prevPhase = phaseRef.current;

      if (prevPhase === 'closing') {
        // User reopened a document mid-close: cancel exit timer and glide right back in
        clearMotionTimers();
        dragRef.current = null;
        setClosingSnapshot(null);
        setIsClosing(false);
        const reopenedSameDoc = activeSnapshot.doc.id === lastActiveDocIdRef.current;
        if (reopenedSameDoc) {
          const domZoomed = Boolean(viewerRef.current?.querySelector('[data-hv-zoomed="true"]'));
          setIsZoomed(domZoomed);
        } else {
          setIsZoomed(false);
        }

        if (prefersReducedMotion()) {
          phaseRef.current = 'open';
          clearViewerInlineMotion();
          onMobileMotionRef.current?.({ type: 'open' });
          return;
        }

        phaseRef.current = 'entering';
        const el = viewerRef.current;
        if (el) {
          el.style.willChange = 'transform';
          el.style.boxShadow = 'var(--zp-viewer-shadow)';
          el.style.transition = `transform ${VIEWER_ENTER_MS}ms ${VIEWER_EASE_OUT}`;
          el.style.transform = 'translate3d(0, 0, 0)';
        }
        onMobileMotionRef.current?.({ type: 'enter' });
        scheduleSettleOpen(VIEWER_ENTER_MS);
        return;
      }

      if (prevPhase === 'idle') {
        if (prefersReducedMotion()) {
          phaseRef.current = 'open';
          clearViewerInlineMotion();
          onMobileMotionRef.current?.({ type: 'open' });
          return;
        }

        phaseRef.current = 'entering';
        const el = viewerRef.current;
        if (el) {
          el.style.willChange = 'transform';
          el.style.boxShadow = 'var(--zp-viewer-shadow)';
          el.style.transition = 'none';
          el.style.transform = 'translate3d(100%, 0, 0)';
          onMobileMotionRef.current?.({ type: 'prepare-enter' });
          void el.getBoundingClientRect();
          enterRafRef.current = requestAnimationFrame(() => {
            enterRafRef.current = null;
            if (phaseRef.current !== 'entering') return;
            const node = viewerRef.current;
            if (node) {
              node.style.transition = `transform ${VIEWER_ENTER_MS}ms ${VIEWER_EASE_OUT}`;
              node.style.transform = 'translate3d(0, 0, 0)';
            }
            onMobileMotionRef.current?.({ type: 'enter' });
            scheduleSettleOpen(VIEWER_ENTER_MS);
          });
        } else {
          onMobileMotionRef.current?.({ type: 'open' });
          phaseRef.current = 'open';
        }
      }
      return;
    }

    // activeSnapshot is null: if viewer was open/entering/dragging (e.g. deleted current doc), slide out smoothly
    if (
      phaseRef.current !== 'idle' &&
      phaseRef.current !== 'closing' &&
      lastActiveSnapshotRef.current
    ) {
      beginCloseAnimation(lastActiveSnapshotRef.current);
    }
  }, [
    embedded,
    activeSnapshot?.doc.id,
    activeSnapshot?.normalizedHtml,
    activeSnapshot?.bytes,
    activeSnapshot?.html,
    activeSnapshot?.doc,
    closingSnapshot,
    isClosing,
    clearMotionTimers,
    clearViewerInlineMotion,
    scheduleSettleOpen,
    beginCloseAnimation,
  ]);

  useEffect(() => {
    return () => {
      clearMotionTimers();
    };
  }, [clearMotionTimers]);

  // 1:1 mobile left-edge swipe-to-close (non-passive touchmove prevents vertical scroll only once locked)
  const viewerMounted = Boolean(doc);
  useEffect(() => {
    if (embedded || !viewerMounted) return;
    const el = viewerRef.current;
    if (!el) return;

    const onTouchStart = (e: TouchEvent) => {
      if (phaseRef.current === 'closing' || anySubOverlayOpenRef.current || isZoomedRef.current) return;
      if (prefersReducedMotion()) return;
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX > EDGE_CAPTURE_PX) return;

      const target = e.target as HTMLElement | null;
      if (target) {
        if (footerRef.current?.contains(target)) return;
        if (target.closest('input, textarea, select, form, [data-no-swipe="true"], [role="dialog"]')) {
          return;
        }
        const pdfFindInput = el.querySelector('input[placeholder="PDF 跨页搜索…"]');
        if (pdfFindInput?.parentElement?.contains(target)) return;
        let node: HTMLElement | null = target;
        while (node && node !== el) {
          if (node.scrollWidth > node.clientWidth + 2 && node.scrollLeft > 2) return;
          node = node.parentElement;
        }
      }

      dragRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastTime: performance.now(),
        velocityX: 0,
        locked: false,
        cancelled: false,
        width: window.innerWidth || 360,
      };
    };

    const snapOpen = () => {
      phaseRef.current = 'snapping';
      el.style.willChange = 'transform';
      el.style.boxShadow = 'var(--zp-viewer-shadow)';
      el.style.transition = `transform ${VIEWER_SNAP_MS}ms ${VIEWER_EASE_OUT}`;
      el.style.transform = 'translate3d(0, 0, 0)';
      onMobileMotionRef.current?.({ type: 'snap-open' });
      scheduleSettleOpen(VIEWER_SNAP_MS);
    };

    const onTouchMove = (e: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.cancelled) return;
      if (isZoomedRef.current) {
        dragRef.current = null;
        if (drag.locked) snapOpen();
        return;
      }
      if (e.touches.length !== 1) {
        dragRef.current = null;
        if (drag.locked) snapOpen();
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - drag.startX;
      const dy = touch.clientY - drag.startY;

      if (!drag.locked) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dx <= 0 || Math.abs(dx) <= Math.abs(dy) * 1.25) {
          drag.cancelled = true;
          return;
        }
        drag.locked = true;
        clearMotionTimers();
        phaseRef.current = 'dragging';
        el.style.willChange = 'transform';
        el.style.boxShadow = 'var(--zp-viewer-shadow)';
        el.style.transition = 'none';
      }

      if (e.cancelable) e.preventDefault();
      const clampedDx = Math.max(0, Math.min(drag.width, dx));
      const now = performance.now();
      const dt = now - drag.lastTime;
      if (dt > 0) {
        const instantV = (touch.clientX - drag.lastX) / dt;
        drag.velocityX = drag.velocityX * 0.4 + instantV * 0.6;
        drag.lastX = touch.clientX;
        drag.lastTime = now;
      }

      el.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
      onMobileMotionRef.current?.({ type: 'drag', progress: clampedDx / drag.width });
    };

    const onTouchEnd = (e: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (!drag.locked) return;

      const endX = e.changedTouches[0]?.clientX ?? drag.lastX;
      const dx = Math.max(0, endX - drag.startX);
      const isFreshFlick = performance.now() - drag.lastTime < 100;
      const committed = dx > EDGE_COMMIT_PX || (isFreshFlick && drag.velocityX > EDGE_FLICK_VX && dx > 28);
      if (committed) {
        requestCloseRef.current();
      } else {
        snapOpen();
      }
    };

    const onTouchCancel = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (drag.locked) snapOpen();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [embedded, viewerMounted, clearMotionTimers, scheduleSettleOpen]);

  const handleSwitchCompatibleMode = useCallback(() => {
    void actions.setSecurityMode('compatible');
  }, [actions]);

  const handleHideFloatingTools = useCallback(() => {
    void actions.setHideReaderFloatingTool(true);
  }, [actions]);

  const handleZoomedChange = useCallback((zoomed: boolean) => {
    setIsZoomed(zoomed);
  }, []);

  const floatingToolsHidden = Boolean(state.settings.hideReaderFloatingTool);

  const versionChain = useMemo(() => {
    if (!doc) return [];
    const byId = new Map(state.documents.map((d) => [d.id, d]));
    const relatedIds = new Set<string>([doc.id]);

    // Walk up parentDocId chain
    let cursor = doc.parentDocId;
    while (cursor && !relatedIds.has(cursor) && byId.has(cursor)) {
      relatedIds.add(cursor);
      cursor = byId.get(cursor)?.parentDocId;
    }

    // Walk down descendants & match same non-empty conversationKey within the same source app
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of state.documents) {
        if (relatedIds.has(candidate.id)) continue;
        const linkedByParent = candidate.parentDocId ? relatedIds.has(candidate.parentDocId) : false;
        const linkedByConv = Boolean(
          doc.conversationKey &&
            candidate.conversationKey === doc.conversationKey &&
            candidate.sourceAppId === doc.sourceAppId
        );
        if (linkedByParent || linkedByConv) {
          relatedIds.add(candidate.id);
          changed = true;
        }
      }
    }

    return Array.from(relatedIds)
      .map((id) => byId.get(id)!)
      .sort((a, b) => a.version - b.version || a.createdAt - b.createdAt);
  }, [doc, state.documents]);

  useEffect(() => {
    setViewportMode(state.settings.defaultViewport);
    if (state.activeDocId) {
      if (lastActiveDocIdRef.current !== state.activeDocId) {
        setIsZoomed(false);
      }
      lastActiveDocIdRef.current = state.activeDocId;
      resetTransientOverlays();
    }
  }, [state.activeDocId, state.settings.defaultViewport, resetTransientOverlays]);

  const viewerActive = Boolean(doc);
  useBackHandler(
    !embedded && viewerActive,
    () => {
      if (phaseRef.current === 'closing') return true;
      requestClose();
      return true;
    },
    BACK_PRIORITY.VIEWER
  );
  useBackHandler(viewerActive && !isClosing && versionMenuOpen, () => setVersionMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && !isClosing && menuOpen, () => setMenuOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && !isClosing && moveOpen, () => setMoveOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && !isClosing && sourceOpen, () => setSourceOpen(false), BACK_PRIORITY.SHEET);
  useBackHandler(viewerActive && !isClosing && infoOpen, () => setInfoOpen(false), BACK_PRIORITY.MODAL);
  useBackHandler(viewerActive && !isClosing && renaming, () => setRenaming(false), BACK_PRIORITY.MODAL);
  useBackHandler(viewerActive && !isClosing && confirmDelete, () => setConfirmDelete(false), BACK_PRIORITY.MODAL);

  if (!doc) {
    if (!embedded) return null;
    return (
      <div
        className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center"
        style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-secondary)' }}
      >
        <p className="text-[14px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
          选择一篇文档预览
        </p>
        <p className="mt-1.5 max-w-xs text-[13px] leading-relaxed">
          点击左侧列表查看文档，或直接导入本地文件（HTML / PDF / Word）与链接。
        </p>
        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="zp-btn-press inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-[14px] font-medium"
            style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
          >
            <Plus className="h-4 w-4" />
            导入文档
          </button>
        </div>
      </div>
    );
  }

  const app = getAppDescriptor(doc.sourceAppId);
  const relayApp = doc.relayAppId ? getAppDescriptor(doc.relayAppId) : null;
  const category = state.categories.find((c) => c.id === doc.categoryId);
  const docFormat = displayFormat;
  const isHtml = docFormat === 'html';
  const isWordDoc = docFormat === 'doc' || docFormat === 'docx';
  const docRenderMode: DocRenderMode =
    state.settings.docRenderMode === 'mobile' ? 'mobile' : 'native';
  const formatMeta = getFormatMeta(docFormat);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameDraft.trim()) return;
    await actions.renameDocument(doc.id, renameDraft.trim());
    setRenaming(false);
  };

  return (
    <div
      ref={viewerRef}
      className={
        embedded
          ? 'relative flex h-full min-w-0 flex-1 flex-col'
          : 'fixed inset-0 z-40 flex flex-col'
      }
      style={{
        backgroundColor: 'var(--zp-bg)',
        color: 'var(--zp-ink-primary)',
        pointerEvents: !embedded && isClosing ? 'none' : undefined,
      }}
    >
      {/* Comfortable mobile 54px / desktop 44px top bar */}
      <header
        className="relative z-[42] flex shrink-0 items-center justify-between gap-2 border-b px-2 md:px-3.5"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: embedded ? 0 : 'var(--hv-safe-top)',
          height: embedded ? '44px' : 'calc(54px + var(--hv-safe-top))',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {!embedded && (
            <button
              type="button"
              aria-label="返回"
              onClick={requestClose}
              className="zp-ghost zp-btn-press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h2 className={`truncate font-semibold ${embedded ? 'text-[14px]' : 'text-[16px]'}`} style={{ color: 'var(--zp-ink-primary)' }}>
              {doc.title}
            </h2>
            {!isHtml && (
              <span
                className={`shrink-0 rounded px-1.5 py-[1px] text-[10.5px] font-semibold tracking-wide ${
                  isWordDoc ? 'hidden sm:inline-flex' : ''
                }`}
                style={{
                  backgroundColor: formatMeta.badgeBg,
                  color: formatMeta.badgeColor,
                }}
              >
                {formatMeta.label}
              </span>
            )}
            {versionChain.length >= 2 && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label="切换版本历史"
                  onClick={() => setVersionMenuOpen((v) => !v)}
                  className="zp-ghost zp-btn-press inline-flex h-7 items-center gap-0.5 rounded-lg border px-2 text-[12.5px] font-medium tabular-nums"
                  style={{
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-secondary)',
                    backgroundColor: 'var(--zp-sidebar)',
                  }}
                >
                  v{doc.version}
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </button>
                {versionMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-[43]" onClick={() => setVersionMenuOpen(false)} />
                    <div
                      className="absolute left-0 top-[calc(100%+4px)] z-[44] w-56 rounded-[10px] border p-1 zp-float zp-anim-fade"
                      style={{
                        backgroundColor: 'var(--zp-surface-elevated)',
                        borderColor: 'var(--zp-border)',
                      }}
                    >
                      <div
                        className="px-2.5 pb-1 pt-1 text-[11px] font-medium"
                        style={{ color: 'var(--zp-ink-tertiary)' }}
                      >
                        版本历史（{versionChain.length}）
                      </div>
                      <div className="max-h-56 overflow-y-auto no-scrollbar">
                        {[...versionChain].reverse().map((ver) => {
                          const isCurrent = ver.id === doc.id;
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              onClick={() => {
                                setVersionMenuOpen(false);
                                if (!isCurrent) void actions.openDocument(ver.id);
                              }}
                              className="zp-ghost flex min-h-[38px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left"
                              style={{
                                backgroundColor: isCurrent ? 'var(--zp-surface-subtle)' : 'transparent',
                              }}
                            >
                              <span
                                className="shrink-0 rounded px-1 py-0.5 text-[10.5px] font-semibold tabular-nums"
                                style={{
                                  backgroundColor: isCurrent ? 'var(--zp-accent)' : 'var(--zp-sidebar)',
                                  color: isCurrent ? 'var(--zp-accent-fg)' : 'var(--zp-ink-secondary)',
                                }}
                              >
                                v{ver.version}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div
                                  className="truncate text-[12px] font-medium"
                                  style={{ color: 'var(--zp-ink-primary)' }}
                                >
                                  {ver.title}
                                </div>
                                <div
                                  className="text-[10.5px] tabular-nums"
                                  style={{ color: 'var(--zp-ink-tertiary)' }}
                                >
                                  {formatShortTime(ver.createdAt)} · {formatBytes(ver.sizeBytes)}
                                </div>
                              </div>
                              {isCurrent && (
                                <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--zp-ink-primary)' }} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            <span
              className="hidden shrink-0 items-center gap-1.5 text-[12px] sm:inline-flex"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
              {app.name}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {embedded && (
            <>
              <button
                type="button"
                onClick={() => setMoveOpen(true)}
                className="zp-ghost zp-btn-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border px-2 text-[12px]"
                style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-secondary)' }}
              >
                <FolderInput className="h-3.5 w-3.5" />
                {category?.name ?? '未分类'}
              </button>

              {isHtml && (
                <div
                  className="ml-1 inline-flex rounded-[6px] border p-0.5"
                  style={{ borderColor: 'var(--zp-border)', backgroundColor: 'var(--zp-sidebar)' }}
                >
                  {(
                    [
                      ['mobile', Smartphone, '手机视口'],
                      ['desktop', Monitor, '桌面视口'],
                    ] as const
                  ).map(([mode, Icon, label]) => {
                    const active = viewportMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-label={label}
                        title={label}
                        onClick={() => {
                          setViewportMode(mode);
                          void actions.setDefaultViewport(mode);
                        }}
                        className={`zp-btn-press flex h-[24px] w-[26px] items-center justify-center rounded-[4px] ${active ? 'zp-seg-active' : ''}`}
                        style={!active ? { color: 'var(--zp-ink-tertiary)' } : undefined}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    );
                  })}
                </div>
              )}

              {isHtml && (
                <button
                  type="button"
                  aria-label="查看源码"
                  title="查看源码"
                  onClick={() => setSourceOpen(true)}
                  className="zp-ghost zp-btn-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                  style={{ color: 'var(--zp-ink-secondary)' }}
                >
                  <Code2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                aria-label="用其他应用打开"
                title="用其他应用打开"
                onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
                className="zp-ghost zp-btn-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <ExternalLink className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="导出文件"
                title="导出文件"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="zp-ghost zp-btn-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-4 w-4" />
              </button>
            </>
          )}

          {isWordDoc && (
            <div
              role="radiogroup"
              aria-label="文档排版模式"
              className={`inline-flex shrink-0 items-center rounded-lg border p-0.5 ${
                embedded ? 'h-[28px]' : 'h-[32px]'
              }`}
              style={{
                borderColor: 'var(--zp-border)',
                backgroundColor: 'var(--zp-sidebar)',
              }}
            >
              {(
                [
                  ['native', '原版'],
                  ['mobile', '大字'],
                ] as const
              ).map(([mode, label]) => {
                const active = docRenderMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      if (!active) void actions.setDocRenderMode(mode);
                    }}
                    className={`zp-btn-press inline-flex h-full items-center justify-center rounded-[6px] px-2.5 text-[12px] font-medium leading-none transition-colors ${
                      active ? 'zp-seg-active' : ''
                    }`}
                    style={!active ? { color: 'var(--zp-ink-secondary)' } : undefined}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
            className={`zp-ghost zp-btn-press flex items-center justify-center rounded-xl ${embedded ? 'h-8 w-8' : 'h-11 w-11'}`}
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <MoreHorizontal className={embedded ? 'h-4 w-4' : 'h-5 w-5'} />
          </button>
        </div>

        {menuOpen && embedded && (
          <>
            <div className="fixed inset-0 z-[43]" onClick={() => setMenuOpen(false)} />
            <div
              className="absolute right-2 top-[calc(100%+4px)] z-[44] w-52 rounded-2xl border p-1.5 zp-float zp-anim-fade"
              style={{
                backgroundColor: 'var(--zp-surface-elevated)',
                borderColor: 'var(--zp-border)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setFindTriggerNonce((n) => n + 1);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ '--stagger-i': 0 } as React.CSSProperties}
              >
                <Search className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                页内查找
              </button>
              {isWordDoc && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.setDocRenderMode(docRenderMode === 'native' ? 'mobile' : 'native');
                  }}
                  className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                  style={{ '--stagger-i': 1 } as React.CSSProperties}
                >
                  {docRenderMode === 'native' ? (
                    <Type className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                  ) : (
                    <FileText className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                  )}
                  {docRenderMode === 'native' ? '切换为大字版' : '切换为原版排版'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setHideReaderFloatingTool(!floatingToolsHidden);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ '--stagger-i': 1 } as React.CSSProperties}
              >
                {floatingToolsHidden ? (
                  <Eye className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                ) : (
                  <EyeOff className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                )}
                {floatingToolsHidden ? '显示右下角工具' : '隐藏右下角工具'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setRenameDraft(doc.title);
                  setRenaming(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ '--stagger-i': 2 } as React.CSSProperties}
              >
                <Pencil className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                重命名
              </button>
              <button
                type="button"
                onClick={async () => {
                  setStarPopNonce((n) => n + 1);
                  setMenuOpen(false);
                  await actions.toggleStar(doc.id);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ '--stagger-i': 3 } as React.CSSProperties}
              >
                <span className="relative inline-flex shrink-0 items-center justify-center">
                  <Star
                    key={starPopNonce > 0 ? `ds-${starPopNonce}` : 'ds-0'}
                    className={`h-4 w-4 ${starPopNonce > 0 && doc.starred ? 'zp-star-pop' : ''}`}
                    style={{ color: doc.starred ? '#D97706' : 'var(--zp-ink-secondary)' }}
                    fill={doc.starred ? 'currentColor' : 'none'}
                  />
                </span>
                {doc.starred ? '取消收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setInfoOpen(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ '--stagger-i': 4 } as React.CSSProperties}
              >
                <Info className="h-4 w-4" style={{ color: 'var(--zp-ink-secondary)' }} />
                文档信息
              </button>
              <div className="my-1 border-t" style={{ borderColor: 'var(--zp-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14.5px]"
                style={{ color: 'var(--zp-danger)', '--stagger-i': 5 } as React.CSSProperties}
              >
                <Trash2 className="h-4 w-4" />
                删除
              </button>
            </div>
          </>
        )}

      </header>

      {/* Live document preview */}
      <div className="relative min-h-0 flex-1">
        {/* Narrow 16px edge capture strip sits above iframe but below SandboxFrame z-20 controls; suspended while zoomed */}
        {!embedded && docFormat !== 'pdf' && !anySubOverlayOpen && !isClosing && !isZoomed && (
          <div
            className="absolute inset-y-0 left-0 z-[15] w-4"
            style={{ touchAction: 'pan-y' }}
            aria-hidden="true"
          />
        )}
        {docFormat === 'pdf' ? (
          (!isClosing && state.activeDocLoading) || !displayBytes ? (
            <div
              className="flex h-full items-center justify-center text-[13px]"
              style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-tertiary)' }}
            >
              加载中…
            </div>
          ) : (
            <PdfViewer
              docKey={doc.id}
              bytes={displayBytes}
              title={doc.title}
              hideFloatingTools={floatingToolsHidden}
              onHideFloatingTools={handleHideFloatingTools}
              findTriggerNonce={findTriggerNonce}
              onOpenWithExternalApp={() => void actions.openDocumentWithExternalApp(doc.id)}
              onZoomedChange={handleZoomedChange}
            />
          )
        ) : (!isClosing && state.activeDocLoading) || !displayNormalizedHtml ? (
          <div
            className="flex h-full items-center justify-center text-[13px]"
            style={{ backgroundColor: 'var(--zp-bg)', color: 'var(--zp-ink-tertiary)' }}
          >
            加载中…
          </div>
        ) : (
          <SandboxFrame
            docKey={doc.id}
            html={displayNormalizedHtml}
            title={doc.title}
            viewportMode={isHtml ? viewportMode : 'mobile'}
            docRenderMode={isWordDoc ? docRenderMode : undefined}
            hideFloatingTools={floatingToolsHidden}
            onHideFloatingTools={handleHideFloatingTools}
            findTriggerNonce={findTriggerNonce}
            onZoomedChange={handleZoomedChange}
            onSwitchCompatibleMode={
              isHtml && state.settings.securityMode === 'strict-offline'
                ? handleSwitchCompatibleMode
                : undefined
            }
          />
        )}
      </div>

      {/* Comfortable 60px mobile bottom toolbar */}
      {!embedded && (
        <footer
          ref={footerRef}
          className="relative z-[42] grid shrink-0 grid-cols-4 items-stretch border-t px-1"
          style={{
            backgroundColor: 'var(--zp-bg)',
            borderColor: 'var(--zp-border)',
            paddingBottom: 'var(--hv-safe-bottom)',
            height: 'calc(60px + var(--hv-safe-bottom))',
          }}
        >
          <button
            type="button"
            onClick={() => setMoveOpen(true)}
            className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
            style={{ color: 'var(--zp-ink-secondary)' }}
          >
            <FolderInput className="h-[19px] w-[19px]" />
            <span>分类</span>
          </button>

          {isHtml ? (
            <>
              <button
                type="button"
                onClick={() => setSourceOpen(true)}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Code2 className="h-[19px] w-[19px]" />
                <span>源码</span>
              </button>

              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-[19px] w-[19px]" />
                <span>分享</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMode: ViewportMode = viewportMode === 'mobile' ? 'desktop' : 'mobile';
                  setViewportMode(nextMode);
                  void actions.setDefaultViewport(nextMode);
                }}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: viewportMode === 'desktop' ? 'var(--zp-ink-primary)' : 'var(--zp-ink-secondary)' }}
              >
                {viewportMode === 'mobile' ? (
                  <Smartphone className="h-[19px] w-[19px]" />
                ) : (
                  <Monitor className="h-[19px] w-[19px]" />
                )}
                <span>{viewportMode === 'mobile' ? '手机' : '桌面'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void actions.openDocumentWithExternalApp(doc.id)}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <ExternalLink className="h-[19px] w-[19px]" />
                <span>其他应用</span>
              </button>

              <button
                type="button"
                onClick={() => void actions.exportDocumentHtml(doc.id)}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Download className="h-[19px] w-[19px]" />
                <span>分享</span>
              </button>

              <button
                type="button"
                onClick={() => setInfoOpen(true)}
                className="zp-btn-press flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl text-[12px] font-medium"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Info className="h-[19px] w-[19px]" />
                <span>信息</span>
              </button>
            </>
          )}
        </footer>
      )}

      <SourceDrawer
        open={isHtml && sourceOpen}
        title={doc.title}
        fileName={doc.fileName}
        encoding={doc.encoding}
        rawHtml={displayHtml ?? ''}
        onClose={() => setSourceOpen(false)}
        onExport={() => void actions.exportDocumentHtml(doc.id)}
      />

      <CategoryPickerSheet
        open={moveOpen}
        title="移动到分类"
        subtitle={doc.title}
        categories={state.categories}
        selectedId={doc.categoryId}
        onSelect={(catId) => actions.reassignDocumentCategory(doc.id, catId)}
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setMoveOpen(false)}
      />

      {menuOpen && !embedded && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-4 pt-2.5 zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(18px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-2 border-b px-2 pb-3" style={{ borderColor: 'var(--zp-border)' }}>
              <div className="truncate text-[17.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                {doc.title}
              </div>
              <div className="mt-1 truncate text-[13.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                {app.name} · {category?.name ?? '未分类'} · {formatBytes(doc.sizeBytes)}
              </div>
            </div>
            <div className="space-y-0.5 py-1">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setFindTriggerNonce((n) => n + 1);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 0 } as React.CSSProperties}
              >
                <Search className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                页内查找
              </button>
              {isWordDoc && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void actions.setDocRenderMode(docRenderMode === 'native' ? 'mobile' : 'native');
                  }}
                  className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                  style={{ '--stagger-i': 1 } as React.CSSProperties}
                >
                  {docRenderMode === 'native' ? (
                    <Type className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                  ) : (
                    <FileText className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                  )}
                  {docRenderMode === 'native' ? '切换为大字版' : '切换为原版排版'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.setHideReaderFloatingTool(!floatingToolsHidden);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 1 } as React.CSSProperties}
              >
                {floatingToolsHidden ? (
                  <Eye className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                ) : (
                  <EyeOff className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                )}
                {floatingToolsHidden ? '显示右下角工具' : '隐藏右下角工具'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setRenameDraft(doc.title);
                  setRenaming(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 2 } as React.CSSProperties}
              >
                <Pencil className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                重命名
              </button>
              <button
                type="button"
                onClick={async () => {
                  setStarPopNonce((n) => n + 1);
                  setMenuOpen(false);
                  await actions.toggleStar(doc.id);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 3 } as React.CSSProperties}
              >
                <span className="relative inline-flex shrink-0 items-center justify-center">
                  <Star
                    key={starPopNonce > 0 ? `ms-${starPopNonce}` : 'ms-0'}
                    className={`h-[22px] w-[22px] shrink-0 ${starPopNonce > 0 && doc.starred ? 'zp-star-pop' : ''}`}
                    style={{ color: doc.starred ? '#D97706' : 'var(--zp-ink-secondary)' }}
                    fill={doc.starred ? 'currentColor' : 'none'}
                  />
                </span>
                {doc.starred ? '取消收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void actions.openDocumentWithExternalApp(doc.id);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 4 } as React.CSSProperties}
              >
                <ExternalLink className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                用其他应用打开
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setInfoOpen(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ '--stagger-i': 5 } as React.CSSProperties}
              >
                <Info className="h-[22px] w-[22px] shrink-0" style={{ color: 'var(--zp-ink-secondary)' }} />
                文档信息
              </button>
              <div className="my-1.5 border-t" style={{ borderColor: 'var(--zp-border)' }} />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete(true);
                }}
                className="zp-ghost zp-btn-press zp-sheet-item flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-3.5 text-left text-[16.5px] font-medium"
                style={{ color: 'var(--zp-danger)', '--stagger-i': 6 } as React.CSSProperties}
              >
                <Trash2 className="h-[22px] w-[22px] shrink-0" />
                删除
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="zp-btn-press mt-2 flex min-h-[52px] w-full items-center justify-center rounded-2xl text-[16px] font-medium"
              style={{
                backgroundColor: 'var(--zp-surface-subtle)',
                color: 'var(--zp-ink-secondary)',
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {renaming && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setRenaming(false)}
        >
          <form
            onSubmit={handleRenameSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
          >
            <h3 className="text-[17px] font-semibold">重命名</h3>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="mt-3 h-12 w-full rounded-xl border px-3.5 text-[15.5px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="zp-btn-press h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="submit"
                className="zp-btn-press h-11 rounded-xl px-5 text-[15px] font-medium"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                保存
              </button>
            </div>
          </form>
        </div>
      )}

      {infoOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center md:items-center md:p-4 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setInfoOpen(false)}
        >
          <div
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t px-5 pt-3 md:max-w-sm md:rounded-2xl md:border zp-float zp-anim-sheet no-scrollbar"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(20px + var(--hv-safe-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full opacity-20 md:hidden" style={{ backgroundColor: 'var(--zp-ink-primary)' }} />
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[17.5px] font-semibold">文档信息</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setInfoOpen(false)}
                className="zp-ghost zp-btn-press -mr-2 flex h-11 w-11 items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="text-[15px]">
              {[
                ['文件名', doc.fileName],
                [
                  '格式',
                  docFormat === 'pdf' && doc.pageCount
                    ? `${formatMeta.label}（${doc.pageCount} 页）`
                    : formatMeta.label,
                ],
                ['来源', relayApp ? `${app.name}（经 ${relayApp.name} 转发）` : app.name],
                ['分类', category?.name ?? '未分类'],
                isHtml
                  ? ['大小与编码', `${formatBytes(doc.sizeBytes)} · ${doc.encoding.toUpperCase()}`]
                  : ['文件大小', formatBytes(doc.sizeBytes)],
                ['保存时间', formatShortTime(doc.createdAt)],
              ].map(([k, v], idx) => (
                <div
                  key={k}
                  className={`flex items-start justify-between gap-4 py-3 ${idx > 0 ? 'border-t' : ''}`}
                  style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
                >
                  <dt className="shrink-0" style={{ color: 'var(--zp-ink-secondary)' }}>
                    {k}
                  </dt>
                  <dd className="min-w-0 break-all text-right tabular-nums" style={{ color: 'var(--zp-ink-primary)' }}>
                    {v}
                  </dd>
                </div>
              ))}
              {doc.sourceUrl && (
                <div
                  className="flex items-start justify-between gap-4 border-t py-3"
                  style={{ borderColor: 'var(--zp-border)' }}
                >
                  <dt className="shrink-0" style={{ color: 'var(--zp-ink-secondary)' }}>
                    来源链接
                  </dt>
                  <dd className="min-w-0 text-right">
                    <button
                      type="button"
                      onClick={() => void htmlIntentBridge.openExternalUrl(doc.sourceUrl!)}
                      className="inline-flex max-w-full items-center gap-1 break-all text-right underline underline-offset-2"
                      style={{ color: 'var(--zp-ink-primary)' }}
                    >
                      <span className="truncate">{doc.sourceUrl}</span>
                      <ExternalLink className="h-4 w-4 shrink-0 opacity-70" />
                    </button>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-5 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setConfirmDelete(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 zp-float"
            style={{ backgroundColor: 'var(--zp-surface-elevated)', borderColor: 'var(--zp-border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold">删除文档？</h3>
            <p className="mt-1.5 text-[14.5px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              将永久删除「{doc.title}」，删除后无法恢复。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="zp-btn-press h-11 rounded-xl px-4 text-[15px]"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmDelete(false);
                  await actions.deleteDocument(doc.id);
                }}
                className="zp-btn-press h-11 rounded-xl px-5 text-[15px] font-medium text-white"
                style={{ backgroundColor: 'var(--zp-danger)' }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
