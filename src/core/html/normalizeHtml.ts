import type { SecurityMode, SemanticCoverMeta } from '../types';

const MAX_SEARCH_TEXT_LENGTH = 100_000;
const EXCERPT_LENGTH = 220;

const COMPATIBLE_CSP =
  "default-src 'self' https: http: data: blob:; script-src 'unsafe-inline' 'unsafe-eval' https: http: data: blob:; style-src 'unsafe-inline' https: http: data: blob:; img-src https: http: data: blob:; font-src https: http: data: blob:; media-src https: http: data: blob:; worker-src blob:; connect-src https: http: data: blob:; object-src 'none'; base-uri 'none';";

const STRICT_OFFLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none';";

const FRAGMENT_BASE_STYLE = `<style data-hv-base>
*,*::before,*::after{box-sizing:border-box}
body{margin:0;padding:16px;line-height:1.65;word-break:break-word;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#18181b;background:#ffffff}
img,svg,canvas,video{max-width:100%;height:auto}
pre{overflow-x:auto;padding:12px;border-radius:8px;background:#f4f4f5}
table{max-width:100%;display:block;overflow-x:auto;border-collapse:collapse}
th,td{border:1px solid #e4e4e7;padding:6px 10px}
</style>`;

const SANDBOX_SHIM_SCRIPT = `<script data-hv-shim>
(function(){
  function makeMemoryStorage(){
    var store=Object.create(null);
    return {
      get length(){return Object.keys(store).length;},
      clear:function(){store=Object.create(null);},
      getItem:function(k){return Object.prototype.hasOwnProperty.call(store,String(k))?store[String(k)]:null;},
      setItem:function(k,v){store[String(k)]=String(v);},
      removeItem:function(k){delete store[String(k)];},
      key:function(i){var keys=Object.keys(store);return keys[i]||null;}
    };
  }
  ['localStorage','sessionStorage'].forEach(function(name){
    try{var s=window[name];if(!s)throw 0;var t='__hv__';s.setItem(t,'1');s.removeItem(t);}
    catch(e){try{Object.defineProperty(window,name,{configurable:true,value:makeMemoryStorage()});}catch(_){}}
  });
  document.addEventListener('click',function(ev){
    var el=ev.target;
    while(el&&el.tagName!=='A'){el=el.parentElement;}
    if(!el)return;
    var raw=el.getAttribute('href')||'';
    if(!raw||raw.charAt(0)==='#')return;
    if(/^(?:https?:)?\\/\\//i.test(raw)){
      ev.preventDefault();
      var href=raw.indexOf('//')===0?'https:'+raw:raw;
      try{window.parent.postMessage({type:'hv:link-click',href:href},'*');}catch(_){}
    }
  },true);
})();
</script>`;

interface TagRange {
  start: number;
  end: number;
}

/** Finds tag bounds respecting quotes, skipping HTML comments and raw <script>/<style> bodies. */
function scanTagEnd(html: string, start: number): number {
  let pos = start;
  const len = html.length;
  let quote: string | null = null;
  while (pos < len) {
    const ch = html[pos];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return pos;
    }
    pos++;
  }
  return len - 1;
}

/**
 * Single-pass tag finder that skips HTML comments, <script>, <style>, and quoted attribute values.
 * Prevents injecting CSP/shims inside JS template strings or comments (Neon P1 #7).
 */
