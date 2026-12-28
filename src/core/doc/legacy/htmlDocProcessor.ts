import { DOC_RENDERER_VERSION, base64ToBytes, bytesToBase64 } from '../format';
import {
  MAX_SINGLE_IMAGE_BYTES,
  MAX_TOTAL_IMAGES_BYTES,
  detectImageMime,
  escapeHtml,
  normalizeEncodingLabel,
  safeDecode,
  sanitizeImageMime,
} from './shared';

const MAX_MHTML_HTML_PART_BYTES = 16 * 1024 * 1024;

const WORD_HTML_DUAL_MODE_STYLE = `<style data-hv-word-html-fix>
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;overflow-x:hidden !important;min-height:100%}
body{min-height:100%}
img{max-width:100% !important;height:auto !important}

/* Native mode: key primarily off html.hv-mode-native so >64KB <head> never clashes with stale body attr */
html.hv-mode-native,html.hv-mode-native body,html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"]{background:#eef2f6 !important;margin:0 !important;padding:0 !important;width:auto !important;max-width:100% !important;min-width:0 !important;overflow-x:hidden !important}
html.hv-mode-native body,html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"]{padding:12px 8px 40px !important}
html.hv-mode-native .hv-wordhtml-slot,html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"] .hv-wordhtml-slot{margin:0 auto !important;overflow:hidden !important;position:relative !important}
html.hv-mode-native .hv-wordhtml-sheet,html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"] .hv-wordhtml-sheet{width:794px !important;min-height:1123px;background:#ffffff !important;padding:64px 72px !important;border-radius:6px;box-shadow:0 2px 10px rgba(15,23,42,0.07);transform-origin:top left !important;color:#18181b;overflow-wrap:break-word}
html.hv-mode-native .hv-wordhtml-sheet div[class*="Section"],html.hv-mode-native .hv-wordhtml-sheet div[class*="WordSection"],html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"] .hv-wordhtml-sheet div[class*="Section"],html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"] .hv-wordhtml-sheet div[class*="WordSection"]{width:auto !important;max-width:100% !important;margin:0 !important;padding:0 !important;background:transparent !important;box-shadow:none !important}
html.hv-mode-native .hv-wordhtml-sheet table,html:not(.hv-mode-mobile) body[data-hv-doc-mode="native"] .hv-wordhtml-sheet table{max-width:100%;border-collapse:collapse}

/* Mobile mode: key primarily off html.hv-mode-mobile for zero-FOUC large-font mobile reflow */
html.hv-mode-mobile,html.hv-mode-mobile body,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"]{background:#f3f4f6 !important;margin:0 !important;width:auto !important;max-width:100% !important;min-width:0 !important;overflow-x:hidden !important}
html.hv-mode-mobile body,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"]{padding:14px 10px 56px !important;color:#18181b;font-size:15.5px;line-height:1.74;word-break:break-word;overflow-wrap:anywhere}
html.hv-mode-mobile .hv-wordhtml-slot,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] .hv-wordhtml-slot{width:auto !important;height:auto !important;margin:0 !important;overflow:visible !important}
html.hv-mode-mobile .hv-wordhtml-sheet,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] .hv-wordhtml-sheet{width:auto !important;max-width:820px !important;min-width:0 !important;min-height:0 !important;margin:0 auto !important;padding:20px 16px 34px !important;background:#ffffff !important;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,0.06),0 6px 20px rgba(0,0,0,0.04);transform:none !important}
html.hv-mode-mobile div[class*="Section"],html.hv-mode-mobile div[class*="WordSection"],html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] div[class*="Section"],html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] div[class*="WordSection"]{width:auto !important;max-width:100% !important;min-width:0 !important;margin:0 auto !important;padding:0 !important;background:transparent !important;box-shadow:none !important}
@media (min-width:640px){html.hv-mode-mobile body,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"]{padding:24px 20px 64px !important;font-size:16px}html.hv-mode-mobile .hv-wordhtml-sheet,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] .hv-wordhtml-sheet{padding:36px 40px 48px !important}}
html.hv-mode-mobile table,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] table{max-width:100% !important;width:auto !important;display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;border-collapse:collapse}
html.hv-mode-mobile td,html.hv-mode-mobile th,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] td,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] th{word-break:break-word}
html.hv-mode-mobile p,html.hv-mode-mobile div,html.hv-mode-mobile li,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] p,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] div,html:not(.hv-mode-native) body[data-hv-doc-mode="mobile"] li{max-width:100% !important}
</style>`;

