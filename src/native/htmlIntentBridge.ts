import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NativeIncomingEnvelope } from '../core/types';

interface HtmlIntentBridgePluginContract {
  markReadyAndDrain(): Promise<{ items: NativeIncomingEnvelope[] }>;
  ackIncoming(options: { ids: string[] }): Promise<void>;
  saveVaultFileText(options: {
    docId: string;
    content: string;
  }): Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>;
  deleteVaultFile(options: { path: string }): Promise<void>;
  setFallbackAliasEnabled(options: { enabled: boolean }): Promise<void>;
  shareHtmlFile(options: {
    nativeAbsPath?: string;
    title: string;
    fileName: string;
    html?: string;
  }): Promise<void>;
  openExternalUrl(options: { url: string }): Promise<void>;
  readClipboardText(): Promise<{ text: string }>;
  fetchHtmlFromUrl(options: { url: string }): Promise<{
    html: string;
    title?: string;
    finalUrl: string;
    sourceKind?: string;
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

function triggerBrowserDownload(fileName: string, html: string): void {
  const safeName = fileName.trim() || 'document.html';
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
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

/**
 * Unified native/web bridge for incoming Android intents, vault file I/O,
 * share forwarding, and safe external link opening.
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

  onIncoming(listener: (envelope: NativeIncomingEnvelope) => void): () => void {
    if (!isNativeAndroid()) return () => {};
    let active = true;
    let handle: PluginListenerHandle | null = null;
    void NativeBridge.addListener('incomingHtml', (envelope) => {
      if (active) listener(envelope);
    }).then((h) => {
      if (active) {
        handle = h;
      } else {
        void h.remove();
      }
    });
    return () => {
      active = false;
      if (handle) {
        void handle.remove();
        handle = null;
      }
    };
  },

  async readIncomingBytes(nativeAbsPath: string): Promise<Uint8Array> {
    if (!isNativeAndroid()) {
      throw new Error('readIncomingBytes is only supported on native Android');
    }
    const url = Capacitor.convertFileSrc(nativeAbsPath);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to read incoming file (${response.status})`);
    }
    return new Uint8Array(await response.arrayBuffer());
  },

  async readVaultFileText(nativeAbsPath: string): Promise<string> {
    if (!isNativeAndroid()) {
      throw new Error('readVaultFileText is only supported on native Android');
    }
    const url = Capacitor.convertFileSrc(nativeAbsPath);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to read vault file (${response.status})`);
    }
    return response.text();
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
    html?: string;
  }): Promise<void> {
    if (isNativeAndroid()) {
      await NativeBridge.shareHtmlFile({
        nativeAbsPath: params.nativeAbsPath,
        title: params.title,
        fileName: params.fileName,
        html: params.html,
      });
      return;
    }

    const html = params.html ?? '';
    const safeName = params.fileName.trim() || `${params.title || 'document'}.html`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && html) {
      try {
        const file = new File([html], safeName, { type: 'text/html' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ title: params.title, files: [file] });
          return;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    triggerBrowserDownload(safeName, html);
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

  async fetchHtmlFromUrl(url: string): Promise<{
    html: string;
    title?: string;
    finalUrl: string;
    sourceKind?: string;
  }> {
    const safeUrl = assertSafeExternalUrl(url);
    if (isNativeAndroid()) {
      return NativeBridge.fetchHtmlFromUrl({ url: safeUrl });
    }
    try {
      const resp = await fetch(safeUrl, { mode: 'cors' });
      if (!resp.ok) {
        throw new Error(`网页请求失败（HTTP ${resp.status}）`);
      }
      const html = await resp.text();
      return {
        html,
        finalUrl: resp.url || safeUrl,
        sourceKind: 'web-fetch',
      };
    } catch {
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
