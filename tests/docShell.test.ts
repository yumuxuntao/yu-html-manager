import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DOC_RENDERER_VERSION,
  applyDocRenderModeToHtml,
  isRenderedDocHtmlCurrent,
  wrapDocumentBodyHtml,
  wrapDualModeDocumentHtml,
} from '@/core/doc/format';
import { sanitizeCssFontFamily, sanitizeHeaderFooterHtml } from '@/core/doc/docShell';
import { normalizeHtmlForSandbox } from '@/core/html';

function extractScriptByAttr(html: string, attr: string): string {
  const re = new RegExp(`<script\\s+${attr}>([\\s\\S]*?)<\\/script>`, 'i');
  const m = re.exec(html);
  if (!m) throw new Error(`Expected <script ${attr}>`);
  return m[1];
}

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.className = '';
  delete document.documentElement.dataset.hvZoomed;
  document.documentElement.style.cssText = '';
  document.body.innerHTML = '';
  document.body.removeAttribute('data-hv-doc-mode');
  document.body.removeAttribute('data-hv-page-w');
  document.body.removeAttribute('data-hv-page-h');
  document.body.removeAttribute('data-hv-mar-t');
  document.body.removeAttribute('data-hv-mar-r');
  document.body.removeAttribute('data-hv-mar-b');
  document.body.removeAttribute('data-hv-mar-l');
  document.body.removeAttribute('data-hv-mar-hd');
  document.body.removeAttribute('data-hv-mar-ft');
  document.body.removeAttribute('data-hv-title-pg');
});

describe('docShell & format dual-mode contract', () => {
  it('bumps DOC_RENDERER_VERSION to 3 and validates current vs stale HTML', () => {
    expect(DOC_RENDERER_VERSION).toBe(3);
    const v3Html = wrapDocumentBodyHtml('测试文档', '<p>Hello</p>', 'DOCX');
    expect(isRenderedDocHtmlCurrent(v3Html)).toBe(true);
    expect(v3Html).toContain('content="3"');
    expect(v3Html).toContain('data-hv-doc-ver="3"');
    expect(v3Html).toContain('data-hv-doc-mode="native"');
    expect(isRenderedDocHtmlCurrent('<meta name="hv-doc-ver" content="2" />')).toBe(false);
  });

  it('supports applyDocRenderModeToHtml fast head rewrite without scanning huge body', () => {
    const hugeTail = 'x'.repeat(80_000);
    const html = wrapDocumentBodyHtml('标题', `<p>${hugeTail}</p>`, 'DOCX', {
      initialMode: 'native',
    });
    const mobileHtml = applyDocRenderModeToHtml(html, 'mobile');
    expect(mobileHtml).toContain('data-hv-doc-mode="mobile"');
    expect(mobileHtml).toContain('class="hv-mode-mobile"');
    expect(mobileHtml.length).toBe(html.length);

    const backToNative = applyDocRenderModeToHtml(mobileHtml, 'native');
    expect(backToNative).toContain('data-hv-doc-mode="native"');
    expect(backToNative).toContain('class="hv-mode-native"');
  });

  it('sanitizes font-family against CSS breakout and emits custom pageSetup & headerFooter templates', () => {
    expect(sanitizeCssFontFamily('SimSun; } body { display:none }')).not.toContain(';');
    expect(sanitizeCssFontFamily('url(javascript:alert(1))')).not.toContain('url(');

    const html = wrapDualModeDocumentHtml('合同', '<p>正文内容</p>', 'DOCX', {
      initialMode: 'native',
      pageSetup: {
        widthPx: 816,
        heightPx: 1056,
        margins: { top: 80, right: 72, bottom: 80, left: 72, header: 36, footer: 36 },
        differentFirstPage: true,
      },
      headerFooter: {
        defaultHeaderHtml: '<p>默认页眉</p>',
        firstHeaderHtml: '<p>首页页眉</p>',
        defaultFooterHtml: '<p>第 <span class="hv-field-page">1</span> / <span class="hv-field-numpages">1</span> 页</p>',
        firstFooterHtml: '<p>首页页脚</p>',
      },
      defaultFontFamily: 'Microsoft YaHei',
      defaultFontSizePt: 11,
      defaultLineHeight: 1.6,
    });

    expect(html).toContain('data-hv-page-w="816"');
    expect(html).toContain('data-hv-page-h="1056"');
    expect(html).toContain('data-hv-mar-t="80"');
    expect(html).toContain('data-hv-mar-r="72"');
    expect(html).toContain('data-hv-title-pg="1"');
    expect(html).toContain('data-slot="header-default"');
    expect(html).toContain('data-slot="header-first"');
    expect(html).toContain('data-slot="footer-default"');
    expect(html).toContain('data-slot="footer-first"');
    expect(html).toContain('.hv-tab-row');
    expect(html).toContain('.hv-para-box');
    expect(html).toContain('.hv-tbl-explicit-borders');
    expect(html).toContain('.hv-math-block');
    expect(html).toContain('html,body{min-height:100%}');

    // [P1 #2] Verify --hv-* override blocks appear AFTER component rules in both Native and Mobile CSS
    const nativeParaBoxIdx = html.indexOf('.hv-native-page .hv-para-box');
    const nativeFsOverrideIdx = html.indexOf('body[data-hv-doc-mode="native"] .hv-native-page [style*="--hv-fs-pt"]');
    expect(nativeParaBoxIdx).toBeGreaterThan(-1);
    expect(nativeFsOverrideIdx).toBeGreaterThan(nativeParaBoxIdx);

    const mobileParaBoxIdx = html.indexOf('.hv-doc-paper .hv-para-box');
    const mobileFsOverrideIdx = html.indexOf('body[data-hv-doc-mode="mobile"] .hv-doc-source [style*="--hv-fs-pt"]');
    expect(mobileParaBoxIdx).toBeGreaterThan(-1);
    expect(mobileFsOverrideIdx).toBeGreaterThan(mobileParaBoxIdx);
  });

  it('sanitizes unsafe markup and </template> breakout attempts in headerFooter slots', () => {
    const dirty =
      '</template><script>alert(1)</script><p onclick="evil()">页眉</p>' +
      '<svg onload="evil()"><rect/></svg>' +
      '<a href="javascript:alert(2)">链接</a>' +
      '<img src="data:image/png;base64,iVBORw0KGgo=" onerror="evil()" />' +
      '<span class="hv-field-page">1</span>';
    const clean = sanitizeHeaderFooterHtml(dirty);
    expect(clean).not.toMatch(/<\/?template/i);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<svg/i);
    expect(clean).not.toMatch(/\bonclick\s*=/i);
    expect(clean).not.toMatch(/\bonerror\s*=/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(clean).toContain('<span class="hv-field-page">1</span>');

    // Nested breakout attempt </tem</template>plate>
    expect(sanitizeHeaderFooterHtml('</tem</template>plate><p>OK</p>')).not.toMatch(/<\/template/i);
  });
});

