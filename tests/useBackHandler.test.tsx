import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { htmlIntentBridge } from '../src/native/htmlIntentBridge';
import {
  BACK_PRIORITY,
  __resetBackStackForTests,
  dispatchBackPress,
  installAndroidBackBridge,
  useBackHandler,
} from '../src/shared/useBackHandler';

describe('useBackHandler', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetBackStackForTests();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    __resetBackStackForTests();
  });

  it('closes nested batch-mode overlays first, then exits multi-select, then falls back to minimizeApp', () => {
    const setInterceptSpy = vi
      .spyOn(htmlIntentBridge, 'setBackInterceptEnabled')
      .mockResolvedValue(undefined);
    const minimizeSpy = vi.spyOn(htmlIntentBridge, 'minimizeApp').mockResolvedValue(undefined);
    let nativeListener: (() => void) | null = null;
    vi.spyOn(htmlIntentBridge, 'onHardwareBackPress').mockImplementation((fn) => {
      nativeListener = fn;
      return () => {
        nativeListener = null;
      };
    });

    const cleanupBridge = installAndroidBackBridge();
    expect(setInterceptSpy).toHaveBeenLastCalledWith(false);

    let setBatch!: React.Dispatch<React.SetStateAction<boolean>>;
    let setMoveOpen!: React.Dispatch<React.SetStateAction<boolean>>;
    let setDeleteOpen!: React.Dispatch<React.SetStateAction<boolean>>;

    const Harness: React.FC = () => {
      const [batchMode, _setBatch] = useState(false);
      const [moveOpen, _setMove] = useState(false);
      const [deleteOpen, _setDelete] = useState(false);
      setBatch = _setBatch;
      setMoveOpen = _setMove;
      setDeleteOpen = _setDelete;

      useBackHandler(batchMode, () => setBatch(false), BACK_PRIORITY.BATCH_MODE);
      useBackHandler(moveOpen, () => setMoveOpen(false), BACK_PRIORITY.SHEET);
      useBackHandler(deleteOpen, () => setDeleteOpen(false), BACK_PRIORITY.MODAL);

      return (
        <div
          data-testid="state"
          data-batch={String(batchMode)}
          data-move={String(moveOpen)}
          data-delete={String(deleteOpen)}
        />
      );
    };

    act(() => {
      root.render(<Harness />);
    });

    const getState = () => {
      const el = container.querySelector('[data-testid="state"]')!;
      return {
        batch: el.getAttribute('data-batch') === 'true',
        move: el.getAttribute('data-move') === 'true',
        del: el.getAttribute('data-delete') === 'true',
      };
    };

    // Enter multi-select + open move sheet + open delete modal
    act(() => {
      setBatch(true);
      setMoveOpen(true);
      setDeleteOpen(true);
    });
    expect(setInterceptSpy).toHaveBeenLastCalledWith(true);
    expect(getState()).toEqual({ batch: true, move: true, del: true });

    // 1st back press: closes highest priority MODAL (delete confirm)
    act(() => {
      nativeListener?.();
    });
    expect(getState()).toEqual({ batch: true, move: true, del: false });
    expect(minimizeSpy).not.toHaveBeenCalled();

    // 2nd back press: closes SHEET (move category picker), stays in multi-select
    act(() => {
      nativeListener?.();
    });
    expect(getState()).toEqual({ batch: true, move: false, del: false });
    expect(minimizeSpy).not.toHaveBeenCalled();

    // 3rd back press: exits BATCH_MODE (multi-select) instead of exiting the app
    act(() => {
      nativeListener?.();
    });
    expect(getState()).toEqual({ batch: false, move: false, del: false });
    expect(setInterceptSpy).toHaveBeenLastCalledWith(false);
    expect(minimizeSpy).not.toHaveBeenCalled();

    // 4th back press (race fallback if native still fires): minimizes app
    act(() => {
      nativeListener?.();
    });
    expect(minimizeSpy).toHaveBeenCalledTimes(1);

    cleanupBridge();
  });

  it('respects LIFO ordering within the same priority and keeps handler closures fresh', () => {
    const order: string[] = [];

    const Harness: React.FC<{ count: number; openSecond: boolean }> = ({ count, openSecond }) => {
      useBackHandler(
        true,
        () => {
          order.push(`first:${count}`);
        },
        BACK_PRIORITY.SHEET
      );
      useBackHandler(
        openSecond,
        () => {
          order.push(`second:${count}`);
        },
        BACK_PRIORITY.SHEET
      );
      return null;
    };

    act(() => {
      root.render(<Harness count={1} openSecond={true} />);
    });
    act(() => {
      root.render(<Harness count={2} openSecond={true} />);
    });

    expect(dispatchBackPress()).toBe(true);
    expect(order).toEqual(['second:2']);

    act(() => {
      root.render(<Harness count={3} openSecond={false} />);
    });
    expect(dispatchBackPress()).toBe(true);
    expect(order).toEqual(['second:2', 'first:3']);
  });

  it('falls through to lower handler when a handler explicitly returns false', () => {
    const called: string[] = [];

    const Harness: React.FC = () => {
      useBackHandler(
        true,
        () => {
          called.push('lower');
        },
        BACK_PRIORITY.BATCH_MODE
      );
      useBackHandler(
        true,
        () => {
          called.push('upper-skip');
          return false;
        },
        BACK_PRIORITY.MODAL
      );
      return null;
    };

    act(() => {
      root.render(<Harness />);
    });

    expect(dispatchBackPress()).toBe(true);
    expect(called).toEqual(['upper-skip', 'lower']);
  });

  it('disables native back interception cleanly on unmount', () => {
    const setInterceptSpy = vi
      .spyOn(htmlIntentBridge, 'setBackInterceptEnabled')
      .mockResolvedValue(undefined);

    const Harness: React.FC = () => {
      useBackHandler(true, () => {}, BACK_PRIORITY.BATCH_MODE);
      return null;
    };

    act(() => {
      root.render(<Harness />);
    });
    expect(setInterceptSpy).toHaveBeenLastCalledWith(true);

    act(() => {
      root.unmount();
    });
    expect(setInterceptSpy).toHaveBeenLastCalledWith(false);
    expect(dispatchBackPress()).toBe(false);
  });

  it('unwinds folder detail -> folder overview -> primary home view -> minimize in strict order', () => {
    const minimizeSpy = vi.spyOn(htmlIntentBridge, 'minimizeApp').mockResolvedValue(undefined);
    let nativeListener: (() => void) | null = null;
    vi.spyOn(htmlIntentBridge, 'onHardwareBackPress').mockImplementation((fn) => {
      nativeListener = fn;
      return () => {
        nativeListener = null;
      };
    });
    vi.spyOn(htmlIntentBridge, 'setBackInterceptEnabled').mockResolvedValue(undefined);

    const cleanupBridge = installAndroidBackBridge();

    let setView!: React.Dispatch<React.SetStateAction<'docs' | 'folders'>>;
    let setFolderId!: React.Dispatch<React.SetStateAction<string | null>>;
    let setBatch!: React.Dispatch<React.SetStateAction<boolean>>;

    const Harness: React.FC = () => {
      const [view, _setView] = useState<'docs' | 'folders'>('folders');
      const [folderId, _setFolderId] = useState<string | null>('cat-1');
      const [batch, _setBatch] = useState(true);
      setView = _setView;
      setFolderId = _setFolderId;
      setBatch = _setBatch;

      useBackHandler(batch, () => setBatch(false), BACK_PRIORITY.BATCH_MODE);
      useBackHandler(
        Boolean(folderId),
        () => {
          setFolderId(null);
          setView('folders');
        },
        BACK_PRIORITY.SUB_VIEW
      );
      useBackHandler(!folderId && view !== 'docs', () => setView('docs'), BACK_PRIORITY.TAB);

      return <div data-testid="nav" data-view={view} data-folder={folderId ?? ''} data-batch={String(batch)} />;
    };

    act(() => {
      root.render(<Harness />);
    });

    const snap = () => {
      const el = container.querySelector('[data-testid="nav"]')!;
      return {
        view: el.getAttribute('data-view'),
        folder: el.getAttribute('data-folder'),
        batch: el.getAttribute('data-batch') === 'true',
      };
    };

    // 1st back: exit multi-select, stay inside folder detail
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'folders', folder: 'cat-1', batch: false });

    // 2nd back: exit folder detail, return to folder overview
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'folders', folder: '', batch: false });

    // 3rd back: return from folder overview to primary home view ('docs')
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'docs', folder: '', batch: false });
    expect(minimizeSpy).not.toHaveBeenCalled();

    // 4th back: now at root home view -> minimize app
    act(() => nativeListener?.());
    expect(minimizeSpy).toHaveBeenCalledTimes(1);

    // Silence unused setter warnings in strict TS
    expect(typeof setView).toBe('function');
    expect(typeof setFolderId).toBe('function');
    expect(typeof setBatch).toBe('function');

    cleanupBridge();
  });

  it('unwinds folder quick-import and folder batch-delete modal cleanly back to folder overview', () => {
    const minimizeSpy = vi.spyOn(htmlIntentBridge, 'minimizeApp').mockResolvedValue(undefined);
    let nativeListener: (() => void) | null = null;
    vi.spyOn(htmlIntentBridge, 'onHardwareBackPress').mockImplementation((fn) => {
      nativeListener = fn;
      return () => {
        nativeListener = null;
      };
    });
    vi.spyOn(htmlIntentBridge, 'setBackInterceptEnabled').mockResolvedValue(undefined);

    const cleanupBridge = installAndroidBackBridge();

    let setQuickImport!: React.Dispatch<React.SetStateAction<string | null>>;
    let setFolderBatch!: React.Dispatch<React.SetStateAction<boolean>>;
    let setFolderDeleteConfirm!: React.Dispatch<React.SetStateAction<boolean>>;

    const Harness: React.FC = () => {
      const [view, setView] = useState<'docs' | 'folders'>('docs');
      const [quickImport, _setQuickImport] = useState<string | null>('cat-1');
      const [folderBatch, _setFolderBatch] = useState(false);
      const [folderDeleteConfirm, _setFolderDeleteConfirm] = useState(false);
      setQuickImport = _setQuickImport;
      setFolderBatch = _setFolderBatch;
      setFolderDeleteConfirm = _setFolderDeleteConfirm;

      useBackHandler(
        Boolean(quickImport),
        () => {
          setQuickImport(null);
          setView('folders');
        },
        BACK_PRIORITY.BATCH_MODE
      );
      useBackHandler(
        folderBatch,
        () => {
          setFolderBatch(false);
          setFolderDeleteConfirm(false);
        },
        BACK_PRIORITY.BATCH_MODE
      );
      useBackHandler(
        folderDeleteConfirm,
        () => setFolderDeleteConfirm(false),
        BACK_PRIORITY.MODAL
      );
      useBackHandler(!quickImport && view !== 'docs', () => setView('docs'), BACK_PRIORITY.TAB);

      return (
        <div
          data-testid="quick"
          data-view={view}
          data-quick={quickImport ?? ''}
          data-fbatch={String(folderBatch)}
          data-fdel={String(folderDeleteConfirm)}
        />
      );
    };

    act(() => {
      root.render(<Harness />);
    });

    const snap = () => {
      const el = container.querySelector('[data-testid="quick"]')!;
      return {
        view: el.getAttribute('data-view'),
        quick: el.getAttribute('data-quick'),
        fbatch: el.getAttribute('data-fbatch') === 'true',
        fdel: el.getAttribute('data-fdel') === 'true',
      };
    };

    // 1st back: cancel quick-import multi-select -> returns to folder overview
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'folders', quick: '', fbatch: false, fdel: false });

    // Enter folder multi-select + open delete confirmation
    act(() => {
      setFolderBatch(true);
      setFolderDeleteConfirm(true);
    });

    // 2nd back: close folder batch delete confirm, stay in folder multi-select
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'folders', quick: '', fbatch: true, fdel: false });

    // 3rd back: exit folder multi-select, stay on folder overview
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'folders', quick: '', fbatch: false, fdel: false });

    // 4th back: return from folder overview to primary home view
    act(() => nativeListener?.());
    expect(snap()).toEqual({ view: 'docs', quick: '', fbatch: false, fdel: false });
    expect(minimizeSpy).not.toHaveBeenCalled();

    // 5th back: now at root -> minimize app
    act(() => nativeListener?.());
    expect(minimizeSpy).toHaveBeenCalledTimes(1);

    cleanupBridge();
  });
});
