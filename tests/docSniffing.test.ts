import { describe, expect, it } from 'vitest';
import { sniffDocument } from '@/core/doc/sniffDocument';

const enc = new TextEncoder();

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

function buildStoredZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + eocd.length);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function writeOle2DirEntry(
  buf: Uint8Array,
  view: DataView,
  base: number,
  name: string,
  type: number,
  startSect = 0xfffffffe,
  size = 0
): void {
  for (let i = 0; i < name.length; i++) {
    view.setUint16(base + i * 2, name.charCodeAt(i), true);
  }
  view.setUint16(base + name.length * 2, 0, true);
  view.setUint16(base + 64, (name.length + 1) * 2, true);
  buf[base + 66] = type;
  buf[base + 67] = 1; // black
  view.setUint32(base + 68, 0xffffffff, true);
  view.setUint32(base + 72, 0xffffffff, true);
  view.setUint32(base + 76, 0xffffffff, true);
  view.setUint32(base + 116, startSect, true);
  view.setUint32(base + 120, size, true);
}

/**
 * Build an OLE2/CFBF buffer with explicit directory stream names placed either near the start
 * or far past 512KB (simulating large Word 97-2003 files with embedded high-res images).
 */
function buildOle2WithStreams(
  streamNames: string[],
  options?: {
    sectorShift?: number;
    payloadSectorsBeforeDir?: number;
    multiSectorDir?: boolean;
    corruptFat?: boolean;
  }
): Uint8Array {
  const sectorShift = options?.sectorShift ?? 9; // 512 or 4096
  const sectorSize = 1 << sectorShift;
  const entriesPerFat = sectorSize >>> 2;
  const entriesPerDir = sectorSize >>> 7;
  const payloadSectors = options?.payloadSectorsBeforeDir ?? 0;

  // Put directory entries across 2 sectors if multiSectorDir is requested
  const dirSectorsCount = options?.multiSectorDir
    ? 2
    : Math.max(1, Math.ceil((1 + streamNames.length) / entriesPerDir));

  // Layout:
  // sector 0..payloadSectors-1: dummy image/body payload
  // sector payloadSectors..payloadSectors+dirSectorsCount-1: directory sectors
  // sector payloadSectors+dirSectorsCount..: FAT sectors
  const dirStartSect = payloadSectors;
  const fatStartSect = dirStartSect + dirSectorsCount;
  const minFatSectors = Math.max(1, Math.ceil((fatStartSect + 1) / entriesPerFat));
  const numFatSectors = Math.max(minFatSectors, Math.ceil((fatStartSect + minFatSectors) / entriesPerFat));
  const totalSectors = fatStartSect + numFatSectors;

  const buf = new Uint8Array((1 + totalSectors) * sectorSize);
  const view = new DataView(buf.buffer);

  // Header
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x003e, true);
  view.setUint16(26, sectorShift === 12 ? 4 : 3, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, sectorShift, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, numFatSectors, true);
  view.setUint32(48, options?.corruptFat ? 0xfffffffe : dirStartSect, true);
  view.setUint32(60, 0xfffffffe, true);
  view.setUint32(68, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) {
    view.setUint32(76 + i * 4, i < numFatSectors ? fatStartSect + i : 0xffffffff, true);
  }

  // Write FAT entries
  const setFat = (sect: number, val: number) => {
    const fIdx = Math.floor(sect / entriesPerFat);
    const fOff = (fatStartSect + fIdx + 1) * sectorSize + (sect % entriesPerFat) * 4;
    view.setUint32(fOff, val, true);
  };
  for (let s = 0; s < totalSectors; s++) setFat(s, 0xffffffff);
  if (!options?.corruptFat) {
    for (let i = 0; i < dirSectorsCount; i++) {
      setFat(dirStartSect + i, i + 1 < dirSectorsCount ? dirStartSect + i + 1 : 0xfffffffe);
    }
    for (let i = 0; i < numFatSectors; i++) {
      setFat(fatStartSect + i, 0xfffffffd);
    }
  }

  // Write directory entries
  const rootOff = (dirStartSect + 1) * sectorSize;
  writeOle2DirEntry(buf, view, rootOff, 'Root Entry', 5);

  streamNames.forEach((name, idx) => {
    let dirSectIdx: number;
    let entryInSect: number;
    if (options?.multiSectorDir && idx === streamNames.length - 1) {
      // Force the target stream into the 2nd directory sector
      dirSectIdx = 1;
      entryInSect = 0;
    } else {
      const slot = idx + 1;
      dirSectIdx = Math.floor(slot / entriesPerDir);
      entryInSect = slot % entriesPerDir;
    }
    const base = (dirStartSect + dirSectIdx + 1) * sectorSize + entryInSect * 128;
    writeOle2DirEntry(buf, view, base, name, 2);
  });

  return buf;
}

