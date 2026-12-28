import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHtmlForSandbox, prepareHtmlForViewing } from '@/core/html';
import { ensureStandaloneSvgViewBox } from '@/core/html/normalizeHtml';
import { SandboxFrame } from '@/shared/SandboxFrame';

function extractShimSource(normalizedHtml: string): string {
  const match = /<script data-hv-shim>([\s\S]*?)<\/script>/i.exec(normalizedHtml);
  if (!match) throw new Error('Expected <script data-hv-shim> to be injected');
  return match[1];
}

interface ShimHarness {
  docElStyle: Record<string, string>;
  bodyStyle: Record<string, string>;
  docEl: {
    style: Record<string, string>;
    scrollLeft: number;
    scrollTop: number;
    scrollWidth: number;
    scrollHeight: number;
    offsetWidth: number;
    offsetHeight: number;
    clientWidth: number;
    clientHeight: number;
  };
  bodyEl: {
    style: Record<string, string>;
    scrollLeft: number;
    scrollTop: number;
    scrollWidth: number;
    scrollHeight: number;
    offsetWidth: number;
    offsetHeight: number;
  };
  posted: unknown[];
  scrollCalls: Array<{ x: number; y: number; scrollBehavior: string }>;
  mockWindow: {
    parent: { postMessage: (msg: unknown) => void };
    innerWidth: number;
    innerHeight: number;
    scrollX: number;
    scrollY: number;
    scrollTo: (x: number, y: number) => void;
    navigator: Record<string, unknown>;
    getComputedStyle?: (el: unknown) => Record<string, string>;
    addEventListener: (type: string, fn: (ev: unknown) => void) => void;
  };
  dispatchWin: (type: string, ev: unknown) => void;
  dispatchDoc: (type: string, ev: unknown) => void;
  flushRaf: (steps?: number, advanceMs?: number) => void;
  advanceTime: (ms: number) => void;
  getRafCount: () => number;
}

