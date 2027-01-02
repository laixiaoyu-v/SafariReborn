import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function buildDylibPayloads() {
  // 0. Industrial-strength `core-js-bundle` (400+ ES2015–ES2025/ESNext built-ins & proposals!)
  const coreJsBundlePath = path.join(rootDir, 'node_modules/core-js-bundle/minified.js');
  if (!fs.existsSync(coreJsBundlePath)) {
    throw new Error('Missing node_modules/core-js-bundle/minified.js — run `npm install` first.');
  }
  const coreJsMinified = fs
    .readFileSync(coreJsBundlePath, 'utf8')
    .replace(/\/\/# sourceMappingURL=.*$/m, '')
    .trim();

  // 0b. Embedded `@jsquash/avif` WASM decoder (zlib-compressed into `__TEXT,__const`, loaded lazily over IPC!)
  const avifGluePath = path.join(rootDir, 'node_modules/@jsquash/avif/codec/dec/avif_dec.js');
  const avifWasmPath = path.join(rootDir, 'node_modules/@jsquash/avif/codec/dec/avif_dec.wasm');
  if (!fs.existsSync(avifGluePath) || !fs.existsSync(avifWasmPath)) {
    throw new Error('Missing @jsquash/avif decoder files — run `npm install` first.');
  }
  const rawAvifGlue = fs.readFileSync(avifGluePath, 'utf8');
  const patchedAvifGlue =
    "var __slf_im={url:'https://localhost/'};\n" +
    rawAvifGlue
      .replace(/\bimport\.meta\b/g, '__slf_im')
      .replace(/export\s+default\s+Module\s*;?/, 'return Module;')
      .trim();
  const rawAvifWasm = fs.readFileSync(avifWasmPath);
  const compressedAvifWasm = zlib.deflateSync(rawAvifWasm, { level: 9 });

  const cssUniversalCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/css-universal.js'), 'utf8')
    .trim();
  const webApisUniversalCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/web-apis-universal.js'), 'utf8')
    .trim();
  const avifUniversalCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/avif-universal.js'), 'utf8')
    .trim();
  const coreCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/polyfills-core.js'), 'utf8')
    .trim();
  const esmRescueCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/esm-rescue.js'), 'utf8')
    .trim();
  const panelCode = fs
    .readFileSync(path.join(rootDir, 'src/ui/panel-ui.js'), 'utf8')
    .trim();

  // 1. Page World Script (`WKContentWorld.pageWorld` at `AtDocumentStart`, all frames)
  const pageWorldScript = `/*__SLF_PAGE_V21__*/(function () {
  'use strict';
  if (window.__SAFARI_REBORN_DYLIB_PAGE__) return;
  window.__SAFARI_REBORN_DYLIB_PAGE__ = true;

  var isTopFrame = false;
  try { isTopFrame = window.top === window.self; } catch (_) {}

  var SITE_STORE_NAME = '__safari_reborn_cfg_v1__';
  var siteCfg = {
    enabled: true,
    fixJs: true,
    fixCss: true,
    fixViewportAndKeyboard: true,
    forceTranspile: false,
    blockServiceWorker: false,
    hideFab: false
  };

  try {
    var saved = window.localStorage.getItem(SITE_STORE_NAME);
    if (saved) {
      var parsed = JSON.parse(saved);
      siteCfg.enabled = parsed.enabled !== false;
      siteCfg.fixJs = parsed.fixJs !== false;
      siteCfg.fixCss = parsed.fixCss !== false;
      siteCfg.fixViewportAndKeyboard = parsed.fixViewportAndKeyboard !== false;
      siteCfg.forceTranspile = parsed.forceTranspile === true;
      siteCfg.blockServiceWorker = parsed.blockServiceWorker === true;
      siteCfg.hideFab = parsed.hideFab === true;
    }
  } catch (_) {}

  // Load industrial core-js-bundle (400+ ES2015-ES2025/ESNext polyfills) synchronously before any page script!
  var coreJsLoaded = false;
  if (siteCfg.enabled && siteCfg.fixJs !== false) {
    try {
${coreJsMinified}
      coreJsLoaded = true;
    } catch (_) {}
  }

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  // --- Universal CSS Compiler (color-mix, oklch, CSS Nesting, selector protection) ---
${cssUniversalCode}

  // --- Universal AVIF Image Compatibility (CDN -> WebP + WASM Software Decode) ---
${avifUniversalCode}

  // --- Universal Modern Web & DOM APIs (Constructable Stylesheets, ReadableStream asyncIterator, scheduler, locks, screen.orientation) ---
${webApisUniversalCode}

  // --- Core Polyfills & External CSS Media-Range Compiler ---
${coreCode}

  // --- Universal JS Syntax Auto-Rescue, Interactive DOM Polyfills & SafeRegExp ---
${esmRescueCode}

  // --- Shadow DOM Control Panel & Floating Gear ---
${panelCode}

  var factory = window.__SafariLegacyFixFactory__;
  var report = factory
    ? factory.installLegacyFixes(window, siteCfg)
    : { installed: false, applied: [], errors: [] };

  if (coreJsLoaded && report && Array.isArray(report.applied)) {
    report.applied.unshift('core-js(ES2025+)');
  }

  if (siteCfg.enabled && window.__SafariRebornAvif__) {
    window.__SafariRebornAvif__.installPageWorldAvifSupport(window, report);
  }

  if (siteCfg.enabled && window.__SafariRebornWebApis__ && factory) {
    var caps = factory.detectCssCapabilities ? factory.detectCssCapabilities(window) : {};
    var transformFn = function (rawCss) {
      return factory.transformCssForLegacyWebKit(rawCss, caps);
    };
    window.__SafariRebornWebApis__.installUniversalWebApis(window, siteCfg, transformFn, report.applied);
  }

  if (siteCfg.enabled && siteCfg.fixJs !== false && window.__SafariRebornEsmRescue__) {
    window.__SafariRebornEsmRescue__.installSafeRegExpWrapper(window);
    window.__SafariRebornEsmRescue__.installInteractiveDomPolyfills(window, report.applied);

    // Track syntax errors & failed <script type="module"> tags in pageWorld and wake isolatedWorld immediately!
    window.addEventListener(
      'error',
      function (evt) {
        var msg = String((evt && evt.message) || '');
        var target = evt && evt.target;
        var isModTagError =
          target &&
          target.tagName === 'SCRIPT' &&
          String(target.type || '').toLowerCase() === 'module';
        var isSyntax =
          msg.indexOf('SyntaxError') !== -1 ||
          msg.indexOf('Invalid regular expression') !== -1 ||
          msg.indexOf('Unexpected token') !== -1 ||
          msg.indexOf('Module specifier') !== -1;

        if (isSyntax || isModTagError) {
          var srcUrl = (evt && evt.filename) || (target && target.src) || '1';
          if (document.documentElement) {
            document.documentElement.setAttribute('data-slf-syntax-crash', srcUrl);
          }
          try {
            document.dispatchEvent(
              new CustomEvent('__SafariRebornSyntaxCrash__', {
                detail: JSON.stringify({ url: srcUrl, isModTagError: Boolean(isModTagError) })
              })
            );
          } catch (_) {}
        }
      },
      true
    );

    document.addEventListener('__SafariRebornIsolatedClearErrors__', function (evt) {
      try {
        var payload = JSON.parse((evt && evt.detail) || '{}');
        var url = payload.url || '*';
        if (report && Array.isArray(report.errors)) {
          report.errors = report.errors.filter(function (e) {
            if (!e || e.type !== 'Syntax/RegExp') return true;
            if (url === '*') return false;
            return e.source !== url;
          });
          document.dispatchEvent(new CustomEvent('__SafariLegacyFixPing__'));
        }
      } catch (_) {}
    });

    document.addEventListener('__SafariRebornIsolatedReport__', function (evt) {
      try {
        var iso = JSON.parse((evt && evt.detail) || '{}');
        if (Array.isArray(iso.applied)) {
          for (var i = 0; i < iso.applied.length; i++) {
            if (report.applied.indexOf(iso.applied[i]) === -1) {
              report.applied.push(iso.applied[i]);
            }
          }
        }
        if (Array.isArray(iso.errors)) {
          for (var j = 0; j < iso.errors.length; j++) {
            report.errors.push(iso.errors[j]);
          }
        }
      } catch (_) {}
    });

    var tryPageWorldRescue = function () {
      try {
        // eslint-disable-next-line no-new-func
        new Function('return 1')();
        if (document.documentElement) {
          document.documentElement.setAttribute('data-slf-esm-owner', 'page');
        }
        window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, report, siteCfg);
      } catch (_) {}
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tryPageWorldRescue, true);
    } else {
      tryPageWorldRescue();
    }
  }

  if (isTopFrame && window.__SafariRebornPanelFactory__) {
    window.__SafariRebornPanelFactory__.initUserscriptUi(
      window,
      SITE_STORE_NAME,
      siteCfg,
      report
    );
  }
})();`;

  // 2. Isolated WKContentWorld Script (`SafariRebornIsolated` at `AtDocumentStart`, main frame)
  const isolatedWorldScript = `/*__SLF_ISO_V21__*/(function () {
  'use strict';
  if (window.__SAFARI_REBORN_DYLIB_ISOLATED__) return;
  window.__SAFARI_REBORN_DYLIB_ISOLATED__ = true;

  var SITE_STORE_NAME = '__safari_reborn_cfg_v1__';
  var siteCfg = { enabled: true, fixJs: true, forceTranspile: false };
  try {
    var saved = window.localStorage.getItem(SITE_STORE_NAME);
    if (saved) {
      var parsed = JSON.parse(saved);
      if (parsed.enabled === false) return;
      siteCfg.fixJs = parsed.fixJs !== false;
      siteCfg.forceTranspile = parsed.forceTranspile === true;
    }
  } catch (_) {}

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  try {
${coreJsMinified}
  } catch (_) {}

${cssUniversalCode}

${avifUniversalCode}

${webApisUniversalCode}

${coreCode}

${esmRescueCode}

  // Always activate the lazy on-demand WASM AVIF software decoder listener in isolated world (0 KB cost until requested!)
  if (window.__SafariRebornAvif__) {
    window.__SafariRebornAvif__.installIsolatedWorldAvifDecoder(window);
  }

  function maybeBootIsolatedEsmRescue() {
    if (!siteCfg.fixJs) return;
    var root = document.documentElement;
    if (root && root.getAttribute('data-slf-esm-owner') === 'page') {
      return;
    }
    var hadSyntaxCrash = Boolean(root && root.getAttribute('data-slf-syntax-crash'));
    if (root) {
      root.setAttribute('data-slf-esm-owner', 'isolated');
    }

    var isoReport = { installed: true, applied: [], errors: [] };
    if (window.__SafariLegacyFixFactory__) {
      window.__SafariLegacyFixFactory__.installLegacyFixes(window, {
        enabled: true,
        fixJs: true,
        fixCss: false,
        fixViewportAndKeyboard: false
      });
    }
    if (window.__SafariRebornWebApis__ && window.__SafariLegacyFixFactory__) {
      var caps = window.__SafariLegacyFixFactory__.detectCssCapabilities(window);
      window.__SafariRebornWebApis__.installUniversalWebApis(
        window,
        { enabled: true, fixJs: true, fixCss: true },
        function (c) { return window.__SafariLegacyFixFactory__.transformCssForLegacyWebKit(c, caps); },
        isoReport.applied
      );
    }

    if (window.__SafariRebornEsmRescue__) {
      // Forward any console.error / React ErrorBoundary errors in isolatedWorld to pageWorld panel!
      if (window.console && typeof window.console.error === 'function' && !window.console.error.__slfIsoWrapped) {
        var origIsoErr = window.console.error.bind(window.console);
        var wrappedIsoErr = function error() {
          try {
            var parts = [];
            var hasErr = false;
            for (var i = 0; i < arguments.length; i++) {
              var a = arguments[i];
              if (a && a instanceof Error) {
                hasErr = true;
                parts.push((a.name || 'Error') + ': ' + (a.message || '') + (a.stack ? ' @ ' + String(a.stack).split('\\n')[1] : ''));
              } else if (typeof a === 'string') {
                parts.push(a);
              }
            }
            var msg = parts.join(' ').trim();
            if (hasErr || msg.indexOf('hub:') !== -1) {
              isoReport.errors.push({ type: 'IsolatedConsoleError', message: msg.slice(0, 260), source: '', line: 0 });
              document.dispatchEvent(new CustomEvent('__SafariRebornIsolatedReport__', { detail: JSON.stringify(isoReport) }));
              document.dispatchEvent(new CustomEvent('__SafariLegacyFixPing__'));
            }
          } catch (_) {}
          return origIsoErr.apply(window.console, arguments);
        };
        wrappedIsoErr.__slfIsoWrapped = true;
        try { window.console.error = wrappedIsoErr; } catch (_) {}
      }

      // Always install isolatedWorld rescue so late async module SyntaxErrors (after DOMContentLoaded) are caught too!
      var effectiveOpts = {
        forceTranspile: Boolean(siteCfg.forceTranspile || hadSyntaxCrash)
      };
      window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, isoReport, effectiveOpts);
    }

    try {
      document.dispatchEvent(
        new CustomEvent('__SafariRebornIsolatedReport__', {
          detail: JSON.stringify(isoReport)
        })
      );
    } catch (_) {}
  }

  if (document.readyState === 'loading') {
    // Bubble phase (false) so it always runs right after pageWorld's capture-phase (true) probe!
    document.addEventListener('DOMContentLoaded', maybeBootIsolatedEsmRescue, false);
  } else {
    maybeBootIsolatedEsmRescue();
  }
})();`;

  function toCByteArrayFromBuffer(name, buf, nullTerminate = true) {
    const chunks = [];
    for (let i = 0; i < buf.length; i += 24) {
      const slice = buf.subarray(i, Math.min(i + 24, buf.length));
      chunks.push('  ' + Array.from(slice).join(','));
    }
    const tail = nullTerminate ? ',\n  0' : '';
    return `static const unsigned char ${name}[] = {\n${chunks.join(',\n')}${tail}\n};\nstatic const unsigned long ${name}_len = ${buf.length}UL;\n`;
  }

  const outDir = path.join(rootDir, 'dylib/generated');
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, 'payload-page.js'), pageWorldScript, 'utf8');
  fs.writeFileSync(path.join(outDir, 'payload-isolated.js'), isolatedWorldScript, 'utf8');

  const headerContent = `// AUTO-GENERATED BY scripts/build-dylib-payload.mjs — DO NOT EDIT MANUALLY
#ifndef SAFARI_REBORN_PAYLOAD_H
#define SAFARI_REBORN_PAYLOAD_H

${toCByteArrayFromBuffer('kSafariRebornPagePayload', Buffer.from(pageWorldScript, 'utf8'), true)}
${toCByteArrayFromBuffer('kSafariRebornIsolatedPayload', Buffer.from(isolatedWorldScript, 'utf8'), true)}
${toCByteArrayFromBuffer('kSafariRebornAvifGluePayload', Buffer.from(patchedAvifGlue, 'utf8'), true)}
${toCByteArrayFromBuffer('kSafariRebornAvifWasmZlib', compressedAvifWasm, false)}
static const unsigned long kSafariRebornAvifWasmRawLen = ${rawAvifWasm.length}UL;

#endif // SAFARI_REBORN_PAYLOAD_H
`;

  fs.writeFileSync(path.join(outDir, 'SafariRebornPayload.h'), headerContent, 'utf8');
  console.log(
    `[build:dylib] Generated SafariRebornPayload.h (page=${(pageWorldScript.length / 1024).toFixed(
      1
    )} KB, isolated=${(isolatedWorldScript.length / 1024).toFixed(
      1
    )} KB, avifWasmZlib=${(compressedAvifWasm.length / 1024).toFixed(1)} KB from ${(
      rawAvifWasm.length / 1024
    ).toFixed(1)} KB)`
  );
}

buildDylibPayloads();
