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

const PAGE_BREAK_HTML = '<div class="hv-page-break" data-kind="explicit"></div>';
const TAB_SENTINEL = '\uE000HV_TAB\uE001';
const PAGE_BREAK_SENTINEL = '\uE000HV_PBRK\uE001';
const TOC_RIGHT_TEXT_RE =
  /^(?:\d{1,5}|[ivxlcdm]{1,7}|[A-Z]-\d{1,4}|第?\s*\d{1,4}\s*页?)$/i;

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function stripSentinelChars(text: string): string {
  return text.replace(/[\uE000\uE001]/g, '');
}

function splitHtmlAtLastMarkerBalanced(
  html: string,
  marker: string
): { left: string; right: string } | null {
  const idx = html.lastIndexOf(marker);
  if (idx < 0) return null;
  const rawLeft = html.slice(0, idx);
  const rawRight = html.slice(idx + marker.length);

  const openStack: Array<{ name: string; openTag: string }> = [];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*?)?(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(rawLeft)) !== null) {
    const isClose = m[1] === '/';
    const name = m[2].toLowerCase();
    const isSelfClosing = m[4] === '/' || VOID_HTML_TAGS.has(name);
    if (isClose) {
      for (let k = openStack.length - 1; k >= 0; k--) {
        if (openStack[k].name === name) {
          openStack.splice(k, 1);
          break;
        }
      }
    } else if (!isSelfClosing) {
      openStack.push({ name, openTag: m[0] });
    }
  }

  let closing = '';
  for (let k = openStack.length - 1; k >= 0; k--) {
    closing += `</${openStack[k].name}>`;
  }
  let reopening = '';
  for (let k = 0; k < openStack.length; k++) {
    reopening += openStack[k].openTag;
  }

  return {
    left: rawLeft + closing,
    right: reopening + rawRight,
  };
}

type BorderCssStyle = 'solid' | 'dashed' | 'dotted' | 'double';

interface XmlBorder {
  none: boolean;
  style: BorderCssStyle;
  widthPx: number;
  color: string;
}

interface XmlBorders {
  top?: XmlBorder;
  bottom?: XmlBorder;
  left?: XmlBorder;
  right?: XmlBorder;
  insideH?: XmlBorder;
  insideV?: XmlBorder;
}

interface XmlTableCell {
  html: string;
  colspan: number;
  rowspan: number;
  colStart: number;
  vMerge: 'none' | 'restart' | 'continue';
  skipped: boolean;
  isHeader: boolean;
  borders?: XmlBorders;
  bgColor?: string;
  vAlign?: 'top' | 'middle' | 'bottom';
}

function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function twipsToPx(twips: number): number {
  return Math.round((twips / 15) * 10) / 10;
}

function parseXmlBorderEl(el: Element): XmlBorder | null {
  const rawVal = (getAttr(el, 'val') ?? '').trim().toLowerCase();
  if (!rawVal) return null;
  if (rawVal === 'none' || rawVal === 'nil') {
    return { none: true, style: 'solid', widthPx: 0, color: '#334155' };
  }
  let style: BorderCssStyle = 'solid';
  if (rawVal === 'double' || rawVal === 'triple' || rawVal.includes('double')) {
    style = 'double';
  } else if (rawVal === 'dotted') {
    style = 'dotted';
  } else if (rawVal.includes('dash') || rawVal.includes('dot')) {
    style = 'dashed';
  }

  const rawSz = Number(getAttr(el, 'sz'));
  const szEighths = Number.isFinite(rawSz) && rawSz > 0 ? rawSz : 6;
  const widthPx = Math.max(
    0.75,
    Math.min(8, Math.round(((szEighths / 8) * (96 / 72)) * 10) / 10)
  );

  const rawColor = (getAttr(el, 'color') ?? '').trim();
  const color =
    rawColor && rawColor.toLowerCase() !== 'auto'
      ? sanitizeCssColor(rawColor) ?? '#334155'
      : '#334155';

  return { none: false, style, widthPx, color };
}

