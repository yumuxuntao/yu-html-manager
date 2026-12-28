// OOXML Theme (theme1.xml), Relationships, Styles (styles.xml + docDefaults), and Numbering parsers.

import {
  type XmlNode,
  applyThemeTintShade,
  findChild,
  findChildren,
  findDescendant,
  formatCssNum,
  getAttr,
  hexRelativeLuminance,
  normalizeHexColor,
  parseXml,
  parseXmlToggle,
  sanitizeFontFamilyName,
} from './zipAndXml';

export const HIGHLIGHT_COLOR_MAP: Record<string, { bg: string; fg?: string }> = {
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

// Standard Office 2013+/365 theme fallback palette
const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#000000',
  lt1: '#ffffff',
  dk2: '#44546a',
  lt2: '#e7e6e6',
  accent1: '#4472c4',
  accent2: '#ed7d31',
  accent3: '#a5a5a5',
  accent4: '#ffc000',
  accent5: '#5b9bd5',
  accent6: '#70ad47',
  hlink: '#0563c1',
  folhlink: '#954f72',
};

const THEME_COLOR_ALIASES: Record<string, string> = {
  dark1: 'dk1',
  light1: 'lt1',
  dark2: 'dk2',
  light2: 'lt2',
  text1: 'dk1',
  tx1: 'dk1',
  background1: 'lt1',
  bg1: 'lt1',
  text2: 'dk2',
  tx2: 'dk2',
  background2: 'lt2',
  bg2: 'lt2',
  hyperlink: 'hlink',
  followedhyperlink: 'folhlink',
  folhlink: 'folhlink',
};

export interface ThemePalette {
  hasCustomTheme: boolean;
  colors: Record<string, string>;
}

export interface RelEntry {
  target: string;
  type: string;
  external: boolean;
}

export interface BorderSpec {
  style: 'solid' | 'double' | 'dashed' | 'dotted' | 'none';
  widthPx: number;
  color: string;
  spacePt?: number;
}

export interface ParagraphBorders {
  top?: BorderSpec;
  bottom?: BorderSpec;
  left?: BorderSpec;
  right?: BorderSpec;
}

export interface TableBordersSpec {
  top?: BorderSpec;
  bottom?: BorderSpec;
  left?: BorderSpec;
  right?: BorderSpec;
  insideH?: BorderSpec;
  insideV?: BorderSpec;
}

export interface TableCellMargin {
  topPx?: number;
  bottomPx?: number;
  leftPx?: number;
  rightPx?: number;
}

export interface TabStop {
  val: string;
  posDxa: number;
  leader: 'dot' | 'hyphen' | 'underscore' | 'none';
}

export interface RunFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  vertAlign?: 'superscript' | 'subscript';
  color?: string;
  highlightBg?: string;
  highlightFg?: string;
  fontSizePt?: number;
  fontFamily?: string;
  isCode?: boolean;
}

export interface ParagraphFormat {
  jc?: string;
  outlineLvl?: number;
  numId?: string;
  ilvl?: number;
  pBdr?: ParagraphBorders;
  shdBg?: string | null;
  indLeftPx?: number;
  indRightPx?: number;
  indFirstLinePx?: number;
  spacingBeforePx?: number;
  spacingAfterPx?: number;
  lineVal?: number;
  lineRule?: 'auto' | 'exact' | 'atLeast';
  tabs?: TabStop[];
  pageBreakBefore?: boolean;
  keepNext?: boolean;
}

export interface TableStyleCond {
  rPr?: RunFormat;
  tcShdBg?: string | null;
  tcBorders?: TableBordersSpec;
  tcMar?: TableCellMargin;
  vAlign?: 'top' | 'middle' | 'bottom';
}

export interface StyleDef {
  id: string;
  name?: string;
  type?: string;
  isDefault?: boolean;
  basedOn?: string;
  pPr?: ParagraphFormat;
  rPr?: RunFormat;
  tblBorders?: TableBordersSpec;
  tblCellMar?: TableCellMargin;
  tblShdBg?: string | null;
  tblStylePrs?: Record<string, TableStyleCond>;
}

export interface DocDefaults {
  rPr: RunFormat;
  pPr: ParagraphFormat;
}

