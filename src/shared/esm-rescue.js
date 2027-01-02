/**
 * SafariReborn - ES Module & Safari 16.4+ Syntax Rescue Coordinator (`src/shared/esm-rescue.js`)
 *
 * Coordinates modern JS / ES Module compatibility on iOS 15 WebKit:
 * 1. Offloads multi-megabyte JS & ESM AST compilation (`<script type="importmap">`, `class { static {} }`,
 *    regex lookbehinds `(?<=...)` / `(?<!...)`, `/v` flag, inline modifiers `(?i:...)`, JSON import attributes)
 *    to the embedded ARM64 Rust `SWC` compiler via `__safariRebornCompiler` on background GCD threads.
 * 2. Registers compiled ESM factories directly in `WKContentWorld.pageWorld` via WebKit C++ `evaluateJavaScript:`,
 *    bypassing strict `script-src 'self'` and `'unsafe-eval'` CSP while sharing 100% of page globals & Custom Elements.
 * 3. Implements spec-compliant ES Module namespace objects (omitting CJS `__esModule` for Vite/Rolldown interop),
 *    `import.meta.url` + `import.meta.resolve`, dynamic Turbo/SPA `<script>` observation, and late
 *    `DOMContentLoaded` / `readystatechange` / `window.load` lifecycle event replay.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__SafariRebornEsmRescue__ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function supportsNativeImportMapAndStaticBlocks() {
    var hasStaticBlock = false;
    try {
      // eslint-disable-next-line no-new-func
      new Function('return class { static {} }')();
      hasStaticBlock = true;
    } catch (_) {
      hasStaticBlock = false;
    }
    var hasImportMap =
      typeof HTMLScriptElement !== 'undefined' &&
      typeof HTMLScriptElement.supports === 'function' &&
      HTMLScriptElement.supports('importmap');
    return hasStaticBlock && hasImportMap;
  }

  /**
   * Counts unescaped capturing groups `(...)` (excluding `(?:`, `(?=`, `(?!`, `(?<=`, `(?<!`, `(?i:`)
   * inside a removed lookbehind so we can emit empty `()` placeholders and preserve `\1` / `match[1]` indices!
   */
  function countCapturingGroupsInSlice(slice) {
    var count = 0;
    var inClass = false;
    for (var i = 0; i < slice.length; i++) {
      var c = slice[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']' && inClass) inClass = false;
      else if (!inClass && c === '(') {
        if (slice[i + 1] !== '?') {
          count++;
        } else if (slice[i + 2] === '<' && slice[i + 3] !== '=' && slice[i + 3] !== '!') {
          // Named capturing group `(?<name>...)`
          count++;
        }
      }
    }
    return count;
  }

  function isAlternationBoundaryBefore(str) {
    if (!str) return true;
    var last = str[str.length - 1];
    if (last === '|') return true;
    if (last === '(') return true;
    if (last === ':' && str.length >= 3 && str.slice(-3) === '(?:') return true;
    return false;
  }

  function isAlternationBoundaryAfter(pattern, pos) {
    if (pos >= pattern.length) return true;
    var ch = pattern[pos];
    return ch === '|' || ch === ')';
  }

  /**
   * Strips lookbehind assertions `(?<=...)` / `(?<!...)` and ES2025 inline modifiers `(?i:...)`
   * inside a regex pattern string so Safari < 16.4 does not throw `SyntaxError`:
   * - Preserves capturing group indices via empty `()` placeholders when groups existed inside `(?<=(...))`
   * - Replaces standalone alternation-branch lookbehinds (e.g. `\b|(?<=_)`) with impossible match `(?!x)x`
   *   instead of `""`, preventing `RegExp("a|", "g")` from matching empty strings everywhere and hanging loops!
   */
  function sanitizeLookbehindPattern(pattern) {
    if (
      typeof pattern !== 'string' ||
      (pattern.indexOf('(?<') === -1 && !/\(\?[ims-]+:/.test(pattern))
    ) {
      return pattern;
    }
    var out = '';
    var i = 0;
    var len = pattern.length;
    var inCharClass = false;

    while (i < len) {
      var ch = pattern[i];
      if (ch === '\\') {
        out += pattern.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '[') {
        inCharClass = true;
        out += ch;
        i++;
        continue;
      }
      if (ch === ']' && inCharClass) {
        inCharClass = false;
        out += ch;
        i++;
        continue;
      }
      if (
        !inCharClass &&
        ch === '(' &&
        pattern[i + 1] === '?' &&
        /^[ims-]+:/.test(pattern.slice(i + 2, i + 10))
      ) {
        var colonOffset = pattern.indexOf(':', i + 2);
        out += '(?:';
        i = colonOffset + 1;
        continue;
      }
      if (
        !inCharClass &&
        ch === '(' &&
        pattern[i + 1] === '?' &&
        pattern[i + 2] === '<' &&
        (pattern[i + 3] === '=' || pattern[i + 3] === '!')
      ) {
        var depth = 1;
        var j = i + 4;
        var innerClass = false;
        while (j < len && depth > 0) {
          var cj = pattern[j];
          if (cj === '\\') {
            j += 2;
            continue;
          }
          if (cj === '[') innerClass = true;
          else if (cj === ']' && innerClass) innerClass = false;
          else if (!innerClass) {
            if (cj === '(') depth++;
            else if (cj === ')') depth--;
          }
          j++;
        }
        var innerLookbehind = pattern.slice(i + 4, j - 1);
        var capCount = countCapturingGroupsInSlice(innerLookbehind);
        var capPlaceholders = capCount > 0 ? '()'.repeat(capCount) : '';
        var standaloneBranch =
          isAlternationBoundaryBefore(out) && isAlternationBoundaryAfter(pattern, j);
        out += standaloneBranch ? '(?!x)x' + capPlaceholders : capPlaceholders;
        i = j;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  /**
   * Wraps `globalObj.RegExp` so runtime `new RegExp("(?<!foo)bar")` calls (like GitHub's bot UA detector)
   * never crash with `SyntaxError` on Safari 15.x.
   */
  function installSafeRegExpWrapper(g) {
    var NativeRegExp = g.RegExp;
    if (!NativeRegExp || NativeRegExp.__slfWrapped) return false;
    var supportsLookbehind = false;
    try {
      new NativeRegExp('(?<=a)b');
      supportsLookbehind = true;
    } catch (_) {}
    if (supportsLookbehind) return false;

    function SafeRegExp(pattern, flags) {
      var isNew = this instanceof SafeRegExp;
      var safeFlags =
        typeof flags === 'string' && flags.indexOf('v') !== -1
          ? flags.replace(/v/g, 'u')
          : flags;
      try {
        return isNew
          ? safeFlags !== undefined
            ? new NativeRegExp(pattern, safeFlags)
            : new NativeRegExp(pattern)
          : safeFlags !== undefined
          ? NativeRegExp(pattern, safeFlags)
          : NativeRegExp(pattern);
      } catch (err) {
        if (typeof pattern === 'string' && (pattern.indexOf('(?<') !== -1 || /\(\?[ims-]+:/.test(pattern))) {
          var cleaned = sanitizeLookbehindPattern(pattern);
          return isNew
            ? safeFlags !== undefined
              ? new NativeRegExp(cleaned, safeFlags)
              : new NativeRegExp(cleaned)
            : safeFlags !== undefined
            ? NativeRegExp(cleaned, safeFlags)
            : NativeRegExp(cleaned);
        }
        throw err;
      }
    }
    SafeRegExp.prototype = NativeRegExp.prototype;
    SafeRegExp.__slfWrapped = true;
    try {
      Object.setPrototypeOf(SafeRegExp, NativeRegExp);
    } catch (_) {}
    if (NativeRegExp.escape) SafeRegExp.escape = NativeRegExp.escape;
    g.RegExp = SafeRegExp;
    return true;
  }

  /**
   * Install missing interactive DOM APIs used by GitHub Primer React & modern web apps on iOS 15.7:
   * - `Element.prototype.checkVisibility` (Safari 17.4+ -> used by focus traps, menus, dialogs!)
   * - `HTMLElement.prototype.showPopover / hidePopover / togglePopover` (Safari 17.0+ -> dropdowns & tooltips!)
   * - `HTMLDialogElement` (`showModal` / `show` / `close`) (Safari 15.4+, fallback for 15.0-15.3)
   * - `HTMLFormElement.prototype.requestSubmit` (Safari 16.0+ -> form buttons!)
   */
  function installInteractiveDomPolyfills(g, applied) {
    var ElProto = g.Element && g.Element.prototype;
    var HtmlElProto = g.HTMLElement && g.HTMLElement.prototype;
    var FormProto = g.HTMLFormElement && g.HTMLFormElement.prototype;

    // 1. Element.prototype.checkVisibility (Safari 17.4+ — HUGE cause of dead menus/buttons in Primer React!)
    if (ElProto && typeof ElProto.checkVisibility !== 'function') {
      Object.defineProperty(ElProto, 'checkVisibility', {
        configurable: true,
        writable: true,
        enumerable: false,
        value: function checkVisibility(options) {
          if (!this.isConnected) return false;
          var style = g.getComputedStyle ? g.getComputedStyle(this) : null;
          if (style) {
            if (style.display === 'none') return false;
            if (options && options.checkVisibilityCSS && style.visibility !== 'visible') return false;
            if (options && options.visibilityProperty && style.visibility !== 'visible') return false;
            if (options && (options.checkOpacity || options.opacityProperty) && parseFloat(style.opacity) === 0) {
              return false;
            }
          }
          var rect = this.getBoundingClientRect ? this.getBoundingClientRect() : null;
          if (rect && rect.width === 0 && rect.height === 0 && style && style.display === 'contents') {
            return true;
          }
          return Boolean(this.offsetWidth || this.offsetHeight || (rect && (rect.width > 0 || rect.height > 0)));
        }
      });
      if (applied) applied.push('Element.checkVisibility');
    }

    // 1b. Isolated-world Web Components (`customElements.define`) fallback!
    // ONLY activate in isolated worlds (`g.__SAFARI_REBORN_DYLIB_ISOLATED__ === true`) — in `pageWorld`,
    // WebKit C++'s native `CustomElementRegistry` and `HTMLElement` already work 100% natively!
    if (g.__SAFARI_REBORN_DYLIB_ISOLATED__ && g.customElements && g.document) {
      var ce = g.customElements;
      if (!ce.__slfPatched) {
        ce.__slfPatched = true;
        var origDefine = typeof ce.define === 'function' ? ce.define.bind(ce) : null;
        var origGet = typeof ce.get === 'function' ? ce.get.bind(ce) : null;
        var origWhenDefined = typeof ce.whenDefined === 'function' ? ce.whenDefined.bind(ce) : null;

        // Intercept `HTMLElement` super() call so upgrading an existing DOM node initializes
        // ALL ES2022 class fields and private `#fields` (critical for GitHub `<react-app>` & `<react-partial>`)!
        var NativeHTMLElement = g.HTMLElement;
        var activeUpgradeNode = null;
        if (typeof NativeHTMLElement === 'function' && typeof g.Reflect === 'object' && g.Reflect.construct) {
          try {
            var ShimmedHTMLElement = function HTMLElement() {
              if (activeUpgradeNode) {
                var targetNode = activeUpgradeNode;
                activeUpgradeNode = null;
                Object.setPrototypeOf(targetNode, new.target.prototype);
                return targetNode;
              }
              return g.Reflect.construct(NativeHTMLElement, arguments, new.target);
            };
            ShimmedHTMLElement.prototype = NativeHTMLElement.prototype;
            Object.setPrototypeOf(ShimmedHTMLElement, NativeHTMLElement);
            NativeHTMLElement.prototype.constructor = ShimmedHTMLElement;
            g.HTMLElement = ShimmedHTMLElement;
          } catch (_) {}
        }

        var fallbackDefs = Object.create(null);
        var fallbackResolvers = Object.create(null);
        var observerStarted = false;

        var notifyConnectedIfNeeded = function (node) {
          if (!node || !node.__slfCeUpgraded || node.__slfCeConnected) return;
          if (node.isConnected && typeof node.connectedCallback === 'function') {
            node.__slfCeConnected = true;
            try {
              node.connectedCallback();
            } catch (err) {
              if (g.console && g.console.error) g.console.error('[SLF CustomElement]', err);
            }
          }
        };

        var upgradeSingleNode = function (node, Ctor) {
          if (!node) return;
          if (node instanceof Ctor) {
            node.__slfCeUpgraded = true;
            notifyConnectedIfNeeded(node);
            return;
          }
          if (node.__slfCeUpgraded) {
            notifyConnectedIfNeeded(node);
            return;
          }
          node.__slfCeUpgraded = true;
          try {
            activeUpgradeNode = node;
            new Ctor();
          } catch (_) {
            activeUpgradeNode = null;
            try {
              Object.setPrototypeOf(node, Ctor.prototype);
            } catch (_e) {
              return;
            }
          } finally {
            activeUpgradeNode = null;
          }
          try {
            var obsAttrs = Ctor.observedAttributes;
            if (Array.isArray(obsAttrs) && typeof node.attributeChangedCallback === 'function') {
              for (var a = 0; a < obsAttrs.length; a++) {
                var attrName = obsAttrs[a];
                if (node.hasAttribute && node.hasAttribute(attrName)) {
                  node.attributeChangedCallback(attrName, null, node.getAttribute(attrName));
                }
              }
            }
          } catch (_) {}
          notifyConnectedIfNeeded(node);
        };

        var upgradeMatchingInSubtree = function (rootNode, tagName, Ctor) {
          if (!rootNode) return;
          if (rootNode.nodeType === 1 && rootNode.tagName && rootNode.tagName.toLowerCase() === tagName) {
            upgradeSingleNode(rootNode, Ctor);
          }
          if (rootNode.querySelectorAll) {
            var list = rootNode.querySelectorAll(tagName);
            for (var i = 0; i < list.length; i++) {
              upgradeSingleNode(list[i], Ctor);
            }
          }
        };

        var upgradeAllRegisteredInSubtree = function (rootNode) {
          if (!rootNode || rootNode.nodeType !== 1) return;
          var names = Object.keys(fallbackDefs);
          if (!names.length) return;
          var low = rootNode.tagName ? rootNode.tagName.toLowerCase() : '';
          if (fallbackDefs[low]) upgradeSingleNode(rootNode, fallbackDefs[low]);
          if (rootNode.querySelectorAll) {
            for (var k = 0; k < names.length; k++) {
              var tName = names[k];
              var inner = rootNode.querySelectorAll(tName);
              for (var m = 0; m < inner.length; m++) {
                upgradeSingleNode(inner[m], fallbackDefs[tName]);
              }
            }
          }
        };

        if (typeof g.document.createElement === 'function' && !g.document.createElement.__slfCeWrapped) {
          var origCreateEl = g.document.createElement.bind(g.document);
          var wrappedCreateEl = function createElement(tagName, options) {
            var el = arguments.length > 1 ? origCreateEl(tagName, options) : origCreateEl(tagName);
            var key = String(tagName || '').toLowerCase();
            if (el && fallbackDefs[key]) {
              upgradeSingleNode(el, fallbackDefs[key]);
            }
            return el;
          };
          wrappedCreateEl.__slfCeWrapped = true;
          try {
            g.document.createElement = wrappedCreateEl;
          } catch (_) {}
        }

        if (g.Node && g.Node.prototype && typeof g.Node.prototype.cloneNode === 'function' && !g.Node.prototype.cloneNode.__slfCeWrapped) {
          var origCloneNode = g.Node.prototype.cloneNode;
          var wrappedCloneNode = function cloneNode(deep) {
            var cloned = origCloneNode.call(this, deep);
            if (cloned && cloned.nodeType === 1) {
              upgradeAllRegisteredInSubtree(cloned);
            }
            return cloned;
          };
          wrappedCloneNode.__slfCeWrapped = true;
          try {
            g.Node.prototype.cloneNode = wrappedCloneNode;
          } catch (_) {}
        }

        var ensureCeMutationObserver = function () {
          if (observerStarted || typeof g.MutationObserver !== 'function' || !g.document.documentElement) return;
          observerStarted = true;
          var mo = new g.MutationObserver(function (mutations) {
            if (!Object.keys(fallbackDefs).length) return;
            for (var i = 0; i < mutations.length; i++) {
              var added = mutations[i].addedNodes;
              if (!added) continue;
              for (var j = 0; j < added.length; j++) {
                var n = added[j];
                if (n && n.nodeType === 1) {
                  upgradeAllRegisteredInSubtree(n);
                }
              }
            }
          });
          mo.observe(g.document.documentElement, { childList: true, subtree: true });
        };

        ce.define = function define(name, Ctor, options) {
          var tagName = String(name).toLowerCase();
          var inIsolatedWorld = Boolean(g.__SAFARI_REBORN_DYLIB_ISOLATED__);
          var nativeConfirmed = false;

          if (origDefine && !inIsolatedWorld) {
            try {
              origDefine(tagName, Ctor, options);
              var probe = g.document.querySelector ? g.document.querySelector(tagName) : null;
              if (probe && probe instanceof Ctor) {
                nativeConfirmed = true;
              }
            } catch (_) {
              nativeConfirmed = false;
            }
          }

          if (!nativeConfirmed) {
            fallbackDefs[tagName] = Ctor;
            ensureCeMutationObserver();
            upgradeMatchingInSubtree(g.document, tagName, Ctor);
            if (fallbackResolvers[tagName]) {
              for (var r = 0; r < fallbackResolvers[tagName].length; r++) {
                fallbackResolvers[tagName][r](Ctor);
              }
              delete fallbackResolvers[tagName];
            }
          }
        };

        ce.get = function get(name) {
          var tagName = String(name).toLowerCase();
          if (fallbackDefs[tagName]) return fallbackDefs[tagName];
          return origGet ? origGet(tagName) : undefined;
        };

        ce.whenDefined = function whenDefined(name) {
          var tagName = String(name).toLowerCase();
          if (fallbackDefs[tagName]) return Promise.resolve(fallbackDefs[tagName]);
          if (origGet) {
            try {
              var existing = origGet(tagName);
              if (existing) return Promise.resolve(existing);
            } catch (_) {}
          }
          return new Promise(function (resolve) {
            if (!fallbackResolvers[tagName]) fallbackResolvers[tagName] = [];
            fallbackResolvers[tagName].push(resolve);
            if (origWhenDefined) {
              origWhenDefined(tagName).then(resolve, function () {});
            }
          });
        };
      }
    }

    // 2. Popover API (`showPopover`, `hidePopover`, `togglePopover` — Safari 17.0+)
    if (HtmlElProto && typeof HtmlElProto.showPopover !== 'function') {
      var dispatchToggle = function (el, oldState, newState) {
        try {
          if (typeof g.CustomEvent === 'function') {
            var evt = new g.CustomEvent('toggle', { bubbles: false });
            evt.oldState = oldState;
            evt.newState = newState;
            el.dispatchEvent(evt);
          }
        } catch (_) {}
      };

      Object.defineProperty(HtmlElProto, 'showPopover', {
        configurable: true,
        writable: true,
        enumerable: false,
        value: function showPopover() {
          var wasOpen = this.classList && this.classList.contains(':popover-open');
          if (this.classList) this.classList.add(':popover-open');
          this.setAttribute('data-slf-popover-open', '1');
          if (!wasOpen) dispatchToggle(this, 'closed', 'open');
        }
      });

      Object.defineProperty(HtmlElProto, 'hidePopover', {
        configurable: true,
        writable: true,
        enumerable: false,
        value: function hidePopover() {
          var wasOpen = this.classList && this.classList.contains(':popover-open');
          if (this.classList) this.classList.remove(':popover-open');
          this.removeAttribute('data-slf-popover-open');
          if (wasOpen) dispatchToggle(this, 'open', 'closed');
        }
      });

      Object.defineProperty(HtmlElProto, 'togglePopover', {
        configurable: true,
        writable: true,
        enumerable: false,
        value: function togglePopover(force) {
          var isOpen = this.classList && this.classList.contains(':popover-open');
          var next = typeof force === 'boolean' ? force : !isOpen;
          if (next) this.showPopover();
          else this.hidePopover();
          return next;
        }
      });

      if (!('popover' in HtmlElProto)) {
        Object.defineProperty(HtmlElProto, 'popover', {
          configurable: true,
          get: function () {
            return this.getAttribute('popover');
          },
          set: function (v) {
            if (v === null || v === undefined) this.removeAttribute('popover');
            else this.setAttribute('popover', String(v));
          }
        });
      }

      // Patch `Element.prototype.matches` & `querySelector` / `querySelectorAll` for `:popover-open`!
      if (ElProto && typeof ElProto.matches === 'function') {
        var origMatches = ElProto.matches;
        ElProto.matches = function matches(sel) {
          var s = typeof sel === 'string' && sel.indexOf(':popover-open') !== -1
            ? sel.replace(/(^|[^\\]):popover-open\b/g, '$1.\\:popover-open')
            : sel;
          return origMatches.call(this, s);
        };
      }
      if (ElProto && typeof ElProto.closest === 'function') {
        var origClosest = ElProto.closest;
        ElProto.closest = function closest(sel) {
          var s = typeof sel === 'string' && sel.indexOf(':popover-open') !== -1
            ? sel.replace(/(^|[^\\]):popover-open\b/g, '$1.\\:popover-open')
            : sel;
          return origClosest.call(this, s);
        };
      }

      // Auto-dismiss `popover="auto"` elements on outside click or Escape key
      if (g.document && typeof g.document.addEventListener === 'function') {
        g.document.addEventListener(
          'click',
          function (e) {
            var openPopovers = g.document.querySelectorAll
              ? g.document.querySelectorAll('[data-slf-popover-open="1"]')
              : [];
            for (var pIdx = 0; pIdx < openPopovers.length; pIdx++) {
              var pop = openPopovers[pIdx];
              var mode = (pop.getAttribute('popover') || 'auto').toLowerCase();
              if (mode === 'manual') continue;
              if (e.target && (pop === e.target || (pop.contains && pop.contains(e.target)))) continue;
              if (typeof pop.hidePopover === 'function') pop.hidePopover();
            }
          },
          true
        );
      }
      if (applied) applied.push('PopoverAPI');
    }

    // 3. HTMLFormElement.prototype.requestSubmit (Safari 16.0+ — used by React 19 & GitHub buttons!)
    if (FormProto && typeof FormProto.requestSubmit !== 'function') {
      Object.defineProperty(FormProto, 'requestSubmit', {
        configurable: true,
        writable: true,
        enumerable: false,
        value: function requestSubmit(submitter) {
          if (submitter) {
            if (typeof submitter.click === 'function') {
              submitter.click();
              return;
            }
          }
          var ev = g.document.createEvent('Event');
          ev.initEvent('submit', true, true);
          if (this.dispatchEvent(ev)) {
            this.submit();
          }
        }
      });
      if (applied) applied.push('Form.requestSubmit');
    }
  }

  /**
   * Fast lexical JS scanner & transformer for Safari < 16.4:
   * 1. Converts ES2022 `static { ... }` class initialization blocks -> `static #_slf0 = (() => { ... })();`
   *    (Safari 15.0+ natively supports private static fields `#x` and `this` inside static field initializers refers to the Class!)
   * 2. Sanitizes regex literals `/...(?<!foo).../flags` containing lookbehinds so Safari 15 doesn't fail at parse time
   * 3. Converts top-level ES Module `import` / `export` statements & dynamic `import(...)` into async CJS-like runner calls
   */
  function transformModernJsModule(source) {
    var code = source;

    // Pass 1: Transform `static { ... }` blocks and lookbehind regex literals with a string/comment/template-aware scanner
    code = rewriteSyntaxTokens(code);

    // Pass 2: Transform top-level ES module `import` / `export` and dynamic `import(`
    code = rewriteEsmSyntax(code);

    return code;
  }

  function isRegexAllowedAfter(prevSigChar, prevWord) {
    if (!prevSigChar) return true;
    if ('([{,;:?=!&|+-*%^~<>'.indexOf(prevSigChar) !== -1) return true;
    if (
      prevWord === 'return' ||
      prevWord === 'throw' ||
      prevWord === 'case' ||
      prevWord === 'typeof' ||
      prevWord === 'void' ||
      prevWord === 'delete' ||
      prevWord === 'in' ||
      prevWord === 'of' ||
      prevWord === 'instanceof' ||
      prevWord === 'new' ||
      prevWord === 'yield' ||
      prevWord === 'await'
    ) {
      return true;
    }
    return false;
  }

  function isIdentChar(ch) {
    if (!ch) return false;
    var c = ch.charCodeAt(0);
    return (
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c === 95 ||
      c === 36
    );
  }

  function rewriteSyntaxTokens(src) {
    var hasStaticHint = src.indexOf('static') !== -1;
    var hasLookbehindHint = src.indexOf('(?<') !== -1;
    var hasRegexModHint = src.indexOf('(?') !== -1 || /\/[gimsuyd]*v\b/.test(src);
    if (!hasStaticHint && !hasLookbehindHint && !hasRegexModHint) return src;

    var len = src.length;
    var out = [];
    var lastFlush = 0;
    var i = 0;
    var prevSigChar = '';
    var prevWord = '';
    var staticCounter = 0;
    var templateBraceStack = [];

    while (i < len) {
      var ch = src[i];

      // Whitespace
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
        continue;
      }

      // Line comment
      if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
        continue;
      }

      // Block comment
      if (ch === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
        continue;
      }

      // String literal
      if (ch === '"' || ch === "'") {
        var quote = ch;
        i++;
        while (i < len) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === quote) {
            i++;
            break;
          }
          i++;
        }
        prevSigChar = quote;
        prevWord = '';
        continue;
      }

      // Template literal start or resume
      if (ch === '`' || (ch === '}' && templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === 0)) {
        if (ch === '}') templateBraceStack.pop();
        i++;
        while (i < len) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            templateBraceStack.push(0);
            i += 2;
            prevSigChar = '{';
            prevWord = '';
            break;
          }
          if (src[i] === '`') {
            i++;
            prevSigChar = '`';
            prevWord = '';
            break;
          }
          i++;
        }
        continue;
      }

      if (templateBraceStack.length > 0) {
        if (ch === '{') templateBraceStack[templateBraceStack.length - 1]++;
        else if (ch === '}') templateBraceStack[templateBraceStack.length - 1]--;
      }

      // Regex literal
      if (ch === '/' && src[i + 1] !== '/' && src[i + 1] !== '*' && isRegexAllowedAfter(prevSigChar, prevWord)) {
        var regStart = i;
        i++;
        var inClass = false;
        var validRegex = false;
        while (i < len) {
          var rc = src[i];
          if (rc === '\\') {
            i += 2;
            continue;
          }
          if (rc === '\n' || rc === '\r') break;
          if (rc === '[') inClass = true;
          else if (rc === ']' && inClass) inClass = false;
          else if (rc === '/' && !inClass) {
            validRegex = true;
            i++;
            break;
          }
          i++;
        }
        if (validRegex) {
          var patEnd = i - 1;
          var flagsStart = i;
          while (i < len && isIdentChar(src[i])) i++;
          var rawPattern = src.slice(regStart + 1, patEnd);
          var rawFlags = src.slice(flagsStart, i);
          var needsPatFix =
            (hasLookbehindHint && rawPattern.indexOf('(?<') !== -1) ||
            /\(\?[ims-]+:/.test(rawPattern);
          var needsFlagFix = rawFlags.indexOf('v') !== -1;
          if (needsPatFix || needsFlagFix) {
            var cleanedPat = needsPatFix ? sanitizeLookbehindPattern(rawPattern) : rawPattern;
            var cleanedFlags = needsFlagFix ? rawFlags.replace(/v/g, 'u') : rawFlags;
            out.push(src.slice(lastFlush, regStart + 1));
            out.push((cleanedPat || '(?:)') + '/' + cleanedFlags);
            lastFlush = i;
          }
          prevSigChar = '/';
          prevWord = '';
          continue;
        } else {
          i = regStart + 1;
          prevSigChar = '/';
          prevWord = '';
          continue;
        }
      }

      // Identifier / keyword
      if (isIdentChar(ch)) {
        var wStart = i;
        i++;
        while (i < len && isIdentChar(src[i])) i++;
        var word = src.slice(wStart, i);

        // Check for `static {` class initialization block!
        // Make sure `static` wasn't preceded by `.` (e.g. `obj.static`)
        if (hasStaticHint && word === 'static' && prevSigChar !== '.') {
          var k = i;
          while (k < len && (src[k] === ' ' || src[k] === '\t' || src[k] === '\n' || src[k] === '\r')) k++;
          if (src[k] === '{') {
            // Replace `static {` with `static _slf_sbN = (() => {` and matching `}` with `})();`!
            var matchClose = findMatchingCloseBrace(src, k);
            if (matchClose !== -1) {
              var innerBody = src.slice(k + 1, matchClose);
              // Recursively transform innerBody in case of nested `class extends w { static { ... } }` (GitHub actually has nested static blocks!)
              var transformedInner = rewriteSyntaxTokens(innerBody);
              var fieldName = '_slf_sb' + (++staticCounter);
              out.push(src.slice(lastFlush, wStart));
              out.push('static ' + fieldName + '=(()=>{');
              out.push(transformedInner);
              out.push('})();');
              i = matchClose + 1;
              lastFlush = i;
              prevSigChar = ';';
              prevWord = '';
              continue;
            }
          }
        }

        prevWord = word;
        prevSigChar = word[word.length - 1];
        continue;
      }

      prevSigChar = ch;
      prevWord = '';
      i++;
    }

    if (lastFlush === 0) return src;
    out.push(src.slice(lastFlush));
    return out.join('');
  }

  function findMatchingCloseBrace(src, openPos) {
    var len = src.length;
    var depth = 1;
    var i = openPos + 1;
    var prevSig = '{';
    var prevWord = '';

    while (i < len && depth > 0) {
      var ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        var q = ch;
        i++;
        while (i < len) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
            depth++;
            i += 2;
            break;
          }
          if (src[i] === q) {
            i++;
            break;
          }
          i++;
        }
        prevSig = q;
        prevWord = '';
        continue;
      }
      if (ch === '/' && src[i + 1] !== '/' && src[i + 1] !== '*' && isRegexAllowedAfter(prevSig, prevWord)) {
        var rs = i + 1;
        var inC = false;
        var ok = false;
        while (rs < len) {
          if (src[rs] === '\\') {
            rs += 2;
            continue;
          }
          if (src[rs] === '\n' || src[rs] === '\r') break;
          if (src[rs] === '[') inC = true;
          else if (src[rs] === ']' && inC) inC = false;
          else if (src[rs] === '/' && !inC) {
            ok = true;
            rs++;
            break;
          }
          rs++;
        }
        if (ok) {
          i = rs;
          prevSig = '/';
          prevWord = '';
          continue;
        }
      }
      if (isIdentChar(ch)) {
        var ws = i;
        i++;
        while (i < len && isIdentChar(src[i])) i++;
        prevWord = src.slice(ws, i);
        prevSig = prevWord[prevWord.length - 1];
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return i;
      }
      prevSig = ch;
      prevWord = '';
      i++;
    }
    return -1;
  }

  function parseExportSpecList(specListStr) {
    var items = specListStr.split(',');
    var pairs = [];
    for (var i = 0; i < items.length; i++) {
      var part = items[i].trim();
      if (!part) continue;
      var m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
      if (m) {
        pairs.push({ local: m[1], exported: m[2] || m[1] });
      }
    }
    return pairs;
  }

  function parseImportNamedList(specListStr) {
    var items = specListStr.split(',');
    var bindings = [];
    for (var i = 0; i < items.length; i++) {
      var part = items[i].trim();
      if (!part) continue;
      var m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
      if (m) {
        var imported = m[1];
        var local = m[2] || m[1];
        bindings.push(imported === local ? imported : imported + ':' + local);
      }
    }
    return '{' + bindings.join(',') + '}';
  }

  /**
   * Rewrites ES module static `import` / `export` statements and dynamic `import(...)`
   * into an async function body receiving `(__slf_import, __slf_exports, __slf_meta)`.
   */
  function rewriteEsmSyntax(code) {
    var deferredGetters = [];
    var out = code;

    // 1. Replace `import.meta.url` / `import.meta` and strip ES2025 import attributes `with { type: "json" }`
    out = out.replace(/\bimport\.meta\b/g, '__slf_meta');
    out = out.replace(/(['"][^'"]+['"])\s+(?:with|assert)\s*\{[^}]*\}/g, '$1');

    // Run static import/export passes until fixed-point so back-to-back `;import...;import...` all match cleanly
    var replaceUntilStable = function (str, regex, replacer) {
      var prev;
      var cur = str;
      do {
        prev = cur;
        cur = cur.replace(regex, replacer);
      } while (cur !== prev);
      return cur;
    };

    // 2. Static imports (leave trailing `;` intact or emit trailing `;` so next statement sees `;`!)
    // 2a. `import * as ns from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s*\*\s*as\s+([A-Za-z0-9_$]+)\s*from\s*(['"][^'"]+['"])/g,
      '$1var $2=await __slf_import($3)'
    );

    // 2b. `import def, * as ns from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s+([A-Za-z0-9_$]+)\s*,\s*\*\s*as\s+([A-Za-z0-9_$]+)\s*from\s*(['"][^'"]+['"])/g,
      '$1var $3=await __slf_import($4),$2=$3.default'
    );

    // 2c. `import def, { a as b, c } from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s+([A-Za-z0-9_$]+)\s*,\s*\{([^}]*)\}\s*from\s*(['"][^'"]+['"])/g,
      function (_, pre, defLocal, namedStr, spec) {
        return (
          pre +
          'var __m=await __slf_import(' +
          spec +
          '),' +
          defLocal +
          '=__m.default,' +
          parseImportNamedList(namedStr) +
          '=__m'
        );
      }
    );

    // 2d. `import { a as b, c } from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s*\{([^}]*)\}\s*from\s*(['"][^'"]+['"])/g,
      function (_, pre, namedStr, spec) {
        return pre + 'var ' + parseImportNamedList(namedStr) + '=await __slf_import(' + spec + ')';
      }
    );

    // 2e. `import def from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s+([A-Za-z0-9_$]+)\s+from\s*(['"][^'"]+['"])/g,
      '$1var $2=(await __slf_import($3)).default'
    );

    // 2f. Side-effect `import "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*import\s*(['"][^'"]+['"])/g,
      '$1await __slf_import($2)'
    );

    // 3. Exports:
    // 3a. `export * from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s*\*\s*from\s*(['"][^'"]+['"])/g,
      '$1Object.assign(__slf_exports,await __slf_import($2))'
    );

    // 3b. `export { a as b } from "spec"`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s*\{([^}]*)\}\s*from\s*(['"][^'"]+['"])/g,
      function (_, pre, listStr, spec) {
        var pairs = parseExportSpecList(listStr);
        var assigns = pairs
          .map(function (p) {
            return '__slf_exports.' + p.exported + '=__re.' + p.local;
          })
          .join(',');
        return pre + '{const __re=await __slf_import(' + spec + ');' + assigns + ';}';
      }
    );

    // 3c. `export { a as b, c }`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s*\{([^}]*)\}/g,
      function (_, pre, listStr) {
        var pairs = parseExportSpecList(listStr);
        for (var i = 0; i < pairs.length; i++) {
          deferredGetters.push(pairs[i]);
        }
        return pre;
      }
    );

    // 3d. `export const/let/var name = ...` -> eager assign onto `__slf_exports` AND live getter!
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s+(const|let|var)\s+([A-Za-z0-9_$]+)\s*=/g,
      function (_, pre, kw, name) {
        deferredGetters.push({ local: name, exported: name });
        return pre + kw + ' ' + name + '=__slf_exports.' + name + '=';
      }
    );

    // 3e. `export async function name` / `export function name` / `export class name`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s+(async\s+function|function|class)\s+([A-Za-z0-9_$]+)/g,
      function (_, pre, kw, name) {
        deferredGetters.push({ local: name, exported: name });
        return pre + kw + ' ' + name;
      }
    );

    // 3f. `export default ...`
    out = replaceUntilStable(
      out,
      /(^|[;\n}])\s*export\s+default\s+/g,
      '$1__slf_exports.default='
    );

    // 4. Dynamic `import(...)` -> `__slf_import(...)` (avoid matching `foo.import(`)
    out = out.replace(/(^|[^.\w$])import\s*\(/g, '$1__slf_import(');

    if (deferredGetters.length > 0) {
      var seenExp = Object.create(null);
      var propDefs = [];
      for (var gIdx = 0; gIdx < deferredGetters.length; gIdx++) {
        var p = deferredGetters[gIdx];
        if (seenExp[p.exported]) continue;
        seenExp[p.exported] = true;
        propDefs.push(
          JSON.stringify(p.exported) +
            ':{enumerable:true,configurable:true,get:()=>{try{return ' +
            p.local +
            '}catch(_){return undefined}}}'
        );
      }
      // Prepend live getters at TOP of module body so even circular/self-imports mid-module work!
      out = 'Object.defineProperties(__slf_exports,{' + propDefs.join(',') + '});\n' + out;
    }

    return out;
  }

  /**
   * Universal Late Lifecycle Event Replay (`DOMContentLoaded`, `readystatechange`, `window.load`):
   * When ES Modules or classic scripts are transpiled & loaded asynchronously via `fetch()`, the browser's
   * native `DOMContentLoaded`, `readystatechange`, and `window.load` events have ALREADY fired!
   * Without replaying these missed lifecycle events to late-registered listeners:
   * - GitHub 2FA `sessions.js` never runs `m()` (`#two-factor-alternatives-body` stays `display:none` -> blank "More options"!)
   * - `@hotwired/turbo` never runs `interpretReadyState` (`Turbo` stays stuck in `loading` and never fires `turbo:load`!)
   * - Thousands of Vite/Next/Rails/WordPress scripts waiting on `DOMContentLoaded` or `window.load` silently fail to init!
   */
  function createLateLifecycleReplayer(g, doc) {
    var activeWindows = 0;
    var graceTimer = null;
    var pendingTimers = [];
    var installed = false;

    function isReplayActive() {
      return activeWindows > 0;
    }

    function beginRescueWindow() {
      if (graceTimer) {
        g.clearTimeout(graceTimer);
        graceTimer = null;
      }
      activeWindows++;
      installInterceptors();
    }

    function endRescueWindow() {
      if (activeWindows <= 0) return;
      if (activeWindows === 1) {
        // Hold replay window open 350ms after module promise chain settles to cover startup microtasks / lazy chunks
        graceTimer = g.setTimeout(function () {
          activeWindows = Math.max(0, activeWindows - 1);
          graceTimer = null;
        }, 350);
      } else {
        activeWindows--;
      }
    }

    function makeSyntheticLifecycleEvent(type, targetObj) {
      var evt;
      try {
        if (typeof g.Event === 'function') {
          evt = new g.Event(type, { bubbles: type === 'DOMContentLoaded', cancelable: false });
        }
      } catch (_) {}
      if (!evt) {
        evt = { type: type, bubbles: type === 'DOMContentLoaded', cancelable: false };
      }
      try {
        Object.defineProperty(evt, 'target', { configurable: true, value: doc });
        Object.defineProperty(evt, 'currentTarget', { configurable: true, value: targetObj });
      } catch (_) {}
      return evt;
    }

    function invokeListener(targetObj, listener, evt) {
      try {
        if (typeof listener === 'function') {
          listener.call(targetObj, evt);
        } else if (listener && typeof listener.handleEvent === 'function') {
          listener.handleEvent(evt);
        }
      } catch (err) {
        if (g.console && g.console.error) g.console.error('[SLF LifecycleReplay]', err);
      }
    }

    function wrapEventTarget(targetObj, origAdd, origRemove, isWindowTarget) {
      targetObj.addEventListener = function addEventListener(type, listener, options) {
        origAdd.call(targetObj, type, listener, options);
        if (!isReplayActive() || !listener) return;

        var state = doc.readyState;
        var shouldReplay = false;
        if (type === 'DOMContentLoaded' && state !== 'loading') {
          shouldReplay = true;
        } else if (!isWindowTarget && type === 'readystatechange' && state === 'complete') {
          shouldReplay = true;
        } else if (isWindowTarget && type === 'load' && state === 'complete') {
          shouldReplay = true;
        }

        if (!shouldReplay) return;

        var entry = { target: targetObj, type: type, listener: listener, cancelled: false };
        pendingTimers.push(entry);

        g.setTimeout(function () {
          var idx = pendingTimers.indexOf(entry);
          if (idx !== -1) pendingTimers.splice(idx, 1);
          if (entry.cancelled) return;
          if (options && typeof options === 'object' && options.once && origRemove) {
            try {
              origRemove.call(targetObj, type, listener, options);
            } catch (_) {}
          }
          invokeListener(targetObj, listener, makeSyntheticLifecycleEvent(type, targetObj));
        }, 0);
      };

      if (origRemove) {
        targetObj.removeEventListener = function removeEventListener(type, listener, options) {
          for (var i = 0; i < pendingTimers.length; i++) {
            var e = pendingTimers[i];
            if (e.target === targetObj && e.type === type && e.listener === listener) {
              e.cancelled = true;
            }
          }
          return origRemove.call(targetObj, type, listener, options);
        };
      }
    }

    function installInterceptors() {
      if (installed) return;
      installed = true;
      if (doc && typeof doc.addEventListener === 'function' && !doc.addEventListener.__slfReplay) {
        var docAdd = doc.addEventListener;
        var docRem = typeof doc.removeEventListener === 'function' ? doc.removeEventListener : null;
        wrapEventTarget(doc, docAdd, docRem, false);
        doc.addEventListener.__slfReplay = true;
      }
      if (g && typeof g.addEventListener === 'function' && !g.addEventListener.__slfReplay) {
        var winAdd = g.addEventListener;
        var winRem = typeof g.removeEventListener === 'function' ? g.removeEventListener : null;
        wrapEventTarget(g, winAdd, winRem, true);
        g.addEventListener.__slfReplay = true;
      }
    }

    return {
      beginRescueWindow: beginRescueWindow,
      endRescueWindow: endRescueWindow
    };
  }

  /**
   * Universal ES Module & Modern JS Syntax Rescue Engine for Safari < 16.4:
   * Triggers automatically when ANY of the following holds:
   * 1) Page uses `<script type="importmap">` (e.g. GitHub, including dynamic Turbo Drive `<head>` navigations!)
   * 2) Page throws a parse-time `SyntaxError` / `Invalid regular expression` during script load (any Vite/Next/Nuxt/Webpack site!)
   * 3) User explicitly enabled `options.forceTranspile === true` for this site in the `⚙` panel
   */
  function bootEsmRescueIfNeeded(g, report, options) {
    var doc = g.document;
    if (!doc) return;
    if (supportsNativeImportMapAndStaticBlocks() && !(options && options.forceTranspile)) return;

    var opts = options || {};
    installSafeRegExpWrapper(g);
    installInteractiveDomPolyfills(g, report && report.applied);

    var replayer = createLateLifecycleReplayer(g, doc);
    var rescueActiveMode = false;
    var dynamicObserverStarted = false;
    var rescuedClassicUrls = Object.create(null);
    var importMap = { imports: {}, scopes: {} };
    var inFlight = Object.create(null);
    var finalized = Object.create(null);
    var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    var moduleChainPromise = Promise.resolve();
    var inlineModSeq = 0;

    function currentBaseUrl() {
      return (g.location && g.location.href) || '';
    }

    function fetchScriptText(url) {
      var base = currentBaseUrl();
      var pageOrigin = (g.location && g.location.origin) || '';
      var sameOrigin = false;
      try {
        sameOrigin = new g.URL(url, base).origin === pageOrigin;
      } catch (_) {}
      var init = {
        credentials: sameOrigin ? 'same-origin' : 'omit',
        cache: 'default'
      };
      var doFetch = function (reqInit) {
        return g.fetch(url, reqInit).then(function (res) {
          if (res && res.ok) return res.text();
          var status = res ? res.status : 0;
          var err = new g.Error('HTTP ' + status + ' loading ' + url);
          err.httpStatus = status;
          throw err;
        });
      };
      return doFetch(init).catch(function (err) {
        // On 404, bypass any stale/negative HTTP cache entry once before giving up
        if (err && err.httpStatus === 404) {
          return doFetch({
            credentials: sameOrigin ? 'same-origin' : 'omit',
            cache: 'reload'
          });
        }
        throw err;
      });
    }

    function createMissingRolldownRuntimeShim() {
      var namespace = Object.create(null);
      Object.defineProperty(namespace, Symbol.toStringTag, { value: 'Module' });
      var helperCache = Object.create(null);
      var makeHelper = function (prop) {
        return function () {
          var args = arguments;
          var first = args[0];
          var second = args[1];
          if (args.length >= 2 && first && typeof first === 'object' && second && typeof second === 'object') {
            try {
              for (var k of Object.keys(second)) {
                if (k === 'default' || Object.prototype.hasOwnProperty.call(first, k)) continue;
                try {
                  Object.defineProperty(first, k, {
                    enumerable: true,
                    configurable: true,
                    get: (function (src, key) {
                      return function () {
                        return src[key];
                      };
                    })(second, k)
                  });
                } catch (_) {}
              }
            } catch (_) {}
            return first;
          }
          if (args.length === 1) {
            if (first && typeof first === 'object') {
              var wrapped = {};
              try {
                for (var k2 of Object.keys(first)) wrapped[k2] = first[k2];
                if (!('default' in wrapped)) wrapped.default = first;
              } catch (_) {}
              return wrapped;
            }
            if (typeof first === 'function') return first;
            if (first !== undefined && first !== null) return { default: first };
            return {};
          }
          return undefined;
        };
      };
      return new Proxy(namespace, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop !== 'string') return undefined;
          // Never expose a callable `.then` trap or prototype helpers on the namespace proxy,
          // otherwise `Promise.resolve(shim)` / `await __slf_import(...)` sees a thenable and hangs!
          if (
            prop === 'then' ||
            prop === 'catch' ||
            prop === 'finally' ||
            prop === '__esModule' ||
            prop === 'toString' ||
            prop === 'valueOf' ||
            prop === 'toJSON'
          ) {
            return undefined;
          }
          if (!helperCache[prop]) helperCache[prop] = makeHelper(prop);
          return helperCache[prop];
        },
        has: function (target, prop) {
          if (prop in target) return true;
          if (typeof prop !== 'string') return false;
          if (prop === 'then' || prop === '__esModule' || prop === 'default') return false;
          return true;
        }
      });
    }

    function clearRescuedSyntaxError(scriptUrl) {
      if (report && Array.isArray(report.errors)) {
        var before = report.errors.length;
        report.errors = report.errors.filter(function (e) {
          if (!e || e.type !== 'Syntax/RegExp') return true;
          if (!scriptUrl || scriptUrl === '*') return false;
          return e.source !== scriptUrl;
        });
        if (report.errors.length !== before && doc.dispatchEvent && typeof g.CustomEvent === 'function') {
          try {
            doc.dispatchEvent(new g.CustomEvent('__SafariLegacyFixPing__'));
          } catch (_) {}
        }
      }
      // Also notify pageWorld when rescue ran inside isolatedWorld so the UI pill clears!
      if (g.__SAFARI_REBORN_DYLIB_ISOLATED__ && doc.dispatchEvent && typeof g.CustomEvent === 'function') {
        try {
          doc.dispatchEvent(
            new g.CustomEvent('__SafariRebornIsolatedClearErrors__', {
              detail: JSON.stringify({ url: scriptUrl || '*' })
            })
          );
        } catch (_) {}
      }
    }

    function getNativeCompilerBridge() {
      return (
        g.webkit &&
        g.webkit.messageHandlers &&
        g.webkit.messageHandlers.__safariRebornCompiler
      );
    }

    function getNativePageEvalBridge() {
      return (
        g.webkit &&
        g.webkit.messageHandlers &&
        g.webkit.messageHandlers.__safariRebornPageEval
      );
    }

    function makeMetaObject(moduleUrl) {
      return {
        url: moduleUrl,
        resolve: function (spec) {
          return resolveSpecifier(String(spec), moduleUrl);
        }
      };
    }

    /**
     * Compiles a raw ES module into an async function `(__slf_import, __slf_exports, __slf_meta) => Promise`
     * directly inside `pageWorld`:
     * 1. Native Rust SWC background compiler path (`__safariRebornCompiler`): parses & lowers AST in native ARM64
     *    background thread and registers factory directly via C++ `evaluateJavaScript:inContentWorld:pageWorld`.
     * 2. Fallback path (Node tests / Userscript): JS lexical transpiler + `AsyncFunction` / `__safariRebornPageEval`.
     */
    function compileRawModuleFactory(moduleKey, rawSource) {
      var compilerBridge = getNativeCompilerBridge();
      if (compilerBridge && typeof compilerBridge.postMessage === 'function') {
        return compilerBridge
          .postMessage({
            cmd: 'compileAndRegisterEsm',
            key: moduleKey,
            code: rawSource
          })
          .then(function (res) {
            if (!res || res.ok === false) {
              throw new g.Error((res && res.error) || 'Native SWC compile failed for ' + moduleKey);
            }
            var map = g.__SLF_ESM_FN__;
            var compiledFn = map && map[moduleKey];
            if (map) delete map[moduleKey];
            if (typeof compiledFn !== 'function') {
              throw new g.Error('Native SWC compiler did not register factory for ' + moduleKey);
            }
            return compiledFn;
          });
      }

      var transformedBody = transformModernJsModule(rawSource);
      var bodyWithUrl = transformedBody + '\n//# sourceURL=' + moduleKey;
      try {
        // ESM is always strict: sloppy block functions can overwrite lowered import vars.
        var fn = new AsyncFunction('__slf_import', '__slf_exports', '__slf_meta', "'use strict';\n" + bodyWithUrl);
        return Promise.resolve(fn);
      } catch (evalErr) {
        var bridge = getNativePageEvalBridge();
        if (!bridge || typeof bridge.postMessage !== 'function') {
          return Promise.reject(evalErr);
        }
        return bridge
          .postMessage({
            kind: 'esm',
            key: moduleKey,
            code: bodyWithUrl
          })
          .then(function () {
            var map = g.__SLF_ESM_FN__;
            var compiledFn = map && map[moduleKey];
            if (map) delete map[moduleKey];
            if (typeof compiledFn !== 'function') {
              throw new g.Error('Native PageEval failed to register module factory for ' + moduleKey);
            }
            return compiledFn;
          });
      }
    }

    function executeGlobalClassicCodeAsync(rawSource, scriptUrl) {
      var compilerBridge = getNativeCompilerBridge();
      if (compilerBridge && typeof compilerBridge.postMessage === 'function') {
        return compilerBridge
          .postMessage({
            cmd: 'compileAndEvalClassic',
            key: scriptUrl,
            code: rawSource
          })
          .then(function (res) {
            return Boolean(res && res.ok && res.changed);
          });
      }

      var cleaned = rewriteSyntaxTokens(rawSource);
      if (cleaned === rawSource) return Promise.resolve(false);
      var sloppy = cleaned.replace(/^(?:\s*(['"])use strict\1\s*;?)+/, '');
      var codeWithUrl = sloppy + '\n//# sourceURL=' + scriptUrl;
      try {
        if (typeof g.eval === 'function') {
          (0, g.eval)(codeWithUrl);
        } else {
          // eslint-disable-next-line no-new-func
          new g.Function(codeWithUrl).call(g);
        }
        return Promise.resolve(true);
      } catch (evalErr) {
        var bridge = getNativePageEvalBridge();
        if (!bridge || typeof bridge.postMessage !== 'function') {
          return Promise.reject(evalErr);
        }
        return bridge
          .postMessage({
            kind: 'classic',
            key: scriptUrl,
            code: codeWithUrl
          })
          .then(function () {
            return true;
          });
      }
    }

    function rescueSingleClassicScript(scriptUrl) {
      if (!scriptUrl || rescuedClassicUrls[scriptUrl] || inFlight[scriptUrl] || finalized[scriptUrl]) return;
      rescuedClassicUrls[scriptUrl] = true;
      replayer.beginRescueWindow();
      fetchScriptText(scriptUrl)
        .then(function (rawSource) {
          return executeGlobalClassicCodeAsync(rawSource, scriptUrl);
        })
        .then(function (wasSyntaxFixed) {
          if (!wasSyntaxFixed) return;
          if (report && report.applied && report.applied.indexOf('ClassicScriptSyntaxRescue') === -1) {
            report.applied.push('ClassicScriptSyntaxRescue');
          }
          clearRescuedSyntaxError(scriptUrl);
        })
        .catch(function () {})
        .then(function () {
          replayer.endRescueWindow();
        });
    }

    function syncAllImportMaps() {
      var importMapEls = doc.querySelectorAll ? doc.querySelectorAll('script[type="importmap"]') : [];
      for (var im = 0; im < importMapEls.length; im++) {
        var el = importMapEls[im];
        if (el.__slfMapProcessed) continue;
        el.__slfMapProcessed = true;
        try {
          var parsed = JSON.parse(el.textContent || '{}');
          if (parsed.imports) Object.assign(importMap.imports, parsed.imports);
          if (parsed.scopes) Object.assign(importMap.scopes, parsed.scopes);
        } catch (_) {}
      }
    }

    function isUrlLikeSpecifier(spec) {
      if (typeof spec !== 'string' || !spec) return false;
      if (spec.charAt(0) === '/' || spec.charAt(0) === '.' || spec === '.') return true;
      try {
        new g.URL(spec);
        return true;
      } catch (_) {
        return false;
      }
    }

    function lookupImportMapEntry(specMap, spec, resolvedUrl, isUrlLike, mapBaseUrl) {
      if (!specMap || typeof specMap !== 'object') return null;
      var exactKey = isUrlLike ? resolvedUrl : spec;
      if (exactKey && Object.prototype.hasOwnProperty.call(specMap, exactKey)) {
        var mapped = specMap[exactKey];
        if (typeof mapped === 'string' && mapped.length > 0) {
          try {
            return new g.URL(mapped, mapBaseUrl).href;
          } catch (_) {
            return mapped;
          }
        }
      }
      // Trailing-slash prefix mappings (e.g. "pkg/": "https://cdn/pkg/" or "https://.../assets/": "https://.../v2/")
      var keys = Object.keys(specMap);
      var bestPrefix = '';
      var bestTarget = '';
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.slice(-1) !== '/') continue;
        var normKey = k;
        if (isUrlLikeSpecifier(k)) {
          try {
            normKey = new g.URL(k, mapBaseUrl).href;
          } catch (_) {}
        }
        var candidate = isUrlLike ? resolvedUrl : spec;
        if (candidate && candidate.indexOf(normKey) === 0 && normKey.length > bestPrefix.length) {
          bestPrefix = normKey;
          bestTarget = specMap[k];
        }
      }
      if (bestPrefix && typeof bestTarget === 'string' && bestTarget.length > 0) {
        var suffix = (isUrlLike ? resolvedUrl : spec).slice(bestPrefix.length);
        try {
          return new g.URL(bestTarget + suffix, mapBaseUrl).href;
        } catch (_) {
          return bestTarget + suffix;
        }
      }
      return null;
    }

    function resolveSpecifier(spec, parentUrl) {
      var specStr = String(spec);
      var base = currentBaseUrl();
      var mapBaseUrl = base || 'https://github.com/';
      var parentBase = parentUrl || base;
      var urlLike = isUrlLikeSpecifier(specStr);
      var resolvedUrl = null;
      if (urlLike) {
        try {
          resolvedUrl = new g.URL(specStr, parentBase).href;
        } catch (_) {
          resolvedUrl = specStr;
        }
      }

      // 1. Check importMap.scopes first (most specific matching scope prefix wins, per WHATWG HTML Import Maps spec)
      if (importMap.scopes && typeof importMap.scopes === 'object' && parentBase) {
        var matchingScopes = [];
        var scopeKeys = Object.keys(importMap.scopes);
        for (var sIdx = 0; sIdx < scopeKeys.length; sIdx++) {
          var rawPrefix = scopeKeys[sIdx];
          var normPrefix = rawPrefix;
          try {
            normPrefix = new g.URL(rawPrefix, mapBaseUrl).href;
          } catch (_) {}
          if (parentBase.indexOf(normPrefix) === 0) {
            matchingScopes.push({ len: normPrefix.length, map: importMap.scopes[rawPrefix] });
          }
        }
        matchingScopes.sort(function (a, b) { return b.len - a.len; });
        for (var mIdx = 0; mIdx < matchingScopes.length; mIdx++) {
          var scMap = matchingScopes[mIdx].map;
          if (scMap && scMap.imports && typeof scMap.imports === 'object') {
            scMap = scMap.imports;
          }
          var scopedHit = lookupImportMapEntry(scMap, specStr, resolvedUrl, urlLike, mapBaseUrl);
          if (scopedHit) return scopedHit;
        }
      }

      // 2. Check top-level importMap.imports (WHATWG spec: resolve relative/absolute URL first, THEN remap via URL key!)
      var topHit = lookupImportMapEntry(importMap.imports, specStr, resolvedUrl, urlLike, mapBaseUrl);
      if (topHit) return topHit;

      // 3. Fallback: resolve relative/absolute URL against parent module URL
      if (resolvedUrl) return resolvedUrl;
      return new g.URL(specStr, parentBase).href;
    }

    function loadModuleSafe(spec, parentUrl, visiting) {
      var url = resolveSpecifier(spec, parentUrl);
      if (finalized[url]) return Promise.resolve(finalized[url]);
      var chain = visiting || Object.create(null);
      if (chain[url] && inFlight[url]) {
        return Promise.resolve(inFlight[url].exportsObj);
      }
      if (inFlight[url]) return inFlight[url].promise;

      var exportsObj = Object.create(null);
      Object.defineProperty(exportsObj, Symbol.toStringTag, { value: 'Module' });

      var nextChain = Object.assign(Object.create(null), chain);
      nextChain[url] = true;

      var p = fetchScriptText(url).then(
        function (rawSource) {
          if (/\.json(?:[?#]|$)/i.test(url)) {
            try {
              exportsObj.default = JSON.parse(rawSource);
              finalized[url] = exportsObj;
              return exportsObj;
            } catch (_) {}
          }
          return compileRawModuleFactory(url, rawSource).then(function (fn) {
            var childImport = function (childSpec) {
              return loadModuleSafe(String(childSpec), url, nextChain);
            };
            return fn(childImport, exportsObj, makeMetaObject(url)).then(function () {
              finalized[url] = exportsObj;
              return exportsObj;
            });
          });
        },
        function (fetchErr) {
          // Stale/purged sub-chunk (e.g. GitHub `rolldown-runtime-eil0g4P7.js` rotated on CDN):
          // shim missing Rolldown runtime or return safe empty namespace on sub-chunk 404 instead of
          // crashing the entire script chain and surfacing noisy [ESMRescueError]!
          var isMissingSubChunk = Boolean(
            fetchErr &&
              fetchErr.httpStatus === 404 &&
              parentUrl &&
              /\/[^/]+$/.test(url)
          );
          if (isMissingSubChunk) {
            if (/\/rolldown-runtime-[^/]+\.js(?:[?#]|$)/i.test(url)) {
              var shim = createMissingRolldownRuntimeShim();
              finalized[url] = shim;
              return shim;
            }
            var emptyNs = Object.create(null);
            Object.defineProperty(emptyNs, Symbol.toStringTag, { value: 'Module' });
            finalized[url] = emptyNs;
            return emptyNs;
          }
          throw fetchErr;
        }
      );

      inFlight[url] = { promise: p, exportsObj: exportsObj };
      return p;
    }

    function executeInlineModuleSource(inlineCode) {
      var base = currentBaseUrl();
      var virtualUrl = base.replace(/#.*$/, '') + '__slf_inline_mod_' + (++inlineModSeq) + '.js';
      var exportsObj = Object.create(null);
      Object.defineProperty(exportsObj, Symbol.toStringTag, { value: 'Module' });
      return compileRawModuleFactory(virtualUrl, inlineCode).then(function (fn) {
        var childImport = function (childSpec) {
          return loadModuleSafe(String(childSpec), base, null);
        };
        return fn(childImport, exportsObj, makeMetaObject(base));
      });
    }

    function ensureDynamicScriptObserver() {
      if (dynamicObserverStarted || typeof g.MutationObserver !== 'function' || !doc.documentElement) return;
      dynamicObserverStarted = true;
      // Watch for new `<script type="module">` or `<script type="importmap">` added during Turbo Drive / SPA navigation!
      var mo = new g.MutationObserver(function (mutations) {
        if (!rescueActiveMode) return;
        var foundNewScript = false;
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          if (!added) continue;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (!n || n.nodeType !== 1) continue;
            if (n.tagName === 'SCRIPT' || (n.querySelector && n.querySelector('script'))) {
              foundNewScript = true;
              break;
            }
          }
          if (foundNewScript) break;
        }
        if (foundNewScript) {
          processPendingModuleScripts('DynamicESMRescue');
        }
      });
      mo.observe(doc.documentElement, { childList: true, subtree: true });
    }

    function processPendingModuleScripts(reasonTag) {
      rescueActiveMode = true;
      ensureDynamicScriptObserver();
      syncAllImportMaps();

      var allModScripts = doc.querySelectorAll ? doc.querySelectorAll('script[type="module"]') : [];
      var pending = [];
      for (var i = 0; i < allModScripts.length; i++) {
        if (!allModScripts[i].__slfModuleProcessed) {
          allModScripts[i].__slfModuleProcessed = true;
          pending.push(allModScripts[i]);
        }
      }

      if (pending.length > 0) {
        if (report && report.applied) {
          var tagLabel = (reasonTag || 'ESMRescue') + '(' + pending.length + ')';
          if (report.applied.indexOf(tagLabel) === -1) {
            report.applied.push(tagLabel);
          }
        }

        replayer.beginRescueWindow();

        // When ESM rescue runs inside isolatedWorld (strict-CSP fallback), classic `<script src="...">`
        // libraries (e.g. jQuery, `shared.js`, `hub-boot-gate.js`) only ran in pageWorld.
        // Mirror same-origin classic scripts into isolatedWorld from browser cache before booting ESM!
        if (g.__SAFARI_REBORN_DYLIB_ISOLATED__ && doc.querySelectorAll) {
          var preClassic = doc.querySelectorAll('script[src]:not([type="module"])');
          for (var pc = 0; pc < preClassic.length; pc++) {
            (function (cEl) {
              if (cEl.__slfIsoClassicLoaded) return;
              cEl.__slfIsoClassicLoaded = true;
              var cSrc = cEl.src || (cEl.getAttribute && cEl.getAttribute('src'));
              if (!cSrc) return;
              var isSameOrig = false;
              try {
                isSameOrig = new g.URL(cSrc, currentBaseUrl()).origin === (g.location && g.location.origin);
              } catch (_) {}
              if (!isSameOrig) return;

              moduleChainPromise = moduleChainPromise
                .then(function () {
                  return fetchScriptText(cSrc);
                })
                .then(function (rawClassic) {
                  executeGlobalClassicCode(rawClassic, cSrc);
                })
                .catch(function () {});
            })(preClassic[pc]);
          }
        }

        for (var s = 0; s < pending.length; s++) {
          (function (scriptEl) {
            var src = scriptEl.src || (scriptEl.getAttribute && scriptEl.getAttribute('src'));
            var inlineBody = !src ? scriptEl.textContent || '' : '';
            if (!src && !inlineBody.trim()) return;

            moduleChainPromise = moduleChainPromise
              .then(function () {
                if (src) return loadModuleSafe(src, currentBaseUrl(), null);
                return executeInlineModuleSource(inlineBody);
              })
              .catch(function (err) {
                if (report && report.errors) {
                  report.errors.push({
                    type: 'ESMRescueError',
                    message: String((err && err.message) || err).slice(0, 220),
                    source: src || 'inline-module',
                    line: 0
                  });
                }
                if (g.__SAFARI_REBORN_DYLIB_ISOLATED__ && doc.dispatchEvent && typeof g.CustomEvent === 'function') {
                  try {
                    doc.dispatchEvent(
                      new g.CustomEvent('__SafariRebornIsolatedReport__', {
                        detail: JSON.stringify(report)
                      })
                    );
                    doc.dispatchEvent(new g.CustomEvent('__SafariLegacyFixPing__'));
                  } catch (_) {}
                }
              });
          })(pending[s]);
        }
        moduleChainPromise = moduleChainPromise.then(function () {
          replayer.endRescueWindow();
          clearRescuedSyntaxError('*');
          // Dismiss chunk-rescue fallback banner (e.g. api.hoody.com `#hub-chunk-rescue`) once Hub boots cleanly
          var removeRescueBanner = function () {
            try {
              var chunkBanner = doc.getElementById && doc.getElementById('hub-chunk-rescue');
              if (chunkBanner && chunkBanner.remove) chunkBanner.remove();
            } catch (_) {}
          };
          removeRescueBanner();
          g.setTimeout(removeRescueBanner, 400);
          g.setTimeout(removeRescueBanner, 1200);
        });
      }

      // Only re-fetch classic external scripts under `forceTranspile` when the page has NO `<script type="module">`
      // (avoids re-running already-executed pageWorld classic globals like `shared.js` on module SPAs!)
      if (opts.forceTranspile && allModScripts.length === 0 && doc.querySelectorAll) {
        var classicScripts = doc.querySelectorAll('script[src]:not([type="module"])');
        for (var c = 0; c < classicScripts.length; c++) {
          var cSrc = classicScripts[c].src || classicScripts[c].getAttribute('src');
          if (cSrc) rescueSingleClassicScript(cSrc);
        }
      }
    }

    // Automatic SyntaxError / RegExp Lookbehind crash detector for ANY website!
    function triggerSyntaxRescue(failedUrl, isModuleTag) {
      var hasModules = Boolean(doc.querySelector && doc.querySelector('script[type="module"]'));
      // A late module error can arrive before the queued factory starts, or after
      // the element was removed. Never send that script to the classic evaluator.
      if (isModuleTag && !hasModules) return;
      if (hasModules && (!rescueActiveMode || isModuleTag)) {
        if (doc.readyState === 'loading') {
          doc.addEventListener(
            'DOMContentLoaded',
            function () {
              processPendingModuleScripts('AutoSyntaxESMRescue');
            },
            { once: true }
          );
        } else {
          processPendingModuleScripts('AutoSyntaxESMRescue');
        }
      } else if (failedUrl && /^https?:/i.test(failedUrl)) {
        if (hasModules && doc.querySelectorAll) {
          var entries = doc.querySelectorAll('script[type="module"]');
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].src === failedUrl) return;
          }
        }
        rescueSingleClassicScript(failedUrl);
      }
    }

    if (typeof g.addEventListener === 'function') {
      g.addEventListener(
        'error',
        function (evt) {
          var msg = String((evt && evt.message) || '');
          var target = evt && evt.target;
          var isModTagError =
            target &&
            target.tagName === 'SCRIPT' &&
            String(target.type || '').toLowerCase() === 'module';
          var isSyntaxCrash =
            msg.indexOf('SyntaxError') !== -1 ||
            msg.indexOf('Invalid regular expression') !== -1 ||
            msg.indexOf('Unexpected token') !== -1 ||
            msg.indexOf('Module specifier') !== -1;
          if (!isSyntaxCrash && !isModTagError) return;
          triggerSyntaxRescue((evt && evt.filename) || (target && target.src) || '', isModTagError);
        },
        true
      );
    }

    // Cross-world wakeup from pageWorld (because WebKit window ErrorEvents don't cross WKContentWorlds!)
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('__SafariRebornSyntaxCrash__', function (evt) {
        var failedUrl = '';
        try {
          var d = JSON.parse((evt && evt.detail) || '{}');
          failedUrl = d.url || '';
        } catch (_) {}
        triggerSyntaxRescue(failedUrl);
      });
    }

    function checkProactiveRescue() {
      var hasImportMap = Boolean(doc.querySelector && doc.querySelector('script[type="importmap"]'));
      if (hasImportMap) {
        processPendingModuleScripts('ESM&ImportMapRescue');
      } else if (opts.forceTranspile) {
        processPendingModuleScripts('ForceTranspileRescue');
      }
    }

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', checkProactiveRescue, { once: true });
    } else {
      checkProactiveRescue();
    }
  }

  return {
    sanitizeLookbehindPattern: sanitizeLookbehindPattern,
    installSafeRegExpWrapper: installSafeRegExpWrapper,
    installInteractiveDomPolyfills: installInteractiveDomPolyfills,
    transformModernJsModule: transformModernJsModule,
    bootEsmRescueIfNeeded: bootEsmRescueIfNeeded
  };
});
