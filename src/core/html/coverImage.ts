const SAFE_COVER_DATA_URL_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/;
const BITMAP_EXT_RE = /\.(?:jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

const MAX_INPUT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_STORED_DATA_URL_CHARS = 450_000;
const TARGET_DATA_URL_CHARS = 240_000;
const PRIMARY_MAX_EDGE = 640;
const FALLBACK_MAX_EDGE = 480;

/**
 * Validates that a folder cover string is a safe, bounded raster image data URL.
 * Rejects SVG (XSS risk), external URLs, and oversized payloads.
 */
export function sanitizeCoverImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_STORED_DATA_URL_CHARS) return undefined;
  if (!SAFE_COVER_DATA_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function isSupportedCoverFile(file: Pick<File, 'type' | 'name' | 'size'>): boolean {
  if (!file || file.size <= 0 || file.size > MAX_INPUT_FILE_BYTES) return false;
  const mime = (file.type || '').toLowerCase();
  if (mime.includes('svg')) return false;
  if (mime.startsWith('image/')) return true;
  // Some Android file pickers omit MIME type; fall back to known raster extensions
  if (!mime && BITMAP_EXT_RE.test(file.name || '')) return true;
  return false;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdge: number
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface DecodedBitmap {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageFile(file: File): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // Ignore double-close
          }
        },
      };
    } catch {
      // Fall through to HTMLImageElement decoder
    }
  }

  return new Promise<DecodedBitmap>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w <= 0 || h <= 0) {
        URL.revokeObjectURL(url);
        reject(new Error('无法读取该图片尺寸'));
        return;
      }
      resolve({
        source: img,
        width: w,
        height: h,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法解析这张图片，请换一张常见格式的照片'));
    };
    img.src = url;
  });
}

function encodeCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前环境不支持图片压缩');
  }
  // Fill neutral surface behind transparent PNGs before lossy export
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp;base64,')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Decodes and compresses an album photo into a lightweight offline Data URL
 * suitable for crisp 2-column folder cards and JSON library backups.
 */
export async function compressFolderCoverFile(file: File): Promise<string> {
  if (!file || file.size <= 0) {
    throw new Error('图片文件为空');
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('图片超过 25 MB，请换一张小一点的照片');
  }
  if (!isSupportedCoverFile(file)) {
    throw new Error('请选择相册中的 JPG / PNG / WebP 照片');
  }

  const decoded = await decodeImageFile(file);
  try {
    const primary = computeScaledDimensions(decoded.width, decoded.height, PRIMARY_MAX_EDGE);
    let dataUrl = encodeCanvas(decoded.source, primary.width, primary.height, 0.82);

    if (dataUrl.length > TARGET_DATA_URL_CHARS) {
      dataUrl = encodeCanvas(decoded.source, primary.width, primary.height, 0.66);
    }
    if (dataUrl.length > MAX_STORED_DATA_URL_CHARS) {
      const smaller = computeScaledDimensions(decoded.width, decoded.height, FALLBACK_MAX_EDGE);
      dataUrl = encodeCanvas(decoded.source, smaller.width, smaller.height, 0.62);
    }

    const safe = sanitizeCoverImageUrl(dataUrl);
    if (!safe) {
      throw new Error('图片压缩失败，请换一张照片重试');
    }
    return safe;
  } finally {
    decoded.cleanup();
  }
}
