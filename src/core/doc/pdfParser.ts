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

export function buildPdfLoadParams(bytes: Uint8Array) {
  // Pass a detached copy so pdf.js worker transfer never neuters our cached Uint8Array.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    data: copy,
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    useSystemFonts: true,
    isEvalSupported: false,
  };
}

/**
 * Fast bounded PDF metadata + text extraction on import (reads at most first 12 pages
 * so large multi-hundred-page PDFs still import in <150ms).
 */
export async function extractPdfMetadata(bytes: Uint8Array): Promise<PdfMetadataResult> {
  try {
    const pdfjs = await loadPdfJs();
    const loadingTask = pdfjs.getDocument(buildPdfLoadParams(bytes));
    const doc = await loadingTask.promise;
    try {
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
        try {
          const page = await doc.getPage(p);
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
          page.cleanup();
        } catch {
          // Continue scanning remaining pages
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
    } finally {
      await doc.destroy().catch(() => {});
    }
  } catch {
    return {
      pageCount: 0,
      excerpt: '',
      searchText: '',
    };
  }
}
