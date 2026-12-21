import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  ensureFormatFileName,
  getDocumentFormat,
  inferFormatFromNameOrMime,
  parseLegacyDocBytes,
  sniffDocument,
  stripDocumentExt,
} from '@/core/doc';

const enc = new TextEncoder();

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
