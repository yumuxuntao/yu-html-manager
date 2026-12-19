import React from 'react';
import {
  BookOpen,
  Briefcase,
  Code2,
  FileText,
  FlaskConical,
  Folder,
  Globe,
  Inbox,
  Layers,
  Lightbulb,
  LineChart,
  NotebookPen,
  Star,
} from 'lucide-react';
import type { BindingLevel, HtmlDocument } from '../../core/types';

/** Natural human-readable labels — zero internal engineering jargon */
export const LEVEL_LABELS: Record<BindingLevel, string> = {
  L1: '同一对话',
  L2: '标题关键词',
  L3: '该应用的最新对话',
};

export const LEVEL_HINTS: Record<BindingLevel, string> = {
  L1: '识别到相同对话链接时自动存入，微信转发也有效',
  L2: '标题或文件名包含指定关键词时自动存入',
  L3: '下次从该应用直接打开的 HTML 会自动存入此分类',
};

export const ZEN_CATEGORY_SWATCHES = [
  '#18181B',
  '#3F3F46',
  '#10B981',
  '#2563EB',
  '#D97706',
  '#DC2626',
  '#64748B',
  '#71717A',
] as const;

export const ZEN_ICON_KEYS = [
  'folder',
  'code',
  'chart',
  'book',
  'notebook',
  'briefcase',
  'flask',
  'bulb',
  'globe',
  'layers',
  'file',
  'star',
] as const;

export function renderCategoryIcon(icon: string, className = 'h-3.5 w-3.5', color?: string): React.ReactNode {
  const style = color ? { color } : undefined;
  switch (icon) {
    case 'inbox':
      return <Inbox className={className} style={style} />;
    case 'code':
    case 'terminal':
      return <Code2 className={className} style={style} />;
    case 'chart':
    case 'trending':
      return <LineChart className={className} style={style} />;
    case 'book':
      return <BookOpen className={className} style={style} />;
    case 'notebook':
    case 'note':
      return <NotebookPen className={className} style={style} />;
    case 'briefcase':
    case 'work':
      return <Briefcase className={className} style={style} />;
    case 'flask':
    case 'science':
      return <FlaskConical className={className} style={style} />;
    case 'bulb':
      return <Lightbulb className={className} style={style} />;
    case 'globe':
      return <Globe className={className} style={style} />;
    case 'layers':
      return <Layers className={className} style={style} />;
    case 'star':
      return <Star className={className} style={style} />;
    case 'file':
      return <FileText className={className} style={style} />;
    case 'folder':
    default:
      if (icon && icon.length <= 2 && /[^\x00-\x7F]/.test(icon)) {
        return <span className="text-xs leading-none">{icon}</span>;
      }
      return <Folder className={className} style={style} />;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatShortTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays < 7 && diffDays >= 0) {
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return weekdays[date.getDay()];
  }

  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export interface DocumentGroup {
  label: string;
  items: HtmlDocument[];
}

export function groupDocumentsByTime(docs: HtmlDocument[], sortField: 'updatedAt' | 'lastOpenedAt'): DocumentGroup[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const sevenDaysAgo = startOfToday - 6 * 86_400_000;

  const today: HtmlDocument[] = [];
  const week: HtmlDocument[] = [];
  const earlier: HtmlDocument[] = [];

  for (const doc of docs) {
    const ts = doc[sortField] || doc.updatedAt || doc.createdAt;
    if (ts >= startOfToday) {
      today.push(doc);
    } else if (ts >= sevenDaysAgo) {
      week.push(doc);
    } else {
      earlier.push(doc);
    }
  }

  const groups: DocumentGroup[] = [];
  if (today.length) groups.push({ label: '今天', items: today });
  if (week.length) groups.push({ label: '近 7 天', items: week });
  if (earlier.length) groups.push({ label: '更早', items: earlier });
  return groups;
}
