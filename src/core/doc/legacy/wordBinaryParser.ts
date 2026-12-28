import type { CfbfContainer } from './ole2Cfbf';
import {
  MAX_EMBEDDED_IMAGES,
  MAX_SINGLE_IMAGE_BYTES,
  MAX_TOTAL_IMAGES_BYTES,
  detectImageMime,
  escapeHtml,
  imageBytesToDataUrl,
  lidToEncoding,
  looksLikeGbkBytes,
  safeDecode,
  sanitizeCssColor,
  sanitizeHref,
} from './shared';

const MAX_WORD_TOTAL_CHARS = 2_000_000;

// Legacy Word 16-color palette (sprmCIco)
const WORD_ICO_COLORS: Record<number, string> = {
  1: '#000000',
  2: '#0000ff',
  3: '#00ffff',
  4: '#008000',
  5: '#ff00ff',
  6: '#ff0000',
  7: '#ffff00',
  8: '#ffffff',
  9: '#000080',
  10: '#008080',
  11: '#008000',
  12: '#800080',
  13: '#800000',
  14: '#808000',
  15: '#808080',
  16: '#c0c0c0',
};

export interface CharStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSizePt?: number;
  color?: string;
  vertAlign?: 'sup' | 'sub';
  fSpec?: boolean;
  picLocation?: number;
  charIstd?: number;
}

export interface ParaBorder {
  style: 'solid' | 'dashed' | 'dotted' | 'double';
  widthPx: number;
  color: string;
  spacePt?: number;
}

export interface ParaBorders {
  top?: ParaBorder | null;
  bottom?: ParaBorder | null;
  left?: ParaBorder | null;
  right?: ParaBorder | null;
}

export interface ParaStyle {
  istd?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  outlineLevel?: number; // 0..5 => H1..H6, 9 => body
  inTable?: boolean;
  ttp?: boolean;
  itap?: number;
  innerTableCell?: boolean;
  innerTtp?: boolean;
  ilfo?: number;
  ilvl?: number;
  indentLeftTwips?: number;
  indentRightTwips?: number;
  indentFirstLineTwips?: number;
  spaceBeforeTwips?: number;
  spaceAfterTwips?: number;
  lineHeight?: number;
  pageBreakBefore?: boolean;
  shadingColor?: string | null;
  borders?: ParaBorders;
}

interface StyleDef {
  istd: number;
  name: string;
  headingLevel: number;
  baseIstd: number;
  stk: number; // 1=para, 2=char
  pap: ParaStyle;
  chp: CharStyle;
}

interface ChpxRun {
  fcStart: number;
  fcEnd: number;
  style: CharStyle;
}

interface PapxRun {
  fcStart: number;
  fcEnd: number;
  style: ParaStyle;
}

interface ExtractedChar {
  ch: string;
  fc: number; // -1 if synthetic/no FC
}

export interface WordBinaryRenderResult {
  bodyHtml: string;
  plainText: string;
  encrypted: boolean;
  derivedTitle?: string;
}

// ============================================================================
// SPRM Decoder (MS-DOC Prl / Sprm)
// ============================================================================

function getSprmOperandSize(opcode: number, data: Uint8Array, opPos: number, end: number): number {
  const spra = (opcode >>> 13) & 0x7;
  switch (spra) {
    case 0:
    case 1:
      return 1;
    case 2:
    case 4:
    case 5:
      return 2;
    case 3:
      return 4;
    case 7:
      return 3;
    case 6: {
      if (opPos >= end) return -1;
      if (opcode === 0xd608) {
        // sprmTDefTable: 2-byte uint16 cb, operand total = cb + 1
        if (opPos + 2 > end) return -1;
        const cb = data[opPos] | (data[opPos + 1] << 8);
        return cb + 1;
      }
      if (opcode === 0xc615 && data[opPos] === 255) {
        // sprmPChgTabs special escape
        if (opPos + 2 > end) return -1;
        const delCount = data[opPos + 1];
        const addPos = opPos + 2 + delCount * 4;
        if (addPos >= end) return -1;
        const addCount = data[addPos];
        return 2 + delCount * 4 + 1 + addCount * 3;
      }
      return 1 + data[opPos];
    }
    default:
      return -1;
  }
}

function parseChpxSprms(data: Uint8Array, start: number, len: number): CharStyle {
  const style: CharStyle = {};
  const end = Math.min(data.length, start + len);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = start;
  let guard = 0;

  while (pos + 2 <= end && guard < 512) {
    guard++;
    const opcode = view.getUint16(pos, true);
    pos += 2;
    const opLen = getSprmOperandSize(opcode, data, pos, end);
    if (opLen < 0 || pos + opLen > end) break;

    switch (opcode) {
      case 0x0835: {
        // sprmCFBold
        const v = data[pos];
        style.bold = v === 1 || v === 0x81;
        break;
      }
      case 0x0836: {
        // sprmCFItalic
        const v = data[pos];
        style.italic = v === 1 || v === 0x81;
        break;
      }
      case 0x0837: // sprmCFStrike
      case 0x2a53: {
        // sprmCFDStrike
        const v = data[pos];
        style.strike = v === 1 || v === 0x81;
        break;
      }
      case 0x2a3e: {
        // sprmCKul
        const kul = data[pos];
        style.underline = kul > 0 && kul !== 0x80;
        break;
      }
      case 0x4a43: {
        // sprmCHps (half-points)
        const hps = view.getUint16(pos, true);
        if (hps >= 8 && hps <= 240) {
          style.fontSizePt = hps / 2;
        }
        break;
      }
      case 0x2a42: {
        // sprmCIco
        const ico = data[pos];
        if (ico > 0 && WORD_ICO_COLORS[ico]) {
          style.color = WORD_ICO_COLORS[ico];
        }
        break;
      }
      case 0x6870: {
        // sprmCCv (COLORREF: R, G, B, fAuto)
        const r = data[pos];
        const g = data[pos + 1];
        const b = data[pos + 2];
        const auto = data[pos + 3];
        if (auto !== 0xff) {
          style.color =
            '#' +
            r.toString(16).padStart(2, '0') +
            g.toString(16).padStart(2, '0') +
            b.toString(16).padStart(2, '0');
        }
        break;
      }
      case 0x2a48: {
        // sprmCIss
        const iss = data[pos];
        if (iss === 1) style.vertAlign = 'sup';
        else if (iss === 2) style.vertAlign = 'sub';
        else style.vertAlign = undefined;
        break;
      }
      case 0x0855: {
        // sprmCFSpec
        style.fSpec = data[pos] !== 0;
        break;
      }
      case 0x6a03: {
        // sprmCPicLocation
        style.picLocation = view.getInt32(pos, true);
        break;
      }
      case 0x4a30: {
        // sprmCIstd
        style.charIstd = view.getUint16(pos, true);
        break;
      }
      default:
        break;
    }

    pos += opLen;
  }

  return style;
}

const PAGE_BREAK_HTML = '<div class="hv-page-break" data-kind="explicit"></div>';

const TOC_RIGHT_TEXT_RE =
  /^(?:\d{1,5}|[ivxlcdm]{1,7}|[A-Z]-\d{1,4}|第?\s*\d{1,4}\s*页?)$/i;

function rgbToHex(r: number, g: number, b: number): string {
  const cr = Math.max(0, Math.min(255, r | 0));
  const cg = Math.max(0, Math.min(255, g | 0));
  const cb = Math.max(0, Math.min(255, b | 0));
  return (
    '#' +
    cr.toString(16).padStart(2, '0') +
    cg.toString(16).padStart(2, '0') +
    cb.toString(16).padStart(2, '0')
  );
}

