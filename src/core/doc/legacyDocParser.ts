import { sniffAndDecodeHtml } from '../html/sniffAndDecode';
import type { ParsedOfficeDocument } from './docxParser';
import { wrapDocumentBodyHtml } from './format';

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const MAX_REGULAR_SECT = 0xfffffffa;

const MAX_EXCERPT_CHARS = 220;
const MAX_SEARCH_CHARS = 100_000;
const MAX_FALLBACK_SCAN_BYTES = 8 * 1024 * 1024;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function extractHtmlTitle(html: string): string | undefined {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (titleMatch?.[1]) {
    const cleaned = stripTagsToText(titleMatch[1]).slice(0, 120);
    if (cleaned) return cleaned;
  }
  const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  if (headingMatch?.[1]) {
    const cleaned = stripTagsToText(headingMatch[1]).slice(0, 120);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function deriveTitleFromPlainText(plainText: string): string | undefined {
  const lines = plainText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const first = lines[0];
  if (!first || first.length < 2) return undefined;
  return first.slice(0, 120);
}

function isOle2Magic(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function isRtfMagic(bytes: Uint8Array): boolean {
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  while (offset < bytes.length && offset < 64 && bytes[offset] <= 0x20) {
    offset++;
  }
  const sig = '{\\rtf';
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

function decodeTextSmart(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Check XML declaration encoding if present
    let asciiHead = '';
    const headLen = Math.min(bytes.length, 512);
    for (let i = 0; i < headLen; i++) {
      asciiHead += bytes[i] < 0x80 ? String.fromCharCode(bytes[i]) : ' ';
    }
    const encMatch = /encoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i.exec(asciiHead);
    if (encMatch?.[1]) {
      const label = normalizeEncodingLabel(encMatch[1]);
      try {
        return new TextDecoder(label, { fatal: false }).decode(bytes);
      } catch {
        // Fallback below
      }
    }
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    } catch {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  }
}

function normalizeEncodingLabel(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'gb2312' || lower === 'gbk' || lower === 'cp936' || lower === 'x-gbk') {
    return 'gb18030';
  }
  if (lower === 'latin1' || lower === 'iso-8859-1') return 'windows-1252';
  return lower;
}

function safeDecode(bytes: Uint8Array, encoding: string): string {
  try {
    return new TextDecoder(encoding, { fatal: false }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      let out = '';
      for (let i = 0; i < bytes.length; i++) {
        out += String.fromCharCode(bytes[i]);
      }
      return out;
    }
  }
}

// ============================================================================
// 1. OLE2 / CFBF Binary Word 97-2003 Parser
// ============================================================================

interface CfbfDirEntry {
  name: string;
  objectType: number;
  startSector: number;
  size: number;
}

interface CfbfContainer {
  entries: CfbfDirEntry[];
  readStream(name: string): Uint8Array | null;
}

function parseCfbf(bytes: Uint8Array): CfbfContainer | null {
  if (bytes.length < 512 || !isOle2Magic(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const sectorShift = view.getUint16(0x1e, true);
  const miniSectorShift = view.getUint16(0x20, true);
  if (sectorShift < 7 || sectorShift > 16) return null;
  if (miniSectorShift < 3 || miniSectorShift > sectorShift) return null;

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const numFatSectors = view.getUint32(0x2c, true);
  const firstDirSector = view.getUint32(0x30, true);
  const miniStreamCutoff = view.getUint32(0x38, true) || 4096;
  const firstMiniFatSector = view.getUint32(0x3c, true);
  const numMiniFatSectors = view.getUint32(0x40, true);
  const firstDifatSector = view.getUint32(0x44, true);
  const numDifatSectors = view.getUint32(0x48, true);

  const maxSectors = Math.floor((bytes.length - sectorSize) / sectorSize) + 2;
  if (maxSectors <= 0) return null;

  const getSectorOffset = (sectorId: number): number => (sectorId + 1) * sectorSize;

  // 1) Collect DIFAT -> FAT sector list
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109; i++) {
    const sid = view.getUint32(0x4c + i * 4, true);
    if (sid <= MAX_REGULAR_SECT) {
      fatSectorIds.push(sid);
    }
  }

  let difatSect = firstDifatSector;
  const visitedDifat = new Set<number>();
  const entriesPerDifat = (sectorSize >>> 2) - 1;
  const difatLimit = Math.min(numDifatSectors, 4096);
  for (let d = 0; d < difatLimit && difatSect <= MAX_REGULAR_SECT; d++) {
    if (visitedDifat.has(difatSect)) break;
    visitedDifat.add(difatSect);
    const offset = getSectorOffset(difatSect);
    if (offset < 0 || offset + sectorSize > bytes.length) break;
    for (let j = 0; j < entriesPerDifat; j++) {
      const sid = view.getUint32(offset + j * 4, true);
      if (sid <= MAX_REGULAR_SECT) {
        fatSectorIds.push(sid);
      }
    }
    difatSect = view.getUint32(offset + entriesPerDifat * 4, true);
  }

  const maxFatSectors = Math.min(maxSectors, 65_536);
  const effectiveFatSectors = (numFatSectors > 0 ? fatSectorIds.slice(0, numFatSectors) : fatSectorIds).slice(
    0,
    maxFatSectors
  );
  if (effectiveFatSectors.length === 0) return null;

  // 2) Build FAT table
  const entriesPerSector = sectorSize >>> 2;
  const fat = new Uint32Array(effectiveFatSectors.length * entriesPerSector);
  fat.fill(FREESECT);
  for (let i = 0; i < effectiveFatSectors.length; i++) {
    const offset = getSectorOffset(effectiveFatSectors[i]);
    if (offset < 0 || offset + sectorSize > bytes.length) continue;
    const base = i * entriesPerSector;
    for (let j = 0; j < entriesPerSector; j++) {
      fat[base + j] = view.getUint32(offset + j * 4, true);
    }
  }

  const readFatChain = (startSector: number, expectedSize?: number): Uint8Array => {
    if (startSector > MAX_REGULAR_SECT || startSector >= fat.length) return new Uint8Array(0);
    const chain: number[] = [];
    const visited = new Set<number>();
    const maxChain = Math.min(fat.length + 1, 262_144);
    let cur = startSector;
    while (cur <= MAX_REGULAR_SECT && chain.length < maxChain) {
      if (visited.has(cur)) break;
      visited.add(cur);
      const off = getSectorOffset(cur);
      if (off < 0 || off >= bytes.length) break;
      chain.push(cur);
      if (expectedSize !== undefined && chain.length * sectorSize >= expectedSize) break;
      if (cur >= fat.length) break;
      const next = fat[cur];
      if (next === ENDOFCHAIN || next === FREESECT || next === FATSECT || next === DIFSECT) break;
      cur = next;
    }

    const totalLen =
      expectedSize !== undefined
        ? Math.min(expectedSize, chain.length * sectorSize)
        : chain.length * sectorSize;
    const out = new Uint8Array(totalLen);
    let written = 0;
    for (let i = 0; i < chain.length && written < totalLen; i++) {
      const off = getSectorOffset(chain[i]);
      const available = Math.min(sectorSize, bytes.length - off);
      if (available <= 0) break;
      const copyLen = Math.min(available, totalLen - written);
      out.set(bytes.subarray(off, off + copyLen), written);
      written += copyLen;
    }
    return written === totalLen ? out : out.subarray(0, written);
  };

  // 3) Build MiniFAT table
  let miniFat = new Uint32Array(0);
  if (firstMiniFatSector <= MAX_REGULAR_SECT && numMiniFatSectors > 0) {
    const miniFatRaw = readFatChain(
      firstMiniFatSector,
      Math.min(numMiniFatSectors, 65_536) * sectorSize
    );
    const count = miniFatRaw.length >>> 2;
    miniFat = new Uint32Array(count);
    const mfView = new DataView(miniFatRaw.buffer, miniFatRaw.byteOffset, miniFatRaw.byteLength);
    for (let i = 0; i < count; i++) {
      miniFat[i] = mfView.getUint32(i * 4, true);
    }
  }

  // 4) Parse Directory entries
  const dirBytes = readFatChain(firstDirSector);
  if (dirBytes.length < 128) return null;

  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const numEntries = Math.floor(dirBytes.length / 128);
  const entries: CfbfDirEntry[] = [];

  for (let i = 0; i < numEntries; i++) {
    const base = i * 128;
    const objectType = dirBytes[base + 0x42];
    if (objectType === 0) continue;

    const nameByteLen = Math.min(dirView.getUint16(base + 0x40, true), 64);
    const charByteLen = nameByteLen >= 2 ? nameByteLen - 2 : 0;
    let name = '';
    for (let c = 0; c < charByteLen; c += 2) {
      const code = dirView.getUint16(base + c, true);
      if (code === 0) break;
      name += String.fromCharCode(code);
    }

    const startSector = dirView.getUint32(base + 0x74, true);
    const sizeLow = dirView.getUint32(base + 0x78, true);
    const sizeHigh = sectorSize >= 4096 ? dirView.getUint32(base + 0x7c, true) : 0;
    const rawSize = sizeHigh > 0 && sizeHigh < 16 ? sizeLow + sizeHigh * 0x100000000 : sizeLow;
    const clampedSize = Math.min(rawSize, Math.max(bytes.length * 2, 64 * 1024 * 1024));

    entries.push({
      name,
      objectType,
      startSector,
      size: clampedSize,
    });
  }

  const rootEntry = entries.find((e) => e.objectType === 5) ?? entries[0];
  const miniStream =
    rootEntry && rootEntry.size > 0 && rootEntry.startSector <= MAX_REGULAR_SECT
      ? readFatChain(rootEntry.startSector, rootEntry.size)
      : new Uint8Array(0);

  const readMiniChain = (startMiniSect: number, expectedSize: number): Uint8Array => {
    if (miniStream.length === 0 || startMiniSect > MAX_REGULAR_SECT) return new Uint8Array(0);
    const out = new Uint8Array(expectedSize);
    const visited = new Set<number>();
    let cur = startMiniSect;
    let written = 0;
    const maxMiniSteps = Math.min(Math.ceil(expectedSize / miniSectorSize) + 2, 262_144);
    let steps = 0;

    while (cur <= MAX_REGULAR_SECT && written < expectedSize && steps < maxMiniSteps) {
      if (visited.has(cur)) break;
      visited.add(cur);
      steps++;
      const off = cur * miniSectorSize;
      if (off < 0 || off >= miniStream.length) break;
      const copyLen = Math.min(miniSectorSize, miniStream.length - off, expectedSize - written);
      out.set(miniStream.subarray(off, off + copyLen), written);
      written += copyLen;
      if (cur >= miniFat.length) break;
      const next = miniFat[cur];
      if (next === ENDOFCHAIN || next === FREESECT || next === FATSECT || next === DIFSECT) break;
      cur = next;
    }

    return written === expectedSize ? out : out.subarray(0, written);
  };

  const readStream = (targetName: string): Uint8Array | null => {
    const needle = targetName.toLowerCase();
    const entry = entries.find((e) => e.objectType === 2 && e.name.toLowerCase() === needle);
    if (!entry) return null;
    if (entry.size === 0) return new Uint8Array(0);
    if (entry.size < miniStreamCutoff && miniStream.length > 0 && miniFat.length > 0) {
      return readMiniChain(entry.startSector, entry.size);
    }
    return readFatChain(entry.startSector, entry.size);
  };

  return { entries, readStream };
}

interface WordBinaryExtractResult {
  rawText: string;
  encrypted: boolean;
}

function extractWord97RawText(cfbf: CfbfContainer): WordBinaryExtractResult | null {
  const wordDoc = cfbf.readStream('WordDocument');
  if (!wordDoc || wordDoc.length < 0x1aa) return null;

  const fibView = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const wIdent = fibView.getUint16(0x00, true);
  if (wIdent !== 0xa5ec) return null;

  const flags = fibView.getUint16(0x0a, true);
  const fEncrypted = (flags & 0x0100) !== 0;
  if (fEncrypted) {
    return { rawText: '', encrypted: true };
  }
  const fWhichTblStm = (flags & 0x0200) !== 0;

  // Locate ccpText (main document character count) and fcClx/lcbClx
  let ccpText = 0;
  let fcClx = fibView.getUint32(0x01a2, true);
  let lcbClx = fibView.getUint32(0x01a6, true);

  const csw = fibView.getUint16(0x20, true);
  const cslwOffset = 0x22 + csw * 2;
  if (cslwOffset + 2 <= wordDoc.length) {
    const cslw = fibView.getUint16(cslwOffset, true);
    const fibRgLwOffset = cslwOffset + 2;
    if (cslw >= 4 && fibRgLwOffset + 16 <= wordDoc.length) {
      ccpText = fibView.getUint32(fibRgLwOffset + 12, true);
    }
    const cbRgFcLcbOffset = fibRgLwOffset + cslw * 4;
    if (cbRgFcLcbOffset + 2 <= wordDoc.length) {
      const cbRgFcLcb = fibView.getUint16(cbRgFcLcbOffset, true);
      const fibRgFcLcbOffset = cbRgFcLcbOffset + 2;
      const dynamicClxOffset = fibRgFcLcbOffset + 33 * 8;
      if (cbRgFcLcb > 33 && dynamicClxOffset + 8 <= wordDoc.length) {
        fcClx = fibView.getUint32(dynamicClxOffset, true);
        lcbClx = fibView.getUint32(dynamicClxOffset + 4, true);
      }
    }
  }

  const primaryTableName = fWhichTblStm ? '1Table' : '0Table';
  const fallbackTableName = fWhichTblStm ? '0Table' : '1Table';
  const tableStream = cfbf.readStream(primaryTableName) ?? cfbf.readStream(fallbackTableName);
  if (!tableStream || lcbClx === 0 || fcClx >= tableStream.length) return null;

  const clxEnd = Math.min(fcClx + lcbClx, tableStream.length);
  const clxView = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);

  // Walk CLX: skip Prc (0x01) records until Pcdt (0x02)
  let pos = fcClx;
  let plcPcdStart = -1;
  let plcPcdLen = 0;

  while (pos < clxEnd) {
    const clxt = tableStream[pos];
    pos++;
    if (clxt === 0x01) {
      if (pos + 2 > clxEnd) break;
      const cbGrpprl = clxView.getUint16(pos, true);
      pos += 2 + cbGrpprl;
    } else if (clxt === 0x02) {
      if (pos + 4 > clxEnd) break;
      plcPcdLen = clxView.getUint32(pos, true);
      pos += 4;
      plcPcdStart = pos;
      break;
    } else {
      break;
    }
  }

  if (plcPcdStart < 0 || plcPcdLen < 16 || plcPcdStart + 16 > tableStream.length) {
    return null;
  }

  const availPlcLen = Math.min(plcPcdLen, tableStream.length - plcPcdStart);
  const pieceCount = Math.floor((availPlcLen - 4) / 12);
  if (pieceCount <= 0) return null;

  const pcdArrayOffset = plcPcdStart + (pieceCount + 1) * 4;
  const mainChunks: string[] = [];
  const allChunks: string[] = [];
  let mainCharsCount = 0;

  for (let i = 0; i < pieceCount; i++) {
    const cpStart = clxView.getUint32(plcPcdStart + i * 4, true);
    const cpEnd = clxView.getUint32(plcPcdStart + (i + 1) * 4, true);
    if (cpEnd <= cpStart) continue;
    const charCount = cpEnd - cpStart;

    const pcdOffset = pcdArrayOffset + i * 8;
    if (pcdOffset + 8 > tableStream.length) break;

    const fc = clxView.getUint32(pcdOffset + 2, true);
    const isCompressed = (fc & 0x40000000) !== 0;

    let pieceText = '';
    if (isCompressed) {
      const byteOffset = (fc & 0x3fffffff) >>> 1;
      if (byteOffset >= wordDoc.length) continue;
      const byteLen = Math.min(charCount, wordDoc.length - byteOffset);
      if (byteLen <= 0) continue;
      pieceText = safeDecode(wordDoc.subarray(byteOffset, byteOffset + byteLen), 'windows-1252');
    } else {
      const byteOffset = fc & 0x3fffffff;
      if (byteOffset >= wordDoc.length) continue;
      const byteLen = Math.min(charCount * 2, wordDoc.length - byteOffset) & ~1;
      if (byteLen <= 0) continue;
      pieceText = safeDecode(wordDoc.subarray(byteOffset, byteOffset + byteLen), 'utf-16le');
    }

    if (!pieceText) continue;
    allChunks.push(pieceText);

    if (ccpText > 0) {
      if (cpStart < ccpText) {
        const take = Math.min(pieceText.length, ccpText - cpStart);
        if (take > 0) {
          const slice = take < pieceText.length ? pieceText.slice(0, take) : pieceText;
          mainChunks.push(slice);
          mainCharsCount += slice.replace(/\s+/g, '').length;
        }
      }
    } else {
      mainChunks.push(pieceText);
      mainCharsCount += pieceText.replace(/\s+/g, '').length;
    }
  }

  // Prefer main body (0..ccpText); if main body is nearly empty (e.g. textbox-only doc), include all stories.
  const combined = mainCharsCount >= 16 ? mainChunks.join('') : allChunks.join('');
  if (!combined) return null;
  return { rawText: combined, encrypted: false };
}

/**
 * Strips Word field codes (\x13 ... \x14 visible \x15) and renders paragraphs,
 * soft line breaks (\x0B), section/page breaks (\x0C), and tables (\x07) into semantic HTML.
 */
function wordRawTextToHtml(raw: string): { bodyHtml: string; plainText: string } {
  // 1) Resolve nested field codes (\x13 begin, \x14 separator, \x15 end)
  const fieldStack: Array<'code' | 'result'> = [];
  let filtered = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x13) {
      fieldStack.push('code');
      continue;
    }
    if (code === 0x14) {
      if (fieldStack.length > 0) {
        fieldStack[fieldStack.length - 1] = 'result';
      }
      continue;
    }
    if (code === 0x15) {
      if (fieldStack.length > 0) {
        fieldStack.pop();
      }
      continue;
    }
    if (fieldStack.length > 0 && fieldStack.includes('code')) {
      continue;
    }
    filtered += raw[i];
  }

  // 2) Convert Word stream into paragraphs, <hr />, and <table> blocks
  const htmlBlocks: string[] = [];
  const plainLines: string[] = [];

  let currentInline = '';
  let currentCellParas: string[] = [];
  let currentRowCells: string[] = [];
  let currentTableRows: string[][] = [];

  const formatInlineToHtml = (text: string): string => {
    const cleaned = text
      .replace(/\u001e/g, '-')
      .replace(/\u001f/g, '')
      .replace(/\u0009/g, '    ')
      .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '');
    const parts = cleaned.split('\u000b').map((seg) => escapeHtml(seg));
    return parts.join('<br />').trim();
  };

  const formatInlineToPlain = (text: string): string =>
    text
      .replace(/\u001e/g, '-')
      .replace(/\u001f/g, '')
      .replace(/\u000b/g, '\n')
      .replace(/\u0009/g, ' ')
      .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
      .trim();

  const flushTable = () => {
    if (currentRowCells.length > 0) {
      currentTableRows.push(currentRowCells);
      currentRowCells = [];
    }
    if (currentTableRows.length === 0) return;

    const maxCols = currentTableRows.reduce((m, r) => Math.max(m, r.length), 1);
    const rowsHtml = currentTableRows
      .map((row) => {
        const padded = row.slice();
        while (padded.length < maxCols) padded.push('');
        return `<tr>${padded.map((cell) => `<td>${cell || '&nbsp;'}</td>`).join('')}</tr>`;
      })
      .join('');
    htmlBlocks.push(`<table><tbody>${rowsHtml}</tbody></table>`);
    currentTableRows = [];
  };

  const flushParagraph = () => {
    const plain = formatInlineToPlain(currentInline);
    const html = formatInlineToHtml(currentInline);
    currentInline = '';

    if (currentRowCells.length > 0) {
      // Multi-paragraph cell
      if (html) currentCellParas.push(html);
      if (plain) plainLines.push(plain);
      return;
    }

    if (currentTableRows.length > 0) {
      flushTable();
    }
    if (html) {
      htmlBlocks.push(`<p>${html}</p>`);
    }
    if (plain) {
      plainLines.push(plain);
    }
  };

  const handleCellOrRowMark = () => {
    const plain = formatInlineToPlain(currentInline);
    const html = formatInlineToHtml(currentInline);
    currentInline = '';

    if (currentRowCells.length > 0 && currentCellParas.length === 0 && !html && !plain) {
      // Empty cell at end of row => row terminator
      currentTableRows.push(currentRowCells);
      currentRowCells = [];
      return;
    }

    if (html) currentCellParas.push(html);
    if (plain) plainLines.push(plain);
    currentRowCells.push(currentCellParas.join('<br />'));
    currentCellParas = [];
  };

  for (let i = 0; i < filtered.length; i++) {
    const ch = filtered[i];
    if (ch === '\r') {
      if (filtered[i + 1] === '\n') i++;
      flushParagraph();
    } else if (ch === '\n') {
      flushParagraph();
    } else if (ch === '\u0007') {
      handleCellOrRowMark();
    } else if (ch === '\u000c') {
      flushParagraph();
      flushTable();
      if (htmlBlocks.length > 0 && htmlBlocks[htmlBlocks.length - 1] !== '<hr />') {
        htmlBlocks.push('<hr />');
      }
    } else {
      currentInline += ch;
    }
  }

  flushParagraph();
  flushTable();

  return {
    bodyHtml: htmlBlocks.join('\n'),
    plainText: plainLines.join('\n').trim(),
  };
}

