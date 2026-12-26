import { DOC_RENDERER_VERSION, base64ToBytes, bytesToBase64 } from '../format';
import {
  MAX_SINGLE_IMAGE_BYTES,
  MAX_TOTAL_IMAGES_BYTES,
  escapeHtml,
  normalizeEncodingLabel,
  safeDecode,
  sanitizeImageMime,
} from './shared';

const MAX_MHTML_HTML_PART_BYTES = 16 * 1024 * 1024;

const WORD_HTML_MOBILE_FIX_STYLE = `<style data-hv-word-html-fix>
*,*::before,*::after{box-sizing:border-box}
html{background:#f5f5f7 !important;-webkit-text-size-adjust:100%;overflow-x:hidden !important}
body{margin:0 !important;padding:14px 12px 48px !important;width:auto !important;max-width:100% !important;min-width:0 !important;background:#f5f5f7 !important;color:#18181b;line-height:1.7;overflow-x:hidden !important;word-break:break-word;overflow-wrap:anywhere}
div[class*="Section"],div[class*="WordSection"]{width:auto !important;max-width:820px !important;min-width:0 !important;margin:0 auto !important;padding:20px 16px 32px !important;background:#ffffff !important;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,0.06),0 6px 20px rgba(0,0,0,0.04)}
@media (min-width:640px){body{padding:24px 20px 64px !important}div[class*="Section"],div[class*="WordSection"]{padding:36px 40px 48px !important}}
img{max-width:100% !important;height:auto !important}
table{max-width:100% !important;width:auto !important;display:block;overflow-x:auto;border-collapse:collapse}
td,th{word-break:break-word}
p,div,li{max-width:100% !important}
</style>`;

interface RawMimePart {
  headers: Map<string, string>;
  bodyBytes: Uint8Array;
}

function bytesToLatin1(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    out += String.fromCharCode.apply(null, Array.from(slice));
  }
  return out;
}

function parseMimeHeaders(headerText: string): Map<string, string> {
  const map = new Map<string, string>();
  const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    map.set(line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim());
  }
  return map;
}

