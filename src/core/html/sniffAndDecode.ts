import type { SniffVerdict } from '../types';
import { extractMhtml, extractMhtmlFromBytes } from './mhtmlExtractor';

const MAX_SNIFF_BYTES = 50 * 1024 * 1024;
const SNIFF_SLICE = 8192;
const META_SLICE = 4096;

const textEncoder = new TextEncoder();

const HTML_EXT_RE = /\.(?:html|htm|xhtml|mhtml|mht|svg)(?:\.\d+)?$/i;
const MHTML_EXT_RE = /\.(?:mhtml|mht)(?:\.\d+)?$/i;
const HTML_DOC_RE = /<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>]/i;
const SVG_ROOT_RE = /^(?:\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype\s+svg[^>]*>))*\s*<svg\b/i;
const HTML_FRAGMENT_RE =
  /<(?:div|section|article|main|header|footer|nav|aside|table|thead|tbody|tr|td|form|button|input|select|textarea|svg|canvas|script|style|h[1-6]|p|ul|ol|li|pre|code|blockquote|figure|img|a|details|summary|iframe|template)\b[^>]*>/i;
const MHTML_HEADER_RE = /content-type\s*:[\s\S]{0,240}multipart\/related/i;
const MHTML_BOUNDARY_RE = /(?:^|[;\s])boundary\s*=/i;
const DATA_HTML_OR_SVG_URL_RE = /^data:(text\/html|image\/svg\+xml)((?:;[^,;]*)*),([\s\S]*)$/i;
const ESCAPED_HTML_HINT_RE =
  /&lt;!doctype\s+html\b|&lt;html\b[\s\S]*&lt;\/html&gt;|&lt;svg\b[\s\S]*&lt;\/svg&gt;|&lt;(?:div|section|article|table|script|style)\b[\s\S]*&lt;\/(?:div|section|article|table|script|style)&gt;/i;

export interface SniffAndDecodeInput {
  rawBytes?: Uint8Array;
  rawText?: string;
  fileName?: string;
  mimeType?: string;
}

export interface SniffAndDecodeResult {
  verdict: SniffVerdict;
  html: string;
  encoding: string;
  isMhtml: boolean;
  isFragment: boolean;
  isUnmodifiedUtf8?: boolean;
  byteLength: number;
  reason?: string;
}

function normalizeCharsetLabel(raw?: string): string | null {
  if (!raw) return null;
  const label = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!label) return null;
  if (
    label === 'gb2312' ||
    label === 'gb_2312' ||
    label === 'gb_2312-80' ||
    label === 'gbk' ||
    label === 'x-gbk' ||
    label === 'cp936'
  ) {
    return 'gb18030';
  }
  if (label === 'utf8' || label === 'utf-8') return 'utf-8';
  if (label === 'latin1' || label === 'iso-8859-1') return 'windows-1252';
  if (label === 'sjis' || label === 'shift-jis' || label === 'shift_jis' || label === 'csshiftjis' || label === 'x-sjis') {
    return 'shift_jis';
  }
  if (label === 'big5' || label === 'big5-hkscs' || label === 'csbig5') return 'big5';
  if (label === 'euc-kr' || label === 'euckr' || label === 'ks_c_5601-1987' || label === 'korean') return 'euc-kr';
  if (label === 'euc-jp' || lowerIsEucJp(label)) return 'euc-jp';
  return label;
}

function lowerIsEucJp(label: string): boolean {
  return label === 'eucjp' || label === 'cseucpkdfmtjapanese';
}

function detectBomEncoding(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return 'utf-8';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return 'utf-16le';
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return 'utf-16be';
  }
  return null;
}

