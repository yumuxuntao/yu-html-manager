import { describe, expect, it } from 'vitest';
import {
  DOC_RENDERER_VERSION,
  applyDocRenderModeToHtml,
  bytesToBase64,
  isRenderedDocHtmlCurrent,
  parseLegacyDocBytes,
} from '@/core/doc';

const enc = new TextEncoder();

// Minimal valid 1x1 red PNG (67 bytes)
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

// ============================================================================
// Synthetic OLE2 / CFBF Builder (Real multi-stream 512-byte sector container)
// ============================================================================

interface CfbfStreamSpec {
  name: string;
  data: Uint8Array;
}

function buildCfbfContainer(streams: CfbfStreamSpec[]): Uint8Array {
  const sectorSize = 512;
  const dirEntryCount = 1 + streams.length; // Root + streams
  const dirSectors = Math.ceil((dirEntryCount * 128) / sectorSize);

  // Allocate sectors:
  // Sector 0..dirSectors-1: Directory
  // Then each stream's data sectors
  // Then FAT sectors at the end (enough to describe all sectors)
  let nextSector = dirSectors;
  const streamLayout: Array<{ spec: CfbfStreamSpec; startSect: number; numSects: number }> = [];
  for (const spec of streams) {
    const numSects = Math.max(1, Math.ceil(spec.data.length / sectorSize));
    streamLayout.push({ spec, startSect: nextSector, numSects });
    nextSector += numSects;
  }

  // Determine how many FAT sectors needed (128 entries per 512-byte FAT sector)
  let numFatSectors = 1;
  while ((nextSector + numFatSectors) > numFatSectors * 128) {
    numFatSectors++;
  }
  const fatStartSector = nextSector;
  const totalSectors = fatStartSector + numFatSectors;

  const buf = new Uint8Array((1 + totalSectors) * sectorSize);
  const view = new DataView(buf.buffer);

  // Header
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x003e, true);
  view.setUint16(26, 0x0003, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true); // 512
  view.setUint16(32, 6, true); // 64
  view.setUint32(44, numFatSectors, true);
  view.setUint32(48, 0, true); // first dir sector = 0
  view.setUint32(56, 0, true); // mini cutoff = 0 (all streams in regular FAT)
  view.setUint32(60, 0xfffffffe, true);
  view.setUint32(68, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) {
    view.setUint32(76 + i * 4, i < numFatSectors ? fatStartSector + i : 0xffffffff, true);
  }

  // FAT entries
  const fat = new Uint32Array(numFatSectors * 128).fill(0xffffffff);
  for (let s = 0; s < dirSectors; s++) {
    fat[s] = s + 1 < dirSectors ? s + 1 : 0xfffffffe;
  }
  for (const item of streamLayout) {
    for (let s = 0; s < item.numSects; s++) {
      fat[item.startSect + s] = s + 1 < item.numSects ? item.startSect + s + 1 : 0xfffffffe;
    }
  }
  for (let f = 0; f < numFatSectors; f++) {
    fat[fatStartSector + f] = 0xfffffffd; // FATSECT
  }

  // Write FAT sectors
  for (let f = 0; f < numFatSectors; f++) {
    const off = (1 + fatStartSector + f) * sectorSize;
    for (let j = 0; j < 128; j++) {
      view.setUint32(off + j * 4, fat[f * 128 + j], true);
    }
  }

  // Write Directory entries
  const writeDir = (idx: number, name: string, type: number, startSect: number, size: number) => {
    const base = (1 + 0) * sectorSize + idx * 128;
    for (let i = 0; i < name.length; i++) {
      view.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    view.setUint16(base + name.length * 2, 0, true);
    view.setUint16(base + 64, (name.length + 1) * 2, true);
    buf[base + 66] = type;
    buf[base + 67] = 1;
    view.setUint32(base + 68, 0xffffffff, true);
    view.setUint32(base + 72, 0xffffffff, true);
    view.setUint32(base + 76, 0xffffffff, true);
    view.setUint32(base + 116, startSect, true);
    view.setUint32(base + 120, size, true);
  };

  writeDir(0, 'Root Entry', 5, 0xfffffffe, 0);
  streamLayout.forEach((item, idx) => {
    writeDir(idx + 1, item.spec.name, 2, item.startSect, item.spec.data.length);
    const off = (1 + item.startSect) * sectorSize;
    buf.set(item.spec.data, off);
  });

  return buf;
}

/** Build a valid OLE2 \u0005SummaryInformation stream (MS-OLEPS). */
function buildSummaryInfoStream(props: {
  title?: string;
  author?: string;
  lastAuthor?: string;
  appName?: string;
}): Uint8Array {
  const entries: Array<{ pid: number; text: string }> = [];
  if (props.title) entries.push({ pid: 2, text: props.title });
  if (props.author) entries.push({ pid: 4, text: props.author });
  if (props.lastAuthor) entries.push({ pid: 8, text: props.lastAuthor });
  if (props.appName) entries.push({ pid: 18, text: props.appName });

  const buf = new Uint8Array(1024);
  const view = new DataView(buf.buffer);
  view.setUint16(0, 0xfffe, true); // byte order
  view.setUint16(2, 0, true); // version
  view.setUint32(24, 1, true); // num property sets = 1
  const sectionOff = 48;
  view.setUint32(44, sectionOff, true);

  // PID 1 (CodePage = 65001 UTF-8) + string props
  const propCount = 1 + entries.length;
  view.setUint32(sectionOff + 4, propCount, true);

  let valCursor = 8 + propCount * 8;
  // PID 1: CodePage
  view.setUint32(sectionOff + 8, 1, true);
  view.setUint32(sectionOff + 12, valCursor, true);
  view.setUint32(sectionOff + valCursor, 2, true); // VT_I2
  view.setUint16(sectionOff + valCursor + 4, 65001, true);
  valCursor += 8;

  entries.forEach((entry, idx) => {
    const raw = enc.encode(entry.text + '\0');
    const dirPos = sectionOff + 8 + (idx + 1) * 8;
    view.setUint32(dirPos, entry.pid, true);
    view.setUint32(dirPos + 4, valCursor, true);

    view.setUint32(sectionOff + valCursor, 30, true); // VT_LPSTR
    view.setUint32(sectionOff + valCursor + 4, raw.length, true);
    buf.set(raw, sectionOff + valCursor + 8);
    valCursor += 8 + ((raw.length + 3) & ~3);
  });

  view.setUint32(sectionOff, valCursor, true); // sectionSize
  return buf.subarray(0, sectionOff + valCursor);
}

/** Build a 512-byte CHPX FKP page. */
function buildChpxFkpPage(runs: Array<{ fcStart: number; fcEnd: number; sprms: number[] }>): Uint8Array {
  const page = new Uint8Array(512);
  const view = new DataView(page.buffer);
  const crun = runs.length;
  page[511] = crun;

  for (let i = 0; i < crun; i++) {
    view.setUint32(i * 4, runs[i].fcStart, true);
  }
  view.setUint32(crun * 4, runs[crun - 1].fcEnd, true);

  const rgbStart = (crun + 1) * 4;
  let chpxWritePos = 510;
  for (let i = 0; i < crun; i++) {
    const sprms = runs[i].sprms;
    if (sprms.length === 0) {
      page[rgbStart + i] = 0;
      continue;
    }
    const need = 1 + sprms.length;
    chpxWritePos -= need;
    if (chpxWritePos % 2 !== 0) chpxWritePos--;
    page[chpxWritePos] = sprms.length;
    page.set(sprms, chpxWritePos + 1);
    page[rgbStart + i] = chpxWritePos >>> 1;
  }
  return page;
}

/** Build a 512-byte PAPX FKP page. */
function buildPapxFkpPage(
  runs: Array<{ fcStart: number; fcEnd: number; istd?: number; sprms: number[] }>
): Uint8Array {
  const page = new Uint8Array(512);
  const view = new DataView(page.buffer);
  const cpara = runs.length;
  page[511] = cpara;

  for (let i = 0; i < cpara; i++) {
    view.setUint32(i * 4, runs[i].fcStart, true);
  }
  view.setUint32(cpara * 4, runs[cpara - 1].fcEnd, true);

  const rgbxStart = (cpara + 1) * 4;
  let papxWritePos = 510;
  for (let i = 0; i < cpara; i++) {
    const istd = runs[i].istd ?? 0;
    const sprms = runs[i].sprms;
    // Use cb = 0 form: [0, cbWords, istdLo, istdHi, ...sprms]
    const payloadLen = 2 + sprms.length;
    const paddedPayloadLen = (payloadLen + 1) & ~1;
    const totalLen = 2 + paddedPayloadLen;
    papxWritePos -= totalLen;
    if (papxWritePos % 2 !== 0) papxWritePos--;
    page[papxWritePos] = 0;
    page[papxWritePos + 1] = paddedPayloadLen >>> 1;
    view.setUint16(papxWritePos + 2, istd, true);
    page.set(sprms, papxWritePos + 4);
    page[rgbxStart + i * 13] = papxWritePos >>> 1;
  }
  return page;
}

