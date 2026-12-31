import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const genDir = path.join(__dirname, '../dylib/generated');

test('Chrome dylib payload generator produces valid C byte-array header and Safari 15.7 safe JS', () => {
  const headerPath = path.join(genDir, 'SafariRebornPayload.h');
  const pagePath = path.join(genDir, 'payload-page.js');
  const isoPath = path.join(genDir, 'payload-isolated.js');

  assert.ok(fs.existsSync(headerPath), 'SafariRebornPayload.h exists');
  assert.ok(fs.existsSync(pagePath), 'payload-page.js exists');
  assert.ok(fs.existsSync(isoPath), 'payload-isolated.js exists');

  const pageCode = fs.readFileSync(pagePath, 'utf8');
  const isoCode = fs.readFileSync(isoPath, 'utf8');
  const header = fs.readFileSync(headerPath, 'utf8');

  assert.ok(pageCode.startsWith('/*__SLF_PAGE_V1__*/'));
  assert.ok(isoCode.startsWith('/*__SLF_ISO_V1__*/'));

  // Verify exact UTF-8 byte lengths match C header constants
  const pageBytes = Buffer.byteLength(pageCode, 'utf8');
  const isoBytes = Buffer.byteLength(isoCode, 'utf8');
  assert.ok(header.includes(`kSafariRebornPagePayload_len = ${pageBytes}UL;`));
  assert.ok(header.includes(`kSafariRebornIsolatedPayload_len = ${isoBytes}UL;`));

  // Must parse cleanly without any ES2023+ syntax errors
  new Function(pageCode);
  new Function(isoCode);
});

test('Chrome iOS dual-world WKUserScript simulation: pageWorld installs polyfills/CriOS UA bridge & isolatedWorld rescues strict-CSP ESM', async () => {
  const pageCode = fs.readFileSync(path.join(genDir, 'payload-page.js'), 'utf8');
  const isoCode = fs.readFileSync(path.join(genDir, 'payload-isolated.js'), 'utf8');

  // Shared DOM attributes & event bus across pageWorld and SafariRebornIsolated world
  const rootAttrs = new Map();
  const docCaptureListeners = [];
  const docBubbleListeners = [];
  const customEventListeners = new Map();
  let bridgeMessage = null;

  const sharedDoc = {
    readyState: 'loading',
    documentElement: {
      style: { setProperty() {} },
      setAttribute(k, v) { rootAttrs.set(k, String(v)); },
      getAttribute(k) { return rootAttrs.has(k) ? rootAttrs.get(k) : null; },
      appendChild() {}
    },
    body: {
      appendChild() {}
    },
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
    querySelector(sel) {
      if (sel === 'script[type="importmap"]') {
        return { textContent: JSON.stringify({ imports: { react: 'https://cdn.test/react.js' } }) };
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="module"][src]') {
        return [{ src: 'https://cdn.test/entry.js', getAttribute: () => 'https://cdn.test/entry.js' }];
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

  // 1. Page World context (simulates Chrome iOS 15.7 on strict-CSP site where `new Function` throws EvalError!)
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
    Function: function BlockedFunction() {
      throw new EvalError('Refused to evaluate a string as JavaScript because unsafe-eval is not an allowed source');
    },
    location: { hostname: 'github.com', href: 'https://github.com/repo', origin: 'https://github.com', hash: '', reload() {} },
    navigator: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
      appVersion: '5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X)'
    },
    localStorage: {
      getItem() {
        return JSON.stringify({ enabled: true, fixJs: true, fixCss: true, spoofUa: true });
      },
      setItem() {}
    },
    webkit: {
      messageHandlers: {
        __safariRebornBridge: {
          postMessage(msg) {
            bridgeMessage = msg;
          }
        }
      }
    },
    addEventListener() {},
    document: sharedDoc
  });
  pageCtx.window = pageCtx;
  pageCtx.self = pageCtx;
  pageCtx.top = pageCtx;
  vm.runInContext('delete Array.prototype.toSorted; delete Promise.withResolvers;', pageCtx);

  // 2. Isolated WKContentWorld context (WebKit sets `setEvalEnabled(true)` here!)
  let fetchedModules = [];
  const isoCtx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    CustomEvent: pageCtx.CustomEvent,
    fetch: async (url) => {
      fetchedModules.push(url);
      if (url.endsWith('react.js')) {
        return { ok: true, text: async () => 'export const version = "19.0.0";' };
      }
      return {
        ok: true,
        text: async () => 'import * as r from "react"; class App { static { this.v = r.version; } }'
      };
    },
    location: pageCtx.location,
    navigator: pageCtx.navigator,
    localStorage: pageCtx.localStorage,
    addEventListener() {},
    document: sharedDoc
  });
  isoCtx.window = isoCtx;
  isoCtx.self = isoCtx;
  isoCtx.top = isoCtx;

  // Execute both `AtDocumentStart` WKUserScripts
  vm.runInContext(pageCode, pageCtx);
  vm.runInContext(isoCode, isoCtx);

  // Verify pageWorld polyfills, DOM interactive polyfills, CriOS 131 UA spoofing, and native bridge sync!
  assert.equal(vm.runInContext('typeof Array.prototype.toSorted', pageCtx), 'function');
  assert.equal(vm.runInContext('typeof Promise.withResolvers', pageCtx), 'function');
  assert.equal(typeof FakeElement.prototype.checkVisibility, 'function');
  assert.equal(typeof FakeHTMLElement.prototype.showPopover, 'function');
  assert.equal(typeof FakeHTMLFormElement.prototype.requestSubmit, 'function');
  assert.match(vm.runInContext('navigator.userAgent', pageCtx), /CPU iPhone OS 17_6.*CriOS\/131\./);
  assert.deepEqual(JSON.parse(JSON.stringify(bridgeMessage)), {
    type: 'SYNC_UA_PREF',
    host: 'github.com',
    spoofUa: true
  });

  // Fire DOMContentLoaded: capture listeners first (pageWorld), then bubble listeners (isolatedWorld)!
  sharedDoc.readyState = 'interactive';
  for (const fn of docCaptureListeners) fn();
  for (const fn of docBubbleListeners) fn();

  // Wait a tick for async ESM loader promises to finish
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(rootAttrs.get('data-slf-esm-owner'), 'isolated', 'Isolated WKContentWorld took over ESM rescue under strict CSP');
  assert.deepEqual(fetchedModules, ['https://cdn.test/entry.js', 'https://cdn.test/react.js']);
  const pageApplied = Array.from(vm.runInContext('window.__SAFARI_LEGACY_FIX_REPORT__.applied', pageCtx));
  assert.ok(
    pageApplied.includes('ESM&ImportMapRescue(1)'),
    'Isolated world telemetry merged into pageWorld control panel report'
  );
});
