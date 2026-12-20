import { describe, expect, it } from 'vitest';
import {
  computeScaledDimensions,
  isSupportedCoverFile,
  sanitizeCoverImageUrl,
} from '../src/core/html/coverImage';

describe('folder coverImage helpers', () => {
  it('accepts safe raster data URLs and rejects SVG, external links, and oversized strings', () => {
    const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const validJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ';

    expect(sanitizeCoverImageUrl(validWebp)).toBe(validWebp);
    expect(sanitizeCoverImageUrl(`  ${validJpeg}  `)).toBe(validJpeg);
    expect(sanitizeCoverImageUrl(validPng)).toBe(validPng);

    // Unsafe or invalid inputs must be stripped
    expect(sanitizeCoverImageUrl('data:image/svg+xml;base64,PHN2Zy8+')).toBeUndefined();
    expect(sanitizeCoverImageUrl('https://evil.example/a.jpg')).toBeUndefined();
    expect(sanitizeCoverImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeCoverImageUrl('')).toBeUndefined();
    expect(sanitizeCoverImageUrl(null)).toBeUndefined();
    expect(sanitizeCoverImageUrl(`data:image/jpeg;base64,${'A'.repeat(460_000)}`)).toBeUndefined();
  });

  it('validates album file types and rejects SVGs or >25MB files', () => {
    expect(isSupportedCoverFile({ type: 'image/jpeg', name: 'IMG_001.jpg', size: 120_000 })).toBe(true);
    expect(isSupportedCoverFile({ type: 'image/webp', name: 'cover.webp', size: 80_000 })).toBe(true);
    expect(isSupportedCoverFile({ type: '', name: 'photo.HEIC', size: 500_000 })).toBe(true);

    expect(isSupportedCoverFile({ type: 'image/svg+xml', name: 'icon.svg', size: 2_000 })).toBe(false);
    expect(isSupportedCoverFile({ type: 'text/html', name: 'page.html', size: 2_000 })).toBe(false);
    expect(isSupportedCoverFile({ type: 'image/jpeg', name: 'empty.jpg', size: 0 })).toBe(false);
    expect(
      isSupportedCoverFile({ type: 'image/jpeg', name: 'huge.jpg', size: 26 * 1024 * 1024 })
    ).toBe(false);
  });

  it('scales large dimensions preserving aspect ratio without upscaling small images', () => {
    expect(computeScaledDimensions(4000, 3000, 640)).toEqual({ width: 640, height: 480 });
    expect(computeScaledDimensions(1080, 1920, 640)).toEqual({ width: 360, height: 640 });
    expect(computeScaledDimensions(320, 240, 640)).toEqual({ width: 320, height: 240 });
  });
});
