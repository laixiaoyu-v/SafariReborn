import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const coreSource = fs.readFileSync(
  path.join(__dirname, '../src/shared/polyfills-core.js'),
  'utf8'
);

/**
 * Create a clean VM context simulating iOS 15.7 Safari (WebKit 613):
 * - Has Object.hasOwn, Array.prototype.at, structuredClone (added in 15.4)
 * - LACKS toSorted/toReversed/toSpliced/with, Object.groupBy, Map.groupBy,
 *   Promise.withResolvers, Promise.try, URL.canParse, URL.parse,
 *   AbortSignal.timeout, AbortSignal.any, Set methods, Iterator helpers,
 *   RegExp.escape, requestIdleCallback
 */
function createIos15_7Context(extraGlobals = {}) {
  const ctx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    DOMException,
    setTimeout,
    clearTimeout,
    crypto: {
      getRandomValues(arr) {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 37 + 13) & 0xff;
        return arr;
      },
      randomUUID: () => 'native-15-7-uuid'
    },
    structuredClone: (v) => JSON.parse(JSON.stringify(v)),
    navigator: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
      appVersion:
        '5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1'
    },
    __SAFARI_LEGACY_FIX_AUTO_RUN__: false,
    ...extraGlobals
  });

  // Strip post-iOS-15.7 APIs inside the VM realm
  vm.runInContext(
    `
    delete Object.groupBy;
    delete Map.groupBy;
    delete Array.prototype.toSorted;
    delete Array.prototype.toReversed;
    delete Array.prototype.toSpliced;
    delete Array.prototype.with;
    const TypedProto = Object.getPrototypeOf(Uint8Array.prototype);
    delete TypedProto.toSorted;
    delete TypedProto.toReversed;
    delete TypedProto.with;
    delete Promise.withResolvers;
    delete Promise.try;
    delete Set.prototype.union;
    delete Set.prototype.intersection;
    delete Set.prototype.difference;
    delete Set.prototype.symmetricDifference;
    delete Set.prototype.isSubsetOf;
    delete Set.prototype.isSupersetOf;
    delete Set.prototype.isDisjointFrom;
    delete RegExp.escape;
    const IterProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
    for (const k of ['toArray','map','filter','take','drop','flatMap','forEach','some','every','find','reduce']) {
      delete IterProto[k];
    }
    delete globalThis.Iterator;
    `,
    ctx
  );

  // Clone URL and AbortSignal constructors without modern static methods
  ctx.URL = class LegacyURL extends URL {};
  delete ctx.URL.canParse;
  delete ctx.URL.parse;

  ctx.AbortSignal = class LegacyAbortSignal {};
  ctx.AbortController = AbortController;

  vm.runInContext(coreSource, ctx);
  return ctx;
}

