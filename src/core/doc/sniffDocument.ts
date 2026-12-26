import { sniffAndDecodeHtml, type SniffAndDecodeResult } from '../html/sniffAndDecode';
import type { DocumentFormat, SniffVerdict } from '../types';
import { inferFormatFromNameOrMime } from './format';

const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const TEXT_DOC_PROBE_BYTES = 16 * 1024;
const BINARY_NUL_CHECK_BYTES = 8 * 1024;
const OLE2_HEAD_FALLBACK_BYTES = 512 * 1024;
const OLE2_TAIL_FALLBACK_BYTES = 1024 * 1024;
const OLE2_MAX_DIR_SECTORS = 256;
const OLE2_MAX_FAT_SECTORS = 4096;
const OLE2_MAX_DIFAT_SECTORS = 64;
const OLE2_FREESECT = 0xffffffff;
const OLE2_ENDOFCHAIN = 0xfffffffe;
const OLE2_FIRST_SPECIAL_SECT = 0xfffffffa;
const ZIP_MAX_EOCD_SEARCH = 65535 + 22;
const ZIP_MAX_CD_ENTRIES = 20000;

const EXTENDED_DOC_MIMES = new Set([
  'application/msword',
  'application/x-msword',
  'application/vnd.ms-word',
  'application/wps-office.doc',
  'application/wps-office.dot',
  'application/kswps',
  'application/x-wps',
  'application/rtf',
  'text/rtf',
  'application/x-rtf',
  'text/richtext',
]);

const EXTENDED_DOCX_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroenabled.12',
  'application/wps-office.docx',
  'application/wps-office.dotx',
  'application/vnd.wps-office.docx',
]);

const WORD_XML_RE = /mso-application\s+progid\s*=\s*["']Word\.Document["']|<w:wordDocument\b/i;
const WORD_HTML_OR_MHTML_RE =
  /urn:schemas-microsoft-com:office:word|<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>]|^\s*mime-version\s*:|content-type\s*:[\s\S]{0,240}multipart\/related|multipart\/related/im;

function inferExtendedFormatHint(fileName?: string, mimeType?: string): DocumentFormat | null {
  const base = inferFormatFromNameOrMime(fileName, mimeType);
  if (base) return base;

  const mime = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (EXTENDED_DOCX_MIMES.has(mime)) return 'docx';
  if (EXTENDED_DOC_MIMES.has(mime)) return 'doc';

  if (fileName) {
    const cleanName = fileName.split('?')[0].split('#')[0].trim().toLowerCase().replace(/\.\d+$/, '');
    if (cleanName.endsWith('.rtf')) return 'doc';
  }
  return null;
}

export interface SniffDocumentInput {
  rawBytes?: Uint8Array;
  rawText?: string;
  fileName?: string;
  mimeType?: string;
  detectedFormat?: DocumentFormat;
}

export interface SniffDocumentResult {
  verdict: SniffVerdict;
  format: DocumentFormat;
  htmlResult?: SniffAndDecodeResult;
  rawBytes?: Uint8Array;
  byteLength: number;
  reason?: string;
}

