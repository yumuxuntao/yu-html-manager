import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { base64ToBytes, bytesToBase64, inferFormatFromNameOrMime } from '../core/doc';
import type { DocumentFormat, NativeIncomingEnvelope } from '../core/types';

export interface FetchUrlResult {
  kind?: DocumentFormat;
  html?: string;
  rawBytes?: Uint8Array;
  title?: string;
  fileName?: string;
  mimeType?: string;
  finalUrl: string;
  sourceKind?: string;
  nativeAbsPath?: string;
  nativeRelPath?: string;
  byteLength?: number;
  sha256?: string;
}

interface HtmlIntentBridgePluginContract {
  markReadyAndDrain(): Promise<{ items: NativeIncomingEnvelope[] }>;
  ackIncoming(options: { ids: string[] }): Promise<void>;
  saveVaultFileText(options: {
    docId: string;
    content: string;
  }): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>;
  saveVaultFileBase64(options: {
    docId: string;
    base64: string;
  }): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>;
  promoteInboxToVault(options: {
    inboxAbsPath: string;
    docId: string;
  }): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>;
  deleteVaultFile(options: { path: string }): Promise<void>;
  readVaultFileBase64(options: { path: string }): Promise<{ base64: string }>;
  setFallbackAliasEnabled(options: { enabled: boolean }): Promise<void>;
  shareHtmlFile(options: {
    nativeAbsPath?: string;
    title: string;
    fileName: string;
    mimeType?: string;
    html?: string;
    base64?: string;
  }): Promise<void>;
  openWithExternalApp(options: {
    nativeAbsPath?: string;
    title: string;
    fileName: string;
    mimeType?: string;
    html?: string;
    base64?: string;
  }): Promise<void>;
  openExternalUrl(options: { url: string }): Promise<void>;
  readClipboardText(): Promise<{ text: string }>;
  fetchHtmlFromUrl(options: { url: string }): Promise<{
    kind?: DocumentFormat;
    html?: string;
    title?: string;
    fileName?: string;
    mimeType?: string;
    finalUrl: string;
    sourceKind?: string;
    nativeAbsPath?: string;
    nativeRelPath?: string;
    byteLength?: number;
    sha256?: string;
  }>;
  cancelUrlImport(): Promise<void>;
  setBackInterceptEnabled(options: { enabled: boolean }): Promise<void>;
  minimizeApp(): Promise<void>;
  addListener(
    eventName: 'incomingHtml',
    listenerFunc: (envelope: NativeIncomingEnvelope) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hardwareBackPress',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
}

const NativeBridge = registerPlugin<HtmlIntentBridgePluginContract>('HtmlIntentBridge');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function assertSafeExternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'mailto:') {
    throw new Error(`Unsupported external URL protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
}

function makeBlobPart(payload: string | Uint8Array): BlobPart {
  return typeof payload === 'string' ? payload : new Uint8Array(payload);
}

function normalizeBlobMime(mimeType?: string, isBinary = false): string {
  const base = mimeType?.split(';')[0]?.trim();
  if (!base) {
    return isBinary ? 'application/octet-stream' : 'text/html;charset=utf-8';
  }
  return base === 'text/html' ? 'text/html;charset=utf-8' : base;
}

function triggerBrowserDownload(
  fileName: string,
  payload: string | Uint8Array,
  mimeType?: string
): void {
  const safeName = fileName.trim() || 'document.html';
  const blob = new Blob([makeBlobPart(payload)], {
    type: normalizeBlobMime(mimeType, typeof payload !== 'string'),
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function extractFileNameFromDisposition(header?: string | null): string | undefined {
  if (!header) return undefined;
  const utf8Match = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded) return decoded;
    } catch {
      // Ignore malformed percent-encoding
    }
  }
  const plainMatch = /filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\r\n]+))/i.exec(header);
  const raw = (plainMatch?.[1] || plainMatch?.[2] || plainMatch?.[3] || '').trim();
  return raw || undefined;
}

function extractFileNameFromUrl(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    if (!seg) return undefined;
    return decodeURIComponent(seg);
  } catch {
    return undefined;
  }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchNativeFileArrayBuffer(nativeAbsPath: string, label: string): Promise<ArrayBuffer> {
  const url = Capacitor.convertFileSrc(nativeAbsPath);
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (response.ok) {
        return await response.arrayBuffer();
      }
      lastErr = new Error(`Failed to read ${label} (${response.status})`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt === 0) {
      await delayMs(120);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Failed to read ${label}`);
}

async function readNativeBytesResilient(nativeAbsPath: string, label: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await fetchNativeFileArrayBuffer(nativeAbsPath, label));
  } catch (fetchErr) {
    try {
      const res = await NativeBridge.readVaultFileBase64({ path: nativeAbsPath });
      if (typeof res?.base64 === 'string') {
        return base64ToBytes(res.base64);
      }
    } catch {
      // Preserve the original fetch error if native fallback also fails
    }
    throw fetchErr;
  }
}

