import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const genDir = path.join(__dirname, '../dylib/generated');
const panelPath = path.join(__dirname, '../src/ui/panel-ui.js');

test('Chrome dylib v2.0 payload embeds core-js-bundle, removes Safari UA spoofing UI, and produces Safari 15.7 safe JS', () => {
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

  assert.ok(pageCode.startsWith('/*__SLF_PAGE_V21__*/'));
  assert.ok(isoCode.startsWith('/*__SLF_ISO_V21__*/'));

  // Verify Safari 17.6 UA spoofing toggle is completely removed from panel UI
  assert.doesNotMatch(panelCode, /伪装 iOS 17\.6 Safari/);
  assert.doesNotMatch(panelCode, /slfUa/);
  assert.match(panelCode, /slfForceJs/);
  assert.match(panelCode, /slfBlockSw/);

  // Verify exact UTF-8 byte lengths match C header constants
  const pageBytes = Buffer.byteLength(pageCode, 'utf8');
  const isoBytes = Buffer.byteLength(isoCode, 'utf8');
  assert.ok(pageBytes > 350 * 1024, 'Embeds full core-js-bundle (>350 KB)');
  assert.ok(header.includes(`kSafariRebornPagePayload_len = ${pageBytes}UL;`));
  assert.ok(header.includes(`kSafariRebornIsolatedPayload_len = ${isoBytes}UL;`));

  // Must parse cleanly without any ES2023+ syntax errors
  new Function(pageCode);
  new Function(isoCode);
});