test('iOS 15.7 simulation: preserves native 15.4+ methods and polyfills all 16+/17+/18+ missing APIs', async () => {
  const ctx = createIos15_7Context();

  const sentinelHasOwn = vm.runInContext('Object.hasOwn', ctx);
  const report = vm.runInContext(
    '__SafariLegacyFixFactory__.installLegacyFixes(globalThis, {})',
    ctx
  );

  assert.equal(report.installed, true);
  // Must NOT overwrite Object.hasOwn which is already native in iOS 15.7
  assert.equal(vm.runInContext('Object.hasOwn', ctx), sentinelHasOwn);
  assert.ok(!report.applied.includes('Object.hasOwn'));

  // ES2023 Immutable Array methods (does not mutate original)
  const arrResult = vm.runInContext(
    `(() => {
      const orig = [3, 1, 2];
      const sorted = orig.toSorted((a, b) => a - b);
      const reversed = orig.toReversed();
      const spliced = orig.toSpliced(1, 1, 9, 8);
      const replaced = orig.with(-1, 99);
      const typed = new Uint8Array([30, 10, 20]).toSorted();
      return { orig, sorted, reversed, spliced, replaced, typed: Array.from(typed) };
    })()`,
    ctx
  );
  assert.deepEqual(Array.from(arrResult.orig), [3, 1, 2]);
  assert.deepEqual(Array.from(arrResult.sorted), [1, 2, 3]);
  assert.deepEqual(Array.from(arrResult.reversed), [2, 1, 3]);
  assert.deepEqual(Array.from(arrResult.spliced), [3, 9, 8, 2]);
  assert.deepEqual(Array.from(arrResult.replaced), [3, 1, 99]);
  assert.deepEqual(Array.from(arrResult.typed), [10, 20, 30]);

  // Object.groupBy & Map.groupBy
  const grouped = JSON.parse(
    vm.runInContext(
      `JSON.stringify((() => {
        const data = [{ t: 'a', v: 1 }, { t: 'b', v: 2 }, { t: 'a', v: 3 }];
        const obj = Object.groupBy(data, x => x.t);
        const map = Map.groupBy(data, x => x.t);
        return { aLen: obj.a.length, bVal: obj.b[0].v, mapALen: map.get('a').length };
      })())`,
      ctx
    )
  );
  assert.deepEqual(grouped, { aLen: 2, bVal: 2, mapALen: 2 });

  // Promise.withResolvers & Promise.try
  const promVal = await vm.runInContext(
    `(() => {
      const { promise, resolve } = Promise.withResolvers();
      resolve(40);
      return promise.then(v => Promise.try(x => v + x, 2));
    })()`,
    ctx
  );
  assert.equal(promVal, 42);

  // URL.canParse & URL.parse
  const urlCheck = JSON.parse(
    vm.runInContext(
      `JSON.stringify({
        ok: URL.canParse('https://apple.com/safari'),
        relOk: URL.canParse('/path', 'https://apple.com'),
        bad: URL.canParse(':::not-a-url'),
        parsedHost: URL.parse('/docs', 'https://webkit.org')?.hostname,
        parsedNull: URL.parse(':::bad')
      })`,
      ctx
    )
  );
  assert.deepEqual(urlCheck, {
    ok: true,
    relOk: true,
    bad: false,
    parsedHost: 'webkit.org',
    parsedNull: null
  });

  // Set ES2025 operations
  const setOps = JSON.parse(
    vm.runInContext(
      `JSON.stringify((() => {
        const a = new Set([1, 2, 3]);
        const b = new Set([3, 4]);
        return {
          union: Array.from(a.union(b)),
          inter: Array.from(a.intersection(b)),
          diff: Array.from(a.difference(b)),
          sym: Array.from(a.symmetricDifference(b)),
          sub: new Set([1, 2]).isSubsetOf(a),
          disjoint: a.isDisjointFrom(new Set([8, 9]))
        };
      })())`,
      ctx
    )
  );
  assert.deepEqual(setOps, {
    union: [1, 2, 3, 4],
    inter: [3],
    diff: [1, 2],
    sym: [1, 2, 4],
    sub: true,
    disjoint: true
  });

  // Iterator helpers
  const iterRes = vm.runInContext(
    `[10, 20, 30, 40, 50].values().drop(1).map(x => x / 10).filter(x => x >= 2).take(2).toArray()`,
    ctx
  );
  assert.deepEqual(Array.from(iterRes), [2, 3]);

  // RegExp.escape
  const escaped = vm.runInContext(`RegExp.escape('a+b.c?d[0]')`, ctx);
  assert.equal(escaped, 'a\\+b\\.c\\?d\\[0\\]');

  // requestIdleCallback must grant >8ms budget inside callback even when `{ timeout: 4000 }` is passed!
  const idleBudget = await vm.runInContext(
    `new Promise(resolve => requestIdleCallback(d => resolve(d.timeRemaining()), { timeout: 4000 }))`,
    ctx
  );
  assert.ok(idleBudget > 8, `Expected timeRemaining() > 8ms, got ${idleBudget}`);
});

test('iOS 15.0-15.3 fallback: polyfills Object.hasOwn, at(), findLast(), structuredClone, crypto.randomUUID', () => {
  const ctx = createIos15_7Context({
    structuredClone: undefined,
    crypto: {
      getRandomValues(arr) {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 19 + 7) & 0xff;
        return arr;
      }
    }
  });
  vm.runInContext(
    `
    delete Object.hasOwn;
    delete Array.prototype.at;
    delete String.prototype.at;
    delete Array.prototype.findLast;
    delete Array.prototype.findLastIndex;
    `,
    ctx
  );

  const report = vm.runInContext(
    '__SafariLegacyFixFactory__.installLegacyFixes(globalThis, {})',
    ctx
  );

  assert.ok(report.applied.includes('Object.hasOwn'));
  assert.ok(report.applied.includes('structuredClone'));
  assert.ok(report.applied.includes('crypto.randomUUID'));

  const res = vm.runInContext(
    `(() => {
      const cloned = structuredClone({ a: [1, 2], d: new Date(1700000000000) });
      return {
        hasA: Object.hasOwn(cloned, 'a'),
        lastItem: [5, 12, 8, 130, 44].findLast(x => x > 45),
        atEnd: [10, 20, 30].at(-1),
        uuid: crypto.randomUUID(),
        dateTime: cloned.d.getTime()
      };
    })()`,
    ctx
  );
  assert.equal(res.hasA, true);
  assert.equal(res.lastItem, 130);
  assert.equal(res.atEnd, 30);
  assert.match(res.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(res.dateTime, 1700000000000);
});

