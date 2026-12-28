import {
  type DocHeaderFooter,
  type DocPageMarginsPx,
  type DocPageSetup,
  type DualModeDocOptions,
  bytesToBase64,
  wrapDocumentBodyHtml,
} from './format';
import {
  HV_TAB_MARKER,
  MAX_EMBEDDED_IMAGES_COUNT,
  MAX_EMBEDDED_IMAGE_BYTES,
  MAX_TOTAL_EMBEDDED_IMAGES_BYTES,
  MAX_ZIP_DOC_XML_BYTES,
  MAX_ZIP_META_XML_BYTES,
  MAX_ZIP_STYLES_XML_BYTES,
  type XmlNode,
  type ZipEntryIndex,
  collectPlainText,
  decodeXmlEntities,
  detectSafeImageMimeFromBytes,
  dirNameOfPath,
  escapeHtml,
  findChild,
  findChildren,
  findDescendant,
  formatCssNum,
  getAttr,
  hexRelativeLuminance,
  isSafeHref,
  isXmlNode,
  isZipBytes,
  normalizeSafeImageMime,
  parseXml,
  parseXmlToggle,
  parseZipCentralDirectory,
  readZipEntryBytes,
  readZipEntryUtf8,
  relsPathForPart,
  resolveWordRelativePath,
} from './ooxml/zipAndXml';
import {
  type DocDefaults,
  type NumberingLevel,
  type ParagraphBorders,
  type ParagraphFormat,
  type RelEntry,
  type RunFormat,
  type StyleDef,
  type TabStop,
  type ThemePalette,
  clampNum,
  computeLineHeightRatio,
  dxaToPx,
  formatBorderCss,
  mergeParagraphFormat,
  mergeRunFormat,
  parseNumberingXml,
  parseParagraphPropsNode,
  parseRelsXml,
  parseRunPropsNode,
  parseStylesXml,
  parseThemeXml,
  resolveStyleChain,
} from './ooxml/themeAndStyles';
import { renderOmmlNode } from './ooxml/ommlRenderer';
import { renderTableNode } from './ooxml/tableRenderer';

export interface ParsedOfficeDocument {
  html: string;
  title?: string;
  excerpt: string;
  searchText: string;
  metadataText?: string;
}

interface MammothImage {
  contentType?: string;
  readAsBase64String?: () => Promise<string>;
  read?: (encoding?: string) => Promise<string | Uint8Array>;
}

interface MammothConvertOptions {
  styleMap?: string[];
  convertImage?: unknown;
}

interface MammothBrowserApi {
  convertToHtml(
    input: { arrayBuffer: ArrayBuffer },
    options?: MammothConvertOptions
  ): Promise<{ value: string; messages?: unknown[] }>;
  images?: {
    imgElement: (
      handler: (image: MammothImage) => Promise<Record<string, string>>
    ) => unknown;
  };
}

let mammothPromise: Promise<MammothBrowserApi> | null = null;

async function loadMammoth(): Promise<MammothBrowserApi> {
  if (!mammothPromise) {
    mammothPromise = (async () => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const mod = await import('mammoth/mammoth.browser.min.js');
          const candidate =
            (mod as unknown as { default?: MammothBrowserApi }).default ??
            (mod as unknown as MammothBrowserApi);
          if (candidate && typeof candidate.convertToHtml === 'function') {
            return candidate;
          }
          const winMammoth = (globalThis as unknown as { mammoth?: MammothBrowserApi }).mammoth;
          if (winMammoth && typeof winMammoth.convertToHtml === 'function') {
            return winMammoth;
          }
          throw new Error('DOCX 解析引擎加载失败');
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('DOCX 解析引擎加载失败');
    })().catch((err) => {
      mammothPromise = null;
      throw err;
    });
  }
  return mammothPromise;
}

const MAMMOTH_STYLE_MAP: string[] = [
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='标题 5'] => h5:fresh",
  "p[style-name='标题 6'] => h6:fresh",
  "p[style-name='标题1'] => h1:fresh",
  "p[style-name='标题2'] => h2:fresh",
  "p[style-name='标题3'] => h3:fresh",
  "p[style-name='标题4'] => h4:fresh",
  "p[style-name='标题5'] => h5:fresh",
  "p[style-name='标题6'] => h6:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h5:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
  "p[style-name='heading 1'] => h1:fresh",
  "p[style-name='heading 2'] => h2:fresh",
  "p[style-name='heading 3'] => h3:fresh",
  "p[style-name='heading 4'] => h4:fresh",
  "p[style-name='heading 5'] => h5:fresh",
  "p[style-name='heading 6'] => h6:fresh",
  "p[style-name='1'] => h1:fresh",
  "p[style-name='2'] => h2:fresh",
  "p[style-name='3'] => h3:fresh",
  "p[style-name='4'] => h4:fresh",
  "p[style-name='5'] => h5:fresh",
  "p[style-name='6'] => h6:fresh",
  'p.Heading1 => h1:fresh',
  'p.Heading2 => h2:fresh',
  'p.Heading3 => h3:fresh',
  'p.Heading4 => h4:fresh',
  'p.Heading5 => h5:fresh',
  'p.Heading6 => h6:fresh',
  "p[style-name='Title'] => h1.hv-doc-title:fresh",
  "p[style-name='标题'] => h1.hv-doc-title:fresh",
  'p.Title => h1.hv-doc-title:fresh',
  "p[style-name='Subtitle'] => p.hv-doc-subtitle:fresh",
  "p[style-name='副标题'] => p.hv-doc-subtitle:fresh",
  'p.Subtitle => p.hv-doc-subtitle:fresh',
  "p[style-name='TOC Heading'] => h2:fresh",
  "p[style-name='目录标题'] => h2:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='引用'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote.hv-quote-intense:fresh",
  "p[style-name='明显引用'] => blockquote.hv-quote-intense:fresh",
  "p[style-name='Code'] => pre.hv-code-block:fresh",
  "p[style-name='Source Code'] => pre.hv-code-block:fresh",
  "r[style-name='Code Char'] => code",
  "r[style-name='Verbatim Char'] => code",
  'u => u',
  'strike => s',
];

// ============================================================================
// Semantic Block Classification
// ============================================================================

type SemanticBlockKind =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; className?: string }
  | { kind: 'subtitle' }
  | { kind: 'quote'; intense?: boolean }
  | { kind: 'code' }
  | { kind: 'paragraph' };

function matchHeadingFromLabel(rawLabel?: string): SemanticBlockKind | null {
  if (!rawLabel) return null;
  const label = rawLabel.trim();
  const lower = label.toLowerCase();

  if (lower === 'title' || label === '标题') {
    return { kind: 'heading', level: 1, className: 'hv-doc-title' };
  }
  if (lower === 'subtitle' || label === '副标题') {
    return { kind: 'subtitle' };
  }
  if (lower === 'toc heading' || label === '目录标题') {
    return { kind: 'heading', level: 2 };
  }
  if (lower === 'intense quote' || label === '明显引用') {
    return { kind: 'quote', intense: true };
  }
  if (lower === 'quote' || label === '引用') {
    return { kind: 'quote' };
  }
  if (lower === 'code' || lower === 'source code' || label === '代码') {
    return { kind: 'code' };
  }

  const m =
    /^(?:heading\s*([1-6])|标题\s*([1-6])|([1-6]))$/i.exec(label) ??
    /^(?:heading([1-6]))$/i.exec(lower);
  if (m) {
    const digit = Number.parseInt(m[1] || m[2] || m[3], 10);
    if (digit >= 1 && digit <= 6) {
      return { kind: 'heading', level: digit as 1 | 2 | 3 | 4 | 5 | 6 };
    }
  }
  return null;
}

function resolveBlockKind(
  styleId: string | undefined,
  styleChain: StyleDef[],
  directOutlineLvl: number | undefined
): SemanticBlockKind {
  // 1) Direct label match on styleId itself (important when styles.xml is omitted!)
  const directIdMatch = matchHeadingFromLabel(styleId);
  if (directIdMatch) return directIdMatch;

  // 2) Walk style inheritance chain in styles.xml
  for (const def of styleChain) {
    const byName = matchHeadingFromLabel(def.name) ?? matchHeadingFromLabel(def.id);
    if (byName) return byName;
  }

  // 3) Direct or inherited outlineLvl (0..5 -> h1..h6)
  if (directOutlineLvl !== undefined && directOutlineLvl >= 0 && directOutlineLvl <= 5) {
    return { kind: 'heading', level: (directOutlineLvl + 1) as 1 | 2 | 3 | 4 | 5 | 6 };
  }
  for (const def of styleChain) {
    const lvl = def.pPr?.outlineLvl;
    if (lvl !== undefined && lvl >= 0 && lvl <= 5) {
      return { kind: 'heading', level: (lvl + 1) as 1 | 2 | 3 | 4 | 5 | 6 };
    }
  }

  return { kind: 'paragraph' };
}