function findRealTag(html: string, targetTag: string, startAt = 0, findClosing = false): TagRange | null {
  const lower = html.toLowerCase();
  const target = targetTag.toLowerCase();
  const len = html.length;
  let i = startAt;

  while (i < len) {
    const lt = lower.indexOf('<', i);
    if (lt === -1) return null;

    if (lower.startsWith('<!--', lt)) {
      const endComment = lower.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    if (lower.startsWith('<!doctype', lt)) {
      const gt = lower.indexOf('>', lt + 9);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    const afterLt = lower.slice(lt + 1);
    const nameMatch = /^\/?([a-z][a-z0-9-]*)/.exec(afterLt);
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }

    const isClosing = afterLt.startsWith('/');
    const tagName = nameMatch[1];
    const gt = scanTagEnd(html, lt + 1 + (isClosing ? 1 : 0) + tagName.length);

    if (isClosing === findClosing && tagName === target) {
      return { start: lt, end: gt + 1 };
    }

    // Skip raw text bodies of <script> and <style>
    if (!isClosing && (tagName === 'script' || tagName === 'style')) {
      const closeTag = `</${tagName}`;
      const closeIdx = lower.indexOf(closeTag, gt + 1);
      if (closeIdx === -1) return null;
      const closeEnd = lower.indexOf('>', closeIdx + closeTag.length);
      i = closeEnd === -1 ? len : closeEnd + 1;
      continue;
    }

    i = gt + 1;
  }
  return null;
}

/**
 * Rewrites legacy charset/content-type <meta> tags and detects viewport <meta> strictly on real
 * HTML tags inside <head>, leaving comments, <script>, and <style> contents untouched.
 */
function processHeadInner(headChunk: string): { headBody: string; hasViewport: boolean } {
  const lower = headChunk.toLowerCase();
  const len = headChunk.length;
  let i = 0;
  let out = '';
  let hasViewport = false;

  while (i < len) {
    const lt = lower.indexOf('<', i);
    if (lt === -1) {
      out += headChunk.slice(i);
      break;
    }
    out += headChunk.slice(i, lt);

    if (lower.startsWith('<!--', lt)) {
      const endComment = lower.indexOf('-->', lt + 4);
      const next = endComment === -1 ? len : endComment + 3;
      out += headChunk.slice(lt, next);
      i = next;
      continue;
    }

    const afterLt = lower.slice(lt + 1);
    const nameMatch = /^\/?([a-z][a-z0-9-]*)/.exec(afterLt);
    if (!nameMatch) {
      out += '<';
      i = lt + 1;
      continue;
    }

    const isClosing = afterLt.startsWith('/');
    const tagName = nameMatch[1];
    const gt = scanTagEnd(headChunk, lt + 1 + (isClosing ? 1 : 0) + tagName.length);
    const rawTag = headChunk.slice(lt, gt + 1);

    if (!isClosing && tagName === 'meta') {
      if (/name\s*=\s*["']?viewport["']?(?:[\s/>]|$)/i.test(rawTag)) {
        hasViewport = true;
      }
      if (/charset\s*=\s*["']?[^"'\s>/]+["']?/i.test(rawTag)) {
        out += '<meta charset="UTF-8" />';
      } else if (/http-equiv\s*=\s*["']?content-type["']?/i.test(rawTag)) {
        out += '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />';
      } else {
        out += rawTag;
      }
      i = gt + 1;
      continue;
    }

    if (!isClosing && (tagName === 'script' || tagName === 'style')) {
      const closeTag = `</${tagName}`;
      const closeIdx = lower.indexOf(closeTag, gt + 1);
      const closeEnd = closeIdx === -1 ? len - 1 : lower.indexOf('>', closeIdx + closeTag.length);
      const next = closeEnd === -1 ? len : closeEnd + 1;
      out += headChunk.slice(lt, next);
      i = next;
      continue;
    }

    out += rawTag;
    i = gt + 1;
  }

  return { headBody: out, hasViewport };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function stripHeavyParts(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/data:[a-z0-9/+.-]+;base64,[a-z0-9+/=\s]{64,}/gi, ' ');
}

function extractTitle(stripped: string, fallback?: string): string {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
  if (titleMatch?.[1]) {
    const clean = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean.slice(0, 120);
  }
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(stripped);
  if (h1Match?.[1]) {
    const clean = decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (clean) return clean.slice(0, 120);
  }
  return (fallback?.trim() || '未命名 HTML').slice(0, 120);
}

function extractVisibleText(stripped: string): string {
  const withoutSvg = stripped.replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ');
  const textOnly = withoutSvg.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(textOnly).replace(/\s+/g, ' ').trim();
}

const FALLBACK_ACCENTS = ['#4D6BFE', '#10A37F', '#D97757', '#615CED', '#0EA5E9', '#8B5CF6'];

function parseHexLuminance(hex: string): number | null {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return null;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isNeutralHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return true;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  return spread < 24;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function extractSemanticCover(
  rawHtml: string,
  title: string,
  excerpt: string,
  isFragment: boolean
): SemanticCoverMeta {
  const sample = rawHtml.slice(0, 120_000);
  const lower = sample.toLowerCase();

  const features: SemanticCoverMeta['features'] = [];
  if (/echarts|chart\.js|chartjs|highcharts|recharts|apexcharts|chart-container|data-chart/i.test(sample)) {
    features.push('Chart');
  }
  if (lower.includes('<canvas')) features.push('Canvas');
  if (lower.includes('<svg')) features.push('SVG');
  if (/katex|mathjax|\\\(|\\\[|\$\$|class=["'][^"']*math/i.test(sample)) features.push('Math');
  if (lower.includes('<table')) features.push('Table');
  if (
    lower.includes('<script') &&
    /addeventlistener|onclick=|onchange=|oninput=|queryselector|getelementbyid/i.test(sample)
  ) {
    features.push('Interactive');
  }
  if (lower.includes('<pre') || lower.includes('<code')) features.push('Code');
  if (lower.includes('<form') || lower.includes('<input') || lower.includes('<select') || lower.includes('<textarea')) {
    features.push('Form');
  }

  // Extract accent color from theme-color or CSS custom properties/rules
  let accentColor: string | null = null;
  const themeColor = /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-fA-F]{3,6})["']/i.exec(sample);
  if (themeColor?.[1] && !isNeutralHex(themeColor[1])) accentColor = themeColor[1];

  if (!accentColor) {
    const varColor = /--(?:accent|primary|brand|color-primary)[a-z-]*\s*:\s*(#[0-9a-fA-F]{3,6})/i.exec(sample);
    if (varColor?.[1] && !isNeutralHex(varColor[1])) accentColor = varColor[1];
  }
  if (!accentColor) {
    const hexMatches = sample.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    for (const candidate of hexMatches.slice(0, 24)) {
      if (!isNeutralHex(candidate)) {
        accentColor = candidate;
        break;
      }
    }
  }
  if (!accentColor) {
    accentColor = FALLBACK_ACCENTS[hashString(title) % FALLBACK_ACCENTS.length];
  }

  // Detect background tone
  let bgTone: SemanticCoverMeta['bgTone'] = 'light';
  const bodyBg = /body\s*\{[^}]*background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})/i.exec(sample);
  if (bodyBg?.[1]) {
    const lum = parseHexLuminance(bodyBg[1]);
    if (lum !== null && lum < 0.35) bgTone = 'dark';
    else if (!isNeutralHex(bodyBg[1])) bgTone = 'tinted';
  } else if (/body\s*\{[^}]*linear-gradient/i.test(sample)) {
    bgTone = 'tinted';
  }

  let layoutHint: SemanticCoverMeta['layoutHint'] = 'article';
  if (features.includes('Chart') || (features.includes('Canvas') && features.includes('Table'))) {
    layoutHint = 'dashboard';
  } else if (features.includes('Interactive') && features.includes('Form')) {
    layoutHint = 'app';
  } else if (/class=["'][^"']*slide|reveal\.js|data-slide/i.test(sample)) {
    layoutHint = 'slides';
  } else if (isFragment) {
    layoutHint = 'snippet';
  }

  return {
    accentColor,
    bgTone,
    heading: title.slice(0, 48),
    summary: excerpt.slice(0, 110),
    features,
    layoutHint,
  };
}

export interface NormalizeHtmlOptions {
  securityMode: SecurityMode;
  titleFallback?: string;
}

export interface NormalizeHtmlResult {
  normalizedHtml: string;
  title: string;
  excerpt: string;
  searchText: string;
  cover: SemanticCoverMeta;
  isFragment: boolean;
}

/**
 * Prepares raw HTML for isolated iframe rendering (srcdoc or Blob URL) while preserving
 * CSS/JS/Canvas/SVG/KaTeX/ECharts interactivity and generating metadata for search & covers.
 */
export function normalizeHtmlForSandbox(
  rawHtml: string,
  options: NormalizeHtmlOptions
): NormalizeHtmlResult {
  const csp = options.securityMode === 'strict-offline' ? STRICT_OFFLINE_CSP : COMPATIBLE_CSP;
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
  const viewportMeta = `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`;

  const htmlTag = findRealTag(rawHtml, 'html');
  const headTag = findRealTag(rawHtml, 'head');
  const isFragment = !htmlTag && !headTag && !/<!doctype\s+html\b/i.test(rawHtml.slice(0, 2048));

  const stripped = stripHeavyParts(rawHtml);
  const title = extractTitle(stripped, options.titleFallback);
  const visibleText = extractVisibleText(stripped);
  const excerpt = visibleText.slice(0, EXCERPT_LENGTH) || title;
  const searchText = `${title} ${visibleText}`.toLowerCase().slice(0, MAX_SEARCH_TEXT_LENGTH);
  const cover = extractSemanticCover(rawHtml, title, excerpt, isFragment);

  let normalizedHtml: string;
  if (isFragment) {
    normalizedHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${viewportMeta}
${SANDBOX_SHIM_SCRIPT}
${FRAGMENT_BASE_STYLE}
</head>
<body>
${rawHtml}
</body>
</html>`;
  } else if (headTag) {
    const closeHeadTag = findRealTag(rawHtml, 'head', headTag.end, true);
    const closeHeadStart = closeHeadTag ? closeHeadTag.start : -1;
    const processed =
      closeHeadStart !== -1
        ? processHeadInner(rawHtml.slice(headTag.end, closeHeadStart))
        : { headBody: '', hasViewport: false };
    const inject = `\n<meta charset="UTF-8" />\n${cspMeta}\n${processed.hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n`;

    if (closeHeadStart !== -1) {
      normalizedHtml =
        rawHtml.slice(0, headTag.end) + inject + processed.headBody + rawHtml.slice(closeHeadStart);
    } else {
      normalizedHtml = rawHtml.slice(0, headTag.end) + inject + rawHtml.slice(headTag.end);
    }
  } else if (htmlTag) {
    const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(rawHtml.slice(0, 4096));
    const synthHead = `\n<head>\n<meta charset="UTF-8" />\n${cspMeta}\n${hasViewport ? '' : `${viewportMeta}\n`}${SANDBOX_SHIM_SCRIPT}\n</head>\n`;
    normalizedHtml = rawHtml.slice(0, htmlTag.end) + synthHead + rawHtml.slice(htmlTag.end);
  } else {
    normalizedHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
${cspMeta}
${viewportMeta}
${SANDBOX_SHIM_SCRIPT}
</head>
<body>
${rawHtml}
</body>
</html>`;
  }

  return { normalizedHtml, title, excerpt, searchText, cover, isFragment };
}
