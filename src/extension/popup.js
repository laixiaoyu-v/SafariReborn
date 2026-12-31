/* global browser, chrome */
(function () {
  'use strict';

  var ext = typeof browser !== 'undefined' ? browser : chrome;

  var elHost = document.getElementById('hostLabel');
  var elDot = document.getElementById('statusDot');
  var elMode = document.getElementById('modePill');
  var elSiteEnabled = document.getElementById('toggleSiteEnabled');
  var elSiteUa = document.getElementById('toggleSiteUa');
  var elFixJs = document.getElementById('toggleFixJs');
  var elFixCss = document.getElementById('toggleFixCss');
  var elFixKeyboard = document.getElementById('toggleFixKeyboard');
  var elPatchCount = document.getElementById('patchCount');
  var elPatchChips = document.getElementById('patchChips');
  var elErrorBox = document.getElementById('errorBox');
  var elErrorTitle = document.getElementById('errorTitle');
  var elErrorDetail = document.getElementById('errorDetail');
  var elReloadBtn = document.getElementById('reloadBtn');

  var currentTabId = null;
  var currentHost = '';
  var currentSettings = {
    enabled: true,
    fixJs: true,
    fixCss: true,
    fixViewportAndKeyboard: true,
    globalSpoofUa: false,
    disabledHosts: {},
    spoofUaHosts: {}
  };

  function parseHostname(url) {
    if (!url) return '';
    try {
      var u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.hostname;
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  function renderReport(report) {
    if (!report || !report.installed) {
      elDot.className = 'dot off';
      var mode = report && report.injectionMode;
      if (mode === 'csp-blocked') {
        elMode.textContent = 'CSP 受限';
        elDot.className = 'dot warn';
      } else {
        elMode.textContent = '未生效';
      }
      elPatchCount.textContent = '0 项';
      elPatchChips.innerHTML = '<span class="chip muted">当前页面未注入或非 HTTP(S) 网页</span>';
      return;
    }

    elDot.className = report.errors && report.errors.length > 0 ? 'dot warn' : 'dot';
    elMode.textContent = report.injectionMode === 'csp-fallback' ? 'CSP 兼容模式' : '极速同步注入';

    var applied = report.applied || [];
    elPatchCount.textContent = applied.length + ' 项';
    if (applied.length === 0) {
      elPatchChips.innerHTML = '<span class="chip muted">原生特性已满足</span>';
    } else {
      elPatchChips.innerHTML = applied
        .map(function (name) {
          return '<span class="chip">' + name.replace(/[<>&]/g, '') + '</span>';
        })
        .join('');
    }

    var errors = report.errors || [];
    if (errors.length > 0) {
      elErrorBox.classList.remove('hidden');
      var hasRegexErr = errors.some(function (e) {
        return e.type === 'Syntax/RegExp';
      });
      elErrorTitle.textContent = hasRegexErr
        ? '检测到 iOS 16.4+ 专属正则语法 (SyntaxError)'
        : '捕获到网页未处理脚本异常 (' + errors.length + ')';
      elErrorDetail.textContent = errors
        .map(function (e) {
          return '[' + e.type + '] ' + e.message;
        })
        .join('\n');
    } else {
      elErrorBox.classList.add('hidden');
    }
  }

  function computeResolvedSiteConfig() {
    var siteEnabled = elSiteEnabled.checked;
    var siteUa = elSiteUa.checked;
    return {
      enabled: Boolean(currentSettings.enabled && siteEnabled),
      fixJs: elFixJs.checked,
      fixCss: elFixCss.checked,
      fixViewportAndKeyboard: elFixKeyboard.checked,
      spoofUa: Boolean(currentSettings.globalSpoofUa || siteUa)
    };
  }

  function persistSettingsOnly(callback) {
    var disabledHosts = Object.assign({}, currentSettings.disabledHosts || {});
    var spoofUaHosts = Object.assign({}, currentSettings.spoofUaHosts || {});

    if (currentHost) {
      if (!elSiteEnabled.checked) disabledHosts[currentHost] = true;
      else delete disabledHosts[currentHost];

      if (elSiteUa.checked) spoofUaHosts[currentHost] = true;
      else delete spoofUaHosts[currentHost];
    }

    var patch = {
      fixJs: elFixJs.checked,
      fixCss: elFixCss.checked,
      fixViewportAndKeyboard: elFixKeyboard.checked,
      disabledHosts: disabledHosts,
      spoofUaHosts: spoofUaHosts
    };

    currentSettings = Object.assign({}, currentSettings, patch);
    ext.runtime.sendMessage({ type: 'SLF_SAVE_SETTINGS', patch: patch }, function () {
      if (callback) callback();
    });
  }

  [elSiteEnabled, elSiteUa, elFixJs, elFixCss, elFixKeyboard].forEach(function (input) {
    input.addEventListener('change', function () {
      persistSettingsOnly();
    });
  });

  elReloadBtn.addEventListener('click', function () {
    var siteCfg = computeResolvedSiteConfig();
    persistSettingsOnly(function () {
      if (!currentTabId) return;
      ext.tabs.sendMessage(
        currentTabId,
        { type: 'SLF_SYNC_AND_RELOAD', siteConfig: siteCfg },
        function () {
          if (ext.runtime.lastError && ext.tabs.reload) {
            ext.tabs.reload(currentTabId);
          }
          window.close();
        }
      );
    });
  });

  function init() {
    ext.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (tab) {
        currentTabId = tab.id;
        currentHost = parseHostname(tab.url || '');
      }
      elHost.textContent = currentHost || '系统页 / 无域名页面';
      if (!currentHost) {
        elSiteEnabled.disabled = true;
        elSiteUa.disabled = true;
      }

      ext.runtime.sendMessage({ type: 'SLF_GET_TAB_STATE', tabId: currentTabId }, function (res) {
        if (res && res.settings) {
          currentSettings = res.settings;
          elFixJs.checked = currentSettings.fixJs !== false;
          elFixCss.checked = currentSettings.fixCss !== false;
          elFixKeyboard.checked = currentSettings.fixViewportAndKeyboard !== false;
          if (currentHost) {
            elSiteEnabled.checked = !(currentSettings.disabledHosts && currentSettings.disabledHosts[currentHost]);
            elSiteUa.checked = Boolean(currentSettings.spoofUaHosts && currentSettings.spoofUaHosts[currentHost]);
          }
        }
        if (res && res.report) {
          renderReport(res.report);
        }

        // Also live-ping the content script for up-to-the-millisecond report
        if (currentTabId && currentHost) {
          ext.tabs.sendMessage(currentTabId, { type: 'SLF_QUERY_CONTENT' }, function (live) {
            if (live && live.report) {
              renderReport(live.report);
            }
          });
        }
      });
    });
  }

  init();
})();