function startsWithAscii(bytes: Uint8Array, ascii: string, offset = 0): boolean {
  if (bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

function isPdfMagic(bytes: Uint8Array): boolean {
  // PDF spec allows "%PDF-" anywhere within the first 1024 bytes (handles BOM/leading whitespace)
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function isOle2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function isRtfMagic(bytes: Uint8Array): boolean {
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  const limit = Math.min(bytes.length, 256);
  while (
    offset < limit &&
    (bytes[offset] === 0x20 ||
      bytes[offset] === 0x09 ||
      bytes[offset] === 0x0d ||
      bytes[offset] === 0x0a)
  ) {
    offset++;
  }
  return startsWithAscii(bytes, '{\\rtf', offset);
}

function containsAsciiToken(bytes: Uint8Array, token: string, maxScan = 256 * 1024): boolean {
  const limit = Math.min(bytes.length, maxScan);
  const tLen = token.length;
  if (limit < tLen) return false;
  const first = token.charCodeAt(0);
  outer: for (let i = 0; i <= limit - tLen; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < tLen; j++) {
      if (bytes[i + j] !== token.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

function decodeAsciiLower(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0x5c) {
      out += '/'; // normalize Windows backslash separators
    } else if (c >= 0x41 && c <= 0x5a) {
      out += String.fromCharCode(c + 32);
    } else {
      out += String.fromCharCode(c);
    }
  }
  return out;
}

/**
 * Inspect ZIP central directory (via EOCD) to reliably classify OOXML Word packages
 * even when large thumbnails push word/ far past the head scan window or extensions are swapped.
 * Falls back to bounded head/tail marker scans for truncated synthetic test buffers without EOCD.
 */
function inspectZipKind(bytes: Uint8Array): 'docx' | 'other-zip' | 'unknown' {
  if (!isZipMagic(bytes)) return 'unknown';

  if (bytes.length >= 22) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const minOff = Math.max(0, bytes.length - ZIP_MAX_EOCD_SEARCH);
    let eocdOff = -1;
    let exactEocdOff = -1;
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (
        bytes[i] === 0x50 &&
        bytes[i + 1] === 0x4b &&
        bytes[i + 2] === 0x05 &&
        bytes[i + 3] === 0x06
      ) {
        const commentLen = view.getUint16(i + 20, true);
        if (i + 22 + commentLen === bytes.length) {
          exactEocdOff = i;
          break;
        }
        if (eocdOff < 0 && i + 22 + commentLen <= bytes.length) {
          eocdOff = i;
        }
      }
    }
    const chosenEocd = exactEocdOff >= 0 ? exactEocdOff : eocdOff;
    if (chosenEocd >= 0) {
      const totalEntries = view.getUint16(chosenEocd + 10, true);
      const cdSize = view.getUint32(chosenEocd + 12, true);
      const cdOffset = view.getUint32(chosenEocd + 16, true);
      if (
        cdSize !== 0xffffffff &&
        cdOffset !== 0xffffffff &&
        cdOffset + cdSize <= chosenEocd &&
        totalEntries > 0
      ) {
        let pos = cdOffset;
        const limit = Math.min(totalEntries, ZIP_MAX_CD_ENTRIES);
        let sawValidEntry = false;
        let hasWordEntry = false;
        for (let idx = 0; idx < limit && pos + 46 <= cdOffset + cdSize; idx++) {
          if (view.getUint32(pos, true) !== 0x02014b50) break;
          const fileNameLen = view.getUint16(pos + 28, true);
          const extraLen = view.getUint16(pos + 30, true);
          const commentLen = view.getUint16(pos + 32, true);
          const nextPos = pos + 46 + fileNameLen + extraLen + commentLen;
          if (nextPos > cdOffset + cdSize) break;
          sawValidEntry = true;
          const name = decodeAsciiLower(bytes, pos + 46, fileNameLen);
          if (name === 'xl/workbook.xml' || name === 'ppt/presentation.xml') {
            return 'other-zip';
          }
          if (name === 'word/document.xml' || name.startsWith('word/')) {
            hasWordEntry = true;
          }
          pos = nextPos;
        }
        if (sawValidEntry) {
          return hasWordEntry ? 'docx' : 'other-zip';
        }
      }
    }
  }

  // Fallback for truncated/no-EOCD ZIP payloads
  const headScan = Math.min(bytes.length, 262_144);
  if (
    containsAsciiToken(bytes, 'xl/workbook.xml', headScan) ||
    containsAsciiToken(bytes, 'ppt/presentation.xml', headScan)
  ) {
    return 'other-zip';
  }
  if (
    containsAsciiToken(bytes, 'word/document.xml', headScan) ||
    containsAsciiToken(bytes, 'word/_rels/', headScan)
  ) {
    return 'docx';
  }
  if (bytes.length > 131_072) {
    const tail = bytes.subarray(Math.max(0, bytes.length - 131_072));
    if (
      containsAsciiToken(tail, 'xl/workbook.xml', tail.length) ||
      containsAsciiToken(tail, 'ppt/presentation.xml', tail.length)
    ) {
      return 'other-zip';
    }
    if (
      containsAsciiToken(tail, 'word/document.xml', tail.length) ||
      containsAsciiToken(tail, 'word/_rels/', tail.length)
    ) {
      return 'docx';
    }
  }
  return 'unknown';
}

function matchesOle2DirEntry(bytes: Uint8Array, offset: number, lowerName: string): boolean {
  if (offset < 0 || offset + 128 > bytes.length) return false;
  const expectedNameLen = (lowerName.length + 1) * 2;
  if (bytes[offset + 66] !== 2) return false; // 2 = stream entry
  if (bytes[offset + 67] > 1) return false; // RB-tree color: 0=red, 1=black
  if (bytes[offset + 64] !== expectedNameLen || bytes[offset + 65] !== 0) return false;
  const nullOff = offset + lowerName.length * 2;
  if (bytes[nullOff] !== 0 || bytes[nullOff + 1] !== 0) return false;
  for (let j = 0; j < lowerName.length; j++) {
    const lo = bytes[offset + j * 2];
    const hi = bytes[offset + j * 2 + 1];
    if (hi !== 0) return false;
    const normalized = lo >= 0x41 && lo <= 0x5a ? lo + 32 : lo;
    if (normalized !== lowerName.charCodeAt(j)) return false;
  }
  return true;
}

function scanRangeForOle2DirEntries(
  bytes: Uint8Array,
  rawStart: number,
  rawEnd: number
): 'word' | 'other-office' | 'unknown' {
  const start = Math.max(512, rawStart & ~1);
  const end = Math.min(bytes.length - 128, rawEnd);
  let hasOtherOffice = false;
  for (let off = start; off <= end; off += 2) {
    if (bytes[off + 66] !== 2 || bytes[off + 67] > 1) continue;
    const nameLen = bytes[off + 64] | (bytes[off + 65] << 8);
    if (nameLen === 26 && matchesOle2DirEntry(bytes, off, 'worddocument')) {
      return 'word';
    }
    if (
      (nameLen === 18 && matchesOle2DirEntry(bytes, off, 'workbook')) ||
      (nameLen === 10 && matchesOle2DirEntry(bytes, off, 'book')) ||
      (nameLen === 40 && matchesOle2DirEntry(bytes, off, 'powerpoint document'))
    ) {
      hasOtherOffice = true;
    }
  }
  return hasOtherOffice ? 'other-office' : 'unknown';
}

function decodeUtf16LeAsciiLower(bytes: Uint8Array, start: number, nameLenBytes: number): string {
  const charPairs = Math.floor(Math.min(nameLenBytes, 64) / 2);
  let out = '';
  for (let i = 0; i < charPairs; i++) {
    const off = start + i * 2;
    if (off + 1 >= bytes.length) break;
    const code = bytes[off] | (bytes[off + 1] << 8);
    if (code === 0) break;
    out += code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 32) : String.fromCharCode(code);
  }
  return out;
}

/**
 * Locate OLE2/CFBF directory sectors via header sectorShift (0x1e) and firstDirSector (0x30),
 * following FAT/DIFAT chains safely across files of any size (including large .doc files whose
 * directory sectors live past 512KB near EOF). Rejects Workbook/Book/PowerPoint Document unless
 * a WordDocument stream is also present.
 */
function inspectOle2Kind(bytes: Uint8Array): 'word' | 'other-office' | 'unknown' {
  if (!isOle2Magic(bytes)) return 'unknown';

  let sawAnyEntry = false;
  let hasOtherOffice = false;

  if (bytes.length >= 512) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sectorShift = view.getUint16(0x1e, true);
    if (sectorShift >= 9 && sectorShift <= 12) {
      const sectorSize = 1 << sectorShift;
      const entriesPerSector = sectorSize >>> 2;
      const firstDirSector = view.getUint32(0x30, true);
      const firstDifatSector = view.getUint32(0x44, true);
      const numDifatSectors = view.getUint32(0x48, true);

      const sectorOffset = (sect: number): number => {
        if (sect >= OLE2_FIRST_SPECIAL_SECT) return -1;
        const off = (sect + 1) * sectorSize;
        if (off < sectorSize || off + sectorSize > bytes.length) return -1;
        return off;
      };

      const fatSectors: number[] = [];
      for (let i = 0; i < 109 && fatSectors.length < OLE2_MAX_FAT_SECTORS; i++) {
        const s = view.getUint32(0x4c + i * 4, true);
        if (s === OLE2_FREESECT || s === OLE2_ENDOFCHAIN || s >= OLE2_FIRST_SPECIAL_SECT) {
          if (s === OLE2_ENDOFCHAIN) break;
          continue;
        }
        fatSectors.push(s);
      }

      if (firstDifatSector < OLE2_FIRST_SPECIAL_SECT && numDifatSectors > 0) {
        const visitedDifat = new Set<number>();
        let difatSect = firstDifatSector;
        const difatLimit = Math.min(numDifatSectors, OLE2_MAX_DIFAT_SECTORS);
        for (let d = 0; d < difatLimit && difatSect < OLE2_FIRST_SPECIAL_SECT; d++) {
          if (visitedDifat.has(difatSect)) break;
          visitedDifat.add(difatSect);
          const off = sectorOffset(difatSect);
          if (off < 0) break;
          const count = entriesPerSector - 1;
          for (let j = 0; j < count && fatSectors.length < OLE2_MAX_FAT_SECTORS; j++) {
            const fs = view.getUint32(off + j * 4, true);
            if (fs === OLE2_FREESECT || fs === OLE2_ENDOFCHAIN || fs >= OLE2_FIRST_SPECIAL_SECT) {
              continue;
            }
            fatSectors.push(fs);
          }
          difatSect = view.getUint32(off + count * 4, true);
        }
      }

      const nextSector = (sect: number): number => {
        if (sect >= OLE2_FIRST_SPECIAL_SECT) return OLE2_ENDOFCHAIN;
        const fatIdx = Math.floor(sect / entriesPerSector);
        if (fatIdx < 0 || fatIdx >= fatSectors.length) return OLE2_ENDOFCHAIN;
        const fatOff = sectorOffset(fatSectors[fatIdx]);
        if (fatOff < 0) return OLE2_ENDOFCHAIN;
        const entryOff = fatOff + (sect % entriesPerSector) * 4;
        if (entryOff + 4 > bytes.length) return OLE2_ENDOFCHAIN;
        return view.getUint32(entryOff, true);
      };

      const visitedDirs = new Set<number>();
      let dirSect = firstDirSector;
      for (let step = 0; step < OLE2_MAX_DIR_SECTORS && dirSect < OLE2_FIRST_SPECIAL_SECT; step++) {
        if (visitedDirs.has(dirSect)) break;
        visitedDirs.add(dirSect);
        const dirOff = sectorOffset(dirSect);
        if (dirOff < 0) break;
        const dirEntryCount = sectorSize >>> 7;
        for (let idx = 0; idx < dirEntryCount; idx++) {
          const entryOff = dirOff + idx * 128;
          const entryType = bytes[entryOff + 66];
          if (entryType === 0) continue;
          sawAnyEntry = true;
          if (entryType !== 2) continue;
          const nameLen = view.getUint16(entryOff + 64, true);
          if (nameLen < 2 || nameLen > 64 || (nameLen & 1) !== 0) continue;
          const name = decodeUtf16LeAsciiLower(bytes, entryOff, nameLen);
          if (name === 'worddocument') return 'word';
          if (name === 'workbook' || name === 'book' || name === 'powerpoint document') {
            hasOtherOffice = true;
          }
        }
        dirSect = nextSector(dirSect);
      }
    }
  }

  // Fallback for truncated or damaged FAT chains: scan head (512KB) and tail (1MB)
  // for valid 128-byte OLE2 directory entry structs.
  const headScan = scanRangeForOle2DirEntries(bytes, 512, OLE2_HEAD_FALLBACK_BYTES);
  if (headScan === 'word') return 'word';
  if (bytes.length > OLE2_HEAD_FALLBACK_BYTES) {
    const tailStart = Math.max(512, bytes.length - OLE2_TAIL_FALLBACK_BYTES);
    const tailScan = scanRangeForOle2DirEntries(bytes, tailStart, bytes.length);
    if (tailScan === 'word') return 'word';
    if (!sawAnyEntry && tailScan === 'other-office') hasOtherOffice = true;
  }
  if (!sawAnyEntry && headScan === 'other-office') hasOtherOffice = true;

  return hasOtherOffice ? 'other-office' : 'unknown';
}

