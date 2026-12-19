import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Settings, Trash2, X } from 'lucide-react';
import { INBOX_CATEGORY_ID, PRIMARY_AI_APPS, getAppDescriptor } from '../../core/binding/aiRegistry';
import type { AiConversationBinding, AppController, BindingLevel } from '../../core/types';
import { CategoryPickerSheet } from './CategoryPickerSheet';
import { LEVEL_HINTS, LEVEL_LABELS } from './helpers';

interface PaperBindingsViewProps {
  controller: AppController;
  variant: 'desktop-sidebar' | 'mobile-page';
}

export const PaperBindingsView: React.FC<PaperBindingsViewProps> = ({ controller, variant }) => {
  const { state, actions } = controller;
  const isSidebar = variant === 'desktop-sidebar';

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

  const [draftAppId, setDraftAppId] = useState<string>(PRIMARY_AI_APPS[0].id);
  const [draftCatId, setDraftCatId] = useState<string>(nonInboxCategories[0]?.id ?? INBOX_CATEGORY_ID);
  const [draftLevel, setDraftLevel] = useState<BindingLevel>('L3');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [draftKeywords, setDraftKeywords] = useState('');
  const [draftFilename, setDraftFilename] = useState('');

  const { boundGroups, unboundApps } = useMemo(() => {
    const q = state.searchQuery.trim().toLowerCase();
    const byApp = new Map<string, AiConversationBinding[]>();
    for (const b of state.bindings) {
      if (q) {
        const app = getAppDescriptor(b.appId);
        const cat = categoryMap.get(b.categoryId);
        const haystack = `${app.name} ${b.label} ${cat?.name ?? ''} ${b.titleKeywords?.join(' ') ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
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
      } else if (!q || app.name.toLowerCase().includes(q)) {
        unbound.push(app.id);
      }
    }

    for (const [appId, rules] of byApp.entries()) {
      bound.push({ appId, rules });
    }

    return { boundGroups: bound, unboundApps: unbound };
  }, [state.bindings, state.searchQuery, categoryMap]);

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
      await actions.setActiveSessionBinding(draftAppId, draftCatId, draftLabel.trim() || '当前对话');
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
            ? '指定对话'
            : keywords.join(' / ') || draftFilename.trim() || '关键词规则'),
        conversationKey: draftLevel === 'L1' ? draftKey.trim() || undefined : undefined,
        titleKeywords: draftLevel === 'L2' && keywords.length ? keywords : undefined,
        filenamePattern: draftLevel === 'L2' ? draftFilename.trim() || undefined : undefined,
      });
    }
    setCreateOpen(false);
  };

  const renderToggle = (enabled: boolean, onToggle: () => void, label: string) => (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      onClick={onToggle}
      className="relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full transition-colors"
      style={{
        backgroundColor: enabled ? 'var(--zp-emerald)' : 'var(--zp-border-strong)',
      }}
    >
      <span
        className="inline-block h-[16px] w-[16px] rounded-full bg-white shadow-sm transition-transform"
        style={{ transform: enabled ? 'translateX(16px)' : 'translateX(2px)' }}
      />
    </button>
  );

  const body = (
    <div className={isSidebar ? 'flex-1 overflow-y-auto px-2 pb-4 pt-1 no-scrollbar' : 'flex-1 px-4 pb-[76px] pt-3'}>
      <div className="space-y-4">
        {boundGroups.length === 0 ? (
          <div className="px-3 py-10 text-center">
            <p className="text-[13.5px] font-medium" style={{ color: 'var(--zp-ink-primary)' }}>
              还没有已绑定的对话
            </p>
            <p className="mt-1 text-[12px] leading-relaxed" style={{ color: 'var(--zp-ink-secondary)' }}>
              绑定后，从对应 AI 应用打开 HTML 会自动存入指定分类。
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal('deepseek')}
                className="h-[34px] rounded-[7px] px-3.5 text-[12.5px] font-medium"
                style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
              >
                添加绑定
              </button>
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="h-[34px] rounded-[7px] border px-3 text-[12.5px] font-medium"
                style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
              >
                模拟外部打开
              </button>
            </div>
          </div>
        ) : (
          boundGroups.map(({ appId, rules }) => {
            const app = getAppDescriptor(appId);
            return (
              <section key={appId}>
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
                    <h2 className="text-[12px] font-semibold" style={{ color: 'var(--zp-ink-secondary)' }}>
                      {app.name}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCreateModal(appId)}
                    className="text-[11.5px] font-medium hover:underline"
                    style={{ color: 'var(--zp-ink-tertiary)' }}
                  >
                    + 添加
                  </button>
                </div>

                <div
                  className="overflow-hidden rounded-[9px] border"
                  style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
                >
                  {rules.map((rule, idx) => {
                    const targetCat = categoryMap.get(rule.categoryId);
                    return (
                      <div
                        key={rule.id}
                        className={`px-3 py-2.5 ${idx > 0 ? 'border-t' : ''}`}
                        style={{
                          ...(idx > 0 ? { borderColor: 'var(--zp-border)' } : {}),
                          opacity: rule.enabled ? 1 : 0.6,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {rule.isActive && rule.enabled && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: 'var(--zp-emerald)' }}
                                />
                              )}
                              <span
                                className="truncate text-[13px] font-medium"
                                style={{ color: 'var(--zp-ink-primary)' }}
                              >
                                {rule.label}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 truncate text-[11.5px] tabular-nums"
                              style={{ color: 'var(--zp-ink-secondary)' }}
                            >
                              {LEVEL_LABELS[rule.level]}
                              {rule.hitCount > 0 ? ` · 已自动归类 ${rule.hitCount} 次` : ''}
                              {!rule.enabled && rule.disabledReason === 'category_deleted' ? ' · 原分类已删除' : ''}
                            </div>
                          </div>

                          {renderToggle(
                            rule.enabled,
                            () => void actions.toggleBindingEnabled(rule.id),
                            `${rule.enabled ? '暂停' : '开启'} ${rule.label}`
                          )}
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setPickerTarget({ kind: 'binding', binding: rule })}
                            className="zp-ghost inline-flex h-[26px] items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium"
                            style={{
                              borderColor: 'var(--zp-border)',
                              color: 'var(--zp-ink-primary)',
                            }}
                          >
                            存入：{targetCat?.name ?? '未分类'}
                            <ChevronDown className="h-3 w-3 opacity-60" />
                          </button>

                          <button
                            type="button"
                            aria-label="删除绑定"
                            onClick={() => void actions.deleteBinding(rule.id)}
                            className="zp-ghost flex h-6 w-6 items-center justify-center rounded"
                            style={{ color: 'var(--zp-ink-tertiary)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}

        {/* Collapsible other supported AI apps */}
        {unboundApps.length > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setShowUnbound((v) => !v)}
              className="flex h-[32px] w-full items-center gap-1.5 px-1 text-left text-[12px] font-medium"
              style={{ color: 'var(--zp-ink-secondary)' }}
            >
              {showUnbound ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>其他支持的 AI 应用（{unboundApps.length}）</span>
            </button>

            {showUnbound && (
              <div
                className="mt-1 overflow-hidden rounded-[9px] border"
                style={{ backgroundColor: 'var(--zp-surface)', borderColor: 'var(--zp-border)' }}
              >
                {unboundApps.map((appId, idx) => {
                  const app = getAppDescriptor(appId);
                  return (
                    <div
                      key={appId}
                      className={`flex min-h-[42px] items-center justify-between px-3 py-1.5 ${idx > 0 ? 'border-t' : ''}`}
                      style={idx > 0 ? { borderColor: 'var(--zp-border)' } : undefined}
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: app.brandColor }} />
                        <span className="text-[13px] font-medium">{app.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPickerTarget({ kind: 'activate', appId: app.id, appName: app.name })}
                        className="zp-ghost rounded-[6px] border px-2 py-1 text-[11.5px] font-medium"
                        style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-primary)' }}
                      >
                        绑定
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {isSidebar && (
          <div className="flex items-center gap-1.5 px-1 pt-1">
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="zp-ghost flex h-[32px] flex-1 items-center justify-center gap-1 rounded-[7px] border text-[12px] font-medium"
              style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-primary)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              添加规则
            </button>
            <button
              type="button"
              onClick={() => actions.setSimulatorOpen(true)}
              className="zp-ghost flex h-[32px] flex-1 items-center justify-center rounded-[7px] border text-[12px] font-medium"
              style={{ borderColor: 'var(--zp-border)', color: 'var(--zp-ink-secondary)' }}
            >
              模拟外部打开
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className={isSidebar ? 'flex min-h-0 flex-1 flex-col' : 'flex min-h-[100dvh] flex-col'} style={!isSidebar ? { backgroundColor: 'var(--zp-bg)' } : undefined}>
      {!isSidebar && (
        <header
          className="sticky top-0 z-20 border-b px-4"
          style={{
            backgroundColor: 'var(--zp-bg)',
            borderColor: 'var(--zp-border)',
            paddingTop: 'var(--hv-safe-top)',
          }}
        >
          <div className="flex h-[48px] items-center justify-between">
            <h1 className="text-[16px] font-semibold tracking-tight">AI 绑定</h1>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => actions.setSimulatorOpen(true)}
                className="h-[30px] rounded-[7px] border px-2.5 text-[12px] font-medium"
                style={{ borderColor: 'var(--zp-border-strong)', color: 'var(--zp-ink-primary)' }}
              >
                模拟外部打开
              </button>
              <button
                type="button"
                aria-label="添加绑定"
                onClick={() => openCreateModal()}
                className="flex h-9 w-9 items-center justify-center rounded-lg"
                style={{ color: 'var(--zp-ink-primary)' }}
              >
                <Plus className="h-[19px] w-[19px]" />
              </button>
              <button
                type="button"
                aria-label="设置"
                onClick={() => actions.setGuideModalOpen(true)}
                className="-mr-1.5 flex h-9 w-9 items-center justify-center rounded-lg"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <Settings className="h-[18px] w-[18px]" />
              </button>
            </div>
          </div>
          <p className="pb-2.5 text-[12px]" style={{ color: 'var(--zp-ink-secondary)' }}>
            绑定后，下次从对应对话打开 HTML 自动存入指定分类。
          </p>
        </header>
      )}

      {body}

      <CategoryPickerSheet
        open={pickerTarget !== null}
        title={
          pickerTarget?.kind === 'binding'
            ? `修改「${pickerTarget.binding.label}」的目标分类`
            : `为「${pickerTarget?.appName ?? ''}」选择默认分类`
        }
        subtitle={
          pickerTarget?.kind === 'activate'
            ? '下次从该应用打开 HTML 时自动存入此分类'
            : undefined
        }
        categories={nonInboxCategories}
        selectedId={pickerTarget?.kind === 'binding' ? pickerTarget.binding.categoryId : null}
        allowClear={pickerTarget?.kind === 'binding' && pickerTarget.binding.isActive}
        clearLabel="解除此绑定"
        onSelect={async (catId) => {
          if (!pickerTarget) return;
          if (pickerTarget.kind === 'binding') {
            if (pickerTarget.binding.level === 'L3' && pickerTarget.binding.isActive) {
              await actions.setActiveSessionBinding(pickerTarget.binding.appId, catId, pickerTarget.binding.label);
            } else {
              await actions.updateBinding(pickerTarget.binding.id, {
                categoryId: catId,
                enabled: true,
                disabledReason: undefined,
              });
            }
          } else {
            await actions.setActiveSessionBinding(pickerTarget.appId, catId, '当前对话');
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

      {createOpen && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center md:items-center md:p-4 zp-anim-fade"
          style={{ backgroundColor: 'var(--zp-scrim)' }}
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateRule}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-3 rounded-t-[14px] border-t px-4 pt-3 md:rounded-[12px] md:border zp-float zp-anim-sheet"
            style={{
              backgroundColor: 'var(--zp-surface-elevated)',
              borderColor: 'var(--zp-border)',
              paddingBottom: 'calc(16px + var(--hv-safe-bottom))',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold">添加自动归类绑定</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setCreateOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md"
                style={{ color: 'var(--zp-ink-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                  AI 应用
                </label>
                <select
                  value={draftAppId}
                  onChange={(e) => setDraftAppId(e.target.value)}
                  className="h-[36px] w-full rounded-[7px] border px-2 text-[13px] outline-none"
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
                <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                  存入分类
                </label>
                <select
                  value={draftCatId}
                  onChange={(e) => setDraftCatId(e.target.value)}
                  className="h-[36px] w-full rounded-[7px] border px-2 text-[13px] outline-none"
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
              <div className="mb-1.5 text-[11.5px]" style={{ color: 'var(--zp-ink-secondary)' }}>
                匹配方式
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['L3', 'L1', 'L2'] as const).map((lv) => {
                  const active = draftLevel === lv;
                  return (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => setDraftLevel(lv)}
                      className="rounded-[7px] border px-1.5 py-2 text-[11.5px] font-medium"
                      style={{
                        backgroundColor: active ? 'var(--zp-accent)' : 'var(--zp-sidebar)',
                        borderColor: active ? 'var(--zp-accent)' : 'var(--zp-border)',
                        color: active ? 'var(--zp-accent-fg)' : 'var(--zp-ink-secondary)',
                      }}
                    >
                      {lv === 'L3' ? '最新对话' : LEVEL_LABELS[lv]}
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
              placeholder="备注名称（如：财务计算工具）"
              className="h-[36px] w-full rounded-[7px] border px-2.5 text-[13px] outline-none"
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
                placeholder="输入对话链接中的 ID"
                className="h-[36px] w-full rounded-[7px] border px-2.5 font-mono text-[12px] outline-none"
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
                  className="h-[36px] w-full rounded-[7px] border px-2.5 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--zp-surface)',
                    borderColor: 'var(--zp-border)',
                    color: 'var(--zp-ink-primary)',
                  }}
                />
                <input
                  value={draftFilename}
                  onChange={(e) => setDraftFilename(e.target.value)}
                  placeholder="或文件名包含（可选）"
                  className="h-[36px] w-full rounded-[7px] border px-2.5 font-mono text-[12px] outline-none"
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
              className="min-h-[38px] w-full rounded-[8px] text-[13px] font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--zp-accent)', color: 'var(--zp-accent-fg)' }}
            >
              {nonInboxCategories.length === 0 ? '请先创建分类' : '保存'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