function extractHeaderParam(val: string, param: string): string | undefined {
  const re = new RegExp(`(?:^|;)\\s*${param}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i');
  const m = re.exec(val);
  return (m?.[1] ?? m?.[2])?.trim();
}

function decodeQuotedPrintableBytes(rawBytes: Uint8Array, maxOutputBytes: number): Uint8Array | null {
  const len = rawBytes.length;
  const cap = Math.min(len, maxOutputBytes);
  const out = new Uint8Array(cap);
  let pos = 0;

  for (let i = 0; i < len; i++) {
    const b = rawBytes[i];
    if (b === 0x3d) {
      // Soft line break =\r\n or =\n
      if (i + 1 < len && rawBytes[i + 1] === 0x0d && i + 2 < len && rawBytes[i + 2] === 0x0a) {
        i += 2;
        continue;
      }
      if (i + 1 < len && rawBytes[i + 1] === 0x0a) {
        i += 1;
        continue;
      }
      if (i + 2 < len) {
        const h1 = String.fromCharCode(rawBytes[i + 1]);
        const h2 = String.fromCharCode(rawBytes[i + 2]);
        if (/^[0-9a-fA-F]{2}$/.test(h1 + h2)) {
          if (pos >= cap) return null;
          out[pos++] = parseInt(h1 + h2, 16);
          i += 2;
          continue;
        }
      }
    }
    if (pos >= cap) return null;
    out[pos++] = b;
  }
  return out.subarray(0, pos);
}

function decodePartBodyBytes(
  rawBytes: Uint8Array,
  cte: string,
  maxOutputBytes: number
): Uint8Array | null {
  const mode = cte.trim().toLowerCase();
  if (mode === 'quoted-printable') {
    return decodeQuotedPrintableBytes(rawBytes, maxOutputBytes);
  }
  if (mode === 'base64') {
    // Upper bound on decoded base64 size before allocating
    if (Math.ceil((rawBytes.length * 3) / 4) > maxOutputBytes + 1024 * 64) {
      // Check non-whitespace count accurately if rawBytes has lots of line breaks
      let b64Chars = 0;
      for (let i = 0; i < rawBytes.length; i++) {
        if (rawBytes[i] > 0x20) b64Chars++;
      }
      if (Math.floor((b64Chars * 3) / 4) > maxOutputBytes) return null;
    }
    const clean = bytesToLatin1(rawBytes).replace(/\s+/g, '');
    if (!clean) return new Uint8Array(0);
    if (Math.floor((clean.length * 3) / 4) > maxOutputBytes) return null;
    try {
      const decoded = base64ToBytes(clean);
      return decoded.byteLength <= maxOutputBytes ? decoded : null;
    } catch {
      return null;
    }
  }
  return rawBytes.byteLength <= maxOutputBytes ? rawBytes : null;
}

function decodeTextWithDeclaredCharset(bytes: Uint8Array, declaredCharset?: string): string {
  const normalized = declaredCharset ? normalizeEncodingLabel(declaredCharset) : null;
  if (normalized && normalized !== 'utf-8') {
    // Check if bytes are actually valid UTF-8 with multibyte sequences vs declared GBK/GB18030
    const hasHigh = bytes.some((b) => b >= 0x80);
    if (!hasHigh) return safeDecode(bytes, 'utf-8');
    // For GB2312/GBK/GB18030 explicitly declared in MHTML, respect declared charset first unless UTF-8 BOM
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return safeDecode(bytes, 'utf-8');
    }
    return safeDecode(bytes, normalized);
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return safeDecode(bytes, 'gb18030');
  }
}

function findHeaderBodySplitByte(bytes: Uint8Array, start = 0): { headerEnd: number; bodyStart: number } | null {
  for (let i = start; i < bytes.length - 1; i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0a && i + 3 < bytes.length && bytes[i + 2] === 0x0d && bytes[i + 3] === 0x0a) {
      return { headerEnd: i, bodyStart: i + 4 };
    }
    if (bytes[i] === 0x0a && bytes[i + 1] === 0x0a) {
      return { headerEnd: i, bodyStart: i + 2 };
    }
  }
  return null;
}

function indexOfAscii(haystack: Uint8Array, needle: string, fromIndex = 0): number {
  const nLen = needle.length;
  if (nLen === 0 || haystack.length < fromIndex + nLen) return -1;
  const first = needle.charCodeAt(0);
  outer: for (let i = fromIndex; i <= haystack.length - nLen; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

function registerMhtmlAssetKeys(
  map: Map<string, string>,
  part: RawMimePart,
  dataUrl: string,
  mainLocation?: string
): void {
  const addKey = (k: string) => {
    const trimmed = k.trim();
    if (!trimmed) return;
    map.set(trimmed, dataUrl);
    map.set(trimmed.toLowerCase(), dataUrl);
    if (trimmed.includes('&')) {
      const amp = trimmed.replace(/&/g, '&amp;');
      map.set(amp, dataUrl);
      map.set(amp.toLowerCase(), dataUrl);
    }
  };

  const cid = part.headers.get('content-id')?.trim().replace(/^<|>$/g, '');
  if (cid) {
    addKey(`cid:${cid}`);
    addKey(cid);
  }

  const loc = part.headers.get('content-location')?.trim();
  if (!loc) return;
  addKey(loc);

  // Extract relative paths & basename for Word MHTML (e.g. file:///C:/doc.files/image001.png -> doc.files/image001.png, image001.png)
  const normalizedLoc = loc.replace(/\\/g, '/');
  addKey(normalizedLoc);

  const slashParts = normalizedLoc.split('/').filter(Boolean);
  if (slashParts.length >= 2) {
    const lastTwo = `${slashParts[slashParts.length - 2]}/${slashParts[slashParts.length - 1]}`;
    addKey(lastTwo);
    addKey(`./${lastTwo}`);
  }
  if (slashParts.length >= 1) {
    const baseName = slashParts[slashParts.length - 1];
    if (/\.(?:png|jpe?g|gif|bmp|webp)$/i.test(baseName)) {
      addKey(baseName);
      addKey(`./${baseName}`);
    }
  }

  if (mainLocation) {
    try {
      const base = new URL(mainLocation);
      const parsed = new URL(loc);
      if (base.origin === parsed.origin) {
        const baseDir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
        if (parsed.pathname.startsWith(baseDir)) {
          const rel = `${parsed.pathname.slice(baseDir.length)}${parsed.search}`;
          if (rel) {
            addKey(rel);
            addKey(`./${rel}`);
          }
        }
      }
    } catch {
      // Non-URL location already handled above
    }
  }
}

export function looksLikeMhtmlBytes(bytes: Uint8Array): boolean {
  const head = safeDecode(bytes.subarray(0, Math.min(bytes.length, 4096)), 'utf-8');
  return (
    /content-type\s*:[\s\S]{0,240}multipart\/related/i.test(head) &&
    /boundary\s*=/i.test(head)
  );
}

/**
 * Byte-accurate MHTML unpacker tailored for Word/WPS/OA `.doc` files saved as `multipart/related`.
 * Properly handles GBK/GB2312/UTF-8 charsets, quoted-printable/base64, Content-ID & Content-Location
 * (including unquoted src= attributes and VML <v:imagedata>).
 */
export function unpackMhtmlBytes(bytes: Uint8Array): string | null {
  if (!looksLikeMhtmlBytes(bytes)) return null;

  const split = findHeaderBodySplitByte(bytes, 0);
  if (!split) return null;

  const topHeaders = parseMimeHeaders(bytesToLatin1(bytes.subarray(0, split.headerEnd)));
  const topCt = topHeaders.get('content-type') ?? '';
  if (!/multipart\/related/i.test(topCt)) return null;

  const boundary = extractHeaderParam(topCt, 'boundary');
  if (!boundary) return null;

  const delim = `--${boundary}`;
  const parts: RawMimePart[] = [];
  let pos = indexOfAscii(bytes, delim, split.bodyStart);
  let guard = 0;

  while (pos >= 0 && guard < 2048) {
    guard++;
    let partStart = pos + delim.length;
    // Check closing boundary "--"
    if (partStart + 1 < bytes.length && bytes[partStart] === 0x2d && bytes[partStart + 1] === 0x2d) {
      break;
    }
    if (partStart < bytes.length && bytes[partStart] === 0x0d) partStart++;
    if (partStart < bytes.length && bytes[partStart] === 0x0a) partStart++;

    const nextPos = indexOfAscii(bytes, delim, partStart);
    let partEnd = nextPos >= 0 ? nextPos : bytes.length;
    if (partEnd > partStart && bytes[partEnd - 1] === 0x0a) partEnd--;
    if (partEnd > partStart && bytes[partEnd - 1] === 0x0d) partEnd--;

    const partSlice = bytes.subarray(partStart, partEnd);
    const pSplit = findHeaderBodySplitByte(partSlice, 0);
    if (pSplit) {
      const headers = parseMimeHeaders(bytesToLatin1(partSlice.subarray(0, pSplit.headerEnd)));
      parts.push({
        headers,
        bodyBytes: partSlice.subarray(pSplit.bodyStart),
      });
    }
    pos = nextPos;
  }

  let mainHtml = '';
  let mainLocation: string | undefined;
  const assetMap = new Map<string, string>();
  let totalAssetBytes = 0;

  for (const part of parts) {
    const ct = part.headers.get('content-type') ?? 'application/octet-stream';
    const rawMime = ct.split(';')[0].trim().toLowerCase();
    const charset = extractHeaderParam(ct, 'charset');
    const cte = part.headers.get('content-transfer-encoding') ?? '';

    if (!mainHtml && (rawMime === 'text/html' || rawMime === 'application/xhtml+xml')) {
      const decodedBytes = decodePartBodyBytes(part.bodyBytes, cte, MAX_MHTML_HTML_PART_BYTES);
      if (!decodedBytes) continue;
      mainHtml = decodeTextWithDeclaredCharset(decodedBytes, charset);
      mainLocation = part.headers.get('content-location')?.trim();
      continue;
    }

    // Strict raster image MIME whitelist only (blocks XSS Content-Type injection, SVG, and arbitrary CSS-in-src)
    const safeMime = sanitizeImageMime(rawMime);
    if (!safeMime) continue;

    const decodedBytes = decodePartBodyBytes(part.bodyBytes, cte, MAX_SINGLE_IMAGE_BYTES);
    if (!decodedBytes || decodedBytes.byteLength === 0) continue;
    if (totalAssetBytes + decodedBytes.byteLength > MAX_TOTAL_IMAGES_BYTES) continue;
    totalAssetBytes += decodedBytes.byteLength;
    const dataUrl = `data:${safeMime};base64,${bytesToBase64(decodedBytes)}`;
    registerMhtmlAssetKeys(assetMap, part, dataUrl, mainLocation);
  }

  if (!mainHtml) return null;
  if (assetMap.size === 0) return mainHtml;

  const lookupAsset = (rawRef: string): string | undefined => {
    const trimmed = rawRef.trim();
    if (!trimmed) return undefined;
    return assetMap.get(trimmed) ?? assetMap.get(trimmed.toLowerCase());
  };

  // Single-pass O(|html|) replacement for quoted/unquoted src/poster/o:href attributes and CSS url(...)
  let result = mainHtml.replace(
    /(\b(?:src|poster|o:href)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"'=]+))/gi,
    (full, prefix: string, dq?: string, sq?: string, uq?: string) => {
      const rawRef = dq ?? sq ?? uq ?? '';
      const mapped = lookupAsset(rawRef);
      if (!mapped) return full;
      return `${prefix}"${mapped}"`;
    }
  );

  result = result.replace(
    /(url\(\s*)(?:"([^"]*)"|'([^']*)'|([^)\s"']+))(\s*\))/gi,
    (
      full,
      pre: string,
      dq: string | undefined,
      sq: string | undefined,
      uq: string | undefined,
      suf: string
    ) => {
      const rawRef = dq ?? sq ?? uq ?? '';
      const mapped = lookupAsset(rawRef);
      if (!mapped) return full;
      return `${pre}"${mapped}"${suf}`;
    }
  );

  return result;
}

function stripConditionalCommentsLinear(html: string): string {
  // Linear O(N) removal of <!--[if ...]>...<![endif]--> to prevent quadratic backtracking on unclosed comments
  const lower = html.toLowerCase();
  const out: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf('<!--[if', cursor);
    if (start < 0) {
      out.push(html.slice(cursor));
      break;
    }
    const openEnd = html.indexOf(']>', start + 7);
    if (openEnd < 0) {
      out.push(html.slice(cursor));
      break;
    }
    const close = lower.indexOf('<![endif]-->', openEnd + 2);
    if (close < 0) {
      out.push(html.slice(cursor));
      break;
    }

    out.push(html.slice(cursor, start));
    const header = lower.slice(start, openEnd + 2);
    const inner = html.slice(openEnd + 2, close);
    const afterClose = close + '<![endif]-->'.length;

    // Preserve safe raster VML <v:imagedata> ONLY if not followed by downlevel-revealed <![if !vml]>
    if (
      /<!--\[if\s+gte\s+vml\s+1\]>/.test(header) &&
      !/^\s*<!\[if\s+!vml\]>/i.test(html.slice(afterClose, afterClose + 32))
    ) {
      const m = /<v:imagedata\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(inner);
      const src = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
      if (
        src &&
        (/^(?:https?:\/\/)/i.test(src) ||
          /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(src))
      ) {
        out.push(`<img src="${escapeHtml(src)}" alt="文档图片" />`);
      }
    }

    cursor = afterClose;
  }

  return out.join('');
}

/**
 * Strips Microsoft Office conditional comments, embedded XML metadata islands, and junk tags
 * (while preserving visible images inside downlevel-revealed `<![if !vml]>` or VML `<v:imagedata>`).
 */
export function cleanOfficeWordHtml(html: string): string {
  let out = stripConditionalCommentsLinear(html);

  // Unwrap downlevel-revealed markers <![if ...]> and <![endif]> so their inner HTML stays clean
  out = out.replace(/<!\[if\b[^\]]*\]>/gi, '');
  out = out.replace(/<!\[endif\]>/gi, '');

  // Strip Office XML data islands and metadata blocks
  out = out.replace(/<xml\b[^>]*>[\s\S]*?<\/xml>/gi, '');
  out = out.replace(/<o:DocumentProperties\b[^>]*>[\s\S]*?<\/o:DocumentProperties>/gi, '');
  out = out.replace(/<w:WordDocument\b[^>]*>[\s\S]*?<\/w:WordDocument>/gi, '');
  out = out.replace(/<w:LatentStyles\b[^>]*>[\s\S]*?<\/w:LatentStyles>/gi, '');
  out = out.replace(/<m:mathPr\b[^>]*>[\s\S]*?<\/m:mathPr>/gi, '');

  // Clean up <o:p> junk tags
  out = out.replace(/<\/?o:p\b[^>]*>/gi, '');

  return out;
}

/**
 * Strips rigid print-paper inline dimensions (e.g. `width:595pt`, `width:21cm`, huge margins)
 * from top-level Word HTML containers and injects hv-doc-ver + viewport near <head> start
 * and a mobile-responsive override stylesheet before </head>.
 */
export function enhanceWordHtmlForMobile(html: string): string {
  let out = cleanOfficeWordHtml(html);

  // Neutralize rigid page widths in inline styles on body / Section divs
  out = out.replace(
    /(<(?:body|div)\b[^>]*\bstyle\s*=\s*["'])([^"']*)(["'])/gi,
    (_m, pre: string, styleBody: string, suf: string) => {
      const cleaned = styleBody
        .replace(/\b(?:min-)?width\s*:\s*(?:\d+(?:\.\d+)?(?:cm|mm|in|pt|pc)|[5-9]\d{2,}px|\d{4,}px)\s*;?/gi, '')
        .replace(/\bmargin-(?:left|right)\s*:\s*(?:\d+(?:\.\d+)?(?:cm|in)|(?:[4-9]\d|\d{3,})pt)\s*;?/gi, '')
        .replace(/\bpadding-(?:left|right)\s*:\s*(?:\d+(?:\.\d+)?(?:cm|in)|(?:[4-9]\d|\d{3,})pt)\s*;?/gi, '');
      return `${pre}${cleaned}${suf}`;
    }
  );

  // Remove any stale hv-doc-ver meta tag so we always emit current DOC_RENDERER_VERSION near <head> start
  out = out.replace(/<meta\b[^>]*\bname\s*=\s*["']?hv-doc-ver["']?[^>]*>/gi, '');

  const hasViewport = /<meta\b[^>]*name\s*=\s*["']?viewport["']?/i.test(out);
  const headStartMeta =
    `<meta name="hv-doc-ver" content="${DOC_RENDERER_VERSION}" />\n` +
    (hasViewport
      ? ''
      : '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />\n');

  // Insert version & viewport meta right after <head> (within first 1KB even when Word <head> has 50KB <style>)
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headStartMeta}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>\n${headStartMeta}</head>`);
  } else {
    out = `${headStartMeta}${out}`;
  }

  // Insert mobile-fix override <style> right before </head> so it wins cascade over Word's own <style>
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${WORD_HTML_MOBILE_FIX_STYLE}\n</head>`);
  } else if (/<body\b[^>]*>/i.test(out)) {
    out = out.replace(/<body\b[^>]*>/i, (m) => `${WORD_HTML_MOBILE_FIX_STYLE}\n${m}`);
  } else {
    out = `${WORD_HTML_MOBILE_FIX_STYLE}\n${out}`;
  }

  return out;
}