function detectUtf16Encoding(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    // Exclude UTF-32LE BOM (FF FE 00 00) from UTF-16LE
    if (bytes.length >= 4 && bytes[2] === 0x00 && bytes[3] === 0x00) return null;
    return 'utf-16le';
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return 'utf-16be';
  }
  if (bytes.length < 16) return null;
  const sampleLen = Math.min(bytes.length, 512) & ~1;
  const half = sampleLen / 2;
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i += 2) {
    if (bytes[i] === 0x00) evenNuls++;
    if (bytes[i + 1] === 0x00) oddNuls++;
  }
  if (oddNuls / half > 0.35 && evenNuls / half < 0.05) return 'utf-16le';
  if (evenNuls / half > 0.35 && oddNuls / half < 0.05) return 'utf-16be';
  return null;
}

function hasNonDocBinaryMagicOrNuls(bytes: Uint8Array): boolean {
  if (bytes.length >= 4) {
    const b0 = bytes[0];
    const b1 = bytes[1];
    const b2 = bytes[2];
    const b3 = bytes[3];
    if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) return true; // PNG
    if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return true; // JPEG
    if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) return true; // GIF
    if (b0 === 0x1f && b1 === 0x8b) return true; // GZIP
    if (b0 === 0x52 && b1 === 0x61 && b2 === 0x72 && b3 === 0x21) return true; // RAR
    if (
      bytes.length >= 6 &&
      b0 === 0x37 &&
      b1 === 0x7a &&
      b2 === 0xbc &&
      b3 === 0xaf &&
      bytes[4] === 0x27 &&
      bytes[5] === 0x1c
    ) {
      return true; // 7z
    }
    if (b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46) return true; // ELF
    if (startsWithAscii(bytes, 'SQLite format 3', 0)) return true; // SQLite
    if (
      bytes.length >= 12 &&
      b0 === 0x52 &&
      b1 === 0x49 &&
      b2 === 0x46 &&
      b3 === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return true; // WEBP
    }
  }

  const isUtf32 =
    bytes.length >= 4 &&
    ((bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xfe && bytes[3] === 0xff) ||
      (bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x00 && bytes[3] === 0x00));
  if (isUtf32 || detectUtf16Encoding(bytes) !== null) return false;

  const limit = Math.min(bytes.length, BINARY_NUL_CHECK_BYTES);
  if (limit === 0) return false;
  let nulCount = 0;
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x00) nulCount++;
  }
  return nulCount > Math.max(2, limit * 0.02);
}