function isTocStyle(styleId: string | undefined, styleChain: StyleDef[]): boolean {
  const candidates = [styleId, ...styleChain.flatMap((d) => [d.id, d.name])];
  for (const c of candidates) {
    if (!c) continue;
    const lower = c.toLowerCase();
    if (/^toc\s*\d*$/.test(lower) || lower.includes('toc ') || c.includes('目录')) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// High-Fidelity OOXML Render Context & Image Resolution
// ============================================================================

interface RenderContext {
  bytes: Uint8Array;
  zipIndex: ZipEntryIndex;
  baseDir: string;
  rels: Map<string, RelEntry>;
  theme: ThemePalette;
  styles: Map<string, StyleDef>;
  defaults: DocDefaults;
  defaultParagraphStyleId?: string;
  defaultTableStyleId?: string;
  defaultFontFamily?: string;
  defaultFontSizePt?: number;
  defaultLineHeight?: number;
  numbering: Map<string, Map<number, NumberingLevel>>;
  imageCache: Map<string, string | null>;
  imageBudget: { count: number; totalBytes: number };
}

async function resolveEmbeddedImageDataUri(
  ctx: RenderContext,
  rId: string
): Promise<string | null> {
  const rel = ctx.rels.get(rId);
  if (!rel || rel.external) return null;

  const entryPath = resolveWordRelativePath(ctx.baseDir, rel.target);
  if (ctx.imageCache.has(entryPath)) {
    return ctx.imageCache.get(entryPath) ?? null;
  }

  if (ctx.imageBudget.count >= MAX_EMBEDDED_IMAGES_COUNT) {
    ctx.imageCache.set(entryPath, null);
    return null;
  }

  const imgBytes = await readZipEntryBytes(
    ctx.bytes,
    ctx.zipIndex,
    entryPath,
    MAX_EMBEDDED_IMAGE_BYTES
  );
  if (!imgBytes || imgBytes.byteLength === 0) {
    ctx.imageCache.set(entryPath, null);
    return null;
  }

  if (ctx.imageBudget.totalBytes + imgBytes.byteLength > MAX_TOTAL_EMBEDDED_IMAGES_BYTES) {
    ctx.imageCache.set(entryPath, null);
    return null;
  }

  const mime = detectSafeImageMimeFromBytes(imgBytes, entryPath);
  if (!mime) {
    ctx.imageCache.set(entryPath, null);
    return null;
  }

  ctx.imageBudget.totalBytes += imgBytes.byteLength;
  ctx.imageBudget.count += 1;
  const dataUri = `data:${mime};base64,${bytesToBase64(imgBytes)}`;
  ctx.imageCache.set(entryPath, dataUri);
  return dataUri;
}

// ============================================================================
// Run Formatting, Complex Fields, Tabs & Inline Rendering
// ============================================================================

function applyRunFormatHtml(
  innerHtml: string,
  fmt: RunFormat,
  paraBaseFmt: { fontSizePt?: number; fontFamily?: string; color?: string; bold?: boolean }
): string {
  if (!innerHtml) return '';
  let out = innerHtml;
  if (fmt.isCode) {
    out = `<code>${out}</code>`;
  }
  if (fmt.vertAlign === 'superscript') {
    out = `<sup>${out}</sup>`;
  } else if (fmt.vertAlign === 'subscript') {
    out = `<sub>${out}</sub>`;
  }
  if (fmt.strike) out = `<s>${out}</s>`;
  if (fmt.underline) out = `<u>${out}</u>`;
  if (fmt.italic) out = `<em>${out}</em>`;
  if (fmt.bold) out = `<strong>${out}</strong>`;

  const styles: string[] = [];
  if (fmt.color && fmt.color !== '#000000') {
    styles.push(`color:${fmt.color}`);
  } else if (fmt.highlightFg) {
    styles.push(`color:${fmt.highlightFg}`);
  }
  if (fmt.highlightBg) {
    styles.push(`background-color:${fmt.highlightBg};padding:0.04em 0.18em;border-radius:3px`);
  }
  if (fmt.fontSizePt !== undefined) {
    const basePt = paraBaseFmt.fontSizePt ?? 11;
    if (Math.abs(fmt.fontSizePt - basePt) >= 0.5) {
      styles.push(`--hv-fs-pt:${formatCssNum(fmt.fontSizePt, 1)}`);
    }
  }
  if (fmt.fontFamily && fmt.fontFamily !== paraBaseFmt.fontFamily) {
    styles.push(`font-family:'${fmt.fontFamily}',sans-serif`);
  }

  if (styles.length > 0) {
    out = `<span style="${styles.join(';')}">${out}</span>`;
  }
  return out;
}

interface ParsedFieldInstr {
  kind: 'none' | 'hyperlink' | 'page' | 'numpages';
  href?: string;
}

function parseFieldInstruction(rawInstr: string): ParsedFieldInstr {
  const instr = rawInstr.trim();
  if (!instr) return { kind: 'none' };

  if (/^PAGE\b/i.test(instr)) {
    return { kind: 'page' };
  }
  if (/^NUMPAGES\b/i.test(instr)) {
    return { kind: 'numpages' };
  }

  const hlMatch = /^HYPERLINK\s+([\s\S]+)$/i.exec(instr);
  if (hlMatch) {
    const rest = hlMatch[1].trim();
    // Internal anchor switch: HYPERLINK \l "_Toc123"
    const anchorMatch = /(?:^|\s)\\l\s+(?:"([^"]+)"|([^\s\\"]+))/i.exec(rest);
    if (anchorMatch) {
      const anchorVal = (anchorMatch[1] || anchorMatch[2] || '').trim();
      const href = anchorVal.startsWith('#') ? anchorVal : `#${anchorVal}`;
      if (isSafeHref(href)) {
        return { kind: 'hyperlink', href };
      }
      return { kind: 'none' };
    }
    // External link: HYPERLINK "https://..." (skip optional switches like \o "tip")
    const quotedMatch = /^"([^"]+)"/.exec(rest);
    const urlCandidate = quotedMatch
      ? quotedMatch[1].trim()
      : rest.split(/\s+/).find((tok) => !tok.startsWith('\\'))?.trim();
    if (urlCandidate && isSafeHref(urlCandidate)) {
      return { kind: 'hyperlink', href: urlCandidate };
    }
  }

  return { kind: 'none' };
}

interface FieldFrame {
  phase: 'instr' | 'result';
  instr: string;
  parsed: ParsedFieldInstr;
  resultParts: string[];
}

interface InlineRenderOutput {
  html: string;
  leadingBlocks: string[];
  trailingBlocks: string[];
}

function wrapFieldResult(parsed: ParsedFieldInstr, innerHtml: string): string {
  if (parsed.kind === 'hyperlink' && parsed.href) {
    return innerHtml
      ? `<a href="${escapeHtml(parsed.href)}" rel="noopener noreferrer">${innerHtml}</a>`
      : '';
  }
  if (parsed.kind === 'page') {
    return `<span class="hv-field-page">${innerHtml || '1'}</span>`;
  }
  if (parsed.kind === 'numpages') {
    return `<span class="hv-field-numpages">${innerHtml || '1'}</span>`;
  }
  return innerHtml;
}

function extractImageExtentWidthPx(node: XmlNode): number | null {
  const extent = findDescendant(node, 'extent');
  if (!extent) return null;
  const cxRaw = getAttr(extent, 'cx');
  if (!cxRaw) return null;
  const cx = Number.parseFloat(cxRaw);
  if (!Number.isFinite(cx) || cx <= 0) return null;
  // 1 inch = 914400 EMU = 96 px -> 1 px = 9525 EMU
  const widthPx = Math.round(cx / 9525);
  if (widthPx < 8 || widthPx > 2000) return null;
  return widthPx;
}

async function renderDrawingOrPict(
  ctx: RenderContext,
  node: XmlNode
): Promise<InlineRenderOutput> {
  const trailingBlocks: string[] = [];
  const inlineParts: string[] = [];

  // Check for embedded textbox (<w:txbxContent>)
  const txbx = findDescendant(node, 'txbxContent');
  if (txbx) {
    const boxHtml = await renderBlockContainer(ctx, txbx);
    if (boxHtml.trim()) {
      trailingBlocks.push(`<div class="hv-textbox">${boxHtml}</div>`);
    }
    return { html: '', leadingBlocks: [], trailingBlocks };
  }

  // Check for modern drawing blip (<a:blip r:embed="..."/>)
  const blip = findDescendant(node, 'blip');
  const embedId = blip ? getAttr(blip, 'embed') ?? getAttr(blip, 'link') : undefined;
  if (embedId) {
    const dataUri = await resolveEmbeddedImageDataUri(ctx, embedId);
    if (dataUri) {
      const docPr = findDescendant(node, 'docPr');
      const alt = getAttr(docPr, 'descr') ?? getAttr(docPr, 'title') ?? getAttr(docPr, 'name') ?? '';
      const widthPx = extractImageExtentWidthPx(node);
      const styleAttr = widthPx ? ` style="width:${widthPx}px;max-width:100%;height:auto"` : '';
      inlineParts.push(
        `<img src="${dataUri}"${alt ? ` alt="${escapeHtml(alt.slice(0, 200))}"` : ''}${styleAttr} loading="lazy" />`
      );
    }
    return { html: inlineParts.join(''), leadingBlocks: [], trailingBlocks };
  }

  // Legacy VML image (<v:imagedata r:id="..."/>)
  const imageData = findDescendant(node, 'imagedata');
  const vmlId = imageData ? getAttr(imageData, 'id') : undefined;
  if (vmlId) {
    const dataUri = await resolveEmbeddedImageDataUri(ctx, vmlId);
    if (dataUri) {
      const title = getAttr(imageData, 'title') ?? '';
      inlineParts.push(
        `<img src="${dataUri}"${title ? ` alt="${escapeHtml(title.slice(0, 200))}"` : ''} loading="lazy" />`
      );
    }
  }

  return { html: inlineParts.join(''), leadingBlocks: [], trailingBlocks };
}

