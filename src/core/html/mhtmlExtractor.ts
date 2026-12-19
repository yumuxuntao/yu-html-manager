const MAX_SINGLE_RESOURCE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_INLINED_BYTES = 25 * 1024 * 1024;

interface MimePart {
  headers: Map<string, string>;
  body: string;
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
    out.push(ch & 0xff);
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
    if (chunk.startsWith('--')) break; // closing boundary
    chunk = chunk.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    if (!chunk) continue;
    const [h, b] = splitHeaderAndBody(chunk);
    parts.push({ headers: parseHeaders(h), body: b });
  }
  return parts;
}

function decodePartContent(part: MimePart): { bytes: Uint8Array; mime: string; charset?: string } | null {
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
    bytes = new TextEncoder().encode(part.body);
  }
  if (!bytes) return null;
  return { bytes, mime, charset };
}

function registerResourceKeys(map: Map<string, string>, part: MimePart, dataUrl: string): void {
  const cid = part.headers.get('content-id')?.trim().replace(/^<|>$/g, '');
  if (cid) {
    map.set(`cid:${cid}`, dataUrl);
    map.set(`cid:${cid.toLowerCase()}`, dataUrl);
  }
  const location = part.headers.get('content-location')?.trim();
  if (location) {
    map.set(location, dataUrl);
    map.set(location.toLowerCase(), dataUrl);
    try {
      const parsed = new URL(location);
      if (parsed.pathname && parsed.pathname !== '/') {
        map.set(parsed.pathname, dataUrl);
      }
    } catch {
      // Relative location already registered above.
    }
  }
}

function escapeAttrRegex(key: string): string {
  return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function looksLikeMhtmlHeader(raw: string): boolean {
  const sample = raw.slice(0, 4096);
  return (
    /content-type\s*:[\s\S]{0,240}multipart\/related/i.test(sample) &&
    /boundary\s*=/i.test(sample)
  );
}

/**
 * Lightweight RFC 2557 MHTML/MHT extractor with 4 MB per-resource and 25 MB total inline guardrails.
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
  const resourceMap = new Map<string, string>();
  let totalInlinedBytes = 0;

  for (const part of parts) {
    const decoded = decodePartContent(part);
    if (!decoded) continue;

    if (!mainHtml && (decoded.mime === 'text/html' || decoded.mime === 'application/xhtml+xml')) {
      mainHtml = decodePartBytes(decoded.bytes, decoded.charset);
      continue;
    }

    const canInlineMime =
      decoded.mime.startsWith('image/') ||
      decoded.mime === 'text/css' ||
      decoded.mime.startsWith('font/') ||
      decoded.mime === 'application/font-woff2' ||
      decoded.mime === 'application/x-font-woff';

    if (!canInlineMime) continue;
    if (decoded.bytes.byteLength > MAX_SINGLE_RESOURCE_BYTES) continue;
    if (totalInlinedBytes + decoded.bytes.byteLength > MAX_TOTAL_INLINED_BYTES) continue;

    totalInlinedBytes += decoded.bytes.byteLength;
    const base64 = bytesToBase64(decoded.bytes);
    const dataUrl = `data:${decoded.mime};base64,${base64}`;
    registerResourceKeys(resourceMap, part, dataUrl);
  }

  if (!mainHtml) {
    return { html: raw, wasMhtml: false };
  }

  let result = mainHtml;
  const seenKeys = new Set<string>();
  const entries = Array.from(resourceMap.entries()).sort((a, b) => b[0].length - a[0].length);
  for (const [key, dataUrl] of entries) {
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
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
