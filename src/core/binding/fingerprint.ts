import type {
  AiAppDescriptor,
  ConversationFingerprint,
  IncomingHtmlPayload,
  ReferrerConfidence,
} from '../types';
import {
  AI_APP_REGISTRY,
  getAppDescriptor,
  isRelayKind,
  isSystemChooserPackage,
  normalizeAppId,
} from './aiRegistry';

export interface DocumentFingerprintContext {
  /** Extracted plain text from PDF / DOC / DOCX (head + tail scanned for URLs & AI watermarks). */
  plainText?: string;
  /** Document metadata properties (PDF Author/Creator/Producer/Subject/Keywords, DOCX core/app.xml, DOC SummaryInfo). */
  metadataText?: string;
  /** Converted/rendered HTML for DOC / DOCX (for hyperlinks and disguised-HTML meta tags). */
  renderedHtml?: string;
}

const HEAD_SLICE_LIMIT = 32 * 1024;
const TAIL_SLICE_LIMIT = 4 * 1024;
const PLAIN_URL_HEAD_LIMIT = 16 * 1024;
const PLAIN_WATERMARK_SLICE = 2 * 1024;
const MAX_LINE_SCAN_LEN = 2048;

const TRACKING_QUERY_KEYS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'spm',
  'fbclid',
  'gclid',
  'ref',
  'from',
]);

const GENERIC_NAMES = new Set([
  'index',
  'export',
  'download',
  'answer',
  'output',
  'chat',
  'share',
  'page',
  'document',
  'untitled',
  'file',
  'temp',
  'tmp',
  'html',
  'pdf',
  'doc',
  'docx',
  'webpage',
  '网页',
  '未命名',
  '新标签页',
]);

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'this',
  'that',
  'html',
  'htm',
  'mhtml',
  'pdf',
  'doc',
  'docx',
  'page',
  'chat',
  'share',
  'export',
  'file',
  'copy',
  '一个',
  '关于',
  '如何',
  '什么',
  '指南',
  '总结',
  '网页',
  '副本',
]);

const AI_APPS = AI_APP_REGISTRY.filter((app) => app.kind === 'ai');

// Export/attachment download CDN hosts safe to match inside document body text (not general marketing/research sites)
const AI_CONTENT_DOWNLOAD_HOSTS: ReadonlyArray<{ appId: string; hosts: readonly string[]; pathPrefix?: string }> = [
  { appId: 'chatgpt', hosts: ['oaiusercontent.com'] },
  { appId: 'claude', hosts: ['claudeusercontent.com'] },
];

const AI_HOST_DOMAINS: ReadonlyArray<{ appId: string; hosts: readonly string[]; pathPrefix?: string }> = [
  { appId: 'deepseek', hosts: ['chat.deepseek.com', 'deepseek.com'] },
  { appId: 'chatgpt', hosts: ['chatgpt.com', 'chat.openai.com', 'oaiusercontent.com', 'openai.com'] },
  { appId: 'claude', hosts: ['claude.ai', 'claude.site', 'claudeusercontent.com', 'anthropic.com'] },
  { appId: 'gemini', hosts: ['gemini.google.com', 'bard.google.com'] },
  { appId: 'gemini', hosts: ['g.co'], pathPrefix: '/gemini' },
  { appId: 'doubao', hosts: ['doubao.com'] },
  { appId: 'kimi', hosts: ['kimi.moonshot.cn', 'kimi.com', 'kimi.ai', 'moonshot.cn'] },
  {
    appId: 'tongyi',
    hosts: [
      'tongyi.aliyun.com',
      'qianwen.aliyun.com',
      'qianwen.com',
      'chat.qwen.ai',
      'chat.qwenlm.ai',
      'qwen.ai',
      'tongyi.com',
    ],
  },
  {
    appId: 'yuanbao',
    hosts: ['yuanbao.tencent.com', 'yb.tencent.com', 'yuanbao.qq.com', 'hunyuan.tencent.com'],
  },
  { appId: 'wenxin', hosts: ['yiyan.baidu.com', 'wenxiaoyan.baidu.com'] },
  { appId: 'poe', hosts: ['poe.com'] },
  { appId: 'perplexity', hosts: ['perplexity.ai'] },
];

const AI_FOLDER_NAMES: ReadonlyMap<string, string> = new Map([
  ['deepseek', 'deepseek'],
  ['chatgpt', 'chatgpt'],
  ['openai', 'chatgpt'],
  ['claude', 'claude'],
  ['anthropic', 'claude'],
  ['gemini', 'gemini'],
  ['doubao', 'doubao'],
  ['豆包', 'doubao'],
  ['kimi', 'kimi'],
  ['moonshot', 'kimi'],
  ['tongyi', 'tongyi'],
  ['qianwen', 'tongyi'],
  ['qwen', 'tongyi'],
  ['通义', 'tongyi'],
  ['通义千问', 'tongyi'],
  ['千问', 'tongyi'],
  ['yuanbao', 'yuanbao'],
  ['hunyuan', 'yuanbao'],
  ['元宝', 'yuanbao'],
  ['腾讯元宝', 'yuanbao'],
  ['wenxin', 'wenxin'],
  ['wenxiaoyan', 'wenxin'],
  ['yiyan', 'wenxin'],
  ['文小言', 'wenxin'],
  ['文心一言', 'wenxin'],
  ['poe', 'poe'],
  ['perplexity', 'perplexity'],
]);