// ============================================================================
// Fallback Readable Text Scanner for Corrupted / Non-Standard Binary .doc
// ============================================================================

const OLE_NOISE_RE =
  /^(?:Root Entry|WordDocument|1Table|0Table|Data|CompObj|ObjInfo|ObjectPool|SummaryInformation|DocumentSummaryInformation|MsoDataStore|Microsoft (?:Office )?Word.*|MSWordDoc|Word\.Document\.\d+|Normal(?:\.dotm?)?|Default Paragraph Font|Table Normal|No List|Times New Roman|Calibri|Cambria|Arial|Tahoma|Verdana|Symbol|Wingdings|SimSun|SimHei|FangSong|KaiTi|NSimSun|Microsoft YaHei|DengXian|Heading \d+|Hyperlink|FollowedHyperlink|bjbj.*)$/i;

function isReadableUnicodeCode(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0x4e00 && code <= 0x9fff) return true; // CJK Unified Ideographs
  if (code >= 0x3400 && code <= 0x4dbf) return true; // CJK Ext A
  if (code >= 0x3000 && code <= 0x303f) return true; // CJK punctuation
  if (code >= 0xff00 && code <= 0xffef) return true; // Fullwidth forms
  if (code >= 0x2000 && code <= 0x206f) return true; // General punctuation
  if (code >= 0x00a0 && code <= 0x024f) return true; // Latin Extended
  return false;
}

