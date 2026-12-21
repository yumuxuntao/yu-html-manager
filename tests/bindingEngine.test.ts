import { describe, expect, it } from 'vitest';
import {
  AI_APP_MAP,
  AI_APP_REGISTRY,
  INBOX_CATEGORY_ID,
  PRIMARY_AI_APPS,
  SIMULATOR_SCENARIOS,
  getAppDescriptor,
  matchBinding,
  normalizeFilenamePattern,
  resolveFingerprint,
  suggestBindingDefaults,
  upsertActiveSessionBinding,
} from '@/core/binding';
import { normalizeHtmlForSandbox, sniffAndDecodeHtml } from '@/core/html';
import type { AiConversationBinding, Category, ConversationFingerprint } from '@/core/types';

const now = 1_766_000_000_000;

const CATEGORIES: Category[] = [
  { id: INBOX_CATEGORY_ID, name: '未分类', icon: 'inbox', color: '#64748B', sortOrder: 0, isSystem: true, createdAt: now },
  { id: 'cat-work', name: '工作项目', icon: 'briefcase', color: '#4D6BFE', sortOrder: 1, createdAt: now },
  { id: 'cat-finance', name: '理财工具', icon: 'wallet', color: '#10A37F', sortOrder: 2, createdAt: now },
  { id: 'cat-study', name: '学习笔记', icon: 'book-open', color: '#D97757', sortOrder: 3, createdAt: now },
];

