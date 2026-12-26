import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INBOX_CATEGORY_ID } from '@/core/binding';
import { DEFAULT_SETTINGS, searchDocuments, vaultDb } from '@/core/storage';
import type { AiConversationBinding, Category, HtmlDocument } from '@/core/types';
import { SandboxFrame } from '@/shared/SandboxFrame';

const rawSrcModules = import.meta.glob('../src/**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

function makeDoc(overrides: Partial<HtmlDocument> & Pick<HtmlDocument, 'id' | 'title'>): HtmlDocument {
  const ts = 1_766_000_000_000;
  return {
    fileName: `${overrides.id}.html`,
    categoryId: INBOX_CATEGORY_ID,
    sourceAppId: 'deepseek',
    sourceAppName: 'DeepSeek',
    sizeBytes: 120,
    contentHash: `hash-${overrides.id}`,
    encoding: 'utf-8',
    isMhtml: false,
    isFragment: false,
    version: 1,
    starred: false,
    excerpt: '',
    cover: {
      accentColor: '#4D6BFE',
      bgTone: 'light',
      heading: overrides.title,
      summary: '',
      features: [],
      layoutHint: 'article',
    },
    createdAt: ts,
    updatedAt: ts,
    lastOpenedAt: ts,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('vaultDb - CRUD & JSON backup/restore', () => {
  it('starts clean with only system inbox (no demo docs or preset categories), supports full CRUD, protects inbox, and round-trips merge/replace backup', async () => {
    const initial = await vaultDb.loadAll();
    expect(initial.categories).toHaveLength(1);
    expect(initial.categories[0].id).toBe(INBOX_CATEGORY_ID);
    expect(initial.categories[0].isSystem).toBe(true);
    expect(initial.docs).toHaveLength(0);

    // Protect system inbox from deletion
    await vaultDb.deleteCategory(INBOX_CATEGORY_ID);
    expect((await vaultDb.loadAll()).categories.some((c) => c.id === INBOX_CATEGORY_ID)).toBe(true);

    // Category CRUD
    const customCat: Category = {
      id: 'cat-test-qa',
      name: '测试分类',
      icon: 'folder',
      color: '#0EA5E9',
      sortOrder: 9,
      createdAt: Date.now(),
    };
    await vaultDb.saveCategory(customCat);
    expect((await vaultDb.loadAll()).categories.some((c) => c.id === 'cat-test-qa')).toBe(true);

    // Document CRUD
    const doc = makeDoc({ id: 'doc-qa-1', title: 'QA 沙箱测试报告', categoryId: 'cat-test-qa' });
    const rawHtml = '<!doctype html><html><head><title>QA 沙箱测试报告</title></head><body>正文关键词 AlphaToken</body></html>';
    await vaultDb.saveDocument(doc, { docId: doc.id, rawHtml, searchText: 'qa 沙箱测试报告 正文关键词 alphatoken' });
    expect(await vaultDb.getDocumentRawHtml(doc.id)).toBe(rawHtml);

    await vaultDb.updateDocumentMeta({ ...doc, starred: true, title: 'QA 沙箱测试报告（已星标）' });
    const afterUpdate = await vaultDb.loadAll();
    expect(afterUpdate.docs.find((d) => d.id === doc.id)?.starred).toBe(true);
    expect(afterUpdate.contentMap.get(doc.id)).toContain('alphatoken');

    // Binding CRUD
    const binding: AiConversationBinding = {
      id: 'bind-qa-1',
      appId: 'deepseek',
      appName: 'DeepSeek',
      categoryId: 'cat-test-qa',
      level: 'L1',
      label: 'QA 会话绑定',
      conversationKey: 'deepseek:s:qa_conv_123456',
      isActive: false,
      enabled: true,
      hitCount: 2,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await vaultDb.saveBinding(binding);
    await vaultDb.saveBindingsBatch([{ ...binding, id: 'bind-qa-2', label: '批量规则' }]);
    expect((await vaultDb.loadAll()).bindings.map((b) => b.id)).toEqual(expect.arrayContaining(['bind-qa-1', 'bind-qa-2']));

    // Settings
    await vaultDb.saveSettings({ ...DEFAULT_SETTINGS, securityMode: 'strict-offline', scheme: 'bento' });
    const settingsSnap = await vaultDb.loadAll();
    expect(settingsSnap.settings.securityMode).toBe('strict-offline');
    expect(settingsSnap.settings.scheme).toBe('bento');

    // Default settings align with AndroidManifest fallbackAlias enabled=true
    expect(DEFAULT_SETTINGS.fallbackAliasEnabled).toBe(true);

    // Export backup (with Android-style resolveRawHtml hydration for records missing rawHtml)
    const nativeOnlyDoc = makeDoc({ id: 'doc-native-only', title: 'Android 原生文件' });
    await vaultDb.saveDocument(nativeOnlyDoc, { docId: nativeOnlyDoc.id, searchText: 'android 原生文件' });
    const backupJson = await vaultDb.exportBackupJson({
      resolveRawHtml: async (d) =>
        d.id === nativeOnlyDoc.id ? '<html><body>native-vault-content</body></html>' : null,
    });
    const parsedBackup = JSON.parse(backupJson) as {
      format: string;
      schemaVersion: number;
      documents: HtmlDocument[];
      contents: Array<{ docId: string; rawHtml?: string }>;
    };
    expect(parsedBackup.format).toBe('html-vault-backup');
    expect(parsedBackup.schemaVersion).toBe(2);
    expect(parsedBackup.documents.some((d) => d.id === doc.id)).toBe(true);
    expect(parsedBackup.contents.find((c) => c.docId === nativeOnlyDoc.id)?.rawHtml).toBe(
      '<html><body>native-vault-content</body></html>'
    );

    // Binary document (PDF/DOCX) backup & restore + renderedHtml cache round-trip
    const pdfDoc = makeDoc({
      id: 'doc-pdf-1',
      title: '季度财报',
      fileName: 'report.pdf',
      format: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 4,
    });
    const pdfSample = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    await vaultDb.saveDocument(pdfDoc, {
      docId: pdfDoc.id,
      rawBinary: pdfSample.buffer.slice(0),
      searchText: '季度财报 营收增长',
    });
    expect(Array.from((await vaultDb.getDocumentBinary(pdfDoc.id)) ?? [])).toEqual(Array.from(pdfSample));

    const docxDoc = makeDoc({
      id: 'doc-docx-1',
      title: '需求文档',
      fileName: 'spec.docx',
      format: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    await vaultDb.saveDocument(docxDoc, {
      docId: docxDoc.id,
      rawBinary: new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer,
      searchText: '需求文档',
    });
    await vaultDb.updateDocumentRenderedHtml(docxDoc.id, '<!doctype html><html><body>cached docx</body></html>');
    expect((await vaultDb.getDocumentRecord(docxDoc.id))?.renderedHtml).toContain('cached docx');

    const v2Backup = await vaultDb.exportBackupJson();
    const parsedV2 = JSON.parse(v2Backup) as {
      schemaVersion: number;
      contents: Array<{ docId: string; rawBase64?: string; renderedHtml?: string }>;
    };
    expect(parsedV2.schemaVersion).toBe(2);
    expect(parsedV2.contents.find((c) => c.docId === pdfDoc.id)?.rawBase64).toBeTruthy();
    expect(parsedV2.contents.find((c) => c.docId === docxDoc.id)?.renderedHtml).toContain('cached docx');

    await vaultDb.importBackupJson(v2Backup, 'replace');
    expect(Array.from((await vaultDb.getDocumentBinary(pdfDoc.id)) ?? [])).toEqual(Array.from(pdfSample));
    expect((await vaultDb.getDocumentRecord(docxDoc.id))?.renderedHtml).toContain('cached docx');

    // Reject invalid backup format
    await expect(
      vaultDb.importBackupJson(JSON.stringify({ format: 'wrong-format' }), 'merge')
    ).rejects.toThrow();

    // Merge import adds new doc + auto-generates searchText when omitted, while keeping existing docs
    const mergePayload = JSON.stringify({
      format: 'html-vault-backup',
      schemaVersion: 1,
      documents: [makeDoc({ id: 'doc-merged', title: '合并导入页面' })],
      contents: [{ docId: 'doc-merged', rawHtml: '<html><body><p>MergedUniqueBody</p></body></html>' }],
      categories: [],
      bindings: [],
    });
    const mergeStats = await vaultDb.importBackupJson(mergePayload, 'merge');
    expect(mergeStats.docs).toBe(1);
    const afterMerge = await vaultDb.loadAll();
    expect(afterMerge.docs.some((d) => d.id === doc.id)).toBe(true);
    expect(afterMerge.docs.some((d) => d.id === 'doc-merged')).toBe(true);
    expect(afterMerge.contentMap.get('doc-merged')).toContain('mergeduniquebody');

    // Replace import clears old docs and auto-ensures system inbox even when omitted
    const replacePayload = JSON.stringify({
      format: 'html-vault-backup',
      schemaVersion: 1,
      documents: [makeDoc({ id: 'doc-only', title: '唯一恢复文档' })],
      contents: [{ docId: 'doc-only', rawHtml: '<html><body>only</body></html>', searchText: '唯一恢复文档 only' }],
      categories: [{ id: 'cat-restored', name: '恢复分类', icon: 'star', color: '#4D6BFE', sortOrder: 1, createdAt: 1 }],
      bindings: [],
    });
    const replaceStats = await vaultDb.importBackupJson(replacePayload, 'replace');
    expect(replaceStats).toEqual({ docs: 1, categories: 1, bindings: 0 });
    const afterReplace = await vaultDb.loadAll();
    expect(afterReplace.docs.map((d) => d.id)).toEqual(['doc-only']);
    expect(afterReplace.categories.some((c) => c.id === INBOX_CATEGORY_ID)).toBe(true);
    expect(afterReplace.categories.some((c) => c.id === 'cat-restored')).toBe(true);

    // Verify search_index separation in vaultDb source and runtime consistency after replace & delete
    const vaultDbCode = rawSrcModules['../src/core/storage/vaultDb.ts'];
    expect(vaultDbCode).toContain('DB_VERSION = 2');
    expect(vaultDbCode).toContain("STORE_SEARCH = 'search_index'");
    const loadAllBody = vaultDbCode
      .slice(vaultDbCode.indexOf('async loadAll()'), vaultDbCode.indexOf('async saveDocument('))
      .replace(/\/\/.*$/gm, '');
    expect(loadAllBody).toContain('objectStore(STORE_SEARCH).getAll()');
    expect(loadAllBody).not.toContain('STORE_CONTENTS');

    expect(searchDocuments(afterReplace.docs, afterReplace.contentMap, '唯一恢复文档').map((d) => d.id)).toEqual(['doc-only']);
    expect(searchDocuments(afterReplace.docs, afterReplace.contentMap, 'alphatoken')).toHaveLength(0);

    // Batch move & batch delete across documents / contents / search_index
    const b1 = makeDoc({ id: 'doc-batch-1', title: '批处理一', categoryId: INBOX_CATEGORY_ID });
    const b2 = makeDoc({ id: 'doc-batch-2', title: '批处理二', categoryId: INBOX_CATEGORY_ID });
    await vaultDb.saveDocument(b1, { docId: b1.id, rawHtml: '<html><body>batch1</body></html>', searchText: '批处理一 batch1' });
    await vaultDb.saveDocument(b2, { docId: b2.id, rawHtml: '<html><body>batch2</body></html>', searchText: '批处理二 batch2' });

    const movedAt = Date.now() + 500;
    await vaultDb.batchUpdateDocumentCategory([b1.id, b2.id, b1.id], 'cat-restored', movedAt);
    const afterBatchMove = await vaultDb.loadAll();
    expect(afterBatchMove.docs.find((d) => d.id === b1.id)?.categoryId).toBe('cat-restored');
    expect(afterBatchMove.docs.find((d) => d.id === b2.id)?.categoryId).toBe('cat-restored');
    expect(afterBatchMove.docs.find((d) => d.id === b1.id)?.updatedAt).toBe(movedAt);

    await vaultDb.batchDeleteDocuments([b1.id, b2.id, b2.id]);
    const afterBatchDelete = await vaultDb.loadAll();
    expect(afterBatchDelete.docs.some((d) => d.id === b1.id || d.id === b2.id)).toBe(false);
    expect(afterBatchDelete.contentMap.has(b1.id)).toBe(false);
    expect(afterBatchDelete.contentMap.has(b2.id)).toBe(false);
    expect(await vaultDb.getDocumentRawHtml(b1.id)).toBeNull();
    expect(await vaultDb.getDocumentRawHtml(b2.id)).toBeNull();

    // Delete doc, binding, category
    await vaultDb.deleteDocument('doc-only');
    await vaultDb.deleteCategory('cat-restored');
    await vaultDb.deleteBinding('bind-qa-1');
    const finalSnap = await vaultDb.loadAll();
    expect(finalSnap.docs).toHaveLength(0);
    expect(finalSnap.contentMap.has('doc-only')).toBe(false);
    expect(await vaultDb.getDocumentRawHtml('doc-only')).toBeNull();
    expect(finalSnap.categories.some((c) => c.id === 'cat-restored')).toBe(false);
  });
});

describe('searchDocuments - weighting & AND semantics', () => {
  it('ranks title > fileName/convTitle > appName/excerpt > features/body and enforces AND tokens', () => {
    const docs = [
      makeDoc({ id: 'd-body', title: '无关标题一', updatedAt: 100 }),
      makeDoc({ id: 'd-excerpt', title: '无关标题二', excerpt: '这里有 nebula 摘要', updatedAt: 100 }),
      makeDoc({ id: 'd-conv', title: '无关标题三', conversationTitle: 'nebula 探讨', updatedAt: 100 }),
      makeDoc({ id: 'd-title', title: 'nebula 完整指南', updatedAt: 50 }),
    ];
    const contentMap = new Map<string, string>([
      ['d-body', '正文包含 nebula 和 rust'],
      ['d-excerpt', '摘要匹配 nebula'],
      ['d-conv', '对话标题匹配 nebula'],
      ['d-title', '标题最高权重 nebula'],
    ]);

    const ranked = searchDocuments(docs, contentMap, 'nebula');
    expect(ranked.map((d) => d.id)).toEqual(['d-title', 'd-conv', 'd-excerpt', 'd-body']);

    // Multi-token AND semantics
    expect(searchDocuments(docs, contentMap, 'nebula rust').map((d) => d.id)).toEqual(['d-body']);
    expect(searchDocuments(docs, contentMap, 'nebula nonexistent')).toHaveLength(0);
    expect(searchDocuments(docs, contentMap, '   ')).toBe(docs);
  });
});

describe('SandboxFrame - static and runtime security assertions', () => {
  it('contains only one canonical <iframe> in src/ and forbids allow-same-origin / allow-top-navigation / frame-ancestors', () => {
    const iframeFiles = Object.entries(rawSrcModules)
      .filter(([, code]) => /<iframe\b/i.test(code))
      .map(([path]) => path);

    expect(iframeFiles).toEqual(['../src/shared/SandboxFrame.tsx']);

    const sandboxCode = rawSrcModules['../src/shared/SandboxFrame.tsx'];
    expect(sandboxCode).toContain('sandbox="allow-scripts allow-forms allow-modals allow-downloads"');
    expect(sandboxCode).toContain('referrerPolicy="no-referrer"');
    const sandboxAttrMatch = /sandbox="([^"]+)"/.exec(sandboxCode);
    expect(sandboxAttrMatch).not.toBeNull();
    const tokens = sandboxAttrMatch![1].split(/\s+/);
    expect(tokens).not.toContain('allow-same-origin');
    expect(tokens).not.toContain('allow-top-navigation');
    expect(tokens).not.toContain('allow-top-navigation-by-user-activation');
    expect(tokens).not.toContain('allow-popups');

    const normalizeCode = rawSrcModules['../src/core/html/normalizeHtml.ts'];
    expect(normalizeCode).not.toMatch(/frame-ancestors/i);
    expect(normalizeCode).toContain('worker-src blob:');
  });

  it('renders secure iframe attributes, desktop 1280px mode, and 40MB soft guardrail via SSR', () => {
    const mobileMarkup = renderToStaticMarkup(
      React.createElement(SandboxFrame, {
        html: '<!doctype html><html><body>ok</body></html>',
        title: '测试页',
        viewportMode: 'mobile',
      })
    );
    expect(mobileMarkup).toContain('sandbox="allow-scripts allow-forms allow-modals allow-downloads"');
    expect(mobileMarkup).toContain('referrerPolicy="no-referrer"');
    expect(mobileMarkup).toContain('srcDoc=');
    expect(mobileMarkup).not.toContain('allow-same-origin');
    expect(mobileMarkup).not.toContain('allow-top-navigation');
    expect(mobileMarkup).not.toContain('1280px');

    const desktopMarkup = renderToStaticMarkup(
      React.createElement(SandboxFrame, {
        html: '<!doctype html><html><body>ok</body></html>',
        title: '桌面页',
        viewportMode: 'desktop',
      })
    );
    expect(desktopMarkup).toContain('width:1280px');

    const oversizedHtml = 'a'.repeat(40_000_010);
    const guardrailMarkup = renderToStaticMarkup(
      React.createElement(SandboxFrame, {
        html: oversizedHtml,
        title: '超大文件',
        viewportMode: 'mobile',
      })
    );
    expect(guardrailMarkup).not.toContain('<iframe');
    expect(guardrailMarkup).toContain('继续渲染此页面');
    expect(guardrailMarkup).toContain('MB');
  });

  it('handles hv:link-click & hv:copy-text safely and revokes Blob URLs for >1.5M-char docs', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const createObjectURL = vi.fn().mockReturnValue('blob:https://localhost/mock-id');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onOpenExternalUrl = vi.fn();

    try {
      // >1.5M chars triggers Blob URL path
      const largeHtml = 'x'.repeat(1_500_032);
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: largeHtml,
            title: '大图文档',
            viewportMode: 'mobile',
            onOpenExternalUrl,
          })
        );
      });

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(iframe?.getAttribute('src')).toBe('blob:https://localhost/mock-id');
      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-modals allow-downloads');

      // Ignore spoofed message source for both link-click and copy-text
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:link-click', href: 'https://evil.example.com' },
            source: window,
          })
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:copy-text', text: 'spoofed' },
            source: window,
          })
        );
      });
      expect(container.textContent).not.toContain('evil.example.com');
      expect(writeText).not.toHaveBeenCalled();

      // Valid copy-text from iframe.contentWindow copies via navigator.clipboard
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:copy-text', text: 'copied-from-sandbox' },
            source: iframe!.contentWindow,
          })
        );
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith('copied-from-sandbox');
      expect(container.textContent).toContain('已复制到剪贴板');

      // Ignore javascript: protocol even from iframe.contentWindow
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:link-click', href: 'javascript:alert(1)' },
            source: iframe!.contentWindow,
          })
        );
      });
      expect(container.textContent).not.toContain('打开外部链接');

      // Valid https link from iframe.contentWindow prompts confirmation
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:link-click', href: 'https://example.com/docs' },
            source: iframe!.contentWindow,
          })
        );
      });
      expect(container.textContent).toContain('打开外部链接');
      expect(container.textContent).toContain('https://example.com/docs');

      const openBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '打开');
      expect(openBtn).toBeDefined();
      act(() => {
        openBtn!.click();
      });
      expect(onOpenExternalUrl).toHaveBeenCalledWith('https://example.com/docs');
      expect(container.textContent).not.toContain('打开外部链接');

      // Unmount revokes Blob URL to prevent leaks
      act(() => {
        root.unmount();
      });
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://localhost/mock-id');
    } finally {
      container.remove();
    }
  });

  it('allows bypassing the >40MB soft guardrail by clicking 继续渲染此页面 while keeping sandbox intact', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const createObjectURL = vi.fn().mockReturnValue('blob:https://localhost/mock-40mb');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      const oversizedHtml = 'a'.repeat(40_000_010);
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: oversizedHtml,
            title: '超大文件',
            viewportMode: 'mobile',
          })
        );
      });

      expect(container.querySelector('iframe')).toBeNull();
      const continueBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent === '继续渲染此页面'
      );
      expect(continueBtn).toBeDefined();

      act(() => {
        continueBtn!.click();
      });

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-modals allow-downloads');
      expect(iframe?.getAttribute('src')).toBe('blob:https://localhost/mock-40mb');

      act(() => {
        root.unmount();
      });
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://localhost/mock-40mb');
    } finally {
      container.remove();
    }
  }, 20_000);

  it('exposes reader toolbar (find, zoom, night filter) and surfaces hv:csp-blocked notices', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            html: '<!doctype html><html><body><p>alpha beta alpha</p></body></html>',
            title: '阅读工具测试',
            viewportMode: 'mobile',
          })
        );
      });

      const iframe = container.querySelector('iframe')!;
      const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');

      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });

      // Open reader toolbar via Ctrl+F shortcut
      act(() => {
        const keyEvt = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true });
        window.dispatchEvent(keyEvt);
      });
      const input = container.querySelector('input[placeholder="页内查找…"]') as HTMLInputElement;
      expect(input).not.toBeNull();
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input, 'alpha');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:find', query: 'alpha', step: 0 }, '*');

      // Receive find-result from iframe.contentWindow
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:find-result', index: 2, total: 5 },
            source: iframe.contentWindow,
          })
        );
      });
      expect(container.textContent).toContain('2/5');

      // Zoom in -> 125%
      act(() => {
        (container.querySelector('button[aria-label="放大页面"]') as HTMLButtonElement).click();
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-zoom', zoom: 1.25 }, '*');
      expect(container.textContent).toContain('125%');

      // Toggle night reading filter
      act(() => {
        (container.querySelector('button[aria-label="暗夜阅读滤镜"]') as HTMLButtonElement).click();
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-night-filter', enabled: true }, '*');

      // CSP blocked notice ignores spoofed source, displays for iframe source, and dismisses cleanly
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:csp-blocked', count: 99 },
            source: window,
          })
        );
      });
      expect(container.textContent).not.toContain('99');

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:csp-blocked', count: 3 },
            source: iframe.contentWindow,
          })
        );
      });
      expect(container.textContent).toContain('已拦截 3 项离线外链资源');

      act(() => {
        (container.querySelector('button[aria-label="关闭提示"]') as HTMLButtonElement).click();
      });
      expect(container.textContent).not.toContain('已拦截 3 项离线外链资源');

      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });
});