function isGoodTextSegment(seg: string): boolean {
  const trimmed = seg.replace(/\s+/g, ' ').trim();
  if (trimmed.length < 3) return false;
  if (OLE_NOISE_RE.test(trimmed)) return false;

  let cjk = 0;
  let alphaNum = 0;
  let weird = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) cjk++;
    else if ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
      alphaNum++;
    } else if (c === 0xfffd || c < 0x20) {
      weird++;
    }
  }
  if (weird > 0) return false;
  if (cjk >= 2) return true;
  return trimmed.length >= 6 && alphaNum / trimmed.length >= 0.55;
}

function scoreReadableLines(lines: string[]): number {
  let score = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i);
      if (c >= 0x4e00 && c <= 0x9fff) score += 3;
      else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) score += 1;
      else if (c === 0xfffd) score -= 10;
    }
  }
  return score;
}

function scanUtf16LeSegments(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.length, MAX_FALLBACK_SCAN_BYTES) & ~1;
  const segments: string[] = [];
  let buf = '';

  const flush = () => {
    if (!buf) return;
    const parts = buf.split(/[\r\n]+/);
    for (const part of parts) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (isGoodTextSegment(cleaned)) {
        segments.push(cleaned);
      }
    }
    buf = '';
  };

  for (let i = 0; i < limit; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (isReadableUnicodeCode(code)) {
      buf += String.fromCharCode(code);
    } else {
      flush();
    }
  }
  flush();
  return segments;
}

