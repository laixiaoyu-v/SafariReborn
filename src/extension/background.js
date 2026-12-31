/* global browser, chrome */
(function () {
  'use strict';

  var ext = typeof browser !== 'undefined' ? browser : chrome;

  var DEFAULT_GLOBAL_SETTINGS = {
    enabled: true,
    fixJs: true,
    fixCss: true,
    fixViewportAndKeyboard: true,
    globalSpoofUa: false,
    disabledHosts: {},
    spoofUaHosts: {}
  };

  // Per-tab diagnostics cache in memory
  var tabReports = {};

  function getSettings(callback) {
    ext.storage.local.get(DEFAULT_GLOBAL_SETTINGS, function (items) {
      callback(items || DEFAULT_GLOBAL_SETTINGS);
    });
  }

  function updateBadgeForTab(tabId, report) {
    if (!tabId || !ext.browserAction) return;
    try {
      if (!report || !report.installed) {
        ext.browserAction.setBadgeText({ tabId: tabId, text: 'OFF' });
        ext.browserAction.setBadgeBackgroundColor({ tabId: tabId, color: '#8e8e93' });
      } else if (report.errors && report.errors.length > 0) {
        ext.browserAction.setBadgeText({ tabId: tabId, text: '!' });
        ext.browserAction.setBadgeBackgroundColor({ tabId: tabId, color: '#ff3b30' });
      } else {
        ext.browserAction.setBadgeText({ tabId: tabId, text: '' });
      }
    } catch (_) {}
  }

  ext.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'SLF_REPORT' && sender && sender.tab && sender.tab.id) {
      var tabId = sender.tab.id;
      tabReports[tabId] = msg.report;
      updateBadgeForTab(tabId, msg.report);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'SLF_GET_TAB_STATE') {
      getSettings(function (settings) {
        var report = msg.tabId ? tabReports[msg.tabId] || null : null;
        sendResponse({
          settings: settings,
          report: report
        });
      });
      return true;
    }

    if (msg.type === 'SLF_SAVE_SETTINGS') {
      ext.storage.local.set(msg.patch || {}, function () {
        getSettings(function (updated) {
          sendResponse({ ok: true, settings: updated });
        });
      });
      return true;
    }

    return false;
  });

  if (ext.tabs && ext.tabs.onRemoved) {
    ext.tabs.onRemoved.addListener(function (tabId) {
      delete tabReports[tabId];
    });
  }
})();
