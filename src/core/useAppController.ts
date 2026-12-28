import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { htmlIntentBridge, isNativeAndroid } from '../native/htmlIntentBridge';
import {
  INBOX_CATEGORY_ID,
  SIMULATOR_SCENARIOS,
  getAppDescriptor,
  matchAppByPackage,
  matchBinding,
  normalizeFilenamePattern,
  resolveFingerprint,
  suggestBindingDefaults,
  upsertActiveSessionBinding,
} from './binding';
import {
  applyDocRenderModeToHtml,
  buildBinaryCoverMeta,
  ensureFormatFileName,
  extractPdfMetadata,
  getDocumentFormat,
  getFormatMeta,
  isRenderedDocHtmlCurrent,
  parseDocxBytes,
  parseLegacyDocBytes,
  sniffDocument,
  stripDocumentExt,
} from './doc';
import {
  extractShareUrl,
  inferSourceAppIdFromUrl,
  normalizeHtmlForSandbox,
  prepareHtmlForViewing,
  sanitizeCoverImageUrl,
  sha256Hex,
  sniffAndDecodeHtml,
} from './html';
import { DEFAULT_SETTINGS, searchDocuments, vaultDb } from './storage';
import { compareDocuments } from './storage/vaultDb';
import type {
  AiConversationBinding,
  AppController,
  AppSettings,
  AutoSaveEvent,
  BindingMatchResult,
  Category,
  ClassifyAndBindInput,
  ColorMode,
  CreateBindingInput,
  DocRenderMode,
  DocSortMode,
  DocumentFormat,
  HomePrimaryView,
  HtmlContentRecord,
  HtmlDocument,
  IncomingHtmlPayload,
  NativeIncomingEnvelope,
  PendingClassifyPrompt,
  SecurityMode,
  ThemeScheme,
  ViewportMode,
} from './types';

