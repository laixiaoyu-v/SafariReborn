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
  assert.match(code, /\/\/ @inject-into\s+page/);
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
