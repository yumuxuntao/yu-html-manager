import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHtmlForSandbox, prepareHtmlForViewing } from '@/core/html';
import { SandboxFrame } from '@/shared/SandboxFrame';

function extractShimSource(normalizedHtml: string): string {
  const match = /<script data-hv-shim>([\s\S]*?)<\/script>/i.exec(normalizedHtml);
  if (!match) throw new Error('Expected <script data-hv-shim> to be injected');
  return match[1];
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

describe('normalizeHtml - pinch-to-zoom shim injection & runtime behavior', () => {
  it('injects pinch-to-zoom shim with screenX/screenY distance, rAF batching, and 0.5..3.5 bounds', () => {
    const res = normalizeHtmlForSandbox('<div>hello</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);

    expect(shim).toContain('hv:zoom-changed');
    expect(shim).toContain('screenX');
    expect(shim).toContain('screenY');
    expect(shim).toContain('Math.hypot');
    expect(shim).toContain('requestAnimationFrame');
    expect(shim).toContain('Math.min(3.5');
    expect(shim).toContain('passive:false');
  });

  it('clamps hv:set-zoom to 0.5..3.5, syncs pinch baseline, and ignores single-finger touches', () => {
    const res = normalizeHtmlForSandbox('<div>pinch test</div>', { securityMode: 'compatible' });
    const shim = extractShimSource(res.normalizedHtml);

    const winListeners = new Map<string, Array<(ev: unknown) => void>>();
    const docListeners = new Map<string, Array<(ev: unknown) => void>>();
    const posted: unknown[] = [];
    const scrollCalls: Array<[number, number]> = [];
    const rafQueue: Array<() => void> = [];

    const mockParent = {
      postMessage: (msg: unknown) => posted.push(msg),
    };

    const docElStyle: Record<string, string> = {};
    const mockDocument = {
      documentElement: {
        style: docElStyle,
        scrollLeft: 0,
        scrollTop: 0,
        scrollHeight: 2000,
        clientWidth: 400,
        clientHeight: 800,
        appendChild: () => {},
      },
      body: {
        scrollHeight: 2000,
        appendChild: () => {},
      },
      head: { appendChild: () => {} },
      cookie: '',
      querySelector: () => null,
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
    };

    const mockWindow = {
      parent: mockParent,
      innerWidth: 400,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 100,
      scrollTo: (x: number, y: number) => {
        scrollCalls.push([x, y]);
        mockWindow.scrollX = x;
        mockWindow.scrollY = y;
      },
      navigator: {},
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

    // Evaluate shim in isolated scope with mocked DOM/window
    const runner = new Function(
      'window',
      'document',
      'history',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      shim
    );
    runner(mockWindow, mockDocument, {}, mockRaf, mockCancelRaf);

    const dispatchWin = (type: string, ev: unknown) => {
      (winListeners.get(type) ?? []).forEach((fn) => fn(ev));
    };
    const dispatchDoc = (type: string, ev: unknown) => {
      (docListeners.get(type) ?? []).forEach((fn) => fn(ev));
    };

    // 1) hv:set-zoom clamps to [0.5, 3.5]
    dispatchWin('message', { source: mockParent, data: { type: 'hv:set-zoom', zoom: 5 } });
    expect(docElStyle.zoom).toBe('3.5');

    dispatchWin('message', { source: mockParent, data: { type: 'hv:set-zoom', zoom: 0.1 } });
    expect(docElStyle.zoom).toBe('0.5');

    dispatchWin('message', { source: mockParent, data: { type: 'hv:set-zoom', zoom: 1.5 } });
    expect(docElStyle.zoom).toBe('1.5');

    // 2) Single-finger touchmove is never prevented and does not alter zoom
    let singlePrevented = false;
    dispatchDoc('touchstart', {
      touches: [{ screenX: 100, screenY: 200, clientX: 100, clientY: 200 }],
    });
    dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        singlePrevented = true;
      },
      touches: [{ screenX: 100, screenY: 260, clientX: 100, clientY: 260 }],
    });
    expect(singlePrevented).toBe(false);
    expect(docElStyle.zoom).toBe('1.5');
    expect(posted).toHaveLength(0);

    // 3) Two-finger pinch starts from synced curZoom=1.5 and scales 1.5 * (200 / 100) = 3.0 using screenX/screenY
    let pinchPrevented = false;
    dispatchDoc('touchstart', {
      touches: [
        { screenX: 100, screenY: 200, clientX: 100, clientY: 200 },
        { screenX: 200, screenY: 200, clientX: 200, clientY: 200 },
      ],
    });
    dispatchDoc('touchmove', {
      cancelable: true,
      preventDefault: () => {
        pinchPrevented = true;
      },
      // Deliberately distort clientX to verify screenX/screenY drives pinch math with zero feedback jitter
      touches: [
        { screenX: 50, screenY: 200, clientX: 1, clientY: 1 },
        { screenX: 250, screenY: 200, clientX: 2, clientY: 1 },
      ],
    });
    expect(pinchPrevented).toBe(true);
    expect(rafQueue.length).toBe(1);
    rafQueue.shift()!();

    expect(docElStyle.zoom).toBe('3');
    expect(scrollCalls.length).toBeGreaterThan(0);
    expect(posted).toContainEqual({ type: 'hv:zoom-changed', zoom: 3, gesturing: true });

    // 4) Releasing fingers emits gesturing: false
    dispatchDoc('touchend', { touches: [] });
    expect(posted).toContainEqual({ type: 'hv:zoom-changed', zoom: 3, gesturing: false });
  });
});

describe('SandboxFrame - pinch zoom pill, hideFloatingTools & findTriggerNonce', () => {
  it('syncs hv:zoom-changed to pill, resets on tap, hides floating tools, and supports findTriggerNonce', () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const onHide = vi.fn();

    try {
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body><p>zoom test</p></body></html>',
            title: 'Zoom Test',
            viewportMode: 'mobile',
            hideFloatingTools: false,
            onHideFloatingTools: onHide,
            findTriggerNonce: 0,
          })
        );
      });

      const iframe = container.querySelector('iframe')!;
      const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');
      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });

      // Receive pinch zoom change from iframe
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:zoom-changed', zoom: 1.65, gesturing: true },
            source: iframe.contentWindow,
          })
        );
      });
      const pill = container.querySelector('button[aria-label="重置缩放为 100%"]') as HTMLButtonElement;
      expect(pill).not.toBeNull();
      expect(pill.textContent).toContain('165%');
      // Should NOT echo hv:set-zoom back to iframe on pinch update
      expect(postSpy).not.toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 1.65 }, '*');

      // Tapping zoom pill resets to 100%
      act(() => {
        pill.click();
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 1 }, '*');

      // Expand floating tools and click EyeOff hide button
      const toggleBtn = container.querySelector('button[aria-label="阅读辅助工具"]') as HTMLButtonElement;
      expect(toggleBtn).not.toBeNull();
      act(() => {
        toggleBtn.click();
      });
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

