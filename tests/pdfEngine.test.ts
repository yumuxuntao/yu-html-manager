import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CANVAS_EDGE,
  MAX_CANVAS_PIXELS,
  MAX_PDF_DPR,
  buildPdfLoadParams,
  computeSafeCanvasRenderSize,
  joinPdfPageTextItems,
  sanitizePdfExternalUrl,
  type PdfTextRun,
} from '@/core/doc/pdfParser';

describe('buildPdfLoadParams', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a detached Uint8Array copy and sets safe offline pdf.js flags', () => {
    const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const params = buildPdfLoadParams(original);

    expect(params.data).not.toBe(original);
    expect(params.data.buffer).not.toBe(original.buffer);
    expect(Array.from(params.data)).toEqual(Array.from(original));

    // Mutating the returned buffer must never affect the caller's cached bytes
    params.data[0] = 0x00;
    expect(original[0]).toBe(0x25);

    expect(params.cMapPacked).toBe(true);
    expect(params.enableXfa).toBe(false);
    expect(params.useSystemFonts).toBe(true);
    expect(params.isEvalSupported).toBe(false);
    expect('password' in params).toBe(false);
  });

  it('resolves absolute cMapUrl and standardFontDataUrl against document.baseURI when available', () => {
    vi.stubGlobal('document', {
      baseURI: 'https://localhost/app/index.html',
    });

    const params = buildPdfLoadParams(new Uint8Array([1, 2, 3]));
    expect(params.cMapUrl).toBe('https://localhost/app/pdfjs/cmaps/');
    expect(params.standardFontDataUrl).toBe('https://localhost/app/pdfjs/standard_fonts/');
  });

  it('falls back to relative asset paths when document is undefined', () => {
    vi.stubGlobal('document', undefined);

    const params = buildPdfLoadParams(new Uint8Array([1, 2, 3]));
    expect(params.cMapUrl).toBe('./pdfjs/cmaps/');
    expect(params.standardFontDataUrl).toBe('./pdfjs/standard_fonts/');
  });

  it('forwards optional password only when provided', () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const withPassword = buildPdfLoadParams(bytes, 'study-secret-2026');
    expect(withPassword.password).toBe('study-secret-2026');

    const withoutPassword = buildPdfLoadParams(bytes);
    expect(withoutPassword.password).toBeUndefined();
  });
});

