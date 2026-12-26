import { codePageToEncoding, isOle2Magic, safeDecode } from './shared';

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const MAX_REGULAR_SECT = 0xfffffffa;

export interface CfbfDirEntry {
  name: string;
  objectType: number;
  startSector: number;
  size: number;
}

export interface CfbfContainer {
  entries: CfbfDirEntry[];
  readStream(name: string): Uint8Array | null;
}

export interface OleSummaryInfo {
  title?: string;
  subject?: string;
  author?: string;
  lastAuthor?: string;
  appName?: string;
  company?: string;
  metadataText?: string;
}

export function parseCfbf(bytes: Uint8Array): CfbfContainer | null {
  if (bytes.length < 512 || !isOle2Magic(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const sectorShift = view.getUint16(0x1e, true);
  const miniSectorShift = view.getUint16(0x20, true);
  if (sectorShift < 7 || sectorShift > 16) return null;
  if (miniSectorShift < 3 || miniSectorShift > sectorShift) return null;

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const numFatSectors = view.getUint32(0x2c, true);
  const firstDirSector = view.getUint32(0x30, true);
  const rawMiniCutoff = view.getUint32(0x38, true);
  // Standard CFBF mini-stream cutoff is 4096; cap to 64KB to prevent cutoff spoofing DoS
  const miniStreamCutoff = rawMiniCutoff > 0 && rawMiniCutoff <= 65_536 ? rawMiniCutoff : 4096;
  const firstMiniFatSector = view.getUint32(0x3c, true);
  const numMiniFatSectors = view.getUint32(0x40, true);
  const firstDifatSector = view.getUint32(0x44, true);
  const numDifatSectors = view.getUint32(0x48, true);

  const maxSectors = Math.floor((bytes.length - sectorSize) / sectorSize) + 2;
  if (maxSectors <= 0) return null;

  const getSectorOffset = (sectorId: number): number => (sectorId + 1) * sectorSize;
  const maxFatSectors = Math.min(maxSectors, 65_536);

  // 1) Collect DIFAT -> FAT sector list (early-exit + deduplicated)
  const fatSectorIds: number[] = [];
  const seenFatSects = new Set<number>();
  const addFatSect = (sid: number) => {
    if (sid <= MAX_REGULAR_SECT && !seenFatSects.has(sid) && fatSectorIds.length < maxFatSectors) {
      seenFatSects.add(sid);
      fatSectorIds.push(sid);
    }
  };
  for (let i = 0; i < 109 && fatSectorIds.length < maxFatSectors; i++) {
    addFatSect(view.getUint32(0x4c + i * 4, true));
  }

  let difatSect = firstDifatSector;
  const visitedDifat = new Set<number>();
  const entriesPerDifat = (sectorSize >>> 2) - 1;
  const difatLimit = Math.min(numDifatSectors, 4096);
  for (
    let d = 0;
    d < difatLimit && difatSect <= MAX_REGULAR_SECT && fatSectorIds.length < maxFatSectors;
    d++
  ) {
    if (visitedDifat.has(difatSect)) break;
    visitedDifat.add(difatSect);
    const offset = getSectorOffset(difatSect);
    if (offset < 0 || offset + sectorSize > bytes.length) break;
    for (let j = 0; j < entriesPerDifat && fatSectorIds.length < maxFatSectors; j++) {
      addFatSect(view.getUint32(offset + j * 4, true));
    }
    difatSect = view.getUint32(offset + entriesPerDifat * 4, true);
  }

  const effectiveFatSectors =
    numFatSectors > 0 ? fatSectorIds.slice(0, numFatSectors) : fatSectorIds;
  if (effectiveFatSectors.length === 0) return null;

  // 2) Build FAT table
  const entriesPerSector = sectorSize >>> 2;
  const fat = new Uint32Array(effectiveFatSectors.length * entriesPerSector);
  fat.fill(FREESECT);
  for (let i = 0; i < effectiveFatSectors.length; i++) {
    const offset = getSectorOffset(effectiveFatSectors[i]);
    if (offset < 0 || offset + sectorSize > bytes.length) continue;
    const base = i * entriesPerSector;
    for (let j = 0; j < entriesPerSector; j++) {
      fat[base + j] = view.getUint32(offset + j * 4, true);
    }
  }

  const readFatChain = (startSector: number, expectedSize?: number): Uint8Array => {
    if (startSector > MAX_REGULAR_SECT || startSector >= fat.length) return new Uint8Array(0);
    const chain: number[] = [];
    const visited = new Set<number>();
    const maxChain = Math.min(fat.length + 1, 262_144);
    let cur = startSector;
    while (cur <= MAX_REGULAR_SECT && chain.length < maxChain) {
      if (visited.has(cur)) break;
      visited.add(cur);
      const off = getSectorOffset(cur);
      if (off < 0 || off >= bytes.length) break;
      chain.push(cur);
      if (expectedSize !== undefined && chain.length * sectorSize >= expectedSize) break;
      if (cur >= fat.length) break;
      const next = fat[cur];
      if (next === ENDOFCHAIN || next === FREESECT || next === FATSECT || next === DIFSECT) break;
      cur = next;
    }

    const totalLen =
      expectedSize !== undefined
        ? Math.min(expectedSize, chain.length * sectorSize)
        : chain.length * sectorSize;
    const out = new Uint8Array(totalLen);
    let written = 0;
    for (let i = 0; i < chain.length && written < totalLen; i++) {
      const off = getSectorOffset(chain[i]);
      const available = Math.min(sectorSize, bytes.length - off);
      if (available <= 0) break;
      const copyLen = Math.min(available, totalLen - written);
      out.set(bytes.subarray(off, off + copyLen), written);
      written += copyLen;
    }
    return written === totalLen ? out : out.subarray(0, written);
  };

  // 3) Build MiniFAT table
  let miniFat = new Uint32Array(0);
  if (firstMiniFatSector <= MAX_REGULAR_SECT && numMiniFatSectors > 0) {
    const miniFatRaw = readFatChain(
      firstMiniFatSector,
      Math.min(numMiniFatSectors, 65_536) * sectorSize
    );
    const count = miniFatRaw.length >>> 2;
    miniFat = new Uint32Array(count);
    const mfView = new DataView(miniFatRaw.buffer, miniFatRaw.byteOffset, miniFatRaw.byteLength);
    for (let i = 0; i < count; i++) {
      miniFat[i] = mfView.getUint32(i * 4, true);
    }
  }

  // 4) Parse Directory entries
  const dirBytes = readFatChain(firstDirSector);
  if (dirBytes.length < 128) return null;

  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const numEntries = Math.floor(dirBytes.length / 128);
  const entries: CfbfDirEntry[] = [];

  for (let i = 0; i < numEntries; i++) {
    const base = i * 128;
    const objectType = dirBytes[base + 0x42];
    if (objectType === 0) continue;

    const nameByteLen = Math.min(dirView.getUint16(base + 0x40, true), 64);
    const charByteLen = nameByteLen >= 2 ? nameByteLen - 2 : 0;
    let name = '';
    for (let c = 0; c < charByteLen; c += 2) {
      const code = dirView.getUint16(base + c, true);
      if (code === 0) break;
      name += String.fromCharCode(code);
    }

    const startSector = dirView.getUint32(base + 0x74, true);
    const sizeLow = dirView.getUint32(base + 0x78, true);
    const sizeHigh = sectorSize >= 4096 ? dirView.getUint32(base + 0x7c, true) : 0;
    const rawSize = sizeHigh > 0 && sizeHigh < 16 ? sizeLow + sizeHigh * 0x100000000 : sizeLow;
    // Uncompressed CFBF stream size cannot legitimately exceed the container byte length
    const clampedSize = Math.min(rawSize, bytes.length, 64 * 1024 * 1024);

    entries.push({
      name,
      objectType,
      startSector,
      size: clampedSize,
    });
  }

  const rootEntry = entries.find((e) => e.objectType === 5);
  const miniStream =
    rootEntry && rootEntry.size > 0 && rootEntry.startSector <= MAX_REGULAR_SECT
      ? readFatChain(rootEntry.startSector, rootEntry.size)
      : new Uint8Array(0);

  const readMiniChain = (startMiniSect: number, expectedSize: number): Uint8Array => {
    if (miniStream.length === 0 || startMiniSect > MAX_REGULAR_SECT) return new Uint8Array(0);
    const boundedSize = Math.min(expectedSize, miniStream.length);
    if (boundedSize <= 0) return new Uint8Array(0);

    // First walk the miniFAT chain without pre-allocating a huge buffer
    const chain: number[] = [];
    const visited = new Set<number>();
    const maxMiniSteps = Math.min(Math.ceil(boundedSize / miniSectorSize) + 2, 262_144);
    let cur = startMiniSect;
    let availableBytes = 0;

    while (cur <= MAX_REGULAR_SECT && availableBytes < boundedSize && chain.length < maxMiniSteps) {
      if (visited.has(cur)) break;
      visited.add(cur);
      const off = cur * miniSectorSize;
      if (off < 0 || off >= miniStream.length) break;
      chain.push(cur);
      availableBytes += Math.min(miniSectorSize, miniStream.length - off);
      if (cur >= miniFat.length) break;
      const next = miniFat[cur];
      if (next === ENDOFCHAIN || next === FREESECT || next === FATSECT || next === DIFSECT) break;
      cur = next;
    }

    const totalLen = Math.min(boundedSize, availableBytes);
    if (totalLen <= 0) return new Uint8Array(0);
    const out = new Uint8Array(totalLen);
    let written = 0;
    for (let i = 0; i < chain.length && written < totalLen; i++) {
      const off = chain[i] * miniSectorSize;
      const copyLen = Math.min(miniSectorSize, miniStream.length - off, totalLen - written);
      out.set(miniStream.subarray(off, off + copyLen), written);
      written += copyLen;
    }

    return written === totalLen ? out : out.subarray(0, written);
  };

  const readStream = (targetName: string): Uint8Array | null => {
    const needle = targetName.toLowerCase();
    const entry = entries.find((e) => e.objectType === 2 && e.name.toLowerCase() === needle);
    if (!entry) return null;
    if (entry.size === 0) return new Uint8Array(0);
    if (entry.size < miniStreamCutoff && miniStream.length > 0 && miniFat.length > 0) {
      return readMiniChain(entry.startSector, entry.size);
    }
    return readFatChain(entry.startSector, entry.size);
  };

  return { entries, readStream };
}

/**
 * Parses an OLE2 Property Set stream (MS-OLEPS) such as \u0005SummaryInformation
 * or \u0005DocumentSummaryInformation.
 */
function parseOlePropertySet(stream: Uint8Array): Map<number, string> {
  const result = new Map<number, string>();
  if (stream.length < 48) return result;

  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const byteOrder = view.getUint16(0, true);
  if (byteOrder !== 0xfffe) return result;

  const numPropertySets = view.getUint32(24, true);
  if (numPropertySets === 0 || numPropertySets > 16) return result;

  // Read first property set section offset (at header offset 28 + 16 = 44)
  const sectionOffset = view.getUint32(44, true);
  if (sectionOffset < 48 || sectionOffset + 8 > stream.length) return result;

  const sectionSize = view.getUint32(sectionOffset, true);
  const numProps = Math.min(view.getUint32(sectionOffset + 4, true), 256);
  const sectionEnd = Math.min(stream.length, sectionOffset + Math.max(sectionSize, 8));

  const propEntries: Array<{ pid: number; offset: number }> = [];
  for (let i = 0; i < numProps; i++) {
    const entryPos = sectionOffset + 8 + i * 8;
    if (entryPos + 8 > sectionEnd) break;
    const pid = view.getUint32(entryPos, true);
    const relOff = view.getUint32(entryPos + 4, true);
    propEntries.push({ pid, offset: sectionOffset + relOff });
  }

  // First pass: locate CodePage (PID 1)
  let encoding = 'gb18030';
  for (const { pid, offset } of propEntries) {
    if (pid !== 1 || offset + 6 > sectionEnd) continue;
    const vt = view.getUint32(offset, true);
    if (vt === 2 || vt === 18) {
      // VT_I2 / VT_UI2
      const rawCp = view.getUint16(offset + 4, true);
      encoding = codePageToEncoding(rawCp);
    } else if ((vt === 3 || vt === 19) && offset + 8 <= sectionEnd) {
      const rawCp = view.getUint32(offset + 4, true);
      encoding = codePageToEncoding(rawCp);
    }
    break;
  }

  // Second pass: decode string properties (VT_LPSTR = 30, VT_LPWSTR = 31)
  for (const { pid, offset } of propEntries) {
    if (offset + 8 > sectionEnd) continue;
    const vt = view.getUint32(offset, true);
    if (vt === 30) {
      // VT_LPSTR: uint32 byte count (including NUL) + bytes
      const byteLen = Math.min(view.getUint32(offset + 4, true), 4096);
      if (byteLen === 0 || offset + 8 + byteLen > stream.length) continue;
      const raw = stream.subarray(offset + 8, offset + 8 + byteLen);
      let trimmedLen = raw.length;
      while (trimmedLen > 0 && raw[trimmedLen - 1] === 0) trimmedLen--;
      if (trimmedLen === 0) continue;
      const slice = raw.subarray(0, trimmedLen);
      let text: string;
      if (encoding === 'utf-8') {
        text = safeDecode(slice, 'utf-8');
      } else {
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(slice);
        } catch {
          text = safeDecode(slice, encoding);
        }
      }
      const cleaned = text.replace(/[\u0000-\u001f]+/g, ' ').trim();
      if (cleaned) result.set(pid, cleaned);
    } else if (vt === 31) {
      // VT_LPWSTR: uint32 char count (including NUL) + UTF-16LE
      const charCount = Math.min(view.getUint32(offset + 4, true), 2048);
      const byteLen = charCount * 2;
      if (byteLen === 0 || offset + 8 + byteLen > stream.length) continue;
      const raw = stream.subarray(offset + 8, offset + 8 + byteLen);
      const text = safeDecode(raw, 'utf-16le')
        .replace(/\u0000+$/g, '')
        .replace(/[\u0000-\u001f]+/g, ' ')
        .trim();
      if (text) result.set(pid, text);
    }
  }

  return result;
}

export function extractSummaryInformation(cfbf: CfbfContainer): OleSummaryInfo | undefined {
  try {
    const summaryStream = cfbf.readStream('\u0005SummaryInformation');
    const docSummaryStream = cfbf.readStream('\u0005DocumentSummaryInformation');
    const summaryProps = summaryStream ? parseOlePropertySet(summaryStream) : new Map<number, string>();
    const docSummaryProps = docSummaryStream
      ? parseOlePropertySet(docSummaryStream)
      : new Map<number, string>();

    const title = summaryProps.get(2);
    const subject = summaryProps.get(3);
    const author = summaryProps.get(4);
    const lastAuthor = summaryProps.get(8);
    const appName = summaryProps.get(18);
    const company = docSummaryProps.get(15);

    const metaParts = [author, lastAuthor, appName, company, subject]
      .filter((v): v is string => Boolean(v && v.trim()))
      .filter((v, idx, arr) => arr.indexOf(v) === idx);

    if (!title && metaParts.length === 0) return undefined;

    return {
      title,
      subject,
      author,
      lastAuthor,
      appName,
      company,
      metadataText: metaParts.length > 0 ? metaParts.join(' | ').slice(0, 512) : undefined,
    };
  } catch {
    return undefined;
  }
}
