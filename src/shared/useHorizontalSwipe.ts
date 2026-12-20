import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

export interface HorizontalSwipeOptions {
  enabled?: boolean;
  edgeGuardPx?: number;
  minDistancePx?: number;
  dominanceRatio?: number;
  maxDurationMs?: number;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onDragMove?: (offsetX: number) => void;
  onDragEnd?: (committed: boolean) => void;
}

interface SwipeStart {
  x: number;
  y: number;
  time: number;
  axis: 'pending' | 'horizontal' | 'vertical';
}

const AXIS_LOCK_PX = 10;
const HORIZONTAL_LOCK_RATIO = 1.25;
const MAX_DRAG_OFFSET_PX = 132;
const DRAG_DAMPING = 0.78;

function isSwipeIgnoredTarget(target: EventTarget | null): boolean {
  const el =
    target instanceof Element
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;
  if (!el) return false;
  return Boolean(
    el.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [data-no-swipe="true"]'
    )
  );
}

/**
 * Edge-safe horizontal swipe gesture hook with interactive drag-follow callbacks.
 * Ignores touches starting within `edgeGuardPx` of either screen edge so Android
 * full-screen edge back gestures are never intercepted.
 */
export function useHorizontalSwipe(options: HorizontalSwipeOptions): {
  onTouchStart: React.TouchEventHandler;
  onTouchMove: React.TouchEventHandler;
  onTouchEnd: React.TouchEventHandler;
  onTouchCancel: React.TouchEventHandler;
} {
  const {
    enabled = true,
    edgeGuardPx = 36,
    minDistancePx = 56,
    dominanceRatio = 1.6,
    maxDurationMs = 650,
    onSwipeLeft,
    onSwipeRight,
    onDragMove,
    onDragEnd,
  } = options;

  const startRef = useRef<SwipeStart | null>(null);
  const callbacksRef = useRef({ onSwipeLeft, onSwipeRight, onDragMove, onDragEnd });
  callbacksRef.current = { onSwipeLeft, onSwipeRight, onDragMove, onDragEnd };

  // Cleanly release any in-flight drag if swipe becomes disabled mid-gesture
  useEffect(() => {
    if (!enabled && startRef.current) {
      const wasHorizontal = startRef.current.axis === 'horizontal';
      startRef.current = null;
      if (wasHorizontal) {
        callbacksRef.current.onDragEnd?.(false);
      }
    }
  }, [enabled]);

  const onTouchStart = useCallback<React.TouchEventHandler>(
    (e) => {
      if (!enabled || e.touches.length !== 1 || isSwipeIgnoredTarget(e.target)) {
        if (startRef.current?.axis === 'horizontal') {
          callbacksRef.current.onDragEnd?.(false);
        }
        startRef.current = null;
        return;
      }
      const touch = e.touches[0];
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (
        touch.clientX < edgeGuardPx ||
        (viewportWidth > 0 && touch.clientX > viewportWidth - edgeGuardPx)
      ) {
        startRef.current = null;
        return;
      }
      startRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        axis: 'pending',
      };
    },
    [enabled, edgeGuardPx]
  );

  const onTouchMove = useCallback<React.TouchEventHandler>(
    (e) => {
      const start = startRef.current;
      if (!enabled || !start) return;

      if (e.touches.length > 1) {
        const wasHorizontal = start.axis === 'horizontal';
        startRef.current = null;
        if (wasHorizontal) {
          callbacksRef.current.onDragEnd?.(false);
        }
        return;
      }
      if (e.touches.length === 0) return;

      const touch = e.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      if (start.axis === 'pending') {
        if (absDx < AXIS_LOCK_PX && absDy < AXIS_LOCK_PX) return;
        if (absDx > absDy * HORIZONTAL_LOCK_RATIO) {
          start.axis = 'horizontal';
        } else {
          start.axis = 'vertical';
          return;
        }
      }

      if (start.axis === 'horizontal') {
        const damped = Math.sign(dx) * Math.min(absDx * DRAG_DAMPING, MAX_DRAG_OFFSET_PX);
        callbacksRef.current.onDragMove?.(damped);
      }
    },
    [enabled]
  );

  const onTouchEnd = useCallback<React.TouchEventHandler>(
    (e) => {
      const start = startRef.current;
      startRef.current = null;
      if (!enabled || !start) return;

      const wasHorizontal = start.axis === 'horizontal';
      if (start.axis === 'vertical' || e.changedTouches.length === 0) {
        if (wasHorizontal) callbacksRef.current.onDragEnd?.(false);
        return;
      }

      const elapsed = Date.now() - start.time;
      const touch = e.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      const committed =
        elapsed <= maxDurationMs && absDx >= minDistancePx && absDx >= absDy * dominanceRatio;

      if (!committed) {
        if (wasHorizontal) callbacksRef.current.onDragEnd?.(false);
        return;
      }

      if (wasHorizontal) callbacksRef.current.onDragEnd?.(true);

      if (dx < 0) {
        callbacksRef.current.onSwipeLeft?.();
      } else {
        callbacksRef.current.onSwipeRight?.();
      }
    },
    [enabled, minDistancePx, dominanceRatio, maxDurationMs]
  );

  const onTouchCancel = useCallback<React.TouchEventHandler>(() => {
    const wasHorizontal = startRef.current?.axis === 'horizontal';
    startRef.current = null;
    if (wasHorizontal) {
      callbacksRef.current.onDragEnd?.(false);
    }
  }, []);

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
}
