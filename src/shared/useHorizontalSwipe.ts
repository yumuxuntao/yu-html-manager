import { useCallback, useRef } from 'react';
import type React from 'react';

export interface HorizontalSwipeOptions {
  enabled?: boolean;
  edgeGuardPx?: number;
  minDistancePx?: number;
  dominanceRatio?: number;
  maxDurationMs?: number;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
}

interface SwipeStart {
  x: number;
  y: number;
  time: number;
}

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
 * Edge-safe horizontal swipe gesture hook for top-level mobile view switching.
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
  } = options;

  const startRef = useRef<SwipeStart | null>(null);
  const callbacksRef = useRef({ onSwipeLeft, onSwipeRight });
  callbacksRef.current = { onSwipeLeft, onSwipeRight };

  const onTouchStart = useCallback<React.TouchEventHandler>(
    (e) => {
      if (!enabled || e.touches.length !== 1 || isSwipeIgnoredTarget(e.target)) {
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
      };
    },
    [enabled, edgeGuardPx]
  );

  const onTouchMove = useCallback<React.TouchEventHandler>((e) => {
    if (e.touches.length > 1) {
      startRef.current = null;
    }
  }, []);

  const onTouchEnd = useCallback<React.TouchEventHandler>(
    (e) => {
      const start = startRef.current;
      startRef.current = null;
      if (!enabled || !start || e.changedTouches.length === 0) return;

      const elapsed = Date.now() - start.time;
      if (elapsed > maxDurationMs) return;

      const touch = e.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      if (absDx < minDistancePx || absDx < absDy * dominanceRatio) return;

      if (dx < 0) {
        callbacksRef.current.onSwipeLeft?.();
      } else {
        callbacksRef.current.onSwipeRight?.();
      }
    },
    [enabled, minDistancePx, dominanceRatio, maxDurationMs]
  );

  const onTouchCancel = useCallback<React.TouchEventHandler>(() => {
    startRef.current = null;
  }, []);

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
}