/** Build a PICF + PNG record for the OLE2 Data stream. */
function buildPicfPngRecord(png: Uint8Array): Uint8Array {
  const cbHeader = 68;
  const total = cbHeader + png.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, total, true); // lcb
  view.setUint16(4, cbHeader, true); // cbHeader
  out.set(png, cbHeader);
  return out;
}

/** Build an OfficeArt/Escher PNG BLIP record (0xF01E). */
function buildEscherPngBlip(png: Uint8Array): Uint8Array {
  const recLen = 17 + png.length;
  const out = new Uint8Array(8 + recLen);
  const view = new DataView(out.buffer);
  view.setUint16(0, (0x6e0 << 4) | 0x00, true); // ver=0, inst=0x6E0 (single UID)
  view.setUint16(2, 0xf01e, true); // PNG BLIP
  view.setUint32(4, recLen, true);
  out[8 + 16] = 0xff; // tag
  out.set(png, 8 + 17);
  return out;
}

// ============================================================================
// 1. OLE2 Binary Word 97-2003 & Word 6/95 Tests
// ============================================================================

describe('parseLegacyDocBytes - OLE2 Word 97-2003 & Word 6/95', () => {
  it('renders Word 97-2003 with CHPX/PAPX FKP formatting, headings, hyperlinks, inline PNG, and SummaryInformation', async () => {
    // Text segments (UTF-16LE starting at fc = 1024):
    // 0..4:   "年度总结\r" (Heading 1 via sprmPOutLvl=0, centered)
    // 5..14:  "重点加粗与红字内容\r" ("重点加粗" bold, "红字" red #cc0000 + italic + underline)
    // 15..57: "\x13 HYPERLINK \"https://example.com/doc\" \x14访问官网\x15\r"
    // 58..68: "\x13 PAGE \x14第1页\x15\x01\r" (PAGE field result + inline \x01 image via PICF)
    const seg0 = '年度总结\r';
    const seg1 = '重点加粗与红字内容\r';
    const seg2 = '\x13 HYPERLINK "https://example.com/doc" \x14访问官网\x15\r';
    const seg3 = '\x13 MERGEFIELD User \x14张三\x15\x01\r';
    const fullText = seg0 + seg1 + seg2 + seg3;

    const textFcStart = 1024;
    const textBytes = new Uint8Array(fullText.length * 2);
    const tv = new DataView(textBytes.buffer);
    for (let i = 0; i < fullText.length; i++) {
      tv.setUint16(i * 2, fullText.charCodeAt(i), true);
    }

    // Reserve pages in WordDocument:
    // Page 0..1 (0..1023): FIB
    // Page 2..3 (1024..2047): UTF-16LE text
    // Page 4 (2048..2559): CHPX FKP
    // Page 5 (2560..3071): PAPX FKP
    const wordDoc = new Uint8Array(3072);
    const wv = new DataView(wordDoc.buffer);
    wordDoc.set(textBytes, textFcStart);

    const fcOf = (charIdx: number) => textFcStart + charIdx * 2;
    const boldStart = seg0.length; // "重点加粗" (4 chars)
    const redStart = boldStart + 5; // "红字" (2 chars)
    const picCharIdx = fullText.indexOf('\x01');

    // CHPX FKP at page 4 (contiguous partition per MS-DOC ChpxFkp spec)
    const chpxPage = buildChpxFkpPage([
      {
        fcStart: fcOf(0),
        fcEnd: fcOf(boldStart),
        sprms: [],
      },
      {
        fcStart: fcOf(boldStart),
        fcEnd: fcOf(boldStart + 4),
        sprms: [0x35, 0x08, 0x01], // sprmCFBold = 1 ("重点加粗")
      },
      {
        fcStart: fcOf(boldStart + 4),
        fcEnd: fcOf(redStart),
        sprms: [], // "与"
      },
      {
        fcStart: fcOf(redStart),
        fcEnd: fcOf(redStart + 2),
        sprms: [
          0x36, 0x08, 0x01, // sprmCFItalic = 1
          0x3e, 0x2a, 0x01, // sprmCKul = 1 (underline)
          0x70, 0x68, 0xcc, 0x00, 0x00, 0x00, // sprmCCv = #cc0000
          0x43, 0x4a, 32, 0x00, // sprmCHps = 32 (16pt)
        ],
      },
      {
        fcStart: fcOf(redStart + 2),
        fcEnd: fcOf(picCharIdx),
        sprms: [],
      },
      {
        fcStart: fcOf(picCharIdx),
        fcEnd: fcOf(picCharIdx + 1),
        sprms: [
          0x55, 0x08, 0x01, // sprmCFSpec = 1
          0x03, 0x6a, 0x00, 0x00, 0x00, 0x00, // sprmCPicLocation = 0 in Data stream
        ],
      },
      {
        fcStart: fcOf(picCharIdx + 1),
        fcEnd: fcOf(fullText.length),
        sprms: [],
      },
    ]);
    wordDoc.set(chpxPage, 4 * 512);

    // PAPX FKP at page 5
    const papxPage = buildPapxFkpPage([
      {
        fcStart: fcOf(0),
        fcEnd: fcOf(seg0.length),
        istd: 1, // Heading 1
        sprms: [
          0x40, 0x26, 0x00, // sprmPOutLvl = 0 -> H1
          0x61, 0x24, 0x01, // sprmPJc = 1 -> center
        ],
      },
      {
        fcStart: fcOf(seg0.length),
        fcEnd: fcOf(fullText.length),
        istd: 0,
        sprms: [],
      },
    ]);
    wordDoc.set(papxPage, 5 * 512);

    // Build 0Table:
    // 0..11: PlcBteChpx (1 page -> pn=4)
    // 16..27: PlcBtePapx (1 page -> pn=5)
    // 32..52: CLX (1 UTF-16LE piece)
    const tableStream = new Uint8Array(64);
    const tblView = new DataView(tableStream.buffer);
    // PlcBteChpx at 0 (12 bytes)
    tblView.setUint32(0, fcOf(0), true);
    tblView.setUint32(4, fcOf(fullText.length), true);
    tblView.setUint32(8, 4, true); // page 4
    // PlcBtePapx at 16 (12 bytes)
    tblView.setUint32(16, fcOf(0), true);
    tblView.setUint32(20, fcOf(fullText.length), true);
    tblView.setUint32(24, 5, true); // page 5
    // CLX at 32 (21 bytes)
    tableStream[32] = 0x02;
    tblView.setUint32(33, 16, true);
    tblView.setUint32(37, 0, true);
    tblView.setUint32(41, fullText.length, true);
    tblView.setUint32(45 + 2, textFcStart, true);

    // Populate FIB in WordDocument
    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint16(0x06, 0x0804, true); // zh-CN
    wv.setUint16(0x0a, 0x0000, true); // 0Table, unencrypted
    wv.setUint32(0x004c, fullText.length, true); // ccpText
    wv.setUint32(0x00fa, 0, true); // fcPlcfbteChpx
    wv.setUint32(0x00fe, 12, true); // lcbPlcfbteChpx
    wv.setUint32(0x0102, 16, true); // fcPlcfbtePapx
    wv.setUint32(0x0106, 12, true); // lcbPlcfbtePapx
    wv.setUint32(0x01a2, 32, true); // fcClx
    wv.setUint32(0x01a6, 21, true); // lcbClx

    const dataStream = buildPicfPngRecord(TINY_PNG);
    const summaryStream = buildSummaryInfoStream({
      author: '李明',
      lastAuthor: '王芳',
      appName: 'WPS Office',
    });

    const ole2 = buildCfbfContainer([
      { name: 'WordDocument', data: wordDoc },
      { name: '0Table', data: tableStream },
      { name: 'Data', data: dataStream },
      { name: '\u0005SummaryInformation', data: summaryStream },
    ]);

    const parsed = await parseLegacyDocBytes(ole2);
    // Heading + center alignment
    expect(parsed.html).toContain('<h1 style="text-align:center">年度总结</h1>');
    // Bold, italic, underline, color, proportional --hv-fs-pt
    expect(parsed.html).toContain('<strong>重点加粗</strong>');
    expect(parsed.html).toContain('color:#cc0000');
    expect(parsed.html).toContain('--hv-fs-pt:16');
    expect(parsed.html).toContain('<em><u>红字</u></em>');
    // Hyperlink rendered as clickable <a> and field code stripped
    expect(parsed.html).toContain(
      '<a href="https://example.com/doc" target="_blank" rel="noopener noreferrer">访问官网</a>'
    );
    expect(parsed.html).not.toContain('HYPERLINK');
    expect(parsed.html).not.toContain('MERGEFIELD');
    expect(parsed.html).toContain('张三');
    // Inline PNG image rendered from Data stream
    expect(parsed.html).toContain(`data:image/png;base64,${bytesToBase64(TINY_PNG)}`);
    // No orphan \x01 control char
    expect(parsed.html).not.toContain('\x01');
    // SummaryInformation metadata extracted
    expect(parsed.metadataText).toContain('李明');
    expect(parsed.metadataText).toContain('王芳');
    expect(parsed.metadataText).toContain('WPS Office');
  });

  it('fixes first-column multi-paragraph cells and empty cells without breaking tables (with and without PAPX)', async () => {
    // Table with 2 rows x 3 cols:
    // Row 1: ["标题A", "标题B", "标题C"]
    // Row 2: ["首列第一段\r首列第二段", "" (empty cell!), "第三列值"]
    const text =
      '前言段落\r' +
      '标题A\x07标题B\x07标题C\x07\x07' +
      '首列第一段\r首列第二段\x07\x07第三列值\x07\x07' +
      '结语段落\r';

    const wordDoc = new Uint8Array(2048);
    const wv = new DataView(wordDoc.buffer);
    const textFc = 1024;
    for (let i = 0; i < text.length; i++) {
      wv.setUint16(textFc + i * 2, text.charCodeAt(i), true);
    }

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint32(0x004c, text.length, true);
    wv.setUint32(0x01a2, 0, true);
    wv.setUint32(0x01a6, 21, true);

    const tableStream = new Uint8Array(32);
    const tv = new DataView(tableStream.buffer);
    tableStream[0] = 0x02;
    tv.setUint32(1, 16, true);
    tv.setUint32(5, 0, true);
    tv.setUint32(9, text.length, true);
    tv.setUint32(13 + 2, textFc, true);

    const ole2 = buildCfbfContainer([
      { name: 'WordDocument', data: wordDoc },
      { name: '0Table', data: tableStream },
    ]);

    const parsed = await parseLegacyDocBytes(ole2, '表格测试');
    // Must produce EXACTLY ONE <table> (not shattered into stray <p> + multiple broken tables!)
    expect((parsed.html.match(/<table\b/g) ?? []).length).toBe(1);
    expect(parsed.html).toContain('<table class="hv-doc-table">');
    expect((parsed.html.match(/<tr>/g) ?? []).length).toBe(2);
    // First-column multi-paragraph cell stayed together inside <td>
    expect(parsed.html).toContain('<td>首列第一段<br />首列第二段</td>');
    // Empty middle cell preserved in row 2
    expect(parsed.html).toContain('<tr><td>首列第一段<br />首列第二段</td><td>&nbsp;</td><td>第三列值</td></tr>');
    // Intro & outro paragraphs outside table
    expect(parsed.html).toContain('<p>前言段落</p>');
    expect(parsed.html).toContain('<p>结语段落</p>');
  });

  it('decodes compressed GBK Chinese pieces, extracts textbox/footnote stories, filters page-number noise, and extracts Escher BLIP images', async () => {
    // GBK bytes for "中文压缩正文\r": 中=D6 D0, 文=CE C4, 压=D1 B9, 缩=CB F5, 正=D5 FD, 文=CE C4
    const mainGbk = new Uint8Array([
      0xd6, 0xd0, 0xce, 0xc4, 0xd1, 0xb9, 0xcb, 0xf5, 0xd5, 0xfd, 0xce, 0xc4, 0x0d,
    ]);
    // Footnote story (UTF-16LE): "\x02脚注说明内容\r"
    const ftnStr = '\x02脚注说明内容\r';
    // Header story (UTF-16LE): pure page number noise "第 1 页\r" -> must be filtered out
    const hddStr = '第 1 页\r';
    // Textbox story (UTF-16LE): "简历文本框内容\r"
    const txbxStr = '简历文本框内容\r';

    const wordDoc = new Uint8Array(4096);
    const wv = new DataView(wordDoc.buffer);
    const p0Offset = 1024;
    wordDoc.set(mainGbk, p0Offset);

    const restStr = ftnStr + hddStr + txbxStr;
    const p1Offset = 1200;
    for (let i = 0; i < restStr.length; i++) {
      wv.setUint16(p1Offset + i * 2, restStr.charCodeAt(i), true);
    }

    // Place an OfficeArt Escher PNG BLIP inside Pictures stream
    const escherPic = buildEscherPngBlip(TINY_PNG);

    // 2 pieces in CLX:
    // Piece 0: CP [0, mainGbk.length), compressed fc = (p0Offset << 1) | 0x40000000
    // Piece 1: CP [mainGbk.length, mainGbk.length + restStr.length), UTF-16LE fc = p1Offset
    const plcLen = 4 + 2 * 12; // 28 bytes (3 CPs + 2 PCDs)
    const tableStream = new Uint8Array(64);
    const tv = new DataView(tableStream.buffer);
    tableStream[0] = 0x02;
    tv.setUint32(1, plcLen, true);
    tv.setUint32(5, 0, true);
    tv.setUint32(9, mainGbk.length, true);
    tv.setUint32(13, mainGbk.length + restStr.length, true);
    // PCD 0 at 17
    tv.setUint32(17 + 2, (p0Offset << 1) | 0x40000000, true);
    // PCD 1 at 25
    tv.setUint32(25 + 2, p1Offset, true);

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint16(0x06, 0x0804, true); // Simplified Chinese lid
    wv.setUint32(0x004c, mainGbk.length, true); // ccpText
    wv.setUint32(0x0050, ftnStr.length, true); // ccpFtn
    wv.setUint32(0x0054, hddStr.length, true); // ccpHdd
    wv.setUint32(0x0064, txbxStr.length, true); // ccpTxbx
    wv.setUint32(0x01a2, 0, true);
    wv.setUint32(0x01a6, 5 + plcLen, true);

    const ole2 = buildCfbfContainer([
      { name: 'WordDocument', data: wordDoc },
      { name: '0Table', data: tableStream },
      { name: 'Pictures', data: escherPic },
    ]);

    const parsed = await parseLegacyDocBytes(ole2);
    expect(parsed.searchText).toContain('中文压缩正文');
    expect(parsed.searchText).toContain('简历文本框内容');
    expect(parsed.searchText).toContain('脚注说明内容');
    // Pure page-number noise must be filtered out
    expect(parsed.searchText).not.toContain('第 1 页');
    // Escher BLIP image extracted
    expect(parsed.html).toContain(`data:image/png;base64,${bytesToBase64(TINY_PNG)}`);
  });

  it('supports legacy Word 6/95 (wIdent = 0xa5dc, non-complex fcMin..fcMac) and blocks unsafe javascript: HYPERLINK', async () => {
    const rawText = 'Word95 Legacy Doc\r\x13 HYPERLINK "javascript:alert(1)" \x14点我\x15\r';
    const rawBytes = enc.encode(rawText);
    const wordDoc = new Uint8Array(1024);
    const wv = new DataView(wordDoc.buffer);
    wv.setUint16(0x00, 0xa5dc, true); // Word 6/95 magic
    wv.setUint16(0x06, 0x0409, true);
    wv.setUint16(0x0a, 0x0000, true); // non-complex, unencrypted
    wv.setUint32(0x18, 256, true); // fcMin
    wv.setUint32(0x1c, 256 + rawBytes.length, true); // fcMac
    wv.setUint32(0x34, rawBytes.length, true); // ccpText
    wordDoc.set(rawBytes, 256);

    const ole2 = buildCfbfContainer([{ name: 'WordDocument', data: wordDoc }]);
    const parsed = await parseLegacyDocBytes(ole2);
    expect(parsed.searchText).toContain('Word95 Legacy Doc');
    expect(parsed.searchText).toContain('点我');
    expect(parsed.html).not.toContain('javascript:');
  });
});

