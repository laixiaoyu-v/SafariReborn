/**
 * SafariReborn - In-page Shadow DOM Control Panel & Script Error Rescue Pill (`src/ui/panel-ui.js`)
 * Summonable anytime via:
 *   1) Tapping the semi-transparent floating `⚙` button in the bottom-right corner
 *   2) Double-tapping the bottom-right corner of the screen (when floating button is hidden)
 *   3) Appending `#slf-panel` to any URL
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
    var exactVer = String(g.__SAFARI_REBORN_VERSION__ || '3.0.1');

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

    var shadowStyleBlocked = false;

    function applyInlineFallbackStyles() {
      if (!shadowStyleBlocked || !shadow) return;
      var fabEl = shadow.querySelector ? shadow.querySelector('.fab') : null;
      if (fabEl) {
        fabEl.style.cssText =
          'position:fixed;right:10px;bottom:74px;width:32px;height:32px;border-radius:16px;background:rgba(0,122,255,0.85);color:#fff;font-size:15px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,0.22);pointer-events:auto;opacity:0.55;z-index:2147483647;';
      }
      var pillEl = shadow.querySelector ? shadow.querySelector('.pill') : null;
      if (pillEl) {
        var isOpen = pillEl.classList && pillEl.classList.contains('show');
        pillEl.style.cssText =
          'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);background:rgba(28,28,30,0.92);color:#fff;padding:8px 14px;border-radius:999px;font-size:12px;font-family:-apple-system,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,0.28);pointer-events:auto;align-items:center;gap:8px;white-space:nowrap;max-width:92vw;z-index:2147483647;display:' +
          (isOpen ? 'inline-flex;' : 'none;');
      }
      var bdEl = shadow.querySelector ? shadow.querySelector('.backdrop') : null;
      if (bdEl) {
        var bdOpen = bdEl.classList && bdEl.classList.contains('open');
        bdEl.style.cssText =
          'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.45);align-items:flex-end;justify-content:center;pointer-events:auto;font-family:-apple-system,sans-serif;z-index:2147483647;display:' +
          (bdOpen ? 'flex;' : 'none;');
      }
      var sheetEl = shadow.querySelector ? shadow.querySelector('.sheet') : null;
      if (sheetEl) {
        sheetEl.style.cssText =
          'width:100%;max-width:460px;background:#f2f2f7;color:#1c1c1e;border-radius:18px 18px 0 0;padding:16px;max-height:82vh;overflow-y:auto;box-sizing:border-box;font-family:-apple-system,sans-serif;';
        var hdr = sheetEl.querySelector('.hdr');
        if (hdr) hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;';
        var titleEl = sheetEl.querySelector('.title');
        if (titleEl) titleEl.style.cssText = 'font-size:17px;font-weight:700;';
        var closeBtn = sheetEl.querySelector('.close-btn');
        if (closeBtn) closeBtn.style.cssText = 'border:none;background:rgba(120,120,128,0.18);color:inherit;border-radius:999px;padding:5px 12px;font-size:13px;font-weight:600;';
        var subs = sheetEl.querySelectorAll('.sub');
        for (var si = 0; si < subs.length; si++) subs[si].style.cssText = 'font-size:12px;color:#6e6e73;margin-top:2px;';
        var cards = sheetEl.querySelectorAll('.card');
        for (var ci = 0; ci < cards.length; ci++) cards[ci].style.cssText = 'background:#ffffff;border-radius:12px;padding:10px 12px;margin-bottom:10px;';
        var rows = sheetEl.querySelectorAll('.row');
        for (var ri = 0; ri < rows.length; ri++) {
          rows[ri].style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:6px 0;gap:10px;' +
            (ri > 0 ? 'border-top:1px solid rgba(120,120,128,0.18);' : '');
        }
        var lbls = sheetEl.querySelectorAll('.lbl');
        for (var li = 0; li < lbls.length; li++) lbls[li].style.cssText = 'font-size:14px;font-weight:500;';
        var descs = sheetEl.querySelectorAll('.desc');
        for (var di = 0; di < descs.length; di++) descs[di].style.cssText = 'font-size:11px;color:#6e6e73;margin-top:2px;';
        var cbs = sheetEl.querySelectorAll('input[type="checkbox"]');
        for (var bi = 0; bi < cbs.length; bi++) cbs[bi].style.cssText = 'width:20px;height:20px;flex-shrink:0;accent-color:#34c759;';
        var chipsWrap = sheetEl.querySelector('.chips');
        if (chipsWrap) chipsWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;';
        var chips = sheetEl.querySelectorAll('.chip');
        for (var chi = 0; chi < chips.length; chi++) {
          chips[chi].style.cssText = 'font-size:11px;padding:3px 7px;border-radius:6px;background:rgba(0,122,255,0.14);color:#0a84ff;font-family:ui-monospace,Menlo,monospace;display:inline-block;';
        }
        var errBox = sheetEl.querySelector('.err');
        if (errBox) errBox.style.cssText = 'margin-top:8px;padding:8px;border-radius:8px;background:rgba(255,59,48,0.14);color:#ff453a;font-size:11px;font-family:ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;';
        var saveBtn = sheetEl.querySelector('.save-btn');
        if (saveBtn) saveBtn.style.cssText = 'width:100%;border:none;border-radius:11px;padding:12px;background:#007aff;color:#fff;font-size:15px;font-weight:600;margin-top:4px;';
      }
    }

    function ensureShadowRoot() {
      if (shadow) {
        var curTarget = doc.body || doc.documentElement;
        if (curTarget && hostEl && hostEl.parentNode !== curTarget) {
          curTarget.appendChild(hostEl);
        }
        return shadow;
      }
      hostEl = doc.createElement('div');
      hostEl.id = '__safari_reborn_ui__';
      hostEl.style.cssText =
        'position:fixed;top:0;left:0;width:0;height:0;overflow:visible;z-index:2147483647;pointer-events:none;display:block;margin:0;padding:0;border:0;';
      shadow = hostEl.attachShadow ? hostEl.attachShadow({ mode: 'open' }) : hostEl;

      var style = doc.createElement('style');
      style.textContent = [
        '.backdrop { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.42); display: none; align-items: flex-end; justify-content: center; pointer-events: auto; font-family: -apple-system, BlinkMacSystemFont, sans-serif; -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }',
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
        '.fab { position: fixed; right: 10px; bottom: calc(74px + env(safe-area-inset-bottom, 0px)); width: 32px; height: 32px; border-radius: 16px; background: rgba(0,122,255,0.82); color: #fff; font-size: 15px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 10px rgba(0,0,0,0.22); pointer-events: auto; opacity: 0.45; transition: opacity 0.2s; -webkit-user-select: none; user-select: none; }',
        '.fab:active { opacity: 1; }',
        '.fab.hidden { display: none; }',
        '.pill { position: fixed; left: 50%; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); background: rgba(28,28,30,0.92); color: #fff; padding: 8px 14px; border-radius: 999px; font-size: 12px; font-weight: 500; font-family: -apple-system, sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,0.28); pointer-events: auto; display: none; align-items: center; gap: 8px; white-space: nowrap; max-width: 92vw; }',
        '.pill.show { display: inline-flex; }',
        '.pill-x { opacity: 0.7; padding-left: 4px; font-size: 14px; }'
      ].join('\n');
      shadow.appendChild(style);

      // Mount a tiny semi-transparent floating button so the user immediately sees the script is active & can tap once to open
      if (currentConfig.hideFab !== true) {
        var fab = doc.createElement('div');
        fab.className = 'fab';
        fab.title = 'SafariReborn';
        fab.textContent = '⚙';
        fab.addEventListener('click', function (e) {
          e.stopPropagation();
          openPanel();
        });
        shadow.appendChild(fab);
      }

      var mountHost = function () {
        var target = doc.body || doc.documentElement;
        if (target && hostEl.parentNode !== target) {
          target.appendChild(hostEl);
        }
        if (style.sheet === null) {
          shadowStyleBlocked = true;
          applyInlineFallbackStyles();
        }
      };
      mountHost();
      if (!doc.body && doc.addEventListener) {
        doc.addEventListener('DOMContentLoaded', mountHost, { once: true });
      }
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
              '<div class="title">SafariReborn 原生内核增强 v' + exactVer + '</div>' +
              '<div class="sub">' + (g.location.hostname || '本地页面') + ' · 内置 Rust (SWC + LightningCSS) 原生编译器</div>' +
            '</div>' +
            '<button class="close-btn" id="slfClose">关闭</button>' +
          '</div>' +
          '<div class="card">' +
            '<div class="row">' +
              '<div><div class="lbl">在此网站启用内核修复</div><div class="desc">如遇个别老站兼容冲突可单独关闭</div></div>' +
              '<input type="checkbox" id="slfEn" ' + (currentConfig.enabled !== false ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">CSS 全语法编译与软键盘错位修复</div><div class="desc">自动降级 @media范围 / color-mix / 嵌套 / @container</div></div>' +
              '<input type="checkbox" id="slfCss" ' + (currentConfig.fixCss !== false ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">强制深度转译此网站全部 JS</div><div class="desc">默认遇报错自动转译；若页面仍卡加载可手动强开</div></div>' +
              '<input type="checkbox" id="slfForceJs" ' + (currentConfig.forceTranspile === true ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">拦截此网站 ServiceWorker</div><div class="desc">修复离线缓存/后台线程新语法导致的无限转圈</div></div>' +
              '<input type="checkbox" id="slfBlockSw" ' + (currentConfig.blockServiceWorker === true ? 'checked' : '') + ' />' +
            '</div>' +
            '<div class="row">' +
              '<div><div class="lbl">隐藏右下角半透明 ⚙ 悬浮球</div><div class="desc">隐藏后仍可双击右下角或网址加 #slf-panel 呼出</div></div>' +
              '<input type="checkbox" id="slfHideFab" ' + (currentConfig.hideFab === true ? 'checked' : '') + ' />' +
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
      applyInlineFallbackStyles();

      root.getElementById('slfClose').addEventListener('click', function () {
        panelVisible = false;
        backdrop.classList.remove('open');
        applyInlineFallbackStyles();
      });

      root.getElementById('slfSave').addEventListener('click', function () {
        var en = root.getElementById('slfEn').checked;
        var css = root.getElementById('slfCss').checked;
        var forceJs = root.getElementById('slfForceJs').checked;
        var blockSw = root.getElementById('slfBlockSw').checked;
        var hideFab = root.getElementById('slfHideFab').checked;
        saveConfigAndReload({
          enabled: en,
          fixJs: true,
          fixCss: css,
          fixViewportAndKeyboard: css,
          forceTranspile: forceJs,
          blockServiceWorker: blockSw,
          hideFab: hideFab
        });
      });
    }

    function openPanel() {
      panelVisible = true;
      renderSheet();
    }

    function showErrorRescuePill() {
      if (pillDismissed || panelVisible) return;
      var errs = (report && report.errors) || [];
      var root = shadow;
      var existingPill = root && root.querySelector ? root.querySelector('.pill') : null;
      if (!errs.length) {
        if (existingPill) existingPill.classList.remove('show');
        return;
      }
      var hasSyntaxErr = errs.some(function (e) { return e.type === 'Syntax/RegExp'; });
      var bodyTextLen = doc.body && doc.body.innerText ? doc.body.innerText.trim().length : 0;
      if (!hasSyntaxErr && bodyTextLen > 120) return;

      root = ensureShadowRoot();
      var pill = root.querySelector('.pill');
      if (!pill) {
        pill = doc.createElement('div');
        pill.className = 'pill';
        pill.innerHTML =
          '<span id="slfPillMsg">⚠️ 捕获到网页脚本报错 · 点击开启深度转译急救</span>' +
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
      applyInlineFallbackStyles();
    }

    // Mount floating gear icon as soon as DOM is ready so user has a direct 1-tap entry
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', function () {
        ensureShadowRoot();
        checkHashTrigger();
      }, { once: true });
    } else {
      ensureShadowRoot();
      checkHashTrigger();
    }

    // Gesture 1: 3-finger tap OR bottom-right corner double-tap
    var lastCornerTap = 0;
    g.addEventListener(
      'touchstart',
      function (e) {
        if (!e || !e.touches) return;
        if (e.touches.length === 3) {
          openPanel();
          return;
        }
        if (e.touches.length === 1) {
          var t = e.touches[0];
          var w = g.innerWidth || 0;
          var h = g.innerHeight || 0;
          if (w > 0 && h > 0 && t.clientX > w - 70 && t.clientY > h - 120) {
            var now = Date.now();
            if (now - lastCornerTap < 380) {
              openPanel();
              lastCornerTap = 0;
            } else {
              lastCornerTap = now;
            }
          }
        }
      },
      { passive: true }
    );

    // Gesture 2: `#slf-panel` URL hash trigger
    function checkHashTrigger() {
      if (g.location.hash && g.location.hash.indexOf('slf-panel') !== -1) {
        openPanel();
      }
    }
    g.addEventListener('hashchange', checkHashTrigger);

    // Watch for white-screen errors or cleared errors after auto-rescue
    doc.addEventListener('__SafariLegacyFixReport__', function () {
      g.setTimeout(showErrorRescuePill, 400);
    });
    doc.addEventListener('__SafariLegacyFixPing__', function () {
      g.setTimeout(showErrorRescuePill, 150);
    });

    // Expose programmatic API for verification page & console
    g.__SafariReborn__ = {
      version: exactVer,
      report: report,
      config: currentConfig,
      openPanel: openPanel
    };
  }

  return { initUserscriptUi: initUserscriptUi };
});