function scanSingleOrMultibyteSegments(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.length, MAX_FALLBACK_SCAN_BYTES);
  const chunks: Uint8Array[] = [];
  let start = -1;

  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    const ok = b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e) || b >= 0x80;
    if (ok) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= 6) {
        chunks.push(bytes.subarray(start, i));
      }
      start = -1;
    }
  }
  if (start >= 0 && limit - start >= 6) {
    chunks.push(bytes.subarray(start, limit));
  }

  const lines: string[] = [];
  for (const chunk of chunks) {
    let decoded = '';
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(chunk);
    } catch {
      decoded = safeDecode(chunk, 'gb18030');
    }
    for (const part of decoded.split(/[\r\n]+/)) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (isGoodTextSegment(cleaned)) {
        lines.push(cleaned);
      }
    }
  }
  return lines;
}

function extractReadableFallbackParagraphs(bytes: Uint8Array): string[] {
  const utf16Lines = scanUtf16LeSegments(bytes);
  const mbLines = scanSingleOrMultibyteSegments(bytes);
  const best = scoreReadableLines(utf16Lines) >= scoreReadableLines(mbLines) ? utf16Lines : mbLines;

  // Deduplicate adjacent identical noise lines
  const deduped: string[] = [];
  for (const line of best) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
    if (deduped.length >= 4000) break;
  }
  return deduped;
}