interface InlineEmitterState {
  parts: string[];
  leadingBlocks: string[];
  trailingBlocks: string[];
  fieldStack: FieldFrame[];
  hasVisibleContent: boolean;
}

function isInsideFieldInstruction(state: InlineEmitterState): boolean {
  for (const frame of state.fieldStack) {
    if (frame.phase === 'instr') return true;
  }
  return false;
}

function emitInlineChunk(state: InlineEmitterState, html: string): void {
  if (!html || isInsideFieldInstruction(state)) return;
  const plainCheck = html.replace(/<[^>]+>/g, '').trim();
  if (plainCheck || /<img\b|<span class="hv-(?:math|field)/i.test(html)) {
    state.hasVisibleContent = true;
  }
  for (let i = state.fieldStack.length - 1; i >= 0; i--) {
    const frame = state.fieldStack[i];
    if (frame.phase === 'result' && frame.parsed.kind !== 'none') {
      frame.resultParts.push(html);
      return;
    }
  }
  state.parts.push(html);
}

function emitPageBreak(state: InlineEmitterState, kind: 'explicit' | 'rendered' | 'section'): void {
  if (isInsideFieldInstruction(state)) return;
  const div = `<div class="hv-page-break" data-kind="${kind}"></div>`;
  if (!state.hasVisibleContent) {
    state.leadingBlocks.push(div);
  } else {
    state.trailingBlocks.push(div);
  }
}

async function renderRunIntoState(
  ctx: RenderContext,
  runNode: XmlNode,
  inheritedFmt: RunFormat,
  paraBaseFmt: { fontSizePt?: number; fontFamily?: string },
  state: InlineEmitterState
): Promise<void> {
  const rPrNode = findChild(runNode, 'rPr');
  const rStyleId = getAttr(findChild(rPrNode, 'rStyle'), 'val');
  let fmt = inheritedFmt;
  if (rStyleId) {
    const chain = resolveStyleChain(rStyleId, ctx.styles).reverse();
    for (const def of chain) {
      if (def.rPr) fmt = mergeRunFormat(fmt, def.rPr);
    }
  }
  if (rPrNode) {
    fmt = mergeRunFormat(fmt, parseRunPropsNode(rPrNode, ctx.theme));
  }

  let textBuf = '';
  const flushText = (): void => {
    if (!textBuf) return;
    const raw = textBuf;
    textBuf = '';
    if (isInsideFieldInstruction(state)) return;
    if (raw === HV_TAB_MARKER) {
      emitInlineChunk(state, HV_TAB_MARKER);
      return;
    }
    emitInlineChunk(state, applyRunFormatHtml(escapeHtml(raw), fmt, paraBaseFmt));
  };

  for (const ch of runNode.children) {
    if (!isXmlNode(ch)) continue;
    switch (ch.local) {
      case 'rPr':
        break;
      case 'fldChar': {
        flushText();
        const fldType = (getAttr(ch, 'fldCharType') ?? '').trim().toLowerCase();
        if (fldType === 'begin') {
          state.fieldStack.push({
            phase: 'instr',
            instr: '',
            parsed: { kind: 'none' },
            resultParts: [],
          });
        } else if (fldType === 'separate') {
          const top = state.fieldStack[state.fieldStack.length - 1];
          if (top && top.phase === 'instr') {
            top.phase = 'result';
            top.parsed = parseFieldInstruction(top.instr);
          }
        } else if (fldType === 'end') {
          const finished = state.fieldStack.pop();
          if (finished && finished.phase === 'result' && finished.parsed.kind !== 'none') {
            const wrapped = wrapFieldResult(finished.parsed, finished.resultParts.join(''));
            if (wrapped) {
              emitInlineChunk(state, wrapped);
            }
          }
        }
        break;
      }
      case 'instrText': {
        flushText();
        const top = state.fieldStack[state.fieldStack.length - 1];
        if (top && top.phase === 'instr') {
          top.instr += collectPlainText(ch);
        }
        break;
      }
      case 't':
      case 'delText':
        textBuf += collectPlainText(ch);
        break;
      case 'tab':
        flushText();
        emitInlineChunk(state, HV_TAB_MARKER);
        break;
      case 'noBreakHyphen':
        textBuf += '-';
        break;
      case 'softHyphen':
        break;
      case 'cr':
        flushText();
        emitInlineChunk(state, '<br />');
        break;
      case 'lastRenderedPageBreak':
        flushText();
        emitPageBreak(state, 'rendered');
        break;
      case 'br': {
        flushText();
        const brType = (getAttr(ch, 'type') ?? '').toLowerCase();
        if (brType === 'page') {
          emitPageBreak(state, 'explicit');
        } else {
          emitInlineChunk(state, '<br />');
        }
        break;
      }
      case 'drawing':
      case 'pict':
      case 'object': {
        flushText();
        if (!isInsideFieldInstruction(state)) {
          const res = await renderDrawingOrPict(ctx, ch);
          if (res.html) emitInlineChunk(state, res.html);
          if (res.trailingBlocks.length > 0) state.trailingBlocks.push(...res.trailingBlocks);
        }
        break;
      }
      case 'AlternateContent': {
        flushText();
        if (!isInsideFieldInstruction(state)) {
          const res = await renderAlternateContentInline(ctx, ch, fmt, paraBaseFmt);
          if (res.html) emitInlineChunk(state, res.html);
          if (res.leadingBlocks.length > 0) state.leadingBlocks.push(...res.leadingBlocks);
          if (res.trailingBlocks.length > 0) state.trailingBlocks.push(...res.trailingBlocks);
        }
        break;
      }
      default:
        break;
    }
  }

  flushText();
}

async function renderAlternateContentInline(
  ctx: RenderContext,
  acNode: XmlNode,
  inheritedFmt: RunFormat,
  paraBaseFmt: { fontSizePt?: number; fontFamily?: string }
): Promise<InlineRenderOutput> {
  const choice = findChild(acNode, 'Choice');
  if (choice) {
    const choiceRes = await renderInlineChildren(ctx, choice, inheritedFmt, paraBaseFmt);
    if (
      choiceRes.html.trim() ||
      choiceRes.leadingBlocks.length > 0 ||
      choiceRes.trailingBlocks.length > 0
    ) {
      return choiceRes;
    }
  }
  const fallback = findChild(acNode, 'Fallback');
  if (fallback) {
    return renderInlineChildren(ctx, fallback, inheritedFmt, paraBaseFmt);
  }
  return { html: '', leadingBlocks: [], trailingBlocks: [] };
}

