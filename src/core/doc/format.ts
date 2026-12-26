import type { DocumentFormat, HtmlDocument, SemanticCoverMeta } from '../types';

export interface DocumentFormatMeta {
  format: DocumentFormat;
  label: string;
  ext: string;
  mimeType: string;
  badgeColor: string;
  badgeBg: string;
  accentColor: string;
}

export const DOCUMENT_FILE_ACCEPT =
  '.html,.htm,.xhtml,.mhtml,.mht,.svg,.pdf,.doc,.docx,text/html,text/plain,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const FORMAT_META: Record<DocumentFormat, DocumentFormatMeta> = {
  html: {
    format: 'html',
    label: 'HTML',
    ext: '.html',
    mimeType: 'text/html',
    badgeColor: '#0F766E',
    badgeBg: 'rgba(15, 118, 110, 0.12)',
    accentColor: '#10A37F',
  },
  pdf: {
    format: 'pdf',
    label: 'PDF',
    ext: '.pdf',
    mimeType: 'application/pdf',
    badgeColor: '#DC2626',
    badgeBg: 'rgba(220, 38, 38, 0.12)',
    accentColor: '#DC2626',
  },
  doc: {
    format: 'doc',
    label: 'DOC',
    ext: '.doc',
    mimeType: 'application/msword',
    badgeColor: '#2563EB',
    badgeBg: 'rgba(37, 99, 235, 0.12)',
    accentColor: '#2563EB',
  },
  docx: {
    format: 'docx',
    label: 'DOCX',
    ext: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    badgeColor: '#1D4ED8',
    badgeBg: 'rgba(29, 78, 216, 0.12)',
    accentColor: '#1D4ED8',
  },
};

export function getDocumentFormat(doc?: Pick<HtmlDocument, 'format'> | null): DocumentFormat {
  const f = doc?.format;
  if (f === 'pdf' || f === 'doc' || f === 'docx') return f;
  return 'html';
}

export function getFormatMeta(format: DocumentFormat): DocumentFormatMeta {
  return FORMAT_META[format] ?? FORMAT_META.html;
}

export function stripDocumentExt(name?: string): string | undefined {
  if (!name) return undefined;
  const base = name
    .replace(/^.*[\\/]/, '')
    .replace(/\.(?:x?html?|mhtml?|svg|pdf|docx?|txt)(?:\.\d+)?$/i, '')
    .trim();
  return base || undefined;
}

export function ensureFormatFileName(
  rawName: string | undefined,
  fallbackTitle: string,
  format: DocumentFormat
): string {
  const cleaned = (rawName || fallbackTitle || 'document')
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\.\d+$/, '');

  if (format === 'html') {
    if (/\.(?:x?html?|mhtml?|svg)$/i.test(cleaned)) return cleaned;
    return `${cleaned.slice(0, 64) || 'document'}.html`;
  }
  const targetExt = FORMAT_META[format].ext;
  if (cleaned.toLowerCase().endsWith(targetExt)) return cleaned;
  const stem = cleaned.replace(/\.[^.]+$/, '') || 'document';
  return `${stem.slice(0, 64)}${targetExt}`;
}

export function inferFormatFromNameOrMime(
  fileName?: string,
  mimeType?: string
): DocumentFormat | null {
  const mime = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'application/pdf' || mime === 'application/x-pdf') return 'pdf';
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/vnd.ms-word.document.macroenabled.12' ||
    mime === 'application/wps-office.docx' ||
    mime === 'application/wps-office.dotx' ||
    mime === 'application/vnd.wps-office.docx'
  ) {
    return 'docx';
  }
  if (
    mime === 'application/msword' ||
    mime === 'application/x-msword' ||
    mime === 'application/vnd.ms-word' ||
    mime === 'application/wps-office.doc' ||
    mime === 'application/wps-office.dot' ||
    mime === 'application/kswps' ||
    mime === 'application/x-wps' ||
    mime === 'application/rtf' ||
    mime === 'text/rtf' ||
    mime === 'application/x-rtf' ||
    mime === 'text/richtext'
  ) {
    return 'doc';
  }

  if (fileName) {
    const cleanName = fileName.split('?')[0].split('#')[0].trim().toLowerCase().replace(/\.\d+$/, '');
    if (cleanName.endsWith('.pdf')) return 'pdf';
    if (cleanName.endsWith('.docx') || cleanName.endsWith('.docm')) return 'docx';
    if (cleanName.endsWith('.doc') || cleanName.endsWith('.rtf')) return 'doc';
    if (/\.(?:x?html?|mhtml?|svg)$/.test(cleanName)) return 'html';
  }
  return null;
}

