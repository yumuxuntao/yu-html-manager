export type ThemeScheme = 'zen' | 'glass' | 'bento';
export type ColorMode = 'light' | 'dark';
export type ViewportMode = 'mobile' | 'desktop';
export type SecurityMode = 'compatible' | 'strict-offline';
export type HomePrimaryView = 'docs' | 'folders';
export type DocSortMode = 'time' | 'manual';
export type DocRenderMode = 'native' | 'mobile';
export type DocumentFormat = 'html' | 'pdf' | 'doc' | 'docx';
export type BindingLevel = 'L1' | 'L2' | 'L3';
export type SourceKind = 'ai' | 'im' | 'browser' | 'files' | 'custom' | 'manual';
export type SniffVerdict = 'ok' | 'url' | 'non-html' | 'too-large' | 'read-error';
export type ReferrerConfidence = 'high' | 'medium' | 'low';
export type BindingDisabledReason = 'user_paused' | 'category_deleted' | 'superseded';

export interface AiAppDescriptor {
  id: string;
  name: string;
  shortCode: string; // 2-letter crisp badge code (e.g. DS, GP, CL, GM, DB, KM, QW, YB, WX, QQ)
  kind: SourceKind;
  brandColor: string;
  packages: string[];
  authorities: {
    verified: string[];
    heuristic: string[];
  };
  urlPatterns: string[]; // regex sources with named or group 1 conversation id
  titleHints: string[];
}

export interface SemanticCoverMeta {
  accentColor: string;
  bgTone: 'light' | 'dark' | 'tinted';
  heading: string;
  summary: string;
  features: Array<'Chart' | 'Canvas' | 'SVG' | 'Math' | 'Table' | 'Interactive' | 'Code' | 'Form'>;
  layoutHint: 'article' | 'dashboard' | 'app' | 'slides' | 'snippet';
}

export interface HtmlDocument {
  id: string;
  title: string;
  fileName: string;
  format?: DocumentFormat; // defaults to 'html' for legacy records
  mimeType?: string;
  pageCount?: number; // cached page count for PDF documents
  categoryId: string; // 'inbox' is the built-in uncategorized bucket
  sourceAppId: string; // canonical id from aiRegistry (e.g. 'deepseek', 'chatgpt', 'unknown')
  sourceAppName: string;
  sourceUrl?: string; // original shared/fetched webpage URL when imported from a link
  relayAppId?: string; // e.g. 'wechat' | 'qq' | 'browser' when relayed
  conversationKey?: string;
  conversationTitle?: string;
  bindingId?: string;
  bindingLevel?: BindingLevel;
  sizeBytes: number;
  contentHash: string;
  encoding: string;
  isMhtml: boolean;
  isFragment: boolean;
  version: number;
  parentDocId?: string;
  nativeRelPath?: string; // Android: docs/<id>/raw.bin
  nativeAbsPath?: string;
  starred: boolean;
  sortOrder?: number;
  excerpt: string;
  cover: SemanticCoverMeta;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
}

export interface HtmlContentRecord {
  docId: string;
  rawHtml?: string; // stored in IDB on Web/PWA; omitted on Android (source of truth is native vault)
  rawBinary?: ArrayBuffer; // PDF / DOC / DOCX binary cached in IDB on Web/PWA (omitted on Android)
  rawBase64?: string; // JSON backup transport for binary documents
  renderedHtml?: string; // cached converted HTML for DOC / DOCX for instant reopening
  searchText: string;
}

export interface Category {
  id: string;
  name: string;
  icon: string; // lucide icon key or emoji
  color: string;
  coverImage?: string; // compressed offline data URL (webp/jpeg/png)
  sortOrder: number;
  isSystem?: boolean; // true for 'inbox'
  createdAt: number;
}