async function renderInlineChildren(
  ctx: RenderContext,
  parent: XmlNode,
  inheritedFmt: RunFormat,
  paraBaseFmt: { fontSizePt?: number; fontFamily?: string }
): Promise<InlineRenderOutput> {
  const state: InlineEmitterState = {
    parts: [],
    leadingBlocks: [],
    trailingBlocks: [],
    fieldStack: [],
    hasVisibleContent: false,
  };

  const walkChildren = async (container: XmlNode): Promise<void> => {
    for (const ch of container.children) {
      if (!isXmlNode(ch)) continue;
      switch (ch.local) {
        case 'pPr':
        case 'del':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr':
        case 'commentRangeStart':
        case 'commentRangeEnd':
          break;
        case 'r': {
          await renderRunIntoState(ctx, ch, inheritedFmt, paraBaseFmt, state);
          break;
        }
        case 'hyperlink': {
          if (isInsideFieldInstruction(state)) break;
          const inner = await renderInlineChildren(ctx, ch, inheritedFmt, paraBaseFmt);
          if (inner.leadingBlocks.length > 0) state.leadingBlocks.push(...inner.leadingBlocks);
          if (inner.trailingBlocks.length > 0) state.trailingBlocks.push(...inner.trailingBlocks);
          const rId = getAttr(ch, 'id');
          const anchor = getAttr(ch, 'anchor');
          let href: string | undefined;
          if (rId) {
            const rel = ctx.rels.get(rId);
            if (rel?.target) href = rel.target;
          } else if (anchor) {
            href = `#${anchor}`;
          }
          if (href && isSafeHref(href) && inner.html) {
            emitInlineChunk(
              state,
              `<a href="${escapeHtml(href.trim())}" rel="noopener noreferrer">${inner.html}</a>`
            );
          } else if (inner.html) {
            emitInlineChunk(state, inner.html);
          }
          break;
        }
        case 'oMath': {
          if (isInsideFieldInstruction(state)) break;
          const mathHtml = renderOmmlNode(ch, true, ctx.theme);
          if (mathHtml) emitInlineChunk(state, mathHtml);
          break;
        }
        case 'oMathPara': {
          if (isInsideFieldInstruction(state)) break;
          const blockMath = renderOmmlNode(ch, true, ctx.theme);
          if (blockMath) state.trailingBlocks.push(blockMath);
          break;
        }
        case 'fldSimple': {
          if (isInsideFieldInstruction(state)) break;
          const inner = await renderInlineChildren(ctx, ch, inheritedFmt, paraBaseFmt);
          if (inner.leadingBlocks.length > 0) state.leadingBlocks.push(...inner.leadingBlocks);
          if (inner.trailingBlocks.length > 0) state.trailingBlocks.push(...inner.trailingBlocks);
          const parsed = parseFieldInstruction(getAttr(ch, 'instr') ?? '');
          const wrapped = wrapFieldResult(parsed, inner.html);
          if (wrapped) emitInlineChunk(state, wrapped);
          break;
        }
        case 'ins':
        case 'smartTag': {
          await walkChildren(ch);
          break;
        }
        case 'sdt': {
          const sdtContent = findChild(ch, 'sdtContent');
          if (sdtContent) {
            await walkChildren(sdtContent);
          }
          break;
        }
        case 'drawing':
        case 'pict': {
          if (isInsideFieldInstruction(state)) break;
          const res = await renderDrawingOrPict(ctx, ch);
          if (res.html) emitInlineChunk(state, res.html);
          if (res.trailingBlocks.length > 0) state.trailingBlocks.push(...res.trailingBlocks);
          break;
        }
        case 'AlternateContent': {
          if (isInsideFieldInstruction(state)) break;
          const res = await renderAlternateContentInline(ctx, ch, inheritedFmt, paraBaseFmt);
          if (res.html) emitInlineChunk(state, res.html);
          if (res.leadingBlocks.length > 0) state.leadingBlocks.push(...res.leadingBlocks);
          if (res.trailingBlocks.length > 0) state.trailingBlocks.push(...res.trailingBlocks);
          break;
        }
        default:
          break;
      }
    }
  };

  await walkChildren(parent);

  // Flush any unclosed result frames safely so no visible text is ever dropped.
  while (state.fieldStack.length > 0) {
    const leftover = state.fieldStack.pop()!;
    if (leftover.phase === 'result' && leftover.parsed.kind !== 'none') {
      const wrapped = wrapFieldResult(leftover.parsed, leftover.resultParts.join(''));
      if (wrapped) state.parts.push(wrapped);
    }
  }

  return {
    html: state.parts.join(''),
    leadingBlocks: state.leadingBlocks,
    trailingBlocks: state.trailingBlocks,
  };
}

// ============================================================================
// Tag-Balanced Tab-Stop / TOC Row Splitting
// ============================================================================

const VOID_HTML_TAGS = new Set(['br', 'img', 'hr', 'col', 'meta', 'link', 'input']);

function splitHtmlAtMarker(html: string, markerIndex: number, markerLen: number): [string, string] {
  const rawLeft = html.slice(0, markerIndex);
  const rawRight = html.slice(markerIndex + markerLen);

  // Track open inline tags in rawLeft so both halves remain well-formed HTML (e.g. inside <a>...</a>).
  const openTags: Array<{ name: string; raw: string }> = [];
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(rawLeft)) !== null) {
    const full = m[0];
    const name = m[1].toLowerCase();
    if (VOID_HTML_TAGS.has(name) || full.endsWith('/>')) continue;
    if (full.startsWith('</')) {
      for (let i = openTags.length - 1; i >= 0; i--) {
        if (openTags[i].name === name) {
          openTags.length = i;
          break;
        }
      }
    } else {
      openTags.push({ name, raw: full });
    }
  }

  const closeSuffix = openTags
    .slice()
    .reverse()
    .map((t) => `</${t.name}>`)
    .join('');
  const reopenPrefix = openTags.map((t) => t.raw).join('');

  return [`${rawLeft}${closeSuffix}`, `${reopenPrefix}${rawRight}`];
}

function formatTabStopsHtml(
  html: string,
  tabStops: TabStop[] | undefined,
  tocStyled: boolean
): string {
  if (!html.includes(HV_TAB_MARKER)) return html;

  const rightStop = tabStops?.find((t) => t.val === 'right' || t.val === 'end');
  const lastIdx = html.lastIndexOf(HV_TAB_MARKER);
  const rightPlain = html
    .slice(lastIdx + HV_TAB_MARKER.length)
    .replace(/<[^>]+>/g, '')
    .trim();

  const looksLikeTocRightTail =
    rightPlain.length > 0 &&
    (/^(?:\d{1,5}|[ivxlcdmIVXLCDM]{1,7}|[Pp]\.?\s*\d{1,4}|第?\d{1,4}页?)$/.test(rightPlain) ||
      (tocStyled && rightPlain.length <= 12));

  if (!rightStop && !looksLikeTocRightTail) {
    return html.split(HV_TAB_MARKER).join('<span class="hv-tab-gap"></span>');
  }

  const [rawLeft, right] = splitHtmlAtMarker(html, lastIdx, HV_TAB_MARKER.length);
  const left = rawLeft.split(HV_TAB_MARKER).join('<span class="hv-tab-gap"></span>');
  const leader = rightStop?.leader ?? (tocStyled ? 'dot' : 'none');

  return `<span class="hv-tab-row"><span class="hv-tab-left">${left}</span><span class="hv-tab-leader hv-leader-${leader}"></span><span class="hv-tab-right">${right}</span></span>`;
}

// ============================================================================
// Paragraph Styling, Callout Box Detection & Merging, Block Container Render
// ============================================================================

function getAlignmentClass(jc?: string): string {
  switch (jc) {
    case 'center':
      return 'hv-align-center';
    case 'right':
    case 'end':
      return 'hv-align-right';
    case 'both':
    case 'distribute':
      return 'hv-align-justify';
    default:
      return '';
  }
}

function hasVisibleBorder(spec: ParagraphBorders[keyof ParagraphBorders]): boolean {
  return Boolean(spec && spec.style !== 'none' && spec.widthPx > 0);
}

interface ParaBoxDescriptor {
  signature: string;
  styleParts: string[];
  hasDarkBg: boolean;
}

function buildParaBoxDescriptor(pFmt: ParagraphFormat): ParaBoxDescriptor | null {
  const bdr = pFmt.pBdr;
  const hasTop = hasVisibleBorder(bdr?.top);
  const hasRight = hasVisibleBorder(bdr?.right);
  const hasBottom = hasVisibleBorder(bdr?.bottom);
  const hasLeft = hasVisibleBorder(bdr?.left);
  const isBox = Boolean(pFmt.shdBg || hasLeft || (hasTop && hasRight && hasBottom && hasLeft));
  if (!isBox) return null;

  const styleParts: string[] = [];
  if (pFmt.shdBg) {
    styleParts.push(`background-color:${pFmt.shdBg}`);
  }
  const hasDarkBg = Boolean(pFmt.shdBg && hexRelativeLuminance(pFmt.shdBg) < 0.28);
  if (hasDarkBg) {
    styleParts.push('color:#ffffff');
  }

  const sides: Array<['top' | 'right' | 'bottom' | 'left', ParagraphBorders['top']]> = [
    ['top', bdr?.top],
    ['right', bdr?.right],
    ['bottom', bdr?.bottom],
    ['left', bdr?.left],
  ];
  for (const [side, spec] of sides) {
    if (spec && hasVisibleBorder(spec)) {
      styleParts.push(`border-${side}:${formatBorderCss(spec)}`);
      if (spec.spacePt !== undefined && spec.spacePt > 0) {
        styleParts.push(`padding-${side}:${formatCssNum(clampNum(spec.spacePt * 1.33, 1, 40), 1)}px`);
      }
    }
  }
  if (pFmt.indLeftPx !== undefined && pFmt.indLeftPx > 0) {
    styleParts.push(`--hv-ind-l:${formatCssNum(pFmt.indLeftPx, 1)}px`);
  }
  if (pFmt.indRightPx !== undefined && pFmt.indRightPx > 0) {
    styleParts.push(`--hv-ind-r:${formatCssNum(pFmt.indRightPx, 1)}px`);
  }

  const sig = JSON.stringify({
    bg: pFmt.shdBg ?? '',
    t: bdr?.top ? formatBorderCss(bdr.top) : '',
    r: bdr?.right ? formatBorderCss(bdr.right) : '',
    b: bdr?.bottom ? formatBorderCss(bdr.bottom) : '',
    l: bdr?.left ? formatBorderCss(bdr.left) : '',
    il: pFmt.indLeftPx ?? 0,
    ir: pFmt.indRightPx ?? 0,
  });

  return { signature: sig, styleParts, hasDarkBg };
}

