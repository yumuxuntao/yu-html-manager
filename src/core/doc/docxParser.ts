import { bytesToBase64, wrapDocumentBodyHtml } from './format';

export interface ParsedOfficeDocument {
  html: string;
  title?: string;
  excerpt: string;
  searchText: string;
  metadataText?: string;
}

interface MammothImage {
  contentType?: string;
  readAsBase64String?: () => Promise<string>;
  read?: (encoding?: string) => Promise<string | Uint8Array>;
}

interface MammothConvertOptions {
  styleMap?: string[];
  convertImage?: unknown;
}

interface MammothBrowserApi {
  convertToHtml(
    input: { arrayBuffer: ArrayBuffer },
    options?: MammothConvertOptions
  ): Promise<{ value: string; messages?: unknown[] }>;
  images?: {
    imgElement: (
      handler: (image: MammothImage) => Promise<Record<string, string>>
    ) => unknown;
  };
}

let mammothPromise: Promise<MammothBrowserApi> | null = null;

async function loadMammoth(): Promise<MammothBrowserApi> {
  if (!mammothPromise) {
    mammothPromise = (async () => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const mod = await import('mammoth/mammoth.browser.min.js');
          const candidate =
            (mod as unknown as { default?: MammothBrowserApi }).default ??
            (mod as unknown as MammothBrowserApi);
          if (candidate && typeof candidate.convertToHtml === 'function') {
            return candidate;
          }
          const winMammoth = (globalThis as unknown as { mammoth?: MammothBrowserApi }).mammoth;
          if (winMammoth && typeof winMammoth.convertToHtml === 'function') {
            return winMammoth;
          }
          throw new Error('DOCX 解析引擎加载失败');
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('DOCX 解析引擎加载失败');
    })().catch((err) => {
      mammothPromise = null;
      throw err;
    });
  }
  return mammothPromise;
}

// ============================================================================
// Constants & Security Guards
// ============================================================================

const MAX_ZIP_ENTRIES = 4096;
const MAX_ZIP_META_XML_BYTES = 256 * 1024;
const MAX_ZIP_STYLES_XML_BYTES = 2 * 1024 * 1024;
const MAX_ZIP_DOC_XML_BYTES = 16 * 1024 * 1024;
const MAX_EMBEDDED_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_EMBEDDED_IMAGES_BYTES = 20 * 1024 * 1024;
const MAX_EMBEDDED_IMAGES_COUNT = 80;
const MAX_XML_DEPTH = 256;
const MAX_XML_NODES = 250_000;
const MAX_OMML_RENDER_DEPTH = 128;

const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

const MAMMOTH_STYLE_MAP: string[] = [
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='标题 5'] => h5:fresh",
  "p[style-name='标题 6'] => h6:fresh",
  "p[style-name='标题1'] => h1:fresh",
  "p[style-name='标题2'] => h2:fresh",
  "p[style-name='标题3'] => h3:fresh",
  "p[style-name='标题4'] => h4:fresh",
  "p[style-name='标题5'] => h5:fresh",
  "p[style-name='标题6'] => h6:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h5:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
  "p[style-name='heading 1'] => h1:fresh",
  "p[style-name='heading 2'] => h2:fresh",
  "p[style-name='heading 3'] => h3:fresh",
  "p[style-name='heading 4'] => h4:fresh",
  "p[style-name='heading 5'] => h5:fresh",
  "p[style-name='heading 6'] => h6:fresh",
  "p[style-name='1'] => h1:fresh",
  "p[style-name='2'] => h2:fresh",
  "p[style-name='3'] => h3:fresh",
  "p[style-name='4'] => h4:fresh",
  "p[style-name='5'] => h5:fresh",
  "p[style-name='6'] => h6:fresh",
  'p.Heading1 => h1:fresh',
  'p.Heading2 => h2:fresh',
  'p.Heading3 => h3:fresh',
  'p.Heading4 => h4:fresh',
  'p.Heading5 => h5:fresh',
  'p.Heading6 => h6:fresh',
  "p[style-name='Title'] => h1.hv-doc-title:fresh",
  "p[style-name='标题'] => h1.hv-doc-title:fresh",
  'p.Title => h1.hv-doc-title:fresh',
  "p[style-name='Subtitle'] => p.hv-doc-subtitle:fresh",
  "p[style-name='副标题'] => p.hv-doc-subtitle:fresh",
  'p.Subtitle => p.hv-doc-subtitle:fresh',
  "p[style-name='TOC Heading'] => h2:fresh",
  "p[style-name='目录标题'] => h2:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='引用'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote.hv-quote-intense:fresh",
  "p[style-name='明显引用'] => blockquote.hv-quote-intense:fresh",
  "p[style-name='Code'] => pre.hv-code-block:fresh",
  "p[style-name='Source Code'] => pre.hv-code-block:fresh",
  "r[style-name='Code Char'] => code",
  "r[style-name='Verbatim Char'] => code",
  'u => u',
  'strike => s',
];

const HIGHLIGHT_COLOR_MAP: Record<string, { bg: string; fg?: string }> = {
  yellow: { bg: '#fef08a' },
  green: { bg: '#bbf7d0' },
  cyan: { bg: '#a5f3fc' },
  magenta: { bg: '#f5d0fe' },
  blue: { bg: '#bfdbfe' },
  red: { bg: '#fecaca' },
  darkblue: { bg: '#1e3a8a', fg: '#ffffff' },
  darkcyan: { bg: '#155e75', fg: '#ffffff' },
  darkgreen: { bg: '#166534', fg: '#ffffff' },
  darkmagenta: { bg: '#6b21a8', fg: '#ffffff' },
  darkred: { bg: '#991b1b', fg: '#ffffff' },
  darkyellow: { bg: '#a16207', fg: '#ffffff' },
  darkgray: { bg: '#52525b', fg: '#ffffff' },
  lightgray: { bg: '#e4e4e7' },
  black: { bg: '#18181b', fg: '#ffffff' },
};

