import React from 'react';
import { getAppDescriptor } from '../../../core/binding/aiRegistry';

interface AiBadgeProps {
  appId: string;
  size?: 'xs' | 'sm' | 'md';
  live?: boolean;
  title?: string;
}

const SIZE_MAP = {
  xs: 'h-4 w-4 text-[8.5px] rounded-[4px]',
  sm: 'h-5 w-5 text-[9.5px] rounded-[5px]',
  md: 'h-6 w-6 text-[10.5px] rounded-[6px]',
} as const;

/**
 * Crisp 2-letter Swiss monogram badge derived solely from aiRegistry.
 * Optional live dot signals an active L3 session binding for this AI app.
 */
export const AiBadge: React.FC<AiBadgeProps> = ({ appId, size = 'sm', live = false, title }) => {
  const app = getAppDescriptor(appId);
  const bg = `color-mix(in srgb, ${app.brandColor} 15%, var(--bento-surface))`;
  const border = `color-mix(in srgb, ${app.brandColor} 38%, var(--bento-border))`;

  return (
    <span
      title={title ?? app.name}
      className={`bento-mono relative inline-flex shrink-0 items-center justify-center border font-bold leading-none tracking-tight select-none ${SIZE_MAP[size]}`}
      style={{
        backgroundColor: bg,
        borderColor: border,
        color: app.brandColor,
      }}
    >
      {app.shortCode}
      {live && (
        <span
          aria-label="活跃置顶绑定"
          className="absolute -right-[2.5px] -top-[2.5px] h-[6px] w-[6px] rounded-full"
          style={{
            backgroundColor: 'var(--bento-live)',
            boxShadow: '0 0 0 1.5px var(--bento-surface)',
          }}
        />
      )}
    </span>
  );
};
