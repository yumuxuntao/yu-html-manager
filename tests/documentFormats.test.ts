import { describe, expect, it } from 'vitest';
import {
  DOC_RENDERER_VERSION,
  base64ToBytes,
  bytesToBase64,
  ensureFormatFileName,
  getDocumentFormat,
  inferFormatFromNameOrMime,
  isRenderedDocHtmlCurrent,
  parseDocxBytes,
  parseLegacyDocBytes,
  sniffDocument,
  stripDocumentExt,
  wrapDocumentBodyHtml,
} from '@/core/doc';
import { vaultDb } from '@/core/storage';

const enc = new TextEncoder();

async function deflateRawWeb(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  void writer.write(copy).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function buildSyntheticZip(
  entries: Array<{ name: string; data: Uint8Array; deflate?: boolean }>
): Promise<Uint8Array> {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const rawData = entry.data;
    const method = entry.deflate ? 8 : 0;
    const compData = entry.deflate ? await deflateRawWeb(rawData) : rawData;
    const crc = crc32(rawData);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compData.length, true);
    lv.setUint32(22, rawData.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, compData);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compData.length, true);
    cv.setUint32(24, rawData.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + compData.length;
  }

  const centralTotal = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralTotal, true);
  ev.setUint32(16, offset, true);

  const totalLen = offset + centralTotal + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

async function buildValidSyntheticDocx(
  paragraphText: string,
  options?: { leadingPadBytes?: number; creator?: string }
): Promise<Uint8Array> {
  const entries: Array<{ name: string; data: Uint8Array; deflate?: boolean }> = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
      ),
    },
  ];
  if (options?.creator) {
    entries.push({
      name: 'docProps/core.xml',
      deflate: true,
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${options.creator}</dc:creator></cp:coreProperties>`
      ),
    });
  }
  if (options?.leadingPadBytes && options.leadingPadBytes > 0) {
    entries.push({
      name: 'docProps/thumbnail.bin',
      data: new Uint8Array(options.leadingPadBytes).fill(0x41),
    });
  }
  entries.push({
    name: 'word/document.xml',
    data: enc.encode(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p></w:body></w:document>`
    ),
  });
  return buildSyntheticZip(entries);
}

function buildSyntheticWord97Ole2(text: string): Uint8Array {
  // Minimal valid CFBF (512-byte sectors) with Root Entry, WordDocument (FIB + UTF-16LE text), and 0Table (CLX Piece Table)
  // Sectors:
  // Header: bytes 0..511
  // Sector 0: FAT
  // Sector 1: Directory (Root, WordDocument, 0Table)
  // Sector 2..5: WordDocument stream (2048 bytes: FIB 0..1023, UTF-16LE text at offset 1024)
  // Sector 6: 0Table stream (CLX with 1 UTF-16LE piece pointing to fc=1024)
  const totalSectors = 7;
  const buf = new Uint8Array(512 * (1 + totalSectors));
  const view = new DataView(buf.buffer);

  // CFBF Header
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x003e, true); // minor version
  view.setUint16(26, 0x0003, true); // major version 3 (512-byte sectors)
  view.setUint16(28, 0xfffe, true); // little-endian
  view.setUint16(30, 9, true); // sector shift (512)
  view.setUint16(32, 6, true); // mini sector shift (64)
  view.setUint32(44, 1, true); // num FAT sectors
  view.setUint32(48, 1, true); // first directory sector = 1
  view.setUint32(56, 0x1000, true); // mini stream cutoff = 4096 (both streams >= 4096 or use regular sectors -> set cutoff 0)
  view.setUint32(56, 0, true); // mini stream cutoff = 0 so all streams use regular FAT
  view.setUint32(60, 0xfffffffe, true); // first mini FAT sector = ENDOFCHAIN
  view.setUint32(68, 0xfffffffe, true); // first DIFAT sector = ENDOFCHAIN
  view.setUint32(76, 0, true); // DIFAT[0] = sector 0 (FAT)
  for (let i = 1; i < 109; i++) {
    view.setUint32(76 + i * 4, 0xffffffff, true);
  }

  // Sector 0: FAT
  const fatOff = 512;
  for (let i = 0; i < 128; i++) view.setUint32(fatOff + i * 4, 0xffffffff, true);
  view.setUint32(fatOff + 0 * 4, 0xfffffffd, true); // FATSECT
  view.setUint32(fatOff + 1 * 4, 0xfffffffe, true); // Directory ENDOFCHAIN
  view.setUint32(fatOff + 2 * 4, 3, true);
  view.setUint32(fatOff + 3 * 4, 4, true);
  view.setUint32(fatOff + 4 * 4, 5, true);
  view.setUint32(fatOff + 5 * 4, 0xfffffffe, true); // WordDocument ENDOFCHAIN
  view.setUint32(fatOff + 6 * 4, 0xfffffffe, true); // 0Table ENDOFCHAIN

  // Sector 1: Directory entries (128 bytes each)
  const dirOff = 512 * 2;
  const writeDirEntry = (idx: number, name: string, type: number, startSect: number, size: number) => {
    const base = dirOff + idx * 128;
    for (let i = 0; i < name.length; i++) {
      view.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    view.setUint16(base + name.length * 2, 0, true);
    view.setUint16(base + 64, (name.length + 1) * 2, true);
    buf[base + 66] = type; // 5=root, 2=stream
    buf[base + 67] = 1; // black
    view.setUint32(base + 68, 0xffffffff, true);
    view.setUint32(base + 72, 0xffffffff, true);
    view.setUint32(base + 76, 0xffffffff, true);
    view.setUint32(base + 116, startSect, true);
    view.setUint32(base + 120, size, true);
  };

  // WordDocument content (sectors 2..5 = 2048 bytes)
  const wordOff = 512 * 3;
  view.setUint16(wordOff + 0, 0xa5ec, true); // wIdent
  view.setUint16(wordOff + 2, 193, true); // nFib
  view.setUint16(wordOff + 10, 0x0000, true); // flags: bit 9 = 0 => 0Table
  view.setUint32(wordOff + 0x004c, text.length, true); // ccpText
  // CLX in 0Table: 1 byte (0x02) + 4 bytes (lcb=16) + 2*4 bytes CPs + 8 bytes PCD = 21 bytes
  const clxSize = 1 + 4 + 8 + 8;
  view.setUint32(wordOff + 0x01a2, 0, true); // fcClx = 0
  view.setUint32(wordOff + 0x01a6, clxSize, true); // lcbClx

  const textStartInWordDoc = 1024;
  for (let i = 0; i < text.length; i++) {
    view.setUint16(wordOff + textStartInWordDoc + i * 2, text.charCodeAt(i), true);
  }

  // Sector 6: 0Table stream (CLX)
  const tblOff = 512 * 7;
  buf[tblOff + 0] = 0x02; // clxt = Pcdt
  view.setUint32(tblOff + 1, 16, true); // lcb = 8 (2 CPs) + 8 (1 PCD)
  view.setUint32(tblOff + 5, 0, true); // CP[0] = 0
  view.setUint32(tblOff + 9, text.length, true); // CP[1] = text.length
  // PCD[0] at tblOff + 13 (8 bytes): bytes 0..1=0, bytes 2..5=fc (bit 30 = 0 => UTF-16LE), bytes 6..7=0
  view.setUint32(tblOff + 13 + 2, textStartInWordDoc, true);

  writeDirEntry(0, 'Root Entry', 5, 0xfffffffe, 0);
  writeDirEntry(1, 'WordDocument', 2, 2, 2048);
  writeDirEntry(2, '0Table', 2, 6, clxSize);

  return buf;
}

