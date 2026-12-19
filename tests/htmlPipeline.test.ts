import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractMhtml,
  normalizeHtmlForSandbox,
  sha256Hex,
  sniffAndDecodeHtml,
} from '@/core/html';

const utf8 = new TextEncoder();

// Authentic GBK bytes for "中文编码测试"
const GBK_CHINESE_BYTES = [0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xe0, 0xc2, 0xeb, 0xb2, 0xe2, 0xca, 0xd4];

function concatBytes(...chunks: Array<Uint8Array | number[]>): Uint8Array {
  const arrays = chunks.map((c) => (c instanceof Uint8Array ? c : Uint8Array.from(c)));
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

function encodeUtf16Bytes(text: string, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = littleEndian ? 0xff : 0xfe;
  out[1] = littleEndian ? 0xfe : 0xff;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const pos = 2 + i * 2;
    if (littleEndian) {
      out[pos] = code & 0xff;
      out[pos + 1] = code >> 8;
    } else {
      out[pos] = code >> 8;
      out[pos + 1] = code & 0xff;
    }
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function toQuotedPrintableUtf8(text: string): string {
  const bytes = utf8.encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x20 && b <= 0x7e && b !== 0x3d) {
      out += String.fromCharCode(b);
    } else {
      out += `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sniffAndDecodeHtml - encoding & sniffing', () => {
  it('decodes UTF-8 BOM correctly and preserves Chinese text', () => {
    const html = '<!doctype html><html><head><title>BOM 测试</title></head><body>你好世界</body></html>';
    const bytes = concatBytes([0xef, 0xbb, 0xbf], utf8.encode(html));
    const res = sniffAndDecodeHtml({ rawBytes: bytes, fileName: 'bom.html' });

    expect(res.verdict).toBe('ok');
    expect(res.encoding).toBe('utf-8');
    expect(res.isFragment).toBe(false);
    expect(res.html).toContain('你好世界');
    expect(res.html).not.toContain('\uFFFD');
  });

  it('decodes UTF-16LE and UTF-16BE BOM without triggering binary NUL rejection', () => {
    const html = '<!doctype html><html><body><h1>UTF16 中文页面</h1></body></html>';

    const leRes = sniffAndDecodeHtml({ rawBytes: encodeUtf16Bytes(html, true), fileName: 'le.html' });
    expect(leRes.verdict).toBe('ok');
    expect(leRes.encoding).toBe('utf-16le');
    expect(leRes.html).toContain('UTF16 中文页面');

    const beRes = sniffAndDecodeHtml({ rawBytes: encodeUtf16Bytes(html, false), fileName: 'be.html' });
    expect(beRes.verdict).toBe('ok');
    expect(beRes.encoding).toBe('utf-16be');
    expect(beRes.html).toContain('UTF16 中文页面');
  });

  it('prefers strict UTF-8 over a misleading <meta charset="gbk"> declaration', () => {
    const mislabeled =
      '<!doctype html><html><head><meta charset="gbk"><title>误标编码</title></head><body><h1>中文 UTF-8 绝不乱码</h1></body></html>';
    const res = sniffAndDecodeHtml({ rawBytes: utf8.encode(mislabeled), fileName: 'mislabeled.html' });

    expect(res.verdict).toBe('ok');
    expect(res.encoding).toBe('utf-8');
    expect(res.html).toContain('中文 UTF-8 绝不乱码');
    expect(res.html).not.toContain('\uFFFD');
  });

  it('prefers strict UTF-8 over a misleading http-equiv gb2312 meta declaration', () => {
    const mislabeled =
      '<!doctype html><html><head><meta http-equiv="Content-Type" content="text/html; charset=gb2312"></head><body><p>精准保留中文段落</p></body></html>';
    const res = sniffAndDecodeHtml({ rawBytes: utf8.encode(mislabeled), fileName: 'equiv.html' });

    expect(res.verdict).toBe('ok');
    expect(res.encoding).toBe('utf-8');
    expect(res.html).toContain('精准保留中文段落');
  });

  it('decodes authentic GBK bytes with <meta charset="gbk"> as gb18030', () => {
    const bytes = concatBytes(
      utf8.encode('<!doctype html><html><head><meta charset="gbk"></head><body><p>'),
      GBK_CHINESE_BYTES,
      utf8.encode('</p></body></html>')
    );
    const res = sniffAndDecodeHtml({ rawBytes: bytes, fileName: 'legacy-gbk.htm' });

    expect(res.verdict).toBe('ok');
    expect(res.encoding).toBe('gb18030');
    expect(res.html).toContain('中文编码测试');
    expect(res.html).not.toContain('\uFFFD');
  });

  it('decodes authentic GBK fragment without <meta charset> via gb18030 fallback', () => {
    const bytes = concatBytes(
      utf8.encode('<div><h2>'),
      GBK_CHINESE_BYTES,
      utf8.encode('</h2></div>')
    );
    const res = sniffAndDecodeHtml({ rawBytes: bytes, fileName: 'snippet.htm' });

    expect(res.verdict).toBe('ok');
    expect(res.encoding).toBe('gb18030');
    expect(res.isFragment).toBe(true);
    expect(res.html).toContain('中文编码测试');
  });

  it('extracts the longest fenced HTML block from Markdown AI share text', () => {
    const markdown = [
      '以下是生成的页面：',
      '```python',
      'print("<div>not html</div>")',
      '```',
      '简短片段：',
      '```html',
      '<div>短片段</div>',
      '```',
      '完整页面：',
      '```html',
      '<!doctype html><html><head><title>完整报告</title></head><body><h1>Markdown 提取成功</h1></body></html>',
      '```',
    ].join('\n');

    const res = sniffAndDecodeHtml({ rawText: markdown, mimeType: 'text/plain' });
    expect(res.verdict).toBe('ok');
    expect(res.isFragment).toBe(false);
    expect(res.html).toContain('Markdown 提取成功');
    expect(res.html).not.toContain('print(');
  });

  it('rejects PNG, PDF, ZIP, JPEG, GIF, GZIP, ELF, RIFF, and NUL-heavy binaries as non-html', () => {
    const binaries: Array<[string, Uint8Array]> = [
      ['PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])],
      ['PDF', utf8.encode('%PDF-1.7\n%âãÏÓ\n')],
      ['ZIP', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00])],
      ['JPEG', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
      ['GIF', utf8.encode('GIF89a\x01\x00\x01\x00')],
      ['GZIP', new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00])],
      ['ELF', new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00])],
      ['RIFF', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00])],
      ['NUL-stream', concatBytes(utf8.encode('<html>'), new Uint8Array(64))],
    ];

    for (const [label, bytes] of binaries) {
      const res = sniffAndDecodeHtml({ rawBytes: bytes, fileName: `${label}.html`, mimeType: 'text/html' });
      expect(res.verdict, `${label} should be blocked as non-html`).toBe('non-html');
    }
  });

  it('rejects empty inputs and plain non-HTML text', () => {
    expect(sniffAndDecodeHtml({ rawBytes: new Uint8Array(0), fileName: 'empty.html' }).verdict).toBe('non-html');
    expect(sniffAndDecodeHtml({ rawText: '   \n\t  ' }).verdict).toBe('non-html');
    expect(sniffAndDecodeHtml({ rawText: '只是一段普通聊天记录，不含任何标签。', fileName: 'note.txt' }).verdict).toBe('non-html');
    expect(sniffAndDecodeHtml({}).verdict).toBe('non-html');
  });

  it('accepts WeChat-renamed .html.1 files', () => {
    const res = sniffAndDecodeHtml({
      rawText: '<!doctype html><html><body><p>WeChat 文件</p></body></html>',
      fileName: 'report.html.1',
    });
    expect(res.verdict).toBe('ok');
    expect(res.html).toContain('WeChat 文件');
  });
});

