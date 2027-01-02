import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rescue = require('../src/shared/esm-rescue.js');
const rescueSource = fs.readFileSync(path.join(__dirname, '../src/shared/esm-rescue.js'), 'utf8');

test('ESM & Safari 16.4+ syntax transpiler: converts nested class static{} blocks while binding `this` to the class', () => {
  const sample = `
    class Outer {
      static count = 10;
      static {
        this.count += 5;
        this.Inner = class Inner {
          static {
            this.tag = 'nested-ok';
          }
        };
      }
      static {
        this.done = true;
      }
    }
    return { count: Outer.count, innerTag: Outer.Inner.tag, done: Outer.done };
  `;

  const transformed = rescue.transformModernJsModule(sample);
  assert.doesNotMatch(transformed, /\bstatic\s*\{/);

  const res = new Function(transformed)();
  assert.deepEqual(res, { count: 15, innerTag: 'nested-ok', done: true });
});

test('ESM & Safari 16.4+ syntax transpiler: sanitizes lookbehind regex literals and runtime RegExp() strings', () => {
  const sample = `
    const domainRe = /^(?!-).*(?<!-)$/;
    return domainRe.test('github.com') && !domainRe.test('-bad.com');
  `;
  const transformed = rescue.transformModernJsModule(sample);
  assert.doesNotMatch(transformed, /\(\?<[=!]/);
  assert.equal(new Function(transformed)(), true);

  const cleanedStr = rescue.sanitizeLookbehindPattern('(?:^|[^g])news(?!sapphire)|(?<! channel/|google/)google');
  assert.doesNotMatch(cleanedStr, /\(\?<[=!]/);
  assert.ok(new RegExp(cleanedStr).test('google'));

  // Standalone alternation branches (`(?:\b|(?<=a)|(?<=b))`) must NOT collapse to `(?:\b||)` matching empty string everywhere!
  const altStr = rescue.sanitizeLookbehindPattern('(?:\\b|(?<=foo)|(?<=bar))');
  const altRe = new RegExp(altStr, 'uy');
  altRe.lastIndex = 1; // middle of word 'hello' (not a word boundary!)
  assert.equal(altRe.test('hello'), false, 'Sanitized alternation lookbehind must not match empty string at non-boundary');

  // Capturing groups inside stripped lookbehind `(?<=(prefix))\\[hidden\\]` must preserve `match[1]` slot!
  const capStr = rescue.sanitizeLookbehindPattern('(?<=(secret_))\\[hidden\\]');
  const capMatch = 'secret_[hidden]'.match(new RegExp(capStr));
  assert.ok(capMatch);
  assert.equal(capMatch.length, 2, 'Preserves capture group count inside stripped lookbehind');
});

test('ESM transpiler: handles back-to-back imports, named/namespace exports, and dynamic import()', async () => {
  const rawModule = `import*as e from"react";import*as t from"react-dom";export const ids=[1,2];var localVal=42;export{localVal as answer};export async function loadLazy(id){return import("./chunk-"+id+".js")}`;

  const transformed = rescue.transformModernJsModule(rawModule);
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFn('__slf_import', '__slf_exports', '__slf_meta', transformed);

  const exportsObj = {};
  const importedSpecs = [];
  await fn(
    async (spec) => {
      importedSpecs.push(spec);
      return { name: spec };
    },
    exportsObj,
    { url: 'https://github.githubassets.com/assets/core.js' }
  );

  assert.deepEqual(importedSpecs, ['react', 'react-dom']);
  assert.deepEqual(exportsObj.ids, [1, 2]);
  assert.equal(exportsObj.answer, 42);

  const lazyRes = await exportsObj.loadLazy('99');
  assert.deepEqual(lazyRes, { name: './chunk-99.js' });
});

test('GitHub 2FA "More options" & Turbo regression: replays missed DOMContentLoaded/readystatechange/load listeners and upgrades late Custom Elements', async () => {
  // Simulates GitHub 2FA `/sessions/two-factor/webauthn` where `document.readyState` is ALREADY `complete`
  // by the time `sessions.js` and `96683.js` (`@hotwired/turbo` + `<action-menu>`) finish async fetch & transpilation!
  const alternativesBody = { id: 'two-factor-alternatives-body', style: { display: 'none' } };
  let turboStage = 'initial';
  let windowLoadFired = false;
  const mutationCallbacks = [];

  class FakeHTMLElement {
    constructor() {
      this.isConnected = false;
    }
    hasAttribute() { return false; }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const moduleScripts = [
    {
      src: 'https://github.githubassets.com/assets/sessions.js',
      getAttribute: () => 'https://github.githubassets.com/assets/sessions.js'
    }
  ];

  const fakeDoc = {
    readyState: 'complete',
    documentElement: { nodeType: 1, tagName: 'HTML', querySelectorAll: () => [] },
    getElementById(id) {
      return id === 'two-factor-alternatives-body' ? alternativesBody : null;
    },
    createElement(tag) {
      const el = Object.create(FakeHTMLElement.prototype);
      el.nodeType = 1;
      el.tagName = String(tag).toUpperCase();
      el.isConnected = false;
      return el;
    },
    querySelector(sel) {
      if (sel === 'script[type="importmap"]') {
        return { textContent: '{"imports":{"@github/turbo":"https://github.githubassets.com/assets/turbo.js"}}' };
      }
      if (sel === 'script[type="module"]') return moduleScripts[0];
      return null; // Notice `probe` for `action-menu` is NULL at define() time!
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="importmap"]') {
        return [{ textContent: '{"imports":{"@github/turbo":"https://github.githubassets.com/assets/turbo.js"}}' }];
      }
      if (sel === 'script[type="module"]') return moduleScripts;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {}
  };

  const fakeGlobal = {
    __SAFARI_REBORN_DYLIB_ISOLATED__: true,
    URL,
    Reflect,
    Error,
    Function,
    setTimeout,
    clearTimeout,
    Event: class FakeEvent {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init && init.bubbles);
      }
    },
    HTMLElement: FakeHTMLElement,
    Element: FakeHTMLElement,
    HTMLFormElement: class FakeForm extends FakeHTMLElement {},
    MutationObserver: class FakeMO {
      constructor(cb) { mutationCallbacks.push(cb); }
      observe() {}
    },
    customElements: {
      define() {},
      get() { return undefined; },
      whenDefined() { return Promise.resolve(); }
    },
    location: { href: 'https://github.com/sessions/two-factor/webauthn', origin: 'https://github.com' },
    fetch: async (url) => {
      if (url.endsWith('turbo.js')) {
        return {
          ok: true,
          text: async () => `
            export function bootTurbo() {
              document.addEventListener("readystatechange", () => {
                if (document.readyState === "complete") globalThis.__TURBO_READY__ = true;
              });
            }
          `
        };
      }
      if (url.endsWith('dynamic-2fa.js')) {
        return {
          ok: true,
          text: async () => `globalThis.__DYNAMIC_TURBO_SCRIPT_LOADED__ = true;`
        };
      }
      return {
        ok: true,
        text: async () => `
          import { bootTurbo } from "@github/turbo";
          bootTurbo();
          document.addEventListener("DOMContentLoaded", () => {
            const el = document.getElementById("two-factor-alternatives-body");
            if (el) el.style.display = "flex";
          });
          window.addEventListener("load", () => {
            globalThis.__WIN_LOAD_REPLAYED__ = true;
          });
          class ActionMenuElement extends HTMLElement {
            #openState = "ready";
            getMenuState() { return this.#openState; }
            connectedCallback() { this.wasConnected = true; }
          }
          customElements.define("action-menu", ActionMenuElement);
        `
      };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener() {},
    document: fakeDoc
  };
  fakeGlobal.window = fakeGlobal;
  fakeGlobal.globalThis = fakeGlobal;

  const ctx = vm.createContext(fakeGlobal);
  vm.runInContext(rescueSource, ctx);

  const report = { applied: [], errors: [] };
  ctx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(ctx, report, { forceTranspile: true });

  await new Promise((r) => setTimeout(r, 40));

  // 1. `#two-factor-alternatives-body` is no longer `display: none` ("More options" is no longer blank!)
  assert.equal(alternativesBody.style.display, 'flex');
  // 2. `@hotwired/turbo` `readystatechange` and `window.load` late listeners replayed cleanly!
  assert.equal(fakeGlobal.__TURBO_READY__, true);
  assert.equal(fakeGlobal.__WIN_LOAD_REPLAYED__, true);

  // 3. `<action-menu>` defined while `probe === null` still upgrades newly created elements with `#private` fields!
  const menuEl = fakeDoc.createElement('action-menu');
  assert.equal(menuEl.getMenuState(), 'ready');
  assert.equal(Boolean(menuEl.wasConnected), false, 'connectedCallback not called while detached');

  // 4. Dynamic `<script type="module">` added during Turbo navigation executes automatically!
  const dynScript = {
    nodeType: 1,
    tagName: 'SCRIPT',
    src: 'https://github.githubassets.com/assets/dynamic-2fa.js',
    getAttribute: () => 'https://github.githubassets.com/assets/dynamic-2fa.js'
  };
  moduleScripts.push(dynScript);
  for (const cb of mutationCallbacks) {
    cb([{ addedNodes: [dynScript] }]);
  }
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fakeGlobal.__DYNAMIC_TURBO_SCRIPT_LOADED__, true);
});

test('Classic script lookbehind SyntaxError rescue (hoody.com pattern): transpiles classic script globally and clears stale Syntax/RegExp error', async () => {
  const errListeners = [];
  const fakeDoc = {
    readyState: 'complete',
    documentElement: { nodeType: 1, tagName: 'HTML' },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    dispatchEvent() {}
  };

  const fakeCtx = vm.createContext({
    URL,
    Error,
    Function,
    setTimeout,
    clearTimeout,
    eval: (code) => vm.runInContext(code, fakeCtx),
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    },
    location: { href: 'https://hoody.com/', origin: 'https://hoody.com' },
    fetch: async () => ({
      ok: true,
      text: async () => 'var hoodySplitTokens = "a.b/c".split(/(?<=\\()|(?<=\\.)(?=[a-z])|(?=\\/)/i);'
    }),
    addEventListener(type, fn) {
      if (type === 'error') errListeners.push(fn);
    },
    document: fakeDoc
  });
  fakeCtx.window = fakeCtx;
  fakeCtx.globalThis = fakeCtx;
  vm.runInContext(rescueSource, fakeCtx);

  const report = {
    applied: [],
    errors: [
      {
        type: 'Syntax/RegExp',
        message: 'SyntaxError: Invalid regular expression: invalid group specifier name',
        source: 'https://hoody.com/assets/js/home-2.ad01e9181e63.js',
        line: 1
      }
    ]
  };

  fakeCtx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(fakeCtx, report, {});

  // Trigger native `<script>` parse-time SyntaxError event
  for (const fn of errListeners) {
    fn({
      message: 'SyntaxError: Invalid regular expression: invalid group specifier name',
      filename: 'https://hoody.com/assets/js/home-2.ad01e9181e63.js',
      lineno: 1
    });
  }

  await new Promise((r) => setTimeout(r, 30));

  assert.ok(report.applied.includes('ClassicScriptSyntaxRescue'));
  assert.equal(report.errors.length, 0, 'Rescued Syntax/RegExp error is cleared from report.errors');
  assert.deepEqual(Array.from(vm.runInContext('hoodySplitTokens', fakeCtx)), ['a.', 'b', '/', 'c']);
});

