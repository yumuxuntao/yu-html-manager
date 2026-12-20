import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

export interface UseLongPressOptions {
  delayMs?: number;
  moveTolerancePx?: number;
  enabled?: boolean;
}

export interface LongPressBindProps {
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
  onPointerLeave: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

/**
 * Scroll-safe, multi-touch-safe, Android WebView–friendly long-press detector.
 * - Tracks `activePointerIdRef` across down/move/up/cancel/leave so secondary fingers never
 *   cancel an active press or prematurely clear click suppression.
 * - Cancels immediately if pointer drifts beyond `moveTolerancePx` (scrolling never misfires).
 * - Suppresses the trailing `click` even if the user keeps holding after long-press fires before lifting.
 * - Prevents native WebView `contextmenu` callouts on long-pressable rows.
 */
export function useLongPress<T>(
  onLongPress: (item: T) => void,
  options: UseLongPressOptions = {}
) {
  const { delayMs = 420, moveTolerancePx = 10, enabled = true } = options;

  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;

  const timerRef = useRef<number | null>(null);
  const cleanupSuppressTimerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const triggeredRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  const clearSuppressCleanupTimer = useCallback(() => {
    if (cleanupSuppressTimerRef.current !== null) {
      window.clearTimeout(cleanupSuppressTimerRef.current);
      cleanupSuppressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      // Cancel any pending (untriggered) timer, but preserve activePointerIdRef if a long-press
      // just fired and the triggering finger is still held down.
      clearPendingTimer();
      if (!triggeredRef.current) {
        activePointerIdRef.current = null;
      }
    }
  }, [enabled, clearPendingTimer]);

  useEffect(() => {
    return () => {
      clearPendingTimer();
      clearSuppressCleanupTimer();
      activePointerIdRef.current = null;
    };
  }, [clearPendingTimer, clearSuppressCleanupTimer]);

  const finishPointer = useCallback(
    (e: React.PointerEvent) => {
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
        return;
      }
      clearPendingTimer();
      activePointerIdRef.current = null;
      if (triggeredRef.current) {
        // Keep click suppressed for the click event fired right after pointerup
        triggeredRef.current = false;
        suppressNextClickRef.current = true;
        clearSuppressCleanupTimer();
        cleanupSuppressTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = false;
          cleanupSuppressTimerRef.current = null;
        }, 450);
      }
    },
    [clearPendingTimer, clearSuppressCleanupTimer]
  );

  const getBindProps = useCallback(
    (item: T): LongPressBindProps => ({
      onPointerDown: (e: React.PointerEvent) => {
        // Ignore non-primary mouse buttons and secondary multi-touch fingers
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.isPrimary === false) return;
        if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
          return;
        }
        if (!enabled) {
          // If the triggering finger is still held down, never clear its suppression state
          if (!triggeredRef.current) {
            suppressNextClickRef.current = false;
            clearSuppressCleanupTimer();
          }
          return;
        }

        triggeredRef.current = false;
        suppressNextClickRef.current = false;
        clearSuppressCleanupTimer();
        clearPendingTimer();

        activePointerIdRef.current = e.pointerId;
        startPosRef.current = { x: e.clientX, y: e.clientY };
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          startPosRef.current = null;
          triggeredRef.current = true;
          suppressNextClickRef.current = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(12);
            } catch {
              // Ignore unsupported vibrate
            }
          }
          callbackRef.current(item);
        }, delayMs);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (timerRef.current === null || !startPosRef.current) return;
        if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
        const dx = e.clientX - startPosRef.current.x;
        const dy = e.clientY - startPosRef.current.y;
        if (dx * dx + dy * dy > moveTolerancePx * moveTolerancePx) {
          clearPendingTimer();
          activePointerIdRef.current = null;
        }
      },
      onPointerUp: finishPointer,
      onPointerCancel: finishPointer,
      onPointerLeave: finishPointer,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
      },
    }),
    [enabled, delayMs, moveTolerancePx, clearPendingTimer, clearSuppressCleanupTimer, finishPointer]
  );

  const consumeSuppressedClick = useCallback((): boolean => {
    if (triggeredRef.current || suppressNextClickRef.current) {
      triggeredRef.current = false;
      suppressNextClickRef.current = false;
      clearSuppressCleanupTimer();
      return true;
    }
    return false;
  }, [clearSuppressCleanupTimer]);

  return { getBindProps, consumeSuppressedClick };
}