describe('document format helpers & sniffDocument', () => {
  it('identifies PDF, DOCX, DOC, and HTML formats accurately while rejecting non-document binaries', () => {
    // PDF by magic even with generic filename
    const pdfBytes = enc.encode('%PDF-1.7\n1 0 obj<<>>endobj');
    const pdfRes = sniffDocument({ rawBytes: pdfBytes, fileName: 'download.bin' });
    expect(pdfRes.verdict).toBe('ok');
    expect(pdfRes.format).toBe('pdf');

    // DOCX (ZIP with word/document.xml)
    const docxFakeZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc.encode('xxxxword/document.xml')]);
    const docxRes = sniffDocument({ rawBytes: docxFakeZip, fileName: 'spec.docx' });
    expect(docxRes.verdict).toBe('ok');
    expect(docxRes.format).toBe('docx');

    // Non-DOCX ZIP (e.g. XLSX or generic archive) must be rejected
    const xlsxFakeZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc.encode('xxxxxl/workbook.xml')]);
    expect(sniffDocument({ rawBytes: xlsxFakeZip, fileName: 'sheet.xlsx' }).verdict).toBe('non-html');
    expect(sniffDocument({ rawBytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), fileName: 'archive.zip' }).verdict).toBe('non-html');

    // OLE2 DOC
    const docOle2 = buildSyntheticWord97Ole2('项目计划\r第二段内容');
    const docRes = sniffDocument({ rawBytes: docOle2, fileName: 'plan.doc' });
    expect(docRes.verdict).toBe('ok');
    expect(docRes.format).toBe('doc');

    // RTF disguised as .doc
    const rtfBytes = enc.encode('{\\rtf1\\ansi\\ansicpg936 Hello \\u20013?\\u25991?\\par}');
    const rtfRes = sniffDocument({ rawBytes: rtfBytes, fileName: 'legacy.doc' });
    expect(rtfRes.verdict).toBe('ok');
    expect(rtfRes.format).toBe('doc');

    // Normal HTML still routes cleanly to html
    const htmlRes = sniffDocument({ rawText: '<!doctype html><html><body><h1>Hi</h1></body></html>' });
    expect(htmlRes.verdict).toBe('ok');
    expect(htmlRes.format).toBe('html');
    expect(htmlRes.htmlResult?.verdict).toBe('ok');
  });

  it('handles format metadata, filename normalization, and base64 round-trip', () => {
    expect(getDocumentFormat(undefined)).toBe('html');
    expect(getDocumentFormat({ format: 'pdf' })).toBe('pdf');
    expect(inferFormatFromNameOrMime('paper.pdf.1')).toBe('pdf');
    expect(inferFormatFromNameOrMime('notes.docx.2')).toBe('docx');
    expect(inferFormatFromNameOrMime('old.doc', 'application/msword')).toBe('doc');
    expect(stripDocumentExt('folder/报告.pdf.1')).toBe('报告');
    expect(ensureFormatFileName('报告', '报告', 'pdf')).toBe('报告.pdf');
    expect(ensureFormatFileName('spec.docx', 'spec', 'docx')).toBe('spec.docx');

    const raw = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    expect(Array.from(base64ToBytes(bytesToBase64(raw)))).toEqual(Array.from(raw));
  });
});