const ACCENT_MARK_MAP: Record<string, string> = {
  '\u20d7': '→',
  '\u20d6': '←',
  '\u20e1': '↔',
  '\u0302': '^',
  '\u0304': '¯',
  '\u0305': '¯',
  '\u0303': '~',
  '\u0307': '·',
  '\u0308': '¨',
  '\u0301': '´',
  '\u0300': '`',
  '\u030c': 'ˇ',
  '\u0306': '˘',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeXmlEntities(text: string): string {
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

function normalizeSafeImageMime(rawMime?: string): string | null {
  if (!rawMime) return null;
  const cleaned = rawMime.split(';')[0].trim().toLowerCase();
  if (cleaned === 'image/jpg' || cleaned === 'image/pjpeg') return 'image/jpeg';
  if (cleaned === 'image/x-ms-bmp') return 'image/bmp';
  return SAFE_IMAGE_MIMES.has(cleaned) ? cleaned : null;
}

function detectSafeImageMimeFromBytes(bytes: Uint8Array, pathHint?: string): string | null {
  if (bytes.length < 4) return null;
  // Reject SVG / XML masquerading as image
  const headStr = new TextDecoder('ascii', { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.length, 64)))
    .trimStart()
    .toLowerCase();
  if (headStr.startsWith('<svg') || headStr.startsWith('<?xml') || headStr.startsWith('<!doctype svg')) {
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

function isSafeHref(rawHref: string): boolean {
  const trimmed = rawHref.trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return false;
  if (/^(?:https?:\/\/|mailto:)/i.test(trimmed)) return true;
  if (/^#[A-Za-z0-9_.:-]+$/.test(trimmed)) return true;
  return false;
}

function normalizeHexColor(val?: string | null): string | null {
  if (!val) return null;
  const cleaned = val.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

function hexRelativeLuminance(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// ============================================================================
// Lightweight Zero-Dependency ZIP Reader (with ZIP-bomb guards)
// ============================================================================

interface ZipEntryMeta {
  method: number;
  compSize: number;
  uncompSize: number;
  localHeaderOffset: number;
}

type ZipEntryIndex = Map<string, ZipEntryMeta>;

function isZipBytes(bytes: Uint8Array): boolean {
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
    void activeWriter.write(copy).then(() => activeWriter.close()).catch(() => {});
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

function parseZipCentralDirectory(bytes: Uint8Array): ZipEntryIndex | null {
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

async function readZipEntryBytes(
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

async function readZipEntryUtf8(
  bytes: Uint8Array,
  index: ZipEntryIndex,
  targetEntryLower: string,
  maxOutputBytes: number
): Promise<string | null> {
  const raw = await readZipEntryBytes(bytes, index, targetEntryLower, maxOutputBytes);
  if (!raw) return null;
  return new TextDecoder('utf-8', { fatal: false }).decode(raw);
}

function resolveWordRelativePath(baseDir: string, target: string): string {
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

// ============================================================================
// Lightweight Zero-Dependency XML Tree Parser
// ============================================================================

interface XmlNode {
  tag: string;
  local: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

function localNameOf(tag: string): string {
  const idx = tag.indexOf(':');
  return idx === -1 ? tag : tag.slice(idx + 1);
}

function parseXml(xml: string): XmlNode | null {
  const root: XmlNode = { tag: '#root', local: '#root', attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const len = xml.length;
  let pos = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  let nodeCount = 0;

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      if (pos < len) {
        const text = decodeXmlEntities(xml.slice(pos));
        if (text) stack[stack.length - 1].children.push(text);
      }
      break;
    }

    if (lt > pos) {
      const text = decodeXmlEntities(xml.slice(pos, lt));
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
      const data = end === -1 ? xml.slice(lt + 9) : xml.slice(lt + 9, end);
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

function isXmlNode(child: XmlNode | string): child is XmlNode {
  return typeof child !== 'string';
}

function findChild(node: XmlNode | null | undefined, local: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.local === local) return ch;
  }
  return undefined;
}

function findChildren(node: XmlNode | null | undefined, local: string): XmlNode[] {
  if (!node) return [];
  const out: XmlNode[] = [];
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.local === local) out.push(ch);
  }
  return out;
}

function findDescendant(node: XmlNode | null | undefined, local: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const ch of node.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.local === local) return ch;
    const nested = findDescendant(ch, local);
    if (nested) return nested;
  }
  return undefined;
}

function getAttr(node: XmlNode | null | undefined, name: string): string | undefined {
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

function parseXmlToggle(node: XmlNode | undefined): boolean | undefined {
  if (!node) return undefined;
  const val = getAttr(node, 'val');
  if (val === undefined) return true;
  const lower = val.trim().toLowerCase();
  if (lower === '0' || lower === 'false' || lower === 'off' || lower === 'none') {
    return false;
  }
  return true;
}

function collectPlainText(node: XmlNode): string {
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

// ============================================================================
// OOXML Auxiliary Parsers (rels, styles, numbering)
// ============================================================================

interface RelEntry {
  target: string;
  type: string;
  external: boolean;
}

interface RunFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  vertAlign?: 'superscript' | 'subscript';
  color?: string;
  highlightBg?: string;
  highlightFg?: string;
  fontSizePt?: number;
  isCode?: boolean;
}

interface StyleDef {
  id: string;
  name?: string;
  type?: string;
  basedOn?: string;
  outlineLvl?: number;
  jc?: string;
  numId?: string;
  ilvl?: number;
  rPr?: RunFormat;
}

interface NumberingLevel {
  ordered: boolean;
  listStyleType?: string;
}

function parseRelsXml(xml: string | null): Map<string, RelEntry> {
  const map = new Map<string, RelEntry>();
  if (!xml) return map;
  const root = parseXml(xml);
  if (!root) return map;
  for (const rel of findChildren(root, 'Relationship')) {
    const id = getAttr(rel, 'Id');
    const target = getAttr(rel, 'Target');
    const type = getAttr(rel, 'Type') ?? '';
    const targetMode = (getAttr(rel, 'TargetMode') ?? '').toLowerCase();
    if (id && target) {
      map.set(id, {
        target,
        type,
        external: targetMode === 'external',
      });
    }
  }
  return map;
}

function parseRunPropsNode(rPrNode: XmlNode | undefined): RunFormat {
  const fmt: RunFormat = {};
  if (!rPrNode) return fmt;

  const b = parseXmlToggle(findChild(rPrNode, 'b'));
  if (b !== undefined) fmt.bold = b;

  const i = parseXmlToggle(findChild(rPrNode, 'i'));
  if (i !== undefined) fmt.italic = i;

  const uNode = findChild(rPrNode, 'u');
  if (uNode) {
    const uVal = (getAttr(uNode, 'val') ?? 'single').trim().toLowerCase();
    fmt.underline = uVal !== 'none';
  }

  const strike = parseXmlToggle(findChild(rPrNode, 'strike'));
  const dstrike = parseXmlToggle(findChild(rPrNode, 'dstrike'));
  if (strike !== undefined) fmt.strike = strike;
  if (dstrike === true) fmt.strike = true;

  const vert = getAttr(findChild(rPrNode, 'vertAlign'), 'val')?.toLowerCase();
  if (vert === 'superscript' || vert === 'subscript') {
    fmt.vertAlign = vert;
  }

  const colorVal = getAttr(findChild(rPrNode, 'color'), 'val');
  const safeColor = normalizeHexColor(colorVal);
  if (safeColor) fmt.color = safeColor;

  const hlVal = getAttr(findChild(rPrNode, 'highlight'), 'val')?.trim().toLowerCase();
  if (hlVal && HIGHLIGHT_COLOR_MAP[hlVal]) {
    fmt.highlightBg = HIGHLIGHT_COLOR_MAP[hlVal].bg;
    if (HIGHLIGHT_COLOR_MAP[hlVal].fg) {
      fmt.highlightFg = HIGHLIGHT_COLOR_MAP[hlVal].fg;
    }
  } else {
    const shdFill = normalizeHexColor(getAttr(findChild(rPrNode, 'shd'), 'fill'));
    if (shdFill && shdFill !== '#ffffff') {
      fmt.highlightBg = shdFill;
      if (hexRelativeLuminance(shdFill) < 0.28) {
        fmt.highlightFg = '#ffffff';
      }
    }
  }

  const szRaw = getAttr(findChild(rPrNode, 'sz'), 'val');
  if (szRaw) {
    const halfPts = Number.parseInt(szRaw, 10);
    if (Number.isFinite(halfPts) && halfPts >= 12 && halfPts <= 144) {
      fmt.fontSizePt = halfPts / 2;
    }
  }

  const rStyle = getAttr(findChild(rPrNode, 'rStyle'), 'val')?.toLowerCase() ?? '';
  if (rStyle.includes('code') || rStyle.includes('verbatim')) {
    fmt.isCode = true;
  }

  return fmt;
}

function mergeRunFormat(base: RunFormat, override: RunFormat): RunFormat {
  return {
    bold: override.bold ?? base.bold,
    italic: override.italic ?? base.italic,
    underline: override.underline ?? base.underline,
    strike: override.strike ?? base.strike,
    vertAlign: override.vertAlign ?? base.vertAlign,
    color: override.color ?? base.color,
    highlightBg: override.highlightBg ?? base.highlightBg,
    highlightFg: override.highlightFg ?? base.highlightFg,
    fontSizePt: override.fontSizePt ?? base.fontSizePt,
    isCode: override.isCode ?? base.isCode,
  };
}

function parseStylesXml(xml: string | null): Map<string, StyleDef> {
  const map = new Map<string, StyleDef>();
  if (!xml) return map;
  const root = parseXml(xml);
  if (!root) return map;

  for (const styleNode of findChildren(root, 'style')) {
    const id = getAttr(styleNode, 'styleId');
    if (!id) continue;
    const type = getAttr(styleNode, 'type');
    const name = getAttr(findChild(styleNode, 'name'), 'val');
    const basedOn = getAttr(findChild(styleNode, 'basedOn'), 'val');
    const pPr = findChild(styleNode, 'pPr');
    const rPrNode = findChild(styleNode, 'rPr');

    let outlineLvl: number | undefined;
    const outRaw = getAttr(findChild(pPr, 'outlineLvl'), 'val');
    if (outRaw !== undefined) {
      const parsed = Number.parseInt(outRaw, 10);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 5) {
        outlineLvl = parsed;
      }
    }

    const jc = getAttr(findChild(pPr, 'jc'), 'val')?.toLowerCase();
    const numPr = findChild(pPr, 'numPr');
    const numId = getAttr(findChild(numPr, 'numId'), 'val');
    const ilvlRaw = getAttr(findChild(numPr, 'ilvl'), 'val');
    const ilvl = ilvlRaw !== undefined ? Number.parseInt(ilvlRaw, 10) : undefined;

    const rPr = rPrNode ? parseRunPropsNode(rPrNode) : undefined;

    map.set(id, {
      id,
      name,
      type,
      basedOn,
      outlineLvl,
      jc,
      numId,
      ilvl: Number.isFinite(ilvl) ? ilvl : undefined,
      rPr,
    });
  }

  return map;
}

function parseNumberingXml(xml: string | null): Map<string, Map<number, NumberingLevel>> {
  const result = new Map<string, Map<number, NumberingLevel>>();
  if (!xml) return result;
  const root = parseXml(xml);
  if (!root) return result;

  const abstractMap = new Map<string, Map<number, NumberingLevel>>();
  for (const absNode of findChildren(root, 'abstractNum')) {
    const absId = getAttr(absNode, 'abstractNumId');
    if (!absId) continue;
    const levels = new Map<number, NumberingLevel>();
    for (const lvlNode of findChildren(absNode, 'lvl')) {
      const ilvl = Number.parseInt(getAttr(lvlNode, 'ilvl') ?? '0', 10);
      if (!Number.isFinite(ilvl)) continue;
      const numFmt = (getAttr(findChild(lvlNode, 'numFmt'), 'val') ?? 'decimal').toLowerCase();
      if (numFmt === 'bullet' || numFmt === 'none') {
        levels.set(ilvl, { ordered: false });
      } else {
        let listStyleType: string | undefined;
        if (numFmt === 'lowerletter') listStyleType = 'lower-alpha';
        else if (numFmt === 'upperletter') listStyleType = 'upper-alpha';
        else if (numFmt === 'lowerroman') listStyleType = 'lower-roman';
        else if (numFmt === 'upperroman') listStyleType = 'upper-roman';
        else if (numFmt.includes('chinese') || numFmt.includes('ideograph')) {
          listStyleType = 'cjk-ideographic';
        }
        levels.set(ilvl, { ordered: true, listStyleType });
      }
    }
    abstractMap.set(absId, levels);
  }

  for (const numNode of findChildren(root, 'num')) {
    const numId = getAttr(numNode, 'numId');
    const absId = getAttr(findChild(numNode, 'abstractNumId'), 'val');
    if (numId && absId && abstractMap.has(absId)) {
      result.set(numId, abstractMap.get(absId)!);
    }
  }

  return result;
}

type SemanticBlockKind =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; className?: string }
  | { kind: 'subtitle' }
  | { kind: 'quote'; intense?: boolean }
  | { kind: 'code' }
  | { kind: 'paragraph' };

function matchHeadingFromLabel(rawLabel?: string): SemanticBlockKind | null {
  if (!rawLabel) return null;
  const label = rawLabel.trim();
  const lower = label.toLowerCase();

  if (lower === 'title' || label === '标题') {
    return { kind: 'heading', level: 1, className: 'hv-doc-title' };
  }
  if (lower === 'subtitle' || label === '副标题') {
    return { kind: 'subtitle' };
  }
  if (lower === 'toc heading' || label === '目录标题') {
    return { kind: 'heading', level: 2 };
  }
  if (lower === 'intense quote' || label === '明显引用') {
    return { kind: 'quote', intense: true };
  }
  if (lower === 'quote' || label === '引用') {
    return { kind: 'quote' };
  }
  if (lower === 'code' || lower === 'source code' || label === '代码') {
    return { kind: 'code' };
  }

  const m =
    /^(?:heading\s*([1-6])|标题\s*([1-6])|([1-6]))$/i.exec(label) ??
    /^(?:heading([1-6]))$/i.exec(lower);
  if (m) {
    const digit = Number.parseInt(m[1] || m[2] || m[3], 10);
    if (digit >= 1 && digit <= 6) {
      return { kind: 'heading', level: digit as 1 | 2 | 3 | 4 | 5 | 6 };
    }
  }
  return null;
}

function resolveStyleChain(
  styleId: string | undefined,
  stylesMap: Map<string, StyleDef>
): StyleDef[] {
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let cur = styleId;
  while (cur && !seen.has(cur) && chain.length < 16) {
    seen.add(cur);
    const def = stylesMap.get(cur);
    if (!def) break;
    chain.push(def);
    cur = def.basedOn;
  }
  return chain;
}

function resolveBlockKind(
  styleId: string | undefined,
  pPr: XmlNode | undefined,
  stylesMap: Map<string, StyleDef>
): SemanticBlockKind {
  // 1) Direct label match on styleId itself (important when styles.xml is omitted!)
  const directIdMatch = matchHeadingFromLabel(styleId);
  if (directIdMatch) return directIdMatch;

  // 2) Walk style inheritance chain in styles.xml
  const chain = resolveStyleChain(styleId, stylesMap);
  for (const def of chain) {
    const byName = matchHeadingFromLabel(def.name) ?? matchHeadingFromLabel(def.id);
    if (byName) return byName;
  }

  // 3) Direct or inherited outlineLvl (0..5 -> h1..h6)
  const directOutlineRaw = getAttr(findChild(pPr, 'outlineLvl'), 'val');
  if (directOutlineRaw !== undefined) {
    const lvl = Number.parseInt(directOutlineRaw, 10);
    if (Number.isFinite(lvl) && lvl >= 0 && lvl <= 5) {
      return { kind: 'heading', level: (lvl + 1) as 1 | 2 | 3 | 4 | 5 | 6 };
    }
  }
  for (const def of chain) {
    if (def.outlineLvl !== undefined && def.outlineLvl >= 0 && def.outlineLvl <= 5) {
      return { kind: 'heading', level: (def.outlineLvl + 1) as 1 | 2 | 3 | 4 | 5 | 6 };
    }
  }

  return { kind: 'paragraph' };
}

// ============================================================================
// OMML Math Renderer (<m:oMath> / <m:oMathPara>) -> Semantic Offline HTML
// ============================================================================

function formatMathRunText(text: string, upright: boolean): string {
  if (!text) return '';
  if (upright) return escapeHtml(text);
  // Italicize ASCII math variable runs while keeping digits, operators, and CJK upright.
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[A-Za-z]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
      const word = text.slice(i, j);
      // Common upright math function names
      if (
        /^(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|lim|max|min|sup|inf|det|dim|gcd|lcm|mod|deg|arg|Re|Im)$/.test(
          word
        )
      ) {
        out += escapeHtml(word);
      } else {
        out += `<span class="hv-math-var">${escapeHtml(word)}</span>`;
      }
      i = j;
    } else {
      out += escapeHtml(ch);
      i++;
    }
  }
  return out;
}

function renderOmmlChildren(node: XmlNode, depth = 0): string {
  if (depth >= MAX_OMML_RENDER_DEPTH) return '';
  const parts: string[] = [];
  for (const ch of node.children) {
    if (isXmlNode(ch)) {
      parts.push(renderOmmlNode(ch, false, depth + 1));
    }
  }
  return parts.join('');
}

function renderOmmlNode(node: XmlNode, wrapTopLevel = true, depth = 0): string {
  if (depth >= MAX_OMML_RENDER_DEPTH) return '';
  switch (node.local) {
    case 'oMathPara': {
      const maths = findChildren(node, 'oMath');
      if (maths.length > 0) {
        const inner = maths
          .map((m) => renderOmmlNode(m, false, depth + 1))
          .filter(Boolean)
          .join('<br />');
        return inner ? `<div class="hv-math-block">${inner}</div>` : '';
      }
      const fallback = renderOmmlChildren(node, depth + 1);
      return fallback ? `<div class="hv-math-block">${fallback}</div>` : '';
    }

    case 'oMath': {
      const inner = renderOmmlChildren(node, depth + 1);
      if (!inner) return '';
      return wrapTopLevel ? `<span class="hv-math-inline">${inner}</span>` : inner;
    }

    case 'r': {
      const mRPr = findChild(node, 'rPr');
      const nor = parseXmlToggle(findChild(mRPr, 'nor')) === true;
      const sty = getAttr(findChild(mRPr, 'sty'), 'val')?.toLowerCase();
      // Find w:rPr if present (can coexist alongside m:rPr)
      let wRPr: XmlNode | undefined;
      for (const ch of node.children) {
        if (isXmlNode(ch) && ch.tag === 'w:rPr') {
          wRPr = ch;
          break;
        }
      }
      const wFmt = parseRunPropsNode(wRPr);

      let text = '';
      for (const ch of node.children) {
        if (isXmlNode(ch) && ch.local === 't') {
          text += collectPlainText(ch);
        }
      }
      if (!text) return '';

      const upright = nor || sty === 'p' || sty === 'b';
      let html = formatMathRunText(text, upright);
      if (sty === 'b' || sty === 'bi' || wFmt.bold) {
        html = `<strong>${html}</strong>`;
      }
      if (sty === 'i' || sty === 'bi' || wFmt.italic) {
        html = `<em>${html}</em>`;
      }
      if (wFmt.color) {
        html = `<span style="color:${wFmt.color}">${html}</span>`;
      }
      return html;
    }

    case 't': {
      const txt = collectPlainText(node);
      return txt ? escapeHtml(txt) : '';
    }

    case 'f': {
      const fPr = findChild(node, 'fPr');
      const fType = (getAttr(findChild(fPr, 'type'), 'val') ?? 'bar').toLowerCase();
      const numNode = findChild(node, 'num');
      const denNode = findChild(node, 'den');
      const numHtml = numNode ? renderOmmlChildren(numNode, depth + 1) : '';
      const denHtml = denNode ? renderOmmlChildren(denNode, depth + 1) : '';
      if (fType === 'lin') {
        return `<span class="hv-frac-lin">(${numHtml})/(${denHtml})</span>`;
      }
      const cls = fType === 'nobar' ? 'hv-frac hv-frac-nobar' : 'hv-frac';
      return `<span class="${cls}"><span class="hv-frac-num">${numHtml}</span><span class="hv-frac-den">${denHtml}</span></span>`;
    }

    case 'sSup': {
      const eNode = findChild(node, 'e');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, depth + 1) : '';
      return `${eHtml}<sup>${supHtml}</sup>`;
    }

    case 'sSub': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, depth + 1) : '';
      return `${eHtml}<sub>${subHtml}</sub>`;
    }

    case 'sSubSup': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, depth + 1) : '';
      return `${eHtml}<span class="hv-subsup"><span class="hv-subsup-sup">${supHtml}</span><span class="hv-subsup-sub">${subHtml}</span></span>`;
    }

    case 'sPre': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, depth + 1) : '';
      return `<span class="hv-subsup"><span class="hv-subsup-sup">${supHtml}</span><span class="hv-subsup-sub">${subHtml}</span></span>${eHtml}`;
    }

    case 'rad': {
      const radPr = findChild(node, 'radPr');
      const degHide = parseXmlToggle(findChild(radPr, 'degHide')) === true;
      const degNode = findChild(node, 'deg');
      const eNode = findChild(node, 'e');
      const degHtml = !degHide && degNode ? renderOmmlChildren(degNode, depth + 1).trim() : '';
      const baseHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      return `<span class="hv-rad">${
        degHtml ? `<sup class="hv-rad-deg">${degHtml}</sup>` : ''
      }<span class="hv-rad-sign">√</span><span class="hv-rad-body">${baseHtml}</span></span>`;
    }

    case 'nary': {
      const naryPr = findChild(node, 'naryPr');
      const opChr = getAttr(findChild(naryPr, 'chr'), 'val') ?? '∫';
      const subHide = parseXmlToggle(findChild(naryPr, 'subHide')) === true;
      const supHide = parseXmlToggle(findChild(naryPr, 'supHide')) === true;
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eNode = findChild(node, 'e');
      const subHtml = !subHide && subNode ? renderOmmlChildren(subNode, depth + 1).trim() : '';
      const supHtml = !supHide && supNode ? renderOmmlChildren(supNode, depth + 1).trim() : '';
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      return `<span class="hv-nary"><span class="hv-nary-op-wrap">${
        supHtml ? `<span class="hv-nary-sup">${supHtml}</span>` : ''
      }<span class="hv-nary-op">${escapeHtml(opChr)}</span>${
        subHtml ? `<span class="hv-nary-sub">${subHtml}</span>` : ''
      }</span><span class="hv-nary-body">${eHtml}</span></span>`;
    }

    case 'd': {
      const dPr = findChild(node, 'dPr');
      const begNode = findChild(dPr, 'begChr');
      const endNode = findChild(dPr, 'endChr');
      const sepNode = findChild(dPr, 'sepChr');
      const begChr = begNode ? (getAttr(begNode, 'val') ?? '') : '(';
      const endChr = endNode ? (getAttr(endNode, 'val') ?? '') : ')';
      const sepChr = sepNode ? (getAttr(sepNode, 'val') ?? '|') : '|';
      const items = findChildren(node, 'e').map((e) => renderOmmlChildren(e, depth + 1));
      const sepHtml = sepChr ? `<span class="hv-delim-chr">${escapeHtml(sepChr)}</span>` : '';
      const body = items.join(sepHtml);
      return `<span class="hv-delim">${
        begChr ? `<span class="hv-delim-chr">${escapeHtml(begChr)}</span>` : ''
      }${body}${
        endChr ? `<span class="hv-delim-chr">${escapeHtml(endChr)}</span>` : ''
      }</span>`;
    }

    case 'm': {
      const rows = findChildren(node, 'mr');
      if (rows.length === 0) return '';
      const rowsHtml = rows
        .map((mr) => {
          const cells = findChildren(mr, 'e')
            .map((cell) => `<td>${renderOmmlChildren(cell, depth + 1)}</td>`)
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table class="hv-matrix"><tbody>${rowsHtml}</tbody></table>`;
    }

    case 'acc': {
      const accPr = findChild(node, 'accPr');
      const rawChr = getAttr(findChild(accPr, 'chr'), 'val') ?? '\u0302';
      const mark = ACCENT_MARK_MAP[rawChr] ?? rawChr;
      const eNode = findChild(node, 'e');
      const baseHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      return `<span class="hv-acc"><span class="hv-acc-mark">${escapeHtml(mark)}</span><span class="hv-acc-base">${baseHtml}</span></span>`;
    }

    case 'bar': {
      const barPr = findChild(node, 'barPr');
      const pos = (getAttr(findChild(barPr, 'pos'), 'val') ?? 'top').toLowerCase();
      const eNode = findChild(node, 'e');
      const baseHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const cls = pos === 'bot' ? 'hv-bar-bot' : 'hv-bar-top';
      return `<span class="${cls}">${baseHtml}</span>`;
    }

    case 'func': {
      const fNameNode = findChild(node, 'fName');
      const eNode = findChild(node, 'e');
      const fnHtml = fNameNode ? renderOmmlChildren(fNameNode, depth + 1) : '';
      const argHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      return `${fnHtml}&thinsp;${argHtml}`;
    }

    case 'limLow': {
      const eNode = findChild(node, 'e');
      const limNode = findChild(node, 'lim');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const limHtml = limNode ? renderOmmlChildren(limNode, depth + 1) : '';
      return `<span class="hv-lim"><span>${eHtml}</span><span class="hv-lim-sub">${limHtml}</span></span>`;
    }

    case 'limUpp': {
      const eNode = findChild(node, 'e');
      const limNode = findChild(node, 'lim');
      const eHtml = eNode ? renderOmmlChildren(eNode, depth + 1) : '';
      const limHtml = limNode ? renderOmmlChildren(limNode, depth + 1) : '';
      return `<span class="hv-lim"><span class="hv-lim-sup">${limHtml}</span><span>${eHtml}</span></span>`;
    }

    case 'eqArr': {
      const rows = findChildren(node, 'e')
        .map((e) => `<span class="hv-eqarr-row">${renderOmmlChildren(e, depth + 1)}</span>`)
        .join('');
      return rows ? `<span class="hv-eqarr">${rows}</span>` : '';
    }

    case 'borderBox': {
      const eNode = findChild(node, 'e');
      const inner = eNode
        ? renderOmmlChildren(eNode, depth + 1)
        : renderOmmlChildren(node, depth + 1);
      return `<span class="hv-math-box">${inner}</span>`;
    }

    case 'box':
    case 'groupChr':
    case 'phant':
    case 'e':
    case 'num':
    case 'den':
    case 'sup':
    case 'sub':
    case 'deg':
    case 'fName':
    case 'lim': {
      const eNode =
        node.local === 'box' || node.local === 'groupChr' || node.local === 'phant'
          ? findChild(node, 'e')
          : undefined;
      return renderOmmlChildren(eNode ?? node, depth + 1);
    }

    default: {
      // Skip pure property nodes (fPr, rPr, naryPr, radPr, dPr, mPr, etc.)
      if (node.local.endsWith('Pr')) return '';
      return renderOmmlChildren(node, depth + 1);
    }
  }
}

// ============================================================================
// High-Fidelity OOXML Document Renderer
// ============================================================================

interface RenderContext {
  bytes: Uint8Array;
  zipIndex: ZipEntryIndex;
  rels: Map<string, RelEntry>;
  styles: Map<string, StyleDef>;
  numbering: Map<string, Map<number, NumberingLevel>>;
  imageCache: Map<string, string | null>;
  totalImageBytes: number;
  imageCount: number;
}

async function resolveEmbeddedImageDataUri(
  ctx: RenderContext,
  rId: string
): Promise<string | null> {
  if (ctx.imageCache.has(rId)) {
    return ctx.imageCache.get(rId) ?? null;
  }

  const rel = ctx.rels.get(rId);
  if (!rel || rel.external) {
    ctx.imageCache.set(rId, null);
    return null;
  }

  if (ctx.imageCount >= MAX_EMBEDDED_IMAGES_COUNT) {
    ctx.imageCache.set(rId, null);
    return null;
  }

  const entryPath = resolveWordRelativePath('word', rel.target);
  const imgBytes = await readZipEntryBytes(
    ctx.bytes,
    ctx.zipIndex,
    entryPath,
    MAX_EMBEDDED_IMAGE_BYTES
  );
  if (!imgBytes || imgBytes.byteLength === 0) {
    ctx.imageCache.set(rId, null);
    return null;
  }

  if (ctx.totalImageBytes + imgBytes.byteLength > MAX_TOTAL_EMBEDDED_IMAGES_BYTES) {
    ctx.imageCache.set(rId, null);
    return null;
  }

  const mime = detectSafeImageMimeFromBytes(imgBytes, entryPath);
  if (!mime) {
    ctx.imageCache.set(rId, null);
    return null;
  }

  ctx.totalImageBytes += imgBytes.byteLength;
  ctx.imageCount += 1;
  const dataUri = `data:${mime};base64,${bytesToBase64(imgBytes)}`;
  ctx.imageCache.set(rId, dataUri);
  return dataUri;
}

function applyRunFormatHtml(innerHtml: string, fmt: RunFormat): string {
  if (!innerHtml) return '';
  let out = innerHtml;
  if (fmt.isCode) {
    out = `<code>${out}</code>`;
  }
  if (fmt.vertAlign === 'superscript') {
    out = `<sup>${out}</sup>`;
  } else if (fmt.vertAlign === 'subscript') {
    out = `<sub>${out}</sub>`;
  }
  if (fmt.strike) out = `<s>${out}</s>`;
  if (fmt.underline) out = `<u>${out}</u>`;
  if (fmt.italic) out = `<em>${out}</em>`;
  if (fmt.bold) out = `<strong>${out}</strong>`;

  const styles: string[] = [];
  if (fmt.color && fmt.color !== '#000000') {
    styles.push(`color:${fmt.color}`);
  } else if (fmt.highlightFg) {
    styles.push(`color:${fmt.highlightFg}`);
  }
  if (fmt.highlightBg) {
    styles.push(`background-color:${fmt.highlightBg};padding:0.04em 0.18em;border-radius:3px`);
  }
  if (fmt.fontSizePt && Math.abs(fmt.fontSizePt - 11) > 1.5) {
    const px = Math.max(11, Math.min(34, Math.round(fmt.fontSizePt * 1.33)));
    styles.push(`font-size:${px}px`);
  }

  if (styles.length > 0) {
    out = `<span style="${styles.join(';')}">${out}</span>`;
  }
  return out;
}

interface InlineRenderOutput {
  html: string;
  trailingBlocks: string[];
}

async function renderDrawingOrPict(
  ctx: RenderContext,
  node: XmlNode
): Promise<InlineRenderOutput> {
  const trailingBlocks: string[] = [];
  const inlineParts: string[] = [];

  // Check for embedded textbox (<w:txbxContent>)
  const txbx = findDescendant(node, 'txbxContent');
  if (txbx) {
    const boxHtml = await renderBlockContainer(ctx, txbx);
    if (boxHtml.trim()) {
      trailingBlocks.push(`<div class="hv-textbox">${boxHtml}</div>`);
    }
    return { html: '', trailingBlocks };
  }

  // Check for modern drawing blip (<a:blip r:embed="..."/>)
  const blip = findDescendant(node, 'blip');
  const embedId = blip ? getAttr(blip, 'embed') ?? getAttr(blip, 'link') : undefined;
  if (embedId) {
    const dataUri = await resolveEmbeddedImageDataUri(ctx, embedId);
    if (dataUri) {
      const docPr = findDescendant(node, 'docPr');
      const alt = getAttr(docPr, 'descr') ?? getAttr(docPr, 'title') ?? getAttr(docPr, 'name') ?? '';
      inlineParts.push(
        `<img src="${dataUri}"${alt ? ` alt="${escapeHtml(alt.slice(0, 200))}"` : ''} loading="lazy" />`
      );
    }
    return { html: inlineParts.join(''), trailingBlocks };
  }

  // Legacy VML image (<v:imagedata r:id="..."/>)
  const imageData = findDescendant(node, 'imagedata');
  const vmlId = imageData ? getAttr(imageData, 'id') : undefined;
  if (vmlId) {
    const dataUri = await resolveEmbeddedImageDataUri(ctx, vmlId);
    if (dataUri) {
      const title = getAttr(imageData, 'title') ?? '';
      inlineParts.push(
        `<img src="${dataUri}"${title ? ` alt="${escapeHtml(title.slice(0, 200))}"` : ''} loading="lazy" />`
      );
    }
  }

  return { html: inlineParts.join(''), trailingBlocks };
}

async function renderRunNode(
  ctx: RenderContext,
  runNode: XmlNode,
  inheritedFmt: RunFormat
): Promise<InlineRenderOutput> {
  const rPrNode = findChild(runNode, 'rPr');
  const rStyleId = getAttr(findChild(rPrNode, 'rStyle'), 'val');
  let fmt = inheritedFmt;
  if (rStyleId) {
    const chain = resolveStyleChain(rStyleId, ctx.styles).reverse();
    for (const def of chain) {
      if (def.rPr) fmt = mergeRunFormat(fmt, def.rPr);
    }
  }
  if (rPrNode) {
    fmt = mergeRunFormat(fmt, parseRunPropsNode(rPrNode));
  }

  let textBuf = '';
  const pieces: string[] = [];
  const trailingBlocks: string[] = [];

  const flushText = (): void => {
    if (!textBuf) return;
    pieces.push(applyRunFormatHtml(escapeHtml(textBuf), fmt));
    textBuf = '';
  };

  for (const ch of runNode.children) {
    if (!isXmlNode(ch)) continue;
    switch (ch.local) {
      case 'rPr':
        break;
      case 't':
      case 'delText':
        textBuf += collectPlainText(ch);
        break;
      case 'tab':
        textBuf += '\u00a0\u00a0\u00a0\u00a0';
        break;
      case 'noBreakHyphen':
        textBuf += '-';
        break;
      case 'softHyphen':
        break;
      case 'cr':
        flushText();
        pieces.push('<br />');
        break;
      case 'br': {
        flushText();
        const brType = (getAttr(ch, 'type') ?? '').toLowerCase();
        if (brType === 'page') {
          trailingBlocks.push('<hr class="hv-page-break" />');
        } else {
          pieces.push('<br />');
        }
        break;
      }
      case 'drawing':
      case 'pict': {
        flushText();
        const res = await renderDrawingOrPict(ctx, ch);
        if (res.html) pieces.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      case 'AlternateContent': {
        flushText();
        const res = await renderAlternateContentInline(ctx, ch, fmt);
        if (res.html) pieces.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      case 'object': {
        flushText();
        const res = await renderDrawingOrPict(ctx, ch);
        if (res.html) pieces.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      default:
        break;
    }
  }

  flushText();
  return { html: pieces.join(''), trailingBlocks };
}

async function renderAlternateContentInline(
  ctx: RenderContext,
  acNode: XmlNode,
  inheritedFmt: RunFormat
): Promise<InlineRenderOutput> {
  const choice = findChild(acNode, 'Choice');
  if (choice) {
    const choiceRes = await renderInlineChildren(ctx, choice, inheritedFmt);
    if (choiceRes.html.trim() || choiceRes.trailingBlocks.length > 0) {
      return choiceRes;
    }
  }
  const fallback = findChild(acNode, 'Fallback');
  if (fallback) {
    return renderInlineChildren(ctx, fallback, inheritedFmt);
  }
  return { html: '', trailingBlocks: [] };
}

async function renderInlineChildren(
  ctx: RenderContext,
  parent: XmlNode,
  inheritedFmt: RunFormat
): Promise<InlineRenderOutput> {
  const parts: string[] = [];
  const trailingBlocks: string[] = [];

  for (const ch of parent.children) {
    if (!isXmlNode(ch)) continue;
    switch (ch.local) {
      case 'pPr':
      case 'del':
      case 'bookmarkStart':
      case 'bookmarkEnd':
      case 'proofErr':
      case 'commentRangeStart':
      case 'commentRangeEnd':
        break;
      case 'r': {
        const res = await renderRunNode(ctx, ch, inheritedFmt);
        if (res.html) parts.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      case 'hyperlink': {
        const inner = await renderInlineChildren(ctx, ch, inheritedFmt);
        if (inner.trailingBlocks.length > 0) trailingBlocks.push(...inner.trailingBlocks);
        const rId = getAttr(ch, 'id');
        const anchor = getAttr(ch, 'anchor');
        let href: string | undefined;
        if (rId) {
          const rel = ctx.rels.get(rId);
          if (rel?.target) href = rel.target;
        } else if (anchor) {
          href = `#${anchor}`;
        }
        if (href && isSafeHref(href) && inner.html) {
          parts.push(
            `<a href="${escapeHtml(href.trim())}" rel="noopener noreferrer">${inner.html}</a>`
          );
        } else if (inner.html) {
          parts.push(inner.html);
        }
        break;
      }
      case 'oMath': {
        const mathHtml = renderOmmlNode(ch, true);
        if (mathHtml) parts.push(mathHtml);
        break;
      }
      case 'oMathPara': {
        const blockMath = renderOmmlNode(ch, true);
        if (blockMath) trailingBlocks.push(blockMath);
        break;
      }
      case 'ins':
      case 'smartTag':
      case 'fldSimple': {
        const inner = await renderInlineChildren(ctx, ch, inheritedFmt);
        if (inner.html) parts.push(inner.html);
        if (inner.trailingBlocks.length > 0) trailingBlocks.push(...inner.trailingBlocks);
        break;
      }
      case 'sdt': {
        const sdtContent = findChild(ch, 'sdtContent');
        if (sdtContent) {
          const inner = await renderInlineChildren(ctx, sdtContent, inheritedFmt);
          if (inner.html) parts.push(inner.html);
          if (inner.trailingBlocks.length > 0) trailingBlocks.push(...inner.trailingBlocks);
        }
        break;
      }
      case 'drawing':
      case 'pict': {
        const res = await renderDrawingOrPict(ctx, ch);
        if (res.html) parts.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      case 'AlternateContent': {
        const res = await renderAlternateContentInline(ctx, ch, inheritedFmt);
        if (res.html) parts.push(res.html);
        if (res.trailingBlocks.length > 0) trailingBlocks.push(...res.trailingBlocks);
        break;
      }
      default:
        break;
    }
  }

  return { html: parts.join(''), trailingBlocks };
}