test('CSS transformer: downgrades @container on iOS 15.7 while skipping @layer and dvh when already supported', () => {
  const ctx = createIos15_7Context();
  const transform = vm.runInContext('__SafariLegacyFixFactory__.transformCssForLegacyWebKit', ctx);

  const sampleCss = `
    @layer utilities {
      .hero { height: 100dvh; width: 50cqw; }
    }
    @container sidebar (min-width: 420px) {
      .card { display: grid; }
    }
  `;

  // iOS 15.7 capability profile: dvh & @layer are native, @container is missing
  const ios15_7Css = transform(sampleCss, {
    supportsContainerQueries: false,
    supportsCascadeLayers: true,
    supportsDvh: true
  });
  assert.match(ios15_7Css, /@layer utilities/);
  assert.match(ios15_7Css, /100dvh/);
  assert.match(ios15_7Css, /width:\s*50vw/);
  assert.match(ios15_7Css, /@media \(min-width: 420px\)\s*\{/);

  // iOS 15.1 capability profile: all three need downgrading
  const ios15_1Css = transform(sampleCss, {
    supportsContainerQueries: false,
    supportsMediaRange: false,
    supportsOverflowClip: false,
    supportsPopover: false,
    supportsCascadeLayers: false,
    supportsDvh: false
  });
  assert.doesNotMatch(ios15_1Css, /@layer/);
  assert.match(ios15_1Css, /calc\(var\(--slf-dvh, 1vh\) \* 100\)/);
  assert.match(ios15_1Css, /@media \(min-width: 420px\)\s*\{/);
});

test('GitHub Primer CSS regression on iOS 15.7: compiles @media range syntax, calc() media queries, @container ranges, overflow:clip, and :popover-open', () => {
  const ctx = createIos15_7Context();
  const transform = vm.runInContext('__SafariLegacyFixFactory__.transformCssForLegacyWebKit', ctx);

  const realGitHubSnippet = `
    @media (width<=calc(48rem - .02px)){.mobile-only{display:flex;overflow:clip}}
    @media screen and (width>=768px) and (width<=1011.98px){.tablet-grid{display:grid}}
    @media only screen and (resolution>=192dpi){.retina{background-size:50%}}
    @media (-webkit-device-pixel-ratio<=1.5),(max-resolution:1.5dppx){.lowdpi{zoom:1}}
    @container banner (width<=500px){.banner-compact{flex-direction:column}}
    @container (width<20rem){.tiny-card{padding:4px}}
    .prc-TooltipV2-Tooltip-tLeuB[popover]:popover-open{display:block}
  `;

  const out = transform(realGitHubSnippet, {
    supportsContainerQueries: false,
    supportsMediaRange: false,
    supportsOverflowClip: false,
    supportsPopover: false,
    supportsCascadeLayers: true,
    supportsDvh: true
  });

  // No raw `<` or `>` range operators left in any @media or @container!
  assert.doesNotMatch(out, /@media[^{]*[<>]/);
  assert.doesNotMatch(out, /@container\b/);
  assert.match(out, /@media \(max-width: 767\.98px\)\{/);
  assert.match(out, /overflow:hidden/);
  assert.match(out, /@media screen and \(min-width: 768px\) and \(max-width: 1011\.98px\)\{/);
  assert.match(out, /\(-webkit-min-device-pixel-ratio: 2\)/);
  assert.match(out, /\(-webkit-max-device-pixel-ratio: 1\.5\)/);
  assert.match(out, /@media \(max-width: 500px\)\s*\{/);
  assert.match(out, /@media \(max-width: 319\.98px\)\s*\{/);
  assert.match(out, /\[popover\]\.\\:popover-open\{display:block\}/);
});

test('core-js-free ES2024+ built-ins & CSP _WKUserStyleSheet CSS bridge: polyfills Array.fromAsync, String well-formed, Intl.Segmenter fallback, and injects ordered CSS under style-src self without removing <link>', async () => {
  const compilerMessages = [];
  let link1Removed = false;
  let link2Removed = false;

  const link1 = {
    tagName: 'LINK',
    disabled: false,
    href: 'https://api.hoody.com/auth/hub-fonts.css',
    sheet: {},
    getAttribute(k) { return k === 'rel' ? 'stylesheet' : k === 'href' ? this.href : null; },
    addEventListener() {},
    remove() { link1Removed = true; },
    parentNode: { appendChild() {}, insertBefore() {} }
  };
  const link2 = {
    tagName: 'LINK',
    disabled: false,
    href: 'https://api.hoody.com/auth/hub/assets/boot-D08Uvt4w.css',
    sheet: {},
    getAttribute(k) { return k === 'rel' ? 'stylesheet' : k === 'href' ? this.href : null; },
    addEventListener() {},
    remove() { link2Removed = true; },
    parentNode: { appendChild() {}, insertBefore() {} }
  };

  const fakeDoc = {
    readyState: 'complete',
    head: {
      appendChild() {},
      insertBefore() {}
    },
    documentElement: { style: { setProperty() {} }, appendChild() {} },
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        // Simulate CSP `style-src 'self'` rejecting inline `<style>`
        sheet: null,
        style: {},
        setAttribute() {},
        remove() {}
      };
    },
    getElementById() { return null; },
    querySelectorAll(sel) {
      if (sel.includes('link')) return [link1, link2];
      return [];
    },
    addEventListener() {},
    dispatchEvent() {}
  };

  const ctx = createIos15_7Context({
    location: { href: 'https://api.hoody.com/auth/home', origin: 'https://api.hoody.com' },
    document: fakeDoc,
    fetch: async (url) => ({
      ok: true,
      text: async () => `/* ${url} */ @container window (width>=360px) { .shell { color: color-mix(in srgb, #fff 80%, #000); } }`
    }),
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            compilerMessages.push(req);
            if (req.cmd === 'compileCss') {
              return { ok: true, injectedViaUserStyleSheet: true, changed: true };
            }
            return { ok: true };
          }
        }
      }
    }
  });

  vm.runInContext(
    `
    delete Array.fromAsync;
    delete String.prototype.isWellFormed;
    delete String.prototype.toWellFormed;
    delete Intl.Segmenter;
    `,
    ctx
  );

  vm.runInContext('__SafariLegacyFixFactory__.installLegacyFixes(globalThis, {})', ctx);
  await new Promise((r) => setTimeout(r, 40));

  // 1. Verify ES2024+ built-ins without core-js
  const asyncArr = await vm.runInContext(
    `Array.fromAsync((async function*(){ yield 2; yield 4; })(), x => x * 10)`,
    ctx
  );
  assert.deepEqual(Array.from(asyncArr), [20, 40]);

  const wf = vm.runInContext(
    `({ ok: "abc".isWellFormed(), bad: "\\uD800".isWellFormed(), fixed: "\\uD800".toWellFormed() })`,
    ctx
  );
  assert.equal(wf.ok, true);
  assert.equal(wf.bad, false);
  assert.equal(wf.fixed, '\uFFFD');

  const segs = vm.runInContext(
    `Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment("hi!"), s => s.segment)`,
    ctx
  );
  assert.deepEqual(Array.from(segs), ['h', 'i', '!']);

  // 2. Verify ordered `_WKUserStyleSheet` bridge calls under `CSP: style-src 'self'`
  const cssReqs = compilerMessages.filter((m) => m.cmd === 'compileCss');
  assert.equal(cssReqs.length, 2, 'Both external stylesheets compiled via native bridge under style-src self');
  assert.equal(cssReqs[0].url, 'https://api.hoody.com/auth/hub-fonts.css');
  assert.equal(cssReqs[1].url, 'https://api.hoody.com/auth/hub/assets/boot-D08Uvt4w.css');
  assert.equal(cssReqs[0].cspBlocked, true);
  assert.equal(link1.disabled, true, 'Original <link> disabled after _WKUserStyleSheet Author-level injection');
  assert.equal(link2.disabled, true, 'Second <link> disabled in DOM order');
  assert.equal(link1Removed, false, '<link> element must stay in DOM so Vite __vitePreload querySelector deduplication does not loop');
  assert.equal(link2Removed, false);
});