export function buildBinaryCoverMeta(
  format: Exclude<DocumentFormat, 'html'>,
  title: string,
  excerpt: string
): SemanticCoverMeta {
  const meta = FORMAT_META[format];
  return {
    accentColor: meta.accentColor,
    bgTone: 'light',
    heading: title.slice(0, 48),
    summary: excerpt.slice(0, 110),
    features: [],
    layoutHint: 'article',
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export const DOC_RENDERER_VERSION = 2;

const DOC_VER_META_RE =
  /<meta\b[^>]*\bname=["']hv-doc-ver["'][^>]*\bcontent=["'](\d+)["'][^>]*>/i;
const DOC_VER_META_ALT_RE =
  /<meta\b[^>]*\bcontent=["'](\d+)["'][^>]*\bname=["']hv-doc-ver["'][^>]*>/i;
const DOC_VER_BODY_RE = /<body\b[^>]*\bdata-hv-doc-ver=["'](\d+)["'][^>]*>/i;

const DOC_VER_PROBE_CHARS = 65_536;

/**
 * Checks whether cached rendered HTML for a .doc / .docx document was produced
 * by the current renderer version (DOC_RENDERER_VERSION).
 */
export function isRenderedDocHtmlCurrent(html?: string | null): boolean {
  if (!html || typeof html !== 'string') return false;
  const probe = html.slice(0, DOC_VER_PROBE_CHARS);
  const metaMatch = DOC_VER_META_RE.exec(probe) ?? DOC_VER_META_ALT_RE.exec(probe);
  if (metaMatch?.[1]) {
    const ver = Number.parseInt(metaMatch[1], 10);
    if (Number.isFinite(ver) && ver >= DOC_RENDERER_VERSION) return true;
  }
  const bodyMatch = DOC_VER_BODY_RE.exec(probe);
  if (bodyMatch?.[1]) {
    const ver = Number.parseInt(bodyMatch[1], 10);
    return Number.isFinite(ver) && ver >= DOC_RENDERER_VERSION;
  }
  return false;
}

export function wrapDocumentBodyHtml(
  title: string,
  bodyHtml: string,
  badgeLabel: 'DOC' | 'DOCX'
): string {
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta name="hv-doc-ver" content="${DOC_RENDERER_VERSION}" />
<title>${safeTitle}</title>
<style data-hv-doc-style>
*,*::before,*::after{box-sizing:border-box}
html{background:#f3f4f6;-webkit-text-size-adjust:100%}
body{margin:0;padding:14px 10px 56px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif;color:#18181b;line-height:1.78;font-size:15.5px;word-break:break-word;overflow-wrap:anywhere}
.hv-doc-paper{max-width:820px;margin:0 auto;background:#ffffff;border:1px solid rgba(24,24,27,0.06);border-radius:14px;padding:22px 18px 38px;box-shadow:0 1px 3px rgba(0,0,0,0.05),0 10px 28px rgba(0,0,0,0.04)}
@media (min-width:640px){body{padding:28px 24px 68px;font-size:16px}.hv-doc-paper{padding:40px 46px 54px}}
.hv-doc-paper h1,.hv-doc-paper h2,.hv-doc-paper h3,.hv-doc-paper h4,.hv-doc-paper h5,.hv-doc-paper h6{color:#09090b;line-height:1.36;margin:1.25em 0 0.5em;font-weight:700;letter-spacing:-0.01em}
.hv-doc-paper h1{font-size:1.5em;margin-top:0.25em;padding-bottom:0.28em;border-bottom:1px solid #f1f5f9}
.hv-doc-paper h1.hv-doc-title{font-size:1.68em;text-align:center;border-bottom:none;margin-bottom:0.35em}
.hv-doc-paper .hv-doc-subtitle{font-size:1.05em;color:#52525b;text-align:center;margin:0 0 1.25em}
.hv-doc-paper h2{font-size:1.28em}
.hv-doc-paper h3{font-size:1.12em}
.hv-doc-paper h4{font-size:1.03em}
.hv-doc-paper h5,.hv-doc-paper h6{font-size:0.96em;color:#3f3f46}
.hv-doc-paper p{margin:0 0 0.8em}
.hv-doc-paper p:last-child{margin-bottom:0}
.hv-align-left{text-align:left}
.hv-align-center{text-align:center}
.hv-align-right{text-align:right}
.hv-align-justify{text-align:justify;text-justify:inter-ideograph}
.hv-doc-paper ul,.hv-doc-paper ol{margin:0 0 0.85em;padding-left:1.55em}
.hv-doc-paper ul ul,.hv-doc-paper ol ol,.hv-doc-paper ul ol,.hv-doc-paper ol ul{margin:0.2em 0 0.25em}
.hv-doc-paper li{margin:0.22em 0;line-height:1.7}
.hv-doc-paper li>p{margin:0 0 0.35em}
.hv-doc-paper blockquote{margin:0.95em 0;padding:0.65em 1em;border-left:3.5px solid #2563eb;background:#f8fafc;color:#3f3f46;border-radius:0 8px 8px 0}
.hv-doc-paper blockquote.hv-quote-intense{border-left-color:#1d4ed8;background:#eff6ff;color:#1e3a8a;font-style:italic}
.hv-doc-paper mark{background:#fef08a;color:#18181b;padding:0.05em 0.2em;border-radius:3px}
.hv-doc-paper sup,.hv-doc-paper sub{font-size:0.75em;line-height:0;position:relative;vertical-align:baseline}
.hv-doc-paper sup{top:-0.42em}
.hv-doc-paper sub{bottom:-0.22em}
.hv-doc-paper img{max-width:100%;height:auto;display:block;margin:12px auto;border-radius:6px}
.hv-table-wrap{width:100%;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:1em 0;border-radius:8px;border:1px solid #e4e4e7;background:linear-gradient(to right,#ffffff 25%,rgba(255,255,255,0)),linear-gradient(to left,#ffffff 25%,rgba(255,255,255,0)) 100% 0,radial-gradient(farthest-side at 0 50%,rgba(0,0,0,0.08),rgba(0,0,0,0)),radial-gradient(farthest-side at 100% 50%,rgba(0,0,0,0.08),rgba(0,0,0,0)) 100% 0;background-repeat:no-repeat;background-size:28px 100%,28px 100%,10px 100%,10px 100%;background-attachment:local,local,scroll,scroll}
.hv-table-wrap table{width:100%;min-width:100%;display:table;border-collapse:collapse;margin:0;font-size:14px;line-height:1.55}
.hv-doc-paper>table,.hv-doc-paper table:not(.hv-matrix){border-collapse:collapse;font-size:14px;line-height:1.55}
.hv-doc-paper>table{width:100%;max-width:100%;display:block;overflow-x:auto;margin:1em 0}
.hv-doc-paper th,.hv-doc-paper td{border:1px solid #d4d4d8;padding:7px 10px;text-align:left;vertical-align:top;min-width:44px}
.hv-table-wrap tr:first-child th,.hv-table-wrap tr:first-child td{border-top:none}
.hv-table-wrap tr:last-child th,.hv-table-wrap tr:last-child td{border-bottom:none}
.hv-table-wrap tr th:first-child,.hv-table-wrap tr td:first-child{border-left:none}
.hv-table-wrap tr th:last-child,.hv-table-wrap tr td:last-child{border-right:none}
.hv-doc-paper th{background:#f1f5f9;color:#0f172a;font-weight:600}
.hv-doc-paper tbody tr:nth-child(even) td:not([style*="background"]){background:#fafafa}
.hv-doc-paper td p,.hv-doc-paper th p{margin:0.15em 0}
.hv-doc-paper td p:first-child,.hv-doc-paper th p:first-child{margin-top:0}
.hv-doc-paper td p:last-child,.hv-doc-paper th p:last-child{margin-bottom:0}
.hv-doc-paper pre,.hv-code-block{overflow-x:auto;padding:12px 14px;border-radius:8px;background:#f4f4f5;border:1px solid #e4e4e7;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px;line-height:1.55;margin:0.9em 0;white-space:pre-wrap;word-break:break-word}
.hv-doc-paper code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.88em;background:#f4f4f5;padding:1px 4px;border-radius:4px}
.hv-doc-paper pre code{background:transparent;padding:0}
.hv-doc-paper hr{border:none;border-top:1px solid #e4e4e7;margin:1.4em 0}
.hv-page-break{border:none;border-top:1px dashed #cbd5e1;margin:1.6em 0}
.hv-doc-paper a{color:#2563eb;text-decoration:underline;text-underline-offset:2px}
.hv-textbox{margin:0.9em 0;padding:12px 14px;border:1px solid #cbd5e1;border-left:3.5px solid #3b82f6;background:#f8fafc;border-radius:8px;font-size:0.95em}
.hv-textbox p:last-child{margin-bottom:0}
.hv-math-block{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;text-align:center;margin:0.9em 0;padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-family:"Cambria Math","STIX Two Math","Times New Roman","Noto Serif SC",Georgia,serif;font-size:1.08em;line-height:1.55;color:#0f172a}
.hv-math-inline{display:inline-flex;flex-wrap:wrap;align-items:baseline;vertical-align:baseline;font-family:"Cambria Math","STIX Two Math","Times New Roman","Noto Serif SC",Georgia,serif;font-size:1.03em;padding:0 2px;line-height:1.3;color:#0f172a}
.hv-math-var{font-style:italic}
.hv-frac{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 0.18em;font-size:0.9em;line-height:1.18}
.hv-frac-num{display:block;padding:0 0.24em 0.1em;border-bottom:1.2px solid currentColor;text-align:center}
.hv-frac-den{display:block;padding:0.1em 0.24em 0;text-align:center}
.hv-frac-nobar .hv-frac-num{border-bottom:none}
.hv-rad{display:inline-flex;align-items:stretch;vertical-align:middle;margin:0 0.12em}
.hv-rad-deg{font-size:0.68em;align-self:flex-start;margin-right:-0.12em;margin-top:-0.12em;line-height:1;position:static}
.hv-rad-sign{font-size:1.16em;line-height:1;padding-right:1px;align-self:center}
.hv-rad-body{display:inline-flex;align-items:baseline;border-top:1.2px solid currentColor;padding:0.08em 0.22em 0}
.hv-nary{display:inline-flex;align-items:center;vertical-align:middle;margin:0 0.15em}
.hv-nary-op-wrap{display:inline-flex;flex-direction:column;align-items:center;line-height:1;margin-right:0.2em}
.hv-nary-op{font-size:1.38em;line-height:1}
.hv-nary-sup,.hv-nary-sub{font-size:0.68em;line-height:1.15}
.hv-nary-body{display:inline-flex;align-items:baseline}
.hv-subsup{display:inline-flex;flex-direction:column;vertical-align:middle;font-size:0.72em;line-height:1.08;margin-left:0.08em;text-align:left}
.hv-subsup-sup,.hv-subsup-sub{display:block}
.hv-delim{display:inline-flex;align-items:center;vertical-align:baseline}
.hv-delim-chr{font-size:1.08em;padding:0 0.06em;line-height:1}
.hv-doc-paper table.hv-matrix{display:inline-table;width:auto;min-width:0;border-collapse:collapse;vertical-align:middle;margin:0 0.15em;background:transparent}
.hv-doc-paper table.hv-matrix td{border:none;background:transparent!important;padding:2px 7px;text-align:center;vertical-align:middle;min-width:0}
.hv-acc{display:inline-flex;flex-direction:column;align-items:center;vertical-align:baseline;line-height:1}
.hv-acc-mark{font-size:0.76em;line-height:0.72;margin-bottom:-0.02em}
.hv-acc-base{display:inline-block}
.hv-lim{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.1;margin:0 0.14em}
.hv-lim-sub,.hv-lim-sup{font-size:0.7em;line-height:1.1}
.hv-bar-top{display:inline-block;border-top:1.15px solid currentColor;padding-top:0.05em}
.hv-bar-bot{display:inline-block;border-bottom:1.15px solid currentColor;padding-bottom:0.05em}
.hv-eqarr{display:inline-flex;flex-direction:column;align-items:flex-start;vertical-align:middle;gap:0.25em}
.hv-eqarr-row{display:block}
.hv-math-box{display:inline-flex;align-items:baseline;border:1px solid currentColor;padding:0.08em 0.25em;border-radius:3px}
.hv-doc-empty{padding:40px 12px;text-align:center;color:#71717a;font-size:14.5px}
.hv-doc-note{margin-bottom:16px;padding:10px 12px;border-radius:10px;background:#eff6ff;color:#1e40af;font-size:13px;line-height:1.5}
</style>
</head>
<body data-hv-format="${badgeLabel.toLowerCase()}" data-hv-doc-ver="${DOC_RENDERER_VERSION}">
<article class="hv-doc-paper">
${bodyHtml || '<div class="hv-doc-empty">该文档正文为空，可点击下方「其他应用」查看原文件。</div>'}
</article>
</body>
</html>`;
}