function createShimHarness(
  shim: string,
  opts?: {
    innerWidth?: number;
    innerHeight?: number;
    scrollWidth?: number;
    scrollHeight?: number;
    initialScrollX?: number;
    initialScrollY?: number;
    initialScrollBehavior?: string;
    bodyComputedOverflow?: { overflow?: string; overflowX?: string; overflowY?: string };
    fixedEl?: {
      nodeType: number;
      tagName: string;
      style: Record<string, string>;
      parentElement: unknown;
      children: unknown[];
      getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
    };
    bodyChildren?: unknown[];
    queryFixedResults?: unknown[];
  }
): ShimHarness {
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const posted: unknown[] = [];
  const scrollCalls: Array<{ x: number; y: number; scrollBehavior: string }> = [];
  const rafQueue: Array<() => void> = [];
  let now = 1000;

  const vw = opts?.innerWidth ?? 400;
  const vh = opts?.innerHeight ?? 800;
  const docW = opts?.scrollWidth ?? 400;
  const docH = opts?.scrollHeight ?? 2000;

  const docElStyle: Record<string, string> = {};
  if (opts?.initialScrollBehavior) {
    docElStyle.scrollBehavior = opts.initialScrollBehavior;
  }
  const bodyStyle: Record<string, string> = {};
  const mockParent = {
    postMessage: (msg: unknown) => posted.push(msg),
  };

  const fixedChildren = opts?.bodyChildren ?? (opts?.fixedEl ? [opts.fixedEl] : []);
  const queryFixedResults = opts?.queryFixedResults ?? (opts?.fixedEl ? [opts.fixedEl] : []);

  const docEl = {
    style: docElStyle,
    scrollLeft: opts?.initialScrollX ?? 0,
    scrollTop: opts?.initialScrollY ?? 100,
    scrollWidth: docW,
    scrollHeight: docH,
    offsetWidth: docW,
    offsetHeight: docH,
    clientWidth: vw,
    clientHeight: vh,
    getBoundingClientRect: () => ({
      left: -mockWindow.scrollX,
      top: -mockWindow.scrollY,
      width: docW,
      height: docH,
    }),
    appendChild: () => {},
  };

  const bodyEl = {
    style: bodyStyle,
    scrollLeft: 0,
    scrollTop: 0,
    scrollWidth: docW,
    scrollHeight: docH,
    offsetWidth: docW,
    offsetHeight: docH,
    children: fixedChildren,
    appendChild: () => {},
  };

  const mockDocument = {
    documentElement: docEl,
    body: bodyEl,
    head: { appendChild: () => {} },
    cookie: '',
    querySelector: () => null,
    querySelectorAll: () => queryFixedResults,
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  const mockWindow: ShimHarness['mockWindow'] = {
    parent: mockParent,
    innerWidth: vw,
    innerHeight: vh,
    scrollX: opts?.initialScrollX ?? 0,
    scrollY: opts?.initialScrollY ?? 100,
    scrollTo: (x: number, y: number) => {
      scrollCalls.push({ x, y, scrollBehavior: docElStyle.scrollBehavior ?? '' });
      mockWindow.scrollX = x;
      mockWindow.scrollY = y;
      docEl.scrollLeft = x;
      docEl.scrollTop = y;
    },
    navigator: {},
    getComputedStyle:
      opts?.fixedEl || opts?.bodyComputedOverflow
        ? (el: unknown): Record<string, string> => {
            if (el === opts?.fixedEl) {
              return { position: 'fixed', display: 'block', visibility: 'visible', transform: 'none' };
            }
            if (el === docEl) {
              return {
                position: 'static',
                display: 'block',
                visibility: 'visible',
                overflow: 'visible',
                transform: 'none',
              };
            }
            if (el === bodyEl && opts?.bodyComputedOverflow) {
              return {
                position: 'static',
                display: 'block',
                visibility: 'visible',
                overflow: opts.bodyComputedOverflow.overflow ?? 'visible',
                overflowX: opts.bodyComputedOverflow.overflowX ?? 'visible',
                overflowY: opts.bodyComputedOverflow.overflowY ?? 'visible',
                transform: 'none',
              };
            }
            return { position: 'static', display: 'block', visibility: 'visible', transform: 'none' };
          }
        : undefined,
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
  };

  const mockRaf = (cb: () => void) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  const mockCancelRaf = () => {
    rafQueue.length = 0;
  };
  const mockPerformance = {
    now: () => now,
  };

  const runner = new Function(
    'window',
    'document',
    'history',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'performance',
    shim
  );
  runner(mockWindow, mockDocument, {}, mockRaf, mockCancelRaf, mockPerformance);

  return {
    docElStyle,
    bodyStyle,
    docEl,
    bodyEl,
    posted,
    scrollCalls,
    mockWindow,
    dispatchWin: (type, ev) => {
      (winListeners.get(type) ?? []).forEach((fn) => fn(ev));
    },
    dispatchDoc: (type, ev) => {
      (docListeners.get(type) ?? []).forEach((fn) => fn(ev));
    },
    flushRaf: (steps = 1, advanceMs = 16) => {
      for (let i = 0; i < steps && rafQueue.length > 0; i++) {
        now += advanceMs;
        const cb = rafQueue.shift()!;
        cb();
      }
    },
    advanceTime: (ms: number) => {
      now += ms;
    },
    getRafCount: () => rafQueue.length,
  };
}

function parseTransform(transform: string | undefined): { tx: number; ty: number; scale: number } {
  if (!transform) throw new Error('Expected non-empty transform');
  const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)\s*scale\(([-\d.]+)\)/.exec(transform);
  if (!m) throw new Error(`Unexpected transform format: ${transform}`);
  return {
    tx: Number.parseFloat(m[1]),
    ty: Number.parseFloat(m[2]),
    scale: Number.parseFloat(m[3]),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('normalizeHtml - viewport relaxation for pinch-to-zoom', () => {
  it('strips user-scalable=no/0 and maximum-scale<=1 while keeping other directives intact', () => {
    const raw =
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"><title>Locked</title></head><body>Hi</body></html>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });

    const vpMatch = /<meta\s+name="viewport"\s+content="([^"]+)"/i.exec(res.normalizedHtml);
    expect(vpMatch).not.toBeNull();
    const content = vpMatch![1];
    expect(content).toContain('width=device-width');
    expect(content).toContain('initial-scale=1.0');
    expect(content).toContain('viewport-fit=cover');
    expect(content).not.toMatch(/user-scalable/i);
    expect(content).not.toMatch(/maximum-scale/i);
    expect(res.normalizedHtml.match(/name=["']viewport["']/gi)?.length).toBe(1);
  });

  it('handles user-scalable=0, maximum-scale=1, single quotes, and mixed case', () => {
    const raw =
      "<!doctype html><html><head><META NAME='viewport' CONTENT='width=device-width, MAXIMUM-SCALE=1, User-Scalable=0'></head><body>ok</body></html>";
    const out = prepareHtmlForViewing(raw, 'strict-offline');

    expect(out).not.toMatch(/maximum-scale\s*=\s*1\b/i);
    expect(out).not.toMatch(/user-scalable\s*=\s*0\b/i);
    expect(out).toContain("CONTENT='width=device-width'");
  });

  it('falls back to standard responsive viewport when all directives were zoom locks', () => {
    const raw =
      '<!doctype html><html><head><meta name="viewport" content="maximum-scale=1, user-scalable=no"></head><body>ok</body></html>';
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0">');
  });

  it('preserves permissive viewport directives like maximum-scale=5 and initial-scale=2 untouched', () => {
    const raw =
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=2, maximum-scale=5"></head><body>ok</body></html>';
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('content="width=device-width, initial-scale=2, maximum-scale=5"');
  });

  it('does not alter viewport strings inside <script> tags or HTML comments', () => {
    const raw = `<!doctype html><html><head>
      <!-- <meta name="viewport" content="user-scalable=no, maximum-scale=1"> -->
      <script>var vp = '<meta name="viewport" content="user-scalable=no, maximum-scale=1.0">';</script>
      <meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no">
    </head><body>ok</body></html>`;
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('<!-- <meta name="viewport" content="user-scalable=no, maximum-scale=1"> -->');
    expect(out).toContain("var vp = '<meta name=\"viewport\" content=\"user-scalable=no, maximum-scale=1.0\">';");
    expect(out).toContain('<meta name="viewport" content="width=device-width">');
  });

  it('handles unquoted self-closing viewport meta without swallowing trailing slash', () => {
    const raw =
      '<!doctype html><html><head><meta name=viewport content=width=device-width,user-scalable=no/></head><body>ok</body></html>';
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('<meta name=viewport content="width=device-width"/>');
    expect(out).not.toMatch(/user-scalable/i);
  });

  it('ignores data-name="viewport" and data-content attributes when relaxing viewport meta', () => {
    const raw = `<!doctype html><html><head>
      <meta data-name="viewport" content="user-scalable=no, maximum-scale=1">
      <meta name="viewport" data-content="user-scalable=no" content="width=device-width, user-scalable=no">
    </head><body>ok</body></html>`;
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('<meta data-name="viewport" content="user-scalable=no, maximum-scale=1">');
    expect(out).toContain('<meta name="viewport" data-content="user-scalable=no" content="width=device-width">');
  });

  it('relaxes zoom-locked viewport meta in <html> documents without an explicit <head>', () => {
    const raw =
      '<!doctype html><html><meta name="viewport" content="width=device-width, maximum-scale=1.0, user-scalable=no"><body>hi</body></html>';
    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out.match(/\sname=["']?viewport["']?/gi)?.length).toBe(1);
    expect(out).toContain('<meta name="viewport" content="width=device-width">');
    expect(out).not.toMatch(/user-scalable/i);
    expect(out).not.toMatch(/maximum-scale/i);
  });
});

describe('normalizeHtml - pure optical visual viewport zoom shim', () => {
  it('never uses CSS style.zoom reflow and uses GPU translate3d+scale with 1.0x..5.0x bounds', () => {
    const res = normalizeHtmlForSandbox('<div>hello</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);

    expect(shim).not.toContain('style.zoom');
    expect(shim).toContain('translate3d(');
    expect(shim).toContain('transformOrigin');
    expect(shim).toContain('hv:zoom-changed');
    expect(shim).toContain('screenX');
    expect(shim).toContain('screenY');
    expect(shim).toContain('Math.hypot');
    expect(shim).toContain('passive:false');
  });

  it('clamps hv:set-zoom to 1.0..5.0, clears transform/overflow/willChange at 1.0x, and preserves scroll', () => {
    const res = normalizeHtmlForSandbox('<div>optical zoom</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 200 });

    // Clamps above 5.0 -> 5.0 using transform (never style.zoom)
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 8 } });
    expect(h.docElStyle.zoom).toBeUndefined();
    expect(h.docElStyle.transformOrigin).toBe('0 0');
    expect(h.docElStyle.overflow).toBe('hidden');
    expect(h.docElStyle.willChange).toBe(''); // Static zoom clears will-change immediately for crisp Skia raster
    expect(parseTransform(h.docElStyle.transform).scale).toBe(5);

    // Clamps below 1.0 -> 1.0 and fully restores native scrolling & clears transform
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 0.4 } });
    expect(h.docElStyle.transform).toBe('');
    expect(h.docElStyle.transformOrigin).toBe('');
    expect(h.docElStyle.overflow).toBe('');
    expect(h.docElStyle.willChange).toBe('');
    expect(h.scrollCalls.length).toBeGreaterThan(0);
    expect(h.scrollCalls[h.scrollCalls.length - 1].y).toBe(200);
  });

  it('applies soft rubberband below 1.0x on pinch-in and springs cleanly back to 1.0x on release', () => {
    const res = normalizeHtmlForSandbox('<div>rubberband</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 150 });

    // Two-finger pinch inward from 200px to 80px (raw scale 0.4x)
    h.dispatchDoc('touchstart', {
      touches: [
        { screenX: 100, screenY: 300, clientX: 100, clientY: 300 },
        { screenX: 300, screenY: 300, clientX: 300, clientY: 300 },
      ],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [
        { screenX: 160, screenY: 300, clientX: 160, clientY: 300 },
        { screenX: 240, screenY: 300, clientX: 240, clientY: 300 },
      ],
    });
    h.flushRaf(1, 16);

    const rb = parseTransform(h.docElStyle.transform);
    expect(rb.scale).toBeLessThan(1);
    expect(rb.scale).toBeGreaterThanOrEqual(0.86);
    expect(h.docElStyle.willChange).toBe('transform');

    // Release -> triggers 220ms cubic-bezier spring back to 1.0x and restores native state
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(20, 20);

    expect(h.docElStyle.transform).toBe('');
    expect(h.docElStyle.overflow).toBe('');
    expect(h.docElStyle.willChange).toBe('');
    expect(h.posted).toContainEqual({ type: 'hv:zoom-changed', zoom: 1, gesturing: false });
  });

  it('locks pinch focal point using screenX/screenY, enables 2D single-finger pan when zoomed, and passes through <8px taps', () => {
    const res = normalizeHtmlForSandbox('<div>pinch+pan</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 100, innerWidth: 400, innerHeight: 800, scrollHeight: 2000 });

    // 1) At 1.0x, single-finger drag is never intercepted
    let nativePrevented = false;
    h.dispatchDoc('touchstart', {
      touches: [{ screenX: 100, screenY: 200, clientX: 100, clientY: 200 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        nativePrevented = true;
      },
      touches: [{ screenX: 100, screenY: 280, clientX: 100, clientY: 280 }],
    });
    expect(nativePrevented).toBe(false);
    expect(h.docElStyle.transform).toBeUndefined();

    // 2) Two-finger pinch zoom 2x around viewport center (200, 400), distorting clientX to ensure screenX/screenY math
    let pinchPrevented = false;
    h.dispatchDoc('touchstart', {
      touches: [
        { screenX: 150, screenY: 400, clientX: 150, clientY: 400 },
        { screenX: 250, screenY: 400, clientX: 250, clientY: 400 },
      ],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        pinchPrevented = true;
      },
      touches: [
        { screenX: 100, screenY: 400, clientX: 1, clientY: 1 },
        { screenX: 300, screenY: 400, clientX: 2, clientY: 1 },
      ],
    });
    expect(pinchPrevented).toBe(true);
    h.flushRaf(1, 16);

    const tfZoom = parseTransform(h.docElStyle.transform);
    expect(tfZoom.scale).toBeCloseTo(2, 3);
    // Viewport scroll resets to (0, 0) on zoom entry so Blink never clamps lockedScrollY;
    // focal doc point (200, 500) maps to viewport (200, 400):
    // vx = 200 * 2 + tx = 200 => tx = -200; vy = 500 * 2 + ty = 400 => ty = -600
    expect(h.mockWindow.scrollY).toBe(0);
    expect(tfZoom.tx).toBeCloseTo(-200, 1);
    expect(tfZoom.ty).toBeCloseTo(-600, 1);

    // Release clears willChange immediately for sharp text rasterization
    h.dispatchDoc('touchend', { touches: [] });
    expect(h.docElStyle.willChange).toBe('');
    expect(h.posted).toContainEqual({ type: 'hv:zoom-changed', zoom: 2, gesturing: false });

    // 3) While zoomed at 2x, small jitter (<8px) is NOT prevented so buttons/links click cleanly
    let tapPrevented = false;
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'BUTTON', parentElement: null },
      touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        tapPrevented = true;
      },
      touches: [{ screenX: 204, screenY: 303, clientX: 204, clientY: 303 }],
    });
    h.dispatchDoc('touchend', { touches: [] });
    expect(tapPrevented).toBe(false);

    // 4) Single-finger drag >= 8px pans freely in 2D (X and Y)
    let panPrevented = false;
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        panPrevented = true;
      },
      touches: [{ screenX: 160, screenY: 240, clientX: 160, clientY: 240 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        panPrevented = true;
      },
      touches: [{ screenX: 120, screenY: 180, clientX: 120, clientY: 180 }],
    });
    expect(panPrevented).toBe(true);
    h.flushRaf(1, 16);
    const tfPan = parseTransform(h.docElStyle.transform);
    expect(tfPan.tx).toBeLessThan(tfZoom.tx);
    expect(tfPan.ty).toBeLessThan(tfZoom.ty);

    // Release after pan settles cleanly and clears willChange
    h.advanceTime(120);
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(30, 20);
    expect(h.docElStyle.willChange).toBe('');
  });

  it('supports non-interactive double-tap 1.0x <-> 2.2x while skipping interactive targets', () => {
    const res = normalizeHtmlForSandbox('<div>double tap</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 100 });

    const buttonTarget = { nodeType: 1, tagName: 'BUTTON', parentElement: null };
    const textTarget = { nodeType: 1, tagName: 'P', parentElement: null };

    // Double-tap on a button must NOT zoom
    for (let i = 0; i < 2; i++) {
      h.dispatchDoc('touchstart', {
        target: buttonTarget,
        touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
      });
      h.advanceTime(40);
      h.dispatchDoc('touchend', { touches: [] });
      h.advanceTime(80);
    }
    expect(h.docElStyle.transform).toBeUndefined();

    // Double-tap on plain text zooms smoothly to 2.2x
    for (let i = 0; i < 2; i++) {
      h.dispatchDoc('touchstart', {
        target: textTarget,
        touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
      });
      h.advanceTime(40);
      h.dispatchDoc('touchend', { touches: [] });
      h.advanceTime(80);
    }
    h.flushRaf(20, 20);
    expect(parseTransform(h.docElStyle.transform).scale).toBeCloseTo(2.2, 2);
    expect(h.docElStyle.willChange).toBe('');

    // Double-tap again smoothly restores to 1.0x and cleans up inline styles
    for (let i = 0; i < 2; i++) {
      h.dispatchDoc('touchstart', {
        target: textTarget,
        touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
      });
      h.advanceTime(40);
      h.dispatchDoc('touchend', { touches: [] });
      h.advanceTime(80);
    }
    h.flushRaf(20, 20);
    expect(h.docElStyle.transform).toBe('');
    expect(h.docElStyle.overflow).toBe('');
  });

  it('anchors position:fixed bars when entering zoom mode and restores their inline styles on exit', () => {
    const res = normalizeHtmlForSandbox('<div>fixed bar</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);

    let htmlHasTransform = false;
    const fixedBar = {
      nodeType: 1,
      tagName: 'NAV',
      style: { transform: '', transition: '', width: '' } as Record<string, string>,
      parentElement: null,
      children: [],
      getBoundingClientRect: () =>
        htmlHasTransform
          ? { left: 0, top: 1444, width: 400, height: 56 }
          : { left: 0, top: 744, width: 400, height: 56 },
    };

    const h = createShimHarness(shim, {
      initialScrollY: 500,
      scrollHeight: 2000,
      fixedEl: fixedBar,
    });
    // Mirror transform application on docElStyle to simulate containing-block shift
    let rawTransform = '';
    Object.defineProperty(h.docElStyle, 'transform', {
      configurable: true,
      get: () => rawTransform,
      set: (v: string) => {
        rawTransform = v;
        htmlHasTransform = Boolean(v);
      },
    });

    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 2 } });
    expect(fixedBar.style.transform).toContain('translate3d(0px, -700px, 0)');

    // Exiting back to 1.0x restores transform immediately and restores transition on next rAF (zero flicker)
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 1 } });
    expect(fixedBar.style.transform).toBe('');
    expect(fixedBar.style.transition).toBe('none');
    h.flushRaf(1, 16);
    expect(fixedBar.style.transition).toBe('');
  });

  it('recovers cleanly when a single-finger tap interrupts <1.0x spring-back or inertial fling (no deadlock/blur)', () => {
    const res = normalizeHtmlForSandbox('<div>interrupt</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 200 });

    // 1) Pinch inward below 1.0x -> release -> start spring-back -> tap mid-spring!
    h.dispatchDoc('touchstart', {
      touches: [
        { screenX: 100, screenY: 300, clientX: 100, clientY: 300 },
        { screenX: 300, screenY: 300, clientX: 300, clientY: 300 },
      ],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [
        { screenX: 160, screenY: 300, clientX: 160, clientY: 300 },
        { screenX: 240, screenY: 300, clientX: 240, clientY: 300 },
      ],
    });
    h.flushRaf(1, 16);
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(1, 50); // mid-spring (still < 1.0x)
    expect(parseTransform(h.docElStyle.transform).scale).toBeLessThan(1);

    // Single-finger tap (<8px) interrupts spring-back
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 300, clientX: 200, clientY: 300 }],
    });
    h.advanceTime(30);
    h.dispatchDoc('touchend', { touches: [] });

    // Must resume spring-back and cleanly exit zoom mode instead of deadlocking
    h.flushRaf(20, 20);
    expect(h.docElStyle.transform).toBe('');
    expect(h.docElStyle.overflow).toBe('');
    expect(h.docElStyle.willChange).toBe('');

    // 2) Zoom to 2.5x, fling, then tap mid-fling to stop -> willChange must clear immediately
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 2.5 } });
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 400, clientX: 200, clientY: 400 }],
    });
    h.advanceTime(16);
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: 380, clientX: 200, clientY: 380 }],
    });
    h.advanceTime(16);
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: 320, clientX: 200, clientY: 320 }],
    });
    h.flushRaf(1, 16);
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(1, 16); // fling is actively running
    expect(h.docElStyle.willChange).toBe('transform');

    // Tap to stop fling
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 320, clientX: 200, clientY: 320 }],
    });
    h.advanceTime(30);
    h.dispatchDoc('touchend', { touches: [] });
    expect(h.docElStyle.willChange).toBe('');
  });

  it('locks window scroll to 0 while zoomed so bottom overscroll never drifts coordinates, and exits smoothly on scroll-behavior:smooth', () => {
    const res = normalizeHtmlForSandbox('<div>bottom overscroll</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, {
      initialScrollY: 1200,
      innerWidth: 400,
      innerHeight: 800,
      scrollHeight: 2000,
      initialScrollBehavior: 'smooth',
      bodyComputedOverflow: { overflow: 'visible', overflowX: 'hidden', overflowY: 'visible' },
    });

    // Zoom to 2x at bottom of page (scrollY=1200)
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 2 } });
    // Viewport was reset to 0 with instant scrollBehavior='auto', and body overflow overridden to visible
    expect(h.mockWindow.scrollY).toBe(0);
    expect(h.scrollCalls[0]).toEqual({ x: 0, y: 0, scrollBehavior: 'auto' });
    expect(h.docElStyle.scrollBehavior).toBe('smooth');
    expect(h.bodyStyle.overflow).toBe('visible');

    // Over-drag past bottom edge and release -> springs cleanly back to exact maxPanY (2000 - 800/2 = 1600)
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 600, clientX: 200, clientY: 600 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: 500, clientX: 200, clientY: 500 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: 0, clientX: 200, clientY: 0 }],
    });
    h.flushRaf(1, 16);
    // Mid-overscroll beyond maxPanY (1600) is rubberbanded below -3200
    expect(parseTransform(h.docElStyle.transform).ty).toBeLessThan(-3200);
    h.advanceTime(120);
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(20, 20);

    // Since lockedScrollY === 0, springs cleanly back to exact ty = -1600 * 2 = -3200 with zero drift
    expect(parseTransform(h.docElStyle.transform).ty).toBeCloseTo(-3200, 1);

    // Exit to 1.0x uses scrollBehavior='auto' synchronously then restores 'smooth' and body overflow
    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 1 } });
    const lastScroll = h.scrollCalls[h.scrollCalls.length - 1];
    expect(lastScroll.scrollBehavior).toBe('auto');
    expect(lastScroll.y).toBe(1200);
    expect(h.docElStyle.scrollBehavior).toBe('smooth');
    expect(h.bodyStyle.overflow).toBe('');
  });

  it('does not inflate docW/docH from scaled documentElement.scrollHeight on resize while zoomed', () => {
    const res = normalizeHtmlForSandbox('<div>resize</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 0, innerWidth: 400, innerHeight: 800, scrollHeight: 2000 });

    h.dispatchWin('message', { source: h.mockWindow.parent, data: { type: 'hv:set-zoom', zoom: 2 } });
    // Simulate Chromium reporting scaled root scrollWidth/scrollHeight (2x)
    h.docEl.scrollWidth = 800;
    h.docEl.scrollHeight = 4000;
    h.dispatchWin('resize', {});

    // Drag to bottom -> must clamp to true docH=2000 (maxPanY=1600 -> ty=-3200), NOT 4000
    h.dispatchDoc('touchstart', {
      target: { nodeType: 1, tagName: 'DIV', parentElement: null },
      touches: [{ screenX: 200, screenY: 700, clientX: 200, clientY: 700 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: 680, clientX: 200, clientY: 680 }],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [{ screenX: 200, screenY: -5000, clientX: 200, clientY: -5000 }],
    });
    h.flushRaf(1, 16);
    h.advanceTime(120);
    h.dispatchDoc('touchend', { touches: [] });
    h.flushRaf(20, 20);
    expect(parseTransform(h.docElStyle.transform).ty).toBeCloseTo(-3200, 1);
  });

  it('uses remaining finger coordinates for 8px pan threshold on 2-to-1 finger handoff and skips [onclick] double-tap', () => {
    const res = normalizeHtmlForSandbox('<div>handoff</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);
    const h = createShimHarness(shim, { initialScrollY: 0 });

    // Record an old single-finger tap at (10, 10)
    const clickableDiv = {
      nodeType: 1,
      tagName: 'DIV',
      parentElement: null,
      getAttribute: (attr: string) => (attr === 'onclick' ? 'pick(1)' : null),
    };
    for (let i = 0; i < 2; i++) {
      h.dispatchDoc('touchstart', {
        target: clickableDiv,
        touches: [{ screenX: 10, screenY: 10, clientX: 10, clientY: 10 }],
      });
      h.advanceTime(30);
      h.dispatchDoc('touchend', { touches: [] });
      h.advanceTime(80);
    }
    // Double-tap on [onclick] element must NOT zoom
    expect(h.docElStyle.transform).toBeUndefined();

    // Pinch to 2x around (200, 400), then lift one finger keeping the finger at (300, 400)
    h.dispatchDoc('touchstart', {
      touches: [
        { screenX: 150, screenY: 400, clientX: 150, clientY: 400 },
        { screenX: 250, screenY: 400, clientX: 250, clientY: 400 },
      ],
    });
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {},
      touches: [
        { screenX: 100, screenY: 400, clientX: 100, clientY: 400 },
        { screenX: 300, screenY: 400, clientX: 300, clientY: 400 },
      ],
    });
    h.flushRaf(1, 16);
    h.dispatchDoc('touchend', {
      touches: [{ screenX: 300, screenY: 400, clientX: 300, clientY: 400 }],
    });

    // Moving remaining finger by only 4px (<8px from 300,400, even though far from old tapStart 10,10) must NOT engage pan
    let handoffPrevented = false;
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        handoffPrevented = true;
      },
      touches: [{ screenX: 304, screenY: 400, clientX: 304, clientY: 400 }],
    });
    expect(handoffPrevented).toBe(false);

    // Moving >= 8px from remaining finger engages pan cleanly
    h.dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        handoffPrevented = true;
      },
      touches: [{ screenX: 285, screenY: 400, clientX: 285, clientY: 400 }],
    });
    expect(handoffPrevented).toBe(true);
  });
});