test('Chrome iOS v2.0 dual-world auto-rescue: rescues non-importmap Vite/Next.js site when SyntaxError occurs under strict CSP', async () => {
  const pageCode = fs.readFileSync(path.join(genDir, 'payload-page.js'), 'utf8');
  const isoCode = fs.readFileSync(path.join(genDir, 'payload-isolated.js'), 'utf8');

  const rootAttrs = new Map();
  const docCaptureListeners = [];
  const docBubbleListeners = [];
  const customEventListeners = new Map();
  const pageErrorListeners = [];

  const sharedDoc = {
    readyState: 'loading',
    documentElement: {
      style: { setProperty() {} },
      setAttribute(k, v) { rootAttrs.set(k, String(v)); },
      getAttribute(k) { return rootAttrs.has(k) ? rootAttrs.get(k) : null; },
      appendChild() {}
    },
    body: { appendChild() {} },
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        style: {},
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute() {},
        removeAttribute() {},
        appendChild() {},
        addEventListener() {},
        querySelector() { return null; },
        getElementById() { return { addEventListener() {}, checked: true }; },
        remove() {}
      };
    },
    // NO importmap on this site — simulates a standard Vite / Next.js SPA!
    querySelector(sel) {
      if (sel === 'script[type="importmap"]') return null;
      if (sel === 'script[type="module"]') return { src: 'https://vite.app/assets/index.js' };
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="importmap"]') return [];
      if (sel === 'script[type="module"]') {
        return [{ src: 'https://vite.app/assets/index.js', getAttribute: () => 'https://vite.app/assets/index.js' }];
      }
      return [];
    },
    addEventListener(type, fn, useCapture) {
      if (type === 'DOMContentLoaded') {
        if (useCapture === true) docCaptureListeners.push(fn);
        else docBubbleListeners.push(fn);
      } else {
        if (!customEventListeners.has(type)) customEventListeners.set(type, []);
        customEventListeners.get(type).push(fn);
      }
    },
    dispatchEvent(evt) {
      const list = customEventListeners.get(evt.type) || [];
      for (const fn of list) fn(evt);
    }
  };

  class FakeElement {
    matches() { return false; }
    closest() { return null; }
  }
  class FakeHTMLElement extends FakeElement {}
  class FakeHTMLFormElement extends FakeHTMLElement {}

  const pageCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    HTMLFormElement: FakeHTMLFormElement,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
    Function: Object.assign(
      function BlockedFunction() {
        throw new EvalError('Refused to evaluate string due to CSP');
      },
      { prototype: Function.prototype }
    ),
    location: { hostname: 'vite.app', href: 'https://vite.app/', origin: 'https://vite.app', hash: '', reload() {} },
    navigator: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1'
    },
    localStorage: {
      getItem() { return null; },
      setItem() {}
    },
    addEventListener(type, fn) {
      if (type === 'error') pageErrorListeners.push(fn);
    },
    document: sharedDoc
  });
  pageCtx.window = pageCtx;
  pageCtx.self = pageCtx;
  pageCtx.top = pageCtx;
  vm.runInContext('delete Array.fromAsync; delete Array.prototype.toSorted;', pageCtx);

  let rescuedModuleExecuted = false;
  const isoCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    CustomEvent: pageCtx.CustomEvent,
    fetch: async () => ({
      ok: true,
      text: async () =>
        'const re = /(?<!foo)bar/; class Boot { static { globalThis.__VITE_BOOTED__ = re.test("bar"); } }'
    }),
    location: pageCtx.location,
    navigator: pageCtx.navigator,
    localStorage: pageCtx.localStorage,
    addEventListener() {},
    document: sharedDoc
  });
  isoCtx.window = isoCtx;
  isoCtx.self = isoCtx;
  isoCtx.top = isoCtx;

  vm.runInContext(pageCode, pageCtx);
  vm.runInContext(isoCode, isoCtx);

  // Verify core-js-bundle installed `Array.fromAsync` (ES2024) + Constructable Stylesheets!
  assert.equal(vm.runInContext('typeof Array.fromAsync', pageCtx), 'function');
  assert.equal(vm.runInContext('typeof CSSStyleSheet', pageCtx), 'function');

  // Simulate Safari 15.7 throwing parse-time SyntaxError on Vite's lookbehind regex before DOMContentLoaded!
  for (const fn of pageErrorListeners) {
    fn({
      message: 'SyntaxError: Invalid regular expression: invalid group specifier name',
      filename: 'https://vite.app/assets/index.js',
      lineno: 1
    });
  }
  assert.equal(rootAttrs.get('data-slf-syntax-crash'), 'https://vite.app/assets/index.js');

  // Fire DOMContentLoaded: pageWorld sees strict CSP -> isolatedWorld detects `data-slf-syntax-crash` and rescues Vite bundle!
  sharedDoc.readyState = 'interactive';
  for (const fn of docCaptureListeners) fn();
  for (const fn of docBubbleListeners) fn();

  await new Promise((r) => setTimeout(r, 35));
  rescuedModuleExecuted = Boolean(vm.runInContext('globalThis.__VITE_BOOTED__', isoCtx));
  assert.equal(rescuedModuleExecuted, true, 'Vite bundle with lookbehind & static{} transpiled and booted automatically!');
});

