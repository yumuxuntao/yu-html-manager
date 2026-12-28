import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, vaultDb } from '@/core/storage';
import { SandboxFrame } from '@/shared/SandboxFrame';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('docRenderMode - defaults & vaultDb persistence', () => {
  it('defaults to native and round-trips mobile/native through vaultDb settings and backups', async () => {
    expect(DEFAULT_SETTINGS.docRenderMode).toBe('native');

    const initial = await vaultDb.loadAll();
    expect(initial.settings.docRenderMode).toBe('native');

    await vaultDb.saveSettings({ ...DEFAULT_SETTINGS, docRenderMode: 'mobile' });
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('mobile');

    const backupJson = await vaultDb.exportBackupJson();
    expect(JSON.parse(backupJson).settings.docRenderMode).toBe('mobile');

    await vaultDb.saveSettings({ ...DEFAULT_SETTINGS, docRenderMode: 'native' });
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('native');

    await vaultDb.importBackupJson(backupJson, 'replace');
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('mobile');

    // Legacy backup missing docRenderMode preserves existing preference during import
    const legacyBackup = JSON.stringify({
      format: 'html-vault-backup',
      schemaVersion: 2,
      settings: { scheme: 'zen' },
      categories: [],
      bindings: [],
      documents: [],
      contents: [],
    });
    await vaultDb.importBackupJson(legacyBackup, 'replace');
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('mobile');

    // Stored settings omitting docRenderMode fall back to native on loadAll
    const { docRenderMode: _omit, ...settingsWithoutMode } = DEFAULT_SETTINGS;
    void _omit;
    await vaultDb.saveSettings(settingsWithoutMode);
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('native');
    await vaultDb.importBackupJson(legacyBackup, 'replace');
    expect((await vaultDb.loadAll()).settings.docRenderMode).toBe('native');
  });
});

describe('SandboxFrame - zero-reload live docRenderMode switching', () => {
  it('posts hv:set-doc-mode on load and on live prop toggle without remounting iframe, resetting zoom to 100%', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onZoomedChange = vi.fn();
    const docHtml = '<!doctype html><html><body data-hv-doc-mode="native"><p>word doc</p></body></html>';

    try {
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-1',
            html: docHtml,
            title: 'Word 排版测试',
            viewportMode: 'mobile',
            docRenderMode: 'native',
            onZoomedChange,
          })
        );
      });

      const iframe = container.querySelector('iframe')!;
      expect(iframe).not.toBeNull();
      expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-modals allow-downloads');
      const postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');

      // Does not post before load
      expect(postSpy).not.toHaveBeenCalledWith({ type: 'hv:set-doc-mode', mode: 'native' }, '*');

      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-doc-mode', mode: 'native' }, '*');

      // Simulate iframe zoom to 175%
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:zoom-changed', zoom: 1.75 },
            source: iframe.contentWindow,
          })
        );
      });
      expect(container.firstElementChild?.getAttribute('data-hv-zoomed')).toBe('true');
      expect(onZoomedChange).toHaveBeenLastCalledWith(true);

      // Toggle docRenderMode -> mobile without changing html
      postSpy.mockClear();
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-1',
            html: docHtml,
            title: 'Word 排版测试',
            viewportMode: 'mobile',
            docRenderMode: 'mobile',
            onZoomedChange,
          })
        );
      });

      // Same iframe instance (zero remount / zero reload)
      expect(container.querySelector('iframe')).toBe(iframe);
      expect(iframe.getAttribute('srcdoc')).toBe(docHtml);
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-doc-mode', mode: 'mobile' }, '*');

      // Zoom reset to 100% and synced with parent edge-swipe state
      expect(container.firstElementChild?.getAttribute('data-hv-zoomed')).toBe('false');
      expect(onZoomedChange).toHaveBeenLastCalledWith(false);

      // Open toolbar to confirm zoom readout shows 100%
      act(() => {
        (container.querySelector('button[aria-label="阅读辅助工具"]') as HTMLButtonElement).click();
      });
      expect(container.textContent).toContain('100%');

      // Toggle back to native while still loaded with an active find query:
      // SandboxFrame must re-post hv:find immediately after hv:set-doc-mode
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }));
      });
      const findInput = container.querySelector('input[placeholder="页内查找…"]') as HTMLInputElement;
      expect(findInput).not.toBeNull();
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(findInput, 'word');
        findInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'hv:find-result', index: 1, total: 3 },
            source: iframe.contentWindow,
          })
        );
      });
      expect(container.textContent).toContain('1/3');

      postSpy.mockClear();
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-1',
            html: docHtml,
            title: 'Word 排版测试',
            viewportMode: 'mobile',
            docRenderMode: 'native',
            onZoomedChange,
          })
        );
      });
      expect(container.querySelector('iframe')).toBe(iframe);
      expect(postSpy.mock.calls.map(([msg]) => msg)).toEqual([
        { type: 'hv:set-doc-mode', mode: 'native' },
        { type: 'hv:find', query: 'word', step: 0 },
      ]);

      // Clearing query and toggling mode resets findStatus cleanly without re-posting empty hv:find
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(findInput, '   ');
        findInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      postSpy.mockClear();
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-1',
            html: docHtml,
            title: 'Word 排版测试',
            viewportMode: 'mobile',
            docRenderMode: 'mobile',
            onZoomedChange,
          })
        );
      });
      expect(postSpy.mock.calls.map(([msg]) => msg)).toEqual([
        { type: 'hv:set-doc-mode', mode: 'mobile' },
      ]);
      expect(container.textContent).toContain('0/0');

      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });

  it('posts the latest docRenderMode changed before load and skips posting when omitted', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const docHtml = '<!doctype html><html><body><p>html doc</p></body></html>';

    try {
      // Plain HTML (docRenderMode omitted) should never post hv:set-doc-mode
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'html-1',
            html: docHtml,
            title: '普通 HTML',
            viewportMode: 'mobile',
          })
        );
      });

      let iframe = container.querySelector('iframe')!;
      let postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');
      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });
      expect(postSpy.mock.calls.some(([msg]) => msg && msg.type === 'hv:set-doc-mode')).toBe(false);

      // Word doc switched before load posts latest mode once load fires
      const wordHtml = '<!doctype html><html><body data-hv-doc-mode="native"><p>word</p></body></html>';
      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-2',
            html: wordHtml,
            title: 'Word 延迟加载',
            viewportMode: 'mobile',
            docRenderMode: 'native',
          })
        );
      });

      iframe = container.querySelector('iframe')!;
      postSpy = vi.spyOn(iframe.contentWindow!, 'postMessage');

      act(() => {
        root.render(
          React.createElement(SandboxFrame, {
            docKey: 'word-2',
            html: wordHtml,
            title: 'Word 延迟加载',
            viewportMode: 'mobile',
            docRenderMode: 'mobile',
          })
        );
      });
      expect(postSpy).not.toHaveBeenCalledWith({ type: 'hv:set-doc-mode', mode: 'mobile' }, '*');

      act(() => {
        iframe.dispatchEvent(new Event('load'));
      });
      expect(postSpy).toHaveBeenCalledWith({ type: 'hv:set-doc-mode', mode: 'mobile' }, '*');

      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });
});
