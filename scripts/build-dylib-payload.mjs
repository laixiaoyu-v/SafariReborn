import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function buildDylibPayloads() {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const exactVersion = String(pkg.version || '3.0.1');
  // Embedded `@jsquash/avif` WASM decoder (zlib-compressed into `__TEXT,__const`, loaded lazily over IPC!)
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

  const stripCommentBlocks = (s) =>
    s
      .replace(/\/\*\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/[^\n]*$/gm, '')
      .replace(/^[ \t]+/gm, '')
      .replace(/\n{2,}/g, '\n')
      .trim();

  const cssUniversalCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/shared/css-universal.js'), 'utf8')
  );
  const webApisUniversalCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/shared/web-apis-universal.js'), 'utf8')
  );
  const avifUniversalCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/shared/avif-universal.js'), 'utf8')
  );
  const coreCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/shared/polyfills-core.js'), 'utf8')
  );
  const esmRescueCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/shared/esm-rescue.js'), 'utf8')
  );
  const panelCode = stripCommentBlocks(
    fs.readFileSync(path.join(rootDir, 'src/ui/panel-ui.js'), 'utf8')
  );

  // 1. Slimmed Page World Script (`WKContentWorld.pageWorld` at `AtDocumentStart`, all frames)
  // Zero `core-js-bundle` prototype hijacking! Native `Promise`, `JSON`, `Symbol`, and `URL` stay 100% C++ fast-path,
  // while heavy JS/ESM & CSS AST lowering runs off-main-thread inside the embedded ARM64 Rust (SWC + LightningCSS) engine!
  const pageWorldScript = `/*__SLF_PAGE_V${exactVersion}__*/(function () {
  'use strict';
  var __slfNewVer = ${JSON.stringify(exactVersion)};
  function __slfParseVer(v) {
    if (typeof v !== 'string') return [0, 0, 0];
    var m = v.match(/(\\d+)\\.(\\d+)\\.(\\d+)/);
    return m ? [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0] : [0, 0, 0];
  }
  function __slfIsNewer(a, b) {
    var pa = __slfParseVer(a), pb = __slfParseVer(b);
    for (var i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] > pb[i];
    }
    return false;
  }
  if (window.__SAFARI_REBORN_DYLIB_PAGE__ && !__slfIsNewer(__slfNewVer, window.__SAFARI_REBORN_VERSION__)) return;
  if (window.__SAFARI_REBORN_DYLIB_PAGE__) {
    try {
      var __oldSlfUi = document.getElementById('__safari_reborn_ui__');
      if (__oldSlfUi && __oldSlfUi.parentNode) __oldSlfUi.parentNode.removeChild(__oldSlfUi);
    } catch (_) {}
    window.__SAFARI_LEGACY_FIX_INSTALLED__ = false;
    window.__SAFARI_LEGACY_FIX_REPORT__ = null;
  }
  window.__SAFARI_REBORN_DYLIB_PAGE__ = true;
  window.__SAFARI_REBORN_VERSION__ = __slfNewVer;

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

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  // --- Universal CSS Fallback Compiler ---
${cssUniversalCode}

  // --- Universal AVIF Image Compatibility ---
${avifUniversalCode}

  // --- Universal Modern Web & DOM APIs ---
${webApisUniversalCode}

  // --- Non-Invasive ES2022–2025 Polyfills & Native _WKUserStyleSheet CSS Coordinator ---
${coreCode}

  // --- Native Rust SWC ESM & Syntax Rescue Coordinator ---
${esmRescueCode}

  // --- Shadow DOM Control Panel & Floating Gear ---
${panelCode}

  var factory = window.__SafariLegacyFixFactory__;
  var report = factory
    ? factory.installLegacyFixes(window, siteCfg)
    : { installed: false, applied: [], errors: [] };

  if (
    siteCfg.enabled &&
    report &&
    Array.isArray(report.applied) &&
    window.webkit &&
    window.webkit.messageHandlers &&
    window.webkit.messageHandlers.__safariRebornCompiler
  ) {
    report.applied.unshift('Rust(SWC+LightningCSS)');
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
  const isolatedWorldScript = `/*__SLF_ISO_V${exactVersion}__*/(function () {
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

#define SAFARI_REBORN_VERSION_CSTR ${JSON.stringify(exactVersion)}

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
