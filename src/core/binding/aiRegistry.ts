import type { AiAppDescriptor } from '../types';

export const INBOX_CATEGORY_ID = 'inbox';

/**
 * Single source of truth for all supported AI apps, relay apps, and generic sources.
 * IDs, 2-letter short codes, brand colors, Android package names, FileProvider authorities,
 * and conversation URL patterns are unified across core, binding engine, Android native, and all 3 UI schemes.
 */
export const AI_APP_REGISTRY: readonly AiAppDescriptor[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortCode: 'DS',
    kind: 'ai',
    brandColor: '#4D6BFE',
    packages: ['com.deepseek.chat'],
    authorities: {
      verified: ['com.deepseek.chat.fileprovider'],
      heuristic: ['com.deepseek.chat.provider', 'deepseek'],
    },
    urlPatterns: [
      'chat\\.deepseek\\.com\\/a\\/chat\\/s\\/([a-zA-Z0-9_-]{8,})',
      'deepseek\\.com\\/share\\/([a-zA-Z0-9_-]{8,})',
    ],
    titleHints: ['deepseek'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    shortCode: 'GP',
    kind: 'ai',
    brandColor: '#10A37F',
    packages: ['com.openai.chatgpt'],
    authorities: {
      verified: ['com.openai.chatgpt.fileprovider'],
      heuristic: ['com.openai.chatgpt.files', 'openai.chatgpt'],
    },
    urlPatterns: [
      'chatgpt\\.com\\/c\\/([a-zA-Z0-9-]{8,})',
      'chatgpt\\.com\\/share\\/([a-zA-Z0-9-]{8,})',
      'chatgpt\\.com\\/canvas\\/shared\\/([a-zA-Z0-9_-]{8,})',
      'chatgpt\\.com\\/s\\/([a-zA-Z0-9_-]{6,})',
      'chat\\.openai\\.com\\/c\\/([a-zA-Z0-9-]{8,})',
      'chat\\.openai\\.com\\/share\\/([a-zA-Z0-9-]{8,})',
    ],
    titleHints: ['chatgpt', 'openai'],
  },
  {
    id: 'claude',
    name: 'Claude',
    shortCode: 'CL',
    kind: 'ai',
    brandColor: '#D97757',
    packages: ['com.anthropic.claude'],
    authorities: {
      verified: ['com.anthropic.claude.fileprovider'],
      heuristic: ['anthropic.claude'],
    },
    urlPatterns: [
      'claude\\.ai\\/chat\\/([a-zA-Z0-9-]{8,})',
      'claude\\.ai\\/share\\/([a-zA-Z0-9-]{8,})',
      'claude\\.ai\\/public\\/artifacts\\/([a-zA-Z0-9-]{8,})',
      'claude\\.site\\/artifacts\\/([a-zA-Z0-9-]{8,})',
      'claude\\.site\\/public\\/artifacts\\/([a-zA-Z0-9-]{8,})',
    ],
    titleHints: ['claude', 'anthropic', 'artifact'],
  },
  {
    id: 'gemini',
    name: 'Gemini',
    shortCode: 'GM',
    kind: 'ai',
    brandColor: '#4285F4',
    packages: ['com.google.android.apps.bard'],
    authorities: {
      verified: ['com.google.android.apps.bard.fileprovider'],
      heuristic: ['apps.bard', 'gemini'],
    },
    urlPatterns: [
      'gemini\\.google\\.com\\/app\\/([a-zA-Z0-9_-]{8,})',
      'gemini\\.google\\.com\\/share\\/([a-zA-Z0-9_-]{8,})',
      'g\\.co\\/gemini\\/share\\/([a-zA-Z0-9_-]{6,})',
    ],
    titleHints: ['gemini'],
  },
  {
    id: 'doubao',
    name: '豆包',
    shortCode: 'DB',
    kind: 'ai',
    brandColor: '#2563EB',
    packages: ['com.larus.nova'],
    authorities: {
      verified: ['com.larus.nova.fileprovider'],
      heuristic: ['larus.nova', 'doubao'],
    },
    urlPatterns: [
      'doubao\\.com\\/chat\\/([a-zA-Z0-9_-]{6,})',
      'doubao\\.com\\/thread\\/([a-zA-Z0-9_-]{6,})',
    ],
    titleHints: ['豆包', 'doubao'],
  },
  {
    id: 'kimi',
    name: 'Kimi',
    shortCode: 'KM',
    kind: 'ai',
    brandColor: '#18181B',
    packages: ['com.moonshot.kimichat'],
    authorities: {
      verified: ['com.moonshot.kimichat.fileprovider'],
      heuristic: ['moonshot.kimichat', 'kimi'],
    },
    urlPatterns: [
      'kimi\\.moonshot\\.cn\\/chat\\/([a-zA-Z0-9_-]{6,})',
      'kimi\\.com\\/chat\\/([a-zA-Z0-9_-]{6,})',
    ],
    titleHints: ['kimi', 'moonshot'],
  },
  {
    id: 'tongyi',
    name: '通义千问',
    shortCode: 'QW',
    kind: 'ai',
    brandColor: '#615CED',
    packages: ['com.aliyun.tongyi'],
    authorities: {
      verified: ['com.aliyun.tongyi.fileprovider'],
      heuristic: ['aliyun.tongyi', 'qianwen', 'qwen'],
    },
    urlPatterns: [
      'tongyi\\.aliyun\\.com\\/qianwen\\/share\\?shareId=([a-zA-Z0-9_-]{6,})',
      'qianwen\\.aliyun\\.com\\/chat\\/([a-zA-Z0-9_-]{6,})',
      'chat\\.qwen\\.ai\\/c\\/([a-zA-Z0-9_-]{6,})',
    ],
    titleHints: ['通义', '千问', 'qwen', 'tongyi'],
  },
  {
    id: 'yuanbao',
    name: '腾讯元宝',
    shortCode: 'YB',
    kind: 'ai',
    brandColor: '#07C160',
    packages: ['com.tencent.hunyuan.app.chat', 'com.tencent.yuanbao'],
    authorities: {
      verified: ['com.tencent.hunyuan.app.chat.fileprovider'],
      heuristic: ['tencent.hunyuan', 'yuanbao'],
    },
    urlPatterns: [
      'yuanbao\\.tencent\\.com\\/chat\\/([a-zA-Z0-9/_-]{6,})',
      'yuanbao\\.tencent\\.com\\/bot\\/app\\/share\\/(?:chat\\/)?([a-zA-Z0-9/_-]{6,})',
      'yuanbao\\.tencent\\.com\\/share\\/([a-zA-Z0-9/_-]{6,})',
      'yb\\.tencent\\.com\\/s\\/([a-zA-Z0-9_-]{6,})',
      'yuanbao\\.qq\\.com\\/(?:share|chat|s|bot)\\/([a-zA-Z0-9/_-]{6,})',
      'hunyuan\\.tencent\\.com\\/(?:share|chat|s|bot)\\/([a-zA-Z0-9/_-]{6,})',
    ],
    titleHints: ['元宝', 'yuanbao', 'hunyuan'],
  },
  {
    id: 'wenxin',
    name: '文小言',
    shortCode: 'WY',
    kind: 'ai',
    brandColor: '#2932E1',
    packages: ['com.baidu.newapp'],
    authorities: {
      verified: ['com.baidu.newapp.fileprovider'],
      heuristic: ['baidu.newapp', 'yiyan'],
    },
    urlPatterns: [
      'yiyan\\.baidu\\.com\\/share\\/([a-zA-Z0-9_-]{6,})',
      'yiyan\\.baidu\\.com\\/chat\\/([a-zA-Z0-9_-]{6,})',
    ],
    titleHints: ['文小言', '文心一言', 'yiyan'],
  },
  {
    id: 'poe',
    name: 'Poe',
    shortCode: 'PO',
    kind: 'ai',
    brandColor: '#5B46F6',
    packages: ['com.poe.android'],
    authorities: {
      verified: ['com.poe.android.fileprovider'],
      heuristic: ['poe.android'],
    },
    urlPatterns: ['poe\\.com\\/s\\/([a-zA-Z0-9_-]{6,})', 'poe\\.com\\/chat\\/([a-zA-Z0-9_-]{6,})'],
    titleHints: ['poe'],
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    shortCode: 'PX',
    kind: 'ai',
    brandColor: '#1FB8CD',
    packages: ['ai.perplexity.app.android'],
    authorities: {
      verified: ['ai.perplexity.app.android.fileprovider'],
      heuristic: ['perplexity'],
    },
    urlPatterns: ['perplexity\\.ai\\/search\\/([a-zA-Z0-9._-]{6,})'],
    titleHints: ['perplexity'],
  },
  // Relay & universal mobile apps
  {
    id: 'wechat',
    name: '微信',
    shortCode: 'WX',
    kind: 'im',
    brandColor: '#07C160',
    packages: ['com.tencent.mm'],
    authorities: {
      verified: ['com.tencent.mm.external.fileprovider', 'com.tencent.mm.fileprovider'],
      heuristic: ['tencent.mm'],
    },
    urlPatterns: [],
    titleHints: [],
  },
  {
    id: 'qq',
    name: 'QQ',
    shortCode: 'QQ',
    kind: 'im',
    brandColor: '#12B7F5',
    packages: ['com.tencent.mobileqq', 'com.tencent.tim'],
    authorities: {
      verified: ['com.tencent.mobileqq.fileprovider', 'com.tencent.tim.fileprovider'],
      heuristic: ['mobileqq', 'tencent.tim'],
    },
    urlPatterns: [],
    titleHints: [],
  },
  {
    id: 'browser',
    name: '浏览器',
    shortCode: 'BR',
    kind: 'browser',
    brandColor: '#0EA5E9',
    packages: [
      'com.android.chrome',
      'com.microsoft.emmx',
      'com.quark.browser',
      'mark.via',
      'mark.via.gp',
      'com.UCMobile',
      'org.mozilla.firefox',
      'com.heytap.browser',
      'com.android.browser',
      'com.huawei.browser',
      'com.vivo.browser',
    ],
    authorities: {
      verified: ['com.android.chrome.FileProvider', 'com.microsoft.emmx.FileProvider'],
      heuristic: ['chrome', 'emmx', 'quark', 'via', 'browser', 'firefox'],
    },
    urlPatterns: [],
    titleHints: [],
  },
  {
    id: 'files',
    name: '文件管理',
    shortCode: 'FL',
    kind: 'files',
    brandColor: '#F59E0B',
    packages: [
      'com.android.documentsui',
      'com.google.android.documentsui',
      'com.android.fileexplorer',
      'com.huawei.filemanager',
      'com.coloros.filemanager',
      'com.vivo.filemanager',
      'bin.mt.plus',
    ],
    authorities: {
      verified: ['com.android.externalstorage.documents', 'com.android.providers.downloads.documents'],
      heuristic: ['documentsui', 'fileexplorer', 'filemanager', 'downloads.documents'],
    },
    urlPatterns: [],
    titleHints: [],
  },
  {
    id: 'manual',
    name: '本地导入',
    shortCode: 'IN',
    kind: 'manual',
    brandColor: '#64748B',
    packages: [],
    authorities: { verified: [], heuristic: [] },
    urlPatterns: [],
    titleHints: [],
  },
  {
    id: 'unknown',
    name: '其他应用',
    shortCode: 'OT',
    kind: 'custom',
    brandColor: '#71717A',
    packages: [],
    authorities: { verified: [], heuristic: [] },
    urlPatterns: [],
    titleHints: [],
  },
];

export const AI_APP_MAP: ReadonlyMap<string, AiAppDescriptor> = new Map(
  AI_APP_REGISTRY.map((app) => [app.id, app])
);

export const PRIMARY_AI_APPS: readonly AiAppDescriptor[] = AI_APP_REGISTRY.filter(
  (app) => app.kind === 'ai'
);

export function getAppDescriptor(appId?: string): AiAppDescriptor {
  if (!appId) return AI_APP_MAP.get('unknown')!;
  return AI_APP_MAP.get(appId) ?? {
    id: appId,
    name: appId,
    shortCode: appId.slice(0, 2).toUpperCase(),
    kind: 'custom',
    brandColor: '#71717A',
    packages: [appId],
    authorities: { verified: [], heuristic: [] },
    urlPatterns: [],
    titleHints: [],
  };
}

export function isRelayKind(kind: AiAppDescriptor['kind']): boolean {
  return kind === 'im' || kind === 'browser' || kind === 'files';
}