// ============================================================================
// 2. RTF Parser (for .doc files that are actually RTF)
// ============================================================================

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'objdata',
  'header',
  'footer',
  'headerl',
  'headerr',
  'headerf',
  'footerl',
  'footerr',
  'footerf',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'mmathpr',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl',
  'fldinst',
  'bkmkstart',
  'bkmkend',
  'xe',
  'tc',
  'rxe',
  'filetbl',
  'pgdsctbl',
  'generator',
  'nonshppict',
  'shppict',
  'pnseclvl',
  'aftncn',
  'aftnsep',
  'aftnsepc',
  'annotation',
  'atnauthor',
  'atndate',
  'atnicn',
  'atnid',
  'atnparent',
  'atnref',
  'atntime',
  'atrfend',
  'atrfstart',
  'author',
  'background',
  'bkmkend',
  'bkmkstart',
  'buptim',
  'category',
  'company',
  'creatim',
  'datafield',
  'do',
  'doccomm',
  'docvar',
  'dptxbxtext',
  'ebcend',
  'ebcstart',
  'factoidname',
  'falt',
  'fchars',
  'ffdeftext',
  'ffentrymcr',
  'ffexitmcr',
  'ffformat',
  'ffhelptext',
  'ffl',
  'ffname',
  'ffstattext',
  'file',
  'fname',
  'fontemb',
  'fontfile',
  'ftncn',
  'ftnsep',
  'ftnsepc',
  'g',
  'htmltag',
  'keycode',
  'keywords',
  'lchars',
  'levelnumbers',
  'leveltext',
  'lfolevel',
  'linkval',
  'list',
  'listlevel',
  'listname',
  'listoverride',
  'listpicture',
  'liststylename',
  'manager',
  'mhtmltag',
  'nesttableprops',
  'nextfile',
  'nonesttables',
  'objalias',
  'objclass',
  'objname',
  'objsect',
  'objtime',
  'oldcprops',
  'oldpprops',
  'oldsprops',
  'oldtprops',
  'oleclsid',
  'operator',
  'panose',
  'password',
  'passwordhash',
  'pgp',
  'pgptbl',
  'picprop',
  'pn',
  'pnseclvl',
  'pntext',
  'pntxta',
  'pntxtb',
  'printim',
  'private',
  'propname',
  'protend',
  'protstart',
  'protusertbl',
  'pxe',
  'result',
  'revtim',
  'rquote',
  'rx',
  'shpinst',
  'sn',
  'sp',
  'staticval',
  'subject',
  'sv',
  'svb',
  'template',
  'time',
  'title',
  'txe',
  'ud',
  'upr',
  'userprops',
  'wgrffmtfilter',
  'windowcaption',
  'writereservation',
  'writereservhash',
  'xform',
]);

// Remove accidental inclusion of typographic quotes from skip set
RTF_SKIP_DESTINATIONS.delete('rquote');
RTF_SKIP_DESTINATIONS.delete('result');