describe('SandboxFrame - optical zoom toolbar sync, onZoomedChange, clean viewport & security', () => {
  it('omits top auto-popup zoom pill, syncs toolbar without echo, fires onZoomedChange & data-hv-zoomed, and preserves sandbox flags', () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const onHide = vi.fn();
    const onZoomedChange = vi.fn();

    try {
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body><p>zoom test</p></body></html>',
            title: 'Zoom Test',
            viewportMode: 'mobile',
            hideFloatingTools: false,
            onHideFloatingTools: onHide,
            onZoomedChange,
            findTriggerNonce: 0,
          })
        );
      });

      const rootDiv = container.firstElementChild as HTMLElement;
      expect(rootDiv.getAttribute('data-hv-zoomed')).toBe('false');

      const iframe = container.querySelector('iframe')!;
      const sandboxAttr = iframe.getAttribute('sandbox') ?? '';
      expect(sandboxAttr).not.toContain('allow-same-origin');
      expect(sandboxAttr).not.toContain('allow-top-navigation');

      const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');
      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });

      // Receive pinch zoom change from iframe -> updates zoomed state WITHOUT auto-popup top pill and WITHOUT echo
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:zoom-changed', zoom: 2.2, gesturing: true },
            source: iframe.contentWindow,
          })
        );
      });
      expect(rootDiv.getAttribute('data-hv-zoomed')).toBe('true');
      expect(onZoomedChange).toHaveBeenLastCalledWith(true);
      // No top zoom pill should be rendered when tools are closed
      expect(container.querySelector('button[aria-label="重置缩放为 100%"]')).toBeNull();
      expect(postSpy).not.toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 2.2 }, '*');

      // Expand floating toolbar -> shows synchronized 220%, tapping percentage resets to 100%
      const toggleBtn = container.querySelector('button[aria-label="阅读辅助工具"]') as HTMLButtonElement;
      expect(toggleBtn).not.toBeNull();
      act(() => {
        toggleBtn.click();
      });
      const resetBtn = container.querySelector('button[aria-label="重置缩放为 100%"]') as HTMLButtonElement;
      expect(resetBtn).not.toBeNull();
      expect(resetBtn.textContent).toBe('220%');

      act(() => {
        resetBtn.click();
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 1 }, '*');
      expect(rootDiv.getAttribute('data-hv-zoomed')).toBe('false');
      expect(onZoomedChange).toHaveBeenLastCalledWith(false);

      // Stepping up follows [100, 125, 150, 200, 250, 300, 400] and minus is disabled at 100%
      const minusBtn = container.querySelector('button[aria-label="缩小页面"]') as HTMLButtonElement;
      const plusBtn = container.querySelector('button[aria-label="放大页面"]') as HTMLButtonElement;
      expect(minusBtn.disabled).toBe(true);
      act(() => {
        plusBtn.click();
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 1.25 }, '*');
      expect(rootDiv.getAttribute('data-hv-zoomed')).toBe('true');

      // Click EyeOff hide button
      const hideBtn = container.querySelector('button[aria-label="隐藏右下角悬浮按钮"]') as HTMLButtonElement;
      expect(hideBtn).not.toBeNull();
      act(() => {
        hideBtn.click();
      });
      expect(onHide).toHaveBeenCalledTimes(1);

      // Re-render with hideFloatingTools=true and incremented findTriggerNonce
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body><p>zoom test</p></body></html>',
            title: 'Zoom Test',
            viewportMode: 'mobile',
            hideFloatingTools: true,
            onHideFloatingTools: onHide,
            onZoomedChange,
            findTriggerNonce: 1,
          })
        );
      });
      expect(container.querySelector('button[aria-label="阅读辅助工具"]')).toBeNull();
      expect(container.querySelector('input[placeholder="页内查找…"]')).not.toBeNull();

      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });
});

