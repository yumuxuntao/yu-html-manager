import { INBOX_CATEGORY_ID } from '../binding/aiRegistry';
import { base64ToBytes, bytesToBase64, getDocumentFormat } from '../doc';
import { normalizeHtmlForSandbox, sanitizeCoverImageUrl } from '../html';
import type {
  AiConversationBinding,
  AppSettings,
  Category,
  DocSortMode,
  HtmlContentRecord,
  HtmlDocument,
} from '../types';

const DB_NAME = 'html_vault_db';
const DB_VERSION = 2;

const STORE_META = 'meta';
const STORE_CATEGORIES = 'categories';
const STORE_BINDINGS = 'bindings';
const STORE_DOCUMENTS = 'documents';
const STORE_CONTENTS = 'contents';
const STORE_SEARCH = 'search_index';

interface SearchIndexEntry {
  docId: string;
  searchText: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  scheme: 'zen',
  colorMode: 'light',
  securityMode: 'compatible',
  defaultViewport: 'mobile',
  fallbackAliasEnabled: true,
  homePrimaryView: 'docs',
  hideReaderFloatingTool: false,
  docSortMode: 'time',
  docRenderMode: 'native',
};

export function compareDocuments(
  a: HtmlDocument,
  b: HtmlDocument,
  mode: DocSortMode = 'time'
): number {
  if (mode === 'manual') {
    const aHasOrder = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder);
    const bHasOrder = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder);
    if (aHasOrder && bHasOrder) {
      return a.sortOrder! - b.sortOrder! || b.updatedAt - a.updatedAt;
    }
    if (aHasOrder) return -1;
    if (bHasOrder) return 1;
  }
  return b.updatedAt - a.updatedAt;
}

interface MetaEntry<T = unknown> {
  key: string;
  value: T;
}

export interface LoadedVaultSnapshot {
  docs: HtmlDocument[];
  categories: Category[];
  bindings: AiConversationBinding[];
  settings: AppSettings;
  contentMap: Map<string, string>;
}

interface BackupPayload {
  format?: string;
  schemaVersion?: number;
  exportedAt?: number;
  settings?: Partial<AppSettings>;
  categories?: Category[];
  bindings?: AiConversationBinding[];
  documents?: HtmlDocument[];
  contents?: HtmlContentRecord[];
}

const LEGACY_SEED_DOC_IDS = new Set([
  'seed-deepseek-kpi',
  'seed-chatgpt-calc',
  'seed-claude-typography',
]);

const LEGACY_SEED_CATEGORY_IDS = new Set([
  'cat-ai-tools',
  'cat-data-viz',
  'cat-reading',
]);

