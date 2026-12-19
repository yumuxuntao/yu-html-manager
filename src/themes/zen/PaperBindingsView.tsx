import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AiConversationBinding, AppController, BindingLevel } from '../../core/types';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { LEVEL_HINTS, LEVEL_LABELS } from './helpers';

interface PaperBindingsViewProps {
  controller: AppController;
}

export const PaperBindingsView: React.FC<PaperBindingsViewProps> = ({ controller }) => {
  const { state, actions } = controller;
  const [showUnbound, setShowUnbound] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<
    | { kind: 'binding'; binding: AiConversationBinding }
    | { kind: 'activate'; appId: string; appName: string }
    | null
  >(null);

  const nonInboxCategories = useMemo(
    () =>
      state.categories
        .filter((c) => !c.isSystem && c.id !== INBOX_CATEGORY_ID)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const categoryMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  // Create rule sheet local state
  const [draftAppId, setDraftAppId] = useState<string>(PRIMARY_AI_APPS[0].id);
  const [draftCatId, setDraftCatId] = useState<string>(nonInboxCategories[0]?.id ?? INBOX_CATEGORY_ID);
  const [draftLevel, setDraftLevel] = useState<BindingLevel>('L3');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [draftKeywords, setDraftKeywords] = useState('');
  const [draftFilename, setDraftFilename] = useState('');

  const { boundGroups, unboundApps } = useMemo(() => {
    const byApp = new Map<string, AiConversationBinding[]>();
    for (const b of state.bindings) {
      const list = byApp.get(b.appId) ?? [];
      list.push(b);
      byApp.set(b.appId, list);
    }

    const bound: Array<{ appId: string; rules: AiConversationBinding[] }> = [];
    const unbound: string[] = [];

    for (const app of PRIMARY_AI_APPS) {
      const rules = byApp.get(app.id);
      if (rules && rules.length > 0) {
        rules.sort((a, b) => {
          if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
          const rank: Record<BindingLevel, number> = { L3: 0, L1: 1, L2: 2 };
          return rank[a.level] - rank[b.level];
        });
        bound.push({ appId: app.id, rules });
        byApp.delete(app.id);
      } else {
        unbound.push(app.id);
      }
    }

    // Include any custom/relay app bindings if present
    for (const [appId, rules] of byApp.entries()) {
      bound.push({ appId, rules });
    }

    return { boundGroups: bound, unboundApps: unbound };
  }, [state.bindings]);

  const activeChannelCount = useMemo(
    () => state.bindings.filter((b) => b.level === 'L3' && b.isActive && b.enabled).length,
    [state.bindings]
  );

  const openCreateModal = (presetAppId?: string) => {
    setDraftAppId(presetAppId ?? PRIMARY_AI_APPS[0].id);
    setDraftCatId(nonInboxCategories[0]?.id ?? INBOX_CATEGORY_ID);
    setDraftLevel('L3');
    setDraftLabel('');
    setDraftKey('');
    setDraftKeywords('');
    setDraftFilename('');
    setCreateOpen(true);
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftCatId || draftCatId === INBOX_CATEGORY_ID) return;
    if (draftLevel === 'L3') {
      await actions.setActiveSessionBinding(draftAppId, draftCatId, draftLabel.trim() || '当前置顶对话');
    } else {
      const keywords = draftKeywords
        .split(/[,，/\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      await actions.createBinding({
        appId: draftAppId,
        categoryId: draftCatId,
        level: draftLevel,
        label:
          draftLabel.trim() ||
          (draftLevel === 'L1'
            ? draftKey.trim().slice(0, 14) || '精确对话规则'
            : keywords.join(' / ') || draftFilename.trim() || '关键词规则'),
        conversationKey: draftLevel === 'L1' ? draftKey.trim() || undefined : undefined,
        titleKeywords: draftLevel === 'L2' && keywords.length ? keywords : undefined,
        filenamePattern: draftLevel === 'L2' ? draftFilename.trim() || undefined : undefined,
      });
    }
    setCreateOpen(false);
  };

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header
        className="sticky top-0 z-20 border-b px-4 pb-3 pt-3"
        style={{
          backgroundColor: 'var(--zp-bg)',
          borderColor: 'var(--zp-border)',
          paddingTop: 'calc(12px + var(--hv-safe-top))',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="zp-serif text-[22px] font-semibold tracking-wide">对话绑定</h1>
            <span className="text-[12px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
              {activeChannelCount} 个活跃通道
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => actions.setSimulatorOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-full border px-3 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-primary)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--zp-accent)' }} />
              模拟
            </button>
            <button
              type="button"
              aria-label="新建绑定规则"
              onClick={() => openCreateModal()}
              className="zp-tap -mr-2 flex items-center justify-center rounded-full"
              style={{ color: 'var(--zp-ink-primary)' }}
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-[12px] leading-snug" style={{ color: 'var(--zp-ink-tertiary)' }}>
          绑定后，从对应 AI 对话打开 HTML 自动归类保存，免选类且支持 4 秒撤销。
        </p>
      </header>

      <div
        className="flex-1 space-y-5 px-4 pt-4"
        style={{ paddingBottom: 'calc(92px + var(--hv-safe-bottom))' }}
      >
        {boundGroups.length === 0 && (
          <div
            className="rounded-[12px] border border-dashed p-5 text-center"
            style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border-strong)' }}
          >
            <p className="zp-serif text-[16px] font-medium">尚未绑定任何 AI 对话</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--zp-ink-tertiary)' }}>
              点击右上「模拟」体验 DeepSeek / ChatGPT / Claude 打开 HTML 自动归类，或手动添加置顶通道。
            </p>
            <button
              type="button"
              onClick={() => openCreateModal('deepseek')}
              className="mt-3.5 min-h-[40px] rounded-[10px] px-4 text-[12.5px] font-semibold"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              + 绑定第一个 AI 通道
            </button>
          </div>
        )}

        {boundGroups.map(({ appId, rules }) => {
          const app = getAppDescriptor(appId);
          return (
            <section key={appId}>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: app.brandColor }} />
                  <h2 className="text-[13.5px] font-semibold" style={{ color: 'var(--zp-ink-primary)' }}>
                    {app.name}
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] tabular-nums" style={{ color: 'var(--zp-ink-tertiary)' }}>
                    {rules.length} 条规则
                  </span>
                  <button
                    type="button"
                    onClick={() => openCreateModal(appId)}
                    className="text-[11.5px] font-medium"
                    style={{ color: 'var(--zp-accent)' }}
                  >
                    + 添加
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {rules.map((rule) => {
                  const targetCat = categoryMap.get(rule.categoryId);
                  const isActiveL3 = rule.level === 'L3' && rule.isActive;
                  return (
                    <div
                      key={rule.id}
                      className="rounded-[12px] border px-3.5 py-3 transition-opacity"
                      style={{
                        backgroundColor:
                          isActiveL3 && rule.enabled ? 'var(--zp-accent-soft)' : 'var(--zp-surface)',
                        borderColor:
                          isActiveL3 && rule.enabled ? 'var(--zp-accent)' : 'var(--zp-border)',
                        opacity: rule.enabled ? 1 : 0.65,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                              style={{
                                backgroundColor: isActiveL3
                                  ? 'var(--zp-accent)'
                                  : 'var(--zp-surface-subtle)',
                                color: isActiveL3
                                  ? 'var(--zp-accent-fg)'
                                  : 'var(--zp-ink-secondary)',
                              }}
                            >
                              {isActiveL3 ? '置顶 L3' : rule.level}
                            </span>
                            <span
                              className="truncate text-[13.5px] font-semibold"
                              style={{ color: 'var(--zp-ink-primary)' }}
                            >
                              {rule.label}
                            </span>
                          </div>

                          <div
                            className="mt-1 truncate text-[11.5px] tabular-nums"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            {rule.level === 'L1' && rule.conversationKey && `ID: #${rule.conversationKey.slice(0, 12)} · `}
                            {rule.level === 'L2' && rule.titleKeywords?.length
                              ? `关键词: ${rule.titleKeywords.join(' / ')} · `
                              : null}
                            {rule.level === 'L2' && rule.filenamePattern
                              ? `文件: ${rule.filenamePattern} · `
                              : null}
                            {LEVEL_LABELS[rule.level]} · 命中 {rule.hitCount} 次
                            {!rule.enabled && rule.disabledReason === 'category_deleted' ? ' · 原分类已删' : ''}
                            {!rule.enabled && rule.disabledReason !== 'category_deleted' ? ' · 已暂停' : ''}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center">
                          <button
                            type="button"
                            aria-label={rule.enabled ? '暂停规则' : '启用规则'}
                            onClick={() => void actions.toggleBindingEnabled(rule.id)}
                            className="flex h-9 w-9 items-center justify-center rounded-full"
                            style={{ color: rule.enabled ? 'var(--zp-accent)' : 'var(--zp-ink-tertiary)' }}
                          >
                            {rule.enabled ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                          </button>
                          <button
                            type="button"
                            aria-label="删除规则"
                            onClick={() => void actions.deleteBinding(rule.id)}
                            className="-mr-1.5 flex h-9 w-9 items-center justify-center rounded-full"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center justify-between border-t pt-2" style={{ borderColor: 'var(--zp-border)' }}>
                        <span className="text-[11.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                          自动归入
                        </span>
                        <button
                          type="button"
                          onClick={() => setPickerTarget({ kind: 'binding', binding: rule })}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium"
                          style={{
                            backgroundColor: 'var(--zp-surface)',
                            borderColor: 'var(--zp-border-strong)',
                            color: 'var(--zp-ink-primary)',
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: targetCat?.color ?? 'var(--zp-ink-tertiary)' }}
                          />
                          {targetCat?.name ?? '未分类'}
                          <ChevronDown className="h-3 w-3 opacity-60" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}

        {/* Collapsible unbound AI apps */}
        {unboundApps.length > 0 && (
          <section className="pt-1">
            <button
              type="button"
              onClick={() => setShowUnbound((v) => !v)}
              className="flex min-h-[44px] w-full items-center justify-between rounded-[12px] border border-dashed px-3.5 text-[12.5px]"
              style={{
                borderColor: 'var(--zp-border-strong)',
                color: 'var(--zp-ink-secondary)',
                backgroundColor: 'transparent',
              }}
            >
              <span className="truncate">
                未绑定应用（{unboundApps.length}）：
                {unboundApps
                  .slice(0, 4)
                  .map((id) => getAppDescriptor(id).name)
                  .join(' · ')}
                {unboundApps.length > 4 ? ' …' : ''}
              </span>
              {showUnbound ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
            </button>

            {showUnbound && (
              <div
                className="mt-2.5 overflow-hidden rounded-[12px] border"
                style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
              >
                {unboundApps.map((appId, idx) => {
                  const app = getAppDescriptor(appId);
                  return (
                    <div
                      key={appId}
                      className={`flex min-h-[50px] items-center justify-between px-3.5 py-2 ${idx > 0 ? 'border-t' : ''}`}
                      style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: app.brandColor }} />
                        <span className="text-[13.5px] font-medium">{app.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPickerTarget({ kind: 'activate', appId: app.id, appName: app.name })}
                        className="rounded-full border px-3 py-1.5 text-[12px] font-medium"
                        style={{
                          borderColor: 'var(--zp-border-strong)',
                          color: 'var(--zp-accent)',
                          backgroundColor: 'var(--zp-surface-subtle)',
                        }}
                      >
                        + 设为置顶
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Category picker for switching rule target or activating L3 */}
      <CategoryPickerSheet
        open={pickerTarget !== null}
        title={
          pickerTarget?.kind === 'binding'
            ? `修改「${pickerTarget.binding.label}」目标分类`
            : `为「${pickerTarget?.appName ?? ''}」绑定置顶会话分类`
        }
        subtitle={
          pickerTarget?.kind === 'activate'
            ? '此后从该应用直接打开的 HTML 将免选类自动归入此分类'
            : undefined
        }
        categories={nonInboxCategories}
        selectedId={pickerTarget?.kind === 'binding' ? pickerTarget.binding.categoryId : null}
        allowClear={pickerTarget?.kind === 'binding' && pickerTarget.binding.isActive}
        clearLabel="解除此置顶通道"
        onSelect={async (catId) => {
          if (!pickerTarget) return;
          if (pickerTarget.kind === 'binding') {
            if (pickerTarget.binding.level === 'L3' && pickerTarget.binding.isActive) {
              await actions.setActiveSessionBinding(pickerTarget.binding.appId, catId, pickerTarget.binding.label);
            } else {
              await actions.updateBinding(pickerTarget.binding.id, { categoryId: catId, enabled: true, disabledReason: undefined });
            }
          } else {
            await actions.setActiveSessionBinding(pickerTarget.appId, catId, '活跃会话');
          }
        }}
        onClear={
          pickerTarget?.kind === 'binding'
            ? async () => {
                await actions.setActiveSessionBinding(pickerTarget.binding.appId, null);
              }
            : undefined
        }
        onCreateCategory={(name, color) => actions.createCategory(name, color, 'folder')}
        onClose={() => setPickerTarget(null)}
      />

      {/* New manual binding rule sheet */}
      {createOpen && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateRule}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-3 rounded-t-[20px] border-t px-4 pt-3 zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border-strong)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">新建 AI 对话绑定规则</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setCreateOpen(false)}
                className="zp-tap -mr-2 flex items-center justify-center rounded-full"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                  来源应用
                </label>
                <select
                  value={draftAppId}
                  onChange={(e) => setDraftAppId(e.target.value)}
                  className="min-h-[42px] w-full rounded-[10px] border px-2.5 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--zp-surface)',
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-primary)',
                  }}
                >
                  {PRIMARY_AI_APPS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                  自动归入分类
                </label>
                <select
                  value={draftCatId}
                  onChange={(e) => setDraftCatId(e.target.value)}
                  className="min-h-[42px] w-full rounded-[10px] border px-2.5 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--zp-surface)',
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-primary)',
                  }}
                >
                  {nonInboxCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['L3', 'L1', 'L2'] as const).map((lv) => {
                  const active = draftLevel === lv;
                  return (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => setDraftLevel(lv)}
                      className="min-h-[38px] rounded-[10px] border text-[12px] font-medium"
                      style={{
                        backgroundColor: active ? 'var(--zp-accent-soft)' : 'var(--zp-surface)',
                        borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                        color: active ? 'var(--zp-accent)' : 'var(--zp-ink-secondary)',
                      }}
                    >
                      {lv} · {LEVEL_LABELS[lv]}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px]" style={{ color: 'var(--zp-ink-tertiary)' }}>
                {LEVEL_HINTS[draftLevel]}
              </p>
            </div>

            <input
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              placeholder="规则备注名称（如：投资工具开发）"
              className="min-h-[42px] w-full rounded-[10px] border px-3 text-[13px] outline-none"
              style={{
                backgroundColor: 'var(--zp-surface)',
                borderColor: 'var(--zp-border)',
                color: 'var(--zp-ink-primary)',
              }}
            />

            {draftLevel === 'L1' && (
              <input
                value={draftKey}
                onChange={(e) => setDraftKey(e.target.value)}
                required
                placeholder="输入对话 UUID 或分享 ID"
                className="min-h-[42px] w-full rounded-[10px] border px-3 font-mono text-[12.5px] outline-none"
                style={{
                  backgroundColor: 'var(--zp-surface)',
                  borderColor: 'var(--zp-border)',
                  color: 'var(--zp-ink-primary)',
                }}
              />
            )}

            {draftLevel === 'L2' && (
              <div className="space-y-2">
                <input
                  value={draftKeywords}
                  onChange={(e) => setDraftKeywords(e.target.value)}
                  placeholder="标题关键词（逗号分隔，如：周报, 复盘）"
                  className="min-h-[42px] w-full rounded-[10px] border px-3 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--zp-surface)',
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-primary)',
                  }}
                />
                <input
                  value={draftFilename}
                  onChange={(e) => setDraftFilename(e.target.value)}
                  placeholder="或文件名包含（可选，如：report-）"
                  className="min-h-[42px] w-full rounded-[10px] border px-3 font-mono text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--zp-surface)',
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-primary)',
                  }}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={nonInboxCategories.length === 0}
              className="min-h-[46px] w-full rounded-[10px] text-[14px] font-semibold disabled:opacity-45"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {nonInboxCategories.length === 0 ? '请先在「分类」中创建自定义分类' : '保存绑定规则'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
