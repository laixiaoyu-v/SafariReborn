/**
 * In-page Shadow DOM Control Panel & White-Screen Rescue Pill for Userscript mode
 * - Zero visual footprint during normal browsing
 * - Summonable anytime via:
 *   1) 3-finger tap anywhere on the page (iOS Safari gesture friendly)
 *   2) Visiting any URL with `#slf-panel` hash
 *   3) Tapping the bottom rescue pill that automatically appears only if an uncaught error occurs on a blank/broken page
 *   4) Calling `window.__SafariReborn__.openPanel()`
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__SafariRebornPanelFactory__ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function initUserscriptUi(g, storageKey, currentConfig, report) {
    var doc = g.document;
    if (!doc) return;

    // Only mount UI in top-level window, never inside iframes
    try {
      if (g.top !== g.self) return;
    } catch (_) {
      return;
    }

    var hostEl = null;
    var shadow = null;
    var panelVisible = false;
    var pillDismissed = false;

    function saveConfigAndReload(nextCfg) {
      try {
        g.localStorage.setItem(storageKey, JSON.stringify(nextCfg));
      } catch (_) {}
      g.location.reload();
    }

    function ensureShadowRoot() {
      if (shadow) return shadow;
      hostEl = doc.createElement('div');
      hostEl.id = '__safari_reborn_ui__';
      hostEl.style.cssText = 'all:initial;position:fixed;z-index:2147483647;pointer-events:none;inset:0;';
      shadow = hostEl.attachShadow ? hostEl.attachShadow({ mode: 'open' }) : hostEl;

      var style = doc.createElement('style');
      style.textContent = [
        ':host { all: initial; }',
        '.backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.42); display: none; align-items: flex-end; justify-content: center; pointer-events: auto; font-family: -apple-system, BlinkMacSystemFont, sans-serif; -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }',
        '.backdrop.open { display: flex; }',
        '.sheet { width: 100%; max-width: 460px; background: #f2f2f7; color: #1c1c1e; border-radius: 18px 18px 0 0; padding: 16px 16px calc(20px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -6px 28px rgba(0,0,0,0.22); max-height: 82vh; overflow-y: auto; }',
        '@media (prefers-color-scheme: dark) { .sheet { background: #1c1c1e; color: #f2f2f7; } .card { background: #2c2c2e !important; } .sub { color: #98989d !important; } }',
        '.hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }',
        '.title { font-size: 17px; font-weight: 700; }',
        '.sub { font-size: 12px; color: #6e6e73; margin-top: 2px; }',
        '.close-btn { border: none; background: rgba(120,120,128,0.18); color: inherit; border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 600; }',
        '.card { background: #ffffff; border-radius: 12px; padding: 10px 12px; margin-bottom: 10px; }',
        '.row { display: flex; justify-content: space-between; align-items: center; padding: 6px 0; gap: 10px; }',
        '.row + .row { border-top: 1px solid rgba(120,120,128,0.18); }',
        '.lbl { font-size: 14px; font-weight: 500; }',
        '.desc { font-size: 11px; color: #6e6e73; margin-top: 2px; }',
        'input[type="checkbox"] { width: 20px; height: 20px; accent-color: #34c759; }',
        '.chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }',
        '.chip { font-size: 11px; padding: 3px 7px; border-radius: 6px; background: rgba(0,122,255,0.14); color: #0a84ff; font-family: ui-monospace, Menlo, monospace; }',
        '.err { margin-top: 8px; padding: 8px; border-radius: 8px; background: rgba(255,59,48,0.14); color: #ff453a; font-size: 11px; font-family: ui-monospace, Menlo, monospace; white-space: pre-wrap; word-break: break-all; }',
        '.save-btn { width: 100%; border: none; border-radius: 11px; padding: 12px; background: #007aff; color: #fff; font-size: 15px; font-weight: 600; margin-top: 4px; }',
        '.pill { position: fixed; left: 50%; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); background: rgba(28,28,30,0.92); color: #fff; padding: 8px 14px; border-radius: 999px; font-size: 12px; font-weight: 500; font-family: -apple-system, sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,0.28); pointer-events: auto; display: none; align-items: center; gap: 8px; white-space: nowrap; max-width: 92vw; }',
        '.pill.show { display: inline-flex; }',
        '.pill-x { opacity: 0.7; padding-left: 4px; font-size: 14px; }'
      ].join('\n');
      shadow.appendChild(style);

      var mountTarget = doc.body || doc.documentElement;
      if (mountTarget) mountTarget.appendChild(hostEl);
      return shadow;
    }

    function renderSheet() {
      var root = ensureShadowRoot();
      var old = root.querySelector('.backdrop');
      if (old) old.remove();

      var backdrop = doc.createElement('div');
      backdrop.className = 'backdrop' + (panelVisible ? ' open' : '');

      var appliedList = (report && report.applied) || [];
      var errorsList = (report && report.errors) || [];

      var chipsHtml = appliedList.length
        ? appliedList.map(function (n) { return '<span class="chip">' + n.replace(/[<>&]/g, '') + '</span>'; }).join('')
        : '<span class="sub">当前页面无需额外补丁或已停用</span>';

      var errHtml = errorsList.length
        ? '<div class="err">' +
          errorsList.map(function (e) { return '[' + e.type + '] ' + e.message; }).join('\n').replace(/[<>&]/g, '') +
          '</div>'
        : '';

      backdrop.innerHTML =
        '<div class="sheet">' +
          '<div class="hdr">' +
            '<div>' +
              '<div class="title">SafariReborn 内核修复</div>' +
              '<div class="sub">' + (g.location.hostname || '本地页面') + ' · 三指轻点屏幕可随时呼出</div>' +
            '</div>' +
            '<button class="close-btn" id="slfClose">关闭</button>' +
          '</div>' +
          '<div class="card">' +
            '<div class="row">' +
              '<div><div class="lbl">在此网站启用内核修复</div><div class="desc">如遇个别老站兼容冲突可单独关闭</div></div>' +
              '<input type="checkbox" id="slfEn" ' + (currentConfig.enabled !== false ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">伪装 iOS 17.6 Safari 版本号</div><div class="desc">绕过网站“浏览器版本过低”拦截弹窗</div></div>' +
              '<input type="checkbox" id="slfUa" ' + (currentConfig.spoofUa === true ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">CSS @container 降级与软键盘错位修复</div><div class="desc">修复响应式卡片丢失与收起键盘后页面悬空</div></div>' +
              '<input type="checkbox" id="slfCss" ' + (currentConfig.fixCss !== false ? 'checked' : '') + ' />' +
            '</div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="lbl">本页已生效补丁 (' + appliedList.length + ' 项)</div>' +
            '<div class="chips">' + chipsHtml + '</div>' +
            errHtml +
          '</div>' +
          '<button class="save-btn" id="slfSave">保存设置并刷新网页</button>' +
        '</div>';

      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          panelVisible = false;
          backdrop.classList.remove('open');
        }
      });

      root.appendChild(backdrop);

      root.getElementById('slfClose').addEventListener('click', function () {
        panelVisible = false;
        backdrop.classList.remove('open');
      });

      root.getElementById('slfSave').addEventListener('click', function () {
        var en = root.getElementById('slfEn').checked;
        var ua = root.getElementById('slfUa').checked;
        var css = root.getElementById('slfCss').checked;
        saveConfigAndReload({
          enabled: en,
          fixJs: true,
          fixCss: css,
          fixViewportAndKeyboard: css,
          spoofUa: ua
        });
      });
    }

    function openPanel() {
      panelVisible = true;
      renderSheet();
    }

    function showErrorRescuePill() {
      if (pillDismissed || panelVisible) return;
      // Only show rescue pill if page looks broken/blank or hit a Syntax/RegExp error
      var errs = (report && report.errors) || [];
      if (!errs.length) return;
      var hasSyntaxErr = errs.some(function (e) { return e.type === 'Syntax/RegExp'; });
      var bodyTextLen = doc.body && doc.body.innerText ? doc.body.innerText.trim().length : 0;
      if (!hasSyntaxErr && bodyTextLen > 120) return;

      var root = ensureShadowRoot();
      var pill = root.querySelector('.pill');
      if (!pill) {
        pill = doc.createElement('div');
        pill.className = 'pill';
        pill.innerHTML =
          '<span id="slfPillMsg">⚠️ 捕获到网页崩溃报错 · 点击诊断/改UA</span>' +
          '<span class="pill-x" id="slfPillX">✕</span>';
        root.appendChild(pill);
        root.getElementById('slfPillMsg').addEventListener('click', function () {
          pill.classList.remove('show');
          openPanel();
        });
        root.getElementById('slfPillX').addEventListener('click', function (e) {
          e.stopPropagation();
          pillDismissed = true;
          pill.classList.remove('show');
        });
      }
      pill.classList.add('show');
    }

    // Gesture 1: 3-finger tap anywhere on iOS Safari summons the SafariReborn control sheet
    g.addEventListener(
      'touchstart',
      function (e) {
        if (e && e.touches && e.touches.length === 3) {
          openPanel();
        }
      },
      { passive: true }
    );

    // Gesture 2: `#slf-panel` URL hash trigger
    function checkHashTrigger() {
      if (g.location.hash === '#slf-panel') {
        openPanel();
      }
    }
    g.addEventListener('hashchange', checkHashTrigger);
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', checkHashTrigger, { once: true });
    } else {
      checkHashTrigger();
    }

    // Watch for white-screen errors
    doc.addEventListener('__SafariLegacyFixReport__', function () {
      g.setTimeout(showErrorRescuePill, 400);
    });

    // Expose programmatic API for verification page & console
    g.__SafariReborn__ = {
      version: '1.1.0',
      report: report,
      config: currentConfig,
      openPanel: openPanel
    };
  }

  return { initUserscriptUi: initUserscriptUi };
});
