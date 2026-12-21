import React, { useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppController, NativeIncomingEnvelope } from '@/core/types';

const mockBridge = vi.hoisted(() => ({
  isNative: true,
  listener: null as ((env: NativeIncomingEnvelope) => void) | null,
  events: [] as string[],
  pendingQueue: [] as NativeIncomingEnvelope[],
  readImpl: vi.fn<(path: string) => Promise<Uint8Array>>(),
  ackImpl: vi.fn<(ids: string[]) => Promise<void>>(),
  promoteImpl: vi.fn<(inboxPath: string, docId: string) => Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>>(),
  saveBase64Impl: vi.fn<(docId: string, bytes: Uint8Array) => Promise<{ nativeAbsPath: string; nativeRelPath: string; byteLength: number }>>(),
}));

vi.mock('@/native/htmlIntentBridge', () => ({
  isNativeAndroid: () => mockBridge.isNative,
  htmlIntentBridge: {
    subscribeIncoming: vi.fn(async (cb: (env: NativeIncomingEnvelope) => void) => {
      await Promise.resolve();
      mockBridge.events.push('subscribeIncoming:resolved');
      mockBridge.listener = cb;
      return () => {
        if (mockBridge.listener === cb) mockBridge.listener = null;
      };
    }),
    onIncoming: vi.fn((cb: (env: NativeIncomingEnvelope) => void) => {
      mockBridge.listener = cb;
      return () => {
        if (mockBridge.listener === cb) mockBridge.listener = null;
      };
    }),
    markReadyAndDrain: vi.fn(async () => {
      mockBridge.events.push('markReadyAndDrain');
      return [...mockBridge.pendingQueue];
    }),
    ackIncoming: vi.fn(async (ids: string[]) => {
      await mockBridge.ackImpl(ids);
      const idSet = new Set(ids);
      mockBridge.pendingQueue = mockBridge.pendingQueue.filter((item) => !idSet.has(item.captureId));
    }),
    readIncomingBytes: vi.fn((path: string) => mockBridge.readImpl(path)),
    readVaultFileBytes: vi.fn((path: string) => mockBridge.readImpl(path)),
    readVaultFileText: vi.fn(async () => ''),
    promoteInboxToVault: vi.fn((inboxPath: string, docId: string) => mockBridge.promoteImpl(inboxPath, docId)),
    saveVaultFileBase64: vi.fn((docId: string, bytes: Uint8Array) => mockBridge.saveBase64Impl(docId, bytes)),
    saveVaultFileText: vi.fn(async (docId: string, content: string) => ({
      nativeAbsPath: `/vault/docs/${docId}/raw.bin`,
      nativeRelPath: `docs/${docId}/raw.bin`,
      byteLength: content.length,
    })),
    deleteVaultFile: vi.fn(async () => {}),
    setFallbackAliasEnabled: vi.fn(async () => {}),
    shareHtmlFile: vi.fn(async () => {}),
    openWithExternalApp: vi.fn(async () => {}),
    readClipboardText: vi.fn(async () => ({ ok: true, text: '' })),
    fetchHtmlFromUrl: vi.fn(async () => ({ finalUrl: '' })),
    cancelUrlImport: vi.fn(async () => {}),
    setBackInterceptEnabled: vi.fn(async () => {}),
    minimizeApp: vi.fn(async () => {}),
    onHardwareBackPress: vi.fn(() => () => {}),
    openExternalUrl: vi.fn(async () => {}),
  },
}));

import { useAppController } from '@/core/useAppController';