interface TableCellModel {
  colSpan: number;
  rowSpan: number;
  isHeader: boolean;
  bgColor?: string;
  vAlign?: string;
  html: string;
}

async function renderTableNode(ctx: RenderContext, tblNode: XmlNode): Promise<string> {
  const rowNodes: XmlNode[] = [];
  for (const ch of tblNode.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.local === 'tr') {
      rowNodes.push(ch);
    } else if (ch.local === 'sdt') {
      const content = findChild(ch, 'sdtContent');
      if (content) rowNodes.push(...findChildren(content, 'tr'));
    }
  }
  if (rowNodes.length === 0) return '';

  const rows: Array<{ isHeaderRow: boolean; cells: TableCellModel[] }> = [];
  const activeVMerge = new Map<number, TableCellModel>();
  let inLeadingHeaderSection = true;

  for (const tr of rowNodes) {
    const trPr = findChild(tr, 'trPr');
    const isHeaderRow = parseXmlToggle(findChild(trPr, 'tblHeader')) === true;

    // Prevent rowspan from crossing the <thead> -> <tbody> boundary (browsers clamp it otherwise)
    if (inLeadingHeaderSection && !isHeaderRow) {
      inLeadingHeaderSection = false;
      activeVMerge.clear();
    }

    const tcNodes: XmlNode[] = [];
    for (const ch of tr.children) {
      if (!isXmlNode(ch)) continue;
      if (ch.local === 'tc') {
        tcNodes.push(ch);
      } else if (ch.local === 'sdt') {
        const content = findChild(ch, 'sdtContent');
        if (content) tcNodes.push(...findChildren(content, 'tc'));
      }
    }

    const rowCells: TableCellModel[] = [];
    const pendingRowSpanOrigins = new Set<TableCellModel>();
    let colIdx = 0;

    for (const tc of tcNodes) {
      const tcPr = findChild(tc, 'tcPr');
      const gridSpanRaw = getAttr(findChild(tcPr, 'gridSpan'), 'val');
      const parsedSpan = gridSpanRaw ? Number.parseInt(gridSpanRaw, 10) : 1;
      const colSpan = Number.isFinite(parsedSpan) ? Math.max(1, Math.min(64, parsedSpan)) : 1;

      const vMergeNode = findChild(tcPr, 'vMerge');
      if (vMergeNode) {
        const vVal = (getAttr(vMergeNode, 'val') ?? '').trim().toLowerCase();
        if (vVal !== 'restart') {
          const origin = activeVMerge.get(colIdx);
          if (origin) {
            pendingRowSpanOrigins.add(origin);
            colIdx += colSpan;
            continue;
          }
        }
      }

      const shdFill = normalizeHexColor(getAttr(findChild(tcPr, 'shd'), 'fill'));
      const bgColor = shdFill && shdFill !== '#ffffff' ? shdFill : undefined;
      const vAlignRaw = getAttr(findChild(tcPr, 'vAlign'), 'val')?.toLowerCase();
      const vAlign =
        vAlignRaw === 'center'
          ? 'middle'
          : vAlignRaw === 'bottom'
            ? 'bottom'
            : vAlignRaw === 'top'
              ? 'top'
              : undefined;

      const cellHtml = await renderBlockContainer(ctx, tc);
      const cell: TableCellModel = {
        colSpan,
        rowSpan: 1,
        isHeader: inLeadingHeaderSection && isHeaderRow,
        bgColor,
        vAlign,
        html: cellHtml || '&nbsp;',
      };

      if (vMergeNode) {
        for (let c = colIdx; c < colIdx + colSpan; c++) {
          activeVMerge.set(c, cell);
        }
      } else {
        for (let c = colIdx; c < colIdx + colSpan; c++) {
          activeVMerge.delete(c);
        }
      }

      rowCells.push(cell);
      colIdx += colSpan;
    }

    // Only increment origin.rowSpan when this row actually emits a <tr>
    if (rowCells.length > 0) {
      for (const origin of pendingRowSpanOrigins) {
        origin.rowSpan += 1;
      }
      rows.push({ isHeaderRow: inLeadingHeaderSection && isHeaderRow, cells: rowCells });
    }
  }

  if (rows.length === 0) return '';

  const renderRowHtml = (cells: TableCellModel[]): string => {
    const tds = cells
      .map((cell) => {
        const tag = cell.isHeader ? 'th' : 'td';
        const attrs: string[] = [];
        if (cell.colSpan > 1) attrs.push(`colspan="${cell.colSpan}"`);
        if (cell.rowSpan > 1) attrs.push(`rowspan="${cell.rowSpan}"`);
        const styles: string[] = [];
        if (cell.bgColor) {
          styles.push(`background-color:${cell.bgColor}`);
          if (hexRelativeLuminance(cell.bgColor) < 0.28) {
            styles.push('color:#ffffff');
          }
        }
        if (cell.vAlign) {
          styles.push(`vertical-align:${cell.vAlign}`);
        }
        if (styles.length > 0) {
          attrs.push(`style="${styles.join(';')}"`);
        }
        const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
        return `<${tag}${attrStr}>${cell.html}</${tag}>`;
      })
      .join('');
    return `<tr>${tds}</tr>`;
  };

  let headerCount = 0;
  while (headerCount < rows.length && rows[headerCount].isHeaderRow) {
    headerCount++;
  }

  let tableInner = '';
  if (headerCount > 0) {
    const headRows = rows
      .slice(0, headerCount)
      .map((r) => renderRowHtml(r.cells))
      .join('');
    tableInner += `<thead>${headRows}</thead>`;
  }
  const bodyRows = rows
    .slice(headerCount)
    .map((r) => renderRowHtml(r.cells))
    .join('');
  if (bodyRows) {
    tableInner += `<tbody>${bodyRows}</tbody>`;
  }

  return `<div class="hv-table-wrap"><table>${tableInner}</table></div>`;
}

