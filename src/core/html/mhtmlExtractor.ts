const MAX_SINGLE_RESOURCE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_INLINED_BYTES = 25 * 1024 * 1024;
const textEncoder = new TextEncoder();

interface MimePart {
  headers: Map<string, string>;
  body: string;
}

interface DecodedResource {
  part: MimePart;
  bytes: Uint8Array;
  mime: string;
  charset?: string;
}

function normalizeCharset(raw?: string): string | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!lower) return null;
  if (lower === 'gb2312' || lower === 'gb_2312' || lower === 'gb_2312-80' || lower === 'gbk' || lower === 'x-gbk' || lower === 'cp936') {
    return 'gb18030';
  }
  if (lower === 'utf8' || lower === 'utf-8') return 'utf-8';
  if (lower === 'latin1' || lower === 'iso-8859-1') return 'windows-1252';
  if (lower === 'sjis' || lower === 'shift-jis' || lower === 'shift_jis') return 'shift_jis';
  if (lower === 'big5' || lower === 'big5-hkscs') return 'big5';
  if (lower === 'euc-kr' || lower === 'euckr') return 'euc-kr';
  if (lower === 'euc-jp' || lower === 'eucjp') return 'euc-jp';
  return lower;
}

function decodePartBytes(bytes: Uint8Array, declaredCharset?: string): string {
  const hasHighByte = bytes.some((b) => b >= 0x80);
  if (hasHighByte) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      // Fall through to declared charset / GB18030.
    }
  }
  const normalized = normalizeCharset(declaredCharset);
  if (normalized) {
    try {
      return new TextDecoder(normalized, { fatal: false }).decode(bytes);
    } catch {
      // Unsupported charset label; fall through.
    }
  }
  try {
    return new TextDecoder('gb18030', { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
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
  const re = new RegExp(`(?:^|;)\\s*${paramName}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i');
  const m = re.exec(headerValue);
  return (m?.[1] ?? m?.[2])?.trim();
}

/**
 * Decodes quoted-printable while safely preserving already-decoded UTF-8 non-ASCII characters
 * (using TextEncoder instead of truncating code units via & 0xff).
 */
function quotedPrintableToBytes(body: string): Uint8Array {
  const unfolded = body.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    const ch = unfolded.charCodeAt(i);
    if (ch === 0x3d && i + 2 < unfolded.length) {
      const hex = unfolded.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    if (ch <= 0x7f) {
      out.push(ch);
    } else {
      const cp = unfolded.codePointAt(i);
      const str = cp !== undefined ? String.fromCodePoint(cp) : unfolded[i];
      if (cp !== undefined && cp > 0xffff) i++; // skip low surrogate
      const encoded = textEncoder.encode(str);
      for (let j = 0; j < encoded.length; j++) {
        out.push(encoded[j]);
      }
    }
  }
  return new Uint8Array(out);
}

function base64ToBytes(body: string): Uint8Array | null {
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

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function splitHeaderAndBody(raw: string): [string, string] {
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

function parseMultipartParts(body: string, boundary: string): MimePart[] {
  const delimiter = `--${boundary}`;
  const rawChunks = body.split(delimiter);
  const parts: MimePart[] = [];
  for (let i = 1; i < rawChunks.length; i++) {
    let chunk = rawChunks[i];
    if (chunk.startsWith('--')) break;
    chunk = chunk.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    if (!chunk) continue;
    const [h, b] = splitHeaderAndBody(chunk);
    parts.push({ headers: parseHeaders(h), body: b });
  }
  return parts;
}

function decodePartContent(part: MimePart): DecodedResource | null {
  const contentType = part.headers.get('content-type') ?? 'application/octet-stream';
  const mime = contentType.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  const charset = extractHeaderParam(contentType, 'charset');
  const cte = (part.headers.get('content-transfer-encoding') ?? '').trim().toLowerCase();

  let bytes: Uint8Array | null;
  if (cte === 'quoted-printable') {
    bytes = quotedPrintableToBytes(part.body);
  } else if (cte === 'base64') {
    bytes = base64ToBytes(part.body);
  } else {
    bytes = textEncoder.encode(part.body);
  }
  if (!bytes) return null;
  return { part, bytes, mime, charset };
}

function addKeyVariants(map: Map<string, string>, rawKey: string, dataUrl: string): void {
  if (!rawKey) return;
  map.set(rawKey, dataUrl);
  map.set(rawKey.toLowerCase(), dataUrl);
  if (rawKey.includes('&')) {
    const escaped = rawKey.replace(/&/g, '&amp;');
    map.set(escaped, dataUrl);
    map.set(escaped.toLowerCase(), dataUrl);
  }
}

function registerResourceKeys(
  map: Map<string, string>,
  part: MimePart,
  dataUrl: string,
  baseLocation?: string
): void {
  const cid = part.headers.get('content-id')?.trim().replace(/^<|>$/g, '');
  if (cid) {
    addKeyVariants(map, `cid:${cid}`, dataUrl);
  }
  const location = part.headers.get('content-location')?.trim();
  if (!location) return;

  addKeyVariants(map, location, dataUrl);
  try {
    const parsed = new URL(location);
    if (parsed.pathname && parsed.pathname !== '/') {
      const pathAndQuery = `${parsed.pathname}${parsed.search}`;
      addKeyVariants(map, pathAndQuery, dataUrl);
      if (parsed.pathname.startsWith('/')) {
        addKeyVariants(map, `.${pathAndQuery}`, dataUrl);
        addKeyVariants(map, pathAndQuery.slice(1), dataUrl);
      }
    }
    if (baseLocation) {
      const base = new URL(baseLocation);
      if (base.origin === parsed.origin) {
        const baseDir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
        if (parsed.pathname.startsWith(baseDir)) {
          const rel = `${parsed.pathname.slice(baseDir.length)}${parsed.search}`;
          if (rel) {
            addKeyVariants(map, rel, dataUrl);
            addKeyVariants(map, `./${rel}`, dataUrl);
          }
        }
      }
    }
  } catch {
    if (location.startsWith('./')) {
      addKeyVariants(map, location.slice(2), dataUrl);
    }
  }
}

function escapeAttrRegex(key: string): string {
  return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceCssUrls(css: string, resourceMap: Map<string, string>): string {
  if (resourceMap.size === 0 || !/url\s*\(/i.test(css)) return css;
  const entries = Array.from(resourceMap.entries()).sort((a, b) => b[0].length - a[0].length);
  let out = css;
  for (const [key, dataUrl] of entries) {
    if (!key) continue;
    const escaped = escapeAttrRegex(key);
    out = out.replace(
      new RegExp(`(url\\(\\s*["']?)${escaped}(["']?\\s*\\))`, 'gi'),
      (_, prefix: string, suffix: string) => `${prefix}${dataUrl}${suffix}`
    );
  }
  return out;
}

function looksLikeMhtmlHeader(raw: string): boolean {
  const sample = raw.slice(0, 4096);
  return (
    /content-type\s*:[\s\S]{0,240}multipart\/related/i.test(sample) &&
    /boundary\s*=/i.test(sample)
  );
}

function isInlineableAssetMime(mime: string): boolean {
  return (
    mime.startsWith('image/') ||
    mime === 'text/javascript' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime.startsWith('font/') ||
    mime === 'application/font-woff2' ||
    mime === 'application/x-font-woff'
  );
}

/**
 * Full-fidelity RFC 2557 MHTML/MHT extractor (Chrome/Edge/WeChat):
 * inlines images, SVG, JS, fonts, and recursively resolves CSS url(...) before inlining CSS.
 * Guardrails: 4 MB per resource, 25 MB total inlined payload.
 */
export function extractMhtml(raw: string): { html: string; wasMhtml: boolean } {
  if (!looksLikeMhtmlHeader(raw)) {
    return { html: raw, wasMhtml: false };
  }

  const [topHeaderRaw, topBody] = splitHeaderAndBody(raw);
  const topHeaders = parseHeaders(topHeaderRaw);
  const topContentType = topHeaders.get('content-type') ?? '';
  if (!/multipart\/related/i.test(topContentType)) {
    return { html: raw, wasMhtml: false };
  }

  const boundary = extractHeaderParam(topContentType, 'boundary');
  if (!boundary) {
    return { html: raw, wasMhtml: false };
  }

  const parts = parseMultipartParts(topBody, boundary);
  let mainHtml = '';
  let mainLocation: string | undefined;
  const cssParts: DecodedResource[] = [];
  const assetParts: DecodedResource[] = [];

  for (const part of parts) {
    const decoded = decodePartContent(part);
    if (!decoded) continue;

    if (!mainHtml && (decoded.mime === 'text/html' || decoded.mime === 'application/xhtml+xml')) {
      mainHtml = decodePartBytes(decoded.bytes, decoded.charset);
      mainLocation = part.headers.get('content-location')?.trim();
      continue;
    }

    if (decoded.mime === 'text/css') {
      cssParts.push(decoded);
    } else if (isInlineableAssetMime(decoded.mime)) {
      assetParts.push(decoded);
    }
  }

  if (!mainHtml) {
    return { html: raw, wasMhtml: false };
  }

  const assetMap = new Map<string, string>();
  const resourceMap = new Map<string, string>();
  let totalInlinedBytes = 0;

  // 1) Inline images / SVG / fonts / JS first so CSS can reference them
  for (const asset of assetParts) {
    if (asset.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) continue;
    if (totalInlinedBytes + asset.bytes.byteLength > MAX_TOTAL_INLINED_BYTES) continue;
    totalInlinedBytes += asset.bytes.byteLength;
    const dataUrl = `data:${asset.mime};base64,${bytesToBase64(asset.bytes)}`;
    registerResourceKeys(assetMap, asset.part, dataUrl, mainLocation);
    registerResourceKeys(resourceMap, asset.part, dataUrl, mainLocation);
  }

  // 2) Recursively resolve url(...) inside each CSS part before turning CSS into data URL
  for (const cssRes of cssParts) {
    if (cssRes.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) continue;
    const cssText = decodePartBytes(cssRes.bytes, cssRes.charset);
    const resolvedCss = replaceCssUrls(cssText, assetMap);
    const resolvedBytes = textEncoder.encode(resolvedCss);
    if (resolvedBytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) continue;
    if (totalInlinedBytes + resolvedBytes.byteLength > MAX_TOTAL_INLINED_BYTES) continue;
    totalInlinedBytes += resolvedBytes.byteLength;
    const dataUrl = `data:text/css;charset=utf-8;base64,${bytesToBase64(resolvedBytes)}`;
    registerResourceKeys(resourceMap, cssRes.part, dataUrl, mainLocation);
  }

  // 3) Replace references inside main HTML (attributes and inline <style> url(...))
  let result = mainHtml;
  const entries = Array.from(resourceMap.entries()).sort((a, b) => b[0].length - a[0].length);
  for (const [key, dataUrl] of entries) {
    if (!key) continue;
    const escaped = escapeAttrRegex(key);
    result = result.replace(
      new RegExp(`((?:src|href|poster)\\s*=\\s*["'])${escaped}(["'])`, 'gi'),
      (_, prefix: string, suffix: string) => `${prefix}${dataUrl}${suffix}`
    );
    result = result.replace(
      new RegExp(`(url\\(\\s*["']?)${escaped}(["']?\\s*\\))`, 'gi'),
      (_, prefix: string, suffix: string) => `${prefix}${dataUrl}${suffix}`
    );
  }

  return { html: result, wasMhtml: true };
}
