import type { DocumentFormat, HtmlDocument, SemanticCoverMeta } from '../types';
import {
  DEFAULT_DOC_PAGE_SETUP,
  applyDocRenderModeToHtml,
  wrapDualModeDocumentHtml,
  type DocHeaderFooter,
  type DocPageMarginsPx,
  type DocPageSetup,
  type DocRenderMode,
  type DualModeDocOptions,
} from './docShell';

export {
  DEFAULT_DOC_PAGE_SETUP,
  applyDocRenderModeToHtml,
  wrapDualModeDocumentHtml,
  type DocHeaderFooter,
  type DocPageMarginsPx,
  type DocPageSetup,
  type DocRenderMode,
  type DualModeDocOptions,
};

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

export const DOC_RENDERER_VERSION = 3;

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
  badgeLabel: 'DOC' | 'DOCX',
  options?: DualModeDocOptions
): string {
  return wrapDualModeDocumentHtml(title, bodyHtml, badgeLabel, options, DOC_RENDERER_VERSION);
}