function encodeUtf16(text: string, order: 'le' | 'be', withBom: boolean): Uint8Array {
  const bomLen = withBom ? 2 : 0;
  const out = new Uint8Array(bomLen + text.length * 2);
  if (withBom) {
    if (order === 'le') {
      out[0] = 0xff;
      out[1] = 0xfe;
    } else {
      out[0] = 0xfe;
      out[1] = 0xff;
    }
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (order === 'le') {
      out[bomLen + i * 2] = code & 0xff;
      out[bomLen + i * 2 + 1] = code >>> 8;
    } else {
      out[bomLen + i * 2] = code >>> 8;
      out[bomLen + i * 2 + 1] = code & 0xff;
    }
  }
  return out;
}

function buildGbkPrefixWithInvalidUtf8(asciiPadLen: number, suffixAscii: string): Uint8Array {
  // Include real GBK bytes for "中文注释" (0xD6 0xD0 0xCE 0xC4 0xD7 0xA2 0xCA 0xCD), which are invalid UTF-8
  const gbkComment = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0xd7, 0xa2, 0xca, 0xcd]);
  const pad = enc.encode('/*' + 'a'.repeat(asciiPadLen) + '*/\r\n');
  const suffix = enc.encode(suffixAscii);
  const out = new Uint8Array(gbkComment.length + pad.length + suffix.length);
  out.set(gbkComment, 0);
  out.set(pad, gbkComment.length);
  out.set(suffix, gbkComment.length + pad.length);
  return out;
}