describe('extractMhtml - quoted-printable & base64', () => {
  it('extracts quoted-printable UTF-8 HTML with soft line breaks and inlines cid/location base64 image', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    const pngB64 = toBase64(pngBytes);
    const htmlSource =
      '<!doctype html><html><head><style>.bg{background:url(https://cdn.example.com/assets/logo.png)}</style></head><body><h1>中文 MHTML</h1><img src="cid:logo@vault"></body></html>';
    const qpBody = toQuotedPrintableUtf8(htmlSource);
    const foldedQp = `${qpBody.slice(0, 40)}=\r\n${qpBody.slice(40)}`;

    const mhtml = [
      'From: <Saved by Blink>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_001"',
      '',
      '------=_NextPart_001',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      foldedQp,
      '------=_NextPart_001',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <logo@vault>',
      'Content-Location: https://cdn.example.com/assets/logo.png',
      '',
      pngB64,
      '------=_NextPart_001--',
    ].join('\r\n');

    const extracted = extractMhtml(mhtml);
    expect(extracted.wasMhtml).toBe(true);
    expect(extracted.html).toContain('中文 MHTML');
    expect(extracted.html).toContain(`src="data:image/png;base64,${pngB64}"`);
    expect(extracted.html).toContain(`url(data:image/png;base64,${pngB64})`);

    const viaSniff = sniffAndDecodeHtml({
      rawText: mhtml,
      fileName: 'saved.mht',
      mimeType: 'multipart/related',
    });
    expect(viaSniff.verdict).toBe('ok');
    expect(viaSniff.isMhtml).toBe(true);
    expect(viaSniff.html).toContain('中文 MHTML');
  });

  it('extracts base64-encoded main HTML part and preserves GBK quoted-printable part decoding', () => {
    const html = '<!doctype html><html><head><title>Base64 存档</title></head><body><p>离线内容正常</p></body></html>';
    const b64Mhtml = [
      'Content-Type: multipart/related; boundary="B64BOUND"',
      '',
      '--B64BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      toBase64(utf8.encode(html)),
      '--B64BOUND--',
    ].join('\r\n');

    const b64Res = extractMhtml(b64Mhtml);
    expect(b64Res.wasMhtml).toBe(true);
    expect(b64Res.html).toContain('离线内容正常');

    const gbkQp = GBK_CHINESE_BYTES.map((b) => `=${b.toString(16).toUpperCase()}`).join('');
    const gbkMhtml = [
      'Content-Type: multipart/related; boundary="GBKBOUND"',
      '',
      '--GBKBOUND',
      'Content-Type: text/html; charset=gbk',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      `<html><body>${gbkQp}</body></html>`,
      '--GBKBOUND--',
    ].join('\r\n');

    const gbkRes = extractMhtml(gbkMhtml);
    expect(gbkRes.wasMhtml).toBe(true);
    expect(gbkRes.html).toContain('中文编码测试');
  });

  it('returns wasMhtml: false for plain HTML documents', () => {
    const plain = '<!doctype html><html><body>plain</body></html>';
    expect(extractMhtml(plain)).toEqual({ html: plain, wasMhtml: false });
  });
});

