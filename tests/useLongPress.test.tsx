import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLongPress } from '../src/shared/useLongPress';

describe('useLongPress', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
  });

  function renderHarness(opts: {
    enabled?: boolean;
    onLongPress: (id: string) => void;
    onClick: (id: string) => void;
  }) {
    const Harness: React.FC<{ enabled: boolean }> = ({ enabled }) => {
      const { getBindProps, consumeSuppressedClick } = useLongPress<string>(opts.onLongPress, {
        delayMs: 420,
        moveTolerancePx: 10,
        enabled,
      });

      return (
        <button
          type="button"
          data-testid="row"
          {...getBindProps('doc-1')}
          onClick={() => {
            if (consumeSuppressedClick()) return;
            opts.onClick('doc-1');
          }}
        >
          Row
        </button>
      );
    };

    const renderWith = (enabled: boolean) => {
      act(() => {
        root.render(<Harness enabled={enabled} />);
      });
      return container.querySelector('[data-testid="row"]') as HTMLButtonElement;
    };

    const btn = renderWith(opts.enabled ?? true);
    return { btn, rerenderEnabled: renderWith };
  }

  function pointerEvent(
    type: string,
    init: Partial<PointerEventInit> & { pointerId?: number; pointerType?: string; isPrimary?: boolean } = {}
  ) {
    const ev = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: init.button ?? 0,
      clientX: init.clientX ?? 50,
      clientY: init.clientY ?? 50,
    });
    Object.defineProperties(ev, {
      pointerId: { value: init.pointerId ?? 1 },
      pointerType: { value: init.pointerType ?? 'touch' },
      isPrimary: { value: init.isPrimary ?? true },
    });
    return ev;
  }

  it('triggers long-press after delay and suppresses trailing click even after prolonged hold and enabled=false flip', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    const { btn, rerenderEnabled } = renderHarness({ onLongPress, onClick });

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 50 }));
      vi.advanceTimersByTime(420);
    });
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith('doc-1');

    // Simulate entering batchMode (enabled flips to false while finger 1 is still down)
    rerenderEnabled(false);

    // Second finger touches and lifts while finger 1 is still down — must NOT clear finger 1's suppression
    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, isPrimary: false, clientX: 60, clientY: 60 }));
      btn.dispatchEvent(pointerEvent('pointerup', { pointerId: 2, isPrimary: false, clientX: 60, clientY: 60 }));
    });

    // Finger 1 holds 1.2s more, then lifts and fires click
    act(() => {
      vi.advanceTimersByTime(1200);
      btn.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, clientX: 50, clientY: 50 }));
      btn.click();
    });
    expect(onClick).not.toHaveBeenCalled();

    // Next normal tap works immediately
    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 3, clientX: 50, clientY: 50 }));
      vi.advanceTimersByTime(80);
      btn.dispatchEvent(pointerEvent('pointerup', { pointerId: 3, clientX: 50, clientY: 50 }));
      btn.click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('ignores secondary finger pointerup while primary finger is counting down', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    const { btn } = renderHarness({ onLongPress, onClick });

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, isPrimary: true }));
      vi.advanceTimersByTime(200);
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, isPrimary: false }));
      btn.dispatchEvent(pointerEvent('pointerup', { pointerId: 2, isPrimary: false }));
      vi.advanceTimersByTime(230);
    });

    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('cancels long-press on scroll drift or pointercancel', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    const { btn } = renderHarness({ onLongPress, onClick });

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 50 }));
      vi.advanceTimersByTime(150);
      btn.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, clientX: 50, clientY: 75 }));
      vi.advanceTimersByTime(400);
    });
    expect(onLongPress).not.toHaveBeenCalled();

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, clientX: 50, clientY: 50 }));
      vi.advanceTimersByTime(150);
      btn.dispatchEvent(pointerEvent('pointercancel', { pointerId: 2 }));
      vi.advanceTimersByTime(400);
    });
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('rejects right-click mouse presses and prevents native contextmenu', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    const { btn } = renderHarness({ onLongPress, onClick });

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 2 }));
      vi.advanceTimersByTime(500);
    });
    expect(onLongPress).not.toHaveBeenCalled();

    const ctxEv = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      btn.dispatchEvent(ctxEv);
    });
    expect(ctxEv.defaultPrevented).toBe(true);
  });

  it('does not trigger when disabled (already in multi-select mode)', () => {
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    const { btn } = renderHarness({ enabled: false, onLongPress, onClick });

    act(() => {
      btn.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1 }));
      vi.advanceTimersByTime(500);
      btn.dispatchEvent(pointerEvent('pointerup', { pointerId: 1 }));
      btn.click();
    });

    expect(onLongPress).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