/**
 * Unified native/web bridge for incoming Android intents, vault file I/O,
 * share forwarding, external app launching, and safe external link opening.
 *
 * Security rule: Capacitor.convertFileSrc(nativeAbsPath) is ONLY used with fetch()
 * to retrieve raw bytes/text into JS; never pass its URL directly into an iframe src.
 */
export const htmlIntentBridge = {
  async markReadyAndDrain(): Promise<NativeIncomingEnvelope[]> {
    if (!isNativeAndroid()) return [];
    const res = await NativeBridge.markReadyAndDrain();
    return Array.isArray(res?.items) ? res.items : [];
  },

  async ackIncoming(ids: string[]): Promise<void> {
    if (!isNativeAndroid() || ids.length === 0) return;
    await NativeBridge.ackIncoming({ ids });
  },

  async subscribeIncoming(
    listener: (envelope: NativeIncomingEnvelope) => void
  ): Promise<() => void> {
    if (!isNativeAndroid()) return () => {};
    let active = true;
    const handle = await NativeBridge.addListener('incomingHtml', (envelope) => {
      if (active) listener(envelope);
    });
    return () => {
      active = false;
      void handle.remove().catch(() => {});
    };
  },

  onIncoming(listener: (envelope: NativeIncomingEnvelope) => void): () => void {
    if (!isNativeAndroid()) return () => {};
    let active = true;
    let handle: PluginListenerHandle | null = null;
    void NativeBridge.addListener('incomingHtml', (envelope) => {
      if (active) listener(envelope);
    })
      .then((h) => {
        if (active) {
          handle = h;
        } else {
          void h.remove().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (handle) {
        void handle.remove().catch(() => {});
        handle = null;
      }
    };
  },

  async readIncomingBytes(nativeAbsPath: string): Promise<Uint8Array> {
    if (!isNativeAndroid()) {
      throw new Error('readIncomingBytes is only supported on native Android');
    }
    return readNativeBytesResilient(nativeAbsPath, 'incoming file');
  },

  async readVaultFileText(nativeAbsPath: string): Promise<string> {
    if (!isNativeAndroid()) {
      throw new Error('readVaultFileText is only supported on native Android');
    }
    try {
      const buf = await fetchNativeFileArrayBuffer(nativeAbsPath, 'vault file');
      return new TextDecoder('utf-8').decode(buf);
    } catch (fetchErr) {
      try {
        const res = await NativeBridge.readVaultFileBase64({ path: nativeAbsPath });
        if (typeof res?.base64 === 'string') {
          return new TextDecoder('utf-8').decode(base64ToBytes(res.base64));
        }
      } catch {
        // Fall through to original error
      }
      throw fetchErr;
    }
  },

  async readVaultFileBytes(nativeAbsPath: string): Promise<Uint8Array> {
    if (!isNativeAndroid()) {
      throw new Error('readVaultFileBytes is only supported on native Android');
    }
    return readNativeBytesResilient(nativeAbsPath, 'vault file');
  },

  async promoteInboxToVault(
    inboxAbsPath: string,
    docId: string
  ): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }> {
    if (!isNativeAndroid()) {
      throw new Error('promoteInboxToVault is only supported on native Android');
    }
    return NativeBridge.promoteInboxToVault({ inboxAbsPath, docId });
  },

  async saveVaultFileText(
    docId: string,
    content: string
  ): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }> {
    if (!isNativeAndroid()) {
      return {
        nativeAbsPath: '',
        nativeRelPath: '',
        byteLength: new TextEncoder().encode(content).byteLength,
      };
    }
    return NativeBridge.saveVaultFileText({ docId, content });
  },

  async saveVaultFileBase64(
    docId: string,
    bytes: Uint8Array
  ): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }> {
    if (!isNativeAndroid()) {
      return {
        nativeAbsPath: '',
        nativeRelPath: '',
        byteLength: bytes.byteLength,
      };
    }
    return NativeBridge.saveVaultFileBase64({
      docId,
      base64: bytesToBase64(bytes),
    });
  },

  async deleteVaultFile(path: string): Promise<void> {
    if (!isNativeAndroid() || !path) return;
    await NativeBridge.deleteVaultFile({ path });
  },

  async setFallbackAliasEnabled(enabled: boolean): Promise<void> {
    if (!isNativeAndroid()) return;
    await NativeBridge.setFallbackAliasEnabled({ enabled });
  },

  async shareHtmlFile(params: {
    nativeAbsPath?: string;
    title: string;
    fileName: string;
    mimeType?: string;
    html?: string;
    bytes?: Uint8Array;
  }): Promise<void> {
    if (isNativeAndroid()) {
      await NativeBridge.shareHtmlFile({
        nativeAbsPath: params.nativeAbsPath,
        title: params.title,
        fileName: params.fileName,
        mimeType: params.mimeType,
        html: params.html,
        base64: !params.nativeAbsPath && params.bytes ? bytesToBase64(params.bytes) : undefined,
      });
      return;
    }

    const payload: string | Uint8Array = params.bytes ?? params.html ?? '';
    const isBinary = params.bytes !== undefined;
    const mime = params.mimeType?.split(';')[0]?.trim() || (isBinary ? 'application/octet-stream' : 'text/html');
    const safeName = params.fileName.trim() || `${params.title || 'document'}.html`;
    const hasContent = typeof payload === 'string' ? payload.length > 0 : payload.byteLength > 0;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && hasContent) {
      try {
        const file = new File([makeBlobPart(payload)], safeName, { type: mime });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: params.title, files: [file] });
          return;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    triggerBrowserDownload(safeName, payload, mime);
  },

  async openWithExternalApp(params: {
    nativeAbsPath?: string;
    title: string;
    fileName: string;
    mimeType?: string;
    html?: string;
    bytes?: Uint8Array;
  }): Promise<void> {
    if (isNativeAndroid()) {
      await NativeBridge.openWithExternalApp({
        nativeAbsPath: params.nativeAbsPath,
        title: params.title,
        fileName: params.fileName,
        mimeType: params.mimeType,
        html: params.html,
        base64: !params.nativeAbsPath && params.bytes ? bytesToBase64(params.bytes) : undefined,
      });
      return;
    }

    const payload: string | Uint8Array = params.bytes ?? params.html ?? '';
    const isBinary = params.bytes !== undefined;
    const safeName = params.fileName.trim() || `${params.title || 'document'}.html`;
    const blob = new Blob([makeBlobPart(payload)], {
      type: normalizeBlobMime(params.mimeType, isBinary),
    });
    const url = URL.createObjectURL(blob);
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (opened) {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
    // Fallback to browser download when popups are blocked
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async readClipboardText(): Promise<{ ok: boolean; text: string }> {
    if (isNativeAndroid()) {
      try {
        const res = await NativeBridge.readClipboardText();
        return { ok: true, text: typeof res?.text === 'string' ? res.text : '' };
      } catch {
        return { ok: false, text: '' };
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        return { ok: true, text: text ?? '' };
      } catch {
        return { ok: false, text: '' };
      }
    }
    return { ok: false, text: '' };
  },

  async fetchHtmlFromUrl(url: string): Promise<FetchUrlResult> {
    const safeUrl = assertSafeExternalUrl(url);
    if (isNativeAndroid()) {
      return NativeBridge.fetchHtmlFromUrl({ url: safeUrl });
    }
    try {
      const resp = await fetch(safeUrl, { mode: 'cors' });
      if (!resp.ok) {
        throw new Error(`网页请求失败（HTTP ${resp.status}）`);
      }
      const finalUrl = resp.url || safeUrl;
      const rawContentType = resp.headers.get('content-type') || undefined;
      const mimeType = rawContentType?.split(';')[0]?.trim() || undefined;
      const headerFileName = extractFileNameFromDisposition(resp.headers.get('content-disposition'));
      const urlFileName = extractFileNameFromUrl(finalUrl);
      const fileName = headerFileName || urlFileName;
      const inferred = inferFormatFromNameOrMime(fileName, mimeType);

      if (inferred === 'pdf' || inferred === 'doc' || inferred === 'docx') {
        const rawBytes = new Uint8Array(await resp.arrayBuffer());
        return {
          kind: inferred,
          rawBytes,
          fileName,
          mimeType,
          finalUrl,
          sourceKind: 'web-fetch-binary',
          byteLength: rawBytes.byteLength,
        };
      }

      const html = await resp.text();
      return {
        kind: 'html',
        html,
        fileName: headerFileName,
        mimeType,
        finalUrl,
        sourceKind: 'web-fetch',
      };
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('网页请求失败')) {
        throw err;
      }
      throw new Error('浏览器模式受跨域限制无法直接抓取此链接，请在 Android 客户端使用分享链接导入，或直接复制 HTML 代码粘贴');
    }
  },

  async cancelUrlImport(): Promise<void> {
    if (!isNativeAndroid()) return;
    try {
      await NativeBridge.cancelUrlImport();
    } catch {
      // Ignore cancel failure
    }
  },

  async setBackInterceptEnabled(enabled: boolean): Promise<void> {
    if (!isNativeAndroid()) return;
    try {
      await NativeBridge.setBackInterceptEnabled({ enabled });
    } catch {
      // Ignore native bridge unavailability
    }
  },

  async minimizeApp(): Promise<void> {
    if (!isNativeAndroid()) return;
    try {
      await NativeBridge.minimizeApp();
    } catch {
      // Ignore minimize failure
    }
  },

  onHardwareBackPress(listener: () => void): () => void {
    if (!isNativeAndroid()) return () => {};
    let active = true;
    let handle: PluginListenerHandle | null = null;
    void NativeBridge.addListener('hardwareBackPress', () => {
      if (active) listener();
    })
      .then((h) => {
        if (active) {
          handle = h;
        } else {
          void h.remove().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (handle) {
        void handle.remove().catch(() => {});
        handle = null;
      }
    };
  },

  async openExternalUrl(url: string): Promise<void> {
    const safeUrl = assertSafeExternalUrl(url);
    if (isNativeAndroid()) {
      await NativeBridge.openExternalUrl({ url: safeUrl });
      return;
    }
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  },
};
