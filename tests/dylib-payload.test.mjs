import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const genDir = path.join(__dirname, '../dylib/generated');
const panelPath = path.join(__dirname, '../src/ui/panel-ui.js');
const pkgPath = path.join(__dirname, '../package.json');

test('Chrome dylib v3.0+ payload strips bloated core-js-bundle (<180 KB), auto-syncs exact package.json version into panel UI, and keeps isolatedWorld <30 KB', () => {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const headerPath = path.join(genDir, 'SafariRebornPayload.h');
  const pagePath = path.join(genDir, 'payload-page.js');
  const isoPath = path.join(genDir, 'payload-isolated.js');

  assert.ok(fs.existsSync(headerPath), 'SafariRebornPayload.h exists');
  assert.ok(fs.existsSync(pagePath), 'payload-page.js exists');
  assert.ok(fs.existsSync(isoPath), 'payload-isolated.js exists');

  const pageCode = fs.readFileSync(pagePath, 'utf8');
  const isoCode = fs.readFileSync(isoPath, 'utf8');
  const header = fs.readFileSync(headerPath, 'utf8');
  const panelCode = fs.readFileSync(panelPath, 'utf8');

  assert.ok(pageCode.startsWith(`/*__SLF_PAGE_V${pkg.version}__*/`));
  assert.ok(isoCode.startsWith(`/*__SLF_ISO_V${pkg.version}__*/`));
  assert.doesNotMatch(pageCode, /core-js-pure|__core-js_shared__/);
  assert.ok(
    pageCode.includes(`var __slfNewVer = ${JSON.stringify(pkg.version)};`) &&
      pageCode.includes(`/*__SLF_PAGE_V${pkg.version}__*/`),
    `payload-page.js must embed exact package.json version (${pkg.version}) for settings panel UI`
  );
  assert.ok(
    header.includes(`#define SAFARI_REBORN_VERSION_CSTR ${JSON.stringify(pkg.version)}`),
    'SafariRebornPayload.h embeds exact C version macro'
  );

  // Verify Safari 17.6 UA spoofing toggle remains absent and UI dynamically renders exactVer
  assert.doesNotMatch(panelCode, /伪装 iOS 17\.6 Safari/);
  assert.match(panelCode, /原生内核增强 v'\s*\+\s*exactVer/);
  assert.match(panelCode, /SWC/);
  assert.match(panelCode, /slfForceJs/);
  assert.match(panelCode, /slfBlockSw/);

  const pageBytes = Buffer.byteLength(pageCode, 'utf8');
  const isoBytes = Buffer.byteLength(isoCode, 'utf8');
  assert.ok(pageBytes < 180 * 1024, `pageWorld is slimmed without core-js-bundle (${pageBytes} bytes < 180 KB)`);
  assert.ok(isoBytes < 30 * 1024, `isolatedWorld is lightweight AVIF-only worker (${isoBytes} bytes < 30 KB)`);
  assert.ok(header.includes(`kSafariRebornPagePayload_len = ${pageBytes}UL;`));
  assert.ok(header.includes(`kSafariRebornIsolatedPayload_len = ${isoBytes}UL;`));

  new Function(pageCode);
  new Function(isoCode);
});

test('Chrome dylib v3.0 Native __safariRebornCompiler bridge: compiles strict-CSP Hub ESM & _WKUserStyleSheet CSS off-main-thread without polluting native Promise/JSON', async () => {
  const pageCode = fs.readFileSync(path.join(genDir, 'payload-page.js'), 'utf8');

  const docListeners = new Map();
  const pageErrorListeners = [];
  let linkRemoved = false;

  const mockLink = {
    tagName: 'LINK',
    disabled: false,
    href: 'https://api.hoody.com/auth/hub/assets/boot-D08Uvt4w.css',
    getAttribute(k) {
      if (k === 'rel') return 'stylesheet';
      if (k === 'href') return this.href;
      return null;
    },
    parentNode: { insertBefore() {}, appendChild() {} },
    remove() { linkRemoved = true; }
  };

  const sharedDoc = {
    readyState: 'loading',
    documentElement: {
      style: { setProperty() {} },
      setAttribute() {},
      getAttribute() { return null; },
      appendChild() {}
    },
    body: { appendChild() {} },
    createElement(tag) {
      const t = String(tag).toUpperCase();
      return {
        tagName: t,
        // Simulate `CSP: style-src 'self'` blocking inline `<style>` (`.sheet === null`)
        sheet: t === 'STYLE' ? null : undefined,
        style: {},
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute() {},
        removeAttribute() {},
        appendChild() {},
        addEventListener() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        getElementById() { return { addEventListener() {}, checked: true }; },
        remove() {}
      };
    },
    querySelector(sel) {
      if (sel === 'script[type="importmap"]') return null;
      if (sel === 'script[type="module"]') return { src: 'https://api.hoody.com/auth/hub/assets/index.js' };
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('link')) return [mockLink];
      if (sel === 'script[type="module"]') {
        return [{ src: 'https://api.hoody.com/auth/hub/assets/index.js', getAttribute: () => 'https://api.hoody.com/auth/hub/assets/index.js' }];
      }
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of docListeners.get(evt.type) || []) fn(evt);
    }
  };

  class FakeElement {
    matches() { return false; }
    closest() { return null; }
  }
  class FakeHTMLElement extends FakeElement {}
  class FakeHTMLFormElement extends FakeHTMLElement {}

  const compilerRequests = [];

  const pageCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    HTMLFormElement: FakeHTMLFormElement,
    storedSession: () => ({ kind: 'token', uid: 'u1' }),
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    },
    fetch: async (url) => {
      if (String(url).endsWith('.css')) {
        return { ok: true, text: async () => '@container window (width>=360px) { .card { color: color-mix(in srgb, #fff 80%, #000); } }' };
      }
      return {
        ok: true,
        text: async () =>
          'const re = /(?<!foo)bar/; class HubApp { static { globalThis.__HUB_DIRECT_MAIN_WORLD__ = re.test("bar") && globalThis.storedSession().uid === "u1"; } }'
      };
    },
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            compilerRequests.push(req);
            if (req.cmd === 'resetPageStyles') {
              return { ok: true };
            }
            if (req.cmd === 'compileCss') {
              return { ok: true, changed: true, injectedViaUserStyleSheet: true };
            }
            if (req.cmd === 'compileAndRegisterEsm') {
              const lowered = 'const re=/bar/;class HubApp{} (()=>{globalThis.__HUB_DIRECT_MAIN_WORLD__=re.test("bar")&&globalThis.storedSession().uid==="u1";})();';
              const wrapped = `(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[${JSON.stringify(req.key)}]=async function(__slf_import,__slf_exports,__slf_meta){\n${lowered}\n};true;`;
              vm.runInContext(wrapped, pageCtx);
              return { ok: true };
            }
            return { ok: false };
          }
        }
      }
    },
    location: { hostname: 'api.hoody.com', href: 'https://api.hoody.com/auth/home', origin: 'https://api.hoody.com', hash: '', reload() {} },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) CriOS/124.0 Mobile/15E148 Safari/604.1'
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    addEventListener(type, fn) {
      if (type === 'error') pageErrorListeners.push(fn);
    },
    document: sharedDoc
  });
  pageCtx.window = pageCtx;
  pageCtx.self = pageCtx;
  pageCtx.top = pageCtx;
  pageCtx.globalThis = pageCtx;

  const origPromise = vm.runInContext('Promise', pageCtx);
  const origJsonStringify = vm.runInContext('JSON.stringify', pageCtx);
  const origSymbol = vm.runInContext('Symbol', pageCtx);

  // Block `AsyncFunction` inside `pageCtx` to simulate strict `'unsafe-eval'` CSP!
  vm.runInContext(
    `
    const AsyncFnProto = Object.getPrototypeOf(async function(){});
    Object.defineProperty(AsyncFnProto, 'constructor', {
      configurable: true,
      value: function BlockedAsyncFunction() {
        throw new EvalError("Refused to evaluate string as JavaScript because 'unsafe-eval' is blocked by CSP");
      }
    });
    `,
    pageCtx
  );

  vm.runInContext(pageCode, pageCtx);

  // Verify native Promise, JSON.stringify, and Symbol were NEVER wrapped or hijacked!
  assert.equal(vm.runInContext('Promise', pageCtx), origPromise);
  assert.equal(vm.runInContext('JSON.stringify', pageCtx), origJsonStringify);
  assert.equal(vm.runInContext('Symbol', pageCtx), origSymbol);

  sharedDoc.readyState = 'interactive';
  for (const fn of docListeners.get('DOMContentLoaded') || []) fn();

  await new Promise((r) => setTimeout(r, 25));

  assert.ok(compilerRequests.some((r) => r.cmd === 'resetPageStyles'), 'Resets stale per-tab _WKUserStyleSheet entries at page start');
  assert.ok(compilerRequests.some((r) => r.cmd === 'compileCss' && r.cspBlocked === true), 'Compiles external CSS via native _WKUserStyleSheet under style-src self');
  assert.equal(mockLink.disabled, true, 'Original <link> disabled after Author-level _WKUserStyleSheet injection');
  assert.equal(linkRemoved, false, '<link> kept in DOM for Vite __vitePreload deduplication');

  // Simulate module SyntaxError in pageWorld
  for (const fn of pageErrorListeners) {
    fn({
      message: 'SyntaxError: Invalid regular expression: invalid group specifier name',
      filename: 'https://api.hoody.com/auth/hub/assets/boot.js',
      lineno: 1
    });
  }

  await new Promise((r) => setTimeout(r, 35));

  assert.ok(compilerRequests.some((r) => r.cmd === 'compileAndRegisterEsm'), 'Delegated ESM AST compilation to native Rust SWC bridge');
  assert.equal(vm.runInContext('globalThis.__HUB_DIRECT_MAIN_WORLD__', pageCtx), true);
  assert.equal(vm.runInContext('window.__SAFARI_LEGACY_FIX_REPORT__.errors.length', pageCtx), 0);
});