// ============================================================================
// 2. RTF Disguised as .doc Tests
// ============================================================================

describe('parseLegacyDocBytes - RTF disguised .doc', () => {
  it('preserves rich formatting, colors, alignment, empty-cell tables, \\pngblip images, and Chinese \\u / \\\'hh escapes', async () => {
    const pngHex = Array.from(TINY_PNG)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    // \u-26904 => 65536 - 26904 = 38632 => '雨' (with \uc2 skipping \'d3\'ea)
    // \'d6\'d0\'ce\'c4 => GBK "中文"
    const rtfStr =
      '{\\rtf1\\ansi\\ansicpg936\\deff0' +
      '{\\colortbl;\\red220\\green38\\blue38;\\red37\\green99\\blue235;}' +
      '{\\pard\\qc\\outlinelevel0\\b\\fs36\\cf1 标题测试\\par}' +
      '{\\pard\\qr\\i\\ul\\strike\\cf2 右对齐样式\\par}' +
      '{\\pard\\uc2\\u-26904\\\'d3\\\'ea天\\\'d6\\\'d0\\\'ce\\\'c4\\par}' +
      '{\\pard{\\field{\\*\\fldinst HYPERLINK "https://example.org"}{\\fldrslt 安全链接}}\\par}' +
      '{\\pard{\\*\\shppict{\\pict\\pngblip\\picw10\\pich10 ' +
      pngHex +
      '}}\\par}' +
      // Table with empty cells: Row 1 = ["A", "", "C"], Row 2 = ["", "B2", "C2"]
      '{\\trowd\\intbl A\\cell\\cell C\\cell\\row}' +
      '{\\trowd\\intbl\\cell B2\\cell C2\\cell\\row}' +
      '}';

    const parsed = await parseLegacyDocBytes(enc.encode(rtfStr));

    // Heading + center alignment + red color + proportional --hv-fs-pt
    expect(parsed.html).toContain('<h1 style="text-align:center">');
    expect(parsed.html).toContain('color:#dc2626');
    expect(parsed.html).toContain('--hv-fs-pt:18');
    expect(parsed.html).toContain('<strong>标题测试</strong>');

    // Right alignment + italic + underline + strike + blue color
    expect(parsed.html).toContain('<p style="text-align:right">');
    expect(parsed.html).toContain('color:#2563eb');
    expect(parsed.html).toContain('<em><u><s>右对齐样式</s></u></em>');

    // Negative \uN + uc2 skip + GBK \'hh decoding
    expect(parsed.searchText).toContain('雨天中文');
    expect(parsed.html).toContain('雨天中文');

    // RTF HYPERLINK
    expect(parsed.html).toContain(
      '<a href="https://example.org" target="_blank" rel="noopener noreferrer">安全链接</a>'
    );

    // Embedded \pngblip image
    expect(parsed.html).toContain(`data:image/png;base64,${bytesToBase64(TINY_PNG)}`);

    // Empty-cell table completely intact: 2 rows, 3 cols each, zero misalignment!
    expect(parsed.html).toContain('<tr><td>A</td><td>&nbsp;</td><td>C</td></tr>');
    expect(parsed.html).toContain('<tr><td>&nbsp;</td><td>B2</td><td>C2</td></tr>');
  });
});

