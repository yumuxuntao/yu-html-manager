import { bytesToBase64 } from '../format';

export const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

export const MAX_EXCERPT_CHARS = 220;
export const MAX_SEARCH_CHARS = 100_000;
export const MAX_FALLBACK_SCAN_BYTES = 8 * 1024 * 1024;
export const MAX_SINGLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_IMAGES_BYTES = 20 * 1024 * 1024;
export const MAX_EMBEDDED_IMAGES = 64;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;
  // Strip ASCII control characters and whitespace tricks before protocol check
  const normalized = trimmed.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (/^(?:https?:\/\/|mailto:)/i.test(normalized)) {
    return normalized;
  }
  return null;
}

export function sanitizeCssColor(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(trimmed) || /^[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

export function isOle2Magic(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

export function isRtfMagic(bytes: Uint8Array): boolean {
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  while (offset < bytes.length && offset < 64 && bytes[offset] <= 0x20) {
    offset++;
  }
  const sig = '{\\rtf';
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

export function normalizeEncodingLabel(raw: string): string {
  const lower = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (
    lower === 'gb2312' ||
    lower === 'gb_2312' ||
    lower === 'gb_2312-80' ||
    lower === 'gbk' ||
    lower === 'cp936' ||
    lower === 'x-gbk' ||
    lower === 'ms936'
  ) {
    return 'gb18030';
  }
  if (lower === 'utf8' || lower === 'utf-8') return 'utf-8';
  if (lower === 'latin1' || lower === 'iso-8859-1' || lower === 'cp1252') return 'windows-1252';
  if (lower === 'big5' || lower === 'cp950' || lower === 'big5-hkscs') return 'big5';
  if (lower === 'sjis' || lower === 'shift-jis' || lower === 'shift_jis' || lower === 'cp932') {
    return 'shift_jis';
  }
  if (lower === 'euc-kr' || lower === 'euckr' || lower === 'cp949' || lower === 'ks_c_5601-1987') {
    return 'euc-kr';
  }
  return lower;
}

export function codePageToEncoding(cp: number): string {
  switch (cp) {
    case 936:
    case 54936:
      return 'gb18030';
    case 950:
      return 'big5';
    case 932:
      return 'shift_jis';
    case 949:
      return 'euc-kr';
    case 65001:
      return 'utf-8';
    case 1200:
      return 'utf-16le';
    case 1201:
      return 'utf-16be';
    case 1250:
      return 'windows-1250';
    case 1251:
      return 'windows-1251';
    case 1252:
      return 'windows-1252';
    case 1253:
      return 'windows-1253';
    case 1254:
      return 'windows-1254';
    case 1255:
      return 'windows-1255';
    case 1256:
      return 'windows-1256';
    case 1257:
      return 'windows-1257';
    case 1258:
      return 'windows-1258';
    default:
      return 'gb18030';
  }
}

export function lidToEncoding(lid: number): string | null {
  const primary = lid & 0x03ff;
  if (primary === 0x0004) {
    // Chinese: 0x0404 (TW), 0x0c04 (HK), 0x1404 (MO) -> Big5/GB18030; 0x0804 (CN), 0x1004 (SG) -> GB18030
    if (lid === 0x0404 || lid === 0x0c04 || lid === 0x1404) return 'big5';
    return 'gb18030';
  }
  if (primary === 0x0011) return 'shift_jis';
  if (primary === 0x0012) return 'euc-kr';
  if (primary === 0x0019) return 'windows-1251';
  return null;
}

const CP1252_80_9F: readonly number[] = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

function decodeWindows1252(bytes: Uint8Array): string {
  const len = bytes.length;
  const CHUNK = 8192;
  let out = '';
  for (let i = 0; i < len; i += CHUNK) {
    const end = Math.min(i + CHUNK, len);
    const codes = new Array<number>(end - i);
    for (let j = i; j < end; j++) {
      const b = bytes[j];
      codes[j - i] = b >= 0x80 && b <= 0x9f ? CP1252_80_9F[b - 0x80] : b;
    }
    out += String.fromCharCode.apply(null, codes);
  }
  return out;
}

export function safeDecode(bytes: Uint8Array, encoding: string): string {
  const norm = encoding.trim().toLowerCase();
  if (norm === 'windows-1252' || norm === 'cp1252' || norm === 'latin1' || norm === 'iso-8859-1') {
    return decodeWindows1252(bytes);
  }
  try {
    return new TextDecoder(encoding, { fatal: false }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      return decodeWindows1252(bytes);
    }
  }
}

export function decodeTextSmart(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    let asciiHead = '';
    const headLen = Math.min(bytes.length, 512);
    for (let i = 0; i < headLen; i++) {
      asciiHead += bytes[i] < 0x80 ? String.fromCharCode(bytes[i]) : ' ';
    }
    const encMatch = /encoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i.exec(asciiHead);
    if (encMatch?.[1]) {
      const label = normalizeEncodingLabel(encMatch[1]);
      try {
        return new TextDecoder(label, { fatal: false }).decode(bytes);
      } catch {
        // Fallback below
      }
    }
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    } catch {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  }
}

export function stripTagsToText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<xml\b[\s\S]*?<\/xml>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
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

export function extractHtmlTitle(html: string): string | undefined {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    const cleaned = stripTagsToText(titleMatch[1]).slice(0, 120);
    if (cleaned) return cleaned;
  }
  const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  if (headingMatch?.[1]) {
    const cleaned = stripTagsToText(headingMatch[1]).slice(0, 120);
    if (cleaned) return cleaned;
  }
  return undefined;
}

export function deriveTitleFromPlainText(plainText: string): string | undefined {
  const lines = plainText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const first = lines[0];
  if (!first || first.length < 2) return undefined;
  return first.slice(0, 120);
}

export function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // BMP: 'BM'
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

export function sanitizeImageMime(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.split(';')[0].trim().toLowerCase();
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return SAFE_IMAGE_MIMES.has(cleaned) ? cleaned : null;
}

export function imageBytesToDataUrl(bytes: Uint8Array, fallbackMime?: string): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SINGLE_IMAGE_BYTES) return null;
  const mime = sanitizeImageMime(detectImageMime(bytes)) ?? sanitizeImageMime(fallbackMime);
  if (!mime) return null;
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/**
 * Checks whether a byte buffer contains plausible GBK/GB18030 multibyte Chinese text
 * rather than CP1252 single-byte European punctuation/accents (e.g. don’t, can’t, “a” “b”).
 */
export function looksLikeGbkBytes(
  bytes: Uint8Array,
  preferEastAsian: boolean,
  allowSingleCjk = false
): boolean {
  let highBytes = 0;
  let validPairs = 0;
  let invalidHigh = 0;
  let gb2312HighPairs = 0;
  let cp1252PunctAsciiPairs = 0;

  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) {
      i++;
      continue;
    }
    highBytes++;
    if (b >= 0x81 && b <= 0xfe && i + 1 < bytes.length) {
      const b2 = bytes[i + 1];
      if ((b2 >= 0x40 && b2 <= 0x7e) || (b2 >= 0x80 && b2 <= 0xfe)) {
        validPairs++;
        if (b2 >= 0x80) {
          highBytes++;
          if (b >= 0xa1 && b <= 0xf7 && b2 >= 0xa1 && b2 <= 0xfe) {
            gb2312HighPairs++;
          }
        } else if (b >= 0x80 && b <= 0x9f) {
          // Classic CP1252 smart quote / apostrophe / dash followed by ASCII letter (e.g. 0x92 't' in don't)
          cp1252PunctAsciiPairs++;
        }
        i += 2;
        continue;
      }
    }
    invalidHigh++;
    i++;
  }

  if (highBytes === 0 || validPairs === 0) return false;
  // Reject CP1252 smart quotes / apostrophes colliding with GBK 0x81..0x9f + ASCII trail bytes
  if (cp1252PunctAsciiPairs > 0 && gb2312HighPairs < cp1252PunctAsciiPairs * 2) {
    return false;
  }
  // Without an explicit East Asian lid, require at least one standard GB2312 high-high pair (0xA1-0xF7 + 0xA1-0xFE)
  if (!preferEastAsian && gb2312HighPairs === 0) {
    return false;
  }

  const pairCoverage = (validPairs * 2) / (validPairs * 2 + invalidHigh);
  if (pairCoverage < (preferEastAsian ? 0.75 : 0.9)) return false;

  const decoded = safeDecode(bytes, 'gb18030');
  if (decoded.includes('\ufffd')) return false;

  let cjkCount = 0;
  for (let k = 0; k < decoded.length; k++) {
    const c = decoded.charCodeAt(k);
    if (
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0x3000 && c <= 0x303f) ||
      (c >= 0xff00 && c <= 0xffef)
    ) {
      cjkCount++;
    }
  }
  return preferEastAsian || allowSingleCjk ? cjkCount >= 1 : cjkCount >= 2;
}
