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
  Sparkles,
  Star,
} from 'lucide-react';
import type { BindingLevel, HtmlDocument } from '../../core/types';

export const LEVEL_LABELS: Record<BindingLevel, string> = {
  L1: '精确对话',
  L2: '标题规则',
  L3: '活跃会话',
};

export const LEVEL_HINTS: Record<BindingLevel, string> = {
  L1: '按对话 UUID / 分享链接精确识别（跨微信转发仍生效）',
  L2: '按标题或文件名关键词自动归类',
  L3: '此应用当前置顶对话（下次直连导出免选类）',
};

export const ZEN_CATEGORY_SWATCHES = [
  '#2A4858', // 靛青
  '#2C5E4A', // 青苔
  '#A63D2F', // 朱砂
  '#6B5B45', // 檀褐
  '#4D5D75', // 黛蓝
  '#7A5463', // 绛紫
  '#8C6A2E', // 赭黄
  '#5C574F', // 松烟
] as const;

export const ZEN_ICON_KEYS = [
  'folder',
  'code',
  'chart',
  'book',
  'notebook',
  'sparkles',
  'briefcase',
  'flask',
  'bulb',
  'globe',
  'layers',
  'file',
] as const;

export function renderCategoryIcon(icon: string, className = 'h-4 w-4', color?: string): React.ReactNode {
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
    case 'sparkles':
      return <Sparkles className={className} style={style} />;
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
        return <span className="text-sm leading-none">{icon}</span>;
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