describe('normalizeHtml - standalone SVG viewBox synthesis & tall SVG layout', () => {
  it('synthesizes viewBox="0 0 W H" with 96dpi physical unit conversion, scientific notation, BOM/DTD, and safe quoted-attr parsing', () => {
    const basic = '<svg width="1200" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="800"/></svg>';
    expect(ensureStandaloneSvgViewBox(basic)).toContain('viewBox="0 0 1200 800"');

    const withPx = '<?xml version="1.0"?><!-- diagram --><svg width="640px" height="480.5px"><circle r="10"/></svg>';
    expect(ensureStandaloneSvgViewBox(withPx)).toContain('viewBox="0 0 640 480.5"');

    // SVG user units are CSS px (96dpi): 1pt = 96/72 px -> 600pt x 400pt = 800 x 533.333
    const withPt = '<svg width="600pt" height="400pt"><path d="M0 0"/></svg>';
    expect(ensureStandaloneSvgViewBox(withPt)).toContain('viewBox="0 0 800 533.333"');

    const withPhysicalAndSci = '<svg width="10in" height="2.54e1mm"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(withPhysicalAndSci)).toContain('viewBox="0 0 960 96"');

    const withBomAndDtd =
      '\uFEFF<!DOCTYPE   svg PUBLIC "-//W3C//DTD SVG 1.1//EN" [<!ENTITY gt ">">]>\n<svg title="viewBox=0 0 1 1 width=10" width="500" height="250"/>';
    expect(ensureStandaloneSvgViewBox(withBomAndDtd)).toContain('viewBox="0 0 500 250"/>');

    const selfClosing = '<svg width="300" height="150"/>';
    expect(ensureStandaloneSvgViewBox(selfClosing)).toBe('<svg width="300" height="150" viewBox="0 0 300 150"/>');
  });

  it('preserves existing viewBox (case-insensitive), skips percentage/invalid dimensions, and ignores data-* attributes', () => {
    const existing = '<svg width="1200" height="800" viewBox="0 0 600 400"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(existing)).toBe(existing);

    const existingLower = '<svg width="1200" height="800" viewbox="0 0 600 400"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(existingLower)).toBe(existingLower);

    const pct = '<svg width="100%" height="100%"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(pct)).toBe(pct);

    const zeroDim = '<svg width="0" height="400"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(zeroDim)).toBe(zeroDim);

    const dataAttrs = '<svg data-viewbox="0 0 10 10" stroke-width="2" width="500" height="250"><rect/></svg>';
    expect(ensureStandaloneSvgViewBox(dataAttrs)).toContain('viewBox="0 0 500 250"');
  });

  it('wraps standalone SVG without max-height: 92vh, scopes CSS to body>svg, injects viewBox, and protects viewBox-only SVGs from 0px collapse', () => {
    const rawSvg = '<svg width="1200" height="2400"><text x="10" y="20">Flowchart</text></svg>';
    const out = prepareHtmlForViewing(rawSvg, 'strict-offline');

    expect(out).toContain('viewBox="0 0 1200 2400"');
    expect(out).not.toContain('max-height:92vh');
    expect(out).not.toContain('max-height: 92vh');
    expect(out).toContain('min-height:100vh');
    expect(out).toContain('display:flex');
    expect(out).toContain('body>svg{display:block;max-width:100%;height:auto;margin:auto;flex-shrink:0}');
    expect(out).toContain('body>svg[viewBox]:not([width])');
  });
});