function buildParaStyleParts(
  pFmt: ParagraphFormat,
  ctx: RenderContext,
  opts: {
    includeBoxStyles: boolean;
    hasDarkBg?: boolean;
    explicitFontSizePt?: number;
    explicitFontFamily?: string;
    includeLineHeight: boolean;
  }
): { styleParts: string[]; hasBottomRule: boolean } {
  const styles: string[] = [];
  let hasBottomRule = false;

  if (opts.includeBoxStyles) {
    if (pFmt.shdBg) styles.push(`background-color:${pFmt.shdBg}`);
    if (opts.hasDarkBg) styles.push('color:#ffffff');
    const bdr = pFmt.pBdr;
    const sides: Array<['top' | 'right' | 'bottom' | 'left', ParagraphBorders['top']]> = [
      ['top', bdr?.top],
      ['right', bdr?.right],
      ['bottom', bdr?.bottom],
      ['left', bdr?.left],
    ];
    for (const [side, spec] of sides) {
      if (spec && hasVisibleBorder(spec)) {
        styles.push(`border-${side}:${formatBorderCss(spec)}`);
        if (side === 'bottom') {
          hasBottomRule = true;
          if (spec.spacePt !== undefined && spec.spacePt > 0) {
            styles.push(`padding-bottom:${formatCssNum(clampNum(spec.spacePt * 1.33, 1, 40), 1)}px`);
          }
        } else if (spec.spacePt !== undefined && spec.spacePt > 0) {
          styles.push(`padding-${side}:${formatCssNum(clampNum(spec.spacePt * 1.33, 1, 40), 1)}px`);
        }
      }
    }
    if (pFmt.indLeftPx !== undefined && pFmt.indLeftPx > 0) {
      styles.push(`--hv-ind-l:${formatCssNum(pFmt.indLeftPx, 1)}px`);
    }
    if (pFmt.indRightPx !== undefined && pFmt.indRightPx > 0) {
      styles.push(`--hv-ind-r:${formatCssNum(pFmt.indRightPx, 1)}px`);
    }
  }

  if (pFmt.indFirstLinePx !== undefined && pFmt.indFirstLinePx !== 0) {
    styles.push(`--hv-ind-fl:${formatCssNum(pFmt.indFirstLinePx, 1)}px`);
  }
  if (pFmt.spacingBeforePx !== undefined) {
    styles.push(`--hv-sp-b:${formatCssNum(pFmt.spacingBeforePx, 1)}px`);
  }
  if (pFmt.spacingAfterPx !== undefined) {
    styles.push(`--hv-sp-a:${formatCssNum(pFmt.spacingAfterPx, 1)}px`);
  }
  if (opts.includeLineHeight) {
    const ratio = computeLineHeightRatio(pFmt, opts.explicitFontSizePt ?? ctx.defaultFontSizePt);
    if (ratio !== undefined) {
      styles.push(`--hv-lh:${formatCssNum(ratio, 2)}`);
    }
  }
  if (opts.explicitFontSizePt !== undefined) {
    styles.push(`--hv-fs-pt:${formatCssNum(opts.explicitFontSizePt, 1)}`);
  }
  if (opts.explicitFontFamily && opts.explicitFontFamily !== ctx.defaultFontFamily) {
    styles.push(`font-family:'${opts.explicitFontFamily}',sans-serif`);
  }

  return { styleParts: styles, hasBottomRule };
}

interface PendingCalloutGroup {
  box: ParaBoxDescriptor;
  items: Array<{ tag: string; classes: string[]; styleParts: string[]; html: string }>;
}

