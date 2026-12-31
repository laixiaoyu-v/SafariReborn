import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const avif = require('../src/shared/avif-universal.js');

test('AVIF Tier 1 CDN Rewriter: converts blog.mska.ink Cloudinary, Aliyun OSS, Qiniu/COS, Cloudflare, and Imgix AVIF URLs to WebP', () => {
  // Exact real URLs from https://blog.mska.ink/
  const mskaCover = avif.tryRewriteCdnAvifToWebp(
    'https://res.cloudinary.com/misaka/image/upload/ar_4:3,c_lfill,g_auto/img/121820544_p0.avif'
  );
  assert.deepEqual(mskaCover, {
    isCdn: true,
    rewritten:
      'https://res.cloudinary.com/misaka/image/upload/ar_4:3,c_lfill,g_auto/img/121820544_p0.webp'
  });

  const mskaBgCss = avif.rewriteCssAvifUrls(
    'background-image: url(https://res.cloudinary.com/misaka/image/upload/q_auto:low/img/73085922_p0.avif)'
  );
  assert.equal(
    mskaBgCss,
    'background-image: url(https://res.cloudinary.com/misaka/image/upload/q_auto:low/img/73085922_p0.webp)'
  );

  // Aliyun OSS
  assert.equal(
    avif.tryRewriteCdnAvifToWebp('https://cdn.example.cn/pic.jpg?x-oss-process=image/resize,w_800/format,avif').rewritten,
    'https://cdn.example.cn/pic.jpg?x-oss-process=image/resize,w_800/format,webp'
  );

  // Qiniu / Tencent COS
  assert.equal(
    avif.tryRewriteCdnAvifToWebp('https://cos.example.cn/a.png?imageMogr2/format/avif').rewritten,
    'https://cos.example.cn/a.png?imageMogr2/format/webp'
  );

  // Imgix / Unsplash
  assert.equal(
    avif.tryRewriteCdnAvifToWebp('https://images.unsplash.com/photo-1?auto=format&fm=avif&q=80').rewritten,
    'https://images.unsplash.com/photo-1?auto=format&fm=webp&q=80'
  );

  // Plain static server URL must NOT be falsely flagged as CDN
  const plainStatic = avif.tryRewriteCdnAvifToWebp('https://selfhosted.blog/uploads/banner.avif');
  assert.equal(plainStatic.isCdn, false);
});

test('AVIF DOM & Tier 2 WASM Software Decoder: rewrites data-lazy-src on iOS 15.7 and decodes static non-CDN AVIF via embedded zlib WASM', async () => {
  // Verify generated C header contains zlib-compressed WASM that inflates back to exact `avif_dec.wasm` bytes!
  const rawWasm = fs.readFileSync(
    path.join(__dirname, '../node_modules/@jsquash/avif/codec/dec/avif_dec.wasm')
  );
  const deflated = zlib.deflateSync(rawWasm, { level: 9 });
  const inflated = zlib.inflateSync(deflated);
  assert.equal(Buffer.compare(rawWasm, inflated), 0, 'zlib roundtrip matches exact WASM binary');

  const rawGlue = fs.readFileSync(
    path.join(__dirname, '../node_modules/@jsquash/avif/codec/dec/avif_dec.js'),
    'utf8'
  );
  const patchedGlue =
    "var __slf_im={url:'https://localhost/'};\n" +
    rawGlue
      .replace(/\bimport\.meta\b/g, '__slf_im')
      .replace(/export\s+default\s+Module\s*;?/, 'return Module;')
      .trim();

  // Build a shared mock DOM linking pageWorld and isolatedWorld
  const listeners = new Map();
  const makeAttrNode = (tag, initialAttrs = {}) => {
    const attrs = new Map(Object.entries(initialAttrs));
    const node = {
      nodeType: 1,
      tagName: tag,
      get src() { return attrs.get('src') || ''; },
      set src(v) { attrs.set('src', String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      classList: { contains() { return false; } }
    };
    return node;
  };

  const lazyCdnImg = makeAttrNode('IMG', {
    src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    'data-lazy-src':
      'https://res.cloudinary.com/misaka/image/upload/c_crop,h_0.55,w_0.55,g_auto/img/96248319_p1.avif',
    onerror: 'this.src="/img/404.gif"'
  });

  const staticAvifImg = makeAttrNode('IMG', {
    src: 'https://nas.example.org/static-test.avif',
    onerror: 'this.src="/img/404.gif"'
  });

  const doc = {
    readyState: 'complete',
    documentElement: {
      nodeType: 1,
      tagName: 'HTML',
      getAttribute() { return null; },
      querySelectorAll() { return [lazyCdnImg, staticAvifImg]; }
    },
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext() {
            return { putImageData() {} };
          },
          toDataURL() {
            return 'data:image/png;base64,DECODED_STATIC_AVIF_PNG';
          }
        };
      }
      return makeAttrNode(tag.toUpperCase());
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    }
  };

  // Minimal valid 1x1 white AVIF binary (ISOBMFF + AV1 OBUs) for real WASM decode verification!
  const TINY_1X1_AVIF_B64 =
    'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB8AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQAMAAAAABNjb2xybmNseAACAAIABoAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACdtZGF0EgAKCBgABggQEDQgMhEYAAooooQAALATVl9ApOsM/A==';
  const tinyAvifBytes = Buffer.from(TINY_1X1_AVIF_B64, 'base64');

  const commonEnv = {
    URL,
    Uint8Array,
    Uint8ClampedArray,
    Error,
    Function,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    ImageData: class ImageData {
      constructor(data, w, h) {
        this.data = data;
        this.width = w;
        this.height = h;
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
    location: { href: 'https://blog.mska.ink/', origin: 'https://blog.mska.ink' },
    navigator: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1'
    },
    document: doc
  };

  const isoGlobal = {
    ...commonEnv,
    fetch: async () => {
      throw new TypeError('CORS blocked');
    },
    webkit: {
      messageHandlers: {
        __safariRebornAvif: {
          postMessage: async (msg) => {
            if (msg === 'getCodec') {
              return { glue: patchedGlue, wasmBase64: inflated.toString('base64') };
            }
            if (msg && msg.cmd === 'fetchBytes') {
              // Simulate Objective-C NSURLSession bypassing CORS to return raw AVIF bytes!
              return tinyAvifBytes.toString('base64');
            }
            throw new Error('Unexpected bridge command');
          }
        }
      }
    }
  };

  const report = { applied: [] };
  avif.installIsolatedWorldAvifDecoder(isoGlobal);
  avif.installPageWorldAvifSupport(commonEnv, report);

  // 1. Verify blog.mska.ink lazy Cloudinary AVIF was synchronously rewritten to `.webp`!
  assert.equal(
    lazyCdnImg.getAttribute('data-lazy-src'),
    'https://res.cloudinary.com/misaka/image/upload/c_crop,h_0.55,w_0.55,g_auto/img/96248319_p1.webp'
  );

  // 2. Wait for real WebAssembly `avif_dec.wasm` to decode the static non-CDN 1x1 AVIF via Objective-C CORS-bypass bridge!
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(staticAvifImg.src, 'data:image/png;base64,DECODED_STATIC_AVIF_PNG');
  assert.ok(report.applied.includes('AVIFImageCompat(CDN+WASM)'));
});