export interface AiConversationBinding {
  id: string;
  appId: string;
  appName: string;
  categoryId: string;
  level: BindingLevel;
  label: string; // user-facing conversation/rule name
  conversationKey?: string; // L1
  titleKeywords?: string[]; // L2
  filenamePattern?: string; // L2
  urlContains?: string; // L2
  isActive: boolean; // L3 active session (at most 1 per appId)
  enabled: boolean;
  disabledReason?: BindingDisabledReason;
  hitCount: number;
  lastMatchedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface NativeIncomingEnvelope {
  captureId: string;
  receivedAt: number;
  action: 'VIEW' | 'SEND' | 'SEND_MULTIPLE' | 'FILE' | 'PASTE' | 'SIMULATOR';
  nativeAbsPath?: string;
  nativeRelPath?: string;
  byteLength: number;
  sha256?: string;
  mimeType?: string;
  displayName?: string;
  originalUri?: string;
  uriAuthority?: string;
  uriPath?: string;
  referrerPackage?: string;
  referrerConfidence: ReferrerConfidence;
  extraTitle?: string;
  extraSubject?: string;
  extraText?: string;
  extraHtmlText?: string;
  sharedUrl?: string;
  detectedFormat?: DocumentFormat;
  sniffVerdict: SniffVerdict;
}

export interface IncomingHtmlPayload {
  captureId: string;
  receivedAt: number;
  action: NativeIncomingEnvelope['action'];
  rawBytes?: Uint8Array;
  rawText?: string;
  contentHashHint?: string;
  detectedFormat?: DocumentFormat;
  nativeAbsPath?: string;
  nativeRelPath?: string;
  byteLength?: number;
  mimeType?: string;
  displayName?: string;
  originalUri?: string;
  uriAuthority?: string;
  uriPath?: string;
  referrerPackage?: string;
  referrerConfidence?: ReferrerConfidence;
  extraTitle?: string;
  extraSubject?: string;
  extraText?: string;
  extraHtmlText?: string;
  sharedUrl?: string;
  sourceUrl?: string;
  explicitAppId?: string; // used by manual import or simulator
  explicitRelayAppId?: string;
  explicitConversationTitle?: string;
  explicitConversationKey?: string;
  targetCategoryId?: string; // optional explicit category for in-app paste/file import
  skipClassifyPrompt?: boolean;
}

export interface ConversationFingerprint {
  appId: string;
  appName: string;
  relayAppId?: string;
  conversationKey?: string;
  conversationTitle?: string;
  filenamePattern?: string;
  keywords: string[];
  extractedUrl?: string;
  confidence: ReferrerConfidence;
  signals: string[];
}

export interface BindingMatchResult {
  matched: boolean;
  binding?: AiConversationBinding;
  level?: BindingLevel;
  reason: string;
  fingerprint: ConversationFingerprint;
}

export interface AutoSaveEvent {
  eventId: string;
  docId: string;
  docTitle: string;
  categoryId: string;
  categoryName: string;
  appId: string;
  appName: string;
  bindingId: string;
  bindingLevel: BindingLevel;
  bindingLabel: string;
  isVersionUpdate: boolean;
  version: number;
  createdAt: number;
}

export interface PendingClassifyPrompt {
  docId: string;
  fingerprint: ConversationFingerprint;
  suggestedLevel: BindingLevel;
  suggestedLabel: string;
  isDuplicate: boolean;
  isVersionUpdate: boolean;
}

export interface AppSettings {
  scheme: ThemeScheme;
  colorMode: ColorMode;
  securityMode: SecurityMode;
  defaultViewport: ViewportMode;
  fallbackAliasEnabled: boolean;
  homePrimaryView: HomePrimaryView;
  hideReaderFloatingTool?: boolean;
  docSortMode?: DocSortMode;
  docRenderMode?: DocRenderMode;
}

export interface SimulatorScenario {
  id: string;
  title: string;
  description: string;
  appId: string;
  relayAppId?: string;
  badge: string;
  payload: Omit<IncomingHtmlPayload, 'captureId' | 'receivedAt'>;
}

export interface AppState {
  ready: boolean;
  isNativeAndroid: boolean;
  documents: HtmlDocument[];
  categories: Category[];
  bindings: AiConversationBinding[];
  settings: AppSettings;
  activeDocId: string | null;
  activeDocFormat: DocumentFormat | null;
  activeDocHtml: string | null;
  activeDocNormalizedHtml: string | null;
  activeDocBytes: Uint8Array | null;
  activeDocLoading: boolean;
  searchQuery: string;
  selectedCategoryId: string | null; // null = all
  selectedAppId: string | null; // null = all
  onlyStarred: boolean;
  filteredDocuments: HtmlDocument[];
  pendingClassify: PendingClassifyPrompt | null;
  lastAutoSaveEvent: AutoSaveEvent | null;
  lastNotice: { id: string; text: string; tone: 'info' | 'success' | 'warning' | 'error' } | null;
  simulatorOpen: boolean;
  backupModalOpen: boolean;
  guideModalOpen: boolean;
  importingUrl: string | null;
}

export interface ClassifyAndBindInput {
  docId: string;
  categoryId: string;
  createBinding: boolean;
  bindingLevel?: BindingLevel;
  bindingLabel?: string;
  titleKeywords?: string[];
  filenamePattern?: string;
}

export interface CreateBindingInput {
  appId: string;
  categoryId: string;
  level: BindingLevel;
  label: string;
  conversationKey?: string;
  titleKeywords?: string[];
  filenamePattern?: string;
  urlContains?: string;
}

export interface AppActions {
  // Navigation & viewing
  openDocument: (docId: string) => Promise<void>;
  closeDocument: () => void;
  setSearchQuery: (q: string) => void;
  setSelectedCategoryId: (categoryId: string | null) => void;
  setSelectedAppId: (appId: string | null) => void;
  setOnlyStarred: (starred: boolean) => void;

