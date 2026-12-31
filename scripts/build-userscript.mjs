import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const VERSION = '1.3.0';
const REPO_RAW_BASE = 'https://raw.githubusercontent.com/laixiaoyu-v/SafariReborn/main/userscript';

const METADATA_BLOCK = `// ==UserScript==
// @name         SafariReborn (iOS 15 Safari 内核修复)
// @namespace    https://github.com/laixiaoyu-v/SafariReborn
// @version      ${VERSION}
// @description  免越狱修复 iOS 15 (15.0-15.8) Safari 内核老旧导致的现代网页白屏、ES2023-2025 API 缺失、@container 失效、软键盘收起错位与版本过低拦截（双指轻点或右下角小扳手呼出面板）
// @author       SafariReborn
// @match        http://*/*
// @match        https://*/*
// @run-at       document-start
// @inject-into  auto
// @weight       999
// @grant        none
// @updateURL    ${REPO_RAW_BASE}/SafariReborn.meta.js
// @downloadURL  ${REPO_RAW_BASE}/SafariReborn.user.js
// ==/UserScript==
`;

function stripCommonJsExportWrapper(code) {
  return code.trim();
}

function buildUserscript() {
  const outDir = path.join(rootDir, 'userscript');
  fs.mkdirSync(outDir, { recursive: true });

  const coreCode = stripCommonJsExportWrapper(
    fs.readFileSync(path.join(rootDir, 'src/shared/polyfills-core.js'), 'utf8')
  );
  const esmRescueCode = stripCommonJsExportWrapper(
    fs.readFileSync(path.join(rootDir, 'src/shared/esm-rescue.js'), 'utf8')
  );
  const panelCode = stripCommonJsExportWrapper(
    fs.readFileSync(path.join(rootDir, 'src/userscript/panel-ui.js'), 'utf8')
  );

  const userJs = `${METADATA_BLOCK}
(function () {
  'use strict';

  var pageGlobal = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (pageGlobal.__SAFARI_LEGACY_FIX_INSTALLED__) return;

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
    var saved = pageGlobal.localStorage.getItem(SITE_STORE_NAME);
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

  pageGlobal.__SAFARI_LEGACY_FIX_AUTO_RUN__ = false;

  // --- 1. Core Polyfills & CSS/Viewport Engine ---
${coreCode}

  // --- 2. ES Module + ImportMap + static{} + Lookbehind + Interactive DOM Rescue ---
${esmRescueCode}

  // --- 3. Shadow DOM Control Sheet & Rescue Pill ---
${panelCode}

  var factory = pageGlobal.__SafariLegacyFixFactory__;
  var report = factory
    ? factory.installLegacyFixes(pageGlobal, siteCfg)
    : { installed: false, applied: [], errors: [] };

  if (siteCfg.enabled && siteCfg.fixJs !== false && pageGlobal.__SafariRebornEsmRescue__) {
    pageGlobal.__SafariRebornEsmRescue__.bootEsmRescueIfNeeded(pageGlobal, report);
  }

  // Dual-world insurance: if the Userscript manager ran us in an isolated content-script world
  // (e.g. Stay default mode or strict-CSP auto fallback), also inject synchronously into page MAIN world!
  try {
    var isIsolatedWorld =
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function' ||
      typeof browser !== 'undefined' && browser.runtime && typeof browser.runtime.getURL === 'function';
    if (isIsolatedWorld && siteCfg.enabled && document.documentElement) {
      var bridge = document.createElement('script');
      bridge.textContent =
        'if(!window.__SAFARI_LEGACY_FIX_INSTALLED__){window.__SAFARI_LEGACY_FIX_CONFIG__=' +
        JSON.stringify(siteCfg) +
        ';' +
        ${JSON.stringify(coreCode).replace(/<\/script/gi, '<\\/script')} +
        '}';
      document.documentElement.appendChild(bridge);
      bridge.remove();
    }
  } catch (_) {}

  if (pageGlobal.__SafariRebornPanelFactory__) {
    pageGlobal.__SafariRebornPanelFactory__.initUserscriptUi(
      pageGlobal,
      SITE_STORE_NAME,
      siteCfg,
      report
    );
  }
})();
`;

  fs.writeFileSync(path.join(outDir, 'SafariReborn.meta.js'), METADATA_BLOCK, 'utf8');
  fs.writeFileSync(path.join(outDir, 'SafariReborn.user.js'), userJs, 'utf8');
  console.log('[build:userscript] Built userscript/SafariReborn.user.js & .meta.js');
}

buildUserscript();