test('ES2024/2025 syntax transpiler: downgrades RegExp /v flag, inline (?i:...) modifiers, and JSON import attributes', async () => {
  const modernModule = `
    import pkg from "./manifest.json" with { type: "json" };
    const reV = /[a-z]/v;
    const reMod = /(?i:hello)/;
    export const out = { pkgName: pkg.name, okV: reV.test("x"), okMod: reMod.test("hello") };
  `;
  const transformed = rescue.transformModernJsModule(modernModule);
  assert.doesNotMatch(transformed, /\bwith\s*\{/);
  assert.doesNotMatch(transformed, /\/\[a-z\]\/v/);
  assert.doesNotMatch(transformed, /\(\?i:/);

  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFn('__slf_import', '__slf_exports', '__slf_meta', transformed);
  const exportsObj = {};
  await fn(
    async () => ({ default: { name: 'app-v2' } }),
    exportsObj,
    { url: 'https://example.com/app.js' }
  );
  assert.deepEqual(exportsObj.out, { pkgName: 'app-v2', okV: true, okMod: true });
});

test('Rolldown/Vite ESM namespace spec compliance & native __safariRebornCompiler delegation: omits __esModule, provides import.meta.resolve, and offloads compilation off main thread', async () => {
  const compilerCalls = [];
  const docListeners = new Map();
  const moduleScripts = [
    {
      src: 'https://api.hoody.com/auth/hub/assets/index.js',
      getAttribute: (k) => (k === 'src' ? 'https://api.hoody.com/auth/hub/assets/index.js' : null)
    }
  ];

  const fakeDoc = {
    readyState: 'complete',
    documentElement: { nodeType: 1, tagName: 'HTML' },
    querySelector(sel) {
      if (sel === 'script[type="module"]') return moduleScripts[0];
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="module"]') return moduleScripts;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent() {}
  };

  const ctx = vm.createContext({
    URL,
    Error,
    Object,
    Symbol,
    Promise,
    setTimeout,
    clearTimeout,
    location: { href: 'https://api.hoody.com/auth/home', origin: 'https://api.hoody.com' },
    fetch: async (url) => {
      if (String(url).endsWith('/dep.js')) {
        return { ok: true, text: async () => 'export const answer = 42;' };
      }
      return {
        ok: true,
        text: async () => 'import * as depNs from "./dep.js"; globalThis.__DEP_NS__ = depNs;'
      };
    },
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            compilerCalls.push(req);
            if (req.cmd === 'compileAndRegisterEsm') {
              // Simulate native Rust SWC + Objective-C pageWorld factory registration
              let body;
              if (req.key.endsWith('/dep.js')) {
                body = 'Object.defineProperties(__slf_exports,{answer:{enumerable:true,get:()=>answer}});const answer=42;';
              } else {
                body = `
                  const depNs = await __slf_import("./dep.js");
                  const resolvedChunk = __slf_meta.resolve("./lazy-chunk.js");
                  globalThis.__HOODY_NS_CHECK__ = {
                    hasEsModuleFlag: "__esModule" in depNs,
                    tag: depNs[Symbol.toStringTag],
                    answer: depNs.answer,
                    resolvedChunk
                  };
                `;
              }
              vm.runInContext(
                `(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[${JSON.stringify(req.key)}]=async function(__slf_import,__slf_exports,__slf_meta){${body}};`,
                ctx
              );
              return { ok: true };
            }
            return { ok: false };
          }
        }
      }
    },
    addEventListener() {},
    document: fakeDoc
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.runInContext(rescueSource, ctx);
  const report = { applied: [], errors: [] };
  ctx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(ctx, report, { forceTranspile: true });

  await new Promise((r) => setTimeout(r, 40));

  assert.equal(compilerCalls.length, 2, 'Both index.js and dep.js were compiled via native __safariRebornCompiler bridge');
  assert.equal(compilerCalls[0].cmd, 'compileAndRegisterEsm');
  const check = ctx.__HOODY_NS_CHECK__;
  assert.ok(check, 'Module executed via registered native ESM factory');
  assert.equal(check.hasEsModuleFlag, false, 'Real ES module namespace must NOT define __esModule: true');
  assert.equal(check.tag, 'Module');
  assert.equal(check.answer, 42);
  assert.equal(check.resolvedChunk, 'https://api.hoody.com/auth/hub/assets/lazy-chunk.js');
});

