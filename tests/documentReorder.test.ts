import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INBOX_CATEGORY_ID } from '@/core/binding';
import { DEFAULT_SETTINGS, vaultDb } from '@/core/storage';
import { compareDocuments } from '@/core/storage/vaultDb';
import type { AppController, Category, HtmlDocument } from '@/core/types';
import { useAppController } from '@/core/useAppController';

function makeDoc(
  overrides: Partial<HtmlDocument> & Pick<HtmlDocument, 'id' | 'title'>
): HtmlDocument {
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

async function flushAsync(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function resetVault(
  docs: HtmlDocument[] = [],
  categories: Category[] = [],
  settings = DEFAULT_SETTINGS
): Promise<void> {
  const payload = JSON.stringify({
    format: 'html-vault-backup',
    schemaVersion: 2,
    settings,
    categories,
    bindings: [],
    documents: docs,
    contents: docs.map((d) => ({
      docId: d.id,
      rawHtml: `<!doctype html><html><head><title>${d.title}</title></head><body>${d.title}</body></html>`,
      searchText: `${d.title.toLowerCase()} ${d.id.toLowerCase()}`,
    })),
  });
  await vaultDb.importBackupJson(payload, 'replace');
}

describe('compareDocuments & vaultDb sortOrder persistence', () => {
  it('sorts by updatedAt in time mode and by sortOrder (with legacy fallback) in manual mode', () => {
    const a = makeDoc({ id: 'a', title: 'A', updatedAt: 100, sortOrder: 2 });
    const b = makeDoc({ id: 'b', title: 'B', updatedAt: 300, sortOrder: 0 });
    const c = makeDoc({ id: 'c', title: 'C', updatedAt: 200, sortOrder: 1 });
    const legacyNew = makeDoc({ id: 'legacy-new', title: 'Legacy New', updatedAt: 500 });
    const legacyOld = makeDoc({ id: 'legacy-old', title: 'Legacy Old', updatedAt: 400 });

    const timeSorted = [a, b, c, legacyNew, legacyOld].sort((x, y) =>
      compareDocuments(x, y, 'time')
    );
    expect(timeSorted.map((d) => d.id)).toEqual([
      'legacy-new',
      'legacy-old',
      'b',
      'c',
      'a',
    ]);

    const manualSorted = [a, legacyOld, c, legacyNew, b].sort((x, y) =>
      compareDocuments(x, y, 'manual')
    );
    expect(manualSorted.map((d) => d.id)).toEqual([
      'b',
      'c',
      'a',
      'legacy-new',
      'legacy-old',
    ]);

    // Tie-breaker when two docs share the same sortOrder: newer updatedAt first
    const tieOld = makeDoc({ id: 'tie-old', title: 'Tie Old', updatedAt: 100, sortOrder: 5 });
    const tieNew = makeDoc({ id: 'tie-new', title: 'Tie New', updatedAt: 200, sortOrder: 5 });
    expect([tieOld, tieNew].sort((x, y) => compareDocuments(x, y, 'manual')).map((d) => d.id)).toEqual([
      'tie-new',
      'tie-old',
    ]);
  });

  it('batchUpdateDocumentSortOrders updates only sortOrder without touching updatedAt', async () => {
    const d1 = makeDoc({ id: 'd1', title: 'Doc 1', updatedAt: 1000 });
    const d2 = makeDoc({ id: 'd2', title: 'Doc 2', updatedAt: 2000 });
    await resetVault([d1, d2], [], { ...DEFAULT_SETTINGS, docSortMode: 'manual' });

    await vaultDb.batchUpdateDocumentSortOrders([
      { id: 'd1', sortOrder: 0 },
      { id: 'd2', sortOrder: 1 },
    ]);

    const snap = await vaultDb.loadAll();
    expect(snap.docs.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(snap.docs[0].sortOrder).toBe(0);
    expect(snap.docs[0].updatedAt).toBe(1000);
    expect(snap.docs[1].sortOrder).toBe(1);
    expect(snap.docs[1].updatedAt).toBe(2000);
  });
});

describe('useAppController - document reorder, sort mode & reader floating tool settings', () => {
  let container: HTMLDivElement;
  let root: Root;
  const controllerRef: { current: AppController | null } = { current: null };

  const Harness: React.FC<{ onController: (c: AppController) => void }> = ({ onController }) => {
    const controller = useAppController();
    useEffect(() => {
      onController(controller);
    }, [controller, onController]);
    return null;
  };

  async function mountController(): Promise<AppController> {
    controllerRef.current = null;
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          onController: (c: AppController) => {
            controllerRef.current = c;
          },
        })
      );
      await flushAsync();
    });
    const current = controllerRef.current as AppController | null;
    expect(current?.state.ready).toBe(true);
    return current!;
  }

  async function remountController(): Promise<AppController> {
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    return mountController();
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('persists full-list reorder across reload and auto-switches docSortMode to manual without mutating updatedAt', async () => {
    const docs = [
      makeDoc({ id: 'doc-a', title: 'Alpha', updatedAt: 3000 }),
      makeDoc({ id: 'doc-b', title: 'Beta', updatedAt: 2000 }),
      makeDoc({ id: 'doc-c', title: 'Gamma', updatedAt: 1000 }),
    ];
    await resetVault(docs, [], { ...DEFAULT_SETTINGS, docSortMode: 'time' });

    await mountController();
    expect(controllerRef.current!.state.settings.docSortMode).toBe('time');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'doc-a',
      'doc-b',
      'doc-c',
    ]);

    // Drag doc-c to top: [doc-c, doc-a, doc-b]
    await act(async () => {
      await controllerRef.current!.actions.reorderDocuments(['doc-c', 'doc-a', 'doc-b']);
      await flushAsync(4);
    });

    expect(controllerRef.current!.state.settings.docSortMode).toBe('manual');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'doc-c',
      'doc-a',
      'doc-b',
    ]);
    expect(controllerRef.current!.state.documents.find((d) => d.id === 'doc-c')?.updatedAt).toBe(1000);

    // Simulate app reload by remounting useAppController from vaultDb
    await remountController();
    expect(controllerRef.current!.state.settings.docSortMode).toBe('manual');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'doc-c',
      'doc-a',
      'doc-b',
    ]);
  });

  it('reorders a folder subset using slotPool without disrupting other folders order', async () => {
    const cats: Category[] = [
      { id: 'cat-1', name: '文件夹 A', icon: 'folder', color: '#4D6BFE', sortOrder: 1, createdAt: 1 },
      { id: 'cat-2', name: '文件夹 B', icon: 'folder', color: '#10B981', sortOrder: 2, createdAt: 2 },
    ];
    // Initial time order: A1(500), B1(400), A2(300), B2(200), A3(100)
    // Baseline slots:     A1:0,    B1:1,    A2:2,    B2:3,    A3:4
    const docs = [
      makeDoc({ id: 'a1', title: 'A1', categoryId: 'cat-1', updatedAt: 500 }),
      makeDoc({ id: 'b1', title: 'B1', categoryId: 'cat-2', updatedAt: 400 }),
      makeDoc({ id: 'a2', title: 'A2', categoryId: 'cat-1', updatedAt: 300 }),
      makeDoc({ id: 'b2', title: 'B2', categoryId: 'cat-2', updatedAt: 200 }),
      makeDoc({ id: 'a3', title: 'A3', categoryId: 'cat-1', updatedAt: 100 }),
    ];
    await resetVault(docs, cats, { ...DEFAULT_SETTINGS, docSortMode: 'time' });

    await mountController();

    // Reorder ONLY cat-1 subset: [a3, a1, a2]
    // cat-1 slotPool = [0, 2, 4] -> a3:0, a1:2, a2:4; cat-2 remains b1:1, b2:3
    await act(async () => {
      await controllerRef.current!.actions.reorderDocuments(['a3', 'a1', 'a2']);
      await flushAsync(4);
    });

    // Global "all documents" order keeps b1 and b2 anchored in slots 1 and 3
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'a3',
      'b1',
      'a1',
      'b2',
      'a2',
    ]);

    // Filter to cat-2: relative order completely undisturbed
    await act(async () => {
      controllerRef.current!.actions.setSelectedCategoryId('cat-2');
      await flushAsync(2);
    });
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual(['b1', 'b2']);

    // Filter to cat-1: matches reordered subset
    await act(async () => {
      controllerRef.current!.actions.setSelectedCategoryId('cat-1');
      await flushAsync(2);
    });
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual(['a3', 'a1', 'a2']);

    // Reload and verify persistence
    await remountController();
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'a3',
      'b1',
      'a1',
      'b2',
      'a2',
    ]);
  });

  it('places newly imported HTML and binary docs at the very top in manual mode and preserves sortOrder on rename/star', async () => {
    const docs = [
      makeDoc({ id: 'doc-1', title: 'One', updatedAt: 3000, sortOrder: 0 }),
      makeDoc({ id: 'doc-2', title: 'Two', updatedAt: 2000, sortOrder: 1 }),
      makeDoc({ id: 'doc-3', title: 'Three', updatedAt: 1000, sortOrder: 2 }),
    ];
    await resetVault(docs, [], { ...DEFAULT_SETTINGS, docSortMode: 'manual' });

    await mountController();
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'doc-1',
      'doc-2',
      'doc-3',
    ]);

    // Import new HTML document -> should get sortOrder = -1 and appear first
    let htmlDocId = '';
    await act(async () => {
      const res = await controllerRef.current!.actions.ingestIncoming({
        captureId: 'cap-new-html',
        receivedAt: Date.now(),
        action: 'PASTE',
        rawText: '<!doctype html><html><head><title>New HTML</title></head><body><p>Fresh</p></body></html>',
        displayName: 'fresh.html',
        explicitAppId: 'manual',
      });
      htmlDocId = res!.docId;
      await flushAsync(4);
    });

    const htmlDoc = controllerRef.current!.state.documents.find((d) => d.id === htmlDocId);
    expect(htmlDoc?.sortOrder).toBe(-1);
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      htmlDocId,
      'doc-1',
      'doc-2',
      'doc-3',
    ]);

    // Import new PDF document -> should get sortOrder = -2 and appear above New HTML
    const minimalPdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    let pdfDocId = '';
    await act(async () => {
      const res = await controllerRef.current!.actions.ingestIncoming({
        captureId: 'cap-new-pdf',
        receivedAt: Date.now(),
        action: 'FILE',
        rawBytes: minimalPdf,
        displayName: 'report.pdf',
        mimeType: 'application/pdf',
        detectedFormat: 'pdf',
        explicitAppId: 'manual',
      });
      pdfDocId = res!.docId;
      await flushAsync(4);
    });

    const pdfDoc = controllerRef.current!.state.documents.find((d) => d.id === pdfDocId);
    expect(pdfDoc?.sortOrder).toBe(-2);
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      pdfDocId,
      htmlDocId,
      'doc-1',
      'doc-2',
      'doc-3',
    ]);

    // renameDocument and toggleStar on bottom doc must NOT change its sortOrder or position in manual mode
    await act(async () => {
      await controllerRef.current!.actions.renameDocument('doc-3', 'Three Renamed');
      await controllerRef.current!.actions.toggleStar('doc-3');
      await flushAsync(4);
    });

    const updatedDoc3 = controllerRef.current!.state.documents.find((d) => d.id === 'doc-3');
    expect(updatedDoc3?.title).toBe('Three Renamed');
    expect(updatedDoc3?.starred).toBe(true);
    expect(updatedDoc3?.sortOrder).toBe(2);
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      pdfDocId,
      htmlDocId,
      'doc-1',
      'doc-2',
      'doc-3',
    ]);

    // Verify top placement survives reload
    await remountController();
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      pdfDocId,
      htmlDocId,
      'doc-1',
      'doc-2',
      'doc-3',
    ]);
  });

  it('toggles docSortMode between time and manual and persists hideReaderFloatingTool across reload', async () => {
    const docs = [
      makeDoc({ id: 'old-pinned', title: 'Pinned Old', updatedAt: 1000, sortOrder: 0 }),
      makeDoc({ id: 'mid', title: 'Middle', updatedAt: 2000, sortOrder: 1 }),
      makeDoc({ id: 'newest', title: 'Newest', updatedAt: 3000, sortOrder: 2 }),
    ];
    await resetVault(docs, [], {
      ...DEFAULT_SETTINGS,
      docSortMode: 'manual',
      hideReaderFloatingTool: false,
    });

    await mountController();
    expect(controllerRef.current!.state.settings.docSortMode).toBe('manual');
    expect(controllerRef.current!.state.settings.hideReaderFloatingTool).toBe(false);
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'old-pinned',
      'mid',
      'newest',
    ]);

    // Switch to time mode -> newest first
    await act(async () => {
      await controllerRef.current!.actions.setDocSortMode('time');
      await flushAsync(4);
    });
    expect(controllerRef.current!.state.settings.docSortMode).toBe('time');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'newest',
      'mid',
      'old-pinned',
    ]);

    // Enable hideReaderFloatingTool and switch back to manual
    await act(async () => {
      await controllerRef.current!.actions.setHideReaderFloatingTool(true);
      await controllerRef.current!.actions.setDocSortMode('manual');
      await flushAsync(4);
    });
    expect(controllerRef.current!.state.settings.hideReaderFloatingTool).toBe(true);
    expect(controllerRef.current!.state.settings.docSortMode).toBe('manual');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'old-pinned',
      'mid',
      'newest',
    ]);

    // Reload and verify both settings persisted
    await remountController();
    expect(controllerRef.current!.state.settings.hideReaderFloatingTool).toBe(true);
    expect(controllerRef.current!.state.settings.docSortMode).toBe('manual');
    expect(controllerRef.current!.state.filteredDocuments.map((d) => d.id)).toEqual([
      'old-pinned',
      'mid',
      'newest',
    ]);

    // Toggle hideReaderFloatingTool back to false and verify persistence
    await act(async () => {
      await controllerRef.current!.actions.setHideReaderFloatingTool(false);
      await flushAsync(4);
    });
    await remountController();
    expect(controllerRef.current!.state.settings.hideReaderFloatingTool).toBe(false);
  });
});
