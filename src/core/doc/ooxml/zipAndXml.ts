// Zero-dependency ZIP reader, lightweight XML parser, and security/color helpers for OOXML.

export const MAX_ZIP_ENTRIES = 4096;
export const MAX_ZIP_META_XML_BYTES = 256 * 1024;
export const MAX_ZIP_STYLES_XML_BYTES = 2 * 1024 * 1024;
export const MAX_ZIP_DOC_XML_BYTES = 16 * 1024 * 1024;
export const MAX_EMBEDDED_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_TOTAL_EMBEDDED_IMAGES_BYTES = 20 * 1024 * 1024;
export const MAX_EMBEDDED_IMAGES_COUNT = 80;
export const MAX_XML_DEPTH = 256;
export const MAX_XML_NODES = 250_000;
export const MAX_OMML_RENDER_DEPTH = 128;

const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

// Private-use sentinel stripped from raw XML text before parsing so user input cannot spoof it.
export const HV_TAB_MARKER = '\uE000HV_TAB\uE001';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
    (full, entity: string) => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) && code > 0 && code < 0x110000
              ? String.fromCodePoint(code)
              : '';
          }
          if (entity.startsWith('#')) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) && code > 0 && code < 0x110000
              ? String.fromCodePoint(code)
              : '';
          }
          return full;
        }
      }
    }
  );
}

export function stripTabSentinels(text: string): string {
  if (!text.includes('\uE000') && !text.includes('\uE001')) return text;
  return text.replace(/[\uE000\uE001]/g, '');
}

export function normalizeSafeImageMime(rawMime?: string): string | null {
  if (!rawMime) return null;
  const cleaned = rawMime.split(';')[0].trim().toLowerCase();
  if (cleaned === 'image/jpg' || cleaned === 'image/pjpeg') return 'image/jpeg';
  if (cleaned === 'image/x-ms-bmp') return 'image/bmp';
  return SAFE_IMAGE_MIMES.has(cleaned) ? cleaned : null;
}

export function detectSafeImageMimeFromBytes(bytes: Uint8Array, pathHint?: string): string | null {
  if (bytes.length < 4) return null;
  // Reject SVG / XML masquerading as image
  const headStr = new TextDecoder('ascii', { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.length, 64)))
    .trimStart()
    .toLowerCase();
  if (
    headStr.startsWith('<svg') ||
    headStr.startsWith('<?xml') ||
    headStr.startsWith('<!doctype svg')
  ) {
    return null;
  }

  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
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
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }

  if (pathHint) {
    const lower = pathHint.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.bmp')) return 'image/bmp';
  }
  return null;
}

