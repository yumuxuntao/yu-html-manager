import React from 'react';
import { Star } from 'lucide-react';
import type { HtmlDocument, SemanticCoverMeta } from '../../core/types';
import { hexToRgba } from './format';

interface SemanticCoverProps {
  cover: SemanticCoverMeta;
  title: string;
  aspect?: 'hero' | 'card' | 'mini';
  starred?: boolean;
  className?: string;
}

/**
 * Pure CSS semantic cover derived from HtmlDocument metadata.
 * ZERO live iframes, ZERO cross-origin screenshots — locked 120fps on Android WebView.
 */
export const SemanticCover: React.FC<SemanticCoverProps> = ({
  cover,
  title,
  aspect = 'card',
  starred = false,
  className = '',
}) => {
  const accent = cover.accentColor || '#4F46E5';
  const isDark = cover.bgTone === 'dark';
  const isTinted = cover.bgTone === 'tinted';

  const bgStyle: React.CSSProperties = isDark
    ? {
        background: `linear-gradient(145deg, #131b2e 0%, #0f172a 55%, ${hexToRgba(accent, 0.34)} 100%)`,
        color: '#f1f5f9',
      }
    : isTinted
      ? {
          background: `linear-gradient(145deg, ${hexToRgba(accent, 0.16)} 0%, ${hexToRgba(accent, 0.06)} 60%, #f8fafc 100%)`,
          color: '#0f172a',
        }
      : {
          background: `linear-gradient(150deg, #ffffff 0%, ${hexToRgba(accent, 0.09)} 100%)`,
          color: '#0f172a',
        };

  const blockBg = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.05)';
  const lineBg = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)';
  const lineMuted = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.07)';
  const primaryFeature = cover.features[0];
  const heading = (cover.heading || title).slice(0, aspect === 'hero' ? 28 : 18);

  if (aspect === 'mini') {
    return (
      <div
        className={`relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[10px] p-1.5 ${className}`}
        style={{
          ...bgStyle,
          border: `1px solid ${isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)'}`,
        }}
      >
        <div
          className="h-1.5 w-8 rounded-full"
          style={{ background: hexToRgba(accent, 0.72) }}
        />
        <div className="space-y-1">
          <div className="h-1 w-full rounded-full" style={{ background: lineBg }} />
          <div className="h-1 w-3/4 rounded-full" style={{ background: lineMuted }} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex w-full flex-col justify-between overflow-hidden rounded-[14px] ${
        aspect === 'hero' ? 'aspect-[16/9] p-3.5' : 'aspect-[4/3] p-2.5'
      } ${className}`}
      style={{
        ...bgStyle,
        border: `1px solid ${isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.06)'}`,
      }}
    >
      {/* Top micro chrome */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: hexToRgba(accent, 0.85) }} />
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: lineBg }} />
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: lineMuted }} />
        </div>
        <div className="flex items-center gap-1">
          {starred && (
            <span
              className="flex h-4 w-4 items-center justify-center rounded-full"
              style={{ background: 'rgba(245, 158, 11, 0.18)', color: '#f59e0b' }}
            >
              <Star className="h-2.5 w-2.5 fill-current" />
            </span>
          )}
          {primaryFeature && (
            <span
              className="rounded-[7px] px-1.5 py-0.5 text-[9px] font-semibold tracking-tight"
              style={{
                background: isDark ? hexToRgba(accent, 0.28) : hexToRgba(accent, 0.14),
                color: isDark ? '#e0e7ff' : accent,
              }}
            >
              {primaryFeature}
            </span>
          )}
        </div>
      </div>

      {/* Layout skeleton driven by cover.layoutHint */}
      <div className="my-auto flex flex-col gap-1.5 py-1.5">
        <div
          className={`truncate font-semibold tracking-tight ${
            aspect === 'hero' ? 'text-[15px]' : 'text-[11px]'
          }`}
        >
          {heading}
        </div>

        {cover.layoutHint === 'dashboard' && (
          <div className={`grid grid-cols-3 gap-1.5 ${aspect === 'hero' ? 'mt-1' : ''}`}>
            <div
              className="col-span-2 flex items-end gap-1 rounded-lg p-1.5"
              style={{ background: blockBg, height: aspect === 'hero' ? 56 : 36 }}
            >
              {[38, 66, 52, 86, 62, 94].map((h, i) => (
                <span
                  key={i}
                  className="flex-1 rounded-t-[3px]"
                  style={{
                    height: `${h}%`,
                    background:
                      i === 5
                        ? accent
                        : i >= 3
                          ? hexToRgba(accent, 0.6)
                          : hexToRgba(accent, 0.28),
                  }}
                />
              ))}
            </div>
            <div className="flex flex-col justify-between gap-1">
              <div
                className="flex-1 rounded-lg"
                style={{ background: hexToRgba(accent, isDark ? 0.25 : 0.15) }}
              />
              <div className="flex-1 rounded-lg" style={{ background: blockBg }} />
            </div>
          </div>
        )}

        {cover.layoutHint === 'app' && (
          <div className="space-y-1.5">
            <div
              className={`rounded-lg px-2 py-1 ${aspect === 'hero' ? 'h-8' : 'h-5'}`}
              style={{ background: blockBg }}
            />
            <div className="flex gap-1.5">
              <div
                className={`flex-1 rounded-lg ${aspect === 'hero' ? 'h-9' : 'h-6'}`}
                style={{ background: hexToRgba(accent, isDark ? 0.35 : 0.20) }}
              />
              <div
                className={`w-1/3 rounded-lg ${aspect === 'hero' ? 'h-9' : 'h-6'}`}
                style={{ background: accent }}
              />
            </div>
          </div>
        )}

        {cover.layoutHint === 'slides' && (
          <div
            className={`flex flex-col items-center justify-center gap-1 rounded-xl ${
              aspect === 'hero' ? 'h-16' : 'h-10'
            }`}
            style={{ background: hexToRgba(accent, isDark ? 0.22 : 0.11) }}
          >
            <div className="h-1.5 w-2/3 rounded-full" style={{ background: hexToRgba(accent, 0.7) }} />
            <div className="h-1 w-1/2 rounded-full" style={{ background: lineBg }} />
          </div>
        )}

        {cover.layoutHint === 'snippet' && (
          <div
            className={`flex flex-col justify-center gap-1 rounded-lg p-1.5 font-mono ${
              aspect === 'hero' ? 'h-16' : 'h-10'
            }`}
            style={{ background: isDark ? 'rgba(0,0,0,0.28)' : 'rgba(15,23,42,0.06)' }}
          >
            <div className="h-1 w-4/5 rounded-full" style={{ background: hexToRgba(accent, 0.75) }} />
            <div className="h-1 w-3/5 rounded-full" style={{ background: lineBg }} />
            <div className="h-1 w-2/3 rounded-full" style={{ background: lineMuted }} />
          </div>
        )}

        {cover.layoutHint === 'article' && (
          <div className="space-y-1.5">
            {aspect === 'hero' && cover.summary && (
              <p className="line-clamp-2 text-[11px] leading-snug opacity-70">{cover.summary}</p>
            )}
            <div className="h-1.5 w-full rounded-full" style={{ background: lineBg }} />
            <div className="h-1.5 w-11/12 rounded-full" style={{ background: lineMuted }} />
            <div className="h-1.5 w-2/3 rounded-full" style={{ background: lineMuted }} />
          </div>
        )}
      </div>

      {/* Bottom feature dot strip */}
      <div className="flex items-center gap-1 overflow-hidden">
        {cover.features.slice(0, aspect === 'hero' ? 4 : 2).map((feat) => (
          <span
            key={feat}
            className="truncate rounded-full px-1.5 py-0.5 text-[8.5px] font-medium"
            style={{ background: blockBg, opacity: 0.85 }}
          >
            {feat}
          </span>
        ))}
      </div>
    </div>
  );
};

