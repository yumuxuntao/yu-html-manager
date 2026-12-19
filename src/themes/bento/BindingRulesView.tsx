import React, { useMemo, useState } from 'react';
import { Play, Plus, Trash2, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS } from '../../core/binding/aiRegistry';
import type { AppController, BindingLevel } from '../../core/types';
import { AiBadge, SwitchPill } from './components/AiBadge';
import {
  findCategoryName,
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
        ? `对话 ${formConversationKey.trim().slice(0, 12)}`
        : formLevel === 'L3'
          ? '默认分类'
          : keywords.join('/') || formFilename.trim() || '关键词规则');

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
    <div className="space-y-4 px-3.5 pb-5 pt-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-[14.5px] font-semibold">自动归类</h2>
          <p className="text-[11.5px]" style={{ color: 'var(--bento-text-muted)' }}>
            绑定后，从对应对话打开 HTML 自动存入分类
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => actions.setSimulatorOpen(true)}
            className="inline-flex h-[32px] items-center gap-1 rounded-[7px] border px-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--bento-surface)',
              borderColor: 'var(--bento-border)',
            }}
          >
            <Play className="h-3 w-3" style={{ color: 'var(--bento-text-muted)' }} />
            模拟
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex h-[32px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
            style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            规则
          </button>
        </div>
      </div>

      {/* Create rule form */}
      {creating && (
        <form
          onSubmit={handleSubmitRule}
          className="space-y-2.5 rounded-[10px] border p-3.5"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border-strong)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold">新建自动归类规则</span>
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
                  存入「{cat.name}」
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
                className="h-[30px] rounded-[6px] border text-[11.5px] font-medium"
                style={
                  formLevel === lvl
                    ? {
                        backgroundColor: 'var(--bento-accent-soft)',
                        borderColor: 'var(--bento-accent)',
                        color: 'var(--bento-text)',
                      }
                    : {
                        backgroundColor: 'var(--bento-surface-2)',
                        borderColor: 'var(--bento-border)',
                        color: 'var(--bento-text-muted)',
                      }
                }
              >
                {lvl === 'L1' ? '按对话 ID' : lvl === 'L2' ? '按关键词' : '应用默认'}
              </button>
            ))}
          </div>

          <input
            value={formLabel}
            onChange={(e) => setFormLabel(e.target.value)}
            placeholder="备注名（可选）"
            className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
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
              placeholder="对话链接中的 ID"
              className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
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
                placeholder="标题关键词（用逗号分隔）"
                className="h-[34px] w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                style={{
                  backgroundColor: 'var(--bento-surface-2)',
                  borderColor: 'var(--bento-border)',
                }}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={formFilename}
                  onChange={(e) => setFormFilename(e.target.value)}
                  placeholder="文件名包含（可选）"
                  className="h-[32px] rounded-[6px] border px-2 text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                  }}
                />
                <input
                  value={formUrlContains}
                  onChange={(e) => setFormUrlContains(e.target.value)}
                  placeholder="网址包含（可选）"
                  className="h-[32px] rounded-[6px] border px-2 text-[12px] outline-none"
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
            className="h-[36px] w-full rounded-[7px] text-[12.5px] font-medium"
            style={{ backgroundColor: 'var(--bento-accent)', color: 'var(--bento-accent-fg)' }}
          >
            保存规则
          </button>
        </form>
      )}

      {/* Section 1: Per-app default switches */}
      <section className="space-y-1.5">
        <div className="px-0.5 text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
          按应用默认归类（微信转发不触发）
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
                className={`flex items-center gap-2.5 px-3.5 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                style={{ borderColor: 'var(--bento-border)' }}
              >
                <AiBadge appId={app.id} size="sm" live={Boolean(active)} />
                <span className="w-[64px] shrink-0 truncate text-[13px] font-medium">
                  {app.name}
                </span>
                <select
                  aria-label={`${app.name} 默认分类`}
                  value={active ? active.categoryId : ''}
                  onChange={(e) => {
                    const nextCatId = e.target.value;
                    if (!nextCatId) {
                      void actions.setActiveSessionBinding(app.id, null);
                    } else {
                      void actions.setActiveSessionBinding(
                        app.id,
                        nextCatId,
                        `${app.name} 默认分类`
                      );
                    }
                  }}
                  className="h-[30px] min-w-0 flex-1 rounded-[6px] border px-2 text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--bento-surface-2)',
                    borderColor: 'var(--bento-border)',
                    color: active ? 'var(--bento-text)' : 'var(--bento-text-subtle)',
                  }}
                >
                  <option value="">未开启</option>
                  {sortedCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                <SwitchPill
                  checked={Boolean(active)}
                  onChange={() =>
                    void actions.setActiveSessionBinding(
                      app.id,
                      active ? null : fallbackCatId,
                      `${app.name} 默认分类`
                    )
                  }
                  label={`${app.name} 默认归类开关`}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Specific conversation / keyword rules */}
      <section className="space-y-1.5">
        <div className="px-0.5 text-[12px] font-medium" style={{ color: 'var(--bento-text-muted)' }}>
          已绑定的对话与关键词
        </div>

        <div
          className="overflow-hidden rounded-[10px] border"
          style={{
            backgroundColor: 'var(--bento-surface)',
            borderColor: 'var(--bento-border)',
          }}
        >
          {orderedRules.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12.5px]" style={{ color: 'var(--bento-text-muted)' }}>
              还没有对话绑定规则，保存 HTML 时勾选「记住此对话」即可自动创建
            </div>
          ) : (
            orderedRules.map((rule, idx) => {
              const catName = findCategoryName(state.categories, rule.categoryId);
              const detail =
                rule.level === 'L1'
                  ? `精确对话 · 自动存入「${catName}」`
                  : [
                      rule.titleKeywords?.length ? `含「${rule.titleKeywords.join(' / ')}」` : null,
                      rule.filenamePattern ? `文件名含「${rule.filenamePattern}」` : null,
                      rule.urlContains ? `网址含「${rule.urlContains}」` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') + ` · 存入「${catName}」`;

              return (
                <div
                  key={rule.id}
                  className={`bento-row-cv flex items-center gap-2.5 px-3.5 py-2.5 ${
                    idx > 0 ? 'border-t' : ''
                  }`}
                  style={{ borderColor: 'var(--bento-border)', opacity: rule.enabled ? 1 : 0.58 }}
                >
                  <AiBadge appId={rule.appId} size="sm" live={rule.enabled} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{rule.label}</div>
                    <div
                      className="truncate text-[11.5px]"
                      style={{ color: 'var(--bento-text-muted)' }}
                    >
                      {detail}
                    </div>
                  </div>
                  <SwitchPill
                    checked={rule.enabled}
                    onChange={() => void actions.toggleBindingEnabled(rule.id)}
                    label={`启用规则 ${rule.label}`}
                  />
                  <button
                    type="button"
                    aria-label={`删除规则 ${rule.label}`}
                    onClick={() => void actions.deleteBinding(rule.id)}
                    className="shrink-0 rounded-[5px] p-1 opacity-55 hover:opacity-100"
                    style={{ color: 'var(--bento-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
