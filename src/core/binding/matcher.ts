import type {
  AiConversationBinding,
  BindingLevel,
  BindingMatchResult,
  Category,
  ConversationFingerprint,
} from '../types';
import { getAppDescriptor, isRelayKind } from './aiRegistry';

export function isKeywordValid(word: string): boolean {
  const trimmed = word.trim();
  if (!trimmed) return false;
  const hasCjk = /[\u4e00-\u9fff]/.test(trimmed);
  return hasCjk ? trimmed.length >= 2 : trimmed.length >= 3;
}

export function suggestBindingDefaults(fp: ConversationFingerprint): {
  level: BindingLevel;
  label: string;
} {
  const descriptor = getAppDescriptor(fp.appId);
  const fallbackLabel = fp.conversationTitle || fp.filenamePattern || `${descriptor.name} 对话`;

  if (fp.conversationKey) {
    return { level: 'L1', label: fallbackLabel };
  }
  if (descriptor.kind === 'ai' && !fp.relayAppId) {
    return { level: 'L3', label: fallbackLabel };
  }
  return { level: 'L2', label: fallbackLabel };
}

/**
 * Ensures at most ONE active L3 session binding per appId.
 * Previous active L3 binding is preserved as history with disabledReason = 'superseded'.
 */
export function upsertActiveSessionBinding(
  bindings: readonly AiConversationBinding[],
  nextBinding: AiConversationBinding
): AiConversationBinding[] {
  if (nextBinding.level !== 'L3' || !nextBinding.isActive) {
    const exists = bindings.some((b) => b.id === nextBinding.id);
    return exists
      ? bindings.map((b) => (b.id === nextBinding.id ? nextBinding : b))
      : [nextBinding, ...bindings];
  }

  const now = nextBinding.updatedAt;
  const updated = bindings.map((b) => {
    if (b.id === nextBinding.id) return nextBinding;
    if (b.level === 'L3' && b.appId === nextBinding.appId && b.isActive) {
      return {
        ...b,
        isActive: false,
        enabled: false,
        disabledReason: 'superseded' as const,
        updatedAt: now,
      };
    }
    return b;
  });

  if (!bindings.some((b) => b.id === nextBinding.id)) {
    updated.unshift(nextBinding);
  }
  return updated;
}

function scoreL2Binding(
  b: AiConversationBinding,
  fp: ConversationFingerprint
): number | null {
  const scopeExact = b.appId === fp.appId;
  const scopeRelay = Boolean(fp.relayAppId && b.appId === fp.relayAppId);
  const scopeAny = b.appId === 'any';
  if (!scopeExact && !scopeRelay && !scopeAny) return null;

  const titlePool = `${fp.conversationTitle ?? ''} ${fp.keywords.join(' ')}`.toLowerCase();
  const patternPool = (fp.filenamePattern ?? '').toLowerCase();
  const urlPool = (fp.extractedUrl ?? '').toLowerCase();

  let hasAnyCriterion = false;
  let kwHits = 0;
  let longestHit = 0;
  let patternHit = false;
  let urlHit = false;

  const validKeywords = (b.titleKeywords ?? []).filter(isKeywordValid);
  if (validKeywords.length > 0) {
    hasAnyCriterion = true;
    for (const kw of validKeywords) {
      const lowerKw = kw.trim().toLowerCase();
      if (titlePool.includes(lowerKw) || patternPool.includes(lowerKw)) {
        kwHits += 1;
        if (lowerKw.length > longestHit) longestHit = lowerKw.length;
      }
    }
    if (kwHits === 0) return null;
  }

  if (b.filenamePattern?.trim()) {
    hasAnyCriterion = true;
    const normPat = b.filenamePattern.trim().toLowerCase();
    if (!patternPool || !patternPool.includes(normPat)) return null;
    patternHit = true;
    if (normPat.length > longestHit) longestHit = normPat.length;
  }

  if (b.urlContains?.trim()) {
    hasAnyCriterion = true;
    const normUrl = b.urlContains.trim().toLowerCase();
    if (!urlPool || !urlPool.includes(normUrl)) return null;
    urlHit = true;
    if (normUrl.length > longestHit) longestHit = normUrl.length;
  }

  if (!hasAnyCriterion) return null;

  return (
    (scopeExact ? 4 : scopeRelay ? 2 : 0) +
    (urlHit ? 3 : 0) +
    (patternHit ? 2 : 0) +
    Math.min(kwHits, 3) +
    Math.min(longestHit / 10, 1)
  );
}

/**
 * Deterministic 3-tier matching chain: L1 (exact conversationKey) > L2 (app + keywords/pattern/url) > L3 (active session).
 * Neon P0 #5: L3 MUST NOT match when fp.relayAppId is set, preventing forwarded files from hijacking a user's active AI session.
 */
export function matchBinding(
  fp: ConversationFingerprint,
  bindings: readonly AiConversationBinding[],
  categories: readonly Category[]
): BindingMatchResult {
  const validCatIds = new Set(categories.map((c) => c.id));
  const eligible = bindings.filter((b) => b.enabled && validCatIds.has(b.categoryId));

  // L1: exact conversationKey (works across relay apps because key is app-namespaced)
  if (fp.conversationKey) {
    const l1Candidates = eligible
      .filter((b) => b.level === 'L1' && b.conversationKey === fp.conversationKey)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (l1Candidates.length > 0) {
      const winner = l1Candidates[0];
      return {
        matched: true,
        binding: winner,
        level: 'L1',
        reason: `精确匹配 ${fp.appName} 对话指纹`,
        fingerprint: fp,
      };
    }
  }

  // L2: AI app + title keywords / filename pattern / url fragment
  let bestL2: { binding: AiConversationBinding; score: number } | null = null;
  for (const b of eligible) {
    if (b.level !== 'L2') continue;
    const score = scoreL2Binding(b, fp);
    if (score === null) continue;
    if (
      !bestL2 ||
      score > bestL2.score ||
      (score === bestL2.score && b.updatedAt > bestL2.binding.updatedAt)
    ) {
      bestL2 = { binding: b, score };
    }
  }

  if (bestL2) {
    return {
      matched: true,
      binding: bestL2.binding,
      level: 'L2',
      reason: `命中规则「${bestL2.binding.label}」`,
      fingerprint: fp,
    };
  }

  // L3: active session binding for non-relayed AI/custom sources
  const appDesc = getAppDescriptor(fp.appId);
  if (!fp.relayAppId && fp.appId !== 'unknown' && !isRelayKind(appDesc.kind)) {
    const l3Candidates = eligible
      .filter((b) => b.level === 'L3' && b.appId === fp.appId && b.isActive)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (l3Candidates.length > 0) {
      const winner = l3Candidates[0];
      return {
        matched: true,
        binding: winner,
        level: 'L3',
        reason: `命中 ${fp.appName} 当前置顶对话`,
        fingerprint: fp,
      };
    }
  }

  return {
    matched: false,
    reason: fp.relayAppId
      ? `来自 ${getAppDescriptor(fp.relayAppId).name} 转发，未命中 L1/L2（已防误触 L3）`
      : '未命中任何绑定规则，已暂存未分类',
    fingerprint: fp,
  };
}