export function isSafeHref(rawHref: string): boolean {
  const trimmed = rawHref.trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return false;
  if (/^(?:https?:\/\/|mailto:)/i.test(trimmed)) return true;
  if (/^#[A-Za-z0-9_.:-]+$/.test(trimmed)) return true;
  return false;
}

export function normalizeHexColor(val?: string | null): string | null {
  if (!val) return null;
  const cleaned = val.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

export function hexRelativeLuminance(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function byteToHex2(n: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(n)));
  return clamped.toString(16).padStart(2, '0');
}

/**
 * Applies OOXML themeTint (blend toward #ffffff) and themeShade (blend toward #000000).
 * Both values are 2-digit hex strings ("00".."FF") per ECMA-376 ST_UcharHexNumber.
 * "FF" means unchanged; "00" means pure white (tint) or pure black (shade).
 */
export function applyThemeTintShade(
  baseHex: string,
  tintHex?: string | null,
  shadeHex?: string | null
): string {
  const safeBase = normalizeHexColor(baseHex);
  if (!safeBase) return baseHex;
  let r = Number.parseInt(safeBase.slice(1, 3), 16);
  let g = Number.parseInt(safeBase.slice(3, 5), 16);
  let b = Number.parseInt(safeBase.slice(5, 7), 16);

  if (tintHex && /^[0-9a-fA-F]{2}$/.test(tintHex.trim())) {
    const tint = Number.parseInt(tintHex.trim(), 16) / 255;
    r = r * tint + 255 * (1 - tint);
    g = g * tint + 255 * (1 - tint);
    b = b * tint + 255 * (1 - tint);
  }
  if (shadeHex && /^[0-9a-fA-F]{2}$/.test(shadeHex.trim())) {
    const shade = Number.parseInt(shadeHex.trim(), 16) / 255;
    r = r * shade;
    g = g * shade;
    b = b * shade;
  }

  return `#${byteToHex2(r)}${byteToHex2(g)}${byteToHex2(b)}`;
}

export function sanitizeFontFamilyName(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f<>;"'(){}\\/]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  if (!cleaned) return null;
  if (!/^[A-Za-z0-9\u4e00-\u9fff\u3000-\u303f\u3040-\u30ff\uac00-\ud7af\s._+-]+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function formatCssNum(num: number, decimals = 2): string {
  if (!Number.isFinite(num)) return '0';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(num * factor) / factor;
  return String(rounded);
}

// ============================================================================
// Lightweight Zero-Dependency ZIP Reader (with ZIP-bomb guards)
// ============================================================================

export interface ZipEntryMeta {
  method: number;
  compSize: number;
  uncompSize: number;
  localHeaderOffset: number;
}

export type ZipEntryIndex = Map<string, ZipEntryMeta>;

export function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

async function inflateRawBytes(
  compressed: Uint8Array,
  maxOutputBytes: number
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let writer: WritableStreamDefaultWriter<BufferSource> | null = null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const activeWriter = ds.writable.getWriter();
    writer = activeWriter;
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    void activeWriter
      .write(copy)
      .then(() => activeWriter.close())
      .catch(() => {});
    const activeReader = ds.readable.getReader();
    reader = activeReader;
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await activeReader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxOutputBytes) {
          void activeReader.cancel().catch(() => {});
          void activeWriter.abort().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    if (reader) void reader.cancel().catch(() => {});
    if (writer) void writer.abort().catch(() => {});
    return null;
  }
}

export function parseZipCentralDirectory(bytes: Uint8Array): ZipEntryIndex | null {
  if (!isZipBytes(bytes) || bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.length - 65_557);
  let eocdOffset = -1;
  let fallbackEocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const cdSizeCandidate = view.getUint32(i + 12, true);
      const cdOffsetCandidate = view.getUint32(i + 16, true);
      const commentLen = view.getUint16(i + 20, true);
      if (cdOffsetCandidate + cdSizeCandidate <= bytes.length) {
        if (i + 22 + commentLen === bytes.length) {
          eocdOffset = i;
          break;
        }
        if (fallbackEocdOffset === -1) {
          fallbackEocdOffset = i;
        }
      }
    }
  }
  if (eocdOffset === -1) eocdOffset = fallbackEocdOffset;
  if (eocdOffset === -1) return null;

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) return null;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const index: ZipEntryIndex = new Map();
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let count = 0;

  while (cursor + 46 <= cdEnd && count < MAX_ZIP_ENTRIES) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > cdEnd) break;

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const entryName = decoder
      .decode(nameBytes)
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .toLowerCase();

    if (entryName && !index.has(entryName)) {
      index.set(entryName, { method, compSize, uncompSize, localHeaderOffset });
    }
    count++;
    cursor = nextCursor;
  }

  return index;
}