/** Heuristic no-BOM UTF-16LE / UTF-16BE detection (supports leading whitespace + XML/SVG prefixes and NUL asymmetry). */
function detectUtf16Heuristic(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes.length >= 4) {
    let lePos = 0;
    while (
      lePos + 4 <= bytes.length &&
      bytes[lePos + 1] === 0x00 &&
      (bytes[lePos] === 0x20 || bytes[lePos] === 0x09 || bytes[lePos] === 0x0a || bytes[lePos] === 0x0d)
    ) {
      lePos += 2;
    }
    if (
      lePos + 4 <= bytes.length &&
      bytes[lePos] === 0x3c &&
      bytes[lePos + 1] === 0x00 &&
      bytes[lePos + 3] === 0x00 &&
      bytes[lePos + 2] >= 0x20 &&
      bytes[lePos + 2] < 0x80
    ) {
      return 'utf-16le';
    }

    let bePos = 0;
    while (
      bePos + 4 <= bytes.length &&
      bytes[bePos] === 0x00 &&
      (bytes[bePos + 1] === 0x20 || bytes[bePos + 1] === 0x09 || bytes[bePos + 1] === 0x0a || bytes[bePos + 1] === 0x0d)
    ) {
      bePos += 2;
    }
    if (
      bePos + 4 <= bytes.length &&
      bytes[bePos] === 0x00 &&
      bytes[bePos + 1] === 0x3c &&
      bytes[bePos + 2] === 0x00 &&
      bytes[bePos + 3] >= 0x20 &&
      bytes[bePos + 3] < 0x80
    ) {
      return 'utf-16be';
    }
  }
  if (bytes.length < 16) return null;
  const sampleLen = Math.min(bytes.length, 512) & ~1;
  const half = sampleLen / 2;
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i += 2) {
    if (bytes[i] === 0x00) evenNuls++;
    if (bytes[i + 1] === 0x00) oddNuls++;
  }
  if (oddNuls / half > 0.35 && evenNuls / half < 0.05) return 'utf-16le';
  if (evenNuls / half > 0.35 && oddNuls / half < 0.05) return 'utf-16be';
  return null;
}

function hasBinaryMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  if (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) return true; // %PDF
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) return true; // PNG
  if (b0 === 0x50 && b1 === 0x4b && b2 === 0x03 && b3 === 0x04) return true; // ZIP/APK/DOCX
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return true; // JPEG
  if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) return true; // GIF
  if (b0 === 0x1f && b1 === 0x8b) return true; // GZIP
  if (b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46) return true; // ELF
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) return true; // RIFF
  return false;
}

function hasExcessiveNulBytes(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, SNIFF_SLICE);
  if (limit === 0) return false;
  let nulCount = 0;
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x00) nulCount++;
  }
  return nulCount > Math.max(2, limit * 0.02);
}

function asciiHeaderProbe(bytes: Uint8Array, maxLen: number): string {
  const limit = Math.min(bytes.length, maxLen);
  const chars = new Array<string>(limit);
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    chars[i] = b < 0x80 ? String.fromCharCode(b) : ' ';
  }
  return chars.join('');
}

function looksLikeMhtmlHeaderBytes(bytes: Uint8Array): boolean {
  const ascii = asciiHeaderProbe(bytes, META_SLICE);
  return MHTML_HEADER_RE.test(ascii) && MHTML_BOUNDARY_RE.test(ascii);
}

function sniffMetaCharset(bytes: Uint8Array): string | null {
  const ascii = asciiHeaderProbe(bytes, META_SLICE);
  const xmlDecl = /^\s*<\?xml[^>]+encoding\s*=\s*["']([^"']+)["']/i.exec(ascii);
  if (xmlDecl?.[1]) return normalizeCharsetLabel(xmlDecl[1]);

  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i.exec(ascii);
  if (direct?.[1]) return normalizeCharsetLabel(direct[1]);

  const httpEquiv =
    /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-zA-Z0-9._-]+)/i.exec(
      ascii
    );
  if (httpEquiv?.[1]) return normalizeCharsetLabel(httpEquiv[1]);
  return null;
}

