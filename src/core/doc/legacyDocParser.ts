import { sniffAndDecodeHtml } from '../html/sniffAndDecode';
import type { ParsedOfficeDocument } from './docxParser';
import { wrapDocumentBodyHtml } from './format';
import {
  cleanOfficeWordHtml,
  enhanceWordHtmlForMobile,
  looksLikeMhtmlBytes,
  unpackMhtmlBytes,
} from './legacy/htmlDocProcessor';
import { extractSummaryInformation, parseCfbf } from './legacy/ole2Cfbf';
import { parseRtfBytes } from './legacy/rtfParser';
import {
  MAX_EXCERPT_CHARS,
  MAX_FALLBACK_SCAN_BYTES,
  MAX_SEARCH_CHARS,
  decodeTextSmart,
  deriveTitleFromPlainText,
  escapeHtml,
  extractHtmlTitle,
  isOle2Magic,
  isRtfMagic,
  safeDecode,
  stripTagsToText,
} from './legacy/shared';
import { parseWordBinaryContainer } from './legacy/wordBinaryParser';
import { looksLikeWordXml, parseWordXmlText } from './legacy/wordXmlParser';

// ============================================================================
// Fallback Readable Text Scanner for Corrupted / Non-Standard Binary .doc
// ============================================================================

const OLE_NOISE_RE =
  /^(?:Root Entry|WordDocument|1Table|0Table|Data|CompObj|ObjInfo|ObjectPool|SummaryInformation|DocumentSummaryInformation|MsoDataStore|Microsoft (?:Office )?Word.*|MSWordDoc|Word\.Document\.\d+|Normal(?:\.dotm?)?|Default Paragraph Font|Table Normal|No List|Times New Roman|Calibri|Cambria|Arial|Tahoma|Verdana|Symbol|Wingdings|SimSun|SimHei|FangSong|KaiTi|NSimSun|Microsoft YaHei|DengXian|Heading \d+|Hyperlink|FollowedHyperlink|bjbj.*)$/i;

function isReadableUnicodeCode(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0x4e00 && code <= 0x9fff) return true; // CJK Unified Ideographs
  if (code >= 0x3400 && code <= 0x4dbf) return true; // CJK Ext A
  if (code >= 0x3000 && code <= 0x303f) return true; // CJK punctuation
  if (code >= 0xff00 && code <= 0xffef) return true; // Fullwidth forms
  if (code >= 0x2000 && code <= 0x206f) return true; // General punctuation
  if (code >= 0x00a0 && code <= 0x024f) return true; // Latin Extended
  return false;
}

function isGoodTextSegment(seg: string): boolean {
  const trimmed = seg.replace(/\s+/g, ' ').trim();
  if (trimmed.length < 3) return false;
  if (OLE_NOISE_RE.test(trimmed)) return false;

  let cjk = 0;
  let alphaNum = 0;
  let weird = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) cjk++;
    else if ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
      alphaNum++;
    } else if (c === 0xfffd || c < 0x20) {
      weird++;
    }
  }
  if (weird > 0) return false;
  if (cjk >= 2) return true;
  return trimmed.length >= 6 && alphaNum / trimmed.length >= 0.55;
}

function scoreReadableLines(lines: string[]): number {
  let score = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i);
      if (c >= 0x4e00 && c <= 0x9fff) score += 3;
      else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) score += 1;
      else if (c === 0xfffd) score -= 10;
    }
  }
  return score;
}

function scanUtf16LeSegments(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.length, MAX_FALLBACK_SCAN_BYTES) & ~1;
  const segments: string[] = [];
  let buf = '';

  const flush = () => {
    if (!buf) return;
    const parts = buf.split(/[\r\n]+/);
    for (const part of parts) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (isGoodTextSegment(cleaned)) {
        segments.push(cleaned);
      }
    }
    buf = '';
  };

  for (let i = 0; i < limit; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (isReadableUnicodeCode(code)) {
      buf += String.fromCharCode(code);
    } else {
      flush();
    }
  }
  flush();
  return segments;
}