// ============================================================================
// 3. WordprocessingML XML Disguised as .doc Tests
// ============================================================================

describe('parseLegacyDocBytes - WordprocessingML XML .doc', () => {
  it('renders Chinese headings, rich text styles, merged table cells (gridSpan/vMerge), and <w:binData> images', async () => {
    const pngBase64 = bytesToBase64(TINY_PNG);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="标题 1"/><w:jc w:val="center"/></w:pPr>
      <w:r><w:t>项目方案</w:t></w:r>
    </w:p>
    <w:p>
      <w:r>
        <w:rPr><w:b/><w:i/><w:u w:val="single"/><w:strike/><w:sz w:val="30"/><w:color w:val="1D4ED8"/></w:rPr>
        <w:t>富文本段落</w:t>
      </w:r>
      <w:r>
        <w:pict>
          <w:binData w:name="wordml://03000001.png">${pngBase64}</w:binData>
          <v:shape><v:imagedata src="wordml://03000001.png"/></v:shape>
        </w:pict>
      </w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:trPr><w:tblHeader/></w:trPr>
        <w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>合并表头</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>跨行项</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>值1</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>值2</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:wordDocument>`;

    const parsed = await parseLegacyDocBytes(enc.encode(xml));
    expect(parsed.title).toBe('项目方案');
    expect(parsed.html).toContain('<h1 style="text-align:center">项目方案</h1>');
    expect(parsed.html).toContain('--hv-fs-pt:15');
    expect(parsed.html).toContain('color:#1d4ed8');
    expect(parsed.html).toContain('<strong><em><u><s>富文本段落</s></u></em></strong>');
    expect(parsed.html).toContain(`data:image/png;base64,${pngBase64}`);
    expect(parsed.html).toContain('<th colspan="2">合并表头</th>');
    expect(parsed.html).toContain('<td rowspan="2">跨行项</td>');
    expect(parsed.html).toContain('<td>值1</td>');
    expect(parsed.html).toContain('<td>值2</td>');
  });
});

// ============================================================================
// 4. Word-HTML & MHTML Disguised as .doc Tests
// ============================================================================

describe('parseLegacyDocBytes - HTML & MHTML disguised .doc', () => {
  it('cleans Office conditional comments/XML junk and injects mobile-responsive fixes for fixed-width Word-HTML', async () => {
    const wordHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<title>政务通知</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>div.Section1 { width: 595.3pt; margin: 72pt 90pt; }</style>
</head>
<body style="width: 21cm; margin-left: 90pt;">
<div class="Section1" style="width: 595pt; padding-left: 3cm;">
  <p>正式正文内容<o:p>&nbsp;</o:p></p>
  <![if !vml]><img src="https://example.com/seal.png" /><![endif]>
</div>
</body>
</html>`;

    const parsed = await parseLegacyDocBytes(enc.encode(wordHtml));
    expect(parsed.searchText).toContain('正式正文内容');
    expect(parsed.searchText).not.toContain('WordDocument');
    expect(parsed.html).not.toContain('<!--[if gte mso 9]>');
    expect(parsed.html).not.toContain('<w:WordDocument>');
    expect(parsed.html).not.toContain('<o:p>');
    expect(parsed.html).not.toContain('<![if !vml]>');
    expect(parsed.html).toContain('https://example.com/seal.png');
    // Mobile viewport + responsive override injected
    expect(parsed.html).toContain('name="viewport"');
    expect(parsed.html).toContain('data-hv-word-html-fix');
    // Rigid inline paper width neutralized
    expect(parsed.html).not.toContain('width: 21cm');
    expect(parsed.html).not.toContain('width: 595pt');
  });

  it('unpacks GB2312 quoted-printable MHTML .doc and inlines Content-ID & Content-Location images', async () => {
    const pngBase64 = bytesToBase64(TINY_PNG);
    // GB2312 quoted-printable for "中文报告": 中=D6=D0 文=CE=C4 报=B1=A8 告=B8=E6
    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_001"',
      '',
      '------=_NextPart_001',
      'Content-Type: text/html; charset="gb2312"',
      'Content-Transfer-Encoding: quoted-printable',
      'Content-Location: file:///C:/docs/report.htm',
      '',
      '<html><head><title>=D6=D0=CE=C4=B1=A8=B8=E6</title></head><body>',
      '<div class=3D"WordSection1" style=3D"width:595pt">',
      '<p>=D6=D0=CE=C4=B1=A8=B8=E6</p>',
      '<img src=3Dcid:logo01 />',
      '<img src=3D"report.files/image001.png" />',
      '</div></body></html>',
      '------=_NextPart_001',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <logo01>',
      '',
      pngBase64,
      '------=_NextPart_001',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: file:///C:/docs/report.files/image001.png',
      '',
      pngBase64,
      '------=_NextPart_001--',
      '',
    ].join('\r\n');

    const parsed = await parseLegacyDocBytes(enc.encode(mhtml));
    expect(parsed.title).toBe('中文报告');
    expect(parsed.searchText).toContain('中文报告');
    // Both cid: and relative Content-Location images inlined as data URLs
    const dataUrl = `data:image/png;base64,${pngBase64}`;
    expect(parsed.html.split(dataUrl).length - 1).toBe(2);
    expect(parsed.html).toContain('data-hv-word-html-fix');
    expect(parsed.html).toContain('name="hv-doc-ver"');
  });
});

// ============================================================================
// 5. Advanced PAPX Tables (Row 1 Col 1 Multi-Para + Nested Table), CP1252,
//    Encrypted Docs, Heuristic Headings, and Security/Resilience
// ============================================================================

