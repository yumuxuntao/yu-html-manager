// OMML Math Renderer (<m:oMath> / <m:oMathPara>) -> Semantic Offline HTML

import {
  MAX_OMML_RENDER_DEPTH,
  type XmlNode,
  collectPlainText,
  escapeHtml,
  findChild,
  findChildren,
  getAttr,
  isXmlNode,
  parseXmlToggle,
} from './zipAndXml';
import { type ThemePalette, parseRunPropsNode } from './themeAndStyles';

const ACCENT_MARK_MAP: Record<string, string> = {
  '\u20d7': '→',
  '\u20d6': '←',
  '\u20e1': '↔',
  '\u0302': '^',
  '\u0304': '¯',
  '\u0305': '¯',
  '\u0303': '~',
  '\u0307': '·',
  '\u0308': '¨',
  '\u0301': '´',
  '\u0300': '`',
  '\u030c': 'ˇ',
  '\u0306': '˘',
};

const EMPTY_THEME: ThemePalette = { hasCustomTheme: false, colors: {} };

export function formatMathRunText(text: string, upright: boolean): string {
  if (!text) return '';
  if (upright) return escapeHtml(text);
  // Italicize ASCII math variable runs while keeping digits, operators, and CJK upright.
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[A-Za-z]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
      const word = text.slice(i, j);
      if (
        /^(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|lim|max|min|sup|inf|det|dim|gcd|lcm|mod|deg|arg|Re|Im)$/.test(
          word
        )
      ) {
        out += escapeHtml(word);
      } else {
        out += `<span class="hv-math-var">${escapeHtml(word)}</span>`;
      }
      i = j;
    } else {
      out += escapeHtml(ch);
      i++;
    }
  }
  return out;
}

function renderOmmlChildren(node: XmlNode, theme: ThemePalette, depth = 0): string {
  if (depth >= MAX_OMML_RENDER_DEPTH) return '';
  const parts: string[] = [];
  for (const ch of node.children) {
    if (isXmlNode(ch)) {
      parts.push(renderOmmlNode(ch, false, theme, depth + 1));
    }
  }
  return parts.join('');
}