function getAlignmentClass(jc?: string): string {
  switch (jc) {
    case 'center':
      return 'hv-align-center';
    case 'right':
    case 'end':
      return 'hv-align-right';
    case 'both':
    case 'distribute':
      return 'hv-align-justify';
    default:
      return '';
  }
}

async function renderBlockContainer(ctx: RenderContext, container: XmlNode): Promise<string> {
  const blocks: string[] = [];
  const listStack: Array<{ tag: 'ol' | 'ul'; level: number; numId: string }> = [];

  const closeListsDownTo = (targetDepth: number): void => {
    while (listStack.length > targetDepth) {
      const popped = listStack.pop()!;
      blocks.push(`</${popped.tag}>`);
    }
  };

  const processChild = async (ch: XmlNode): Promise<void> => {
    if (ch.local === 'sdt') {
      const sdtContent = findChild(ch, 'sdtContent');
      if (sdtContent) {
        for (const sub of sdtContent.children) {
          if (isXmlNode(sub)) await processChild(sub);
        }
      }
      return;
    }

    if (ch.local === 'tbl') {
      closeListsDownTo(0);
      const tblHtml = await renderTableNode(ctx, ch);
      if (tblHtml) blocks.push(tblHtml);
      return;
    }

    if (ch.local === 'oMathPara') {
      closeListsDownTo(0);
      const mathHtml = renderOmmlNode(ch, true);
      if (mathHtml) blocks.push(mathHtml);
      return;
    }

    if (ch.local !== 'p') return;

    const pPr = findChild(ch, 'pPr');
    const styleId = getAttr(findChild(pPr, 'pStyle'), 'val');
    const styleChain = resolveStyleChain(styleId, ctx.styles);
    const semantic = resolveBlockKind(styleId, pPr, ctx.styles);

    // Inherit run formatting from paragraph style chain (oldest ancestor first)
    let inheritedRunFmt: RunFormat = {};
    for (let i = styleChain.length - 1; i >= 0; i--) {
      if (styleChain[i].rPr) {
        inheritedRunFmt = mergeRunFormat(inheritedRunFmt, styleChain[i].rPr!);
      }
    }
    const pRPr = findChild(pPr, 'rPr');
    if (pRPr) {
      inheritedRunFmt = mergeRunFormat(inheritedRunFmt, parseRunPropsNode(pRPr));
    }

    // Alignment
    let jc = getAttr(findChild(pPr, 'jc'), 'val')?.toLowerCase();
    if (!jc) {
      for (const def of styleChain) {
        if (def.jc) {
          jc = def.jc;
          break;
        }
      }
    }
    const alignClass = getAlignmentClass(jc);

    // Check list info (headings are never rendered as <li>)
    let listInfo: { numId: string; ordered: boolean; level: number; listStyleType?: string } | null =
      null;
    if (semantic.kind === 'paragraph') {
      const directNumPr = findChild(pPr, 'numPr');
      let numId = getAttr(findChild(directNumPr, 'numId'), 'val');
      let ilvlRaw = getAttr(findChild(directNumPr, 'ilvl'), 'val');
      if (numId === undefined) {
        for (const def of styleChain) {
          if (def.numId !== undefined) {
            numId = def.numId;
            if (ilvlRaw === undefined && def.ilvl !== undefined) {
              ilvlRaw = String(def.ilvl);
            }
            break;
          }
        }
      }
      if (numId && numId !== '0') {
        const level = Math.max(0, Math.min(4, Number.parseInt(ilvlRaw ?? '0', 10) || 0));
        const numDef = ctx.numbering.get(numId)?.get(level) ?? ctx.numbering.get(numId)?.get(0);
        listInfo = {
          numId,
          ordered: numDef?.ordered ?? false,
          level,
          listStyleType: numDef?.listStyleType,
        };
      }
    }

    const rendered = await renderInlineChildren(ctx, ch, inheritedRunFmt);
    const hasInline = rendered.html.trim().length > 0;
    const hasTrailing = rendered.trailingBlocks.length > 0;

    if (!hasInline && !hasTrailing) {
      // Empty paragraph breaks an open list only if followed by non-list content; skip empty clutter
      return;
    }

    if (listInfo && hasInline) {
      const desiredTag: 'ol' | 'ul' = listInfo.ordered ? 'ol' : 'ul';
      const targetDepth = listInfo.level + 1;

      // Distinct numId means a separate list instance (e.g. restarting numbering)
      if (listStack.length > 0 && listStack[0].numId !== listInfo.numId) {
        closeListsDownTo(0);
      }

      while (listStack.length > targetDepth) {
        const popped = listStack.pop()!;
        blocks.push(`</${popped.tag}>`);
      }
      if (
        listStack.length === targetDepth &&
        listStack[listStack.length - 1].tag !== desiredTag
      ) {
        const popped = listStack.pop()!;
        blocks.push(`</${popped.tag}>`);
      }
      while (listStack.length < targetDepth) {
        const openLevelIdx = listStack.length;
        const isTargetLevel = openLevelIdx + 1 === targetDepth;
        const openDef = ctx.numbering.get(listInfo.numId)?.get(openLevelIdx);
        const openTag: 'ol' | 'ul' = isTargetLevel
          ? desiredTag
          : openDef
            ? openDef.ordered
              ? 'ol'
              : 'ul'
            : desiredTag;
        const openListStyleType = isTargetLevel
          ? listInfo.listStyleType
          : openDef?.listStyleType;
        const styleAttr =
          openTag === 'ol' && openListStyleType
            ? ` style="list-style-type:${openListStyleType}"`
            : '';
        blocks.push(`<${openTag}${styleAttr}>`);
        listStack.push({ tag: openTag, level: openLevelIdx, numId: listInfo.numId });
      }

      const liClass = alignClass ? ` class="${alignClass}"` : '';
      blocks.push(`<li${liClass}>${rendered.html}</li>`);
      if (hasTrailing) {
        closeListsDownTo(0);
        blocks.push(...rendered.trailingBlocks);
      }
      return;
    }

    closeListsDownTo(0);

    if (hasInline) {
      const classes: string[] = [];
      if (alignClass) classes.push(alignClass);

      if (semantic.kind === 'heading') {
        if (semantic.className) classes.unshift(semantic.className);
        const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
        blocks.push(`<h${semantic.level}${clsAttr}>${rendered.html}</h${semantic.level}>`);
      } else if (semantic.kind === 'subtitle') {
        classes.unshift('hv-doc-subtitle');
        blocks.push(`<p class="${classes.join(' ')}">${rendered.html}</p>`);
      } else if (semantic.kind === 'quote') {
        if (semantic.intense) classes.unshift('hv-quote-intense');
        const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
        blocks.push(`<blockquote${clsAttr}>${rendered.html}</blockquote>`);
      } else if (semantic.kind === 'code') {
        classes.unshift('hv-code-block');
        blocks.push(`<pre class="${classes.join(' ')}"><code>${rendered.html}</code></pre>`);
      } else {
        const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
        blocks.push(`<p${clsAttr}>${rendered.html}</p>`);
      }
    }

    if (hasTrailing) {
      blocks.push(...rendered.trailingBlocks);
    }
  };

  for (const ch of container.children) {
    if (isXmlNode(ch)) {
      await processChild(ch);
    }
  }

  closeListsDownTo(0);
  return blocks.join('\n');
}