test('Stale GitHub rolldown-runtime 404 recovery: retries with cache reload, shims missing rolldown runtime without fatal ESMRescueError', async () => {
  const fetchCacheModes = [];
  const docListeners = new Map();
  const moduleScripts = [
    {
      src: 'https://github.githubassets.com/assets/core-ecc944df721024a4.js',
      getAttribute: (k) => (k === 'src' ? 'https://github.githubassets.com/assets/core-ecc944df721024a4.js' : null)
    }
  ];

  const fakeDoc = {
    readyState: 'complete',
    documentElement: { nodeType: 1, tagName: 'HTML' },
    querySelector(sel) {
      if (sel === 'script[type="module"]') return moduleScripts[0];
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="module"]') return moduleScripts;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent() {}
  };

  const ctx = vm.createContext({
    URL,
    Error,
    Object,
    Symbol,
    Promise,
    setTimeout,
    clearTimeout,
    location: { href: 'https://github.com/laixiaoyu-v/repo', origin: 'https://github.com' },
    fetch: async (url, opts) => {
      const mode = (opts && opts.cache) || 'default';
      fetchCacheModes.push({ url: String(url), mode });
      if (String(url).includes('rolldown-runtime-eil0g4P7.js')) {
        return { ok: false, status: 404, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        text: async () => 'import { __toESM } from "./rolldown-runtime-eil0g4P7.js"; const wrapped = __toESM({ ok: 1 }); globalThis.__STALE_ROLLDOWN_SHIM_OK__ = Boolean(wrapped && wrapped.ok === 1);'
      };
    },
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            if (req.cmd === 'compileAndRegisterEsm') {
              const compiled = ctx.__SafariRebornEsmRescue__.transformModernJsModule(req.code);
              vm.runInContext(
                `(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[${JSON.stringify(req.key)}]=async function(__slf_import,__slf_exports,__slf_meta){${compiled}\n};`,
                ctx
              );
              return { ok: true };
            }
            return { ok: true };
          }
        }
      }
    },
    addEventListener() {},
    document: fakeDoc
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.runInContext(rescueSource, ctx);
  const report = { applied: [], errors: [] };
  ctx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(ctx, report, { forceTranspile: true });

  await new Promise((r) => setTimeout(r, 40));

  // 1. Must NOT use force-cache and must retry 404 with cache: 'reload'
  assert.ok(fetchCacheModes.some((m) => m.mode !== 'force-cache'), 'Must not force stale cache');
  assert.ok(
    fetchCacheModes.some((m) => m.url.includes('rolldown-runtime-eil0g4P7.js') && m.mode === 'reload'),
    'Retries missing rolldown-runtime with cache: reload'
  );

  // 2. Must recover via shim and NOT emit fatal ESMRescueError in report.errors
  assert.equal(report.errors.length, 0, 'Stale missing rolldown-runtime 404 must not pollute report.errors');
  assert.equal(ctx.__STALE_ROLLDOWN_SHIM_OK__, true, 'Rolldown runtime shim allows consumer module to execute cleanly');
});

