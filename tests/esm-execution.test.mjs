import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';

const loader = fs.readFileSync(new URL('../src/shared/esm-rescue.js', import.meta.url), 'utf8');
const bridge = fs.readFileSync(new URL('../dylib/SafariRebornTweak.m', import.meta.url), 'utf8');
const main = 'https://cdn.example/app.js';
const dep = 'https://cdn.example/react.js';
const classic = 'https://cdn.example/legacy.js';
const app = `import i from 'react';
  if (!('ariaNotify' in Element.prototype)) {
    function i(ms) { return Promise.resolve(ms); }
    globalThis.delay = await i(250);
  }
  globalThis.icon = i.createElement('path');`;
const react = `const react = { createElement: tag => tag }; export { react as default };`;

// Execute the actual NSString factory templates, not a hand-written strict mock.
test('native module factories keep block functions separate from imported bindings', async () => {
  const templates = [...bridge.matchAll(/@"(\(window\.__SLF_ESM_FN__=[^"\n]+)"/g)];
  assert.equal(templates.length, 2);
  for (const [, raw] of templates) {
    const ctx = vm.createContext({ Element: class {} });
    ctx.window = ctx;
    const lowered = app.replace("import i from 'react';", 'var i = (await __slf_import("react")).default;');
    const args = [JSON.stringify(main), lowered, main];
    vm.runInContext(JSON.parse(`"${raw}"`).replace(/%@/g, () => args.shift()), ctx);
    const factory = ctx.__SLF_ESM_FN__[main];
    await factory(async () => ({ default: { createElement: tag => tag } }), {}, {});
    assert.equal(ctx.delay, 250);
    assert.equal(ctx.icon, 'path');
  }
});

async function boot(forceTranspile, native) {
  const moduleTag = { type: 'module', tagName: 'SCRIPT', src: main };
  const map = { textContent: JSON.stringify({ imports: { react: dep } }) };
  const tags = { 'script[type="module"]': [moduleTag], 'script[type="importmap"]': [map] };
  const calls = [];
  const listeners = [];
  const ctx = vm.createContext({
    document: {
      readyState: 'complete', addEventListener() {},
      querySelector(s) { return tags[s]?.[0]; },
      querySelectorAll(s) { return tags[s] || []; }
    },
    location: new URL('https://app.example/repo'), URL, Element: class {}, setTimeout() {},
    addEventListener(type, fn) { if (type === 'error') listeners.push(fn); },
    fetch: async url => ({ ok: true, text: async () => url === main ? app : react })
  });
  ctx.window = ctx;
  vm.runInContext(loader, ctx);
  if (native) {
    ctx.webkit = { messageHandlers: { __safariRebornCompiler: {
      async postMessage({ cmd, key, code }) {
        calls.push([cmd, key]);
        if (cmd === 'compileAndRegisterEsm') {
          const body = ctx.__SafariRebornEsmRescue__.transformModernJsModule(code);
          (ctx.__SLF_ESM_FN__ ||= {})[key] = vm.runInContext(
            `(async function(__slf_import,__slf_exports,__slf_meta){'use strict';\n${body}\n})`, ctx);
        }
        return { ok: true, changed: false };
      }
    } } };
  }
  const report = { applied: [], errors: [] };
  ctx.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(ctx, report, { forceTranspile });
  await nextTurn();
  return { ctx, report, calls, moduleTag, error: evt => listeners.forEach(fn => fn(evt)) };
}

for (const force of [false, true]) {
  test(`JS fallback preserves React across old-browser branch (force=${force})`, async () => {
    const { ctx, report } = await boot(force, false);
    assert.deepEqual(report.errors, []);
    assert.equal(ctx.delay, 250);
    assert.equal(ctx.icon, 'path');
  });
}

for (const force of [false, true]) {
  test(`late module errors never replay as classic scripts (force=${force})`, async () => {
    const { calls, error, moduleTag, ctx } = await boot(force, true);
    assert.equal(ctx.icon, 'path');
    const message = "SyntaxError: Unexpected token '{'. import call expects exactly one argument.";
    error({ target: moduleTag });
    error({ message, filename: main });
    error({ message, filename: dep });
    error({ message: 'SyntaxError: Invalid regular expression', filename: classic });
    await nextTurn();
    assert.deepEqual(calls, [
      ['compileAndRegisterEsm', main],
      ['compileAndRegisterEsm', dep],
      ['compileAndEvalClassic', classic]
    ]);
  });
}
