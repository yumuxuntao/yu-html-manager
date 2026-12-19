import React from 'react';
import { Star } from 'lucide-react';
import type { HtmlDocument, SemanticCoverMeta } from '../../core/types';

interface SemanticCoverProps {
  cover: SemanticCoverMeta;
  title: string;
  aspect?: 'card' | 'mini';
  starred?: boolean;
}

/**
 * Calm monochrome miniature HTML preview rendered with pure CSS.
 * Zero live iframes, zero cross-origin screenshots, restrained Orca palette.
 */
export const SemanticCover: React.FC<SemanticCoverProps> = ({
  cover,
  title,
  aspect = 'card',
  starred = false,
}) => {
  const isDarkDoc = cover.bgTone === 'dark';
  const heading = (cover.heading || title).slice(0, 22);

  const canvasStyle: React.CSSProperties = isDarkDoc
    ? {
        background: '#18181b',
        color: '#f4f4f6',
        borderColor: '#27272c',
      }
    : {
        background: 'var(--sg-bg-subtle)',
        color: 'var(--sg-text)',
        borderColor: 'var(--sg-border)',
      };

  const blockBg = isDarkDoc ? 'rgba(255,255,255,0.07)' : 'var(--sg-surface)';
  const lineStrong = isDarkDoc ? 'rgba(255,255,255,0.22)' : 'rgba(17,17,19,0.16)';
  const lineSoft = isDarkDoc ? 'rgba(255,255,255,0.10)' : 'rgba(17,17,19,0.08)';
  const barStrong = isDarkDoc ? 'rgba(244,244,246,0.72)' : 'rgba(24,24,27,0.68)';
  const barMid = isDarkDoc ? 'rgba(244,244,246,0.34)' : 'rgba(24,24,27,0.26)';
  const barLight = isDarkDoc ? 'rgba(244,244,246,0.16)' : 'rgba(24,24,27,0.12)';

  if (aspect === 'mini') {
    return (
      <div
        className="flex h-full w-full flex-col justify-between overflow-hidden rounded-[6px] border p-1.5"
        style={canvasStyle}
      >
        <div className="h-1 w-6 rounded-full" style={{ background: barStrong }} />
        <div className="space-y-1">
          <div className="h-1 w-full rounded-full" style={{ background: lineStrong }} />
          <div className="h-1 w-2/3 rounded-full" style={{ background: lineSoft }} />
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex aspect-[16/10] w-full flex-col justify-between overflow-hidden rounded-[8px] border p-2.5"
      style={canvasStyle}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[10.5px] font-medium opacity-75">{heading}</span>
        {starred && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
      </div>

      <div className="mt-2 flex-1">
        {cover.layoutHint === 'dashboard' && (
          <div className="grid h-full grid-cols-3 gap-1.5">
            <div
              className="col-span-2 flex items-end gap-1 rounded-[5px] border p-1.5"
              style={{ background: blockBg, borderColor: lineSoft }}
            >
              {[34, 58, 44, 78, 56, 92].map((h, i) => (
                <span
                  key={i}
                  className="flex-1 rounded-t-[2px]"
                  style={{
                    height: `${h}%`,
                    background: i === 5 ? barStrong : i >= 3 ? barMid : barLight,
                  }}
                />
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <div
                className="flex-1 rounded-[5px] border"
                style={{ background: blockBg, borderColor: lineSoft }}
              />
              <div
                className="flex-1 rounded-[5px] border"
                style={{ background: blockBg, borderColor: lineSoft }}
              />
            </div>
          </div>
        )}

        {cover.layoutHint === 'app' && (
          <div className="flex h-full flex-col justify-center gap-1.5">
            <div
              className="h-5 rounded-[5px] border"
              style={{ background: blockBg, borderColor: lineSoft }}
            />
            <div className="flex gap-1.5">
              <div
                className="h-6 flex-1 rounded-[5px] border"
                style={{ background: blockBg, borderColor: lineSoft }}
              />
              <div className="h-6 w-1/3 rounded-[5px]" style={{ background: barStrong }} />
            </div>
          </div>
        )}

        {cover.layoutHint === 'slides' && (
          <div
            className="flex h-full flex-col items-center justify-center gap-1.5 rounded-[5px] border"
            style={{ background: blockBg, borderColor: lineSoft }}
          >
            <div className="h-1.5 w-3/5 rounded-full" style={{ background: barStrong }} />
            <div className="h-1 w-2/5 rounded-full" style={{ background: lineSoft }} />
          </div>
        )}

        {cover.layoutHint === 'snippet' && (
          <div
            className="flex h-full flex-col justify-center gap-1.5 rounded-[5px] border p-2"
            style={{ background: blockBg, borderColor: lineSoft }}
          >
            <div className="h-1 w-4/5 rounded-full" style={{ background: barMid }} />
            <div className="h-1 w-3/5 rounded-full" style={{ background: lineStrong }} />
            <div className="h-1 w-2/3 rounded-full" style={{ background: lineSoft }} />
          </div>
        )}

        {cover.layoutHint === 'article' && (
          <div className="flex h-full flex-col justify-center gap-1.5">
            <div className="h-1.5 w-4/5 rounded-full" style={{ background: lineStrong }} />
            <div className="h-1.5 w-full rounded-full" style={{ background: lineSoft }} />
            <div className="h-1.5 w-11/12 rounded-full" style={{ background: lineSoft }} />
            <div className="h-1.5 w-3/5 rounded-full" style={{ background: lineSoft }} />
          </div>
        )}
      </div>
    </div>
  );
};

interface StackedPreviewProps {
  docs: HtmlDocument[];
}

export const StackedPreview: React.FC<StackedPreviewProps> = ({ docs }) => {
  if (docs.length === 0) {
    return (
      <div
        className="flex h-16 w-full items-center justify-center rounded-[8px] border border-dashed text-[11px]"
        style={{ borderColor: 'var(--sg-border)', color: 'var(--sg-text-muted)' }}
      >
        暂无文档
      </div>
    );
  }

  return (
    <div className="grid h-16 w-full grid-cols-3 gap-1.5">
      {[0, 1, 2].map((idx) => {
        const doc = docs[idx];
        return doc ? (
          <SemanticCover key={doc.id} cover={doc.cover} title={doc.title} aspect="mini" />
        ) : (
          <div
            key={idx}
            className="rounded-[6px] border"
            style={{ background: 'var(--sg-bg-subtle)', borderColor: 'var(--sg-border)' }}
          />
        );
      })}
    </div>
  );
};
