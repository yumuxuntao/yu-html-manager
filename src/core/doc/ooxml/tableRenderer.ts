// High-fidelity OOXML <w:tbl> renderer with tblGrid/tcW colgroups, tblStyle/tblLook/tblStylePr,
// explicit horizontal-only borders, tcBorders overrides, cell margins, vMerge/gridSpan, and short cell detection.

import {
  type XmlNode,
  findChild,
  findChildren,
  formatCssNum,
  getAttr,
  hexRelativeLuminance,
  isXmlNode,
  parseXmlToggle,
} from './zipAndXml';
import {
  type BorderSpec,
  type RunFormat,
  type StyleDef,
  type TableBordersSpec,
  type TableCellMargin,
  type TableStyleCond,
  type ThemePalette,
  clampNum,
  formatBorderCss,
  mergeRunFormat,
  mergeTableBorders,
  mergeTableCellMargin,
  parseShadingNode,
  parseTableBordersNode,
  parseTableCellMarginNode,
  resolveStyleChain,
} from './themeAndStyles';

export interface TableRenderDeps {
  styles: Map<string, StyleDef>;
  defaultTableStyleId?: string;
  theme: ThemePalette;
  renderBlockContainer: (container: XmlNode, extraRunFmt?: RunFormat) => Promise<string>;
}

interface TblLookFlags {
  firstRow: boolean;
  lastRow: boolean;
  firstCol: boolean;
  lastCol: boolean;
  hBand: boolean;
  vBand: boolean;
}

interface TableCellModel {
  rowIdx: number;
  colIdx: number;
  colSpan: number;
  rowSpan: number;
  isHeader: boolean;
  bgColor?: string;
  vAlign?: 'top' | 'middle' | 'bottom';
  borders?: {
    top?: BorderSpec;
    bottom?: BorderSpec;
    left?: BorderSpec;
    right?: BorderSpec;
  };
  margin?: TableCellMargin;
  isShortCell: boolean;
  html: string;
}

function parseBoolAttr(val: string | undefined): boolean | undefined {
  if (val === undefined) return undefined;
  const v = val.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'off') return false;
  return undefined;
}

function parseTblLook(tblPr: XmlNode | undefined): TblLookFlags {
  const node = findChild(tblPr, 'tblLook');
  if (!node) {
    return {
      firstRow: true,
      lastRow: false,
      firstCol: false,
      lastCol: false,
      hBand: true,
      vBand: false,
    };
  }

  let firstRow = false;
  let lastRow = false;
  let firstCol = false;
  let lastCol = false;
  let hBand = false;
  let vBand = false;

  const valRaw = getAttr(node, 'val');
  if (valRaw && /^[0-9a-fA-F]{1,4}$/.test(valRaw.trim())) {
    const mask = Number.parseInt(valRaw.trim(), 16);
    firstRow = (mask & 0x0020) !== 0;
    lastRow = (mask & 0x0040) !== 0;
    firstCol = (mask & 0x0080) !== 0;
    lastCol = (mask & 0x0100) !== 0;
    hBand = (mask & 0x0200) === 0; // bit means noHBand
    vBand = (mask & 0x0400) === 0; // bit means noVBand
  } else {
    firstRow = true;
    hBand = true;
  }

  const fr = parseBoolAttr(getAttr(node, 'firstRow'));
  if (fr !== undefined) firstRow = fr;
  const lr = parseBoolAttr(getAttr(node, 'lastRow'));
  if (lr !== undefined) lastRow = lr;
  const fc = parseBoolAttr(getAttr(node, 'firstColumn'));
  if (fc !== undefined) firstCol = fc;
  const lc = parseBoolAttr(getAttr(node, 'lastColumn'));
  if (lc !== undefined) lastCol = lc;
  const noHB = parseBoolAttr(getAttr(node, 'noHBand'));
  if (noHB !== undefined) hBand = !noHB;
  const noVB = parseBoolAttr(getAttr(node, 'noVBand'));
  if (noVB !== undefined) vBand = !noVB;

  return { firstRow, lastRow, firstCol, lastCol, hBand, vBand };
}