function codePageToEncoding(cp: number): string {
  switch (cp) {
    case 936:
    case 54936:
      return 'gb18030';
    case 950:
      return 'big5';
    case 932:
      return 'shift_jis';
    case 949:
      return 'euc-kr';
    case 65001:
      return 'utf-8';
    case 1250:
      return 'windows-1250';
    case 1251:
      return 'windows-1251';
    case 1252:
      return 'windows-1252';
    case 1253:
      return 'windows-1253';
    case 1254:
      return 'windows-1254';
    case 1255:
      return 'windows-1255';
    case 1256:
      return 'windows-1256';
    case 1257:
      return 'windows-1257';
    case 1258:
      return 'windows-1258';
    default:
      return 'gb18030';
  }
}

function parseRtfBytes(bytes: Uint8Array): { bodyHtml: string; plainText: string } {
  // RTF syntax itself is 7-bit ASCII; high bytes (if any) are passed through latin1
  let src = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    src += String.fromCharCode.apply(null, Array.from(slice));
  }

  let encoding = 'windows-1252';
  const cpgMatch = /\\ansicpg(\d+)/i.exec(src.slice(0, 4096));
  if (cpgMatch?.[1]) {
    encoding = codePageToEncoding(Number(cpgMatch[1]));
  } else if (/\\fcharset134\b/i.test(src.slice(0, 8192))) {
    encoding = 'gb18030';
  }

  interface RtfGroupState {
    uc: number;
    skip: boolean;
  }

  const stack: RtfGroupState[] = [{ uc: 1, skip: false }];
  let skipCharsRemaining = 0;
  let hexBytes: number[] = [];
  let rawOut = '';

  const currentState = (): RtfGroupState => stack[stack.length - 1];

  const flushHexBytes = () => {
    if (hexBytes.length === 0) return;
    if (!currentState().skip) {
      const buf = new Uint8Array(hexBytes);
      // If codepage wasn't explicit, try strict UTF-8 then active encoding / GB18030
      if (!cpgMatch) {
        try {
          rawOut += new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          rawOut += safeDecode(buf, 'gb18030');
        }
      } else {
        rawOut += safeDecode(buf, encoding);
      }
    }
    hexBytes = [];
  };

  const emitChar = (ch: string) => {
    flushHexBytes();
    if (!currentState().skip) {
      rawOut += ch;
    }
  };

  const len = src.length;
  let i = 0;
  while (i < len) {
    const ch = src[i];

    if (ch === '{') {
      flushHexBytes();
      const top = currentState();
      stack.push({ uc: top.uc, skip: top.skip });
      skipCharsRemaining = 0;
      i++;
      continue;
    }

    if (ch === '}') {
      flushHexBytes();
      if (stack.length > 1) stack.pop();
      skipCharsRemaining = 0;
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (ch === '\\') {
      i++;
      if (i >= len) break;
      const next = src[i];

      // Hex escape \'hh
      if (next === "'") {
        const hex = src.slice(i + 1, i + 3);
        const val = parseInt(hex, 16);
        i += 3;
        if (!Number.isNaN(val)) {
          if (skipCharsRemaining > 0) {
            skipCharsRemaining--;
          } else if (!currentState().skip) {
            hexBytes.push(val);
          }
        }
        continue;
      }

      flushHexBytes();

      // Escaped control symbols
      if (next === '*') {
        currentState().skip = true;
        i++;
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        i++;
        if (skipCharsRemaining > 0) {
          skipCharsRemaining--;
        } else {
          emitChar(next);
        }
        continue;
      }
      if (next === '~') {
        i++;
        emitChar('\u00a0');
        continue;
      }
      if (next === '_') {
        i++;
        emitChar('-');
        continue;
      }
      if (next === '-') {
        i++;
        continue;
      }
      if (next === '\r' || next === '\n') {
        i++;
        if (next === '\r' && src[i] === '\n') i++;
        emitChar('\r');
        continue;
      }

      // Control word: [a-zA-Z]+ optional (-?\d+) optional single space delimiter
      if ((next >= 'a' && next <= 'z') || (next >= 'A' && next <= 'Z')) {
        const wordStart = i;
        while (
          i < len &&
          ((src[i] >= 'a' && src[i] <= 'z') || (src[i] >= 'A' && src[i] <= 'Z'))
        ) {
          i++;
        }
        const word = src.slice(wordStart, i).toLowerCase();

        let hasParam = false;
        let param = 0;
        if (i < len && (src[i] === '-' || (src[i] >= '0' && src[i] <= '9'))) {
          const numStart = i;
          if (src[i] === '-') i++;
          while (i < len && src[i] >= '0' && src[i] <= '9') i++;
          param = parseInt(src.slice(numStart, i), 10);
          hasParam = !Number.isNaN(param);
        }
        if (i < len && src[i] === ' ') {
          i++;
        }

        if (word === 'bin' && hasParam && param > 0) {
          i = Math.min(len, i + param);
          continue;
        }
        if (word === 'ansicpg' && hasParam) {
          encoding = codePageToEncoding(param);
          continue;
        }
        if (word === 'uc' && hasParam && param >= 0) {
          currentState().uc = param;
          continue;
        }
        if (RTF_SKIP_DESTINATIONS.has(word)) {
          currentState().skip = true;
          continue;
        }

        if (currentState().skip) continue;

        if (word === 'u' && hasParam) {
          const codeUnit = param < 0 ? param + 65536 : param;
          if (codeUnit > 0 && codeUnit <= 0xffff) {
            rawOut += String.fromCharCode(codeUnit);
          }
          skipCharsRemaining = currentState().uc;
          continue;
        }

        // Control words for structural breaks terminate any pending \uN fallback skip
        switch (word) {
          case 'par':
          case 'sect':
            skipCharsRemaining = 0;
            rawOut += '\r';
            break;
          case 'line':
            skipCharsRemaining = 0;
            rawOut += '\u000b';
            break;
          case 'tab':
            skipCharsRemaining = 0;
            rawOut += '\t';
            break;
          case 'page':
            skipCharsRemaining = 0;
            rawOut += '\u000c';
            break;
          case 'cell':
          case 'nestcell':
            skipCharsRemaining = 0;
            rawOut += '\u0007';
            break;
          case 'row':
          case 'nestrow':
            skipCharsRemaining = 0;
            rawOut += '\u0007';
            break;
          case 'emdash':
            rawOut += '—';
            break;
          case 'endash':
            rawOut += '–';
            break;
          case 'lquote':
            rawOut += '‘';
            break;
          case 'rquote':
            rawOut += '’';
            break;
          case 'ldblquote':
            rawOut += '“';
            break;
          case 'rdblquote':
            rawOut += '”';
            break;
          case 'bullet':
            rawOut += '•';
            break;
          default:
            break;
        }
        continue;
      }

      // Unknown single control symbol
      i++;
      continue;
    }

    // Regular text char (buffer any raw high-byte sequence so non-escaped multibyte RTF decodes cleanly)
    i++;
    if (skipCharsRemaining > 0) {
      skipCharsRemaining--;
      continue;
    }
    const chCode = ch.charCodeAt(0);
    if (chCode >= 0x80) {
      if (!currentState().skip) {
        hexBytes.push(chCode);
      }
    } else {
      emitChar(ch);
    }
  }

  flushHexBytes();
  return wordRawTextToHtml(rawOut);
}

