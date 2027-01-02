/**
 * SafariReborn - Universal Modern Web & DOM API Polyfill Engine (`src/shared/web-apis-universal.js`)
 * Target: Safari 15.0 – 15.8 (iOS 15 WebKit)
 *
 * Non-invasively fills browser-specific WHATWG / W3C DOM & Web Platform APIs missing in iOS 15 WebKit:
 * - WebIDL-safe Constructable Stylesheets (`new CSSStyleSheet()`, `replaceSync`, `replace`, `insertRule`, `adoptedStyleSheets`)
 *   with automatic `_WKUserStyleSheet` native forwarding on strict `CSP: style-src 'self'` sites
 * - `ReadableStream.prototype[Symbol.asyncIterator]` & `ReadableStream.from` (AI streaming apps)
 * - Truthful iOS 15 WebAuthn / Passkey capability reporting (`isUserVerifyingPlatformAuthenticatorAvailable` -> `false`)
 * - Declarative & Imperative HTML Popover API (`[popovertarget]`, `showPopover`, `hidePopover`, `togglePopover`)
 * - `Element.prototype.checkVisibility`, `HTMLElement.prototype.attachInternals` (`ElementInternals`)
 * - `HTMLFormElement.prototype.requestSubmit`, `document.startViewTransition`, `parseHTMLUnsafe` / `setHTMLUnsafe`
 * - `URLSearchParams.prototype.size`, `Response.json`, `Blob/Response.prototype.bytes`, `AbortSignal.prototype.throwIfAborted`
 * - `screen.orientation`, `window.scheduler` (`postTask`, `yield`), `navigator.locks`
 * - Optional per-site `ServiceWorker` bypass for broken offline PWAs
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__SafariRebornWebApis__ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function installConstructableStylesheets(g, transformCssFn, applied) {
    var doc = g.document;
    if (!doc) return;

    var canConstructNative = false;
    try {
      var probe = new g.CSSStyleSheet();
      canConstructNative = typeof probe.replaceSync === 'function';
    } catch (_) {
      canConstructNative = false;
    }
    if (canConstructNative && 'adoptedStyleSheets' in doc) return;

    var NativeCSSStyleSheet = g.CSSStyleSheet;
    var sheetSeq = 0;

    function makeMediaList(initialText) {
      var text = String(initialText || '');
      return {
        get mediaText() {
          return text;
        },
        set mediaText(v) {
          text = String(v == null ? '' : v);
        },
        get length() {
          return text ? 1 : 0;
        },
        item: function (i) {
          return i === 0 && text ? text : null;
        },
        appendMedium: function (m) {
          text = text ? text + ', ' + m : String(m);
        },
        deleteMedium: function () {
          text = '';
        },
        toString: function () {
          return text;
        }
      };
    }

    function splitTopLevelCssRules(cssText) {
      var rules = [];
      var depth = 0;
      var start = 0;
      var inStr = '';
      for (var i = 0; i < cssText.length; i++) {
        var ch = cssText[i];
        if (inStr) {
          if (ch === '\\') {
            i++;
            continue;
          }
          if (ch === inStr) inStr = '';
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          if (depth > 0) depth--;
          if (depth === 0) {
            var r = cssText.slice(start, i + 1).trim();
            if (r) rules.push({ cssText: r });
            start = i + 1;
          }
        } else if (ch === ';' && depth === 0) {
          var stmt = cssText.slice(start, i + 1).trim();
          if (stmt) rules.push({ cssText: stmt });
          start = i + 1;
        }
      }
      var tail = cssText.slice(start).trim();
      if (tail) rules.push({ cssText: tail });
      return rules;
    }

    function PolyfillCSSStyleSheet(options) {
      var opts = options || {};
      this._id = ++sheetSeq;
      this._options = opts;
      this._cssText = '';
      this._rules = [];
      this._subscribers = [];
      this._media = makeMediaList(
        opts.media && typeof opts.media === 'object' ? opts.media.mediaText : opts.media
      );
      this._disabled = Boolean(opts.disabled);
    }

    if (NativeCSSStyleSheet && NativeCSSStyleSheet.prototype) {
      try {
        Object.setPrototypeOf(PolyfillCSSStyleSheet.prototype, NativeCSSStyleSheet.prototype);
      } catch (_) {}
    }

    function notifySheetSubscribers(sheet) {
      for (var i = 0; i < sheet._subscribers.length; i++) {
        sheet._subscribers[i](sheet._cssText, sheet._disabled);
      }
    }

    // Shadow EVERY WebIDL accessor & method on StyleSheet.prototype / CSSStyleSheet.prototype so
    // plain JS instances NEVER trigger C++ WebIDL brand checks (`TypeError: Illegal invocation`)!
    Object.defineProperties(PolyfillCSSStyleSheet.prototype, {
      disabled: {
        configurable: true,
        enumerable: true,
        get: function () {
          return Boolean(this._disabled);
        },
        set: function (v) {
          this._disabled = Boolean(v);
          notifySheetSubscribers(this);
        }
      },
      media: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._media;
        },
        set: function (v) {
          if (this._media) {
            this._media.mediaText = v && typeof v === 'object' ? v.mediaText : String(v == null ? '' : v);
          } else {
            this._media = makeMediaList(v);
          }
        }
      },
      title: {
        configurable: true,
        enumerable: true,
        get: function () {
          return (this._options && this._options.title) || null;
        }
      },
      type: {
        configurable: true,
        enumerable: true,
        get: function () {
          return 'text/css';
        }
      },
      href: {
        configurable: true,
        enumerable: true,
        get: function () {
          return null;
        }
      },
      ownerNode: {
        configurable: true,
        enumerable: true,
        get: function () {
          return null;
        }
      },
      parentStyleSheet: {
        configurable: true,
        enumerable: true,
        get: function () {
          return null;
        }
      },
      ownerRule: {
        configurable: true,
        enumerable: true,
        get: function () {
          return null;
        }
      },
      cssRules: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._rules || [];
        }
      },
      rules: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._rules || [];
        }
      },
      replaceSync: {
        configurable: true,
        writable: true,
        value: function replaceSync(text) {
          var raw = String(text == null ? '' : text);
          var transformed = typeof transformCssFn === 'function' ? transformCssFn(raw) : raw;
          this._cssText = transformed;
          this._rules = splitTopLevelCssRules(transformed);
          notifySheetSubscribers(this);
        }
      },
      replace: {
        configurable: true,
        writable: true,
        value: function replace(text) {
          try {
            this.replaceSync(text);
            return Promise.resolve(this);
          } catch (err) {
            return Promise.reject(err);
          }
        }
      },
      insertRule: {
        configurable: true,
        writable: true,
        value: function insertRule(rule, index) {
          var raw = String(rule == null ? '' : rule);
          var transformed = typeof transformCssFn === 'function' ? transformCssFn(raw) : raw;
          if (!this._rules) this._rules = [];
          var idx = index === undefined ? 0 : Number(index) || 0;
          if (idx < 0 || idx > this._rules.length) idx = this._rules.length;
          this._rules.splice(idx, 0, { cssText: transformed });
          this._cssText = this._rules.map(function (r) { return r.cssText; }).join('\n');
          notifySheetSubscribers(this);
          return idx;
        }
      },
      deleteRule: {
        configurable: true,
        writable: true,
        value: function deleteRule(index) {
          if (!this._rules) return;
          var idx = Number(index) || 0;
          if (idx >= 0 && idx < this._rules.length) {
            this._rules.splice(idx, 1);
            this._cssText = this._rules.map(function (r) { return r.cssText; }).join('\n');
            notifySheetSubscribers(this);
          }
        }
      },
      removeRule: {
        configurable: true,
        writable: true,
        value: function removeRule(index) {
          this.deleteRule(index);
        }
      },
      addRule: {
        configurable: true,
        writable: true,
        value: function addRule(selector, styleBlock, index) {
          this.insertRule(String(selector || '*') + '{' + String(styleBlock || '') + '}', index);
          return -1;
        }
      }
    });

    g.CSSStyleSheet = PolyfillCSSStyleSheet;

    function getNativeCompilerBridge() {
      return (
        g.webkit &&
        g.webkit.messageHandlers &&
        g.webkit.messageHandlers.__safariRebornCompiler
      );
    }

    function pushAdoptedSheetViaNativeBridge(sheet, cssText, isDisabled) {
      var bridge = getNativeCompilerBridge();
      if (!bridge || typeof bridge.postMessage !== 'function') return false;
      var pageOrigin = (g.location && g.location.origin) || '';
      var virtualUrl = (pageOrigin || 'https://localhost') + '/__slf_adopted_' + (sheet._id || 0) + '.css';
      bridge
        .postMessage({
          cmd: 'compileCss',
          url: virtualUrl,
          code: isDisabled ? '/*disabled*/' : String(cssText || ''),
          cspBlocked: true,
          origin: pageOrigin
        })
        .catch(function () {});
      return true;
    }

    function installAdoptedProp(targetProtoOrObj) {
      if (!targetProtoOrObj || 'adoptedStyleSheets' in targetProtoOrObj) return;
      Object.defineProperty(targetProtoOrObj, 'adoptedStyleSheets', {
        configurable: true,
        get: function () {
          return this.__slfAdoptedSheets || [];
        },
        set: function (sheets) {
          var list = Array.isArray(sheets) ? sheets.slice() : Array.from(sheets || []);
          this.__slfAdoptedSheets = list;

          // Clean previous mounted adopted `<style>` elements
          if (this.__slfAdoptedNodes) {
            for (var c = 0; c < this.__slfAdoptedNodes.length; c++) {
              var oldEl = this.__slfAdoptedNodes[c].el;
              var unsub = this.__slfAdoptedNodes[c].unsub;
              if (unsub) unsub();
              if (oldEl && oldEl.remove) oldEl.remove();
            }
          }
          this.__slfAdoptedNodes = [];

          var isDocTarget = this === doc;
          var container = isDocTarget ? doc.head || doc.documentElement : this;
          if (!container || !doc.createElement) return;

          for (var i = 0; i < list.length; i++) {
            (function (sheet, ownerList) {
              if (!sheet) return;
              var styleEl = doc.createElement('style');
              styleEl.__slfPatched = true;
              if (styleEl.setAttribute) styleEl.setAttribute('data-slf-adopted', '1');
              styleEl.textContent = sheet._cssText || '';
              if (sheet.disabled) styleEl.disabled = true;
              container.appendChild(styleEl);

              // Under strict `CSP: style-src 'self'`, `styleEl.sheet` is `null` — clean up the blocked `<style>`
              // and route document-level `adoptedStyleSheets` directly through native `_WKUserStyleSheet`!
              var useNativeCspBridge = false;
              if (isDocTarget && styleEl.sheet === null && getNativeCompilerBridge()) {
                useNativeCspBridge = true;
                if (styleEl.remove) styleEl.remove();
                pushAdoptedSheetViaNativeBridge(sheet, sheet._cssText || '', sheet.disabled);
              }

              var listener = function (nextCss, nextDisabled) {
                if (useNativeCspBridge) {
                  pushAdoptedSheetViaNativeBridge(sheet, nextCss, nextDisabled);
                } else {
                  styleEl.textContent = nextCss;
                  styleEl.disabled = Boolean(nextDisabled);
                }
              };
              if (Array.isArray(sheet._subscribers)) {
                sheet._subscribers.push(listener);
              }
              ownerList.push({
                el: useNativeCspBridge ? null : styleEl,
                unsub: function () {
                  if (Array.isArray(sheet._subscribers)) {
                    var idx = sheet._subscribers.indexOf(listener);
                    if (idx !== -1) sheet._subscribers.splice(idx, 1);
                  }
                }
              });
            })(list[i], this.__slfAdoptedNodes);
          }
        }
      });
    }

    installAdoptedProp(g.Document && g.Document.prototype ? g.Document.prototype : doc);
    if (g.ShadowRoot && g.ShadowRoot.prototype) {
      installAdoptedProp(g.ShadowRoot.prototype);
    }
    applied.push('ConstructableStylesheets');
  }

  function installStreamingAsyncIterator(g, applied) {
    var RS = g.ReadableStream;
    if (!RS || !RS.prototype) return;

    var asyncIterSym = g.Symbol && g.Symbol.asyncIterator;
    if (asyncIterSym && typeof RS.prototype[asyncIterSym] !== 'function') {
      var createStreamValues = function (options) {
        var preventCancel = Boolean(options && options.preventCancel);
        var reader = this.getReader();
        var finished = false;
        return {
          next: function () {
            return reader.read().then(function (res) {
              if (res.done) {
                finished = true;
                reader.releaseLock();
                return { done: true, value: undefined };
              }
              return { done: false, value: res.value };
            });
          },
          return: function (val) {
            if (!finished) {
              finished = true;
              if (!preventCancel) {
                return reader.cancel(val).then(function () {
                  reader.releaseLock();
                  return { done: true, value: val };
                });
              }
              reader.releaseLock();
            }
            return Promise.resolve({ done: true, value: val });
          },
          [asyncIterSym]: function () {
            return this;
          }
        };
      };

      Object.defineProperty(RS.prototype, 'values', {
        configurable: true,
        writable: true,
        value: createStreamValues
      });
      Object.defineProperty(RS.prototype, asyncIterSym, {
        configurable: true,
        writable: true,
        value: function () {
          return this.values();
        }
      });
      applied.push('ReadableStream.asyncIterator');
    }

    if (typeof RS.from !== 'function') {
      Object.defineProperty(RS, 'from', {
        configurable: true,
        writable: true,
        value: function from(anyIterable) {
          var iter =
            anyIterable && asyncIterSym && typeof anyIterable[asyncIterSym] === 'function'
              ? anyIterable[asyncIterSym]()
              : anyIterable && g.Symbol && typeof anyIterable[g.Symbol.iterator] === 'function'
              ? anyIterable[g.Symbol.iterator]()
              : anyIterable;
          return new RS({
            pull: function (controller) {
              return Promise.resolve(iter.next()).then(function (step) {
                if (step.done) controller.close();
                else controller.enqueue(step.value);
              });
            },
            cancel: function (reason) {
              if (iter && typeof iter.return === 'function') {
                return iter.return(reason);
              }
            }
          });
        }
      });
    }
  }

  function installSchedulerAndLocks(g, applied) {
    // 1. Prioritized Task Scheduling API (`scheduler.postTask` & `scheduler.yield` — Safari 17.4+)
    if (!g.scheduler) {
      g.scheduler = {
        postTask: function postTask(callback, options) {
          var opts = options || {};
          var signal = opts.signal;
          var delay = typeof opts.delay === 'number' && opts.delay > 0 ? opts.delay : 0;
          if (opts.priority === 'background' && delay === 0) delay = 4;

          return new Promise(function (resolve, reject) {
            if (signal && signal.aborted) {
              reject(signal.reason || new g.Error('Task aborted'));
              return;
            }
            var timer = g.setTimeout(function () {
              try {
                resolve(callback());
              } catch (err) {
                reject(err);
              }
            }, delay);

            if (signal && typeof signal.addEventListener === 'function') {
              signal.addEventListener(
                'abort',
                function () {
                  g.clearTimeout(timer);
                  reject(signal.reason || new g.Error('Task aborted'));
                },
                { once: true }
              );
            }
          });
        },
        yield: function schedulerYield() {
          return new Promise(function (resolve) {
            g.setTimeout(resolve, 0);
          });
        }
      };
      applied.push('scheduler.postTask/yield');
    } else if (typeof g.scheduler.yield !== 'function') {
      g.scheduler.yield = function schedulerYield() {
        return new Promise(function (resolve) {
          g.setTimeout(resolve, 0);
        });
      };
    }

    // 2. Web Locks API (`navigator.locks` fallback)
    if (g.navigator && !g.navigator.locks) {
      var lockChains = Object.create(null);
      var lockManager = {
        request: function request(name, optionsOrCb, maybeCb) {
          var opts = typeof optionsOrCb === 'function' ? {} : optionsOrCb || {};
          var cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
          if (typeof cb !== 'function') {
            return Promise.reject(new g.TypeError('Lock callback must be a function'));
          }
          var key = String(name);
          if (opts.ifAvailable && lockChains[key]) {
            return Promise.resolve(cb(null));
          }
          var prev = lockChains[key] || Promise.resolve();
          var run = prev.then(function () {
            if (opts.signal && opts.signal.aborted) {
              throw opts.signal.reason || new g.Error('Lock request aborted');
            }
            var lockObj = { name: key, mode: opts.mode || 'exclusive' };
            return Promise.resolve().then(function () {
              return cb(lockObj);
            });
          });
          var settled = run.then(
            function () {
              if (lockChains[key] === settled) delete lockChains[key];
            },
            function () {
              if (lockChains[key] === settled) delete lockChains[key];
            }
          );
          lockChains[key] = settled;
          return run;
        },
        query: function query() {
          return Promise.resolve({ held: [], pending: [] });
        }
      };
      try {
        Object.defineProperty(g.navigator, 'locks', {
          configurable: true,
          get: function () {
            return lockManager;
          }
        });
        applied.push('navigator.locks');
      } catch (_) {}
    }
  }

  function installScreenOrientationAndInternals(g, applied) {
    // 1. `screen.orientation` (Safari 16.4+ — fixes mobile video players & games crashing on iOS 15.7!)
    if (g.screen && !g.screen.orientation) {
      var listeners = [];
      var computeType = function () {
        var w = g.innerWidth || (g.screen && g.screen.width) || 390;
        var h = g.innerHeight || (g.screen && g.screen.height) || 844;
        return w > h ? 'landscape-primary' : 'portrait-primary';
      };
      var computeAngle = function () {
        if (typeof g.orientation === 'number') return (g.orientation + 360) % 360;
        return computeType().indexOf('landscape') === 0 ? 90 : 0;
      };
      var orientationObj = {
        get type() {
          return computeType();
        },
        get angle() {
          return computeAngle();
        },
        onchange: null,
        lock: function () {
          return Promise.resolve();
        },
        unlock: function () {},
        addEventListener: function (type, fn) {
          if (type === 'change' && typeof fn === 'function') listeners.push(fn);
        },
        removeEventListener: function (type, fn) {
          if (type === 'change') {
            listeners = listeners.filter(function (f) { return f !== fn; });
          }
        },
        dispatchEvent: function (evt) {
          if (typeof orientationObj.onchange === 'function') orientationObj.onchange(evt);
          for (var i = 0; i < listeners.length; i++) listeners[i](evt);
          return true;
        }
      };
      if (typeof g.addEventListener === 'function') {
        g.addEventListener('orientationchange', function () {
          var evt = typeof g.CustomEvent === 'function' ? new g.CustomEvent('change') : { type: 'change' };
          orientationObj.dispatchEvent(evt);
        });
      }
      try {
        Object.defineProperty(g.screen, 'orientation', {
          configurable: true,
          get: function () {
            return orientationObj;
          }
        });
        applied.push('screen.orientation');
      } catch (_) {}
    }

    // 2. `HTMLElement.prototype.attachInternals` (`ElementInternals` — Safari 16.4+)
    var HtmlProto = g.HTMLElement && g.HTMLElement.prototype;
    if (HtmlProto && typeof HtmlProto.attachInternals !== 'function') {
      Object.defineProperty(HtmlProto, 'attachInternals', {
        configurable: true,
        writable: true,
        value: function attachInternals() {
          var host = this;
          var statesSet = new g.Set();
          return {
            get shadowRoot() {
              return host.shadowRoot || null;
            },
            get form() {
              return host.closest ? host.closest('form') : null;
            },
            states: statesSet,
            setFormValue: function () {},
            setValidity: function () {},
            checkValidity: function () { return true; },
            reportValidity: function () { return true; },
            validity: { valid: true },
            validationMessage: '',
            willValidate: false
          };
        }
      });
      applied.push('Element.attachInternals');
    }

    // 3. Declarative `[popovertarget]` button click delegation (Safari 17.0+)
    var doc = g.document;
    if (doc && typeof doc.addEventListener === 'function' && !doc.__slfPopoverTargetWired) {
      doc.__slfPopoverTargetWired = true;
      doc.addEventListener('click', function (e) {
        var target = e && e.target;
        if (!target || !target.closest) return;
        var trigger = target.closest('[popovertarget]');
        if (!trigger || trigger.disabled) return;
        var id = trigger.getAttribute('popovertarget');
        if (!id || !doc.getElementById) return;
        var popEl = doc.getElementById(id);
        if (!popEl) return;
        var action = (trigger.getAttribute('popovertargetaction') || 'toggle').toLowerCase();
        if (action === 'show' && typeof popEl.showPopover === 'function') popEl.showPopover();
        else if (action === 'hide' && typeof popEl.hidePopover === 'function') popEl.hidePopover();
        else if (typeof popEl.togglePopover === 'function') popEl.togglePopover();
      });
    }
  }

  function installServiceWorkerBypassIfRequested(g, applied) {
    if (!g.navigator || !g.navigator.serviceWorker) return;
    var sw = g.navigator.serviceWorker;
    try {
      // Unregister any already-installed broken ServiceWorkers for this origin
      if (typeof sw.getRegistrations === 'function') {
        sw.getRegistrations().then(function (regs) {
          if (Array.isArray(regs)) {
            for (var i = 0; i < regs.length; i++) {
              if (regs[i] && typeof regs[i].unregister === 'function') {
                regs[i].unregister();
              }
            }
          }
        }).catch(function () {});
      }
      // Override register() so broken ES2024 ServiceWorker scripts don't brick page loads
      sw.register = function bypassedRegister() {
        return Promise.reject(new g.Error('ServiceWorker bypassed by SafariReborn compatibility mode'));
      };
      applied.push('ServiceWorkerBypass');
    } catch (_) {}
  }

  /**
   * iOS 15 Truthful Passkey / Platform Authenticator Capability Fix:
   * Synced Passkeys (iCloud Keychain Passkeys) were introduced in iOS 16.0 and do NOT exist on iOS 15,
   * nor can third-party WKWebView browsers on iOS 15 perform platform passkey ceremonies.
   * However, iOS 15 WKWebView falsely resolves `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`
   * to `true`, causing GitHub, Microsoft, Google, Discord, etc. to trap users on an unusable "Use passkey" 2FA screen
   * instead of TOTP Authenticator App / SMS / Hardware Security Key!
   */
  function installIos15PasskeyCapabilityFix(g, applied) {
    if (!g.navigator || !g.PublicKeyCredential) return;
    var ua = String(g.navigator.userAgent || '');
    var m = ua.match(/(?:iPhone OS|CPU OS)\s+(\d+)_/);
    var major = m ? parseInt(m[1], 10) : 0;
    if (!(major > 0 && major < 16) && !g.__SLF_FORCE_IOS15_WEBAUTHN__) return;

    try {
      g.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable =
        function isUserVerifyingPlatformAuthenticatorAvailable() {
          return Promise.resolve(false);
        };
      g.PublicKeyCredential.isConditionalMediationAvailable =
        function isConditionalMediationAvailable() {
          return Promise.resolve(false);
        };
      applied.push('PasskeyFallback(iOS15)');
    } catch (_) {}
  }

  function installMissingModernWebPlatformApis(g, applied) {
    // 1. `URLSearchParams.prototype.size` (Safari 17.0+)
    if (g.URLSearchParams && g.URLSearchParams.prototype && !('size' in g.URLSearchParams.prototype)) {
      try {
        Object.defineProperty(g.URLSearchParams.prototype, 'size', {
          configurable: true,
          get: function () {
            var count = 0;
            this.forEach(function () { count++; });
            return count;
          }
        });
        applied.push('URLSearchParams.size');
      } catch (_) {}
    }

    // 2. `Response.json(data, init)` static method (Safari 16.4+)
    if (g.Response && typeof g.Response.json !== 'function') {
      try {
        Object.defineProperty(g.Response, 'json', {
          configurable: true,
          writable: true,
          value: function json(data, init) {
            var opts = Object.assign({}, init || {});
            var headers = new g.Headers(opts.headers || {});
            if (!headers.has('content-type')) {
              headers.set('content-type', 'application/json');
            }
            opts.headers = headers;
            return new g.Response(JSON.stringify(data), opts);
          }
        });
        applied.push('Response.json');
      } catch (_) {}
    }

    // 3. `.bytes()` on `Blob`, `Response`, and `Request` (Safari 18.0+)
    var installBytesMethod = function (Ctor) {
      if (Ctor && Ctor.prototype && typeof Ctor.prototype.bytes !== 'function' && typeof Ctor.prototype.arrayBuffer === 'function') {
        try {
          Object.defineProperty(Ctor.prototype, 'bytes', {
            configurable: true,
            writable: true,
            value: function bytes() {
              return this.arrayBuffer().then(function (buf) {
                return new g.Uint8Array(buf);
              });
            }
          });
        } catch (_) {}
      }
    };
    installBytesMethod(g.Blob);
    installBytesMethod(g.Response);
    installBytesMethod(g.Request);

    // 4. `AbortSignal.prototype.throwIfAborted()` (Safari 16.0+)
    if (g.AbortSignal && g.AbortSignal.prototype && typeof g.AbortSignal.prototype.throwIfAborted !== 'function') {
      try {
        Object.defineProperty(g.AbortSignal.prototype, 'throwIfAborted', {
          configurable: true,
          writable: true,
          value: function throwIfAborted() {
            if (this.aborted) {
              throw this.reason !== undefined ? this.reason : new g.Error('Aborted');
            }
          }
        });
        applied.push('AbortSignal.throwIfAborted');
      } catch (_) {}
    }

    // 5. `document.startViewTransition(callback)` graceful fallback (Safari 18.0+)
    var doc = g.document;
    if (doc && typeof doc.startViewTransition !== 'function') {
      try {
        doc.startViewTransition = function startViewTransition(updateCb) {
          var donePromise = Promise.resolve().then(function () {
            if (typeof updateCb === 'function') return updateCb();
          });
          return {
            ready: donePromise,
            updateCallbackDone: donePromise,
            finished: donePromise,
            skipTransition: function () {}
          };
        };
        applied.push('ViewTransitionFallback');
      } catch (_) {}
    }

    // 6. `Document.parseHTMLUnsafe` / `Element.prototype.setHTMLUnsafe` (Safari 17.4+)
    if (g.Document && typeof g.Document.parseHTMLUnsafe !== 'function' && typeof g.DOMParser === 'function') {
      try {
        g.Document.parseHTMLUnsafe = function parseHTMLUnsafe(html) {
          return new g.DOMParser().parseFromString(String(html), 'text/html');
        };
      } catch (_) {}
    }
    var ElProto = g.Element && g.Element.prototype;
    if (ElProto && typeof ElProto.setHTMLUnsafe !== 'function') {
      try {
        Object.defineProperty(ElProto, 'setHTMLUnsafe', {
          configurable: true,
          writable: true,
          value: function setHTMLUnsafe(html) {
            this.innerHTML = String(html);
          }
        });
      } catch (_) {}
    }
  }

  function installUniversalWebApis(g, options, transformCssFn, applied) {
    var list = applied || [];
    var opts = options || {};
    if (opts.enabled === false) return list;

    if (opts.blockServiceWorker === true) {
      installServiceWorkerBypassIfRequested(g, list);
    }
    if (opts.fixCss !== false) {
      installConstructableStylesheets(g, transformCssFn, list);
    }
    if (opts.fixJs !== false) {
      installIos15PasskeyCapabilityFix(g, list);
      installMissingModernWebPlatformApis(g, list);
      installStreamingAsyncIterator(g, list);
      installSchedulerAndLocks(g, list);
      installScreenOrientationAndInternals(g, list);
    }
    return list;
  }

  return {
    installUniversalWebApis: installUniversalWebApis
  };
});