function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace(/^#/, '');
  let full = clean;
  if (clean.length === 3) {
    full = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  }
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function isWhiteOrTransparentHex(hex: string | null | undefined): boolean {
  if (!hex) return true;
  const lower = hex.toLowerCase();
  return lower === '#ffffff' || lower === '#fff';
}

function mapBrcTypeToCssStyle(brcType: number): ParaBorder['style'] | null {
  if (brcType === 0 || brcType === 255) return null;
  if (brcType === 3 || brcType === 10 || brcType === 11 || brcType === 12 || brcType === 13) {
    return 'double';
  }
  if (brcType === 6) return 'dotted';
  if (brcType === 7 || brcType === 8 || brcType === 9 || brcType === 22 || brcType === 23) {
    return 'dashed';
  }
  return 'solid';
}

function parseBrc80(data: Uint8Array, pos: number): ParaBorder | null {
  const dptLineWidth = data[pos];
  const brcType = data[pos + 1];
  const ico = data[pos + 2];
  const spacePt = data[pos + 3] & 0x1f;
  const cssStyle = mapBrcTypeToCssStyle(brcType);
  if (!cssStyle || dptLineWidth === 0 || dptLineWidth === 0xff) return null;
  const widthPx = Math.max(0.75, Math.min(8, Math.round(((dptLineWidth / 8) * (96 / 72)) * 10) / 10));
  const rawColor = ico > 0 && WORD_ICO_COLORS[ico] ? WORD_ICO_COLORS[ico] : '#334155';
  const color = sanitizeCssColor(rawColor) ?? '#334155';
  return { style: cssStyle, widthPx, color, spacePt: Math.min(24, spacePt) };
}

function parseBrc(data: Uint8Array, pos: number): ParaBorder | null {
  const r = data[pos];
  const g = data[pos + 1];
  const b = data[pos + 2];
  const fAuto = data[pos + 3];
  const dptLineWidth = data[pos + 4];
  const brcType = data[pos + 5];
  const spacePt = data[pos + 6] & 0x1f;
  const cssStyle = mapBrcTypeToCssStyle(brcType);
  if (!cssStyle || dptLineWidth === 0 || dptLineWidth === 0xff) return null;
  const widthPx = Math.max(0.75, Math.min(8, Math.round(((dptLineWidth / 8) * (96 / 72)) * 10) / 10));
  const color = fAuto === 0xff ? '#334155' : sanitizeCssColor(rgbToHex(r, g, b)) ?? '#334155';
  return { style: cssStyle, widthPx, color, spacePt: Math.min(24, spacePt) };
}

function twipsToPx(twips: number): number {
  return Math.round((twips / 15) * 10) / 10;
}

function formatBorderCss(b: ParaBorder): string {
  const safeStyle =
    b.style === 'dashed' || b.style === 'dotted' || b.style === 'double' ? b.style : 'solid';
  const safeWidth = Math.max(0.75, Math.min(8, Number.isFinite(b.widthPx) ? b.widthPx : 1));
  const safeColor = sanitizeCssColor(b.color) ?? '#334155';
  return `${safeWidth}px ${safeStyle} ${safeColor}`;
}

function parsePapxSprms(data: Uint8Array, start: number, len: number, initialIstd?: number): ParaStyle {
  const style: ParaStyle = {};
  if (initialIstd !== undefined) style.istd = initialIstd;
  const end = Math.min(data.length, start + len);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = start;
  let guard = 0;

  const setBorder = (side: keyof ParaBorders, val: ParaBorder | null) => {
    if (!style.borders) style.borders = {};
    style.borders[side] = val;
  };

  while (pos + 2 <= end && guard < 512) {
    guard++;
    const opcode = view.getUint16(pos, true);
    pos += 2;
    const opLen = getSprmOperandSize(opcode, data, pos, end);
    if (opLen < 0 || pos + opLen > end) break;

    switch (opcode) {
      case 0x4600: {
        // sprmPIstd
        style.istd = view.getUint16(pos, true);
        break;
      }
      case 0x2403: // sprmPJc80
      case 0x2461: {
        // sprmPJc
        const jc = data[pos];
        if (jc === 0) style.align = 'left';
        else if (jc === 1) style.align = 'center';
        else if (jc === 2) style.align = 'right';
        else if (jc === 3 || jc === 4) style.align = 'justify';
        break;
      }
      case 0x2407: {
        // sprmPFPageBreakBefore (ToggleOperand: 0x01 or 0x81 = on; 0x00 or 0x80 = off/inherit)
        const v = data[pos];
        style.pageBreakBefore = v === 1 || v === 0x81;
        break;
      }
      case 0x840e: // sprmPDxaRight80
      case 0x845d: {
        // sprmPDxaRight
        style.indentRightTwips = view.getInt16(pos, true);
        break;
      }
      case 0x840f: // sprmPDxaLeft80
      case 0x845e: {
        // sprmPDxaLeft
        style.indentLeftTwips = view.getInt16(pos, true);
        break;
      }
      case 0x8411: // sprmPDxaLeft180
      case 0x8460: {
        // sprmPDxaLeft1
        style.indentFirstLineTwips = view.getInt16(pos, true);
        break;
      }
      case 0x6412: {
        // sprmPDyaLine (LSPD: int16 dyaLine, int16 fMultLinespace)
        const dyaLine = view.getInt16(pos, true);
        const fMult = view.getInt16(pos + 2, true);
        if (fMult === 1 && dyaLine > 0) {
          const ratio = Math.round((dyaLine / 240) * 100) / 100;
          style.lineHeight = Math.max(1, Math.min(3, ratio));
        }
        break;
      }
      case 0xa413: {
        // sprmPDyaBefore
        style.spaceBeforeTwips = view.getUint16(pos, true);
        break;
      }
      case 0xa414: {
        // sprmPDyaAfter
        style.spaceAfterTwips = view.getUint16(pos, true);
        break;
      }
      case 0x442d: {
        // sprmPShd80 (2-byte Shd80: bits 0..4 icoFore, 5..9 icoBack, 10..15 ipat)
        const shd80 = view.getUint16(pos, true);
        const icoFore = shd80 & 0x1f;
        const icoBack = (shd80 >>> 5) & 0x1f;
        const ipat = (shd80 >>> 10) & 0x3f;
        if (ipat === 0 && icoBack === 0) {
          style.shadingColor = null;
        } else if (ipat === 1 && icoFore > 0 && WORD_ICO_COLORS[icoFore]) {
          style.shadingColor = WORD_ICO_COLORS[icoFore];
        } else if (icoBack > 0 && WORD_ICO_COLORS[icoBack]) {
          style.shadingColor = WORD_ICO_COLORS[icoBack];
        } else if (ipat >= 2 && icoFore > 0 && WORD_ICO_COLORS[icoFore]) {
          style.shadingColor = WORD_ICO_COLORS[icoFore];
        }
        break;
      }
      case 0xc64d: {
        // sprmPShd (variable: 1-byte cb + 10-byte SHD: cvFore[4], cvBack[4], ipat[2])
        const cb = data[pos];
        if (cb >= 10 && pos + 11 <= end) {
          const base = pos + 1;
          const ipat = view.getUint16(base + 8, true);
          const foreAuto = data[base + 3] === 0xff;
          const backAuto = data[base + 7] === 0xff;
          if (ipat === 0xffff) {
            style.shadingColor = null;
          } else if (ipat === 0x0001 && !foreAuto) {
            style.shadingColor = rgbToHex(data[base], data[base + 1], data[base + 2]);
          } else if (!backAuto) {
            style.shadingColor = rgbToHex(data[base + 4], data[base + 5], data[base + 6]);
          } else if (ipat > 0 && !foreAuto) {
            style.shadingColor = rgbToHex(data[base], data[base + 1], data[base + 2]);
          } else {
            style.shadingColor = null;
          }
        }
        break;
      }
      case 0x6424: // sprmPBrcTop80
        setBorder('top', parseBrc80(data, pos));
        break;
      case 0x6425: // sprmPBrcLeft80
        setBorder('left', parseBrc80(data, pos));
        break;
      case 0x6426: // sprmPBrcBottom80
        setBorder('bottom', parseBrc80(data, pos));
        break;
      case 0x6427: // sprmPBrcRight80
        setBorder('right', parseBrc80(data, pos));
        break;
      case 0xc64e: // sprmPBrcTop
        if (data[pos] >= 8 && pos + 9 <= end) setBorder('top', parseBrc(data, pos + 1));
        break;
      case 0xc64f: // sprmPBrcLeft
        if (data[pos] >= 8 && pos + 9 <= end) setBorder('left', parseBrc(data, pos + 1));
        break;
      case 0xc650: // sprmPBrcBottom
        if (data[pos] >= 8 && pos + 9 <= end) setBorder('bottom', parseBrc(data, pos + 1));
        break;
      case 0xc651: // sprmPBrcRight
        if (data[pos] >= 8 && pos + 9 <= end) setBorder('right', parseBrc(data, pos + 1));
        break;
      case 0x2640: {
        // sprmPOutLvl
        const lvl = data[pos];
        if (lvl <= 9) style.outlineLevel = lvl;
        break;
      }
      case 0x2416: {
        // sprmPFInTable
        style.inTable = data[pos] !== 0;
        break;
      }
      case 0x2417: {
        // sprmPFTtp
        style.ttp = data[pos] !== 0;
        break;
      }
      case 0x6649: {
        // sprmPItap
        const itap = view.getUint32(pos, true);
        style.itap = itap;
        if (itap > 0) style.inTable = true;
        break;
      }
      case 0x244b: {
        // sprmPFInnerTableCell
        style.innerTableCell = data[pos] !== 0;
        break;
      }
      case 0x244c: {
        // sprmPFInnerTtp
        style.innerTtp = data[pos] !== 0;
        break;
      }
      case 0x460b: {
        // sprmPIlfo
        style.ilfo = view.getUint16(pos, true);
        break;
      }
      case 0x260a: {
        // sprmPIlvl
        style.ilvl = data[pos];
        break;
      }
      default:
        break;
    }

    pos += opLen;
  }

  return style;
}

// ============================================================================
// STSH Stylesheet Parser
// ============================================================================

function headingLevelFromStyleName(name: string): number {
  const trimmed = name.trim();
  if (!trimmed) return 0;
  const m = /^(?:heading|标题)\s*([1-6])$/i.exec(trimmed);
  if (m?.[1]) return Number(m[1]);
  if (/^(?:title|主标题|文档标题)$/i.test(trimmed)) return 1;
  if (/^(?:subtitle|副标题)$/i.test(trimmed)) return 2;
  return 0;
}

function parseStsh(tableStream: Uint8Array, fcStshf: number, lcbStshf: number): Map<number, StyleDef> {
  const styles = new Map<number, StyleDef>();
  if (lcbStshf < 10 || fcStshf + 4 > tableStream.length) return styles;

  try {
    const view = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
    const end = Math.min(tableStream.length, fcStshf + lcbStshf);
    let pos = fcStshf;

    const cbStshi = view.getUint16(pos, true);
    pos += 2;
    if (cbStshi < 4 || pos + cbStshi > end) return styles;

    const cstd = Math.min(view.getUint16(pos, true), 512);
    const cbStdBase = view.getUint16(pos + 2, true);
    if (cbStdBase < 6 || cbStdBase > 64) return styles;
    pos += cbStshi;

    for (let istd = 0; istd < cstd && pos + 2 <= end; istd++) {
      const cbStd = view.getUint16(pos, true);
      pos += 2;
      if (cbStd === 0) continue;
      const stdStart = pos;
      const stdEnd = Math.min(end, stdStart + cbStd);
      pos = stdEnd;
      if (stdStart + cbStdBase + 2 > stdEnd) continue;

      const flags0 = view.getUint16(stdStart, true);
      const flags1 = view.getUint16(stdStart + 2, true);
      const flags2 = view.getUint16(stdStart + 4, true);
      const stk = flags1 & 0x000f;
      const baseIstd = (flags1 >>> 4) & 0x0fff;
      const cupx = flags2 & 0x000f;
      const sti = flags0 & 0x0fff;

      // Read UTF-16LE xstzName starting at cbStdBase
      let cursor = stdStart + cbStdBase;
      const cch = view.getUint16(cursor, true);
      cursor += 2;
      let name = '';
      if (cch > 0 && cch < 256 && cursor + cch * 2 <= stdEnd) {
        name = safeDecode(tableStream.subarray(cursor, cursor + cch * 2), 'utf-16le');
      }
      cursor += (cch + 1) * 2;
      if ((cursor - stdStart) % 2 !== 0) cursor++;

      let pap: ParaStyle = {};
      let chp: CharStyle = {};
      for (let u = 0; u < cupx && cursor + 2 <= stdEnd; u++) {
        const cbUpx = view.getUint16(cursor, true);
        cursor += 2;
        if (cursor + cbUpx > stdEnd) break;
        if (stk === 1 && u === 0 && cbUpx >= 2) {
          const upxIstd = view.getUint16(cursor, true);
          pap = parsePapxSprms(tableStream, cursor + 2, cbUpx - 2, upxIstd);
        } else if ((stk === 1 && u === 1) || (stk === 2 && u === 0)) {
          chp = parseChpxSprms(tableStream, cursor, cbUpx);
        }
        cursor += cbUpx;
        if (cbUpx % 2 !== 0) cursor++;
      }

      let headingLevel = headingLevelFromStyleName(name);
      if (headingLevel === 0 && sti >= 1 && sti <= 6) {
        headingLevel = sti;
      }

      styles.set(istd, {
        istd,
        name,
        headingLevel,
        baseIstd,
        stk,
        pap,
        chp,
      });
    }
  } catch {
    // Graceful degradation on malformed STSH
  }

  return styles;
}

// ============================================================================
// FKP Parsers (CHPX & PAPX)
// ============================================================================

function parseChpxFkps(
  wordDoc: Uint8Array,
  tableStream: Uint8Array,
  fcPlcf: number,
  lcbPlcf: number
): ChpxRun[] {
  const runs: ChpxRun[] = [];
  if (lcbPlcf < 12 || fcPlcf + 12 > tableStream.length) return runs;

  try {
    const tblView = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
    const docView = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
    const avail = Math.min(lcbPlcf, tableStream.length - fcPlcf);
    const rawPageCount = Math.floor((avail - 4) / 8);
    if (rawPageCount <= 0) return runs;
    const bteOffset = fcPlcf + (rawPageCount + 1) * 4;
    const pageCount = Math.min(rawPageCount, 8192);

    for (let p = 0; p < pageCount; p++) {
      if (bteOffset + (p + 1) * 4 > tableStream.length) break;
      const pn = tblView.getUint32(bteOffset + p * 4, true) & 0x3fffff;
      const pageOff = pn * 512;
      if (pageOff + 512 > wordDoc.length) continue;

      const crun = wordDoc[pageOff + 511];
      if (crun === 0 || crun > 101) continue;
      const rgbOff = pageOff + (crun + 1) * 4;
      if (rgbOff + crun > pageOff + 511) continue;

      for (let r = 0; r < crun; r++) {
        const fcStart = docView.getUint32(pageOff + r * 4, true);
        const fcEnd = docView.getUint32(pageOff + (r + 1) * 4, true);
        if (fcEnd <= fcStart) continue;
        const bOffset = wordDoc[rgbOff + r];
        if (bOffset === 0) continue;
        const chpxPos = pageOff + bOffset * 2;
        if (chpxPos >= pageOff + 511) continue;
        const cb = wordDoc[chpxPos];
        if (cb === 0 || chpxPos + 1 + cb > pageOff + 511) continue;
        const style = parseChpxSprms(wordDoc, chpxPos + 1, cb);
        runs.push({ fcStart, fcEnd, style });
      }
    }
    runs.sort((a, b) => a.fcStart - b.fcStart);
  } catch {
    // Degrade cleanly to unformatted text
  }

  return runs;
}

function parsePapxFkps(
  wordDoc: Uint8Array,
  tableStream: Uint8Array,
  fcPlcf: number,
  lcbPlcf: number
): PapxRun[] {
  const runs: PapxRun[] = [];
  if (lcbPlcf < 12 || fcPlcf + 12 > tableStream.length) return runs;

  try {
    const tblView = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
    const docView = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
    const avail = Math.min(lcbPlcf, tableStream.length - fcPlcf);
    const rawPageCount = Math.floor((avail - 4) / 8);
    if (rawPageCount <= 0) return runs;
    const bteOffset = fcPlcf + (rawPageCount + 1) * 4;
    const pageCount = Math.min(rawPageCount, 8192);

    for (let p = 0; p < pageCount; p++) {
      if (bteOffset + (p + 1) * 4 > tableStream.length) break;
      const pn = tblView.getUint32(bteOffset + p * 4, true) & 0x3fffff;
      const pageOff = pn * 512;
      if (pageOff + 512 > wordDoc.length) continue;

      const cpara = wordDoc[pageOff + 511];
      if (cpara === 0 || cpara > 29) continue;
      const rgbxOff = pageOff + (cpara + 1) * 4;
      if (rgbxOff + cpara * 13 > pageOff + 511) continue;

      for (let r = 0; r < cpara; r++) {
        const fcStart = docView.getUint32(pageOff + r * 4, true);
        const fcEnd = docView.getUint32(pageOff + (r + 1) * 4, true);
        if (fcEnd <= fcStart) continue;
        const bOffset = wordDoc[rgbxOff + r * 13];
        if (bOffset === 0) {
          runs.push({ fcStart, fcEnd, style: { istd: 0 } });
          continue;
        }
        const papxPos = pageOff + bOffset * 2;
        if (papxPos + 2 > pageOff + 511) continue;
        const cb = wordDoc[papxPos];
        let sprmStart: number;
        let sprmLen: number;
        let istd: number;

        if (cb === 0) {
          if (papxPos + 4 > pageOff + 511) continue;
          const totalBytes = wordDoc[papxPos + 1] * 2;
          istd = docView.getUint16(papxPos + 2, true);
          sprmStart = papxPos + 4;
          sprmLen = Math.max(0, totalBytes - 2);
        } else {
          if (papxPos + 3 > pageOff + 511) continue;
          const totalBytes = cb * 2 - 1;
          istd = docView.getUint16(papxPos + 1, true);
          sprmStart = papxPos + 3;
          sprmLen = Math.max(0, totalBytes - 2);
        }

        if (sprmStart + sprmLen > pageOff + 511) {
          sprmLen = Math.max(0, pageOff + 511 - sprmStart);
        }
        const style = parsePapxSprms(wordDoc, sprmStart, sprmLen, istd);
        runs.push({ fcStart, fcEnd, style });
      }
    }
    runs.sort((a, b) => a.fcStart - b.fcStart);
  } catch {
    // Degrade cleanly
  }

  return runs;
}

function findChpxAtFc(runs: ChpxRun[], fc: number): CharStyle | undefined {
  if (fc < 0 || runs.length === 0) return undefined;
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = runs[mid];
    if (fc < r.fcStart) hi = mid - 1;
    else if (fc >= r.fcEnd) lo = mid + 1;
    else return r.style;
  }
  return undefined;
}