async function renderBlockContainer(
  ctx: RenderContext,
  container: XmlNode,
  extraRunFmt?: RunFormat
): Promise<string> {
  const blocks: string[] = [];
  const listStack: Array<{ tag: 'ol' | 'ul'; level: number; numId: string }> = [];
  let pendingCallout: PendingCalloutGroup | null = null;

  const closeListsDownTo = (targetDepth: number): void => {
    while (listStack.length > targetDepth) {
      const popped = listStack.pop()!;
      blocks.push(`</${popped.tag}>`);
    }
  };

  const flushCallout = (): void => {
    if (!pendingCallout) return;
    const grp = pendingCallout;
    pendingCallout = null;
    if (grp.items.length === 1) {
      const it = grp.items[0];
      const cls = ['hv-para-box', ...it.classes];
      const mergedStyles = [...grp.box.styleParts, ...it.styleParts];
      const clsAttr = ` class="${cls.join(' ')}"`;
      const styleAttr = mergedStyles.length > 0 ? ` style="${mergedStyles.join(';')}"` : '';
      blocks.push(`<${it.tag}${clsAttr}${styleAttr}>${it.html}</${it.tag}>`);
      return;
    }
    const inner = grp.items
      .map((it) => {
        const clsAttr = it.classes.length > 0 ? ` class="${it.classes.join(' ')}"` : '';
        const styleAttr = it.styleParts.length > 0 ? ` style="${it.styleParts.join(';')}"` : '';
        return `<${it.tag}${clsAttr}${styleAttr}>${it.html}</${it.tag}>`;
      })
      .join('\n');
    const divStyle = grp.box.styleParts.length > 0 ? ` style="${grp.box.styleParts.join(';')}"` : '';
    blocks.push(`<div class="hv-para-box"${divStyle}>\n${inner}\n</div>`);
  };

  // Flatten top-level SDTs while knowing whether more content follows (for mid-document sectPr page breaks).
  const flattenedChildren: XmlNode[] = [];
  const collectChildren = (node: XmlNode): void => {
    for (const ch of node.children) {
      if (!isXmlNode(ch)) continue;
      if (ch.local === 'sdt') {
        const sdtContent = findChild(ch, 'sdtContent');
        if (sdtContent) collectChildren(sdtContent);
      } else if (ch.local !== 'sectPr') {
        flattenedChildren.push(ch);
      }
    }
  };
  collectChildren(container);

  const processNode = async (ch: XmlNode, idx: number): Promise<void> => {
    if (ch.local === 'tbl') {
      flushCallout();
      closeListsDownTo(0);
      const tblHtml = await renderTableNode(
        {
          styles: ctx.styles,
          defaultTableStyleId: ctx.defaultTableStyleId,
          theme: ctx.theme,
          renderBlockContainer: (cellNode, cellRunFmt) =>
            renderBlockContainer(ctx, cellNode, cellRunFmt),
        },
        ch
      );
      if (tblHtml) blocks.push(tblHtml);
      return;
    }

    if (ch.local === 'oMathPara') {
      flushCallout();
      closeListsDownTo(0);
      const mathHtml = renderOmmlNode(ch, true, ctx.theme);
      if (mathHtml) blocks.push(mathHtml);
      return;
    }

    if (ch.local !== 'p') return;

    const pPr = findChild(ch, 'pPr');
    const rawStyleId = getAttr(findChild(pPr, 'pStyle'), 'val');
    const effectiveStyleId = rawStyleId ?? ctx.defaultParagraphStyleId;
    const styleChain = resolveStyleChain(effectiveStyleId, ctx.styles);
    const directPFmt = parseParagraphPropsNode(pPr, ctx.theme);
    const semantic = resolveBlockKind(rawStyleId, styleChain, directPFmt.outlineLvl);
    const tocStyled = isTocStyle(rawStyleId, styleChain);

    // Inherit paragraph formatting: docDefaults.pPr -> styleChain (base -> derived) -> direct pPr
    let pFmt: ParagraphFormat = { ...ctx.defaults.pPr };
    let hasExplicitLineHeight = false;
    for (let i = styleChain.length - 1; i >= 0; i--) {
      const sp = styleChain[i].pPr;
      if (sp) {
        pFmt = mergeParagraphFormat(pFmt, sp);
        if (sp.lineVal !== undefined) hasExplicitLineHeight = true;
      }
    }
    pFmt = mergeParagraphFormat(pFmt, directPFmt);
    if (directPFmt.lineVal !== undefined) hasExplicitLineHeight = true;

    // Inherit run formatting: docDefaults -> styleChain -> extraRunFmt (table style).
    // Per ECMA-376 §17.3.1.29, <w:pPr><w:rPr> styles only the paragraph mark (¶), NOT sibling <w:r> runs.
    let inheritedRunFmt: RunFormat = { ...ctx.defaults.rPr };
    let explicitParaFontSizePt: number | undefined;
    let explicitParaFontFamily: string | undefined;
    for (let i = styleChain.length - 1; i >= 0; i--) {
      const sr = styleChain[i].rPr;
      if (sr) {
        inheritedRunFmt = mergeRunFormat(inheritedRunFmt, sr);
        if (sr.fontSizePt !== undefined) explicitParaFontSizePt = sr.fontSizePt;
        if (sr.fontFamily !== undefined) explicitParaFontFamily = sr.fontFamily;
      }
    }
    if (extraRunFmt) {
      inheritedRunFmt = mergeRunFormat(inheritedRunFmt, extraRunFmt);
      if (extraRunFmt.fontSizePt !== undefined) explicitParaFontSizePt = extraRunFmt.fontSizePt;
    }

    // Only emit --hv-fs-pt on block if explicitly specified and distinct from doc default
    const blockFsPt =
      explicitParaFontSizePt !== undefined &&
      (ctx.defaultFontSizePt === undefined ||
        Math.abs(explicitParaFontSizePt - ctx.defaultFontSizePt) >= 0.5)
        ? explicitParaFontSizePt
        : undefined;

    const paraBaseFmt = {
      fontSizePt: inheritedRunFmt.fontSizePt ?? ctx.defaultFontSizePt ?? 11,
      fontFamily: inheritedRunFmt.fontFamily ?? ctx.defaultFontFamily,
    };

    const alignClass = getAlignmentClass(pFmt.jc);

    // Check list info (headings are never rendered as <li>)
    let listInfo: { numId: string; ordered: boolean; level: number; listStyleType?: string } | null =
      null;
    if (semantic.kind === 'paragraph') {
      const numId = pFmt.numId;
      if (numId && numId !== '0') {
        const level = Math.max(0, Math.min(4, pFmt.ilvl ?? 0));
        const numDef = ctx.numbering.get(numId)?.get(level) ?? ctx.numbering.get(numId)?.get(0);
        listInfo = {
          numId,
          ordered: numDef?.ordered ?? false,
          level,
          listStyleType: numDef?.listStyleType,
        };
      }
    }

    const rendered = await renderInlineChildren(ctx, ch, inheritedRunFmt, paraBaseFmt);
    const formattedHtml = formatTabStopsHtml(rendered.html, pFmt.tabs, tocStyled);
    const hasInline = formattedHtml.trim().length > 0;
    const hasLeading = rendered.leadingBlocks.length > 0;
    const hasTrailing = rendered.trailingBlocks.length > 0;
    const hasMidSectPr = Boolean(findChild(pPr, 'sectPr') && idx < flattenedChildren.length - 1);

    // Page break before this paragraph
    if (pFmt.pageBreakBefore === true) {
      flushCallout();
      closeListsDownTo(0);
      blocks.push('<div class="hv-page-break" data-kind="explicit"></div>');
    }

    if (hasLeading) {
      flushCallout();
      closeListsDownTo(0);
      blocks.push(...rendered.leadingBlocks);
    }

    if (!hasInline && !hasTrailing) {
      const emptyBox = semantic.kind === 'paragraph' ? buildParaBoxDescriptor(pFmt) : null;
      if (emptyBox && pendingCallout && pendingCallout.box.signature === emptyBox.signature) {
        if (hasMidSectPr) {
          flushCallout();
          closeListsDownTo(0);
          blocks.push('<div class="hv-page-break" data-kind="section"></div>');
        }
        return;
      }
      if (pendingCallout) {
        flushCallout();
      }
      if (pFmt.pBdr?.bottom && hasVisibleBorder(pFmt.pBdr.bottom)) {
        closeListsDownTo(0);
        const { styleParts } = buildParaStyleParts(pFmt, ctx, {
          includeBoxStyles: true,
          includeLineHeight: false,
        });
        blocks.push(
          `<div class="hv-has-bdr-b"${styleParts.length > 0 ? ` style="${styleParts.join(';')}"` : ''}></div>`
        );
      }
      if (hasMidSectPr) {
        closeListsDownTo(0);
        blocks.push('<div class="hv-page-break" data-kind="section"></div>');
      }
      return;
    }

    if (listInfo && hasInline) {
      flushCallout();
      const desiredTag: 'ol' | 'ul' = listInfo.ordered ? 'ol' : 'ul';
      const targetDepth = listInfo.level + 1;

      if (listStack.length > 0 && listStack[0].numId !== listInfo.numId) {
        closeListsDownTo(0);
      }

      while (listStack.length > targetDepth) {
        const popped = listStack.pop()!;
        blocks.push(`</${popped.tag}>`);
      }
      if (
        listStack.length === targetDepth &&
        listStack[listStack.length - 1].tag !== desiredTag
      ) {
        const popped = listStack.pop()!;
        blocks.push(`</${popped.tag}>`);
      }
      while (listStack.length < targetDepth) {
        const openLevelIdx = listStack.length;
        const isTargetLevel = openLevelIdx + 1 === targetDepth;
        const openDef = ctx.numbering.get(listInfo.numId)?.get(openLevelIdx);
        const openTag: 'ol' | 'ul' = isTargetLevel
          ? desiredTag
          : openDef
            ? openDef.ordered
              ? 'ol'
              : 'ul'
            : desiredTag;
        const openListStyleType = isTargetLevel
          ? listInfo.listStyleType
          : openDef?.listStyleType;
        const styleAttr =
          openTag === 'ol' && openListStyleType
            ? ` style="list-style-type:${openListStyleType}"`
            : '';
        blocks.push(`<${openTag}${styleAttr}>`);
        listStack.push({ tag: openTag, level: openLevelIdx, numId: listInfo.numId });
      }

      const liClass = alignClass ? ` class="${alignClass}"` : '';
      blocks.push(`<li${liClass}>${formattedHtml}</li>`);
      if (hasTrailing) {
        closeListsDownTo(0);
        blocks.push(...rendered.trailingBlocks);
      }
      if (hasMidSectPr) {
        closeListsDownTo(0);
        blocks.push('<div class="hv-page-break" data-kind="section"></div>');
      }
      return;
    }

    closeListsDownTo(0);

    if (hasInline) {
      const boxDesc = semantic.kind === 'paragraph' ? buildParaBoxDescriptor(pFmt) : null;
      const classes: string[] = [];
      if (alignClass) classes.push(alignClass);

      if (boxDesc) {
        const { styleParts } = buildParaStyleParts(pFmt, ctx, {
          includeBoxStyles: false,
          explicitFontSizePt: blockFsPt,
          explicitFontFamily: explicitParaFontFamily,
          includeLineHeight: hasExplicitLineHeight,
        });
        const item = { tag: 'p', classes, styleParts, html: formattedHtml };
        if (pendingCallout && pendingCallout.box.signature === boxDesc.signature) {
          pendingCallout.items.push(item);
        } else {
          flushCallout();
          pendingCallout = { box: boxDesc, items: [item] };
        }
      } else {
        flushCallout();
        const { styleParts, hasBottomRule } = buildParaStyleParts(pFmt, ctx, {
          includeBoxStyles: true,
          hasDarkBg: Boolean(pFmt.shdBg && hexRelativeLuminance(pFmt.shdBg) < 0.28),
          explicitFontSizePt: blockFsPt,
          explicitFontFamily: explicitParaFontFamily,
          includeLineHeight: hasExplicitLineHeight,
        });
        if (hasBottomRule) classes.push('hv-has-bdr-b');
        const styleAttr = styleParts.length > 0 ? ` style="${styleParts.join(';')}"` : '';

        if (semantic.kind === 'heading') {
          if (semantic.className) classes.unshift(semantic.className);
          const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
          blocks.push(`<h${semantic.level}${clsAttr}${styleAttr}>${formattedHtml}</h${semantic.level}>`);
        } else if (semantic.kind === 'subtitle') {
          classes.unshift('hv-doc-subtitle');
          blocks.push(`<p class="${classes.join(' ')}"${styleAttr}>${formattedHtml}</p>`);
        } else if (semantic.kind === 'quote') {
          if (semantic.intense) classes.unshift('hv-quote-intense');
          const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
          blocks.push(`<blockquote${clsAttr}${styleAttr}>${formattedHtml}</blockquote>`);
        } else if (semantic.kind === 'code') {
          classes.unshift('hv-code-block');
          blocks.push(`<pre class="${classes.join(' ')}"${styleAttr}><code>${formattedHtml}</code></pre>`);
        } else {
          const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
          blocks.push(`<p${clsAttr}${styleAttr}>${formattedHtml}</p>`);
        }
      }
    }

    if (hasTrailing) {
      flushCallout();
      blocks.push(...rendered.trailingBlocks);
    }
    if (hasMidSectPr) {
      flushCallout();
      blocks.push('<div class="hv-page-break" data-kind="section"></div>');
    }
  };

  for (let i = 0; i < flattenedChildren.length; i++) {
    await processNode(flattenedChildren[i], i);
  }

  flushCallout();
  closeListsDownTo(0);
  return blocks.join('\n');
}

// ============================================================================
// Page Setup (<w:sectPr>) & Running Headers / Footers
// ============================================================================

function parseDxaAttrPx(node: XmlNode | undefined, attr: string, min: number, max: number): number | undefined {
  const raw = getAttr(node, attr);
  if (raw === undefined) return undefined;
  const val = Number.parseFloat(raw);
  if (!Number.isFinite(val)) return undefined;
  return clampNum(Math.round(dxaToPx(val)), min, max);
}

function collectSectionProps(body: XmlNode): XmlNode[] {
  const sects: XmlNode[] = [];
  for (const ch of body.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.local === 'p') {
      const sp = findChild(findChild(ch, 'pPr'), 'sectPr');
      if (sp) sects.push(sp);
    } else if (ch.local === 'sectPr') {
      sects.push(ch);
    }
  }
  return sects;
}