describe('normalizeHtml - head sanitization (refresh & conflicting CSP stripping)', () => {
  it('strips <meta http-equiv="refresh"> and conflicting CSP metas without breaking quoted content or script/comment strings', () => {
    const raw = `<!doctype html><html><head>
      <title>Saved Page</title>
      <meta name="description" content="Keep me charset=gbk http-equiv=refresh">
      <meta data-http-equiv="refresh" content="0;url=keep">
      <meta content="0;url=https://redirect.example.com" http-equiv=refresh>
      <meta HTTP-EQUIV='Content-Security-Policy' content="default-src 'none'; script-src 'nonce-expired'">
      <meta http-equiv="Content-Security-Policy-Report-Only" content="default-src 'none'">
      <!-- <meta http-equiv="refresh" content="5;url=https://comment.example.com"> -->
      <script>var s = '<meta http-equiv="refresh" content="0;url=https://script.example.com">';</script>
    </head><body><p>Hello</p></body></html>`;

    const out = prepareHtmlForViewing(raw, 'compatible');

    expect(out).toContain('<meta name="description" content="Keep me charset=gbk http-equiv=refresh">');
    expect(out).toContain('<meta data-http-equiv="refresh" content="0;url=keep">');
    expect(out).not.toContain('redirect.example.com');
    expect(out).not.toContain('nonce-expired');
    expect(out).not.toContain('Content-Security-Policy-Report-Only');
    // Comment and script literals remain untouched
    expect(out).toContain('comment.example.com');
    expect(out).toContain('script.example.com');
    // Only our single injected CSP meta remains
    const cspMatches = out.match(/<meta\s+http-equiv="Content-Security-Policy"/gi) ?? [];
    expect(cspMatches).toHaveLength(1);
  });

  it('strips hostile refresh and conflicting CSP metas in no-<head>, unclosed-<head>, doctype-only, and fragment documents', () => {
    const noHead =
      '<!doctype html><html><meta http-equiv="refresh" content="0;url=https://evil1.example"><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><body>Safe1</body></html>';
    const out1 = prepareHtmlForViewing(noHead, 'compatible');
    expect(out1).not.toContain('evil1.example');
    expect(out1).not.toContain("script-src 'none'");

    const unclosedHead =
      '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil2.example"><body>Safe2</body></html>';
    const out2 = prepareHtmlForViewing(unclosedHead, 'compatible');
    expect(out2).not.toContain('evil2.example');

    const fragment = '<meta http-equiv="refresh" content="0;url=https://evil3.example"><div>Frag</div>';
    const out3 = prepareHtmlForViewing(fragment, 'compatible');
    expect(out3).not.toContain('evil3.example');
    expect(out3).toContain('<div>Frag</div>');

    const doctypeOnly = '<!doctype html><meta http-equiv="refresh" content="0;url=https://evil4.example"><p>Body</p>';
    const out4 = prepareHtmlForViewing(doctypeOnly, 'compatible');
    expect(out4).not.toContain('evil4.example');
    expect(out4).toContain('<p>Body</p>');
  });
});