describe('normalizeHtmlForSandbox - safety, shims, tags & cover metadata', () => {
  it('skips <head> inside HTML comments and injects into the real <head>', () => {
    const raw =
      '<!doctype html><html><!-- <head><title>FAKE</title></head> --><head><meta charset="gbk"><title>真实标题</title></head><body><p>内容</p></body></html>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });

    expect(res.title).toBe('真实标题');
    expect(res.isFragment).toBe(false);
    // Comment stays intact and does not receive injected CSP/shim
    expect(res.normalizedHtml).toContain('<!-- <head><title>FAKE</title></head> -->');
    expect(res.normalizedHtml).toContain('<head>\n<meta charset="UTF-8" />');
    expect(res.normalizedHtml).not.toContain('charset="gbk"');
  });

  it('does not inject into <head> inside a <script> string when the document has no real <head>', () => {
    const raw =
      '<!doctype html><html><body><script>const tpl = "<head><title>Fake</title></head>";document.title=tpl;</script><p>正文</p></body></html>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });

    expect(res.normalizedHtml).toContain('const tpl = "<head><title>Fake</title></head>";');
    expect(res.normalizedHtml).toContain('<html');
    expect(res.normalizedHtml).toContain('data-hv-shim');
  });

  it('preserves <script> string containing <head> and <meta charset> inside a real <head>', () => {
    const raw =
      '<!doctype html><html><head><title>ScriptInHead</title><script>var tpl = "<head><meta charset=\'gbk\'></head>";</script><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><p>ok</p></body></html>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });

    expect(res.normalizedHtml).toContain('var tpl = "<head><meta charset=\'gbk\'></head>";');
    expect(res.normalizedHtml.match(/name="viewport"/gi)?.length).toBe(1);
  });

  it('emits strict-offline CSP without frame-ancestors and with worker-src blob:', () => {
    const raw = '<!doctype html><html><head><title>Offline</title></head><body>Hi</body></html>';
    const strict = normalizeHtmlForSandbox(raw, { securityMode: 'strict-offline' });

    const cspMatch = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(strict.normalizedHtml);
    expect(cspMatch).not.toBeNull();
    const csp = cspMatch![1];

    expect(csp).not.toMatch(/frame-ancestors/i);
    expect(csp).toContain('worker-src blob:');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("style-src 'unsafe-inline' data: blob:");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("base-uri 'none'");

    const compat = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });
    const compatCsp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(compat.normalizedHtml)![1];
    expect(compatCsp).not.toMatch(/frame-ancestors/i);
    expect(compatCsp).toContain('worker-src blob:');
  });

  it('injects Storage Shim and hv:link-click interception script', () => {
    const raw = '<div>fragment content</div>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'strict-offline', titleFallback: '片段' });

    expect(res.isFragment).toBe(true);
    expect(res.normalizedHtml).toContain('<style data-hv-base>');
    expect(res.normalizedHtml).toContain('<script data-hv-shim>');
    expect(res.normalizedHtml).toContain('localStorage');
    expect(res.normalizedHtml).toContain('sessionStorage');
    expect(res.normalizedHtml).toContain('makeMemoryStorage');
    expect(res.normalizedHtml).toContain("type:'hv:link-click'");
    expect(res.normalizedHtml).toContain('window.parent.postMessage');
  });

  it('preserves existing viewport meta without duplicating it', () => {
    const raw =
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=2"><title>VP</title></head><body>x</body></html>';
    const res = normalizeHtmlForSandbox(raw, { securityMode: 'compatible' });
    expect(res.normalizedHtml.match(/name=["']viewport["']/gi)?.length).toBe(1);
    expect(res.normalizedHtml).toContain('initial-scale=2');
  });

  it('extracts SemanticCoverMeta features, accent color, dark tone, and dashboard layoutHint', () => {
    const dashboardHtml = `<!doctype html>
      <html>
      <head>
        <meta name="theme-color" content="#4D6BFE" />
        <title>Q4 营收 &amp; 趋势看板</title>
        <style>body { background: #0f172a; color: #f8fafc; }</style>
      </head>
      <body>
        <h1>营收分析</h1>
        <p>基于 ECharts 和 KaTeX 的综合数据看板</p>
        <div class="echarts-box"><canvas id="c"></canvas><svg></svg></div>
        <table><tr><td>Q4</td><td>482</td></tr></table>
        <pre><code>const x = 1;</code></pre>
        <form><input type="text" /></form>
        <script>document.getElementById('c').addEventListener('click', function(){});</script>
      </body>
      </html>`;

    const res = normalizeHtmlForSandbox(dashboardHtml, { securityMode: 'compatible' });
    expect(res.title).toBe('Q4 营收 & 趋势看板');
    expect(res.cover.accentColor).toBe('#4D6BFE');
    expect(res.cover.bgTone).toBe('dark');
    expect(res.cover.layoutHint).toBe('dashboard');
    expect(res.cover.features).toEqual(
      expect.arrayContaining(['Chart', 'Canvas', 'SVG', 'Math', 'Table', 'Interactive', 'Code', 'Form'])
    );
    expect(res.searchText).toContain('q4 营收 & 趋势看板');
    expect(res.searchText).not.toContain('addeventlistener');
  });
});

describe('sha256Hex - WebCrypto and pure JS fallback parity', () => {
  const vectors: Array<[string, string]> = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ];

  it('matches standard FIPS 180-4 test vectors with WebCrypto disabled', async () => {
    vi.stubGlobal('crypto', undefined);
    for (const [input, expected] of vectors) {
      expect(await sha256Hex(input)).toBe(expected);
      expect(await sha256Hex(utf8.encode(input))).toBe(expected);
    }
  });

  it('produces identical digests between WebCrypto and pure JS fallback across short, Chinese, and multi-block inputs', async () => {
    const samples: Array<string | Uint8Array> = [
      '',
      'abc',
      'HTML Vault 随身 HTML 管理器 🔐',
      'x'.repeat(200),
      '你好'.repeat(120),
      new Uint8Array(Array.from({ length: 130 }, (_, i) => (i * 31) & 0xff)),
    ];

    const webCryptoHashes: string[] = [];
    for (const s of samples) {
      webCryptoHashes.push(await sha256Hex(s));
    }

    vi.stubGlobal('crypto', undefined);
    for (let i = 0; i < samples.length; i++) {
      expect(await sha256Hex(samples[i])).toBe(webCryptoHashes[i]);
    }
  });

  it('falls back cleanly when crypto.subtle.digest rejects', async () => {
    const expected = await sha256Hex('abc');
    vi.stubGlobal('crypto', {
      subtle: {
        digest: vi.fn().mockRejectedValue(new Error('insecure context')),
      },
    });
    expect(await sha256Hex('abc')).toBe(expected);
  });
});
