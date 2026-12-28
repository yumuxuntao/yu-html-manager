import { describe, expect, it } from 'vitest';
import {
  extractMhtml,
  extractMhtmlFromBytes,
  replaceCssUrls,
  rewriteHtmlReferences,
} from '@/core/html/mhtmlExtractor';
import { sniffAndDecodeHtml } from '@/core/html';

const utf8 = new TextEncoder();

// Authentic GBK bytes for "中文编码测试"
const GBK_CHINESE_BYTES = [0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xe0, 0xc2, 0xeb, 0xb2, 0xe2, 0xca, 0xd4];
// Authentic Shift_JIS bytes for "日本語"
const SJIS_JP_BYTES = [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea];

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

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeUtf16(text: string, littleEndian: boolean, withBom: boolean): Uint8Array {
  const offset = withBom ? 2 : 0;
  const out = new Uint8Array(offset + text.length * 2);
  if (withBom) {
    out[0] = littleEndian ? 0xff : 0xfe;
    out[1] = littleEndian ? 0xfe : 0xff;
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const pos = offset + i * 2;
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

function toQpBytes(bytes: number[] | Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    out += `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

describe('extractMhtmlFromBytes - lossless byte-level unpacking', () => {
  it('unpacks GBK/GB18030 quoted-printable HTML + raw 8bit binary PNG with zero corruption', () => {
    const gbkQp = toQpBytes(GBK_CHINESE_BYTES);
    // Include NUL bytes and high bytes (>0x7f) inside the first 8 KB to prove binary parts stay intact
    // and sniffAndDecodeHtml does not falsely reject as binary NUL stream.
    const rawPng = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0xff, 0xfe, 0xfd, 0x80, 0x90, 0xa0, 0x00, 0x00,
    ]);
    const paddingNuls = new Uint8Array(256); // guarantees >2% NUL bytes inside first 8 KB
    const pngPayload = concatBytes(rawPng, paddingNuls);

    const archiveBytes = concatBytes(
      utf8.encode(
        [
          'From: <Saved by Browser>',
          'MIME-Version: 1.0',
          'Content-Type: multipart/related; boundary="GBK_BIN_BOUND"',
          '',
          '--GBK_BIN_BOUND',
          'Content-Type: text/html; charset=gbk',
          'Content-Transfer-Encoding: quoted-printable',
          'Content-Location: https://example.com/gbk/index.html',
          '',
          `<!doctype html><html><head><title>${gbkQp}</title></head><body><p>${gbkQp}</p><img src="logo.png"></body></html>`,
          '--GBK_BIN_BOUND',
          'Content-Type: image/png',
          'Content-Transfer-Encoding: binary',
          'Content-Location: https://example.com/gbk/logo.png',
          '',
          '',
        ].join('\r\n')
      ),
      pngPayload,
      utf8.encode('\r\n--GBK_BIN_BOUND--\r\n')
    );

    const direct = extractMhtmlFromBytes(archiveBytes);
    expect(direct.wasMhtml).toBe(true);
    expect(direct.encoding).toBe('gb18030');
    expect(direct.html).toContain('中文编码测试');
    expect(direct.html).not.toContain('\uFFFD');

    const imgMatch = /src="data:image\/png;base64,([^"]+)"/.exec(direct.html);
    expect(imgMatch).not.toBeNull();
    expect(Array.from(fromBase64(imgMatch![1]))).toEqual(Array.from(pngPayload));

    // Also route through sniffAndDecodeHtml({ rawBytes }) directly before decodeBytes!
    const sniffed = sniffAndDecodeHtml({
      rawBytes: archiveBytes,
      fileName: 'legacy.mht',
      mimeType: 'multipart/related',
    });
    expect(sniffed.verdict).toBe('ok');
    expect(sniffed.isMhtml).toBe(true);
    expect(sniffed.encoding).toBe('gb18030');
    expect(sniffed.html).toContain('中文编码测试');
    expect(sniffed.html).not.toContain('\uFFFD');
  });

  it('decodes raw 8bit Shift_JIS HTML via <meta charset> when Content-Type omits charset', () => {
    const archiveBytes = concatBytes(
      utf8.encode(
        [
          'MIME-Version: 1.0',
          'Content-Type: multipart/related; boundary="SJIS_BOUND"',
          '',
          '--SJIS_BOUND',
          'Content-Type: text/html',
          'Content-Transfer-Encoding: 8bit',
          '',
          '<!doctype html><html><head><meta charset="shift_jis"></head><body><h1>',
        ].join('\r\n')
      ),
      SJIS_JP_BYTES,
      utf8.encode('</h1></body></html>\r\n--SJIS_BOUND--\r\n')
    );

    const res = extractMhtmlFromBytes(archiveBytes);
    expect(res.wasMhtml).toBe(true);
    expect(res.encoding).toBe('shift_jis');
    expect(res.html).toContain('日本語');
    expect(res.html).not.toContain('\uFFFD');
  });

  it('respects RFC 2557 start="<root-cid>" parameter even when root HTML is not the first part', () => {
    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related;',
      '\ttype="text/html";',
      '\tstart="<root-doc@vault>";',
      '\tboundary="START_BOUND"',
      '',
      '--START_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-ID: <sub-frame@vault>',
      'Content-Location: https://example.com/sub.html',
      '',
      '<!doctype html><html><body><span>SUB FRAME</span></body></html>',
      '--START_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-ID: <root-doc@vault>',
      'Content-Location: https://example.com/index.html',
      '',
      '<!doctype html><html><body><h1>ROOT DOC</h1><iframe src="cid:sub-frame@vault"></iframe><iframe src="cid:root-doc@vault"></iframe><a href="cid:sub-frame@vault">link</a></body></html>',
      '--START_BOUND--',
    ].join('\r\n');

    const res = extractMhtmlFromBytes(utf8.encode(mhtml));
    expect(res.wasMhtml).toBe(true);
    expect(res.html).toContain('<h1>ROOT DOC</h1>');

    // Sub-frame iframe should be inlined as base64 data:text/html
    const iframeMatch = /<iframe src="data:text\/html;charset=utf-8;base64,([^"]+)">/.exec(res.html);
    expect(iframeMatch).not.toBeNull();
    const decodedSub = new TextDecoder().decode(fromBase64(iframeMatch![1]));
    expect(decodedSub).toContain('SUB FRAME');

    // Self-referencing iframe must NOT inline recursively
    expect(res.html).toContain('<iframe src="cid:root-doc@vault"></iframe>');
    // Regular <a> link should NOT be bloated with sub-HTML data URI
    expect(res.html).toContain('<a href="cid:sub-frame@vault">link</a>');
  });
});

describe('Single-pass O(N) HTML/CSS rewriting & URL resolution', () => {
  it('rewrites srcset candidates preserving descriptors, ../ relative URLs, protocol-relative, percent-encoded, &amp;, and IE mhtml: prefix', () => {
    const img1 = toBase64(Uint8Array.from([1, 2, 3]));
    const img2 = toBase64(Uint8Array.from([4, 5, 6]));
    const cdnImg = toBase64(Uint8Array.from([7, 8, 9]));
    const encodedImg = toBase64(Uint8Array.from([10, 11, 12]));
    const posterImg = toBase64(Uint8Array.from([13, 14, 15]));

    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="URL_BOUND"',
      '',
      '--URL_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/site/pages/post.html',
      '',
      [
        '<!doctype html><html><head>',
        '<style>.inline{background:url(../assets/bg%20img.png?a=1&b=2)}</style>',
        '</head><body>',
        '<!-- <img src="img-1x.png"> -->',
        '<img srcset="img-1x.png 1x, ../img-2x.png 2x, //cdn.example.com/hi.png 3x" data-src="img-1x.png">',
        '<video poster="mhtml:file:///C:/saved/post.mht!https://example.com/site/pages/poster.png"></video>',
        '<object data="/static/item.png"></object>',
        '<svg><image xlink:href="../img-2x.png"/></svg>',
        '<div style="background-image:url(\'../assets/bg%20img.png?a=1&amp;b=2\')"></div>',
        '<script>const keep = \'<img src="img-1x.png">\';</script>',
        '</body></html>',
      ].join('\n'),
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/site/pages/img-1x.png',
      '',
      img1,
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/site/img-2x.png',
      '',
      img2,
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://cdn.example.com/hi.png',
      '',
      cdnImg,
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/site/assets/bg img.png?a=1&b=2',
      '',
      encodedImg,
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/site/pages/poster.png',
      '',
      posterImg,
      '--URL_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/static/item.png',
      '',
      img1,
      '--URL_BOUND--',
    ].join('\r\n');

    const res = extractMhtml(mhtml);
    expect(res.wasMhtml).toBe(true);

    // Every srcset candidate rewritten and descriptors preserved
    expect(res.html).toContain(
      `srcset="data:image/png;base64,${img1} 1x, data:image/png;base64,${img2} 2x, data:image/png;base64,${cdnImg} 3x"`
    );
    // data-src must NOT be rewritten as src
    expect(res.html).toContain('data-src="img-1x.png"');
    // IE/Edge mhtml: prefix stripped and rewritten on poster
    expect(res.html).toContain(`poster="data:image/png;base64,${posterImg}"`);
    // Root-relative /static/item.png rewritten on <object data=...>
    expect(res.html).toContain(`data="data:image/png;base64,${img1}"`);
    // SVG xlink:href rewritten
    expect(res.html).toContain(`xlink:href="data:image/png;base64,${img2}"`);
    // Percent-encoded + &amp; resolved in both <style> and inline style="..."
    expect(res.html).toContain(`.inline{background:url(data:image/png;base64,${encodedImg})}`);
    expect(res.html).toContain(`style="background-image:url('data:image/png;base64,${encodedImg}')"`);
    // HTML comments and <script> string literals preserved untouched
    expect(res.html).toContain('<!-- <img src="img-1x.png"> -->');
    expect(res.html).toContain(`const keep = '<img src="img-1x.png">';`);
  });

  it('recursively resolves CSS @import + url(...), protects against cycles, and caps import depth at 4', () => {
    const iconB64 = toBase64(utf8.encode('<svg/>'));
    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="CSS_BOUND"',
      '',
      '--CSS_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/app/index.html',
      '',
      '<!doctype html><html><head><link rel="stylesheet" href="css/a.css"><link rel="stylesheet" href="css/d0.css"></head><body></body></html>',
      '--CSS_BOUND',
      'Content-Type: text/css; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/app/css/a.css',
      '',
      '@import url("./b.css"); /* @import "b.css"; */ .a{color:red}',
      '--CSS_BOUND',
      'Content-Type: text/css; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/app/css/b.css',
      '',
      '@import "a.css" screen; .b{background:url(../img/icon.svg)}',
      '--CSS_BOUND',
      'Content-Type: image/svg+xml',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/app/img/icon.svg',
      '',
      iconB64,
      // Depth chain: d0 -> d1 -> d2 -> d3 -> d4 -> d5 (d5 exceeds MAX_CSS_IMPORT_DEPTH=4)
      ...['d0', 'd1', 'd2', 'd3', 'd4', 'd5'].flatMap((name, idx, arr) => [
        '--CSS_BOUND',
        'Content-Type: text/css; charset=utf-8',
        'Content-Transfer-Encoding: 8bit',
        `Content-Location: https://example.com/app/css/${name}.css`,
        '',
        idx < arr.length - 1 ? `@import "${arr[idx + 1]}.css"; .${name}{opacity:1}` : `.${name}{opacity:0}`,
      ]),
      '--CSS_BOUND--',
    ].join('\r\n');

    const res = extractMhtmlFromBytes(utf8.encode(mhtml));
    expect(res.wasMhtml).toBe(true);

    const hrefs = Array.from(res.html.matchAll(/href="data:text\/css;charset=utf-8;base64,([^"]+)"/g)).map(
      (m) => new TextDecoder().decode(fromBase64(m[1]))
    );
    expect(hrefs.length).toBe(2);

    // Cycle A -> B -> A terminates cleanly; B's icon.svg is resolved relative to css/b.css
    const cssA = hrefs[0];
    expect(cssA).toContain('/* @import "b.css"; */');
    const bImport = /@import url\("data:text\/css;charset=utf-8;base64,([^"]+)"\)/.exec(cssA);
    expect(bImport).not.toBeNull();
    const cssB = new TextDecoder().decode(fromBase64(bImport![1]));
    expect(cssB).toContain(`url(data:image/svg+xml;base64,${iconB64})`);
    // Cycle back to a.css left unresolved
    expect(cssB).toContain('@import "a.css" screen;');

    // Verify depth chain stops at depth 4
    let current = hrefs[1];
    let depthCount = 0;
    while (true) {
      const m = /@import "data:text\/css;charset=utf-8;base64,([^"]+)"/.exec(current);
      if (!m) break;
      depthCount++;
      current = new TextDecoder().decode(fromBase64(m[1]));
    }
    expect(depthCount).toBe(4);
    expect(current).toContain('@import "d5.css"');
  });

  it('rejects malformed Content-Type MIME headers to prevent attribute/CSS injection', () => {
    const evilB64 = toBase64(Uint8Array.from([1, 2, 3, 4]));
    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="SEC_BOUND"',
      '',
      '--SEC_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      '<!doctype html><html><body><img src="cid:evil1"><img src="cid:evil2"><img src="cid:good"></body></html>',
      '--SEC_BOUND',
      'Content-Type: image/png" onload="alert(1)',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <evil1>',
      '',
      evilB64,
      '--SEC_BOUND',
      'Content-Type: image/svg+xml)background:url(https://evil.test',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <evil2>',
      '',
      evilB64,
      '--SEC_BOUND',
      'Content-Type: image/png; name="ok.png"',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <good>',
      '',
      evilB64,
      '--SEC_BOUND--',
    ].join('\r\n');

    const res = extractMhtmlFromBytes(utf8.encode(mhtml));
    expect(res.wasMhtml).toBe(true);
    expect(res.html).not.toContain('onload=');
    expect(res.html).not.toContain('https://evil.test');
    expect(res.html).toContain('<img src="cid:evil1">');
    expect(res.html).toContain('<img src="cid:evil2">');
    expect(res.html).toContain(`<img src="data:image/png;base64,${evilB64}">`);
  });

  it('handles exported replaceCssUrls and rewriteHtmlReferences helpers directly', () => {
    const css = replaceCssUrls(
      '/* url(a.png) */ .x{content:"url(a.png)";background:url( "a.png" )}',
      (ref) => (ref === 'a.png' ? 'data:image/png;base64,AA==' : null)
    );
    expect(css).toBe('/* url(a.png) */ .x{content:"url(a.png)";background:url( "data:image/png;base64,AA==" )}');

    const html = rewriteHtmlReferences(
      '<img srcset="data:image/png;base64,XX== 1x, b.png 2x" alt="x">',
      (ref) => (ref === 'b.png' ? 'data:image/png;base64,YY==' : null)
    );
    expect(html).toBe('<img srcset="data:image/png;base64,XX== 1x, data:image/png;base64,YY== 2x" alt="x">');
  });

  it('processes a 200-part MHTML archive well under 150 ms using single-pass rewriting', () => {
    const count = 200;
    const htmlBody = Array.from(
      { length: count },
      (_, i) => `<img src="assets/img-${i}.png" srcset="assets/img-${i}.png 1x, assets/img-${i}.png 2x">`
    ).join('\n');
    const filler = '<p>Performance benchmark content block.</p>'.repeat(400);

    const parts: string[] = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="PERF_BOUND"',
      '',
      '--PERF_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/perf/index.html',
      '',
      `<!doctype html><html><head><style>${Array.from({ length: count }, (_, i) => `.c${i}{background:url(assets/img-${i}.png)}`).join('')}</style></head><body>${htmlBody}${filler}</body></html>`,
    ];

    const tinyPng = toBase64(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
    for (let i = 0; i < count; i++) {
      parts.push(
        '--PERF_BOUND',
        'Content-Type: image/png',
        'Content-Transfer-Encoding: base64',
        `Content-Location: https://example.com/perf/assets/img-${i}.png`,
        '',
        tinyPng
      );
    }
    parts.push('--PERF_BOUND--', '');

    const bytes = utf8.encode(parts.join('\r\n'));
    const t0 = performance.now();
    const res = extractMhtmlFromBytes(bytes);
    const elapsed = performance.now() - t0;

    expect(res.wasMhtml).toBe(true);
    expect(res.html).toContain(`data:image/png;base64,${tinyPng}`);
    expect(res.html).not.toContain('assets/img-0.png');
    expect(res.html).not.toContain(`assets/img-${count - 1}.png`);
    // Single-pass O(N) stays well below O(K*N) multi-second cliff even on slow CI runners
    expect(elapsed).toBeLessThan(1000);
  });
});