describe('docShell inline pagination & mode switching engine', () => {
  it('paginates explicit page breaks, splits tall tables with repeated thead, fills PAGE/NUMPAGES, and scales to fit mobile width', () => {
    const html = wrapDualModeDocumentHtml(
      '题库',
      `
        <h1 class="hv-doc-title">第一章</h1>
        <p>首页段落</p>
        <div class="hv-page-break" data-kind="explicit"></div>
        <div class="hv-table-wrap">
          <table class="hv-doc-table hv-tbl-explicit-borders">
            <colgroup><col style="width:30%"/><col style="width:70%"/></colgroup>
            <thead><tr><th>章节</th><th>内容</th></tr></thead>
            <tbody>
              <tr><td class="hv-cell-short">第一章</td><td>Row 1</td></tr>
              <tr><td class="hv-cell-short">第二章</td><td>Row 2</td></tr>
              <tr><td class="hv-cell-short">第三章</td><td>Row 3</td></tr>
              <tr><td class="hv-cell-short">第四章</td><td>Row 4</td></tr>
            </tbody>
          </table>
        </div>
      `,
      'DOCX',
      {
        initialMode: 'native',
        pageSetup: {
          widthPx: 794,
          heightPx: 500,
          margins: { top: 60, right: 60, bottom: 60, left: 60, header: 24, footer: 24 },
          differentFirstPage: true,
        },
        headerFooter: {
          firstHeaderHtml: '<p>封面页眉</p>',
          defaultHeaderHtml: '<p>常规页眉</p>',
          firstFooterHtml: '<p>封面 <span class="hv-field-page">1</span>/<span class="hv-field-numpages">1</span></p>',
          defaultFooterHtml: '<p>第 <span class="hv-field-page">1</span> / <span class="hv-field-numpages">1</span> 页</p>',
        },
      }
    );

    const engineSrc = extractScriptByAttr(html, 'data-hv-doc-engine');
    const bodyMatch = /<body([^>]*)>([\s\S]*?)<script data-hv-doc-engine>/i.exec(html)!;
    const attrs = bodyMatch[1];
    const attrRe = /([a-z0-9-]+)="([^"]*)"/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(attrs))) {
      document.body.setAttribute(m[1], m[2]);
    }
    document.body.innerHTML = bodyMatch[2];

    // Mock viewport width = 390px -> fitScale = (390 - 16) / 794 ≈ 0.471033
    Object.defineProperty(document.documentElement, 'clientWidth', {
      configurable: true,
      value: 390,
    });

    // Mock height measurement so each <tr> = 130px, thead = 50px, p/h1 = 40px
    // Page maxBodyH = 500 - 60 - 60 = 380px.
    // Page 2 table: thead(50) + row1(130) + row2(130) = 310 <= 380; adding row3(130) => 440 > 384 -> splits to Page 3!
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('hv-page-body')) {
          let total = 0;
          const trs = this.querySelectorAll('tbody tr').length;
          const theads = this.querySelectorAll('thead').length;
          const blocks = this.querySelectorAll(':scope > h1, :scope > p').length;
          total += blocks * 40 + theads * 50 + trs * 130;
          return total;
        }
        if (this.classList.contains('hv-native-page')) {
          return 500;
        }
        return 0;
      },
    });

    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    try {
      const fn = new Function(engineSrc);
      fn();

      const pages = document.querySelectorAll('.hv-native-page');
      expect(pages.length).toBe(3);

      // Page 1 uses first-page header & footer
      expect(pages[0].querySelector('.hv-page-header')?.textContent).toBe('封面页眉');
      expect(pages[0].querySelector('.hv-page-footer')?.textContent).toBe('封面 1/3');

      // Pages 2 & 3 split the table cleanly and repeat <thead> + <colgroup>
      expect(pages[1].querySelectorAll('thead').length).toBe(1);
      expect(pages[1].querySelectorAll('tbody tr').length).toBe(2);
      expect(pages[1].querySelector('.hv-page-header')?.textContent).toBe('常规页眉');
      expect(pages[1].querySelector('.hv-page-footer')?.textContent).toBe('第 2 / 3 页');

      expect(pages[2].querySelectorAll('thead').length).toBe(1);
      expect(pages[2].querySelectorAll('colgroup col').length).toBe(2);
      expect(pages[2].querySelectorAll('tbody tr').length).toBe(2);
      expect(pages[2].querySelector('.hv-page-footer')?.textContent).toBe('第 3 / 3 页');

      // Fit-width scaling on 390px viewport
      const slot0 = document.querySelector('.hv-page-slot') as HTMLElement;
      expect(slot0.style.width).toBe(`${Math.ceil(794 * ((390 - 16) / 794))}px`);
      expect(slot0.style.height).toBe(`${Math.ceil(500 * ((390 - 16) / 794))}px`);
      expect((pages[0] as HTMLElement).style.transform).toContain('scale(');

      // Live mode switch to mobile dispatches hv:doc-mode-changed and flips data-hv-doc-mode
      const modeEvents: string[] = [];
      const onModeChanged = (ev: Event) => {
        modeEvents.push((ev as CustomEvent<{ mode: string }>).detail.mode);
      };
      window.addEventListener('hv:doc-mode-changed', onModeChanged);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          data: { type: 'hv:set-doc-mode', mode: 'mobile' },
        })
      );
      window.removeEventListener('hv:doc-mode-changed', onModeChanged);

      expect(document.body.dataset.hvDocMode).toBe('mobile');
      expect(modeEvents).toEqual(['mobile']);
      expect(document.documentElement.classList.contains('hv-mode-mobile')).toBe(true);
    } finally {
      rafSpy.mockRestore();
      scrollSpy.mockRestore();
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
      }
    }
  });

  it('keeps rowspan clusters atomic when splitting tall tables across A4 pages', () => {
    const html = wrapDualModeDocumentHtml(
      '审批表',
      `
        <div class="hv-table-wrap">
          <table class="hv-doc-table">
            <colgroup><col style="width:25%"/><col style="width:75%"/></colgroup>
            <thead><tr><th>分类</th><th>明细</th></tr></thead>
            <tbody>
              <tr><td>常规</td><td>Row 1</td></tr>
              <tr><td rowspan="2">合并组</td><td>Row 2A</td></tr>
              <tr><td>Row 2B</td></tr>
              <tr><td>尾行</td><td>Row 3</td></tr>
            </tbody>
          </table>
        </div>
      `,
      'DOCX',
      {
        initialMode: 'native',
        pageSetup: {
          widthPx: 794,
          heightPx: 420,
          margins: { top: 40, right: 40, bottom: 40, left: 40, header: 12, footer: 12 },
        },
      }
    );

    const engineSrc = extractScriptByAttr(html, 'data-hv-doc-engine');
    const bodyMatch = /<body([^>]*)>([\s\S]*?)<script data-hv-doc-engine>/i.exec(html)!;
    const attrRe = /([a-z0-9-]+)="([^"]*)"/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(bodyMatch[1]))) {
      document.body.setAttribute(m[1], m[2]);
    }
    document.body.innerHTML = bodyMatch[2];

    // maxBodyH = 420 - 80 = 340px.
    // thead = 50px, each tr = 120px.
    // Page 1: thead(50) + Row 1(120) = 170 <= 340.
    // Adding cluster [Row 2A, Row 2B] => 170 + 240 = 410 > 344 -> ENTIRE 2-row rowspan cluster moves to Page 2!
    // Page 2: thead(50) + Row 2A(120) + Row 2B(120) = 290 <= 340; adding Row 3(120) => 410 > 344 -> Page 3!
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('hv-page-body')) {
          return this.querySelectorAll('thead').length * 50 + this.querySelectorAll('tbody tr').length * 120;
        }
        if (this.classList.contains('hv-native-page')) return 420;
        return 0;
      },
    });

    try {
      new Function(engineSrc)();
      const pages = document.querySelectorAll('.hv-native-page');
      expect(pages.length).toBe(3);
      expect(pages[0].querySelectorAll('tbody tr').length).toBe(1);
      expect(pages[1].querySelectorAll('tbody tr').length).toBe(2);
      expect(pages[1].querySelector('tbody td[rowspan="2"]')?.textContent).toBe('合并组');
      expect(pages[1].textContent).toContain('Row 2A');
      expect(pages[1].textContent).toContain('Row 2B');
      expect(pages[2].querySelectorAll('tbody tr').length).toBe(1);
      expect(pages[2].textContent).toContain('Row 3');
    } finally {
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
      }
    }
  });

  it('promotes lazy images to eager, re-paginates when loaded images cause overflow, and skips headers on narrow margins', () => {
    vi.useFakeTimers();
    const html = wrapDualModeDocumentHtml(
      '含图文档',
      `
        <p>段落一</p>
        <p><img src="data:image/png;base64,iVBORw0KGgo=" loading="lazy" alt="图1" /></p>
        <p>段落二</p>
      `,
      'DOCX',
      {
        initialMode: 'native',
        pageSetup: {
          widthPx: 794,
          heightPx: 420,
          margins: { top: 10, right: 40, bottom: 10, left: 40, header: 4, footer: 4 },
        },
        headerFooter: {
          defaultHeaderHtml: '<p>会被窄边距跳过</p>',
          defaultFooterHtml: '<p>窄边距页脚</p>',
        },
      }
    );

    const engineSrc = extractScriptByAttr(html, 'data-hv-doc-engine');
    const bodyMatch = /<body([^>]*)>([\s\S]*?)<script data-hv-doc-engine>/i.exec(html)!;
    const attrRe = /([a-z0-9-]+)="([^"]*)"/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(bodyMatch[1]))) {
      document.body.setAttribute(m[1], m[2]);
    }
    document.body.innerHTML = bodyMatch[2];

    let imgDecoded = false;
    const origComplete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', {
      configurable: true,
      get() {
        return imgDecoded;
      },
    });

    // maxBodyH = 420 - 20 = 400px.
    // Before decode: each p = 60px -> total 180px (1 page).
    // After decode: img paragraph becomes 380px -> p1(60) + p2(380) = 440 > 404 -> re-paginates to 2+ pages!
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('hv-page-body')) {
          let h = 0;
          const ps = this.querySelectorAll(':scope > p');
          for (let i = 0; i < ps.length; i++) {
            const hasImg = ps[i].querySelector('img') !== null;
            h += hasImg && imgDecoded ? 380 : 60;
          }
          return h;
        }
        if (this.classList.contains('hv-native-page')) return 420;
        return 0;
      },
    });

    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    try {
      new Function(engineSrc)();
      expect(document.querySelectorAll('.hv-native-page').length).toBe(1);
      // Narrow margins (top=10, header=4 => avail 2 < 8) must skip rendering header/footer
      expect(document.querySelectorAll('.hv-page-header').length).toBe(0);
      expect(document.querySelectorAll('.hv-page-footer').length).toBe(0);

      const stageImg = document.querySelector('.hv-native-stage img') as HTMLImageElement;
      expect(stageImg.getAttribute('loading')).toBe('eager');

      // Simulate image finishing decode and firing load
      imgDecoded = true;
      stageImg.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(100);

      expect(document.querySelectorAll('.hv-native-page').length).toBe(3);
    } finally {
      rafSpy.mockRestore();
      scrollSpy.mockRestore();
      vi.useRealTimers();
      if (origComplete) {
        Object.defineProperty(HTMLImageElement.prototype, 'complete', origComplete);
      } else {
        delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).complete;
      }
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
      }
    }
  });
});