async function renderOoxmlDocument(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex,
  docXml: string
): Promise<string> {
  const root = parseXml(docXml);
  if (!root) return '';
  const body = findChild(root, 'body') ?? findDescendant(root, 'body');
  if (!body) return '';

  const [relsXml, stylesXml, numberingXml] = await Promise.all([
    readZipEntryUtf8(bytes, zipIndex, 'word/_rels/document.xml.rels', MAX_ZIP_META_XML_BYTES),
    readZipEntryUtf8(bytes, zipIndex, 'word/styles.xml', MAX_ZIP_STYLES_XML_BYTES),
    readZipEntryUtf8(bytes, zipIndex, 'word/numbering.xml', MAX_ZIP_STYLES_XML_BYTES),
  ]);

  const ctx: RenderContext = {
    bytes,
    zipIndex,
    rels: parseRelsXml(relsXml),
    styles: parseStylesXml(stylesXml),
    numbering: parseNumberingXml(numberingXml),
    imageCache: new Map(),
    totalImageBytes: 0,
    imageCount: 0,
  };

  return (await renderBlockContainer(ctx, body)).trim();
}

function needsEnhancedOoxmlRenderer(docXml: string, hasStylesXml: boolean): boolean {
  if (/<(?:m:)?oMath(?:Para)?\b/i.test(docXml)) return true;
  if (/<w:gridSpan\b/i.test(docXml)) return true;
  if (/<w:vMerge\b/i.test(docXml)) return true;
  if (/<w:shd\b[^>]*\bw:fill=["'](?!auto["']|ffffff["']|000000["'])/i.test(docXml)) return true;
  if (/<w:txbxContent\b/i.test(docXml) || /<v:textbox\b/i.test(docXml)) return true;
  if (/<w:jc\b[^>]*\bw:val=["'](?:center|right|both|distribute)["']/i.test(docXml)) return true;
  if (/<w:color\b[^>]*\bw:val=["'](?!auto["']|000000["'])/i.test(docXml)) return true;
  if (/<w:highlight\b/i.test(docXml)) return true;
  if (/<w:outlineLvl\b/i.test(docXml)) return true;
  if (/<w:sdt\b/i.test(docXml)) return true;
  if (!hasStylesXml && /<w:pStyle\b/i.test(docXml)) return true;
  return false;
}

// ============================================================================
// Metadata, Fallback & Helpers
// ============================================================================

function extractParagraphsFromWordXml(xml: string): string[] {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/gi) ?? [];
  for (const pBlock of pMatches) {
    const parts: string[] = [];
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:br\b[^>]*\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(pBlock)) !== null) {
      if (m[1] !== undefined) {
        parts.push(decodeXmlEntities(m[1]));
      } else if (/^<w:tab/i.test(m[0])) {
        parts.push('\t');
      } else {
        parts.push('\n');
      }
    }
    const line = parts.join('').replace(/[ \t]+\n/g, '\n').trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs;
}

function extractXmlTagTexts(xml: string, tagNames: readonly string[]): string[] {
  const out: string[] = [];
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      const cleaned = decodeXmlEntities(m[1]).replace(/\s+/g, ' ').trim();
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

async function extractDocxMetadataText(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex | null
): Promise<string | undefined> {
  if (!zipIndex) return undefined;
  try {
    const [coreXml, appXml] = await Promise.all([
      readZipEntryUtf8(bytes, zipIndex, 'docprops/core.xml', MAX_ZIP_META_XML_BYTES),
      readZipEntryUtf8(bytes, zipIndex, 'docprops/app.xml', MAX_ZIP_META_XML_BYTES),
    ]);
    const parts: string[] = [];
    if (coreXml) {
      parts.push(...extractXmlTagTexts(coreXml, ['dc:creator', 'cp:lastModifiedBy']));
    }
    if (appXml) {
      parts.push(...extractXmlTagTexts(appXml, ['Application', 'Company']));
    }
    if (parts.length === 0) return undefined;
    return Array.from(new Set(parts)).join(' | ').slice(0, 1024);
  } catch {
    return undefined;
  }
}

async function parseDocxFallbackFromZip(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex | null,
  docXml: string | null,
  titleFallback?: string,
  metadataText?: string
): Promise<ParsedOfficeDocument> {
  const resolvedTitle = titleFallback?.trim() || '未命名 Word 文档';
  const xml =
    docXml ??
    (zipIndex
      ? await readZipEntryUtf8(bytes, zipIndex, 'word/document.xml', MAX_ZIP_DOC_XML_BYTES)
      : null);
  const note =
    '<div class="hv-doc-note">该 DOCX 使用了兼容模式提取正文；原文件已完整保存，如需完整排版与图表可点击下方「其他应用」查看。</div>';

  if (xml && zipIndex) {
    const richBody = await renderOoxmlDocument(bytes, zipIndex, xml).catch(() => '');
    if (richBody) {
      const plainText = stripTagsToText(richBody);
      const heading = extractFirstHeading(richBody);
      return {
        html: wrapDocumentBodyHtml(resolvedTitle, `${note}\n${richBody}`, 'DOCX'),
        title: heading || plainText.slice(0, 120) || undefined,
        excerpt: plainText.slice(0, 220),
        searchText: plainText.slice(0, 100_000),
        metadataText,
      };
    }
  }

  const paragraphs = xml ? extractParagraphsFromWordXml(xml) : [];
  if (paragraphs.length > 0) {
    const bodyHtml =
      note +
      paragraphs
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
        .join('\n');
    const plainText = paragraphs.join('\n');
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOCX'),
      title: paragraphs[0]?.slice(0, 120) || undefined,
      excerpt: plainText.slice(0, 220),
      searchText: plainText.slice(0, 100_000),
      metadataText,
    };
  }

  const emptyNote =
    '<div class="hv-doc-note">该 DOCX 包含特殊结构或受保护内容，暂无法直接渲染富文本；原文件已完整保存，请点击下方「其他应用」查看。</div>';
  return {
    html: wrapDocumentBodyHtml(resolvedTitle, emptyNote, 'DOCX'),
    title: undefined,
    excerpt: '原 DOCX 文件已保存，可点击「其他应用」查看完整内容。',
    searchText: resolvedTitle,
    metadataText,
  };
}

function stripTagsToText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|thinsp|amp|lt|gt|quot|#39|#x27);/gi, (full, entity: string) => {
      switch (entity.toLowerCase()) {
        case 'nbsp':
        case 'thinsp':
          return ' ';
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case '#39':
        case '#x27':
          return "'";
        default:
          return full;
      }
    })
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
  if (
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function buildMammothConvertOptions(mammoth: MammothBrowserApi): MammothConvertOptions {
  const options: MammothConvertOptions = {
    styleMap: MAMMOTH_STYLE_MAP,
  };

  if (mammoth.images && typeof mammoth.images.imgElement === 'function') {
    let totalBytes = 0;
    let count = 0;
    options.convertImage = mammoth.images.imgElement(
      async (image: MammothImage): Promise<Record<string, string>> => {
      const safeMime = normalizeSafeImageMime(image.contentType);
      if (!safeMime || count >= MAX_EMBEDDED_IMAGES_COUNT) {
        return { src: '', 'data-hv-skipped': '1' };
      }
      let base64 = '';
      if (typeof image.readAsBase64String === 'function') {
        base64 = await image.readAsBase64String();
      } else if (typeof image.read === 'function') {
        const res = await image.read('base64');
        base64 = typeof res === 'string' ? res : bytesToBase64(res);
      }
      if (!base64) {
        return { src: '', 'data-hv-skipped': '1' };
      }
      const approxBytes = Math.ceil((base64.length * 3) / 4);
      if (
        approxBytes > MAX_EMBEDDED_IMAGE_BYTES ||
        totalBytes + approxBytes > MAX_TOTAL_EMBEDDED_IMAGES_BYTES
      ) {
        return { src: '', 'data-hv-skipped': '1' };
      }
      totalBytes += approxBytes;
      count += 1;
      return { src: `data:${safeMime};base64,${base64}` };
    });
  }

  return options;
}

function wrapTopLevelTables(html: string): string {
  if (!/<table\b/i.test(html)) return html;
  const tagRe = /<\/?table\b[^>]*>/gi;
  let depth = 0;
  let startIdx = -1;
  let lastPos = 0;
  let out = '';
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[0].startsWith('</');
    if (!isClose) {
      if (depth === 0) startIdx = m.index;
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && startIdx !== -1) {
        const endIdx = m.index + m[0].length;
        out += html.slice(lastPos, startIdx);
        out += `<div class="hv-table-wrap">${html.slice(startIdx, endIdx)}</div>`;
        lastPos = endIdx;
        startIdx = -1;
      }
    }
  }

  out += html.slice(lastPos);
  return out;
}