/**
 * Strict encoding detection order mandated by Neon review P0 #3:
 * BOM -> UTF-16 heuristic (no BOM) -> strict UTF-8 (fatal: true) -> XML/<meta charset> -> gb18030 fallback.
 */
function decodeBytes(bytes: Uint8Array): { text: string; encoding: string } {
  const bom = detectBomEncoding(bytes);
  if (bom) {
    return { text: new TextDecoder(bom).decode(bytes), encoding: bom };
  }

  const utf16Hint = detectUtf16Heuristic(bytes);
  if (utf16Hint) {
    return { text: new TextDecoder(utf16Hint, { fatal: false }).decode(bytes), encoding: utf16Hint };
  }

  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8Text, encoding: 'utf-8' };
  } catch {
    // Non-UTF-8 multibyte stream; proceed to <meta charset> and GB18030 fallback.
  }

  const metaCharset = sniffMetaCharset(bytes);
  if (metaCharset && metaCharset !== 'utf-8') {
    try {
      return {
        text: new TextDecoder(metaCharset, { fatal: false }).decode(bytes),
        encoding: metaCharset,
      };
    } catch {
      // Unsupported meta label; continue to gb18030 fallback.
    }
  }

  try {
    return {
      text: new TextDecoder('gb18030', { fatal: false }).decode(bytes),
      encoding: 'gb18030',
    };
  } catch {
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
      encoding: 'utf-8',
    };
  }
}

function decodeDataHtmlOrSvgUrl(
  raw: string
): { html: string; encoding: string; isSvg: boolean } | null {
  const match = DATA_HTML_OR_SVG_URL_RE.exec(raw);
  if (!match) return null;
  const mediaType = (match[1] ?? '').toLowerCase();
  const isSvg = mediaType === 'image/svg+xml';
  const meta = match[2] ?? '';
  const body = match[3] ?? '';
  const isBase64 = /;\s*base64\b/i.test(meta);

  if (isBase64) {
    try {
      const bin = atob(body.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const decoded = decodeBytes(bytes);
      return { html: decoded.text, encoding: decoded.encoding, isSvg };
    } catch {
      return null;
    }
  }

  try {
    return { html: decodeURIComponent(body), encoding: 'utf-8', isSvg };
  } catch {
    return { html: body, encoding: 'utf-8', isSvg };
  }
}

function unescapeHtmlEntities(text: string): string {
  return text
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

function extractFencedHtmlBlock(text: string): string | null {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let fenceLang = '';
  let buf: string[] = [];
  let best: string | null = null;

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!inFence) {
      const openMatch = /^```([a-zA-Z0-9_+-]*)[ \t]*$/.exec(trimmedLine);
      if (openMatch) {
        inFence = true;
        fenceLang = openMatch[1].toLowerCase();
        buf = [];
      }
      continue;
    }

    if (trimmedLine === '```') {
      const isHtmlLang =
        fenceLang === 'html' || fenceLang === 'htm' || fenceLang === 'xhtml' || fenceLang === 'svg';
      const isUntagged = fenceLang === '';
      if (isHtmlLang || isUntagged) {
        const candidate = buf.join('\n').trim();
        const looksLikeHtml =
          candidate.length > 0 &&
          (HTML_DOC_RE.test(candidate) ||
            SVG_ROOT_RE.test(candidate) ||
            (isHtmlLang
              ? HTML_FRAGMENT_RE.test(candidate)
              : candidate.startsWith('<') && HTML_FRAGMENT_RE.test(candidate)));
        if (looksLikeHtml && candidate.length > (best?.length ?? 0)) {
          best = candidate;
        }
      }
      inFence = false;
      fenceLang = '';
      buf = [];
      continue;
    }

    buf.push(line);
  }
  return best;
}