export interface ParsedStylesBundle {
  styles: Map<string, StyleDef>;
  defaults: DocDefaults;
  defaultParagraphStyleId?: string;
  defaultTableStyleId?: string;
}

export interface NumberingLevel {
  ordered: boolean;
  listStyleType?: string;
}

// ============================================================================
// Units & Color Helpers
// ============================================================================

export function dxaToPx(dxa: number): number {
  return dxa / 15; // 1440 dxa = 1 in = 96 px -> 15 dxa = 1 px
}

export function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function parseThemeXml(xml: string | null): ThemePalette {
  const colors: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  if (!xml) {
    return { hasCustomTheme: false, colors };
  }
  const root = parseXml(xml);
  const clrScheme = findDescendant(root, 'clrScheme');
  if (!clrScheme) {
    return { hasCustomTheme: false, colors };
  }

  let foundAny = false;
  for (const ch of clrScheme.children) {
    if (typeof ch === 'string') continue;
    const key = ch.local.toLowerCase();
    const srgb = findChild(ch, 'srgbClr');
    const sys = findChild(ch, 'sysClr');
    const rawHex = getAttr(srgb, 'val') ?? getAttr(sys, 'lastClr') ?? getAttr(sys, 'val');
    const hex = normalizeHexColor(rawHex);
    if (hex) {
      colors[key] = hex;
      foundAny = true;
    }
  }

  return { hasCustomTheme: foundAny, colors };
}

function lookupThemeBaseHex(rawThemeColor: string | undefined, theme: ThemePalette): string | null {
  if (!rawThemeColor) return null;
  const key = rawThemeColor.trim().toLowerCase();
  const canonical = THEME_COLOR_ALIASES[key] ?? key;
  return theme.colors[canonical] ?? null;
}

export function resolveXmlColor(
  node: XmlNode | undefined,
  kind: 'color' | 'fill' | 'border',
  theme: ThemePalette
): string | null {
  if (!node) return null;

  const directAttr =
    kind === 'fill' ? getAttr(node, 'fill') : kind === 'border' ? getAttr(node, 'color') : getAttr(node, 'val');
  const themeAttr = kind === 'fill' ? getAttr(node, 'themeFill') : getAttr(node, 'themeColor');
  const tintAttr = kind === 'fill' ? getAttr(node, 'themeFillTint') : getAttr(node, 'themeTint');
  const shadeAttr = kind === 'fill' ? getAttr(node, 'themeFillShade') : getAttr(node, 'themeShade');

  const directLower = directAttr?.trim().toLowerCase();
  const explicitHex =
    directLower && directLower !== 'auto' && directLower !== 'none' && directLower !== 'nil'
      ? normalizeHexColor(directAttr)
      : null;

  // When a document provides theme1.xml, prefer themeColor+tint/shade so theme edits apply accurately.
  if (themeAttr && (theme.hasCustomTheme || !explicitHex)) {
    const baseHex = lookupThemeBaseHex(themeAttr, theme);
    if (baseHex) {
      return applyThemeTintShade(baseHex, tintAttr, shadeAttr);
    }
  }

  return explicitHex;
}