describe('parseLegacyDocBytes - PAPX tables, CP1252, encryption & security', () => {
  it('handles PAPX-driven Row 1 Col 1 multi-paragraph cell, empty cells, and nested table (itap=2)', async () => {
    // Structure:
    // Para 0: "R1C1_P1\r" (inTable=1)
    // Para 1: "R1C1_P2\x07" (inTable=1) -> closes Row 1 Col 1
    // Para 2: "\x07" (inTable=1, empty Row 1 Col 2!)
    // Para 3: "NestedA\r" (itap=2, innerTableCell=1)
    // Para 4: "NestedB\r" (itap=2, innerTableCell=1)
    // Para 5: "\r" (itap=2, innerTtp=1) -> closes nested row
    // Para 6: "\x07" (inTable=1) -> closes Row 1 Col 3 (holding nested table)
    // Para 7: "\x07" (inTable=1, ttp=1) -> closes Row 1
    const parts = [
      { text: 'R1C1_P1\r', sprms: [0x16, 0x24, 0x01] },
      { text: 'R1C1_P2\x07', sprms: [0x16, 0x24, 0x01] },
      { text: '\x07', sprms: [0x16, 0x24, 0x01] },
      { text: 'NestedA\r', sprms: [0x49, 0x66, 2, 0, 0, 0, 0x4b, 0x24, 0x01] },
      { text: 'NestedB\r', sprms: [0x49, 0x66, 2, 0, 0, 0, 0x4b, 0x24, 0x01] },
      { text: '\r', sprms: [0x49, 0x66, 2, 0, 0, 0, 0x4c, 0x24, 0x01] },
      { text: '\x07', sprms: [0x16, 0x24, 0x01] },
      { text: '\x07', sprms: [0x16, 0x24, 0x01, 0x17, 0x24, 0x01] },
    ];
    const fullText = parts.map((p) => p.text).join('');
    const textFc = 1024;
    const wordDoc = new Uint8Array(3072);
    const wv = new DataView(wordDoc.buffer);
    for (let i = 0; i < fullText.length; i++) {
      wv.setUint16(textFc + i * 2, fullText.charCodeAt(i), true);
    }

    const papRuns: Array<{ fcStart: number; fcEnd: number; sprms: number[] }> = [];
    let cursor = 0;
    for (const p of parts) {
      papRuns.push({
        fcStart: textFc + cursor * 2,
        fcEnd: textFc + (cursor + p.text.length) * 2,
        sprms: p.sprms,
      });
      cursor += p.text.length;
    }
    wordDoc.set(buildPapxFkpPage(papRuns), 4 * 512);

    const tableStream = new Uint8Array(64);
    const tv = new DataView(tableStream.buffer);
    // PlcBtePapx at 0 (12 bytes)
    tv.setUint32(0, textFc, true);
    tv.setUint32(4, textFc + fullText.length * 2, true);
    tv.setUint32(8, 4, true);
    // CLX at 16 (21 bytes)
    tableStream[16] = 0x02;
    tv.setUint32(17, 16, true);
    tv.setUint32(21, 0, true);
    tv.setUint32(25, fullText.length, true);
    tv.setUint32(29 + 2, textFc, true);

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 268, true);
    wv.setUint32(0x004c, fullText.length, true);
    wv.setUint32(0x0102, 0, true);
    wv.setUint32(0x0106, 12, true);
    wv.setUint32(0x01a2, 16, true);
    wv.setUint32(0x01a6, 21, true);

    const ole2 = buildCfbfContainer([
      { name: 'WordDocument', data: wordDoc },
      { name: '0Table', data: tableStream },
    ]);

    const parsed = await parseLegacyDocBytes(ole2);
    expect(parsed.html).toContain('<td>R1C1_P1<br />R1C1_P2</td>');
    expect(parsed.html).toContain('<td>&nbsp;</td>');
    expect(parsed.html).toContain('<td><table><tbody><tr><td>NestedA</td><td>NestedB</td></tr></tbody></table></td>');
  });

  it('preserves CP1252 smart quotes in compressed English pieces and handles encrypted Word docs gracefully', async () => {
    // 1) CP1252 piece: 0x93 + "Hello" + 0x94 + "\r"
    const cp1252Bytes = new Uint8Array([0x93, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x94, 0x0d]);
    const wordDoc = new Uint8Array(2048);
    const wv = new DataView(wordDoc.buffer);
    const p0 = 1024;
    wordDoc.set(cp1252Bytes, p0);

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint16(0x06, 0x0409, true); // en-US
    wv.setUint32(0x004c, cp1252Bytes.length, true);
    wv.setUint32(0x01a2, 0, true);
    wv.setUint32(0x01a6, 21, true);

    const tbl = new Uint8Array(32);
    const tv = new DataView(tbl.buffer);
    tbl[0] = 0x02;
    tv.setUint32(1, 16, true);
    tv.setUint32(5, 0, true);
    tv.setUint32(9, cp1252Bytes.length, true);
    tv.setUint32(13 + 2, (p0 << 1) | 0x40000000, true);

    const parsedCp1252 = await parseLegacyDocBytes(
      buildCfbfContainer([
        { name: 'WordDocument', data: wordDoc },
        { name: '0Table', data: tbl },
      ])
    );
    expect(parsedCp1252.searchText).toContain('“Hello”');

    // 2) Encrypted Word 97-2003
    const encDoc = new Uint8Array(1024);
    const ev = new DataView(encDoc.buffer);
    ev.setUint16(0x00, 0xa5ec, true);
    ev.setUint16(0x0a, 0x0100, true); // fEncrypted = 1
    const encOle = buildCfbfContainer([{ name: 'WordDocument', data: encDoc }]);
    const parsedEnc = await parseLegacyDocBytes(encOle, '加密文件');
    expect(parsedEnc.html).toContain('已加密');
    expect(parsedEnc.searchText).toBe('');
  });

  it('prevents XSS and javascript: link injection across RTF and WordXML and never throws on truncated binaries', async () => {
    const xssRtf = enc.encode(
      '{\\rtf1\\ansi <img src=x onerror=alert(1)> {\\field{\\*\\fldinst HYPERLINK "javascript:alert(1)"}{\\fldrslt bad}}\\par}'
    );
    const parsedRtf = await parseLegacyDocBytes(xssRtf);
    expect(parsedRtf.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(parsedRtf.html).not.toContain('<img src=x');
    expect(parsedRtf.html).not.toContain('javascript:');

    const xssXml = enc.encode(
      '<?xml version="1.0"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body><w:p><w:hlink w:dest="javascript:evil()"><w:r><w:t>&lt;script&gt;x&lt;/script&gt;</w:t></w:r></w:hlink></w:p></w:body></w:wordDocument>'
    );
    const parsedXml = await parseLegacyDocBytes(xssXml);
    expect(parsedXml.html).not.toContain('javascript:');
    expect(parsedXml.html).not.toContain('<script>x</script>');

    // Truncated OLE2 header must degrade cleanly without throwing
    const truncatedOle = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const parsedTrunc = await parseLegacyDocBytes(truncatedOle, '损坏文档');
    expect(parsedTrunc.html).toContain('hv-doc-paper');
  });

  it('places current hv-doc-ver right after <head> so >2KB Word-HTML passes isRenderedDocHtmlCurrent and upgrades stale v1', async () => {
    const hugeStyle = '/* ' + 'word-mso-style-padding '.repeat(200) + ' */';
    expect(hugeStyle.length).toBeGreaterThan(4000);
    const wordHtml = `<!DOCTYPE html>
<html>
<head>
<meta name="hv-doc-ver" content="1" />
<style>${hugeStyle}</style>
<title>大样式头文档</title>
</head>
<body><div class="WordSection1" style="width:595pt"><p>正文正常</p></div></body>
</html>`;

    const parsed = await parseLegacyDocBytes(enc.encode(wordHtml));
    expect(isRenderedDocHtmlCurrent(parsed.html)).toBe(true);
    expect(parsed.html.slice(0, 512)).toContain(`name="hv-doc-ver" content="${DOC_RENDERER_VERSION}"`);
    expect(parsed.html).not.toContain('content="1"');
    expect(parsed.searchText).toContain('正文正常');
  });

  it('blocks malicious MHTML Content-Type XSS injection, image/svg+xml, and VML SVG data URLs', async () => {
    const pngBase64 = bytesToBase64(TINY_PNG);
    const svgBase64 = bytesToBase64(enc.encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));
    const maliciousMhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_XSS"',
      '',
      '------=_NextPart_XSS',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      '<html><head><title>XSS Check</title></head><body>',
      '<img src="cid:evil_attr" />',
      '<img src="cid:evil_svg" />',
      '<img src="cid:safe_png" />',
      '<!--[if gte vml 1]><v:shape><v:imagedata src="data:image/svg+xml;base64,' + svgBase64 + '"/></v:shape><![endif]-->',
      '</body></html>',
      '------=_NextPart_XSS',
      'Content-Type: image/png" onload="alert(1)',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <evil_attr>',
      '',
      pngBase64,
      '------=_NextPart_XSS',
      'Content-Type: image/svg+xml',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <evil_svg>',
      '',
      svgBase64,
      '------=_NextPart_XSS',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <safe_png>',
      '',
      pngBase64,
      '------=_NextPart_XSS--',
      '',
    ].join('\r\n');

    const parsed = await parseLegacyDocBytes(enc.encode(maliciousMhtml));
    expect(parsed.html).not.toContain('onload="alert(1)');
    expect(parsed.html).not.toContain('image/svg+xml');
    expect(parsed.html).toContain(`data:image/png;base64,${pngBase64}`);
  });

  it('preserves CP1252 smart apostrophes/quotes (don’t, can’t, “a” “b”) in compressed English Word 97-2003 without GBK misdetection', async () => {
    // Bytes: "don" + 0x92 + "t " + "can" + 0x92 + "t " + 0x93 + "a" + 0x94 + " " + 0x93 + "b" + 0x94 + "\r"
    const cp1252Bytes = new Uint8Array([
      0x64, 0x6f, 0x6e, 0x92, 0x74, 0x20, 0x63, 0x61, 0x6e, 0x92, 0x74, 0x20, 0x93, 0x61, 0x94,
      0x20, 0x93, 0x62, 0x94, 0x0d,
    ]);
    const wordDoc = new Uint8Array(2048);
    const wv = new DataView(wordDoc.buffer);
    const p0 = 1024;
    wordDoc.set(cp1252Bytes, p0);

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint16(0x06, 0x0409, true);
    wv.setUint32(0x004c, cp1252Bytes.length, true);
    wv.setUint32(0x01a2, 0, true);
    wv.setUint32(0x01a6, 21, true);

    const tbl = new Uint8Array(32);
    const tv = new DataView(tbl.buffer);
    tbl[0] = 0x02;
    tv.setUint32(1, 16, true);
    tv.setUint32(5, 0, true);
    tv.setUint32(9, cp1252Bytes.length, true);
    tv.setUint32(13 + 2, (p0 << 1) | 0x40000000, true);

    const parsed = await parseLegacyDocBytes(
      buildCfbfContainer([
        { name: 'WordDocument', data: wordDoc },
        { name: '0Table', data: tbl },
      ])
    );
    expect(parsed.searchText).toContain('don’t can’t “a” “b”');
    expect(parsed.searchText).not.toContain('抰');
    expect(parsed.searchText).not.toContain('揳');
  });

  it('keeps the Unicode \\ud branch and skips the ANSI branch in RTF {\\upr{...}{\\*\\ud{...}}}', async () => {
    const rtf = enc.encode(
      '{\\rtf1\\ansi{\\upr{ANSI_FALLBACK}{\\*\\ud{\\u20013?\\u25991?\\u27491?\\u25991?}}}\\par}'
    );
    const parsed = await parseLegacyDocBytes(rtf);
    expect(parsed.searchText).toContain('中文正文');
    expect(parsed.searchText).not.toContain('ANSI_FALLBACK');
  });

  it('safely caps spoofed 64MB OLE2 mini-stream declarations and overlapping PCD piece amplification without OOM', async () => {
    // Construct a tiny 2KB OLE2 container whose WordDocument directory entry claims 64MB size and high cutoff
    const tiny = new Uint8Array(2048);
    const tv = new DataView(tiny.buffer);
    tiny.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    tv.setUint16(30, 9, true); // 512
    tv.setUint16(32, 6, true); // 64
    tv.setUint32(44, 1, true); // 1 FAT sector
    tv.setUint32(48, 0, true); // dir sector 0
    tv.setUint32(56, 0x04000000, true); // spoofed 64MB miniStreamCutoff
    tv.setUint32(60, 1, true); // miniFat sector 1
    tv.setUint32(64, 1, true); // 1 miniFat sector
    tv.setUint32(68, 0xfffffffe, true);
    tv.setUint32(76, 2, true); // FAT at sector 2
    for (let i = 1; i < 109; i++) tv.setUint32(76 + i * 4, 0xffffffff, true);

    // Dir sector 0 (offset 512): Root Entry (size 64) + WordDocument (claims 64MB!)
    const writeTinyDir = (idx: number, name: string, type: number, start: number, size: number) => {
      const base = 512 + idx * 128;
      for (let i = 0; i < name.length; i++) tv.setUint16(base + i * 2, name.charCodeAt(i), true);
      tv.setUint16(base + 64, (name.length + 1) * 2, true);
      tiny[base + 66] = type;
      tv.setUint32(base + 116, start, true);
      tv.setUint32(base + 120, size, true);
    };
    writeTinyDir(0, 'Root Entry', 5, 1, 64);
    writeTinyDir(1, 'WordDocument', 2, 0, 64 * 1024 * 1024);

    // FAT sector 2 (offset 1536)
    for (let i = 0; i < 128; i++) tv.setUint32(1536 + i * 4, 0xffffffff, true);
    tv.setUint32(1536 + 0 * 4, 0xfffffffe, true);
    tv.setUint32(1536 + 1 * 4, 0xfffffffe, true);
    tv.setUint32(1536 + 2 * 4, 0xfffffffd, true);

    const parsed = await parseLegacyDocBytes(tiny, '防OOM测试');
    expect(parsed.html).toContain('hv-doc-paper');
  });
});