export function sniffAndDecodeHtml(input: SniffAndDecodeInput): SniffAndDecodeResult {
  const fileName = input.fileName?.trim() ?? '';
  const mime = input.mimeType?.trim().toLowerCase() ?? '';
  const hasHtmlExt = HTML_EXT_RE.test(fileName);
  const hasMhtmlExt = MHTML_EXT_RE.test(fileName);

  let byteLength = 0;
  let text = '';
  let encoding = 'utf-8';
  let rawUtf8NoBom = false;

  if (input.rawBytes) {
    byteLength = input.rawBytes.byteLength;
    if (byteLength === 0) {
      return { verdict: 'non-html', html: '', encoding: 'utf-8', isMhtml: false, isFragment: false, byteLength, reason: '文件内容为空' };
    }
    if (byteLength > MAX_SNIFF_BYTES) {
      return { verdict: 'too-large', html: '', encoding: 'utf-8', isMhtml: false, isFragment: false, byteLength, reason: '文件超过 50 MB 安全限制' };
    }
    if (hasBinaryMagic(input.rawBytes)) {
      return { verdict: 'non-html', html: '', encoding: 'binary', isMhtml: false, isFragment: false, byteLength, reason: '检测到二进制文件，已跳过入库' };
    }

    const bom = detectBomEncoding(input.rawBytes);
    const utf16Hint = bom ? null : detectUtf16Heuristic(input.rawBytes);
    const isUtf16 = bom === 'utf-16le' || bom === 'utf-16be' || utf16Hint !== null;

    // Route byte-level MHTML archives BEFORE decodeBytes so binary/8bit and GBK parts stay lossless
    // and binary image parts inside the first 8 KB do not trigger false NUL rejection.
    if (
      !isUtf16 &&
      (hasMhtmlExt ||
        mime === 'multipart/related' ||
        mime === 'message/rfc822' ||
        looksLikeMhtmlHeaderBytes(input.rawBytes))
    ) {
      const extracted = extractMhtmlFromBytes(input.rawBytes);
      if (extracted.wasMhtml) {
        return {
          verdict: 'ok',
          html: extracted.html,
          encoding: extracted.encoding,
          isMhtml: true,
          isFragment: !HTML_DOC_RE.test(extracted.html.slice(0, 4096)),
          byteLength,
        };
      }
    }

    if (!isUtf16 && hasExcessiveNulBytes(input.rawBytes)) {
      return { verdict: 'non-html', html: '', encoding: 'binary', isMhtml: false, isFragment: false, byteLength, reason: '检测到二进制文件，已跳过入库' };
    }
    const decoded = decodeBytes(input.rawBytes);
    text = decoded.text;
    encoding = decoded.encoding;
    rawUtf8NoBom = !bom && decoded.encoding === 'utf-8';
  } else if (typeof input.rawText === 'string') {
    text = input.rawText;
    byteLength = textEncoder.encode(text).byteLength;
    if (byteLength === 0 || !text.trim()) {
      return { verdict: 'non-html', html: '', encoding: 'utf-8', isMhtml: false, isFragment: false, byteLength, reason: '文本内容为空' };
    }
    if (byteLength > MAX_SNIFF_BYTES) {
      return { verdict: 'too-large', html: '', encoding: 'utf-8', isMhtml: false, isFragment: false, byteLength, reason: '文本超过 50 MB 安全限制' };
    }
  } else {
    return { verdict: 'non-html', html: '', encoding: 'utf-8', isMhtml: false, isFragment: false, byteLength: 0, reason: '未提供有效内容' };
  }

  const trimmed = text.trim();

  // Support data:text/html and data:image/svg+xml (base64 or URL-encoded)
  if (/^data:(?:text\/html|image\/svg\+xml)/i.test(trimmed)) {
    const decodedDataUrl = decodeDataHtmlOrSvgUrl(trimmed);
    if (decodedDataUrl && decodedDataUrl.html.trim()) {
      const inner = decodedDataUrl.html;
      return {
        verdict: 'ok',
        html: inner,
        encoding: decodedDataUrl.encoding,
        isMhtml: false,
        isFragment: decodedDataUrl.isSvg ? true : !HTML_DOC_RE.test(inner.slice(0, 4096)),
        byteLength,
      };
    }
  }

  const isLikelyMhtml =
    hasMhtmlExt ||
    mime === 'multipart/related' ||
    mime === 'message/rfc822' ||
    (MHTML_HEADER_RE.test(trimmed.slice(0, 4096)) && MHTML_BOUNDARY_RE.test(trimmed.slice(0, 4096)));

  if (isLikelyMhtml) {
    const extracted = extractMhtml(text);
    if (extracted.wasMhtml) {
      return {
        verdict: 'ok',
        html: extracted.html,
        encoding,
        isMhtml: true,
        isFragment: !HTML_DOC_RE.test(extracted.html.slice(0, 4096)),
        byteLength,
      };
    }
  }

  // Prefer Markdown fenced HTML extraction (tagged or untagged) when text doesn't start as raw HTML (Neon P0 #4).
  if (!trimmed.startsWith('<') && trimmed.includes('```')) {
    const fenced = extractFencedHtmlBlock(trimmed);
    if (fenced) {
      return {
        verdict: 'ok',
        html: fenced,
        encoding,
        isMhtml: false,
        isFragment: !HTML_DOC_RE.test(fenced.slice(0, 4096)),
        byteLength,
      };
    }
  }

  const headSample = trimmed.slice(0, SNIFF_SLICE);
  if (HTML_DOC_RE.test(headSample)) {
    return {
      verdict: 'ok',
      html: text,
      encoding,
      isMhtml: false,
      isFragment: false,
      isUnmodifiedUtf8: rawUtf8NoBom,
      byteLength,
    };
  }

  // Standalone SVG document (will be wrapped into a centered responsive page during normalization).
  if (SVG_ROOT_RE.test(headSample)) {
    return {
      verdict: 'ok',
      html: text,
      encoding,
      isMhtml: false,
      isFragment: true,
      isUnmodifiedUtf8: rawUtf8NoBom,
      byteLength,
    };
  }

  // Fallback fenced extraction when leading prose happens to start with '<'
  if (trimmed.includes('```')) {
    const fenced = extractFencedHtmlBlock(trimmed);
    if (fenced) {
      return {
        verdict: 'ok',
        html: fenced,
        encoding,
        isMhtml: false,
        isFragment: !HTML_DOC_RE.test(fenced.slice(0, 4096)),
        byteLength,
      };
    }
  }

  if (HTML_FRAGMENT_RE.test(trimmed)) {
    return {
      verdict: 'ok',
      html: text,
      encoding,
      isMhtml: false,
      isFragment: true,
      isUnmodifiedUtf8: rawUtf8NoBom,
      byteLength,
    };
  }

  // Support HTML-entity-escaped markup copied from chats or web pages (&lt;!doctype html&gt;, etc.)
  if (ESCAPED_HTML_HINT_RE.test(trimmed.slice(0, 65_536))) {
    const unescaped = unescapeHtmlEntities(text);
    const unHead = unescaped.trim().slice(0, SNIFF_SLICE);
    if (HTML_DOC_RE.test(unHead) || SVG_ROOT_RE.test(unHead) || HTML_FRAGMENT_RE.test(unescaped)) {
      return {
        verdict: 'ok',
        html: unescaped,
        encoding,
        isMhtml: false,
        isFragment: !HTML_DOC_RE.test(unHead),
        byteLength,
      };
    }
  }

  if (hasHtmlExt || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return {
      verdict: 'ok',
      html: text,
      encoding,
      isMhtml: false,
      isFragment: true,
      isUnmodifiedUtf8: rawUtf8NoBom,
      byteLength,
    };
  }

  return {
    verdict: 'non-html',
    html: '',
    encoding,
    isMhtml: false,
    isFragment: false,
    byteLength,
    reason: '未识别到 HTML 文档、片段或 MHTML 内容',
  };
}
