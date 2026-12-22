import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';

export type ReorderPhase = 'idle' | 'armed' | 'dragging' | 'settling' | 'committing';

export interface UseXiaomiReorderOptions {
  /** Ordered list of item IDs currently rendered in the reorderable list. */
  itemIds: string[];
  /** Whether drag-reordering is enabled (e.g. false while searching, in quick-import, or busy). */
  reorderEnabled: boolean;
  /** Whether long-pressing a row is enabled (normal browse mode). */
  longPressEnabled: boolean;
  /** Long-press hold duration before lifting / entering batch mode. Default: 340ms. */
  longPressDelayMs?: number;
  /** Pointer drift tolerance before long-press fires. Default: 8px (aligned with Android touch slop). */
  longPressMoveTolerancePx?: number;
  /** Vertical movement after lift to seamlessly enter real-time drag. Default: 7px. */
  dragStartThresholdPx?: number;
  /** Edge auto-scroll activation zone from top/bottom of scroll viewport. Default: 72px. */
  edgeZonePx?: number;
  /** Optional scroll container element ref; defaults to window scrolling. */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  /** Optional list container element ref for positioning the recessed target slot placeholder. */
  listContainerRef?: React.RefObject<HTMLElement | null>;
  /** Fired when user long-presses and releases without dragging, or long-presses when reorder is disabled. */
  onLongPressTap?: (id: string) => void;
  /** Fired after drop settle animation completes when the order actually changed. */
  onReorder: (orderedIds: string[]) => void | Promise<void>;
  /** Fired when a lifted/drag session starts or ends (e.g. to suspend horizontal page swipe). */
  onDraggingChange?: (dragging: boolean) => void;
}

