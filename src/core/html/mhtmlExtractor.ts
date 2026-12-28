const MAX_SINGLE_RESOURCE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_INLINED_BYTES = 25 * 1024 * 1024;
const MAX_MHTML_PARTS = 512;
const MAX_CSS_IMPORT_DEPTH = 4;
const MAX_IFRAME_DEPTH = 4;
const HEADER_SNIFF_BYTES = 4096;

const SAFE_MIME_RE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;
const SKIP_REF_RE = /^(?:#|(?:data|blob|javascript|mailto|tel|about):)/i;
const MHTML_PREFIX_RE = /^mhtml:[^!]*!(.+)$/i;

const CSS_REF_RE =
  /\/\*[^*]*(?:\*+(?!\/)[^*]*)*\*\/|(@import\s+url\(\s*)(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^()\s\r\n]+))(\s*\))|(@import\s+)(?:"([^"\r\n]*)"|'([^'\r\n]*)')|(url\(\s*)(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^()\r\n]+?))(\s*\))|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/gi;

const TARGET_HTML_ATTRS = new Set(['src', 'href', 'xlink:href', 'poster', 'data', 'srcset', 'style']);

const CLOSE_SCRIPT_RE = /<\/script(?:\s[^>]*)?>/gi;
const CLOSE_STYLE_RE = /<\/style(?:\s[^>]*)?>/gi;

const textEncoder = new TextEncoder();

interface MimePart {
  headers: Map<string, string>;
  bodyText?: string;
  bodyBytes?: Uint8Array;
}

interface DecodedResource {
  id: number;
  part: MimePart;
  bytes: Uint8Array;
  mime: string;
  charset?: string;
  contentLocation?: string;
  contentId?: string;
}

interface ResourceIndex<T> {
  exact: Map<string, T>;
  alias: Map<string, T>;
}

function createResourceIndex<T>(): ResourceIndex<T> {
  return { exact: new Map<string, T>(), alias: new Map<string, T>() };
}

function normalizeCharset(raw?: string): string | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!lower) return null;
  if (
    lower === 'gb2312' ||
    lower === 'gb_2312' ||
    lower === 'gb_2312-80' ||
    lower === 'gbk' ||
    lower === 'x-gbk' ||
    lower === 'cp936'
  ) {
    return 'gb18030';
  }
  if (lower === 'utf8' || lower === 'utf-8') return 'utf-8';
  if (lower === 'latin1' || lower === 'iso-8859-1') return 'windows-1252';
  if (lower === 'sjis' || lower === 'shift-jis' || lower === 'shift_jis' || lower === 'csshiftjis' || lower === 'x-sjis') {
    return 'shift_jis';
  }
  if (lower === 'big5' || lower === 'big5-hkscs' || lower === 'csbig5') return 'big5';
  if (lower === 'euc-kr' || lower === 'euckr' || lower === 'ks_c_5601-1987' || lower === 'korean') return 'euc-kr';
  if (lower === 'euc-jp' || lower === 'eucjp' || lower === 'cseucpkdfmtjapanese') return 'euc-jp';
  return lower;
}

function detectBomEncoding(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  return null;
}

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

function asciiPreview(bytes: Uint8Array, limit: number): string {
  const end = Math.min(bytes.length, limit);
  const chars = new Array<string>(end);
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    chars[i] = b < 0x80 ? String.fromCharCode(b) : ' ';
  }
  return chars.join('');
}

function sniffDeclaredPartCharset(bytes: Uint8Array, isCss: boolean): string | null {
  const preview = asciiPreview(bytes, HEADER_SNIFF_BYTES);
  if (isCss) {
    const cssMatch = /^\s*@charset\s+["']([^"']+)["']/i.exec(preview);
    return cssMatch?.[1] ? normalizeCharset(cssMatch[1]) : null;
  }
  const xmlMatch = /^\s*<\?xml[^>]+encoding\s*=\s*["']([^"']+)["']/i.exec(preview);
  if (xmlMatch?.[1]) return normalizeCharset(xmlMatch[1]);
  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9._-]+)/i.exec(preview);
  if (direct?.[1]) return normalizeCharset(direct[1]);
  const httpEquiv =
    /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-zA-Z0-9._-]+)/i.exec(
      preview
    );
  if (httpEquiv?.[1]) return normalizeCharset(httpEquiv[1]);
  return null;
}

function decodePartBytesWithEncoding(
  bytes: Uint8Array,
  declaredCharset?: string,
  isCss = false
): { text: string; encoding: string } {
  const bom = detectBomEncoding(bytes);
  if (bom) {
    return { text: new TextDecoder(bom).decode(bytes), encoding: bom };
  }
  const utf16Hint = detectUtf16Heuristic(bytes);
  if (utf16Hint) {
    return { text: new TextDecoder(utf16Hint, { fatal: false }).decode(bytes), encoding: utf16Hint };
  }

  let hasHighByte = false;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) {
      hasHighByte = true;
      break;
    }
  }

  if (hasHighByte) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
    } catch {
      // Non-UTF-8 multibyte stream; fall through to declared / sniffed charset.
    }
  } else {
    return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8' };
  }

  const normalizedDeclared = normalizeCharset(declaredCharset);
  if (normalizedDeclared && normalizedDeclared !== 'utf-8') {
    try {
      return {
        text: new TextDecoder(normalizedDeclared, { fatal: false }).decode(bytes),
        encoding: normalizedDeclared,
      };
    } catch {
      // Unsupported charset label; fall through.
    }
  }

  const sniffed = sniffDeclaredPartCharset(bytes, isCss);
  if (sniffed && sniffed !== 'utf-8' && sniffed !== normalizedDeclared) {
    try {
      return {
        text: new TextDecoder(sniffed, { fatal: false }).decode(bytes),
        encoding: sniffed,
      };
    } catch {
      // Unsupported charset label; fall through.
    }
  }

  try {
    return { text: new TextDecoder('gb18030', { fatal: false }).decode(bytes), encoding: 'gb18030' };
  } catch {
    return { text: new TextDecoder('utf-8', { fatal: false }).decode(bytes), encoding: 'utf-8' };
  }
}

