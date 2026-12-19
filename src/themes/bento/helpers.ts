import { INBOX_CATEGORY_ID } from '../../core/binding/aiRegistry';
import type { AiConversationBinding, Category, HtmlDocument } from '../../core/types';

export const CATEGORY_COLOR_SWATCHES = [
  '#2563EB',
  '#16A34A',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#0891B2',
  '#DB2777',
  '#475569',
] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0B';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp);
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}h`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day}d`;
  const d = new Date(timestamp);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function getActiveL3BindingMap(
  bindings: AiConversationBinding[]
): Map<string, AiConversationBinding> {
  const map = new Map<string, AiConversationBinding>();
  for (const b of bindings) {
    if (b.level === 'L3' && b.isActive && b.enabled) {
      map.set(b.appId, b);
    }
  }
  return map;
}

export function getCategoryDocStats(
  docs: HtmlDocument[],
  categories: Category[]
): Map<string, { count: number; bytes: number; latestAt: number; appIds: string[] }> {
  const stats = new Map<string, { count: number; bytes: number; latestAt: number; appIds: string[] }>();
  for (const cat of categories) {
    stats.set(cat.id, { count: 0, bytes: 0, latestAt: 0, appIds: [] });
  }
  for (const doc of docs) {
    let entry = stats.get(doc.categoryId);
    if (!entry) {
      entry = { count: 0, bytes: 0, latestAt: 0, appIds: [] };
      stats.set(doc.categoryId, entry);
    }
    entry.count += 1;
    entry.bytes += doc.sizeBytes;
    if (doc.updatedAt > entry.latestAt) entry.latestAt = doc.updatedAt;
    if (entry.appIds.length < 4 && !entry.appIds.includes(doc.sourceAppId)) {
      entry.appIds.push(doc.sourceAppId);
    }
  }
  return stats;
}

export function getSortedCategories(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => {
    if (a.id === INBOX_CATEGORY_ID && b.id !== INBOX_CATEGORY_ID) return 1;
    if (b.id === INBOX_CATEGORY_ID && a.id !== INBOX_CATEGORY_ID) return -1;
    return a.sortOrder - b.sortOrder;
  });
}

export function findCategoryName(categories: Category[], categoryId: string): string {
  return categories.find((c) => c.id === categoryId)?.name ?? '未分类';
}

export function findCategoryColor(categories: Category[], categoryId: string): string {
  return categories.find((c) => c.id === categoryId)?.color ?? '#64748B';
}

export function isToday(timestamp: number): boolean {
  const now = new Date();
  const target = new Date(timestamp);
  return (
    now.getFullYear() === target.getFullYear() &&
    now.getMonth() === target.getMonth() &&
    now.getDate() === target.getDate()
  );
}
