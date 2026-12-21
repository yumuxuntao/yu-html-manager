import { wrapDocumentBodyHtml } from './format';

export interface ParsedOfficeDocument {
  html: string;
  title?: string;
  excerpt: string;
  searchText: string;
  metadataText?: string;
}

interface MammothBrowserApi {
  convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages?: unknown[] }>;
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeXmlEntities(text: string): string {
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

const MAX_ZIP_META_XML_BYTES = 256 * 1024;
const MAX_ZIP_DOC_XML_BYTES = 16 * 1024 * 1024;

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

/**
 * Lightweight zero-dependency ZIP central-directory reader to recover word/document.xml
 * when mammoth throws on non-standard mobile/WPS DOCX packages.
 */
async function extractZipEntryUtf8(
  bytes: Uint8Array,
  targetEntryLower: string,
  maxOutputBytes: number
): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.length - 65_557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) return null;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (cursor + 46 <= cdEnd) {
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
    const entryName = decoder.decode(nameBytes).replace(/\\/g, '/').toLowerCase();

    if (entryName === targetEntryLower) {
      if (uncompSize > maxOutputBytes) return null;
      if (localHeaderOffset + 30 > bytes.length) return null;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > bytes.length) return null;
      const entryData = bytes.subarray(dataStart, dataEnd);
      if (method === 0) {
        if (entryData.byteLength > maxOutputBytes) return null;
        return decoder.decode(entryData);
      }
      if (method === 8) {
        const inflated = await inflateRawBytes(entryData, maxOutputBytes);
        return inflated ? decoder.decode(inflated) : null;
      }
      return null;
    }

    cursor = nextCursor;
  }
  return null;
}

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

async function extractDocxMetadataText(bytes: Uint8Array): Promise<string | undefined> {
  if (!isZipBytes(bytes)) return undefined;
  try {
    const [coreXml, appXml] = await Promise.all([
      extractZipEntryUtf8(bytes, 'docprops/core.xml', MAX_ZIP_META_XML_BYTES),
      extractZipEntryUtf8(bytes, 'docprops/app.xml', MAX_ZIP_META_XML_BYTES),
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
  titleFallback?: string,
  metadataText?: string
): Promise<ParsedOfficeDocument> {
  const resolvedTitle = titleFallback?.trim() || '未命名 Word 文档';
  const xml = await extractZipEntryUtf8(bytes, 'word/document.xml', MAX_ZIP_DOC_XML_BYTES);
  const paragraphs = xml ? extractParagraphsFromWordXml(xml) : [];
  const note =
    '<div class="hv-doc-note">该 DOCX 使用了兼容模式提取正文；原文件已完整保存，如需完整排版与图表可点击下方「其他应用」查看。</div>';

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
  const metadataPromise = extractDocxMetadataText(bytes);
  try {
    const mammoth = await loadMammoth();
    const [result, metadataText] = await Promise.all([
      mammoth.convertToHtml({ arrayBuffer: toExactArrayBuffer(bytes) }),
      metadataPromise,
    ]);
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
      metadataText,
    };
  } catch (err) {
    if (isZipBytes(bytes)) {
      const metadataText = await metadataPromise;
      return parseDocxFallbackFromZip(bytes, titleFallback, metadataText);
    }
    throw err;
  }
}