export async function readZipEntryBytes(
  bytes: Uint8Array,
  index: ZipEntryIndex,
  targetEntryLower: string,
  maxOutputBytes: number
): Promise<Uint8Array | null> {
  const normalized = targetEntryLower.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  const meta = index.get(normalized);
  if (!meta) return null;
  if (meta.uncompSize > maxOutputBytes) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (meta.localHeaderOffset + 30 > bytes.length) return null;
  if (view.getUint32(meta.localHeaderOffset, true) !== 0x04034b50) return null;

  const localNameLen = view.getUint16(meta.localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(meta.localHeaderOffset + 28, true);
  const dataStart = meta.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + meta.compSize;
  if (dataEnd > bytes.length) return null;

  const entryData = bytes.subarray(dataStart, dataEnd);
  if (meta.method === 0) {
    if (entryData.byteLength > maxOutputBytes) return null;
    return entryData;
  }
  if (meta.method === 8) {
    return inflateRawBytes(entryData, maxOutputBytes);
  }
  return null;
}

export async function readZipEntryUtf8(
  bytes: Uint8Array,
  index: ZipEntryIndex,
  targetEntryLower: string,
  maxOutputBytes: number
): Promise<string | null> {
  const raw = await readZipEntryBytes(bytes, index, targetEntryLower, maxOutputBytes);
  if (!raw) return null;
  return new TextDecoder('utf-8', { fatal: false }).decode(raw);
}

export function resolveWordRelativePath(baseDir: string, target: string): string {
  const raw = target.replace(/\\/g, '/').trim();
  let decoded = raw;
  if (raw.includes('%')) {
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
  }
  const combined = decoded.startsWith('/')
    ? decoded.replace(/^\/+/, '')
    : baseDir
      ? `${baseDir}/${decoded}`
      : decoded;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/').toLowerCase();
}

export function dirNameOfPath(partPath: string): string {
  const idx = partPath.lastIndexOf('/');
  return idx === -1 ? '' : partPath.slice(0, idx);
}

export function relsPathForPart(partPath: string): string {
  const idx = partPath.lastIndexOf('/');
  if (idx === -1) return `_rels/${partPath}.rels`;
  const dir = partPath.slice(0, idx);
  const file = partPath.slice(idx + 1);
  return `${dir}/_rels/${file}.rels`;
}

// ============================================================================
// Lightweight Zero-Dependency XML Tree Parser
// ============================================================================

export interface XmlNode {
  tag: string;
  local: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

export function localNameOf(tag: string): string {
  const idx = tag.indexOf(':');
  return idx === -1 ? tag : tag.slice(idx + 1);
}

export function parseXml(xml: string): XmlNode | null {
  const root: XmlNode = { tag: '#root', local: '#root', attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const len = xml.length;
  let pos = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  let nodeCount = 0;

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      if (pos < len) {
        const text = stripTabSentinels(decodeXmlEntities(xml.slice(pos)));
        if (text) stack[stack.length - 1].children.push(text);
      }
      break;
    }

    if (lt > pos) {
      const text = stripTabSentinels(decodeXmlEntities(xml.slice(pos, lt)));
      if (text) stack[stack.length - 1].children.push(text);
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      pos = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const data = stripTabSentinels(end === -1 ? xml.slice(lt + 9) : xml.slice(lt + 9, end));
      if (data) stack[stack.length - 1].children.push(data);
      pos = end === -1 ? len : end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      pos = end === -1 ? len : end + 2;
      continue;
    }

    // DOCTYPE / declaration <! ... >
    if (xml.startsWith('<!', lt)) {
      let cur = lt + 2;
      let bracketDepth = 0;
      let quote = 0;
      while (cur < len) {
        const ch = xml.charCodeAt(cur);
        if (quote !== 0) {
          if (ch === quote) quote = 0;
        } else if (ch === 34 || ch === 39) {
          quote = ch;
        } else if (ch === 91) {
          bracketDepth++;
        } else if (ch === 93 && bracketDepth > 0) {
          bracketDepth--;
        } else if (ch === 62 && bracketDepth === 0) {
          break;
        }
        cur++;
      }
      pos = cur < len ? cur + 1 : len;
      continue;
    }

    // Closing tag </name>
    if (xml.charCodeAt(lt + 1) === 47) {
      const gt = xml.indexOf('>', lt + 2);
      if (gt === -1) break;
      const closeTag = xml.slice(lt + 2, gt).trim();
      const closeLocal = localNameOf(closeTag);
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag || stack[s].local === closeLocal) {
          stack.length = s;
          break;
        }
      }
      pos = gt + 1;
      continue;
    }

    // Opening or self-closing tag
    let cur = lt + 1;
    while (cur < len && !/[\s/>]/.test(xml[cur])) cur++;
    const tag = xml.slice(lt + 1, cur);
    if (!tag) {
      pos = lt + 1;
      continue;
    }

    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (cur < len) {
      while (cur < len && /\s/.test(xml[cur])) cur++;
      if (cur >= len) break;
      const ch = xml.charCodeAt(cur);
      if (ch === 62) {
        cur++;
        break;
      }
      if (ch === 47 && xml.charCodeAt(cur + 1) === 62) {
        selfClosing = true;
        cur += 2;
        break;
      }

      const nameStart = cur;
      while (cur < len && !/[\s=/>]/.test(xml[cur])) cur++;
      const attrName = xml.slice(nameStart, cur);
      if (!attrName) {
        cur++;
        continue;
      }

      while (cur < len && /\s/.test(xml[cur])) cur++;
      let attrVal = '';
      if (xml.charCodeAt(cur) === 61) {
        cur++;
        while (cur < len && /\s/.test(xml[cur])) cur++;
        const q = xml.charCodeAt(cur);
        if (q === 34 || q === 39) {
          cur++;
          const valStart = cur;
          const endQ = xml.indexOf(String.fromCharCode(q), cur);
          if (endQ === -1) {
            attrVal = decodeXmlEntities(xml.slice(valStart));
            cur = len;
          } else {
            attrVal = decodeXmlEntities(xml.slice(valStart, endQ));
            cur = endQ + 1;
          }
        } else {
          const valStart = cur;
          while (cur < len && !/[\s/>]/.test(xml[cur])) cur++;
          attrVal = decodeXmlEntities(xml.slice(valStart, cur));
        }
      }
      attrs[attrName] = attrVal;
    }

    if (nodeCount < MAX_XML_NODES) {
      nodeCount++;
      const node: XmlNode = {
        tag,
        local: localNameOf(tag),
        attrs,
        children: [],
      };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing && stack.length < MAX_XML_DEPTH) {
        stack.push(node);
      }
    }

    pos = cur;
  }

  for (const child of root.children) {
    if (typeof child !== 'string') return child;
  }
  return null;
}