function scanSingleOrMultibyteSegments(bytes: Uint8Array): string[] {
  const limit = Math.min(bytes.length, MAX_FALLBACK_SCAN_BYTES);
  const chunks: Uint8Array[] = [];
  let start = -1;

  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    const ok = b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e) || b >= 0x80;
    if (ok) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= 6) {
        chunks.push(bytes.subarray(start, i));
      }
      start = -1;
    }
  }
  if (start >= 0 && limit - start >= 6) {
    chunks.push(bytes.subarray(start, limit));
  }

  const lines: string[] = [];
  for (const chunk of chunks) {
    let decoded = '';
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(chunk);
    } catch {
      decoded = safeDecode(chunk, 'gb18030');
    }
    for (const part of decoded.split(/[\r\n]+/)) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (isGoodTextSegment(cleaned)) {
        lines.push(cleaned);
      }
    }
  }
  return lines;
}

function extractReadableFallbackParagraphs(bytes: Uint8Array): string[] {
  const utf16Lines = scanUtf16LeSegments(bytes);
  const mbLines = scanSingleOrMultibyteSegments(bytes);
  const best = scoreReadableLines(utf16Lines) >= scoreReadableLines(mbLines) ? utf16Lines : mbLines;

  const deduped: string[] = [];
  for (const line of best) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
    if (deduped.length >= 4000) break;
  }
  return deduped;
}

// ============================================================================
// Public Entry Point
// ============================================================================

/**
 * Offline zero-dependency parser for legacy `.doc` files covering all 4 real-world variants:
 * 1) True Word 97-2003 & Word 6/95 OLE2/CFBF binary documents (with FIB/CLX, FKP/STSH formatting,
 *    tables, fields, stories, OfficeArt/Escher embedded images, and SummaryInformation metadata)
 * 2) RTF files saved with `.doc` extension (rich formatting, tables, `\pict` images, CJK escapes)
 * 3) WordprocessingML XML files saved with `.doc` extension (styles, merged cells, `<w:binData>`)
 * 4) HTML / MHTML files saved with `.doc` extension (MHTML unpacking, MSO cleanup, mobile fix)
 */
