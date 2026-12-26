import {
  MAX_EMBEDDED_IMAGES,
  MAX_SINGLE_IMAGE_BYTES,
  MAX_TOTAL_IMAGES_BYTES,
  codePageToEncoding,
  escapeHtml,
  imageBytesToDataUrl,
  looksLikeGbkBytes,
  safeDecode,
  sanitizeCssColor,
  sanitizeHref,
} from './shared';

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'info',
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
  'bkmkstart',
  'bkmkend',
  'xe',
  'tc',
  'rxe',
  'filetbl',
  'pgdsctbl',
  'generator',
  'nonshppict',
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
  'pntxta',
  'pntxtb',
  'printim',
  'private',
  'propname',
  'protend',
  'protstart',
  'protusertbl',
  'pxe',
  'revtim',
  'rx',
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
  'userprops',
  'wgrffmtfilter',
  'windowcaption',
  'writereservation',
  'writereservhash',
  'xform',
]);

type RtfDestMode = 'normal' | 'colortbl' | 'stylesheet' | 'pict' | 'fldinst' | 'fldrslt' | 'upr';

interface RtfGroupState {
  uc: number;
  skip: boolean;
  dest: RtfDestMode;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fontSizeHalfPt: number; // 0 = default (24 = 12pt)
  colorIndex: number; // 0 = default/auto
  href?: string;
  para: ParaState;
}

interface PictBuffer {
  mime: string | null;
  hexChunks: string[];
  binaryChunks: Uint8Array[];
  hexNibbleCount: number;
  binaryByteCount: number;
  exceededLimit: boolean;
}

interface ParaState {
  align: 'left' | 'center' | 'right' | 'justify';
  outlineLevel: number; // 0..5 => H1..H6, -1 => body
  styleId: number;
  inTable: boolean;
  listId: number;
  listLevel: number;
}

function headingFromStyleName(name: string): number {
  const cleaned = name.replace(/;+$/, '').trim();
  const m = /^(?:heading|标题)\s*([1-6])$/i.exec(cleaned);
  if (m?.[1]) return Number(m[1]);
  if (/^(?:title|主标题)$/i.test(cleaned)) return 1;
  return 0;
}

function hexStringToBytes(hex: string): Uint8Array | null {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = clean.length & ~1;
  if (len === 0) return null;
  const byteLen = len >>> 1;
  if (byteLen > MAX_SINGLE_IMAGE_BYTES) return null;
  const out = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function extractHyperlinkUrl(fldinst: string): string | null {
  const trimmed = fldinst.trim();
  if (!/^HYPERLINK\b/i.test(trimmed)) return null;
  const rest = trimmed.replace(/^HYPERLINK\s+/i, '').trim();
  const quoted = /^"([^"]+)"/.exec(rest);
  if (quoted?.[1]) return sanitizeHref(quoted[1]);
  const tok = /^(\S+)/.exec(rest);
  if (tok?.[1]) return sanitizeHref(tok[1]);
  return null;
}

