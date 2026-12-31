import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const resDir = path.join(__dirname, '../ios/SafariLegacyFixExtension/Resources');

test('Built Safari extension bundle contains valid manifest, locales, icons, and scripts', () => {
  const manifestPath = path.join(resDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json exists');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 2, 'Uses Manifest V2 for iOS 15.0-15.8 compatibility');
  assert.equal(manifest.content_scripts[0].run_at, 'document_start');

  const requiredFiles = [
    'background.js',
    'content-start.js',
    'polyfills-main.js',
    'popup.html',
    'popup.css',
    'popup.js',
    '_locales/zh_CN/messages.json',
    '_locales/en/messages.json',
    'images/icon-48.png',
    'images/icon-128.png',
    'images/icon-512.png'
  ];

  for (const rel of requiredFiles) {
    const full = path.join(resDir, rel);
    assert.ok(fs.existsSync(full), `Expected built resource ${rel} to exist`);
    assert.ok(fs.statSync(full).size > 0, `Expected ${rel} to be non-empty`);
  }

  // Verify PNG header magic bytes on generated icon
  const pngHeader = fs.readFileSync(path.join(resDir, 'images/icon-128.png')).subarray(0, 8);
  assert.deepEqual(
    Array.from(pngHeader),
    [137, 80, 78, 71, 13, 10, 26, 10],
    'Generated PNG has valid signature'
  );
});

test('content-start.js synchronously injects polyfills into Main World at document_start and cleans up DOM marker', () => {
  const contentStartCode = fs.readFileSync(path.join(resDir, 'content-start.js'), 'utf8');

  const attrs = new Map();
  const docListeners = new Map();
  let sentRuntimeReport = null;

  // Minimal DOM + Main World simulator where appending an inline <script> executes its textContent synchronously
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
    location: { hostname: 'modern-app.example.com', reload() {} },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) Version/15.6 Safari/604.1',
      appVersion: '5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X)'
    },
    localStorage: {
      getItem() {
        return null;
      },
      setItem() {}
    },
    browser: {
      storage: {
        local: {
          get(defaults, cb) {
            cb(defaults);
          }
        }
      },
      runtime: {
        getURL(p) {
          return 'safari-web-extension://test/' + p;
        },
        sendMessage(msg) {
          if (msg && msg.type === 'SLF_REPORT') {
            sentRuntimeReport = msg.report;
          }
        },
        onMessage: {
          addListener() {}
        }
      }
    }
  });

  ctx.window = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  // Strip Array.prototype.toSorted & Promise.withResolvers to verify synchronous injection restores them
  vm.runInContext(
    `
    delete Array.prototype.toSorted;
    delete Promise.withResolvers;
    `,
    ctx
  );

  const rootElement = {
    style: { setProperty() {} },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(node) {
      if (node && node.tagName === 'SCRIPT' && node.textContent) {
        // Simulate browser synchronous inline script execution in Main World
        vm.runInContext(node.textContent, ctx);
      }
    }
  };

  ctx.document = {
    readyState: 'loading',
    documentElement: rootElement,
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        textContent: '',
        remove() {}
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      const list = docListeners.get(evt.type) || [];
      for (const fn of list) fn(evt);
    }
  };

  // Run content-start.js!
  vm.runInContext(contentStartCode, ctx);

  // Immediately after content-start.js finishes synchronously:
  assert.equal(
    attrs.has('data-slf-ok'),
    false,
    'Temporary DOM marker data-slf-ok must be cleaned up immediately'
  );
  assert.equal(
    vm.runInContext('typeof Array.prototype.toSorted', ctx),
    'function',
    'Array.prototype.toSorted must be available synchronously before any page script runs'
  );
  assert.equal(
    vm.runInContext('typeof Promise.withResolvers', ctx),
    'function',
    'Promise.withResolvers must be available synchronously'
  );
  assert.ok(sentRuntimeReport, 'Diagnostics report sent to background script');
  assert.equal(sentRuntimeReport.installed, true);
  assert.equal(sentRuntimeReport.injectionMode, 'inline-sync');
});