  // Incoming capture & auto-bind
  ingestIncoming: (payload: IncomingHtmlPayload) => Promise<{ docId: string; autoMatched: boolean; match: BindingMatchResult } | null>;
  classifyIncomingDoc: (input: ClassifyAndBindInput) => Promise<void>;
  dismissPendingClassify: () => void;
  undoLastAutoSave: () => Promise<void>;
  dismissAutoSaveEvent: () => void;
  reassignDocumentCategory: (docId: string, categoryId: string) => Promise<void>;

  // Document CRUD
  importLocalFiles: (files: FileList | File[], categoryId?: string) => Promise<void>;
  importRawHtml: (html: string, title?: string, appId?: string, categoryId?: string) => Promise<boolean>;
  importFromUrl: (
    url: string,
    options?: { categoryId?: string; titleHint?: string; sourceAppHint?: string }
  ) => Promise<boolean>;
  cancelUrlImport: () => Promise<void>;
  importFromClipboard: (categoryId?: string) => Promise<'imported' | 'empty' | 'not-html' | 'denied' | 'fetch-failed'>;
  toggleStar: (docId: string) => Promise<void>;
  renameDocument: (docId: string, title: string) => Promise<void>;
  reorderDocuments: (orderedDocIds: string[]) => Promise<void>;
  deleteDocument: (docId: string) => Promise<void>;
  batchMoveDocuments: (docIds: string[], categoryId: string) => Promise<void>;
  batchDeleteDocuments: (docIds: string[]) => Promise<void>;
  exportDocumentHtml: (docId: string) => Promise<void>;
  openDocumentWithExternalApp: (docId: string) => Promise<void>;

  // Categories CRUD
  createCategory: (name: string, color: string, icon?: string, coverImage?: string) => Promise<Category>;
  updateCategory: (
    id: string,
    patch: Partial<Pick<Category, 'name' | 'color' | 'icon' | 'coverImage'>>
  ) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  batchDeleteCategories: (ids: string[]) => Promise<void>;

  // AI Conversation Bindings CRUD
  createBinding: (input: CreateBindingInput) => Promise<AiConversationBinding>;
  updateBinding: (id: string, patch: Partial<AiConversationBinding>) => Promise<void>;
  toggleBindingEnabled: (id: string) => Promise<void>;
  deleteBinding: (id: string) => Promise<void>;
  setActiveSessionBinding: (appId: string, categoryId: string | null, label?: string) => Promise<void>;

  // Settings & modals
  setScheme: (scheme: ThemeScheme) => Promise<void>;
  setColorMode: (mode: ColorMode) => Promise<void>;
  setSecurityMode: (mode: SecurityMode) => Promise<void>;
  setDefaultViewport: (mode: ViewportMode) => Promise<void>;
  setFallbackAliasEnabled: (enabled: boolean) => Promise<void>;
  setHomePrimaryView: (view: HomePrimaryView) => Promise<void>;
  setDocSortMode: (mode: DocSortMode) => Promise<void>;
  setDocRenderMode: (mode: DocRenderMode) => Promise<void>;
  setHideReaderFloatingTool: (hidden: boolean) => Promise<void>;
  setSimulatorOpen: (open: boolean) => void;
  setBackupModalOpen: (open: boolean) => void;
  setGuideModalOpen: (open: boolean) => void;
  runSimulatorScenario: (scenarioId: string) => Promise<BindingMatchResult | null>;
  exportLibraryJson: () => Promise<string>;
  importLibraryJson: (jsonText: string, mode: 'merge' | 'replace') => Promise<{ docs: number; categories: number; bindings: number }>;
  dismissNotice: () => void;
}

export interface AppController {
  state: AppState;
  actions: AppActions;
  scenarios: SimulatorScenario[];
}

export interface SchemeViewProps {
  controller: AppController;
}
