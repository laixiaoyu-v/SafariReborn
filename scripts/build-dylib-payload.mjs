import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function buildDylibPayloads() {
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
  const pageWorldScript = `/*__SLF_PAGE_V1__*/(function () {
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
    spoofUa: false,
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
      siteCfg.spoofUa = parsed.spoofUa === true;
      siteCfg.hideFab = parsed.hideFab === true;
    }
  } catch (_) {}

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  // --- Core Polyfills & External CSS Media-Range Compiler ---
${coreCode}

  // --- Interactive DOM Polyfills, SafeRegExp & ESM Rescue ---
${esmRescueCode}

  // --- Shadow DOM Control Panel & Floating Gear ---
${panelCode}

  var factory = window.__SafariLegacyFixFactory__;
  var report = factory
    ? factory.installLegacyFixes(window, siteCfg)
    : { installed: false, applied: [], errors: [] };

  if (siteCfg.enabled && siteCfg.fixJs !== false && window.__SafariRebornEsmRescue__) {
    window.__SafariRebornEsmRescue__.installSafeRegExpWrapper(window);
    window.__SafariRebornEsmRescue__.installInteractiveDomPolyfills(window, report.applied);

    // Sync per-host native HTTP User-Agent preference to Objective-C WKWebView bridge
    if (isTopFrame) {
      try {
        if (
          window.webkit &&
          window.webkit.messageHandlers &&
          window.webkit.messageHandlers.__safariRebornBridge
        ) {
          window.webkit.messageHandlers.__safariRebornBridge.postMessage({
            type: 'SYNC_UA_PREF',
            host: location.hostname || '',
            spoofUa: Boolean(siteCfg.spoofUa)
          });
        }
      } catch (_) {}
    }

    // Receive ESM rescue telemetry from companion isolated WKContentWorld on strict-CSP sites (like GitHub)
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

    // Attempt pageWorld ESM rescue in capture-phase DOMContentLoaded (runs BEFORE isolatedWorld bubble-phase listener!)
    var tryPageWorldEsm = function () {
      if (!document.querySelector || !document.querySelector('script[type="importmap"]')) return;
      try {
        // Probe if page CSP allows eval/AsyncFunction at actual execution time
        // eslint-disable-next-line no-new-func
        new Function('return 1')();
        if (document.documentElement) {
          document.documentElement.setAttribute('data-slf-esm-owner', 'page');
        }
        window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, report);
      } catch (_) {
        // Strict CSP blocked eval in pageWorld -> isolatedWorld bubble listener will seamlessly take over!
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tryPageWorldEsm, true);
    } else {
      tryPageWorldEsm();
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
  const isolatedWorldScript = `/*__SLF_ISO_V1__*/(function () {
  'use strict';
  if (window.__SAFARI_REBORN_DYLIB_ISOLATED__) return;
  window.__SAFARI_REBORN_DYLIB_ISOLATED__ = true;

  var SITE_STORE_NAME = '__safari_reborn_cfg_v1__';
  try {
    var saved = window.localStorage.getItem(SITE_STORE_NAME);
    if (saved) {
      var parsed = JSON.parse(saved);
      if (parsed.enabled === false || parsed.fixJs === false) return;
    }
  } catch (_) {}

  window.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

${coreCode}

${esmRescueCode}

  function maybeBootIsolatedEsmRescue() {
    var root = document.documentElement;
    if (root && root.getAttribute('data-slf-esm-owner') === 'page') {
      return;
    }
    if (!document.querySelector || !document.querySelector('script[type="importmap"]')) {
      return;
    }
    if (root) {
      root.setAttribute('data-slf-esm-owner', 'isolated');
    }

    if (window.__SafariLegacyFixFactory__) {
      window.__SafariLegacyFixFactory__.installLegacyFixes(window, {
        enabled: true,
        fixJs: true,
        fixCss: false,
        fixViewportAndKeyboard: false,
        spoofUa: false
      });
    }

    var isoReport = { installed: true, applied: [], errors: [] };
    if (window.__SafariRebornEsmRescue__) {
      window.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(window, isoReport);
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
