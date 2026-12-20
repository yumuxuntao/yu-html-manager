import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHorizontalSwipe } from '../src/shared/useHorizontalSwipe';

function dispatchTouch(
  el: Element,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  points: Array<{ clientX: number; clientY: number }>
) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    touches: { value: type === 'touchend' || type === 'touchcancel' ? [] : points },
    changedTouches: { value: points },
  });
  el.dispatchEvent(ev);
}

describe('useHorizontalSwipe', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true });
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

  function renderArea(opts: {
    enabled?: boolean;
    onSwipeLeft: () => void;
    onSwipeRight: () => void;
    onDragMove?: (offsetX: number) => void;
    onDragEnd?: (committed: boolean) => void;
  }) {
    const Area: React.FC = () => {
      const handlers = useHorizontalSwipe({
        enabled: opts.enabled ?? true,
        onSwipeLeft: opts.onSwipeLeft,
        onSwipeRight: opts.onSwipeRight,
        onDragMove: opts.onDragMove,
        onDragEnd: opts.onDragEnd,
      });
      return (
        <div data-testid="area" {...handlers}>
          <input data-testid="input" />
          <div data-testid="noswipe" data-no-swipe="true">
            <span data-testid="noswipe-label">换位</span>
          </div>
        </div>
      );
    };

    act(() => {
      root.render(<Area />);
    });

    return {
      area: container.querySelector('[data-testid="area"]')!,
      input: container.querySelector('[data-testid="input"]')!,
      noSwipe: container.querySelector('[data-testid="noswipe"]')!,
    };
  }

  it('triggers onSwipeRight and onSwipeLeft for mid-screen horizontal swipes', () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const { area } = renderArea({ onSwipeLeft, onSwipeRight });

    dispatchTouch(area, 'touchstart', [{ clientX: 120, clientY: 200 }]);
    vi.advanceTimersByTime(120);
    dispatchTouch(area, 'touchend', [{ clientX: 220, clientY: 205 }]);
    expect(onSwipeRight).toHaveBeenCalledTimes(1);
    expect(onSwipeLeft).not.toHaveBeenCalled();

    dispatchTouch(area, 'touchstart', [{ clientX: 240, clientY: 200 }]);
    vi.advanceTimersByTime(120);
    dispatchTouch(area, 'touchend', [{ clientX: 140, clientY: 210 }]);
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });

  it('ignores touches starting near left or right screen edges to preserve Android back gesture', () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const { area } = renderArea({ onSwipeLeft, onSwipeRight });

    // Left edge (x=15 < 36)
    dispatchTouch(area, 'touchstart', [{ clientX: 15, clientY: 200 }]);
    dispatchTouch(area, 'touchend', [{ clientX: 160, clientY: 200 }]);

    // Right edge (x=385 > 400 - 36)
    dispatchTouch(area, 'touchstart', [{ clientX: 385, clientY: 200 }]);
    dispatchTouch(area, 'touchend', [{ clientX: 220, clientY: 200 }]);

    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(onSwipeRight).not.toHaveBeenCalled();
  });

  it('ignores vertical scrolls, multi-touch, inputs, no-swipe zones, and disabled state', () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const { area, input, noSwipe } = renderArea({ onSwipeLeft, onSwipeRight });

    // Vertical scroll (dx=60, dy=90 -> ratio < 1.6)
    dispatchTouch(area, 'touchstart', [{ clientX: 150, clientY: 200 }]);
    dispatchTouch(area, 'touchend', [{ clientX: 210, clientY: 290 }]);

    // Multi-touch cancels swipe
    dispatchTouch(area, 'touchstart', [{ clientX: 150, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [
      { clientX: 180, clientY: 200 },
      { clientX: 220, clientY: 260 },
    ]);
    dispatchTouch(area, 'touchend', [{ clientX: 260, clientY: 200 }]);

    // Input, data-no-swipe zones, and Text nodes inside data-no-swipe zones ignored
    dispatchTouch(input, 'touchstart', [{ clientX: 150, clientY: 200 }]);
    dispatchTouch(input, 'touchend', [{ clientX: 260, clientY: 200 }]);
    dispatchTouch(noSwipe, 'touchstart', [{ clientX: 150, clientY: 200 }]);
    dispatchTouch(noSwipe, 'touchend', [{ clientX: 260, clientY: 200 }]);
    const labelTextNode = container.querySelector('[data-testid="noswipe-label"]')?.firstChild;
    expect(labelTextNode).toBeTruthy();
    if (labelTextNode) {
      const evStart = new Event('touchstart', { bubbles: true, cancelable: true });
      Object.defineProperties(evStart, {
        touches: { value: [{ clientX: 150, clientY: 200 }] },
        changedTouches: { value: [{ clientX: 150, clientY: 200 }] },
      });
      labelTextNode.dispatchEvent(evStart);
      const evEnd = new Event('touchend', { bubbles: true, cancelable: true });
      Object.defineProperties(evEnd, {
        touches: { value: [] },
        changedTouches: { value: [{ clientX: 260, clientY: 200 }] },
      });
      labelTextNode.dispatchEvent(evEnd);
    }

    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(onSwipeRight).not.toHaveBeenCalled();

    // Disabled state
    const onLeft2 = vi.fn();
    const onRight2 = vi.fn();
    const { area: disabledArea } = renderArea({
      enabled: false,
      onSwipeLeft: onLeft2,
      onSwipeRight: onRight2,
    });
    dispatchTouch(disabledArea, 'touchstart', [{ clientX: 120, clientY: 200 }]);
    dispatchTouch(disabledArea, 'touchend', [{ clientX: 250, clientY: 200 }]);
    expect(onLeft2).not.toHaveBeenCalled();
    expect(onRight2).not.toHaveBeenCalled();
  });

  it('emits damped onDragMove and distinguishes committed vs rebound onDragEnd', () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const onDragMove = vi.fn();
    const onDragEnd = vi.fn();
    const { area } = renderArea({ onSwipeLeft, onSwipeRight, onDragMove, onDragEnd });

    // Short horizontal drag -> rebounds (committed=false)
    dispatchTouch(area, 'touchstart', [{ clientX: 200, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 170, clientY: 202 }]);
    expect(onDragMove).toHaveBeenCalled();
    expect(onDragMove.mock.calls[0][0]).toBeLessThan(0);
    dispatchTouch(area, 'touchend', [{ clientX: 170, clientY: 202 }]);
    expect(onDragEnd).toHaveBeenLastCalledWith(false);
    expect(onSwipeLeft).not.toHaveBeenCalled();

    // Vertical drag locks vertical axis -> never emits horizontal drag or swipe
    onDragMove.mockClear();
    onDragEnd.mockClear();
    dispatchTouch(area, 'touchstart', [{ clientX: 200, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 204, clientY: 230 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 110, clientY: 232 }]);
    dispatchTouch(area, 'touchend', [{ clientX: 110, clientY: 232 }]);
    expect(onDragMove).not.toHaveBeenCalled();
    expect(onSwipeLeft).not.toHaveBeenCalled();

    // Committed horizontal drag -> onDragEnd(true) then onSwipeLeft
    dispatchTouch(area, 'touchstart', [{ clientX: 240, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 140, clientY: 204 }]);
    dispatchTouch(area, 'touchend', [{ clientX: 140, clientY: 204 }]);
    expect(onDragEnd).toHaveBeenLastCalledWith(true);
    expect(onSwipeLeft).toHaveBeenCalledTimes(1);
  });

  it('releases active horizontal drag cleanly on touchcancel, multi-touch, and disabling mid-gesture', () => {
    const onSwipeLeft = vi.fn();
    const onSwipeRight = vi.fn();
    const onDragMove = vi.fn();
    const onDragEnd = vi.fn();

    const Area: React.FC<{ enabled: boolean }> = ({ enabled }) => {
      const handlers = useHorizontalSwipe({
        enabled,
        onSwipeLeft,
        onSwipeRight,
        onDragMove,
        onDragEnd,
      });
      return <div data-testid="area" {...handlers} />;
    };

    act(() => {
      root.render(<Area enabled={true} />);
    });
    const area = container.querySelector('[data-testid="area"]')!;

    // 1. touchcancel mid-horizontal-drag -> onDragEnd(false)
    dispatchTouch(area, 'touchstart', [{ clientX: 200, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 165, clientY: 201 }]);
    dispatchTouch(area, 'touchcancel', [{ clientX: 165, clientY: 201 }]);
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenLastCalledWith(false);

    // 2. second finger enters mid-horizontal-drag -> onDragEnd(false)
    dispatchTouch(area, 'touchstart', [{ clientX: 200, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 165, clientY: 201 }]);
    dispatchTouch(area, 'touchmove', [
      { clientX: 160, clientY: 201 },
      { clientX: 250, clientY: 240 },
    ]);
    expect(onDragEnd).toHaveBeenCalledTimes(2);
    expect(onDragEnd).toHaveBeenLastCalledWith(false);

    // 3. enabled flips true -> false mid-horizontal-drag -> onDragEnd(false)
    dispatchTouch(area, 'touchstart', [{ clientX: 200, clientY: 200 }]);
    dispatchTouch(area, 'touchmove', [{ clientX: 165, clientY: 201 }]);
    act(() => {
      root.render(<Area enabled={false} />);
    });
    expect(onDragEnd).toHaveBeenCalledTimes(3);
    expect(onDragEnd).toHaveBeenLastCalledWith(false);
    expect(onSwipeLeft).not.toHaveBeenCalled();
    expect(onSwipeRight).not.toHaveBeenCalled();
  });
});
