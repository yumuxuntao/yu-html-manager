import type * as PdfJsTypes from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfMetadataResult {
  pageCount: number;
  title?: string;
  excerpt: string;
  searchText: string;
  metadataText?: string;
}

type PdfJsModule = typeof PdfJsTypes;

let pdfJsPromise: Promise<PdfJsModule> | null = null;
let workerConfigured = false;

export async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
      .then((mod) => {
        if (!workerConfigured && typeof window !== 'undefined') {
          try {
            mod.GlobalWorkerOptions.workerSrc = new URL(
              'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
              import.meta.url
            ).href;
          } catch {
            // Graceful fallback in non-bundler environments
          }
          workerConfigured = true;
        }
        return mod;
      })
      .catch((err) => {
        pdfJsPromise = null;
        throw err;
      });
  }
  return pdfJsPromise;
}

export const MAX_PDF_DPR = 3;
export const MAX_CANVAS_EDGE = 3840;
export const MAX_CANVAS_PIXELS = 10_000_000;

export interface SafeCanvasRenderSize {
  width: number;
  height: number;
  renderScale: number;
}

export interface PdfTextRun {
  str: string;
  /** Normalized 0..1 bounding box in top-left page coordinates */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Baseline rotation angle in radians (0 for horizontal text) */
  angle?: number;
  /** Horizontal font scale factor relative to vertical font size */
  scaleX?: number;
}

export interface PdfJoinedTextMapping {
  /** Index in the source text items array, or -1 for an inserted virtual space */
  itemIdx: number;
  offsetInItem: number;
}

export interface PdfJoinedPageText {
  text: string;
  charToItem: PdfJoinedTextMapping[];
  /** Lowercased search text guaranteed 1:1 aligned with lowerCharToItem (handles chars like İ -> i\u0307) */
  lowerText: string;
  lowerCharToItem: PdfJoinedTextMapping[];
}

export interface PdfLoadParams {
  data: Uint8Array;
  cMapUrl: string;
  cMapPacked: boolean;
  standardFontDataUrl: string;
  enableXfa: boolean;
  useSystemFonts: boolean;
  isEvalSupported: boolean;
  password?: string;
}

function resolvePdfAssetUrl(relativePath: string): string {
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL(relativePath, document.baseURI).href;
    } catch {
      // Fall through to relative path
    }
  }
  return `./${relativePath}`;
}

/**
 * Computes GPU-safe canvas backing pixel dimensions and effective pdf.js render scale.
 * Allows up to 3x DPR at normal zoom while strictly clamping edge <= 3840px and area <= 10M px
 * so Android WebView never hits GPU texture limits or OOMs even at 400% zoom.
 */
export function computeSafeCanvasRenderSize(
  baseW: number,
  baseH: number,
  actualScale: number,
  dpr: number
): SafeCanvasRenderSize {
  if (!Number.isFinite(baseW) || !Number.isFinite(baseH) || baseW <= 0 || baseH <= 0) {
    return { width: 1, height: 1, renderScale: 1 };
  }

  const safeScale = Number.isFinite(actualScale) && actualScale > 0 ? actualScale : 1;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, MAX_PDF_DPR) : 1;
  const effectiveScale = safeScale * safeDpr;

  const rawW = baseW * effectiveScale;
  const rawH = baseH * effectiveScale;
  const maxDim = Math.max(rawW, rawH);
  const area = rawW * rawH;

  const edgeClamp = maxDim > 0 ? MAX_CANVAS_EDGE / maxDim : 1;
  const areaClamp = area > 0 ? Math.sqrt(MAX_CANVAS_PIXELS / area) : 1;
  const clampFactor = Math.min(1, edgeClamp, areaClamp);
  const rawRenderScale = effectiveScale * clampFactor;
  const renderScale = rawRenderScale > 0 && Number.isFinite(rawRenderScale) ? rawRenderScale : 1e-6;

  let width = Math.max(1, Math.min(MAX_CANVAS_EDGE, Math.floor(baseW * renderScale + 1e-6)));
  let height = Math.max(1, Math.min(MAX_CANVAS_EDGE, Math.floor(baseH * renderScale + 1e-6)));

  if (width * height > MAX_CANVAS_PIXELS) {
    const shrink = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
    width = Math.max(1, Math.floor(width * shrink));
    height = Math.max(1, Math.floor(height * shrink));
  }

  return { width, height, renderScale };
}

const ASCII_WORD_CHAR_RE = /[A-Za-z0-9_]/;
const HORIZONTAL_GAP_THRESHOLD = 0.0015;

/**
 * Joins extracted PDF text runs for cross-page search, inserting a virtual space between
 * adjacent runs ONLY when both boundary characters are ASCII word chars AND the runs are
 * separated horizontally (or wrapped onto a new line). Preserves continuous CJK text without
 * injecting spurious spaces.
 */
