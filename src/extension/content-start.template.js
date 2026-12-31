/* global browser, chrome */
(function () {
  'use strict';

  var ext = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;
  var SITE_CACHE_NAME = '__safari_legacy_fix_cfg_v1__';
  var isTopFrame = false;
  try {
    isTopFrame = window.top === window.self;
  } catch (_) {}

  // Embedded at build time by scripts/build-extension.mjs
  var CORE_POLYFILL_SOURCE = __CORE_POLYFILL_SOURCE_JSON__;

  function readCachedSiteConfig() {
    var defaults = {
      enabled: true,
      fixJs: true,
      fixCss: true,
      fixViewportAndKeyboard: true,
      spoofUa: false
    };
    try {
      var raw = window.localStorage.getItem(SITE_CACHE_NAME);
      if (!raw) return defaults;
      var parsed = JSON.parse(raw);
      return {
        enabled: parsed.enabled !== false,
        fixJs: parsed.fixJs !== false,
        fixCss: parsed.fixCss !== false,
        fixViewportAndKeyboard: parsed.fixViewportAndKeyboard !== false,
        spoofUa: parsed.spoofUa === true
      };
    } catch (_) {
      return defaults;
    }
  }

  function writeCachedSiteConfig(cfg) {
    try {
      window.localStorage.setItem(SITE_CACHE_NAME, JSON.stringify(cfg));
    } catch (_) {}
  }

  var siteCfg = readCachedSiteConfig();
  var injectionMode = 'disabled';
  var latestReport = {
    installed: false,
    injectionMode: 'disabled',
    host: location.hostname || '',
    applied: [],
    errors: []
  };

  // Listen for Main World diagnostics events before injecting
  document.addEventListener('__SafariLegacyFixReport__', function (e) {
    try {
      var data = JSON.parse(e.detail || '{}');
      latestReport = {
        installed: Boolean(data.installed),
        injectionMode: injectionMode,
        host: location.hostname || '',
        applied: data.applied || [],
        errors: data.errors || []
      };
      if (isTopFrame && ext && ext.runtime) {
        ext.runtime.sendMessage({ type: 'SLF_REPORT', report: latestReport });
      }
    } catch (_) {}
  });

  function injectSynchronously(cfg) {
    if (!cfg.enabled) {
      injectionMode = 'disabled';
      return;
    }
    var rootEl = document.documentElement || document.head;
    if (!rootEl) return;

    // 1. Primary path: Synchronous inline <script> execution in Main World before any page script runs
    injectionMode = 'inline-sync';
    try {
      var script = document.createElement('script');
      script.textContent =
        'window.__SAFARI_LEGACY_FIX_CONFIG__=' +
        JSON.stringify(cfg) +
        ';' +
        CORE_POLYFILL_SOURCE +
        ';try{document.documentElement.setAttribute("data-slf-ok","1");}catch(_){}';
      rootEl.appendChild(script);
      script.remove();
    } catch (_) {}

    if (rootEl.getAttribute('data-slf-ok') === '1') {
      rootEl.removeAttribute('data-slf-ok');
      return;
    }

    // 2. Fallback path for strict CSP sites (no 'unsafe-inline'): load web_accessible_resources script
    if (ext && ext.runtime && typeof ext.runtime.getURL === 'function') {
      try {
        injectionMode = 'csp-fallback';
        rootEl.setAttribute('data-slf-cfg', JSON.stringify(cfg));
        var extScript = document.createElement('script');
        extScript.src = ext.runtime.getURL('polyfills-main.js');
        extScript.onload = function () {
          extScript.remove();
          rootEl.removeAttribute('data-slf-cfg');
          document.dispatchEvent(new CustomEvent('__SafariLegacyFixPing__'));
        };
        extScript.onerror = function () {
          extScript.remove();
          rootEl.removeAttribute('data-slf-cfg');
          injectionMode = 'csp-blocked';
          latestReport.injectionMode = 'csp-blocked';
          if (isTopFrame) {
            ext.runtime.sendMessage({ type: 'SLF_REPORT', report: latestReport });
          }
        };
        rootEl.appendChild(extScript);
      } catch (_) {
        injectionMode = 'csp-blocked';
      }
    }
  }

  // Execute immediately at document_start!
  injectSynchronously(siteCfg);

  // Sync authoritative extension settings from browser.storage.local in background
  if (ext && ext.storage && ext.storage.local) {
    ext.storage.local.get(
      {
        enabled: true,
        fixJs: true,
        fixCss: true,
        fixViewportAndKeyboard: true,
        globalSpoofUa: false,
        disabledHosts: {},
        spoofUaHosts: {}
      },
      function (settings) {
        if (!settings) return;
        var host = location.hostname || '';
        var isHostDisabled = Boolean(host && settings.disabledHosts && settings.disabledHosts[host]);
        var shouldEnable = Boolean(settings.enabled && !isHostDisabled);
        var shouldSpoofUa = Boolean(
          settings.globalSpoofUa || (host && settings.spoofUaHosts && settings.spoofUaHosts[host])
        );
        var resolved = {
          enabled: shouldEnable,
          fixJs: settings.fixJs !== false,
          fixCss: settings.fixCss !== false,
          fixViewportAndKeyboard: settings.fixViewportAndKeyboard !== false,
          spoofUa: shouldSpoofUa
        };
        writeCachedSiteConfig(resolved);

        if (isTopFrame && ext.runtime) {
          latestReport.injectionMode = injectionMode;
          ext.runtime.sendMessage({ type: 'SLF_REPORT', report: latestReport });
        }
      }
    );
  }

  // Handle commands from Popup UI
  if (isTopFrame && ext && ext.runtime && ext.runtime.onMessage) {
    ext.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
      if (!msg || typeof msg !== 'object') return false;

      if (msg.type === 'SLF_QUERY_CONTENT') {
        document.dispatchEvent(new CustomEvent('__SafariLegacyFixPing__'));
        latestReport.injectionMode = injectionMode;
        sendResponse({ report: latestReport, cachedConfig: siteCfg });
        return false;
      }

      if (msg.type === 'SLF_SYNC_AND_RELOAD') {
        if (msg.siteConfig) {
          writeCachedSiteConfig(msg.siteConfig);
        }
        sendResponse({ ok: true });
        setTimeout(function () {
          location.reload();
        }, 30);
        return false;
      }

      return false;
    });
  }
})();