const WATERMARK_BRAND_TOKENS: ReadonlyArray<{ appId: string; pattern: string }> = [
  { appId: 'deepseek', pattern: 'deepseek' },
  { appId: 'chatgpt', pattern: 'chatgpt|openai' },
  { appId: 'claude', pattern: 'claude|anthropic' },
  { appId: 'gemini', pattern: 'gemini' },
  { appId: 'doubao', pattern: '豆包|doubao' },
  { appId: 'kimi', pattern: 'kimi|moonshot' },
  { appId: 'tongyi', pattern: '通义千问|qwen|tongyi|qianwen' },
  { appId: 'yuanbao', pattern: '腾讯元宝|yuanbao|hunyuan' },
  { appId: 'wenxin', pattern: '文小言|文心一言|文心大模型|yiyan|wenxiaoyan' },
  { appId: 'poe', pattern: 'poe' },
  { appId: 'perplexity', pattern: 'perplexity' },
];

const WATERMARK_RULES: ReadonlyArray<{ appId: string; res: readonly RegExp[] }> =
  WATERMARK_BRAND_TOKENS.map(({ appId, pattern }) => ({
    appId,
    res: [
      new RegExp(
        `(?:本内容由|以上内容由|内容由|文档由|报告由|回答由|本文由|生成自|导出自|分享自|整理自|来自)\\s*(?:${pattern})(?![a-z0-9])`,
        'i'
      ),
      new RegExp(
        `(?:^|[\\n\\r。！？；：:—–-])\\s*(?:${pattern})\\s*(?:AI\\s*)?(?:智能助手|助手|大模型)?\\s*(?:生成|导出|整理|创作|出品)(?:[\\s，,。！!；;\\n\\r]|$)`,
        'i'
      ),
      new RegExp(
        `(?:generated|created|exported|written|powered|shared)\\s+by\\s+(?:${pattern})(?![a-z0-9])`,
        'i'
      ),
      new RegExp(`【\\s*(?:${pattern})(?:\\s*AI)?\\s*】`, 'i'),
    ],
  }));

// Distinct filename/title brand tokens safe for boundary-anchored attribution (excludes ambiguous words like 元宝/豆包/通义/千问/poe in prose)
const FILENAME_BRAND_SPECS: ReadonlyArray<{
  appId: string;
  /** Safe as prefix (even directly before CJK doc nouns like "DeepSeek总结.pdf") or delimited/bracketed suffix */
  unambiguous: readonly string[];
  /** Only safe when standalone or delimited/bracketed (e.g. "报告-元宝", "报告（豆包）", "豆包_周报") */
  delimitedOnly?: readonly string[];
}> = [
  { appId: 'deepseek', unambiguous: ['deepseek'] },
  { appId: 'chatgpt', unambiguous: ['chatgpt', 'openai'] },
  { appId: 'claude', unambiguous: ['claude', 'anthropic'] },
  { appId: 'gemini', unambiguous: ['gemini'] },
  { appId: 'doubao', unambiguous: ['doubao'], delimitedOnly: ['豆包'] },
  { appId: 'kimi', unambiguous: ['kimi', 'moonshot'] },
  { appId: 'tongyi', unambiguous: ['通义千问', 'qwen', 'tongyi', 'qianwen'], delimitedOnly: ['千问'] },
  { appId: 'yuanbao', unambiguous: ['腾讯元宝', 'yuanbao', 'hunyuan'], delimitedOnly: ['元宝'] },
  { appId: 'wenxin', unambiguous: ['文小言', '文心一言', 'wenxiaoyan', 'yiyan'] },
  { appId: 'poe', unambiguous: [], delimitedOnly: ['poe'] },
  { appId: 'perplexity', unambiguous: [], delimitedOnly: ['perplexity'] },
];

const TITLE_ATTRIBUTION_RULES: ReadonlyArray<{ appId: string; res: readonly RegExp[] }> =
  FILENAME_BRAND_SPECS.map(({ appId, unambiguous, delimitedOnly = [] }) => {
    const all = [...unambiguous, ...delimitedOnly]
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    return {
      appId,
      res: [
        new RegExp(`(?:[-–—|·•_]\\s*(?:${all}))\\s*$`, 'i'),
        new RegExp(`[（(【\\[]\\s*(?:${all})(?:\\s*AI)?\\s*[）)】\\]]`, 'i'),
        new RegExp(`(?:^|\\s)(?:by|from|来自|由)\\s*(?:${all})(?![a-z0-9])`, 'i'),
      ],
    };
  });

const TITLE_SUFFIX_RE =
  /\s*(?:[-–—|·•]\s*(?:DeepSeek|ChatGPT|OpenAI|Claude|Anthropic|Gemini|豆包|Doubao|Kimi|Moonshot|通义千问|千问|Qwen|腾讯元宝|元宝|文小言|文心一言|Poe|Perplexity))+\s*$/i;