function parseHeaders(headerBlock: string): Map<string, string> {
  const map = new Map<string, string>();
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    map.set(key, val);
  }
  return map;
}

function extractHeaderParam(headerValue: string, paramName: string): string | undefined {
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i');
  const m = re.exec(headerValue);
  return (m?.[1] ?? m?.[2])?.trim();
}

function normalizeContentId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^<|>$/g, '').trim();
  return cleaned || undefined;
}

function isSafeMime(mime: string): boolean {
  return SAFE_MIME_RE.test(mime);
}

function hexDigit(byte: number): number {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x37;
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x57;
  return -1;
}

/**
 * Byte-level quoted-printable decoder: preserves raw 8-bit bytes (GBK/Shift-JIS/Big5/UTF-8)
 * and decodes =XX escapes and soft line breaks in a single allocation.
 */
function quotedPrintableBytesToBytes(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length);
  let len = 0;
  for (let i = 0; i < body.length; i++) {
    const b = body[i];
    if (b === 0x3d) {
      if (i + 1 < body.length) {
        const b1 = body[i + 1];
        if (b1 === 0x0a) {
          i += 1;
          continue;
        }
        if (b1 === 0x0d && i + 2 < body.length && body[i + 2] === 0x0a) {
          i += 2;
          continue;
        }
        if (i + 2 < body.length) {
          const hi = hexDigit(b1);
          const lo = hexDigit(body[i + 2]);
          if (hi >= 0 && lo >= 0) {
            out[len++] = (hi << 4) | lo;
            i += 2;
            continue;
          }
        }
      }
    }
    out[len++] = b;
  }
  return out.subarray(0, len);
}

/**
 * String quoted-printable decoder (legacy extractMhtml entry): safely preserves already-decoded
 * non-ASCII UTF-8 characters via TextEncoder instead of truncating code units.
 */