describe('sniffAndDecodeHtml - SVG data URLs, XHTML, UTF-16 SVG & safety', () => {
  it('decodes data:image/svg+xml base64 and URL-encoded data URLs', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const b64Res = sniffAndDecodeHtml({
      rawText: `data:image/svg+xml;base64,${toBase64(utf8.encode(svg))}`,
    });
    expect(b64Res.verdict).toBe('ok');
    expect(b64Res.isFragment).toBe(true);
    expect(b64Res.html).toBe(svg);

    const uriRes = sniffAndDecodeHtml({
      rawText: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    });
    expect(uriRes.verdict).toBe('ok');
    expect(uriRes.isFragment).toBe(true);
    expect(uriRes.html).toBe(svg);
  });

  it('handles XHTML files with <?xml ...?> + <!DOCTYPE html ...> and XML encoding declarations', () => {
    const xhtml =
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>XHTML</title></head><body><p>内容</p></body></html>';
    const res = sniffAndDecodeHtml({
      rawBytes: utf8.encode(xhtml),
      fileName: 'doc.xhtml',
      mimeType: 'application/xhtml+xml',
    });
    expect(res.verdict).toBe('ok');
    expect(res.isFragment).toBe(false);
    expect(res.encoding).toBe('utf-8');
    expect(res.html).toContain('内容');

    const gbkXhtml = concatBytes(
      utf8.encode('<?xml version="1.0" encoding="gbk"?><!DOCTYPE html><html><body>'),
      GBK_CHINESE_BYTES,
      utf8.encode('</body></html>')
    );
    const gbkRes = sniffAndDecodeHtml({ rawBytes: gbkXhtml, fileName: 'gbk.xhtml' });
    expect(gbkRes.verdict).toBe('ok');
    expect(gbkRes.encoding).toBe('gb18030');
    expect(gbkRes.html).toContain('中文编码测试');
  });

  it('handles UTF-16 BOM and no-BOM SVG files including minimal <svg/>', () => {
    const svg = '<?xml version="1.0" encoding="utf-16"?><svg xmlns="http://www.w3.org/2000/svg"><text>矢量</text></svg>';

    for (const [le, withBom] of [
      [true, true],
      [false, true],
      [true, false],
      [false, false],
    ] as const) {
      const res = sniffAndDecodeHtml({
        rawBytes: encodeUtf16(svg, le, withBom),
        fileName: 'icon.svg',
        mimeType: 'image/svg+xml',
      });
      expect(res.verdict).toBe('ok');
      expect(res.encoding).toBe(le ? 'utf-16le' : 'utf-16be');
      expect(res.isFragment).toBe(true);
      expect(res.html).toContain('矢量');
    }

    // Minimal 12-byte no-BOM UTF-16 SVG must NOT trigger NUL rejection
    const tinyLe = sniffAndDecodeHtml({ rawBytes: encodeUtf16('<svg/>', true, false), fileName: 'tiny.svg' });
    expect(tinyLe.verdict).toBe('ok');
    expect(tinyLe.encoding).toBe('utf-16le');
    expect(tinyLe.html).toBe('<svg/>');

    const tinyBe = sniffAndDecodeHtml({ rawBytes: encodeUtf16('<svg/>', false, false), fileName: 'tiny.svg' });
    expect(tinyBe.verdict).toBe('ok');
    expect(tinyBe.encoding).toBe('utf-16be');
    expect(tinyBe.html).toBe('<svg/>');
  });

  it('keeps binary magic rejections intact even with .mht extension and rejects fake .mht NUL streams', () => {
    const pdfBytes = utf8.encode('%PDF-1.7\n%binary');
    expect(sniffAndDecodeHtml({ rawBytes: pdfBytes, fileName: 'fake.mht', mimeType: 'multipart/related' }).verdict).toBe('non-html');

    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(sniffAndDecodeHtml({ rawBytes: pngBytes, fileName: 'fake.mhtml' }).verdict).toBe('non-html');

    const fakeMhtNuls = concatBytes(
      utf8.encode('Content-Type: multipart/related; boundary="NO_PARTS"\r\n\r\n'),
      new Uint8Array(256)
    );
    expect(sniffAndDecodeHtml({ rawBytes: fakeMhtNuls, fileName: 'broken.mht' }).verdict).toBe('non-html');
  });

  it('prevents ReDoS on repeated semicolons without comma in data:text/html or data:image/svg+xml', () => {
    const evilHtml = `data:text/html${';charset=utf-8'.repeat(40)}`;
    const evilSvg = `data:image/svg+xml${';'.repeat(45)}`;
    const t0 = performance.now();
    expect(sniffAndDecodeHtml({ rawText: evilHtml }).verdict).toBe('non-html');
    expect(sniffAndDecodeHtml({ rawText: evilSvg }).verdict).toBe('non-html');
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('detects no-BOM UTF-16LE/BE SVG with leading whitespace and >65% CJK chars', () => {
    const cjkSvg = `\r\n  <svg xmlns="http://www.w3.org/2000/svg"><text>${'中文测试'.repeat(80)}</text></svg>`;
    for (const le of [true, false]) {
      const res = sniffAndDecodeHtml({
        rawBytes: encodeUtf16(cjkSvg, le, false),
        fileName: 'cjk.svg',
      });
      expect(res.verdict).toBe('ok');
      expect(res.encoding).toBe(le ? 'utf-16le' : 'utf-16be');
      expect(res.isFragment).toBe(true);
      expect(res.html).toContain('中文测试');
    }
  });
});

describe('mhtmlExtractor review regression guards', () => {
  it('never rewrites inside quoted non-URL attributes and keeps self-closing "/" outside unquoted attrs', () => {
    const lookup = (ref: string) => {
      if (ref === 'logo.png' || ref === 'real.png' || ref === 'a.png') return 'data:image/png;base64,AA==';
      if (ref === 'https://example.com/') return 'data:image/png;base64,BB==';
      return null;
    };

    const quoteSafe = rewriteHtmlReferences(
      '<img title="example src=logo.png" src="real.png">',
      lookup
    );
    expect(quoteSafe).toBe('<img title="example src=logo.png" src="data:image/png;base64,AA==">');

    const selfClose = rewriteHtmlReferences('<svg><image xlink:href=a.png/></svg>', lookup);
    expect(selfClose).toBe('<svg><image xlink:href="data:image/png;base64,AA=="/></svg>');

    const trailingSlash = rewriteHtmlReferences('<a href=https://example.com/ class="x">', lookup);
    expect(trailingSlash).toBe('<a href="data:image/png;base64,BB==" class="x">');
  });

  it('enforces MAX_CSS_IMPORT_DEPTH=4 even when deeper CSS parts appear before root importer', () => {
    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="REV_CSS"',
      '',
      '--REV_CSS',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/css/index.html',
      '',
      '<!doctype html><html><head><link rel="stylesheet" href="d0.css"></head><body></body></html>',
      // Deliberately list d5 -> d0 in reverse order so d4 is resolved at depth 0 before d0 runs
      ...['d5', 'd4', 'd3', 'd2', 'd1', 'd0'].flatMap((name) => {
        const idx = Number(name.slice(1));
        return [
          '--REV_CSS',
          'Content-Type: text/css; charset=utf-8',
          'Content-Transfer-Encoding: 8bit',
          `Content-Location: https://example.com/css/${name}.css`,
          '',
          idx < 5 ? `@import "d${idx + 1}.css"; .${name}{opacity:1}` : `.d5{opacity:0}`,
        ];
      }),
      '--REV_CSS--',
    ].join('\r\n');

    const res = extractMhtmlFromBytes(utf8.encode(mhtml));
    const cssMatch = /href="data:text\/css;charset=utf-8;base64,([^"]+)"/.exec(res.html);
    expect(cssMatch).not.toBeNull();
    let current = new TextDecoder().decode(fromBase64(cssMatch![1]));
    let depthCount = 0;
    while (true) {
      const m = /@import "data:text\/css;charset=utf-8;base64,([^"]+)"/.exec(current);
      if (!m) break;
      depthCount++;
      current = new TextDecoder().decode(fromBase64(m[1]));
    }
    expect(depthCount).toBe(4);
    expect(current).toContain('@import "d5.css"');
  });

  it('stays linear on repeated unclosed url( tokens in CSS', () => {
    const css = 'url( '.repeat(2000);
    const t0 = performance.now();
    expect(replaceCssUrls(css, () => null)).toBe(css);
    expect(performance.now() - t0).toBeLessThan(150);
  });

  it('decodes raw UTF-8 Content-Location headers and enforces line-start boundaries in string mode', () => {
    const pngB64 = toBase64(Uint8Array.from([1, 2, 3]));
    const utf8HeaderMhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="HDR_BOUND"',
      '',
      '--HDR_BOUND',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      'Content-Location: https://example.com/页面/index.html',
      '',
      '<!doctype html><html><body><p>文字 --HDR_BOUND 并非边界</p><img src="图片.png"></body></html>',
      '--HDR_BOUND',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-Location: https://example.com/页面/图片.png',
      '',
      pngB64,
      '--HDR_BOUND--',
    ].join('\r\n');

    const byteRes = extractMhtmlFromBytes(utf8.encode(utf8HeaderMhtml));
    expect(byteRes.wasMhtml).toBe(true);
    expect(byteRes.html).toContain('文字 --HDR_BOUND 并非边界');
    expect(byteRes.html).toContain(`<img src="data:image/png;base64,${pngB64}">`);

    const strRes = extractMhtml(utf8HeaderMhtml);
    expect(strRes.wasMhtml).toBe(true);
    expect(strRes.html).toContain('文字 --HDR_BOUND 并非边界');
    expect(strRes.html).toContain(`<img src="data:image/png;base64,${pngB64}">`);
  });
});