const META_CONV_RE =
  /<meta\b[^>]*\b(?:name|property)=["'](?:x-conversation-id|ai-vault-conversation|conversation-id|chat-id)["'][^>]*\bcontent=["']([^"']{6,120})["'][^>]*>/i;

const META_CONV_REV_RE =
  /<meta\b[^>]*\bcontent=["']([^"']{6,120})["'][^>]*\b(?:name|property)=["'](?:x-conversation-id|ai-vault-conversation|conversation-id|chat-id)["'][^>]*>/i;

const DATA_CONV_RE =
  /\bdata-(?:conversation|chat|thread)-id=["']([^"']{6,120})["']/i;

const COMMENT_CONV_RE =
  /<!--[^>]*\bai-vault\b[^>]*\bconversation\s*=\s*([a-zA-Z0-9._:-]{6,120})[^>]*-->/i;

const URI_PATH_CONV_RE =
  /\/(?:chat|session|conv|conversation|thread|c|share)\/([a-f0-9-]{16,}|[a-zA-Z0-9_-]{12,})(?:\/|$)/i;

const URL_EXTRACT_RE = /https?:\/\/[^\s"'<>)\]]{6,512}/gi;

const PURE_DIGITS_OR_DATE_RE = /^\d{1,12}$/;
const UUID_ONLY_STEM_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

interface UrlMatch {
  appId: string;
  namespace: string;
  id: string;
  cleanUrl: string;
}

function isAsciiAlphaNumCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

function containsWholeAsciiWord(lowerText: string, lowerToken: string): boolean {
  if (!lowerText || !lowerToken) return false;
  let fromIndex = 0;
  while (fromIndex <= lowerText.length - lowerToken.length) {
    const idx = lowerText.indexOf(lowerToken, fromIndex);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || !isAsciiAlphaNumCode(lowerText.charCodeAt(idx - 1));
    const afterIdx = idx + lowerToken.length;
    const afterOk =
      afterIdx >= lowerText.length || !isAsciiAlphaNumCode(lowerText.charCodeAt(afterIdx));
    if (beforeOk && afterOk) return true;
    fromIndex = idx + 1;
  }
  return false;
}

function matchesHintSafely(lowerText: string, hint: string): boolean {
  const lowerHint = hint.toLowerCase();
  if (!lowerHint || lowerHint.length < 2) return false;
  if (/[\u4e00-\u9fff]/.test(lowerHint)) {
    return lowerText.includes(lowerHint);
  }
  return containsWholeAsciiWord(lowerText, lowerHint);
}

function getScanSlices(html: string): { head: string; tail: string; commentAndMetaText: string } {
  if (!html) return { head: '', tail: '', commentAndMetaText: '' };
  const head = html.slice(0, HEAD_SLICE_LIMIT);
  const tail = html.length > HEAD_SLICE_LIMIT + TAIL_SLICE_LIMIT ? html.slice(-TAIL_SLICE_LIMIT) : '';

  const parts: string[] = [];
  const metaMatches = head.match(/<meta\b[^>]{0,600}>/gi);
  if (metaMatches) parts.push(...metaMatches);

  const linkMatches = head.match(/<link\b[^>]*\brel=["']canonical["'][^>]{0,600}>/gi);
  if (linkMatches) parts.push(...linkMatches);

  const commentMatches = `${head.slice(0, 4096)}\n${tail}`.match(/<!--[\s\S]{0,600}?-->/g);
  if (commentMatches) parts.push(...commentMatches);

  const footerMatch = (tail || head).match(/<footer\b[^>]*>[\s\S]{0,1200}?<\/footer>/i);
  if (footerMatch) parts.push(footerMatch[0]);

  const anchorHrefMatches = `${head.slice(0, 8192)}\n${tail}`.match(/href=["']https?:\/\/[^"']{6,300}["']/gi);
  if (anchorHrefMatches) parts.push(...anchorHrefMatches);

  return { head, tail, commentAndMetaText: parts.join('\n') };
}

function cleanUrlString(raw: string): string {
  const trimmed = raw.slice(0, MAX_LINE_SCAN_LEN).replace(/[.,;!?]+$/, '');
  try {
    const parsed = new URL(trimmed);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_KEYS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function extractUrls(text?: string, limit = 16 * 1024): string[] {
  if (!text) return [];
  const limited = text.slice(0, limit);
  const found = limited.match(URL_EXTRACT_RE);
  return found ? found.map(cleanUrlString) : [];
}

function inferNamespaceFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('/share/') || lower.includes('shareid=') || lower.includes('/s/')) return 's';
  if (lower.includes('/artifacts/')) return 'art';
  if (lower.includes('/c/')) return 'c';
  if (lower.includes('/chat/')) return 'chat';
  if (lower.includes('/app/')) return 'app';
  if (lower.includes('/search/')) return 'search';
  if (lower.includes('/thread/')) return 'thread';
  return 'id';
}

function matchConversationUrl(url: string, targetAppId?: string): UrlMatch | null {
  const apps = targetAppId
    ? AI_APPS.filter((app) => app.id === targetAppId)
    : AI_APPS;

  for (const app of apps) {
    for (const pattern of app.urlPatterns) {
      const re = new RegExp(pattern, 'i');
      const m = url.match(re);
      const id = m?.[1];
      if (id && !PURE_DIGITS_OR_DATE_RE.test(id)) {
        return {
          appId: app.id,
          namespace: inferNamespaceFromUrl(url),
          id,
          cleanUrl: url,
        };
      }
    }
  }
  return null;
}

function matchAiHostFromUrl(url: string, contentOnly = false): string | undefined {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    const rules = contentOnly ? AI_CONTENT_DOWNLOAD_HOSTS : AI_HOST_DOMAINS;
    for (const rule of rules) {
      const hostMatch = rule.hosts.some((h) => host === h || host.endsWith(`.${h}`));
      if (!hostMatch) continue;
      if (rule.pathPrefix && !path.startsWith(rule.pathPrefix)) continue;
      return rule.appId;
    }
  } catch {
    // Ignore malformed URLs
  }
  return undefined;
}

function normalizeAuthority(authority?: string): string {
  if (!authority) return '';
  // Strip Android multi-user / dual-app / work-profile prefix such as "999@com.deepseek.chat.fileprovider"
  return authority.trim().replace(/^\d+@/, '').toLowerCase();
}

export function matchAppByPackage(pkg?: string): AiAppDescriptor | undefined {
  if (!pkg || isSystemChooserPackage(pkg)) return undefined;
  const lower = pkg.trim().toLowerCase();
  return AI_APP_REGISTRY.find((app) => app.packages.some((p) => p.toLowerCase() === lower));
}

function matchAppByAuthority(authority?: string): { app: AiAppDescriptor; verified: boolean } | undefined {
  const lower = normalizeAuthority(authority);
  if (!lower) return undefined;

  for (const app of AI_APP_REGISTRY) {
    if (app.authorities.verified.some((a) => a.toLowerCase() === lower)) {
      return { app, verified: true };
    }
  }
  for (const app of AI_APP_REGISTRY) {
    if (
      app.packages.some((pkg) => {
        const p = pkg.toLowerCase();
        return lower === p || lower.startsWith(`${p}.`);
      })
    ) {
      return { app, verified: true };
    }
  }
  for (const app of AI_APP_REGISTRY) {
    if (app.authorities.heuristic.some((h) => lower.includes(h.toLowerCase()))) {
      return { app, verified: false };
    }
  }
  return undefined;
}

function isAuthorityContradictingReferrer(authority?: string, referrerPkg?: string): boolean {
  const cleanAuth = normalizeAuthority(authority);
  const cleanPkg = referrerPkg?.trim().toLowerCase() ?? '';
  if (!cleanAuth || !cleanPkg) return false;
  if (!cleanAuth.includes('.')) return false;
  if (cleanAuth === cleanPkg || cleanAuth.startsWith(`${cleanPkg}.`) || cleanAuth.includes(cleanPkg)) {
    return false;
  }
  // Generic OS storage/media/downloads providers never contradict an app referrer
  if (
    cleanAuth.includes('externalstorage') ||
    cleanAuth.includes('providers.downloads') ||
    cleanAuth.includes('providers.media') ||
    cleanAuth.includes('documentsui')
  ) {
    return false;
  }
  return true;
}

function safeDecodeUri(input?: string): string {
  if (!input) return '';
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function matchAiFromUriPath(uriPath?: string, originalUri?: string): string | undefined {
  const rawPool = [safeDecodeUri(uriPath), safeDecodeUri(originalUri)].filter(Boolean);
  for (const raw of rawPool) {
    const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
    const segments = withoutScheme.split(/[/\\:]+/).filter(Boolean);
    // Inspect directory segments first (all except last), then check full segments for package names
    const dirSegments = segments.length > 1 ? segments.slice(0, -1) : [];
    for (const seg of dirSegments) {
      const cleaned = seg.trim().toLowerCase();
      if (!cleaned) continue;
      const pkgHit = matchAppByPackage(cleaned);
      if (pkgHit && pkgHit.kind === 'ai') return pkgHit.id;
      const folderHit = AI_FOLDER_NAMES.get(cleaned);
      if (folderHit) return folderHit;
    }
  }
  return undefined;
}

function matchAiBrandInText(text?: string): string | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase();
  for (const app of AI_APPS) {
    if (app.titleHints.some((hint) => matchesHintSafely(lower, hint))) {
      return app.id;
    }
  }
  return undefined;
}

function matchAiDomainInText(lowerText: string): string | undefined {
  if (!lowerText) return undefined;
  for (const rule of AI_HOST_DOMAINS) {
    if (rule.pathPrefix) {
      if (rule.hosts.some((h) => lowerText.includes(`${h}${rule.pathPrefix}`))) {
        return rule.appId;
      }
      continue;
    }
    if (rule.hosts.some((h) => lowerText.includes(h))) {
      return rule.appId;
    }
  }
  return undefined;
}

function matchAiFromMetadata(metadataText?: string): string | undefined {
  if (!metadataText) return undefined;
  const lower = metadataText.toLowerCase();
  return matchAiDomainInText(lower) ?? matchAiBrandInText(metadataText);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchAiFromFilename(fileName?: string): string | undefined {
  if (!fileName) return undefined;
  const stem = fileName
    .replace(/^.*[\\/]/, '')
    .replace(/\.(?:x?html?|mhtml?|svg|pdf|docx?|docm|txt)(?:\.\d+)?$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .trim();
  if (!stem) return undefined;
  const lower = stem.toLowerCase();

  for (const spec of FILENAME_BRAND_SPECS) {
    for (const token of spec.unambiguous) {
      const t = token.toLowerCase();
      const esc = escapeRegExp(t);
      const isAscii = /^[a-z0-9]+$/.test(t);
      // 1. Exact match or prefix (allows "DeepSeek总结", "Kimi会议纪要", "deepseek_2026")
      if (lower === t) return spec.appId;
      if (lower.startsWith(t)) {
        const nextChar = lower.charCodeAt(t.length);
        if (!isAscii || !isAsciiAlphaNumCode(nextChar)) {
          return spec.appId;
        }
      }
      // 2. Delimited suffix or bracketed brand tag (e.g. "2026周报-腾讯元宝", "项目方案（通义千问）", "我的报告_DeepSeek")
      if (new RegExp(`(?:[-_\\s·•|—–]|^)${esc}(?:[-_\\s·•|—–]*\\d*)?$`, 'i').test(lower)) {
        return spec.appId;
      }
      if (new RegExp(`[（(【\\[]\\s*${esc}(?:\\s*ai)?\\s*[）)】\\]]`, 'i').test(lower)) {
        return spec.appId;
      }
    }

    for (const token of spec.delimitedOnly ?? []) {
      const t = token.toLowerCase();
      const esc = escapeRegExp(t);
      // Strict standalone / bracketed / explicit suffix attribution only (blocks "金元宝饺子", "粘豆包", "PoE 交换机选型", "Perplexity_in_Language_Models")
      if (lower === t) return spec.appId;
      if (new RegExp(`[-_·•|—–]${esc}(?:[-_]?\\d+)?$`, 'i').test(lower)) return spec.appId;
      if (new RegExp(`[（(【\\[]\\s*${esc}(?:\\s*ai)?\\s*[）)】\\]]`, 'i').test(lower)) {
        return spec.appId;
      }
    }
  }
  return undefined;
}

function matchAiFromTitle(title?: string): string | undefined {
  if (!title) return undefined;
  const trimmed = title.trim();
  if (!trimmed) return undefined;
  for (const rule of TITLE_ATTRIBUTION_RULES) {
    if (rule.res.some((re) => re.test(trimmed))) {
      return rule.appId;
    }
  }
  return undefined;
}

function matchAiFromWatermark(text?: string): string | undefined {
  if (!text) return undefined;
  for (const rule of WATERMARK_RULES) {
    if (rule.res.some((re) => re.test(text))) {
      return rule.appId;
    }
  }
  return undefined;
}

interface OriginSignalInput {
  intentUrls: string[];
  contentUrls: string[];
  metaAndComments: string;
  metadataText?: string;
  uriPath?: string;
  originalUri?: string;
  fileName?: string;
  titleCandidates: Array<string | undefined>;
  watermarkText?: string;
}

function detectOriginAiFromSignals(
  input: OriginSignalInput
): { appId: string; signal: string; confidence: ReferrerConfidence } | null {
  const allUrls = [...input.intentUrls, ...input.contentUrls];

  // 1. Exact conversation URL match (intent or content)
  for (const url of allUrls) {
    const hit = matchConversationUrl(url);
    if (hit) {
      return { appId: hit.appId, signal: `url:${hit.appId}`, confidence: 'medium' };
    }
  }

  // 2a. Known AI host URL match on direct intent/source URLs (e.g. files.oaiusercontent.com, gemini.google.com/download/...)
  for (const url of input.intentUrls) {
    const hostAppId = matchAiHostFromUrl(url, false);
    if (hostAppId) {
      return { appId: hostAppId, signal: `url-host:${hostAppId}`, confidence: 'medium' };
    }
  }

  // 2b. Content body URLs only match explicit export/attachment CDN hosts (never general openai.com/research citations)
  for (const url of input.contentUrls) {
    const hostAppId = matchAiHostFromUrl(url, true);
    if (hostAppId) {
      return { appId: hostAppId, signal: `content-cdn:${hostAppId}`, confidence: 'medium' };
    }
  }

  // 3. HTML <meta> / canonical / comments / footer
  const lowerMeta = input.metaAndComments.toLowerCase();
  if (lowerMeta) {
    const metaDomainHit = matchAiDomainInText(lowerMeta);
    if (metaDomainHit) {
      return { appId: metaDomainHit, signal: `html-domain:${metaDomainHit}`, confidence: 'medium' };
    }
    const metaBrandHit = matchAiBrandInText(input.metaAndComments);
    if (metaBrandHit) {
      return { appId: metaBrandHit, signal: `html-meta:${metaBrandHit}`, confidence: 'low' };
    }
  }

  // 4. Binary document generator metadata (PDF Author/Creator/Producer, DOCX creator/Application/Company)
  const docMetaHit = matchAiFromMetadata(input.metadataText);
  if (docMetaHit) {
    return { appId: docMetaHit, signal: `doc-meta:${docMetaHit}`, confidence: 'medium' };
  }

  // 5. URI directory path segments (e.g. /Download/DeepSeek/report.docx or /Android/data/com.larus.nova/...)
  const uriPathHit = matchAiFromUriPath(input.uriPath, input.originalUri);
  if (uriPathHit) {
    return { appId: uriPathHit, signal: `uri-dir:${uriPathHit}`, confidence: 'medium' };
  }

  // 6. Filename brand attribution (prefix / delimited suffix / bracketed brand tag)
  const fileHit = matchAiFromFilename(input.fileName);
  if (fileHit) {
    return { appId: fileHit, signal: `filename:${fileHit}`, confidence: 'low' };
  }

  // 7. Explicit attribution in title candidates (suffix / bracketed brand / "by <AI>")
  for (const candidate of input.titleCandidates) {
    const titleHit = matchAiFromTitle(candidate);
    if (titleHit) {
      return { appId: titleHit, signal: `title:${titleHit}`, confidence: 'low' };
    }
  }

  // 8. Explicit AI generation watermark in extraText or document head/tail plain text
  const watermarkHit = matchAiFromWatermark(input.watermarkText);
  if (watermarkHit) {
    return { appId: watermarkHit, signal: `watermark:${watermarkHit}`, confidence: 'low' };
  }

  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function normalizeFilenamePattern(displayName?: string): string | undefined {
  if (!displayName) return undefined;
  let stem = displayName
    .replace(/^.*[\\/]/, '')
    .replace(/\.(?:x?html?|mhtml?|svg|pdf|docx?|txt)(?:\.\d+)?$/i, '')
    .trim();

  if (!stem || UUID_ONLY_STEM_RE.test(stem)) return undefined;

  stem = stem
    .replace(/\s*\(\d+\)\s*$/g, '')
    .replace(/(?:[_-](?:copy|副本|\d{1,3}))$/gi, '')
    .replace(/20\d{2}[-_]?\d{2}[-_]?\d{2}(?:[-_T]?\d{6})?/g, '')
    .replace(/[a-f0-9]{8,}/gi, '')
    .replace(/[_-\s]{2,}/g, '_')
    .replace(/^[_-\s]+|[_-\s]+$/g, '');

  if (!stem || stem.length < 2) return undefined;
  const lower = stem.toLowerCase();
  if (GENERIC_NAMES.has(lower) || PURE_DIGITS_OR_DATE_RE.test(stem)) return undefined;
  return stem.slice(0, 60);
}

function cleanTitleCandidate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = stripTags(raw).replace(TITLE_SUFFIX_RE, '').trim();
  if (!cleaned || cleaned.length < 2) return undefined;
  if (GENERIC_NAMES.has(cleaned.toLowerCase())) return undefined;
  return cleaned.slice(0, 80);
}

function extractTitle(
  payload: IncomingHtmlPayload,
  headSlice: string,
  docTitle?: string,
  filenamePattern?: string
): string | undefined {
  const candidates: Array<string | undefined> = [
    payload.explicitConversationTitle,
    payload.extraTitle,
    payload.extraSubject,
    docTitle,
  ];

  const titleTag = headSlice.match(/<title\b[^>]*>([\s\S]{1,300}?)<\/title>/i)?.[1];
  if (titleTag) candidates.push(titleTag);

  const h1Tag = headSlice.match(/<h1\b[^>]*>([\s\S]{1,300}?)<\/h1>/i)?.[1];
  if (h1Tag) candidates.push(h1Tag);

  candidates.push(filenamePattern);

  for (const candidate of candidates) {
    const cleaned = cleanTitleCandidate(candidate);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function extractKeywords(title?: string, filenamePattern?: string): string[] {
  const raw = `${title ?? ''} ${filenamePattern ?? ''}`;
  const tokens = raw.split(/[\s,，。；;：:、/|\\_()（）[\]【】{}<>'"!?！？·•\-—–]+/);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const token of tokens) {
    const word = token.trim();
    if (!word) continue;
    const lower = word.toLowerCase();
    if (seen.has(lower) || STOP_WORDS.has(lower) || PURE_DIGITS_OR_DATE_RE.test(word)) continue;
    const hasCjk = /[\u4e00-\u9fff]/.test(word);
    if (hasCjk ? word.length < 2 : word.length < 3) continue;
    seen.add(lower);
    out.push(word);
    if (out.length >= 8) break;
  }
  return out;
}

function extractMetaConversationId(head: string): { id: string; source: string } | null {
  const commentId = head.slice(0, 4096).match(COMMENT_CONV_RE)?.[1]?.trim();
  if (commentId && !PURE_DIGITS_OR_DATE_RE.test(commentId)) {
    return { id: commentId, source: 'html-comment' };
  }

  const metaId = (head.match(META_CONV_RE)?.[1] ?? head.match(META_CONV_REV_RE)?.[1])?.trim();
  if (metaId && !PURE_DIGITS_OR_DATE_RE.test(metaId)) {
    return { id: metaId, source: 'html-meta' };
  }

  const dataId = head.match(DATA_CONV_RE)?.[1]?.trim();
  if (dataId && !PURE_DIGITS_OR_DATE_RE.test(dataId)) {
    return { id: dataId, source: 'html-data-attr' };
  }

  return null;
}

function extractUriDirConversationId(uriPath?: string): string | undefined {
  if (!uriPath) return undefined;
  const lastSlash = uriPath.lastIndexOf('/');
  const dirOnly = lastSlash > 0 ? uriPath.slice(0, lastSlash + 1) : '';
  if (!dirOnly) return undefined;
  const id = dirOnly.match(URI_PATH_CONV_RE)?.[1];
  if (!id || PURE_DIGITS_OR_DATE_RE.test(id)) return undefined;
  return id;
}

function isValidKeyValue(val: string): boolean {
  const trimmed = val.trim();
  if (trimmed.length < 6 || PURE_DIGITS_OR_DATE_RE.test(trimmed)) return false;
  return !GENERIC_NAMES.has(trimmed.toLowerCase());
}

/**
 * Extracts canonical multi-signal conversation fingerprint from incoming HTML / PDF / DOC / DOCX + Android Intent metadata.
 * Strict slice budget (head 32KB + tail 4KB) keeps extraction < 2ms on large documents.
 */
export function resolveFingerprint(
  payload: IncomingHtmlPayload,
  decodedHtml: string,
  docTitle?: string,
  extraDocContext?: DocumentFingerprintContext
): ConversationFingerprint {
  const signals: string[] = [];
  const htmlForScan = decodedHtml || extraDocContext?.renderedHtml || '';
  const { head, tail, commentAndMetaText } = getScanSlices(htmlForScan);

  const plainText = extraDocContext?.plainText ?? '';
  const plainTail =
    plainText.length > PLAIN_URL_HEAD_LIMIT + TAIL_SLICE_LIMIT
      ? plainText.slice(-TAIL_SLICE_LIMIT)
      : '';
  const watermarkParts = [
    payload.extraText,
    plainText.slice(0, PLAIN_WATERMARK_SLICE),
    plainText.length > PLAIN_WATERMARK_SLICE ? plainText.slice(-PLAIN_WATERMARK_SLICE) : '',
  ].filter(Boolean);
  const watermarkText = watermarkParts.join('\n');

  const intentUrls = Array.from(
    new Set([
      ...extractUrls(payload.sourceUrl),
      ...extractUrls(payload.sharedUrl),
      ...extractUrls(payload.extraText),
      ...extractUrls(payload.extraSubject),
      ...extractUrls(payload.originalUri),
      ...extractUrls(payload.extraHtmlText),
    ])
  );
  const docContentUrls = Array.from(
    new Set([
      ...extractUrls(commentAndMetaText),
      ...extractUrls(extraDocContext?.metadataText),
      ...extractUrls(plainText, PLAIN_URL_HEAD_LIMIT),
      ...extractUrls(plainTail, TAIL_SLICE_LIMIT),
    ])
  );
  const allUrls = Array.from(new Set([...intentUrls, ...docContentUrls]));

  const originSignalInput: OriginSignalInput = {
    intentUrls,
    contentUrls: docContentUrls,
    metaAndComments: commentAndMetaText,
    metadataText: extraDocContext?.metadataText,
    uriPath: payload.uriPath,
    originalUri: payload.originalUri,
    fileName: payload.displayName,
    titleCandidates: [payload.extraTitle, payload.extraSubject, docTitle],
    watermarkText,
  };

  // 1. Resolve direct source app & perform relay unwrapping
  let appId = 'unknown';
  let relayAppId: string | undefined;
  let confidence: ReferrerConfidence = payload.referrerConfidence ?? 'low';
  let directAiApp: AiAppDescriptor | undefined;

  const normalizedExplicitId = normalizeAppId(payload.explicitAppId);
  if (normalizedExplicitId) {
    const explicitDesc = getAppDescriptor(normalizedExplicitId);
    if (
      explicitDesc.id === 'unknown' ||
      explicitDesc.id === 'manual' ||
      isRelayKind(explicitDesc.kind)
    ) {
      const origin = detectOriginAiFromSignals(originSignalInput);
      if (origin) {
        appId = origin.appId;
        relayAppId =
          payload.explicitRelayAppId ??
          (isRelayKind(explicitDesc.kind) || explicitDesc.id === 'manual'
            ? explicitDesc.id
            : undefined);
        confidence = origin.confidence;
        signals.push(`explicit-unwrap:${origin.signal}`);
        if (relayAppId) signals.push(`explicit-relay:${relayAppId}`);
      } else {
        appId = explicitDesc.id;
        relayAppId = payload.explicitRelayAppId;
        confidence = 'high';
        signals.push(`explicit-app:${appId}`);
        if (relayAppId) signals.push(`explicit-relay:${relayAppId}`);
      }
    } else {
      appId = explicitDesc.id;
      relayAppId = payload.explicitRelayAppId;
      confidence = 'high';
      signals.push(`explicit-app:${appId}`);
      if (relayAppId) signals.push(`explicit-relay:${relayAppId}`);
      if (explicitDesc.kind === 'ai' && !relayAppId) directAiApp = explicitDesc;
    }
  } else {
    let directApp: AiAppDescriptor | undefined;
    const rawConf: ReferrerConfidence = payload.referrerConfidence ?? 'low';
    const effectiveReferrerPkg =
      payload.referrerPackage && !isSystemChooserPackage(payload.referrerPackage)
        ? payload.referrerPackage
        : undefined;
    const authorityContradicts =
      rawConf !== 'high' &&
      isAuthorityContradictingReferrer(payload.uriAuthority, effectiveReferrerPkg);
    const preferAuthority = rawConf === 'low' || authorityContradicts;

    const tryReferrer = () => {
      if (!effectiveReferrerPkg) return;
      if (authorityContradicts) {
        signals.push('referrer:ignored-contradicted-by-authority');
        return;
      }
      const hit = matchAppByPackage(effectiveReferrerPkg);
      if (hit) {
        directApp = hit;
        confidence = rawConf;
        signals.push(`referrer:${hit.id}${rawConf !== 'high' ? `:${rawConf}` : ''}`);
      }
    };
    const tryAuthority = () => {
      const authHit = matchAppByAuthority(payload.uriAuthority);
      if (authHit) {
        directApp = authHit.app;
        confidence = authHit.verified ? 'high' : 'medium';
        signals.push(`authority:${authHit.app.id}:${authHit.verified ? 'verified' : 'heuristic'}`);
      }
    };

    // Neon P0 #2: When referrerConfidence is low or contradicted by non-generic uriAuthority (e.g. singleTask hot-start), prefer uriAuthority.
    if (preferAuthority) {
      tryAuthority();
      if (!directApp) tryReferrer();
    } else {
      tryReferrer();
      if (!directApp) tryAuthority();
    }

    if (directApp && !isRelayKind(directApp.kind)) {
      appId = directApp.id;
      if (directApp.kind === 'ai') directAiApp = directApp;
    } else {
      if (directApp && isRelayKind(directApp.kind)) {
        relayAppId = directApp.id;
      }
      const origin = detectOriginAiFromSignals(originSignalInput);
      if (origin) {
        appId = origin.appId;
        confidence = origin.confidence;
        signals.push(`relay-unwrap:${origin.signal}`);
      } else if (directApp) {
        appId = directApp.id;
      } else if (effectiveReferrerPkg && !authorityContradicts) {
        appId = effectiveReferrerPkg;
        signals.push(`custom-pkg:${appId}`);
      }
    }
  }

  // 2. Extract exact conversationKey (L1).
  // Neon P0 #5: If direct source is a non-relay AI app, only match that app's own urlPatterns
  // so cross-platform links mentioned in chat text never hijack conversationKey.
  let conversationKey: string | undefined;
  let extractedUrl: string | undefined;

  if (payload.explicitConversationKey && isValidKeyValue(payload.explicitConversationKey)) {
    const rawKey = payload.explicitConversationKey.trim();
    conversationKey = rawKey.includes(':') ? rawKey : `${appId}:id:${rawKey}`;
    signals.push(`explicit-key:${conversationKey}`);
  } else {
    const targetAppForUrl = directAiApp ? directAiApp.id : appId !== 'unknown' && !isRelayKind(getAppDescriptor(appId).kind) ? appId : undefined;
    for (const url of allUrls) {
      const hit = matchConversationUrl(url, targetAppForUrl);
      if (hit) {
        conversationKey = `${hit.appId}:${hit.namespace}:${hit.id}`;
        extractedUrl = hit.cleanUrl;
        signals.push(`url-key:${hit.appId}:${hit.namespace}`);
        break;
      }
    }

    if (!conversationKey) {
      const metaKey = extractMetaConversationId(`${head}\n${tail}`);
      if (metaKey && isValidKeyValue(metaKey.id)) {
        conversationKey = metaKey.id.includes(':') ? metaKey.id : `${appId}:meta:${metaKey.id}`;
        signals.push(`${metaKey.source}:key`);
      }
    }

    if (!conversationKey) {
      const dirId = extractUriDirConversationId(payload.uriPath);
      if (dirId && isValidKeyValue(dirId)) {
        conversationKey = `${appId}:path:${dirId}`;
        signals.push('uri-path-key');
      }
    }
  }

  if (!extractedUrl && allUrls.length > 0) {
    extractedUrl = allUrls[0];
  }

  // 3. Extract title, normalized filename pattern & keywords (for L2 suggestions)
  const filenamePattern = normalizeFilenamePattern(payload.displayName);
  const conversationTitle = extractTitle(payload, head, docTitle, filenamePattern);
  const keywords = extractKeywords(conversationTitle, filenamePattern);

  if (filenamePattern) signals.push(`pattern:${filenamePattern}`);
  if (conversationTitle) signals.push(`title:${conversationTitle}`);

  const descriptor = getAppDescriptor(appId);

  return {
    appId,
    appName: descriptor.name,
    relayAppId,
    conversationKey,
    conversationTitle,
    filenamePattern,
    keywords,
    extractedUrl,
    confidence,
    signals,
  };
}