function stripTagsPlain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function isShortTableCellText(html: string, colSpan: number): boolean {
  if (colSpan !== 1) return false;
  if (/<img\b|<table\b|<div\b/i.test(html)) return false;
  const plain = stripTagsPlain(html);
  if (!plain || plain.length > 5 || /\s/.test(plain)) return false;
  return /[A-Za-z0-9\u4e00-\u9fff]/.test(plain);
}

function getRowTcNodes(tr: XmlNode): XmlNode[] {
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
  return tcNodes;
}

function computeColgroupPercentages(tblNode: XmlNode, rowNodes: XmlNode[]): number[] | null {
  const tblGrid = findChild(tblNode, 'tblGrid');
  if (tblGrid) {
    const colWidths: number[] = [];
    for (const gc of findChildren(tblGrid, 'gridCol')) {
      const raw = getAttr(gc, 'w');
      const w = raw !== undefined ? Number.parseFloat(raw) : NaN;
      if (Number.isFinite(w) && w > 0) {
        colWidths.push(w);
      } else {
        colWidths.length = 0;
        break;
      }
    }
    if (colWidths.length > 0) {
      const sum = colWidths.reduce((s, v) => s + v, 0);
      if (sum > 0) {
        return colWidths.map((w) => Math.round((w / sum) * 10000) / 100);
      }
    }
  }

  // Fallback: inspect first row without gridSpan > 1 for <w:tcW>
  const firstRow = rowNodes[0];
  if (!firstRow) return null;
  const tcs = getRowTcNodes(firstRow);
  if (tcs.length === 0) return null;

  const entries: Array<{ val: number; type: string }> = [];
  for (const tc of tcs) {
    const tcPr = findChild(tc, 'tcPr');
    const gridSpanRaw = getAttr(findChild(tcPr, 'gridSpan'), 'val');
    if (gridSpanRaw && Number.parseInt(gridSpanRaw, 10) > 1) return null;
    const tcW = findChild(tcPr, 'tcW');
    if (!tcW) return null;
    const type = (getAttr(tcW, 'type') ?? 'dxa').trim().toLowerCase();
    const val = Number.parseFloat(getAttr(tcW, 'w') ?? '');
    if (!Number.isFinite(val) || val <= 0 || (type !== 'dxa' && type !== 'pct')) {
      return null;
    }
    entries.push({ val, type });
  }

  if (entries.every((e) => e.type === 'pct')) {
    const pcts = entries.map((e) => Math.round((e.val / 50) * 100) / 100);
    const total = pcts.reduce((s, v) => s + v, 0);
    if (total > 20 && total <= 105) {
      return pcts;
    }
  }
  if (entries.every((e) => e.type === 'dxa')) {
    const sum = entries.reduce((s, e) => s + e.val, 0);
    if (sum > 0) {
      return entries.map((e) => Math.round((e.val / sum) * 10000) / 100);
    }
  }
  return null;
}

function mergeStyleCond(
  base: TableStyleCond,
  next: TableStyleCond | undefined
): TableStyleCond {
  if (!next) return base;
  return {
    rPr: next.rPr ? mergeRunFormat(base.rPr ?? {}, next.rPr) : base.rPr,
    tcShdBg: next.tcShdBg !== undefined ? next.tcShdBg : base.tcShdBg,
    tcBorders: mergeTableBorders(base.tcBorders, next.tcBorders),
    tcMar: mergeTableCellMargin(base.tcMar, next.tcMar),
    vAlign: next.vAlign ?? base.vAlign,
  };
}