function extractPageSetup(sectPr: XmlNode | undefined): DocPageSetup | undefined {
  if (!sectPr) return undefined;
  const pgSz = findChild(sectPr, 'pgSz');
  const pgMar = findChild(sectPr, 'pgMar');
  if (!pgSz && !pgMar) return undefined;

  const widthPx = parseDxaAttrPx(pgSz, 'w', 200, 3000) ?? 794; // A4 default at 96dpi
  const heightPx = parseDxaAttrPx(pgSz, 'h', 200, 3000) ?? 1123;
  const margins: DocPageMarginsPx = {
    top: parseDxaAttrPx(pgMar, 'top', 0, 400) ?? 96,
    right: parseDxaAttrPx(pgMar, 'right', 0, 400) ?? 96,
    bottom: parseDxaAttrPx(pgMar, 'bottom', 0, 400) ?? 96,
    left: parseDxaAttrPx(pgMar, 'left', 0, 400) ?? 96,
  };
  const headerMar = parseDxaAttrPx(pgMar, 'header', 0, 300);
  const footerMar = parseDxaAttrPx(pgMar, 'footer', 0, 300);
  if (headerMar !== undefined) margins.header = headerMar;
  if (footerMar !== undefined) margins.footer = footerMar;

  const titlePgNode = findChild(sectPr, 'titlePg');
  const differentFirstPage = titlePgNode ? parseXmlToggle(titlePgNode) === true : undefined;

  return {
    widthPx,
    heightPx,
    margins,
    ...(differentFirstPage !== undefined ? { differentFirstPage } : {}),
  };
}

async function renderHeaderFooterPart(
  parentCtx: RenderContext,
  rId: string | undefined
): Promise<string | undefined> {
  if (!rId) return undefined;
  const rel = parentCtx.rels.get(rId);
  if (!rel || rel.external) return undefined;

  const partPath = resolveWordRelativePath(parentCtx.baseDir, rel.target);
  const partXml = await readZipEntryUtf8(
    parentCtx.bytes,
    parentCtx.zipIndex,
    partPath,
    MAX_ZIP_STYLES_XML_BYTES
  );
  if (!partXml) return undefined;
  const partRoot = parseXml(partXml);
  if (!partRoot) return undefined;

  const partRelsXml = await readZipEntryUtf8(
    parentCtx.bytes,
    parentCtx.zipIndex,
    relsPathForPart(partPath),
    MAX_ZIP_META_XML_BYTES
  );
  const partCtx: RenderContext = {
    ...parentCtx,
    baseDir: dirNameOfPath(partPath),
    rels: partRelsXml ? parseRelsXml(partRelsXml) : new Map(),
  };

  const rendered = (await renderBlockContainer(partCtx, partRoot)).trim();
  return rendered || undefined;
}

async function extractHeadersAndFooters(
  ctx: RenderContext,
  sects: XmlNode[]
): Promise<DocHeaderFooter | undefined> {
  if (sects.length === 0) return undefined;

  let defaultHeaderId: string | undefined;
  let firstHeaderId: string | undefined;
  let defaultFooterId: string | undefined;
  let firstFooterId: string | undefined;

  // Walk in document order so later sections override earlier ones (matching OOXML inheritance).
  for (const sp of sects) {
    for (const hr of findChildren(sp, 'headerReference')) {
      const type = (getAttr(hr, 'type') ?? 'default').trim().toLowerCase();
      const id = getAttr(hr, 'id');
      if (!id) continue;
      if (type === 'first') firstHeaderId = id;
      else if (type === 'default') defaultHeaderId = id;
    }
    for (const fr of findChildren(sp, 'footerReference')) {
      const type = (getAttr(fr, 'type') ?? 'default').trim().toLowerCase();
      const id = getAttr(fr, 'id');
      if (!id) continue;
      if (type === 'first') firstFooterId = id;
      else if (type === 'default') defaultFooterId = id;
    }
  }

  const [defaultHeaderHtml, firstHeaderHtml, defaultFooterHtml, firstFooterHtml] =
    await Promise.all([
      renderHeaderFooterPart(ctx, defaultHeaderId),
      renderHeaderFooterPart(ctx, firstHeaderId),
      renderHeaderFooterPart(ctx, defaultFooterId),
      renderHeaderFooterPart(ctx, firstFooterId),
    ]);

  if (!defaultHeaderHtml && !firstHeaderHtml && !defaultFooterHtml && !firstFooterHtml) {
    return undefined;
  }

  return {
    ...(defaultHeaderHtml ? { defaultHeaderHtml } : {}),
    ...(firstHeaderHtml ? { firstHeaderHtml } : {}),
    ...(defaultFooterHtml ? { defaultFooterHtml } : {}),
    ...(firstFooterHtml ? { firstFooterHtml } : {}),
  };
}

// ============================================================================
// Main OOXML Pipeline Entry Point
// ============================================================================

interface RenderedOoxmlOutput {
  bodyHtml: string;
  options: DualModeDocOptions;
}

async function renderOoxmlDocument(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex,
  docXml: string
): Promise<RenderedOoxmlOutput> {
  const root = parseXml(docXml);
  if (!root) return { bodyHtml: '', options: {} };
  const body = findChild(root, 'body') ?? findDescendant(root, 'body');
  if (!body) return { bodyHtml: '', options: {} };

  const [relsXml, stylesXml, numberingXml] = await Promise.all([
    readZipEntryUtf8(bytes, zipIndex, 'word/_rels/document.xml.rels', MAX_ZIP_META_XML_BYTES),
    readZipEntryUtf8(bytes, zipIndex, 'word/styles.xml', MAX_ZIP_STYLES_XML_BYTES),
    readZipEntryUtf8(bytes, zipIndex, 'word/numbering.xml', MAX_ZIP_STYLES_XML_BYTES),
  ]);

  const rels = parseRelsXml(relsXml);
  let themePartPath = 'word/theme/theme1.xml';
  for (const rel of rels.values()) {
    if (!rel.external && /\/relationships\/theme$/i.test(rel.type)) {
      themePartPath = resolveWordRelativePath('word', rel.target);
      break;
    }
  }
  const themeXml = await readZipEntryUtf8(bytes, zipIndex, themePartPath, MAX_ZIP_META_XML_BYTES);

  const theme = parseThemeXml(themeXml);
  const stylesBundle = parseStylesXml(stylesXml, theme);

  const defaultFontSizePt = stylesBundle.defaults.rPr.fontSizePt;
  const defaultFontFamily = stylesBundle.defaults.rPr.fontFamily;
  const defaultLineHeight = computeLineHeightRatio(stylesBundle.defaults.pPr, defaultFontSizePt);

  const ctx: RenderContext = {
    bytes,
    zipIndex,
    baseDir: 'word',
    rels,
    theme,
    styles: stylesBundle.styles,
    defaults: stylesBundle.defaults,
    defaultParagraphStyleId: stylesBundle.defaultParagraphStyleId,
    defaultTableStyleId: stylesBundle.defaultTableStyleId,
    defaultFontFamily,
    defaultFontSizePt,
    defaultLineHeight,
    numbering: parseNumberingXml(numberingXml),
    imageCache: new Map(),
    imageBudget: { count: 0, totalBytes: 0 },
  };

  const sects = collectSectionProps(body);
  const finalSect = sects[sects.length - 1];
  const pageSetup = extractPageSetup(finalSect);

  const [bodyHtml, headerFooter] = await Promise.all([
    renderBlockContainer(ctx, body).then((s) => s.trim()),
    extractHeadersAndFooters(ctx, sects),
  ]);

  const options: DualModeDocOptions = {
    ...(pageSetup ? { pageSetup } : {}),
    ...(headerFooter ? { headerFooter } : {}),
    ...(defaultFontFamily ? { defaultFontFamily } : {}),
    ...(defaultFontSizePt !== undefined ? { defaultFontSizePt } : {}),
    ...(defaultLineHeight !== undefined ? { defaultLineHeight } : {}),
  };

  return { bodyHtml, options };
}

// ============================================================================
// Metadata, Fallback & Mammoth Helpers
// ============================================================================

function extractParagraphsFromWordXml(xml: string): string[] {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/gi) ?? [];
  for (const pBlock of pMatches) {
    const parts: string[] = [];
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:br\b[^>]*\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(pBlock)) !== null) {
      if (m[1] !== undefined) {
        parts.push(decodeXmlEntities(m[1]));
      } else if (/^<w:tab/i.test(m[0])) {
        parts.push('\t');
      } else {
        parts.push('\n');
      }
    }
    const line = parts.join('').replace(/[ \t]+\n/g, '\n').trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs;
}