export interface RowReorderBindProps {
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
  onPointerLeave: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export interface HandleReorderBindProps {
  onPointerDown: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export interface UseXiaomiReorderResult {
  phase: ReorderPhase;
  activeId: string | null;
  /** True while actively dragging, settling, or committing (continuous flat list + placeholder). */
  isDragging: boolean;
  /** True during armed, dragging, settling, or committing. */
  isActive: boolean;
  targetIndex: number;
  setItemRef: (id: string, el: HTMLElement | null) => void;
  setPlaceholderRef: (el: HTMLElement | null) => void;
  getRowBindProps: (id: string) => RowReorderBindProps;
  getHandleBindProps: (id: string) => HandleReorderBindProps;
  /** Pass itemId when available so suppression only applies to the exact item that triggered it. */
  consumeSuppressedClick: (itemId?: string) => boolean;
  /** Immediately abort any active lift/drag session and restore all styles/scroll state. */
  cancelDrag: () => void;
}

interface MeasuredItem {
  id: string;
  top: number;
  height: number;
  bottom: number;
}

interface ActiveSession {
  pointerId: number;
  touchIdentifier: number | null;
  itemId: string;
  fromIndex: number;
  targetIndex: number;
  mode: 'long-press' | 'handle';
  phase: ReorderPhase;
  armedClientY: number;
  lastClientY: number;
  grabOffsetY: number;
  preSwitchNaturalTop: number;
  draggedSpan: number;
  draggedHeight: number;
  draggedInitialTop: number;
  listContainerTop: number;
  items: MeasuredItem[];
  snapshotIds: string[];
  currentDy: number;
  hasPointerMovedInDrag: boolean;
  pendingCommittedOrder: string[] | null;
}

interface PendingPress {
  pointerId: number;
  touchIdentifier: number | null;
  itemId: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  timerId: number;
}

const SIBLING_TRANSITION = 'transform 260ms cubic-bezier(0.2, 0.9, 0.25, 1)';
const LIFT_TRANSITION = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
const HANDLE_LIFT_TRANSITION = 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)';
const SETTLE_TRANSITION = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
const LIFT_SCALE = 1.028;
const SETTLE_DURATION_MS = 220;

function vibrate(ms: number) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore unsupported environments
    }
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function sameIdList(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function arrayMove(ids: string[], fromIndex: number, toIndex: number): string[] {
  const next = ids.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function findTrackedTouch(touches: TouchList, identifier: number | null): Touch | null {
  if (touches.length === 0) return null;
  if (identifier !== null) {
    for (let i = 0; i < touches.length; i++) {
      if (touches[i].identifier === identifier) return touches[i];
    }
  }
  return touches[0] ?? null;
}

/**
 * MIUI / HyperOS Notes–inspired drag-to-reorder engine.
 *
 * - Normal mode: long-press (~340ms, haptic 14ms) lifts the card smoothly (scale 1.028).
 *   Moving >7px seamlessly transitions into 1:1 drag-to-reorder with sibling displacement
 *   (260ms cubic-bezier(0.2, 0.9, 0.25, 1)), recessed target slot placeholder, edge auto-scroll,
 *   and 220ms drop settle. Releasing without dragging triggers `onLongPressTap` (multi-select).
 * - Batch edit mode: pressing the drag handle lifts and drags immediately (0ms).
 * - Android WebView hardened: pre-registers a non-passive `touchmove` listener on the list container
 *   while reorder is enabled (no-op until lifted) so Chromium's compositor honors `preventDefault()`
 *   after the 340ms hold instead of cancelling with `pointercancel`, and uses `Touch.clientY` as a
 *   synchronized movement driver alongside `pointermove`.
 * - Zero layout jump when hiding time-group headers: compensates via `scrollTop` first and absorbs
 *   any remaining top shift (e.g. when `scrollY === 0`) into temporary container `paddingTop`.
 */
export function useXiaomiReorder(options: UseXiaomiReorderOptions): UseXiaomiReorderResult {
  const {
    itemIds,
    reorderEnabled,
    longPressEnabled,
    longPressDelayMs = 340,
    longPressMoveTolerancePx = 8,
    dragStartThresholdPx = 7,
    edgeZonePx = 72,
    scrollContainerRef,
    listContainerRef,
    onLongPressTap,
    onReorder,
    onDraggingChange,
  } = options;

  const [phase, setPhase] = useState<ReorderPhase>('idle');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [targetIndex, setTargetIndex] = useState<number>(-1);

  const itemIdsRef = useRef(itemIds);
  itemIdsRef.current = itemIds;
  const reorderEnabledRef = useRef(reorderEnabled);
  reorderEnabledRef.current = reorderEnabled;
  const longPressEnabledRef = useRef(longPressEnabled);
  longPressEnabledRef.current = longPressEnabled;
  const callbacksRef = useRef({ onLongPressTap, onReorder, onDraggingChange });
  callbacksRef.current = { onLongPressTap, onReorder, onDraggingChange };

  const itemRefsMap = useRef<Map<string, HTMLElement>>(new Map());
  const placeholderRef = useRef<HTMLElement | null>(null);

  const pendingPressRef = useRef<PendingPress | null>(null);
  const fallbackTriggeredPointerIdRef = useRef<number | null>(null);
  const sessionRef = useRef<ActiveSession | null>(null);
  const draggingReportedRef = useRef(false);

  // Track temporary container paddingTop used to absorb residual header-removal shift at scrollTop=0
  const tempPaddingRef = useRef<{ el: HTMLElement; originalPaddingTop: string } | null>(null);

  const suppressNextClickRef = useRef(false);
  const suppressedItemIdRef = useRef<string | null>(null);
  const suppressCleanupTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const commitFallbackTimerRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const lastAutoScrollTsRef = useRef<number>(0);
  const windowListenersCleanupRef = useRef<(() => void) | null>(null);

  const setItemRef = useCallback((id: string, el: HTMLElement | null) => {
    if (el) {
      itemRefsMap.current.set(id, el);
    } else {
      itemRefsMap.current.delete(id);
    }
  }, []);

  const setPlaceholderRef = useCallback((el: HTMLElement | null) => {
    placeholderRef.current = el;
  }, []);

  const clearSuppressCleanupTimer = useCallback(() => {
    if (suppressCleanupTimerRef.current !== null) {
      window.clearTimeout(suppressCleanupTimerRef.current);
      suppressCleanupTimerRef.current = null;
    }
  }, []);

  const clearClickSuppression = useCallback(() => {
    suppressNextClickRef.current = false;
    suppressedItemIdRef.current = null;
    clearSuppressCleanupTimer();
  }, [clearSuppressCleanupTimer]);

  const armClickSuppression = useCallback(
    (autoClearAfterRelease: boolean, itemId: string | null) => {
      suppressNextClickRef.current = true;
      suppressedItemIdRef.current = itemId;
      clearSuppressCleanupTimer();
      if (autoClearAfterRelease) {
        suppressCleanupTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = false;
          suppressedItemIdRef.current = null;
          suppressCleanupTimerRef.current = null;
        }, 450);
      }
    },
    [clearSuppressCleanupTimer]
  );

  const consumeSuppressedClick = useCallback(
    (itemId?: string): boolean => {
      if (sessionRef.current !== null) {
        return true;
      }
      if (suppressNextClickRef.current) {
        if (
          itemId !== undefined &&
          suppressedItemIdRef.current !== null &&
          suppressedItemIdRef.current !== itemId
        ) {
          clearClickSuppression();
          return false;
        }
        clearClickSuppression();
        return true;
      }
      return false;
    },
    [clearClickSuppression]
  );

  const clearPendingPress = useCallback(() => {
    const pending = pendingPressRef.current;
    if (pending) {
      window.clearTimeout(pending.timerId);
      pendingPressRef.current = null;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
    lastAutoScrollTsRef.current = 0;
  }, []);

  const detachWindowListeners = useCallback(() => {
    if (windowListenersCleanupRef.current) {
      windowListenersCleanupRef.current();
      windowListenersCleanupRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (commitFallbackTimerRef.current !== null) {
      window.clearTimeout(commitFallbackTimerRef.current);
      commitFallbackTimerRef.current = null;
    }
  }, []);

  const restoreTempPadding = useCallback(() => {
    const saved = tempPaddingRef.current;
    if (saved) {
      saved.el.style.paddingTop = saved.originalPaddingTop;
      tempPaddingRef.current = null;
    }
  }, []);

  const reportDragging = useCallback((dragging: boolean) => {
    if (draggingReportedRef.current !== dragging) {
      draggingReportedRef.current = dragging;
      callbacksRef.current.onDraggingChange?.(dragging);
    }
  }, []);

  const clearAllItemStyles = useCallback(() => {
    restoreTempPadding();
    for (const el of itemRefsMap.current.values()) {
      el.style.transform = '';
      el.style.transition = '';
      el.style.zIndex = '';
      el.style.willChange = '';
      el.style.position = '';
    }
    const ph = placeholderRef.current;
    if (ph) {
      ph.style.transform = '';
      ph.style.transition = '';
      ph.style.height = '';
      ph.style.opacity = '';
    }
  }, [restoreTempPadding]);

  const getScrollViewport = useCallback(() => {
    const container = scrollContainerRef?.current ?? null;
    if (container) {
      const rect = container.getBoundingClientRect();
      return {
        container,
        viewportOrigin: rect.top,
        topBound: rect.top,
        bottomBound: rect.bottom,
        scrollTop: container.scrollTop,
        maxScrollTop: Math.max(0, container.scrollHeight - container.clientHeight),
      };
    }
    const scrollEl = document.scrollingElement || document.documentElement;
    const vh = window.innerHeight;
    return {
      container: null,
      viewportOrigin: 0,
      topBound: 0,
      bottomBound: vh,
      scrollTop: window.scrollY || scrollEl.scrollTop || 0,
      maxScrollTop: Math.max(0, scrollEl.scrollHeight - vh),
    };
  }, [scrollContainerRef]);

  const setScrollTopValue = useCallback(
    (nextScrollTop: number) => {
      const container = scrollContainerRef?.current ?? null;
      if (container) {
        container.scrollTop = nextScrollTop;
      } else {
        window.scrollTo(0, nextScrollTop);
      }
    },
    [scrollContainerRef]
  );

  const computeSlotTop = (session: ActiveSession, idx: number): number => {
    const { items, fromIndex, draggedHeight } = session;
    if (items.length === 0) return session.draggedInitialTop;
    const clampedIdx = Math.max(0, Math.min(items.length - 1, idx));
    if (clampedIdx === fromIndex) {
      return items[fromIndex].top;
    }
    if (clampedIdx < fromIndex) {
      return items[clampedIdx].top;
    }
    return items[clampedIdx].bottom - draggedHeight;
  };

  const applySiblingAndPlaceholderTransforms = useCallback((session: ActiveSession, animate: boolean) => {
    const reduced = prefersReducedMotion();
    const transitionValue = !animate
      ? 'none'
      : reduced
        ? 'transform 1ms linear'
        : SIBLING_TRANSITION;
    const { items, fromIndex, targetIndex: tIdx, draggedSpan } = session;

    for (let i = 0; i < items.length; i++) {
      if (i === fromIndex) continue;
      const el = itemRefsMap.current.get(items[i].id);
      if (!el) continue;

      let shift = 0;
      if (fromIndex < tIdx && i > fromIndex && i <= tIdx) {
        shift = -draggedSpan;
      } else if (fromIndex > tIdx && i >= tIdx && i < fromIndex) {
        shift = draggedSpan;
      }

      el.style.position = 'relative';
      el.style.zIndex = '1';
      el.style.willChange = 'transform';
      el.style.transition = transitionValue;
      el.style.transform = shift === 0 ? 'translate3d(0, 0, 0)' : `translate3d(0, ${shift}px, 0)`;
    }

    const ph = placeholderRef.current;
    if (ph) {
      const slotTop = computeSlotTop(session, tIdx);
      const offsetY = slotTop - session.listContainerTop;
      const insetY = session.draggedHeight > 52 ? 3 : 1;
      const phHeight = Math.max(24, session.draggedHeight - insetY * 2);
      ph.style.height = `${phHeight}px`;
      ph.style.transition = !animate
        ? 'opacity 140ms ease'
        : reduced
          ? 'transform 1ms linear, opacity 1ms linear'
          : `${SIBLING_TRANSITION}, opacity 160ms ease`;
      ph.style.transform = `translate3d(0, ${offsetY + insetY}px, 0)`;
      ph.style.opacity = '1';
    }
  }, []);

  const updateTargetIndexForCurrentDy = useCallback(
    (session: ActiveSession, silent = false) => {
      const { items, fromIndex, draggedSpan, draggedHeight, draggedInitialTop, currentDy } = session;
      if (items.length <= 1) return;

      const draggedCenterY = draggedInitialTop + currentDy + draggedHeight / 2;

      const remIndices: number[] = [];
      for (let i = 0; i < items.length; i++) {
        if (i !== fromIndex) remIndices.push(i);
      }

      const getCurrentMid = (origIdx: number, curTarget: number): number => {
        const item = items[origIdx];
        let shift = 0;
        if (fromIndex < curTarget && origIdx > fromIndex && origIdx <= curTarget) {
          shift = -draggedSpan;
        } else if (fromIndex > curTarget && origIdx >= curTarget && origIdx < fromIndex) {
          shift = draggedSpan;
        }
        return item.top + shift + item.height / 2;
      };

      let nextTarget = session.targetIndex;
      const maxIdx = items.length - 1;

      while (nextTarget < maxIdx) {
        const belowOrigIdx = remIndices[nextTarget];
        if (belowOrigIdx === undefined) break;
        if (draggedCenterY > getCurrentMid(belowOrigIdx, nextTarget)) {
          nextTarget += 1;
        } else {
          break;
        }
      }

      while (nextTarget > 0) {
        const aboveOrigIdx = remIndices[nextTarget - 1];
        if (aboveOrigIdx === undefined) break;
        if (draggedCenterY < getCurrentMid(aboveOrigIdx, nextTarget)) {
          nextTarget -= 1;
        } else {
          break;
        }
      }

      if (nextTarget !== session.targetIndex) {
        session.targetIndex = nextTarget;
        if (!silent) {
          vibrate(6);
        }
        setTargetIndex(nextTarget);
        applySiblingAndPlaceholderTransforms(session, true);
      }
    },
    [applySiblingAndPlaceholderTransforms]
  );

  const applyDraggedTransform = useCallback(
    (session: ActiveSession, clientY: number, transitionOverride?: string, silent = false) => {
      const { items, draggedHeight, draggedInitialTop, grabOffsetY } = session;
      const draggedEl = itemRefsMap.current.get(session.itemId);
      if (!draggedEl || items.length === 0) return;

      const vp = getScrollViewport();
      const desiredViewportTop = clientY - grabOffsetY;
      const currentNaturalViewportTop = vp.viewportOrigin + draggedInitialTop - vp.scrollTop;
      const rawDy = desiredViewportTop - currentNaturalViewportTop;

      const minDy = items[0].top - draggedInitialTop - 24;
      const maxDy = items[items.length - 1].bottom - draggedHeight - draggedInitialTop + 24;
      const clampedDy = Math.max(minDy, Math.min(maxDy, rawDy));
      session.currentDy = clampedDy;

      const scale = prefersReducedMotion() ? 1 : LIFT_SCALE;
      draggedEl.style.position = 'relative';
      draggedEl.style.zIndex = '30';
      draggedEl.style.willChange = 'transform';
      if (transitionOverride !== undefined) {
        draggedEl.style.transition = transitionOverride;
      } else {
        draggedEl.style.transition = 'none';
      }
      draggedEl.style.transform = `translate3d(0, ${clampedDy}px, 0) scale(${scale})`;

      updateTargetIndexForCurrentDy(session, silent);
    },
    [getScrollViewport, updateTargetIndexForCurrentDy]
  );

  const handleActivePointerY = useCallback(
    (clientY: number) => {
      const session = sessionRef.current;
      if (!session) return;

      session.lastClientY = clientY;

      if (session.phase === 'armed') {
        const dyFromArmed = clientY - session.armedClientY;
        if (Math.abs(dyFromArmed) > dragStartThresholdPx) {
          session.phase = 'dragging';
          session.hasPointerMovedInDrag = true;
          setPhase('dragging');
        }
        return;
      }

      if (session.phase === 'dragging') {
        session.hasPointerMovedInDrag = true;
        applyDraggedTransform(session, clientY);
      }
    },
    [dragStartThresholdPx, applyDraggedTransform]
  );

  const startAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;

    const tick = (now: number) => {
      const session = sessionRef.current;
      if (!session || session.phase !== 'dragging') {
        autoScrollRafRef.current = null;
        lastAutoScrollTsRef.current = 0;
        return;
      }

      const dt = lastAutoScrollTsRef.current
        ? Math.min(32, Math.max(4, now - lastAutoScrollTsRef.current)) / 1000
        : 16 / 1000;
      lastAutoScrollTsRef.current = now;

      const vp = getScrollViewport();
      const pointerY = session.lastClientY;
      let deltaScroll = 0;

      const distTop = pointerY - vp.topBound;
      const distBottom = vp.bottomBound - pointerY;

      if (distTop < edgeZonePx && vp.scrollTop > 0) {
        const ratio = Math.max(0, Math.min(1, (edgeZonePx - distTop) / edgeZonePx));
        const speed = 150 + ratio * ratio * 780;
        deltaScroll = -speed * dt;
      } else if (distBottom < edgeZonePx && vp.scrollTop < vp.maxScrollTop) {
        const ratio = Math.max(0, Math.min(1, (edgeZonePx - distBottom) / edgeZonePx));
        const speed = 150 + ratio * ratio * 780;
        deltaScroll = speed * dt;
      }

      if (deltaScroll !== 0) {
        const nextScroll = Math.max(0, Math.min(vp.maxScrollTop, vp.scrollTop + deltaScroll));
        if (Math.abs(nextScroll - vp.scrollTop) >= 0.5) {
          setScrollTopValue(nextScroll);
          applyDraggedTransform(session, session.lastClientY);
        }
      }

      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };

    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [edgeZonePx, getScrollViewport, setScrollTopValue, applyDraggedTransform]);

  const abortSession = useCallback(() => {
    clearPendingPress();
    stopAutoScroll();
    detachWindowListeners();
    clearTimers();
    sessionRef.current = null;
    clearAllItemStyles();
    setPhase('idle');
    setActiveId(null);
    setTargetIndex(-1);
    reportDragging(false);
  }, [
    clearPendingPress,
    stopAutoScroll,
    detachWindowListeners,
    clearTimers,
    clearAllItemStyles,
    reportDragging,
  ]);

  const finishCommit = useCallback(() => {
    clearTimers();
    sessionRef.current = null;
    clearAllItemStyles();
    setPhase('idle');
    setActiveId(null);
    setTargetIndex(-1);
    reportDragging(false);
  }, [clearTimers, clearAllItemStyles, reportDragging]);

  const settleAndFinishDrag = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;

    stopAutoScroll();
    detachWindowListeners();
    armClickSuppression(true, session.itemId);

    // Armed without crossing 7px drag threshold -> enter multi-select edit mode
    if (session.phase === 'armed') {
      const tappedId = session.itemId;
      sessionRef.current = null;
      clearAllItemStyles();
      setPhase('idle');
      setActiveId(null);
      setTargetIndex(-1);
      reportDragging(false);
      callbacksRef.current.onLongPressTap?.(tappedId);
      return;
    }

    if (session.phase !== 'dragging') return;

    const reduced = prefersReducedMotion();
    const draggedEl = itemRefsMap.current.get(session.itemId);
    const slotTop = computeSlotTop(session, session.targetIndex);
    const settleDy = slotTop - session.draggedInitialTop;
    session.currentDy = settleDy;
    session.phase = 'settling';

    const ph = placeholderRef.current;
    if (ph) {
      ph.style.transition = reduced ? 'opacity 1ms linear' : 'opacity 180ms ease';
      ph.style.opacity = '0';
    }

    if (draggedEl) {
      draggedEl.style.zIndex = '30';
      draggedEl.style.transition = reduced ? 'transform 1ms linear' : SETTLE_TRANSITION;
      draggedEl.style.transform = `translate3d(0, ${settleDy}px, 0) scale(1)`;
    }

    setPhase('settling');

    const didMove = session.targetIndex !== session.fromIndex;
    const nextOrder = didMove
      ? arrayMove(session.snapshotIds, session.fromIndex, session.targetIndex)
      : null;

    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      const cur = sessionRef.current;
      if (!cur || cur !== session) return;

      if (!didMove || !nextOrder) {
        finishCommit();
        return;
      }

      // Freeze all visual positions at final target slots while onReorder commits to React state
      if (draggedEl) {
        draggedEl.style.transition = 'none';
        draggedEl.style.transform = `translate3d(0, ${settleDy}px, 0)`;
      }
      applySiblingAndPlaceholderTransforms(cur, false);
      if (placeholderRef.current) {
        placeholderRef.current.style.opacity = '0';
      }

      cur.phase = 'committing';
      cur.pendingCommittedOrder = nextOrder;
      setPhase('committing');

      const scheduleCommitFallback = (delayMs: number) => {
        if (commitFallbackTimerRef.current !== null) {
          window.clearTimeout(commitFallbackTimerRef.current);
        }
        commitFallbackTimerRef.current = window.setTimeout(() => {
          commitFallbackTimerRef.current = null;
          if (sessionRef.current === cur) {
            finishCommit();
          }
        }, delayMs);
      };

      scheduleCommitFallback(480);

      Promise.resolve(callbacksRef.current.onReorder(nextOrder))
        .catch(() => {
          // Ignore errors; fallback timer resets cleanly
        })
        .finally(() => {
          if (sessionRef.current === cur && cur.phase === 'committing') {
            scheduleCommitFallback(60);
          }
        });
    }, reduced ? 16 : SETTLE_DURATION_MS + 6);
  }, [
    stopAutoScroll,
    detachWindowListeners,
    armClickSuppression,
    clearAllItemStyles,
    reportDragging,
    finishCommit,
    applySiblingAndPlaceholderTransforms,
  ]);

  // Persistent non-passive touchmove guard while reorder is enabled so Android WebView's
  // compositor honors preventDefault() after the 340ms hold instead of firing pointercancel.
  const hasItems = itemIds.length > 0;
  useEffect(() => {
    if (!reorderEnabled || !hasItems) return;
    const target: EventTarget = listContainerRef?.current ?? window;

    const onContainerTouchStart = (e: Event) => {
      const te = e as TouchEvent;
      if (te.touches.length === 1) {
        const id = te.touches[0].identifier;
        // Chromium dispatches pointerdown immediately before touchstart; bind the true
        // touch identifier to whichever pending press or 0ms handle session just started.
        if (pendingPressRef.current && pendingPressRef.current.touchIdentifier === null) {
          pendingPressRef.current.touchIdentifier = id;
        }
        if (sessionRef.current && sessionRef.current.touchIdentifier === null) {
          sessionRef.current.touchIdentifier = id;
        }
      }
    };

    const onContainerTouchMove = (e: Event) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.phase !== 'armed' && session.phase !== 'dragging') return;
      const te = e as TouchEvent;
      if (te.cancelable) {
        te.preventDefault();
      }
      const touch = findTrackedTouch(te.touches, session.touchIdentifier);
      if (touch) {
        handleActivePointerY(touch.clientY);
      }
    };

    const onContainerTouchEnd = (e: Event) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.phase !== 'armed' && session.phase !== 'dragging') return;
      const te = e as TouchEvent;
      if (session.touchIdentifier !== null) {
        let ended = false;
        for (let i = 0; i < te.changedTouches.length; i++) {
          if (te.changedTouches[i].identifier === session.touchIdentifier) {
            ended = true;
            break;
          }
        }
        if (!ended) return;
      }
      settleAndFinishDrag();
    };

    target.addEventListener('touchstart', onContainerTouchStart, { passive: true });
    target.addEventListener('touchmove', onContainerTouchMove, { passive: false });
    target.addEventListener('touchend', onContainerTouchEnd, { passive: true });

    return () => {
      target.removeEventListener('touchstart', onContainerTouchStart);
      target.removeEventListener('touchmove', onContainerTouchMove);
      target.removeEventListener('touchend', onContainerTouchEnd);
    };
  }, [reorderEnabled, hasItems, listContainerRef, handleActivePointerY, settleAndFinishDrag]);

  const attachWindowListeners = useCallback(
    (pointerId: number) => {
      detachWindowListeners();

      const onWindowPointerMove = (e: PointerEvent) => {
        const session = sessionRef.current;
        if (!session || e.pointerId !== pointerId) return;
        handleActivePointerY(e.clientY);
      };

      const onWindowPointerUp = (e: PointerEvent) => {
        const session = sessionRef.current;
        if (!session || e.pointerId !== pointerId) return;
        settleAndFinishDrag();
      };

      const onWindowPointerCancel = (e: PointerEvent) => {
        const session = sessionRef.current;
        if (!session || e.pointerId !== pointerId) return;
        abortSession();
      };

      const onWindowTouchMove = (e: TouchEvent) => {
        const session = sessionRef.current;
        if (!session) return;
        if (session.phase === 'armed' || session.phase === 'dragging') {
          if (e.cancelable) {
            e.preventDefault();
          }
          const touch = findTrackedTouch(e.touches, session.touchIdentifier);
          if (touch) {
            handleActivePointerY(touch.clientY);
          }
        }
      };

      const onWindowTouchCancel = () => {
        const session = sessionRef.current;
        if (!session) return;
        if (session.phase === 'armed' || session.phase === 'dragging') {
          abortSession();
        }
      };

      const onWindowBlur = () => {
        if (sessionRef.current) {
          abortSession();
        }
      };

      window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
      window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
      window.addEventListener('touchcancel', onWindowTouchCancel);
      window.addEventListener('blur', onWindowBlur);

      windowListenersCleanupRef.current = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
        window.removeEventListener('touchmove', onWindowTouchMove);
        window.removeEventListener('touchcancel', onWindowTouchCancel);
        window.removeEventListener('blur', onWindowBlur);
      };
    },
    [detachWindowListeners, handleActivePointerY, settleAndFinishDrag, abortSession]
  );

  // Calibrate natural top right after entering 'armed' (after data-reordering switches
  // content-visibility: visible) so preSwitchNaturalTop reflects true rendered heights.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || phase !== 'armed') return;
    const draggedEl = itemRefsMap.current.get(session.itemId);
    if (!draggedEl) return;

    const prevTransform = draggedEl.style.transform;
    const prevTransition = draggedEl.style.transition;
    draggedEl.style.transition = 'none';
    draggedEl.style.transform = '';
    const rect = draggedEl.getBoundingClientRect();
    draggedEl.style.transform = prevTransform;
    draggedEl.style.transition = prevTransition;

    session.preSwitchNaturalTop = rect.top;
    session.grabOffsetY = session.lastClientY - rect.top;
  }, [phase]);

  // Measure all items in the continuous list layout synchronously before paint on entering 'dragging',
  // compensating scrollTop and absorbing any uncompensated header-removal shift into temp paddingTop.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || phase !== 'dragging') return;

    const ids = session.snapshotIds;
    const fromIdx = session.fromIndex;
    const draggedEl = itemRefsMap.current.get(session.itemId);
    if (!draggedEl) {
      abortSession();
      return;
    }

    restoreTempPadding();

    // Temporarily clear transforms to read true natural layout coordinates
    for (const id of ids) {
      const el = itemRefsMap.current.get(id);
      if (el) {
        el.style.transition = 'none';
        el.style.transform = '';
      }
    }

    const listEl = listContainerRef?.current ?? null;
    const initialVp = getScrollViewport();
    const preCompDraggedRect = draggedEl.getBoundingClientRect();

    // Compensate vertical shift caused by hiding time-group headers
    const layoutShift = session.preSwitchNaturalTop - preCompDraggedRect.top;
    if (layoutShift > 0.5) {
      let scrollCompensated = 0;
      if (initialVp.scrollTop > 0) {
        const targetScroll = Math.max(
          0,
          Math.min(initialVp.maxScrollTop, initialVp.scrollTop - layoutShift)
        );
        if (Math.abs(targetScroll - initialVp.scrollTop) >= 0.5) {
          setScrollTopValue(targetScroll);
          const afterScrollVp = getScrollViewport();
          scrollCompensated = initialVp.scrollTop - afterScrollVp.scrollTop;
        }
      }

      // When at scrollTop=0 (or scrollTop < layoutShift), absorb the remaining shift into
      // temporary container paddingTop so the dragged card and siblings lock in place cleanly.
      const remainingShift = layoutShift - scrollCompensated;
      if (remainingShift > 0.5 && listEl) {
        const originalPaddingTop = listEl.style.paddingTop;
        const computedBase = parseFloat(window.getComputedStyle(listEl).paddingTop) || 0;
        tempPaddingRef.current = { el: listEl, originalPaddingTop };
        listEl.style.paddingTop = `${computedBase + remainingShift}px`;
      }
    }

    // Read final layout geometry AFTER scroll + temporary padding compensation
    const vp = getScrollViewport();
    const listRect = listEl ? listEl.getBoundingClientRect() : null;
    const measured: MeasuredItem[] = [];
    for (const id of ids) {
      const el = itemRefsMap.current.get(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const top = r.top - vp.viewportOrigin + vp.scrollTop;
      measured.push({
        id,
        top,
        height: r.height,
        bottom: top + r.height,
      });
    }

    if (measured.length !== ids.length) {
      abortSession();
      return;
    }

    const draggedMeasured = measured[fromIdx];
    let draggedSpan = draggedMeasured.height;
    if (fromIdx < measured.length - 1) {
      draggedSpan = measured[fromIdx + 1].top - draggedMeasured.top;
    } else if (fromIdx > 0) {
      draggedSpan = draggedMeasured.bottom - measured[fromIdx - 1].bottom;
    }

    session.items = measured;
    session.draggedHeight = draggedMeasured.height;
    session.draggedInitialTop = draggedMeasured.top;
    session.draggedSpan = Math.max(draggedMeasured.height, draggedSpan);
    session.listContainerTop = listRect
      ? listRect.top - vp.viewportOrigin + vp.scrollTop
      : measured[0].top;

    // Prime siblings & placeholder at initial positions before applying current finger position
    applySiblingAndPlaceholderTransforms(session, false);

    // Apply initial lifted transform (gentle lift transition for 0ms handle press before first move)
    const initialTransition =
      session.mode === 'handle' && !session.hasPointerMovedInDrag
        ? prefersReducedMotion()
          ? 'none'
          : HANDLE_LIFT_TRANSITION
        : 'none';
    applyDraggedTransform(session, session.lastClientY, initialTransition, true);

    startAutoScrollLoop();
  }, [
    phase,
    abortSession,
    restoreTempPadding,
    getScrollViewport,
    listContainerRef,
    setScrollTopValue,
    applySiblingAndPlaceholderTransforms,
    applyDraggedTransform,
    startAutoScrollLoop,
  ]);

  // Synchronously clear frozen transforms on the exact render that commits the new order (0 flicker!)
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session) return;

    if (session.phase === 'committing' && session.pendingCommittedOrder) {
      if (sameIdList(itemIds, session.pendingCommittedOrder)) {
        finishCommit();
        return;
      }
    }

    if (
      (session.phase === 'armed' || session.phase === 'dragging') &&
      !sameIdList(itemIds, session.snapshotIds)
    ) {
      abortSession();
    }
  }, [itemIds, finishCommit, abortSession]);

  // Abort cleanly if reorder becomes disabled mid-session
  useEffect(() => {
    if (!reorderEnabled) {
      const session = sessionRef.current;
      if (session && (session.phase === 'armed' || session.phase === 'dragging')) {
        abortSession();
      }
    }
  }, [reorderEnabled, abortSession]);

  useEffect(() => {
    if (!longPressEnabled) {
      clearPendingPress();
    }
  }, [longPressEnabled, clearPendingPress]);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      clearPendingPress();
      stopAutoScroll();
      detachWindowListeners();
      clearTimers();
      clearClickSuppression();
      sessionRef.current = null;
      clearAllItemStyles();
      reportDragging(false);
    };
  }, [
    clearPendingPress,
    stopAutoScroll,
    detachWindowListeners,
    clearTimers,
    clearClickSuppression,
    clearAllItemStyles,
    reportDragging,
  ]);

  const startArmedSession = useCallback(
    (itemId: string, pointerId: number, touchIdentifier: number | null, clientY: number) => {
      const ids = itemIdsRef.current;
      const fromIndex = ids.indexOf(itemId);
      const el = itemRefsMap.current.get(itemId);
      if (fromIndex < 0 || !el) return;

      const rect = el.getBoundingClientRect();
      const grabOffsetY = clientY - rect.top;

      vibrate(14);
      armClickSuppression(false, itemId);
      reportDragging(true);

      const session: ActiveSession = {
        pointerId,
        touchIdentifier,
        itemId,
        fromIndex,
        targetIndex: fromIndex,
        mode: 'long-press',
        phase: 'armed',
        armedClientY: clientY,
        lastClientY: clientY,
        grabOffsetY,
        preSwitchNaturalTop: rect.top,
        draggedSpan: rect.height,
        draggedHeight: rect.height,
        draggedInitialTop: rect.top,
        listContainerTop: rect.top,
        items: [],
        snapshotIds: ids.slice(),
        currentDy: 0,
        hasPointerMovedInDrag: false,
        pendingCommittedOrder: null,
      };
      sessionRef.current = session;

      const scale = prefersReducedMotion() ? 1 : LIFT_SCALE;
      el.style.position = 'relative';
      el.style.zIndex = '30';
      el.style.willChange = 'transform';
      el.style.transition = prefersReducedMotion() ? 'none' : LIFT_TRANSITION;
      el.style.transform = `translate3d(0, 0, 0) scale(${scale})`;

      attachWindowListeners(pointerId);
      setActiveId(itemId);
      setTargetIndex(fromIndex);
      setPhase('armed');
    },
    [armClickSuppression, reportDragging, attachWindowListeners]
  );

  const startHandleDragSession = useCallback(
    (itemId: string, pointerId: number, touchIdentifier: number | null, clientY: number) => {
      if (!reorderEnabledRef.current || sessionRef.current) return;
      const ids = itemIdsRef.current;
      const fromIndex = ids.indexOf(itemId);
      const el = itemRefsMap.current.get(itemId);
      if (fromIndex < 0 || !el) return;

      clearPendingPress();
      const rect = el.getBoundingClientRect();
      const grabOffsetY = clientY - rect.top;

      vibrate(14);
      armClickSuppression(false, itemId);
      reportDragging(true);

      const session: ActiveSession = {
        pointerId,
        touchIdentifier,
        itemId,
        fromIndex,
        targetIndex: fromIndex,
        mode: 'handle',
        phase: 'dragging',
        armedClientY: clientY,
        lastClientY: clientY,
        grabOffsetY,
        preSwitchNaturalTop: rect.top,
        draggedSpan: rect.height,
        draggedHeight: rect.height,
        draggedInitialTop: rect.top,
        listContainerTop: rect.top,
        items: [],
        snapshotIds: ids.slice(),
        currentDy: 0,
        hasPointerMovedInDrag: false,
        pendingCommittedOrder: null,
      };
      sessionRef.current = session;

      attachWindowListeners(pointerId);
      setActiveId(itemId);
      setTargetIndex(fromIndex);
      setPhase('dragging');
    },
    [clearPendingPress, armClickSuppression, reportDragging, attachWindowListeners]
  );

  const getRowBindProps = useCallback(
    (id: string): RowReorderBindProps => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.isPrimary === false) return;
        if (sessionRef.current) return;

        // Clear any stale click suppression from a prior gesture before checking longPressEnabled
        // so tapping a different row immediately after entering batchMode is never swallowed.
        clearClickSuppression();
        clearPendingPress();

        if (!longPressEnabledRef.current) return;

        const pointerId = e.pointerId;
        const startX = e.clientX;
        const startY = e.clientY;

        const timerId = window.setTimeout(() => {
          const pending = pendingPressRef.current;
          if (!pending || pending.pointerId !== pointerId || pending.itemId !== id) return;
          pendingPressRef.current = null;

          // If drag-reorder is disabled (e.g. searching), fall back directly to multi-select long-press
          if (!reorderEnabledRef.current) {
            vibrate(12);
            fallbackTriggeredPointerIdRef.current = pointerId;
            armClickSuppression(false, id);
            callbacksRef.current.onLongPressTap?.(id);
            return;
          }

          startArmedSession(id, pointerId, pending.touchIdentifier, pending.lastY);
        }, longPressDelayMs);

        pendingPressRef.current = {
          pointerId,
          touchIdentifier: null,
          itemId: id,
          startX,
          startY,
          lastX: startX,
          lastY: startY,
          timerId,
        };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const pending = pendingPressRef.current;
        if (!pending || pending.pointerId !== e.pointerId) return;
        pending.lastX = e.clientX;
        pending.lastY = e.clientY;
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        if (dx * dx + dy * dy > longPressMoveTolerancePx * longPressMoveTolerancePx) {
          clearPendingPress();
        }
      },
      onPointerUp: (e: React.PointerEvent) => {
        const pending = pendingPressRef.current;
        if (pending && pending.pointerId === e.pointerId) {
          clearPendingPress();
        }
        if (fallbackTriggeredPointerIdRef.current === e.pointerId) {
          fallbackTriggeredPointerIdRef.current = null;
          armClickSuppression(true, id);
        }
      },
      onPointerCancel: (e: React.PointerEvent) => {
        const pending = pendingPressRef.current;
        if (pending && pending.pointerId === e.pointerId) {
          clearPendingPress();
        }
        if (fallbackTriggeredPointerIdRef.current === e.pointerId) {
          fallbackTriggeredPointerIdRef.current = null;
          armClickSuppression(true, id);
        }
      },
      onPointerLeave: (e: React.PointerEvent) => {
        // Only cancel an un-fired pending timer; never cancel an active lifted/dragging session!
        const pending = pendingPressRef.current;
        if (pending && pending.pointerId === e.pointerId && !sessionRef.current) {
          clearPendingPress();
        }
        if (fallbackTriggeredPointerIdRef.current === e.pointerId) {
          fallbackTriggeredPointerIdRef.current = null;
          armClickSuppression(true, id);
        }
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (longPressEnabledRef.current || sessionRef.current) {
          e.preventDefault();
        }
      },
    }),
    [
      clearClickSuppression,
      clearPendingPress,
      longPressDelayMs,
      longPressMoveTolerancePx,
      armClickSuppression,
      startArmedSession,
    ]
  );

  const getHandleBindProps = useCallback(
    (id: string): HandleReorderBindProps => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.isPrimary === false) return;
        if (!reorderEnabledRef.current) return;
        e.stopPropagation();
        if (e.pointerType === 'mouse') {
          e.preventDefault();
        }
        startHandleDragSession(id, e.pointerId, null, e.clientY);
      },
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
      },
    }),
    [startHandleDragSession]
  );

  const isDragging = phase === 'dragging' || phase === 'settling' || phase === 'committing';
  const isActive = phase !== 'idle';

  return {
    phase,
    activeId,
    isDragging,
    isActive,
    targetIndex,
    setItemRef,
    setPlaceholderRef,
    getRowBindProps,
    getHandleBindProps,
    consumeSuppressedClick,
    cancelDrag: abortSession,
  };
}