export function joinPdfPageTextItems(items: ReadonlyArray<PdfTextRun>): PdfJoinedPageText {
  let text = '';
  let lowerText = '';
  const charToItem: PdfJoinedTextMapping[] = [];
  const lowerCharToItem: PdfJoinedTextMapping[] = [];
  let prevNonEmpty: PdfTextRun | null = null;

  for (let idx = 0; idx < items.length; idx++) {
    const curr = items[idx];
    const s = curr.str;
    if (!s) continue;

    if (prevNonEmpty && prevNonEmpty.str.length > 0) {
      const prevLastChar = prevNonEmpty.str[prevNonEmpty.str.length - 1];
      const currFirstChar = s[0];
      if (ASCII_WORD_CHAR_RE.test(prevLastChar) && ASCII_WORD_CHAR_RE.test(currFirstChar)) {
        const lineHeight = Math.max(prevNonEmpty.height, curr.height, 0.005);
        const sameLine = Math.abs(curr.top - prevNonEmpty.top) <= lineHeight * 0.6;
        const horizontalGap = curr.left - (prevNonEmpty.left + prevNonEmpty.width);
        const separated = sameLine ? horizontalGap > HORIZONTAL_GAP_THRESHOLD : true;
        if (separated) {
          text += ' ';
          lowerText += ' ';
          charToItem.push({ itemIdx: -1, offsetInItem: -1 });
          lowerCharToItem.push({ itemIdx: -1, offsetInItem: -1 });
        }
      }
    }

    for (let c = 0; c < s.length; c++) {
      const mapping = { itemIdx: idx, offsetInItem: c };
      charToItem.push(mapping);
      const lowered = s[c].toLowerCase();
      lowerText += lowered;
      for (let u = 0; u < lowered.length; u++) {
        lowerCharToItem.push(mapping);
      }
    }
    text += s;
    prevNonEmpty = curr;
  }

  return { text, charToItem, lowerText, lowerCharToItem };
}

/**
 * Strictly validates an external PDF link URL, allowing only http: and https:.
 * Rejects javascript:, file:, data:, vbscript:, blob:, and malformed URLs.
 */
export function sanitizePdfExternalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function buildPdfLoadParams(bytes: Uint8Array, password?: string): PdfLoadParams {
  // Pass a detached copy so pdf.js worker transfer never neuters our cached Uint8Array.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const params: PdfLoadParams = {
    data: copy,
    cMapUrl: resolvePdfAssetUrl('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: resolvePdfAssetUrl('pdfjs/standard_fonts/'),
    enableXfa: false,
    useSystemFonts: true,
    isEvalSupported: false,
  };
  if (password !== undefined) {
    params.password = password;
  }
  return params;
}

/**
 * Fast bounded PDF metadata + text extraction on import (reads at most first 12 pages
 * so large multi-hundred-page PDFs still import in <150ms).
 */
export async function extractPdfMetadata(bytes: Uint8Array): Promise<PdfMetadataResult> {
  let loadingTask: ReturnType<PdfJsModule['getDocument']> | null = null;
  let doc: PdfJsTypes.PDFDocumentProxy | null = null;
  try {
    const pdfjs = await loadPdfJs();
    loadingTask = pdfjs.getDocument(buildPdfLoadParams(bytes));
    doc = await loadingTask.promise;
    const pageCount = doc.numPages || 0;
    let pdfTitle: string | undefined;
    let metadataText: string | undefined;
    try {
      const meta = await doc.getMetadata();
      const info = meta?.info as Record<string, unknown> | undefined;
      const rawTitle = info?.Title;
      if (typeof rawTitle === 'string') {
        const cleaned = rawTitle.replace(/\s+/g, ' ').trim();
        if (cleaned && cleaned.length >= 2 && !/^untitled$/i.test(cleaned)) {
          pdfTitle = cleaned.slice(0, 120);
        }
      }
      const metaFields = [info?.Author, info?.Creator, info?.Producer]
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (metaFields.length > 0) {
        metadataText = Array.from(new Set(metaFields)).join(' | ').slice(0, 1024);
      }
    } catch {
      // Ignore missing PDF metadata
    }

    const maxScanPages = Math.min(pageCount, 12);
    const chunks: string[] = [];
    let totalChars = 0;
    for (let p = 1; p <= maxScanPages && totalChars < 30_000; p++) {
      let page: Awaited<ReturnType<PdfJsTypes.PDFDocumentProxy['getPage']>> | null = null;
      try {
        page = await doc.getPage(p);
        const textContent = await page.getTextContent();
        const line = textContent.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (line) {
          chunks.push(line);
          totalChars += line.length;
        }
      } catch {
        // Continue scanning remaining pages
      } finally {
        if (page) {
          try {
            page.cleanup();
          } catch {
            // Ignore cleanup error
          }
        }
      }
    }

    const fullText = chunks.join('\n').trim();
    return {
      pageCount,
      title: pdfTitle,
      excerpt: fullText.replace(/\s+/g, ' ').slice(0, 220),
      searchText: fullText.slice(0, 60_000),
      metadataText,
    };
  } catch {
    return {
      pageCount: 0,
      excerpt: '',
      searchText: '',
    };
  } finally {
    if (doc) {
      await doc.destroy().catch(() => {});
    } else if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}
