import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cssUni = require('../src/shared/css-universal.js');
const webApis = require('../src/shared/web-apis-universal.js');

test('Universal CSS compiler: resolves Tailwind v4 oklch variables inside color-mix() to exact rgba()', () => {
  const tailwindV4Css = `
    :root {
      --color-blue-500: oklch(62.3% 0.214 259.815);
      --color-brand: #007aff;
    }
    .btn-alpha {
      background-color: color-mix(in oklab, var(--color-brand) 25%, transparent);
    }
    .badge-oklch {
      background-color: color-mix(in oklab, var(--color-blue-500) 50%, transparent);
      color: oklch(1 0 0);
    }
    .dyn-fallback {
      border-color: color-mix(in srgb, currentColor 30%, transparent);
    }
  `;

  const out = cssUni.downgradeModernColors(tailwindV4Css, false, false, true, false);
  assert.doesNotMatch(out, /color-mix\(/);
  assert.match(out, /rgba\(0,\s*122,\s*255,\s*0\.25\)/);
  assert.match(out, /color:\s*rgb\(255,\s*255,\s*255\)/);
  assert.match(out, /border-color:\s*currentColor/);

  // 3. `light-dark()` + `color-mix()` combined (hoody.com / hoody.com/hub/ CSS pattern)
  const hoodyCss = `
    :root {
      --paper: light-dark(#f6f6f3, #0e0e0d);
      --ink: light-dark(#141413, #f2f2ee);
      --line: light-dark(#1414131f, #f2f2ee24);
    }
    .panel {
      background: color-mix(in oklab, var(--paper) 80%, transparent);
      color: var(--ink);
    }
  `;
  const hoodyLight = cssUni.downgradeModernColors(hoodyCss, false, false, false, false);
  assert.doesNotMatch(hoodyLight, /light-dark\(/);
  assert.doesNotMatch(hoodyLight, /color-mix\(/);
  assert.match(hoodyLight, /--paper:\s*#f6f6f3/);
  assert.match(hoodyLight, /background:\s*rgba\(246,\s*246,\s*243,\s*0\.8\)/);

  const hoodyDark = cssUni.downgradeModernColors(hoodyCss, false, false, false, true);
  assert.match(hoodyDark, /--paper:\s*#0e0e0d/);
  assert.match(hoodyDark, /background:\s*rgba\(14,\s*14,\s*13,\s*0\.8\)/);
});

test('Universal CSS compiler: flattens native CSS Nesting (&, bare child selectors, and nested @media) while skipping flat sheets', () => {
  const nestedCss = `
    .card {
      padding: 12px;
      color: black;
      &:hover {
        color: blue;
      }
      .title {
        font-weight: 700;
      }
      @media (min-width: 768px) {
        padding: 24px;
      }
    }
  `;

  const flat = cssUni.flattenCssNestingIfNeeded(nestedCss, false);
  assert.match(flat, /\.card\{padding: 12px;color: black\}/);
  assert.match(flat, /\.card:hover\{\s*color: blue;?\s*\}/);
  assert.match(flat, /\.card \.title\{\s*font-weight: 700;?\s*\}/);
  assert.match(flat, /@media \(min-width: 768px\)\{\.card\{padding: 24px\}\}/);

  // Already-flat CSS must return the exact same string reference untouched (zero overhead)
  const alreadyFlat = '@media (min-width: 768px){.box{display:flex}}';
  assert.equal(cssUni.flattenCssNestingIfNeeded(alreadyFlat, false), alreadyFlat);
});

test('Universal CSS compiler: prevents unsupported :user-invalid / :state() selectors from invalidating comma lists', () => {
  const rule = '.btn-primary, input:user-invalid, custom-el:state(checked) { width: stretch; }';
  const safe = cssUni.protectModernPseudoSelectors(rule);
  assert.doesNotMatch(safe, /:user-invalid/);
  assert.doesNotMatch(safe, /:state\(/);
  assert.match(safe, /-webkit-fill-available/);

  // `@scope`, `@media (scripting: enabled)`, relative color syntax, and `linear-gradient(in oklch, ...)`
  const modernCss = `
    @scope (.card) to (.slot) { .title { color: rgb(from #2350ff r g b / 0.5); } }
    @media (scripting: enabled) { .js-only { background: linear-gradient(in oklch longer hue, red, blue); } }
  `;
  const downgraded = cssUni.protectModernPseudoSelectors(
    cssUni.downgradeModernColors(modernCss, false, false, false, false)
  );
  assert.doesNotMatch(downgraded, /@scope\b/);
  assert.doesNotMatch(downgraded, /scripting\s*:/);
  assert.doesNotMatch(downgraded, /rgb\(\s*from\b/);
  assert.doesNotMatch(downgraded, /\bin\s+oklch\b/);
  assert.match(downgraded, /rgba\(35,\s*80,\s*255,\s*0\.5\)/);
  assert.match(downgraded, /linear-gradient\(\s*red,\s*blue\)/);
});

test('Universal Web APIs: polyfills Constructable Stylesheets, ReadableStream async iteration, scheduler, locks, and ServiceWorker bypass', async () => {
  const mountedStyles = [];
  const fakeDoc = {
    head: {
      appendChild(el) { mountedStyles.push(el); }
    },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        textContent: '',
        setAttribute() {},
        remove() {
          const i = mountedStyles.indexOf(this);
          if (i !== -1) mountedStyles.splice(i, 1);
        }
      };
    },
    addEventListener() {}
  };

  // Clone ReadableStream without asyncIterator to test polyfill
  class TestReadableStream extends ReadableStream {}
  delete TestReadableStream.prototype[Symbol.asyncIterator];
  delete TestReadableStream.prototype.values;
  delete TestReadableStream.from;

  let unregisteredCount = 0;
  const fakeGlobal = {
    Symbol,
    Set,
    Error,
    TypeError,
    setTimeout,
    clearTimeout,
    ReadableStream: TestReadableStream,
    HTMLElement: class FakeHTMLElement {},
    screen: { width: 390, height: 844 },
    navigator: {
      serviceWorker: {
        getRegistrations: async () => [{ unregister: () => { unregisteredCount++; } }],
        register: async () => ({ ok: true })
      }
    },
    document: fakeDoc
  };

  const applied = [];
  webApis.installUniversalWebApis(
    fakeGlobal,
    { enabled: true, fixJs: true, fixCss: true, blockServiceWorker: true },
    (raw) => raw.replace('overflow:clip', 'overflow:hidden'),
    applied
  );

  // 1. Constructable Stylesheets + CSS transform integration
  const sheet = new fakeGlobal.CSSStyleSheet();
  sheet.replaceSync('.modal{overflow:clip}');
  fakeDoc.adoptedStyleSheets = [sheet];
  assert.equal(mountedStyles.length, 1);
  assert.equal(mountedStyles[0].textContent, '.modal{overflow:hidden}');
  sheet.replaceSync('.modal{display:flex}');
  assert.equal(mountedStyles[0].textContent, '.modal{display:flex}');

  // 2. ReadableStream `for await...of` (critical for streaming AI chat apps!)
  const stream = fakeGlobal.ReadableStream.from(['Hello', ' ', 'iOS 15']);
  let chunks = '';
  for await (const part of stream) {
    chunks += part;
  }
  assert.equal(chunks, 'Hello iOS 15');

  // 3. scheduler.postTask & navigator.locks
  const taskVal = await fakeGlobal.scheduler.postTask(() => 'scheduled-ok');
  assert.equal(taskVal, 'scheduled-ok');
  const lockVal = await fakeGlobal.navigator.locks.request('sync-db', async (lock) => lock.name);
  assert.equal(lockVal, 'sync-db');

  // 4. screen.orientation & attachInternals
  assert.equal(fakeGlobal.screen.orientation.type, 'portrait-primary');
  const el = new fakeGlobal.HTMLElement();
  assert.equal(el.attachInternals().checkValidity(), true);

  // 5. ServiceWorker bypass
  await assert.rejects(() => fakeGlobal.navigator.serviceWorker.register('/sw.js'));
  assert.equal(unregisteredCount, 1);

  // 6. iOS 15 Passkey false-positive protection (`isUserVerifyingPlatformAuthenticatorAvailable` -> false on iOS 15)
  const ios15AuthGlobal = {
    PublicKeyCredential: {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
      isConditionalMediationAvailable: async () => true
    },
    navigator: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1'
    }
  };
  const authApplied = [];
  webApis.installUniversalWebApis(ios15AuthGlobal, { enabled: true, fixJs: true, fixCss: false }, null, authApplied);
  assert.equal(await ios15AuthGlobal.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(), false);
  assert.equal(await ios15AuthGlobal.PublicKeyCredential.isConditionalMediationAvailable(), false);
  assert.ok(authApplied.includes('PasskeyFallback(iOS15)'));

  // 7. Safari 16-18 Web Platform APIs: URLSearchParams.size, Response.json, Blob.bytes, AbortSignal.throwIfAborted, startViewTransition
  class FakeURLSearchParams {
    constructor(init) { this._items = init === 'a=1&b=2' ? [['a','1'],['b','2']] : []; }
    forEach(cb) { this._items.forEach(([k, v]) => cb(v, k)); }
  }
  class FakeHeaders {
    constructor() { this._m = new Map(); }
    has(k) { return this._m.has(k.toLowerCase()); }
    set(k, v) { this._m.set(k.toLowerCase(), v); }
  }
  class FakeResponse {
    constructor(body, init) { this.body = body; this.init = init; }
  }
  class FakeBlob {
    constructor(buf) { this._buf = buf; }
    async arrayBuffer() { return this._buf; }
  }
  class FakeAbortSignal {
    constructor(aborted, reason) { this.aborted = aborted; this.reason = reason; }
  }
  const webPlatformGlobal = {
    Error,
    Uint8Array,
    URLSearchParams: FakeURLSearchParams,
    Headers: FakeHeaders,
    Response: FakeResponse,
    Blob: FakeBlob,
    AbortSignal: FakeAbortSignal,
    document: { addEventListener() {} }
  };
  const wpApplied = [];
  webApis.installUniversalWebApis(webPlatformGlobal, { enabled: true, fixJs: true, fixCss: false }, null, wpApplied);
  assert.equal(new FakeURLSearchParams('a=1&b=2').size, 2);
  const jsonRes = FakeResponse.json({ hello: 'world' });
  assert.equal(jsonRes.body, '{"hello":"world"}');
  const blobBytes = await new FakeBlob(new Uint8Array([1, 2, 3]).buffer).bytes();
  assert.deepEqual(Array.from(blobBytes), [1, 2, 3]);
  assert.throws(() => new FakeAbortSignal(true, new Error('cancelled')).throwIfAborted(), /cancelled/);
  let vtRan = false;
  const vt = webPlatformGlobal.document.startViewTransition(() => { vtRan = true; });
  await vt.finished;
  assert.equal(vtRan, true);
});

test('Hoody Hub infinite-freeze regression: PolyfillCSSStyleSheet shadows WebIDL StyleSheet getters/setters/methods without Illegal invocation and routes strict-CSP adoptedStyleSheets through _WKUserStyleSheet', async () => {
  // Simulate WebKit/Blink native `CSSStyleSheet` whose prototype accessors throw `TypeError: Illegal invocation`
  // whenever invoked on a plain JS instance lacking the internal C++ `JSCSSStyleSheet` slot!
  const nativeBrand = new WeakSet();
  function WebIdlCSSStyleSheet() {
    throw new TypeError('Illegal constructor');
  }
  const throwIfNotBranded = function () {
    if (!nativeBrand.has(this)) {
      throw new TypeError('Illegal invocation');
    }
  };
  for (const prop of ['disabled', 'media', 'title', 'type', 'href', 'ownerNode', 'parentStyleSheet', 'ownerRule', 'cssRules', 'rules']) {
    Object.defineProperty(WebIdlCSSStyleSheet.prototype, prop, {
      configurable: true,
      get: throwIfNotBranded,
      set: throwIfNotBranded
    });
  }
  for (const method of ['insertRule', 'deleteRule', 'addRule', 'removeRule']) {
    WebIdlCSSStyleSheet.prototype[method] = throwIfNotBranded;
  }

  const compilerBridgeReqs = [];
  const cspMountedStyles = [];
  const fakeCspDoc = {
    head: {
      appendChild(el) { cspMountedStyles.push(el); }
    },
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        // Simulate `CSP: style-src 'self'` rejecting inline `<style>` (`sheet === null`)
        sheet: null,
        textContent: '',
        setAttribute() {},
        remove() {
          const idx = cspMountedStyles.indexOf(this);
          if (idx !== -1) cspMountedStyles.splice(idx, 1);
        }
      };
    },
    addEventListener() {}
  };

  const g = {
    Object,
    Array,
    Promise,
    TypeError,
    CSSStyleSheet: WebIdlCSSStyleSheet,
    location: { origin: 'https://api.hoody.com', href: 'https://api.hoody.com/auth/home' },
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            compilerBridgeReqs.push(req);
            return { ok: true, changed: true, injectedViaUserStyleSheet: true };
          }
        }
      }
    },
    document: fakeCspDoc
  };

  webApis.installUniversalWebApis(g, { enabled: true, fixJs: true, fixCss: true }, (s) => s, []);

  // 1. Must NOT throw `TypeError: Illegal invocation` on construction or property/method access!
  const sheet = new g.CSSStyleSheet({ media: 'screen', disabled: false });
  assert.equal(sheet instanceof WebIdlCSSStyleSheet, true, 'Preserves instanceof CSSStyleSheet');
  assert.equal(sheet.disabled, false);
  assert.equal(sheet.type, 'text/css');
  assert.equal(sheet.href, null);
  assert.equal(sheet.ownerNode, null);
  assert.equal(sheet.cssRules.length, 0);

  const idx = sheet.insertRule('[data-react-aria-pressable]{touch-action:pan-x pan-y pinch-zoom}', 0);
  assert.equal(idx, 0);
  assert.equal(sheet.cssRules.length, 1);

  // 2. Under `CSP: style-src 'self'`, `document.adoptedStyleSheets = [sheet]` routes through `_WKUserStyleSheet` bridge!
  fakeCspDoc.adoptedStyleSheets = [sheet];
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(cspMountedStyles.length, 0, 'Removes CSP-blocked inline <style> element');
  assert.ok(
    compilerBridgeReqs.some((r) => r.cmd === 'compileCss' && r.cspBlocked === true && r.code.includes('data-react-aria-pressable')),
    'Forwards adoptedStyleSheets CSS to native _WKUserStyleSheet under style-src self'
  );
});

