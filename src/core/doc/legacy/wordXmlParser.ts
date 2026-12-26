import { base64ToBytes } from '../format';
import {
  MAX_EMBEDDED_IMAGES,
  MAX_SINGLE_IMAGE_BYTES,
  MAX_TOTAL_IMAGES_BYTES,
  escapeHtml,
  imageBytesToDataUrl,
  sanitizeCssColor,
  sanitizeHref,
} from './shared';

export function looksLikeWordXml(head: string): boolean {
  // Never hijack Word-exported HTML documents (which embed <w:WordDocument> inside MSO conditional comments)
  if (/<!doctype\s+html\b|<html[\s>]|<body[\s>]/i.test(head)) {
    return false;
  }
  return (
    /mso-application\s+progid\s*=\s*["']Word\.Document["']/i.test(head) ||
    /<w:wordDocument\b/i.test(head) ||
    (/<\?xml\b/i.test(head) && /schemas\.microsoft\.com\/office\/word\/2003\/wordml/i.test(head))
  );
}

function getLocalName(node: Element): string {
  return (node.localName || node.nodeName.replace(/^[^:]+:/, '')).toLowerCase();
}

function getAttr(el: Element, localName: string): string | null {
  const direct = el.getAttribute(`w:${localName}`) ?? el.getAttribute(localName);
  if (direct !== null) return direct;
  const target = localName.toLowerCase();
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const lname = (attr.localName || attr.name.replace(/^[^:]+:/, '')).toLowerCase();
    if (lname === target) return attr.value;
  }
  return null;
}

function isToggleOn(el: Element | undefined): boolean {
  if (!el) return false;
  const val = getAttr(el, 'val')?.trim().toLowerCase();
  if (!val) return true;
  return val !== 'off' && val !== '0' && val !== 'false' && val !== 'none';
}

function headingLevelFromVal(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const m = /^(?:heading|标题)\s*([1-6])$/i.exec(trimmed);
  if (m?.[1]) return Number(m[1]);
  if (/^[1-6]$/.test(trimmed)) return Number(trimmed);
  if (/^(?:title|主标题|文档标题)$/i.test(trimmed)) return 1;
  if (/^(?:subtitle|副标题)$/i.test(trimmed)) return 2;
  return 0;
}

function mimeFromBinName(name: string): string | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.webp')) return 'image/webp';
  return undefined;
}

interface XmlTableCell {
  html: string;
  colspan: number;
  rowspan: number;
  vMerge: 'none' | 'restart' | 'continue';
  skipped: boolean;
  isHeader: boolean;
}