function createInitialCategories(): Category[] {
  return [
    {
      id: INBOX_CATEGORY_ID,
      name: '未分类',
      icon: 'inbox',
      color: '#64748B',
      sortOrder: 0,
      isSystem: true,
      createdAt: Date.now(),
    },
  ];
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function binaryFieldToUint8Array(rawBinary: unknown, rawBase64?: string): Uint8Array | null {
  if (rawBinary instanceof ArrayBuffer) {
    return new Uint8Array(rawBinary);
  }
  if (ArrayBuffer.isView(rawBinary)) {
    return new Uint8Array(rawBinary.buffer, rawBinary.byteOffset, rawBinary.byteLength);
  }
  if (typeof rawBase64 === 'string' && rawBase64.length > 0) {
    try {
      return base64ToBytes(rawBase64);
    } catch {
      return null;
    }
  }
  return null;
}

function ensureInboxCategory(categories: Category[]): Category[] {
  if (categories.some((c) => c.id === INBOX_CATEGORY_ID)) return categories;
  return [
    {
      id: INBOX_CATEGORY_ID,
      name: '未分类',
      icon: 'inbox',
      color: '#64748B',
      sortOrder: 0,
      isSystem: true,
      createdAt: Date.now(),
    },
    ...categories,
  ];
}

class MemoryVaultFallback {
  meta = new Map<string, unknown>();
  categories = new Map<string, Category>();
  bindings = new Map<string, AiConversationBinding>();
  documents = new Map<string, HtmlDocument>();
  contents = new Map<string, HtmlContentRecord>();
  searchIndex = new Map<string, string>();
}

class VaultDatabase {
  private db: IDBDatabase | null = null;
  private mem: MemoryVaultFallback | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db || this.mem) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        if (typeof indexedDB === 'undefined') {
          this.mem = new MemoryVaultFallback();
          await this.seedIfNeeded();
          return;
        }
        this.db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = (event) => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_META)) {
              db.createObjectStore(STORE_META, { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains(STORE_CATEGORIES)) {
              db.createObjectStore(STORE_CATEGORIES, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_BINDINGS)) {
              db.createObjectStore(STORE_BINDINGS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
              db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(STORE_CONTENTS)) {
              db.createObjectStore(STORE_CONTENTS, { keyPath: 'docId' });
            }
            if (!db.objectStoreNames.contains(STORE_SEARCH)) {
              db.createObjectStore(STORE_SEARCH, { keyPath: 'docId' });
            }

            // v1 -> v2 migration: populate lightweight search_index from existing contents without losing data.
            const upgradeTx = req.transaction;
            if (
              event.oldVersion > 0 &&
              event.oldVersion < 2 &&
              upgradeTx &&
              db.objectStoreNames.contains(STORE_CONTENTS)
            ) {
              const contentStore = upgradeTx.objectStore(STORE_CONTENTS);
              const searchStore = upgradeTx.objectStore(STORE_SEARCH);
              const cursorReq = contentStore.openCursor();
              cursorReq.onsuccess = () => {
                const cursor = cursorReq.result;
                if (!cursor) return;
                const val = cursor.value as HtmlContentRecord;
                if (val && typeof val.docId === 'string') {
                  searchStore.put({
                    docId: val.docId,
                    searchText: typeof val.searchText === 'string' ? val.searchText : '',
                  } satisfies SearchIndexEntry);
                }
                cursor.continue();
              };
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
        });
      } catch {
        this.db = null;
        this.mem = new MemoryVaultFallback();
      }
      await this.seedIfNeeded();
    })();

    return this.initPromise;
  }

  private async getMeta<T>(key: string): Promise<T | undefined> {
    if (this.mem) return this.mem.meta.get(key) as T | undefined;
    const tx = this.db!.transaction(STORE_META, 'readonly');
    const entry = await idbRequest<MetaEntry<T> | undefined>(tx.objectStore(STORE_META).get(key));
    return entry?.value;
  }

  private async putMeta<T>(key: string, value: T): Promise<void> {
    if (this.mem) {
      this.mem.meta.set(key, value);
      return;
    }
    const tx = this.db!.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value } satisfies MetaEntry<T>);
    await idbTxDone(tx);
  }

  private async seedIfNeeded(): Promise<void> {
    const seeded = await this.getMeta<boolean>('seeded');
    if (!seeded) {
      const existingCats = this.mem
        ? this.mem.categories.size
        : await idbRequest(this.db!.transaction(STORE_CATEGORIES, 'readonly').objectStore(STORE_CATEGORIES).count());

      if (existingCats === 0) {
        const initialCats = createInitialCategories();
        if (this.mem) {
          initialCats.forEach((c) => this.mem!.categories.set(c.id, c));
          this.mem.meta.set('settings', DEFAULT_SETTINGS);
          this.mem.meta.set('seeded', true);
          this.mem.meta.set('legacySeedsCleanedV1', true);
          return;
        }
        const tx = this.db!.transaction([STORE_CATEGORIES, STORE_META], 'readwrite');
        const catStore = tx.objectStore(STORE_CATEGORIES);
        const metaStore = tx.objectStore(STORE_META);
        initialCats.forEach((c) => catStore.put(c));
        metaStore.put({ key: 'settings', value: DEFAULT_SETTINGS });
        metaStore.put({ key: 'seeded', value: true });
        metaStore.put({ key: 'legacySeedsCleanedV1', value: true });
        await idbTxDone(tx);
        return;
      }

      await this.putMeta('seeded', true);
    }

    await this.cleanupLegacySeedsIfNeeded();
  }

  /**
   * One-time safe migration for installs upgrading from v1.0.0 / v1.0.1:
   * removes the 3 old demo HTML docs and any unused old preset categories
   * while preserving every user-saved document, category, and AI binding.
   */
  private async cleanupLegacySeedsIfNeeded(): Promise<void> {
    const cleaned = await this.getMeta<boolean>('legacySeedsCleanedV1');
    if (cleaned) return;

    if (this.mem) {
      for (const docId of LEGACY_SEED_DOC_IDS) {
        this.mem.documents.delete(docId);
        this.mem.contents.delete(docId);
        this.mem.searchIndex.delete(docId);
      }
      const remainingDocs = Array.from(this.mem.documents.values());
      const remainingBindings = Array.from(this.mem.bindings.values());
      for (const catId of LEGACY_SEED_CATEGORY_IDS) {
        const usedByDoc = remainingDocs.some((d) => d.categoryId === catId);
        const usedByBinding = remainingBindings.some((b) => b.categoryId === catId);
        if (!usedByDoc && !usedByBinding) {
          this.mem.categories.delete(catId);
        }
      }
      this.mem.meta.set('legacySeedsCleanedV1', true);
      return;
    }

    const readTx = this.db!.transaction([STORE_DOCUMENTS, STORE_BINDINGS], 'readonly');
    const [allDocs, allBindings] = await Promise.all([
      idbRequest<HtmlDocument[]>(readTx.objectStore(STORE_DOCUMENTS).getAll()),
      idbRequest<AiConversationBinding[]>(readTx.objectStore(STORE_BINDINGS).getAll()),
    ]);
    const userDocs = allDocs.filter((d) => !LEGACY_SEED_DOC_IDS.has(d.id));

    const writeTx = this.db!.transaction(
      [STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH, STORE_CATEGORIES, STORE_META],
      'readwrite'
    );
    const docStore = writeTx.objectStore(STORE_DOCUMENTS);
    const contentStore = writeTx.objectStore(STORE_CONTENTS);
    const searchStore = writeTx.objectStore(STORE_SEARCH);
    const catStore = writeTx.objectStore(STORE_CATEGORIES);
    const metaStore = writeTx.objectStore(STORE_META);

    for (const docId of LEGACY_SEED_DOC_IDS) {
      docStore.delete(docId);
      contentStore.delete(docId);
      searchStore.delete(docId);
    }
    for (const catId of LEGACY_SEED_CATEGORY_IDS) {
      const usedByDoc = userDocs.some((d) => d.categoryId === catId);
      const usedByBinding = allBindings.some((b) => b.categoryId === catId);
      if (!usedByDoc && !usedByBinding) {
        catStore.delete(catId);
      }
    }
    metaStore.put({ key: 'legacySeedsCleanedV1', value: true });
    await idbTxDone(writeTx);
  }

  async loadAll(): Promise<LoadedVaultSnapshot> {
    await this.init();
    let docs: HtmlDocument[];
    let categories: Category[];
    let bindings: AiConversationBinding[];
    let rawSettings: Partial<AppSettings> | undefined;
    const contentMap = new Map<string, string>();

    if (this.mem) {
      docs = Array.from(this.mem.documents.values());
      categories = Array.from(this.mem.categories.values());
      bindings = Array.from(this.mem.bindings.values());
      rawSettings = this.mem.meta.get('settings') as Partial<AppSettings> | undefined;
      this.mem.searchIndex.forEach((text, docId) => contentMap.set(docId, text));
    } else {
      // Cold start reads only lightweight search_index, never STORE_CONTENTS.getAll().
      const tx = this.db!.transaction(
        [STORE_DOCUMENTS, STORE_CATEGORIES, STORE_BINDINGS, STORE_SEARCH, STORE_META],
        'readonly'
      );
      const [d, c, b, searchEntries, s] = await Promise.all([
        idbRequest<HtmlDocument[]>(tx.objectStore(STORE_DOCUMENTS).getAll()),
        idbRequest<Category[]>(tx.objectStore(STORE_CATEGORIES).getAll()),
        idbRequest<AiConversationBinding[]>(tx.objectStore(STORE_BINDINGS).getAll()),
        idbRequest<SearchIndexEntry[]>(tx.objectStore(STORE_SEARCH).getAll()),
        idbRequest<MetaEntry<Partial<AppSettings>> | undefined>(tx.objectStore(STORE_META).get('settings')),
      ]);
      docs = d;
      categories = c;
      bindings = b;
      rawSettings = s?.value;
      for (let i = 0; i < searchEntries.length; i++) {
        contentMap.set(searchEntries[i].docId, searchEntries[i].searchText);
      }
    }

    const settings: AppSettings = { ...DEFAULT_SETTINGS, ...(rawSettings ?? {}) };
    const ensuredCategories = ensureInboxCategory(categories).sort((a, b) => a.sortOrder - b.sortOrder);
    const sortMode: DocSortMode = settings.docSortMode === 'manual' ? 'manual' : 'time';
    docs.sort((a, b) => compareDocuments(a, b, sortMode));
    bindings.sort((a, b) => b.updatedAt - a.updatedAt);

    return {
      docs,
      categories: ensuredCategories,
      bindings,
      settings,
      contentMap,
    };
  }

  async saveDocument(doc: HtmlDocument, content: HtmlContentRecord): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.set(doc.id, doc);
      this.mem.contents.set(content.docId, content);
      this.mem.searchIndex.set(content.docId, content.searchText);
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).put(doc);
    tx.objectStore(STORE_CONTENTS).put(content);
    tx.objectStore(STORE_SEARCH).put({
      docId: content.docId,
      searchText: content.searchText,
    } satisfies SearchIndexEntry);
    await idbTxDone(tx);
  }

  async updateDocumentMeta(doc: HtmlDocument): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.set(doc.id, doc);
      return;
    }
    const tx = this.db!.transaction(STORE_DOCUMENTS, 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).put(doc);
    await idbTxDone(tx);
  }

  async getDocumentRecord(docId: string): Promise<HtmlContentRecord | null> {
    await this.init();
    if (this.mem) {
      return this.mem.contents.get(docId) ?? null;
    }
    const tx = this.db!.transaction(STORE_CONTENTS, 'readonly');
    const record = await idbRequest<HtmlContentRecord | undefined>(
      tx.objectStore(STORE_CONTENTS).get(docId)
    );
    return record ?? null;
  }

  async getDocumentRawHtml(docId: string): Promise<string | null> {
    const record = await this.getDocumentRecord(docId);
    return record?.rawHtml ?? null;
  }

  async getDocumentBinary(docId: string): Promise<Uint8Array | null> {
    const record = await this.getDocumentRecord(docId);
    if (!record) return null;
    return binaryFieldToUint8Array(record.rawBinary, record.rawBase64);
  }

  async updateDocumentRenderedHtml(docId: string, renderedHtml: string): Promise<void> {
    await this.init();
    if (this.mem) {
      const existing = this.mem.contents.get(docId);
      if (existing) {
        this.mem.contents.set(docId, { ...existing, renderedHtml });
      } else {
        const searchText = this.mem.searchIndex.get(docId) ?? '';
        this.mem.contents.set(docId, { docId, renderedHtml, searchText });
      }
      return;
    }
    const tx = this.db!.transaction([STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    const contentStore = tx.objectStore(STORE_CONTENTS);
    const searchStore = tx.objectStore(STORE_SEARCH);
    const getReq = contentStore.get(docId);
    getReq.onsuccess = () => {
      const existing = getReq.result as HtmlContentRecord | undefined;
      if (existing) {
        contentStore.put({ ...existing, renderedHtml });
      } else {
        const searchReq = searchStore.get(docId);
        searchReq.onsuccess = () => {
          const searchEntry = searchReq.result as SearchIndexEntry | undefined;
          contentStore.put({
            docId,
            renderedHtml,
            searchText: searchEntry?.searchText ?? '',
          } satisfies HtmlContentRecord);
        };
      }
    };
    await idbTxDone(tx);
  }

  async deleteDocument(docId: string): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.documents.delete(docId);
      this.mem.contents.delete(docId);
      this.mem.searchIndex.delete(docId);
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    tx.objectStore(STORE_DOCUMENTS).delete(docId);
    tx.objectStore(STORE_CONTENTS).delete(docId);
    tx.objectStore(STORE_SEARCH).delete(docId);
    await idbTxDone(tx);
  }

  async batchUpdateDocumentCategory(
    docIds: string[],
    categoryId: string,
    updatedAt: number
  ): Promise<void> {
    if (docIds.length === 0) return;
    await this.init();
    const uniqueIds = Array.from(new Set(docIds));
    if (this.mem) {
      for (const docId of uniqueIds) {
        const doc = this.mem.documents.get(docId);
        if (doc) this.mem.documents.set(docId, { ...doc, categoryId, updatedAt });
      }
      return;
    }
    const tx = this.db!.transaction(STORE_DOCUMENTS, 'readwrite');
    const store = tx.objectStore(STORE_DOCUMENTS);
    for (const docId of uniqueIds) {
      const req = store.get(docId);
      req.onsuccess = () => {
        const doc = req.result as HtmlDocument | undefined;
        if (doc) store.put({ ...doc, categoryId, updatedAt });
      };
    }
    await idbTxDone(tx);
  }

  async batchUpdateDocumentSortOrders(
    updates: Array<{ id: string; sortOrder: number }>
  ): Promise<void> {
    if (updates.length === 0) return;
    await this.init();
    const orderById = new Map<string, number>();
    for (const item of updates) {
      if (item && typeof item.id === 'string' && Number.isFinite(item.sortOrder)) {
        orderById.set(item.id, item.sortOrder);
      }
    }
    if (orderById.size === 0) return;

    if (this.mem) {
      for (const [docId, sortOrder] of orderById.entries()) {
        const doc = this.mem.documents.get(docId);
        if (doc) this.mem.documents.set(docId, { ...doc, sortOrder });
      }
      return;
    }
    const tx = this.db!.transaction(STORE_DOCUMENTS, 'readwrite');
    const store = tx.objectStore(STORE_DOCUMENTS);
    for (const [docId, sortOrder] of orderById.entries()) {
      const req = store.get(docId);
      req.onsuccess = () => {
        const doc = req.result as HtmlDocument | undefined;
        if (doc) store.put({ ...doc, sortOrder });
      };
    }
    await idbTxDone(tx);
  }

  async batchDeleteDocuments(docIds: string[]): Promise<void> {
    if (docIds.length === 0) return;
    await this.init();
    const uniqueIds = Array.from(new Set(docIds));
    if (this.mem) {
      for (const docId of uniqueIds) {
        this.mem.documents.delete(docId);
        this.mem.contents.delete(docId);
        this.mem.searchIndex.delete(docId);
      }
      return;
    }
    const tx = this.db!.transaction([STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH], 'readwrite');
    const docStore = tx.objectStore(STORE_DOCUMENTS);
    const contentStore = tx.objectStore(STORE_CONTENTS);
    const searchStore = tx.objectStore(STORE_SEARCH);
    for (const docId of uniqueIds) {
      docStore.delete(docId);
      contentStore.delete(docId);
      searchStore.delete(docId);
    }
    await idbTxDone(tx);
  }

  async saveCategory(cat: Category): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.categories.set(cat.id, cat);
      return;
    }
    const tx = this.db!.transaction(STORE_CATEGORIES, 'readwrite');
    tx.objectStore(STORE_CATEGORIES).put(cat);
    await idbTxDone(tx);
  }

  async deleteCategory(catId: string): Promise<void> {
    await this.init();
    if (catId === INBOX_CATEGORY_ID) return;
    if (this.mem) {
      this.mem.categories.delete(catId);
      return;
    }
    const tx = this.db!.transaction(STORE_CATEGORIES, 'readwrite');
    tx.objectStore(STORE_CATEGORIES).delete(catId);
    await idbTxDone(tx);
  }

  async saveBinding(b: AiConversationBinding): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.bindings.set(b.id, b);
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    tx.objectStore(STORE_BINDINGS).put(b);
    await idbTxDone(tx);
  }

  async saveBindingsBatch(list: AiConversationBinding[]): Promise<void> {
    await this.init();
    if (list.length === 0) return;
    if (this.mem) {
      list.forEach((b) => this.mem!.bindings.set(b.id, b));
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    const store = tx.objectStore(STORE_BINDINGS);
    list.forEach((b) => store.put(b));
    await idbTxDone(tx);
  }

  async deleteBinding(id: string): Promise<void> {
    await this.init();
    if (this.mem) {
      this.mem.bindings.delete(id);
      return;
    }
    const tx = this.db!.transaction(STORE_BINDINGS, 'readwrite');
    tx.objectStore(STORE_BINDINGS).delete(id);
    await idbTxDone(tx);
  }

  async saveSettings(s: AppSettings): Promise<void> {
    await this.init();
    await this.putMeta('settings', s);
  }

  async exportBackupJson(options?: {
    resolveRawHtml?: (doc: HtmlDocument) => Promise<string | null>;
    resolveRawBinary?: (doc: HtmlDocument) => Promise<Uint8Array | null>;
  }): Promise<string> {
    await this.init();
    const snapshot = await this.loadAll();
    let rawContents: HtmlContentRecord[];
    if (this.mem) {
      rawContents = Array.from(this.mem.contents.values());
    } else {
      const tx = this.db!.transaction(STORE_CONTENTS, 'readonly');
      rawContents = await idbRequest<HtmlContentRecord[]>(tx.objectStore(STORE_CONTENTS).getAll());
    }

    const resolveRawHtml = options?.resolveRawHtml;
    const resolveRawBinary = options?.resolveRawBinary;
    const existingById = new Map<string, HtmlContentRecord>(rawContents.map((c) => [c.docId, c]));
    const exportedContents: HtmlContentRecord[] = [];

    for (const doc of snapshot.docs) {
      const existing = existingById.get(doc.id);
      const searchText = existing?.searchText ?? snapshot.contentMap.get(doc.id) ?? '';
      const format = getDocumentFormat(doc);

      if (format === 'html') {
        let rawHtml = existing?.rawHtml;
        if (!rawHtml && resolveRawHtml) {
          const resolved = await resolveRawHtml(doc);
          if (resolved !== null) rawHtml = resolved;
        }
        exportedContents.push({
          docId: doc.id,
          ...(rawHtml !== undefined ? { rawHtml } : {}),
          searchText,
        });
      } else {
        let rawBase64 = existing?.rawBase64;
        if (!rawBase64) {
          let bytes = binaryFieldToUint8Array(existing?.rawBinary);
          if (!bytes && resolveRawBinary) {
            bytes = await resolveRawBinary(doc);
          }
          if (bytes && bytes.byteLength > 0) {
            rawBase64 = bytesToBase64(bytes);
          }
        }
        exportedContents.push({
          docId: doc.id,
          ...(rawBase64 !== undefined ? { rawBase64 } : {}),
          ...(existing?.renderedHtml !== undefined ? { renderedHtml: existing.renderedHtml } : {}),
          searchText,
        });
      }
    }

    const payload: BackupPayload = {
      format: 'html-vault-backup',
      schemaVersion: 2,
      exportedAt: Date.now(),
      settings: snapshot.settings,
      categories: snapshot.categories,
      bindings: snapshot.bindings,
      documents: snapshot.docs,
      contents: exportedContents,
    };
    return JSON.stringify(payload);
  }

  async importBackupJson(
    jsonText: string,
    mode: 'merge' | 'replace'
  ): Promise<{ docs: number; categories: number; bindings: number }> {
    await this.init();
    const parsed = JSON.parse(jsonText) as BackupPayload;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('备份文件不是有效的 JSON 对象');
    }
    if (parsed.format && parsed.format !== 'html-vault-backup') {
      throw new Error('无法识别的备份格式标识');
    }

    const categories = Array.isArray(parsed.categories) ? parsed.categories : [];
    const bindings = Array.isArray(parsed.bindings) ? parsed.bindings : [];
    const documents = Array.isArray(parsed.documents) ? parsed.documents : [];
    const contentsRaw = Array.isArray(parsed.contents) ? parsed.contents : [];

    const validCategories = categories
      .filter(
        (c): c is Category => Boolean(c && typeof c.id === 'string' && typeof c.name === 'string')
      )
      .map((c) => {
        const safeCover = sanitizeCoverImageUrl(c.coverImage);
        return safeCover ? { ...c, coverImage: safeCover } : { ...c, coverImage: undefined };
      });
    const validBindings = bindings.filter(
      (b): b is AiConversationBinding =>
        Boolean(b && typeof b.id === 'string' && typeof b.appId === 'string' && typeof b.categoryId === 'string')
    );
    const validDocs = documents.filter(
      (d): d is HtmlDocument =>
        Boolean(d && typeof d.id === 'string' && typeof d.title === 'string' && typeof d.categoryId === 'string')
    );

    const contentById = new Map<string, HtmlContentRecord>();
    for (const item of contentsRaw) {
      if (!item || typeof item.docId !== 'string') continue;
      const rawHtml = typeof item.rawHtml === 'string' ? item.rawHtml : undefined;
      const renderedHtml = typeof item.renderedHtml === 'string' ? item.renderedHtml : undefined;
      let rawBinary: ArrayBuffer | undefined;
      if (typeof item.rawBase64 === 'string' && item.rawBase64.length > 0) {
        try {
          rawBinary = toExactArrayBuffer(base64ToBytes(item.rawBase64));
        } catch {
          rawBinary = undefined;
        }
      } else if (item.rawBinary instanceof ArrayBuffer) {
        rawBinary = item.rawBinary;
      }

      let searchText = typeof item.searchText === 'string' ? item.searchText : '';
      if (!searchText && rawHtml) {
        searchText = normalizeHtmlForSandbox(rawHtml, { securityMode: 'compatible' }).searchText;
      } else if (!searchText && renderedHtml) {
        searchText = normalizeHtmlForSandbox(renderedHtml, { securityMode: 'compatible' }).searchText;
      }

      contentById.set(item.docId, {
        docId: item.docId,
        ...(rawHtml !== undefined ? { rawHtml } : {}),
        ...(rawBinary !== undefined ? { rawBinary } : {}),
        ...(renderedHtml !== undefined ? { renderedHtml } : {}),
        searchText,
      });
    }

    const catsToWrite = mode === 'replace' ? ensureInboxCategory(validCategories) : validCategories;
    const prevSettings = parsed.settings
      ? await this.getMeta<Partial<AppSettings>>('settings')
      : undefined;
    const nextSettings = parsed.settings
      ? { ...DEFAULT_SETTINGS, ...(prevSettings ?? {}), ...parsed.settings }
      : undefined;

    if (this.mem) {
      if (mode === 'replace') {
        this.mem.categories.clear();
        this.mem.bindings.clear();
        this.mem.documents.clear();
        this.mem.contents.clear();
        this.mem.searchIndex.clear();
      }
      catsToWrite.forEach((c) => this.mem!.categories.set(c.id, c));
      validBindings.forEach((b) => this.mem!.bindings.set(b.id, b));
      validDocs.forEach((d) => this.mem!.documents.set(d.id, d));
      contentById.forEach((ct) => {
        this.mem!.contents.set(ct.docId, ct);
        this.mem!.searchIndex.set(ct.docId, ct.searchText);
      });
      if (nextSettings) {
        this.mem.meta.set('settings', nextSettings);
      }
      this.mem.meta.set('seeded', true);
    } else {
      const tx = this.db!.transaction(
        [STORE_CATEGORIES, STORE_BINDINGS, STORE_DOCUMENTS, STORE_CONTENTS, STORE_SEARCH, STORE_META],
        'readwrite'
      );
      const catStore = tx.objectStore(STORE_CATEGORIES);
      const bindStore = tx.objectStore(STORE_BINDINGS);
      const docStore = tx.objectStore(STORE_DOCUMENTS);
      const contentStore = tx.objectStore(STORE_CONTENTS);
      const searchStore = tx.objectStore(STORE_SEARCH);
      const metaStore = tx.objectStore(STORE_META);

      if (mode === 'replace') {
        catStore.clear();
        bindStore.clear();
        docStore.clear();
        contentStore.clear();
        searchStore.clear();
      }
      catsToWrite.forEach((c) => catStore.put(c));
      validBindings.forEach((b) => bindStore.put(b));
      validDocs.forEach((d) => docStore.put(d));
      contentById.forEach((ct) => {
        contentStore.put(ct);
        searchStore.put({ docId: ct.docId, searchText: ct.searchText } satisfies SearchIndexEntry);
      });
      if (nextSettings) {
        metaStore.put({ key: 'settings', value: nextSettings });
      }
      metaStore.put({ key: 'seeded', value: true });
      await idbTxDone(tx);
    }

    return {
      docs: validDocs.length,
      categories: validCategories.length,
      bindings: validBindings.length,
    };
  }
}

export const vaultDb = new VaultDatabase();