describe('computeSafeCanvasRenderSize', () => {
  it('preserves full 3x DPR sharpness at 100%-150% zoom on mobile screens', () => {
    // Standard A4 (595x842) fitted to 360px phone width at 100% zoom with 3x DPR
    const actualScale = 360 / 595;
    const res100 = computeSafeCanvasRenderSize(595, 842, actualScale, 3);
    expect(res100.renderScale).toBeCloseTo(actualScale * 3, 5);
    expect(res100.width).toBe(Math.floor(595 * actualScale * 3));
    expect(res100.height).toBe(Math.floor(842 * actualScale * 3));
    expect(res100.width).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(res100.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(res100.width * res100.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);

    // 150% zoom on 360px phone with 3x DPR still fits comfortably under GPU budget
    const scale150 = actualScale * 1.5;
    const res150 = computeSafeCanvasRenderSize(595, 842, scale150, 3);
    expect(res150.renderScale).toBeCloseTo(scale150 * 3, 5);
    expect(res150.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(res150.width * res150.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);

    // DPR above MAX_PDF_DPR is capped at MAX_PDF_DPR (3)
    const res4x = computeSafeCanvasRenderSize(595, 842, actualScale, 4.5);
    expect(res4x.renderScale).toBeCloseTo(actualScale * MAX_PDF_DPR, 5);
  });

  it('clamps canvas edge <= 3840 and pixel area <= 10M even at 400% zoom', () => {
    // 400% zoom on a wide desktop/tablet container (920px) at 3x DPR
    const scale400 = (920 / 595) * 4;
    const portrait = computeSafeCanvasRenderSize(595, 842, scale400, 3);
    expect(portrait.width).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(portrait.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(portrait.width * portrait.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(portrait.width).toBeGreaterThan(2000);
    expect(portrait.height).toBeGreaterThan(3000);

    // Wide banner/slide aspect ratio hits edge limit first
    const ultraWide = computeSafeCanvasRenderSize(2400, 400, 4, 3);
    expect(ultraWide.width).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(ultraWide.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(ultraWide.width * ultraWide.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(ultraWide.width).toBe(MAX_CANVAS_EDGE);

    // Square page at 400% hits 10M pixel area limit before 3840 edge limit (sqrt(10M) ~= 3162)
    const square = computeSafeCanvasRenderSize(1000, 1000, 4, 3);
    expect(square.width).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(square.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(square.width * square.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(square.width).toBeLessThanOrEqual(3162);
  });

  it('guards against zero, negative, NaN, and tiny dimensions cleanly', () => {
    expect(computeSafeCanvasRenderSize(0, 842, 1, 2)).toEqual({
      width: 1,
      height: 1,
      renderScale: 1,
    });
    expect(computeSafeCanvasRenderSize(-100, 200, 1, 2)).toEqual({
      width: 1,
      height: 1,
      renderScale: 1,
    });
    expect(computeSafeCanvasRenderSize(Number.NaN, 500, 1, 2)).toEqual({
      width: 1,
      height: 1,
      renderScale: 1,
    });

    const tiny = computeSafeCanvasRenderSize(0.2, 0.2, 0.5, 1);
    expect(tiny.width).toBeGreaterThanOrEqual(1);
    expect(tiny.height).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(tiny.renderScale)).toBe(true);
  });

  it('does not over-scale extreme >384k px pages past MAX_CANVAS_EDGE', () => {
    const huge = computeSafeCanvasRenderSize(500_000, 1000, 1, 1);
    expect(huge.width).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(huge.height).toBeLessThanOrEqual(MAX_CANVAS_EDGE);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    // renderScale must match the clamped edge (~0.00768), NOT an artificial 0.01 floor
    expect(huge.renderScale * 500_000).toBeLessThanOrEqual(MAX_CANVAS_EDGE + 1e-3);
  });
});

describe('joinPdfPageTextItems', () => {
  it('keeps CJK text continuous across split runs and line breaks without inserting spaces', () => {
    const cjkRuns: PdfTextRun[] = [
      { str: '深度', left: 0.1, top: 0.1, width: 0.08, height: 0.02 },
      { str: '学习', left: 0.2, top: 0.1, width: 0.08, height: 0.02 },
      { str: '原理', left: 0.1, top: 0.15, width: 0.08, height: 0.02 },
    ];
    const joined = joinPdfPageTextItems(cjkRuns);
    expect(joined.text).toBe('深度学习原理');
    expect(joined.charToItem).toHaveLength(6);
    expect(joined.charToItem.every((m) => m.itemIdx >= 0)).toBe(true);
  });

  it('inserts a virtual space between horizontally separated ASCII word runs but not within touching sub-word runs', () => {
    const runs: PdfTextRun[] = [
      // Touching sub-word runs ("doc" + "ument") -> no space
      { str: 'doc', left: 0.1, top: 0.1, width: 0.06, height: 0.02 },
      { str: 'ument', left: 0.16, top: 0.1, width: 0.09, height: 0.02 },
      // Horizontally separated word ("engine") -> virtual space inserted
      { str: 'engine', left: 0.27, top: 0.1, width: 0.1, height: 0.02 },
      // Wrapped onto next line ("v2") -> virtual space inserted
      { str: 'v2', left: 0.1, top: 0.16, width: 0.04, height: 0.02 },
    ];

    const joined = joinPdfPageTextItems(runs);
    expect(joined.text).toBe('document engine v2');
    expect(joined.charToItem).toHaveLength(joined.text.length);

    // Virtual spaces are marked with itemIdx = -1 so highlight rect computation ignores them
    expect(joined.charToItem[8]).toEqual({ itemIdx: -1, offsetInItem: -1 });
    expect(joined.charToItem[15]).toEqual({ itemIdx: -1, offsetInItem: -1 });
    // Real characters map cleanly back to their source run & offset
    expect(joined.charToItem[0]).toEqual({ itemIdx: 0, offsetInItem: 0 });
    expect(joined.charToItem[3]).toEqual({ itemIdx: 1, offsetInItem: 0 });
    expect(joined.charToItem[9]).toEqual({ itemIdx: 2, offsetInItem: 0 });
    expect(joined.charToItem[16]).toEqual({ itemIdx: 3, offsetInItem: 0 });
  });

  it('does not insert a space between CJK and ASCII runs or after trailing punctuation/hyphen', () => {
    const runs: PdfTextRun[] = [
      { str: '第1章', left: 0.1, top: 0.1, width: 0.08, height: 0.02 },
      { str: 'PDF', left: 0.2, top: 0.1, width: 0.06, height: 0.02 },
      { str: 'multi-', left: 0.3, top: 0.1, width: 0.09, height: 0.02 },
      { str: 'page', left: 0.1, top: 0.15, width: 0.07, height: 0.02 },
    ];
    const joined = joinPdfPageTextItems(runs);
    // '章' -> 'P' (CJK to ASCII): no space; 'F' -> 'm' (ASCII to ASCII with gap): space; '-' -> 'p': no space
    expect(joined.text).toBe('第1章PDF multi-page');
  });

  it('keeps lowerCharToItem strictly 1:1 aligned with lowerText when toLowerCase() expands code units (e.g. İ)', () => {
    const runs: PdfTextRun[] = [
      { str: 'İzmir', left: 0.1, top: 0.1, width: 0.1, height: 0.02 },
      { str: 'Report', left: 0.22, top: 0.1, width: 0.12, height: 0.02 },
    ];
    const joined = joinPdfPageTextItems(runs);
    // 'İ' (\u0130) lowers to 'i\u0307' (2 UTF-16 code units), so lowerText is longer than text
    expect(joined.lowerText.length).toBe(joined.text.length + 1);
    expect(joined.lowerCharToItem).toHaveLength(joined.lowerText.length);

    // Both code units of lowered 'İ' map back to item 0, offset 0
    expect(joined.lowerCharToItem[0]).toEqual({ itemIdx: 0, offsetInItem: 0 });
    expect(joined.lowerCharToItem[1]).toEqual({ itemIdx: 0, offsetInItem: 0 });

    // Searching for 'report' after 'İ' still maps directly to item 1 offsets 0..5 with zero shift
    const hit = joined.lowerText.indexOf('report');
    expect(hit).toBeGreaterThan(0);
    expect(joined.lowerCharToItem[hit]).toEqual({ itemIdx: 1, offsetInItem: 0 });
    expect(joined.lowerCharToItem[hit + 5]).toEqual({ itemIdx: 1, offsetInItem: 5 });
  });
});

describe('sanitizePdfExternalUrl', () => {
  it('allows valid http: and https: URLs', () => {
    expect(sanitizePdfExternalUrl('https://example.com/paper.pdf?p=1#sec2')).toBe(
      'https://example.com/paper.pdf?p=1#sec2'
    );
    expect(sanitizePdfExternalUrl('  http://arxiv.org/abs/2401.00001  ')).toBe(
      'http://arxiv.org/abs/2401.00001'
    );
  });

  it('rejects javascript:, file:, data:, vbscript:, mailto:, and malformed inputs', () => {
    expect(sanitizePdfExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizePdfExternalUrl('JAVASCRIPT:void(0)')).toBeNull();
    expect(sanitizePdfExternalUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizePdfExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizePdfExternalUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizePdfExternalUrl('mailto:user@example.com')).toBeNull();
    expect(sanitizePdfExternalUrl('/relative/path')).toBeNull();
    expect(sanitizePdfExternalUrl('')).toBeNull();
    expect(sanitizePdfExternalUrl(null)).toBeNull();
    expect(sanitizePdfExternalUrl(undefined)).toBeNull();
  });
});