// ============================================================================
// 6. Dual-Mode Visual Fidelity Across All 4 Legacy .doc Pipelines
// ============================================================================

describe('parseLegacyDocBytes - dual-mode borders, shading, page breaks, TOC tabs & Word-HTML toggle', () => {
  it('parses binary Word 97-2003 SPRM borders, RGB/dark shading contrast, indents/spacing, page breaks, and TOC tab rows', async () => {
    // Seg 0: Heading with sprmPBrcBottom (8-byte BRC navy #1b365d, 1.5pt=12 eighths, single=1)
    // Seg 1: Shaded callout with sprmPShd (10-byte SHD dark navy #1e293b) + sprmPBrcLeft80 (blue ico=2, 3pt=24 eighths, single=1)
    //        + indents (left=360tw -> 24px, right=180tw -> 12px, fl=240tw -> 16px) + spacing (before=180tw -> 12px, after=120tw -> 8px)
    // Seg 2: TOC tab line "第一章 总则\t12\x0c" (explicit \x0c page break!)
    // Seg 3: Paragraph with sprmPFPageBreakBefore=1
    const seg0 = '项目总览\r';
    const seg1 = '重要提示内容\r';
    const seg2 = '第一章 总则\t12\x0c';
    const seg3 = '新页正文\r';
    const fullText = seg0 + seg1 + seg2 + seg3;

    const textFc = 1024;
    const wordDoc = new Uint8Array(3072);
    const wv = new DataView(wordDoc.buffer);
    for (let i = 0; i < fullText.length; i++) {
      wv.setUint16(textFc + i * 2, fullText.charCodeAt(i), true);
    }

    const fcOf = (idx: number) => textFc + idx * 2;
    const o1 = seg0.length;
    const o2 = o1 + seg1.length;
    const o3 = o2 + seg2.length;

    const papxPage = buildPapxFkpPage([
      {
        fcStart: fcOf(0),
        fcEnd: fcOf(o1),
        istd: 1,
        sprms: [
          0x40, 0x26, 0x00, // sprmPOutLvl = 0 -> H1
          // sprmPBrcBottom (0xc650): cb=8, cv=(0x1b,0x36,0x5d,0x00), dptLineWidth=12 (1.5pt=2px), brcType=1, space=4, res=0
          0x50, 0xc6, 0x08, 0x1b, 0x36, 0x5d, 0x00, 12, 0x01, 0x04, 0x00,
        ],
      },
      {
        fcStart: fcOf(o1),
        fcEnd: fcOf(o2),
        istd: 0,
        sprms: [
          // sprmPDxaLeft (0x845e) = 360 twips (24px)
          0x5e, 0x84, 360 & 0xff, (360 >>> 8) & 0xff,
          // sprmPDxaRight (0x840e) = 180 twips (12px)
          0x0e, 0x84, 180 & 0xff, (180 >>> 8) & 0xff,
          // sprmPDxaLeft1 (0x8460) = 240 twips (16px)
          0x60, 0x84, 240 & 0xff, (240 >>> 8) & 0xff,
          // sprmPDyaBefore (0xa413) = 180 twips (12px)
          0x13, 0xa4, 180 & 0xff, (180 >>> 8) & 0xff,
          // sprmPDyaAfter (0xa414) = 120 twips (8px)
          0x14, 0xa4, 120 & 0xff, (120 >>> 8) & 0xff,
          // sprmPShd (0xc64d): cb=10, cvFore=auto, cvBack=#1e293b (dark!), ipat=0
          0x4d, 0xc6, 0x0a, 0x00, 0x00, 0x00, 0xff, 0x1e, 0x29, 0x3b, 0x00, 0x00, 0x00,
          // sprmPBrcLeft80 (0x6425): dptLineWidth=24 (3pt=4px), brcType=1, ico=2 (#0000ff), space=6
          0x25, 0x64, 24, 0x01, 0x02, 0x06,
        ],
      },
      {
        fcStart: fcOf(o2),
        fcEnd: fcOf(o3),
        istd: 0,
        sprms: [],
      },
      {
        fcStart: fcOf(o3),
        fcEnd: fcOf(fullText.length),
        istd: 0,
        sprms: [0x07, 0x24, 0x01], // sprmPFPageBreakBefore = 1
      },
    ]);
    wordDoc.set(papxPage, 4 * 512);

    const tableStream = new Uint8Array(64);
    const tv = new DataView(tableStream.buffer);
    tv.setUint32(0, fcOf(0), true);
    tv.setUint32(4, fcOf(fullText.length), true);
    tv.setUint32(8, 4, true); // PAPX FKP page 4
    tableStream[16] = 0x02;
    tv.setUint32(17, 16, true);
    tv.setUint32(21, 0, true);
    tv.setUint32(25, fullText.length, true);
    tv.setUint32(29 + 2, textFc, true);

    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint32(0x004c, fullText.length, true);
    wv.setUint32(0x0102, 0, true);
    wv.setUint32(0x0106, 12, true);
    wv.setUint32(0x01a2, 16, true);
    wv.setUint32(0x01a6, 21, true);

    const ole2 = buildCfbfContainer([
      { name: 'WordDocument', data: wordDoc },
      { name: '0Table', data: tableStream },
    ]);

    const parsed = await parseLegacyDocBytes(ole2);
    // Heading bottom border + .hv-has-bdr-b
    expect(parsed.html).toContain('class="hv-has-bdr-b"');
    expect(parsed.html).toContain('border-bottom:2px solid #1b365d');
    // Callout shading + dark-bg white text contrast guard + left border + .hv-para-box + indents/spacing
    expect(parsed.html).toContain('class="hv-para-box"');
    expect(parsed.html).toContain('background-color:#1e293b');
    expect(parsed.html).toContain('color:#ffffff');
    expect(parsed.html).toContain('border-left:4px solid #0000ff');
    expect(parsed.html).toContain('--hv-ind-l:24px');
    expect(parsed.html).toContain('--hv-ind-r:12px');
    expect(parsed.html).toContain('--hv-ind-fl:16px');
    expect(parsed.html).toContain('--hv-sp-b:12px');
    expect(parsed.html).toContain('--hv-sp-a:8px');
    // TOC tab row
    expect(parsed.html).toContain('<span class="hv-tab-row">');
    expect(parsed.html).toContain('<span class="hv-tab-left">第一章 总则</span>');
    expect(parsed.html).toContain('<span class="hv-tab-leader hv-leader-dot"></span>');
    expect(parsed.html).toContain('<span class="hv-tab-right">12</span>');
    // Explicit page breaks (\x0c and sprmPFPageBreakBefore)
    expect(parsed.html).toContain('<div class="hv-page-break" data-kind="explicit"></div>');
    // Dual-mode shell attributes present
    expect(parsed.html).toContain('data-hv-doc-mode="native"');
  });

  it('parses RTF borders, shading, indents/spacing, \\page / \\pagebb breaks, and TOC \\tab rows', async () => {
    const rtf =
      '{\\rtf1\\ansi\\ansicpg936' +
      '{\\colortbl;\\red239\\green246\\blue255;\\red37\\green99\\blue235;\\red15\\green23\\blue42;}' +
      '{\\pard\\outlinelevel0\\brdrb\\brdrs\\brdrw30\\brdrcf3 Title With Rule\\par}' +
      '{\\pard\\li300\\ri150\\fi240\\sb180\\sa120\\cbpat1\\brdrl\\brdrs\\brdrw60\\brdrcf2 Callout Box\\par}' +
      '{\\pard Section One\\tab 15\\par}' +
      '\\page' +
      '{\\pard After Page Break\\par}' +
      '{\\pard\\pagebb Forced Page Break Before\\par}' +
      '}';

    const parsed = await parseLegacyDocBytes(enc.encode(rtf));
    // Heading bottom border
    expect(parsed.html).toContain('class="hv-has-bdr-b"');
    expect(parsed.html).toContain('border-bottom:2px solid #0f172a');
    // Callout shading + left border + indents/spacing
    expect(parsed.html).toContain('class="hv-para-box"');
    expect(parsed.html).toContain('background-color:#eff6ff');
    expect(parsed.html).toContain('border-left:4px solid #2563eb');
    expect(parsed.html).toContain('--hv-ind-l:20px');
    expect(parsed.html).toContain('--hv-ind-r:10px');
    expect(parsed.html).toContain('--hv-ind-fl:16px');
    expect(parsed.html).toContain('--hv-sp-b:12px');
    expect(parsed.html).toContain('--hv-sp-a:8px');
    // TOC tab row
    expect(parsed.html).toContain('<span class="hv-tab-row">');
    expect(parsed.html).toContain('<span class="hv-tab-left">Section One</span>');
    expect(parsed.html).toContain('<span class="hv-tab-right">15</span>');
    // Explicit page breaks (\page and \pagebb)
    const pbMatches = parsed.html.match(/<div class="hv-page-break" data-kind="explicit"><\/div>/g) ?? [];
    expect(pbMatches.length).toBe(2);
  });

  it('parses WordXML pBdr, shd, ind, spacing, pageBreakBefore, <w:br w:type="page"/>, TOC tabs, and explicit horizontal-only table borders with tblGrid', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml">
  <w:body>
    <w:p>
      <w:pPr>
        <w:pStyle w:val="Heading 1"/>
        <w:pBdr><w:bottom w:val="single" w:sz="12" w:color="1E3A8A"/></w:pBdr>
      </w:pPr>
      <w:r><w:t>带下划线标题</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr>
        <w:shd w:val="clear" w:fill="EFF6FF"/>
        <w:pBdr><w:left w:val="single" w:sz="24" w:color="2563EB"/></w:pBdr>
        <w:ind w:left="300" w:right="150" w:firstLine="240"/>
        <w:spacing w:before="180" w:after="120" w:line="360" w:lineRule="auto"/>
      </w:pPr>
      <w:r><w:t>蓝色提示卡片</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs></w:pPr>
      <w:r><w:rPr><w:b/></w:rPr><w:t>第二章 设计</w:t><w:tab/><w:t>28</w:t></w:r>
    </w:p>
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>
    <w:p>
      <w:pPr><w:pageBreakBefore/></w:pPr>
      <w:r><w:t>分页后段落</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblBorders>
          <w:top w:val="single" w:sz="12" w:color="1E293B"/>
          <w:bottom w:val="single" w:sz="12" w:color="1E293B"/>
          <w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/>
          <w:left w:val="none"/>
          <w:right w:val="none"/>
          <w:insideV w:val="none"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tblGrid>
        <w:gridCol w:w="3000"/>
        <w:gridCol w:w="7000"/>
      </w:tblGrid>
      <w:tr>
        <w:tc><w:p><w:r><w:t>字段</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>说明</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>状态</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>已完成</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:wordDocument>`;

    const parsed = await parseLegacyDocBytes(enc.encode(xml));
    expect(parsed.html).toContain('class="hv-has-bdr-b"');
    expect(parsed.html).toContain('border-bottom:2px solid #1e3a8a');
    expect(parsed.html).toContain('class="hv-para-box"');
    expect(parsed.html).toContain('background-color:#eff6ff');
    expect(parsed.html).toContain('border-left:4px solid #2563eb');
    expect(parsed.html).toContain('--hv-ind-l:20px');
    expect(parsed.html).toContain('--hv-ind-r:10px');
    expect(parsed.html).toContain('--hv-ind-fl:16px');
    expect(parsed.html).toContain('--hv-sp-b:12px');
    expect(parsed.html).toContain('--hv-sp-a:8px');
    expect(parsed.html).toContain('--hv-lh:1.5');
    // Balanced bold inside TOC tab row (no unclosed <strong> across split)
    expect(parsed.html).toContain('<span class="hv-tab-left"><strong>第二章 设计</strong></span>');
    expect(parsed.html).toContain('<span class="hv-tab-leader hv-leader-dot"></span>');
    expect(parsed.html).toContain('<span class="hv-tab-right"><strong>28</strong></span>');
    // Explicit page break
    expect(parsed.html).toContain('<div class="hv-page-break" data-kind="explicit"></div>');
    // Explicit horizontal-only table borders + tblGrid colgroup percentages
    expect(parsed.html).toContain('<table class="hv-doc-table hv-tbl-explicit-borders">');
    expect(parsed.html).toContain('<colgroup><col style="width:30%" /><col style="width:70%" /></colgroup>');
    expect(parsed.html).toContain('border-left:none');
    expect(parsed.html).toContain('border-right:none');
  });

  it('injects dual-mode native/mobile shell, hv:set-doc-mode engine, and applyDocRenderModeToHtml support into Word-HTML .doc', async () => {
    const wordHtml = `<!DOCTYPE html>
<html>
<head><title>双模式 Word HTML</title></head>
<body><div class="WordSection1"><p>测试段落</p></div></body>
</html>`;

    const parsed = await parseLegacyDocBytes(enc.encode(wordHtml));
    expect(parsed.html).toContain('class="hv-mode-native"');
    expect(parsed.html).toContain('data-hv-doc-mode="native"');
    expect(parsed.html).toContain(`name="hv-doc-ver" content="${DOC_RENDERER_VERSION}"`);
    expect(parsed.html).toContain('data-hv-word-html-fix');
    expect(parsed.html).toContain('data-hv-word-html-engine');
    expect(parsed.html).toContain('hv:set-doc-mode');
    expect(parsed.html).toContain('hv:doc-mode-changed');
    expect(parsed.html).toContain('hv-wordhtml-sheet');
    expect(isRenderedDocHtmlCurrent(parsed.html)).toBe(true);

    // applyDocRenderModeToHtml switches Word-HTML cleanly to mobile mode with zero flash
    const mobilePatched = applyDocRenderModeToHtml(parsed.html, 'mobile');
    expect(mobilePatched).toContain('class="hv-mode-mobile"');
    expect(mobilePatched).toContain('data-hv-doc-mode="mobile"');
  });

  it('closes/reopens inline tags on TOC tab splits in WordXML & RTF and hardens WordXML sentinels, tblHeader="0", and rowspan border edges', async () => {
    // 1) WordXML: tab inside <w:hyperlink>, spoofed \uE000/\uE001 sentinels, tblHeader val="0", and rowspan border edge
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml">
  <w:body>
    <w:p>
      <w:hlink w:dest="https://example.com/ch1">
        <w:r><w:t>第一章 引言</w:t><w:tab/><w:t>7</w:t></w:r>
      </w:hlink>
    </w:p>
    <w:p>
      <w:r><w:t>伪造&#xE000;HV_TAB&#xE001;99与&#xE000;HV_PBRK&#xE001;文本</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblBorders>
          <w:left w:val="single" w:sz="16" w:color="111111"/>
          <w:right w:val="single" w:sz="16" w:color="111111"/>
          <w:insideV w:val="dashed" w:sz="8" w:color="222222"/>
          <w:top w:val="none"/><w:bottom w:val="none"/><w:insideH w:val="none"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tr>
        <w:trPr><w:tblHeader w:val="0"/></w:trPr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>跨行左列</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>第一行右列</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>第二行右列</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:wordDocument>`;

    const parsedXml = await parseLegacyDocBytes(enc.encode(xml));
    // Balanced <a> across .hv-tab-left and .hv-tab-right
    expect(parsedXml.html).toContain(
      '<span class="hv-tab-left"><a href="https://example.com/ch1" target="_blank" rel="noopener noreferrer">第一章 引言</a></span>'
    );
    expect(parsedXml.html).toContain(
      '<span class="hv-tab-right"><a href="https://example.com/ch1" target="_blank" rel="noopener noreferrer">7</a></span>'
    );
    // Spoofed sentinel characters stripped (only 1 .hv-tab-row, 0 page breaks)
    expect((parsedXml.html.match(/class="hv-tab-row"/g) ?? []).length).toBe(1);
    expect(parsedXml.html).not.toContain('class="hv-page-break"');
    // tblHeader val="0" must emit <td>, NOT <th>
    expect(parsedXml.html).not.toContain('<th');
    // Row 2 right cell sits at colStart=1 (after skipped vMerge col 0), so its left border must be insideV (#222222 dashed), NOT outer left (#111111)
    expect(parsedXml.html).toMatch(/<td[^>]*border-left:1\.3px dashed #222222[^>]*>第二行右列<\/td>/);

    // 2) RTF: hyperlink wrapping tab + \chcbpat run shading + deep 300-level brace cap
    const deepBraces = '{'.repeat(300) + 'deep_ignored' + '}'.repeat(300);
    const rtf =
      '{\\rtf1\\ansi{\\colortbl;\\red254\\green240\\blue138;}' +
      '{\\pard{\\field{\\*\\fldinst HYPERLINK "https://example.org/toc"}{\\fldrslt Chapter Two\\tab 21}}\\par}' +
      '{\\pard Normal {\\chcbpat1 Highlighted} End\\par}' +
      deepBraces +
      '{\\pard After Deep Braces\\par}' +
      '}';

    const parsedRtf = await parseLegacyDocBytes(enc.encode(rtf));
    expect(parsedRtf.html).toContain(
      '<span class="hv-tab-left"><a href="https://example.org/toc" target="_blank" rel="noopener noreferrer">Chapter Two</a></span>'
    );
    expect(parsedRtf.html).toContain(
      '<span class="hv-tab-right"><a href="https://example.org/toc" target="_blank" rel="noopener noreferrer">21</a></span>'
    );
    // \chcbpat1 applies run-level span shading without adding .hv-para-box to the paragraph
    expect(parsedRtf.html).toContain('<span style="background-color:#fef08a">Highlighted</span>');
    expect(parsedRtf.html).not.toContain('class="hv-para-box"');
    // Parser survived 300 nested braces and resumed cleanly
    expect(parsedRtf.searchText).toContain('After Deep Braces');
  });

  it('handles binary sprmPFPageBreakBefore toggle 0x80 (off) vs 0x81 (on), Word-HTML single quotes inside style="", and MHTML SVG-as-PNG magic check', async () => {
    // 1) Binary 0x2407 toggle byte: 0x80 must NOT insert page break; 0x81 MUST insert page break
    const s0 = 'Para1\r';
    const s1 = 'Para2\r';
    const s2 = 'Para3\r';
    const full = s0 + s1 + s2;
    const fc0 = 1024;
    const wordDoc = new Uint8Array(3072);
    const wv = new DataView(wordDoc.buffer);
    for (let i = 0; i < full.length; i++) wv.setUint16(fc0 + i * 2, full.charCodeAt(i), true);
    const papx = buildPapxFkpPage([
      { fcStart: fc0, fcEnd: fc0 + s0.length * 2, sprms: [] },
      { fcStart: fc0 + s0.length * 2, fcEnd: fc0 + (s0.length + s1.length) * 2, sprms: [0x07, 0x24, 0x80] },
      { fcStart: fc0 + (s0.length + s1.length) * 2, fcEnd: fc0 + full.length * 2, sprms: [0x07, 0x24, 0x81] },
    ]);
    wordDoc.set(papx, 4 * 512);
    const tbl = new Uint8Array(64);
    const tv = new DataView(tbl.buffer);
    tv.setUint32(0, fc0, true);
    tv.setUint32(4, fc0 + full.length * 2, true);
    tv.setUint32(8, 4, true);
    tbl[16] = 0x02;
    tv.setUint32(17, 16, true);
    tv.setUint32(21, 0, true);
    tv.setUint32(25, full.length, true);
    tv.setUint32(29 + 2, fc0, true);
    wv.setUint16(0x00, 0xa5ec, true);
    wv.setUint16(0x02, 193, true);
    wv.setUint32(0x004c, full.length, true);
    wv.setUint32(0x0102, 0, true);
    wv.setUint32(0x0106, 12, true);
    wv.setUint32(0x01a2, 16, true);
    wv.setUint32(0x01a6, 21, true);

    const parsedBin = await parseLegacyDocBytes(
      buildCfbfContainer([
        { name: 'WordDocument', data: wordDoc },
        { name: '0Table', data: tbl },
      ])
    );
    // Exactly ONE page break (from 0x81 before Para3), NOT before Para2 (0x80)
    expect((parsedBin.html.match(/class="hv-page-break"/g) ?? []).length).toBe(1);
    expect(parsedBin.html).toContain('<p>Para1</p>\n<p>Para2</p>\n<div class="hv-page-break" data-kind="explicit"></div>\n<p>Para3</p>');

    // 2) Word-HTML double-quoted style containing single-quoted font-family:'SimSun' + width:595pt
    const quotedHtml = `<!DOCTYPE html><html><head><title>QuoteTest</title></head><body><div class="WordSection1" style="font-family:'SimSun';width:595pt;color:#111"><p>宋体正文</p></div></body></html>`;
    const parsedHtml = await parseLegacyDocBytes(enc.encode(quotedHtml));
    expect(parsedHtml.html).toContain("font-family:'SimSun'");
    expect(parsedHtml.html).not.toContain('width:595pt');
    expect(parsedHtml.html).toContain('ev.source !== window.parent');

    // 3) MHTML SVG payload masquerading with Content-Type: image/png must be blocked by magic-byte sniffing
    const fakePngSvgB64 = bytesToBase64(enc.encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));
    const spoofMhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_SNIFF"',
      '',
      '------=_NextPart_SNIFF',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      '<html><head><title>Sniff</title></head><body><img src="cid:fake_png" /></body></html>',
      '------=_NextPart_SNIFF',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <fake_png>',
      '',
      fakePngSvgB64,
      '------=_NextPart_SNIFF--',
      '',
    ].join('\r\n');

    const parsedSpoof = await parseLegacyDocBytes(enc.encode(spoofMhtml));
    expect(parsedSpoof.html).not.toContain(fakePngSvgB64);
  });
});