interface StackedFanPreviewProps {
  docs: HtmlDocument[];
  color: string;
}

/** 3-card layered fan thumbnail preview for the Spaces (Categories) tab. */
export const StackedFanPreview: React.FC<StackedFanPreviewProps> = ({ docs, color }) => {
  if (docs.length === 0) {
    return (
      <div
        className="flex h-16 w-full items-center justify-center rounded-xl border border-dashed text-[10px]"
        style={{ borderColor: hexToRgba(color, 0.35), color: 'var(--sg-text-muted)' }}
      >
        暂无文档
      </div>
    );
  }

  const slots = docs.slice(0, 3);
  return (
    <div className="relative h-16 w-full">
      {slots[2] && (
        <div className="absolute right-0 bottom-0 h-12 w-3/5 origin-bottom-right rotate-6 opacity-75">
          <SemanticCover cover={slots[2].cover} title={slots[2].title} aspect="mini" />
        </div>
      )}
      {slots[1] && (
        <div className="absolute bottom-0 left-0 h-12 w-3/5 origin-bottom-left -rotate-6 opacity-85">
          <SemanticCover cover={slots[1].cover} title={slots[1].title} aspect="mini" />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 mx-auto h-14 w-3/4 shadow-md">
        <SemanticCover cover={slots[0].cover} title={slots[0].title} aspect="mini" />
      </div>
    </div>
  );
};