// ============================================================================
// 3. WordprocessingML XML Parser (.doc saved as Word 2003 XML)
// ============================================================================

function looksLikeWordXml(head: string): boolean {
  return (
    /mso-application\s+progid\s*=\s*["']Word\.Document["']/i.test(head) ||
    /<w:wordDocument\b/i.test(head) ||
    (/<\?xml\b/i.test(head) && /schemas\.microsoft\.com\/office\/word\/2003\/wordml/i.test(head))
  );
}

function getLocalName(node: Element): string {
  return (node.localName || node.nodeName.replace(/^[^:]+:/, '')).toLowerCase();
}

function parseWordXmlText(xmlText: string): { bodyHtml: string; plainText: string; title?: string } {
  const htmlBlocks: string[] = [];
  const plainLines: string[] = [];
  let firstHeading: string | undefined;

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlText, 'application/xml');
      const hasError = doc.getElementsByTagName('parsererror').length > 0;
      if (!hasError && doc.documentElement) {
        const extractParagraph = (pEl: Element): { html: string; plain: string; headingLevel: number } => {
          let headingLevel = 0;
          const pPr = Array.from(pEl.children).find((c) => getLocalName(c) === 'ppr');
          if (pPr) {
            const pStyle = Array.from(pPr.children).find((c) => getLocalName(c) === 'pstyle');
            const val =
              pStyle?.getAttribute('w:val') ??
              pStyle?.getAttribute('val') ??
              '';
            const hm = /^(?:heading|标题)\s*([1-6])$/i.exec(val.trim());
            if (hm?.[1]) headingLevel = Number(hm[1]);
          }

          let htmlOut = '';
          let plainOut = '';

          const walkInline = (el: Element) => {
            const local = getLocalName(el);
            if (
              local === 'ppr' ||
              local === 'rpr' ||
              local === 'instrtext' ||
              local === 'deltext' ||
              local === 'del' ||
              local === 'pict' ||
              local === 'bindata'
            ) {
              return;
            }
            if (local === 't') {
              const t = el.textContent ?? '';
              htmlOut += escapeHtml(t);
              plainOut += t;
              return;
            }
            if (local === 'br' || local === 'cr') {
              htmlOut += '<br />';
              plainOut += '\n';
              return;
            }
            if (local === 'tab') {
              htmlOut += '    ';
              plainOut += ' ';
              return;
            }
            for (const child of Array.from(el.children)) {
              walkInline(child);
            }
          };

          for (const child of Array.from(pEl.children)) {
            walkInline(child);
          }

          return {
            html: htmlOut.trim(),
            plain: plainOut.replace(/\s+/g, ' ').trim(),
            headingLevel,
          };
        };

        const extractTable = (tblEl: Element) => {
          const rowsHtml: string[] = [];
          const walkRows = (container: Element) => {
            for (const child of Array.from(container.children)) {
              const local = getLocalName(child);
              if (local === 'tr') {
                const cellsHtml: string[] = [];
                for (const cellEl of Array.from(child.children)) {
                  if (getLocalName(cellEl) !== 'tc') continue;
                  const cellParts: string[] = [];
                  for (const tcChild of Array.from(cellEl.children)) {
                    if (getLocalName(tcChild) === 'p') {
                      const p = extractParagraph(tcChild);
                      if (p.html) cellParts.push(p.html);
                      if (p.plain) plainLines.push(p.plain);
                    }
                  }
                  cellsHtml.push(`<td>${cellParts.join('<br />') || '&nbsp;'}</td>`);
                }
                if (cellsHtml.length > 0) {
                  rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`);
                }
              } else if (local === 'tblgrid' || local === 'tblpr') {
                continue;
              } else {
                walkRows(child);
              }
            }
          };
          walkRows(tblEl);
          if (rowsHtml.length > 0) {
            htmlBlocks.push(`<table><tbody>${rowsHtml.join('')}</tbody></table>`);
          }
        };

        const walkBlocks = (container: Element) => {
          for (const child of Array.from(container.children)) {
            const local = getLocalName(child);
            if (local === 'p') {
              const p = extractParagraph(child);
              if (p.html) {
                if (p.headingLevel >= 1 && p.headingLevel <= 6) {
                  htmlBlocks.push(`<h${p.headingLevel}>${p.html}</h${p.headingLevel}>`);
                  if (!firstHeading && p.plain) firstHeading = p.plain.slice(0, 120);
                } else {
                  htmlBlocks.push(`<p>${p.html}</p>`);
                }
              }
              if (p.plain) plainLines.push(p.plain);
            } else if (local === 'tbl') {
              extractTable(child);
            } else if (
              local === 'body' ||
              local === 'sect' ||
              local === 'sub-section' ||
              local === 'sdt' ||
              local === 'sdtcontent'
            ) {
              walkBlocks(child);
            }
          }
        };

        const bodyEl =
          Array.from(doc.documentElement.getElementsByTagName('*')).find(
            (el) => getLocalName(el) === 'body'
          ) ?? doc.documentElement;
        walkBlocks(bodyEl);

        if (htmlBlocks.length > 0 || plainLines.length > 0) {
          return {
            bodyHtml: htmlBlocks.join('\n'),
            plainText: plainLines.join('\n').trim(),
            title: firstHeading,
          };
        }
      }
    } catch {
      // Fall through to regex extraction
    }
  }

  // Regex fallback for malformed WordXML
  const cleanedXml = xmlText
    .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/gi, '')
    .replace(/<w:delText\b[\s\S]*?<\/w:delText>/gi, '')
    .replace(/<w:binData\b[\s\S]*?<\/w:binData>/gi, '');

  const paraRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = paraRegex.exec(cleanedXml)) !== null) {
    const inner = pm[1];
    const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
    let tm: RegExpExecArray | null;
    let text = '';
    while ((tm = tRegex.exec(inner)) !== null) {
      text += tm[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
    }
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (trimmed) {
      htmlBlocks.push(`<p>${escapeHtml(trimmed)}</p>`);
      plainLines.push(trimmed);
    }
  }

  return {
    bodyHtml: htmlBlocks.join('\n'),
    plainText: plainLines.join('\n').trim(),
    title: firstHeading,
  };
}

// ============================================================================
// Public Entry Point
// ============================================================================

/**
 * Offline zero-dependency parser for legacy `.doc` files covering all 4 real-world variants:
 * 1) True Word 97-2003 OLE2/CFBF binary documents (with Piece Table + safe fallback scanner)
 * 2) RTF files saved with `.doc` extension
 * 3) WordprocessingML XML files saved with `.doc` extension
 * 4) HTML / MHTML files saved with `.doc` extension
 */
export async function parseLegacyDocBytes(
  bytes: Uint8Array,
  titleFallback?: string
): Promise<ParsedOfficeDocument> {
  const defaultTitle = titleFallback?.trim() || '未命名 Word 文档';

  if (!bytes || bytes.byteLength === 0) {
    return {
      html: wrapDocumentBodyHtml(defaultTitle, '', 'DOC'),
      excerpt: '',
      searchText: '',
    };
  }

  // Variant 1: True OLE2 / CFBF Binary Word 97-2003 (.doc)
  if (isOle2Magic(bytes)) {
    const cfbf = parseCfbf(bytes);
    if (cfbf) {
      const extracted = extractWord97RawText(cfbf);
      if (extracted?.encrypted) {
        const noteHtml =
          '<div class="hv-doc-note">该 Word 文档已加密，暂无法离线解密查看，可点击下方「其他应用」使用系统应用打开。</div>';
        return {
          html: wrapDocumentBodyHtml(defaultTitle, noteHtml, 'DOC'),
          excerpt: '该 Word 文档已加密，暂无法离线解密查看。',
          searchText: '',
        };
      }
      if (extracted && extracted.rawText.trim()) {
        const { bodyHtml, plainText } = wordRawTextToHtml(extracted.rawText);
        if (plainText) {
          const derivedTitle = deriveTitleFromPlainText(plainText);
          const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
          return {
            html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
            title: derivedTitle,
            excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
            searchText: plainText.slice(0, MAX_SEARCH_CHARS),
          };
        }
      }
    }

    // Fallback: scan readable UTF-16LE / UTF-8 / GB18030 text segments without crashing or garbling
    const scanSource = cfbf?.readStream('WordDocument') ?? bytes;
    const fallbackLines = extractReadableFallbackParagraphs(scanSource);
    const plainText = fallbackLines.join('\n').trim();
    const note =
      '<div class="hv-doc-note">检测到非标准或较旧版本的 Word 二进制文档，已自动启用兼容模式提取正文内容。</div>';
    const bodyHtml =
      fallbackLines.length > 0
        ? `${note}\n${fallbackLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')}`
        : '<div class="hv-doc-empty">未能从此旧版 Word 二进制文件中提取到可读正文，可点击下方「其他应用」查看原文件。</div>';
    const derivedTitle = deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';

    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Variant 2: RTF disguised as .doc
  if (isRtfMagic(bytes)) {
    const { bodyHtml, plainText } = parseRtfBytes(bytes);
    const derivedTitle = deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Variant 3: WordprocessingML XML (.doc)
  const headProbe = safeDecode(bytes.subarray(0, Math.min(bytes.length, 4096)), 'utf-8');
  if (looksLikeWordXml(headProbe)) {
    const xmlText = decodeTextSmart(bytes);
    const { bodyHtml, plainText, title } = parseWordXmlText(xmlText);
    const derivedTitle = title || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Variant 4: HTML / MHTML disguised as .doc
  const sniffed = sniffAndDecodeHtml({ rawBytes: bytes });
  if (sniffed.verdict === 'ok' && sniffed.html.trim()) {
    const rawHtml = sniffed.html;
    const plainText = stripTagsToText(rawHtml);
    const extractedTitle = extractHtmlTitle(rawHtml) || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || extractedTitle || '未命名 Word 文档';
    const finalHtml = sniffed.isFragment
      ? wrapDocumentBodyHtml(resolvedTitle, rawHtml, 'DOC')
      : rawHtml;

    return {
      html: finalHtml,
      title: extractedTitle,
      excerpt: plainText.slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Final safety fallback: plain text or readable binary segments
  const fallbackLines = extractReadableFallbackParagraphs(bytes);
  const plainText = fallbackLines.join('\n').trim();
  const bodyHtml = fallbackLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n');
  const derivedTitle = deriveTitleFromPlainText(plainText);
  const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';

  return {
    html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
    title: derivedTitle,
    excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
    searchText: plainText.slice(0, MAX_SEARCH_CHARS),
  };
}