function decodeProbeHead(bytes: Uint8Array): string {
  const utf16 = detectUtf16Encoding(bytes);
  if (utf16) {
    const sliceLen = Math.min(bytes.length, TEXT_DOC_PROBE_BYTES) & ~1;
    try {
      return new TextDecoder(utf16, { fatal: false }).decode(bytes.subarray(0, sliceLen));
    } catch {
      // Fall through to UTF-8 / GB18030
    }
  }

  const sliceLen = Math.min(bytes.length, TEXT_DOC_PROBE_BYTES);
  const rawSlice = bytes.subarray(0, sliceLen);

  // Avoid failing strict UTF-8 detection merely because the 16KB window sliced a multibyte char
  let utf8End = rawSlice.length;
  if (bytes.length > TEXT_DOC_PROBE_BYTES) {
    let trimmed = 0;
    while (utf8End > 0 && trimmed < 3 && (rawSlice[utf8End - 1] & 0xc0) === 0x80) {
      utf8End--;
      trimmed++;
    }
    if (utf8End > 0 && (rawSlice[utf8End - 1] & 0xc0) === 0xc0) {
      utf8End--;
    }
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(rawSlice.subarray(0, utf8End));
  } catch {
    // Non-UTF-8 multibyte header (commonly GBK/GB18030 in Chinese Word-HTML/MHTML exports)
  }

  try {
    return new TextDecoder('gb18030', { fatal: false }).decode(rawSlice);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(rawSlice);
  }
}