function resolveCellStyleCond(
  tblStylePrs: Record<string, TableStyleCond>,
  tblLook: TblLookFlags,
  cell: { rowIdx: number; colIdx: number; colSpan: number; rowSpan: number; isHeader: boolean },
  numRows: number,
  numCols: number
): TableStyleCond {
  let acc: TableStyleCond = mergeStyleCond({}, tblStylePrs['wholeTable']);

  if (tblLook.hBand) {
    const dataRowIdx = tblLook.firstRow ? cell.rowIdx - 1 : cell.rowIdx;
    if (dataRowIdx >= 0) {
      const bandKey = dataRowIdx % 2 === 0 ? 'band1Horz' : 'band2Horz';
      acc = mergeStyleCond(acc, tblStylePrs[bandKey]);
    }
  }
  if (tblLook.vBand) {
    const dataColIdx = tblLook.firstCol ? cell.colIdx - 1 : cell.colIdx;
    if (dataColIdx >= 0) {
      const bandKey = dataColIdx % 2 === 0 ? 'band1Vert' : 'band2Vert';
      acc = mergeStyleCond(acc, tblStylePrs[bandKey]);
    }
  }
  if (tblLook.firstCol && cell.colIdx === 0) {
    acc = mergeStyleCond(acc, tblStylePrs['firstCol']);
  }
  if (tblLook.lastCol && cell.colIdx + cell.colSpan >= numCols) {
    acc = mergeStyleCond(acc, tblStylePrs['lastCol']);
  }
  if (tblLook.lastRow && cell.rowIdx + cell.rowSpan >= numRows) {
    acc = mergeStyleCond(acc, tblStylePrs['lastRow']);
  }
  if (tblLook.firstRow && (cell.rowIdx === 0 || cell.isHeader)) {
    acc = mergeStyleCond(acc, tblStylePrs['firstRow']);
  }
  // Corner overrides (per ECMA-376 §17.7.6.6)
  if (tblLook.firstRow && tblLook.firstCol && cell.rowIdx === 0 && cell.colIdx === 0) {
    acc = mergeStyleCond(acc, tblStylePrs['nwCell']);
  }
  if (tblLook.firstRow && tblLook.lastCol && cell.rowIdx === 0 && cell.colIdx + cell.colSpan >= numCols) {
    acc = mergeStyleCond(acc, tblStylePrs['neCell']);
  }
  if (tblLook.lastRow && tblLook.firstCol && cell.rowIdx + cell.rowSpan >= numRows && cell.colIdx === 0) {
    acc = mergeStyleCond(acc, tblStylePrs['swCell']);
  }
  if (tblLook.lastRow && tblLook.lastCol && cell.rowIdx + cell.rowSpan >= numRows && cell.colIdx + cell.colSpan >= numCols) {
    acc = mergeStyleCond(acc, tblStylePrs['seCell']);
  }

  return acc;
}

