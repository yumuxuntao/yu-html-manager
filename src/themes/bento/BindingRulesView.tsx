import React, { useMemo, useState } from 'react';
import { Plus, Shield, Sparkles, Trash2, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { AiBadge } from './components/AiBadge';
import {
  findCategoryColor,
  findCategoryName,
  formatRelativeTime,
  getActiveL3BindingMap,
  getSortedCategories,
} from './helpers';

interface BindingRulesViewProps {
  controller: AppController;
}

const LEVEL_ORDER: Record<BindingLevel, number> = { L1: 0, L2: 1, L3: 2 };

export const BindingRulesView: React.FC<BindingRulesViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [creating, setCreating] = useState(false);
  const [formAppId, setFormAppId] = useState('deepseek');
  const [formLevel, setFormLevel] = useState<BindingLevel>('L2');
  const [formCatId, setFormCatId] = useState(() => {
    const first = state.categories.find((c) => c.id !== INBOX_CATEGORY_ID);
    return first?.id ?? INBOX_CATEGORY_ID;
  });
  const [formLabel, setFormLabel] = useState('');
  const [formKeywords, setFormKeywords] = useState('');
  const [formFilename, setFormFilename] = useState('');
  const [formUrlContains, setFormUrlContains] = useState('');
  const [formConversationKey, setFormConversationKey] = useState('');

  const activeL3Map = useMemo(() => getActiveL3BindingMap(state.bindings), [state.bindings]);
  const sortedCategories = useMemo(() => getSortedCategories(state.categories), [state.categories]);

  const l1Count = state.bindings.filter((b) => b.level === 'L1').length;
  const l2Count = state.bindings.filter((b) => b.level === 'L2').length;
  const totalHits = state.bindings.reduce((sum, b) => sum + b.hitCount, 0);

  const orderedRules = useMemo(
    () =>
      [...state.bindings]
        .filter((b) => b.level !== 'L3')
        .sort((a, b) => {
          if (a.level !== b.level) return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
          return b.updatedAt - a.updatedAt;
        }),
    [state.bindings]
  );

  const handleSubmitRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const keywords = formKeywords
      .split(/[,，|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const label =
      formLabel.trim() ||
      (formLevel === 'L1'
        ? `精确会话 ${formConversationKey.trim().slice(0, 12)}`
        : formLevel === 'L3'
          ? '置顶活跃会话'
          : keywords.join('/') || formFilename.trim() || '自定义规则');

    if (formLevel === 'L3') {
      await actions.setActiveSessionBinding(formAppId, formCatId, label);
    } else {
      await actions.createBinding({
        appId: formAppId,
        categoryId: formCatId,
        level: formLevel,
        label,
        conversationKey: formLevel === 'L1' ? formConversationKey.trim() || undefined : undefined,
        titleKeywords: formLevel === 'L2' && keywords.length > 0 ? keywords : undefined,
        filenamePattern: formLevel === 'L2' ? formFilename.trim() || undefined : undefined,
        urlContains: formLevel === 'L2' ? formUrlContains.trim() || undefined : undefined,
      });
    }

    setFormLabel('');
    setFormKeywords('');
    setFormFilename('');
    setFormUrlContains('');
    setFormConversationKey('');
    setCreating(false);
  };

  return (
    <div className="space-y-3 px-3 pb-4 pt-2.5">
      {/* Header actions */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold">AI 对话绑定引擎</h2>
          <p className="text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
            优先级：L1 精确对话 &gt; L2 关键词/文件名 &gt; L3 置顶会话
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="inline-flex h-[32px] items-center gap-1 rounded-[7px] border px-2 text-[11.5px] font-semibold"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
            }}
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--bento-accent)' }} />
            模拟
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex h-[32px] items-center gap-1 rounded-[7px] px-2.5 text-[11.5px] font-semibold"
            style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            规则
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div
        className="grid grid-cols-3 overflow-hidden rounded-[10px] border"
        style={{
          backgroundColor: 'var(--bento-surface)',
          borderColor: 'var(--bento-border)',
        }}
      >
        <div className="border-r px-3 py-2" style={{ borderColor: 'var(--bento-border)' }}>
          <div
            className="bento-mono tabular-nums text-[18px] font-bold leading-tight"
            style={{ color: activeL3Map.size > 0 ? 'var(--bento-live)' : 'var(--bento-text)' }}
          >
            {activeL3Map.size}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            L3 活跃通道
          </div>
        </div>
        <div className="border-r px-3 py-2" style={{ borderColor: 'var(--bento-border)' }}>
          <div className="bento-mono tabular-nums text-[18px] font-bold leading-tight">
            {l1Count + l2Count}
          </div>
          <div className="bento-mono text-[10.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            L1:{l1Count} · L2:{l2Count}
          </div>
        </div>
        <div className="px-3 py-2">
          <div className="bento-mono tabular-nums text-[18px] font-bold leading-tight">
            {totalHits}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            累计自动命中
          </div>
        </div>
      </div>

      {/* New rule form */}
      {creating && (
        <form
          onSubmit={handleSubmitRule}
          className="space-y-2.5 rounded-[10px] border p-3"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border-strong)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold">新建自动归类规则</span>
            <button
              type="button"
              aria-label="取消"
              onClick={() => setCreating(false)}
              style={{ color: 'var(--bento-text-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={formAppId}
              onChange={(e) => setFormAppId(e.target.value)}
              className="h-[34px] rounded-[6px] border px-2 text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            >
              {PRIMARY_AI_APPS.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name}
                </option>
              ))}
            </select>
            <select
              value={formCatId}
              onChange={(e) => setFormCatId(e.target.value)}
              className="h-[34px] rounded-[6px] border px-2 text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            >
              {sortedCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  → {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(['L1', 'L2', 'L3'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setFormLevel(lvl)}
                className="bento-mono h-[30px] rounded-[6px] border text-[11px] font-bold"
                style={
                  formLevel === lvl
                    ? {
                        backgroundColor: 'var(--bento-accent-soft)',
                        borderColor: 'var(--bento-accent)',
                        color: 'var(--bento-accent)',
                      }
                    : {
                        backgroundColor: 'var(--bento-surface-2)',
                        borderColor: 'var(--bento-border)',
                        color: 'var(--bento-text-muted)',
                      }
                }
              >
                {lvl === 'L1' ? 'L1 精确ID' : lvl === 'L2' ? 'L2 关键词' : 'L3 置顶'}
              </button>
            ))}
          </div>

          <input
            value={formLabel}
            onChange={(e) => setFormLabel(e.target.value)}
            placeholder="规则/对话备注名（可选）"
            className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
            style={{
              backgroundColor: 'var(--bento-surface-2)',
              borderColor: 'var(--bento-border)',
            }}
          />

          {formLevel === 'L1' && (
            <input
              required
              value={formConversationKey}
              onChange={(e) => setFormConversationKey(e.target.value)}
              placeholder="对话 UUID / Share ID（必填）"
              className="bento-mono h-[34px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--bento-surface-2)',
                borderColor: 'var(--bento-border)',
              }}
            />
          )}

          {formLevel === 'L2' && (
            <div className="space-y-1.5">
              <input
                value={formKeywords}
                onChange={(e) => setFormKeywords(e.target.value)}
                placeholder="标题关键词（用逗号或 | 分隔，如：看板,ECharts）"
                className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                style={{
                  backgroundColor: 'var(--bento-surface-2)',
                  borderColor: 'var(--bento-border)',
                }}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={formFilename}
                  onChange={(e) => setFormFilename(e.target.value)}
                  placeholder="文件名特征（可选）"
                  className="bento-mono h-[32px] rounded-[6px] border px-2 text-[11.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
                <input
                  value={formUrlContains}
                  onChange={(e) => setFormUrlContains(e.target.value)}
                  placeholder="URL 包含（可选）"
                  className="bento-mono h-[32px] rounded-[6px] border px-2 text-[11.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            className="h-[36px] w-full rounded-[7px] text-[12.5px] font-semibold"
            style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
          >
            保存绑定规则
          </button>
        </form>
      )}

      {/* Section 1: L3 Active Session Switchboard */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <h3 className="text-[12px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
            置顶活跃会话（L3 · 兜底免选类）
          </h3>
          <span
            className="inline-flex items-center gap-1 text-[10.5px]"
            style={{ color: 'var(--bento-text-subtle)' }}
          >
            <Shield className="h-3 w-3" />
            中转转发不误触
          </span>
        </div>

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {PRIMARY_AI_APPS.map((app, idx) => {
            const active = activeL3Map.get(app.id);
            const fallbackCatId =
              active?.categoryId ??
              sortedCategories.find((c) => c.id !== INBOX_CATEGORY_ID)?.id ??
              INBOX_CATEGORY_ID;

            return (
              <div
                key={app.id}
                className={`flex items-center gap-2 px-3 py-2 ${idx > 0 ? 'border-t' : ''}`}
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <AiBadge appId={app.id} size="sm" live={Boolean(active)} />
                <span className="w-[62px] shrink-0 truncate text-[12.5px] font-semibold">
                  {app.name}
                </span>
                <select
                  aria-label={`${app.name} 目标分类`}
                  value={active ? active.categoryId : ''}
                  onChange={(e) => {
                    const nextCatId = e.target.value;
                    if (!nextCatId) {
                      void actions.setActiveSessionBinding(app.id, null);
                    } else {
                      void actions.setActiveSessionBinding(
                        app.id,
                        nextCatId,
                        `${app.name} 置顶会话`
                      );
                    }
                  }}
                  className="h-[30px] min-w-0 flex-1 rounded-[6px] border px-2 text-[11.5px] outline-none"
                  style={{
                    backgroundColor: active ? 'var(--bento-live-soft)' : 'var(--bento-surface-2)',
                    borderColor: active
                      ? 'color-mix(in srgb, var(--bento-live) 35%, var(--bento-border))'
                      : 'var(--bento-border)',
                    color: active ? 'var(--bento-text)' : 'var(--bento-text-subtle)',
                  }}
                >
                  <option value="">未绑定</option>
                  {sortedCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      → {cat.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(active)}
                  aria-label={`切换 ${app.name} L3 开关`}
                  onClick={() =>
                    void actions.setActiveSessionBinding(
                      app.id,
                      active ? null : fallbackCatId,
                      `${app.name} 置顶会话`
                    )
                  }
                  className="bento-mono h-[26px] w-[44px] shrink-0 rounded-[5px] border text-[10px] font-bold"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--bento-live-soft)',
                          borderColor: 'color-mix(in srgb, var(--bento-live) 45%, transparent)',
                          color: 'var(--bento-live)',
                        }
                      : {
                          backgroundColor: 'var(--bento-surface-2)',
                          borderColor: 'var(--bento-border)',
                          color: 'var(--bento-text-subtle)',
                        }
                  }
                >
                  {active ? 'ON' : 'OFF'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: L1 / L2 Rules Table */}
      <section className="space-y-1.5">
        <h3 className="px-0.5 text-[12px] font-semibold" style={{ color: 'var(--bento-text-muted)' }}>
          精确与关键词规则（L1 / L2）
        </h3>

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {orderedRules.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12px]" style={{ color: 'var(--bento-text-muted)' }}>
              暂无 L1 / L2 规则。可在打开 AI HTML 时勾选「绑定此对话」，或点击上方「+ 规则」创建。
            </div>
          ) : (
            orderedRules.map((rule, idx) => {
              const catName = findCategoryName(state.categories, rule.categoryId);
              const catColor = findCategoryColor(state.categories, rule.categoryId);
              const patternSummary =
                rule.level === 'L1'
                  ? `ID: ${rule.conversationKey ?? '—'}`
                  : [
                      rule.titleKeywords?.length ? `词: ${rule.titleKeywords.join('|')}` : null,
                      rule.filenamePattern ? `文件: ${rule.filenamePattern}` : null,
                      rule.urlContains ? `URL: ${rule.urlContains}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || rule.label;

              return (
                <div
                  key={rule.id}
                  className={`bento-row-cv space-y-1 px-3 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                  style={{ borderColor: 'var(--bento-border)', opacity: rule.enabled ? 1 : 0.62 }}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="bento-mono shrink-0 rounded-[4px] border px-1.5 py-px text-[9.5px] font-bold"
                      style={
                        rule.level === 'L1'
                          ? {
                              backgroundColor: 'var(--bento-accent-soft)',
                              borderColor: 'color-mix(in srgb, var(--bento-accent) 40%, transparent)',
                              color: 'var(--bento-accent)',
                            }
                          : {
                              backgroundColor: 'var(--bento-surface-2)',
                              borderColor: 'var(--bento-border-strong)',
                              color: 'var(--bento-text)',
                            }
                      }
                    >
                      {rule.level}
                    </span>
                    <AiBadge appId={rule.appId} size="xs" />
                    <span className="bento-mono min-w-0 flex-1 truncate text-[11.5px] font-medium">
                      {patternSummary}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      onClick={() => void actions.toggleBindingEnabled(rule.id)}
                      className="bento-mono h-[22px] shrink-0 rounded-[4px] border px-1.5 text-[9.5px] font-bold"
                      style={
                        rule.enabled
                          ? {
                              backgroundColor: 'var(--bento-live-soft)',
                              borderColor: 'color-mix(in srgb, var(--bento-live) 45%, transparent)',
                              color: 'var(--bento-live)',
                            }
                          : {
                              backgroundColor: 'var(--bento-surface-2)',
                              borderColor: 'var(--bento-border)',
                              color: 'var(--bento-text-subtle)',
                            }
                      }
                    >
                      {rule.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--bento-text-muted)' }}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: catColor }}
                      />
                      <span className="truncate">→ {catName}</span>
                      <span className="bento-mono tabular-nums shrink-0">
                        · 命中 {rule.hitCount}
                      </span>
                      {rule.lastMatchedAt && (
                        <span className="bento-mono tabular-nums shrink-0">
                          · {formatRelativeTime(rule.lastMatchedAt)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`删除规则 ${rule.label}`}
                      onClick={() => void actions.deleteBinding(rule.id)}
                      className="shrink-0 rounded-[4px] p-1 opacity-70 hover:opacity-100"
                      style={{ color: 'var(--bento-danger)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
