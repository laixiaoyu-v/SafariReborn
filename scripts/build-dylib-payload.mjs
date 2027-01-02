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

  // 1. Unified Page World Script (`WKContentWorld.pageWorld` at `AtDocumentStart`, all frames)
  // Uses `__safariRebornPageEval` Objective-C `evaluateJavaScript:inContentWorld:pageWorld` bridge whenever
  // a strict-CSP site blocks `AsyncFunction` / `eval`, so 100% of rescued modules & scripts run natively in `pageWorld`!
  const pageWorldScript = `/*__SLF_PAGE_V25__*/(function () {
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

  var coreJsLoaded = false;
  if (siteCfg.enabled && siteCfg.fixJs !== false) {
    try {
${coreJsMinified}
      coreJsLoaded = true;
    } catch (_) {}
  }

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  // --- Universal CSS Compiler ---
${cssUniversalCode}

  // --- Universal AVIF Image Compatibility ---
${avifUniversalCode}

  // --- Universal Modern Web & DOM APIs ---
${webApisUniversalCode}

  // --- Core Polyfills & External CSS Media-Range Compiler ---
${coreCode}

  // --- Universal JS Syntax & ESM Auto-Rescue (Direct pageWorld execution via Native C++ PageEval bridge!) ---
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
    window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, report, siteCfg);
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

  // 2. Ultra-Lightweight Isolated World Worker (15 KB! Dedicated solely to lazy WASM AVIF software decoding!)
  const isolatedWorldScript = `/*__SLF_ISO_V25__*/(function () {
  'use strict';
  if (window.__SAFARI_REBORN_DYLIB_ISOLATED__) return;
  window.__SAFARI_REBORN_DYLIB_ISOLATED__ = true;

${avifUniversalCode}

  if (window.__SafariRebornAvif__) {
    window.__SafariRebornAvif__.installIsolatedWorldAvifDecoder(window);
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
    )} KB, avifWasmZlib=${(compressedAvifWasm.length / 1024).toFixed(1)} KB)`
  );
}

buildDylibPayloads();
