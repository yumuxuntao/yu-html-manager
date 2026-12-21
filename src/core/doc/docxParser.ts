import { wrapDocumentBodyHtml } from './format';

export interface ParsedOfficeDocument {
  html: string;
  title?: string;
  excerpt: string;
  searchText: string;
}

interface MammothBrowserApi {
  convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages?: unknown[] }>;
}

let mammothPromise: Promise<MammothBrowserApi> | null = null;

async function loadMammoth(): Promise<MammothBrowserApi> {
  if (!mammothPromise) {
    mammothPromise = import('mammoth/mammoth.browser.min.js')
      .then((mod) => {
        const candidate = (mod as unknown as { default?: MammothBrowserApi }).default ?? (mod as unknown as MammothBrowserApi);
        if (candidate && typeof candidate.convertToHtml === 'function') {
          return candidate;
        }
        const winMammoth = (globalThis as unknown as { mammoth?: MammothBrowserApi }).mammoth;
        if (winMammoth && typeof winMammoth.convertToHtml === 'function') {
          return winMammoth;
        }
        throw new Error('DOCX 解析引擎加载失败');
      })
      .catch((err) => {
        mammothPromise = null;
        throw err;
      });
  }
  return mammothPromise;
}

function stripTagsToText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstHeading(html: string): string | undefined {
  const m = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  if (!m?.[1]) return undefined;
  const text = stripTagsToText(m[1]).slice(0, 120);
  return text || undefined;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Converts a DOCX binary buffer offline into clean mobile-friendly HTML + search text.
 */
export async function parseDocxBytes(
  bytes: Uint8Array,
  titleFallback?: string
): Promise<ParsedOfficeDocument> {
  const mammoth = await loadMammoth();
  const result = await mammoth.convertToHtml({ arrayBuffer: toExactArrayBuffer(bytes) });
  const bodyHtml = (result?.value ?? '').trim();
  const plainText = stripTagsToText(bodyHtml);
  const heading = extractFirstHeading(bodyHtml);
  const resolvedTitle = titleFallback?.trim() || heading || '未命名 Word 文档';
  const html = wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOCX');

  return {
    html,
    title: heading,
    excerpt: plainText.slice(0, 220),
    searchText: plainText.slice(0, 100_000),
  };
}
