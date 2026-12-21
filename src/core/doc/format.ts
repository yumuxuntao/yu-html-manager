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
    mime === 'application/vnd.ms-word.document.macroenabled.12'
  ) {
    return 'docx';
  }
  if (
    mime === 'application/msword' ||
    mime === 'application/x-msword' ||
    mime === 'application/vnd.ms-word'
  ) {
    return 'doc';
  }

  if (fileName) {
    const cleanName = fileName.split('?')[0].split('#')[0].trim().toLowerCase().replace(/\.\d+$/, '');
    if (cleanName.endsWith('.pdf')) return 'pdf';
    if (cleanName.endsWith('.docx') || cleanName.endsWith('.docm')) return 'docx';
    if (cleanName.endsWith('.doc')) return 'doc';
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
<title>${safeTitle}</title>
<style data-hv-doc-style>
*,*::before,*::after{box-sizing:border-box}
html{background:#f5f5f7;-webkit-text-size-adjust:100%}
body{margin:0;padding:16px 12px 48px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif;color:#18181b;line-height:1.75;font-size:16px;word-break:break-word}
.hv-doc-paper{max-width:820px;margin:0 auto;background:#ffffff;border-radius:14px;padding:24px 20px 36px;box-shadow:0 1px 3px rgba(0,0,0,0.06),0 8px 24px rgba(0,0,0,0.04)}
@media (min-width:640px){body{padding:28px 24px 64px}.hv-doc-paper{padding:40px 44px 52px}}
.hv-doc-paper h1,.hv-doc-paper h2,.hv-doc-paper h3,.hv-doc-paper h4,.hv-doc-paper h5,.hv-doc-paper h6{color:#09090b;line-height:1.35;margin:1.3em 0 0.55em;font-weight:700}
.hv-doc-paper h1{font-size:1.55em;margin-top:0.2em}
.hv-doc-paper h2{font-size:1.3em}
.hv-doc-paper h3{font-size:1.12em}
.hv-doc-paper p{margin:0 0 0.85em}
.hv-doc-paper ul,.hv-doc-paper ol{margin:0 0 0.9em;padding-left:1.5em}
.hv-doc-paper li{margin:0.25em 0}
.hv-doc-paper blockquote{margin:1em 0;padding:0.6em 1em;border-left:3px solid #2563eb;background:#f8fafc;color:#3f3f46;border-radius:0 8px 8px 0}
.hv-doc-paper img{max-width:100%;height:auto;display:block;margin:12px auto;border-radius:6px}
.hv-doc-paper table{width:100%;max-width:100%;display:block;overflow-x:auto;border-collapse:collapse;margin:1em 0;font-size:14.5px}
.hv-doc-paper th,.hv-doc-paper td{border:1px solid #d4d4d8;padding:8px 10px;text-align:left;vertical-align:top}
.hv-doc-paper th{background:#f4f4f5;font-weight:600}
.hv-doc-paper pre{overflow-x:auto;padding:12px;border-radius:8px;background:#f4f4f5;font-size:13.5px;line-height:1.55}
.hv-doc-paper code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.9em;background:#f4f4f5;padding:1px 4px;border-radius:4px}
.hv-doc-paper pre code{background:transparent;padding:0}
.hv-doc-paper hr{border:none;border-top:1px solid #e4e4e7;margin:1.5em 0}
.hv-doc-paper a{color:#2563eb;text-decoration:underline;text-underline-offset:2px}
.hv-doc-empty{padding:40px 12px;text-align:center;color:#71717a;font-size:14.5px}
.hv-doc-note{margin-bottom:16px;padding:10px 12px;border-radius:10px;background:#eff6ff;color:#1e40af;font-size:13px;line-height:1.5}
</style>
</head>
<body data-hv-format="${badgeLabel.toLowerCase()}">
<article class="hv-doc-paper">
${bodyHtml || '<div class="hv-doc-empty">该文档正文为空，可点击下方「其他应用」查看原文件。</div>'}
</article>
</body>
</html>`;
}