export function parseWordXmlText(xmlText: string): {
  bodyHtml: string;
  plainText: string;
  title?: string;
} {
  const htmlBlocks: string[] = [];
  const plainLines: string[] = [];
  let firstHeading: string | undefined;

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlText, 'application/xml');
      const hasError = doc.getElementsByTagName('parsererror').length > 0;
      if (!hasError && doc.documentElement) {
        // 1) Pre-index <w:styles> to map styleId -> heading level
        const styleHeadingMap = new Map<string, number>();
        for (const el of Array.from(doc.documentElement.getElementsByTagName('*'))) {
          if (getLocalName(el) !== 'style') continue;
          const styleId = getAttr(el, 'styleId')?.trim();
          if (!styleId) continue;
          let level = headingLevelFromVal(styleId);
          for (const child of Array.from(el.children)) {
            const cn = getLocalName(child);
            if (cn === 'name') {
              const nameVal = getAttr(child, 'val') ?? '';
              const nl = headingLevelFromVal(nameVal);
              if (nl > 0) level = nl;
            } else if (cn === 'ppr') {
              const outlineEl = Array.from(child.children).find(
                (c) => getLocalName(c) === 'outlinelvl'
              );
              if (outlineEl) {
                const ov = Number(getAttr(outlineEl, 'val'));
                if (Number.isInteger(ov) && ov >= 0 && ov <= 5) level = ov + 1;
              }
            }
          }
          if (level > 0) styleHeadingMap.set(styleId.toLowerCase(), level);
        }

        // 2) Pre-index <w:binData> embedded Base64 images with strict size caps
        const binDataMap = new Map<string, string>();
        let totalImageBytes = 0;
        let imageCount = 0;

        const registerBinDataEl = (binEl: Element): string | null => {
          const rawName = getAttr(binEl, 'name')?.trim() ?? '';
          if (rawName && binDataMap.has(rawName)) {
            return binDataMap.get(rawName) ?? null;
          }
          if (imageCount >= MAX_EMBEDDED_IMAGES) return null;
          const b64 = (binEl.textContent ?? '').replace(/\s+/g, '');
          if (!b64) return null;
          const estBytes = Math.floor((b64.length * 3) / 4);
          if (estBytes > MAX_SINGLE_IMAGE_BYTES || totalImageBytes + estBytes > MAX_TOTAL_IMAGES_BYTES) {
            return null;
          }
          try {
            const rawBytes = base64ToBytes(b64);
            const dataUrl = imageBytesToDataUrl(rawBytes, mimeFromBinName(rawName));
            if (!dataUrl) return null;
            totalImageBytes += rawBytes.byteLength;
            imageCount++;
            if (rawName) {
              binDataMap.set(rawName, dataUrl);
              binDataMap.set(rawName.toLowerCase(), dataUrl);
            }
            return dataUrl;
          } catch {
            return null;
          }
        };

        for (const el of Array.from(doc.documentElement.getElementsByTagName('*'))) {
          if (getLocalName(el) === 'bindata') {
            registerBinDataEl(el);
          }
        }

        const renderPictImages = (pictEl: Element): string => {
          const imgs: string[] = [];
          const usedUrls = new Set<string>();

          // Register any inline <w:binData> inside <w:pict>
          for (const child of Array.from(pictEl.getElementsByTagName('*'))) {
            if (getLocalName(child) === 'bindata') {
              registerBinDataEl(child);
            }
          }

          // Match <v:imagedata src="wordml://..." />
          for (const child of Array.from(pictEl.getElementsByTagName('*'))) {
            if (getLocalName(child) === 'imagedata') {
              const src = (getAttr(child, 'src') ?? getAttr(child, 'href') ?? '').trim();
              const url = binDataMap.get(src) ?? binDataMap.get(src.toLowerCase());
              if (url && !usedUrls.has(url)) {
                usedUrls.add(url);
                imgs.push(`<img src="${escapeHtml(url)}" alt="文档图片" />`);
              }
            }
          }

          // Fallback: if <w:pict> had a direct <w:binData> without <v:imagedata>
          if (imgs.length === 0) {
            for (const child of Array.from(pictEl.children)) {
              if (getLocalName(child) === 'bindata') {
                const name = getAttr(child, 'name')?.trim() ?? '';
                const url = binDataMap.get(name) ?? binDataMap.get(name.toLowerCase());
                if (url && !usedUrls.has(url)) {
                  usedUrls.add(url);
                  imgs.push(`<img src="${escapeHtml(url)}" alt="文档图片" />`);
                }
              }
            }
          }

          return imgs.join('');
        };

        const renderRun = (rEl: Element, inHeading: boolean): { html: string; plain: string } => {
          let bold = false;
          let italic = false;
          let underline = false;
          let strike = false;
          let fontSizePt = 0;
          let color: string | null = null;
          let vertAlign: 'sup' | 'sub' | null = null;

          const rPr = Array.from(rEl.children).find((c) => getLocalName(c) === 'rpr');
          if (rPr) {
            for (const prop of Array.from(rPr.children)) {
              const pname = getLocalName(prop);
              if (pname === 'b' || pname === 'b-cs') {
                bold = isToggleOn(prop);
              } else if (pname === 'i' || pname === 'i-cs') {
                italic = isToggleOn(prop);
              } else if (pname === 'u') {
                underline = isToggleOn(prop);
              } else if (pname === 'strike' || pname === 'dstrike') {
                strike = isToggleOn(prop);
              } else if (pname === 'sz') {
                const halfPt = Number(getAttr(prop, 'val'));
                if (Number.isFinite(halfPt) && halfPt >= 8 && halfPt <= 240) {
                  fontSizePt = halfPt / 2;
                }
              } else if (pname === 'color') {
                const val = getAttr(prop, 'val') ?? '';
                if (val.toLowerCase() !== 'auto') {
                  const safe = sanitizeCssColor(val);
                  if (safe && safe !== '#000000') color = safe;
                }
              } else if (pname === 'vertalign') {
                const v = (getAttr(prop, 'val') ?? '').toLowerCase();
                if (v === 'superscript') vertAlign = 'sup';
                else if (v === 'subscript') vertAlign = 'sub';
              }
            }
          }

          let innerHtml = '';
          let plainOut = '';

          for (const child of Array.from(rEl.children)) {
            const cn = getLocalName(child);
            if (cn === 'rpr' || cn === 'instrtext' || cn === 'deltext' || cn === 'bindata') {
              continue;
            }
            if (cn === 't') {
              const t = child.textContent ?? '';
              innerHtml += escapeHtml(t);
              plainOut += t;
            } else if (cn === 'br' || cn === 'cr') {
              innerHtml += '<br />';
              plainOut += '\n';
            } else if (cn === 'tab') {
              innerHtml += '    ';
              plainOut += ' ';
            } else if (cn === 'pict' || cn === 'drawing') {
              innerHtml += renderPictImages(child);
            }
          }

          if (!innerHtml) return { html: '', plain: plainOut };

          // Don't wrap standalone <img> in inline text tags
          if (!plainOut && innerHtml.includes('<img ')) {
            return { html: innerHtml, plain: '' };
          }

          let styled = innerHtml;
          const css: string[] = [];
          if (!inHeading && fontSizePt > 0 && (fontSizePt <= 9.5 || fontSizePt >= 13.5)) {
            css.push(`font-size:${Math.max(9, Math.min(36, fontSizePt))}pt`);
          }
          if (color) css.push(`color:${color}`);

          if (vertAlign === 'sup') styled = `<sup>${styled}</sup>`;
          else if (vertAlign === 'sub') styled = `<sub>${styled}</sub>`;
          if (strike) styled = `<s>${styled}</s>`;
          if (underline) styled = `<u>${styled}</u>`;
          if (italic) styled = `<em>${styled}</em>`;
          if (bold && !inHeading) styled = `<strong>${styled}</strong>`;
          if (css.length > 0) styled = `<span style="${css.join(';')}">${styled}</span>`;

          return { html: styled, plain: plainOut };
        };

        const extractParagraph = (
          pEl: Element,
          inTable = false
        ): { html: string; plain: string; headingLevel: number; align: string } => {
          let headingLevel = 0;
          let align = 'left';

          const pPr = Array.from(pEl.children).find((c) => getLocalName(c) === 'ppr');
          if (pPr) {
            for (const prop of Array.from(pPr.children)) {
              const pname = getLocalName(prop);
              if (pname === 'pstyle') {
                const val = (getAttr(prop, 'val') ?? '').trim();
                const direct = headingLevelFromVal(val);
                if (direct > 0) headingLevel = direct;
                else if (styleHeadingMap.has(val.toLowerCase())) {
                  headingLevel = styleHeadingMap.get(val.toLowerCase()) ?? 0;
                }
              } else if (pname === 'outlinelvl') {
                const ov = Number(getAttr(prop, 'val'));
                if (Number.isInteger(ov) && ov >= 0 && ov <= 5) headingLevel = ov + 1;
              } else if (pname === 'jc') {
                const jc = (getAttr(prop, 'val') ?? '').toLowerCase();
                if (jc === 'center') align = 'center';
                else if (jc === 'right') align = 'right';
                else if (jc === 'both' || jc === 'distribute') align = 'justify';
              }
            }
          }

          if (inTable) headingLevel = 0;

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
              local === 'bindata'
            ) {
              return;
            }
            if (local === 'r') {
              const r = renderRun(el, headingLevel > 0);
              htmlOut += r.html;
              plainOut += r.plain;
              return;
            }
            if (local === 'hlink' || local === 'hyperlink') {
              const dest = getAttr(el, 'dest') ?? '';
              const safeHref = sanitizeHref(dest);
              let linkHtml = '';
              let linkPlain = '';
              const collectLinkRuns = (node: Element) => {
                for (const child of Array.from(node.children)) {
                  const cn = getLocalName(child);
                  if (cn === 'r') {
                    const r = renderRun(child, headingLevel > 0);
                    linkHtml += r.html;
                    linkPlain += r.plain;
                  } else if (cn !== 'rpr' && cn !== 'ppr' && cn !== 'instrtext' && cn !== 'deltext') {
                    collectLinkRuns(child);
                  }
                }
              };
              collectLinkRuns(el);
              if (safeHref && linkHtml) {
                htmlOut += `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${linkHtml}</a>`;
              } else {
                htmlOut += linkHtml;
              }
              plainOut += linkPlain;
              return;
            }
            if (local === 'pict' || local === 'drawing') {
              htmlOut += renderPictImages(el);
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
            align,
          };
        };

        const extractTable = (tblEl: Element) => {
          const gridRows: XmlTableCell[][] = [];

          const walkRows = (container: Element) => {
            for (const child of Array.from(container.children)) {
              const local = getLocalName(child);
              if (local === 'tr') {
                const trPr = Array.from(child.children).find((c) => getLocalName(c) === 'trpr');
                const isHeaderRow = Boolean(
                  trPr && Array.from(trPr.children).some((c) => getLocalName(c) === 'tblheader')
                );
                const rowCells: XmlTableCell[] = [];

                for (const cellEl of Array.from(child.children)) {
                  if (getLocalName(cellEl) !== 'tc') continue;
                  let colspan = 1;
                  let vMerge: XmlTableCell['vMerge'] = 'none';

                  const tcPr = Array.from(cellEl.children).find((c) => getLocalName(c) === 'tcpr');
                  if (tcPr) {
                    for (const prop of Array.from(tcPr.children)) {
                      const pname = getLocalName(prop);
                      if (pname === 'gridspan') {
                        const span = Number(getAttr(prop, 'val'));
                        if (Number.isInteger(span) && span > 1 && span <= 64) {
                          colspan = span;
                        }
                      } else if (pname === 'vmerge') {
                        const val = (getAttr(prop, 'val') ?? '').toLowerCase();
                        vMerge = val === 'restart' ? 'restart' : 'continue';
                      }
                    }
                  }

                  const cellParts: string[] = [];
                  for (const tcChild of Array.from(cellEl.children)) {
                    const tcLocal = getLocalName(tcChild);
                    if (tcLocal === 'p') {
                      const p = extractParagraph(tcChild, true);
                      if (p.html) cellParts.push(p.html);
                      if (p.plain) plainLines.push(p.plain);
                    }
                  }

                  rowCells.push({
                    html: cellParts.join('<br />'),
                    colspan,
                    rowspan: 1,
                    vMerge,
                    skipped: false,
                    isHeader: isHeaderRow,
                  });
                }

                if (rowCells.length > 0) {
                  gridRows.push(rowCells);
                }
              } else if (local === 'tblgrid' || local === 'tblpr') {
                continue;
              } else {
                walkRows(child);
              }
            }
          };

          walkRows(tblEl);
          if (gridRows.length === 0) return;

          // Resolve vertical merges (w:vMerge) across column positions (deduplicated per row)
          const activeVMergeByCol = new Map<number, XmlTableCell>();
          for (const row of gridRows) {
            const incrementedThisRow = new Set<XmlTableCell>();
            let colIdx = 0;
            for (const cell of row) {
              if (cell.vMerge === 'restart') {
                for (let c = colIdx; c < colIdx + cell.colspan; c++) {
                  activeVMergeByCol.set(c, cell);
                }
              } else if (cell.vMerge === 'continue') {
                const anchor = activeVMergeByCol.get(colIdx);
                if (anchor) {
                  if (!incrementedThisRow.has(anchor)) {
                    anchor.rowspan++;
                    incrementedThisRow.add(anchor);
                  }
                  cell.skipped = true;
                }
              } else {
                for (let c = colIdx; c < colIdx + cell.colspan; c++) {
                  activeVMergeByCol.delete(c);
                }
              }
              colIdx += cell.colspan;
            }
          }

          const rowsHtml = gridRows
            .map((row) => {
              const cellsHtml = row
                .filter((cell) => !cell.skipped)
                .map((cell) => {
                  const tag = cell.isHeader ? 'th' : 'td';
                  const attrs: string[] = [];
                  if (cell.colspan > 1) attrs.push(`colspan="${cell.colspan}"`);
                  if (cell.rowspan > 1) attrs.push(`rowspan="${cell.rowspan}"`);
                  const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
                  return `<${tag}${attrStr}>${cell.html || '&nbsp;'}</${tag}>`;
                })
                .join('');
              return `<tr>${cellsHtml}</tr>`;
            })
            .join('');

          htmlBlocks.push(`<div class="hv-table-wrap"><table><tbody>${rowsHtml}</tbody></table></div>`);
        };

        const walkBlocks = (container: Element) => {
          for (const child of Array.from(container.children)) {
            const local = getLocalName(child);
            if (local === 'p') {
              const p = extractParagraph(child, false);
              if (p.html) {
                const alignAttr =
                  p.align && p.align !== 'left' ? ` style="text-align:${p.align}"` : '';
                if (p.headingLevel >= 1 && p.headingLevel <= 6) {
                  htmlBlocks.push(`<h${p.headingLevel}${alignAttr}>${p.html}</h${p.headingLevel}>`);
                  if (!firstHeading && p.plain) firstHeading = p.plain.slice(0, 120);
                } else {
                  htmlBlocks.push(`<p${alignAttr}>${p.html}</p>`);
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
