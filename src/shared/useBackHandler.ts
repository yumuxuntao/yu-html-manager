import { useEffect, useRef } from 'react';
import { htmlIntentBridge } from '../native/htmlIntentBridge';

/**
 * Priority bands for Android hardware / gesture back button interception.
 * Higher priority closes first; ties break by LIFO registration order.
 */
export const BACK_PRIORITY = {
  TAB: 10,
  SUB_VIEW: 20,
  BATCH_MODE: 30,
  VIEWER: 40,
  SHEET: 50,
  MODAL: 60,
  BLOCKING: 70,
} as const;

interface BackEntry {
  id: number;
  priority: number;
  handler: () => boolean | void;
}

const backStack: BackEntry[] = [];
let nextEntryId = 1;
let lastNativeEnabled: boolean | null = null;

function syncNativeIntercept(force = false): void {
  const shouldIntercept = backStack.length > 0;
  if (!force && lastNativeEnabled === shouldIntercept) return;
  lastNativeEnabled = shouldIntercept;
  void htmlIntentBridge.setBackInterceptEnabled(shouldIntercept);
}

/**
 * Dispatches a back press through registered handlers in descending priority
 * (and LIFO order within the same priority). Returns true if any handler consumed it.
 */
export function dispatchBackPress(): boolean {
  if (backStack.length === 0) return false;

  const ordered = [...backStack].sort(
    (a, b) => b.priority - a.priority || b.id - a.id
  );

  for (const entry of ordered) {
    const result = entry.handler();
    if (result !== false) {
      return true;
    }
  }
  return false;
}

/**
 * Mounts the native Android back-press bridge once at the application root.
 * When no active UI layer consumes the back event, falls back to minimizing the app.
 */
export function installAndroidBackBridge(): () => void {
  const removeListener = htmlIntentBridge.onHardwareBackPress(() => {
    const consumed = dispatchBackPress();
    if (!consumed) {
      void htmlIntentBridge.minimizeApp();
    }
  });
  syncNativeIntercept(true);

  return () => {
    removeListener();
    lastNativeEnabled = false;
    void htmlIntentBridge.setBackInterceptEnabled(false);
  };
}

/**
 * Registers an active back-button interceptor while `enabled` is true.
 * Uses a ref for `onBack` so handler closures stay fresh without disturbing LIFO order.
 */
export function useBackHandler(
  enabled: boolean,
  onBack: () => boolean | void,
  priority: number = BACK_PRIORITY.SHEET
): void {
  const handlerRef = useRef(onBack);
  handlerRef.current = onBack;

  useEffect(() => {
    if (!enabled) return;

    const entry: BackEntry = {
      id: nextEntryId++,
      priority,
      handler: () => handlerRef.current(),
    };
    backStack.push(entry);
    syncNativeIntercept();

    return () => {
      const idx = backStack.indexOf(entry);
      if (idx !== -1) {
        backStack.splice(idx, 1);
      }
      syncNativeIntercept();
    };
  }, [enabled, priority]);
}

/** Test-only helper to clear any residual state between unit tests. */
export function __resetBackStackForTests(): void {
  backStack.length = 0;
  nextEntryId = 1;
  lastNativeEnabled = null;
}