interface NoticeState {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

interface UndoSnapshot {
  eventId: string;
  docId: string;
  prevCategoryId: string;
  bindingId?: string;
  prevHitCount: number;
  prevLastMatchedAt?: number;
}

interface PreviewCacheEntry {
  docId: string;
  format: DocumentFormat;
  rawHtml: string | null;
  normalizedHtml: string | null;
  rawBytes: Uint8Array | null;
  sizeBytes: number;
}

interface LaunchParamsLike {
  files?: Array<{ getFile: () => Promise<File> }>;
}

interface WindowWithLaunchQueue extends Window {
  launchQueue?: {
    setConsumer: (consumer: (params: LaunchParamsLike) => void | Promise<void>) => void;
  };
}

const SHARE_CACHE_NAME = 'hv-share-target-v1';
const PREVIEW_LRU_MAX_ENTRIES = 10;
const PREVIEW_LRU_MAX_BYTES = 24 * 1024 * 1024;
const LAST_OPENED_DEBOUNCE_MS = 30_000;

function resolveDocRenderMode(mode?: DocRenderMode): DocRenderMode {
  return mode === 'mobile' ? 'mobile' : 'native';
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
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

function isInboxPath(nativeAbsPath?: string): boolean {
  return Boolean(
    nativeAbsPath && (nativeAbsPath.includes('/inbox/') || nativeAbsPath.includes('\\inbox\\'))
  );
}

function computeTopSortOrder(docs: readonly HtmlDocument[]): number | undefined {
  let minOrder: number | undefined;
  for (const doc of docs) {
    if (typeof doc.sortOrder === 'number' && Number.isFinite(doc.sortOrder)) {
      minOrder = minOrder === undefined ? doc.sortOrder : Math.min(minOrder, doc.sortOrder);
    }
  }
  return minOrder === undefined ? undefined : minOrder - 1;
}

function findParentDocForVersion(
  docs: readonly HtmlDocument[],
  appId: string,
  fileName: string,
  conversationKey?: string
): HtmlDocument | undefined {
  const matches = docs.filter((d) => {
    if (conversationKey && d.conversationKey === conversationKey) return true;
    if (
      d.sourceAppId === appId &&
      fileName &&
      d.fileName.toLowerCase() === fileName.toLowerCase() &&
      normalizeFilenamePattern(fileName) !== undefined
    ) {
      return true;
    }
    return false;
  });
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => b.version - a.version || b.updatedAt - a.updatedAt);
  return matches[0];
}

function envelopeToPayload(env: NativeIncomingEnvelope): IncomingHtmlPayload {
  return {
    captureId: env.captureId,
    receivedAt: env.receivedAt,
    action: env.action,
    nativeAbsPath: env.nativeAbsPath,
    nativeRelPath: env.nativeRelPath,
    byteLength: env.byteLength,
    contentHashHint: env.sha256,
    detectedFormat: env.detectedFormat,
    // Neon P0 #1: Never let Kotlin's truncated 16KB extraHtmlText preview bypass reading the full native file.
    rawText: env.nativeAbsPath ? undefined : env.extraHtmlText || undefined,
    mimeType: env.mimeType,
    displayName: env.displayName,
    originalUri: env.originalUri,
    uriAuthority: env.uriAuthority,
    uriPath: env.uriPath,
    referrerPackage: env.referrerPackage,
    referrerConfidence: env.referrerConfidence,
    extraTitle: env.extraTitle,
    extraSubject: env.extraSubject,
    extraText: env.extraText,
    extraHtmlText: env.extraHtmlText,
    sharedUrl: env.sharedUrl,
  };
}

export function useAppController(): AppController {
  const nativeAndroid = useMemo(() => isNativeAndroid(), []);

  const [ready, setReady] = useState(false);
  const [documents, setDocuments] = useState<HtmlDocument[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [bindings, setBindings] = useState<AiConversationBinding[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeDocFormat, setActiveDocFormat] = useState<DocumentFormat | null>(null);
  const [activeDocHtml, setActiveDocHtml] = useState<string | null>(null);
  const [activeDocNormalizedHtml, setActiveDocNormalizedHtml] = useState<string | null>(null);
  const [activeDocBytes, setActiveDocBytes] = useState<Uint8Array | null>(null);
  const [activeDocLoading, setActiveDocLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [onlyStarred, setOnlyStarred] = useState(false);

  const [pendingClassify, setPendingClassify] = useState<PendingClassifyPrompt | null>(null);
  const [lastAutoSaveEvent, setLastAutoSaveEvent] = useState<AutoSaveEvent | null>(null);
  const [lastNotice, setLastNotice] = useState<NoticeState | null>(null);

  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [importingUrl, setImportingUrl] = useState<string | null>(null);

  const docsRef = useRef<HtmlDocument[]>([]);
  const categoriesRef = useRef<Category[]>([]);
  const bindingsRef = useRef<AiConversationBinding[]>([]);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const contentMapRef = useRef<Map<string, string>>(new Map());
  const previewCacheRef = useRef<Map<string, PreviewCacheEntry>>(new Map());
  const previewBytesRef = useRef(0);
  const lastOpenedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoRef = useRef<UndoSnapshot | null>(null);
  const openReqRef = useRef(0);
  const urlImportReqRef = useRef(0);
  const incomingQueueRef = useRef<Promise<void>>(Promise.resolve());
  const ingestLockRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightCaptureIdsRef = useRef<Set<string>>(new Set());
  const retryPendingCaptureIdsRef = useRef<Set<string>>(new Set());
  const completedCaptureIdsRef = useRef<Set<string>>(new Set());
  const captureRetryCountRef = useRef<Map<string, number>>(new Map());
  const drainInFlightRef = useRef(false);

  docsRef.current = documents;
  categoriesRef.current = categories;
  bindingsRef.current = bindings;
  settingsRef.current = settings;

  const getCachedPreview = useCallback((key: string): PreviewCacheEntry | undefined => {
    const cache = previewCacheRef.current;
    const hit = cache.get(key);
    if (!hit) return undefined;
    // Refresh insertion order to mark as most-recently-used.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }, []);

  const invalidatePreviewCacheForDoc = useCallback((docId: string) => {
    const cache = previewCacheRef.current;
    for (const [key, entry] of cache.entries()) {
      if (entry.docId === docId) {
        cache.delete(key);
        previewBytesRef.current -= entry.sizeBytes;
      }
    }
  }, []);

  const clearPreviewCache = useCallback(() => {
    previewCacheRef.current.clear();
    previewBytesRef.current = 0;
  }, []);

  const setCachedPreview = useCallback((key: string, entry: PreviewCacheEntry) => {
    if (entry.sizeBytes > PREVIEW_LRU_MAX_BYTES) return;
    const cache = previewCacheRef.current;
    const existing = cache.get(key);
    if (existing) {
      cache.delete(key);
      previewBytesRef.current -= existing.sizeBytes;
    }
    cache.set(key, entry);
    previewBytesRef.current += entry.sizeBytes;
    while (
      cache.size > PREVIEW_LRU_MAX_ENTRIES ||
      previewBytesRef.current > PREVIEW_LRU_MAX_BYTES
    ) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (oldest) previewBytesRef.current -= oldest.sizeBytes;
    }
  }, []);

  const scheduleLastOpenedUpdate = useCallback((docId: string, openedAt: number) => {
    if (lastOpenedTimerRef.current !== null) {
      clearTimeout(lastOpenedTimerRef.current);
    }
    lastOpenedTimerRef.current = setTimeout(() => {
      lastOpenedTimerRef.current = null;
      const latest = docsRef.current.find((d) => d.id === docId);
      if (!latest || openedAt <= latest.lastOpenedAt) return;
      const touched: HtmlDocument = { ...latest, lastOpenedAt: openedAt };
      void vaultDb.updateDocumentMeta(touched);
      setDocuments((prev) => prev.map((item) => (item.id === docId ? touched : item)));
    }, 150);
  }, []);

  useEffect(() => {
    return () => {
      if (lastOpenedTimerRef.current !== null) {
        clearTimeout(lastOpenedTimerRef.current);
        lastOpenedTimerRef.current = null;
      }
      clearPreviewCache();
    };
  }, [clearPreviewCache]);

  const showNotice = useCallback((text: string, tone: NoticeState['tone'] = 'info') => {
    setLastNotice({ id: makeId('ntc'), text, tone });
  }, []);

  // Sync canonical root attributes required by all 3 CSS themes
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.scheme = settings.scheme;
    document.documentElement.dataset.colorMode = settings.colorMode;
  }, [settings.scheme, settings.colorMode]);

  const loadRawHtmlForDoc = useCallback(
    async (doc: HtmlDocument): Promise<string | null> => {
      if (nativeAndroid && doc.nativeAbsPath) {
        try {
          return await htmlIntentBridge.readVaultFileText(doc.nativeAbsPath);
        } catch {
          // Fall through to IDB backup if native read fails
        }
      }
      return vaultDb.getDocumentRawHtml(doc.id);
    },
    [nativeAndroid]
  );

  const loadRawBinaryForDoc = useCallback(
    async (doc: HtmlDocument): Promise<Uint8Array | null> => {
      if (nativeAndroid && doc.nativeAbsPath) {
        try {
          return await htmlIntentBridge.readVaultFileBytes(doc.nativeAbsPath);
        } catch {
          // Fall through to IDB backup if native read fails (e.g. after JSON backup restore)
        }
      }
      return vaultDb.getDocumentBinary(doc.id);
    },
    [nativeAndroid]
  );

  const openDocument = useCallback(
    async (docId: string) => {
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return;

      const reqId = ++openReqRef.current;
      const format = getDocumentFormat(doc);
      const securityMode = settingsRef.current.securityMode;
      const cacheKey = format === 'pdf' ? `${doc.id}:pdf` : `${doc.id}:${securityMode}`;
      const cached = getCachedPreview(cacheKey);
      const now = Date.now();

      if (cached) {
        const initialNormalizedHtml =
          (format === 'doc' || format === 'docx') && cached.normalizedHtml
            ? applyDocRenderModeToHtml(
                cached.normalizedHtml,
                resolveDocRenderMode(settingsRef.current.docRenderMode)
              )
            : cached.normalizedHtml;
        setActiveDocId(docId);
        setActiveDocFormat(format);
        setActiveDocHtml(cached.rawHtml);
        setActiveDocNormalizedHtml(initialNormalizedHtml);
        setActiveDocBytes(cached.rawBytes);
        setActiveDocLoading(false);
        if (now - doc.lastOpenedAt > LAST_OPENED_DEBOUNCE_MS) {
          scheduleLastOpenedUpdate(docId, now);
        }
        return;
      }

      setActiveDocId(docId);
      setActiveDocFormat(format);
      setActiveDocLoading(true);
      setActiveDocHtml(null);
      setActiveDocNormalizedHtml(null);
      setActiveDocBytes(null);

      try {
        if (format === 'pdf') {
          const bytes = await loadRawBinaryForDoc(doc);
          if (openReqRef.current !== reqId) return;

          if (!bytes) {
            showNotice('无法读取该 PDF 文档，文件可能已丢失', 'error');
            setActiveDocLoading(false);
            return;
          }

          setCachedPreview(cacheKey, {
            docId: doc.id,
            format: 'pdf',
            rawHtml: null,
            normalizedHtml: null,
            rawBytes: bytes,
            sizeBytes: bytes.byteLength,
          });
          setActiveDocBytes(bytes);
        } else if (format === 'doc' || format === 'docx') {
          const record = await vaultDb.getDocumentRecord(doc.id);
          if (openReqRef.current !== reqId) return;

          let rawHtml = record?.renderedHtml ?? null;
          if (!rawHtml || !isRenderedDocHtmlCurrent(rawHtml)) {
            const bytes = await loadRawBinaryForDoc(doc);
            if (openReqRef.current !== reqId) return;
            if (bytes) {
              try {
                const parsed =
                  format === 'docx'
                    ? await parseDocxBytes(bytes, doc.title)
                    : await parseLegacyDocBytes(bytes, doc.title);
                if (openReqRef.current !== reqId) return;
                rawHtml = parsed.html;
                void vaultDb.updateDocumentRenderedHtml(doc.id, rawHtml).catch(() => {});
              } catch {
                if (!rawHtml) {
                  showNotice('打开文档失败，请稍后重试', 'error');
                  setActiveDocLoading(false);
                  return;
                }
              }
            } else if (!rawHtml) {
              showNotice('无法读取该 Word 文档，文件可能已丢失', 'error');
              setActiveDocLoading(false);
              return;
            }
          }

          const normalizedHtml = applyDocRenderModeToHtml(
            prepareHtmlForViewing(rawHtml, securityMode),
            resolveDocRenderMode(settingsRef.current.docRenderMode)
          );
          setCachedPreview(cacheKey, {
            docId: doc.id,
            format,
            rawHtml,
            normalizedHtml,
            rawBytes: null,
            sizeBytes: rawHtml.length + normalizedHtml.length,
          });

          setActiveDocHtml(rawHtml);
          setActiveDocNormalizedHtml(normalizedHtml);
        } else {
          const rawHtml = await loadRawHtmlForDoc(doc);
          if (openReqRef.current !== reqId) return;

          if (rawHtml === null) {
            showNotice('无法读取该文档正文，文件可能已丢失', 'error');
            setActiveDocLoading(false);
            return;
          }

          const normalizedHtml = prepareHtmlForViewing(rawHtml, securityMode);
          setCachedPreview(cacheKey, {
            docId: doc.id,
            format: 'html',
            rawHtml,
            normalizedHtml,
            rawBytes: null,
            sizeBytes: rawHtml.length + normalizedHtml.length,
          });

          setActiveDocHtml(rawHtml);
          setActiveDocNormalizedHtml(normalizedHtml);
        }

        if (now - doc.lastOpenedAt > LAST_OPENED_DEBOUNCE_MS) {
          scheduleLastOpenedUpdate(docId, now);
        }
      } catch {
        if (openReqRef.current === reqId) {
          showNotice('打开文档失败，请稍后重试', 'error');
        }
      } finally {
        if (openReqRef.current === reqId) {
          setActiveDocLoading(false);
        }
      }
    },
    [
      getCachedPreview,
      loadRawBinaryForDoc,
      loadRawHtmlForDoc,
      scheduleLastOpenedUpdate,
      setCachedPreview,
      showNotice,
    ]
  );

  const closeDocument = useCallback(() => {
    openReqRef.current += 1;
    setActiveDocId(null);
    setActiveDocFormat(null);
    setActiveDocHtml(null);
    setActiveDocNormalizedHtml(null);
    setActiveDocBytes(null);
    setActiveDocLoading(false);
    setPendingClassify(null);
  }, []);

  const ingestIncomingInternal = useCallback(
    async (
      payload: IncomingHtmlPayload
    ): Promise<{ docId: string; autoMatched: boolean; match: BindingMatchResult } | null> => {
      try {
        let rawBytes = payload.rawBytes;
        const rawText = payload.rawText;

        if (!rawBytes && !rawText && nativeAndroid && payload.nativeAbsPath) {
          rawBytes = await htmlIntentBridge.readIncomingBytes(payload.nativeAbsPath);
        }

        const sniffed = sniffDocument({
          rawBytes,
          rawText,
          fileName: payload.displayName,
          mimeType: payload.mimeType,
          detectedFormat: payload.detectedFormat,
        });

        if (sniffed.verdict === 'too-large') {
          showNotice(sniffed.reason || '文件超过体积上限，暂不支持直接预览', 'error');
          return null;
        }
        if (sniffed.verdict !== 'ok') {
          showNotice(
            sniffed.reason || '未检测到支持的文档格式（HTML / PDF / DOC / DOCX），已安全忽略',
            'warning'
          );
          return null;
        }

        const targetCategoryId =
          payload.targetCategoryId &&
          categoriesRef.current.some((c) => c.id === payload.targetCategoryId)
            ? payload.targetCategoryId
            : INBOX_CATEGORY_ID;

        if (sniffed.format === 'html') {
          const decoded = sniffed.htmlResult!;
          const canPromoteInbox =
            nativeAndroid &&
            isInboxPath(payload.nativeAbsPath) &&
            Boolean(rawBytes) &&
            decoded.isUnmodifiedUtf8 === true;

          const canReuseHashHint =
            Boolean(payload.contentHashHint) &&
            (decoded.isUnmodifiedUtf8 === true ||
              (!rawBytes &&
                !decoded.isMhtml &&
                decoded.encoding === 'utf-8' &&
                payload.rawText === decoded.html));

          const contentHash = canReuseHashHint
            ? payload.contentHashHint!
            : await sha256Hex(decoded.html);

          const norm = normalizeHtmlForSandbox(decoded.html, {
            securityMode: settingsRef.current.securityMode,
            titleFallback: stripDocumentExt(payload.displayName) || payload.extraTitle,
          });
          const fp = resolveFingerprint(payload, decoded.html, norm.title);
          const match = matchBinding(fp, bindingsRef.current, categoriesRef.current);

          // Exact hash dedup: never create junk duplicate, open existing document directly.
          const existingDup = docsRef.current.find((d) => d.contentHash === contentHash);
          if (existingDup) {
            const catName =
              categoriesRef.current.find((c) => c.id === existingDup.categoryId)?.name ?? '未分类';
            showNotice(`该 HTML 已保存于「${catName}」，已直接打开`, 'info');
            await openDocument(existingDup.id);
            return { docId: existingDup.id, autoMatched: match.matched, match };
          }

          const now = Date.now();
          const docId = makeId('doc');
          const resolvedTitle =
            norm.title ||
            fp.conversationTitle ||
            stripDocumentExt(payload.displayName) ||
            '未命名 HTML';
          const resolvedFileName = ensureFormatFileName(payload.displayName, resolvedTitle, 'html');
          const parentDoc = findParentDocForVersion(
            docsRef.current,
            fp.appId,
            resolvedFileName,
            fp.conversationKey
          );
          const version = parentDoc ? parentDoc.version + 1 : 1;
          const nextSortOrder = computeTopSortOrder(docsRef.current);

          const draftDoc: HtmlDocument = {
            id: docId,
            title: resolvedTitle,
            fileName: resolvedFileName,
            format: 'html',
            mimeType: payload.mimeType || getFormatMeta('html').mimeType,
            categoryId: targetCategoryId,
            sourceAppId: fp.appId,
            sourceAppName: fp.appName,
            sourceUrl: payload.sourceUrl || payload.sharedUrl,
            relayAppId: fp.relayAppId,
            conversationKey: fp.conversationKey,
            conversationTitle: fp.conversationTitle,
            sizeBytes: decoded.byteLength,
            contentHash,
            encoding: decoded.encoding,
            isMhtml: decoded.isMhtml,
            isFragment: decoded.isFragment || norm.isFragment,
            version,
            parentDocId: parentDoc?.id,
            starred: false,
            ...(nextSortOrder !== undefined ? { sortOrder: nextSortOrder } : {}),
            excerpt: norm.excerpt,
            cover: norm.cover,
            createdAt: now,
            updatedAt: now,
            lastOpenedAt: now,
          };

          const contentRecord: HtmlContentRecord = {
            docId,
            // Neon Simplification #2: on Android native vault is the single content source of truth.
            rawHtml: nativeAndroid ? undefined : decoded.html,
            searchText: norm.searchText,
          };

          // Save-first guarantee with concurrent native vault + IDB persistence.
          let savedNative: {
            nativeAbsPath: string;
            nativeRelPath: string;
            byteLength: number;
          } | null = null;
          if (nativeAndroid) {
            const nativeTask =
              canPromoteInbox && payload.nativeAbsPath
                ? htmlIntentBridge
                    .promoteInboxToVault(payload.nativeAbsPath, docId)
                    .catch(() => htmlIntentBridge.saveVaultFileText(docId, decoded.html))
                : htmlIntentBridge.saveVaultFileText(docId, decoded.html);
            try {
              const [nativeRes] = await Promise.all([
                nativeTask,
                vaultDb.saveDocument(draftDoc, contentRecord),
              ]);
              savedNative = nativeRes;
            } catch (err) {
              await vaultDb.deleteDocument(docId).catch(() => {});
              throw err;
            }
          } else {
            await vaultDb.saveDocument(draftDoc, contentRecord);
          }

          const newDoc: HtmlDocument = savedNative
            ? {
                ...draftDoc,
                nativeAbsPath: savedNative.nativeAbsPath,
                nativeRelPath: savedNative.nativeRelPath,
                sizeBytes: savedNative.byteLength || draftDoc.sizeBytes,
              }
            : draftDoc;

          if (savedNative) {
            await vaultDb.updateDocumentMeta(newDoc);
          }

          contentMapRef.current.set(docId, norm.searchText);
          docsRef.current = [newDoc, ...docsRef.current];
          setDocuments((prev) => [newDoc, ...prev]);

          // Seed LRU preview cache keyed by docId + securityMode so metadata edits don't evict it.
          setCachedPreview(`${docId}:${settingsRef.current.securityMode}`, {
            docId,
            format: 'html',
            rawHtml: decoded.html,
            normalizedHtml: norm.normalizedHtml,
            rawBytes: null,
            sizeBytes: decoded.html.length + norm.normalizedHtml.length,
          });

          // Render immediately with zero blocking classify/binding popup.
          openReqRef.current += 1;
          setActiveDocId(docId);
          setActiveDocFormat('html');
          setActiveDocHtml(decoded.html);
          setActiveDocNormalizedHtml(norm.normalizedHtml);
          setActiveDocBytes(null);
          setActiveDocLoading(false);
          setPendingClassify(null);
          setLastAutoSaveEvent(null);
          undoRef.current = null;

          const catName =
            categoriesRef.current.find((c) => c.id === targetCategoryId)?.name ?? '未分类';
          showNotice(
            targetCategoryId === INBOX_CATEGORY_ID ? '已保存并打开' : `已保存至「${catName}」`,
            'success'
          );

          return { docId, autoMatched: false, match };
        }

        // Binary document path: PDF / DOC / DOCX
        const format = sniffed.format;
        const docBytes = sniffed.rawBytes!;
        const formatMeta = getFormatMeta(format);
        const contentHash = payload.contentHashHint || (await sha256Hex(docBytes));

        // Exact hash dedup before heavy parsing
        const existingDup = docsRef.current.find((d) => d.contentHash === contentHash);
        if (existingDup) {
          if (nativeAndroid && isInboxPath(payload.nativeAbsPath) && payload.nativeAbsPath) {
            void htmlIntentBridge.deleteVaultFile(payload.nativeAbsPath).catch(() => {});
          }
          const catName =
            categoriesRef.current.find((c) => c.id === existingDup.categoryId)?.name ?? '未分类';
          showNotice(`该 ${formatMeta.label} 已保存于「${catName}」，已直接打开`, 'info');
          await openDocument(existingDup.id);
          const fpDup = resolveFingerprint(payload, '', existingDup.title);
          const matchDup = matchBinding(fpDup, bindingsRef.current, categoriesRef.current);
          return { docId: existingDup.id, autoMatched: matchDup.matched, match: matchDup };
        }

        const titleFallback = stripDocumentExt(payload.displayName) || payload.extraTitle;
        let parsedTitle: string | undefined;
        let excerpt = '';
        let searchText = '';
        let pageCount: number | undefined;
        let renderedHtml: string | undefined;
        let normalizedRenderedHtml: string | null = null;
        let docMetadataText: string | undefined;

        if (format === 'pdf') {
          const pdfMeta = await extractPdfMetadata(docBytes);
          pageCount = pdfMeta.pageCount || undefined;
          parsedTitle = pdfMeta.title;
          excerpt = pdfMeta.excerpt;
          searchText = pdfMeta.searchText;
          docMetadataText = pdfMeta.metadataText;
        } else if (format === 'docx') {
          const parsed = await parseDocxBytes(docBytes, titleFallback);
          parsedTitle = parsed.title;
          excerpt = parsed.excerpt;
          searchText = parsed.searchText;
          renderedHtml = parsed.html;
          docMetadataText = parsed.metadataText;
          normalizedRenderedHtml = applyDocRenderModeToHtml(
            prepareHtmlForViewing(renderedHtml, settingsRef.current.securityMode),
            resolveDocRenderMode(settingsRef.current.docRenderMode)
          );
        } else {
          const parsed = await parseLegacyDocBytes(docBytes, titleFallback);
          parsedTitle = parsed.title;
          excerpt = parsed.excerpt;
          searchText = parsed.searchText;
          renderedHtml = parsed.html;
          docMetadataText = parsed.metadataText;
          normalizedRenderedHtml = applyDocRenderModeToHtml(
            prepareHtmlForViewing(renderedHtml, settingsRef.current.securityMode),
            resolveDocRenderMode(settingsRef.current.docRenderMode)
          );
        }

        const fp = resolveFingerprint(payload, '', parsedTitle || titleFallback || '', {
          plainText: searchText,
          metadataText: docMetadataText,
          renderedHtml,
        });
        const match = matchBinding(fp, bindingsRef.current, categoriesRef.current);

        const now = Date.now();
        const docId = makeId('doc');
        const resolvedTitle =
          titleFallback || parsedTitle || fp.conversationTitle || `未命名 ${formatMeta.label}`;
        const resolvedFileName = ensureFormatFileName(payload.displayName, resolvedTitle, format);
        const parentDoc = findParentDocForVersion(
          docsRef.current,
          fp.appId,
          resolvedFileName,
          fp.conversationKey
        );
        const version = parentDoc ? parentDoc.version + 1 : 1;

        const cover = buildBinaryCoverMeta(
          format,
          resolvedTitle,
          excerpt || `${formatMeta.label} 文档${pageCount ? ` · ${pageCount} 页` : ''}`
        );
        const nextSortOrder = computeTopSortOrder(docsRef.current);

        const draftDoc: HtmlDocument = {
          id: docId,
          title: resolvedTitle,
          fileName: resolvedFileName,
          format,
          mimeType: payload.mimeType || formatMeta.mimeType,
          pageCount,
          categoryId: targetCategoryId,
          sourceAppId: fp.appId,
          sourceAppName: fp.appName,
          sourceUrl: payload.sourceUrl || payload.sharedUrl,
          relayAppId: fp.relayAppId,
          conversationKey: fp.conversationKey,
          conversationTitle: fp.conversationTitle,
          sizeBytes: docBytes.byteLength,
          contentHash,
          encoding: 'binary',
          isMhtml: false,
          isFragment: false,
          version,
          parentDocId: parentDoc?.id,
          starred: false,
          ...(nextSortOrder !== undefined ? { sortOrder: nextSortOrder } : {}),
          excerpt,
          cover,
          createdAt: now,
          updatedAt: now,
          lastOpenedAt: now,
        };

        const contentRecord: HtmlContentRecord = {
          docId,
          rawBinary: nativeAndroid ? undefined : toExactArrayBuffer(docBytes),
          renderedHtml,
          searchText,
        };

        const canPromoteInbox = nativeAndroid && isInboxPath(payload.nativeAbsPath);
        let savedNative: {
          nativeAbsPath: string;
          nativeRelPath: string;
          byteLength: number;
        } | null = null;
        if (nativeAndroid) {
          const nativeTask =
            canPromoteInbox && payload.nativeAbsPath
              ? htmlIntentBridge
                  .promoteInboxToVault(payload.nativeAbsPath, docId)
                  .catch(() => htmlIntentBridge.saveVaultFileBase64(docId, docBytes))
              : htmlIntentBridge.saveVaultFileBase64(docId, docBytes);
          try {
            const [nativeRes] = await Promise.all([
              nativeTask,
              vaultDb.saveDocument(draftDoc, contentRecord),
            ]);
            savedNative = nativeRes;
          } catch (err) {
            await vaultDb.deleteDocument(docId).catch(() => {});
            throw err;
          }
        } else {
          await vaultDb.saveDocument(draftDoc, contentRecord);
        }

        const newDoc: HtmlDocument = savedNative
          ? {
              ...draftDoc,
              nativeAbsPath: savedNative.nativeAbsPath,
              nativeRelPath: savedNative.nativeRelPath,
              sizeBytes: savedNative.byteLength || draftDoc.sizeBytes,
            }
          : draftDoc;

        if (savedNative) {
          await vaultDb.updateDocumentMeta(newDoc);
        }

        contentMapRef.current.set(docId, searchText);
        docsRef.current = [newDoc, ...docsRef.current];
        setDocuments((prev) => [newDoc, ...prev]);

        if (format === 'pdf') {
          setCachedPreview(`${docId}:pdf`, {
            docId,
            format: 'pdf',
            rawHtml: null,
            normalizedHtml: null,
            rawBytes: docBytes,
            sizeBytes: docBytes.byteLength,
          });
        } else if (renderedHtml && normalizedRenderedHtml) {
          setCachedPreview(`${docId}:${settingsRef.current.securityMode}`, {
            docId,
            format,
            rawHtml: renderedHtml,
            normalizedHtml: normalizedRenderedHtml,
            rawBytes: null,
            sizeBytes: renderedHtml.length + normalizedRenderedHtml.length,
          });
        }

        openReqRef.current += 1;
        setActiveDocId(docId);
        setActiveDocFormat(format);
        setActiveDocHtml(format === 'pdf' ? null : (renderedHtml ?? null));
        setActiveDocNormalizedHtml(format === 'pdf' ? null : normalizedRenderedHtml);
        setActiveDocBytes(format === 'pdf' ? docBytes : null);
        setActiveDocLoading(false);
        setPendingClassify(null);
        setLastAutoSaveEvent(null);
        undoRef.current = null;

        const catName =
          categoriesRef.current.find((c) => c.id === targetCategoryId)?.name ?? '未分类';
        showNotice(
          targetCategoryId === INBOX_CATEGORY_ID ? '已保存并打开' : `已保存至「${catName}」`,
          'success'
        );

        return { docId, autoMatched: false, match };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '接收文档时发生错误';
        showNotice(msg, 'error');
        return null;
      }
    },
    [nativeAndroid, openDocument, setCachedPreview, showNotice]
  );

  // Serialize ingestIncoming so concurrent intents / batch file imports always see updated docsRef for dedup & versioning.
  const ingestIncoming = useCallback(
    async (
      payload: IncomingHtmlPayload
    ): Promise<{ docId: string; autoMatched: boolean; match: BindingMatchResult } | null> => {
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      const prev = ingestLockRef.current;
      ingestLockRef.current = prev.then(() => next);
      await prev;
      try {
        return await ingestIncomingInternal(payload);
      } finally {
        release();
      }
    },
    [ingestIncomingInternal]
  );

  const importFromUrl = useCallback(
    async (
      rawInput: string,
      options?: { categoryId?: string; titleHint?: string; sourceAppHint?: string }
    ): Promise<boolean> => {
      const targetUrl = extractShareUrl(rawInput);
      if (!targetUrl) {
        showNotice('未识别到有效网页链接（需以 http:// 或 https:// 开头）', 'warning');
        return false;
      }

      const reqId = ++urlImportReqRef.current;
      setImportingUrl(targetUrl);
      try {
        const fetched = await htmlIntentBridge.fetchHtmlFromUrl(targetUrl);
        if (urlImportReqRef.current !== reqId) {
          if (nativeAndroid && isInboxPath(fetched.nativeAbsPath) && fetched.nativeAbsPath) {
            void htmlIntentBridge.deleteVaultFile(fetched.nativeAbsPath).catch(() => {});
          }
          return false;
        }
        const finalUrl = fetched.finalUrl || targetUrl;
        const finalApp = inferSourceAppIdFromUrl(finalUrl);
        const urlApp =
          finalApp === 'browser' && finalUrl !== targetUrl
            ? inferSourceAppIdFromUrl(targetUrl)
            : finalApp;
        const inferredAppId = urlApp !== 'browser' ? urlApp : (options?.sourceAppHint || urlApp);
        const titleHint = fetched.title?.trim() || options?.titleHint?.trim() || undefined;
        const fetchedKind: DocumentFormat =
          fetched.kind === 'pdf' || fetched.kind === 'doc' || fetched.kind === 'docx'
            ? fetched.kind
            : 'html';

        const res = await ingestIncoming(
          fetchedKind === 'html'
            ? {
                captureId: makeId('url'),
                receivedAt: Date.now(),
                action: 'SEND',
                rawText: fetched.html || undefined,
                rawBytes: fetched.rawBytes,
                nativeAbsPath: fetched.nativeAbsPath,
                nativeRelPath: fetched.nativeRelPath,
                byteLength: fetched.byteLength,
                contentHashHint: fetched.sha256,
                detectedFormat: 'html',
                displayName: fetched.fileName || (titleHint ? `${titleHint}.html` : undefined),
                mimeType: fetched.mimeType,
                extraTitle: titleHint,
                sourceUrl: finalUrl,
                sharedUrl: targetUrl,
                explicitAppId: inferredAppId,
                referrerConfidence: 'high',
                targetCategoryId: options?.categoryId,
                skipClassifyPrompt: true,
              }
            : {
                captureId: makeId('url'),
                receivedAt: Date.now(),
                action: 'SEND',
                rawBytes: fetched.rawBytes,
                nativeAbsPath: fetched.nativeAbsPath,
                nativeRelPath: fetched.nativeRelPath,
                byteLength: fetched.byteLength,
                contentHashHint: fetched.sha256,
                detectedFormat: fetchedKind,
                displayName:
                  fetched.fileName ||
                  (titleHint ? ensureFormatFileName(undefined, titleHint, fetchedKind) : undefined),
                mimeType: fetched.mimeType || getFormatMeta(fetchedKind).mimeType,
                extraTitle: titleHint,
                sourceUrl: finalUrl,
                sharedUrl: targetUrl,
                explicitAppId: inferredAppId,
                referrerConfidence: 'high',
                targetCategoryId: options?.categoryId,
                skipClassifyPrompt: true,
              }
        );
        return res !== null;
      } catch (err) {
        if (urlImportReqRef.current !== reqId) return false;
        const msg = err instanceof Error ? err.message : '链接导入失败，请检查网络后重试';
        showNotice(msg, 'error');
        return false;
      } finally {
        if (urlImportReqRef.current === reqId) {
          setImportingUrl(null);
        }
      }
    },
    [ingestIncoming, showNotice]
  );

  const cancelUrlImport = useCallback(async () => {
    urlImportReqRef.current += 1;
    setImportingUrl(null);
    await htmlIntentBridge.cancelUrlImport();
  }, []);

  // Initial load + Android native cold/hot queue + foreground resume re-drain + PWA share-target handoff
  useEffect(() => {
    let cancelled = false;
    let unsubIncoming: (() => void) | null = null;
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();

    const markCaptureCompleted = (cid: string) => {
      const done = completedCaptureIdsRef.current;
      done.add(cid);
      if (done.size > 200) {
        const oldest = done.values().next().value;
        if (oldest !== undefined) done.delete(oldest);
      }
    };

    const enqueueEnvelope = (env: NativeIncomingEnvelope) => {
      const cid = env.captureId;
      if (!cid) return;
      if (
        inFlightCaptureIdsRef.current.has(cid) ||
        retryPendingCaptureIdsRef.current.has(cid) ||
        completedCaptureIdsRef.current.has(cid)
      ) {
        return;
      }
      inFlightCaptureIdsRef.current.add(cid);

      incomingQueueRef.current = incomingQueueRef.current
        .then(async () => {
          if (cancelled) {
            inFlightCaptureIdsRef.current.delete(cid);
            return;
          }
          let shouldAck = true;
          try {
            if (env.sniffVerdict === 'url' || env.sharedUrl) {
              const url =
                env.sharedUrl ||
                extractShareUrl(env.extraText) ||
                extractShareUrl(env.originalUri);
              if (url) {
                const refApp =
                  env.referrerConfidence !== 'low'
                    ? matchAppByPackage(env.referrerPackage)
                    : undefined;
                await importFromUrl(url, {
                  titleHint: env.extraTitle || env.extraSubject || env.displayName,
                  sourceAppHint: refApp?.kind === 'ai' ? refApp.id : undefined,
                });
              } else {
                showNotice('未在分享内容中找到有效链接', 'warning');
              }
            } else if (env.sniffVerdict === 'non-html') {
              showNotice(
                '打开的文件暂不支持预览（支持 HTML / PDF / DOC / DOCX），已忽略',
                'warning'
              );
            } else if (env.sniffVerdict === 'too-large') {
              showNotice('文件超过大小上限，无法直接保存', 'error');
            } else if (env.sniffVerdict === 'read-error') {
              showNotice(
                "来源应用未授予文件读取权限，请改用「分享」发送到 Yu's HTML",
                'warning'
              );
            } else {
              const payload = envelopeToPayload(env);
              if (!payload.rawBytes && !payload.rawText && nativeAndroid && payload.nativeAbsPath) {
                try {
                  payload.rawBytes = await htmlIntentBridge.readIncomingBytes(payload.nativeAbsPath);
                } catch {
                  const retries = captureRetryCountRef.current.get(cid) ?? 0;
                  if (retries < 2) {
                    captureRetryCountRef.current.set(cid, retries + 1);
                    shouldAck = false;
                    retryPendingCaptureIdsRef.current.add(cid);
                    const timer = setTimeout(() => {
                      retryTimers.delete(timer);
                      retryPendingCaptureIdsRef.current.delete(cid);
                      if (!cancelled) enqueueEnvelope(env);
                    }, 500 * (retries + 1));
                    retryTimers.add(timer);
                    return;
                  }
                  showNotice('读取传入文件失败，请重新打开或分享', 'error');
                  return;
                }
              }
              await ingestIncoming(payload);
            }
          } catch {
            // Guard against unexpected runtime errors so the queue chain stays alive
          } finally {
            inFlightCaptureIdsRef.current.delete(cid);
            if (shouldAck) {
              retryPendingCaptureIdsRef.current.delete(cid);
              markCaptureCompleted(cid);
              captureRetryCountRef.current.delete(cid);
              try {
                await htmlIntentBridge.ackIncoming([cid]);
              } catch {
                // Keep queue chain healthy even if native ack fails transiently
              }
            }
          }
        })
        .catch(() => {
          inFlightCaptureIdsRef.current.delete(cid);
        });
    };

    const drainPendingNative = async () => {
      if (cancelled || !nativeAndroid || drainInFlightRef.current) return;
      drainInFlightRef.current = true;
      try {
        const pending = await htmlIntentBridge.markReadyAndDrain();
        if (!cancelled) {
          pending.forEach(enqueueEnvelope);
        }
      } catch {
        // Ignore transient native bridge errors on resume
      } finally {
        drainInFlightRef.current = false;
      }
    };

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void drainPendingNative();
      }
    };

    const onWindowFocus = () => {
      void drainPendingNative();
    };

    const consumePwaShareTarget = async () => {
      if (typeof window === 'undefined' || !('caches' in window)) return;
      const url = new URL(window.location.href);
      const sharedId = url.searchParams.get('share-received');
      const shareError = url.searchParams.get('share-error');
      if (!sharedId && !shareError) return;

      url.searchParams.delete('share-received');
      url.searchParams.delete('share-error');
      window.history.replaceState({}, '', url.toString());

      if (shareError) {
        showNotice('接收分享内容失败，请重试', 'error');
        return;
      }
      if (!sharedId) return;

      try {
        const cache = await caches.open(SHARE_CACHE_NAME);
        const metaKey = `/__hv_share_pending__/${sharedId}/meta`;
        const fileKey = `/__hv_share_pending__/${sharedId}/file`;
        const metaResp = await cache.match(metaKey);
        if (!metaResp) return;

        const meta = (await metaResp.json()) as {
          id: string;
          receivedAt: number;
          title?: string;
          text?: string;
          url?: string;
          hasFile?: boolean;
          fileName?: string;
          mimeType?: string;
        };

        let rawBytes: Uint8Array | undefined;
        if (meta.hasFile) {
          const fileResp = await cache.match(fileKey);
          if (fileResp) rawBytes = new Uint8Array(await fileResp.arrayBuffer());
        }

        await cache.delete(metaKey);
        await cache.delete(fileKey);

        const sharedLink = !rawBytes
          ? extractShareUrl(meta.url) || extractShareUrl(meta.text)
          : null;
        if (sharedLink) {
          await importFromUrl(sharedLink, { titleHint: meta.title || undefined });
          return;
        }

        await ingestIncoming({
          captureId: meta.id,
          receivedAt: meta.receivedAt || Date.now(),
          action: 'SEND',
          rawBytes,
          rawText: rawBytes ? undefined : meta.text,
          displayName: meta.fileName || undefined,
          mimeType: meta.mimeType || undefined,
          extraTitle: meta.title || undefined,
          extraText: [meta.url, meta.text].filter(Boolean).join('\n') || undefined,
          referrerConfidence: 'low',
        });
      } catch {
        showNotice('读取分享缓存失败', 'error');
      }
    };

    const boot = async () => {
      try {
        await vaultDb.init();
        const loaded = await vaultDb.loadAll();
        if (cancelled) return;

        contentMapRef.current = loaded.contentMap;
        docsRef.current = loaded.docs;
        categoriesRef.current = loaded.categories;
        bindingsRef.current = loaded.bindings;
        settingsRef.current = loaded.settings;
        setDocuments(loaded.docs);
        setCategories(loaded.categories);
        setBindings(loaded.bindings);
        setSettings(loaded.settings);
        setReady(true);

        if (nativeAndroid) {
          // Await native listener registration BEFORE setting isJsReady=true via markReadyAndDrain
          // so no in-flight cold/hot intent (e.g. larger DOCX stream copy) can slip through.
          const unsub = await htmlIntentBridge.subscribeIncoming((env) => {
            if (!cancelled) enqueueEnvelope(env);
          });
          if (cancelled) {
            unsub();
            return;
          }
          unsubIncoming = unsub;

          if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onVisibilityChange);
          }
          if (typeof window !== 'undefined') {
            window.addEventListener('focus', onWindowFocus);
          }

          await drainPendingNative();
        } else {
          await consumePwaShareTarget();
          // Wire PWA File Handling API so OS "Open with -> HTML Vault" enters the same capture pipeline.
          if (typeof window !== 'undefined') {
            (window as WindowWithLaunchQueue).launchQueue?.setConsumer(async (params) => {
              if (cancelled || !params?.files?.length) return;
              let importedCount = 0;
              for (const handle of params.files) {
                if (cancelled) return;
                try {
                  const file = await handle.getFile();
                  const buf = await file.arrayBuffer();
                  const res = await ingestIncoming({
                    captureId: makeId('launch'),
                    receivedAt: Date.now(),
                    action: 'FILE',
                    rawBytes: new Uint8Array(buf),
                    displayName: file.name,
                    mimeType: file.type || undefined,
                    explicitAppId: 'manual',
                    referrerConfidence: 'low',
                  });
                  if (res) importedCount += 1;
                } catch {
                  // Skip unreadable file handle cleanly
                }
              }
              if (params.files.length > 1 && !cancelled) {
                showNotice(`已打开 ${importedCount} / ${params.files.length} 份文件`, 'success');
              }
            });
          }
        }
      } catch {
        if (!cancelled) {
          setReady(true);
          showNotice('初始化本地数据库失败，已切换临时内存模式', 'warning');
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      for (const timer of retryTimers) {
        clearTimeout(timer);
      }
      retryTimers.clear();
      retryPendingCaptureIdsRef.current.clear();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onWindowFocus);
      }
      if (unsubIncoming) unsubIncoming();
    };
  }, [importFromUrl, ingestIncoming, nativeAndroid, showNotice]);

  const classifyIncomingDoc = useCallback(
    async (input: ClassifyAndBindInput) => {
      const doc = docsRef.current.find((d) => d.id === input.docId);
      if (!doc) return;

      const fp = pendingClassify?.docId === input.docId ? pendingClassify.fingerprint : undefined;
      const now = Date.now();
      let createdBinding: AiConversationBinding | undefined;

      if (input.createBinding && fp) {
        const level = input.bindingLevel ?? suggestBindingDefaults(fp).level;
        const appDesc = getAppDescriptor(fp.appId);
        const label =
          input.bindingLabel?.trim() ||
          fp.conversationTitle ||
          fp.filenamePattern ||
          `${appDesc.name} 对话`;

        createdBinding = {
          id: makeId('bnd'),
          appId: fp.appId,
          appName: appDesc.name,
          categoryId: input.categoryId,
          level,
          label,
          conversationKey: level === 'L1' ? fp.conversationKey : undefined,
          titleKeywords:
            level === 'L2'
              ? input.titleKeywords?.length
                ? input.titleKeywords
                : fp.keywords.slice(0, 3)
              : undefined,
          filenamePattern:
            level === 'L2' ? input.filenamePattern ?? fp.filenamePattern : undefined,
          isActive: level === 'L3',
          enabled: true,
          hitCount: 1,
          lastMatchedAt: now,
          createdAt: now,
          updatedAt: now,
        };

        const nextBindings = upsertActiveSessionBinding(bindingsRef.current, createdBinding);
        await vaultDb.saveBindingsBatch(nextBindings);
        setBindings(nextBindings);
      }

      const updatedDoc: HtmlDocument = {
        ...doc,
        categoryId: input.categoryId,
        bindingId: createdBinding?.id ?? doc.bindingId,
        bindingLevel: createdBinding?.level ?? doc.bindingLevel,
        updatedAt: now,
      };
      await vaultDb.updateDocumentMeta(updatedDoc);
      setDocuments((prev) => prev.map((item) => (item.id === doc.id ? updatedDoc : item)));
      setPendingClassify(null);

      const catName =
        categoriesRef.current.find((c) => c.id === input.categoryId)?.name ?? '未分类';
      showNotice(
        createdBinding
          ? `已归入「${catName}」并绑定 ${createdBinding.appName}（下次免选类）`
          : `已归入「${catName}」`,
        'success'
      );
    },
    [pendingClassify, showNotice]
  );

  const dismissPendingClassify = useCallback(() => {
    setPendingClassify(null);
  }, []);

  const undoLastAutoSave = useCallback(async () => {
    const snap = undoRef.current;
    const evt = lastAutoSaveEvent;
    if (!snap || !evt || snap.eventId !== evt.eventId) {
      setLastAutoSaveEvent(null);
      return;
    }

    const doc = docsRef.current.find((d) => d.id === snap.docId);
    if (doc) {
      const reverted: HtmlDocument = {
        ...doc,
        categoryId: snap.prevCategoryId,
        bindingId: undefined,
        bindingLevel: undefined,
        updatedAt: Date.now(),
      };
      await vaultDb.updateDocumentMeta(reverted);
      setDocuments((prev) => prev.map((item) => (item.id === reverted.id ? reverted : item)));
    }

    if (snap.bindingId) {
      const binding = bindingsRef.current.find((b) => b.id === snap.bindingId);
      if (binding) {
        const revertedBinding: AiConversationBinding = {
          ...binding,
          hitCount: snap.prevHitCount,
          lastMatchedAt: snap.prevLastMatchedAt,
        };
        await vaultDb.saveBinding(revertedBinding);
        setBindings((prev) =>
          prev.map((b) => (b.id === revertedBinding.id ? revertedBinding : b))
        );
      }
    }

    undoRef.current = null;
    setLastAutoSaveEvent(null);
    showNotice('已撤销自动归类，文档已移至「未分类」', 'info');
  }, [lastAutoSaveEvent, showNotice]);

  const dismissAutoSaveEvent = useCallback(() => {
    undoRef.current = null;
    setLastAutoSaveEvent(null);
  }, []);

  const reassignDocumentCategory = useCallback(
    async (docId: string, categoryId: string) => {
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const updated: HtmlDocument = { ...doc, categoryId, updatedAt: Date.now() };
      await vaultDb.updateDocumentMeta(updated);
      setDocuments((prev) => prev.map((item) => (item.id === docId ? updated : item)));
      if (lastAutoSaveEvent?.docId === docId) {
        undoRef.current = null;
        setLastAutoSaveEvent(null);
      }
      const catName = categoriesRef.current.find((c) => c.id === categoryId)?.name ?? '未分类';
      showNotice(`已移至「${catName}」`, 'success');
    },
    [lastAutoSaveEvent, showNotice]
  );

  const importLocalFiles = useCallback(
    async (files: FileList | File[], categoryId?: string) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      let importedCount = 0;
      for (const file of list) {
        const buf = await file.arrayBuffer();
        const res = await ingestIncoming({
          captureId: makeId('file'),
          receivedAt: Date.now(),
          action: 'FILE',
          rawBytes: new Uint8Array(buf),
          displayName: file.name,
          mimeType: file.type || undefined,
          explicitAppId: 'manual',
          referrerConfidence: 'low',
          targetCategoryId: categoryId,
          skipClassifyPrompt: true,
        });
        if (res) importedCount += 1;
      }
      if (list.length > 1) {
        showNotice(`已导入 ${importedCount} / ${list.length} 份文件`, 'success');
      }
    },
    [ingestIncoming, showNotice]
  );

  const importRawHtml = useCallback(
    async (html: string, title?: string, appId?: string, categoryId?: string): Promise<boolean> => {
      const shareUrl = extractShareUrl(html);
      if (shareUrl) {
        return importFromUrl(shareUrl, {
          categoryId,
          titleHint: title,
          sourceAppHint: appId && appId !== 'manual' ? appId : undefined,
        });
      }
      const res = await ingestIncoming({
        captureId: makeId('paste'),
        receivedAt: Date.now(),
        action: 'PASTE',
        rawText: html,
        displayName: title ? `${title}.html` : undefined,
        extraTitle: title,
        explicitConversationTitle: title,
        explicitAppId: appId || 'manual',
        referrerConfidence: 'high',
        targetCategoryId: categoryId,
        skipClassifyPrompt: true,
      });
      return res !== null;
    },
    [importFromUrl, ingestIncoming]
  );

  const importFromClipboard = useCallback(
    async (categoryId?: string): Promise<'imported' | 'empty' | 'not-html' | 'denied' | 'fetch-failed'> => {
      const clip = await htmlIntentBridge.readClipboardText();
      if (!clip.ok) {
        return 'denied';
      }
      const text = clip.text.trim();
      if (!text) {
        showNotice('剪贴板是空的，请先复制链接或 HTML 代码', 'warning');
        return 'empty';
      }
      const shareUrl = extractShareUrl(text);
      if (shareUrl) {
        const ok = await importFromUrl(shareUrl, { categoryId });
        return ok ? 'imported' : 'fetch-failed';
      }
      const probe = sniffAndDecodeHtml({ rawText: text });
      if (probe.verdict !== 'ok') {
        showNotice('剪贴板里没有检测到链接或 HTML 代码，可手动粘贴导入', 'warning');
        return 'not-html';
      }
      const res = await ingestIncoming({
        captureId: makeId('clip'),
        receivedAt: Date.now(),
        action: 'PASTE',
        rawText: text,
        explicitAppId: 'manual',
        referrerConfidence: 'low',
        targetCategoryId: categoryId,
        skipClassifyPrompt: true,
      });
      return res ? 'imported' : 'not-html';
    },
    [importFromUrl, ingestIncoming, showNotice]
  );

  const toggleStar = useCallback(async (docId: string) => {
    const doc = docsRef.current.find((d) => d.id === docId);
    if (!doc) return;
    const updated: HtmlDocument = { ...doc, starred: !doc.starred, updatedAt: Date.now() };
    docsRef.current = docsRef.current.map((item) => (item.id === docId ? updated : item));
    setDocuments((prev) => prev.map((item) => (item.id === docId ? updated : item)));
    await vaultDb.updateDocumentMeta(updated);
  }, []);

  const renameDocument = useCallback(async (docId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const doc = docsRef.current.find((d) => d.id === docId);
    if (!doc) return;
    const updated: HtmlDocument = {
      ...doc,
      title: trimmed,
      cover: { ...doc.cover, heading: trimmed },
      updatedAt: Date.now(),
    };
    docsRef.current = docsRef.current.map((item) => (item.id === docId ? updated : item));
    invalidatePreviewCacheForDoc(docId);
    setDocuments((prev) => prev.map((item) => (item.id === docId ? updated : item)));
    await vaultDb.updateDocumentMeta(updated);
  }, [invalidatePreviewCacheForDoc]);

  const deleteDocument = useCallback(
    async (docId: string) => {
      const doc = docsRef.current.find((d) => d.id === docId);
      if (doc?.nativeAbsPath && nativeAndroid) {
        try {
          await htmlIntentBridge.deleteVaultFile(doc.nativeAbsPath);
        } catch {
          // Proceed with DB deletion even if native file was already removed
        }
      }
      await vaultDb.deleteDocument(docId);
      contentMapRef.current.delete(docId);
      invalidatePreviewCacheForDoc(docId);
      setDocuments((prev) => prev.filter((item) => item.id !== docId));
      if (activeDocId === docId) closeDocument();
      showNotice('已删除文档', 'info');
    },
    [activeDocId, closeDocument, invalidatePreviewCacheForDoc, nativeAndroid, showNotice]
  );

  const batchMoveDocuments = useCallback(
    async (docIds: string[], categoryId: string) => {
      const uniqueIds = Array.from(new Set(docIds));
      if (uniqueIds.length === 0) return;
      const idSet = new Set(uniqueIds);
      const now = Date.now();
      await vaultDb.batchUpdateDocumentCategory(uniqueIds, categoryId, now);
      setDocuments((prev) =>
        prev.map((item) =>
          idSet.has(item.id) ? { ...item, categoryId, updatedAt: now } : item
        )
      );
      if (lastAutoSaveEvent && idSet.has(lastAutoSaveEvent.docId)) {
        undoRef.current = null;
        setLastAutoSaveEvent(null);
      }
      const catName = categoriesRef.current.find((c) => c.id === categoryId)?.name ?? '未分类';
      showNotice(`已移动 ${uniqueIds.length} 篇文档至「${catName}」`, 'success');
    },
    [lastAutoSaveEvent, showNotice]
  );

  const batchDeleteDocuments = useCallback(
    async (docIds: string[]) => {
      const uniqueIds = Array.from(new Set(docIds));
      if (uniqueIds.length === 0) return;
      const idSet = new Set(uniqueIds);
      if (nativeAndroid) {
        const targets = docsRef.current.filter((d) => idSet.has(d.id) && d.nativeAbsPath);
        for (const doc of targets) {
          try {
            await htmlIntentBridge.deleteVaultFile(doc.nativeAbsPath!);
          } catch {
            // Proceed with atomic DB deletion even if native file was already removed
          }
        }
      }
      await vaultDb.batchDeleteDocuments(uniqueIds);
      for (const id of uniqueIds) {
        contentMapRef.current.delete(id);
        invalidatePreviewCacheForDoc(id);
      }
      setDocuments((prev) => prev.filter((item) => !idSet.has(item.id)));
      if (activeDocId && idSet.has(activeDocId)) closeDocument();
      if (pendingClassify && idSet.has(pendingClassify.docId)) setPendingClassify(null);
      if (lastAutoSaveEvent && idSet.has(lastAutoSaveEvent.docId)) {
        undoRef.current = null;
        setLastAutoSaveEvent(null);
      }
      showNotice(`已删除 ${uniqueIds.length} 篇文档`, 'info');
    },
    [activeDocId, closeDocument, invalidatePreviewCacheForDoc, lastAutoSaveEvent, nativeAndroid, pendingClassify, showNotice]
  );

  const exportDocumentHtml = useCallback(
    async (docId: string) => {
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const format = getDocumentFormat(doc);
      const mimeType = doc.mimeType || getFormatMeta(format).mimeType;
      const fileName = ensureFormatFileName(doc.fileName, doc.title, format);

      try {
        if (nativeAndroid && doc.nativeAbsPath) {
          try {
            await htmlIntentBridge.shareHtmlFile({
              nativeAbsPath: doc.nativeAbsPath,
              title: doc.title,
              fileName,
              mimeType,
            });
            return;
          } catch {
            // Fall through to IDB backup if native file is unavailable (e.g. after JSON restore)
          }
        }

        if (format === 'html') {
          const html =
            activeDocId === docId && activeDocHtml ? activeDocHtml : await loadRawHtmlForDoc(doc);
          if (!html) {
            showNotice('无法读取文档内容，导出失败', 'error');
            return;
          }
          await htmlIntentBridge.shareHtmlFile({
            title: doc.title,
            fileName,
            mimeType,
            html,
          });
        } else {
          const bytes =
            activeDocId === docId && activeDocBytes
              ? activeDocBytes
              : await loadRawBinaryForDoc(doc);
          if (!bytes) {
            showNotice('无法读取原文件内容，导出失败', 'error');
            return;
          }
          await htmlIntentBridge.shareHtmlFile({
            title: doc.title,
            fileName,
            mimeType,
            bytes,
          });
        }
      } catch {
        showNotice('导出 / 分享失败', 'error');
      }
    },
    [
      activeDocBytes,
      activeDocHtml,
      activeDocId,
      loadRawBinaryForDoc,
      loadRawHtmlForDoc,
      nativeAndroid,
      showNotice,
    ]
  );

  const openDocumentWithExternalApp = useCallback(
    async (docId: string) => {
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const format = getDocumentFormat(doc);
      const mimeType = doc.mimeType || getFormatMeta(format).mimeType;
      const fileName = ensureFormatFileName(doc.fileName, doc.title, format);

      try {
        if (nativeAndroid && doc.nativeAbsPath) {
          try {
            await htmlIntentBridge.openWithExternalApp({
              nativeAbsPath: doc.nativeAbsPath,
              title: doc.title,
              fileName,
              mimeType,
            });
            return;
          } catch {
            // Fall through to IDB backup if native file is unavailable
          }
        }

        if (format === 'html') {
          const html =
            activeDocId === docId && activeDocHtml ? activeDocHtml : await loadRawHtmlForDoc(doc);
          if (!html) {
            showNotice('无法读取文档内容，无法调用其他应用打开', 'error');
            return;
          }
          await htmlIntentBridge.openWithExternalApp({
            title: doc.title,
            fileName,
            mimeType,
            html,
          });
        } else {
          const bytes =
            activeDocId === docId && activeDocBytes
              ? activeDocBytes
              : await loadRawBinaryForDoc(doc);
          if (!bytes) {
            showNotice('无法读取原文件内容，无法调用其他应用打开', 'error');
            return;
          }
          await htmlIntentBridge.openWithExternalApp({
            title: doc.title,
            fileName,
            mimeType,
            bytes,
          });
        }
      } catch {
        showNotice('未找到可打开此文件的应用，或调用失败', 'error');
      }
    },
    [
      activeDocBytes,
      activeDocHtml,
      activeDocId,
      loadRawBinaryForDoc,
      loadRawHtmlForDoc,
      nativeAndroid,
      showNotice,
    ]
  );

  const createCategory = useCallback(
    async (name: string, color: string, icon = 'folder', coverImage?: string): Promise<Category> => {
      const nextSort =
        categoriesRef.current.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
      const safeCover = sanitizeCoverImageUrl(coverImage);
      const category: Category = {
        id: makeId('cat'),
        name: name.trim() || '新分类',
        icon,
        color,
        ...(safeCover ? { coverImage: safeCover } : {}),
        sortOrder: nextSort,
        createdAt: Date.now(),
      };
      await vaultDb.saveCategory(category);
      categoriesRef.current = [...categoriesRef.current, category];
      setCategories((prev) => [...prev, category]);
      return category;
    },
    []
  );

  const updateCategory = useCallback(
    async (id: string, patch: Partial<Pick<Category, 'name' | 'color' | 'icon' | 'coverImage'>>) => {
      const existing = categoriesRef.current.find((c) => c.id === id);
      if (!existing) return;
      const nextPatch = { ...patch };
      if ('coverImage' in nextPatch) {
        nextPatch.coverImage = sanitizeCoverImageUrl(nextPatch.coverImage);
      }
      const updated: Category = { ...existing, ...nextPatch, isSystem: existing.isSystem };
      await vaultDb.saveCategory(updated);
      categoriesRef.current = categoriesRef.current.map((c) => (c.id === id ? updated : c));
      setCategories((prev) => prev.map((c) => (c.id === id ? updated : c)));
    },
    []
  );

  const deleteCategory = useCallback(
    async (id: string) => {
      if (id === INBOX_CATEGORY_ID) {
        showNotice('系统「未分类」不可删除', 'warning');
        return;
      }
      const now = Date.now();
      const affectedDocs = docsRef.current.filter((d) => d.categoryId === id);
      for (const doc of affectedDocs) {
        await vaultDb.updateDocumentMeta({ ...doc, categoryId: INBOX_CATEGORY_ID, updatedAt: now });
      }
      if (affectedDocs.length > 0) {
        setDocuments((prev) =>
          prev.map((d) =>
            d.categoryId === id ? { ...d, categoryId: INBOX_CATEGORY_ID, updatedAt: now } : d
          )
        );
      }

      const affectedBindings = bindingsRef.current
        .filter((b) => b.categoryId === id)
        .map<AiConversationBinding>((b) => ({
          ...b,
          enabled: false,
          isActive: false,
          disabledReason: 'category_deleted',
          updatedAt: now,
        }));
      if (affectedBindings.length > 0) {
        await vaultDb.saveBindingsBatch(affectedBindings);
        const byId = new Map(affectedBindings.map((b) => [b.id, b]));
        setBindings((prev) => prev.map((b) => byId.get(b.id) ?? b));
      }

      await vaultDb.deleteCategory(id);
      setCategories((prev) => prev.filter((c) => c.id !== id));
      if (selectedCategoryId === id) setSelectedCategoryId(null);
      showNotice('已删除分类，原文档已移至「未分类」', 'info');
    },
    [selectedCategoryId, showNotice]
  );

  const batchDeleteCategories = useCallback(
    async (rawIds: string[]) => {
      const deletableIds = new Set<string>();
      for (const id of rawIds) {
        if (!id || id === INBOX_CATEGORY_ID) continue;
        const cat = categoriesRef.current.find((c) => c.id === id);
        if (cat && !cat.isSystem) deletableIds.add(id);
      }
      if (deletableIds.size === 0) return;

      const now = Date.now();
      const affectedDocs = docsRef.current.filter((d) => deletableIds.has(d.categoryId));
      if (affectedDocs.length > 0) {
        await vaultDb.batchUpdateDocumentCategory(
          affectedDocs.map((d) => d.id),
          INBOX_CATEGORY_ID,
          now
        );
        const nextDocs = docsRef.current.map((d) =>
          deletableIds.has(d.categoryId)
            ? { ...d, categoryId: INBOX_CATEGORY_ID, updatedAt: now }
            : d
        );
        docsRef.current = nextDocs;
        setDocuments(nextDocs);
      }

      const affectedBindings = bindingsRef.current
        .filter((b) => deletableIds.has(b.categoryId))
        .map<AiConversationBinding>((b) => ({
          ...b,
          enabled: false,
          isActive: false,
          disabledReason: 'category_deleted',
          updatedAt: now,
        }));
      if (affectedBindings.length > 0) {
        await vaultDb.saveBindingsBatch(affectedBindings);
        const byId = new Map(affectedBindings.map((b) => [b.id, b]));
        const nextBindings = bindingsRef.current.map((b) => byId.get(b.id) ?? b);
        bindingsRef.current = nextBindings;
        setBindings(nextBindings);
      }

      for (const id of deletableIds) {
        await vaultDb.deleteCategory(id);
      }
      const nextCategories = categoriesRef.current.filter((c) => !deletableIds.has(c.id));
      categoriesRef.current = nextCategories;
      setCategories(nextCategories);
      setSelectedCategoryId((cur) => (cur && deletableIds.has(cur) ? null : cur));
      showNotice(
        affectedDocs.length > 0
          ? `已删除 ${deletableIds.size} 个文件夹，${affectedDocs.length} 篇文档已移至「未分类」`
          : `已删除 ${deletableIds.size} 个文件夹`,
        'info'
      );
    },
    [showNotice]
  );

  const createBinding = useCallback(async (input: CreateBindingInput): Promise<AiConversationBinding> => {
    const now = Date.now();
    const appDesc = getAppDescriptor(input.appId);
    const binding: AiConversationBinding = {
      id: makeId('bnd'),
      appId: input.appId,
      appName: appDesc.name,
      categoryId: input.categoryId,
      level: input.level,
      label: input.label.trim() || `${appDesc.name} 规则`,
      conversationKey: input.level === 'L1' ? input.conversationKey : undefined,
      titleKeywords: input.level === 'L2' ? input.titleKeywords : undefined,
      filenamePattern: input.level === 'L2' ? input.filenamePattern : undefined,
      urlContains: input.level === 'L2' ? input.urlContains : undefined,
      isActive: input.level === 'L3',
      enabled: true,
      hitCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    const nextBindings = upsertActiveSessionBinding(bindingsRef.current, binding);
    await vaultDb.saveBindingsBatch(nextBindings);
    setBindings(nextBindings);
    return binding;
  }, []);

  const updateBinding = useCallback(async (id: string, patch: Partial<AiConversationBinding>) => {
    const existing = bindingsRef.current.find((b) => b.id === id);
    if (!existing) return;
    const merged: AiConversationBinding = {
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: Date.now(),
    };
    const nextBindings = upsertActiveSessionBinding(bindingsRef.current, merged);
    await vaultDb.saveBindingsBatch(nextBindings);
    setBindings(nextBindings);
  }, []);

  const toggleBindingEnabled = useCallback(async (id: string) => {
    const existing = bindingsRef.current.find((b) => b.id === id);
    if (!existing) return;
    const nextEnabled = !existing.enabled;
    const updated: AiConversationBinding = {
      ...existing,
      enabled: nextEnabled,
      isActive: existing.level === 'L3' ? nextEnabled : existing.isActive,
      disabledReason: nextEnabled ? undefined : 'user_paused',
      updatedAt: Date.now(),
    };
    const nextBindings = upsertActiveSessionBinding(bindingsRef.current, updated);
    await vaultDb.saveBindingsBatch(nextBindings);
    setBindings(nextBindings);
  }, []);

  const deleteBinding = useCallback(async (id: string) => {
    await vaultDb.deleteBinding(id);
    setBindings((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const setActiveSessionBinding = useCallback(
    async (appId: string, categoryId: string | null, label?: string) => {
      const now = Date.now();
      if (categoryId === null) {
        const paused = bindingsRef.current
          .filter((b) => b.level === 'L3' && b.appId === appId && b.isActive)
          .map<AiConversationBinding>((b) => ({
            ...b,
            isActive: false,
            enabled: false,
            disabledReason: 'user_paused',
            updatedAt: now,
          }));
        if (paused.length === 0) return;
        await vaultDb.saveBindingsBatch(paused);
        const byId = new Map(paused.map((b) => [b.id, b]));
        setBindings((prev) => prev.map((b) => byId.get(b.id) ?? b));
        return;
      }

      const appDesc = getAppDescriptor(appId);
      const existing = bindingsRef.current.find(
        (b) => b.level === 'L3' && b.appId === appId && b.categoryId === categoryId
      );
      const target: AiConversationBinding = existing
        ? {
            ...existing,
            label: label?.trim() || existing.label,
            isActive: true,
            enabled: true,
            disabledReason: undefined,
            updatedAt: now,
          }
        : {
            id: makeId('bnd'),
            appId,
            appName: appDesc.name,
            categoryId,
            level: 'L3',
            label: label?.trim() || `${appDesc.name} 置顶对话`,
            isActive: true,
            enabled: true,
            hitCount: 0,
            createdAt: now,
            updatedAt: now,
          };

      const nextBindings = upsertActiveSessionBinding(bindingsRef.current, target);
      await vaultDb.saveBindingsBatch(nextBindings);
      setBindings(nextBindings);
    },
    []
  );

  const patchSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next: AppSettings = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    await vaultDb.saveSettings(next);
    return next;
  }, []);

  const reorderDocuments = useCallback(
    async (orderedDocIds: string[]) => {
      const currentDocs = docsRef.current;
      if (currentDocs.length < 2) return;

      const docById = new Map(currentDocs.map((d) => [d.id, d]));
      const seen = new Set<string>();
      const validOrderedIds: string[] = [];
      for (const id of orderedDocIds) {
        if (docById.has(id) && !seen.has(id)) {
          seen.add(id);
          validOrderedIds.push(id);
        }
      }
      if (validOrderedIds.length < 2) return;

      const activeMode: DocSortMode =
        settingsRef.current.docSortMode === 'manual' ? 'manual' : 'time';
      const baseline = [...currentDocs].sort((a, b) => compareDocuments(a, b, activeMode));

      const nextOrderById = new Map<string, number>();
      baseline.forEach((doc, idx) => {
        nextOrderById.set(doc.id, idx);
      });

      const slotPool = validOrderedIds
        .map((id) => nextOrderById.get(id)!)
        .sort((a, b) => a - b);

      validOrderedIds.forEach((id, i) => {
        nextOrderById.set(id, slotPool[i]);
      });

      const updates: Array<{ id: string; sortOrder: number }> = [];
      const nextDocs = currentDocs
        .map((doc) => {
          const nextSortOrder = nextOrderById.get(doc.id)!;
          if (doc.sortOrder !== nextSortOrder) {
            updates.push({ id: doc.id, sortOrder: nextSortOrder });
            return { ...doc, sortOrder: nextSortOrder };
          }
          return doc;
        })
        .sort((a, b) => compareDocuments(a, b, 'manual'));

      docsRef.current = nextDocs;
      setDocuments(nextDocs);

      const tasks: Promise<unknown>[] = [];
      if (updates.length > 0) {
        tasks.push(vaultDb.batchUpdateDocumentSortOrders(updates));
      }
      if (settingsRef.current.docSortMode !== 'manual') {
        tasks.push(patchSettings({ docSortMode: 'manual' }));
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    },
    [patchSettings]
  );

  const setScheme = useCallback(
    async (scheme: ThemeScheme) => {
      await patchSettings({ scheme });
    },
    [patchSettings]
  );

  const setColorMode = useCallback(
    async (colorMode: ColorMode) => {
      await patchSettings({ colorMode });
    },
    [patchSettings]
  );

  const setSecurityMode = useCallback(
    async (securityMode: SecurityMode) => {
      await patchSettings({ securityMode });
      if (activeDocHtml && activeDocFormat !== 'pdf') {
        const prepared = prepareHtmlForViewing(activeDocHtml, securityMode);
        const normalizedHtml =
          activeDocFormat === 'doc' || activeDocFormat === 'docx'
            ? applyDocRenderModeToHtml(
                prepared,
                resolveDocRenderMode(settingsRef.current.docRenderMode)
              )
            : prepared;
        if (activeDocId) {
          setCachedPreview(`${activeDocId}:${securityMode}`, {
            docId: activeDocId,
            format: activeDocFormat ?? 'html',
            rawHtml: activeDocHtml,
            normalizedHtml,
            rawBytes: null,
            sizeBytes: activeDocHtml.length + normalizedHtml.length,
          });
        }
        setActiveDocNormalizedHtml(normalizedHtml);
      }
    },
    [activeDocFormat, activeDocHtml, activeDocId, patchSettings, setCachedPreview]
  );

  const setDefaultViewport = useCallback(
    async (defaultViewport: ViewportMode) => {
      await patchSettings({ defaultViewport });
    },
    [patchSettings]
  );

  const setFallbackAliasEnabled = useCallback(
    async (fallbackAliasEnabled: boolean) => {
      await patchSettings({ fallbackAliasEnabled });
      try {
        await htmlIntentBridge.setFallbackAliasEnabled(fallbackAliasEnabled);
      } catch {
        showNotice('切换系统兜底入口失败', 'warning');
      }
    },
    [patchSettings, showNotice]
  );

  const setHomePrimaryView = useCallback(
    async (homePrimaryView: HomePrimaryView) => {
      await patchSettings({ homePrimaryView });
    },
    [patchSettings]
  );

  const setDocSortMode = useCallback(
    async (docSortMode: DocSortMode) => {
      await patchSettings({ docSortMode });
    },
    [patchSettings]
  );

  const setDocRenderMode = useCallback(
    async (docRenderMode: DocRenderMode) => {
      // Do NOT rewrite activeDocNormalizedHtml here: SandboxFrame handles live
      // mode switching via postMessage('hv:set-doc-mode') without reloading the iframe.
      await patchSettings({ docRenderMode });
    },
    [patchSettings]
  );

  const setHideReaderFloatingTool = useCallback(
    async (hideReaderFloatingTool: boolean) => {
      await patchSettings({ hideReaderFloatingTool });
    },
    [patchSettings]
  );

  const runSimulatorScenario = useCallback(
    async (scenarioId: string): Promise<BindingMatchResult | null> => {
      const scenario = SIMULATOR_SCENARIOS.find((s) => s.id === scenarioId);
      if (!scenario) return null;
      const result = await ingestIncoming({
        ...scenario.payload,
        captureId: makeId('sim'),
        receivedAt: Date.now(),
      });
      return result?.match ?? null;
    },
    [ingestIncoming]
  );

  const exportLibraryJson = useCallback(async () => {
    // Neon P0 #6: On Android IDB omits rawHtml/rawBinary, so resolve full content from native vault during backup.
    return vaultDb.exportBackupJson({
      resolveRawHtml: (doc) => loadRawHtmlForDoc(doc),
      resolveRawBinary: (doc) => loadRawBinaryForDoc(doc),
    });
  }, [loadRawBinaryForDoc, loadRawHtmlForDoc]);

  const importLibraryJson = useCallback(
    async (jsonText: string, mode: 'merge' | 'replace') => {
      const counts = await vaultDb.importBackupJson(jsonText, mode);
      const loaded = await vaultDb.loadAll();
      clearPreviewCache();
      contentMapRef.current = loaded.contentMap;
      docsRef.current = loaded.docs;
      categoriesRef.current = loaded.categories;
      bindingsRef.current = loaded.bindings;
      settingsRef.current = loaded.settings;
      setDocuments(loaded.docs);
      setCategories(loaded.categories);
      setBindings(loaded.bindings);
      setSettings(loaded.settings);
      showNotice(
        `已恢复 ${counts.docs} 篇文档、${counts.categories} 个分类`,
        'success'
      );
      return counts;
    },
    [clearPreviewCache, showNotice]
  );

  const dismissNotice = useCallback(() => {
    setLastNotice(null);
  }, []);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const docSortMode: DocSortMode = settings.docSortMode === 'manual' ? 'manual' : 'time';

  const filteredDocuments = useMemo(() => {
    const base = documents.filter((doc) => {
      if (selectedCategoryId && doc.categoryId !== selectedCategoryId) return false;
      if (selectedAppId && doc.sourceAppId !== selectedAppId) return false;
      if (onlyStarred && !doc.starred) return false;
      return true;
    });
    const searched = searchDocuments(base, contentMapRef.current, deferredSearchQuery);
    return deferredSearchQuery.trim()
      ? searched
      : [...searched].sort((a, b) => compareDocuments(a, b, docSortMode));
  }, [documents, selectedCategoryId, selectedAppId, onlyStarred, deferredSearchQuery, docSortMode]);

  const actions = useMemo(
    () => ({
      openDocument,
      closeDocument,
      setSearchQuery,
      setSelectedCategoryId,
      setSelectedAppId,
      setOnlyStarred,
      ingestIncoming,
      classifyIncomingDoc,
      dismissPendingClassify,
      undoLastAutoSave,
      dismissAutoSaveEvent,
      reassignDocumentCategory,
      importLocalFiles,
      importRawHtml,
      importFromUrl,
      cancelUrlImport,
      importFromClipboard,
      toggleStar,
      renameDocument,
      reorderDocuments,
      deleteDocument,
      batchMoveDocuments,
      batchDeleteDocuments,
      exportDocumentHtml,
      openDocumentWithExternalApp,
      createCategory,
      updateCategory,
      deleteCategory,
      batchDeleteCategories,
      createBinding,
      updateBinding,
      toggleBindingEnabled,
      deleteBinding,
      setActiveSessionBinding,
      setScheme,
      setColorMode,
      setSecurityMode,
      setDefaultViewport,
      setFallbackAliasEnabled,
      setHomePrimaryView,
      setDocSortMode,
      setDocRenderMode,
      setHideReaderFloatingTool,
      setSimulatorOpen,
      setBackupModalOpen,
      setGuideModalOpen,
      runSimulatorScenario,
      exportLibraryJson,
      importLibraryJson,
      dismissNotice,
    }),
    [
      openDocument,
      closeDocument,
      ingestIncoming,
      classifyIncomingDoc,
      dismissPendingClassify,
      undoLastAutoSave,
      dismissAutoSaveEvent,
      reassignDocumentCategory,
      importLocalFiles,
      importRawHtml,
      importFromUrl,
      cancelUrlImport,
      importFromClipboard,
      toggleStar,
      renameDocument,
      reorderDocuments,
      deleteDocument,
      batchMoveDocuments,
      batchDeleteDocuments,
      exportDocumentHtml,
      openDocumentWithExternalApp,
      createCategory,
      updateCategory,
      deleteCategory,
      batchDeleteCategories,
      createBinding,
      updateBinding,
      toggleBindingEnabled,
      deleteBinding,
      setActiveSessionBinding,
      setScheme,
      setColorMode,
      setSecurityMode,
      setDefaultViewport,
      setFallbackAliasEnabled,
      setHomePrimaryView,
      setDocSortMode,
      setDocRenderMode,
      setHideReaderFloatingTool,
      runSimulatorScenario,
      exportLibraryJson,
      importLibraryJson,
      dismissNotice,
    ]
  );

  const scenarios = useMemo(() => [...SIMULATOR_SCENARIOS], []);

  return {
    state: {
      ready,
      isNativeAndroid: nativeAndroid,
      documents,
      categories,
      bindings,
      settings,
      activeDocId,
      activeDocFormat,
      activeDocHtml,
      activeDocNormalizedHtml,
      activeDocBytes,
      activeDocLoading,
      searchQuery,
      selectedCategoryId,
      selectedAppId,
      onlyStarred,
      filteredDocuments,
      pendingClassify,
      lastAutoSaveEvent,
      lastNotice,
      simulatorOpen,
      backupModalOpen,
      guideModalOpen,
      importingUrl,
    },
    actions,
    scenarios,
  };
}