export function isXmlNode(child: XmlNode | string): child is XmlNode {
  return typeof child !== 'string';
}

export function findChild(node: XmlNode | null | undefined, local: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.local === local) return ch;
  }
  return undefined;
}

export function findChildren(node: XmlNode | null | undefined, local: string): XmlNode[] {
  if (!node) return [];
  const out: XmlNode[] = [];
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.local === local) out.push(ch);
  }
  return out;
}

export function findDescendant(
  node: XmlNode | null | undefined,
  local: string
): XmlNode | undefined {
  if (!node) return undefined;
  for (const ch of node.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.local === local) return ch;
    const nested = findDescendant(ch, local);
    if (nested) return nested;
  }
  return undefined;
}

export function getAttr(node: XmlNode | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  if (Object.prototype.hasOwnProperty.call(node.attrs, name)) {
    return node.attrs[name];
  }
  const targetLocal = localNameOf(name);
  for (const key of Object.keys(node.attrs)) {
    if (localNameOf(key) === targetLocal) {
      return node.attrs[key];
    }
  }
  return undefined;
}

export function parseXmlToggle(node: XmlNode | undefined): boolean | undefined {
  if (!node) return undefined;
  const val = getAttr(node, 'val');
  if (val === undefined) return true;
  const lower = val.trim().toLowerCase();
  if (lower === '0' || lower === 'false' || lower === 'off' || lower === 'none') {
    return false;
  }
  return true;
}

export function collectPlainText(node: XmlNode): string {
  const parts: string[] = [];
  const walk = (n: XmlNode): void => {
    for (const ch of n.children) {
      if (typeof ch === 'string') {
        parts.push(ch);
      } else {
        walk(ch);
      }
    }
  };
  walk(node);
  return parts.join('');
}