function extractXmlTagTexts(xml: string, tagNames: readonly string[]): string[] {
  const out: string[] = [];
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      const cleaned = decodeXmlEntities(m[1]).replace(/\s+/g, ' ').trim();
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

async function extractDocxMetadataText(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex | null
): Promise<string | undefined> {
  if (!zipIndex) return undefined;
  try {
    const [coreXml, appXml] = await Promise.all([
      readZipEntryUtf8(bytes, zipIndex, 'docprops/core.xml', MAX_ZIP_META_XML_BYTES),
      readZipEntryUtf8(bytes, zipIndex, 'docprops/app.xml', MAX_ZIP_META_XML_BYTES),
    ]);
    const parts: string[] = [];
    if (coreXml) {
      parts.push(...extractXmlTagTexts(coreXml, ['dc:creator', 'cp:lastModifiedBy']));
    }
    if (appXml) {
      parts.push(...extractXmlTagTexts(appXml, ['Application', 'Company']));
    }
    if (parts.length === 0) return undefined;
    return Array.from(new Set(parts)).join(' | ').slice(0, 1024);
  } catch {
    return undefined;
  }
}

async function parseDocxFallbackFromZip(
  bytes: Uint8Array,
  zipIndex: ZipEntryIndex | null,
  docXml: string | null,
  titleFallback?: string,
  metadataText?: string
): Promise<ParsedOfficeDocument> {
  const resolvedTitle = titleFallback?.trim() || '未命名 Word 文档';
  const xml =
    docXml ??
    (zipIndex
      ? await readZipEntryUtf8(bytes, zipIndex, 'word/document.xml', MAX_ZIP_DOC_XML_BYTES)
      : null);
  const note =
    '<div class="hv-doc-note">该 DOCX 使用了兼容模式提取正文；原文件已完整保存，如需完整排版与图表可点击下方「其他应用」查看。</div>';

  if (xml && zipIndex) {
    const rich = await renderOoxmlDocument(bytes, zipIndex, xml).catch(() => null);
    if (rich?.bodyHtml) {
      const plainText = stripTagsToText(rich.bodyHtml);
      const heading = extractFirstHeading(rich.bodyHtml);
      return {
        html: wrapDocumentBodyHtml(resolvedTitle, `${note}\n${rich.bodyHtml}`, 'DOCX', rich.options),
        title: heading || plainText.slice(0, 120) || undefined,
        excerpt: plainText.slice(0, 220),
        searchText: plainText.slice(0, 100_000),
        metadataText,
      };
    }
  }

  const paragraphs = xml ? extractParagraphsFromWordXml(xml) : [];
  if (paragraphs.length > 0) {
    const bodyHtml =
      note +
      paragraphs
        .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
        .join('\n');
    const plainText = paragraphs.join('\n');
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOCX'),
      title: paragraphs[0]?.slice(0, 120) || undefined,
      excerpt: plainText.slice(0, 220),
      searchText: plainText.slice(0, 100_000),
      metadataText,
    };
  }

  const emptyNote =
    '<div class="hv-doc-note">该 DOCX 包含特殊结构或受保护内容，暂无法直接渲染富文本；原文件已完整保存，请点击下方「其他应用」查看。</div>';
  return {
    html: wrapDocumentBodyHtml(resolvedTitle, emptyNote, 'DOCX'),
    title: undefined,
    excerpt: '原 DOCX 文件已保存，可点击「其他应用」查看完整内容。',
    searchText: resolvedTitle,
    metadataText,
  };
}

function stripTagsToText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|thinsp|amp|lt|gt|quot|#39|#x27);/gi, (full, entity: string) => {
      switch (entity.toLowerCase()) {
        case 'nbsp':
        case 'thinsp':
          return ' ';
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case '#39':
        case '#x27':
          return "'";
        default:
          return full;
      }
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstHeading(html: string): string | undefined {
  const m = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  if (!m?.[1]) return undefined;
  const text = stripTagsToText(m[1]).slice(0, 120);
  return text || undefined;
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function buildMammothConvertOptions(mammoth: MammothBrowserApi): MammothConvertOptions {
  const options: MammothConvertOptions = {
    styleMap: MAMMOTH_STYLE_MAP,
  };

  if (mammoth.images && typeof mammoth.images.imgElement === 'function') {
    let totalBytes = 0;
    let count = 0;
    options.convertImage = mammoth.images.imgElement(
      async (image: MammothImage): Promise<Record<string, string>> => {
        const safeMime = normalizeSafeImageMime(image.contentType);
        if (!safeMime || count >= MAX_EMBEDDED_IMAGES_COUNT) {
          return { src: '', 'data-hv-skipped': '1' };
        }
        let base64 = '';
        if (typeof image.readAsBase64String === 'function') {
          base64 = await image.readAsBase64String();
        } else if (typeof image.read === 'function') {
          const res = await image.read('base64');
          base64 = typeof res === 'string' ? res : bytesToBase64(res);
        }
        if (!base64) {
          return { src: '', 'data-hv-skipped': '1' };
        }
        const approxBytes = Math.ceil((base64.length * 3) / 4);
        if (
          approxBytes > MAX_EMBEDDED_IMAGE_BYTES ||
          totalBytes + approxBytes > MAX_TOTAL_EMBEDDED_IMAGES_BYTES
        ) {
          return { src: '', 'data-hv-skipped': '1' };
        }
        totalBytes += approxBytes;
        count += 1;
        return { src: `data:${safeMime};base64,${base64}` };
      }
    );
  }

  return options;
}

function wrapTopLevelTables(html: string): string {
  if (!/<table\b/i.test(html)) return html;
  const tagRe = /<\/?table\b[^>]*>/gi;
  let depth = 0;
  let startIdx = -1;
  let lastPos = 0;
  let out = '';
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[0].startsWith('</');
    if (!isClose) {
      if (depth === 0) startIdx = m.index;
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && startIdx !== -1) {
        const endIdx = m.index + m[0].length;
        out += html.slice(lastPos, startIdx);
        out += `<div class="hv-table-wrap">${html.slice(startIdx, endIdx)}</div>`;
        lastPos = endIdx;
        startIdx = -1;
      }
    }
  }

  out += html.slice(lastPos);
  return out;
}

function postProcessMammothHtml(html: string): string {
  let out = html
    .replace(/<img\b[^>]*\bdata-hv-skipped=["']1["'][^>]*\/?>/gi, '')
    .replace(/<img\b[^>]*\bsrc=["']\s*["'][^>]*\/?>/gi, '');
  out = out.replace(
    /(<a\b[^>]*\bhref=)(["'])([\s\S]*?)\2/gi,
    (full, prefix: string, quote: string, hrefVal: string) => {
      const decoded = decodeXmlEntities(hrefVal).trim();
      if (!isSafeHref(decoded)) {
        return `${prefix}${quote}#${quote}`;
      }
      return full;
    }
  );
  return wrapTopLevelTables(out).trim();
}

function buildParsedResult(
  bodyHtml: string,
  titleFallback: string | undefined,
  metadataText: string | undefined,
  options?: DualModeDocOptions
): ParsedOfficeDocument {
  const plainText = stripTagsToText(bodyHtml);
  const heading = extractFirstHeading(bodyHtml);
  const resolvedTitle = titleFallback?.trim() || heading || '未命名 Word 文档';
  return {
    html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOCX', options),
    title: heading,
    excerpt: plainText.slice(0, 220),
    searchText: plainText.slice(0, 100_000),
    metadataText,
  };
}

/**
 * Converts a DOCX binary buffer offline into high-fidelity dual-mode (Native A4 / Mobile reflow) HTML + search text.
 * Routes all valid ZIP DOCX files with word/document.xml through the enhanced OOXML/OMML renderer FIRST
 * (theme colors, full style inheritance, pBdr/shd callouts, TOC tabs, explicit table grids/borders,
 * sectPr page setup, headers/footers, complex fields, and image dimensions), retaining mammoth as fallback.
 */
export async function parseDocxBytes(
  bytes: Uint8Array,
  titleFallback?: string
): Promise<ParsedOfficeDocument> {
  const zipIndex = parseZipCentralDirectory(bytes);
  const metadataPromise = extractDocxMetadataText(bytes, zipIndex);
  const docXmlPromise = zipIndex
    ? readZipEntryUtf8(bytes, zipIndex, 'word/document.xml', MAX_ZIP_DOC_XML_BYTES)
    : Promise.resolve(null);

  const [docXml, metadataText] = await Promise.all([docXmlPromise, metadataPromise]);

  // 1) Primary path: high-fidelity OOXML renderer for ALL valid DOCX archives containing word/document.xml.
  if (zipIndex && docXml) {
    try {
      const { bodyHtml, options } = await renderOoxmlDocument(bytes, zipIndex, docXml);
      if (bodyHtml) {
        return buildParsedResult(bodyHtml, titleFallback, metadataText, options);
      }
    } catch {
      // Fall through to mammoth / fallback below
    }
  }

  // 2) Fallback: mammoth pipeline with Chinese/WPS styleMap and safe image conversion.
  try {
    const mammoth = await loadMammoth();
    const result = await mammoth.convertToHtml(
      { arrayBuffer: toExactArrayBuffer(bytes) },
      buildMammothConvertOptions(mammoth)
    );
    const bodyHtml = postProcessMammothHtml(result?.value ?? '');
    return buildParsedResult(bodyHtml, titleFallback, metadataText);
  } catch (err) {
    if (isZipBytes(bytes)) {
      return parseDocxFallbackFromZip(bytes, zipIndex, docXml, titleFallback, metadataText);
    }
    throw err;
  }
}