describe('normalizeHtml - SVG text search, Smart Night Filter, opaque-origin shims, zoom-aware find/anchor & CSP hosts', () => {
  it('searches and highlights SVG <text>/<tspan> in SVG namespace with em stroke & inline fill, skips <defs>, and unwraps cleanly on clear', () => {
    const rawSvg =
      '<svg width="400" height="200"><defs><text>Alpha In Defs</text></defs><text x="10" y="30">Diagram Alpha <tspan>Beta Alpha</tspan></text></svg>';
    const out = prepareHtmlForViewing(rawSvg, 'strict-offline');
    const shim = extractShimSource(out);

    const doc = document.implementation.createHTMLDocument('svg-find');
    doc.body.innerHTML = `<p>HTML Alpha</p>${rawSvg}`;
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const posted: unknown[] = [];
    const fakeWin = {
      parent: { postMessage: (msg: unknown) => posted.push(msg) },
      innerWidth: 400,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      scrollTo: () => {},
      navigator: {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
    };

    const runner = new Function('window', 'document', 'history', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', shim);
    runner(fakeWin, doc, {}, (cb: () => void) => { cb(); return 1; }, () => {}, { now: () => 1000 });

    const dispatchMsg = (data: unknown) => {
      (winListeners.get('message') ?? []).forEach((fn) => fn({ source: fakeWin.parent, data }));
    };

    dispatchMsg({ type: 'hv:find', query: 'alpha', step: 0 });

    // Should match 1 HTML + 2 SVG visible occurrences (and skip <defs>)
    expect(posted).toContainEqual({ type: 'hv:find-result', index: 1, total: 3 });

    const htmlMarks = doc.querySelectorAll('mark[data-hv-find="1"]');
    const svgMarks = doc.querySelectorAll('svg tspan[data-hv-find="1"]');
    expect(htmlMarks).toHaveLength(1);
    expect(svgMarks).toHaveLength(2);
    expect(doc.querySelectorAll('svg mark')).toHaveLength(0);
    expect(doc.querySelectorAll('defs [data-hv-find="1"]')).toHaveLength(0);
    svgMarks.forEach((m) => {
      expect(m.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(m.getAttribute('fill')).toBeNull();
      expect((m as SVGElement).style.fill).toBeTruthy();
      expect((m as SVGElement).style.strokeWidth).toBe('0.28em');
    });

    // Step to second match (first SVG match) -> active SVG stroke switches to 0.42em
    dispatchMsg({ type: 'hv:find', query: 'alpha', step: 1 });
    expect(posted).toContainEqual({ type: 'hv:find-result', index: 2, total: 3 });
    expect((svgMarks[0] as SVGElement).style.strokeWidth).toBe('0.42em');

    // Clear find -> unwraps both HTML <mark> and SVG <tspan> cleanly
    dispatchMsg({ type: 'hv:find', query: '', step: 0 });
    expect(posted).toContainEqual({ type: 'hv:find-result', index: 0, total: 0 });
    expect(doc.querySelectorAll('[data-hv-find="1"]')).toHaveLength(0);
    expect(doc.querySelector('svg > text')?.textContent).toBe('Diagram Alpha Beta Alpha');
    expect(doc.querySelector('p')?.textContent).toBe('HTML Alpha');
  });

  it('injects Smart Night Filter with true-color media & svg image double-inversion and nested no-invert guards', () => {
    const out = prepareHtmlForViewing('<div><picture><img src="a.png"></picture><canvas></canvas></div>', 'compatible');
    const shim = extractShimSource(out);

    const doc = document.implementation.createHTMLDocument('night');
    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const fakeWin = {
      parent: { postMessage: () => {} },
      innerWidth: 400,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      scrollTo: () => {},
      navigator: {},
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
    };
    const runner = new Function('window', 'document', 'history', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', shim);
    runner(fakeWin, doc, {}, () => 1, () => {}, { now: () => 1000 });

    const dispatchMsg = (data: unknown) => {
      (winListeners.get('message') ?? []).forEach((fn) => fn({ source: fakeWin.parent, data }));
    };

    dispatchMsg({ type: 'hv:set-night-filter', enabled: true });
    const styleEl = doc.getElementById('hv-night-filter');
    expect(styleEl).not.toBeNull();
    const css = styleEl!.textContent ?? '';
    expect(css).toContain('invert(0.92) hue-rotate(180deg)!important');
    expect(css).toContain('img,video,canvas,picture,iframe,svg image,[data-hv-no-invert]{filter:invert(1) hue-rotate(180deg)!important}');
    expect(css).toContain('picture img{filter:none!important}');
    expect(css).toContain('[data-hv-no-invert] svg image,[data-hv-no-invert] [data-hv-no-invert]{filter:none!important}');

    dispatchMsg({ type: 'hv:set-night-filter', enabled: false });
    expect(doc.getElementById('hv-night-filter')).toBeNull();
  });

  it('handles both sync throws and async SecurityError rejections for indexedDB, caches, and navigator.locks while preserving working natives and non-SecurityError failures', async () => {
    const out = prepareHtmlForViewing('<div>ai artifact</div>', 'compatible');
    const shim = extractShimSource(out);

    const makeBaseWin = () => ({
      parent: { postMessage: () => {} },
      innerWidth: 400,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      scrollTo: () => {},
      navigator: {} as Record<string, unknown>,
      addEventListener: () => {},
    });
    const baseDoc = {
      documentElement: { style: {} },
      body: { style: {} },
      head: { appendChild: () => {} },
      cookie: '',
      querySelector: () => null,
      addEventListener: () => {},
    };

    const runner = new Function('window', 'document', 'history', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', shim);

    // Case 1: Sync SecurityError getters + IDB addEventListener/removeEventListener + req.onerror coexistence
    const blockedWin = makeBaseWin() as Record<string, unknown>;
    Object.defineProperty(blockedWin, 'indexedDB', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    Object.defineProperty(blockedWin, 'caches', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    Object.defineProperty(blockedWin.navigator, 'locks', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    runner(blockedWin, baseDoc, {}, () => 1, () => {}, { now: () => 1000 });

    const idbReq = (blockedWin.indexedDB as {
      open: (n: string) => {
        onerror: ((e: { preventDefault: () => void; stopPropagation: () => void; currentTarget: unknown }) => void) | null;
        addEventListener: (t: string, fn: (e: unknown) => void) => void;
        removeEventListener: (t: string, fn: (e: unknown) => void) => void;
      };
    }).open('app-db');

    const calls: string[] = [];
    const listenerKept = () => calls.push('listener-kept');
    const listenerRemoved = () => calls.push('listener-removed');
    idbReq.addEventListener('error', listenerKept);
    idbReq.addEventListener('error', listenerRemoved);
    idbReq.removeEventListener('error', listenerRemoved);
    // Assigning onerror AFTER addEventListener must NOT overwrite errListeners
    const idbDone = new Promise<void>((resolve) => {
      idbReq.onerror = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        expect(ev.currentTarget).toBe(idbReq);
        calls.push('onerror');
        setTimeout(resolve, 0);
      };
    });
    await idbDone;
    expect(calls).toEqual(['onerror', 'listener-kept']);

    // Case 2: Chromium async SecurityError Promise rejections
    const makeSecErr = () => {
      const e = new Error('Opaque origin');
      e.name = 'SecurityError';
      return e;
    };
    const asyncOpaqueWin = makeBaseWin() as Record<string, unknown>;
    asyncOpaqueWin.indexedDB = {
      open: () => {
        throw makeSecErr();
      },
      databases: () => Promise.reject(makeSecErr()),
    };
    asyncOpaqueWin.caches = {
      open: () => Promise.reject(makeSecErr()),
      match: () => Promise.reject(makeSecErr()),
      has: () => Promise.reject(makeSecErr()),
      delete: () => Promise.reject(makeSecErr()),
      keys: () => Promise.reject(makeSecErr()),
    };
    (asyncOpaqueWin.navigator as Record<string, unknown>).locks = {
      request: () => Promise.reject(makeSecErr()),
      query: () => Promise.reject(makeSecErr()),
    };
    runner(asyncOpaqueWin, baseDoc, {}, () => 1, () => {}, { now: () => 1000 });

    await expect((asyncOpaqueWin.indexedDB as { databases: () => Promise<unknown[]> }).databases()).resolves.toEqual([]);
    const noopCache = await (asyncOpaqueWin.caches as { open: (n: string) => Promise<{ match: () => Promise<unknown> }> }).open('v1');
    await expect(noopCache.match()).resolves.toBeUndefined();
    await expect((asyncOpaqueWin.caches as { keys: () => Promise<string[]> }).keys()).resolves.toEqual([]);
    await expect(
      (asyncOpaqueWin.navigator as { locks: { request: (n: string, cb: () => string) => Promise<string> } }).locks.request(
        'k',
        () => 'async-fallback-ok'
      )
    ).resolves.toBe('async-fallback-ok');
    await expect(
      (asyncOpaqueWin.navigator as { locks: { query: () => Promise<{ held: unknown[]; pending: unknown[] }> } }).locks.query()
    ).resolves.toEqual({ held: [], pending: [] });

    // Case 3: Working native indexedDB.open and non-SecurityError rejections are preserved
    const nativeWin = makeBaseWin() as Record<string, unknown>;
    const nativeReq = { nativeTag: 'real-idb' };
    nativeWin.indexedDB = {
      open: vi.fn().mockReturnValue(nativeReq),
      databases: () => Promise.reject(new TypeError('other-error')),
    };
    runner(nativeWin, baseDoc, {}, () => 1, () => {}, { now: () => 1000 });
    expect((nativeWin.indexedDB as { open: (n: string) => unknown }).open('ok-db')).toBe(nativeReq);
    await expect((nativeWin.indexedDB as { databases: () => Promise<unknown> }).databases()).rejects.toThrow('other-error');
  });

  it('smoothly centers hv:find matches, pans #anchor in bubble phase, ignores bare href="#", respects preventDefault, and forwards SVG xlink:href', () => {
    const out = prepareHtmlForViewing('<div>zoom find & anchor</div>', 'compatible');
    const shim = extractShimSource(out);

    const doc = document.implementation.createHTMLDocument('zoom-nav');
    doc.body.innerHTML =
      '<a id="jump" href="#sec-2">Jump</a><a id="bare" href="#">Btn</a><a id="handled" href="#sec-2">Handled</a><div id="sec-2">Target Section</div><p id="p1">FindMeHere</p>';
    const svgEl = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const svgLink = doc.createElementNS('http://www.w3.org/2000/svg', 'a');
    svgLink.setAttribute('xlink:href', 'https://svg-external.example.com/doc');
    const svgText = doc.createElementNS('http://www.w3.org/2000/svg', 'text');
    svgText.textContent = 'SVG Link';
    svgLink.appendChild(svgText);
    svgEl.appendChild(svgLink);
    doc.body.appendChild(svgEl);

    // Mock viewport & document dimensions on jsdom document
    Object.defineProperty(doc.documentElement, 'offsetWidth', { value: 400, configurable: true });
    Object.defineProperty(doc.documentElement, 'offsetHeight', { value: 2400, configurable: true });
    Object.defineProperty(doc.documentElement, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(doc.documentElement, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(doc.body, 'offsetWidth', { value: 400, configurable: true });
    Object.defineProperty(doc.body, 'offsetHeight', { value: 2400, configurable: true });
    Object.defineProperty(doc.body, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(doc.body, 'scrollHeight', { value: 2400, configurable: true });

    const sec2 = doc.getElementById('sec-2')!;
    sec2.getBoundingClientRect = () =>
      ({ left: 20, top: 1800, width: 200, height: 40, right: 220, bottom: 1840, x: 20, y: 1800, toJSON: () => ({}) } as DOMRect);

    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const posted: unknown[] = [];
    const rafQueue: Array<() => void> = [];
    let now = 1000;
    const fakeWin = {
      parent: { postMessage: (msg: unknown) => posted.push(msg) },
      innerWidth: 400,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      scrollTo: () => {},
      navigator: {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', position: 'static', overflow: 'visible', transform: 'none' }),
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
    };
    const flushRaf = (steps = 20, advanceMs = 20) => {
      for (let i = 0; i < steps && rafQueue.length > 0; i++) {
        now += advanceMs;
        const cb = rafQueue.shift()!;
        cb();
      }
    };

    const runner = new Function('window', 'document', 'history', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', shim);
    runner(
      fakeWin,
      doc,
      {},
      (cb: () => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      () => {
        rafQueue.length = 0;
      },
      { now: () => now }
    );

    const dispatchMsg = (data: unknown) => {
      (winListeners.get('message') ?? []).forEach((fn) => fn({ source: fakeWin.parent, data }));
    };

    // Enter 2x zoom mode
    dispatchMsg({ type: 'hv:set-zoom', zoom: 2 });
    const initialTy = parseTransform(doc.documentElement.style.transform).ty;

    // 1) Bare href="#" button is NEVER hijacked or scrolled to top
    const bareEv = new MouseEvent('click', { bubbles: true, cancelable: true });
    doc.getElementById('bare')!.dispatchEvent(bareEv);
    expect(bareEv.defaultPrevented).toBe(false);
    expect(rafQueue).toHaveLength(0);
    expect(parseTransform(doc.documentElement.style.transform).ty).toBe(initialTy);

    // 2) JS-handled #anchor link calling preventDefault() is respected in bubble phase
    const handledLink = doc.getElementById('handled')!;
    handledLink.addEventListener('click', (e) => e.preventDefault());
    const handledEv = new MouseEvent('click', { bubbles: true, cancelable: true });
    handledLink.dispatchEvent(handledEv);
    expect(handledEv.defaultPrevented).toBe(true);
    expect(rafQueue).toHaveLength(0);

    // 3) Click #sec-2 while zoomed -> prevents default & smoothly animates panY via rAF
    const jumpLink = doc.getElementById('jump')!;
    const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true });
    jumpLink.dispatchEvent(clickEv);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(rafQueue.length).toBeGreaterThan(0);
    flushRaf(20, 20);
    // sec2 was at viewport top=1800 -> docY=panY(200)+1800/2=1100 -> targetPanY = 1100 - 8 = 1092 -> ty = -2184
    expect(parseTransform(doc.documentElement.style.transform).ty).toBeCloseTo(-2184, 0);

    // 4) SVG <a xlink:href="https://..."> forwards external link click safely
    const svgClickEv = new MouseEvent('click', { bubbles: true, cancelable: true });
    svgText.dispatchEvent(svgClickEv);
    expect(svgClickEv.defaultPrevented).toBe(true);
    expect(posted).toContainEqual({ type: 'hv:link-click', href: 'https://svg-external.example.com/doc' });

    // 5) hv:find while zoomed -> computes match rect & smoothly animates to center it
    const origCreateElement = doc.createElement.bind(doc);
    doc.createElement = ((tag: string) => {
      const el = origCreateElement(tag);
      if (tag.toLowerCase() === 'mark') {
        el.getBoundingClientRect = () =>
          ({ left: 100, top: -600, width: 80, height: 20, right: 180, bottom: -580, x: 100, y: -600, toJSON: () => ({}) } as DOMRect);
      }
      return el;
    }) as typeof doc.createElement;

    dispatchMsg({ type: 'hv:find', query: 'FindMeHere', step: 0 });
    expect(rafQueue.length).toBeGreaterThan(0);
    flushRaf(20, 20);
    // From panY=1092, rect center top=-590 -> mDocY=1092+(-590)/2=797 -> targetPanY=797-800/4=597 -> ty=-1194
    expect(parseTransform(doc.documentElement.style.transform).ty).toBeCloseTo(-1194, 0);
  });

  it('reports up to 3 unique CSP blocked hostnames from shim and renders/stacks/resets them cleanly in SandboxFrame', () => {
    vi.useFakeTimers();
    try {
      const out = prepareHtmlForViewing('<div>csp hosts</div>', 'strict-offline');
      const shim = extractShimSource(out);
      const h = createShimHarness(shim);

      h.dispatchDoc('securitypolicyviolation', { blockedURI: 'https://cdn.jsdelivr.net/a.js' });
      h.dispatchDoc('securitypolicyviolation', { blockedURI: 'https://cdn.jsdelivr.net/b.js' });
      h.dispatchDoc('securitypolicyviolation', { blockedURI: 'inline' });
      h.dispatchDoc('securitypolicyviolation', { blockedURI: 'https://fonts.googleapis.com/css' });
      h.dispatchDoc('securitypolicyviolation', { blockedURI: '//unpkg.com/vue@3' });
      h.dispatchDoc('securitypolicyviolation', { blockedURI: 'https://fourth.example.com/x.js' });

      vi.advanceTimersByTime(300);

      expect(h.posted).toContainEqual({
        type: 'hv:csp-blocked',
        count: 6,
        hosts: ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'unpkg.com'],
      });
    } finally {
      vi.useRealTimers();
    }

    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    try {
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body>Page A</body></html>',
            title: 'CSP Host UI',
            viewportMode: 'mobile',
          })
        );
      });
      const iframe = container.querySelector('iframe')!;
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:csp-blocked', count: 4, hosts: ['cdn.jsdelivr.net', 'unpkg.com'] },
            source: iframe.contentWindow,
          })
        );
      });
      expect(container.textContent).toContain('已拦截 4 项离线外链资源');
      expect(container.textContent).toContain('cdn.jsdelivr.net, unpkg.com');

      // Floating toolbar sits at z-30 and expanding it offsets CSP toast up to bottom-16 so they never overlap
      const toolsToggle = container.querySelector('button[aria-label="阅读辅助工具"]') as HTMLButtonElement;
      expect(toolsToggle.parentElement?.className).toContain('z-30');
      const cspPill = container.querySelector('div[title*="cdn.jsdelivr.net"]') as HTMLElement;
      expect(cspPill.className).toContain('bottom-3.5');
      act(() => {
        toolsToggle.click();
      });
      expect(cspPill.className).toContain('bottom-16');

      // Changing html resets blockedCount and blockedHosts cleanly
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body>Page B</body></html>',
            title: 'CSP Host UI',
            viewportMode: 'mobile',
          })
        );
      });
      expect(container.textContent).not.toContain('cdn.jsdelivr.net');
      expect(container.textContent).not.toContain('已拦截');

      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });
});