export function renderOmmlNode(
  node: XmlNode,
  wrapTopLevel = true,
  theme: ThemePalette = EMPTY_THEME,
  depth = 0
): string {
  if (depth >= MAX_OMML_RENDER_DEPTH) return '';
  switch (node.local) {
    case 'oMathPara': {
      const maths = findChildren(node, 'oMath');
      if (maths.length > 0) {
        const inner = maths
          .map((m) => renderOmmlNode(m, false, theme, depth + 1))
          .filter(Boolean)
          .join('<br />');
        return inner ? `<div class="hv-math-block">${inner}</div>` : '';
      }
      const fallback = renderOmmlChildren(node, theme, depth + 1);
      return fallback ? `<div class="hv-math-block">${fallback}</div>` : '';
    }

    case 'oMath': {
      const inner = renderOmmlChildren(node, theme, depth + 1);
      if (!inner) return '';
      return wrapTopLevel ? `<span class="hv-math-inline">${inner}</span>` : inner;
    }

    case 'r': {
      const mRPr = findChild(node, 'rPr');
      const nor = parseXmlToggle(findChild(mRPr, 'nor')) === true;
      const sty = getAttr(findChild(mRPr, 'sty'), 'val')?.toLowerCase();
      let wRPr: XmlNode | undefined;
      for (const ch of node.children) {
        if (isXmlNode(ch) && ch.tag === 'w:rPr') {
          wRPr = ch;
          break;
        }
      }
      const wFmt = parseRunPropsNode(wRPr, theme);

      let text = '';
      for (const ch of node.children) {
        if (isXmlNode(ch) && ch.local === 't') {
          text += collectPlainText(ch);
        }
      }
      if (!text) return '';

      const upright = nor || sty === 'p' || sty === 'b';
      let html = formatMathRunText(text, upright);
      if (sty === 'b' || sty === 'bi' || wFmt.bold) {
        html = `<strong>${html}</strong>`;
      }
      if (sty === 'i' || sty === 'bi' || wFmt.italic) {
        html = `<em>${html}</em>`;
      }
      if (wFmt.color) {
        html = `<span style="color:${wFmt.color}">${html}</span>`;
      }
      return html;
    }

    case 't': {
      const txt = collectPlainText(node);
      return txt ? escapeHtml(txt) : '';
    }

    case 'f': {
      const fPr = findChild(node, 'fPr');
      const fType = (getAttr(findChild(fPr, 'type'), 'val') ?? 'bar').toLowerCase();
      const numNode = findChild(node, 'num');
      const denNode = findChild(node, 'den');
      const numHtml = numNode ? renderOmmlChildren(numNode, theme, depth + 1) : '';
      const denHtml = denNode ? renderOmmlChildren(denNode, theme, depth + 1) : '';
      if (fType === 'lin') {
        return `<span class="hv-frac-lin">(${numHtml})/(${denHtml})</span>`;
      }
      const cls = fType === 'nobar' ? 'hv-frac hv-frac-nobar' : 'hv-frac';
      return `<span class="${cls}"><span class="hv-frac-num">${numHtml}</span><span class="hv-frac-den">${denHtml}</span></span>`;
    }

    case 'sSup': {
      const eNode = findChild(node, 'e');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, theme, depth + 1) : '';
      return `${eHtml}<sup>${supHtml}</sup>`;
    }

    case 'sSub': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, theme, depth + 1) : '';
      return `${eHtml}<sub>${subHtml}</sub>`;
    }

    case 'sSubSup': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, theme, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, theme, depth + 1) : '';
      return `${eHtml}<span class="hv-subsup"><span class="hv-subsup-sup">${supHtml}</span><span class="hv-subsup-sub">${subHtml}</span></span>`;
    }

    case 'sPre': {
      const eNode = findChild(node, 'e');
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const subHtml = subNode ? renderOmmlChildren(subNode, theme, depth + 1) : '';
      const supHtml = supNode ? renderOmmlChildren(supNode, theme, depth + 1) : '';
      return `<span class="hv-subsup"><span class="hv-subsup-sup">${supHtml}</span><span class="hv-subsup-sub">${subHtml}</span></span>${eHtml}`;
    }

    case 'rad': {
      const radPr = findChild(node, 'radPr');
      const degHide = parseXmlToggle(findChild(radPr, 'degHide')) === true;
      const degNode = findChild(node, 'deg');
      const eNode = findChild(node, 'e');
      const degHtml = !degHide && degNode ? renderOmmlChildren(degNode, theme, depth + 1).trim() : '';
      const baseHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      return `<span class="hv-rad">${
        degHtml ? `<sup class="hv-rad-deg">${degHtml}</sup>` : ''
      }<span class="hv-rad-sign">√</span><span class="hv-rad-body">${baseHtml}</span></span>`;
    }

    case 'nary': {
      const naryPr = findChild(node, 'naryPr');
      const opChr = getAttr(findChild(naryPr, 'chr'), 'val') ?? '∫';
      const subHide = parseXmlToggle(findChild(naryPr, 'subHide')) === true;
      const supHide = parseXmlToggle(findChild(naryPr, 'supHide')) === true;
      const subNode = findChild(node, 'sub');
      const supNode = findChild(node, 'sup');
      const eNode = findChild(node, 'e');
      const subHtml = !subHide && subNode ? renderOmmlChildren(subNode, theme, depth + 1).trim() : '';
      const supHtml = !supHide && supNode ? renderOmmlChildren(supNode, theme, depth + 1).trim() : '';
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      return `<span class="hv-nary"><span class="hv-nary-op-wrap">${
        supHtml ? `<span class="hv-nary-sup">${supHtml}</span>` : ''
      }<span class="hv-nary-op">${escapeHtml(opChr)}</span>${
        subHtml ? `<span class="hv-nary-sub">${subHtml}</span>` : ''
      }</span><span class="hv-nary-body">${eHtml}</span></span>`;
    }

    case 'd': {
      const dPr = findChild(node, 'dPr');
      const begNode = findChild(dPr, 'begChr');
      const endNode = findChild(dPr, 'endChr');
      const sepNode = findChild(dPr, 'sepChr');
      const begChr = begNode ? (getAttr(begNode, 'val') ?? '') : '(';
      const endChr = endNode ? (getAttr(endNode, 'val') ?? '') : ')';
      const sepChr = sepNode ? (getAttr(sepNode, 'val') ?? '|') : '|';
      const items = findChildren(node, 'e').map((e) => renderOmmlChildren(e, theme, depth + 1));
      const sepHtml = sepChr ? `<span class="hv-delim-chr">${escapeHtml(sepChr)}</span>` : '';
      const body = items.join(sepHtml);
      return `<span class="hv-delim">${
        begChr ? `<span class="hv-delim-chr">${escapeHtml(begChr)}</span>` : ''
      }${body}${
        endChr ? `<span class="hv-delim-chr">${escapeHtml(endChr)}</span>` : ''
      }</span>`;
    }

    case 'm': {
      const rows = findChildren(node, 'mr');
      if (rows.length === 0) return '';
      const rowsHtml = rows
        .map((mr) => {
          const cells = findChildren(mr, 'e')
            .map((cell) => `<td>${renderOmmlChildren(cell, theme, depth + 1)}</td>`)
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table class="hv-matrix"><tbody>${rowsHtml}</tbody></table>`;
    }

    case 'acc': {
      const accPr = findChild(node, 'accPr');
      const rawChr = getAttr(findChild(accPr, 'chr'), 'val') ?? '\u0302';
      const mark = ACCENT_MARK_MAP[rawChr] ?? rawChr;
      const eNode = findChild(node, 'e');
      const baseHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      return `<span class="hv-acc"><span class="hv-acc-mark">${escapeHtml(mark)}</span><span class="hv-acc-base">${baseHtml}</span></span>`;
    }

    case 'bar': {
      const barPr = findChild(node, 'barPr');
      const pos = (getAttr(findChild(barPr, 'pos'), 'val') ?? 'top').toLowerCase();
      const eNode = findChild(node, 'e');
      const baseHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const cls = pos === 'bot' ? 'hv-bar-bot' : 'hv-bar-top';
      return `<span class="${cls}">${baseHtml}</span>`;
    }

    case 'func': {
      const fNameNode = findChild(node, 'fName');
      const eNode = findChild(node, 'e');
      const fnHtml = fNameNode ? renderOmmlChildren(fNameNode, theme, depth + 1) : '';
      const argHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      return `${fnHtml}&thinsp;${argHtml}`;
    }

    case 'limLow': {
      const eNode = findChild(node, 'e');
      const limNode = findChild(node, 'lim');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const limHtml = limNode ? renderOmmlChildren(limNode, theme, depth + 1) : '';
      return `<span class="hv-lim"><span>${eHtml}</span><span class="hv-lim-sub">${limHtml}</span></span>`;
    }

    case 'limUpp': {
      const eNode = findChild(node, 'e');
      const limNode = findChild(node, 'lim');
      const eHtml = eNode ? renderOmmlChildren(eNode, theme, depth + 1) : '';
      const limHtml = limNode ? renderOmmlChildren(limNode, theme, depth + 1) : '';
      return `<span class="hv-lim"><span class="hv-lim-sup">${limHtml}</span><span>${eHtml}</span></span>`;
    }

    case 'eqArr': {
      const rows = findChildren(node, 'e')
        .map((e) => `<span class="hv-eqarr-row">${renderOmmlChildren(e, theme, depth + 1)}</span>`)
        .join('');
      return rows ? `<span class="hv-eqarr">${rows}</span>` : '';
    }

    case 'borderBox': {
      const eNode = findChild(node, 'e');
      const inner = eNode
        ? renderOmmlChildren(eNode, theme, depth + 1)
        : renderOmmlChildren(node, theme, depth + 1);
      return `<span class="hv-math-box">${inner}</span>`;
    }

    case 'box':
    case 'groupChr':
    case 'phant':
    case 'e':
    case 'num':
    case 'den':
    case 'sup':
    case 'sub':
    case 'deg':
    case 'fName':
    case 'lim': {
      const eNode =
        node.local === 'box' || node.local === 'groupChr' || node.local === 'phant'
          ? findChild(node, 'e')
          : undefined;
      return renderOmmlChildren(eNode ?? node, theme, depth + 1);
    }

    default: {
      if (node.local.endsWith('Pr')) return '';
      return renderOmmlChildren(node, theme, depth + 1);
    }
  }
}