function makeBinding(overrides: Partial<AiConversationBinding> & Pick<AiConversationBinding, 'id' | 'appId' | 'categoryId' | 'level' | 'label'>): AiConversationBinding {
  return {
    appName: getAppDescriptor(overrides.appId).name,
    isActive: overrides.level === 'L3',
    enabled: true,
    hitCount: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('AI_APP_REGISTRY - single source of truth', () => {
  it('registers exactly 11 primary AI apps with unique IDs and 2-letter shortCodes', () => {
    expect(PRIMARY_AI_APPS).toHaveLength(11);
    const expectedAiIds = [
      'deepseek',
      'chatgpt',
      'claude',
      'gemini',
      'doubao',
      'kimi',
      'tongyi',
      'yuanbao',
      'wenxin',
      'poe',
      'perplexity',
    ];
    expect(PRIMARY_AI_APPS.map((a) => a.id)).toEqual(expectedAiIds);

    const ids = new Set<string>();
    const codes = new Set<string>();
    for (const app of AI_APP_REGISTRY) {
      expect(ids.has(app.id), `duplicate app id: ${app.id}`).toBe(false);
      expect(codes.has(app.shortCode), `duplicate shortCode: ${app.shortCode}`).toBe(false);
      expect(app.shortCode).toMatch(/^[A-Z]{2}$/);
      expect(app.brandColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
      ids.add(app.id);
      codes.add(app.shortCode);
    }
  });

  it('keeps tongyi/QW and qq/QQ canonical and collision-free', () => {
    expect(AI_APP_MAP.has('qwen')).toBe(false);
    expect(AI_APP_MAP.get('tongyi')?.shortCode).toBe('QW');
    expect(AI_APP_MAP.get('qq')?.shortCode).toBe('QQ');
    expect(AI_APP_MAP.get('tongyi')?.shortCode).not.toBe(AI_APP_MAP.get('qq')?.shortCode);
  });

  it('returns fallback descriptors gracefully', () => {
    expect(getAppDescriptor(undefined).id).toBe('unknown');
    expect(getAppDescriptor('com.example.custom').kind).toBe('custom');
  });
});

describe('resolveFingerprint - multi-signal extraction & anti-hijack', () => {
  it('prevents cross-platform URLs in direct AI app content from hijacking conversationKey', () => {
    const htmlWithChatGptRef =
      '<!doctype html><html><head><title>DeepSeek 对比笔记</title></head><body><a href="https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc">参考链接</a></body></html>';

    const fp = resolveFingerprint(
      {
        captureId: 'cap-1',
        receivedAt: now,
        action: 'SEND',
        referrerPackage: 'com.deepseek.chat',
        uriAuthority: 'com.deepseek.chat.fileprovider',
        extraText: '参考自 https://chatgpt.com/c/67a1f3c2-9b10-4e2a-8c1d-123456789abc',
      },
      htmlWithChatGptRef
    );

    expect(fp.appId).toBe('deepseek');
    expect(fp.relayAppId).toBeUndefined();
    expect(fp.conversationKey).toBeUndefined();
    expect(fp.confidence).toBe('high');
  });

  it('still extracts L1 conversationKey when URL matches the direct AI app own urlPatterns', () => {
    const fp = resolveFingerprint(
      {
        captureId: 'cap-2',
        receivedAt: now,
        action: 'SEND',
        referrerPackage: 'com.deepseek.chat',
        extraText: 'https://chat.deepseek.com/a/chat/s/ds_share_987654321?utm_source=mobile#top',
      },
      '<!doctype html><html><head><title>分析报告 - DeepSeek</title></head><body>报告</body></html>'
    );

    expect(fp.appId).toBe('deepseek');
    expect(fp.conversationKey).toBe('deepseek:s:ds_share_987654321');
    expect(fp.extractedUrl).not.toContain('utm_source');
    expect(fp.extractedUrl).not.toContain('#top');
    expect(fp.conversationTitle).toBe('分析报告');
  });

  it('extracts L1 key from meta tag (normal & reversed), data attribute, HTML comment, and URI directory path', () => {
    expect(
      resolveFingerprint(
        { captureId: 'c1', receivedAt: now, action: 'SEND', referrerPackage: 'com.anthropic.claude' },
        '<!doctype html><html><head><meta content="conv-rev-123456" name="ai-vault-conversation"></head></html>'
      ).conversationKey
    ).toBe('claude:meta:conv-rev-123456');

    expect(
      resolveFingerprint(
        { captureId: 'c2', receivedAt: now, action: 'SEND', referrerPackage: 'com.openai.chatgpt' },
        '<!doctype html><html><body><div data-conversation-id="thread-abc-99999">hi</div></body></html>'
      ).conversationKey
    ).toBe('chatgpt:meta:thread-abc-99999');

    expect(
      resolveFingerprint(
        { captureId: 'c3', receivedAt: now, action: 'SEND', referrerPackage: 'com.google.android.apps.bard' },
        '<!-- ai-vault conversation=gm_conv_778899 --><!doctype html><html><body>hi</body></html>'
      ).conversationKey
    ).toBe('gemini:meta:gm_conv_778899');

    expect(
      resolveFingerprint(
        {
          captureId: 'c4',
          receivedAt: now,
          action: 'VIEW',
          referrerPackage: 'com.deepseek.chat',
          uriPath: '/chat/9f8e7d6c5b4a3210/export.html',
        },
        '<!doctype html><html><body>hi</body></html>'
      ).conversationKey
    ).toBe('deepseek:path:9f8e7d6c5b4a3210');
  });

  it('normalizes filenames and rejects generic or UUID-only stems', () => {
    expect(normalizeFilenamePattern('weekly_report_20261219(1).html.1')).toBe('weekly_report');
    expect(normalizeFilenamePattern('sales_dashboard_副本.htm')).toBe('sales_dashboard');
    expect(normalizeFilenamePattern('index.html')).toBeUndefined();
    expect(normalizeFilenamePattern('export.html')).toBeUndefined();
    expect(normalizeFilenamePattern('67a1f3c2-9b10-4e2a-8c1d-123456789abc.html')).toBeUndefined();
  });
});

describe('matchBinding - L1 > L2 > L3 priority & relay red-line', () => {
  const directDeepSeekFp: ConversationFingerprint = {
    appId: 'deepseek',
    appName: 'DeepSeek',
    conversationKey: 'deepseek:s:exact_conv_123456',
    conversationTitle: '季度营收看板',
    filenamePattern: 'revenue_dashboard',
    keywords: ['季度', '营收', '看板'],
    extractedUrl: 'https://chat.deepseek.com/a/chat/s/exact_conv_123456',
    confidence: 'high',
    signals: [],
  };

  it('resolves strictly in L1 > L2 > L3 order and skips disabled or orphaned bindings', () => {
    const l1 = makeBinding({
      id: 'b-l1',
      appId: 'deepseek',
      categoryId: 'cat-finance',
      level: 'L1',
      label: 'L1 精确',
      conversationKey: 'deepseek:s:exact_conv_123456',
      updatedAt: now - 3000,
    });
    const l2 = makeBinding({
      id: 'b-l2',
      appId: 'deepseek',
      categoryId: 'cat-work',
      level: 'L2',
      label: 'L2 关键词',
      titleKeywords: ['营收'],
      updatedAt: now - 2000,
    });
    const l3 = makeBinding({
      id: 'b-l3',
      appId: 'deepseek',
      categoryId: 'cat-study',
      level: 'L3',
      label: 'L3 置顶',
      isActive: true,
      updatedAt: now - 1000,
    });
    const orphan = makeBinding({
      id: 'b-orphan',
      appId: 'deepseek',
      categoryId: 'cat-deleted',
      level: 'L1',
      label: '已删分类',
      conversationKey: 'deepseek:s:exact_conv_123456',
      updatedAt: now + 9999,
    });

    const hit1 = matchBinding(directDeepSeekFp, [l3, l2, l1, orphan], CATEGORIES);
    expect(hit1.matched).toBe(true);
    expect(hit1.level).toBe('L1');
    expect(hit1.binding?.id).toBe('b-l1');

    const hit2 = matchBinding(directDeepSeekFp, [l3, l2, { ...l1, enabled: false }], CATEGORIES);
    expect(hit2.matched).toBe(true);
    expect(hit2.level).toBe('L2');
    expect(hit2.binding?.id).toBe('b-l2');

    const hit3 = matchBinding(directDeepSeekFp, [l3, { ...l2, enabled: false }, { ...l1, enabled: false }], CATEGORIES);
    expect(hit3.matched).toBe(true);
    expect(hit3.level).toBe('L3');
    expect(hit3.binding?.id).toBe('b-l3');
  });

  it('RED LINE: WeChat-relayed DeepSeek HTML MUST NEVER trigger local DeepSeek L3 active session', () => {
    const deepSeekL3 = makeBinding({
      id: 'b-ds-active',
      appId: 'deepseek',
      categoryId: 'cat-work',
      level: 'L3',
      label: '本机 DeepSeek 置顶工作流',
      isActive: true,
    });

    const fp = resolveFingerprint(
      {
        captureId: 'relay-1',
        receivedAt: now,
        action: 'SEND',
        displayName: 'friend_report.html.1',
        referrerPackage: 'com.tencent.mm',
        uriAuthority: 'com.tencent.mm.external.fileprovider',
      },
      '<!doctype html><html><head><meta name="generator" content="chat.deepseek.com"><title>朋友转发周报</title></head><body>周报</body></html>'
    );

    expect(fp.appId).toBe('deepseek');
    expect(fp.relayAppId).toBe('wechat');
    expect(fp.conversationKey).toBeUndefined();

    const result = matchBinding(fp, [deepSeekL3], CATEGORIES);
    expect(result.matched).toBe(false);
    expect(result.reason).toContain('防误触 L3');
    expect(suggestBindingDefaults(fp).level).toBe('L2');
  });

  it('RED LINE: WeChat-relayed DeepSeek HTML WITH exact L1 conversationKey STILL hits L1 across relay', () => {
    const deepSeekL1 = makeBinding({
      id: 'b-ds-l1',
      appId: 'deepseek',
      categoryId: 'cat-finance',
      level: 'L1',
      label: '共享预算会话',
      conversationKey: 'deepseek:s:shared_budget_2026',
    });
    const deepSeekL3 = makeBinding({
      id: 'b-ds-l3',
      appId: 'deepseek',
      categoryId: 'cat-work',
      level: 'L3',
      label: '本机置顶会话',
      isActive: true,
    });

    const fp = resolveFingerprint(
      {
        captureId: 'relay-l1',
        receivedAt: now,
        action: 'SEND',
        referrerPackage: 'com.tencent.mm',
        extraText: 'https://chat.deepseek.com/a/chat/s/shared_budget_2026',
      },
      '<!doctype html><html><head><meta name="generator" content="chat.deepseek.com"><title>预算表</title></head><body>ok</body></html>'
    );

    expect(fp.relayAppId).toBe('wechat');
    expect(fp.appId).toBe('deepseek');
    expect(fp.conversationKey).toBe('deepseek:s:shared_budget_2026');

    const result = matchBinding(fp, [deepSeekL3, deepSeekL1], CATEGORIES);
    expect(result.matched).toBe(true);
    expect(result.level).toBe('L1');
    expect(result.binding?.id).toBe('b-ds-l1');
  });

  it('RED LINE: low-confidence stale referrerPackage yields to uriAuthority (prevents singleTask hot-start L3 hijack)', () => {
    const deepSeekL3 = makeBinding({
      id: 'b-ds-hot',
      appId: 'deepseek',
      categoryId: 'cat-work',
      level: 'L3',
      label: '本机 DeepSeek 置顶',
      isActive: true,
    });

    const fp = resolveFingerprint(
      {
        captureId: 'hot-start-1',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'shared.html',
        referrerPackage: 'com.deepseek.chat', // stale cold-start referrer
        referrerConfidence: 'low',
        uriAuthority: 'com.tencent.mm.external.fileprovider',
      },
      '<!doctype html><html><head><meta name="generator" content="chat.deepseek.com"><title>微信热启动件</title></head><body>x</body></html>'
    );

    expect(fp.relayAppId).toBe('wechat');
    expect(fp.appId).toBe('deepseek');
    expect(matchBinding(fp, [deepSeekL3], CATEGORIES).matched).toBe(false);
  });

  it('enforces at most one active L3 session per appId via upsertActiveSessionBinding', () => {
    const dsOld = makeBinding({ id: 'ds-1', appId: 'deepseek', categoryId: 'cat-work', level: 'L3', label: '旧 DS', updatedAt: now });
    const gpActive = makeBinding({ id: 'gp-1', appId: 'chatgpt', categoryId: 'cat-study', level: 'L3', label: 'GP', updatedAt: now });
    const dsNew = makeBinding({ id: 'ds-2', appId: 'deepseek', categoryId: 'cat-finance', level: 'L3', label: '新 DS', updatedAt: now + 100 });

    const next = upsertActiveSessionBinding([dsOld, gpActive], dsNew);
    const activeDs = next.filter((b) => b.appId === 'deepseek' && b.level === 'L3' && b.isActive);
    expect(activeDs).toHaveLength(1);
    expect(activeDs[0].id).toBe('ds-2');

    const superseded = next.find((b) => b.id === 'ds-1');
    expect(superseded?.isActive).toBe(false);
    expect(superseded?.enabled).toBe(false);
    expect(superseded?.disabledReason).toBe('superseded');

    const gpStillActive = next.find((b) => b.id === 'gp-1');
    expect(gpStillActive?.isActive).toBe(true);
    expect(gpStillActive?.enabled).toBe(true);
  });

  it('scores L2 bindings with exact appId > relay appId > any', () => {
    const fp: ConversationFingerprint = {
      appId: 'deepseek',
      appName: 'DeepSeek',
      relayAppId: 'wechat',
      conversationTitle: '研发进度周报',
      filenamePattern: 'weekly_report',
      keywords: ['研发', '进度', '周报'],
      confidence: 'medium',
      signals: [],
    };

    const anyRule = makeBinding({ id: 'l2-any', appId: 'any', categoryId: 'cat-study', level: 'L2', label: '通用周报', titleKeywords: ['周报'] });
    const relayRule = makeBinding({ id: 'l2-wx', appId: 'wechat', categoryId: 'cat-finance', level: 'L2', label: '微信周报', titleKeywords: ['周报'] });
    const exactRule = makeBinding({ id: 'l2-ds', appId: 'deepseek', categoryId: 'cat-work', level: 'L2', label: 'DS 周报', titleKeywords: ['周报'] });

    expect(matchBinding(fp, [anyRule, relayRule, exactRule], CATEGORIES).binding?.id).toBe('l2-ds');
    expect(matchBinding(fp, [anyRule, relayRule], CATEGORIES).binding?.id).toBe('l2-wx');
    expect(matchBinding(fp, [anyRule], CATEGORIES).binding?.id).toBe('l2-any');
  });
});

describe('SIMULATOR_SCENARIOS - all 8 scenarios fingerprint & routing', () => {
  it('contains 8 valid scenarios producing expected fingerprints and routing behavior', () => {
    expect(SIMULATOR_SCENARIOS).toHaveLength(8);

    const byId = new Map(SIMULATOR_SCENARIOS.map((s) => [s.id, s]));
    const activeBindings: AiConversationBinding[] = [
      makeBinding({ id: 'act-ds', appId: 'deepseek', categoryId: 'cat-work', level: 'L3', label: 'DeepSeek 置顶' }),
      makeBinding({ id: 'act-db', appId: 'doubao', categoryId: 'cat-study', level: 'L3', label: '豆包 置顶' }),
    ];

    const runScenario = (id: string) => {
      const s = byId.get(id)!;
      expect(s, `missing scenario ${id}`).toBeDefined();
      const payload = { captureId: `sim-${id}`, receivedAt: now, ...s.payload };
      const decoded = sniffAndDecodeHtml({
        rawBytes: payload.rawBytes,
        rawText: payload.rawText,
        fileName: payload.displayName,
        mimeType: payload.mimeType,
      });
      expect(decoded.verdict).toBe('ok');
      const normalized = normalizeHtmlForSandbox(decoded.html, {
        securityMode: 'compatible',
        titleFallback: payload.displayName,
      });
      const fp = resolveFingerprint(payload, decoded.html, normalized.title);
      const match = matchBinding(fp, activeBindings, CATEGORIES);
      const suggested = suggestBindingDefaults(fp);
      return { decoded, normalized, fp, match, suggested };
    };

    const ds = runScenario('deepseek-chart');
    expect(ds.fp.appId).toBe('deepseek');
    expect(ds.fp.relayAppId).toBeUndefined();
    expect(ds.fp.conversationKey).toBeUndefined();
    expect(ds.suggested.level).toBe('L3');
    expect(ds.match.matched).toBe(true);
    expect(ds.match.level).toBe('L3');

    const gp1 = runScenario('chatgpt-calc');
    const gp2 = runScenario('chatgpt-calc-v2');
    expect(gp1.fp.appId).toBe('chatgpt');
    expect(gp1.fp.conversationKey).toBe('chatgpt:c:67a1f3c2-9b10-4e2a-8c1d-123456789abc');
    expect(gp2.fp.conversationKey).toBe(gp1.fp.conversationKey);
    expect(gp1.suggested.level).toBe('L1');

    const cl = runScenario('claude-cards');
    expect(cl.fp.appId).toBe('claude');
    expect(cl.fp.conversationKey).toBe('claude:meta:art-rust-ownership-99');
    expect(cl.fp.conversationTitle).toBe('Rust 所有权速查闪卡');
    expect(cl.suggested.level).toBe('L1');

    const gm = runScenario('gemini-summary');
    expect(gm.fp.appId).toBe('gemini');
    expect(gm.fp.conversationKey).toBe('gemini:s:a11893e12cb1');
    expect(gm.suggested.level).toBe('L1');

    const db = runScenario('doubao-notes');
    expect(db.fp.appId).toBe('doubao');
    expect(db.fp.filenamePattern).toBe('doubao_export');
    expect(db.suggested.level).toBe('L3');
    expect(db.match.matched).toBe(true);
    expect(db.match.binding?.id).toBe('act-db');

    const wxRelay = runScenario('wechat-relay-deepseek');
    expect(wxRelay.fp.appId).toBe('deepseek');
    expect(wxRelay.fp.relayAppId).toBe('wechat');
    expect(wxRelay.fp.filenamePattern).toBe('weekly_report');
    expect(wxRelay.match.matched).toBe(false);
    expect(wxRelay.suggested.level).toBe('L2');

    const gbk = runScenario('gbk-fragment');
    expect(gbk.decoded.encoding).toBe('gb18030');
    expect(gbk.decoded.isFragment).toBe(true);
    expect(gbk.decoded.html).toContain('中文碎片兼容测试');
    expect(gbk.decoded.html).toContain('GB18030编码');
    expect(gbk.fp.appId).toBe('files');
    expect(gbk.match.matched).toBe(false);
  });
});

describe('Non-HTML (DOC / DOCX / PDF) AI source detection & anti-false-positive', () => {
  it('recognizes Gemini via Google App package, FileProvider authority, and multi-user authority prefix', () => {
    const fromGooglePkg = resolveFingerprint(
      {
        captureId: 'gm-pkg',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'research_notes.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        referrerPackage: 'com.google.android.googlequicksearchbox',
        referrerConfidence: 'high',
      },
      ''
    );
    expect(fromGooglePkg.appId).toBe('gemini');
    expect(fromGooglePkg.appName).toBe('Gemini');

    const fromDualAppAuth = resolveFingerprint(
      {
        captureId: 'gm-auth',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'export.pdf',
        mimeType: 'application/pdf',
        uriAuthority: '999@com.google.android.googlequicksearchbox.FileProvider',
        referrerConfidence: 'low',
      },
      ''
    );
    expect(fromDualAppAuth.appId).toBe('gemini');
    expect(fromDualAppAuth.confidence).toBe('high');
  });

  it('ignores OS intent resolver / system chooser packages and resolves from authority or document signals', () => {
    const viaAndroidChooser = resolveFingerprint(
      {
        captureId: 'chooser-1',
        receivedAt: now,
        action: 'VIEW',
        displayName: '方案.docx',
        referrerPackage: 'com.android.intentresolver',
        uriAuthority: 'com.tencent.hunyuan.app.chat.provider',
        referrerConfidence: 'high',
      },
      ''
    );
    expect(viaAndroidChooser.appId).toBe('yuanbao');
    expect(viaAndroidChooser.appName).toBe('腾讯元宝');

    const viaBareAndroid = resolveFingerprint(
      {
        captureId: 'chooser-2',
        receivedAt: now,
        action: 'VIEW',
        displayName: '我的报告_DeepSeek.pdf',
        referrerPackage: 'android',
        uriAuthority: 'media',
        referrerConfidence: 'high',
      },
      ''
    );
    expect(viaBareAndroid.appId).toBe('deepseek');
    expect(viaBareAndroid.relayAppId).toBe('files');
  });

  it('guards stale low-confidence referrer when uriAuthority clearly belongs to another app', () => {
    const fp = resolveFingerprint(
      {
        captureId: 'stale-guard',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'invoice.pdf',
        referrerPackage: 'com.deepseek.chat',
        referrerConfidence: 'low',
        uriAuthority: 'com.some.unrelated.erp.fileprovider',
      },
      ''
    );
    expect(fp.appId).toBe('unknown');
    expect(fp.appName).toBe('其他应用');
  });

  it('unwraps AI source for DOC/DOCX/PDF via metadata, renderedHtml links, URI folder, filename, and explicit watermarks', () => {
    // 1. PDF metadata (Author / Creator)
    const fromPdfMeta = resolveFingerprint(
      {
        captureId: 'pdf-meta',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'document_01.pdf',
        uriAuthority: 'com.android.providers.downloads.documents',
        referrerConfidence: 'low',
      },
      '',
      '市场分析报告',
      { metadataText: 'Creator: Gemini\nProducer: Skia/PDF' }
    );
    expect(fromPdfMeta.appId).toBe('gemini');
    expect(fromPdfMeta.relayAppId).toBe('files');

    // 2. DOCX renderedHtml hyperlink / sourceUrl (non-conversation AI host URL)
    const fromOaiUrl = resolveFingerprint(
      {
        captureId: 'docx-url',
        receivedAt: now,
        action: 'SEND',
        displayName: 'quarterly_plan.docx',
        sourceUrl: 'https://files.oaiusercontent.com/file-abc123/quarterly_plan.docx',
        explicitAppId: 'browser',
        referrerConfidence: 'high',
      },
      '',
      'Quarterly Plan'
    );
    expect(fromOaiUrl.appId).toBe('chatgpt');
    expect(fromOaiUrl.relayAppId).toBe('browser');

    // 3. URI folder path segment (e.g. /Download/DeepSeek/report.docx or package dir)
    const fromUriDir = resolveFingerprint(
      {
        captureId: 'uri-dir',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'report.docx',
        uriAuthority: 'com.android.externalstorage.documents',
        uriPath: '/document/primary%3ADownload%2F%E8%B1%86%E5%8C%85%2Freport.docx',
        referrerConfidence: 'low',
      },
      ''
    );
    expect(fromUriDir.appId).toBe('doubao');
    expect(fromUriDir.relayAppId).toBe('files');

    // 4. Non-prefix Chinese & English filenames
    expect(
      resolveFingerprint(
        { captureId: 'fn-1', receivedAt: now, action: 'FILE', displayName: '2026周报-腾讯元宝.docx', explicitAppId: 'manual' },
        ''
      ).appId
    ).toBe('yuanbao');
    expect(
      resolveFingerprint(
        { captureId: 'fn-2', receivedAt: now, action: 'FILE', displayName: 'DeepSeek总结.pdf', explicitAppId: 'manual' },
        ''
      ).appId
    ).toBe('deepseek');
    expect(
      resolveFingerprint(
        { captureId: 'fn-3', receivedAt: now, action: 'FILE', displayName: 'Kimi会议纪要.doc', explicitAppId: 'manual' },
        ''
      ).appId
    ).toBe('kimi');
    expect(
      resolveFingerprint(
        { captureId: 'fn-4', receivedAt: now, action: 'FILE', displayName: '项目方案（通义千问）.docx', explicitAppId: 'manual' },
        ''
      ).appId
    ).toBe('tongyi');

    // 5. Explicit AI watermark in plainText tail (e.g. footer "以上内容由腾讯元宝生成")
    const fromWatermark = resolveFingerprint(
      {
        captureId: 'wm-1',
        receivedAt: now,
        action: 'VIEW',
        displayName: '项目方案.pdf',
        uriAuthority: 'media',
        referrerConfidence: 'low',
      },
      '',
      '项目方案',
      { plainText: '第一章节：背景介绍...\n\n以上内容由腾讯元宝生成，仅供参考。' }
    );
    expect(fromWatermark.appId).toBe('yuanbao');
    expect(fromWatermark.relayAppId).toBe('files');

    // 6. Disguised-HTML .doc with <meta name="generator"> in renderedHtml
    const fromDisguisedDoc = resolveFingerprint(
      {
        captureId: 'doc-html',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'summary.doc',
        uriAuthority: 'com.tencent.mm.external.fileprovider',
        referrerConfidence: 'low',
      },
      '',
      'Summary',
      {
        renderedHtml:
          '<!doctype html><html><head><meta name="generator" content="chat.deepseek.com"></head><body><p>正文</p></body></html>',
      }
    );
    expect(fromDisguisedDoc.appId).toBe('deepseek');
    expect(fromDisguisedDoc.relayAppId).toBe('wechat');
  });

  it('never false-positives on ordinary PDF/DOCX documents mentioning AI names in prose or similar words', () => {
    const poemDoc = resolveFingerprint(
      {
        captureId: 'fp-poem',
        receivedAt: now,
        action: 'FILE',
        displayName: 'ancient_poem_collection.pdf',
        explicitAppId: 'manual',
      },
      '',
      'Ancient Poem Collection',
      { plainText: 'This article compares ChatGPT, Claude, Gemini and DeepSeek benchmarks in 2026.' }
    );
    expect(poemDoc.appId).toBe('manual');

    const wenxinBook = resolveFingerprint(
      {
        captureId: 'fp-book',
        receivedAt: now,
        action: 'FILE',
        displayName: '文心雕龙注译.docx',
        explicitAppId: 'manual',
      },
      '',
      '文心雕龙注译',
      { plainText: '刘勰著，探讨文学理论与文章结构。build artifact documentation.' }
    );
    expect(wenxinBook.appId).toBe('manual');

    // Review P1 #4 false-positive regressions: comparative titles, ambiguous short nouns, research URLs, prose watermarks
    const compareArticle = resolveFingerprint(
      {
        captureId: 'fp-compare',
        receivedAt: now,
        action: 'FILE',
        displayName: '大模型评测报告.pdf',
        explicitAppId: 'manual',
      },
      '',
      'ChatGPT 与 DeepSeek 对比评测',
      {
        plainText:
          '本文介绍如何用 DeepSeek 生成周报并评估 ChatGPT 回答质量，参考 https://openai.com/research/gpt-4 与 https://anthropic.com/research',
      }
    );
    expect(compareArticle.appId).toBe('manual');

    for (const [name, title] of [
      ['Perplexity_in_Language_Models.pdf', 'Perplexity in Language Models'],
      ['PoE交换机选型指南.docx', 'PoE 交换机选型'],
      ['金元宝饺子做法.docx', '金元宝饺子做法'],
      ['东北粘豆包教程.pdf', '东北粘豆包教程'],
      ['通义词典摘录.doc', '通义词典摘录'],
    ]) {
      const res = resolveFingerprint(
        { captureId: `fp-${name}`, receivedAt: now, action: 'FILE', displayName: name, explicitAppId: 'manual' },
        '',
        title
      );
      expect(res.appId).toBe('manual');
    }

    // Review P1 #2 regression: medium-confidence singleTask hot-start referrer contradicted by WeChat FileProvider must prefer WeChat
    const hotStartWechat = resolveFingerprint(
      {
        captureId: 'hot-wechat',
        receivedAt: now,
        action: 'VIEW',
        displayName: 'invoice.docx',
        referrerPackage: 'com.deepseek.chat',
        referrerConfidence: 'medium',
        uriAuthority: 'com.tencent.mm.external.fileprovider',
      },
      ''
    );
    expect(hotStartWechat.appId).toBe('wechat');
    expect(hotStartWechat.relayAppId).toBe('wechat');
  });

  it('normalizes legacy aliases (qwen -> tongyi, wenxiaoyan -> wenxin) and strips doc/docx/pdf extensions in normalizeFilenamePattern', () => {
    expect(getAppDescriptor('qwen').id).toBe('tongyi');
    expect(getAppDescriptor('qwen').name).toBe('通义千问');
    expect(getAppDescriptor('wenxiaoyan').id).toBe('wenxin');
    expect(getAppDescriptor('wenxiaoyan').name).toBe('文小言');
    expect(
      resolveFingerprint(
        { captureId: 'alias-1', receivedAt: now, action: 'SEND', explicitAppId: 'qwen' },
        ''
      ).appId
    ).toBe('tongyi');

    expect(normalizeFilenamePattern('weekly_report_20261219(1).docx')).toBe('weekly_report');
    expect(normalizeFilenamePattern('quarterly_summary_副本.pdf')).toBe('quarterly_summary');
    expect(normalizeFilenamePattern('draft_01.doc')).toBe('draft');
  });
});