const enc = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeDocxBytes(text: string): Uint8Array {
  const entries = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
      ),
    },
    {
      name: 'word/document.xml',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
      ),
    },
  ];
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const nb = enc.encode(e.name);
    const crc = crc32(e.data);
    const l = new Uint8Array(30 + nb.length);
    const lv = new DataView(l.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.data.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, nb.length, true);
    l.set(nb, 30);
    localParts.push(l, e.data);

    const c = new Uint8Array(46 + nb.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, nb.length, true);
    cv.setUint32(42, offset, true);
    c.set(nb, 46);
    centralParts.push(c);
    offset += l.length + e.data.length;
  }
  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('Android incoming DOCX delivery, resume re-drain, and queue resilience', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latestController: AppController | null = null;

  const Harness: React.FC<{ onController: (c: AppController) => void }> = ({ onController }) => {
    const controller = useAppController();
    useEffect(() => {
      onController(controller);
    }, [controller, onController]);
    return null;
  };

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockBridge.isNative = true;
    mockBridge.listener = null;
    mockBridge.events = [];
    mockBridge.pendingQueue = [];
    mockBridge.readImpl.mockReset();
    mockBridge.ackImpl.mockReset().mockResolvedValue(undefined);
    mockBridge.promoteImpl.mockReset().mockImplementation(async (_inbox, docId) => ({
      nativeAbsPath: `/vault/docs/${docId}/raw.bin`,
      nativeRelPath: `docs/${docId}/raw.bin`,
      byteLength: 512,
    }));
    mockBridge.saveBase64Impl.mockReset().mockImplementation(async (docId, bytes) => ({
      nativeAbsPath: `/vault/docs/${docId}/raw.bin`,
      nativeRelPath: `docs/${docId}/raw.bin`,
      byteLength: bytes.byteLength,
    }));
    latestController = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('awaits subscribeIncoming before markReadyAndDrain and re-drains stranded hot DOCX on visibilitychange without duplicates', async () => {
    const docxBytes = makeDocxBytes('热启动切回恢复 DOCX');
    mockBridge.readImpl.mockResolvedValue(docxBytes);

    await act(async () => {
      root.render(<Harness onController={(c) => { latestController = c; }} />);
      await flushMicrotasks();
    });

    expect(mockBridge.events[0]).toBe('subscribeIncoming:resolved');
    expect(mockBridge.events[1]).toBe('markReadyAndDrain');

    // Simulate a hot-launch DOCX whose live push was dropped while WebView was paused,
    // leaving it in native pending_queue.json.
    const strandedEnv: NativeIncomingEnvelope = {
      captureId: 'cap-hot-docx-1',
      receivedAt: Date.now(),
      action: 'VIEW',
      nativeAbsPath: '/vault/inbox/cap-hot-docx-1.raw',
      nativeRelPath: 'inbox/cap-hot-docx-1.raw',
      byteLength: docxBytes.byteLength,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      displayName: '热启动方案.docx',
      referrerConfidence: 'low',
      detectedFormat: 'docx',
      sniffVerdict: 'ok',
    };
    mockBridge.pendingQueue.push(strandedEnv);

    // Returning to foreground fires visibilitychange + focus in quick succession;
    // the stranded DOCX must be drained, opened immediately, and processed only once.
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      await flushMicrotasks(12);
    });

    expect(latestController?.state.activeDocFormat).toBe('docx');
    expect(latestController?.state.activeDocNormalizedHtml).toContain('热启动切回恢复 DOCX');
    expect(latestController?.state.documents.filter((d) => d.fileName === '热启动方案.docx')).toHaveLength(1);
    expect(mockBridge.pendingQueue).toHaveLength(0);
    expect(mockBridge.readImpl).toHaveBeenCalledTimes(1);
  });

  it('does not poison incomingQueue when ackIncoming rejects and retries transient inbox read failures', async () => {
    const docx1 = makeDocxBytes('第一次 DOCX');
    const docx2 = makeDocxBytes('第二次 DOCX');

    // First read fails transiently once, then succeeds on retry; ack also rejects once.
    let read1Calls = 0;
    mockBridge.readImpl.mockImplementation(async (path) => {
      if (path.includes('cap-retry-1')) {
        read1Calls += 1;
        if (read1Calls === 1) throw new Error('WebView resuming transient fetch error');
        return docx1;
      }
      return docx2;
    });
    mockBridge.ackImpl.mockRejectedValueOnce(new Error('transient ack failure'));

    await act(async () => {
      root.render(<Harness onController={(c) => { latestController = c; }} />);
      await flushMicrotasks();
    });

    const env1: NativeIncomingEnvelope = {
      captureId: 'cap-retry-1',
      receivedAt: Date.now(),
      action: 'VIEW',
      nativeAbsPath: '/vault/inbox/cap-retry-1.raw',
      nativeRelPath: 'inbox/cap-retry-1.raw',
      byteLength: docx1.byteLength,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      displayName: '重试恢复.docx',
      referrerConfidence: 'low',
      detectedFormat: 'docx',
      sniffVerdict: 'ok',
    };

    // Trigger env1 -> fails first read -> must NOT ack yet -> retry fires after 500ms -> succeeds!
    await act(async () => {
      mockBridge.listener?.(env1);
      await flushMicrotasks(4);
    });
    expect(mockBridge.ackImpl).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 620));
      await flushMicrotasks(8);
    });
    expect(latestController?.state.activeDocNormalizedHtml).toContain('第一次 DOCX');
    expect(mockBridge.ackImpl).toHaveBeenCalledTimes(1);

    // Even though ackImpl rejected on env1, env2 must STILL be processed cleanly!
    const env2: NativeIncomingEnvelope = {
      captureId: 'cap-after-ack-err-2',
      receivedAt: Date.now(),
      action: 'VIEW',
      nativeAbsPath: '/vault/inbox/cap-after-ack-err-2.raw',
      nativeRelPath: 'inbox/cap-after-ack-err-2.raw',
      byteLength: docx2.byteLength,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      displayName: '后续文件.docx',
      referrerConfidence: 'low',
      detectedFormat: 'docx',
      sniffVerdict: 'ok',
    };
    await act(async () => {
      mockBridge.listener?.(env2);
      await flushMicrotasks(10);
    });
    expect(latestController?.state.activeDocNormalizedHtml).toContain('第二次 DOCX');
  });
});