describe('normalizeHtml shim - hv:find visibility & hv:doc-mode-changed zoom reset', () => {
  it('skips hidden dual-mode container during hv:find and resets optical zoom + data-hv-zoomed on hv:doc-mode-changed', () => {
    const rawDoc = wrapDualModeDocumentHtml('查找测试', '<p>重点关键词</p>', 'DOCX', {
      initialMode: 'native',
    });
    const { normalizedHtml } = normalizeHtmlForSandbox(rawDoc, { securityMode: 'compatible' });
    const shimSrc = extractScriptByAttr(normalizedHtml, 'data-hv-shim');

    document.body.setAttribute('data-hv-doc-mode', 'native');
    document.body.innerHTML = `
      <article class="hv-doc-paper hv-doc-source"><p>重点关键词</p></article>
      <div class="hv-native-stage">
        <section class="hv-native-page"><div class="hv-page-body"><p>重点关键词</p><p style="display:none">重点关键词</p></div></section>
      </div>
      <template class="hv-hf-tpl"><p>重点关键词</p></template>
    `;

    const posted: unknown[] = [];
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const postSpy = vi.spyOn(window.parent, 'postMessage').mockImplementation((msg: unknown) => {
      posted.push(msg);
    });

    const fn = new Function(shimSrc);
    fn();

    // Initially not zoomed
    expect(document.documentElement.dataset.hvZoomed).toBe('false');

    // Find in native mode: must match ONLY the 1 visible occurrence inside .hv-native-stage (skipping .hv-doc-source, display:none, and <template>)
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: { type: 'hv:find', query: '重点关键词', step: 0 },
      })
    );
    expect(posted).toContainEqual({ type: 'hv:find-result', index: 1, total: 1 });
    expect(document.querySelectorAll('.hv-doc-source mark[data-hv-find]').length).toBe(0);
    expect(document.querySelectorAll('.hv-native-stage mark[data-hv-find]').length).toBe(1);

    // Zoom to 2.5x -> marks data-hv-zoomed="true"
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: { type: 'hv:set-zoom', zoom: 2.5 },
      })
    );
    expect(document.documentElement.dataset.hvZoomed).toBe('true');
    expect(document.documentElement.style.transform).toContain('scale(2.5)');

    // Dispatch hv:doc-mode-changed -> resets zoom to 1.0x, sets data-hv-zoomed="false", clears marks, posts hv:zoom-changed { zoom: 1 }
    window.dispatchEvent(new CustomEvent('hv:doc-mode-changed', { detail: { mode: 'mobile' } }));
    expect(document.documentElement.dataset.hvZoomed).toBe('false');
    expect(document.documentElement.style.transform).toBe('');
    expect(document.querySelectorAll('mark[data-hv-find]').length).toBe(0);
    expect(posted).toContainEqual({ type: 'hv:zoom-changed', zoom: 1, gesturing: false });

    // Switch body mode to mobile and run find again -> matches ONLY inside .hv-doc-source
    document.body.setAttribute('data-hv-doc-mode', 'mobile');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        data: { type: 'hv:find', query: '重点关键词', step: 0 },
      })
    );
    expect(document.querySelectorAll('.hv-doc-source mark[data-hv-find]').length).toBe(1);
    expect(document.querySelectorAll('.hv-native-stage mark[data-hv-find]').length).toBe(0);

    postSpy.mockRestore();
    scrollSpy.mockRestore();
  });
});