function parseXmlBordersContainer(container: Element): XmlBorders {
  const res: XmlBorders = {};
  for (const child of Array.from(container.children)) {
    const cn = getLocalName(child);
    const parsed = parseXmlBorderEl(child);
    if (!parsed) continue;
    if (cn === 'top') res.top = parsed;
    else if (cn === 'bottom') res.bottom = parsed;
    else if (cn === 'left' || cn === 'start') res.left = parsed;
    else if (cn === 'right' || cn === 'end') res.right = parsed;
    else if (cn === 'insideh') res.insideH = parsed;
    else if (cn === 'insidev') res.insideV = parsed;
  }
  return res;
}

function formatXmlBorderCss(b: XmlBorder): string {
  if (b.none) return 'none';
  const safeStyle: BorderCssStyle =
    b.style === 'dashed' || b.style === 'dotted' || b.style === 'double' ? b.style : 'solid';
  const safeWidth = Math.max(0.75, Math.min(8, Number.isFinite(b.widthPx) ? b.widthPx : 1));
  const safeColor = sanitizeCssColor(b.color) ?? '#334155';
  return `${safeWidth}px ${safeStyle} ${safeColor}`;
}

function parseXmlShdFill(el: Element): string | null {
  const val = (getAttr(el, 'val') ?? '').trim().toLowerCase();
  if (val === 'nil') return null;
  const fill = (getAttr(el, 'fill') ?? '').trim();
  if (!fill || fill.toLowerCase() === 'auto') return null;
  const safe = sanitizeCssColor(fill);
  if (!safe || safe === '#ffffff' || safe === '#fff') return null;
  return safe;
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

          const wrapFormattedText = (rawHtmlPiece: string): string => {
            if (!rawHtmlPiece) return '';
            let styled = rawHtmlPiece;
            const css: string[] = [];
            if (!inHeading && fontSizePt > 0 && (fontSizePt <= 9.5 || fontSizePt >= 13.5)) {
              const clampedPt = Math.max(9, Math.min(36, Math.round(fontSizePt * 10) / 10));
              css.push(`--hv-fs-pt:${clampedPt}`);
            }
            if (color) css.push(`color:${color}`);

            if (vertAlign === 'sup') styled = `<sup>${styled}</sup>`;
            else if (vertAlign === 'sub') styled = `<sub>${styled}</sub>`;
            if (strike) styled = `<s>${styled}</s>`;
            if (underline) styled = `<u>${styled}</u>`;
            if (italic) styled = `<em>${styled}</em>`;
            if (bold && !inHeading) styled = `<strong>${styled}</strong>`;
            if (css.length > 0) styled = `<span style="${css.join(';')}">${styled}</span>`;
            return styled;
          };

          let outHtml = '';
          let textChunkHtml = '';
          let plainOut = '';

          const flushTextChunk = () => {
            if (!textChunkHtml) return;
            outHtml += wrapFormattedText(textChunkHtml);
            textChunkHtml = '';
          };

          for (const child of Array.from(rEl.children)) {
            const cn = getLocalName(child);
            if (cn === 'rpr' || cn === 'instrtext' || cn === 'deltext' || cn === 'bindata') {
              continue;
            }
            if (cn === 't') {
              const t = stripSentinelChars(child.textContent ?? '');
              textChunkHtml += escapeHtml(t);
              plainOut += t;
            } else if (cn === 'br' || cn === 'cr') {
              const brType = (getAttr(child, 'type') ?? '').trim().toLowerCase();
              if (brType === 'page') {
                flushTextChunk();
                outHtml += PAGE_BREAK_SENTINEL;
              } else {
                textChunkHtml += '<br />';
                plainOut += '\n';
              }
            } else if (cn === 'lastrenderedpagebreak') {
              flushTextChunk();
              outHtml += PAGE_BREAK_SENTINEL;
            } else if (cn === 'tab') {
              flushTextChunk();
              outHtml += TAB_SENTINEL;
              plainOut += TAB_SENTINEL;
            } else if (cn === 'pict' || cn === 'drawing') {
              flushTextChunk();
              outHtml += renderPictImages(child);
            }
          }
          flushTextChunk();

          return { html: outHtml, plain: plainOut };
        };

        const pushPageBreak = () => {
          if (htmlBlocks.length > 0 && htmlBlocks[htmlBlocks.length - 1] !== PAGE_BREAK_HTML) {
            htmlBlocks.push(PAGE_BREAK_HTML);
          }
        };

        const extractParagraph = (
          pEl: Element,
          inTable = false
        ): {
          html: string;
          plain: string;
          headingLevel: number;
          classAttr: string;
          styleAttr: string;
          pageBreakBefore: boolean;
          hasInlinePageBreak: boolean;
          rawHtml: string;
        } => {
          let headingLevel = 0;
          let align = 'left';
          let pageBreakBefore = false;
          let borders: XmlBorders | undefined;
          let bgColor: string | null = null;
          let indLPx = 0;
          let indRPx = 0;
          let indFlPx = 0;
          let spBPx = 0;
          let spAPx = 0;
          let lineHeight = 0;
          let hasRightTab = false;
          let tabLeader: 'dot' | 'hyphen' | 'underscore' | 'none' | null = null;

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
              } else if (pname === 'pagebreakbefore') {
                pageBreakBefore = isToggleOn(prop);
              } else if (pname === 'pbdr') {
                borders = parseXmlBordersContainer(prop);
              } else if (pname === 'shd') {
                bgColor = parseXmlShdFill(prop);
              } else if (pname === 'ind') {
                const l = Number(getAttr(prop, 'left') ?? getAttr(prop, 'start'));
                const r = Number(getAttr(prop, 'right') ?? getAttr(prop, 'end'));
                const fl = Number(getAttr(prop, 'firstLine'));
                const hang = Number(getAttr(prop, 'hanging'));
                if (Number.isFinite(l) && l > 0) indLPx = Math.min(240, twipsToPx(l));
                if (Number.isFinite(r) && r > 0) indRPx = Math.min(240, twipsToPx(r));
                if (Number.isFinite(fl) && fl > 0) indFlPx = Math.min(120, twipsToPx(fl));
                else if (Number.isFinite(hang) && hang > 0) {
                  indFlPx = -Math.min(120, twipsToPx(hang));
                }
              } else if (pname === 'spacing') {
                const bef = Number(getAttr(prop, 'before'));
                const aft = Number(getAttr(prop, 'after'));
                const line = Number(getAttr(prop, 'line'));
                const lineRule = (getAttr(prop, 'lineRule') ?? 'auto').toLowerCase();
                if (Number.isFinite(bef) && bef > 0) spBPx = Math.min(120, twipsToPx(bef));
                if (Number.isFinite(aft) && aft > 0) spAPx = Math.min(120, twipsToPx(aft));
                if (Number.isFinite(line) && line > 0 && (!lineRule || lineRule === 'auto')) {
                  lineHeight = Math.max(1, Math.min(3, Math.round((line / 240) * 100) / 100));
                }
              } else if (pname === 'tabs') {
                for (const tEl of Array.from(prop.children)) {
                  if (getLocalName(tEl) !== 'tab') continue;
                  const tVal = (getAttr(tEl, 'val') ?? '').toLowerCase();
                  if (tVal === 'right') {
                    hasRightTab = true;
                    const ldr = (getAttr(tEl, 'leader') ?? '').toLowerCase();
                    if (ldr === 'dot' || ldr === 'middledot') tabLeader = 'dot';
                    else if (ldr === 'hyphen') tabLeader = 'hyphen';
                    else if (ldr === 'underscore' || ldr === 'heavy') tabLeader = 'underscore';
                    else if (ldr === 'none') tabLeader = 'none';
                  }
                }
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
              const t = stripSentinelChars(el.textContent ?? '');
              htmlOut += escapeHtml(t);
              plainOut += t;
              return;
            }
            if (local === 'br' || local === 'cr') {
              const brType = (getAttr(el, 'type') ?? '').trim().toLowerCase();
              if (brType === 'page') {
                htmlOut += PAGE_BREAK_SENTINEL;
              } else {
                htmlOut += '<br />';
                plainOut += '\n';
              }
              return;
            }
            if (local === 'lastrenderedpagebreak') {
              htmlOut += PAGE_BREAK_SENTINEL;
              return;
            }
            if (local === 'tab') {
              htmlOut += TAB_SENTINEL;
              plainOut += TAB_SENTINEL;
              return;
            }
            for (const child of Array.from(el.children)) {
              walkInline(child);
            }
          };

          for (const child of Array.from(pEl.children)) {
            walkInline(child);
          }

          const hasInlinePageBreak = !inTable && htmlOut.includes(PAGE_BREAK_SENTINEL);
          const cleanedHtmlNoPb = htmlOut.split(PAGE_BREAK_SENTINEL).join('');

          let finalHtml = cleanedHtmlNoPb.split(TAB_SENTINEL).join('    ').trim();
          const finalPlain = plainOut.split(TAB_SENTINEL).join(' ').replace(/\s+/g, ' ').trim();

          // Convert TOC / right-aligned tab lines into .hv-tab-row (tag-balanced HTML split, outside tables)
          if (!inTable && cleanedHtmlNoPb.includes(TAB_SENTINEL)) {
            const lastTabPlainIdx = plainOut.lastIndexOf(TAB_SENTINEL);
            if (lastTabPlainIdx > 0) {
              const leftPlain = plainOut
                .slice(0, lastTabPlainIdx)
                .split(TAB_SENTINEL)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              const rightPlain = plainOut
                .slice(lastTabPlainIdx + TAB_SENTINEL.length)
                .replace(/\s+/g, ' ')
                .trim();
              const isTocNum = TOC_RIGHT_TEXT_RE.test(rightPlain);
              if (leftPlain && rightPlain && (hasRightTab || isTocNum)) {
                const split = splitHtmlAtLastMarkerBalanced(cleanedHtmlNoPb, TAB_SENTINEL);
                if (split) {
                  const leftHtml = split.left.split(TAB_SENTINEL).join('    ').trim();
                  const rightHtml = split.right.trim();
                  const leader = tabLeader ?? (isTocNum ? 'dot' : 'none');
                  finalHtml =
                    `<span class="hv-tab-row">` +
                    `<span class="hv-tab-left">${leftHtml}</span>` +
                    `<span class="hv-tab-leader hv-leader-${leader}"></span>` +
                    `<span class="hv-tab-right">${rightHtml}</span>` +
                    `</span>`;
                }
              }
            }
          }

          const styles: string[] = [];
          const classes: string[] = [];
          if (align !== 'left') styles.push(`text-align:${align}`);
          if (indLPx > 0) styles.push(`--hv-ind-l:${indLPx}px`);
          if (indRPx > 0) styles.push(`--hv-ind-r:${indRPx}px`);
          if (indFlPx !== 0) styles.push(`--hv-ind-fl:${indFlPx}px`);
          if (spBPx > 0) styles.push(`--hv-sp-b:${spBPx}px`);
          if (spAPx > 0) styles.push(`--hv-sp-a:${spAPx}px`);
          if (lineHeight > 0) styles.push(`--hv-lh:${lineHeight}`);

          let hasBoxOrLeftBorder = false;
          let hasBottomBorder = false;
          if (borders) {
            if (borders.top && !borders.top.none) {
              styles.push(`border-top:${formatXmlBorderCss(borders.top)}`);
            }
            if (borders.right && !borders.right.none) {
              styles.push(`border-right:${formatXmlBorderCss(borders.right)}`);
            }
            if (borders.bottom && !borders.bottom.none) {
              styles.push(`border-bottom:${formatXmlBorderCss(borders.bottom)}`);
              hasBottomBorder = true;
            }
            if (borders.left && !borders.left.none) {
              styles.push(`border-left:${formatXmlBorderCss(borders.left)}`);
              hasBoxOrLeftBorder = true;
            }
            const sideCount =
              (borders.top && !borders.top.none ? 1 : 0) +
              (borders.right && !borders.right.none ? 1 : 0) +
              (borders.bottom && !borders.bottom.none ? 1 : 0) +
              (borders.left && !borders.left.none ? 1 : 0);
            if (sideCount >= 3) hasBoxOrLeftBorder = true;
          }

          if (bgColor) {
            styles.push(`background-color:${bgColor}`);
            if (isDarkHexColor(bgColor)) styles.push('color:#ffffff');
            classes.push('hv-para-box');
          } else if (hasBoxOrLeftBorder) {
            classes.push('hv-para-box');
          }
          if (hasBottomBorder) classes.push('hv-has-bdr-b');

          return {
            html: finalHtml,
            plain: finalPlain,
            headingLevel,
            classAttr: classes.length > 0 ? ` class="${classes.join(' ')}"` : '',
            styleAttr: styles.length > 0 ? ` style="${styles.join(';')}"` : '',
            pageBreakBefore,
            hasInlinePageBreak,
            rawHtml: htmlOut,
          };
        };

        const extractTable = (tblEl: Element) => {
          const gridRows: XmlTableCell[][] = [];
          const gridColsTwips: number[] = [];
          let tblBorders: XmlBorders | undefined;
          let hasExplicitBorders = false;

          // Parse <w:tblPr> (tblBorders) and <w:tblGrid> (gridCol widths)
          for (const child of Array.from(tblEl.children)) {
            const local = getLocalName(child);
            if (local === 'tblpr') {
              for (const prop of Array.from(child.children)) {
                if (getLocalName(prop) === 'tblborders') {
                  tblBorders = parseXmlBordersContainer(prop);
                  if (Object.keys(tblBorders).length > 0) hasExplicitBorders = true;
                }
              }
            } else if (local === 'tblgrid') {
              for (const gc of Array.from(child.children)) {
                if (getLocalName(gc) !== 'gridcol') continue;
                const w = Number(getAttr(gc, 'w'));
                if (Number.isFinite(w) && w > 0) gridColsTwips.push(w);
              }
            }
          }

          const walkRows = (container: Element) => {
            for (const child of Array.from(container.children)) {
              const local = getLocalName(child);
              if (local === 'tr') {
                const trPr = Array.from(child.children).find((c) => getLocalName(c) === 'trpr');
                const isHeaderRow = Boolean(
                  trPr &&
                    Array.from(trPr.children).some(
                      (c) => getLocalName(c) === 'tblheader' && isToggleOn(c)
                    )
                );
                const rowCells: XmlTableCell[] = [];

                for (const cellEl of Array.from(child.children)) {
                  if (getLocalName(cellEl) !== 'tc') continue;
                  let colspan = 1;
                  let vMerge: XmlTableCell['vMerge'] = 'none';
                  let tcBorders: XmlBorders | undefined;
                  let bgColor: string | undefined;
                  let vAlign: XmlTableCell['vAlign'];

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
                      } else if (pname === 'tcborders') {
                        tcBorders = parseXmlBordersContainer(prop);
                        if (Object.keys(tcBorders).length > 0) hasExplicitBorders = true;
                      } else if (pname === 'shd') {
                        const fill = parseXmlShdFill(prop);
                        if (fill) bgColor = fill;
                      } else if (pname === 'valign') {
                        const v = (getAttr(prop, 'val') ?? '').toLowerCase();
                        if (v === 'center') vAlign = 'middle';
                        else if (v === 'bottom') vAlign = 'bottom';
                        else if (v === 'top') vAlign = 'top';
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
                    colStart: 0,
                    vMerge,
                    skipped: false,
                    isHeader: isHeaderRow,
                    borders: tcBorders,
                    bgColor,
                    vAlign,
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
          let totalCols = 0;
          for (const row of gridRows) {
            const incrementedThisRow = new Set<XmlTableCell>();
            let colIdx = 0;
            for (const cell of row) {
              cell.colStart = colIdx;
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
            if (colIdx > totalCols) totalCols = colIdx;
          }

          let colgroupHtml = '';
          if (gridColsTwips.length > 0 && (totalCols === 0 || gridColsTwips.length === totalCols)) {
            const totalW = gridColsTwips.reduce((s, w) => s + w, 0);
            if (totalW > 0) {
              const cols = gridColsTwips
                .map((w) => {
                  const pct = Math.max(2, Math.min(100, Math.round((w / totalW) * 1000) / 10));
                  return `<col style="width:${pct}%" />`;
                })
                .join('');
              colgroupHtml = `<colgroup>${cols}</colgroup>`;
            }
          }

          const totalRows = gridRows.length;
          const rowsHtml = gridRows
            .map((row, rowIdx) => {
              const visibleCells = row.filter((cell) => !cell.skipped);
              const cellsHtml = visibleCells
                .map((cell) => {
                  const tag = cell.isHeader ? 'th' : 'td';
                  const attrs: string[] = [];
                  if (cell.colspan > 1) attrs.push(`colspan="${cell.colspan}"`);
                  if (cell.rowspan > 1) attrs.push(`rowspan="${cell.rowspan}"`);

                  const cellStyles: string[] = [];
                  if (hasExplicitBorders) {
                    const topB = cell.borders?.top ?? (rowIdx === 0 ? tblBorders?.top : tblBorders?.insideH);
                    const botB =
                      cell.borders?.bottom ??
                      (rowIdx + cell.rowspan >= totalRows ? tblBorders?.bottom : tblBorders?.insideH);
                    const leftB =
                      cell.borders?.left ?? (cell.colStart === 0 ? tblBorders?.left : tblBorders?.insideV);
                    const rightB =
                      cell.borders?.right ??
                      (cell.colStart + cell.colspan >= totalCols
                        ? tblBorders?.right
                        : tblBorders?.insideV);
                    if (topB) cellStyles.push(`border-top:${formatXmlBorderCss(topB)}`);
                    if (rightB) cellStyles.push(`border-right:${formatXmlBorderCss(rightB)}`);
                    if (botB) cellStyles.push(`border-bottom:${formatXmlBorderCss(botB)}`);
                    if (leftB) cellStyles.push(`border-left:${formatXmlBorderCss(leftB)}`);
                  }
                  if (cell.bgColor) {
                    cellStyles.push(`background-color:${cell.bgColor}`);
                    if (isDarkHexColor(cell.bgColor)) cellStyles.push('color:#ffffff');
                  }
                  if (cell.vAlign) {
                    cellStyles.push(`vertical-align:${cell.vAlign}`);
                  }
                  if (cellStyles.length > 0) {
                    attrs.push(`style="${cellStyles.join(';')}"`);
                  }
                  const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
                  return `<${tag}${attrStr}>${cell.html || '&nbsp;'}</${tag}>`;
                })
                .join('');
              return `<tr>${cellsHtml}</tr>`;
            })
            .join('');

          const tableClass = hasExplicitBorders
            ? 'hv-doc-table hv-tbl-explicit-borders'
            : 'hv-doc-table';
          htmlBlocks.push(
            `<div class="hv-table-wrap"><table class="${tableClass}">${colgroupHtml}<tbody>${rowsHtml}</tbody></table></div>`
          );
        };

        const walkBlocks = (container: Element) => {
          for (const child of Array.from(container.children)) {
            const local = getLocalName(child);
            if (local === 'p') {
              const p = extractParagraph(child, false);
              if (p.pageBreakBefore) {
                pushPageBreak();
              }
              if (p.hasInlinePageBreak) {
                const pieces = p.rawHtml.split(PAGE_BREAK_SENTINEL);
                for (let pi = 0; pi < pieces.length; pi++) {
                  const pieceHtml = pieces[pi].split(TAB_SENTINEL).join('    ').trim();
                  if (pieceHtml) {
                    if (p.headingLevel >= 1 && p.headingLevel <= 6) {
                      htmlBlocks.push(
                        `<h${p.headingLevel}${p.classAttr}${p.styleAttr}>${pieceHtml}</h${p.headingLevel}>`
                      );
                    } else {
                      htmlBlocks.push(`<p${p.classAttr}${p.styleAttr}>${pieceHtml}</p>`);
                    }
                  }
                  if (pi < pieces.length - 1) {
                    pushPageBreak();
                  }
                }
                if (p.headingLevel >= 1 && p.headingLevel <= 6 && !firstHeading && p.plain) {
                  firstHeading = p.plain.slice(0, 120);
                }
              } else if (p.html) {
                if (p.headingLevel >= 1 && p.headingLevel <= 6) {
                  htmlBlocks.push(
                    `<h${p.headingLevel}${p.classAttr}${p.styleAttr}>${p.html}</h${p.headingLevel}>`
                  );
                  if (!firstHeading && p.plain) firstHeading = p.plain.slice(0, 120);
                } else {
                  htmlBlocks.push(`<p${p.classAttr}${p.styleAttr}>${p.html}</p>`);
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