function postProcessMammothHtml(html: string): string {
  // Remove skipped/disallowed images (e.g., untrusted SVG or oversized image)
  let out = html
    .replace(/<img\b[^>]*\bdata-hv-skipped=["']1["'][^>]*\/?>/gi, '')
    .replace(/<img\b[^>]*\bsrc=["']\s*["'][^>]*\/?>/gi, '');
  // Strip any unsafe link protocols defensively
  out = out.replace(
    /(<a\b[^>]*\bhref=)(["'])([\s\S]*?)\2/gi,
    (full, prefix: string, quote: string, hrefVal: string) => {
      const decoded = decodeXmlEntities(hrefVal).trim();
      if (!isSafeHref(decoded)) {
        return `${prefix}${quote}#${quote}`;
      }
      return full;
    }
  );
  return wrapTopLevelTables(out).trim();
}

function buildParsedResult(
  bodyHtml: string,
  titleFallback: string | undefined,
  metadataText: string | undefined
): ParsedOfficeDocument {
  const plainText = stripTagsToText(bodyHtml);
  const heading = extractFirstHeading(bodyHtml);
  const resolvedTitle = titleFallback?.trim() || heading || '未命名 Word 文档';
  return {
    html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOCX'),
    title: heading,
    excerpt: plainText.slice(0, 220),
    searchText: plainText.slice(0, 100_000),
    metadataText,
  };
}

/**
 * Converts a DOCX binary buffer offline into clean, high-fidelity mobile-friendly HTML + search text.
 * Uses a hybrid mammoth + enhanced OOXML/OMML pipeline so Chinese headings, OMML math equations,
 * merged/shaded tables, textboxes, colors, alignments, and embedded images render accurately offline.
 */
export async function parseDocxBytes(
  bytes: Uint8Array,
  titleFallback?: string
): Promise<ParsedOfficeDocument> {
  const zipIndex = parseZipCentralDirectory(bytes);
  const metadataPromise = extractDocxMetadataText(bytes, zipIndex);
  const docXmlPromise = zipIndex
    ? readZipEntryUtf8(bytes, zipIndex, 'word/document.xml', MAX_ZIP_DOC_XML_BYTES)
    : Promise.resolve(null);

  const [docXml, metadataText] = await Promise.all([docXmlPromise, metadataPromise]);

  // 1) Route rich OOXML documents (OMML math, merged/shaded tables, textboxes, alignments,
  //    colors/highlights, SDTs, outline levels, or styles-less headings) through our high-fidelity OOXML renderer.
  if (zipIndex && docXml && needsEnhancedOoxmlRenderer(docXml, zipIndex.has('word/styles.xml'))) {
    try {
      const richBody = await renderOoxmlDocument(bytes, zipIndex, docXml);
      if (richBody) {
        return buildParsedResult(richBody, titleFallback, metadataText);
      }
    } catch {
      // Fall through to mammoth / fallback below
    }
  }

  // 2) Standard mammoth pipeline with Chinese/WPS styleMap and safe image conversion.
  try {
    const mammoth = await loadMammoth();
    const result = await mammoth.convertToHtml(
      { arrayBuffer: toExactArrayBuffer(bytes) },
      buildMammothConvertOptions(mammoth)
    );
    const bodyHtml = postProcessMammothHtml(result?.value ?? '');
    if (bodyHtml) {
      return buildParsedResult(bodyHtml, titleFallback, metadataText);
    }

    // Mammoth returned empty body despite having word/document.xml -> recover via OOXML renderer
    if (zipIndex && docXml) {
      const recovered = await renderOoxmlDocument(bytes, zipIndex, docXml).catch(() => '');
      if (recovered) {
        return buildParsedResult(recovered, titleFallback, metadataText);
      }
    }

    return buildParsedResult(bodyHtml, titleFallback, metadataText);
  } catch (err) {
    if (isZipBytes(bytes)) {
      return parseDocxFallbackFromZip(bytes, zipIndex, docXml, titleFallback, metadataText);
    }
    throw err;
  }
}