export function parseRtfBytes(bytes: Uint8Array): {
  bodyHtml: string;
  plainText: string;
  title?: string;
} {
  // RTF syntax is 7-bit ASCII; raw high bytes are preserved 1:1 in charCodeAt
  let src = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    src += String.fromCharCode.apply(null, Array.from(slice));
  }

  let encoding = 'windows-1252';
  let hasExplicitCodePage = false;
  const headerSlice = src.slice(0, 8192);
  const cpgMatch = /\\ansicpg(\d+)/i.exec(headerSlice);
  if (cpgMatch?.[1]) {
    encoding = codePageToEncoding(Number(cpgMatch[1]));
    hasExplicitCodePage = true;
  } else if (/\\fcharset134\b/i.test(headerSlice)) {
    encoding = 'gb18030';
    hasExplicitCodePage = true;
  } else if (/\\fcharset136\b/i.test(headerSlice)) {
    encoding = 'big5';
    hasExplicitCodePage = true;
  } else if (/\\fcharset128\b/i.test(headerSlice)) {
    encoding = 'shift_jis';
    hasExplicitCodePage = true;
  } else if (/\\fcharset129\b/i.test(headerSlice)) {
    encoding = 'euc-kr';
    hasExplicitCodePage = true;
  }

  // Color table (index 0 is auto/default unless explicitly specified)
  const colorTable: Array<string | null> = [];
  let ctRed = -1;
  let ctGreen = -1;
  let ctBlue = -1;

  // Stylesheet mapping (styleId -> headingLevel)
  const styleHeadingMap = new Map<number, number>();
  let curStyleId = -1;
  let curStyleName = '';

  // Image budget
  let totalImageBytes = 0;
  let imageCount = 0;
  let activePict: PictBuffer | null = null;
  let pictDepth = -1;

  // Field hyperlink tracking
  interface FieldCtx {
    depth: number;
    instText: string;
    href?: string;
  }
  const fieldStack: FieldCtx[] = [];

  // Group stack
  const defaultPara = (): ParaState => ({
    align: 'left',
    outlineLevel: -1,
    styleId: 0,
    inTable: false,
    listId: 0,
    listLevel: 0,
  });

  const stack: RtfGroupState[] = [
    {
      uc: 1,
      skip: false,
      dest: 'normal',
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      fontSizeHalfPt: 0,
      colorIndex: 0,
      para: defaultPara(),
    },
  ];

  // Structured document output state (completely separating \cell vs \row!)
  const htmlBlocks: string[] = [];
  const plainLines: string[] = [];
  let firstHeading: string | undefined;

  let curRunHtml: string[] = [];
  let curRunPlain = '';
  let textBuf = '';
  let textBufKey = '';
  let textBufStyle: RtfGroupState | null = null;

  let currentCellParas: string[] = [];
  let currentRowCells: string[] = [];
  let currentTableRows: string[][] = [];

  let skipCharsRemaining = 0;
  let hexBytes: number[] = [];
  let rawHighBytes: number[] = [];

  const currentState = (): RtfGroupState => stack[stack.length - 1];

  const getStyleKey = (st: RtfGroupState): string => {
    const size =
      st.fontSizeHalfPt > 0 && (st.fontSizeHalfPt <= 19 || st.fontSizeHalfPt >= 27)
        ? st.fontSizeHalfPt
        : 0;
    const color =
      st.colorIndex > 0 && st.colorIndex < colorTable.length ? colorTable[st.colorIndex] ?? '' : '';
    return `${st.bold ? 1 : 0}${st.italic ? 1 : 0}${st.underline ? 1 : 0}${st.strike ? 1 : 0}|${size}|${color}|${st.href ?? ''}`;
  };

  const flushTextBuf = () => {
    if (!textBuf || !textBufStyle) {
      textBuf = '';
      textBufKey = '';
      return;
    }
    const st = textBufStyle;
    let html = escapeHtml(textBuf);
    const css: string[] = [];
    if (st.fontSizeHalfPt > 0 && (st.fontSizeHalfPt <= 19 || st.fontSizeHalfPt >= 27)) {
      const pt = Math.max(9, Math.min(36, st.fontSizeHalfPt / 2));
      css.push(`font-size:${pt}pt`);
    }
    if (st.colorIndex > 0 && st.colorIndex < colorTable.length) {
      const rawColor = colorTable[st.colorIndex];
      const safeColor = rawColor ? sanitizeCssColor(rawColor) : null;
      if (safeColor && safeColor !== '#000000') {
        css.push(`color:${safeColor}`);
      }
    }
    if (st.strike) html = `<s>${html}</s>`;
    if (st.underline && !st.href) html = `<u>${html}</u>`;
    if (st.italic) html = `<em>${html}</em>`;
    if (st.bold) html = `<strong>${html}</strong>`;
    if (css.length > 0) html = `<span style="${css.join(';')}">${html}</span>`;
    if (st.href) {
      const safeHref = sanitizeHref(st.href);
      if (safeHref) {
        html = `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
      }
    }
    curRunHtml.push(html);
    curRunPlain += textBuf;
    textBuf = '';
    textBufKey = '';
  };

  const appendStyledText = (text: string) => {
    if (!text) return;
    const st = currentState();
    if (st.skip) return;

    if (st.dest === 'fldinst') {
      if (fieldStack.length > 0) {
        fieldStack[fieldStack.length - 1].instText += text;
      }
      return;
    }
    if (st.dest === 'colortbl') {
      if (text.includes(';')) {
        const semiCount = text.split(';').length - 1;
        for (let k = 0; k < semiCount; k++) {
          if (ctRed >= 0 || ctGreen >= 0 || ctBlue >= 0) {
            const r = Math.max(0, Math.min(255, ctRed < 0 ? 0 : ctRed));
            const g = Math.max(0, Math.min(255, ctGreen < 0 ? 0 : ctGreen));
            const b = Math.max(0, Math.min(255, ctBlue < 0 ? 0 : ctBlue));
            colorTable.push(
              '#' +
                r.toString(16).padStart(2, '0') +
                g.toString(16).padStart(2, '0') +
                b.toString(16).padStart(2, '0')
            );
          } else {
            colorTable.push(null);
          }
          ctRed = -1;
          ctGreen = -1;
          ctBlue = -1;
        }
      }
      return;
    }
    if (st.dest === 'stylesheet') {
      curStyleName += text;
      if (curStyleName.includes(';')) {
        const heading = headingFromStyleName(curStyleName);
        if (curStyleId >= 0 && heading > 0) {
          styleHeadingMap.set(curStyleId, heading);
        }
        curStyleId = -1;
        curStyleName = '';
      }
      return;
    }
    if (st.dest === 'pict') {
      if (activePict && !activePict.exceededLimit) {
        const hexOnly = text.replace(/[^0-9a-fA-F]/g, '');
        if (hexOnly) {
          activePict.hexNibbleCount += hexOnly.length;
          if ((activePict.hexNibbleCount >>> 1) + activePict.binaryByteCount > MAX_SINGLE_IMAGE_BYTES) {
            activePict.exceededLimit = true;
            activePict.hexChunks = [];
          } else {
            activePict.hexChunks.push(hexOnly);
          }
        }
      }
      return;
    }

    const key = getStyleKey(st);
    if (textBuf && key !== textBufKey) {
      flushTextBuf();
    }
    textBufKey = key;
    textBufStyle = { ...st };
    textBuf += text;
  };

  const appendRawInlineHtml = (htmlFragment: string) => {
    flushTextBuf();
    curRunHtml.push(htmlFragment);
  };

  const flushHexBytes = () => {
    if (rawHighBytes.length > 0) {
      const st = currentState();
      if (!st.skip && st.dest !== 'pict') {
        const buf = new Uint8Array(rawHighBytes);
        let decoded: string;
        try {
          decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          decoded = safeDecode(buf, hasExplicitCodePage ? encoding : 'gb18030');
        }
        appendStyledText(decoded);
      }
      rawHighBytes = [];
    }
    if (hexBytes.length === 0) return;
    const st = currentState();
    if (!st.skip && st.dest !== 'pict') {
      const buf = new Uint8Array(hexBytes);
      let decoded: string;
      if (hasExplicitCodePage) {
        decoded = safeDecode(buf, encoding);
      } else {
        try {
          decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          decoded = looksLikeGbkBytes(buf, false, true)
            ? safeDecode(buf, 'gb18030')
            : safeDecode(buf, encoding);
        }
      }
      appendStyledText(decoded);
    }
    hexBytes = [];
  };

  const flushTable = () => {
    if (currentCellParas.length > 0) {
      currentRowCells.push(currentCellParas.join('<br />'));
      currentCellParas = [];
    }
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
    htmlBlocks.push(`<div class="hv-table-wrap"><table><tbody>${rowsHtml}</tbody></table></div>`);
    currentTableRows = [];
  };

  const consumeCurrentParagraph = (): { html: string; plain: string } => {
    flushHexBytes();
    flushTextBuf();
    const html = curRunHtml.join('').trim();
    const plain = curRunPlain.replace(/[ \t]+/g, ' ').trim();
    curRunHtml = [];
    curRunPlain = '';
    return { html, plain };
  };

  const flushParagraph = () => {
    const para = currentState().para;
    const { html, plain } = consumeCurrentParagraph();

    if (para.inTable || currentRowCells.length > 0) {
      if (html) currentCellParas.push(html);
      if (plain) plainLines.push(plain);
      return;
    }

    if (currentTableRows.length > 0) {
      flushTable();
    }

    if (!html && !plain) return;

    let headingLevel = 0;
    if (para.outlineLevel >= 0 && para.outlineLevel <= 5) {
      headingLevel = para.outlineLevel + 1;
    } else if (para.styleId > 0 && styleHeadingMap.has(para.styleId)) {
      headingLevel = styleHeadingMap.get(para.styleId) ?? 0;
    }

    const alignStyle = para.align !== 'left' ? ` style="text-align:${para.align}"` : '';

    if (headingLevel >= 1 && headingLevel <= 6) {
      htmlBlocks.push(`<h${headingLevel}${alignStyle}>${html}</h${headingLevel}>`);
      if (!firstHeading && plain) firstHeading = plain.slice(0, 120);
    } else if (para.listId > 0) {
      const indentPx = Math.min(para.listLevel, 5) * 20;
      const styles: string[] = [];
      if (indentPx > 0) styles.push(`padding-left:${indentPx}px`);
      if (para.align !== 'left') styles.push(`text-align:${para.align}`);
      const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
      const hasBulletPrefix = /^[•·\-–—*]|^\d+[.)、]/.test(plain);
      htmlBlocks.push(`<p${styleAttr}>${hasBulletPrefix ? html : `• ${html}`}</p>`);
    } else {
      htmlBlocks.push(`<p${alignStyle}>${html}</p>`);
    }

    if (plain) plainLines.push(plain);
  };

  const handleCellEnd = () => {
    const { html, plain } = consumeCurrentParagraph();
    if (html) currentCellParas.push(html);
    if (plain) plainLines.push(plain);
    currentRowCells.push(currentCellParas.join('<br />'));
    currentCellParas = [];
  };

  const handleRowEnd = () => {
    const { html, plain } = consumeCurrentParagraph();
    if (html) currentCellParas.push(html);
    if (plain) plainLines.push(plain);
    if (currentCellParas.length > 0) {
      currentRowCells.push(currentCellParas.join('<br />'));
      currentCellParas = [];
    }
    if (currentRowCells.length > 0) {
      currentTableRows.push(currentRowCells);
      currentRowCells = [];
    }
  };

  const finalizeActivePict = () => {
    if (!activePict) return;
    const pict = activePict;
    activePict = null;
    pictDepth = -1;

    if (pict.exceededLimit || imageCount >= MAX_EMBEDDED_IMAGES) return;

    let imgBytes: Uint8Array | null = null;
    if (pict.binaryChunks.length > 0) {
      const total = pict.binaryChunks.reduce((s, c) => s + c.length, 0);
      if (total > 0 && total <= MAX_SINGLE_IMAGE_BYTES) {
        const merged = new Uint8Array(total);
        let off = 0;
        for (const chunk of pict.binaryChunks) {
          merged.set(chunk, off);
          off += chunk.length;
        }
        imgBytes = merged;
      }
    } else if (pict.hexChunks.length > 0) {
      imgBytes = hexStringToBytes(pict.hexChunks.join(''));
    }

    if (!imgBytes || imgBytes.byteLength < 16) return;
    if (totalImageBytes + imgBytes.byteLength > MAX_TOTAL_IMAGES_BYTES) return;

    const dataUrl = imageBytesToDataUrl(imgBytes, pict.mime ?? undefined);
    if (!dataUrl) return;

    totalImageBytes += imgBytes.byteLength;
    imageCount++;
    appendRawInlineHtml(`<img src="${escapeHtml(dataUrl)}" alt="文档图片" />`);
  };

  const len = src.length;
  let i = 0;
  let ignorableStarPending = false;

  while (i < len) {
    const ch = src[i];

    if (ch === '{') {
      flushHexBytes();
      const top = currentState();
      stack.push({ ...top, para: { ...top.para } });
      skipCharsRemaining = 0;
      ignorableStarPending = false;
      i++;
      continue;
    }

    if (ch === '}') {
      flushHexBytes();
      const closingDepth = stack.length;
      const closingState = currentState();

      if (activePict && closingDepth === pictDepth) {
        finalizeActivePict();
      }
      if (closingState.dest === 'fldinst' && fieldStack.length > 0) {
        const f = fieldStack[fieldStack.length - 1];
        const href = extractHyperlinkUrl(f.instText);
        if (href) f.href = href;
      }
      while (fieldStack.length > 0 && fieldStack[fieldStack.length - 1].depth === closingDepth) {
        fieldStack.pop();
      }

      if (stack.length > 1) stack.pop();
      skipCharsRemaining = 0;
      ignorableStarPending = false;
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
        if (rawHighBytes.length > 0) flushHexBytes();
        const hex = src.slice(i + 1, i + 3);
        i += 3;
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          const val = parseInt(hex, 16);
          if (skipCharsRemaining > 0) {
            skipCharsRemaining--;
          } else if (!currentState().skip) {
            hexBytes.push(val);
          }
        }
        continue;
      }

      flushHexBytes();

      // Ignorable destination marker \*
      if (next === '*') {
        ignorableStarPending = true;
        i++;
        continue;
      }
      if (next === '\\' || next === '{' || next === '}') {
        i++;
        if (skipCharsRemaining > 0) {
          skipCharsRemaining--;
        } else {
          appendStyledText(next);
        }
        continue;
      }
      if (next === '~') {
        i++;
        appendStyledText('\u00a0');
        continue;
      }
      if (next === '_') {
        i++;
        appendStyledText('-');
        continue;
      }
      if (next === '-') {
        i++;
        continue;
      }
      if (next === '\r' || next === '\n') {
        i++;
        if (next === '\r' && src[i] === '\n') i++;
        skipCharsRemaining = 0;
        flushParagraph();
        continue;
      }

      // Control word: [a-zA-Z]+ optional (-?\d+) optional single space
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

        const wasStar = ignorableStarPending;
        ignorableStarPending = false;
        const st = currentState();

        // Special destinations that we parse even if preceded by \*
        if (word === 'fldinst') {
          st.dest = 'fldinst';
          st.skip = false;
          continue;
        }
        if (word === 'fldrslt') {
          st.dest = 'fldrslt';
          st.skip = false;
          if (fieldStack.length > 0 && fieldStack[fieldStack.length - 1].href) {
            st.href = fieldStack[fieldStack.length - 1].href;
          }
          continue;
        }
        if (word === 'shppict') {
          // Walk into shppict so its \pict child is extracted
          st.skip = false;
          continue;
        }
        if (word === 'pict') {
          if (!st.skip && !activePict) {
            st.dest = 'pict';
            pictDepth = stack.length;
            activePict = {
              mime: null,
              hexChunks: [],
              binaryChunks: [],
              hexNibbleCount: 0,
              binaryByteCount: 0,
              exceededLimit: false,
            };
          } else {
            st.skip = true;
          }
          continue;
        }
        if (word === 'colortbl') {
          st.dest = 'colortbl';
          st.skip = false;
          ctRed = -1;
          ctGreen = -1;
          ctBlue = -1;
          continue;
        }
        if (word === 'stylesheet') {
          st.dest = 'stylesheet';
          st.skip = false;
          curStyleId = -1;
          curStyleName = '';
          continue;
        }
        if (word === 'upr') {
          // {\upr {ANSI fallback}{\*\ud {Unicode}}}: skip ANSI branch, un-skip inside \ud
          if (!st.skip) {
            st.dest = 'upr';
            st.skip = true;
          }
          continue;
        }
        if (word === 'ud') {
          // Un-skip Unicode branch of \upr (even though preceded by \*)
          if (st.dest === 'upr' || !st.skip) {
            st.dest = 'normal';
            st.skip = false;
          }
          continue;
        }
        if (word === 'field') {
          fieldStack.push({ depth: stack.length, instText: '' });
          continue;
        }

        // Handle \* unknown ignorable destinations
        if (wasStar) {
          if (word !== 'listtext' && word !== 'pntext') {
            st.skip = true;
            continue;
          }
        }

        // Binary data \binN
        if (word === 'bin' && hasParam && param > 0) {
          const binEnd = Math.min(len, i + param);
          if (st.dest === 'pict' && activePict && !activePict.exceededLimit) {
            const count = binEnd - i;
            if ((activePict.hexNibbleCount >>> 1) + activePict.binaryByteCount + count <= MAX_SINGLE_IMAGE_BYTES) {
              const bin = new Uint8Array(count);
              for (let k = 0; k < count; k++) bin[k] = src.charCodeAt(i + k) & 0xff;
              activePict.binaryChunks.push(bin);
              activePict.binaryByteCount += count;
            } else {
              activePict.exceededLimit = true;
              activePict.binaryChunks = [];
            }
          }
          i = binEnd;
          continue;
        }

        if (word === 'ansicpg' && hasParam) {
          encoding = codePageToEncoding(param);
          hasExplicitCodePage = true;
          continue;
        }
        if (word === 'uc' && hasParam && param >= 0) {
          st.uc = param;
          continue;
        }

        if (RTF_SKIP_DESTINATIONS.has(word)) {
          st.skip = true;
          continue;
        }

        if (st.skip) continue;

        // Inside colortbl
        if (st.dest === 'colortbl') {
          if (word === 'red' && hasParam) ctRed = param;
          else if (word === 'green' && hasParam) ctGreen = param;
          else if (word === 'blue' && hasParam) ctBlue = param;
          continue;
        }

        // Inside stylesheet
        if (st.dest === 'stylesheet') {
          if (word === 's' && hasParam) curStyleId = param;
          continue;
        }

        // Inside pict
        if (st.dest === 'pict' && activePict) {
          if (word === 'pngblip') activePict.mime = 'image/png';
          else if (word === 'jpegblip') activePict.mime = 'image/jpeg';
          continue;
        }

        // Unicode escape \uN (signed 16-bit: negative values add 65536)
        if (word === 'u' && hasParam) {
          const codeUnit = param < 0 ? param + 65536 : param;
          if (codeUnit > 0 && codeUnit <= 0xffff) {
            appendStyledText(String.fromCharCode(codeUnit));
          }
          skipCharsRemaining = st.uc;
          continue;
        }

        // Formatting & structure control words
        switch (word) {
          case 'plain':
            st.bold = false;
            st.italic = false;
            st.underline = false;
            st.strike = false;
            st.fontSizeHalfPt = 0;
            st.colorIndex = 0;
            break;
          case 'b':
            st.bold = !hasParam || param !== 0;
            break;
          case 'i':
            st.italic = !hasParam || param !== 0;
            break;
          case 'ul':
          case 'uldb':
          case 'uld':
          case 'ulw':
            st.underline = !hasParam || param !== 0;
            break;
          case 'ulnone':
            st.underline = false;
            break;
          case 'strike':
          case 'striked':
            st.strike = !hasParam || param !== 0;
            break;
          case 'fs':
            if (hasParam && param > 0 && param <= 240) {
              st.fontSizeHalfPt = param;
            }
            break;
          case 'cf':
            if (hasParam && param >= 0) {
              st.colorIndex = param;
            }
            break;
          case 'pard':
            st.para = defaultPara();
            break;
          case 'ql':
            st.para.align = 'left';
            break;
          case 'qc':
            st.para.align = 'center';
            break;
          case 'qr':
            st.para.align = 'right';
            break;
          case 'qj':
            st.para.align = 'justify';
            break;
          case 'outlinelevel':
            if (hasParam) st.para.outlineLevel = param;
            break;
          case 's':
            if (hasParam) st.para.styleId = param;
            break;
          case 'intbl':
            st.para.inTable = true;
            break;
          case 'trowd':
            st.para.inTable = true;
            break;
          case 'ls':
            if (hasParam && param > 0) st.para.listId = param;
            break;
          case 'ilvl':
            if (hasParam && param >= 0) st.para.listLevel = param;
            break;
          case 'par':
          case 'sect':
            skipCharsRemaining = 0;
            flushParagraph();
            break;
          case 'line':
            skipCharsRemaining = 0;
            appendRawInlineHtml('<br />');
            curRunPlain += '\n';
            break;
          case 'tab':
            skipCharsRemaining = 0;
            appendStyledText('    ');
            break;
          case 'page':
            skipCharsRemaining = 0;
            flushParagraph();
            flushTable();
            if (htmlBlocks.length > 0 && htmlBlocks[htmlBlocks.length - 1] !== '<hr />') {
              htmlBlocks.push('<hr />');
            }
            break;
          case 'cell':
          case 'nestcell':
            skipCharsRemaining = 0;
            handleCellEnd();
            break;
          case 'row':
          case 'nestrow':
            skipCharsRemaining = 0;
            handleRowEnd();
            break;
          case 'emdash':
            appendStyledText('—');
            break;
          case 'endash':
            appendStyledText('–');
            break;
          case 'lquote':
            appendStyledText('‘');
            break;
          case 'rquote':
            appendStyledText('’');
            break;
          case 'ldblquote':
            appendStyledText('“');
            break;
          case 'rdblquote':
            appendStyledText('”');
            break;
          case 'bullet':
            appendStyledText('•');
            break;
          default:
            break;
        }
        continue;
      }

      // Unknown control symbol
      ignorableStarPending = false;
      i++;
      continue;
    }

    // Fast bulk hex capture inside \pict destination
    if (currentState().dest === 'pict' && !currentState().skip) {
      const startHex = i;
      while (i < len) {
        const c = src[i];
        if (c === '{' || c === '}' || c === '\\') break;
        i++;
      }
      if (i > startHex) {
        appendStyledText(src.slice(startHex, i));
      }
      continue;
    }

    // Regular text character
    ignorableStarPending = false;
    i++;
    if (skipCharsRemaining > 0) {
      skipCharsRemaining--;
      continue;
    }
    const chCode = ch.charCodeAt(0);
    if (chCode >= 0x80) {
      if (hexBytes.length > 0) flushHexBytes();
      if (!currentState().skip && currentState().dest !== 'pict') {
        rawHighBytes.push(chCode);
      }
    } else {
      flushHexBytes();
      appendStyledText(ch);
    }
  }

  flushHexBytes();
  flushParagraph();
  flushTable();

  return {
    bodyHtml: htmlBlocks.join('\n'),
    plainText: plainLines.join('\n').trim(),
    title: firstHeading,
  };
}