export function sniffDocument(input: SniffDocumentInput): SniffDocumentResult {
  const inferredHint = inferExtendedFormatHint(input.fileName, input.mimeType);
  const hint =
    input.detectedFormat && input.detectedFormat !== 'html'
      ? input.detectedFormat
      : (inferredHint ?? input.detectedFormat ?? null);

  if (input.rawBytes) {
    const bytes = input.rawBytes;
    const byteLength = bytes.byteLength;
    if (byteLength === 0) {
      return {
        verdict: 'non-html',
        format: hint ?? 'html',
        byteLength: 0,
        reason: '文件内容为空',
      };
    }
    if (byteLength > MAX_DOCUMENT_BYTES) {
      return {
        verdict: 'too-large',
        format: hint ?? 'html',
        byteLength,
        reason: '文件超过 50 MB 安全限制',
      };
    }

    // 1. PDF (magic bytes win unconditionally)
    if (isPdfMagic(bytes)) {
      return { verdict: 'ok', format: 'pdf', rawBytes: bytes, byteLength };
    }

    // 2. DOCX (ZIP central directory with word/, overriding swapped extensions like .doc)
    if (isZipMagic(bytes)) {
      const zipKind = inspectZipKind(bytes);
      if (zipKind === 'docx') {
        return { verdict: 'ok', format: 'docx', rawBytes: bytes, byteLength };
      }
      if (zipKind === 'unknown' && hint === 'docx') {
        return { verdict: 'ok', format: 'docx', rawBytes: bytes, byteLength };
      }
      return {
        verdict: 'non-html',
        format: 'html',
        byteLength,
        reason: '检测到非 DOCX 的压缩文件，暂不支持直接预览',
      };
    }

    // 3. Legacy DOC (OLE2 WordDocument via directory sectors, overriding swapped extensions like .docx)
    if (isOle2Magic(bytes)) {
      const oleKind = inspectOle2Kind(bytes);
      if (oleKind === 'word') {
        return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
      }
      if (oleKind === 'other-office') {
        return {
          verdict: 'non-html',
          format: 'html',
          byteLength,
          reason: '检测到非 Word 的 Office 二进制文件，暂不支持预览',
        };
      }
      if (hint === 'doc') {
        return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
      }
      return {
        verdict: 'non-html',
        format: 'html',
        byteLength,
        reason: '检测到非 Word 的 Office 二进制文件，暂不支持预览',
      };
    }

    // 3b. RTF document (unconditional, including RTF files saved with a .doc or .docx extension)
    if (isRtfMagic(bytes)) {
      return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
    }

    // 3c. Text-based WordXML / HTML / MHTML / plain-text disguised as .doc (or .docx)
    if (!hasNonDocBinaryMagicOrNuls(bytes)) {
      const head = decodeProbeHead(bytes);
      if (WORD_XML_RE.test(head)) {
        return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
      }
      if (hint === 'doc' || hint === 'docx') {
        if (WORD_HTML_OR_MHTML_RE.test(head)) {
          return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
        }
        // Keep plain-text fallback for explicit .doc extension/MIME payloads
        if (hint === 'doc') {
          return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
        }
      }
    }
  }

  // 4. HTML / MHTML / SVG / Markdown fenced HTML
  const htmlResult = sniffAndDecodeHtml({
    rawBytes: input.rawBytes,
    rawText: input.rawText,
    fileName: input.fileName,
    mimeType: input.mimeType,
  });

  return {
    verdict: htmlResult.verdict,
    format: 'html',
    htmlResult,
    byteLength: htmlResult.byteLength,
    reason: htmlResult.reason,
  };
}
