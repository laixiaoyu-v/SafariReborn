import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const userJsPath = path.join(__dirname, '../userscript/SafariReborn.user.js');
const metaJsPath = path.join(__dirname, '../userscript/SafariReborn.meta.js');

test('Built SafariReborn.user.js has valid Userscripts/Stay metadata and executes cleanly in simulated iOS 15.7 page world', () => {
  assert.ok(fs.existsSync(userJsPath), 'SafariReborn.user.js exists');
  assert.ok(fs.existsSync(metaJsPath), 'SafariReborn.meta.js exists');

  const code = fs.readFileSync(userJsPath, 'utf8');
  assert.match(code, /\/\/ @run-at\s+document-start/);
  assert.match(code, /\/\/ @inject-into\s+auto/);
  assert.match(code, /\/\/ @weight\s+999/);

  const ctx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
    location: { hostname: 'ai-chat.example.com', hash: '', reload() {} },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) Version/15.6 Safari/604.1',
      appVersion: '5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X)'
    },
    localStorage: {
      getItem() { return null; },
      setItem() {}
    },
    addEventListener() {},
    document: {
      readyState: 'loading',
      documentElement: {
        style: { setProperty() {} },
        appendChild() {}
      },
      createElement(tag) {
        return {
          tagName: String(tag).toUpperCase(),
          style: {},
          appendChild() {},
          addEventListener() {},
          remove() {}
        };
      },
      addEventListener() {},
      dispatchEvent() {}
    }
  });

  ctx.window = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  vm.runInContext(
    `
    delete Array.prototype.toSorted;
    delete Promise.withResolvers;
    delete Object.groupBy;
    `,
    ctx
  );

  vm.runInContext(code, ctx);

  assert.equal(vm.runInContext('window.__SAFARI_LEGACY_FIX_INSTALLED__', ctx), true);
  assert.equal(vm.runInContext('typeof Array.prototype.toSorted', ctx), 'function');
  assert.equal(vm.runInContext('typeof Promise.withResolvers', ctx), 'function');
  assert.equal(vm.runInContext('typeof Object.groupBy', ctx), 'function');
  assert.equal(
    vm.runInContext('typeof window.__SafariReborn__.openPanel', ctx),
    'function',
    'Exposes in-page control panel API'
  );
});

test('Userscripts strict-CSP regression: @inject-into auto falls back to content world and opens panel via #slf-panel or bottom-right double-tap', () => {
  const code = fs.readFileSync(userJsPath, 'utf8');
  // Must use `@inject-into auto` so quoid/userscripts triggers its CSP fallback on GitHub/strict-CSP sites!
  assert.match(code, /\/\/ @inject-into\s+auto/);

  let cspHandler = null;
  let touchHandler = null;
  const appended = [];

  const makeEl = (tag) => {
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      innerHTML: '',
      textContent: '',
      style: { setProperty() {} },
      children,
      classList: {
        add(c) { el.className += ' ' + c; },
        remove(c) { el.className = el.className.replace(c, '').trim(); }
      },
      appendChild(child) {
        children.push(child);
        appended.push(child);
        return child;
      },
      attachShadow() {
        const sr = makeEl('SHADOW');
        el.shadowRoot = sr;
        return sr;
      },
      querySelector(sel) {
        if (sel === '.backdrop') {
          return children.find((c) => c.className && c.className.includes('backdrop')) || null;
        }
        return null;
      },
      getElementById() {
        return { addEventListener() {}, checked: true };
      },
      addEventListener() {},
      remove() {}
    };
    return el;
  };

  const doc = {
    readyState: 'complete',
    documentElement: makeEl('HTML'),
    body: makeEl('BODY'),
    createElement: makeEl,
    addEventListener(type, fn) {
      if (type === 'securitypolicyviolation') cspHandler = fn;
    },
    dispatchEvent() {}
  };

  const ctx = vm.createContext({
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    innerWidth: 390,
    innerHeight: 844,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    },
    location: { hostname: 'github.com', hash: '#slf-panel', reload() {} },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) Version/15.6 Safari/604.1',
      appVersion: '5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X)'
    },
    localStorage: {
      getItem() { return null; },
      setItem() {}
    },
    addEventListener(type, fn) {
      if (type === 'touchstart') touchHandler = fn;
    },
    document: doc
  });
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  // Simulate quoid/userscripts strict-CSP flow: initial page inline script blocked -> fires securitypolicyviolation -> runs in content world if @inject-into is auto
  const injectMatch = code.match(/\/\/\s*@inject-into\s+(\S+)/);
  const injectInto = injectMatch ? injectMatch[1] : 'auto';
  doc.addEventListener('securitypolicyviolation', () => {
    if (injectInto === 'auto') {
      vm.runInContext(code, ctx);
    }
  });
  if (cspHandler) cspHandler({ effectiveDirective: 'script-src' });

  const uiHost = appended.find((el) => el.id === '__safari_reborn_ui__');
  assert.ok(uiHost, 'Control panel Shadow DOM host mounted even on strict-CSP site');
  const backdrop = uiHost.shadowRoot.querySelector('.backdrop');
  assert.ok(backdrop && backdrop.className.includes('open'), 'Panel opens immediately when #slf-panel hash is present');
  assert.equal(typeof touchHandler, 'function', 'Touch gesture handler registered');
});

