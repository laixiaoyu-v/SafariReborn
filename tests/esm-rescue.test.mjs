import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rescue = require('../src/shared/esm-rescue.js');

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