describe('parseLegacyDocBytes - offline .doc parser', () => {
  it('parses true binary Word 97-2003 OLE2/CFBF UTF-16LE Chinese text and escapes HTML safely', async () => {
    const ole2 = buildSyntheticWord97Ole2('季度总结 <script>alert(1)</script>\r核心指标增长 35%');
    const parsed = await parseLegacyDocBytes(ole2, '季度总结');
    expect(parsed.searchText).toContain('季度总结');
    expect(parsed.searchText).toContain('核心指标增长 35%');
    expect(parsed.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(parsed.html).not.toContain('<script>alert(1)</script>');
  });

  it('parses RTF-disguised .doc with Unicode Chinese escapes', async () => {
    const rtf = enc.encode(
      '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 SimSun;}}Hello \\u20320?\\u22909?\\par Second line}'
    );
    const parsed = await parseLegacyDocBytes(rtf, 'RTF 测试');
    expect(parsed.searchText).toContain('Hello 你好');
    expect(parsed.searchText).toContain('Second line');
    expect(parsed.html).toContain('Hello 你好');
  });

  it('parses WordprocessingML XML .doc', async () => {
    const xml = enc.encode(
      '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Word.Document"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body><w:p><w:r><w:t>XML 文档正文</w:t></w:r></w:p></w:body></w:wordDocument>'
    );
    const parsed = await parseLegacyDocBytes(xml, 'XML 测试');
    expect(parsed.searchText).toContain('XML 文档正文');
    expect(parsed.html).toContain('XML 文档正文');
  });

  it('parses HTML-disguised .doc', async () => {
    const htmlDoc = enc.encode('<!doctype html><html><head><title>导出报告</title></head><body><p>HTML 伪装 DOC</p></body></html>');
    const parsed = await parseLegacyDocBytes(htmlDoc, '导出报告');
    expect(parsed.searchText).toContain('HTML 伪装 DOC');
    expect(parsed.html).toContain('HTML 伪装 DOC');
  });
});

describe('parseDocxBytes & DOCX sniffing resilience', () => {
  it('sniffs DOCX with application/zip MIME, large leading thumbnail, .docm, and RTF-as-docx', async () => {
    const paddedDocx = await buildValidSyntheticDocx('大缩略图测试', { leadingPadBytes: 24 * 1024 });
    const sniffPadded = sniffDocument({
      rawBytes: paddedDocx,
      fileName: 'opaque_id_12345',
      mimeType: 'application/zip',
    });
    expect(sniffPadded.verdict).toBe('ok');
    expect(sniffPadded.format).toBe('docx');

    expect(inferFormatFromNameOrMime('macro.docm')).toBe('docx');
    expect(
      inferFormatFromNameOrMime(undefined, 'application/vnd.ms-word.document.macroenabled.12')
    ).toBe('docx');

    const rtfAsDocx = enc.encode('{\\rtf1\\ansi Hello RTF as docx\\par}');
    const sniffRtfDocx = sniffDocument({ rawBytes: rtfAsDocx, fileName: 'exported.docx' });
    expect(sniffRtfDocx.verdict).toBe('ok');
    expect(sniffRtfDocx.format).toBe('doc');
  });

  it('parses valid DOCX bytes (including subarray with non-zero byteOffset) and extracts docProps metadata', async () => {
    const docx = await buildValidSyntheticDocx('你好 DOCX 主链路测试', { creator: 'DeepSeek' });
    const wrapper = new Uint8Array(docx.length + 16);
    wrapper.set(docx, 11);
    const sliced = wrapper.subarray(11, 11 + docx.length);
    expect(sliced.byteOffset).toBe(11);

    const parsed = await parseDocxBytes(sliced, '测试文档');
    expect(parsed.searchText).toContain('你好 DOCX 主链路测试');
    expect(parsed.html).toContain('你好 DOCX 主链路测试');
    expect(parsed.html).toContain('data-hv-format="docx"');
    expect(parsed.metadataText).toContain('DeepSeek');
  });

  it('falls back cleanly to direct XML extraction when mammoth throws on non-standard DOCX ZIP', async () => {
    // Malformed word/styles.xml causes mammoth XML parser to throw, while word/document.xml is deflated inside ZIP
    const quirkyDocx = await buildSyntheticZip([
      {
        name: '[Content_Types].xml',
        data: enc.encode('<Types><unclosed-broken-xml'),
      },
      {
        name: 'word/document.xml',
        deflate: true,
        data: enc.encode(
          '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>兼容模式正文 &lt;script&gt;alert(1)&lt;/script&gt;</w:t></w:r></w:p></w:body></w:document>'
        ),
      },
    ]);

    const parsed = await parseDocxBytes(quirkyDocx, 'WPS 兼容文档');
    expect(parsed.searchText).toContain('兼容模式正文');
    // OOXML-first routing parses valid word/document.xml directly without needing fallback note
    expect(parsed.html).toContain('兼容模式正文');
    expect(parsed.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(parsed.html).not.toContain('<script>alert(1)</script>');
  });

  it('rejects oversized docProps XML safely (ZIP bomb guard) and decodes XML entities in a single pass', async () => {
    const oversizedCore = `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${'A'.repeat(300 * 1024)}</dc:creator></cp:coreProperties>`;
    const bombDocx = await buildSyntheticZip([
      { name: '[Content_Types].xml', data: enc.encode('<Types><broken') },
      { name: 'docProps/core.xml', deflate: true, data: enc.encode(oversizedCore) },
      {
        name: 'word/document.xml',
        deflate: true,
        data: enc.encode(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>字面量 &amp;lt;tag&amp;gt;</w:t></w:r></w:p></w:body></w:document>'
        ),
      },
    ]);
    const parsed = await parseDocxBytes(bombDocx, '防炸弹文档');
    expect(parsed.metadataText).toBeUndefined();
    expect(parsed.searchText).toContain('字面量 &lt;tag&gt;');
  });

  it('returns graceful fallback notice for protected/empty DOCX ZIP while rejecting non-ZIP bytes', async () => {
    const emptyZip = await buildSyntheticZip([{ name: 'EncryptedPackage', data: enc.encode('opaque') }]);
    const fallback = await parseDocxBytes(emptyZip, '受保护文档');
    expect(fallback.html).toContain('其他应用');

    await expect(parseDocxBytes(enc.encode('not-a-zip-file'), '坏文件')).rejects.toThrow();
  });
});

async function buildRichSyntheticDocx(parts: {
  documentBodyXml: string;
  stylesXml?: string;
  relsXml?: string;
  numberingXml?: string;
  extraEntries?: Array<{ name: string; data: Uint8Array; deflate?: boolean }>;
}): Promise<Uint8Array> {
  const entries: Array<{ name: string; data: Uint8Array; deflate?: boolean }> = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="svg" ContentType="image/svg+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
      ),
    },
    {
      name: 'word/document.xml',
      deflate: true,
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?>` +
          `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
          `xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ` +
          `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
          `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
          `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
          `xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
          `<w:body>${parts.documentBodyXml}</w:body></w:document>`
      ),
    },
  ];

  if (parts.stylesXml) {
    entries.push({ name: 'word/styles.xml', deflate: true, data: enc.encode(parts.stylesXml) });
  }
  if (parts.relsXml) {
    entries.push({
      name: 'word/_rels/document.xml.rels',
      deflate: true,
      data: enc.encode(parts.relsXml),
    });
  }
  if (parts.numberingXml) {
    entries.push({
      name: 'word/numbering.xml',
      deflate: true,
      data: enc.encode(parts.numberingXml),
    });
  }
  if (parts.extraEntries) {
    entries.push(...parts.extraEntries);
  }
  return buildSyntheticZip(entries);
}