test('Version takeover guard: newer dylib payload takes over when an older version script ran first', () => {
  const pageCode = fs.readFileSync(path.join(genDir, 'payload-page.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  function runUnderVersion(prevVersion) {
    let reachedInstall = false;
    const fakeDoc = {
      readyState: 'loading',
      documentElement: { style: { setProperty() {} }, appendChild() {} },
      head: { appendChild() {} },
      body: { appendChild() {} },
      getElementById() { return null; },
      createElement() {
        return {
          tagName: 'DIV',
          style: {},
          setAttribute() {},
          appendChild() {},
          addEventListener() {},
          querySelector() { return null; },
          querySelectorAll() { return []; }
        };
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      dispatchEvent() {}
    };
    const ctx = vm.createContext({
      URL, Error, Object, Symbol, Promise, RegExp, Array, Math, Date, Number, String, Boolean,
      setTimeout, clearTimeout,
      location: { hostname: 'github.com', href: 'https://github.com/', origin: 'https://github.com', hash: '', reload() {} },
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) CriOS/124.0 Mobile/15E148 Safari/604.1' },
      localStorage: { getItem() { return null; }, setItem() {} },
      addEventListener() {},
      document: fakeDoc
    });
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    ctx.globalThis = ctx;
    ctx.__SAFARI_REBORN_DYLIB_PAGE__ = true;
    ctx.__SAFARI_REBORN_VERSION__ = prevVersion;
    // Spy on installLegacyFixes to confirm whether the payload proceeded
    const origDefine = vm.runInContext(pageCode, ctx);
    return {
      version: ctx.__SAFARI_REBORN_VERSION__,
      installed: Boolean(ctx.__SAFARI_LEGACY_FIX_INSTALLED__)
    };
  }

  // Older version (e.g. 3.0.1) must be superseded by current pkg.version!
  const upgraded = runUnderVersion('3.0.1');
  assert.equal(upgraded.version, pkg.version, 'Newer payload must take over and update __SAFARI_REBORN_VERSION__');
  assert.equal(upgraded.installed, true, 'Newer payload must run installLegacyFixes after takeover');

  // Same version must early-return and not reinstall
  const same = runUnderVersion(pkg.version);
  assert.equal(same.version, pkg.version);
  assert.equal(same.installed, false, 'Same version payload must early-return');
});