export async function renderTableNode(deps: TableRenderDeps, tblNode: XmlNode): Promise<string> {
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

  const tblPr = findChild(tblNode, 'tblPr');
  const tblStyleId = getAttr(findChild(tblPr, 'tblStyle'), 'val') ?? deps.defaultTableStyleId;
  const tblStyleChain = resolveStyleChain(tblStyleId, deps.styles).reverse();
  const tblLook = parseTblLook(tblPr);

  let inheritedTblBorders: TableBordersSpec | undefined;
  let inheritedTblCellMar: TableCellMargin | undefined;
  let inheritedTblShd: string | undefined;
  let tblStylePrs: Record<string, TableStyleCond> = {};

  for (const def of tblStyleChain) {
    inheritedTblBorders = mergeTableBorders(inheritedTblBorders, def.tblBorders);
    inheritedTblCellMar = mergeTableCellMargin(inheritedTblCellMar, def.tblCellMar);
    if (def.tblShdBg !== undefined) {
      inheritedTblShd = def.tblShdBg ?? undefined;
    }
    if (def.tblStylePrs) {
      const next: Record<string, TableStyleCond> = { ...tblStylePrs };
      for (const [k, cond] of Object.entries(def.tblStylePrs)) {
        next[k] = mergeStyleCond(next[k] ?? {}, cond);
      }
      tblStylePrs = next;
    }
  }

  const directTblBorders = parseTableBordersNode(findChild(tblPr, 'tblBorders'), deps.theme);
  const directTblCellMar = parseTableCellMarginNode(findChild(tblPr, 'tblCellMar'));
  const directTblShd = parseShadingNode(findChild(tblPr, 'shd'), deps.theme);

  const effectiveTblBorders = mergeTableBorders(inheritedTblBorders, directTblBorders);
  const effectiveTblCellMar = mergeTableCellMargin(inheritedTblCellMar, directTblCellMar);
  const effectiveTblShd =
    directTblShd !== undefined
      ? directTblShd && directTblShd !== '#ffffff'
        ? directTblShd
        : undefined
      : inheritedTblShd;

  const colPcts = computeColgroupPercentages(tblNode, rowNodes);
  let hasExplicitBorders = effectiveTblBorders !== undefined;

  const rows: Array<{ isHeaderRow: boolean; cells: TableCellModel[] }> = [];
  const activeVMerge = new Map<number, TableCellModel>();
  let inLeadingHeaderSection = true;
  let maxCols = 0;

  // Store raw tcPr border overrides alongside each cell for second-pass border resolution once numRows/numCols known.
  const cellMetaList: Array<{
    cell: TableCellModel;
    directTcBorders?: TableBordersSpec;
    directTcShd?: string | null;
    directTcMar?: TableCellMargin;
    tcNode: XmlNode;
  }> = [];

  for (const tr of rowNodes) {
    const trPr = findChild(tr, 'trPr');
    const isHeaderRow = parseXmlToggle(findChild(trPr, 'tblHeader')) === true;

    // Prevent rowspan from crossing the <thead> -> <tbody> boundary
    if (inLeadingHeaderSection && !isHeaderRow) {
      inLeadingHeaderSection = false;
      activeVMerge.clear();
    }

    const tcNodes = getRowTcNodes(tr);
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

      const directTcBorders = parseTableBordersNode(findChild(tcPr, 'tcBorders'), deps.theme);
      if (directTcBorders) hasExplicitBorders = true;

      const directTcShd = parseShadingNode(findChild(tcPr, 'shd'), deps.theme);
      const directTcMar = parseTableCellMarginNode(findChild(tcPr, 'tcMar'));
      const vAlignRaw = getAttr(findChild(tcPr, 'vAlign'), 'val')?.toLowerCase();
      const vAlign =
        vAlignRaw === 'center'
          ? 'middle'
          : vAlignRaw === 'bottom'
            ? 'bottom'
            : vAlignRaw === 'top'
              ? 'top'
              : undefined;

      const cell: TableCellModel = {
        rowIdx: rows.length,
        colIdx,
        colSpan,
        rowSpan: 1,
        isHeader: inLeadingHeaderSection && isHeaderRow,
        bgColor: directTcShd && directTcShd !== '#ffffff' ? directTcShd : undefined,
        vAlign,
        margin: directTcMar,
        isShortCell: false,
        html: '&nbsp;',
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

      cellMetaList.push({ cell, directTcBorders, directTcShd, directTcMar, tcNode: tc });
      rowCells.push(cell);
      colIdx += colSpan;
    }

    if (colIdx > maxCols) maxCols = colIdx;

    if (rowCells.length > 0) {
      for (const origin of pendingRowSpanOrigins) {
        origin.rowSpan += 1;
      }
      rows.push({ isHeaderRow: inLeadingHeaderSection && isHeaderRow, cells: rowCells });
    }
  }

  if (rows.length === 0) return '';

  const numRows = rows.length;
  const numCols = Math.max(1, maxCols);

  // Second pass: apply tblStylePr conditional formatting, render cell blocks, and resolve exact cell borders.
  for (const meta of cellMetaList) {
    const { cell, directTcBorders, directTcShd, directTcMar, tcNode } = meta;
    const cond = resolveCellStyleCond(tblStylePrs, tblLook, cell, numRows, numCols);

    if (cond.tcBorders) hasExplicitBorders = true;

    const cellHtml = await deps.renderBlockContainer(tcNode, cond.rPr);
    cell.html = cellHtml || '&nbsp;';
    cell.isShortCell = isShortTableCellText(cell.html, cell.colSpan);

    if (!cell.bgColor) {
      const condBg = cond.tcShdBg && cond.tcShdBg !== '#ffffff' ? cond.tcShdBg : undefined;
      if (directTcShd === null || directTcShd === '#ffffff') {
        cell.bgColor = undefined;
      } else if (cond.tcShdBg === null) {
        cell.bgColor = undefined;
      } else {
        cell.bgColor = condBg ?? effectiveTblShd;
      }
    }
    if (!cell.vAlign && cond.vAlign) {
      cell.vAlign = cond.vAlign;
    }
    cell.margin = mergeTableCellMargin(
      mergeTableCellMargin(effectiveTblCellMar, cond.tcMar),
      directTcMar
    );

    if (effectiveTblBorders || cond.tcBorders || directTcBorders) {
      const isTopEdge = cell.rowIdx === 0;
      const isBottomEdge = cell.rowIdx + cell.rowSpan >= numRows;
      const isLeftEdge = cell.colIdx === 0;
      const isRightEdge = cell.colIdx + cell.colSpan >= numCols;

      const baseTop = isTopEdge ? effectiveTblBorders?.top : effectiveTblBorders?.insideH;
      const baseBottom = isBottomEdge ? effectiveTblBorders?.bottom : effectiveTblBorders?.insideH;
      const baseLeft = isLeftEdge ? effectiveTblBorders?.left : effectiveTblBorders?.insideV;
      const baseRight = isRightEdge ? effectiveTblBorders?.right : effectiveTblBorders?.insideV;

      const condTop = isTopEdge ? cond.tcBorders?.top : (cond.tcBorders?.top ?? cond.tcBorders?.insideH);
      const condBottom = isBottomEdge ? cond.tcBorders?.bottom : (cond.tcBorders?.bottom ?? cond.tcBorders?.insideH);
      const condLeft = isLeftEdge ? cond.tcBorders?.left : (cond.tcBorders?.left ?? cond.tcBorders?.insideV);
      const condRight = isRightEdge ? cond.tcBorders?.right : (cond.tcBorders?.right ?? cond.tcBorders?.insideV);

      const resolvedTop = directTcBorders?.top ?? condTop ?? baseTop;
      const resolvedBottom = directTcBorders?.bottom ?? condBottom ?? baseBottom;
      const resolvedLeft = directTcBorders?.left ?? condLeft ?? baseLeft;
      const resolvedRight = directTcBorders?.right ?? condRight ?? baseRight;

      cell.borders = {
        top: resolvedTop,
        bottom: resolvedBottom,
        left: resolvedLeft,
        right: resolvedRight,
      };
    }
  }

  // Also check if tblStylePr itself had borders even though tblBorders didn't
  const renderRowHtml = (cells: TableCellModel[]): string => {
    const tds = cells
      .map((cell) => {
        const tag = cell.isHeader ? 'th' : 'td';
        const attrs: string[] = [];
        if (cell.colSpan > 1) attrs.push(`colspan="${cell.colSpan}"`);
        if (cell.rowSpan > 1) attrs.push(`rowspan="${cell.rowSpan}"`);
        if (cell.isShortCell) attrs.push('class="hv-cell-short"');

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
        if (hasExplicitBorders && cell.borders) {
          const sides: Array<['top' | 'right' | 'bottom' | 'left', BorderSpec | undefined]> = [
            ['top', cell.borders.top],
            ['right', cell.borders.right],
            ['bottom', cell.borders.bottom],
            ['left', cell.borders.left],
          ];
          for (const [side, spec] of sides) {
            if (spec) {
              styles.push(`border-${side}:${formatBorderCss(spec)}`);
            } else if (effectiveTblBorders) {
              styles.push(`border-${side}:none`);
            }
          }
        }
        if (cell.margin) {
          const t = cell.margin.topPx;
          const r = cell.margin.rightPx;
          const b = cell.margin.bottomPx;
          const l = cell.margin.leftPx;
          if (t !== undefined && r !== undefined && b !== undefined && l !== undefined) {
            styles.push(
              `padding:${formatCssNum(t, 1)}px ${formatCssNum(r, 1)}px ${formatCssNum(b, 1)}px ${formatCssNum(l, 1)}px`
            );
          } else {
            if (t !== undefined) styles.push(`padding-top:${formatCssNum(t, 1)}px`);
            if (r !== undefined) styles.push(`padding-right:${formatCssNum(r, 1)}px`);
            if (b !== undefined) styles.push(`padding-bottom:${formatCssNum(b, 1)}px`);
            if (l !== undefined) styles.push(`padding-left:${formatCssNum(l, 1)}px`);
          }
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
  if (colPcts && colPcts.length === numCols) {
    const colsHtml = colPcts
      .map((pct) => `<col style="width:${formatCssNum(clampNum(pct, 1, 100), 2)}%" />`)
      .join('');
    tableInner += `<colgroup>${colsHtml}</colgroup>`;
  }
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

  const tblClasses = hasExplicitBorders ? 'hv-doc-table hv-tbl-explicit-borders' : 'hv-doc-table';
  return `<div class="hv-table-wrap"><table class="${tblClasses}">${tableInner}</table></div>`;
}