test('GitHub logged-in ImportMap URL remapping: resolves relative ./rolldown-runtime-eil0g4P7.js then remaps via importmap key to live rolldown-runtime-DGlOAa5b.js (ZERO 404)', async () => {
  const fetchedUrls = [];
  const moduleScripts = [
    {
      src: 'https://github.githubassets.com/assets/index-DM4EFzy3.js',
      getAttribute: (k) => (k === 'src' ? 'https://github.githubassets.com/assets/index-DM4EFzy3.js' : null)
    }
  ];

  const fakeDoc = {
    readyState: 'complete',
    documentElement: { nodeType: 1, tagName: 'HTML' },
    querySelector(sel) {
      if (sel === 'script[type="module"]') return moduleScripts[0];
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'script[type="module"]') return moduleScripts;
      if (sel === 'script[type="importmap"]') {
        return [
          {
            textContent: JSON.stringify({
              imports: {
                react: 'https://github.githubassets.com/assets/react-8fde0d8abb63d2b8.js',
                'https://github.githubassets.com/assets/rolldown-runtime-eil0g4P7.js':
                  'https://github.githubassets.com/assets/rolldown-runtime-DGlOAa5b.js',
                'https://github.githubassets.com/assets/router-rShUiRWW.js':
                  'https://github.githubassets.com/assets/router-Cj0QkStn.js'
              },
              scopes: {
                'https://github.githubassets.com/assets/': {
                  'https://github.githubassets.com/assets/local-pkg/':
                    'https://github.githubassets.com/assets/remapped-pkg/'
                }
              }
            })
          }
        ];
      }
      return [];
    },
    addEventListener() {},
    dispatchEvent() {}
  };

  const ctx = vm.createContext({
    URL,
    Error,
    Object,
    Symbol,
    Promise,
    setTimeout,
    clearTimeout,
    location: { href: 'https://github.com/laixiaoyu-v/repo', origin: 'https://github.com' },
    fetch: async (url) => {
      const u = String(url);
      fetchedUrls.push(u);
      if (u.includes('rolldown-runtime-eil0g4P7.js')) {
        return { ok: false, status: 404, text: async () => '' };
      }
      if (u.endsWith('rolldown-runtime-DGlOAa5b.js')) {
        return { ok: true, status: 200, text: async () => 'export const r = (m) => m; export const __RUNTIME_LIVE__ = true;' };
      }
      if (u.endsWith('/mod.js')) {
        return { ok: true, status: 200, text: async () => 'export const a = 7;' };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'import { r } from "./rolldown-runtime-eil0g4P7.js"; import { a } from "./local-pkg/mod.js"; globalThis.__GH_REMAP_OK__ = (typeof r === "function") && (a === 7);'
      };
    },
    webkit: {
      messageHandlers: {
        __safariRebornCompiler: {
          postMessage: async (req) => {
            if (req.cmd === 'compileAndRegisterEsm') {
              const compiled = ctx.__SafariRebornEsmRescue__.transformModernJsModule(req.code);
              vm.runInContext(
                `(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[${JSON.stringify(req.key)}]=async function(__slf_import,__slf_exports,__slf_meta){${compiled}\n};`,
                ctx
              );
              return { ok: true };
            }
            return { ok: true };
          }
        }
      }
    },
    addEventListener() {},
    document: fakeDoc
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.runInContext(rescueSource, ctx);
  const report = { applied: [], errors: [] };
  ctx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(ctx, report, { forceTranspile: true });

  await new Promise((r) => setTimeout(r, 40));

  assert.equal(report.errors.length, 0, 'Must not report any 404 error');
  assert.equal(
    fetchedUrls.some((u) => /rolldown-runtime-eil0g4P7\.js$/.test(u)),
    false,
    'Must NOT fetch obsolete rolldown-runtime-eil0g4P7.js; must remap via importmap first'
  );
  assert.ok(
    fetchedUrls.some((u) => /rolldown-runtime-DGlOAa5b\.js$/.test(u)),
    'Must fetch remapped live rolldown-runtime-DGlOAa5b.js'
  );
  assert.equal(ctx.__GH_REMAP_OK__, true, 'Relative imports resolved through importmap keys and scopes');
});





