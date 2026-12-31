import fs from 'node:fs';
import path from 'node:path';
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

  const cssUniversalCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/css-universal.js'), 'utf8')
    .trim();
  const webApisUniversalCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/web-apis-universal.js'), 'utf8')
    .trim();
  const coreCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/polyfills-core.js'), 'utf8')
    .trim();
  const esmRescueCode = fs
    .readFileSync(path.join(rootDir, 'src/shared/esm-rescue.js'), 'utf8')
    .trim();
  const panelCode = fs
    .readFileSync(path.join(rootDir, 'src/userscript/panel-ui.js'), 'utf8')
    .trim();

  // 1. Page World Script (`WKContentWorld.pageWorld` at `AtDocumentStart`, all frames)
  const pageWorldScript = `/*__SLF_PAGE_V2__*/(function () {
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

    // Track syntax errors caught in pageWorld so isolatedWorld can auto-rescue strict-CSP sites too!
    window.addEventListener(
      'error',
      function (evt) {
        var msg = String((evt && evt.message) || '');
        if (
          msg.indexOf('SyntaxError') !== -1 ||
          msg.indexOf('Invalid regular expression') !== -1 ||
          msg.indexOf('Unexpected token') !== -1 ||
          msg.indexOf('Module specifier') !== -1
        ) {
          if (document.documentElement) {
            document.documentElement.setAttribute('data-slf-syntax-crash', (evt && evt.filename) || '1');
          }
        }
      },
      true
    );

    // Receive ESM/Syntax rescue telemetry from companion isolated WKContentWorld on strict-CSP sites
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

    // Attempt pageWorld syntax/ESM rescue in capture-phase DOMContentLoaded if page CSP allows Function/AsyncFunction
    var tryPageWorldRescue = function () {
      try {
        // eslint-disable-next-line no-new-func
        new Function('return 1')();
        if (document.documentElement) {
          document.documentElement.setAttribute('data-slf-esm-owner', 'page');
        }
        window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, report, siteCfg);
      } catch (_) {
        // Strict CSP blocked eval in pageWorld -> isolatedWorld bubble listener will seamlessly take over!
      }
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
  // WebKit C++ `ContentSecurityPolicy.cpp` unconditionally sets `setEvalEnabled(true)` for non-normal worlds!
  const isolatedWorldScript = `/*__SLF_ISO_V2__*/(function () {
  'use strict';
  if (window.__SAFARI_REBORN_DYLIB_ISOLATED__) return;
  window.__SAFARI_REBORN_DYLIB_ISOLATED__ = true;

  var SITE_STORE_NAME = '__safari_reborn_cfg_v1__';
  var siteCfg = { enabled: true, fixJs: true, forceTranspile: false };
  try {
    var saved = window.localStorage.getItem(SITE_STORE_NAME);
    if (saved) {
      var parsed = JSON.parse(saved);
      if (parsed.enabled === false || parsed.fixJs === false) return;
      siteCfg.forceTranspile = parsed.forceTranspile === true;
    }
  } catch (_) {}

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  try {
${coreJsMinified}
  } catch (_) {}

${cssUniversalCode}

${webApisUniversalCode}

${coreCode}

${esmRescueCode}

  function maybeBootIsolatedEsmRescue() {
    var root = document.documentElement;
    if (root && root.getAttribute('data-slf-esm-owner') === 'page') {
      return;
    }
    var hasImportMap = Boolean(document.querySelector && document.querySelector('script[type="importmap"]'));
    var hadSyntaxCrash = Boolean(root && root.getAttribute('data-slf-syntax-crash'));
    if (!hasImportMap && !hadSyntaxCrash && !siteCfg.forceTranspile) {
      return;
    }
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

  function toCByteArray(name, str) {
    const buf = Buffer.from(str, 'utf8');
    const chunks = [];
    for (let i = 0; i < buf.length; i += 24) {
      const slice = buf.subarray(i, Math.min(i + 24, buf.length));
      chunks.push('  ' + Array.from(slice).join(','));
    }
    return `static const unsigned char ${name}[] = {\n${chunks.join(',\n')},\n  0\n};\nstatic const unsigned long ${name}_len = ${buf.length}UL;\n`;
  }

  const outDir = path.join(rootDir, 'dylib/generated');
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, 'payload-page.js'), pageWorldScript, 'utf8');
  fs.writeFileSync(path.join(outDir, 'payload-isolated.js'), isolatedWorldScript, 'utf8');

  const headerContent = `// AUTO-GENERATED BY scripts/build-dylib-payload.mjs — DO NOT EDIT MANUALLY
#ifndef SAFARI_REBORN_PAYLOAD_H
#define SAFARI_REBORN_PAYLOAD_H

${toCByteArray('kSafariRebornPagePayload', pageWorldScript)}
${toCByteArray('kSafariRebornIsolatedPayload', isolatedWorldScript)}

#endif // SAFARI_REBORN_PAYLOAD_H
`;

  fs.writeFileSync(path.join(outDir, 'SafariRebornPayload.h'), headerContent, 'utf8');
  console.log(
    `[build:dylib] Generated dylib/generated/SafariRebornPayload.h (page=${(
      pageWorldScript.length / 1024
    ).toFixed(1)} KB, isolated=${(isolatedWorldScript.length / 1024).toFixed(1)} KB)`
  );
}

buildDylibPayloads();