test('api.hoody.com strict CSP regression: preserves <link> when style-src blocks inline <style>, catches late module SyntaxError in isolatedWorld, and clears pageWorld error pill', async () => {
  const pageCode = fs.readFileSync(path.join(genDir, 'payload-page.js'), 'utf8');
  const isoCode = fs.readFileSync(path.join(genDir, 'payload-isolated.js'), 'utf8');

  const rootAttrs = new Map();
  const docCaptureListeners = [];
  const docBubbleListeners = [];
  const customEventListeners = new Map();
  const isoErrorListeners = [];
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
    parentNode: {
      insertBefore() {},
      appendChild() {}
    },
    remove() { linkRemoved = true; }
  };

  const mockSharedClassic = {
    tagName: 'SCRIPT',
    src: 'https://api.hoody.com/auth/shared.js',
    getAttribute(k) { return k === 'src' ? this.src : null; }
  };

  const sharedDoc = {
    readyState: 'loading',
    documentElement: {
      style: { setProperty() {} },
      setAttribute(k, v) { rootAttrs.set(k, String(v)); },
      getAttribute(k) { return rootAttrs.has(k) ? rootAttrs.get(k) : null; },
      appendChild() {}
    },
    body: { appendChild() {} },
    createElement(tag) {
      const t = String(tag).toUpperCase();
      return {
        tagName: t,
        // Simulate `CSP: style-src 'self'` blocking inline `<style>` so `.sheet === null`!
        sheet: t === 'STYLE' ? null : undefined,
        style: {},
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute() {},
        removeAttribute() {},
        appendChild() {},
        addEventListener() {},
        querySelector() { return null; },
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
      if (sel === 'script[src]:not([type="module"])') return [mockSharedClassic];
      if (sel === 'script[type="module"]') {
        return [{ src: 'https://api.hoody.com/auth/hub/assets/index.js', getAttribute: () => 'https://api.hoody.com/auth/hub/assets/index.js' }];
      }
      return [];
    },
    addEventListener(type, fn, useCapture) {
      if (type === 'DOMContentLoaded') {
        if (useCapture === true) docCaptureListeners.push(fn);
        else docBubbleListeners.push(fn);
      } else {
        if (!customEventListeners.has(type)) customEventListeners.set(type, []);
        customEventListeners.get(type).push(fn);
      }
    },
    dispatchEvent(evt) {
      for (const fn of customEventListeners.get(evt.type) || []) fn(evt);
    }
  };

  class FakeElement {
    matches() { return false; }
    closest() { return null; }
  }
  class FakeHTMLElement extends FakeElement {}
  class FakeHTMLFormElement extends FakeHTMLElement {}

  const pageCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    HTMLFormElement: FakeHTMLFormElement,
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    },
    Function: Object.assign(
      function BlockedFunction() { throw new EvalError('CSP'); },
      { prototype: Function.prototype }
    ),
    fetch: async () => ({
      ok: true,
      text: async () => '.card { container-type: inline-size; color: light-dark(#000, #fff); }'
    }),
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

  const isoCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    eval: (c) => vm.runInContext(c, isoCtx),
    CustomEvent: pageCtx.CustomEvent,
    fetch: async (url) => ({
      ok: true,
      text: async () =>
        String(url).endsWith('shared.js')
          ? "'use strict';\n\"use strict\";\nvar storedSession = function () { return { kind: 'ok' }; };"
          : 'class HubBoot { static { if (typeof storedSession !== "function") throw new Error("shared.js missing"); globalThis.__HOODY_HUB_BOOTED__ = storedSession().kind === "ok"; } }'
    }),
    location: pageCtx.location,
    navigator: pageCtx.navigator,
    localStorage: pageCtx.localStorage,
    addEventListener(type, fn) {
      if (type === 'error') isoErrorListeners.push(fn);
    },
    document: sharedDoc
  });
  isoCtx.window = isoCtx;
  isoCtx.self = isoCtx;
  isoCtx.top = isoCtx;

  vm.runInContext(pageCode, pageCtx);
  vm.runInContext(isoCode, isoCtx);

  // Fire DOMContentLoaded BEFORE the async module throws SyntaxError!
  sharedDoc.readyState = 'interactive';
  for (const fn of docCaptureListeners) fn();
  for (const fn of docBubbleListeners) fn();

  // Wait for CSS fetch attempt
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(linkRemoved, false, 'Original <link> MUST NOT be removed when style-src blocks inline <style>');
  assert.equal(mockLink.disabled, false, 'Original <link> MUST remain enabled');

  // Simulate late async module SyntaxError firing ONLY in pageWorld (as in real WebKit)!
  const errEvt = {
    message: 'SyntaxError: Invalid regular expression: invalid group specifier name',
    filename: 'https://api.hoody.com/auth/hub/assets/boot.js',
    lineno: 1
  };
  for (const fn of pageErrorListeners) fn(errEvt);

  await new Promise((r) => setTimeout(r, 35));
  assert.equal(vm.runInContext('globalThis.__HOODY_HUB_BOOTED__', isoCtx), true, 'Late module SyntaxError in pageWorld woke isolatedWorld via CustomEvent');
  assert.equal(
    vm.runInContext('window.__SAFARI_LEGACY_FIX_REPORT__.errors.length', pageCtx),
    0,
    'Cross-world clear event removes stale SyntaxError from pageWorld report'
  );
});