describe('sniffDocument - OLE2 .doc / .xls / .ppt boundary cases', () => {
  it('accepts large CFBF v3 OLE2 .doc whose directory sits past 512KB with opaque name and octet-stream MIME', () => {
    // 1400 * 512 = 716,800 bytes before directory (> 512KB!)
    const largeDoc = buildOle2WithStreams(['WordDocument', '0Table'], {
      sectorShift: 9,
      payloadSectorsBeforeDir: 1400,
    });
    expect(largeDoc.byteLength).toBeGreaterThan(700 * 1024);

    const res = sniffDocument({
      rawBytes: largeDoc,
      fileName: 'content_123456',
      mimeType: 'application/octet-stream',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');
  });

  it('accepts large CFBF v4 (4096-byte sectors) OLE2 .doc with directory past 512KB and multi-sector chain', () => {
    // 200 * 4096 = 819,200 bytes before directory
    const v4Doc = buildOle2WithStreams(['0Table', 'Data', 'WordDocument'], {
      sectorShift: 12,
      payloadSectorsBeforeDir: 200,
      multiSectorDir: true,
    });
    expect(v4Doc.byteLength).toBeGreaterThan(800 * 1024);

    const res = sniffDocument({
      rawBytes: v4Doc,
      fileName: 'opaque_stream',
      mimeType: 'application/octet-stream',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');
  });

  it('follows FAT chain across multiple directory sectors when WordDocument is in sector 2', () => {
    const multiDirDoc = buildOle2WithStreams(['SummaryInformation', '0Table', 'WordDocument'], {
      sectorShift: 9,
      payloadSectorsBeforeDir: 1200,
      multiSectorDir: true,
    });
    const res = sniffDocument({
      rawBytes: multiDirDoc,
      fileName: 'download.bin',
      mimeType: 'application/octet-stream',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');
  });

  it('falls back to tail directory-entry struct scan when FAT header link is damaged in large .doc', () => {
    const damagedFatDoc = buildOle2WithStreams(['WordDocument', '0Table'], {
      sectorShift: 9,
      payloadSectorsBeforeDir: 1300,
      corruptFat: true,
    });
    const res = sniffDocument({
      rawBytes: damagedFatDoc,
      fileName: 'recovered',
      mimeType: 'application/octet-stream',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');
  });

  it('rejects OLE2 .xls (Workbook/Book) and .ppt (PowerPoint Document) even when renamed to .doc', () => {
    const xlsWorkbook = buildOle2WithStreams(['Workbook', '\u0005SummaryInformation'], {
      payloadSectorsBeforeDir: 1200,
    });
    expect(
      sniffDocument({ rawBytes: xlsWorkbook, fileName: 'fake.doc', mimeType: 'application/msword' }).verdict
    ).toBe('non-html');

    const xlsBook = buildOle2WithStreams(['Book']);
    expect(
      sniffDocument({ rawBytes: xlsBook, fileName: 'legacy.doc', mimeType: 'application/msword' }).verdict
    ).toBe('non-html');

    const ppt = buildOle2WithStreams(['PowerPoint Document', 'Current User'], {
      payloadSectorsBeforeDir: 1200,
    });
    expect(
      sniffDocument({ rawBytes: ppt, fileName: 'slides.doc', mimeType: 'application/msword' }).verdict
    ).toBe('non-html');
  });

  it('accepts OLE2 .doc containing an embedded Excel Workbook stream', () => {
    const docWithChart = buildOle2WithStreams(['Workbook', 'WordDocument', '0Table']);
    const res = sniffDocument({
      rawBytes: docWithChart,
      fileName: 'report_with_chart',
      mimeType: 'application/octet-stream',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');
  });

  it('routes OLE2 .doc renamed to .docx to doc format and rejects unknown OLE2 without doc hint', () => {
    const swappedDoc = buildOle2WithStreams(['WordDocument'], { payloadSectorsBeforeDir: 1100 });
    const swappedRes = sniffDocument({
      rawBytes: swappedDoc,
      fileName: 'misnamed.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(swappedRes.verdict).toBe('ok');
    expect(swappedRes.format).toBe('doc');

    const unknownOle2 = buildOle2WithStreams(['__substg1.0_0037001F']);
    expect(
      sniffDocument({ rawBytes: unknownOle2, fileName: 'message.bin', mimeType: 'application/octet-stream' }).verdict
    ).toBe('non-html');
  });

  it('handles malformed OLE2 headers safely without hanging or throwing', () => {
    const evil = new Uint8Array(1024);
    evil.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    const view = new DataView(evil.buffer);
    view.setUint16(0x1e, 9, true); // sectorShift = 9
    view.setUint32(0x30, 0, true); // firstDirSector = 0
    view.setUint32(0x44, 0, true); // self-referencing DIFAT cycle
    view.setUint32(0x48, 999999, true); // huge numDifatSectors
    view.setUint32(0x4c, 0, true); // FAT points to sector 0 (cyclic)

    const res = sniffDocument({ rawBytes: evil, fileName: 'corrupt.bin' });
    expect(res.verdict).toBe('non-html');
  });
});

describe('sniffDocument - RTF, Word-HTML, MHTML, WordXML, UTF-16/GBK & plain-text .doc', () => {
  it('accepts RTF with BOM, generous leading whitespace, embedded binary NULs, or swapped .docx name', () => {
    const prefix = new Uint8Array([0xef, 0xbb, 0xbf, ...new Array(64).fill(0x20)]);
    const body = enc.encode('{\\rtf1\\ansi Hello ');
    const binaryNuls = new Uint8Array(64).fill(0x00);
    const rtf = new Uint8Array(prefix.length + body.length + binaryNuls.length + 1);
    rtf.set(prefix, 0);
    rtf.set(body, prefix.length);
    rtf.set(binaryNuls, prefix.length + body.length);
    rtf[rtf.length - 1] = 0x7d; // '}'

    const res = sniffDocument({ rawBytes: rtf, fileName: 'exported.docx', mimeType: 'application/octet-stream' });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('doc');

    const rtfMime = sniffDocument({
      rawBytes: enc.encode('{\\rtf1\\ansi Plain}'),
      fileName: 'opaque_rtf',
      mimeType: 'text/rtf',
    });
    expect(rtfMime.verdict).toBe('ok');
    expect(rtfMime.format).toBe('doc');
  });

  it('accepts UTF-16LE (with and without BOM) and UTF-16BE Word-HTML .doc including headers > 4KB', () => {
    const bigStylePad = `<!-- ${'样式'.repeat(2400)} -->\r\n`;
    const html = `${bigStylePad}<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p>测试</p></body></html>`;

    const utf16LeBom = encodeUtf16(html, 'le', true);
    expect(utf16LeBom.byteLength).toBeGreaterThan(8192);
    expect(sniffDocument({ rawBytes: utf16LeBom, fileName: 'report.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });

    const utf16LeNoBom = encodeUtf16(
      '<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p>No BOM</p></body></html>',
      'le',
      false
    );
    expect(sniffDocument({ rawBytes: utf16LeNoBom, fileName: 'nobom.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });

    const utf16BeBom = encodeUtf16(
      '<!doctype html><html><body><p>UTF-16BE</p></body></html>',
      'be',
      true
    );
    expect(sniffDocument({ rawBytes: utf16BeBom, fileName: 'be.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });
  });

  it('accepts GBK-encoded Word-HTML .doc when <html sits between 4KB and 16KB', () => {
    const gbkDoc = buildGbkPrefixWithInvalidUtf8(
      7000,
      '<html xmlns:w="urn:schemas-microsoft-com:office:word"><body>GBK DOC</body></html>'
    );
    expect(gbkDoc.byteLength).toBeGreaterThan(7000);
    expect(sniffDocument({ rawBytes: gbkDoc, fileName: 'gbk_export.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });
  });

  it('handles UTF-8 multibyte character split across the 16KB probe boundary', () => {
    // Place a 3-byte Chinese char spanning byte 16382..16384 and keep MIME-Version/html marker at start
    const lead = enc.encode('MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="b"\r\n\r\n');
    const padBytes = enc.encode('a'.repeat(16382 - lead.length));
    const cjk = enc.encode('中'); // 3 bytes -> lands on 16382..16384
    const tail = enc.encode('<html><body>tail</body></html>');
    const buf = new Uint8Array(lead.length + padBytes.length + cjk.length + tail.length);
    buf.set(lead, 0);
    buf.set(padBytes, lead.length);
    buf.set(cjk, lead.length + padBytes.length);
    buf.set(tail, lead.length + padBytes.length + cjk.length);

    expect(sniffDocument({ rawBytes: buf, fileName: 'mhtml.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });
  });

  it('accepts MHTML .doc and WordXML .doc (including without .doc extension)', () => {
    const mhtml = enc.encode(
      'MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="----=_NextPart"\r\n\r\n<html><body>MHTML</body></html>'
    );
    expect(sniffDocument({ rawBytes: mhtml, fileName: 'web.doc' })).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });

    const wordXml = enc.encode(
      '<?xml version="1.0"?><?mso-application progid="Word.Document"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body/></w:wordDocument>'
    );
    expect(
      sniffDocument({ rawBytes: wordXml, fileName: 'opaque_xml', mimeType: 'application/octet-stream' })
    ).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });

    const utf16WordXml = encodeUtf16(
      '<?xml version="1.0"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"></w:wordDocument>',
      'le',
      true
    );
    expect(
      sniffDocument({ rawBytes: utf16WordXml, fileName: 'opaque_utf16_xml', mimeType: 'application/octet-stream' })
    ).toMatchObject({
      verdict: 'ok',
      format: 'doc',
    });
  });

  it('keeps plain-text fallback for .doc while rejecting non-doc binaries renamed to .doc', () => {
    expect(
      sniffDocument({
        rawBytes: enc.encode('这是一份纯文本笔记，没有任何 HTML 或 RTF 标记。'),
        fileName: 'notes.doc',
      })
    ).toMatchObject({ verdict: 'ok', format: 'doc' });

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    expect(sniffDocument({ rawBytes: png, fileName: 'image.doc', mimeType: 'application/msword' }).verdict).toBe(
      'non-html'
    );

    const sevenZip = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04, 0x00, 0x00]);
    expect(sniffDocument({ rawBytes: sevenZip, fileName: 'packed.doc', mimeType: 'application/msword' }).verdict).toBe(
      'non-html'
    );

    const randomBinary = new Uint8Array(64).fill(0x41);
    randomBinary[10] = 0;
    randomBinary[20] = 0;
    randomBinary[30] = 0;
    randomBinary[40] = 0;
    expect(sniffDocument({ rawBytes: randomBinary, fileName: 'blob.doc' }).verdict).toBe('non-html');
  });

  it('keeps normal Word-exported .html files routed to html instead of hijacking to doc', () => {
    const htmlExport = enc.encode(
      '<!doctype html><html xmlns:w="urn:schemas-microsoft-com:office:word"><body><h1>Export</h1></body></html>'
    );
    const res = sniffDocument({
      rawBytes: htmlExport,
      fileName: 'exported.html',
      mimeType: 'text/html',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('html');
  });
});

describe('sniffDocument - swapped DOCX/ZIP & WPS MIME sniffing', () => {
  it('routes .docx renamed to .doc (even with >300KB thumbnail pushing word/ out of head) to docx', () => {
    const docxAsDoc = buildStoredZip([
      { name: '[Content_Types].xml', data: enc.encode('<Types/>') },
      { name: 'docProps/thumbnail.bin', data: new Uint8Array(320 * 1024).fill(0x5a) },
      { name: 'word/document.xml', data: enc.encode('<w:document><w:body/></w:document>') },
    ]);
    const res = sniffDocument({
      rawBytes: docxAsDoc,
      fileName: 'renamed.doc',
      mimeType: 'application/msword',
      detectedFormat: 'doc',
    });
    expect(res.verdict).toBe('ok');
    expect(res.format).toBe('docx');
  });

  it('rejects .xlsx, .pptx, and generic .zip renamed to .docx even with >100KB leading thumbnail', () => {
    const fakeXlsx = buildStoredZip([
      { name: '[Content_Types].xml', data: enc.encode('<Types/>') },
      { name: 'docProps/thumbnail.bin', data: new Uint8Array(120 * 1024).fill(0x42) },
      { name: 'xl/workbook.xml', data: enc.encode('<workbook/>') },
    ]);
    expect(
      sniffDocument({
        rawBytes: fakeXlsx,
        fileName: 'budget.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }).verdict
    ).toBe('non-html');

    const fakePptx = buildStoredZip([
      { name: 'docProps/thumbnail.bin', data: new Uint8Array(120 * 1024).fill(0x43) },
      { name: 'ppt/presentation.xml', data: enc.encode('<presentation/>') },
    ]);
    expect(sniffDocument({ rawBytes: fakePptx, fileName: 'deck.docx' }).verdict).toBe('non-html');

    const genericZip = buildStoredZip([
      { name: 'readme.txt', data: enc.encode('just a zip archive') },
    ]);
    expect(sniffDocument({ rawBytes: genericZip, fileName: 'bundle.docx' }).verdict).toBe('non-html');
  });

  it('supports WPS, legacy Word, and RTF MIME types including when initial detectedFormat is html', () => {
    const plainText = enc.encode('WPS 导出的纯文本文档');
    for (const mimeType of [
      'application/x-msword',
      'application/vnd.ms-word',
      'application/wps-office.doc',
      'application/kswps',
      'application/x-wps',
      'application/rtf',
      'text/rtf',
    ]) {
      expect(
        sniffDocument({
          rawBytes: plainText,
          fileName: 'opaque_file',
          mimeType,
          detectedFormat: 'html',
        })
      ).toMatchObject({ verdict: 'ok', format: 'doc' });
    }

    const wpsDocx = buildStoredZip([
      { name: 'word/document.xml', data: enc.encode('<w:document/>') },
    ]);
    for (const mimeType of ['application/wps-office.docx', 'application/vnd.wps-office.docx']) {
      expect(
        sniffDocument({
          rawBytes: wpsDocx,
          fileName: 'opaque_wps',
          mimeType,
        })
      ).toMatchObject({ verdict: 'ok', format: 'docx' });
    }
  });
});
