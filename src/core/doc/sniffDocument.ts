import { sniffAndDecodeHtml, type SniffAndDecodeResult } from '../html/sniffAndDecode';
import type { DocumentFormat, SniffVerdict } from '../types';
import { inferFormatFromNameOrMime } from './format';

const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;

export interface SniffDocumentInput {
  rawBytes?: Uint8Array;
  rawText?: string;
  fileName?: string;
  mimeType?: string;
  detectedFormat?: DocumentFormat;
}

export interface SniffDocumentResult {
  verdict: SniffVerdict;
  format: DocumentFormat;
  htmlResult?: SniffAndDecodeResult;
  rawBytes?: Uint8Array;
  byteLength: number;
  reason?: string;
}

function startsWithAscii(bytes: Uint8Array, ascii: string, offset = 0): boolean {
  if (bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

function isPdfMagic(bytes: Uint8Array): boolean {
  // PDF spec allows "%PDF-" anywhere within the first 1024 bytes (handles BOM/leading whitespace)
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function isOle2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function isRtfMagic(bytes: Uint8Array): boolean {
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  while (offset < bytes.length && offset < 32 && bytes[offset] <= 0x20) offset++;
  return startsWithAscii(bytes, '{\\rtf', offset);
}

function containsAsciiToken(bytes: Uint8Array, token: string, maxScan = 256 * 1024): boolean {
  const limit = Math.min(bytes.length, maxScan);
  const tLen = token.length;
  if (limit < tLen) return false;
  const first = token.charCodeAt(0);
  outer: for (let i = 0; i <= limit - tLen; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < tLen; j++) {
      if (bytes[i + j] !== token.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

/** Check ZIP local headers / central directory tail for OOXML Word markers. */
function looksLikeDocxZip(bytes: Uint8Array): boolean {
  if (!isZipMagic(bytes)) return false;
  if (containsAsciiToken(bytes, 'word/document.xml', 262_144)) return true;
  if (containsAsciiToken(bytes, 'word/_rels/', 262_144)) return true;
  // Also scan the ZIP central directory at the end of the file (last 128KB)
  if (bytes.length > 131_072) {
    const tail = bytes.subarray(Math.max(0, bytes.length - 131_072));
    if (containsAsciiToken(tail, 'word/document.xml', tail.length)) return true;
    if (containsAsciiToken(tail, 'word/_rels/', tail.length)) return true;
  }
  return false;
}

/** Check OLE2 directory entries for UTF-16LE "WordDocument" stream name. */
function looksLikeWordOle2(bytes: Uint8Array): boolean {
  if (!isOle2Magic(bytes)) return false;
  const target = 'WordDocument';
  const limit = Math.min(bytes.length, 512 * 1024);
  const needleLen = target.length * 2;
  outer: for (let i = 512; i <= limit - needleLen; i += 2) {
    for (let j = 0; j < target.length; j++) {
      if (bytes[i + j * 2] !== target.charCodeAt(j) || bytes[i + j * 2 + 1] !== 0) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

export function sniffDocument(input: SniffDocumentInput): SniffDocumentResult {
  const hint =
    input.detectedFormat ?? inferFormatFromNameOrMime(input.fileName, input.mimeType);

  if (input.rawBytes) {
    const bytes = input.rawBytes;
    const byteLength = bytes.byteLength;
    if (byteLength === 0) {
      return {
        verdict: 'non-html',
        format: hint ?? 'html',
        byteLength: 0,
        reason: '文件内容为空',
      };
    }
    if (byteLength > MAX_DOCUMENT_BYTES) {
      return {
        verdict: 'too-large',
        format: hint ?? 'html',
        byteLength,
        reason: '文件超过 50 MB 安全限制',
      };
    }

    // 1. PDF (magic bytes win unconditionally)
    if (isPdfMagic(bytes)) {
      return { verdict: 'ok', format: 'pdf', rawBytes: bytes, byteLength };
    }

    // 2. DOCX (ZIP + word/document.xml, or ZIP + explicit .docx hint without conflicting xls/ppt markers)
    if (isZipMagic(bytes)) {
      const isDocx =
        looksLikeDocxZip(bytes) ||
        (hint === 'docx' &&
          !containsAsciiToken(bytes, 'xl/workbook.xml', 65_536) &&
          !containsAsciiToken(bytes, 'ppt/presentation.xml', 65_536));
      if (isDocx) {
        return { verdict: 'ok', format: 'docx', rawBytes: bytes, byteLength };
      }
      return {
        verdict: 'non-html',
        format: 'html',
        byteLength,
        reason: '检测到非 DOCX 的压缩文件，暂不支持直接预览',
      };
    }

    // 3. Legacy DOC (OLE2 WordDocument, or RTF/WordXML/HTML saved with .doc extension)
    if (isOle2Magic(bytes)) {
      const isWord = looksLikeWordOle2(bytes) || hint === 'doc';
      if (isWord) {
        return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
      }
      return {
        verdict: 'non-html',
        format: 'html',
        byteLength,
        reason: '检测到非 Word 的 Office 二进制文件，暂不支持预览',
      };
    }

    // 3b. RTF document (unconditional, including RTF files saved with a .doc or .docx extension)
    if (isRtfMagic(bytes)) {
      return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
    }

    if (hint === 'doc' || hint === 'docx') {
      // Real-world .doc/.docx exports from web/WPS tools are occasionally WordprocessingML XML or HTML
      const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096));
      if (
        /mso-application\s+progid\s*=\s*["']Word\.Document["']/i.test(head) ||
        /<w:wordDocument\b/i.test(head) ||
        /<!doctype\s+html\b|<html[\s>]|multipart\/related/i.test(head)
      ) {
        return { verdict: 'ok', format: 'doc', rawBytes: bytes, byteLength };
      }
    }
  }

  // 4. HTML / MHTML / SVG / Markdown fenced HTML
  const htmlResult = sniffAndDecodeHtml({
    rawBytes: input.rawBytes,
    rawText: input.rawText,
    fileName: input.fileName,
    mimeType: input.mimeType,
  });

  return {
    verdict: htmlResult.verdict,
    format: 'html',
    htmlResult,
    byteLength: htmlResult.byteLength,
    reason: htmlResult.reason,
  };
}