function quotedPrintableStringToBytes(body: string): Uint8Array {
  const unfolded = body.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    const ch = unfolded.charCodeAt(i);
    if (ch === 0x3d && i + 2 < unfolded.length) {
      const hi = hexDigit(unfolded.charCodeAt(i + 1));
      const lo = hexDigit(unfolded.charCodeAt(i + 2));
      if (hi >= 0 && lo >= 0) {
        out.push((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    if (ch <= 0x7f) {
      out.push(ch);
    } else {
      const cp = unfolded.codePointAt(i);
      const str = cp !== undefined ? String.fromCodePoint(cp) : unfolded[i];
      if (cp !== undefined && cp > 0xffff) i++;
      const encoded = textEncoder.encode(str);
      for (let j = 0; j < encoded.length; j++) {
        out.push(encoded[j]);
      }
    }
  }
  return new Uint8Array(out);
}

function base64StringToBytes(body: string): Uint8Array | null {
  const clean = body.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function base64BytesToBytes(body: Uint8Array): Uint8Array | null {
  const chunks: string[] = [];
  const buf = new Array<number>(0x4000);
  let bufLen = 0;
  for (let i = 0; i < body.length; i++) {
    const b = body[i];
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0c || b === 0x0b) {
      continue;
    }
    if (b >= 0x80) return null;
    buf[bufLen++] = b;
    if (bufLen === 0x4000) {
      chunks.push(String.fromCharCode(...buf));
      bufLen = 0;
    }
  }
  if (bufLen > 0) {
    chunks.push(String.fromCharCode(...buf.slice(0, bufLen)));
  }
  const clean = chunks.join('');
  if (!clean) return new Uint8Array(0);
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function splitHeaderAndBodyString(raw: string): [string, string] {
  const crlf = raw.indexOf('\r\n\r\n');
  const lf = raw.indexOf('\n\n');
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return [raw.slice(0, crlf), raw.slice(crlf + 4)];
  }
  if (lf !== -1) {
    return [raw.slice(0, lf), raw.slice(lf + 2)];
  }
  return [raw, ''];
}

function splitHeaderAndBodyBytes(bytes: Uint8Array): [Uint8Array, Uint8Array] {
  for (let i = 0; i < bytes.length - 1; i++) {
    const b = bytes[i];
    if (b === 0x0a && bytes[i + 1] === 0x0a) {
      return [bytes.subarray(0, i), bytes.subarray(i + 2)];
    }
    if (
      b === 0x0d &&
      i + 3 < bytes.length &&
      bytes[i + 1] === 0x0a &&
      bytes[i + 2] === 0x0d &&
      bytes[i + 3] === 0x0a
    ) {
      return [bytes.subarray(0, i), bytes.subarray(i + 4)];
    }
  }
  return [bytes, new Uint8Array(0)];
}

function decodeHeaderBytes(headerBytes: Uint8Array): string {
  // Prefer strict UTF-8 so raw UTF-8 Content-Location / Content-ID headers stay lossless;
  // fall back to latin1 for legacy 8-bit header bytes.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(headerBytes);
  } catch {
    const chunkSize = 0x4000;
    let out = '';
    for (let i = 0; i < headerBytes.length; i += chunkSize) {
      out += String.fromCharCode(...headerBytes.subarray(i, i + chunkSize));
    }
    return out;
  }
}

function matchBoundaryLineBytes(
  data: Uint8Array,
  pos: number,
  delimiter: Uint8Array
): { isClosing: boolean; afterPos: number } | null {
  const dLen = delimiter.length;
  if (pos + dLen > data.length) return null;
  if (pos > 0 && data[pos - 1] !== 0x0a) return null;
  for (let j = 1; j < dLen; j++) {
    if (data[pos + j] !== delimiter[j]) return null;
  }
  let cursor = pos + dLen;
  if (cursor + 1 < data.length && data[cursor] === 0x2d && data[cursor + 1] === 0x2d) {
    return { isClosing: true, afterPos: cursor + 2 };
  }
  while (cursor < data.length && (data[cursor] === 0x20 || data[cursor] === 0x09)) {
    cursor++;
  }
  if (cursor === data.length) {
    return { isClosing: false, afterPos: cursor };
  }
  if (data[cursor] === 0x0a) {
    return { isClosing: false, afterPos: cursor + 1 };
  }
  if (data[cursor] === 0x0d && cursor + 1 < data.length && data[cursor + 1] === 0x0a) {
    return { isClosing: false, afterPos: cursor + 2 };
  }
  return null;
}

function parseMultipartPartsBytes(body: Uint8Array, boundary: string): MimePart[] {
  const delimiter = textEncoder.encode(`--${boundary}`);
  if (delimiter.length === 0) return [];
  const firstByte = delimiter[0];
  const parts: MimePart[] = [];

  let partStart = -1;
  let searchPos = 0;

  while (searchPos <= body.length - delimiter.length) {
    const idx = body.indexOf(firstByte, searchPos);
    if (idx === -1) break;
    const matched = matchBoundaryLineBytes(body, idx, delimiter);
    if (!matched) {
      searchPos = idx + 1;
      continue;
    }

    if (partStart !== -1) {
      let partEnd = idx;
      if (partEnd >= partStart + 2 && body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a) {
        partEnd -= 2;
      } else if (partEnd >= partStart + 1 && body[partEnd - 1] === 0x0a) {
        partEnd -= 1;
      }
      if (partEnd > partStart) {
        const chunk = body.subarray(partStart, partEnd);
        const [hBytes, bBytes] = splitHeaderAndBodyBytes(chunk);
        parts.push({ headers: parseHeaders(decodeHeaderBytes(hBytes)), bodyBytes: bBytes });
        if (parts.length >= MAX_MHTML_PARTS) break;
      }
    }

    if (matched.isClosing) break;
    partStart = matched.afterPos;
    searchPos = matched.afterPos;
  }

  return parts;
}

function matchBoundaryLineString(
  data: string,
  pos: number,
  delimiter: string
): { isClosing: boolean; afterPos: number } | null {
  if (pos > 0 && data.charCodeAt(pos - 1) !== 0x0a) return null;
  let cursor = pos + delimiter.length;
  if (cursor + 1 < data.length && data.charCodeAt(cursor) === 0x2d && data.charCodeAt(cursor + 1) === 0x2d) {
    return { isClosing: true, afterPos: cursor + 2 };
  }
  while (cursor < data.length && (data.charCodeAt(cursor) === 0x20 || data.charCodeAt(cursor) === 0x09)) {
    cursor++;
  }
  if (cursor === data.length) {
    return { isClosing: false, afterPos: cursor };
  }
  const ch = data.charCodeAt(cursor);
  if (ch === 0x0a) {
    return { isClosing: false, afterPos: cursor + 1 };
  }
  if (ch === 0x0d && cursor + 1 < data.length && data.charCodeAt(cursor + 1) === 0x0a) {
    return { isClosing: false, afterPos: cursor + 2 };
  }
  return null;
}

function parseMultipartPartsString(body: string, boundary: string): MimePart[] {
  const delimiter = `--${boundary}`;
  if (!boundary) return [];
  const parts: MimePart[] = [];

  let partStart = -1;
  let searchPos = 0;

  while (searchPos <= body.length - delimiter.length) {
    const idx = body.indexOf(delimiter, searchPos);
    if (idx === -1) break;
    const matched = matchBoundaryLineString(body, idx, delimiter);
    if (!matched) {
      searchPos = idx + 1;
      continue;
    }

    if (partStart !== -1) {
      let partEnd = idx;
      if (partEnd >= partStart + 2 && body.charCodeAt(partEnd - 2) === 0x0d && body.charCodeAt(partEnd - 1) === 0x0a) {
        partEnd -= 2;
      } else if (partEnd >= partStart + 1 && body.charCodeAt(partEnd - 1) === 0x0a) {
        partEnd -= 1;
      }
      if (partEnd > partStart) {
        const chunk = body.slice(partStart, partEnd);
        const [h, b] = splitHeaderAndBodyString(chunk);
        parts.push({ headers: parseHeaders(h), bodyText: b });
        if (parts.length >= MAX_MHTML_PARTS) break;
      }
    }

    if (matched.isClosing) break;
    partStart = matched.afterPos;
    searchPos = matched.afterPos;
  }

  return parts;
}

function decodePartContent(part: MimePart, id: number): DecodedResource | null {
  const contentType = part.headers.get('content-type') ?? 'application/octet-stream';
  const mime = contentType.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  const charset = extractHeaderParam(contentType, 'charset');
  const cte = (part.headers.get('content-transfer-encoding') ?? '').trim().toLowerCase();

  let bytes: Uint8Array | null;
  if (part.bodyBytes) {
    if (cte === 'quoted-printable') {
      bytes = quotedPrintableBytesToBytes(part.bodyBytes);
    } else if (cte === 'base64') {
      bytes = base64BytesToBytes(part.bodyBytes);
    } else {
      bytes = part.bodyBytes;
    }
  } else {
    const bodyText = part.bodyText ?? '';
    if (cte === 'quoted-printable') {
      bytes = quotedPrintableStringToBytes(bodyText);
    } else if (cte === 'base64') {
      bytes = base64StringToBytes(bodyText);
    } else {
      bytes = textEncoder.encode(bodyText);
    }
  }

  if (!bytes) return null;
  return {
    id,
    part,
    bytes,
    mime,
    charset,
    contentLocation: part.headers.get('content-location')?.trim() || undefined,
    contentId: normalizeContentId(part.headers.get('content-id')),
  };
}

function safeDecodeURIComponent(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeBasicHtmlEntities(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(/&amp;|&#38;|&#x26;/gi, '&');
}

function setKeyVariants<T>(map: Map<string, T>, rawKey: string, value: T): void {
  if (!rawKey) return;
  const variants = [rawKey, rawKey.toLowerCase()];
  const decoded = safeDecodeURIComponent(rawKey);
  if (decoded !== rawKey) {
    variants.push(decoded, decoded.toLowerCase());
  }
  for (const key of variants) {
    if (!map.has(key)) map.set(key, value);
    if (key.includes('&')) {
      const escaped = key.replace(/&/g, '&amp;');
      if (!map.has(escaped)) map.set(escaped, value);
    }
  }
}

function registerResourceKeys<T>(
  index: ResourceIndex<T>,
  res: DecodedResource,
  value: T,
  baseLocation?: string
): void {
  if (res.contentId) {
    setKeyVariants(index.exact, `cid:${res.contentId}`, value);
  }
  const location = res.contentLocation;
  if (!location) return;

  setKeyVariants(index.exact, location, value);
  try {
    const parsed = new URL(location);
    setKeyVariants(index.exact, parsed.href, value);
    if (parsed.host) {
      setKeyVariants(index.alias, `//${parsed.host}${parsed.pathname}${parsed.search}`, value);
    }
    if (parsed.pathname && parsed.pathname !== '/') {
      const pathAndQuery = `${parsed.pathname}${parsed.search}`;
      setKeyVariants(index.alias, pathAndQuery, value);
      if (parsed.pathname.startsWith('/')) {
        setKeyVariants(index.alias, `.${pathAndQuery}`, value);
        setKeyVariants(index.alias, pathAndQuery.slice(1), value);
      }
    }
    if (baseLocation) {
      const base = new URL(baseLocation);
      if (base.origin === parsed.origin) {
        const baseDir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
        if (parsed.pathname.startsWith(baseDir)) {
          const rel = `${parsed.pathname.slice(baseDir.length)}${parsed.search}`;
          if (rel) {
            setKeyVariants(index.alias, rel, value);
            setKeyVariants(index.alias, `./${rel}`, value);
          }
        }
      }
    }
  } catch {
    if (location.startsWith('./')) {
      setKeyVariants(index.alias, location.slice(2), value);
    }
  }
}

function mapLookup<T>(map: Map<string, T>, key: string): T | undefined {
  const direct = map.get(key);
  if (direct !== undefined) return direct;
  const lower = key.toLowerCase();
  const byLower = map.get(lower);
  if (byLower !== undefined) return byLower;
  if (key.includes('%')) {
    const decoded = safeDecodeURIComponent(key);
    const byDecoded = map.get(decoded);
    if (byDecoded !== undefined) return byDecoded;
    return map.get(decoded.toLowerCase());
  }
  return undefined;
}

function resolveFromIndex<T>(
  index: ResourceIndex<T>,
  rawRef: string,
  primaryBase?: string,
  fallbackBase?: string
): T | undefined {
  let ref = rawRef.trim();
  if (!ref || SKIP_REF_RE.test(ref)) return undefined;

  ref = decodeBasicHtmlEntities(ref);
  const mhtmlMatch = MHTML_PREFIX_RE.exec(ref);
  if (mhtmlMatch?.[1]) {
    ref = mhtmlMatch[1].trim();
    if (!ref || SKIP_REF_RE.test(ref)) return undefined;
  }

  const exactHit = mapLookup(index.exact, ref);
  if (exactHit !== undefined) return exactHit;

  const isCid = /^cid:/i.test(ref);
  const hasScheme = SCHEME_PREFIX_RE.test(ref);

  if (!isCid && !hasScheme) {
    if (primaryBase) {
      try {
        const resolved = new URL(ref, primaryBase).href;
        const hit = mapLookup(index.exact, resolved);
        if (hit !== undefined) return hit;
      } catch {
        // Invalid base or ref; continue to fallback.
      }
    }
    if (fallbackBase && fallbackBase !== primaryBase) {
      try {
        const resolved = new URL(ref, fallbackBase).href;
        const hit = mapLookup(index.exact, resolved);
        if (hit !== undefined) return hit;
      } catch {
        // Ignore invalid fallback base.
      }
    }
    if (ref.startsWith('//')) {
      const httpsHit = mapLookup(index.exact, `https:${ref}`);
      if (httpsHit !== undefined) return httpsHit;
      const httpHit = mapLookup(index.exact, `http:${ref}`);
      if (httpHit !== undefined) return httpHit;
    }
  }

  const aliasHit = mapLookup(index.alias, ref);
  if (aliasHit !== undefined) return aliasHit;

  if (!isCid && hasScheme) {
    try {
      const parsed = new URL(ref);
      const canonicalHit = mapLookup(index.exact, parsed.href);
      if (canonicalHit !== undefined) return canonicalHit;
      if (parsed.pathname && parsed.pathname !== '/') {
        const pathAndQuery = `${parsed.pathname}${parsed.search}`;
        const pathHit = mapLookup(index.alias, pathAndQuery);
        if (pathHit !== undefined) return pathHit;
      }
    } catch {
      // Ignore malformed absolute URL.
    }
  }

  return undefined;
}

/**
 * Single-pass O(N) CSS URL and @import rewriter using an O(1) lookup callback.
 * Preserves CSS comments, quoted strings, media queries, and original quote styles.
 */
export function replaceCssUrls(
  css: string,
  lookupFn: (ref: string, isCssImport?: boolean) => string | null
): string {
  if (!css || (!/url\s*\(/i.test(css) && !/@import\b/i.test(css))) return css;
  CSS_REF_RE.lastIndex = 0;
  return css.replace(
    CSS_REF_RE,
    (
      match,
      importUrlPrefix?: string,
      iuD?: string,
      iuS?: string,
      iuU?: string,
      importUrlSuffix?: string,
      importStrPrefix?: string,
      isD?: string,
      isS?: string,
      urlPrefix?: string,
      uD?: string,
      uS?: string,
      uU?: string,
      urlSuffix?: string
    ) => {
      if (importUrlPrefix !== undefined) {
        const raw = (iuD ?? iuS ?? iuU ?? '').trim();
        const replaced = raw ? lookupFn(raw, true) : null;
        if (!replaced) return match;
        const q = iuD !== undefined ? '"' : iuS !== undefined ? "'" : '';
        return `${importUrlPrefix}${q}${replaced}${q}${importUrlSuffix ?? ')'}`;
      }
      if (importStrPrefix !== undefined) {
        const raw = (isD ?? isS ?? '').trim();
        const replaced = raw ? lookupFn(raw, true) : null;
        if (!replaced) return match;
        const q = isD !== undefined ? '"' : "'";
        return `${importStrPrefix}${q}${replaced}${q}`;
      }
      if (urlPrefix !== undefined) {
        const raw = (uD ?? uS ?? uU ?? '').trim();
        const replaced = raw ? lookupFn(raw, false) : null;
        if (!replaced) return match;
        const q = uD !== undefined ? '"' : uS !== undefined ? "'" : '';
        return `${urlPrefix}${q}${replaced}${q}${urlSuffix ?? ')'}`;
      }
      return match;
    }
  );
}

/**
 * Rewrites every URL candidate in an HTML srcset attribute while preserving
 * descriptors (1x, 2x, 480w, etc.) and handling commas inside URLs/data URIs.
 */
function rewriteSrcset(srcset: string, lookupFn: (ref: string) => string | null): string {
  const len = srcset.length;
  let i = 0;
  let changed = false;
  const out: string[] = [];

  while (i < len) {
    const startWs = i;
    while (i < len && (srcset[i] === ' ' || srcset[i] === '\t' || srcset[i] === '\n' || srcset[i] === '\r' || srcset[i] === ',')) {
      i++;
    }
    if (i > startWs) out.push(srcset.slice(startWs, i));
    if (i >= len) break;

    const urlStart = i;
    while (i < len && srcset[i] !== ' ' && srcset[i] !== '\t' && srcset[i] !== '\n' && srcset[i] !== '\r') {
      i++;
    }
    let urlEnd = i;
    let trailingCommas = '';
    while (urlEnd > urlStart && srcset[urlEnd - 1] === ',') {
      urlEnd--;
      trailingCommas += ',';
    }

    const rawUrl = srcset.slice(urlStart, urlEnd);
    const replaced = rawUrl ? lookupFn(rawUrl) : null;
    if (replaced) {
      out.push(replaced);
      changed = true;
    } else {
      out.push(rawUrl);
    }

    if (trailingCommas) {
      out.push(trailingCommas);
      continue;
    }

    // Consume optional descriptor until next comma separator (respecting parentheses).
    const descStart = i;
    let parenDepth = 0;
    while (i < len) {
      const ch = srcset[i];
      if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
      else if (ch === ',' && parenDepth === 0) break;
      i++;
    }
    if (i > descStart) {
      out.push(srcset.slice(descStart, i));
    }
  }

  return changed ? out.join('') : srcset;
}

function findOpenTagEnd(html: string, start: number): number {
  let quote = 0;
  for (let i = start; i < html.length; i++) {
    const ch = html.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 0x22 || ch === 0x27) {
      quote = ch;
    } else if (ch === 0x3e) {
      return i;
    }
  }
  return -1;
}

function isAsciiWs(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

/**
 * Linear O(N) HTML attribute tokenizer: skips quoted values of non-target attributes (preventing
 * quote-breakout corruption such as title="example src=logo.png") and leaves self-closing "/"
 * outside unquoted attribute values.
 */
function rewriteTagAttributes(
  tagName: string,
  attrSlice: string,
  lookupFn: (ref: string) => string | null,
  lookupIframeFn?: (ref: string) => string | null
): string {
  if (!attrSlice) return attrSlice;
  const isIframe = tagName === 'iframe' || tagName === 'frame';
  const isBase = tagName === 'base';
  const len = attrSlice.length;
  let i = 0;
  let changed = false;
  const out: string[] = [];

  while (i < len) {
    const sepStart = i;
    while (i < len && (isAsciiWs(attrSlice.charCodeAt(i)) || attrSlice.charCodeAt(i) === 0x2f)) {
      i++;
    }
    if (i > sepStart) out.push(attrSlice.slice(sepStart, i));
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const ch = attrSlice.charCodeAt(i);
      if (isAsciiWs(ch) || ch === 0x3d || ch === 0x2f || ch === 0x3e) break;
      i++;
    }
    const rawAttr = attrSlice.slice(nameStart, i);
    const attrStart = nameStart;

    let eqPos = i;
    while (eqPos < len && isAsciiWs(attrSlice.charCodeAt(eqPos))) eqPos++;
    if (eqPos >= len || attrSlice.charCodeAt(eqPos) !== 0x3d) {
      // Boolean or valueless attribute
      out.push(attrSlice.slice(attrStart, eqPos));
      i = eqPos;
      continue;
    }

    let valStart = eqPos + 1;
    while (valStart < len && isAsciiWs(attrSlice.charCodeAt(valStart))) valStart++;
    if (valStart >= len) {
      out.push(attrSlice.slice(attrStart, valStart));
      i = valStart;
      break;
    }

    const prefix = attrSlice.slice(attrStart, valStart);
    const firstCh = attrSlice.charCodeAt(valStart);
    let quoteChar = '';
    let val = '';
    let valEnd = valStart;

    if (firstCh === 0x22 || firstCh === 0x27) {
      quoteChar = firstCh === 0x22 ? '"' : "'";
      const closeIdx = attrSlice.indexOf(quoteChar, valStart + 1);
      if (closeIdx === -1) {
        out.push(attrSlice.slice(attrStart));
        break;
      }
      val = attrSlice.slice(valStart + 1, closeIdx);
      valEnd = closeIdx + 1;
    } else {
      let cur = valStart;
      while (cur < len) {
        const ch = attrSlice.charCodeAt(cur);
        if (isAsciiWs(ch) || ch === 0x3e) break;
        if (ch === 0x2f) {
          // Stop before a trailing self-closing "/" (only "/" followed by optional whitespace to tag end)
          let rest = cur + 1;
          while (rest < len && isAsciiWs(attrSlice.charCodeAt(rest))) rest++;
          if (rest === len) break;
        }
        cur++;
      }
      val = attrSlice.slice(valStart, cur);
      valEnd = cur;
    }

    const attr = rawAttr.toLowerCase();
    let nextVal: string | null = null;
    if (val && TARGET_HTML_ATTRS.has(attr) && !(attr === 'href' && isBase)) {
      if (attr === 'style') {
        const rewritten = replaceCssUrls(val, (ref) => lookupFn(ref));
        if (rewritten !== val) nextVal = rewritten;
      } else if (attr === 'srcset') {
        const rewritten = rewriteSrcset(val, lookupFn);
        if (rewritten !== val) nextVal = rewritten;
      } else if (attr === 'src' && isIframe && lookupIframeFn) {
        nextVal = lookupIframeFn(val) ?? lookupFn(val);
      } else {
        nextVal = lookupFn(val);
      }
    }

    if (nextVal !== null) {
      const outQuote = quoteChar || '"';
      out.push(prefix, outQuote, nextVal, outQuote);
      changed = true;
    } else {
      out.push(attrSlice.slice(attrStart, valEnd));
    }
    i = valEnd;
  }

  return changed ? out.join('') : attrSlice;
}

/**
 * Single-pass O(N) HTML reference rewriter for src, href, xlink:href, poster, data, srcset,
 * inline style="..." url(...), and <style>...</style> blocks while skipping HTML comments
 * and <script> bodies.
 */
export function rewriteHtmlReferences(
  html: string,
  lookupFn: (ref: string) => string | null,
  lookupIframeFn?: (ref: string) => string | null
): string {
  if (!html) return html;
  const out: string[] = [];
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      out.push(html.slice(pos));
      break;
    }
    if (lt > pos) out.push(html.slice(pos, lt));

    // HTML comment: copy verbatim
    if (html.startsWith('<!--', lt)) {
      const endComment = html.indexOf('-->', lt + 4);
      if (endComment === -1) {
        out.push(html.slice(lt));
        break;
      }
      out.push(html.slice(lt, endComment + 3));
      pos = endComment + 3;
      continue;
    }

    // Closing tag or declaration/PI
    const nextChar = html.charCodeAt(lt + 1);
    if (
      lt + 1 >= len ||
      !((nextChar >= 0x41 && nextChar <= 0x5a) || (nextChar >= 0x61 && nextChar <= 0x7a))
    ) {
      out.push('<');
      pos = lt + 1;
      continue;
    }

    let nameEnd = lt + 1;
    while (nameEnd < len) {
      const c = html.charCodeAt(nameEnd);
      if (
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x61 && c <= 0x7a) ||
        (c >= 0x30 && c <= 0x39) ||
        c === 0x2d ||
        c === 0x3a
      ) {
        nameEnd++;
      } else {
        break;
      }
    }

    const tagNameRaw = html.slice(lt + 1, nameEnd);
    const tagName = tagNameRaw.toLowerCase();
    const tagEnd = findOpenTagEnd(html, nameEnd);
    if (tagEnd === -1) {
      out.push(html.slice(lt));
      break;
    }

    const attrSlice = html.slice(nameEnd, tagEnd);
    const rewrittenAttrs = rewriteTagAttributes(tagName, attrSlice, lookupFn, lookupIframeFn);
    out.push('<', tagNameRaw, rewrittenAttrs, '>');
    pos = tagEnd + 1;

    if (tagName === 'script') {
      CLOSE_SCRIPT_RE.lastIndex = pos;
      const closeMatch = CLOSE_SCRIPT_RE.exec(html);
      if (!closeMatch) {
        out.push(html.slice(pos));
        break;
      }
      out.push(html.slice(pos, closeMatch.index + closeMatch[0].length));
      pos = closeMatch.index + closeMatch[0].length;
    } else if (tagName === 'style') {
      CLOSE_STYLE_RE.lastIndex = pos;
      const closeMatch = CLOSE_STYLE_RE.exec(html);
      if (!closeMatch) {
        out.push(replaceCssUrls(html.slice(pos), (ref) => lookupFn(ref)));
        break;
      }
      const cssBody = html.slice(pos, closeMatch.index);
      out.push(replaceCssUrls(cssBody, (ref) => lookupFn(ref)));
      out.push(closeMatch[0]);
      pos = closeMatch.index + closeMatch[0].length;
    }
  }

  return out.join('');
}

function isInlineableAssetMime(mime: string): boolean {
  if (!isSafeMime(mime)) return false;
  return (
    mime.startsWith('image/') ||
    mime === 'text/javascript' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime.startsWith('font/') ||
    mime === 'application/font-woff' ||
    mime === 'application/font-woff2' ||
    mime === 'application/x-font-woff' ||
    mime === 'application/font-sfnt' ||
    mime === 'application/vnd.ms-fontobject'
  );
}

function looksLikeMhtmlHeaderText(sample: string): boolean {
  return (
    /content-type\s*:[\s\S]{0,240}multipart\/related/i.test(sample) &&
    /(?:^|[;\s])boundary\s*=/i.test(sample)
  );
}

function assembleMhtmlDocument(
  topContentType: string,
  parts: MimePart[]
): { html: string; wasMhtml: boolean; encoding: string } {
  const startCid = normalizeContentId(extractHeaderParam(topContentType, 'start'))?.toLowerCase();

  const htmlParts: DecodedResource[] = [];
  const cssParts: DecodedResource[] = [];
  const assetParts: DecodedResource[] = [];

  for (let i = 0; i < parts.length; i++) {
    const decoded = decodePartContent(parts[i], i);
    if (!decoded) continue;

    if (decoded.mime === 'text/html' || decoded.mime === 'application/xhtml+xml') {
      htmlParts.push(decoded);
    } else if (decoded.mime === 'text/css') {
      cssParts.push(decoded);
    } else if (isInlineableAssetMime(decoded.mime)) {
      assetParts.push(decoded);
    }
  }

  if (htmlParts.length === 0) {
    return { html: '', wasMhtml: false, encoding: 'utf-8' };
  }

  let mainPart = htmlParts[0];
  if (startCid) {
    const byStart = htmlParts.find((p) => p.contentId?.toLowerCase() === startCid);
    if (byStart) mainPart = byStart;
  }

  const mainDecoded = decodePartBytesWithEncoding(mainPart.bytes, mainPart.charset, false);
  const mainLocation = mainPart.contentLocation;

  const resourceIndex = createResourceIndex<string>();
  const cssIndex = createResourceIndex<DecodedResource>();
  const subHtmlIndex = createResourceIndex<DecodedResource>();
  let totalInlinedBytes = 0;

  // 1) Inline images / SVG / fonts / JS first so CSS and sub-HTML can reference them
  for (const asset of assetParts) {
    if (!isSafeMime(asset.mime)) continue;
    if (asset.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) continue;
    if (totalInlinedBytes + asset.bytes.byteLength > MAX_TOTAL_INLINED_BYTES) continue;
    totalInlinedBytes += asset.bytes.byteLength;
    const dataUrl = `data:${asset.mime};base64,${bytesToBase64(asset.bytes)}`;
    registerResourceKeys(resourceIndex, asset, dataUrl, mainLocation);
  }

  // 2) Index CSS parts for lazy recursive @import resolution (with depth limit & cycle guard)
  for (const cssRes of cssParts) {
    registerResourceKeys(cssIndex, cssRes, cssRes, mainLocation);
  }

  const cssDataUrlCache = new Map<string, string>();
  const resolveCssPart = (cssRes: DecodedResource, depth: number, stack: Set<number>): string | null => {
    if (depth > MAX_CSS_IMPORT_DEPTH || stack.has(cssRes.id)) return null;
    const cacheKey = `${cssRes.id}:${depth}`;
    const cached = cssDataUrlCache.get(cacheKey);
    if (cached !== undefined) return cached;
    if (cssRes.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) return null;

    let hitCycle = false;
    stack.add(cssRes.id);
    const { text: cssText } = decodePartBytesWithEncoding(cssRes.bytes, cssRes.charset, true);
    const resolvedCss = replaceCssUrls(cssText, (ref, isCssImport) => {
      if (isCssImport) {
        const imported = resolveFromIndex(cssIndex, ref, cssRes.contentLocation, mainLocation);
        if (imported) {
          if (stack.has(imported.id)) {
            hitCycle = true;
            return null;
          }
          return resolveCssPart(imported, depth + 1, stack);
        }
      }
      return resolveFromIndex(resourceIndex, ref, cssRes.contentLocation, mainLocation) ?? null;
    });
    stack.delete(cssRes.id);

    const resolvedBytes = textEncoder.encode(resolvedCss);
    if (resolvedBytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) return null;
    if (totalInlinedBytes + resolvedBytes.byteLength > MAX_TOTAL_INLINED_BYTES) return null;

    totalInlinedBytes += resolvedBytes.byteLength;
    const dataUrl = `data:text/css;charset=utf-8;base64,${bytesToBase64(resolvedBytes)}`;
    if (!hitCycle) {
      cssDataUrlCache.set(cacheKey, dataUrl);
    }
    return dataUrl;
  };

  for (const cssRes of cssParts) {
    const dataUrl = resolveCssPart(cssRes, 0, new Set<number>());
    if (dataUrl) {
      registerResourceKeys(resourceIndex, cssRes, dataUrl, mainLocation);
    }
  }

  // 3) Index sub-HTML parts (excluding root) for bounded iframe inlining
  for (const htmlRes of htmlParts) {
    registerResourceKeys(subHtmlIndex, htmlRes, htmlRes, mainLocation);
  }

  const subHtmlCache = new Map<string, string>();
  const resolveSubHtmlPart = (htmlRes: DecodedResource, depth: number, stack: Set<number>): string | null => {
    if (depth > MAX_IFRAME_DEPTH || stack.has(htmlRes.id)) return null;
    const cacheKey = `${htmlRes.id}:${depth}`;
    const cached = subHtmlCache.get(cacheKey);
    if (cached !== undefined) return cached;
    if (htmlRes.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) return null;

    let hitCycle = false;
    stack.add(htmlRes.id);
    const { text: subText } = decodePartBytesWithEncoding(htmlRes.bytes, htmlRes.charset, false);
    const rewrittenSub = rewriteHtmlReferences(
      subText,
      (ref) => resolveFromIndex(resourceIndex, ref, htmlRes.contentLocation, mainLocation) ?? null,
      (ref) => {
        const target = resolveFromIndex(subHtmlIndex, ref, htmlRes.contentLocation, mainLocation);
        if (!target) return null;
        if (stack.has(target.id)) {
          hitCycle = true;
          return null;
        }
        return resolveSubHtmlPart(target, depth + 1, stack);
      }
    );
    stack.delete(htmlRes.id);

    const subBytes = textEncoder.encode(rewrittenSub);
    if (subBytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) return null;
    if (totalInlinedBytes + subBytes.byteLength > MAX_TOTAL_INLINED_BYTES) return null;

    totalInlinedBytes += subBytes.byteLength;
    const dataUrl = `data:text/html;charset=utf-8;base64,${bytesToBase64(subBytes)}`;
    if (!hitCycle) {
      subHtmlCache.set(cacheKey, dataUrl);
    }
    return dataUrl;
  };

  // 4) Single-pass O(N) rewrite on root HTML (attributes, srcset, inline styles, style blocks, iframe src)
  const rootStack = new Set<number>([mainPart.id]);
  const result = rewriteHtmlReferences(
    mainDecoded.text,
    (ref) => resolveFromIndex(resourceIndex, ref, mainLocation) ?? null,
    (ref) => {
      const target = resolveFromIndex(subHtmlIndex, ref, mainLocation);
      if (!target || target.id === mainPart.id) return null;
      return resolveSubHtmlPart(target, 1, rootStack);
    }
  );

  return { html: result, wasMhtml: true, encoding: mainDecoded.encoding };
}

/**
 * Lossless byte-level RFC 2557 MHTML/MHT extractor: splits multipart boundaries directly on raw
 * bytes so binary/8bit assets and non-UTF-8 (GBK/GB18030/Shift-JIS/Big5) quoted-printable HTML/CSS
 * parts decode cleanly without cross-part corruption.
 */
export function extractMhtmlFromBytes(bytes: Uint8Array): {
  html: string;
  wasMhtml: boolean;
  encoding: string;
} {
  let working = bytes;
  if (working.length >= 3 && working[0] === 0xef && working[1] === 0xbb && working[2] === 0xbf) {
    working = working.subarray(3);
  }
  if (!looksLikeMhtmlHeaderText(asciiPreview(working, HEADER_SNIFF_BYTES))) {
    return { html: '', wasMhtml: false, encoding: 'utf-8' };
  }

  const [topHeaderBytes, topBodyBytes] = splitHeaderAndBodyBytes(working);
  const topHeaders = parseHeaders(decodeHeaderBytes(topHeaderBytes));
  const topContentType = topHeaders.get('content-type') ?? '';
  if (!/multipart\/related/i.test(topContentType)) {
    return { html: '', wasMhtml: false, encoding: 'utf-8' };
  }

  const boundary = extractHeaderParam(topContentType, 'boundary');
  if (!boundary) {
    return { html: '', wasMhtml: false, encoding: 'utf-8' };
  }

  const parts = parseMultipartPartsBytes(topBodyBytes, boundary);
  return assembleMhtmlDocument(topContentType, parts);
}

/**
 * Full-fidelity RFC 2557 MHTML/MHT extractor (Chrome/Edge/WeChat) over decoded string input.
 * Kept for backwards compatibility; prefer extractMhtmlFromBytes when raw bytes are available.
 */
export function extractMhtml(raw: string): { html: string; wasMhtml: boolean } {
  if (!looksLikeMhtmlHeaderText(raw.slice(0, HEADER_SNIFF_BYTES))) {
    return { html: raw, wasMhtml: false };
  }

  const [topHeaderRaw, topBody] = splitHeaderAndBodyString(raw);
  const topHeaders = parseHeaders(topHeaderRaw);
  const topContentType = topHeaders.get('content-type') ?? '';
  if (!/multipart\/related/i.test(topContentType)) {
    return { html: raw, wasMhtml: false };
  }

  const boundary = extractHeaderParam(topContentType, 'boundary');
  if (!boundary) {
    return { html: raw, wasMhtml: false };
  }

  const parts = parseMultipartPartsString(topBody, boundary);
  const assembled = assembleMhtmlDocument(topContentType, parts);
  if (!assembled.wasMhtml) {
    return { html: raw, wasMhtml: false };
  }
  return { html: assembled.html, wasMhtml: true };
}