function findPapxAtFc(runs: PapxRun[], fc: number): ParaStyle | undefined {
  if (fc < 0 || runs.length === 0) return undefined;
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = runs[mid];
    if (fc < r.fcStart) hi = mid - 1;
    else if (fc >= r.fcEnd) lo = mid + 1;
    else return r.style;
  }
  return undefined;
}

// ============================================================================
// Embedded Image Extractor (PICF + OfficeArt/Escher BLIP + Raw Signatures)
// ============================================================================

interface ImageScanBudget {
  totalBytes: number;
  count: number;
  seenHashes: Set<string>;
}

function imageFingerprint(bytes: Uint8Array): string {
  let h = 2166136261 >>> 0;
  const step = Math.max(1, Math.floor(bytes.length / 64));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${bytes.length}:${h}`;
}

function wrapDibAsBmp(dib: Uint8Array): Uint8Array | null {
  if (dib.length < 40 || dib.length > MAX_SINGLE_IMAGE_BYTES - 14) return null;
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = view.getUint32(0, true);
  if (headerSize < 40 || headerSize > dib.length) return null;
  const bpp = view.getUint16(14, true);
  const clrUsed = view.getUint32(32, true);
  let paletteBytes = 0;
  if (bpp <= 8) {
    paletteBytes = (clrUsed > 0 ? clrUsed : 1 << bpp) * 4;
  }
  const pixelOffset = 14 + headerSize + paletteBytes;
  if (pixelOffset > 14 + dib.length) return null;

  const out = new Uint8Array(14 + dib.length);
  const ov = new DataView(out.buffer);
  out[0] = 0x42; // 'B'
  out[1] = 0x4d; // 'M'
  ov.setUint32(2, out.length, true);
  ov.setUint32(10, pixelOffset, true);
  out.set(dib, 14);
  return out;
}

function measurePngLength(buf: Uint8Array, start: number, maxEnd: number): number {
  if (start + 24 > maxEnd) return 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = start + 8;
  let chunks = 0;
  while (pos + 12 <= maxEnd && chunks < 4096) {
    chunks++;
    const chunkLen = view.getUint32(pos, false);
    const totalChunk = 12 + chunkLen;
    if (chunkLen > MAX_SINGLE_IMAGE_BYTES || pos + totalChunk > maxEnd) return 0;
    const isIend =
      buf[pos + 4] === 0x49 &&
      buf[pos + 5] === 0x45 &&
      buf[pos + 6] === 0x4e &&
      buf[pos + 7] === 0x44;
    pos += totalChunk;
    if (isIend) return pos - start;
  }
  return 0;
}

function measureJpegLength(buf: Uint8Array, start: number, maxEnd: number): number {
  if (start + 16 > maxEnd) return 0;
  const limit = Math.min(maxEnd, start + MAX_SINGLE_IMAGE_BYTES);
  let pos = start + 2;
  let guard = 0;
  while (pos + 2 <= limit && guard < 1024) {
    guard++;
    if (buf[pos] !== 0xff) break;
    while (pos < limit && buf[pos] === 0xff) pos++;
    if (pos >= limit) break;
    const marker = buf[pos++];
    if (marker === 0xd9) return pos - start; // EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (pos + 2 > limit) break;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > limit) break;
    pos += segLen;
    if (marker === 0xda) {
      // SOS: scan entropy-coded stream to EOI (0xFF 0xD9)
      while (pos + 1 < limit) {
        if (buf[pos] === 0xff && buf[pos + 1] === 0xd9) {
          return pos + 2 - start;
        }
        pos++;
      }
      return 0;
    }
  }
  return 0;
}

function measureGifLength(buf: Uint8Array, start: number, maxEnd: number): number {
  const limit = Math.min(maxEnd, start + MAX_SINGLE_IMAGE_BYTES);
  if (start + 20 > limit) return 0;
  // Find GIF trailer 0x3B after header + screen descriptor
  for (let i = start + 14; i < limit; i++) {
    if (buf[i] === 0x3b) return i + 1 - start;
  }
  return 0;
}

function measureBmpLength(buf: Uint8Array, start: number, maxEnd: number): number {
  if (start + 54 > maxEnd) return 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const bfSize = view.getUint32(start + 2, true);
  const reserved = view.getUint32(start + 6, true);
  const bfOffBits = view.getUint32(start + 10, true);
  const dibHeaderSize = view.getUint32(start + 14, true);
  if (
    reserved !== 0 ||
    bfSize < 54 ||
    bfSize > MAX_SINGLE_IMAGE_BYTES ||
    bfOffBits < 54 ||
    bfOffBits >= bfSize ||
    (dibHeaderSize !== 40 && dibHeaderSize !== 108 && dibHeaderSize !== 124) ||
    start + bfSize > maxEnd
  ) {
    return 0;
  }
  return bfSize;
}

function extractFirstImageFromSlice(
  buf: Uint8Array,
  start: number,
  end: number,
  budget: ImageScanBudget
): string | null {
  const results = scanImagesInBuffer(buf, start, end, budget, 1);
  return results[0] ?? null;
}

function scanImagesInBuffer(
  buf: Uint8Array,
  start: number,
  end: number,
  budget: ImageScanBudget,
  maxImages = MAX_EMBEDDED_IMAGES
): string[] {
  const found: string[] = [];
  const safeEnd = Math.min(buf.length, end);
  if (start < 0 || safeEnd - start < 24) return found;

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const tryAccept = (imgBytes: Uint8Array, fallbackMime?: string): boolean => {
    if (budget.count >= MAX_EMBEDDED_IMAGES || found.length >= maxImages) return false;
    if (imgBytes.byteLength < 32 || imgBytes.byteLength > MAX_SINGLE_IMAGE_BYTES) return false;
    if (budget.totalBytes + imgBytes.byteLength > MAX_TOTAL_IMAGES_BYTES) return false;

    const fp = imageFingerprint(imgBytes);
    if (budget.seenHashes.has(fp)) return false;

    const dataUrl = imageBytesToDataUrl(imgBytes, fallbackMime);
    if (!dataUrl) return false;

    budget.seenHashes.add(fp);
    budget.totalBytes += imgBytes.byteLength;
    budget.count++;
    found.push(dataUrl);
    return true;
  };

  let i = start;
  while (i < safeEnd - 12 && found.length < maxImages && budget.count < MAX_EMBEDDED_IMAGES) {
    // 1) Check OfficeArt / Escher BLIP record header (recType 0xF01D..0xF01F, 0xF02A)
    if (i + 8 <= safeEnd && buf[i + 3] === 0xf0) {
      const recType = view.getUint16(i + 2, true);
      if (recType === 0xf01d || recType === 0xf01e || recType === 0xf01f || recType === 0xf02a) {
        const verInst = view.getUint16(i, true);
        const inst = verInst >>> 4;
        const recLen = view.getUint32(i + 4, true);
        if (recLen > 32 && recLen <= MAX_SINGLE_IMAGE_BYTES + 64 && i + 8 + recLen <= safeEnd) {
          const isDualUid =
            inst === 0x46b || inst === 0x6e1 || inst === 0x6e3 || inst === 0x7a9;
          const uidSkip = isDualUid ? 33 : 17;
          const payloadStart = i + 8 + uidSkip;
          const payloadEnd = i + 8 + recLen;
          if (payloadStart < payloadEnd) {
            const payload = buf.subarray(payloadStart, payloadEnd);
            if (recType === 0xf01f) {
              const bmp = wrapDibAsBmp(payload);
              if (bmp && tryAccept(bmp, 'image/bmp')) {
                i = payloadEnd;
                continue;
              }
            } else {
              const mime = detectImageMime(payload);
              if (mime && tryAccept(payload, mime)) {
                i = payloadEnd;
                continue;
              }
            }
          }
        }
      }
    }

    // 2) Check raw PNG signature
    if (
      buf[i] === 0x89 &&
      buf[i + 1] === 0x50 &&
      buf[i + 2] === 0x4e &&
      buf[i + 3] === 0x47 &&
      buf[i + 4] === 0x0d &&
      buf[i + 5] === 0x0a &&
      buf[i + 6] === 0x1a &&
      buf[i + 7] === 0x0a
    ) {
      const len = measurePngLength(buf, i, safeEnd);
      if (len >= 32) {
        tryAccept(buf.subarray(i, i + len), 'image/png');
        i += len;
        continue;
      }
    }

    // 3) Check raw JPEG signature (SOI + APP0/APP1/DQT/SOF)
    if (
      buf[i] === 0xff &&
      buf[i + 1] === 0xd8 &&
      buf[i + 2] === 0xff &&
      (buf[i + 3] === 0xe0 ||
        buf[i + 3] === 0xe1 ||
        buf[i + 3] === 0xdb ||
        buf[i + 3] === 0xfe ||
        buf[i + 3] === 0xc0)
    ) {
      const len = measureJpegLength(buf, i, safeEnd);
      if (len >= 32) {
        tryAccept(buf.subarray(i, i + len), 'image/jpeg');
        i += len;
        continue;
      }
    }

    // 4) Check raw GIF signature
    if (
      buf[i] === 0x47 &&
      buf[i + 1] === 0x49 &&
      buf[i + 2] === 0x46 &&
      buf[i + 3] === 0x38 &&
      (buf[i + 4] === 0x37 || buf[i + 4] === 0x39) &&
      buf[i + 5] === 0x61
    ) {
      const len = measureGifLength(buf, i, safeEnd);
      if (len >= 32) {
        tryAccept(buf.subarray(i, i + len), 'image/gif');
        i += len;
        continue;
      }
    }

    // 5) Check raw BMP signature
    if (buf[i] === 0x42 && buf[i + 1] === 0x4d) {
      const len = measureBmpLength(buf, i, safeEnd);
      if (len >= 54) {
        tryAccept(buf.subarray(i, i + len), 'image/bmp');
        i += len;
        continue;
      }
    }

    i++;
  }

  return found;
}

function extractInlinePictureAtLocation(
  dataStream: Uint8Array | null,
  picLocation: number,
  budget: ImageScanBudget
): string | null {
  if (!dataStream || picLocation < 0 || picLocation + 68 > dataStream.length) return null;
  const view = new DataView(dataStream.buffer, dataStream.byteOffset, dataStream.byteLength);
  const lcb = view.getUint32(picLocation, true);
  const cbHeader = view.getUint16(picLocation + 4, true);
  if (lcb < 68 || lcb > MAX_SINGLE_IMAGE_BYTES + 8192) return null;
  const sliceEnd = Math.min(dataStream.length, picLocation + lcb);
  const payloadStart = picLocation + Math.min(Math.max(cbHeader, 44), sliceEnd - picLocation);
  return extractFirstImageFromSlice(dataStream, payloadStart, sliceEnd, budget);
}

// ============================================================================
// Piece Table Extraction (Word 97-2003 & Word 6/95)
// ============================================================================

interface WordStoryData {
  mainChars: ExtractedChar[];
  footnoteChars: ExtractedChar[];
  headerChars: ExtractedChar[];
  textboxChars: ExtractedChar[];
  allChars: ExtractedChar[];
  chpxRuns: ChpxRun[];
  papxRuns: PapxRun[];
  styles: Map<number, StyleDef>;
  dataStream: Uint8Array | null;
  fallbackImages: string[];
  picLocationCache: Map<number, string>;
  budget: ImageScanBudget;
}

function decodeCompressedPieceWithFc(
  slice: Uint8Array,
  fcBase: number,
  lid: number
): ExtractedChar[] {
  const out: ExtractedChar[] = [];
  let hasHigh = false;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i] >= 0x80) {
      hasHigh = true;
      break;
    }
  }
  if (!hasHigh) {
    for (let i = 0; i < slice.length; i++) {
      out.push({ ch: String.fromCharCode(slice[i]), fc: fcBase + i });
    }
    return out;
  }

  const lidEnc = lidToEncoding(lid);
  const preferEastAsian =
    lidEnc === 'gb18030' || lidEnc === 'big5' || lidEnc === 'shift_jis' || lidEnc === 'euc-kr';

  // If the piece is strictly valid UTF-8 (with multi-byte sequences), preserve UTF-8 before trying GBK
  if (!preferEastAsian) {
    try {
      const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(slice);
      if (utf8.length > 0) {
        let byteIdx = 0;
        for (const ch of utf8) {
          const cp = ch.codePointAt(0) ?? 0;
          const bLen = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
          out.push({ ch, fc: fcBase + Math.min(byteIdx, slice.length - 1) });
          byteIdx += bLen;
        }
        return out;
      }
    } catch {
      // Not valid UTF-8; fall through to GBK / CP1252 detection
    }
  }

  const useGbk = looksLikeGbkBytes(slice, preferEastAsian);

  if (useGbk) {
    const targetEnc = lidEnc === 'big5' || lidEnc === 'shift_jis' || lidEnc === 'euc-kr' ? lidEnc : 'gb18030';
    // Decode byte-by-byte / pair-by-pair preserving exact FC mapping
    let i = 0;
    while (i < slice.length) {
      const b = slice[i];
      if (b < 0x80) {
        out.push({ ch: String.fromCharCode(b), fc: fcBase + i });
        i++;
      } else if (i + 1 < slice.length) {
        const pair = slice.subarray(i, i + 2);
        const decoded = safeDecode(pair, targetEnc);
        for (let k = 0; k < decoded.length; k++) {
          out.push({ ch: decoded[k], fc: fcBase + i });
        }
        i += 2;
      } else {
        const decoded = safeDecode(slice.subarray(i, i + 1), 'windows-1252');
        out.push({ ch: decoded[0] ?? '', fc: fcBase + i });
        i++;
      }
    }
    return out;
  }

  const decoded = safeDecode(slice, 'windows-1252');
  for (let i = 0; i < decoded.length; i++) {
    out.push({ ch: decoded[i], fc: fcBase + Math.min(i, slice.length - 1) });
  }
  return out;
}

function tryParsePlcPcdAtClx(
  tableStream: Uint8Array,
  fcClx: number,
  lcbClx: number
): { plcPcdStart: number; plcPcdLen: number } | null {
  if (lcbClx < 16 || fcClx >= tableStream.length) return null;
  const clxEnd = Math.min(fcClx + lcbClx, tableStream.length);
  const view = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
  let pos = fcClx;
  let guard = 0;

  while (pos < clxEnd && guard < 4096) {
    guard++;
    const clxt = tableStream[pos++];
    if (clxt === 0x01) {
      if (pos + 2 > clxEnd) return null;
      const cbGrpprl = view.getUint16(pos, true);
      pos += 2 + cbGrpprl;
    } else if (clxt === 0x02) {
      if (pos + 4 > clxEnd) return null;
      const plcPcdLen = view.getUint32(pos, true);
      pos += 4;
      if (plcPcdLen >= 16 && pos + 16 <= tableStream.length) {
        return { plcPcdStart: pos, plcPcdLen };
      }
      return null;
    } else {
      return null;
    }
  }
  return null;
}

/** Safe fallback probe in Table stream when FIB fcClx/lcbClx fails due to unusual nFib. */
function probePlcPcdInTableStream(
  tableStream: Uint8Array,
  wordDocLen: number
): { plcPcdStart: number; plcPcdLen: number } | null {
  const limit = Math.min(tableStream.length - 20, 512 * 1024);
  const view = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);

  for (let i = 0; i < limit; i++) {
    if (tableStream[i] !== 0x02) continue;
    const plcLen = view.getUint32(i + 1, true);
    if (plcLen < 16 || plcLen > tableStream.length - (i + 5)) continue;
    if ((plcLen - 4) % 12 !== 0) continue;
    const pieceCount = (plcLen - 4) / 12;
    if (pieceCount <= 0 || pieceCount > 10_000) continue;

    const plcStart = i + 5;
    const cp0 = view.getUint32(plcStart, true);
    if (cp0 !== 0) continue;

    // Verify strictly increasing CPs and valid first PCD fc inside wordDoc
    let valid = true;
    let prevCp = 0;
    const checkPieces = Math.min(pieceCount, 16);
    for (let p = 0; p < checkPieces; p++) {
      const nextCp = view.getUint32(plcStart + (p + 1) * 4, true);
      if (nextCp <= prevCp || nextCp > 20_000_000) {
        valid = false;
        break;
      }
      prevCp = nextCp;
    }
    if (!valid) continue;

    const pcdOffset = plcStart + (pieceCount + 1) * 4;
    const fc = view.getUint32(pcdOffset + 2, true);
    const isCompressed = (fc & 0x40000000) !== 0;
    const byteOffset = isCompressed ? (fc & 0x3fffffff) >>> 1 : fc & 0x3fffffff;
    if (byteOffset < 0x100 || byteOffset >= wordDocLen) continue;

    return { plcPcdStart: plcStart, plcPcdLen: plcLen };
  }
  return null;
}

function extractWord6Or95(
  wordDoc: Uint8Array,
  cfbf: CfbfContainer
): { story: WordStoryData | null; encrypted: boolean } {
  if (wordDoc.length < 0x40) return { story: null, encrypted: false };
  const view = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const flags = view.getUint16(0x0a, true);
  if ((flags & 0x0100) !== 0) return { story: null, encrypted: true };

  const lid = view.getUint16(0x06, true);
  const fComplex = (flags & 0x0004) !== 0;
  const fcMin = view.getUint32(0x18, true);
  const fcMac = view.getUint32(0x1c, true);
  const ccpText = view.getUint32(0x34, true);

  let chars: ExtractedChar[] = [];

  // Try Word 6/95 complex CLX inside WordDocument if fComplex
  if (fComplex && wordDoc.length >= 0x168) {
    const fcClx = view.getUint32(0x160, true);
    const lcbClx = view.getUint32(0x164, true);
    const plc = tryParsePlcPcdAtClx(wordDoc, fcClx, lcbClx);
    if (plc) {
      const avail = Math.min(plc.plcPcdLen, wordDoc.length - plc.plcPcdStart);
      const pieceCount = Math.floor((avail - 4) / 12);
      const pcdArrayOffset = plc.plcPcdStart + (pieceCount + 1) * 4;
      for (let i = 0; i < pieceCount && chars.length < MAX_WORD_TOTAL_CHARS; i++) {
        const cpStart = view.getUint32(plc.plcPcdStart + i * 4, true);
        const cpEnd = view.getUint32(plc.plcPcdStart + (i + 1) * 4, true);
        if (cpEnd <= cpStart) continue;
        const pcdOff = pcdArrayOffset + i * 8;
        if (pcdOff + 8 > wordDoc.length) break;
        const fc = view.getUint32(pcdOff + 2, true) & 0x3fffffff;
        const remaining = MAX_WORD_TOTAL_CHARS - chars.length;
        const len = Math.min(cpEnd - cpStart, wordDoc.length - fc, remaining);
        if (fc >= wordDoc.length || len <= 0) continue;
        chars.push(...decodeCompressedPieceWithFc(wordDoc.subarray(fc, fc + len), fc, lid));
      }
    }
  }

  // Non-complex direct fcMin..fcMac read (most common Word 6/95 layout)
  if (chars.length === 0 && fcMac > fcMin && fcMin >= 0x20 && fcMin < wordDoc.length) {
    const end = Math.min(fcMac, wordDoc.length);
    const sliceLen = ccpText > 0 ? Math.min(ccpText, end - fcMin) : end - fcMin;
    if (sliceLen > 0) {
      chars = decodeCompressedPieceWithFc(wordDoc.subarray(fcMin, fcMin + sliceLen), fcMin, lid);
    }
  }

  if (chars.length === 0) return { story: null, encrypted: false };

  const budget: ImageScanBudget = { totalBytes: 0, count: 0, seenHashes: new Set() };
  const dataStream = cfbf.readStream('Data');
  const fallbackImages = [
    ...(dataStream ? scanImagesInBuffer(dataStream, 0, dataStream.length, budget) : []),
    ...scanImagesInBuffer(wordDoc, 0, wordDoc.length, budget),
  ];

  return {
    encrypted: false,
    story: {
      mainChars: chars,
      footnoteChars: [],
      headerChars: [],
      textboxChars: [],
      allChars: chars,
      chpxRuns: [],
      papxRuns: [],
      styles: new Map(),
      dataStream,
      fallbackImages,
      picLocationCache: new Map(),
      budget,
    },
  };
}

function extractWord97Story(
  cfbf: CfbfContainer
): { story: WordStoryData | null; encrypted: boolean } {
  const wordDoc = cfbf.readStream('WordDocument');
  if (!wordDoc || wordDoc.length < 0x40) return { story: null, encrypted: false };

  const fibView = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const wIdent = fibView.getUint16(0x00, true);

  if (wIdent === 0xa5dc) {
    return extractWord6Or95(wordDoc, cfbf);
  }
  if (wIdent !== 0xa5ec || wordDoc.length < 0x1aa) {
    return { story: null, encrypted: false };
  }

  const lid = fibView.getUint16(0x06, true);
  const flags = fibView.getUint16(0x0a, true);
  const fEncrypted = (flags & 0x0100) !== 0;
  if (fEncrypted) return { story: null, encrypted: true };

  const fWhichTblStm = (flags & 0x0200) !== 0;

  // Read FIB counts & FibRgFcLcb offsets dynamically, with Word 97 fixed-offset fallback
  let ccpText = fibView.getUint32(0x004c, true);
  let ccpFtn = fibView.getUint32(0x0050, true);
  let ccpHdd = fibView.getUint32(0x0054, true);
  let ccpMcr = fibView.getUint32(0x0058, true);
  let ccpAtn = fibView.getUint32(0x005c, true);
  let ccpEdn = fibView.getUint32(0x0060, true);
  let ccpTxbx = fibView.getUint32(0x0064, true);
  let ccpHdrTxbx = fibView.getUint32(0x0068, true);

  let fcStshf = fibView.getUint32(0x00a2, true);
  let lcbStshf = fibView.getUint32(0x00a6, true);
  let fcPlcfbteChpx = fibView.getUint32(0x00fa, true);
  let lcbPlcfbteChpx = fibView.getUint32(0x00fe, true);
  let fcPlcfbtePapx = fibView.getUint32(0x0102, true);
  let lcbPlcfbtePapx = fibView.getUint32(0x0106, true);
  let fcClx = fibView.getUint32(0x01a2, true);
  let lcbClx = fibView.getUint32(0x01a6, true);

  const csw = fibView.getUint16(0x20, true);
  const cslwOffset = 0x22 + csw * 2;
  if (csw >= 14 && cslwOffset + 2 <= wordDoc.length) {
    const cslw = fibView.getUint16(cslwOffset, true);
    const fibRgLwOffset = cslwOffset + 2;
    if (cslw >= 11 && fibRgLwOffset + 44 <= wordDoc.length) {
      ccpText = fibView.getUint32(fibRgLwOffset + 12, true);
      ccpFtn = fibView.getUint32(fibRgLwOffset + 16, true);
      ccpHdd = fibView.getUint32(fibRgLwOffset + 20, true);
      ccpMcr = fibView.getUint32(fibRgLwOffset + 24, true);
      ccpAtn = fibView.getUint32(fibRgLwOffset + 28, true);
      ccpEdn = fibView.getUint32(fibRgLwOffset + 32, true);
      ccpTxbx = fibView.getUint32(fibRgLwOffset + 36, true);
      ccpHdrTxbx = fibView.getUint32(fibRgLwOffset + 40, true);
    }
    const cbRgFcLcbOffset = fibRgLwOffset + cslw * 4;
    if (cbRgFcLcbOffset + 2 <= wordDoc.length) {
      const cbRgFcLcb = fibView.getUint16(cbRgFcLcbOffset, true);
      const fibRgFcLcbOffset = cbRgFcLcbOffset + 2;
      const readPair = (idx: number): [number, number] | null => {
        const off = fibRgFcLcbOffset + idx * 8;
        if (cbRgFcLcb > idx && off + 8 <= wordDoc.length) {
          return [fibView.getUint32(off, true), fibView.getUint32(off + 4, true)];
        }
        return null;
      };
      const stsh = readPair(1);
      if (stsh) [fcStshf, lcbStshf] = stsh;
      const chpx = readPair(12);
      if (chpx) [fcPlcfbteChpx, lcbPlcfbteChpx] = chpx;
      const papx = readPair(13);
      if (papx) [fcPlcfbtePapx, lcbPlcfbtePapx] = papx;
      const clx = readPair(33);
      if (clx && clx[1] > 0) [fcClx, lcbClx] = clx;
    }
  }

  const primaryTableName = fWhichTblStm ? '1Table' : '0Table';
  const fallbackTableName = fWhichTblStm ? '0Table' : '1Table';
  const primaryTable = cfbf.readStream(primaryTableName);
  const fallbackTable = cfbf.readStream(fallbackTableName);

  let activeTable: Uint8Array | null = null;
  let plc: { plcPcdStart: number; plcPcdLen: number } | null = null;

  for (const candidate of [primaryTable, fallbackTable]) {
    if (!candidate || candidate.length < 16) continue;
    plc = tryParsePlcPcdAtClx(candidate, fcClx, lcbClx);
    if (!plc) {
      // Try fixed Word97 offset 0x01a2 if dynamic differed
      const fixedFc = fibView.getUint32(0x01a2, true);
      const fixedLcb = fibView.getUint32(0x01a6, true);
      if (fixedFc !== fcClx || fixedLcb !== lcbClx) {
        plc = tryParsePlcPcdAtClx(candidate, fixedFc, fixedLcb);
      }
    }
    if (!plc) {
      plc = probePlcPcdInTableStream(candidate, wordDoc.length);
    }
    if (plc) {
      activeTable = candidate;
      break;
    }
  }

  if (!activeTable || !plc) {
    return { story: null, encrypted: false };
  }

  const clxView = new DataView(activeTable.buffer, activeTable.byteOffset, activeTable.byteLength);
  const availPlcLen = Math.min(plc.plcPcdLen, activeTable.length - plc.plcPcdStart);
  const pieceCount = Math.floor((availPlcLen - 4) / 12);
  if (pieceCount <= 0) return { story: null, encrypted: false };

  const pcdArrayOffset = plc.plcPcdStart + (pieceCount + 1) * 4;

  // Story CP boundaries
  const mainEnd = ccpText;
  const ftnStart = mainEnd;
  const ftnEnd = ftnStart + ccpFtn;
  const hddStart = ftnEnd;
  const hddEnd = hddStart + ccpHdd;
  const mcrEnd = hddEnd + ccpMcr;
  const atnEnd = mcrEnd + ccpAtn;
  const ednStart = atnEnd;
  const ednEnd = ednStart + ccpEdn;
  const txbxStart = ednEnd;
  const txbxEnd = txbxStart + ccpTxbx + ccpHdrTxbx;

  const mainChars: ExtractedChar[] = [];
  const footnoteChars: ExtractedChar[] = [];
  const headerChars: ExtractedChar[] = [];
  const textboxChars: ExtractedChar[] = [];
  const allChars: ExtractedChar[] = [];

  for (let i = 0; i < pieceCount && allChars.length < MAX_WORD_TOTAL_CHARS; i++) {
    const cpStart = clxView.getUint32(plc.plcPcdStart + i * 4, true);
    const cpEnd = clxView.getUint32(plc.plcPcdStart + (i + 1) * 4, true);
    if (cpEnd <= cpStart) continue;
    const remainingBudget = MAX_WORD_TOTAL_CHARS - allChars.length;
    const charCount = Math.min(cpEnd - cpStart, remainingBudget);
    if (charCount <= 0) break;

    const pcdOffset = pcdArrayOffset + i * 8;
    if (pcdOffset + 8 > activeTable.length) break;

    const fc = clxView.getUint32(pcdOffset + 2, true);
    const isCompressed = (fc & 0x40000000) !== 0;

    let pieceChars: ExtractedChar[] = [];
    if (isCompressed) {
      const byteOffset = (fc & 0x3fffffff) >>> 1;
      if (byteOffset >= wordDoc.length) continue;
      const byteLen = Math.min(charCount, wordDoc.length - byteOffset);
      if (byteLen <= 0) continue;
      pieceChars = decodeCompressedPieceWithFc(
        wordDoc.subarray(byteOffset, byteOffset + byteLen),
        byteOffset,
        lid
      );
    } else {
      const byteOffset = fc & 0x3fffffff;
      if (byteOffset >= wordDoc.length) continue;
      const byteLen = Math.min(charCount * 2, wordDoc.length - byteOffset) & ~1;
      if (byteLen <= 0) continue;
      const decoded = safeDecode(wordDoc.subarray(byteOffset, byteOffset + byteLen), 'utf-16le');
      pieceChars = new Array(decoded.length);
      for (let k = 0; k < decoded.length; k++) {
        pieceChars[k] = { ch: decoded[k], fc: byteOffset + k * 2 };
      }
    }

    if (pieceChars.length === 0) continue;

    // Distribute characters into story buckets using exact CP offsets
    const baseByteOffset = isCompressed ? (fc & 0x3fffffff) >>> 1 : fc & 0x3fffffff;
    for (let k = 0; k < pieceChars.length; k++) {
      const item = pieceChars[k];
      allChars.push(item);

      if (ccpText === 0) {
        mainChars.push(item);
        continue;
      }

      const relCp = isCompressed
        ? item.fc - baseByteOffset
        : (item.fc - baseByteOffset) >>> 1;
      const exactCp = cpStart + Math.max(0, relCp);
      if (exactCp < mainEnd) {
        mainChars.push(item);
      } else if (exactCp >= ftnStart && exactCp < ftnEnd) {
        footnoteChars.push(item);
      } else if (exactCp >= hddStart && exactCp < hddEnd) {
        headerChars.push(item);
      } else if (exactCp >= ednStart && exactCp < ednEnd) {
        footnoteChars.push(item);
      } else if (exactCp >= txbxStart && exactCp < txbxEnd) {
        textboxChars.push(item);
      }
    }
  }

  if (allChars.length === 0) {
    return { story: null, encrypted: false };
  }

  // Parse STSH, CHPX FKP, PAPX FKP (completely fault-tolerant)
  const styles = parseStsh(activeTable, fcStshf, lcbStshf);
  const chpxRuns = parseChpxFkps(wordDoc, activeTable, fcPlcfbteChpx, lcbPlcfbteChpx);
  const papxRuns = parsePapxFkps(wordDoc, activeTable, fcPlcfbtePapx, lcbPlcfbtePapx);

  // Extract inline PICF pictures referenced by CHPX, then scan remaining images from Data / Pictures / WordDocument
  const budget: ImageScanBudget = { totalBytes: 0, count: 0, seenHashes: new Set() };
  const dataStream = cfbf.readStream('Data');
  const picturesStream = cfbf.readStream('Pictures');
  const picLocationCache = new Map<number, string>();

  if (dataStream) {
    for (const run of chpxRuns) {
      if (run.style.picLocation !== undefined && !picLocationCache.has(run.style.picLocation)) {
        const url = extractInlinePictureAtLocation(dataStream, run.style.picLocation, budget);
        if (url) {
          picLocationCache.set(run.style.picLocation, url);
        }
      }
    }
  }

  const fallbackImages: string[] = [];
  if (picturesStream) {
    fallbackImages.push(...scanImagesInBuffer(picturesStream, 0, picturesStream.length, budget));
  }
  if (dataStream) {
    fallbackImages.push(...scanImagesInBuffer(dataStream, 0, dataStream.length, budget));
  }
  fallbackImages.push(...scanImagesInBuffer(wordDoc, 0, wordDoc.length, budget));

  return {
    encrypted: false,
    story: {
      mainChars,
      footnoteChars,
      headerChars,
      textboxChars,
      allChars,
      chpxRuns,
      papxRuns,
      styles,
      dataStream,
      fallbackImages,
      picLocationCache,
      budget,
    },
  };
}

// ============================================================================
// Formatted Stream -> Semantic HTML Renderer (Fields, Tables, Headings, Images)
// ============================================================================

interface StyledChar {
  ch: string;
  fc: number;
  style: CharStyle;
  href?: string;
  imageUrl?: string;
}

interface LogicalSegment {
  chars: StyledChar[];
  term: '\r' | '\x07' | '\x0c' | 'eof';
  termFc: number;
  pap: ParaStyle;
  headingLevel: number;
}

function mergeCharStyle(base: CharStyle | undefined, over: CharStyle | undefined): CharStyle {
  if (!base && !over) return {};
  if (!base) return { ...over };
  if (!over) return { ...base };
  return {
    bold: over.bold !== undefined ? over.bold : base.bold,
    italic: over.italic !== undefined ? over.italic : base.italic,
    underline: over.underline !== undefined ? over.underline : base.underline,
    strike: over.strike !== undefined ? over.strike : base.strike,
    fontSizePt: over.fontSizePt !== undefined ? over.fontSizePt : base.fontSizePt,
    color: over.color !== undefined ? over.color : base.color,
    vertAlign: over.vertAlign !== undefined ? over.vertAlign : base.vertAlign,
    fSpec: over.fSpec !== undefined ? over.fSpec : base.fSpec,
    picLocation: over.picLocation !== undefined ? over.picLocation : base.picLocation,
    charIstd: over.charIstd !== undefined ? over.charIstd : base.charIstd,
  };
}

function resolveStyleDefChp(styles: Map<number, StyleDef>, istd: number | undefined): CharStyle {
  if (istd === undefined || !styles.has(istd)) return {};
  const chain: StyleDef[] = [];
  const visited = new Set<number>();
  let cur: number | undefined = istd;
  while (cur !== undefined && !visited.has(cur) && chain.length < 16) {
    visited.add(cur);
    const def = styles.get(cur);
    if (!def) break;
    chain.push(def);
    cur = def.baseIstd !== 0x0fff ? def.baseIstd : undefined;
  }
  let merged: CharStyle = {};
  for (let i = chain.length - 1; i >= 0; i--) {
    merged = mergeCharStyle(merged, chain[i].chp);
  }
  return merged;
}

function resolveHeadingLevel(pap: ParaStyle, styles: Map<number, StyleDef>): number {
  if (pap.outlineLevel !== undefined && pap.outlineLevel >= 0 && pap.outlineLevel <= 5) {
    return pap.outlineLevel + 1;
  }
  if (pap.istd !== undefined) {
    const def = styles.get(pap.istd);
    if (def) {
      if (def.pap.outlineLevel !== undefined && def.pap.outlineLevel >= 0 && def.pap.outlineLevel <= 5) {
        return def.pap.outlineLevel + 1;
      }
      if (def.headingLevel >= 1 && def.headingLevel <= 6) return def.headingLevel;
    }
    // Built-in Word standard istd 1..6 are always Heading 1..6
    if (pap.istd >= 1 && pap.istd <= 6) return pap.istd;
  }
  return 0;
}

function mergeBorders(base?: ParaBorders, over?: ParaBorders): ParaBorders | undefined {
  if (!base && !over) return undefined;
  return {
    top: over && over.top !== undefined ? over.top : base?.top,
    bottom: over && over.bottom !== undefined ? over.bottom : base?.bottom,
    left: over && over.left !== undefined ? over.left : base?.left,
    right: over && over.right !== undefined ? over.right : base?.right,
  };
}

function resolveStyleDefPap(styles: Map<number, StyleDef>, istd: number | undefined): ParaStyle {
  if (istd === undefined || !styles.has(istd)) return {};
  const chain: StyleDef[] = [];
  const visited = new Set<number>();
  let cur: number | undefined = istd;
  while (cur !== undefined && !visited.has(cur) && chain.length < 16) {
    visited.add(cur);
    const def = styles.get(cur);
    if (!def) break;
    chain.push(def);
    cur = def.baseIstd !== 0x0fff ? def.baseIstd : undefined;
  }
  const merged: ParaStyle = {};
  for (let i = chain.length - 1; i >= 0; i--) {
    const p = chain[i].pap;
    if (p.align !== undefined) merged.align = p.align;
    if (p.ilfo !== undefined) merged.ilfo = p.ilfo;
    if (p.ilvl !== undefined) merged.ilvl = p.ilvl;
    if (p.indentLeftTwips !== undefined) merged.indentLeftTwips = p.indentLeftTwips;
    if (p.indentRightTwips !== undefined) merged.indentRightTwips = p.indentRightTwips;
    if (p.indentFirstLineTwips !== undefined) merged.indentFirstLineTwips = p.indentFirstLineTwips;
    if (p.spaceBeforeTwips !== undefined) merged.spaceBeforeTwips = p.spaceBeforeTwips;
    if (p.spaceAfterTwips !== undefined) merged.spaceAfterTwips = p.spaceAfterTwips;
    if (p.lineHeight !== undefined) merged.lineHeight = p.lineHeight;
    if (p.pageBreakBefore !== undefined) merged.pageBreakBefore = p.pageBreakBefore;
    if (p.shadingColor !== undefined) merged.shadingColor = p.shadingColor;
    if (p.borders !== undefined) merged.borders = mergeBorders(merged.borders, p.borders);
  }
  return merged;
}

function extractHyperlinkFromFieldCode(code: string): string | null {
  const trimmed = code.trim();
  if (!/^HYPERLINK\b/i.test(trimmed)) return null;
  const rest = trimmed.replace(/^HYPERLINK\s+/i, '').trim();
  // Tokenize skipping Word switches (\o "tip", \t "_blank", \l "anchor", \n, \m, \h)
  const tokenRe = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  let skipNextArg = false;
  while ((m = tokenRe.exec(rest)) !== null) {
    const tok = (m[1] ?? m[2] ?? '').trim();
    if (!tok) continue;
    if (skipNextArg) {
      skipNextArg = false;
      continue;
    }
    if (m[2] && /^\\[a-zA-Z]$/.test(tok)) {
      const sw = tok[1].toLowerCase();
      if (sw === 'l' || sw === 'o' || sw === 't') skipNextArg = true;
      continue;
    }
    const safe = sanitizeHref(tok);
    if (safe) return safe;
  }
  return null;
}

interface FieldFrame {
  mode: 'code' | 'result';
  code: string;
  resultChars: StyledChar[];
}

function resolveFieldsAndStyleChars(
  rawChars: ExtractedChar[],
  story: WordStoryData,
  unclaimedImages: string[]
): StyledChar[] {
  const out: StyledChar[] = [];
  const stack: FieldFrame[] = [];

  const emitStyled = (item: StyledChar) => {
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.mode === 'code') {
        top.code += item.ch;
      } else {
        top.resultChars.push(item);
      }
    } else {
      out.push(item);
    }
  };

  for (let i = 0; i < rawChars.length; i++) {
    const { ch, fc } = rawChars[i];
    const code = ch.charCodeAt(0);

    if (code === 0x13) {
      stack.push({ mode: 'code', code: '', resultChars: [] });
      continue;
    }
    if (code === 0x14) {
      if (stack.length > 0) {
        stack[stack.length - 1].mode = 'result';
      }
      continue;
    }
    if (code === 0x15) {
      if (stack.length > 0) {
        const frame = stack.pop()!;
        const href = extractHyperlinkFromFieldCode(frame.code);
        let itemsToEmit = frame.resultChars;
        if (href && itemsToEmit.length === 0) {
          itemsToEmit = Array.from(href).map((c) => ({ ch: c, fc: -1, style: {}, href }));
        } else if (href) {
          itemsToEmit = itemsToEmit.map((c) => ({ ...c, href: c.href ?? href }));
        }
        for (const item of itemsToEmit) {
          emitStyled(item);
        }
      }
      continue;
    }

    // Look up direct CHPX style
    const directChp = findChpxAtFc(story.chpxRuns, fc);
    const charStyleChp =
      directChp?.charIstd !== undefined
        ? resolveStyleDefChp(story.styles, directChp.charIstd)
        : undefined;
    const style = mergeCharStyle(charStyleChp, directChp);

    // Handle inline/floating picture placeholders (\x01 and \x08)
    if (code === 0x01 || code === 0x08) {
      let imageUrl: string | undefined;
      if (style.picLocation !== undefined) {
        imageUrl = story.picLocationCache.get(style.picLocation);
      }
      if (!imageUrl && unclaimedImages.length > 0) {
        imageUrl = unclaimedImages.shift();
      }
      if (imageUrl) {
        emitStyled({ ch: '', fc, style, imageUrl });
      }
      // Drop unresolved orphan \x01 / \x08 control characters cleanly
      continue;
    }

    // Drop auto footnote/comment/unknown control characters (keeping \r, \n, \t, \x07, \x0b, \x0c, \x1e, \x1f)
    if (
      code === 0x00 ||
      code === 0x02 ||
      code === 0x03 ||
      code === 0x04 ||
      code === 0x05 ||
      code === 0x06 ||
      (code >= 0x0e && code <= 0x12) ||
      (code >= 0x16 && code <= 0x1d) ||
      code === 0x7f
    ) {
      continue;
    }

    emitStyled({ ch, fc, style });
  }

  // Flush any unclosed field result gracefully
  while (stack.length > 0) {
    const frame = stack.pop()!;
    for (const item of frame.resultChars) {
      out.push(item);
    }
  }

  return out;
}

function charStyleKey(s: CharStyle, href?: string, inHeading?: boolean): string {
  const sizeKey =
    !inHeading && s.fontSizePt !== undefined && (s.fontSizePt <= 9.5 || s.fontSizePt >= 13.5)
      ? Math.round(s.fontSizePt * 2)
      : 0;
  const colorKey =
    s.color && s.color !== '#000000' && s.color !== '#000' ? sanitizeCssColor(s.color) ?? '' : '';
  return `${s.bold ? 1 : 0}${s.italic ? 1 : 0}${s.underline ? 1 : 0}${s.strike ? 1 : 0}|${s.vertAlign ?? ''}|${sizeKey}|${colorKey}|${href ?? ''}`;
}

function renderStyledChars(
  chars: StyledChar[],
  paraChp: CharStyle,
  inHeading: boolean
): { html: string; plain: string; dominantSizePt: number; allBold: boolean } {
  const htmlParts: string[] = [];
  let plain = '';

  let bufText = '';
  let bufKey = '';
  let bufStyle: CharStyle = {};
  let bufHref: string | undefined;

  let nonSpaceChars = 0;
  let boldChars = 0;
  let maxSizePt = 0;

  const flushRun = () => {
    if (!bufText) return;
    const escaped = bufText
      .split('\u000b')
      .map((seg) => escapeHtml(seg))
      .join('<br />');
    let chunk = escaped;

    const cssRules: string[] = [];
    if (
      !inHeading &&
      bufStyle.fontSizePt !== undefined &&
      (bufStyle.fontSizePt <= 9.5 || bufStyle.fontSizePt >= 13.5)
    ) {
      const clampedPt = Math.max(9, Math.min(36, Math.round(bufStyle.fontSizePt * 10) / 10));
      cssRules.push(`--hv-fs-pt:${clampedPt}`);
    }
    if (bufStyle.color && bufStyle.color !== '#000000' && bufStyle.color !== '#000') {
      const safeColor = sanitizeCssColor(bufStyle.color);
      if (safeColor) cssRules.push(`color:${safeColor}`);
    }

    if (bufStyle.vertAlign === 'sup') chunk = `<sup>${chunk}</sup>`;
    else if (bufStyle.vertAlign === 'sub') chunk = `<sub>${chunk}</sub>`;
    if (bufStyle.strike) chunk = `<s>${chunk}</s>`;
    if (bufStyle.underline && !bufHref) chunk = `<u>${chunk}</u>`;
    if (bufStyle.italic) chunk = `<em>${chunk}</em>`;
    if (bufStyle.bold && !inHeading) chunk = `<strong>${chunk}</strong>`;
    if (cssRules.length > 0) {
      chunk = `<span style="${cssRules.join(';')}">${chunk}</span>`;
    }
    if (bufHref) {
      const safeHref = sanitizeHref(bufHref);
      if (safeHref) {
        chunk = `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${chunk}</a>`;
      }
    }

    htmlParts.push(chunk);
    bufText = '';
    bufKey = '';
  };

  for (const item of chars) {
    if (item.imageUrl) {
      flushRun();
      htmlParts.push(`<img src="${escapeHtml(item.imageUrl)}" alt="文档图片" />`);
      continue;
    }

    let ch = item.ch;
    if (ch === '\u001e') ch = '-';
    else if (ch === '\u001f') continue;
    else if (ch === '\t') ch = '    ';

    const merged = mergeCharStyle(paraChp, item.style);
    if (ch.trim()) {
      nonSpaceChars++;
      if (merged.bold) boldChars++;
      if (merged.fontSizePt && merged.fontSizePt > maxSizePt) {
        maxSizePt = merged.fontSizePt;
      }
    }

    plain += ch === '\u000b' ? '\n' : ch;

    const key = charStyleKey(merged, item.href, inHeading);
    if (bufText && key !== bufKey) {
      flushRun();
    }
    bufKey = key;
    bufStyle = merged;
    bufHref = item.href;
    bufText += ch;
  }

  flushRun();

  const html = htmlParts.join('').trim();
  const cleanPlain = plain.replace(/[ \t]+/g, ' ').trim();
  const allBold = nonSpaceChars > 0 && boldChars / nonSpaceChars >= 0.85;

  return { html, plain: cleanPlain, dominantSizePt: maxSizePt, allBold };
}

function inferHeadingLevelHeuristic(
  plain: string,
  allBold: boolean,
  dominantSizePt: number,
  explicitHeading: number
): number {
  if (explicitHeading >= 1 && explicitHeading <= 6) return explicitHeading;
  if (!allBold || !plain || plain.length > 80 || plain.includes('\n')) return 0;
  if (/[。.;；!?！？,，]$/.test(plain)) return 0;
  if (dominantSizePt >= 18) return 1;
  if (dominantSizePt >= 15) return 2;
  if (dominantSizePt >= 13) return 3;
  return 0;
}

function splitIntoSegments(chars: StyledChar[], story: WordStoryData): LogicalSegment[] {
  const segments: LogicalSegment[] = [];
  let cur: StyledChar[] = [];

  const pushSeg = (term: LogicalSegment['term'], termFc: number) => {
    const lookupFc =
      termFc >= 0 ? termFc : cur.length > 0 ? cur[cur.length - 1].fc : -1;
    const pap = findPapxAtFc(story.papxRuns, lookupFc) ?? {};
    const headingLevel = resolveHeadingLevel(pap, story.styles);
    segments.push({ chars: cur, term, termFc, pap, headingLevel });
    cur = [];
  };

  for (let i = 0; i < chars.length; i++) {
    const item = chars[i];
    if (item.imageUrl) {
      cur.push(item);
      continue;
    }
    const ch = item.ch;
    if (ch === '\r') {
      if (i + 1 < chars.length && !chars[i + 1].imageUrl && chars[i + 1].ch === '\n') {
        i++;
      }
      pushSeg('\r', item.fc);
    } else if (ch === '\n') {
      pushSeg('\r', item.fc);
    } else if (ch === '\u0007') {
      pushSeg('\x07', item.fc);
    } else if (ch === '\u000c') {
      pushSeg('\x0c', item.fc);
    } else {
      cur.push(item);
    }
  }

  if (cur.length > 0) {
    pushSeg('eof', -1);
  }

  return segments;
}

/**
 * Infers column count C for a contiguous sequence of \x07-terminated cells when PAPX TTP flags are absent.
 * Every rectangular R x C Word table has exactly R*(C+1) \x07 marks, with every (C+1)-th mark empty (the row TTP).
 */
function inferTableColsWithoutPapx(cellTokens: Array<{ isEmpty: boolean }>): number {
  const total = cellTokens.length;
  if (total < 2) return 1;

  // Compute maximum contiguous non-empty run (a lower bound on column count)
  let maxNonEmptyRun = 0;
  let run = 0;
  for (const tok of cellTokens) {
    if (!tok.isEmpty) {
      run++;
      if (run > maxNonEmptyRun) maxNonEmptyRun = run;
    } else {
      run = 0;
    }
  }

  const minCols = Math.max(1, maxNonEmptyRun);
  const maxCols = Math.min(total - 1, 64);

  // Check exact rectangular stride: total % (C + 1) === 0 and every row-end token is empty
  for (let cols = minCols; cols <= maxCols; cols++) {
    const stride = cols + 1;
    if (total % stride !== 0) continue;
    let allRowEndsEmpty = true;
    for (let idx = cols; idx < total; idx += stride) {
      if (!cellTokens[idx].isEmpty) {
        allRowEndsEmpty = false;
        break;
      }
    }
    if (allRowEndsEmpty) return cols;
  }

  return minCols;
}

function renderStorySegmentsToHtml(
  chars: ExtractedChar[],
  story: WordStoryData,
  unclaimedImages: string[],
  filterNoise = false
): { bodyHtml: string; plainText: string; firstHeading?: string } {
  const styledChars = resolveFieldsAndStyleChars(chars, story, unclaimedImages);
  const segments = splitIntoSegments(styledChars, story);

  const hasAuthoritativeTablePapx = segments.some(
    (s) => s.pap.ttp === true || (s.pap.itap ?? 0) >= 2
  );

  const htmlBlocks: string[] = [];
  const plainLines: string[] = [];
  let firstHeading: string | undefined;

  const pushPageBreak = () => {
    if (htmlBlocks.length > 0 && htmlBlocks[htmlBlocks.length - 1] !== PAGE_BREAK_HTML) {
      htmlBlocks.push(PAGE_BREAK_HTML);
    }
  };

  const renderSegContent = (seg: LogicalSegment, inTable: boolean) => {
    const paraChp = resolveStyleDefChp(story.styles, seg.pap.istd);
    const initialHeading = inTable ? 0 : seg.headingLevel;

    // Detect TOC / right-aligned tab lines (text\tpageNum) outside tables
    if (!inTable) {
      let lastTabIdx = -1;
      for (let i = seg.chars.length - 1; i >= 0; i--) {
        if (!seg.chars[i].imageUrl && seg.chars[i].ch === '\t') {
          lastTabIdx = i;
          break;
        }
      }
      if (lastTabIdx > 0 && lastTabIdx < seg.chars.length - 1) {
        const leftPart = renderStyledChars(seg.chars.slice(0, lastTabIdx), paraChp, initialHeading > 0);
        const rightPart = renderStyledChars(seg.chars.slice(lastTabIdx + 1), paraChp, initialHeading > 0);
        if (leftPart.plain && rightPart.plain && TOC_RIGHT_TEXT_RE.test(rightPart.plain)) {
          const tabRowHtml =
            `<span class="hv-tab-row">` +
            `<span class="hv-tab-left">${leftPart.html}</span>` +
            `<span class="hv-tab-leader hv-leader-dot"></span>` +
            `<span class="hv-tab-right">${rightPart.html}</span>` +
            `</span>`;
          return {
            html: tabRowHtml,
            plain: `${leftPart.plain} ${rightPart.plain}`.trim(),
            dominantSizePt: Math.max(leftPart.dominantSizePt, rightPart.dominantSizePt),
            allBold: leftPart.allBold && rightPart.allBold,
            headingLevel: initialHeading,
          };
        }
      }
    }

    const rendered = renderStyledChars(seg.chars, paraChp, initialHeading > 0);
    const finalHeading = inTable
      ? 0
      : inferHeadingLevelHeuristic(
          rendered.plain,
          rendered.allBold,
          rendered.dominantSizePt,
          initialHeading
        );
    // Re-render without <strong>/--hv-fs-pt if promoted by heuristic to heading
    if (finalHeading > 0 && initialHeading === 0) {
      const reRendered = renderStyledChars(seg.chars, paraChp, true);
      return { ...reRendered, headingLevel: finalHeading };
    }
    return { ...rendered, headingLevel: finalHeading };
  };

  const emitBlockParagraph = (seg: LogicalSegment) => {
    const inheritedPap = resolveStyleDefPap(story.styles, seg.pap.istd);
    const pageBreakBefore = seg.pap.pageBreakBefore ?? inheritedPap.pageBreakBefore ?? false;

    const { html, plain, headingLevel } = renderSegContent(seg, false);
    if (filterNoise && plain && isNoiseStoryLine(plain)) return;
    if (!html && !plain) {
      if (pageBreakBefore) pushPageBreak();
      return;
    }

    if (pageBreakBefore) {
      pushPageBreak();
    }

    const align = seg.pap.align ?? inheritedPap.align;
    const ilfo = seg.pap.ilfo ?? inheritedPap.ilfo;
    const ilvl = seg.pap.ilvl ?? inheritedPap.ilvl;
    const indentLeftTwips = seg.pap.indentLeftTwips ?? inheritedPap.indentLeftTwips;
    const indentRightTwips = seg.pap.indentRightTwips ?? inheritedPap.indentRightTwips;
    const indentFirstLineTwips = seg.pap.indentFirstLineTwips ?? inheritedPap.indentFirstLineTwips;
    const spaceBeforeTwips = seg.pap.spaceBeforeTwips ?? inheritedPap.spaceBeforeTwips;
    const spaceAfterTwips = seg.pap.spaceAfterTwips ?? inheritedPap.spaceAfterTwips;
    const lineHeight = seg.pap.lineHeight ?? inheritedPap.lineHeight;
    const rawShading =
      seg.pap.shadingColor !== undefined ? seg.pap.shadingColor : inheritedPap.shadingColor;
    const safeShading =
      rawShading && !isWhiteOrTransparentHex(rawShading) ? sanitizeCssColor(rawShading) : null;
    const borders = mergeBorders(inheritedPap.borders, seg.pap.borders);

    const stylesList: string[] = [];
    const classes: string[] = [];

    if (align && align !== 'left') {
      stylesList.push(`text-align:${align}`);
    }

    const listIndentPx = ilfo && ilfo > 0 ? Math.min(ilvl ?? 0, 5) * 20 : 0;
    const indLPx =
      indentLeftTwips !== undefined && indentLeftTwips > 0
        ? Math.min(240, twipsToPx(indentLeftTwips))
        : listIndentPx;
    if (indLPx > 0) stylesList.push(`--hv-ind-l:${indLPx}px`);

    if (indentRightTwips !== undefined && indentRightTwips > 0) {
      const indRPx = Math.min(240, twipsToPx(indentRightTwips));
      if (indRPx > 0) stylesList.push(`--hv-ind-r:${indRPx}px`);
    }
    if (indentFirstLineTwips !== undefined && indentFirstLineTwips !== 0) {
      const indFlPx = Math.max(-120, Math.min(120, twipsToPx(indentFirstLineTwips)));
      if (indFlPx !== 0) stylesList.push(`--hv-ind-fl:${indFlPx}px`);
    }
    if (spaceBeforeTwips !== undefined && spaceBeforeTwips > 0) {
      const spBPx = Math.min(120, twipsToPx(spaceBeforeTwips));
      if (spBPx > 0) stylesList.push(`--hv-sp-b:${spBPx}px`);
    }
    if (spaceAfterTwips !== undefined && spaceAfterTwips > 0) {
      const spAPx = Math.min(120, twipsToPx(spaceAfterTwips));
      if (spAPx > 0) stylesList.push(`--hv-sp-a:${spAPx}px`);
    }
    if (lineHeight !== undefined && lineHeight >= 1 && lineHeight <= 3) {
      stylesList.push(`--hv-lh:${lineHeight}`);
    }

    let hasBoxOrLeftBorder = false;
    let hasBottomBorder = false;
    if (borders) {
      if (borders.top) stylesList.push(`border-top:${formatBorderCss(borders.top)}`);
      if (borders.right) stylesList.push(`border-right:${formatBorderCss(borders.right)}`);
      if (borders.bottom) {
        stylesList.push(`border-bottom:${formatBorderCss(borders.bottom)}`);
        hasBottomBorder = true;
      }
      if (borders.left) {
        stylesList.push(`border-left:${formatBorderCss(borders.left)}`);
        hasBoxOrLeftBorder = true;
      }
      const sideCount =
        (borders.top ? 1 : 0) +
        (borders.right ? 1 : 0) +
        (borders.bottom ? 1 : 0) +
        (borders.left ? 1 : 0);
      if (sideCount >= 3) hasBoxOrLeftBorder = true;
    }

    if (safeShading) {
      stylesList.push(`background-color:${safeShading}`);
      if (isDarkHexColor(safeShading)) {
        stylesList.push('color:#ffffff');
      }
      classes.push('hv-para-box');
    } else if (hasBoxOrLeftBorder) {
      classes.push('hv-para-box');
    }

    if (hasBottomBorder) {
      classes.push('hv-has-bdr-b');
    }

    const classAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
    const styleAttr = stylesList.length > 0 ? ` style="${stylesList.join(';')}"` : '';

    if (headingLevel >= 1 && headingLevel <= 6) {
      htmlBlocks.push(`<h${headingLevel}${classAttr}${styleAttr}>${html}</h${headingLevel}>`);
      if (!firstHeading && plain) firstHeading = plain.slice(0, 120);
    } else if (ilfo && ilfo > 0) {
      htmlBlocks.push(`<p${classAttr}${styleAttr}>• ${html}</p>`);
    } else {
      htmlBlocks.push(`<p${classAttr}${styleAttr}>${html}</p>`);
    }
    if (plain) plainLines.push(plain);
  };

  const emitTable = (rows: string[][]) => {
    if (rows.length === 0) return;
    const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 1);
    const rowsHtml = rows
      .map((row) => {
        const padded = row.slice();
        while (padded.length < maxCols) padded.push('');
        return `<tr>${padded.map((cell) => `<td>${cell || '&nbsp;'}</td>`).join('')}</tr>`;
      })
      .join('');
    htmlBlocks.push(
      `<div class="hv-table-wrap"><table class="hv-doc-table"><tbody>${rowsHtml}</tbody></table></div>`
    );
  };

  if (hasAuthoritativeTablePapx) {
    // Path A: Authoritative PAPX-driven state machine (exact handling of Col 1 multi-para, empty cells, nested tables)
    let currentTableRows: string[][] = [];
    let currentRowCells: string[] = [];
    let currentCellParas: string[] = [];

    // Nested table state (itap >= 2)
    let nestedTableRows: string[][] = [];
    let nestedRowCells: string[] = [];
    let nestedCellParas: string[] = [];

    const flushNestedTable = () => {
      if (nestedRowCells.length > 0) {
        nestedTableRows.push(nestedRowCells);
        nestedRowCells = [];
      }
      if (nestedTableRows.length === 0) return;
      const maxCols = nestedTableRows.reduce((m, r) => Math.max(m, r.length), 1);
      const innerHtml = nestedTableRows
        .map((r) => {
          const padded = r.slice();
          while (padded.length < maxCols) padded.push('');
          return `<tr>${padded.map((c) => `<td>${c || '&nbsp;'}</td>`).join('')}</tr>`;
        })
        .join('');
      currentCellParas.push(`<table><tbody>${innerHtml}</tbody></table>`);
      nestedTableRows = [];
    };

    const flushOuterTable = () => {
      flushNestedTable();
      if (currentCellParas.length > 0) {
        currentRowCells.push(currentCellParas.join('<br />'));
        currentCellParas = [];
      }
      if (currentRowCells.length > 0) {
        currentTableRows.push(currentRowCells);
        currentRowCells = [];
      }
      emitTable(currentTableRows);
      currentTableRows = [];
    };

    for (const seg of segments) {
      const itap = seg.pap.itap ?? (seg.pap.inTable || seg.pap.ttp || seg.term === '\x07' ? 1 : 0);

      if (itap >= 2) {
        // Nested table inside outer cell
        const { html, plain } = renderSegContent(seg, true);
        if (plain) plainLines.push(plain);
        if (seg.pap.innerTtp) {
          if (nestedRowCells.length > 0) {
            nestedTableRows.push(nestedRowCells);
            nestedRowCells = [];
          }
        } else if (seg.pap.innerTableCell) {
          if (html) nestedCellParas.push(html);
          nestedRowCells.push(nestedCellParas.join('<br />'));
          nestedCellParas = [];
        } else {
          if (html) nestedCellParas.push(html);
        }
        continue;
      }

      if (nestedTableRows.length > 0 || nestedRowCells.length > 0) {
        flushNestedTable();
      }

      if (itap === 1 || seg.term === '\x07') {
        const { html, plain } = renderSegContent(seg, true);
        if (plain) plainLines.push(plain);

        if (seg.pap.ttp && seg.term === '\x07') {
          // Unambiguous row end
          if (currentCellParas.length > 0 || html) {
            if (html) currentCellParas.push(html);
            currentRowCells.push(currentCellParas.join('<br />'));
            currentCellParas = [];
          }
          if (currentRowCells.length > 0) {
            currentTableRows.push(currentRowCells);
            currentRowCells = [];
          }
        } else if (seg.term === '\x07') {
          // Cell end (even if completely empty!)
          if (html) currentCellParas.push(html);
          currentRowCells.push(currentCellParas.join('<br />'));
          currentCellParas = [];
        } else {
          // Multi-paragraph inside a table cell (including Column 1!)
          if (html) currentCellParas.push(html);
        }
        continue;
      }

      // Not in table
      if (currentTableRows.length > 0 || currentRowCells.length > 0 || currentCellParas.length > 0) {
        flushOuterTable();
      }
      if (seg.term === '\x0c') {
        emitBlockParagraph(seg);
        pushPageBreak();
      } else {
        emitBlockParagraph(seg);
      }
    }

    flushOuterTable();
  } else {
    // Path B: No PAPX table metadata — lookahead table grouping + rectangular column inference
    let idx = 0;
    while (idx < segments.length) {
      const seg = segments[idx];

      // Determine if a table block starts here (either immediately \x07 or a multi-para first cell inside an upcoming table)
      if (seg.term === '\x07') {
        // Consume the entire contiguous table block (including multi-paragraph cells in ANY column, including Column 1!)
        const cellTokens: Array<{ html: string; isEmpty: boolean }> = [];
        let pendingCellParas: string[] = [];

        while (idx < segments.length) {
          const cur = segments[idx];
          if (cur.term === '\x07') {
            const { html, plain } = renderSegContent(cur, true);
            if (plain) plainLines.push(plain);
            if (html) pendingCellParas.push(html);
            const cellHtml = pendingCellParas.join('<br />');
            cellTokens.push({ html: cellHtml, isEmpty: cellHtml.length === 0 });
            pendingCellParas = [];
            idx++;
            continue;
          }

          if (cur.term === '\r') {
            // Look ahead: does another \x07 follow before a blank paragraph, page break, or end-of-stream?
            // If so, this \r paragraph belongs to a multi-paragraph cell (even in Column 1 of Row 2+!).
            let look = idx;
            let foundCellEnd = false;
            let nonEmptyParasBeforeCell = 0;
            while (look < segments.length && look - idx < 24) {
              const s = segments[look];
              if (s.term === '\x07') {
                foundCellEnd = true;
                break;
              }
              if (s.term === '\x0c' || s.term === 'eof') break;
              if (s.chars.length === 0 && nonEmptyParasBeforeCell > 0) break;
              if (s.headingLevel > 0) break;
              if (s.chars.length > 0) nonEmptyParasBeforeCell++;
              look++;
            }
            if (foundCellEnd) {
              const { html, plain } = renderSegContent(cur, true);
              if (plain) plainLines.push(plain);
              if (html) pendingCellParas.push(html);
              idx++;
              continue;
            }
          }
          break;
        }

        // Convert cellTokens into rows using rectangular column count inference
        const inferredCols = inferTableColsWithoutPapx(cellTokens);
        const rows: string[][] = [];
        let row: string[] = [];
        for (let t = 0; t < cellTokens.length; t++) {
          const tok = cellTokens[t];
          if (tok.isEmpty && row.length >= inferredCols) {
            rows.push(row);
            row = [];
          } else {
            row.push(tok.html);
          }
        }
        if (row.length > 0) {
          rows.push(row);
        }
        emitTable(rows);
        continue;
      }

      if (seg.term === '\x0c') {
        emitBlockParagraph(seg);
        pushPageBreak();
        idx++;
        continue;
      }

      emitBlockParagraph(seg);
      idx++;
    }
  }

  return {
    bodyHtml: htmlBlocks.join('\n'),
    plainText: plainLines.join('\n').trim(),
    firstHeading,
  };
}

function isNoiseStoryLine(line: string): boolean {
  const trimmed = line.replace(/\s+/g, ' ').trim();
  if (!trimmed) return true;
  if (/^[-—–=_·.\s]+$/.test(trimmed)) return true;
  // Pure page numbers: "1", "- 2 -", "第 3 页", "第 3 页 共 10 页", "Page 2 of 5"
  if (
    /^(?:[-—–\s]*\d{1,4}[-—–\s]*|第\s*\d+\s*页(?:\s*[/共]\s*\d+\s*页)?|page\s*\d+(?:\s*(?:of|\/)\s*\d+)?)$/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Public Word Binary (.doc) Parser:
 * Parses Word 97-2003 (0xa5ec) and Word 6/95 (0xa5dc) OLE2 CFBF containers into semantic HTML.
 */
export function parseWordBinaryContainer(cfbf: CfbfContainer): WordBinaryRenderResult | null {
  const { story, encrypted } = extractWord97Story(cfbf);
  if (encrypted) {
    return { bodyHtml: '', plainText: '', encrypted: true };
  }
  if (!story) return null;

  const unclaimedImages = story.fallbackImages.slice();

  const mainRes = renderStorySegmentsToHtml(story.mainChars, story, unclaimedImages, false);
  const textboxRes =
    story.textboxChars.length > 0
      ? renderStorySegmentsToHtml(story.textboxChars, story, unclaimedImages, true)
      : { bodyHtml: '', plainText: '', firstHeading: undefined };
  const footnoteRes =
    story.footnoteChars.length > 0
      ? renderStorySegmentsToHtml(story.footnoteChars, story, unclaimedImages, true)
      : { bodyHtml: '', plainText: '', firstHeading: undefined };

  const htmlParts: string[] = [];
  const plainParts: string[] = [];

  const mainSubstantial = mainRes.plainText.replace(/\s+/g, '').length;
  if (mainRes.bodyHtml) {
    htmlParts.push(mainRes.bodyHtml);
    if (mainRes.plainText) plainParts.push(mainRes.plainText);
  }

  if (textboxRes.bodyHtml && textboxRes.plainText) {
    if (mainSubstantial < 16) {
      // Textbox-primary document (e.g. resume, exam paper, form template)
      htmlParts.push(textboxRes.bodyHtml);
    } else {
      htmlParts.push(`<section class="hv-textbox">${textboxRes.bodyHtml}</section>`);
    }
    plainParts.push(textboxRes.plainText);
  }

  // Extract meaningful non-noise header/footer lines (filtering blanks, pure page numbers, and duplicates)
  if (story.headerChars.length > 0) {
    const hdrRes = renderStorySegmentsToHtml(story.headerChars, story, unclaimedImages, true);
    if (hdrRes.bodyHtml && hdrRes.plainText) {
      const mainNorm = mainRes.plainText.replace(/\s+/g, ' ');
      const hdrNorm = hdrRes.plainText.replace(/\s+/g, ' ').trim();
      if (hdrNorm && !mainNorm.includes(hdrNorm)) {
        if (mainSubstantial < 16 && !textboxRes.plainText) {
          htmlParts.unshift(hdrRes.bodyHtml);
        } else {
          htmlParts.unshift(
            `<header class="hv-doc-header" style="font-size:0.9em;color:#52525b;border-bottom:1px solid #e4e4e7;padding-bottom:8px;margin-bottom:14px">${hdrRes.bodyHtml}</header>`
          );
        }
        plainParts.unshift(hdrRes.plainText);
      }
    }
  }

  if (footnoteRes.bodyHtml && footnoteRes.plainText) {
    htmlParts.push(`<hr />\n<section class="hv-doc-footnotes">${footnoteRes.bodyHtml}</section>`);
    plainParts.push(footnoteRes.plainText);
  }

  // Fallback: if all story buckets were empty (e.g. odd ccpText), render allChars
  if (htmlParts.length === 0 && story.allChars.length > 0) {
    const allRes = renderStorySegmentsToHtml(story.allChars, story, unclaimedImages, false);
    if (allRes.bodyHtml) {
      htmlParts.push(allRes.bodyHtml);
      if (allRes.plainText) plainParts.push(allRes.plainText);
    }
  }

  // Append any remaining embedded images not bound to an inline \x01/\x08 anchor
  if (unclaimedImages.length > 0) {
    const gallery = unclaimedImages
      .map((url) => `<p><img src="${escapeHtml(url)}" alt="文档图片" /></p>`)
      .join('\n');
    htmlParts.push(gallery);
  }

  const bodyHtml = htmlParts.join('\n').trim();
  const plainText = plainParts.join('\n').trim();
  if (!bodyHtml && !plainText) return null;

  return {
    bodyHtml,
    plainText,
    encrypted: false,
    derivedTitle: mainRes.firstHeading || textboxRes.firstHeading,
  };
}