const WORD_HTML_DUAL_MODE_SCRIPT = `<script data-hv-word-html-engine>
(function(){
  var A4_W = 794;
  var slot = null;
  var sheet = null;
  var ro = null;

  function getMode(){
    var de = document.documentElement;
    if (de && de.classList){
      if (de.classList.contains('hv-mode-mobile')) return 'mobile';
      if (de.classList.contains('hv-mode-native')) return 'native';
    }
    var bm = document.body && document.body.getAttribute('data-hv-doc-mode');
    return bm === 'mobile' ? 'mobile' : 'native';
  }

  function syncModeAttrs(mode){
    var de = document.documentElement;
    if (de && de.classList){
      de.classList.toggle('hv-mode-mobile', mode === 'mobile');
      de.classList.toggle('hv-mode-native', mode !== 'mobile');
    }
    if (document.body) document.body.setAttribute('data-hv-doc-mode', mode);
  }

  function ensureWrapper(){
    if (slot && sheet && slot.parentNode) return;
    if (!document.body) return;
    slot = document.createElement('div');
    slot.className = 'hv-wordhtml-slot';
    sheet = document.createElement('div');
    sheet.className = 'hv-wordhtml-sheet';
    var nodes = Array.prototype.slice.call(document.body.childNodes);
    for (var i = 0; i < nodes.length; i++){
      var n = nodes[i];
      if (n.nodeType === 1 && (n.tagName === 'SCRIPT' || n.tagName === 'STYLE')) continue;
      sheet.appendChild(n);
    }
    slot.appendChild(sheet);
    document.body.insertBefore(slot, document.body.firstChild);
    if (typeof ResizeObserver !== 'undefined'){
      ro = new ResizeObserver(function(){ applyFitScale(); });
      ro.observe(sheet);
    }
  }

  function applyFitScale(){
    if (!slot || !sheet) return;
    if (getMode() !== 'native'){
      slot.style.width = '';
      slot.style.height = '';
      sheet.style.transform = '';
      return;
    }
    if (document.documentElement.dataset.hvZoomed === 'true') return;
    var vw = Math.max(240, (document.documentElement.clientWidth || window.innerWidth || A4_W) - 16);
    var scale = Math.min(1, Math.max(0.25, vw / A4_W));
    sheet.style.transform = scale < 0.999 ? 'scale(' + scale.toFixed(4) + ')' : 'none';
    var naturalH = Math.max(sheet.scrollHeight || 1123, sheet.offsetHeight || 1123);
    slot.style.width = Math.ceil(A4_W * scale) + 'px';
    slot.style.height = Math.ceil(naturalH * scale) + 'px';
  }

  function setMode(nextMode){
    var mode = nextMode === 'mobile' ? 'mobile' : 'native';
    try {
      window.dispatchEvent(new CustomEvent('hv:doc-mode-changed', { detail: { mode: mode } }));
    } catch (_) {}
    var maxScroll = Math.max(1, (document.documentElement.scrollHeight || 1) - (window.innerHeight || 0));
    var ratio = Math.max(0, Math.min(1, (window.scrollY || window.pageYOffset || 0) / maxScroll));
    ensureWrapper();
    syncModeAttrs(mode);
    applyFitScale();
    requestAnimationFrame(function(){
      applyFitScale();
      var newMax = Math.max(0, (document.documentElement.scrollHeight || 0) - (window.innerHeight || 0));
      if (ratio > 0.005 && newMax > 0) window.scrollTo(0, Math.round(ratio * newMax));
    });
  }

  function init(){
    syncModeAttrs(getMode());
    ensureWrapper();
    applyFitScale();
  }

  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
  window.addEventListener('load', applyFitScale);
  window.addEventListener('resize', function(){
    if (document.documentElement.dataset.hvZoomed === 'true') return;
    applyFitScale();
  });
  window.addEventListener('message', function(ev){
    if (ev.source !== window.parent) return;
    var d = ev && ev.data;
    if (d && d.type === 'hv:set-doc-mode' && (d.mode === 'native' || d.mode === 'mobile')){
      setMode(d.mode);
    }
  });
})();
</script>`;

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

    // Strict raster image MIME whitelist + real magic-byte sniffing (blocks XSS Content-Type injection & SVG masquerading as raster)
    const safeMime = sanitizeImageMime(rawMime);
    if (!safeMime) continue;

    const decodedBytes = decodePartBodyBytes(part.bodyBytes, cte, MAX_SINGLE_IMAGE_BYTES);
    if (!decodedBytes || decodedBytes.byteLength === 0) continue;
    const sniffedMime = sanitizeImageMime(detectImageMime(decodedBytes));
    if (!sniffedMime) continue;
    if (totalAssetBytes + decodedBytes.byteLength > MAX_TOTAL_IMAGES_BYTES) continue;
    totalAssetBytes += decodedBytes.byteLength;
    const dataUrl = `data:${sniffedMime};base64,${bytesToBase64(decodedBytes)}`;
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
 * Upgrades full Word-HTML / MHTML `.doc` documents with dual-mode (`native` A4 fit-width +
 * `mobile` responsive large-font reflow) support, `hv:set-doc-mode` live toggling,
 * `hv-doc-ver` version stamping near `<head>` start, and rigid inline paper-width cleanup.
 */