function blendHexRatio(fgHex: string, bgHex: string, fgRatio: number): string {
  const ratio = clampNum(fgRatio, 0, 1);
  const fr = Number.parseInt(fgHex.slice(1, 3), 16);
  const fg = Number.parseInt(fgHex.slice(3, 5), 16);
  const fb = Number.parseInt(fgHex.slice(5, 7), 16);
  const br = Number.parseInt(bgHex.slice(1, 3), 16);
  const bg = Number.parseInt(bgHex.slice(3, 5), 16);
  const bb = Number.parseInt(bgHex.slice(5, 7), 16);
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(fr * ratio + br * (1 - ratio))}${toHex(fg * ratio + bg * (1 - ratio))}${toHex(fb * ratio + bb * (1 - ratio))}`;
}

/**
 * Resolves <w:shd> shading fill color.
 * Returns `null` when explicitly clearing inherited shading (val="nil", or val="clear" with fill="auto"/"none"),
 * and `undefined` when no <w:shd> element is present.
 */
export function parseShadingNode(
  shdNode: XmlNode | undefined,
  theme: ThemePalette
): string | null | undefined {
  if (!shdNode) return undefined;
  const shdVal = (getAttr(shdNode, 'val') ?? 'clear').trim().toLowerCase();
  if (shdVal === 'nil') return null;

  if (shdVal === 'solid') {
    const solidColor =
      resolveXmlColor(shdNode, 'border', theme) ?? resolveXmlColor(shdNode, 'fill', theme);
    return solidColor ?? null;
  }

  const pctMatch = /^pct(\d{1,3})$/.exec(shdVal);
  if (pctMatch) {
    const pct = Number.parseInt(pctMatch[1], 10);
    if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
      const fg = resolveXmlColor(shdNode, 'border', theme) ?? '#000000';
      const bg = resolveXmlColor(shdNode, 'fill', theme) ?? '#ffffff';
      return blendHexRatio(fg, bg, pct / 100);
    }
  }

  const fillHex = resolveXmlColor(shdNode, 'fill', theme);
  if (!fillHex) {
    const rawFill = (getAttr(shdNode, 'fill') ?? '').trim().toLowerCase();
    if (rawFill === 'auto' || rawFill === 'none' || rawFill === 'nil' || shdVal === 'clear') {
      return null;
    }
    return undefined;
  }
  return fillHex;
}

function mapBorderStyle(rawVal: string): BorderSpec['style'] {
  const v = rawVal.trim().toLowerCase();
  if (!v || v === 'none' || v === 'nil') return 'none';
  if (
    v === 'double' ||
    v === 'thinthicksmallgap' ||
    v === 'thickthinsmallgap' ||
    v === 'thinthickmediumgap' ||
    v === 'thickthinmediumgap' ||
    v === 'thinthicklargegap' ||
    v === 'thickthinlargegap' ||
    v === 'triple'
  ) {
    return 'double';
  }
  if (
    v === 'dashed' ||
    v === 'dashsmallgap' ||
    v === 'dashdotstroked' ||
    v === 'dotdash' ||
    v === 'dotdotdash'
  ) {
    return 'dashed';
  }
  if (v === 'dotted') return 'dotted';
  return 'solid';
}

export function parseBorderSide(
  sideNode: XmlNode | undefined,
  theme: ThemePalette
): BorderSpec | undefined {
  if (!sideNode) return undefined;
  const rawVal = (getAttr(sideNode, 'val') ?? 'single').trim().toLowerCase();
  const style = mapBorderStyle(rawVal);
  if (style === 'none') {
    return { style: 'none', widthPx: 0, color: 'transparent' };
  }

  // w:sz is measured in eighths of a point (1/8 pt). 1 pt = 4/3 px -> px = sz / 6.
  const szRaw = getAttr(sideNode, 'sz');
  const szEighths = szRaw !== undefined ? Number.parseInt(szRaw, 10) : 4;
  const safeSz = Number.isFinite(szEighths) && szEighths > 0 ? szEighths : 4;
  let widthPx = clampNum(Math.round((safeSz / 6) * 10) / 10, 1, 12);
  if (style === 'double' && widthPx < 3) {
    widthPx = 3;
  }

  const color = resolveXmlColor(sideNode, 'border', theme) ?? '#18181b';

  const spaceRaw = getAttr(sideNode, 'space');
  let spacePt: number | undefined;
  if (spaceRaw !== undefined) {
    const parsedSpace = Number.parseFloat(spaceRaw);
    if (Number.isFinite(parsedSpace) && parsedSpace >= 0 && parsedSpace <= 48) {
      spacePt = parsedSpace;
    }
  }

  return { style, widthPx, color, spacePt };
}

export function formatBorderCss(spec: BorderSpec): string {
  if (spec.style === 'none' || spec.widthPx <= 0) return 'none';
  return `${formatCssNum(spec.widthPx, 1)}px ${spec.style} ${spec.color}`;
}

export function parseParagraphBordersNode(
  pBdrNode: XmlNode | undefined,
  theme: ThemePalette
): ParagraphBorders | undefined {
  if (!pBdrNode) return undefined;
  const top = parseBorderSide(findChild(pBdrNode, 'top'), theme);
  const bottom = parseBorderSide(findChild(pBdrNode, 'bottom'), theme);
  const left = parseBorderSide(findChild(pBdrNode, 'left') ?? findChild(pBdrNode, 'start'), theme);
  const right = parseBorderSide(findChild(pBdrNode, 'right') ?? findChild(pBdrNode, 'end'), theme);
  if (!top && !bottom && !left && !right) return undefined;
  return { top, bottom, left, right };
}

export function parseTableBordersNode(
  bordersNode: XmlNode | undefined,
  theme: ThemePalette
): TableBordersSpec | undefined {
  if (!bordersNode) return undefined;
  const top = parseBorderSide(findChild(bordersNode, 'top'), theme);
  const bottom = parseBorderSide(findChild(bordersNode, 'bottom'), theme);
  const left = parseBorderSide(
    findChild(bordersNode, 'left') ?? findChild(bordersNode, 'start'),
    theme
  );
  const right = parseBorderSide(
    findChild(bordersNode, 'right') ?? findChild(bordersNode, 'end'),
    theme
  );
  const insideH = parseBorderSide(findChild(bordersNode, 'insideH'), theme);
  const insideV = parseBorderSide(findChild(bordersNode, 'insideV'), theme);
  if (!top && !bottom && !left && !right && !insideH && !insideV) return undefined;
  return { top, bottom, left, right, insideH, insideV };
}

export function mergeTableBorders(
  base: TableBordersSpec | undefined,
  override: TableBordersSpec | undefined
): TableBordersSpec | undefined {
  if (!base) return override;
  if (!override) return base;
  return {
    top: override.top ?? base.top,
    bottom: override.bottom ?? base.bottom,
    left: override.left ?? base.left,
    right: override.right ?? base.right,
    insideH: override.insideH ?? base.insideH,
    insideV: override.insideV ?? base.insideV,
  };
}

function parseDxaWidthPx(node: XmlNode | undefined, maxPx = 48): number | undefined {
  if (!node) return undefined;
  const type = (getAttr(node, 'type') ?? 'dxa').trim().toLowerCase();
  if (type === 'nil' || type === 'none') return 0;
  if (type !== 'dxa') return undefined;
  const wRaw = getAttr(node, 'w');
  if (wRaw === undefined) return undefined;
  const dxa = Number.parseFloat(wRaw);
  if (!Number.isFinite(dxa) || dxa < 0) return undefined;
  return clampNum(Math.round(dxaToPx(dxa) * 10) / 10, 0, maxPx);
}

export function parseTableCellMarginNode(
  marNode: XmlNode | undefined
): TableCellMargin | undefined {
  if (!marNode) return undefined;
  const topPx = parseDxaWidthPx(findChild(marNode, 'top'));
  const bottomPx = parseDxaWidthPx(findChild(marNode, 'bottom'));
  const leftPx = parseDxaWidthPx(findChild(marNode, 'left') ?? findChild(marNode, 'start'));
  const rightPx = parseDxaWidthPx(findChild(marNode, 'right') ?? findChild(marNode, 'end'));
  if (
    topPx === undefined &&
    bottomPx === undefined &&
    leftPx === undefined &&
    rightPx === undefined
  ) {
    return undefined;
  }
  return { topPx, bottomPx, leftPx, rightPx };
}

export function mergeTableCellMargin(
  base: TableCellMargin | undefined,
  override: TableCellMargin | undefined
): TableCellMargin | undefined {
  if (!base) return override;
  if (!override) return base;
  return {
    topPx: override.topPx ?? base.topPx,
    bottomPx: override.bottomPx ?? base.bottomPx,
    leftPx: override.leftPx ?? base.leftPx,
    rightPx: override.rightPx ?? base.rightPx,
  };
}

function mapTabLeader(raw?: string): TabStop['leader'] {
  const v = (raw ?? 'none').trim().toLowerCase();
  if (v === 'dot') return 'dot';
  if (v === 'hyphen' || v === 'middledot') return 'hyphen';
  if (v === 'underscore' || v === 'heavy') return 'underscore';
  return 'none';
}

function parseTabsNode(tabsNode: XmlNode | undefined): TabStop[] | undefined {
  if (!tabsNode) return undefined;
  const out: TabStop[] = [];
  for (const tabNode of findChildren(tabsNode, 'tab')) {
    const val = (getAttr(tabNode, 'val') ?? '').trim().toLowerCase();
    if (!val) continue;
    const posRaw = getAttr(tabNode, 'pos');
    const posDxa = posRaw !== undefined ? Number.parseInt(posRaw, 10) : NaN;
    if (!Number.isFinite(posDxa) || posDxa < 0) continue;
    out.push({
      val,
      posDxa,
      leader: mapTabLeader(getAttr(tabNode, 'leader')),
    });
  }
  return out.length > 0 ? out : undefined;
}

function mergeTabStops(
  base: TabStop[] | undefined,
  override: TabStop[] | undefined
): TabStop[] | undefined {
  if (!override || override.length === 0) return base;
  const result: TabStop[] = base ? base.map((t) => ({ ...t })) : [];
  for (const ov of override) {
    const idx = result.findIndex((t) => Math.abs(t.posDxa - ov.posDxa) <= 5);
    if (ov.val === 'clear') {
      if (idx !== -1) result.splice(idx, 1);
      continue;
    }
    if (idx !== -1) {
      result[idx] = { ...ov };
    } else {
      result.push({ ...ov });
    }
  }
  const active = result.filter((t) => t.val !== 'clear');
  return active.length > 0 ? active : undefined;
}

// ============================================================================
// Relationships, Run/Paragraph Props, Styles, Numbering
// ============================================================================

export function parseRelsXml(xml: string | null): Map<string, RelEntry> {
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

export function parseRunPropsNode(rPrNode: XmlNode | undefined, theme: ThemePalette): RunFormat {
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

  const safeColor = resolveXmlColor(findChild(rPrNode, 'color'), 'color', theme);
  if (safeColor) fmt.color = safeColor;

  const hlVal = getAttr(findChild(rPrNode, 'highlight'), 'val')?.trim().toLowerCase();
  if (hlVal && HIGHLIGHT_COLOR_MAP[hlVal]) {
    fmt.highlightBg = HIGHLIGHT_COLOR_MAP[hlVal].bg;
    if (HIGHLIGHT_COLOR_MAP[hlVal].fg) {
      fmt.highlightFg = HIGHLIGHT_COLOR_MAP[hlVal].fg;
    }
  } else {
    const shdFill = parseShadingNode(findChild(rPrNode, 'shd'), theme);
    if (shdFill && shdFill !== '#ffffff') {
      fmt.highlightBg = shdFill;
      if (hexRelativeLuminance(shdFill) < 0.28) {
        fmt.highlightFg = '#ffffff';
      }
    }
  }

  const szRaw = getAttr(findChild(rPrNode, 'sz'), 'val');
  if (szRaw) {
    const halfPts = Number.parseFloat(szRaw);
    if (Number.isFinite(halfPts) && halfPts >= 10 && halfPts <= 200) {
      fmt.fontSizePt = Math.round((halfPts / 2) * 10) / 10;
    }
  }

  const rFonts = findChild(rPrNode, 'rFonts');
  if (rFonts) {
    const ea = sanitizeFontFamilyName(getAttr(rFonts, 'eastAsia'));
    const ascii = sanitizeFontFamilyName(getAttr(rFonts, 'ascii'));
    const hAnsi = sanitizeFontFamilyName(getAttr(rFonts, 'hAnsi'));
    const chosen = ea || ascii || hAnsi;
    if (chosen) fmt.fontFamily = chosen;
  }

  const rStyle = getAttr(findChild(rPrNode, 'rStyle'), 'val')?.toLowerCase() ?? '';
  if (rStyle.includes('code') || rStyle.includes('verbatim')) {
    fmt.isCode = true;
  }

  return fmt;
}

export function mergeRunFormat(base: RunFormat, override: RunFormat): RunFormat {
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
    fontFamily: override.fontFamily ?? base.fontFamily,
    isCode: override.isCode ?? base.isCode,
  };
}

export function parseParagraphPropsNode(
  pPrNode: XmlNode | undefined,
  theme: ThemePalette
): ParagraphFormat {
  const fmt: ParagraphFormat = {};
  if (!pPrNode) return fmt;

  const outRaw = getAttr(findChild(pPrNode, 'outlineLvl'), 'val');
  if (outRaw !== undefined) {
    const parsed = Number.parseInt(outRaw, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 5) {
      fmt.outlineLvl = parsed;
    }
  }

  const jc = getAttr(findChild(pPrNode, 'jc'), 'val')?.trim().toLowerCase();
  if (jc) fmt.jc = jc;

  const numPr = findChild(pPrNode, 'numPr');
  if (numPr) {
    const numId = getAttr(findChild(numPr, 'numId'), 'val');
    if (numId !== undefined) fmt.numId = numId;
    const ilvlRaw = getAttr(findChild(numPr, 'ilvl'), 'val');
    if (ilvlRaw !== undefined) {
      const ilvl = Number.parseInt(ilvlRaw, 10);
      if (Number.isFinite(ilvl)) fmt.ilvl = ilvl;
    }
  }

  const pBdr = parseParagraphBordersNode(findChild(pPrNode, 'pBdr'), theme);
  if (pBdr) fmt.pBdr = pBdr;

  const shdBg = parseShadingNode(findChild(pPrNode, 'shd'), theme);
  if (shdBg === null || shdBg === '#ffffff') {
    if (shdBg !== undefined) fmt.shdBg = null;
  } else if (shdBg) {
    fmt.shdBg = shdBg;
  }

  const indNode = findChild(pPrNode, 'ind');
  if (indNode) {
    const leftRaw = getAttr(indNode, 'left') ?? getAttr(indNode, 'start');
    if (leftRaw !== undefined) {
      const v = Number.parseFloat(leftRaw);
      if (Number.isFinite(v)) {
        fmt.indLeftPx = clampNum(Math.round(dxaToPx(v) * 10) / 10, 0, 260);
      }
    }
    const rightRaw = getAttr(indNode, 'right') ?? getAttr(indNode, 'end');
    if (rightRaw !== undefined) {
      const v = Number.parseFloat(rightRaw);
      if (Number.isFinite(v)) {
        fmt.indRightPx = clampNum(Math.round(dxaToPx(v) * 10) / 10, 0, 260);
      }
    }
    const flRaw = getAttr(indNode, 'firstLine');
    const hangRaw = getAttr(indNode, 'hanging');
    if (flRaw !== undefined) {
      const v = Number.parseFloat(flRaw);
      if (Number.isFinite(v)) {
        fmt.indFirstLinePx = clampNum(Math.round(dxaToPx(v) * 10) / 10, -120, 160);
      }
    } else if (hangRaw !== undefined) {
      const v = Number.parseFloat(hangRaw);
      if (Number.isFinite(v) && v >= 0) {
        fmt.indFirstLinePx = clampNum(-Math.round(dxaToPx(v) * 10) / 10, -120, 0);
      }
    }
  }

  const spacingNode = findChild(pPrNode, 'spacing');
  if (spacingNode) {
    const beforeRaw = getAttr(spacingNode, 'before');
    if (beforeRaw !== undefined) {
      const v = Number.parseFloat(beforeRaw);
      if (Number.isFinite(v) && v >= 0) {
        fmt.spacingBeforePx = clampNum(Math.round(dxaToPx(v) * 10) / 10, 0, 160);
      }
    }
    const afterRaw = getAttr(spacingNode, 'after');
    if (afterRaw !== undefined) {
      const v = Number.parseFloat(afterRaw);
      if (Number.isFinite(v) && v >= 0) {
        fmt.spacingAfterPx = clampNum(Math.round(dxaToPx(v) * 10) / 10, 0, 160);
      }
    }
    const lineRaw = getAttr(spacingNode, 'line');
    if (lineRaw !== undefined) {
      const v = Number.parseFloat(lineRaw);
      if (Number.isFinite(v) && v > 0) {
        fmt.lineVal = v;
        const ruleRaw = (getAttr(spacingNode, 'lineRule') ?? 'auto').trim().toLowerCase();
        fmt.lineRule = ruleRaw === 'exact' ? 'exact' : ruleRaw === 'atleast' ? 'atLeast' : 'auto';
      }
    }
  }

  const tabs = parseTabsNode(findChild(pPrNode, 'tabs'));
  if (tabs) fmt.tabs = tabs;

  const pbb = parseXmlToggle(findChild(pPrNode, 'pageBreakBefore'));
  if (pbb !== undefined) fmt.pageBreakBefore = pbb;

  const keepNext = parseXmlToggle(findChild(pPrNode, 'keepNext'));
  if (keepNext !== undefined) fmt.keepNext = keepNext;

  return fmt;
}

export function mergeParagraphFormat(
  base: ParagraphFormat,
  override: ParagraphFormat
): ParagraphFormat {
  const mergedBorders: ParagraphBorders | undefined =
    base.pBdr || override.pBdr
      ? {
          top: override.pBdr?.top ?? base.pBdr?.top,
          bottom: override.pBdr?.bottom ?? base.pBdr?.bottom,
          left: override.pBdr?.left ?? base.pBdr?.left,
          right: override.pBdr?.right ?? base.pBdr?.right,
        }
      : undefined;

  return {
    jc: override.jc ?? base.jc,
    outlineLvl: override.outlineLvl ?? base.outlineLvl,
    numId: override.numId ?? base.numId,
    ilvl: override.ilvl ?? base.ilvl,
    pBdr: mergedBorders,
    shdBg: override.shdBg !== undefined ? override.shdBg : base.shdBg,
    indLeftPx: override.indLeftPx ?? base.indLeftPx,
    indRightPx: override.indRightPx ?? base.indRightPx,
    indFirstLinePx: override.indFirstLinePx ?? base.indFirstLinePx,
    spacingBeforePx: override.spacingBeforePx ?? base.spacingBeforePx,
    spacingAfterPx: override.spacingAfterPx ?? base.spacingAfterPx,
    lineVal: override.lineVal ?? base.lineVal,
    lineRule: override.lineRule ?? base.lineRule,
    tabs: mergeTabStops(base.tabs, override.tabs),
    pageBreakBefore: override.pageBreakBefore ?? base.pageBreakBefore,
    keepNext: override.keepNext ?? base.keepNext,
  };
}

export function computeLineHeightRatio(
  fmt: Pick<ParagraphFormat, 'lineVal' | 'lineRule'>,
  fontSizePt?: number
): number | undefined {
  if (fmt.lineVal === undefined || fmt.lineVal <= 0) return undefined;
  const rule = fmt.lineRule ?? 'auto';
  if (rule === 'auto') {
    return clampNum(Math.round((fmt.lineVal / 240) * 100) / 100, 0.9, 3.0);
  }
  // exact / atLeast: lineVal is in twips (1/20 pt)
  const linePt = fmt.lineVal / 20;
  const basePt = fontSizePt && fontSizePt > 0 ? fontSizePt : 11;
  return clampNum(Math.round((linePt / basePt) * 100) / 100, 0.95, 3.5);
}

export function parseStylesXml(xml: string | null, theme: ThemePalette): ParsedStylesBundle {
  const styles = new Map<string, StyleDef>();
  const defaults: DocDefaults = { rPr: {}, pPr: {} };
  if (!xml) {
    return { styles, defaults };
  }
  const root = parseXml(xml);
  if (!root) {
    return { styles, defaults };
  }

  const docDefaults = findChild(root, 'docDefaults');
  if (docDefaults) {
    const rPrDef = findChild(findChild(docDefaults, 'rPrDefault'), 'rPr');
    if (rPrDef) {
      defaults.rPr = parseRunPropsNode(rPrDef, theme);
    }
    const pPrDef = findChild(findChild(docDefaults, 'pPrDefault'), 'pPr');
    if (pPrDef) {
      defaults.pPr = parseParagraphPropsNode(pPrDef, theme);
    }
  }

  let defaultParagraphStyleId: string | undefined;
  let defaultTableStyleId: string | undefined;

  for (const styleNode of findChildren(root, 'style')) {
    const id = getAttr(styleNode, 'styleId');
    if (!id) continue;
    const type = getAttr(styleNode, 'type')?.toLowerCase();
    const isDefault = getAttr(styleNode, 'default') === '1' || getAttr(styleNode, 'default') === 'true';
    const name = getAttr(findChild(styleNode, 'name'), 'val');
    const basedOn = getAttr(findChild(styleNode, 'basedOn'), 'val');

    if (isDefault && type === 'paragraph' && !defaultParagraphStyleId) {
      defaultParagraphStyleId = id;
    }
    if (isDefault && type === 'table' && !defaultTableStyleId) {
      defaultTableStyleId = id;
    }

    const pPrNode = findChild(styleNode, 'pPr');
    const rPrNode = findChild(styleNode, 'rPr');
    const tblPrNode = findChild(styleNode, 'tblPr');

    const pPr = pPrNode ? parseParagraphPropsNode(pPrNode, theme) : undefined;
    const rPr = rPrNode ? parseRunPropsNode(rPrNode, theme) : undefined;

    let tblBorders: TableBordersSpec | undefined;
    let tblCellMar: TableCellMargin | undefined;
    let tblShdBg: string | null | undefined;
    if (tblPrNode) {
      tblBorders = parseTableBordersNode(findChild(tblPrNode, 'tblBorders'), theme);
      tblCellMar = parseTableCellMarginNode(findChild(tblPrNode, 'tblCellMar'));
      const shd = parseShadingNode(findChild(tblPrNode, 'shd'), theme);
      if (shd === null || shd === '#ffffff') {
        if (shd !== undefined) tblShdBg = null;
      } else if (shd) {
        tblShdBg = shd;
      }
    }

    let tblStylePrs: Record<string, TableStyleCond> | undefined;
    const condNodes = findChildren(styleNode, 'tblStylePr');
    if (condNodes.length > 0) {
      tblStylePrs = {};
      for (const cn of condNodes) {
        const condType = getAttr(cn, 'type')?.trim();
        if (!condType) continue;
        const cRPrNode = findChild(cn, 'rPr');
        const cTcPrNode = findChild(cn, 'tcPr');
        const cond: TableStyleCond = {};
        if (cRPrNode) cond.rPr = parseRunPropsNode(cRPrNode, theme);
        if (cTcPrNode) {
          const shd = parseShadingNode(findChild(cTcPrNode, 'shd'), theme);
          if (shd !== undefined) cond.tcShdBg = shd;
          const bdr = parseTableBordersNode(findChild(cTcPrNode, 'tcBorders'), theme);
          if (bdr) cond.tcBorders = bdr;
          const mar = parseTableCellMarginNode(findChild(cTcPrNode, 'tcMar'));
          if (mar) cond.tcMar = mar;
          const vAlignRaw = getAttr(findChild(cTcPrNode, 'vAlign'), 'val')?.toLowerCase();
          if (vAlignRaw === 'center') cond.vAlign = 'middle';
          else if (vAlignRaw === 'bottom') cond.vAlign = 'bottom';
          else if (vAlignRaw === 'top') cond.vAlign = 'top';
        }
        tblStylePrs[condType] = cond;
      }
    }

    styles.set(id, {
      id,
      name,
      type,
      isDefault,
      basedOn,
      pPr,
      rPr,
      tblBorders,
      tblCellMar,
      tblShdBg,
      tblStylePrs,
    });
  }

  // Fall back to canonical Normal / TableNormal styles when w:default="1" is omitted
  if (!defaultParagraphStyleId) {
    for (const [id, def] of styles) {
      if (def.type && def.type !== 'paragraph') continue;
      if (id.toLowerCase() === 'normal' || (def.name && def.name.trim().toLowerCase() === 'normal')) {
        defaultParagraphStyleId = id;
        break;
      }
    }
  }
  if (!defaultTableStyleId) {
    for (const [id, def] of styles) {
      if (def.type && def.type !== 'table') continue;
      const n = def.name?.trim().toLowerCase();
      if (id.toLowerCase() === 'tablenormal' || n === 'normal table' || n === 'table normal') {
        defaultTableStyleId = id;
        break;
      }
    }
  }

  return { styles, defaults, defaultParagraphStyleId, defaultTableStyleId };
}

export function resolveStyleChain(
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

export function parseNumberingXml(xml: string | null): Map<string, Map<number, NumberingLevel>> {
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
