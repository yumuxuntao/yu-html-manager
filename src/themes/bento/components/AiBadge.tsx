import React from 'react';
import { getAppDescriptor } from '../../../core/binding/aiRegistry';

interface AiBadgeProps {
  appId: string;
  size?: 'xs' | 'sm' | 'md';
  live?: boolean;
  title?: string;
}

/**
 * Quiet 6px source dot derived strictly from aiRegistry brand colors.
 * No loud tinted squares or uppercase monograms.
 */
export const AiBadge: React.FC<AiBadgeProps> = ({ appId, size = 'sm', live = false, title }) => {
  const app = getAppDescriptor(appId);
  const dotSize = size === 'xs' ? 'h-[5px] w-[5px]' : size === 'md' ? 'h-[7px] w-[7px]' : 'h-[6px] w-[6px]';

  return (
    <span
      title={title ?? app.name}
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full ${dotSize}`}
      style={{
        backgroundColor: live ? 'var(--bento-live)' : app.brandColor,
      }}
    />
  );
};

interface SwitchPillProps {
  checked: boolean;
  onChange: () => void;
  label: string;
}

/**
 * Minimal Orca/iOS-style toggle switch. Emerald when active, calm neutral when off.
 */
export const SwitchPill: React.FC<SwitchPillProps> = ({ checked, onChange, label }) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className="relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full transition-colors"
      style={{
        backgroundColor: checked ? 'var(--bento-live)' : 'var(--bento-switch-off)',
      }}
    >
      <span
        className="h-[16px] w-[16px] rounded-full bg-white shadow-sm transition-transform"
        style={{
          transform: checked ? 'translateX(16px)' : 'translateX(2px)',
        }}
      />
    </button>
  );
};