export function enhanceWordHtmlForMobile(html: string): string {
  let out = cleanOfficeWordHtml(html);

  // Neutralize rigid page widths in inline styles on body / Section divs (preserving inner opposite quotes like font-family:'SimSun')
  out = out.replace(
    /(<(?:body|div)\b[^>]*\bstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
    (_m, pre: string, dq?: string, sq?: string) => {
      const quote = dq !== undefined ? '"' : "'";
      const styleBody = dq ?? sq ?? '';
      const cleaned = styleBody
        .replace(/\b(?:min-)?width\s*:\s*(?:\d+(?:\.\d+)?(?:cm|mm|in|pt|pc)|[5-9]\d{2,}px|\d{4,}px)\s*;?/gi, '')
        .replace(/\bmargin-(?:left|right)\s*:\s*(?:\d+(?:\.\d+)?(?:cm|in)|(?:[4-9]\d|\d{3,})pt)\s*;?/gi, '')
        .replace(/\bpadding-(?:left|right)\s*:\s*(?:\d+(?:\.\d+)?(?:cm|in)|(?:[4-9]\d|\d{3,})pt)\s*;?/gi, '');
      return `${pre}${quote}${cleaned}${quote}`;
    }
  );

  // Remove any stale hv-doc-ver meta tag and stale dual-mode tags before re-injecting
  out = out.replace(/<meta\b[^>]*\bname\s*=\s*["']?hv-doc-ver["']?[^>]*>/gi, '');

  // Stamp class="hv-mode-native" on <html> (always within first 1KB for applyDocRenderModeToHtml) and data-hv-doc-mode="native" on <body>
  if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b([^>]*)>/i, (_m, attrs: string) => {
      const cleanedAttrs = attrs.replace(
        /\s*\bdata-hv-doc-mode\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
        ''
      );
      if (/\bclass\s*=\s*["'][^"']*["']/i.test(cleanedAttrs)) {
        const updatedClass = cleanedAttrs.replace(
          /(\bclass\s*=\s*["'])([^"']*)(["'])/i,
          (_cm, p: string, cls: string, s: string) => {
            const stripped = cls.replace(/\bhv-mode-(?:native|mobile)\b/g, '').trim();
            return `${p}${stripped ? `${stripped} ` : ''}hv-mode-native${s}`;
          }
        );
        return `<html${updatedClass}>`;
      }
      return `<html${cleanedAttrs} class="hv-mode-native">`;
    });
  }
  if (/<body\b[^>]*>/i.test(out)) {
    out = out.replace(/<body\b([^>]*)>/i, (_m, attrs: string) => {
      const cleanedAttrs = attrs
        .replace(/\s*\bdata-hv-doc-mode\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/\s*\bdata-hv-doc-ver\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      return `<body${cleanedAttrs} data-hv-doc-mode="native" data-hv-doc-ver="${DOC_RENDERER_VERSION}">`;
    });
  }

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

  // Insert dual-mode override <style> right before </head> so it wins cascade over Word's own <style>
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${WORD_HTML_DUAL_MODE_STYLE}\n</head>`);
  } else if (/<body\b[^>]*>/i.test(out)) {
    out = out.replace(/<body\b[^>]*>/i, (m) => `${WORD_HTML_DUAL_MODE_STYLE}\n${m}`);
  } else {
    out = `${WORD_HTML_DUAL_MODE_STYLE}\n${out}`;
  }

  // Insert dual-mode fit-scale & postMessage toggle engine before </body>
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `${WORD_HTML_DUAL_MODE_SCRIPT}\n</body>`);
  } else {
    out = `${out}\n${WORD_HTML_DUAL_MODE_SCRIPT}`;
  }

  return out;
}
