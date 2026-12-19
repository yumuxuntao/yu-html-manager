import type {
  AiAppDescriptor,
  ConversationFingerprint,
  IncomingHtmlPayload,
  ReferrerConfidence,
} from '../types';
import { AI_APP_REGISTRY, getAppDescriptor, isRelayKind } from './aiRegistry';

const HEAD_SLICE_LIMIT = 32 * 1024;
const TAIL_SLICE_LIMIT = 4 * 1024;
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

const FILENAME_PREFIX_HINTS: Array<{ appId: string; re: RegExp }> = [
  { appId: 'deepseek', re: /^deepseek[\s_-]/i },
  { appId: 'chatgpt', re: /^(?:chatgpt|openai)[\s_-]/i },
  { appId: 'claude', re: /^(?:claude|anthropic)[\s_-]/i },
  { appId: 'gemini', re: /^gemini[\s_-]/i },
  { appId: 'doubao', re: /^(?:doubao|豆包)[\s_-]?/i },
  { appId: 'kimi', re: /^kimi[\s_-]/i },
  { appId: 'tongyi', re: /^(?:tongyi|qianwen|qwen|通义|千问)[\s_-]?/i },
  { appId: 'yuanbao', re: /^(?:yuanbao|元宝)[\s_-]?/i },
  { appId: 'wenxin', re: /^(?:wenxin|yiyan|文小言|文心)[\s_-]?/i },
  { appId: 'poe', re: /^poe[\s_-]/i },
  { appId: 'perplexity', re: /^perplexity[\s_-]/i },
];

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

function getScanSlices(html: string): { head: string; tail: string; commentAndMetaText: string } {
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

function extractUrls(text?: string): string[] {
  if (!text) return [];
  const limited = text.slice(0, 16 * 1024);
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

function matchAppByPackage(pkg?: string): AiAppDescriptor | undefined {
  if (!pkg) return undefined;
  const lower = pkg.toLowerCase();
  return AI_APP_REGISTRY.find((app) => app.packages.some((p) => p.toLowerCase() === lower));
}

function matchAppByAuthority(authority?: string): { app: AiAppDescriptor; verified: boolean } | undefined {
  if (!authority) return undefined;
  const lower = authority.toLowerCase();
  for (const app of AI_APP_REGISTRY) {
    if (app.authorities.verified.some((a) => a.toLowerCase() === lower)) {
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

function detectOriginAiFromSignals(
  urls: string[],
  metaAndComments: string,
  fileName?: string
): { appId: string; signal: string; confidence: ReferrerConfidence } | null {
  for (const url of urls) {
    const hit = matchConversationUrl(url);
    if (hit) {
      return { appId: hit.appId, signal: `url:${hit.appId}`, confidence: 'medium' };
    }
  }

  const lowerMeta = metaAndComments.toLowerCase();
  if (lowerMeta) {
    // Prefer exact domain hits inside meta/canonical/comments/footer before word hints
    for (const app of AI_APPS) {
      const domains = app.urlPatterns
        .map((p) => p.split('\\/')[0]?.replace(/\\\./g, '.'))
        .filter((d): d is string => Boolean(d && d.includes('.')));
      if (domains.some((d) => lowerMeta.includes(d.toLowerCase()))) {
        return { appId: app.id, signal: `html-domain:${app.id}`, confidence: 'medium' };
      }
    }
    for (const app of AI_APPS) {
      if (app.titleHints.some((hint) => hint.length >= 2 && lowerMeta.includes(hint.toLowerCase()))) {
        return { appId: app.id, signal: `html-meta:${app.id}`, confidence: 'low' };
      }
    }
  }

  if (fileName) {
    for (const item of FILENAME_PREFIX_HINTS) {
      if (item.re.test(fileName)) {
        return { appId: item.appId, signal: `filename:${item.appId}`, confidence: 'low' };
      }
    }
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
    .replace(/\.(?:x?html?|mhtml?|txt)(?:\.\d+)?$/i, '')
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
 * Extracts canonical multi-signal conversation fingerprint from incoming HTML + Android Intent metadata.
 * Strict slice budget (head 32KB + tail 4KB) keeps extraction < 2ms on large single-file HTML pages.
 */
export function resolveFingerprint(
  payload: IncomingHtmlPayload,
  decodedHtml: string,
  docTitle?: string
): ConversationFingerprint {
  const signals: string[] = [];
  const { head, tail, commentAndMetaText } = getScanSlices(decodedHtml);

  const intentUrls = [
    ...extractUrls(payload.extraText),
    ...extractUrls(payload.extraSubject),
    ...extractUrls(payload.originalUri),
  ];
  const htmlMetaUrls = extractUrls(commentAndMetaText);
  const allUrls = Array.from(new Set([...intentUrls, ...htmlMetaUrls]));

  // 1. Resolve direct source app & perform relay unwrapping
  let appId = 'unknown';
  let relayAppId: string | undefined;
  let confidence: ReferrerConfidence = payload.referrerConfidence ?? 'low';
  let directAiApp: AiAppDescriptor | undefined;

  if (payload.explicitAppId) {
    appId = payload.explicitAppId;
    relayAppId = payload.explicitRelayAppId;
    confidence = 'high';
    signals.push(`explicit-app:${appId}`);
    if (relayAppId) signals.push(`explicit-relay:${relayAppId}`);
    const desc = getAppDescriptor(appId);
    if (desc.kind === 'ai' && !relayAppId) directAiApp = desc;
  } else {
    let directApp: AiAppDescriptor | undefined;
    const preferAuthority = payload.referrerConfidence === 'low';

    const tryReferrer = () => {
      const hit = matchAppByPackage(payload.referrerPackage);
      if (hit) {
        directApp = hit;
        confidence = preferAuthority ? 'low' : 'high';
        signals.push(`referrer:${hit.id}${preferAuthority ? ':low' : ''}`);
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

    // Neon P0 #2: When referrerConfidence is low (e.g. singleTask hot-start), prefer uriAuthority over stale referrer.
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
      const origin = detectOriginAiFromSignals(
        allUrls,
        commentAndMetaText,
        payload.displayName
      );
      if (origin) {
        appId = origin.appId;
        confidence = origin.confidence;
        signals.push(`relay-unwrap:${origin.signal}`);
      } else if (directApp) {
        appId = directApp.id;
      } else if (payload.referrerPackage) {
        appId = payload.referrerPackage;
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