export async function parseLegacyDocBytes(
  bytes: Uint8Array,
  titleFallback?: string
): Promise<ParsedOfficeDocument> {
  const defaultTitle = titleFallback?.trim() || '未命名 Word 文档';

  if (!bytes || bytes.byteLength === 0) {
    return {
      html: wrapDocumentBodyHtml(defaultTitle, '', 'DOC'),
      excerpt: '',
      searchText: '',
    };
  }

  // Variant 1: True OLE2 / CFBF Binary Word 97-2003 & Word 6/95 (.doc)
  if (isOle2Magic(bytes)) {
    const cfbf = parseCfbf(bytes);
    const summaryInfo = cfbf ? extractSummaryInformation(cfbf) : undefined;

    if (cfbf) {
      const rendered = parseWordBinaryContainer(cfbf);
      if (rendered?.encrypted) {
        const noteHtml =
          '<div class="hv-doc-note">该 Word 文档已加密，暂无法离线解密查看，可点击下方「其他应用」使用系统应用打开。</div>';
        return {
          html: wrapDocumentBodyHtml(defaultTitle, noteHtml, 'DOC'),
          excerpt: '该 Word 文档已加密，暂无法离线解密查看。',
          searchText: '',
          metadataText: summaryInfo?.metadataText,
        };
      }
      if (rendered && (rendered.plainText || rendered.bodyHtml)) {
        const derivedTitle =
          rendered.derivedTitle || summaryInfo?.title || deriveTitleFromPlainText(rendered.plainText);
        const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
        return {
          html: wrapDocumentBodyHtml(resolvedTitle, rendered.bodyHtml, 'DOC'),
          title: derivedTitle,
          excerpt: rendered.plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
          searchText: rendered.plainText.slice(0, MAX_SEARCH_CHARS),
          metadataText: summaryInfo?.metadataText,
        };
      }
    }

    // Fallback: scan readable UTF-16LE / UTF-8 / GB18030 text segments without crashing or garbling
    const scanSource = cfbf?.readStream('WordDocument') ?? bytes;
    const fallbackLines = extractReadableFallbackParagraphs(scanSource);
    const plainText = fallbackLines.join('\n').trim();
    const note =
      '<div class="hv-doc-note">检测到非标准或较旧版本的 Word 二进制文档，已自动启用兼容模式提取正文内容。</div>';
    const bodyHtml =
      fallbackLines.length > 0
        ? `${note}\n${fallbackLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')}`
        : '<div class="hv-doc-empty">未能从此旧版 Word 二进制文件中提取到可读正文，可点击下方「其他应用」查看原文件。</div>';
    const derivedTitle = summaryInfo?.title || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';

    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
      metadataText: summaryInfo?.metadataText,
    };
  }

  // Variant 2: RTF disguised as .doc
  if (isRtfMagic(bytes)) {
    const { bodyHtml, plainText, title } = parseRtfBytes(bytes);
    const derivedTitle = title || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Variant 3: WordprocessingML XML (.doc)
  const headProbe = safeDecode(bytes.subarray(0, Math.min(bytes.length, 4096)), 'utf-8');
  if (looksLikeWordXml(headProbe)) {
    const xmlText = decodeTextSmart(bytes);
    const { bodyHtml, plainText, title } = parseWordXmlText(xmlText);
    const derivedTitle = title || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';
    return {
      html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
      title: derivedTitle,
      excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Variant 4a: MHTML (multipart/related) disguised as .doc
  if (looksLikeMhtmlBytes(bytes)) {
    const unpacked = unpackMhtmlBytes(bytes);
    if (unpacked && unpacked.trim()) {
      const isFullDoc = /<!doctype\s+html\b|<html[\s>]|<body[\s>]/i.test(unpacked);
      const cleaned = isFullDoc ? enhanceWordHtmlForMobile(unpacked) : cleanOfficeWordHtml(unpacked);
      const plainText = stripTagsToText(cleaned);
      const extractedTitle = extractHtmlTitle(cleaned) || deriveTitleFromPlainText(plainText);
      const resolvedTitle = titleFallback?.trim() || extractedTitle || '未命名 Word 文档';
      const finalHtml = isFullDoc ? cleaned : wrapDocumentBodyHtml(resolvedTitle, cleaned, 'DOC');

      return {
        html: finalHtml,
        title: extractedTitle,
        excerpt: plainText.slice(0, MAX_EXCERPT_CHARS),
        searchText: plainText.slice(0, MAX_SEARCH_CHARS),
      };
    }
  }

  // Variant 4b: HTML disguised as .doc
  const sniffed = sniffAndDecodeHtml({ rawBytes: bytes });
  if (sniffed.verdict === 'ok' && sniffed.html.trim()) {
    const rawHtml = sniffed.html;
    const cleaned = sniffed.isFragment
      ? cleanOfficeWordHtml(rawHtml)
      : enhanceWordHtmlForMobile(rawHtml);
    const plainText = stripTagsToText(cleaned);
    const extractedTitle = extractHtmlTitle(cleaned) || deriveTitleFromPlainText(plainText);
    const resolvedTitle = titleFallback?.trim() || extractedTitle || '未命名 Word 文档';
    const finalHtml = sniffed.isFragment
      ? wrapDocumentBodyHtml(resolvedTitle, cleaned, 'DOC')
      : cleaned;

    return {
      html: finalHtml,
      title: extractedTitle,
      excerpt: plainText.slice(0, MAX_EXCERPT_CHARS),
      searchText: plainText.slice(0, MAX_SEARCH_CHARS),
    };
  }

  // Final safety fallback: plain text or readable binary segments
  const fallbackLines = extractReadableFallbackParagraphs(bytes);
  const plainText = fallbackLines.join('\n').trim();
  const bodyHtml = fallbackLines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n');
  const derivedTitle = deriveTitleFromPlainText(plainText);
  const resolvedTitle = titleFallback?.trim() || derivedTitle || '未命名 Word 文档';

  return {
    html: wrapDocumentBodyHtml(resolvedTitle, bodyHtml, 'DOC'),
    title: derivedTitle,
    excerpt: plainText.replace(/\s+/g, ' ').slice(0, MAX_EXCERPT_CHARS),
    searchText: plainText.slice(0, MAX_SEARCH_CHARS),
  };
}