// Valid 1x1 transparent PNG
const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('upgraded DOCX rendering (Chinese headings, OMML math, tables, textboxes, images, cache version)', () => {
  it('maps Chinese Word/WPS heading styles (标题 1 / 标题 2) accurately with and without styles.xml', async () => {
    // 1) With styles.xml (mammoth styleMap path)
    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:style w:type="paragraph" w:styleId="a3"><w:name w:val="标题 1"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="a4"><w:name w:val="标题 2"/></w:style>' +
      '</w:styles>';
    const docxWithStyles = await buildRichSyntheticDocx({
      stylesXml,
      documentBodyXml:
        '<w:p><w:pPr><w:pStyle w:val="a3"/></w:pPr><w:r><w:t>第一章 量子力学基础</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="a4"/></w:pPr><w:r><w:t>1.1 波函数</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>正文内容段落。</w:t></w:r></w:p>',
    });

    const parsed1 = await parseDocxBytes(docxWithStyles);
    expect(parsed1.html).toContain('<h1>第一章 量子力学基础</h1>');
    expect(parsed1.html).toContain('<h2>1.1 波函数</h2>');
    expect(parsed1.title).toBe('第一章 量子力学基础');
    expect(isRenderedDocHtmlCurrent(parsed1.html)).toBe(true);

    // 2) Without styles.xml (direct OOXML fallback path)
    const docxWithoutStyles = await buildRichSyntheticDocx({
      documentBodyXml:
        '<w:p><w:pPr><w:pStyle w:val="标题 1"/></w:pPr><w:r><w:t>实验报告总结</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>无 styles.xml 仍可识别标题。</w:t></w:r></w:p>',
    });
    const parsed2 = await parseDocxBytes(docxWithoutStyles);
    expect(parsed2.html).toContain('<h1>实验报告总结</h1>');
    expect(parsed2.title).toBe('实验报告总结');
  });

  it('renders OMML math equations (fraction, sup/sub, radical, nary, delimiter, matrix, accent) without dropping content', async () => {
    const mathBody =
      '<w:p><w:r><w:t>爱因斯坦质能与力学公式：</w:t></w:r>' +
      '<m:oMath>' +
      '<m:r><m:t>E=</m:t></m:r>' +
      '<m:sSup><m:e><m:r><m:t>mc</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>' +
      '</m:oMath></w:p>' +
      '<w:p><m:oMathPara><m:oMath>' +
      '<m:acc><m:accPr><m:chr m:val="&#x20D7;"/></m:accPr><m:e><m:r><m:t>F</m:t></m:r></m:e></m:acc>' +
      '<m:r><m:t>=</m:t></m:r>' +
      '<m:f><m:num><m:rad><m:e><m:sSub><m:e><m:r><m:t>a</m:t></m:r></m:e><m:sub><m:r><m:t>0</m:t></m:r></m:sub></m:sSub></m:e></m:rad></m:num>' +
      '<m:den><m:sSup><m:e><m:r><m:t>r</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:den></m:f>' +
      '<m:r><m:t>+</m:t></m:r>' +
      '<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub><m:r><m:t>i=1</m:t></m:r></m:sub><m:sup><m:r><m:t>n</m:t></m:r></m:sup><m:e><m:r><m:t>x</m:t></m:r></m:e></m:nary>' +
      '<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr><m:e><m:m><m:mr><m:e><m:r><m:t>1</m:t></m:r></m:e><m:e><m:r><m:t>0</m:t></m:r></m:e></m:mr></m:m></m:e></m:d>' +
      '<m:r><m:rPr><m:nor/></m:rPr><m:t>&lt;img onerror=alert(1)&gt;</m:t></m:r>' +
      '</m:oMath></m:oMathPara></w:p>';

    const docx = await buildRichSyntheticDocx({ documentBodyXml: mathBody });
    const parsed = await parseDocxBytes(docx, '物理公式');

    expect(parsed.html).toContain('hv-math-inline');
    expect(parsed.html).toContain('hv-math-block');
    expect(parsed.html).toContain('hv-frac');
    expect(parsed.html).toContain('hv-frac-num');
    expect(parsed.html).toContain('hv-frac-den');
    expect(parsed.html).toContain('hv-rad');
    expect(parsed.html).toContain('√');
    expect(parsed.html).toContain('<sup>2</sup>');
    expect(parsed.html).toContain('<sub>0</sub>');
    expect(parsed.html).toContain('hv-nary');
    expect(parsed.html).toContain('∑');
    expect(parsed.html).toContain('hv-acc');
    expect(parsed.html).toContain('→');
    expect(parsed.html).toContain('hv-matrix');
    // Strict HTML escaping inside math text
    expect(parsed.html).toContain('&lt;img onerror=alert(1)&gt;');
    expect(parsed.html).not.toContain('<img onerror=alert(1)>');
  });

  it('renders complex tables with gridSpan, vMerge, header rows, and cell shading accurately', async () => {
    const tableBody =
      '<w:tbl>' +
      '<w:tr><w:trPr><w:tblHeader/></w:trPr>' +
      '<w:tc><w:tcPr><w:gridSpan w:val="2"/><w:shd w:val="clear" w:fill="1E3A8A"/></w:tcPr><w:p><w:r><w:t>合并表头</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:shd w:val="clear" w:fill="E2E8F0"/></w:tcPr><w:p><w:r><w:t>备注</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:vMerge w:val="restart"/><w:shd w:val="clear" w:fill="FEF3C7"/></w:tcPr><w:p><w:r><w:t>纵向合并单元格</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>行1列2</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>' +
      '<w:tc><w:p><w:r><w:t>行2列2</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '</w:tbl>';

    const docx = await buildRichSyntheticDocx({ documentBodyXml: tableBody });
    const parsed = await parseDocxBytes(docx, '表格测试');

    expect(parsed.html).toContain('hv-table-wrap');
    expect(parsed.html).toContain('<thead>');
    expect(parsed.html).toContain('<th colspan="2"');
    expect(parsed.html).toContain('background-color:#1e3a8a');
    expect(parsed.html).toContain('background-color:#e2e8f0');
    expect(parsed.html).toContain('<td rowspan="2" style="background-color:#fef3c7">');
    expect(parsed.html).toContain('纵向合并单元格');
    expect(parsed.html).toContain('行2列2');
    // Second body row should only emit 2 <td> cells because col 0 is vertically merged
    const tbodyMatch = /<tbody>([\s\S]*?)<\/tbody>/.exec(parsed.html);
    expect(tbodyMatch).toBeTruthy();
    const trMatches = tbodyMatch![1].match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
    expect(trMatches).toHaveLength(2);
    expect(trMatches[1].match(/<td\b/g)).toHaveLength(2);
  });

  it('preserves textbox content without duplicating AlternateContent Choice/Fallback', async () => {
    const textboxBody =
      '<w:p><w:r><w:t>正文引导段落</w:t></w:r>' +
      '<mc:AlternateContent>' +
      '<mc:Choice Requires="wps"><w:drawing><w:txbxContent><w:p><w:r><w:t>重要提示文本框内容</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice>' +
      '<mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>重要提示文本框内容</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback>' +
      '</mc:AlternateContent></w:p>';

    const docx = await buildRichSyntheticDocx({ documentBodyXml: textboxBody });
    const parsed = await parseDocxBytes(docx, '文本框测试');

    expect(parsed.html).toContain('hv-textbox');
    expect(parsed.html).toContain('重要提示文本框内容');
    // Must appear exactly once in body HTML (not duplicated across Choice + Fallback)
    const occurrences = parsed.html.split('重要提示文本框内容').length - 1;
    expect(occurrences).toBe(1);
  });

  it('renders embedded PNG images safely while blocking untrusted SVG images and javascript: links', async () => {
    const relsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' +
      '<Relationship Id="rIdSvg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/evil.svg"/>' +
      '<Relationship Id="rIdSafeLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/docs" TargetMode="External"/>' +
      '<Relationship Id="rIdBadLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>' +
      '</Relationships>';

    const bodyXml =
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>' +
      '<w:r><w:drawing><wp:docPr id="1" name="图1" descr="实验波形"/><a:blip r:embed="rIdImg1"/></w:drawing></w:r>' +
      '<w:r><w:drawing><a:blip r:embed="rIdSvg"/></w:drawing></w:r>' +
      '</w:p>' +
      '<w:p>' +
      '<w:hyperlink r:id="rIdSafeLink"><w:r><w:t>安全链接</w:t></w:r></w:hyperlink>' +
      '<w:hyperlink r:id="rIdBadLink"><w:r><w:t>危险链接</w:t></w:r></w:hyperlink>' +
      '</w:p>';

    const docx = await buildRichSyntheticDocx({
      relsXml,
      documentBodyXml: bodyXml,
      extraEntries: [
        { name: 'word/media/image1.png', data: TINY_PNG_BYTES },
        {
          name: 'word/media/evil.svg',
          data: enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        },
      ],
    });

    const parsed = await parseDocxBytes(docx, '图文安全测试');
    expect(parsed.html).toContain('hv-align-center');
    expect(parsed.html).toContain('data:image/png;base64,');
    expect(parsed.html).toContain('alt="实验波形"');
    expect(parsed.html).not.toContain('image/svg+xml');
    expect(parsed.html).not.toContain('<script>alert(1)</script>');
    expect(parsed.html).toContain('href="https://example.com/docs"');
    expect(parsed.html).not.toContain('javascript:alert(1)');
    expect(parsed.html).toContain('危险链接');
  });

  it('detects stale renderedHtml via isRenderedDocHtmlCurrent and refreshes IndexedDB cache from raw binary', async () => {
    expect(DOC_RENDERER_VERSION).toBeGreaterThanOrEqual(3);

    const legacyV1Html =
      '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8" /><title>旧缓存</title></head>' +
      '<body data-hv-format="docx"><article class="hv-doc-paper"><p>旧版坏渲染</p></article></body></html>';
    const olderVersionHtml =
      '<!doctype html><html><head><meta name="hv-doc-ver" content="1" /></head>' +
      '<body data-hv-format="docx" data-hv-doc-ver="1"><article class="hv-doc-paper"><p>v1</p></article></body></html>';
    const freshHtml = wrapDocumentBodyHtml('新版文档', '<p>正文</p>', 'DOCX');

    expect(isRenderedDocHtmlCurrent(null)).toBe(false);
    expect(isRenderedDocHtmlCurrent('')).toBe(false);
    expect(isRenderedDocHtmlCurrent(legacyV1Html)).toBe(false);
    expect(isRenderedDocHtmlCurrent(olderVersionHtml)).toBe(false);
    expect(isRenderedDocHtmlCurrent(freshHtml)).toBe(true);
    expect(freshHtml).toContain(`data-hv-doc-ver="${DOC_RENDERER_VERSION}"`);
    expect(freshHtml).toContain(`<meta name="hv-doc-ver" content="${DOC_RENDERER_VERSION}" />`);

    // Simulate stale IndexedDB cache record for an already-imported DOCX with OMML formula
    const mathDocx = await buildRichSyntheticDocx({
      documentBodyXml:
        '<w:p><m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara></w:p>',
    });
    const docId = `doc_stale_cache_${Date.now()}`;
    const now = Date.now();
    await vaultDb.saveDocument(
      {
        id: docId,
        title: '旧缓存公式文档',
        fileName: 'formula.docx',
        format: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        categoryId: 'inbox',
        sourceAppId: 'unknown',
        sourceAppName: '未知来源',
        sizeBytes: mathDocx.byteLength,
        contentHash: `hash_${docId}`,
        encoding: 'binary',
        isMhtml: false,
        isFragment: false,
        version: 1,
        starred: false,
        excerpt: '旧缓存',
        cover: { accentColor: '#1D4ED8', bgTone: 'light', heading: '旧缓存公式文档', summary: '', features: [], layoutHint: 'article' },
        createdAt: now,
        updatedAt: now,
        lastOpenedAt: now,
      },
      {
        docId,
        rawBinary: new Uint8Array(mathDocx).buffer,
        renderedHtml: legacyV1Html,
        searchText: '旧缓存',
      }
    );

    const storedBefore = await vaultDb.getDocumentRecord(docId);
    expect(isRenderedDocHtmlCurrent(storedBefore?.renderedHtml)).toBe(false);

    // Same re-render + refresh contract used by openDocument in useAppController
    if (!isRenderedDocHtmlCurrent(storedBefore?.renderedHtml)) {
      const bytes = await vaultDb.getDocumentBinary(docId);
      expect(bytes).toBeTruthy();
      const reparsed = await parseDocxBytes(bytes!, '旧缓存公式文档');
      await vaultDb.updateDocumentRenderedHtml(docId, reparsed.html);
    }

    const storedAfter = await vaultDb.getDocumentRecord(docId);
    expect(isRenderedDocHtmlCurrent(storedAfter?.renderedHtml)).toBe(true);
    expect(storedAfter?.renderedHtml).toContain('hv-frac');
    expect(storedAfter?.renderedHtml).not.toContain('旧版坏渲染');

    await vaultDb.deleteDocument(docId);
  });

  it('recognizes hv-doc-ver inside large (>4KB) Word-HTML <head> and aligns RTF/WPS MIME inference', () => {
    const hugeStyle = `body{font-family:SimSun}/*${'x'.repeat(6 * 1024)}*/`;
    const largeHeadHtml =
      `<!doctype html><html><head><meta charset="UTF-8" /><style>${hugeStyle}</style>` +
      `<meta name="hv-doc-ver" content="${DOC_RENDERER_VERSION}" /></head><body><p>Word HTML</p></body></html>`;
    expect(isRenderedDocHtmlCurrent(largeHeadHtml)).toBe(true);

    expect(inferFormatFromNameOrMime('legacy.rtf')).toBe('doc');
    expect(inferFormatFromNameOrMime(undefined, 'application/rtf')).toBe('doc');
    expect(inferFormatFromNameOrMime(undefined, 'text/rtf')).toBe('doc');
    expect(inferFormatFromNameOrMime(undefined, 'application/wps-office.doc')).toBe('doc');
    expect(inferFormatFromNameOrMime(undefined, 'application/wps-office.docx')).toBe('docx');
  });

  it('decodes %20 and normalizes /word/../media image paths, separates distinct numId lists, and guards vMerge edge cases', async () => {
    const relsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdSpace" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/chart%201.png"/>' +
      '<Relationship Id="rIdDotDot" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="/word/../word/media/chart%201.png"/>' +
      '</Relationships>';

    const numberingXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:abstractNum w:abstractNumId="10">' +
      '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>' +
      '<w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl>' +
      '</w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="10"/></w:num>' +
      '</w:numbering>';

    const bodyXml =
      // Two independent ordered lists (numId=1 and numId=2) + direct ilvl=1 jump
      '<w:p><w:pPr><w:jc w:val="left"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>列表一第1项</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>列表二第1项</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>列表二子项a</w:t></w:r></w:p>' +
      // Encoded image paths
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>' +
      '<w:r><w:drawing><a:blip r:embed="rIdSpace"/></w:drawing></w:r>' +
      '<w:r><w:drawing><a:blip r:embed="rIdDotDot"/></w:drawing></w:r></w:p>' +
      // Table: vMerge does NOT cross thead->tbody, and all-skipped continuation row does NOT inflate rowspan
      '<w:tbl>' +
      '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>表头格</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p><w:r><w:t>表体首行</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>合并起点</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr>' +
      '</w:tbl>';

    const docx = await buildRichSyntheticDocx({
      relsXml,
      numberingXml,
      documentBodyXml: bodyXml,
      extraEntries: [{ name: 'word/media/chart 1.png', data: TINY_PNG_BYTES }],
    });

    const parsed = await parseDocxBytes(docx, '边缘用例测试');
    // Both images resolved cleanly via %20 decoding and /word/../ normalization
    const imgMatches = parsed.html.match(/data:image\/png;base64,/g) ?? [];
    expect(imgMatches).toHaveLength(2);

    // Distinct numIds produce two separate <ol> elements (plus nested lower-alpha <ol>)
    expect(parsed.html).toContain('</ol>\n<ol>');
    expect(parsed.html).toContain('list-style-type:lower-alpha');

    // Header cell does not get rowspan="2" across thead->tbody, and body row 1 isn't swallowed
    expect(parsed.html).toContain('<thead><tr><th class="hv-cell-short"><p>表头格</p></th></tr></thead>');
    expect(parsed.html).toContain('表体首行');
    // All-skipped continuation row after "合并起点" must NOT inflate rowspan to 2
    expect(parsed.html).toContain('<td class="hv-cell-short"><p>合并起点</p></td>');
    expect(parsed.html).not.toContain('rowspan="2"');
  });

  it('resolves theme1.xml colors with themeTint/themeShade, inherits docDefaults + basedOn styles, and renders pBdr bottom rules + merged callout boxes', async () => {
    const themeXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:themeElements><a:clrScheme name="Custom">' +
      '<a:dk1><a:sysClr val="windowText" lastClr="111827"/></a:dk1>' +
      '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
      '<a:accent1><a:srgbClr val="1D4ED8"/></a:accent1>' +
      '<a:accent2><a:srgbClr val="0F172A"/></a:accent2>' +
      '</a:clrScheme></a:themeElements></a:theme>';

    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults>' +
      '<w:rPrDefault><w:rPr><w:rFonts w:eastAsia="Microsoft YaHei"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
      '</w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="CalloutBase">' +
      '<w:pPr>' +
      '<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:themeColor="accent1"/></w:pBdr>' +
      '<w:shd w:val="clear" w:themeFill="accent1" w:themeFillTint="1A"/>' +
      '<w:ind w:left="240" w:firstLine="360"/>' +
      '</w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="CalloutChild">' +
      '<w:basedOn w:val="CalloutBase"/>' +
      '<w:rPr><w:color w:themeColor="accent1" w:themeShade="80"/></w:rPr>' +
      '</w:style>' +
      '</w:styles>';

    const bodyXml =
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/>' +
      '<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="4" w:themeColor="accent2"/></w:pBdr>' +
      '<w:rPr><w:sz w:val="40"/></w:rPr></w:pPr>' +
      '<w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t>题库总纲</w:t></w:r></w:p>' +
      // Two consecutive paragraphs sharing inherited CalloutChild box -> merged into 1 <div class="hv-para-box">
      '<w:p><w:pPr><w:pStyle w:val="CalloutChild"/></w:pPr><w:r><w:t>提示第一行</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:pStyle w:val="CalloutChild"/></w:pPr><w:r><w:t>提示第二行</w:t></w:r></w:p>' +
      // Dark shading contrast guard
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="0F172A"/></w:pPr><w:r><w:t>深色横幅</w:t></w:r></w:p>';

    const docx = await buildRichSyntheticDocx({
      stylesXml,
      documentBodyXml: bodyXml,
      extraEntries: [{ name: 'word/theme/theme1.xml', deflate: true, data: enc.encode(themeXml) }],
    });

    const parsed = await parseDocxBytes(docx, '主题与边框测试');
    // docDefaults extracted to CSS vars
    expect(parsed.html).toContain('--hv-doc-fs-pt:11');
    expect(parsed.html).toContain('--hv-doc-lh:1.25');
    expect(parsed.html).toContain('Microsoft YaHei');
    // Title bottom navy border rule (accent2 = #0f172a) + unitless --hv-fs-pt:20
    expect(parsed.html).toContain('hv-has-bdr-b');
    expect(parsed.html).toContain('border-bottom:3px solid #0f172a');
    expect(parsed.html).toContain('--hv-fs-pt:20');
    // Theme tint on accent1 (#1d4ed8 with tint 1A ~= 0.102 -> #e8edfb) and shade 80 (~= 0.502 -> #0f276c)
    expect(parsed.html).toContain('border-left:4px solid #1d4ed8');
    expect(parsed.html).toContain('background-color:#e8edfb');
    expect(parsed.html).toContain('color:#0f276c');
    // Merged consecutive callout container wrapping both lines inside one <div class="hv-para-box">
    expect(parsed.html).toMatch(/<div class="hv-para-box"[^>]*>[\s\S]*提示第一行[\s\S]*提示第二行[\s\S]*<\/div>/);
    // Paragraph indent CSS vars
    expect(parsed.html).toContain('--hv-ind-l:16px');
    expect(parsed.html).toContain('--hv-ind-fl:24px');
    // Dark shading gets automatic white text contrast guard
    expect(parsed.html).toMatch(/background-color:#0f172a;color:#ffffff/);
  });

  it('renders TOC right-aligned tab rows (with dot leaders & hyperlinks), implicit TOC tabs, and non-TOC tab gaps', async () => {
    const bodyXml =
      // Explicit right tab stop with dot leader inside hyperlink (real Word TOC structure)
      '<w:p><w:pPr><w:pStyle w:val="TOC1"/>' +
      '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9026"/></w:tabs></w:pPr>' +
      '<w:hyperlink w:anchor="_Toc101">' +
      '<w:r><w:t>第一章 总论与导读</w:t></w:r>' +
      '<w:r><w:tab/></w:r>' +
      '<w:r><w:t>11</w:t></w:r>' +
      '</w:hyperlink></w:p>' +
      // Implicit single tab ending in short page number (python-docx style)
      '<w:p><w:r><w:t>精简说明与总览统计</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>4</w:t></w:r></w:p>' +
      // Non-TOC tab gap
      '<w:p><w:r><w:t>选项A</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>这是较长的正文内容说明</w:t></w:r></w:p>';

    const docx = await buildRichSyntheticDocx({ documentBodyXml: bodyXml });
    const parsed = await parseDocxBytes(docx, '目录制表符测试');

    expect(parsed.html).toContain('hv-tab-row');
    expect(parsed.html).toContain('hv-leader-dot');
    expect(parsed.html).toContain('hv-leader-none');
    expect(parsed.html).toContain('<a href="#_Toc101" rel="noopener noreferrer">第一章 总论与导读</a>');
    expect(parsed.html).toContain('<a href="#_Toc101" rel="noopener noreferrer">11</a>');
    expect(parsed.html).toContain('<span class="hv-tab-left">精简说明与总览统计</span>');
    expect(parsed.html).toContain('<span class="hv-tab-right">4</span>');
    expect(parsed.html).toContain('<span class="hv-tab-gap"></span>');
  });

  it('renders tables with tblGrid colgroups, explicit horizontal-only borders, tblStylePr, cell margins, and hv-cell-short', async () => {
    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:style w:type="table" w:styleId="AcademicTable">' +
      '<w:tblPr>' +
      '<w:tblBorders>' +
      '<w:top w:val="single" w:sz="12" w:color="1E293B"/>' +
      '<w:bottom w:val="single" w:sz="12" w:color="1E293B"/>' +
      '<w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/>' +
      '<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>' +
      '</w:tblBorders>' +
      '<w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>' +
      '</w:tblPr>' +
      '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="1E3A8A"/></w:tcPr></w:tblStylePr>' +
      '<w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:fill="F8FAFC"/></w:tcPr></w:tblStylePr>' +
      '</w:style></w:styles>';

    const tableXml =
      '<w:tbl>' +
      '<w:tblPr><w:tblStyle w:val="AcademicTable"/><w:tblLook w:val="04A0" w:firstRow="1" w:noHBand="0"/></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="6000"/><w:gridCol w:w="2000"/></w:tblGrid>' +
      '<w:tr><w:trPr><w:tblHeader/></w:trPr>' +
      '<w:tc><w:p><w:r><w:t>章节</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>内容提要与重点分布</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>合计</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '<w:tr>' +
      '<w:tc><w:p><w:r><w:t>第六章</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcBorders><w:bottom w:val="double" w:sz="6" w:color="2563EB"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>电磁学核心概念与综合计算题型</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>42</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '<w:tr>' +
      '<w:tc><w:p><w:r><w:t>第十一章</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>光学干涉衍射</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>18</w:t></w:r></w:p></w:tc>' +
      '</w:tr>' +
      '</w:tbl>';

    const docx = await buildRichSyntheticDocx({ stylesXml, documentBodyXml: tableXml });
    const parsed = await parseDocxBytes(docx, '三线表测试');

    expect(parsed.html).toContain('hv-tbl-explicit-borders');
    expect(parsed.html).toContain('<colgroup><col style="width:20%" /><col style="width:60%" /><col style="width:20%" /></colgroup>');
    expect(parsed.html).toContain('border-left:none');
    expect(parsed.html).toContain('border-right:none');
    expect(parsed.html).toContain('border-top:2px solid #1e293b');
    expect(parsed.html).toContain('border-bottom:3px double #2563eb');
    expect(parsed.html).toContain('background-color:#1e3a8a;color:#ffffff');
    expect(parsed.html).toContain('background-color:#f8fafc');
    expect(parsed.html).toContain('padding:6px 8px 6px 8px');
    expect(parsed.html).toContain('<td class="hv-cell-short"');
    expect(parsed.html).toContain('第六章');
    expect(parsed.html).toContain('第十一章');
  });

  it('extracts sectPr pageSetup, headers/footers with own image rels and PAGE/NUMPAGES fields, complex HYPERLINK fields, wp:extent sizing, and page breaks', async () => {
    const relsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdHd1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
      '<Relationship Id="rIdFt1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
      '<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/body.png"/>' +
      '</Relationships>';

    const headerXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
      '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="228600" cy="228600"/><a:blip r:embed="rIdLogo"/></wp:inline></w:drawing></w:r>' +
      '<w:r><w:t>绝密题库页眉</w:t></w:r></w:p></w:hdr>';

    const headerRelsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>' +
      '</Relationships>';

    const footerXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:p><w:r><w:t>第 </w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:t>1</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:t> 页 / 共 </w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:t>9</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:t> 页</w:t></w:r></w:p></w:ftr>';

    const bodyXml =
      '<w:p>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText> HYPERLINK "https://example.org/bank" </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:t>安全复杂域链接</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText> HYPERLINK "javascript:alert(9)" </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:t>危险域文字</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><a:blip r:embed="rIdImg"/></wp:inline></w:drawing></w:r>' +
      '</w:p>' +
      '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>第二页开头</w:t></w:r></w:p>' +
      '<w:p><w:r><w:lastRenderedPageBreak/><w:t>渲染分页段落</w:t></w:r><w:r><w:br w:type="page"/></w:r></w:p>' +
      '<w:p><w:pPr><w:sectPr/></w:pPr><w:r><w:t>分节前段落</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>分节后段落</w:t></w:r></w:p>' +
      '<w:sectPr>' +
      '<w:headerReference w:type="default" r:id="rIdHd1"/>' +
      '<w:footerReference w:type="default" r:id="rIdFt1"/>' +
      '<w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1440" w:right="1080" w:bottom="1440" w:left="1080" w:header="720" w:footer="720"/>' +
      '<w:titlePg/>' +
      '</w:sectPr>';

    const docx = await buildRichSyntheticDocx({
      relsXml,
      documentBodyXml: bodyXml,
      extraEntries: [
        { name: 'word/header1.xml', deflate: true, data: enc.encode(headerXml) },
        { name: 'word/_rels/header1.xml.rels', deflate: true, data: enc.encode(headerRelsXml) },
        { name: 'word/footer1.xml', deflate: true, data: enc.encode(footerXml) },
        { name: 'word/media/logo.png', data: TINY_PNG_BYTES },
        { name: 'word/media/body.png', data: TINY_PNG_BYTES },
      ],
    });

    const parsed = await parseDocxBytes(docx, '分页页眉页脚测试');
    // Page setup CSS vars (A4: 11906/15=794, 16838/15=1123, left/right 1080/15=72)
    expect(parsed.html).toContain('--hv-page-w:794px');
    expect(parsed.html).toContain('--hv-page-h:1123px');
    expect(parsed.html).toContain('--hv-mar-l:72px');
    expect(parsed.html).toContain('--hv-mar-r:72px');
    // Header & footer templates with header's own logo (228600/9525=24px) & PAGE/NUMPAGES spans
    expect(parsed.html).toContain('data-slot="header-default"');
    expect(parsed.html).toContain('绝密题库页眉');
    expect(parsed.html).toContain('style="width:24px;max-width:100%;height:auto"');
    expect(parsed.html).toContain('data-slot="footer-default"');
    expect(parsed.html).toContain('<span class="hv-field-page">1</span>');
    expect(parsed.html).toContain('<span class="hv-field-numpages">9</span>');
    // Complex fields: instrText hidden, safe HYPERLINK rendered as <a>, javascript: stripped
    expect(parsed.html).not.toContain('HYPERLINK "');
    expect(parsed.html).toContain('<a href="https://example.org/bank" rel="noopener noreferrer">安全复杂域链接</a>');
    expect(parsed.html).not.toContain('javascript:alert(9)');
    expect(parsed.html).toContain('危险域文字');
    // Body image extent (952500/9525=100px)
    expect(parsed.html).toContain('style="width:100px;max-width:100%;height:auto"');
    // Page break kinds
    expect(parsed.html).toContain('<div class="hv-page-break" data-kind="explicit"></div>');
    expect(parsed.html).toContain('<div class="hv-page-break" data-kind="rendered"></div>');
    expect(parsed.html).toContain('<div class="hv-page-break" data-kind="section"></div>');
  });

  it('handles review regression fixes: pPr/rPr non-leak, docDefaults.pPr, pct15 & clear shd/tabs, multi-tab TOC, empty callout separation, divider rule, and wholeTable/insideH/colgroup guard', async () => {
    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults>' +
      '<w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:before="120" w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
      '</w:docDefaults>' +
      // Normal style WITHOUT default="1"
      '<w:style w:type="paragraph" w:styleId="Normal">' +
      '<w:name w:val="Normal"/>' +
      '<w:pPr><w:shd w:val="clear" w:fill="E0F2FE"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs></w:pPr>' +
      '</w:style>' +
      '<w:style w:type="table" w:styleId="WholeTbl">' +
      '<w:tblStylePr w:type="wholeTable">' +
      '<w:tcPr><w:tcBorders><w:insideH w:val="single" w:sz="6" w:color="94A3B8"/><w:insideV w:val="none"/><w:left w:val="none"/><w:right w:val="none"/></w:tcBorders></w:tcPr>' +
      '</w:tblStylePr>' +
      '<w:tblStylePr w:type="nwCell"><w:tcPr><w:shd w:val="clear" w:fill="FEF08A"/></w:tcPr></w:tblStylePr>' +
      '</w:style>' +
      '</w:styles>';

    const bodyXml =
      // Paragraph mark rPr (bold/red/18pt) must NOT leak onto sibling plain <w:r>
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="auto"/>' +
      '<w:rPr><w:b/><w:color w:val="FF0000"/><w:sz w:val="36"/></w:rPr></w:pPr>' +
      '<w:r><w:t>普通正文不应变红加粗</w:t></w:r></w:p>' +
      // pct15 shading pattern (15% black on white -> #d9d9d9) + cleared inherited tab stop
      '<w:p><w:pPr><w:shd w:val="pct15" w:color="000000" w:fill="FFFFFF"/>' +
      '<w:tabs><w:tab w:val="clear" w:pos="9000"/></w:tabs></w:pPr>' +
      '<w:r><w:t>左项</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>说明文字非页码</w:t></w:r></w:p>' +
      // Multi-tab TOC row (1.\tTitle\t12)
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="auto"/></w:pPr>' +
      '<w:r><w:t>1.</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>第一章 概述</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>12</w:t></w:r></w:p>' +
      // Two separate callouts divided by an empty plain paragraph (<w:p/>) + explicit clear
      '<w:p><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:color="2563EB"/></w:pBdr><w:shd w:val="clear" w:fill="EFF6FF"/></w:pPr><w:r><w:t>框一内容</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="auto"/></w:pPr></w:p>' +
      '<w:p><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:color="2563EB"/></w:pBdr><w:shd w:val="clear" w:fill="EFF6FF"/></w:pPr><w:r><w:t>框二内容</w:t></w:r></w:p>' +
      // Empty divider rule paragraph with pBdr bottom
      '<w:p><w:pPr><w:shd w:val="clear" w:fill="auto"/><w:pBdr><w:bottom w:val="single" w:sz="12" w:color="334155"/></w:pBdr></w:pPr></w:p>' +
      // Table with wholeTable insideH border, nwCell shading, and mismatched tblGrid (3 cols in grid vs 2 cols in rows)
      '<w:tbl>' +
      '<w:tblPr><w:tblStyle w:val="WholeTbl"/><w:tblLook w:firstRow="1" w:firstColumn="1"/></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="3000"/><w:gridCol w:w="4000"/></w:tblGrid>' +
      '<w:tr><w:tc><w:p><w:r><w:t>左上角</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>右上角</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>左下角</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>右下角</w:t></w:r></w:p></w:tc></w:tr>' +
      '</w:tbl>';

    const docx = await buildRichSyntheticDocx({ stylesXml, documentBodyXml: bodyXml });
    const parsed = await parseDocxBytes(docx, '回归修复测试');

    // 1) Paragraph mark rPr did not leak bold/red/18pt
    expect(parsed.html).not.toContain('<strong>普通正文不应变红加粗</strong>');
    expect(parsed.html).not.toContain('color:#ff0000');
    expect(parsed.html).not.toContain('--hv-fs-pt:18');
    // 2) docDefaults.pPr spacing inherited (before 120dxa=8px, after 160dxa=10.7px)
    expect(parsed.html).toContain('--hv-sp-b:8px');
    expect(parsed.html).toContain('--hv-sp-a:10.7px');
    // 3) Inherited Normal shading #e0f2fe cleared on paragraphs with w:shd val="clear" fill="auto"; pct15 -> #d9d9d9
    expect(parsed.html).toMatch(/<p\b(?![^>]*e0f2fe)[^>]*>普通正文不应变红加粗<\/p>/);
    expect(parsed.html).toContain('background-color:#d9d9d9');
    // 4) Inherited right tab stop cleared on pct15 paragraph -> hv-tab-gap, not hv-tab-row
    expect(parsed.html).toContain('<span class="hv-tab-left">1.<span class="hv-tab-gap"></span>第一章 概述</span>');
    expect(parsed.html).toContain('<span class="hv-tab-right">12</span>');
    expect(parsed.html).toContain('左项<span class="hv-tab-gap"></span>说明文字非页码');
    // 5) Separate callouts NOT fused across blank spacer paragraph
    const box1Idx = parsed.html.indexOf('框一内容');
    const box2Idx = parsed.html.indexOf('框二内容');
    const between = parsed.html.slice(box1Idx, box2Idx);
    expect(between).toContain('</p>');
    expect(between).toContain('hv-para-box');
    // 6) Empty divider rule preserved
    expect(parsed.html).toContain('<div class="hv-has-bdr-b" style="border-bottom:2px solid #334155');
    // 7) wholeTable insideH border + nwCell shading + mismatched tblGrid suppressed
    expect(parsed.html).toContain('hv-tbl-explicit-borders');
    expect(parsed.html).toContain('border-bottom:1px solid #94a3b8');
    expect(parsed.html).toContain('background-color:#fef08a');
    expect(parsed.html).not.toContain('<colgroup>');
  });
});
