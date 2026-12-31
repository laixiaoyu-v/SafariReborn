// ==UserScript==
// @name         SafariReborn (iOS 15 Safari 内核修复)
// @namespace    https://github.com/laixiaoyu-v/SafariReborn
// @version      1.3.0
// @description  免越狱修复 iOS 15 (15.0-15.8) Safari 内核老旧导致的现代网页白屏、ES2023-2025 API 缺失、@container 失效、软键盘收起错位与版本过低拦截（双指轻点或右下角小扳手呼出面板）
// @author       SafariReborn
// @match        http://*/*
// @match        https://*/*
// @run-at       document-start
// @inject-into  auto
// @weight       999
// @grant        none
// @updateURL    https://raw.githubusercontent.com/laixiaoyu-v/SafariReborn/main/userscript/SafariReborn.meta.js
// @downloadURL  https://raw.githubusercontent.com/laixiaoyu-v/SafariReborn/main/userscript/SafariReborn.user.js
// ==/UserScript==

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
/**
 * SafariLegacyFix - Main World Polyfill & CSS/Viewport Engine
 * Target: iOS 15.0 - 15.8 (Specially tuned for iOS 15.7 / Safari 15.6 / WebKit 613)
 *
 * This module exports `installLegacyFixes(globalObj, options)` so it can both:
 * 1. Run synchronously at `document_start` inside the page's MAIN world
 * 2. Be thoroughly unit-tested inside a simulated iOS 15.7 / 15.0 VM context in Node.js
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.__SafariLegacyFixFactory__ = api;
    if (root.__SAFARI_LEGACY_FIX_AUTO_RUN__ !== false) {
      api.installLegacyFixes(root, root.__SAFARI_LEGACY_FIX_CONFIG__ || {});
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var MODERN_IOS_SAFARI_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
  var MODERN_IOS_CHROME_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
  var MODERN_IPAD_CHROME_UA =
    'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
  var MODERN_IPAD_SAFARI_UA =
    'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';

  function defineMethod(target, name, fn) {
    if (!target || target[name] !== undefined) return false;
    try {
      Object.defineProperty(target, name, {
        value: fn,
        writable: true,
        configurable: true,
        enumerable: false
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  function installJsPolyfills(g, applied) {
    var Obj = g.Object;
    var Arr = g.Array;
    var Str = g.String;
    var Prom = g.Promise;
    var SetCtor = g.Set;
    var MapCtor = g.Map;
    var RegExpCtor = g.RegExp;

    // 1. Object.hasOwn (missing in iOS 15.0-15.3, native in 15.7)
    if (defineMethod(Obj, 'hasOwn', function hasOwn(obj, prop) {
      if (obj == null) throw new g.TypeError('Cannot convert undefined or null to object');
      return Obj.prototype.hasOwnProperty.call(Obj(obj), prop);
    })) {
      applied.push('Object.hasOwn');
    }

    // 2. Object.groupBy & Map.groupBy (missing across ALL iOS 15 including 15.7; added in 17.4)
    if (defineMethod(Obj, 'groupBy', function groupBy(items, callbackFn) {
      if (items == null) throw new g.TypeError('Object.groupBy called on null or undefined');
      if (typeof callbackFn !== 'function') throw new g.TypeError('callbackFn must be a function');
      var result = Obj.create(null);
      var k = 0;
      for (var item of items) {
        var key = callbackFn(item, k++);
        var propKey = typeof key === 'symbol' ? key : Str(key);
        if (!Obj.prototype.hasOwnProperty.call(result, propKey)) {
          result[propKey] = [item];
        } else {
          result[propKey].push(item);
        }
      }
      return result;
    })) {
      applied.push('Object.groupBy');
    }

    if (MapCtor && defineMethod(MapCtor, 'groupBy', function groupBy(items, callbackFn) {
      if (items == null) throw new g.TypeError('Map.groupBy called on null or undefined');
      if (typeof callbackFn !== 'function') throw new g.TypeError('callbackFn must be a function');
      var map = new MapCtor();
      var k = 0;
      for (var item of items) {
        var key = callbackFn(item, k++);
        var bucket = map.get(key);
        if (!bucket) {
          map.set(key, [item]);
        } else {
          bucket.push(item);
        }
      }
      return map;
    })) {
      applied.push('Map.groupBy');
    }

    // 3. Array / String / TypedArray .at(), .findLast(), .findLastIndex() (15.0-15.3 fallback)
    function atImpl(n) {
      var O = Obj(this);
      var len = O.length >>> 0;
      var relativeIndex = g.Math.trunc(Number(n) || 0);
      var k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
      if (k < 0 || k >= len) return undefined;
      return O[k];
    }

    if (defineMethod(Arr.prototype, 'at', atImpl)) applied.push('Array.prototype.at');
    if (defineMethod(Str.prototype, 'at', atImpl)) applied.push('String.prototype.at');

    function findLastImpl(predicate, thisArg) {
      if (this == null) throw new g.TypeError('this is null or not defined');
      if (typeof predicate !== 'function') throw new g.TypeError('predicate must be a function');
      var O = Obj(this);
      var len = O.length >>> 0;
      for (var k = len - 1; k >= 0; k--) {
        var val = O[k];
        if (predicate.call(thisArg, val, k, O)) return val;
      }
      return undefined;
    }

    function findLastIndexImpl(predicate, thisArg) {
      if (this == null) throw new g.TypeError('this is null or not defined');
      if (typeof predicate !== 'function') throw new g.TypeError('predicate must be a function');
      var O = Obj(this);
      var len = O.length >>> 0;
      for (var k = len - 1; k >= 0; k--) {
        if (predicate.call(thisArg, O[k], k, O)) return k;
      }
      return -1;
    }

    if (defineMethod(Arr.prototype, 'findLast', findLastImpl)) applied.push('Array.prototype.findLast');
    if (defineMethod(Arr.prototype, 'findLastIndex', findLastIndexImpl)) applied.push('Array.prototype.findLastIndex');

    // 4. ES2023 Change Array by Copy: toSorted, toReversed, toSpliced, with (CRITICAL for iOS 15.7!)
    if (defineMethod(Arr.prototype, 'toSorted', function toSorted(compareFn) {
      if (compareFn !== undefined && typeof compareFn !== 'function') {
        throw new g.TypeError('Comparefn must be a function');
      }
      var O = Obj(this);
      var len = O.length >>> 0;
      var copy = new Arr(len);
      for (var i = 0; i < len; i++) copy[i] = O[i];
      return compareFn !== undefined ? copy.sort(compareFn) : copy.sort();
    })) {
      applied.push('Array.prototype.toSorted');
    }

    if (defineMethod(Arr.prototype, 'toReversed', function toReversed() {
      var O = Obj(this);
      var len = O.length >>> 0;
      var copy = new Arr(len);
      for (var i = 0; i < len; i++) copy[i] = O[len - 1 - i];
      return copy;
    })) {
      applied.push('Array.prototype.toReversed');
    }

    if (defineMethod(Arr.prototype, 'toSpliced', function toSpliced(start, skipCount) {
      var O = Obj(this);
      var len = O.length >>> 0;
      var copy = new Arr(len);
      for (var i = 0; i < len; i++) copy[i] = O[i];
      var args = Arr.prototype.slice.call(arguments);
      Arr.prototype.splice.apply(copy, args);
      return copy;
    })) {
      applied.push('Array.prototype.toSpliced');
    }

    if (defineMethod(Arr.prototype, 'with', function arrayWith(index, value) {
      var O = Obj(this);
      var len = O.length >>> 0;
      var rel = g.Math.trunc(Number(index) || 0);
      var actual = rel < 0 ? len + rel : rel;
      if (actual < 0 || actual >= len) throw new g.RangeError('Invalid index : ' + index);
      var copy = new Arr(len);
      for (var i = 0; i < len; i++) copy[i] = i === actual ? value : O[i];
      return copy;
    })) {
      applied.push('Array.prototype.with');
    }

    // TypedArray immutable methods (iOS 15.7 lacks toSorted/toReversed/with on TypedArray)
    var TypedArrayProto = g.Uint8Array ? Obj.getPrototypeOf(g.Uint8Array.prototype) : null;
    if (TypedArrayProto) {
      defineMethod(TypedArrayProto, 'at', atImpl);
      defineMethod(TypedArrayProto, 'findLast', findLastImpl);
      defineMethod(TypedArrayProto, 'findLastIndex', findLastIndexImpl);
      if (defineMethod(TypedArrayProto, 'toSorted', function toSorted(compareFn) {
        if (compareFn !== undefined && typeof compareFn !== 'function') {
          throw new g.TypeError('Comparefn must be a function');
        }
        var copy = new this.constructor(this);
        return compareFn !== undefined ? copy.sort(compareFn) : copy.sort();
      })) {
        applied.push('TypedArray.prototype.toSorted');
      }
      defineMethod(TypedArrayProto, 'toReversed', function toReversed() {
        var copy = new this.constructor(this);
        return copy.reverse();
      });
      defineMethod(TypedArrayProto, 'with', function typedWith(index, value) {
        var len = this.length >>> 0;
        var rel = g.Math.trunc(Number(index) || 0);
        var actual = rel < 0 ? len + rel : rel;
        if (actual < 0 || actual >= len) throw new g.RangeError('Invalid index');
        var copy = new this.constructor(this);
        copy[actual] = value;
        return copy;
      });
    }

    // 5. Promise.withResolvers & Promise.try (CRITICAL for PDF.js v4+ & modern AI web apps on iOS 15.7)
    if (Prom && defineMethod(Prom, 'withResolvers', function withResolvers() {
      var resolve, reject;
      var promise = new this(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    })) {
      applied.push('Promise.withResolvers');
    }

    if (Prom && defineMethod(Prom, 'try', function promiseTry(callbackFn) {
      if (typeof callbackFn !== 'function') {
        return Prom.reject(new g.TypeError('Promise.try requires a function'));
      }
      var args = Arr.prototype.slice.call(arguments, 1);
      return new this(function (resolve) {
        resolve(callbackFn.apply(undefined, args));
      });
    })) {
      applied.push('Promise.try');
    }

    // 6. URL.canParse & URL.parse (missing on iOS 15.7; added in Safari 17 / 18)
    if (g.URL) {
      if (defineMethod(g.URL, 'canParse', function canParse(url, base) {
        try {
          if (base !== undefined) {
            new g.URL(url, base);
          } else {
            new g.URL(url);
          }
          return true;
        } catch (_) {
          return false;
        }
      })) {
        applied.push('URL.canParse');
      }

      if (defineMethod(g.URL, 'parse', function parse(url, base) {
        try {
          return base !== undefined ? new g.URL(url, base) : new g.URL(url);
        } catch (_) {
          return null;
        }
      })) {
        applied.push('URL.parse');
      }
    }

    // 7. AbortSignal.timeout & AbortSignal.any (missing on iOS 15.7)
    if (g.AbortSignal && g.AbortController) {
      if (defineMethod(g.AbortSignal, 'timeout', function timeout(ms) {
        var controller = new g.AbortController();
        var err = typeof g.DOMException === 'function'
          ? new g.DOMException('The operation timed out.', 'TimeoutError')
          : new g.Error('TimeoutError');
        g.setTimeout(function () {
          try {
            controller.abort(err);
          } catch (_) {
            controller.abort();
          }
        }, Number(ms) || 0);
        return controller.signal;
      })) {
        applied.push('AbortSignal.timeout');
      }

      if (defineMethod(g.AbortSignal, 'any', function any(signals) {
        var controller = new g.AbortController();
        for (var sig of signals) {
          if (!sig) continue;
          if (sig.aborted) {
            try {
              controller.abort(sig.reason);
            } catch (_) {
              controller.abort();
            }
            return controller.signal;
          }
          sig.addEventListener(
            'abort',
            function onAbort(e) {
              try {
                controller.abort(e.target ? e.target.reason : undefined);
              } catch (_) {
                controller.abort();
              }
            },
            { once: true, signal: controller.signal }
          );
        }
        return controller.signal;
      })) {
        applied.push('AbortSignal.any');
      }
    }

    // 8. ES2025 Set Methods (missing on iOS 15.7; added in Safari 17)
    if (SetCtor && SetCtor.prototype) {
      var toSetLikeKeys = function (other) {
        if (other == null) throw new g.TypeError('Set operation requires an object');
        if (other instanceof SetCtor || typeof other.keys === 'function') {
          return Arr.from(other.keys());
        }
        if (typeof other[g.Symbol.iterator] === 'function') {
          return Arr.from(other);
        }
        throw new g.TypeError('Invalid Set-like object');
      };

      var hasInOther = function (other, val) {
        if (typeof other.has === 'function') return Boolean(other.has(val));
        var list = toSetLikeKeys(other);
        return list.indexOf(val) !== -1;
      };

      if (defineMethod(SetCtor.prototype, 'union', function union(other) {
        var result = new SetCtor(this);
        for (var item of toSetLikeKeys(other)) result.add(item);
        return result;
      })) {
        applied.push('Set.prototype.union/*');
      }

      defineMethod(SetCtor.prototype, 'intersection', function intersection(other) {
        var result = new SetCtor();
        for (var item of this) {
          if (hasInOther(other, item)) result.add(item);
        }
        return result;
      });

      defineMethod(SetCtor.prototype, 'difference', function difference(other) {
        var result = new SetCtor(this);
        for (var item of toSetLikeKeys(other)) result.delete(item);
        return result;
      });

      defineMethod(SetCtor.prototype, 'symmetricDifference', function symmetricDifference(other) {
        var result = new SetCtor(this);
        for (var item of toSetLikeKeys(other)) {
          if (this.has(item)) result.delete(item);
          else result.add(item);
        }
        return result;
      });

      defineMethod(SetCtor.prototype, 'isSubsetOf', function isSubsetOf(other) {
        for (var item of this) {
          if (!hasInOther(other, item)) return false;
        }
        return true;
      });

      defineMethod(SetCtor.prototype, 'isSupersetOf', function isSupersetOf(other) {
        for (var item of toSetLikeKeys(other)) {
          if (!this.has(item)) return false;
        }
        return true;
      });

      defineMethod(SetCtor.prototype, 'isDisjointFrom', function isDisjointFrom(other) {
        for (var item of this) {
          if (hasInOther(other, item)) return false;
        }
        return true;
      });
    }

    // 9. Iterator Helpers (missing on iOS 15.7; added in Safari 18.2)
    try {
      var IterProto = Obj.getPrototypeOf(Obj.getPrototypeOf([][g.Symbol.iterator]()));
      if (IterProto && !('toArray' in IterProto)) {
        defineMethod(IterProto, 'toArray', function toArray() {
          var res = [];
          for (var v of this) res.push(v);
          return res;
        });
        defineMethod(IterProto, 'map', function* map(fn) {
          var i = 0;
          for (var v of this) yield fn(v, i++);
        });
        defineMethod(IterProto, 'filter', function* filter(fn) {
          var i = 0;
          for (var v of this) if (fn(v, i++)) yield v;
        });
        defineMethod(IterProto, 'take', function* take(limit) {
          var max = g.Math.max(0, g.Math.trunc(Number(limit) || 0));
          var i = 0;
          if (max === 0) return;
          for (var v of this) {
            yield v;
            if (++i >= max) break;
          }
        });
        defineMethod(IterProto, 'drop', function* drop(limit) {
          var skip = g.Math.max(0, g.Math.trunc(Number(limit) || 0));
          var i = 0;
          for (var v of this) {
            if (i++ >= skip) yield v;
          }
        });
        defineMethod(IterProto, 'flatMap', function* flatMap(fn) {
          var i = 0;
          for (var v of this) yield* fn(v, i++);
        });
        defineMethod(IterProto, 'forEach', function forEach(fn) {
          var i = 0;
          for (var v of this) fn(v, i++);
        });
        defineMethod(IterProto, 'some', function some(fn) {
          var i = 0;
          for (var v of this) if (fn(v, i++)) return true;
          return false;
        });
        defineMethod(IterProto, 'every', function every(fn) {
          var i = 0;
          for (var v of this) if (!fn(v, i++)) return false;
          return true;
        });
        defineMethod(IterProto, 'find', function find(fn) {
          var i = 0;
          for (var v of this) if (fn(v, i++)) return v;
          return undefined;
        });
        defineMethod(IterProto, 'reduce', function reduce(fn, initial) {
          var hasInit = arguments.length >= 2;
          var acc = initial;
          var i = 0;
          for (var v of this) {
            if (!hasInit) {
              acc = v;
              hasInit = true;
            } else {
              acc = fn(acc, v, i);
            }
            i++;
          }
          if (!hasInit) throw new g.TypeError('Reduce of empty iterator with no initial value');
          return acc;
        });
        if (!g.Iterator) {
          var IteratorCtor = function Iterator() {};
          IteratorCtor.prototype = IterProto;
          IteratorCtor.from = function from(obj) {
            if (obj == null) throw new g.TypeError('Iterator.from requires an object');
            if (typeof obj[g.Symbol.iterator] === 'function') return obj[g.Symbol.iterator]();
            if (typeof obj.next === 'function') {
              var wrap = (function* () {
                while (true) {
                  var step = obj.next();
                  if (step.done) return;
                  yield step.value;
                }
              })();
              return wrap;
            }
            throw new g.TypeError('Object is not iterable');
          };
          g.Iterator = IteratorCtor;
        }
        applied.push('Iterator.helpers');
      }
    } catch (_) {}

    // 10. RegExp.escape (ES2025)
    if (RegExpCtor && defineMethod(RegExpCtor, 'escape', function escape(str) {
      if (typeof str !== 'string') throw new g.TypeError('RegExp.escape requires a string');
      return str.replace(/[\\^$.*+?()[\]{}|/\-]/g, '\\$&');
    })) {
      applied.push('RegExp.escape');
    }

    // 11. structuredClone (missing in 15.0-15.3, native in 15.7)
    if (typeof g.structuredClone !== 'function') {
      var cloneDeep = function (val, seen) {
        if (val === null || typeof val !== 'object') return val;
        if (seen.has(val)) return seen.get(val);
        if (val instanceof g.Date) return new g.Date(val.getTime());
        if (val instanceof RegExpCtor) return new RegExpCtor(val.source, val.flags);
        if (MapCtor && val instanceof MapCtor) {
          var m = new MapCtor();
          seen.set(val, m);
          val.forEach(function (v, k) {
            m.set(cloneDeep(k, seen), cloneDeep(v, seen));
          });
          return m;
        }
        if (SetCtor && val instanceof SetCtor) {
          var s = new SetCtor();
          seen.set(val, s);
          val.forEach(function (v) {
            s.add(cloneDeep(v, seen));
          });
          return s;
        }
        if (g.ArrayBuffer && val instanceof g.ArrayBuffer) return val.slice(0);
        if (g.ArrayBuffer && g.ArrayBuffer.isView && g.ArrayBuffer.isView(val)) {
          return new val.constructor(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength));
        }
        var out = Arr.isArray(val) ? [] : {};
        seen.set(val, out);
        var keys = Obj.keys(val);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          out[k] = cloneDeep(val[k], seen);
        }
        return out;
      };
      defineMethod(g, 'structuredClone', function structuredClone(val) {
        return cloneDeep(val, MapCtor ? new MapCtor() : { has: function () { return false; }, set: function () {} });
      });
      applied.push('structuredClone');
    }

    // 12. crypto.randomUUID (missing in 15.0-15.3 or non-secure HTTP contexts!)
    if (g.crypto && typeof g.crypto.randomUUID !== 'function') {
      try {
        defineMethod(g.crypto, 'randomUUID', function randomUUID() {
          var bytes = new g.Uint8Array(16);
          if (typeof g.crypto.getRandomValues === 'function') {
            g.crypto.getRandomValues(bytes);
          } else {
            for (var i = 0; i < 16; i++) bytes[i] = g.Math.floor(g.Math.random() * 256);
          }
          bytes[6] = (bytes[6] & 0x0f) | 0x40;
          bytes[8] = (bytes[8] & 0x3f) | 0x80;
          var hex = [];
          for (var j = 0; j < 16; j++) hex.push((bytes[j] + 0x100).toString(16).slice(1));
          return (
            hex[0] + hex[1] + hex[2] + hex[3] + '-' +
            hex[4] + hex[5] + '-' +
            hex[6] + hex[7] + '-' +
            hex[8] + hex[9] + '-' +
            hex[10] + hex[11] + hex[12] + hex[13] + hex[14] + hex[15]
          );
        });
        applied.push('crypto.randomUUID');
      } catch (_) {}
    }

    // 13. requestIdleCallback & cancelIdleCallback (missing in Safari iOS 15.7!)
    if (typeof g.requestIdleCallback !== 'function') {
      defineMethod(g, 'requestIdleCallback', function requestIdleCallback(cb, opts) {
        var start = g.Date.now();
        var timeout = opts && typeof opts.timeout === 'number' ? g.Math.min(opts.timeout, 50) : 1;
        return g.setTimeout(function () {
          cb({
            didTimeout: false,
            timeRemaining: function () {
              return g.Math.max(0, 50 - (g.Date.now() - start));
            }
          });
        }, timeout);
      });
      defineMethod(g, 'cancelIdleCallback', function cancelIdleCallback(id) {
        g.clearTimeout(id);
      });
      applied.push('requestIdleCallback');
    }

    // 14. BroadcastChannel fallback (missing in 15.0-15.3)
    if (typeof g.BroadcastChannel !== 'function') {
      var channels = {};
      var BC = function BroadcastChannel(name) {
        this.name = Str(name);
        this.onmessage = null;
        this._closed = false;
        this._listeners = [];
        if (!channels[this.name]) channels[this.name] = [];
        channels[this.name].push(this);
      };
      BC.prototype.postMessage = function (msg) {
        if (this._closed) throw new g.Error('BroadcastChannel is closed');
        var self = this;
        var peers = (channels[this.name] || []).slice();
        g.setTimeout(function () {
          for (var i = 0; i < peers.length; i++) {
            var peer = peers[i];
            if (peer !== self && !peer._closed) {
              var evt = { data: msg, type: 'message', target: peer };
              if (typeof peer.onmessage === 'function') peer.onmessage(evt);
              for (var j = 0; j < peer._listeners.length; j++) peer._listeners[j](evt);
            }
          }
        }, 0);
      };
      BC.prototype.addEventListener = function (type, fn) {
        if (type === 'message' && typeof fn === 'function') this._listeners.push(fn);
      };
      BC.prototype.removeEventListener = function (type, fn) {
        if (type === 'message') {
          this._listeners = this._listeners.filter(function (l) { return l !== fn; });
        }
      };
      BC.prototype.close = function () {
        this._closed = true;
        if (channels[this.name]) {
          var self = this;
          channels[this.name] = channels[this.name].filter(function (c) { return c !== self; });
        }
      };
      defineMethod(g, 'BroadcastChannel', BC);
      applied.push('BroadcastChannel');
    }
  }

  /**
   * Evaluate simple `calc(48rem - .02px)` expressions inside `@media` / `@container` conditions,
   * because Safari 15.x rejects `calc()` inside media queries.
   */
  function evalSimpleMediaCalc(expr) {
    return expr.replace(/calc\(\s*([0-9.]+)(rem|em|px)\s*([+-])\s*([0-9.]+)(rem|em|px)\s*\)/gi, function (_, v1, u1, op, v2, u2) {
      var px1 = parseFloat(v1) * (u1.toLowerCase() === 'px' ? 1 : 16);
      var px2 = parseFloat(v2) * (u2.toLowerCase() === 'px' ? 1 : 16);
      if (isNaN(px1) || isNaN(px2)) return _;
      var res = op === '+' ? px1 + px2 : px1 - px2;
      return Number(res.toFixed(4)) + 'px';
    });
  }

  function adjustStrictBoundValue(rawVal, deltaPx) {
    var trimmed = rawVal.trim();
    var m = trimmed.match(/^([0-9]*\.?[0-9]+)\s*(px|rem|em)$/i);
    if (!m) return trimmed;
    var num = parseFloat(m[1]);
    var unit = m[2].toLowerCase();
    var px = unit === 'px' ? num : num * 16;
    var adjusted = Math.max(0, px + deltaPx);
    return Number(adjusted.toFixed(4)) + 'px';
  }

  function normalizeRangeProp(prop) {
    var p = prop.toLowerCase();
    if (p === 'inline-size') return 'width';
    if (p === 'block-size') return 'height';
    return p;
  }

  function convertSingleComparison(propRaw, op, valRaw) {
    var prop = normalizeRangeProp(propRaw);
    var val = valRaw.trim();
    if (prop === 'resolution') {
      var dpiMatch = val.match(/^([0-9.]+)\s*dpi$/i);
      if (dpiMatch && (op === '>=' || op === '>')) {
        var ratio = Number((parseFloat(dpiMatch[1]) / 96).toFixed(2));
        return '(-webkit-min-device-pixel-ratio: ' + ratio + ')';
      }
      var dppxMatch = val.match(/^([0-9.]+)\s*(?:dppx|x)$/i);
      if (dppxMatch && (op === '>=' || op === '>')) {
        return '(-webkit-min-device-pixel-ratio: ' + dppxMatch[1] + ')';
      }
    }
    if (op === '>=') return '(min-' + prop + ': ' + val + ')';
    if (op === '<=') return '(max-' + prop + ': ' + val + ')';
    if (op === '>') return '(min-' + prop + ': ' + adjustStrictBoundValue(val, 0.02) + ')';
    if (op === '<') return '(max-' + prop + ': ' + adjustStrictBoundValue(val, -0.02) + ')';
    return '(' + prop + ': ' + val + ')';
  }

  function flipOp(op) {
    if (op === '<') return '>';
    if (op === '<=') return '>=';
    if (op === '>') return '<';
    if (op === '>=') return '<=';
    return op;
  }

  /**
   * Converts a `@media ...` prelude containing CSS Media Queries Level 4 range syntax
   * (e.g. `(width>=768px)`, `(width<=calc(48rem - .02px))`, `(544px <= width < 1012px)`)
   * into Safari 15 compatible `(min-width: ...)` / `(max-width: ...)` syntax.
   */
  function convertMediaPreludeRanges(prelude) {
    if (prelude.indexOf('<') === -1 && prelude.indexOf('>') === -1) return prelude;
    var out = evalSimpleMediaCalc(prelude);

    // 1. Double-sided range: `(544px <= width <= 768px)` or `(544px <= width < 1012px)`
    out = out.replace(
      /\(\s*([^()<>=\s]+)\s*(<=|<|>=|>)\s*(width|height|device-width|device-height|inline-size|block-size|aspect-ratio)\s*(<=|<|>=|>)\s*([^()<>]+?)\s*\)/gi,
      function (_, leftVal, op1, prop, op2, rightVal) {
        return (
          convertSingleComparison(prop, flipOp(op1), leftVal) +
          ' and ' +
          convertSingleComparison(prop, op2, rightVal)
        );
      }
    );

    // 2. Standard single-sided: `(width >= 768px)`, `(width<=767.98px)`, `(resolution>=192dpi)`
    out = out.replace(
      /\(\s*(width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\s*(<=|<|>=|>)\s*([^()<>]+?)\s*\)/gi,
      function (_, prop, op, val) {
        return convertSingleComparison(prop, op, val);
      }
    );

    // 3. Reversed single-sided: `(768px <= width)`
    out = out.replace(
      /\(\s*([^()<>=\s]+)\s*(<=|<|>=|>)\s*(width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\s*\)/gi,
      function (_, val, op, prop) {
        return convertSingleComparison(prop, flipOp(op), val);
      }
    );

    return out;
  }

  /**
   * Transform unsupported modern CSS syntax for older iOS 15 WebKit:
   * - Unwraps `@container (...) { ... }` into `@media (...) { ... }` (all iOS 15 including 15.7)
   * - Converts Media Queries Level 4 range syntax `(width >= 768px)` & `calc()` in `@media` (critical for GitHub & Tailwind v4 / LightningCSS on iOS 15.7!)
   * - Converts `overflow: clip` -> `overflow: hidden` (missing on iOS 15.7; added in Safari 16.0)
   * - Rewrites unescaped `:popover-open` pseudo-class -> `.\:popover-open` so popover polyfill rules aren't dropped on iOS 15.7
   * - Unwraps `@layer name { ... }` and `100dvh` when needed (iOS 15.0 - 15.3)
   */
  function getCssUniversalHelper(g) {
    if (g && g.__SafariRebornCssUniversal__) return g.__SafariRebornCssUniversal__;
    if (typeof root !== 'undefined' && root && root.__SafariRebornCssUniversal__) {
      return root.__SafariRebornCssUniversal__;
    }
    if (typeof require === 'function') {
      try {
        return require('./css-universal.js');
      } catch (_) {}
    }
    return null;
  }

  function transformCssForLegacyWebKit(cssText, caps) {
    if (typeof cssText !== 'string' || !cssText) return cssText;
    var out = cssText;
    var cssUni = getCssUniversalHelper(typeof globalThis !== 'undefined' ? globalThis : null);

    // 0. Native CSS Nesting flattening + color-mix() / oklch() / modern pseudo-selector protection + AVIF CSS url() rewrite
    if (cssUni) {
      if (caps.supportsCssNesting === false) {
        out = cssUni.flattenCssNestingIfNeeded(out, false);
      }
      if (caps.supportsColorMix === false || caps.supportsOklch === false) {
        out = cssUni.downgradeModernColors(
          out,
          caps.supportsColorMix !== false,
          caps.supportsOklch !== false
        );
      }
      out = cssUni.protectModernPseudoSelectors(out);
    }
    if (caps.supportsOverflowClip === false && out.indexOf('avif') !== -1) {
      var avifHelper =
        (typeof globalThis !== 'undefined' && globalThis && globalThis.__SafariRebornAvif__) ||
        (typeof root !== 'undefined' && root && root.__SafariRebornAvif__);
      if (avifHelper && typeof avifHelper.rewriteCssAvifUrls === 'function') {
        out = avifHelper.rewriteCssAvifUrls(out);
      }
    }

    // 1. Container queries fallback (missing on iOS 15.7!)
    if (!caps.supportsContainerQueries && out.indexOf('@container') !== -1) {
      out = out.replace(/@container\s+(?:[a-zA-Z0-9_-]+\s+)?(\([^{]+)\{/g, function (_, cond) {
        return '@media ' + cond.trim() + ' {';
      });
      out = out.replace(/(\d+(?:\.\d+)?)(?:cqw|cqi)\b/g, '$1vw');
      out = out.replace(/(\d+(?:\.\d+)?)(?:cqh|cqb)\b/g, '$1vh');
    }

    // 2. CSS Media Queries Level 4 Range Syntax (`@media (width>=768px)`) -> Safari 15.6 lacks this (Safari 16.4+)!
    if (caps.supportsMediaRange === false && out.indexOf('@media') !== -1 && (out.indexOf('<') !== -1 || out.indexOf('>') !== -1)) {
      out = out.replace(/@media\s*([^{]+)\{/g, function (full, prelude) {
        if (prelude.indexOf('<') === -1 && prelude.indexOf('>') === -1) return full;
        return '@media ' + convertMediaPreludeRanges(prelude).trim() + '{';
      });
    }

    // 3. `overflow: clip` / `overflow-x: clip` / `overflow-y: clip` fallback (Safari 16.0+)
    if (caps.supportsOverflowClip === false && out.indexOf('clip') !== -1) {
      out = out.replace(/\b(overflow(?:-[xy])?\s*:\s*)clip\b/g, '$1hidden');
    }

    // 4. `:popover-open` pseudo-class fallback (Safari 17.0+; prevents selector invalidation on GitHub Primer CSS)
    if (caps.supportsPopover === false && out.indexOf(':popover-open') !== -1) {
      out = out.replace(/(^|[^\\]):popover-open\b/g, '$1.\\:popover-open');
    }

    // 5. Cascade layers fallback (only needed on iOS 15.0-15.3; skipped automatically on 15.7)
    if (!caps.supportsCascadeLayers && out.indexOf('@layer') !== -1) {
      out = out.replace(/@layer\s+[^{;]+;/g, '');
      out = out.replace(/@layer(?:\s+[a-zA-Z0-9_.-]+)?\s*\{/g, '@media all {');
    }

    // 6. Dynamic viewport unit fallback (only needed on iOS 15.0-15.3; skipped on 15.7)
    if (!caps.supportsDvh && /\d+(?:\.\d+)?[dsl]vh\b/.test(out)) {
      out = out.replace(/(\d+(?:\.\d+)?)[dsl]vh\b/g, 'calc(var(--slf-dvh, 1vh) * $1)');
    }

    return out;
  }

  function detectCssCapabilities(g) {
    var cssSupports = g.CSS && typeof g.CSS.supports === 'function' ? g.CSS.supports.bind(g.CSS) : null;
    var supportsMediaRange = false;
    try {
      if (typeof g.matchMedia === 'function') {
        supportsMediaRange = Boolean(g.matchMedia('(width >= 0px)').matches);
      }
    } catch (_) {}

    if (!cssSupports) {
      return {
        supportsContainerQueries: false,
        supportsMediaRange: supportsMediaRange,
        supportsOverflowClip: false,
        supportsPopover: false,
        supportsColorMix: false,
        supportsOklch: false,
        supportsCssNesting: false,
        supportsCascadeLayers: true,
        supportsDvh: true
      };
    }
    var supportsContainerQueries = false;
    var supportsOverflowClip = false;
    var supportsPopover = false;
    var supportsColorMix = false;
    var supportsOklch = false;
    var supportsCssNesting = false;
    var supportsDvh = false;
    var supportsCascadeLayers = false;
    try {
      supportsContainerQueries = cssSupports('container-type', 'inline-size');
    } catch (_) {}
    try {
      supportsOverflowClip = cssSupports('overflow', 'clip');
    } catch (_) {}
    try {
      supportsPopover = cssSupports('selector(:popover-open)');
    } catch (_) {}
    try {
      supportsColorMix = cssSupports('color', 'color-mix(in srgb, red 50%, blue)');
    } catch (_) {}
    try {
      supportsOklch = cssSupports('color', 'oklch(0.5 0.1 180)');
    } catch (_) {}
    try {
      // Relaxed bare-tag CSS Nesting arrived in Safari 17.2 (after `:popover-open` in 17.0)
      supportsCssNesting = supportsPopover && cssSupports('selector(&)');
    } catch (_) {}
    try {
      supportsDvh = cssSupports('height', '100dvh');
    } catch (_) {}
    try {
      supportsCascadeLayers = supportsDvh || cssSupports('selector(:has(*))');
    } catch (_) {
      supportsCascadeLayers = supportsDvh;
    }
    return {
      supportsContainerQueries: supportsContainerQueries,
      supportsMediaRange: supportsMediaRange,
      supportsOverflowClip: supportsOverflowClip,
      supportsPopover: supportsPopover,
      supportsColorMix: supportsColorMix,
      supportsOklch: supportsOklch,
      supportsCssNesting: supportsCssNesting,
      supportsCascadeLayers: supportsCascadeLayers,
      supportsDvh: supportsDvh
    };
  }

  function rebaseRelativeCssUrls(cssText, baseHref, URLCtor) {
    if (!baseHref || !URLCtor || cssText.indexOf('url(') === -1) return cssText;
    return cssText.replace(/url\(\s*(['"]?)([^'")\s]+)\1\s*\)/gi, function (full, quote, rawUrl) {
      if (
        !rawUrl ||
        rawUrl.charAt(0) === '#' ||
        /^(?:data:|blob:|https?:|\/\/)/i.test(rawUrl)
      ) {
        return full;
      }
      try {
        var abs = new URLCtor(rawUrl, baseHref).href;
        return 'url(' + quote + abs + quote + ')';
      } catch (_) {
        return full;
      }
    });
  }

  function installCssAndViewportFixes(g, options, applied) {
    var doc = g.document;
    if (!doc) return;

    var caps = detectCssCapabilities(g);

    // 0. Patch `window.matchMedia` for Media Queries Level 4 range syntax (`(width >= 768px)`) on iOS 15.0-16.3
    if (options.fixCss !== false && caps.supportsMediaRange === false && typeof g.matchMedia === 'function') {
      try {
        var nativeMatchMedia = g.matchMedia.bind(g);
        g.matchMedia = function matchMedia(query) {
          var q =
            typeof query === 'string' && (query.indexOf('<') !== -1 || query.indexOf('>') !== -1)
              ? convertMediaPreludeRanges(query)
              : query;
          return nativeMatchMedia(q);
        };
        applied.push('matchMediaRange');
      } catch (_) {}
    }

    // 1. Live `--slf-dvh` variable & keyboard focus/blur scroll restoration (WebKit Bug 238047 on iOS 15.7)
    if (options.fixViewportAndKeyboard !== false) {
      var updateViewportVar = function () {
        try {
          var h = (g.visualViewport ? g.visualViewport.height : g.innerHeight) || 0;
          if (h > 0 && doc.documentElement && doc.documentElement.style) {
            doc.documentElement.style.setProperty('--slf-dvh', (h * 0.01).toFixed(4) + 'px');
          }
        } catch (_) {}
      };
      updateViewportVar();
      if (g.visualViewport && typeof g.visualViewport.addEventListener === 'function') {
        g.visualViewport.addEventListener('resize', updateViewportVar, { passive: true });
      } else if (typeof g.addEventListener === 'function') {
        g.addEventListener('resize', updateViewportVar, { passive: true });
      }

      // Fix stuck fixed-header / displaced viewport when dismissing iOS 15 soft keyboard
      var preFocusScrollY = null;
      var preFocusScrollX = null;
      doc.addEventListener(
        'focusin',
        function (e) {
          var t = e && e.target;
          if (!t) return;
          var tag = (t.tagName || '').toUpperCase();
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) {
            preFocusScrollY = g.scrollY || g.pageYOffset || 0;
            preFocusScrollX = g.scrollX || g.pageXOffset || 0;
          }
        },
        true
      );

      doc.addEventListener(
        'focusout',
        function (e) {
          var t = e && e.target;
          if (!t) return;
          var tag = (t.tagName || '').toUpperCase();
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) {
            g.setTimeout(function () {
              var active = doc.activeElement;
              var activeTag = active && active.tagName ? active.tagName.toUpperCase() : '';
              if (
                activeTag === 'INPUT' ||
                activeTag === 'TEXTAREA' ||
                activeTag === 'SELECT' ||
                (active && active.isContentEditable)
              ) {
                return;
              }
              // Nudge scroll by 0px to force iOS 15 WebKit compositor to resync fixed layers
              var curX = g.scrollX || g.pageXOffset || 0;
              var curY = g.scrollY || g.pageYOffset || 0;
              var maxScrollY = g.Math.max(
                0,
                (doc.documentElement ? doc.documentElement.scrollHeight : 0) - (g.innerHeight || 0)
              );
              if (curY > maxScrollY && preFocusScrollY !== null) {
                g.scrollTo(preFocusScrollX || 0, g.Math.min(preFocusScrollY, maxScrollY));
              } else {
                g.scrollTo(curX, curY);
              }
            }, 90);
          }
        },
        true
      );
      applied.push('KeyboardScrollFix');
    }

    // 2. Patch BOTH inline `<style>` tags AND external `<link rel="stylesheet">` files
    var needsCssTransform =
      !caps.supportsMediaRange ||
      !caps.supportsContainerQueries ||
      !caps.supportsOverflowClip ||
      !caps.supportsPopover ||
      !caps.supportsColorMix ||
      !caps.supportsOklch ||
      !caps.supportsCssNesting ||
      !caps.supportsCascadeLayers ||
      !caps.supportsDvh;

    if (options.fixCss !== false && needsCssTransform) {
      if (!caps.supportsPopover && doc.createElement) {
        var targetHead = doc.head || doc.documentElement;
        if (targetHead && !(doc.getElementById && doc.getElementById('__slf_popover_ua__'))) {
          var uaStyle = doc.createElement('style');
          uaStyle.id = '__slf_popover_ua__';
          uaStyle.__slfPatched = true;
          uaStyle.textContent = '[popover]:not(.\\:popover-open):not([open]){display:none}';
          if (targetHead.firstChild && targetHead.insertBefore) {
            targetHead.insertBefore(uaStyle, targetHead.firstChild);
          } else if (targetHead.appendChild) {
            targetHead.appendChild(uaStyle);
          }
        }
      }

      var patchStyleNode = function (node) {
        if (!node || node.tagName !== 'STYLE' || node.__slfPatched) return;
        node.__slfPatched = true;
        var raw = node.textContent;
        if (!raw) return;
        var next = transformCssForLegacyWebKit(raw, caps);
        if (next !== raw) {
          node.textContent = next;
        }
      };

      var patchedLinkCount = 0;
      var patchLinkNode = function (link) {
        if (!link || link.tagName !== 'LINK' || link.__slfPatched) return;
        var rel = (link.getAttribute ? link.getAttribute('rel') : link.rel) || '';
        if (rel.toLowerCase().indexOf('stylesheet') === -1) return;
        var href = link.href || (link.getAttribute && link.getAttribute('href'));
        if (!href || typeof g.fetch !== 'function') return;
        if (link.disabled) return;

        link.__slfPatched = true;
        var isSameOrigin = false;
        try {
          isSameOrigin =
            new g.URL(href, g.location ? g.location.href : undefined).origin ===
            (g.location && g.location.origin);
        } catch (_) {}

        g.fetch(href, {
          credentials: isSameOrigin ? 'same-origin' : 'omit',
          cache: 'force-cache'
        })
          .then(function (res) {
            if (!res || !res.ok) return null;
            return res.text();
          })
          .then(function (rawCss) {
            if (!rawCss || !link.parentNode) return;
            var transformed = transformCssForLegacyWebKit(rawCss, caps);
            if (transformed === rawCss) return;

            var rebased = rebaseRelativeCssUrls(transformed, href, g.URL);
            var replacementStyle = doc.createElement('style');
            replacementStyle.__slfPatched = true;
            if (replacementStyle.setAttribute) {
              replacementStyle.setAttribute('data-slf-href', href);
              var mediaAttr = link.getAttribute && link.getAttribute('media');
              if (mediaAttr) {
                replacementStyle.setAttribute('media', convertMediaPreludeRanges(mediaAttr));
              }
            }
            replacementStyle.textContent = rebased;

            if (link.parentNode.insertBefore) {
              link.parentNode.insertBefore(replacementStyle, link.nextSibling || null);
            } else {
              link.parentNode.appendChild(replacementStyle);
            }
            link.disabled = true;
            if (link.remove) link.remove();

            patchedLinkCount++;
            var tagPrefix = 'ExternalCSS(';
            var idx = -1;
            for (var m = 0; m < applied.length; m++) {
              if (applied[m].indexOf(tagPrefix) === 0) {
                idx = m;
                break;
              }
            }
            var label = 'ExternalCSS(' + patchedLinkCount + ')';
            if (idx === -1) applied.push(label);
            else applied[idx] = label;

            if (typeof doc.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
              doc.dispatchEvent(new g.CustomEvent('__SafariLegacyFixPing__'));
            }
          })
          .catch(function () {});
      };

      var scanAllCssNodes = function () {
        if (!doc.querySelectorAll) return;
        var styles = doc.querySelectorAll('style');
        for (var i = 0; i < styles.length; i++) patchStyleNode(styles[i]);
        var links = doc.querySelectorAll('link[rel~="stylesheet"][href], link[rel="stylesheet"][href]');
        for (var j = 0; j < links.length; j++) patchLinkNode(links[j]);
      };

      scanAllCssNodes();
      if (doc.readyState === 'loading' && doc.addEventListener) {
        doc.addEventListener('DOMContentLoaded', scanAllCssNodes, { once: true });
      }

      if (typeof g.MutationObserver === 'function' && doc.documentElement) {
        var obs = new g.MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var mut = mutations[i];
            if (mut.type === 'attributes' && mut.target && mut.target.tagName === 'LINK') {
              mut.target.__slfPatched = false;
              patchLinkNode(mut.target);
              continue;
            }
            var added = mut.addedNodes;
            if (!added) continue;
            for (var j = 0; j < added.length; j++) {
              var n = added[j];
              if (!n || n.nodeType !== 1) continue;
              if (n.tagName === 'STYLE') patchStyleNode(n);
              else if (n.tagName === 'LINK') patchLinkNode(n);
              else if (n.querySelectorAll) {
                var innerS = n.querySelectorAll('style');
                for (var k = 0; k < innerS.length; k++) patchStyleNode(innerS[k]);
                var innerL = n.querySelectorAll('link[rel~="stylesheet"][href], link[rel="stylesheet"][href]');
                for (var l = 0; l < innerL.length; l++) patchLinkNode(innerL[l]);
              }
            }
          }
        });
        obs.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['href', 'disabled']
        });
      }
      applied.push('CSSMediaRange&ContainerFix');
    }
  }

  function computeModernSpoofedUa(origUa, customUa) {
    if (customUa) return customUa;
    var ua = String(origUa || '');
    var isIPad = ua.indexOf('iPad') !== -1;
    var isChrome = ua.indexOf('CriOS/') !== -1;
    if (isChrome) return isIPad ? MODERN_IPAD_CHROME_UA : MODERN_IOS_CHROME_UA;
    return isIPad ? MODERN_IPAD_SAFARI_UA : MODERN_IOS_SAFARI_UA;
  }

  function installUserAgentSpoof(g, customUa, applied) {
    if (!g.navigator) return;
    var targetUa = computeModernSpoofedUa(g.navigator.userAgent, customUa);
    var targetAppVersion = targetUa.replace(/^Mozilla\//, '');
    try {
      Object.defineProperty(g.navigator, 'userAgent', {
        get: function () {
          return targetUa;
        },
        configurable: true
      });
      Object.defineProperty(g.navigator, 'appVersion', {
        get: function () {
          return targetAppVersion;
        },
        configurable: true
      });
      applied.push(targetUa.indexOf('CriOS/') !== -1 ? 'UserAgentSpoof(Chrome131/iOS17.6)' : 'UserAgentSpoof(17.6)');
    } catch (_) {}
  }

  function installDiagnosticsBridge(g, report) {
    var emitToContentScript = function () {
      try {
        if (g.document && typeof g.CustomEvent === 'function') {
          g.document.dispatchEvent(
            new g.CustomEvent('__SafariLegacyFixReport__', {
              detail: JSON.stringify(report)
            })
          );
        }
      } catch (_) {}
    };

    if (typeof g.addEventListener === 'function') {
      g.addEventListener(
        'error',
        function (evt) {
          var msg = String((evt && evt.message) || '');
          var file = String((evt && evt.filename) || '');
          var isRegexSyntax =
            msg.indexOf('Invalid regular expression') !== -1 ||
            msg.indexOf('SyntaxError') !== -1;
          report.errors.push({
            type: isRegexSyntax ? 'Syntax/RegExp' : 'RuntimeError',
            message: msg.slice(0, 240),
            source: file.slice(0, 180),
            line: (evt && evt.lineno) || 0
          });
          if (report.errors.length > 15) report.errors.shift();
          emitToContentScript();
        },
        true
      );

      g.addEventListener('unhandledrejection', function (evt) {
        var reason = evt && evt.reason;
        var msg = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled Promise rejection');
        report.errors.push({
          type: 'PromiseRejection',
          message: msg.slice(0, 240),
          source: '',
          line: 0
        });
        if (report.errors.length > 15) report.errors.shift();
        emitToContentScript();
      });
    }

    if (g.document && typeof g.document.addEventListener === 'function') {
      g.document.addEventListener('__SafariLegacyFixPing__', emitToContentScript);
    }
    emitToContentScript();
  }

  function installLegacyFixes(globalObj, options) {
    var g = globalObj || (typeof window !== 'undefined' ? window : globalThis);
    var opts = options || {};
    if (g.__SAFARI_LEGACY_FIX_INSTALLED__) {
      return g.__SAFARI_LEGACY_FIX_REPORT__;
    }
    if (opts.enabled === false) {
      return { installed: false, applied: [], errors: [] };
    }

    var applied = [];
    if (opts.fixJs !== false) {
      installJsPolyfills(g, applied);
    }
    if (opts.spoofUa === true) {
      installUserAgentSpoof(g, opts.customUa, applied);
    }
    installCssAndViewportFixes(g, opts, applied);

    var report = {
      installed: true,
      applied: applied,
      errors: [],
      timestamp: Date.now()
    };

    g.__SAFARI_LEGACY_FIX_INSTALLED__ = true;
    g.__SAFARI_LEGACY_FIX_REPORT__ = report;
    installDiagnosticsBridge(g, report);
    return report;
  }

  return {
    MODERN_IOS_UA: MODERN_IOS_SAFARI_UA,
    MODERN_IOS_CHROME_UA: MODERN_IOS_CHROME_UA,
    detectCssCapabilities: detectCssCapabilities,
    installLegacyFixes: installLegacyFixes,
    transformCssForLegacyWebKit: transformCssForLegacyWebKit
  };
});

  // --- 2. ES Module + ImportMap + static{} + Lookbehind + Interactive DOM Rescue ---
/**
 * SafariReborn - ES Module & Safari 16.4+ Syntax Rescue Loader (`esm-rescue.js`)
 *
 * Why modern sites (e.g. GitHub, modern React/Rspack/Vite apps) have dead buttons on iOS 15.7:
 * 1. `<script type="importmap">` is ignored completely before Safari 16.4 -> bare imports (`import "react"`) fail immediately!
 * 2. `class X { static { ... } }` (ES2022 class static initialization blocks) throws a parse-time `SyntaxError` before Safari 16.4!
 * 3. Lookbehind regexes `(?<=...)` / `(?<!...)` throw parse-time or runtime `SyntaxError` before Safari 16.4!
 * 4. Strict CSP (`script-src` without `'unsafe-inline'`) blocks page-world polyfills, whereas Safari extension isolated
 *    content-script worlds CAN execute `new Function(...)` exempt from the page's CSP while sharing full DOM & events!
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
   * Strips lookbehind assertions `(?<=...)` / `(?<!...)` inside a regex pattern string
   * so Safari < 16.4 does not throw a fatal `SyntaxError: Invalid regular expression`.
   */
  function sanitizeLookbehindPattern(pattern) {
    if (typeof pattern !== 'string' || pattern.indexOf('(?<') === -1) return pattern;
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
        pattern[i + 2] === '<' &&
        (pattern[i + 3] === '=' || pattern[i + 3] === '!')
      ) {
        var isPositive = pattern[i + 3] === '=';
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
        // For positive lookbehind `(?<=...)` drop assertion to zero-width match;
        // for negative lookbehind `(?<!...)` keep safe zero-width match (or impossible match only if standalone)
        out += isPositive ? '' : '';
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
      try {
        return isNew
          ? flags !== undefined
            ? new NativeRegExp(pattern, flags)
            : new NativeRegExp(pattern)
          : flags !== undefined
          ? NativeRegExp(pattern, flags)
          : NativeRegExp(pattern);
      } catch (err) {
        if (typeof pattern === 'string' && pattern.indexOf('(?<') !== -1) {
          var cleaned = sanitizeLookbehindPattern(pattern);
          return isNew
            ? flags !== undefined
              ? new NativeRegExp(cleaned, flags)
              : new NativeRegExp(cleaned)
            : flags !== undefined
            ? NativeRegExp(cleaned, flags)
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
    // In WebKit isolated content-script worlds (such as `Userscripts` CSP fallback on GitHub),
    // native `customElements.define` either throws or cannot upgrade main-world DOM elements.
    // Whenever native `customElements.define` fails or leaves existing `<tag-name>` un-upgraded,
    // we prototype-upgrade existing & future matching DOM nodes and invoke `connectedCallback()`!
    if (g.customElements && g.document) {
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

        var upgradeSingleNode = function (node, Ctor) {
          if (!node || node.__slfCeUpgraded || node instanceof Ctor) return;
          node.__slfCeUpgraded = true;
          try {
            activeUpgradeNode = node;
            // Calling `new Ctor()` runs `super()` -> `ShimmedHTMLElement` returns `node` ->
            // JS engine stamps all `#private` fields and instance properties directly onto `node`!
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
          if (node.isConnected && typeof node.connectedCallback === 'function') {
            try {
              node.connectedCallback();
            } catch (err) {
              if (g.console && g.console.error) g.console.error('[SLF CustomElement]', err);
            }
          }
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

        var ensureCeMutationObserver = function () {
          if (observerStarted || typeof g.MutationObserver !== 'function' || !g.document.documentElement) return;
          observerStarted = true;
          var mo = new g.MutationObserver(function (mutations) {
            var names = Object.keys(fallbackDefs);
            if (!names.length) return;
            for (var i = 0; i < mutations.length; i++) {
              var added = mutations[i].addedNodes;
              if (!added) continue;
              for (var j = 0; j < added.length; j++) {
                var n = added[j];
                if (!n || n.nodeType !== 1) continue;
                var low = n.tagName ? n.tagName.toLowerCase() : '';
                if (fallbackDefs[low]) upgradeSingleNode(n, fallbackDefs[low]);
                if (n.querySelectorAll) {
                  for (var k = 0; k < names.length; k++) {
                    var tName = names[k];
                    var inner = n.querySelectorAll(tName);
                    for (var m = 0; m < inner.length; m++) {
                      upgradeSingleNode(inner[m], fallbackDefs[tName]);
                    }
                  }
                }
              }
            }
          });
          mo.observe(g.document.documentElement, { childList: true, subtree: true });
        };

        ce.define = function define(name, Ctor, options) {
          var tagName = String(name).toLowerCase();
          var nativeSucceeded = false;
          if (origDefine) {
            try {
              origDefine(tagName, Ctor, options);
              // Check if an existing connected element in DOM actually upgraded to `instanceof Ctor`
              var probe = g.document.querySelector ? g.document.querySelector(tagName) : null;
              if (!probe || probe instanceof Ctor) {
                nativeSucceeded = true;
              }
            } catch (_) {
              nativeSucceeded = false;
            }
          }
          if (!nativeSucceeded) {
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
    if (!hasStaticHint && !hasLookbehindHint) return src;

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
          while (i < len && isIdentChar(src[i])) i++;
          var rawPattern = src.slice(regStart + 1, patEnd);
          if (hasLookbehindHint && rawPattern.indexOf('(?<') !== -1) {
            var cleanedPat = sanitizeLookbehindPattern(rawPattern);
            out.push(src.slice(lastFlush, regStart + 1));
            out.push(cleanedPat || '(?:)');
            lastFlush = patEnd;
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

    // 1. Replace `import.meta.url` / `import.meta`
    out = out.replace(/\bimport\.meta\b/g, '__slf_meta');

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
   * Universal ES Module & Modern JS Syntax Rescue Engine for Safari < 16.4:
   * Triggers automatically when ANY of the following holds:
   * 1) Page uses `<script type="importmap">` (e.g. GitHub)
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

    var esmGraphBooted = false;
    var rescuedClassicUrls = Object.create(null);
    var pageBaseUrl = (g.location && g.location.href) || '';
    var pageOrigin = (g.location && g.location.origin) || '';

    function fetchScriptText(url) {
      var sameOrigin = false;
      try {
        sameOrigin = new g.URL(url, pageBaseUrl).origin === pageOrigin;
      } catch (_) {}
      return g
        .fetch(url, {
          credentials: sameOrigin ? 'same-origin' : 'omit',
          cache: 'force-cache'
        })
        .then(function (res) {
          if (!res.ok) throw new g.Error('HTTP ' + res.status + ' loading ' + url);
          return res.text();
        });
    }

    function rescueSingleClassicScript(scriptUrl) {
      if (!scriptUrl || rescuedClassicUrls[scriptUrl]) return;
      rescuedClassicUrls[scriptUrl] = true;
      fetchScriptText(scriptUrl)
        .then(function (rawSource) {
          var cleaned = rewriteSyntaxTokens(rawSource);
          if (cleaned === rawSource) return;
          // eslint-disable-next-line no-new-func
          var fn = new g.Function(cleaned + '\n//# sourceURL=' + scriptUrl);
          fn.call(g);
          if (report && report.applied && report.applied.indexOf('ClassicScriptSyntaxRescue') === -1) {
            report.applied.push('ClassicScriptSyntaxRescue');
          }
        })
        .catch(function () {});
    }

    function startEsmGraphRescue(reasonTag) {
      if (esmGraphBooted) return;
      var moduleScripts = doc.querySelectorAll ? doc.querySelectorAll('script[type="module"]') : [];
      if (!moduleScripts || !moduleScripts.length) return;
      esmGraphBooted = true;

      var importMap = { imports: {}, scopes: {} };
      var importMapEls = doc.querySelectorAll ? doc.querySelectorAll('script[type="importmap"]') : [];
      for (var im = 0; im < importMapEls.length; im++) {
        try {
          var parsed = JSON.parse(importMapEls[im].textContent || '{}');
          if (parsed.imports) Object.assign(importMap.imports, parsed.imports);
          if (parsed.scopes) Object.assign(importMap.scopes, parsed.scopes);
        } catch (_) {}
      }

      var inFlight = Object.create(null);
      var finalized = Object.create(null);
      var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

      function resolveSpecifier(spec, parentUrl) {
        if (importMap.imports && Object.prototype.hasOwnProperty.call(importMap.imports, spec)) {
          return new g.URL(importMap.imports[spec], pageBaseUrl).href;
        }
        var keys = Object.keys(importMap.imports || {});
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (k.slice(-1) === '/' && spec.indexOf(k) === 0) {
            return new g.URL(importMap.imports[k] + spec.slice(k.length), pageBaseUrl).href;
          }
        }
        return new g.URL(spec, parentUrl || pageBaseUrl).href;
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
        Object.defineProperty(exportsObj, '__esModule', { value: true });

        var nextChain = Object.assign(Object.create(null), chain);
        nextChain[url] = true;

        var p = fetchScriptText(url).then(function (rawSource) {
          var transformed = transformModernJsModule(rawSource);
          var fn = new AsyncFunction(
            '__slf_import',
            '__slf_exports',
            '__slf_meta',
            transformed + '\n//# sourceURL=' + url
          );
          var childImport = function (childSpec) {
            return loadModuleSafe(String(childSpec), url, nextChain);
          };
          return fn(childImport, exportsObj, { url: url }).then(function () {
            finalized[url] = exportsObj;
            return exportsObj;
          });
        });

        inFlight[url] = { promise: p, exportsObj: exportsObj };
        return p;
      }

      function executeInlineModuleSource(inlineCode, idx) {
        var virtualUrl = pageBaseUrl.replace(/#.*$/, '') + '__slf_inline_mod_' + idx + '.js';
        var exportsObj = Object.create(null);
        var transformed = transformModernJsModule(inlineCode);
        var fn = new AsyncFunction(
          '__slf_import',
          '__slf_exports',
          '__slf_meta',
          transformed + '\n//# sourceURL=' + virtualUrl
        );
        var childImport = function (childSpec) {
          return loadModuleSafe(String(childSpec), pageBaseUrl, null);
        };
        return fn(childImport, exportsObj, { url: pageBaseUrl });
      }

      if (report && report.applied) {
        report.applied.push((reasonTag || 'ESMRescue') + '(' + moduleScripts.length + ')');
      }

      var chainPromise = Promise.resolve();
      for (var s = 0; s < moduleScripts.length; s++) {
        (function (scriptEl, index) {
          var src = scriptEl.src || (scriptEl.getAttribute && scriptEl.getAttribute('src'));
          var inlineBody = !src ? scriptEl.textContent || '' : '';
          if (!src && !inlineBody.trim()) return;

          chainPromise = chainPromise
            .then(function () {
              if (src) return loadModuleSafe(src, pageBaseUrl, null);
              return executeInlineModuleSource(inlineBody, index);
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
            });
        })(moduleScripts[s], s);
      }

      if (opts.forceTranspile && doc.querySelectorAll) {
        var classicScripts = doc.querySelectorAll('script[src]:not([type="module"])');
        for (var c = 0; c < classicScripts.length; c++) {
          var cSrc = classicScripts[c].src || classicScripts[c].getAttribute('src');
          if (cSrc) rescueSingleClassicScript(cSrc);
        }
      }
    }

    // Automatic SyntaxError / RegExp Lookbehind crash detector for ANY website!
    if (typeof g.addEventListener === 'function') {
      g.addEventListener(
        'error',
        function (evt) {
          var msg = String((evt && evt.message) || '');
          var isSyntaxCrash =
            msg.indexOf('SyntaxError') !== -1 ||
            msg.indexOf('Invalid regular expression') !== -1 ||
            msg.indexOf('Unexpected token') !== -1 ||
            msg.indexOf('Module specifier') !== -1;
          if (!isSyntaxCrash) return;

          var failedUrl = (evt && evt.filename) || '';
          var hasModules = Boolean(doc.querySelector && doc.querySelector('script[type="module"]'));
          if (hasModules && !esmGraphBooted) {
            if (doc.readyState === 'loading') {
              doc.addEventListener(
                'DOMContentLoaded',
                function () {
                  startEsmGraphRescue('AutoSyntaxESMRescue');
                },
                { once: true }
              );
            } else {
              startEsmGraphRescue('AutoSyntaxESMRescue');
            }
          } else if (failedUrl && /^https?:/i.test(failedUrl)) {
            rescueSingleClassicScript(failedUrl);
          }
        },
        true
      );
    }

    function checkProactiveRescue() {
      var hasImportMap = Boolean(doc.querySelector && doc.querySelector('script[type="importmap"]'));
      if (hasImportMap) {
        startEsmGraphRescue('ESM&ImportMapRescue');
      } else if (opts.forceTranspile) {
        startEsmGraphRescue('ForceTranspileRescue');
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

  // --- 3. Shadow DOM Control Sheet & Rescue Pill ---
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
              '<div class="title">SafariReborn 全量内核增强 v2.0</div>' +
              '<div class="sub">' + (g.location.hostname || '本地页面') + ' · 内置 core-js 全家桶 + 通用编译器</div>' +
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

      root.getElementById('slfClose').addEventListener('click', function () {
        panelVisible = false;
        backdrop.classList.remove('open');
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
        "/**\n * SafariLegacyFix - Main World Polyfill & CSS/Viewport Engine\n * Target: iOS 15.0 - 15.8 (Specially tuned for iOS 15.7 / Safari 15.6 / WebKit 613)\n *\n * This module exports `installLegacyFixes(globalObj, options)` so it can both:\n * 1. Run synchronously at `document_start` inside the page's MAIN world\n * 2. Be thoroughly unit-tested inside a simulated iOS 15.7 / 15.0 VM context in Node.js\n */\n(function (root, factory) {\n  if (typeof module === 'object' && module.exports) {\n    module.exports = factory();\n  } else {\n    var api = factory();\n    root.__SafariLegacyFixFactory__ = api;\n    if (root.__SAFARI_LEGACY_FIX_AUTO_RUN__ !== false) {\n      api.installLegacyFixes(root, root.__SAFARI_LEGACY_FIX_CONFIG__ || {});\n    }\n  }\n})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {\n  'use strict';\n\n  var MODERN_IOS_SAFARI_UA =\n    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';\n  var MODERN_IOS_CHROME_UA =\n    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';\n  var MODERN_IPAD_CHROME_UA =\n    'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';\n  var MODERN_IPAD_SAFARI_UA =\n    'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';\n\n  function defineMethod(target, name, fn) {\n    if (!target || target[name] !== undefined) return false;\n    try {\n      Object.defineProperty(target, name, {\n        value: fn,\n        writable: true,\n        configurable: true,\n        enumerable: false\n      });\n      return true;\n    } catch (_) {\n      return false;\n    }\n  }\n\n  function installJsPolyfills(g, applied) {\n    var Obj = g.Object;\n    var Arr = g.Array;\n    var Str = g.String;\n    var Prom = g.Promise;\n    var SetCtor = g.Set;\n    var MapCtor = g.Map;\n    var RegExpCtor = g.RegExp;\n\n    // 1. Object.hasOwn (missing in iOS 15.0-15.3, native in 15.7)\n    if (defineMethod(Obj, 'hasOwn', function hasOwn(obj, prop) {\n      if (obj == null) throw new g.TypeError('Cannot convert undefined or null to object');\n      return Obj.prototype.hasOwnProperty.call(Obj(obj), prop);\n    })) {\n      applied.push('Object.hasOwn');\n    }\n\n    // 2. Object.groupBy & Map.groupBy (missing across ALL iOS 15 including 15.7; added in 17.4)\n    if (defineMethod(Obj, 'groupBy', function groupBy(items, callbackFn) {\n      if (items == null) throw new g.TypeError('Object.groupBy called on null or undefined');\n      if (typeof callbackFn !== 'function') throw new g.TypeError('callbackFn must be a function');\n      var result = Obj.create(null);\n      var k = 0;\n      for (var item of items) {\n        var key = callbackFn(item, k++);\n        var propKey = typeof key === 'symbol' ? key : Str(key);\n        if (!Obj.prototype.hasOwnProperty.call(result, propKey)) {\n          result[propKey] = [item];\n        } else {\n          result[propKey].push(item);\n        }\n      }\n      return result;\n    })) {\n      applied.push('Object.groupBy');\n    }\n\n    if (MapCtor && defineMethod(MapCtor, 'groupBy', function groupBy(items, callbackFn) {\n      if (items == null) throw new g.TypeError('Map.groupBy called on null or undefined');\n      if (typeof callbackFn !== 'function') throw new g.TypeError('callbackFn must be a function');\n      var map = new MapCtor();\n      var k = 0;\n      for (var item of items) {\n        var key = callbackFn(item, k++);\n        var bucket = map.get(key);\n        if (!bucket) {\n          map.set(key, [item]);\n        } else {\n          bucket.push(item);\n        }\n      }\n      return map;\n    })) {\n      applied.push('Map.groupBy');\n    }\n\n    // 3. Array / String / TypedArray .at(), .findLast(), .findLastIndex() (15.0-15.3 fallback)\n    function atImpl(n) {\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      var relativeIndex = g.Math.trunc(Number(n) || 0);\n      var k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;\n      if (k < 0 || k >= len) return undefined;\n      return O[k];\n    }\n\n    if (defineMethod(Arr.prototype, 'at', atImpl)) applied.push('Array.prototype.at');\n    if (defineMethod(Str.prototype, 'at', atImpl)) applied.push('String.prototype.at');\n\n    function findLastImpl(predicate, thisArg) {\n      if (this == null) throw new g.TypeError('this is null or not defined');\n      if (typeof predicate !== 'function') throw new g.TypeError('predicate must be a function');\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      for (var k = len - 1; k >= 0; k--) {\n        var val = O[k];\n        if (predicate.call(thisArg, val, k, O)) return val;\n      }\n      return undefined;\n    }\n\n    function findLastIndexImpl(predicate, thisArg) {\n      if (this == null) throw new g.TypeError('this is null or not defined');\n      if (typeof predicate !== 'function') throw new g.TypeError('predicate must be a function');\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      for (var k = len - 1; k >= 0; k--) {\n        if (predicate.call(thisArg, O[k], k, O)) return k;\n      }\n      return -1;\n    }\n\n    if (defineMethod(Arr.prototype, 'findLast', findLastImpl)) applied.push('Array.prototype.findLast');\n    if (defineMethod(Arr.prototype, 'findLastIndex', findLastIndexImpl)) applied.push('Array.prototype.findLastIndex');\n\n    // 4. ES2023 Change Array by Copy: toSorted, toReversed, toSpliced, with (CRITICAL for iOS 15.7!)\n    if (defineMethod(Arr.prototype, 'toSorted', function toSorted(compareFn) {\n      if (compareFn !== undefined && typeof compareFn !== 'function') {\n        throw new g.TypeError('Comparefn must be a function');\n      }\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      var copy = new Arr(len);\n      for (var i = 0; i < len; i++) copy[i] = O[i];\n      return compareFn !== undefined ? copy.sort(compareFn) : copy.sort();\n    })) {\n      applied.push('Array.prototype.toSorted');\n    }\n\n    if (defineMethod(Arr.prototype, 'toReversed', function toReversed() {\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      var copy = new Arr(len);\n      for (var i = 0; i < len; i++) copy[i] = O[len - 1 - i];\n      return copy;\n    })) {\n      applied.push('Array.prototype.toReversed');\n    }\n\n    if (defineMethod(Arr.prototype, 'toSpliced', function toSpliced(start, skipCount) {\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      var copy = new Arr(len);\n      for (var i = 0; i < len; i++) copy[i] = O[i];\n      var args = Arr.prototype.slice.call(arguments);\n      Arr.prototype.splice.apply(copy, args);\n      return copy;\n    })) {\n      applied.push('Array.prototype.toSpliced');\n    }\n\n    if (defineMethod(Arr.prototype, 'with', function arrayWith(index, value) {\n      var O = Obj(this);\n      var len = O.length >>> 0;\n      var rel = g.Math.trunc(Number(index) || 0);\n      var actual = rel < 0 ? len + rel : rel;\n      if (actual < 0 || actual >= len) throw new g.RangeError('Invalid index : ' + index);\n      var copy = new Arr(len);\n      for (var i = 0; i < len; i++) copy[i] = i === actual ? value : O[i];\n      return copy;\n    })) {\n      applied.push('Array.prototype.with');\n    }\n\n    // TypedArray immutable methods (iOS 15.7 lacks toSorted/toReversed/with on TypedArray)\n    var TypedArrayProto = g.Uint8Array ? Obj.getPrototypeOf(g.Uint8Array.prototype) : null;\n    if (TypedArrayProto) {\n      defineMethod(TypedArrayProto, 'at', atImpl);\n      defineMethod(TypedArrayProto, 'findLast', findLastImpl);\n      defineMethod(TypedArrayProto, 'findLastIndex', findLastIndexImpl);\n      if (defineMethod(TypedArrayProto, 'toSorted', function toSorted(compareFn) {\n        if (compareFn !== undefined && typeof compareFn !== 'function') {\n          throw new g.TypeError('Comparefn must be a function');\n        }\n        var copy = new this.constructor(this);\n        return compareFn !== undefined ? copy.sort(compareFn) : copy.sort();\n      })) {\n        applied.push('TypedArray.prototype.toSorted');\n      }\n      defineMethod(TypedArrayProto, 'toReversed', function toReversed() {\n        var copy = new this.constructor(this);\n        return copy.reverse();\n      });\n      defineMethod(TypedArrayProto, 'with', function typedWith(index, value) {\n        var len = this.length >>> 0;\n        var rel = g.Math.trunc(Number(index) || 0);\n        var actual = rel < 0 ? len + rel : rel;\n        if (actual < 0 || actual >= len) throw new g.RangeError('Invalid index');\n        var copy = new this.constructor(this);\n        copy[actual] = value;\n        return copy;\n      });\n    }\n\n    // 5. Promise.withResolvers & Promise.try (CRITICAL for PDF.js v4+ & modern AI web apps on iOS 15.7)\n    if (Prom && defineMethod(Prom, 'withResolvers', function withResolvers() {\n      var resolve, reject;\n      var promise = new this(function (res, rej) {\n        resolve = res;\n        reject = rej;\n      });\n      return { promise: promise, resolve: resolve, reject: reject };\n    })) {\n      applied.push('Promise.withResolvers');\n    }\n\n    if (Prom && defineMethod(Prom, 'try', function promiseTry(callbackFn) {\n      if (typeof callbackFn !== 'function') {\n        return Prom.reject(new g.TypeError('Promise.try requires a function'));\n      }\n      var args = Arr.prototype.slice.call(arguments, 1);\n      return new this(function (resolve) {\n        resolve(callbackFn.apply(undefined, args));\n      });\n    })) {\n      applied.push('Promise.try');\n    }\n\n    // 6. URL.canParse & URL.parse (missing on iOS 15.7; added in Safari 17 / 18)\n    if (g.URL) {\n      if (defineMethod(g.URL, 'canParse', function canParse(url, base) {\n        try {\n          if (base !== undefined) {\n            new g.URL(url, base);\n          } else {\n            new g.URL(url);\n          }\n          return true;\n        } catch (_) {\n          return false;\n        }\n      })) {\n        applied.push('URL.canParse');\n      }\n\n      if (defineMethod(g.URL, 'parse', function parse(url, base) {\n        try {\n          return base !== undefined ? new g.URL(url, base) : new g.URL(url);\n        } catch (_) {\n          return null;\n        }\n      })) {\n        applied.push('URL.parse');\n      }\n    }\n\n    // 7. AbortSignal.timeout & AbortSignal.any (missing on iOS 15.7)\n    if (g.AbortSignal && g.AbortController) {\n      if (defineMethod(g.AbortSignal, 'timeout', function timeout(ms) {\n        var controller = new g.AbortController();\n        var err = typeof g.DOMException === 'function'\n          ? new g.DOMException('The operation timed out.', 'TimeoutError')\n          : new g.Error('TimeoutError');\n        g.setTimeout(function () {\n          try {\n            controller.abort(err);\n          } catch (_) {\n            controller.abort();\n          }\n        }, Number(ms) || 0);\n        return controller.signal;\n      })) {\n        applied.push('AbortSignal.timeout');\n      }\n\n      if (defineMethod(g.AbortSignal, 'any', function any(signals) {\n        var controller = new g.AbortController();\n        for (var sig of signals) {\n          if (!sig) continue;\n          if (sig.aborted) {\n            try {\n              controller.abort(sig.reason);\n            } catch (_) {\n              controller.abort();\n            }\n            return controller.signal;\n          }\n          sig.addEventListener(\n            'abort',\n            function onAbort(e) {\n              try {\n                controller.abort(e.target ? e.target.reason : undefined);\n              } catch (_) {\n                controller.abort();\n              }\n            },\n            { once: true, signal: controller.signal }\n          );\n        }\n        return controller.signal;\n      })) {\n        applied.push('AbortSignal.any');\n      }\n    }\n\n    // 8. ES2025 Set Methods (missing on iOS 15.7; added in Safari 17)\n    if (SetCtor && SetCtor.prototype) {\n      var toSetLikeKeys = function (other) {\n        if (other == null) throw new g.TypeError('Set operation requires an object');\n        if (other instanceof SetCtor || typeof other.keys === 'function') {\n          return Arr.from(other.keys());\n        }\n        if (typeof other[g.Symbol.iterator] === 'function') {\n          return Arr.from(other);\n        }\n        throw new g.TypeError('Invalid Set-like object');\n      };\n\n      var hasInOther = function (other, val) {\n        if (typeof other.has === 'function') return Boolean(other.has(val));\n        var list = toSetLikeKeys(other);\n        return list.indexOf(val) !== -1;\n      };\n\n      if (defineMethod(SetCtor.prototype, 'union', function union(other) {\n        var result = new SetCtor(this);\n        for (var item of toSetLikeKeys(other)) result.add(item);\n        return result;\n      })) {\n        applied.push('Set.prototype.union/*');\n      }\n\n      defineMethod(SetCtor.prototype, 'intersection', function intersection(other) {\n        var result = new SetCtor();\n        for (var item of this) {\n          if (hasInOther(other, item)) result.add(item);\n        }\n        return result;\n      });\n\n      defineMethod(SetCtor.prototype, 'difference', function difference(other) {\n        var result = new SetCtor(this);\n        for (var item of toSetLikeKeys(other)) result.delete(item);\n        return result;\n      });\n\n      defineMethod(SetCtor.prototype, 'symmetricDifference', function symmetricDifference(other) {\n        var result = new SetCtor(this);\n        for (var item of toSetLikeKeys(other)) {\n          if (this.has(item)) result.delete(item);\n          else result.add(item);\n        }\n        return result;\n      });\n\n      defineMethod(SetCtor.prototype, 'isSubsetOf', function isSubsetOf(other) {\n        for (var item of this) {\n          if (!hasInOther(other, item)) return false;\n        }\n        return true;\n      });\n\n      defineMethod(SetCtor.prototype, 'isSupersetOf', function isSupersetOf(other) {\n        for (var item of toSetLikeKeys(other)) {\n          if (!this.has(item)) return false;\n        }\n        return true;\n      });\n\n      defineMethod(SetCtor.prototype, 'isDisjointFrom', function isDisjointFrom(other) {\n        for (var item of this) {\n          if (hasInOther(other, item)) return false;\n        }\n        return true;\n      });\n    }\n\n    // 9. Iterator Helpers (missing on iOS 15.7; added in Safari 18.2)\n    try {\n      var IterProto = Obj.getPrototypeOf(Obj.getPrototypeOf([][g.Symbol.iterator]()));\n      if (IterProto && !('toArray' in IterProto)) {\n        defineMethod(IterProto, 'toArray', function toArray() {\n          var res = [];\n          for (var v of this) res.push(v);\n          return res;\n        });\n        defineMethod(IterProto, 'map', function* map(fn) {\n          var i = 0;\n          for (var v of this) yield fn(v, i++);\n        });\n        defineMethod(IterProto, 'filter', function* filter(fn) {\n          var i = 0;\n          for (var v of this) if (fn(v, i++)) yield v;\n        });\n        defineMethod(IterProto, 'take', function* take(limit) {\n          var max = g.Math.max(0, g.Math.trunc(Number(limit) || 0));\n          var i = 0;\n          if (max === 0) return;\n          for (var v of this) {\n            yield v;\n            if (++i >= max) break;\n          }\n        });\n        defineMethod(IterProto, 'drop', function* drop(limit) {\n          var skip = g.Math.max(0, g.Math.trunc(Number(limit) || 0));\n          var i = 0;\n          for (var v of this) {\n            if (i++ >= skip) yield v;\n          }\n        });\n        defineMethod(IterProto, 'flatMap', function* flatMap(fn) {\n          var i = 0;\n          for (var v of this) yield* fn(v, i++);\n        });\n        defineMethod(IterProto, 'forEach', function forEach(fn) {\n          var i = 0;\n          for (var v of this) fn(v, i++);\n        });\n        defineMethod(IterProto, 'some', function some(fn) {\n          var i = 0;\n          for (var v of this) if (fn(v, i++)) return true;\n          return false;\n        });\n        defineMethod(IterProto, 'every', function every(fn) {\n          var i = 0;\n          for (var v of this) if (!fn(v, i++)) return false;\n          return true;\n        });\n        defineMethod(IterProto, 'find', function find(fn) {\n          var i = 0;\n          for (var v of this) if (fn(v, i++)) return v;\n          return undefined;\n        });\n        defineMethod(IterProto, 'reduce', function reduce(fn, initial) {\n          var hasInit = arguments.length >= 2;\n          var acc = initial;\n          var i = 0;\n          for (var v of this) {\n            if (!hasInit) {\n              acc = v;\n              hasInit = true;\n            } else {\n              acc = fn(acc, v, i);\n            }\n            i++;\n          }\n          if (!hasInit) throw new g.TypeError('Reduce of empty iterator with no initial value');\n          return acc;\n        });\n        if (!g.Iterator) {\n          var IteratorCtor = function Iterator() {};\n          IteratorCtor.prototype = IterProto;\n          IteratorCtor.from = function from(obj) {\n            if (obj == null) throw new g.TypeError('Iterator.from requires an object');\n            if (typeof obj[g.Symbol.iterator] === 'function') return obj[g.Symbol.iterator]();\n            if (typeof obj.next === 'function') {\n              var wrap = (function* () {\n                while (true) {\n                  var step = obj.next();\n                  if (step.done) return;\n                  yield step.value;\n                }\n              })();\n              return wrap;\n            }\n            throw new g.TypeError('Object is not iterable');\n          };\n          g.Iterator = IteratorCtor;\n        }\n        applied.push('Iterator.helpers');\n      }\n    } catch (_) {}\n\n    // 10. RegExp.escape (ES2025)\n    if (RegExpCtor && defineMethod(RegExpCtor, 'escape', function escape(str) {\n      if (typeof str !== 'string') throw new g.TypeError('RegExp.escape requires a string');\n      return str.replace(/[\\\\^$.*+?()[\\]{}|/\\-]/g, '\\\\$&');\n    })) {\n      applied.push('RegExp.escape');\n    }\n\n    // 11. structuredClone (missing in 15.0-15.3, native in 15.7)\n    if (typeof g.structuredClone !== 'function') {\n      var cloneDeep = function (val, seen) {\n        if (val === null || typeof val !== 'object') return val;\n        if (seen.has(val)) return seen.get(val);\n        if (val instanceof g.Date) return new g.Date(val.getTime());\n        if (val instanceof RegExpCtor) return new RegExpCtor(val.source, val.flags);\n        if (MapCtor && val instanceof MapCtor) {\n          var m = new MapCtor();\n          seen.set(val, m);\n          val.forEach(function (v, k) {\n            m.set(cloneDeep(k, seen), cloneDeep(v, seen));\n          });\n          return m;\n        }\n        if (SetCtor && val instanceof SetCtor) {\n          var s = new SetCtor();\n          seen.set(val, s);\n          val.forEach(function (v) {\n            s.add(cloneDeep(v, seen));\n          });\n          return s;\n        }\n        if (g.ArrayBuffer && val instanceof g.ArrayBuffer) return val.slice(0);\n        if (g.ArrayBuffer && g.ArrayBuffer.isView && g.ArrayBuffer.isView(val)) {\n          return new val.constructor(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength));\n        }\n        var out = Arr.isArray(val) ? [] : {};\n        seen.set(val, out);\n        var keys = Obj.keys(val);\n        for (var i = 0; i < keys.length; i++) {\n          var k = keys[i];\n          out[k] = cloneDeep(val[k], seen);\n        }\n        return out;\n      };\n      defineMethod(g, 'structuredClone', function structuredClone(val) {\n        return cloneDeep(val, MapCtor ? new MapCtor() : { has: function () { return false; }, set: function () {} });\n      });\n      applied.push('structuredClone');\n    }\n\n    // 12. crypto.randomUUID (missing in 15.0-15.3 or non-secure HTTP contexts!)\n    if (g.crypto && typeof g.crypto.randomUUID !== 'function') {\n      try {\n        defineMethod(g.crypto, 'randomUUID', function randomUUID() {\n          var bytes = new g.Uint8Array(16);\n          if (typeof g.crypto.getRandomValues === 'function') {\n            g.crypto.getRandomValues(bytes);\n          } else {\n            for (var i = 0; i < 16; i++) bytes[i] = g.Math.floor(g.Math.random() * 256);\n          }\n          bytes[6] = (bytes[6] & 0x0f) | 0x40;\n          bytes[8] = (bytes[8] & 0x3f) | 0x80;\n          var hex = [];\n          for (var j = 0; j < 16; j++) hex.push((bytes[j] + 0x100).toString(16).slice(1));\n          return (\n            hex[0] + hex[1] + hex[2] + hex[3] + '-' +\n            hex[4] + hex[5] + '-' +\n            hex[6] + hex[7] + '-' +\n            hex[8] + hex[9] + '-' +\n            hex[10] + hex[11] + hex[12] + hex[13] + hex[14] + hex[15]\n          );\n        });\n        applied.push('crypto.randomUUID');\n      } catch (_) {}\n    }\n\n    // 13. requestIdleCallback & cancelIdleCallback (missing in Safari iOS 15.7!)\n    if (typeof g.requestIdleCallback !== 'function') {\n      defineMethod(g, 'requestIdleCallback', function requestIdleCallback(cb, opts) {\n        var start = g.Date.now();\n        var timeout = opts && typeof opts.timeout === 'number' ? g.Math.min(opts.timeout, 50) : 1;\n        return g.setTimeout(function () {\n          cb({\n            didTimeout: false,\n            timeRemaining: function () {\n              return g.Math.max(0, 50 - (g.Date.now() - start));\n            }\n          });\n        }, timeout);\n      });\n      defineMethod(g, 'cancelIdleCallback', function cancelIdleCallback(id) {\n        g.clearTimeout(id);\n      });\n      applied.push('requestIdleCallback');\n    }\n\n    // 14. BroadcastChannel fallback (missing in 15.0-15.3)\n    if (typeof g.BroadcastChannel !== 'function') {\n      var channels = {};\n      var BC = function BroadcastChannel(name) {\n        this.name = Str(name);\n        this.onmessage = null;\n        this._closed = false;\n        this._listeners = [];\n        if (!channels[this.name]) channels[this.name] = [];\n        channels[this.name].push(this);\n      };\n      BC.prototype.postMessage = function (msg) {\n        if (this._closed) throw new g.Error('BroadcastChannel is closed');\n        var self = this;\n        var peers = (channels[this.name] || []).slice();\n        g.setTimeout(function () {\n          for (var i = 0; i < peers.length; i++) {\n            var peer = peers[i];\n            if (peer !== self && !peer._closed) {\n              var evt = { data: msg, type: 'message', target: peer };\n              if (typeof peer.onmessage === 'function') peer.onmessage(evt);\n              for (var j = 0; j < peer._listeners.length; j++) peer._listeners[j](evt);\n            }\n          }\n        }, 0);\n      };\n      BC.prototype.addEventListener = function (type, fn) {\n        if (type === 'message' && typeof fn === 'function') this._listeners.push(fn);\n      };\n      BC.prototype.removeEventListener = function (type, fn) {\n        if (type === 'message') {\n          this._listeners = this._listeners.filter(function (l) { return l !== fn; });\n        }\n      };\n      BC.prototype.close = function () {\n        this._closed = true;\n        if (channels[this.name]) {\n          var self = this;\n          channels[this.name] = channels[this.name].filter(function (c) { return c !== self; });\n        }\n      };\n      defineMethod(g, 'BroadcastChannel', BC);\n      applied.push('BroadcastChannel');\n    }\n  }\n\n  /**\n   * Evaluate simple `calc(48rem - .02px)` expressions inside `@media` / `@container` conditions,\n   * because Safari 15.x rejects `calc()` inside media queries.\n   */\n  function evalSimpleMediaCalc(expr) {\n    return expr.replace(/calc\\(\\s*([0-9.]+)(rem|em|px)\\s*([+-])\\s*([0-9.]+)(rem|em|px)\\s*\\)/gi, function (_, v1, u1, op, v2, u2) {\n      var px1 = parseFloat(v1) * (u1.toLowerCase() === 'px' ? 1 : 16);\n      var px2 = parseFloat(v2) * (u2.toLowerCase() === 'px' ? 1 : 16);\n      if (isNaN(px1) || isNaN(px2)) return _;\n      var res = op === '+' ? px1 + px2 : px1 - px2;\n      return Number(res.toFixed(4)) + 'px';\n    });\n  }\n\n  function adjustStrictBoundValue(rawVal, deltaPx) {\n    var trimmed = rawVal.trim();\n    var m = trimmed.match(/^([0-9]*\\.?[0-9]+)\\s*(px|rem|em)$/i);\n    if (!m) return trimmed;\n    var num = parseFloat(m[1]);\n    var unit = m[2].toLowerCase();\n    var px = unit === 'px' ? num : num * 16;\n    var adjusted = Math.max(0, px + deltaPx);\n    return Number(adjusted.toFixed(4)) + 'px';\n  }\n\n  function normalizeRangeProp(prop) {\n    var p = prop.toLowerCase();\n    if (p === 'inline-size') return 'width';\n    if (p === 'block-size') return 'height';\n    return p;\n  }\n\n  function convertSingleComparison(propRaw, op, valRaw) {\n    var prop = normalizeRangeProp(propRaw);\n    var val = valRaw.trim();\n    if (prop === 'resolution') {\n      var dpiMatch = val.match(/^([0-9.]+)\\s*dpi$/i);\n      if (dpiMatch && (op === '>=' || op === '>')) {\n        var ratio = Number((parseFloat(dpiMatch[1]) / 96).toFixed(2));\n        return '(-webkit-min-device-pixel-ratio: ' + ratio + ')';\n      }\n      var dppxMatch = val.match(/^([0-9.]+)\\s*(?:dppx|x)$/i);\n      if (dppxMatch && (op === '>=' || op === '>')) {\n        return '(-webkit-min-device-pixel-ratio: ' + dppxMatch[1] + ')';\n      }\n    }\n    if (op === '>=') return '(min-' + prop + ': ' + val + ')';\n    if (op === '<=') return '(max-' + prop + ': ' + val + ')';\n    if (op === '>') return '(min-' + prop + ': ' + adjustStrictBoundValue(val, 0.02) + ')';\n    if (op === '<') return '(max-' + prop + ': ' + adjustStrictBoundValue(val, -0.02) + ')';\n    return '(' + prop + ': ' + val + ')';\n  }\n\n  function flipOp(op) {\n    if (op === '<') return '>';\n    if (op === '<=') return '>=';\n    if (op === '>') return '<';\n    if (op === '>=') return '<=';\n    return op;\n  }\n\n  /**\n   * Converts a `@media ...` prelude containing CSS Media Queries Level 4 range syntax\n   * (e.g. `(width>=768px)`, `(width<=calc(48rem - .02px))`, `(544px <= width < 1012px)`)\n   * into Safari 15 compatible `(min-width: ...)` / `(max-width: ...)` syntax.\n   */\n  function convertMediaPreludeRanges(prelude) {\n    if (prelude.indexOf('<') === -1 && prelude.indexOf('>') === -1) return prelude;\n    var out = evalSimpleMediaCalc(prelude);\n\n    // 1. Double-sided range: `(544px <= width <= 768px)` or `(544px <= width < 1012px)`\n    out = out.replace(\n      /\\(\\s*([^()<>=\\s]+)\\s*(<=|<|>=|>)\\s*(width|height|device-width|device-height|inline-size|block-size|aspect-ratio)\\s*(<=|<|>=|>)\\s*([^()<>]+?)\\s*\\)/gi,\n      function (_, leftVal, op1, prop, op2, rightVal) {\n        return (\n          convertSingleComparison(prop, flipOp(op1), leftVal) +\n          ' and ' +\n          convertSingleComparison(prop, op2, rightVal)\n        );\n      }\n    );\n\n    // 2. Standard single-sided: `(width >= 768px)`, `(width<=767.98px)`, `(resolution>=192dpi)`\n    out = out.replace(\n      /\\(\\s*(width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\\s*(<=|<|>=|>)\\s*([^()<>]+?)\\s*\\)/gi,\n      function (_, prop, op, val) {\n        return convertSingleComparison(prop, op, val);\n      }\n    );\n\n    // 3. Reversed single-sided: `(768px <= width)`\n    out = out.replace(\n      /\\(\\s*([^()<>=\\s]+)\\s*(<=|<|>=|>)\\s*(width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\\s*\\)/gi,\n      function (_, val, op, prop) {\n        return convertSingleComparison(prop, flipOp(op), val);\n      }\n    );\n\n    return out;\n  }\n\n  /**\n   * Transform unsupported modern CSS syntax for older iOS 15 WebKit:\n   * - Unwraps `@container (...) { ... }` into `@media (...) { ... }` (all iOS 15 including 15.7)\n   * - Converts Media Queries Level 4 range syntax `(width >= 768px)` & `calc()` in `@media` (critical for GitHub & Tailwind v4 / LightningCSS on iOS 15.7!)\n   * - Converts `overflow: clip` -> `overflow: hidden` (missing on iOS 15.7; added in Safari 16.0)\n   * - Rewrites unescaped `:popover-open` pseudo-class -> `.\\:popover-open` so popover polyfill rules aren't dropped on iOS 15.7\n   * - Unwraps `@layer name { ... }` and `100dvh` when needed (iOS 15.0 - 15.3)\n   */\n  function getCssUniversalHelper(g) {\n    if (g && g.__SafariRebornCssUniversal__) return g.__SafariRebornCssUniversal__;\n    if (typeof root !== 'undefined' && root && root.__SafariRebornCssUniversal__) {\n      return root.__SafariRebornCssUniversal__;\n    }\n    if (typeof require === 'function') {\n      try {\n        return require('./css-universal.js');\n      } catch (_) {}\n    }\n    return null;\n  }\n\n  function transformCssForLegacyWebKit(cssText, caps) {\n    if (typeof cssText !== 'string' || !cssText) return cssText;\n    var out = cssText;\n    var cssUni = getCssUniversalHelper(typeof globalThis !== 'undefined' ? globalThis : null);\n\n    // 0. Native CSS Nesting flattening + color-mix() / oklch() / modern pseudo-selector protection + AVIF CSS url() rewrite\n    if (cssUni) {\n      if (caps.supportsCssNesting === false) {\n        out = cssUni.flattenCssNestingIfNeeded(out, false);\n      }\n      if (caps.supportsColorMix === false || caps.supportsOklch === false) {\n        out = cssUni.downgradeModernColors(\n          out,\n          caps.supportsColorMix !== false,\n          caps.supportsOklch !== false\n        );\n      }\n      out = cssUni.protectModernPseudoSelectors(out);\n    }\n    if (caps.supportsOverflowClip === false && out.indexOf('avif') !== -1) {\n      var avifHelper =\n        (typeof globalThis !== 'undefined' && globalThis && globalThis.__SafariRebornAvif__) ||\n        (typeof root !== 'undefined' && root && root.__SafariRebornAvif__);\n      if (avifHelper && typeof avifHelper.rewriteCssAvifUrls === 'function') {\n        out = avifHelper.rewriteCssAvifUrls(out);\n      }\n    }\n\n    // 1. Container queries fallback (missing on iOS 15.7!)\n    if (!caps.supportsContainerQueries && out.indexOf('@container') !== -1) {\n      out = out.replace(/@container\\s+(?:[a-zA-Z0-9_-]+\\s+)?(\\([^{]+)\\{/g, function (_, cond) {\n        return '@media ' + cond.trim() + ' {';\n      });\n      out = out.replace(/(\\d+(?:\\.\\d+)?)(?:cqw|cqi)\\b/g, '$1vw');\n      out = out.replace(/(\\d+(?:\\.\\d+)?)(?:cqh|cqb)\\b/g, '$1vh');\n    }\n\n    // 2. CSS Media Queries Level 4 Range Syntax (`@media (width>=768px)`) -> Safari 15.6 lacks this (Safari 16.4+)!\n    if (caps.supportsMediaRange === false && out.indexOf('@media') !== -1 && (out.indexOf('<') !== -1 || out.indexOf('>') !== -1)) {\n      out = out.replace(/@media\\s*([^{]+)\\{/g, function (full, prelude) {\n        if (prelude.indexOf('<') === -1 && prelude.indexOf('>') === -1) return full;\n        return '@media ' + convertMediaPreludeRanges(prelude).trim() + '{';\n      });\n    }\n\n    // 3. `overflow: clip` / `overflow-x: clip` / `overflow-y: clip` fallback (Safari 16.0+)\n    if (caps.supportsOverflowClip === false && out.indexOf('clip') !== -1) {\n      out = out.replace(/\\b(overflow(?:-[xy])?\\s*:\\s*)clip\\b/g, '$1hidden');\n    }\n\n    // 4. `:popover-open` pseudo-class fallback (Safari 17.0+; prevents selector invalidation on GitHub Primer CSS)\n    if (caps.supportsPopover === false && out.indexOf(':popover-open') !== -1) {\n      out = out.replace(/(^|[^\\\\]):popover-open\\b/g, '$1.\\\\:popover-open');\n    }\n\n    // 5. Cascade layers fallback (only needed on iOS 15.0-15.3; skipped automatically on 15.7)\n    if (!caps.supportsCascadeLayers && out.indexOf('@layer') !== -1) {\n      out = out.replace(/@layer\\s+[^{;]+;/g, '');\n      out = out.replace(/@layer(?:\\s+[a-zA-Z0-9_.-]+)?\\s*\\{/g, '@media all {');\n    }\n\n    // 6. Dynamic viewport unit fallback (only needed on iOS 15.0-15.3; skipped on 15.7)\n    if (!caps.supportsDvh && /\\d+(?:\\.\\d+)?[dsl]vh\\b/.test(out)) {\n      out = out.replace(/(\\d+(?:\\.\\d+)?)[dsl]vh\\b/g, 'calc(var(--slf-dvh, 1vh) * $1)');\n    }\n\n    return out;\n  }\n\n  function detectCssCapabilities(g) {\n    var cssSupports = g.CSS && typeof g.CSS.supports === 'function' ? g.CSS.supports.bind(g.CSS) : null;\n    var supportsMediaRange = false;\n    try {\n      if (typeof g.matchMedia === 'function') {\n        supportsMediaRange = Boolean(g.matchMedia('(width >= 0px)').matches);\n      }\n    } catch (_) {}\n\n    if (!cssSupports) {\n      return {\n        supportsContainerQueries: false,\n        supportsMediaRange: supportsMediaRange,\n        supportsOverflowClip: false,\n        supportsPopover: false,\n        supportsColorMix: false,\n        supportsOklch: false,\n        supportsCssNesting: false,\n        supportsCascadeLayers: true,\n        supportsDvh: true\n      };\n    }\n    var supportsContainerQueries = false;\n    var supportsOverflowClip = false;\n    var supportsPopover = false;\n    var supportsColorMix = false;\n    var supportsOklch = false;\n    var supportsCssNesting = false;\n    var supportsDvh = false;\n    var supportsCascadeLayers = false;\n    try {\n      supportsContainerQueries = cssSupports('container-type', 'inline-size');\n    } catch (_) {}\n    try {\n      supportsOverflowClip = cssSupports('overflow', 'clip');\n    } catch (_) {}\n    try {\n      supportsPopover = cssSupports('selector(:popover-open)');\n    } catch (_) {}\n    try {\n      supportsColorMix = cssSupports('color', 'color-mix(in srgb, red 50%, blue)');\n    } catch (_) {}\n    try {\n      supportsOklch = cssSupports('color', 'oklch(0.5 0.1 180)');\n    } catch (_) {}\n    try {\n      // Relaxed bare-tag CSS Nesting arrived in Safari 17.2 (after `:popover-open` in 17.0)\n      supportsCssNesting = supportsPopover && cssSupports('selector(&)');\n    } catch (_) {}\n    try {\n      supportsDvh = cssSupports('height', '100dvh');\n    } catch (_) {}\n    try {\n      supportsCascadeLayers = supportsDvh || cssSupports('selector(:has(*))');\n    } catch (_) {\n      supportsCascadeLayers = supportsDvh;\n    }\n    return {\n      supportsContainerQueries: supportsContainerQueries,\n      supportsMediaRange: supportsMediaRange,\n      supportsOverflowClip: supportsOverflowClip,\n      supportsPopover: supportsPopover,\n      supportsColorMix: supportsColorMix,\n      supportsOklch: supportsOklch,\n      supportsCssNesting: supportsCssNesting,\n      supportsCascadeLayers: supportsCascadeLayers,\n      supportsDvh: supportsDvh\n    };\n  }\n\n  function rebaseRelativeCssUrls(cssText, baseHref, URLCtor) {\n    if (!baseHref || !URLCtor || cssText.indexOf('url(') === -1) return cssText;\n    return cssText.replace(/url\\(\\s*(['\"]?)([^'\")\\s]+)\\1\\s*\\)/gi, function (full, quote, rawUrl) {\n      if (\n        !rawUrl ||\n        rawUrl.charAt(0) === '#' ||\n        /^(?:data:|blob:|https?:|\\/\\/)/i.test(rawUrl)\n      ) {\n        return full;\n      }\n      try {\n        var abs = new URLCtor(rawUrl, baseHref).href;\n        return 'url(' + quote + abs + quote + ')';\n      } catch (_) {\n        return full;\n      }\n    });\n  }\n\n  function installCssAndViewportFixes(g, options, applied) {\n    var doc = g.document;\n    if (!doc) return;\n\n    var caps = detectCssCapabilities(g);\n\n    // 0. Patch `window.matchMedia` for Media Queries Level 4 range syntax (`(width >= 768px)`) on iOS 15.0-16.3\n    if (options.fixCss !== false && caps.supportsMediaRange === false && typeof g.matchMedia === 'function') {\n      try {\n        var nativeMatchMedia = g.matchMedia.bind(g);\n        g.matchMedia = function matchMedia(query) {\n          var q =\n            typeof query === 'string' && (query.indexOf('<') !== -1 || query.indexOf('>') !== -1)\n              ? convertMediaPreludeRanges(query)\n              : query;\n          return nativeMatchMedia(q);\n        };\n        applied.push('matchMediaRange');\n      } catch (_) {}\n    }\n\n    // 1. Live `--slf-dvh` variable & keyboard focus/blur scroll restoration (WebKit Bug 238047 on iOS 15.7)\n    if (options.fixViewportAndKeyboard !== false) {\n      var updateViewportVar = function () {\n        try {\n          var h = (g.visualViewport ? g.visualViewport.height : g.innerHeight) || 0;\n          if (h > 0 && doc.documentElement && doc.documentElement.style) {\n            doc.documentElement.style.setProperty('--slf-dvh', (h * 0.01).toFixed(4) + 'px');\n          }\n        } catch (_) {}\n      };\n      updateViewportVar();\n      if (g.visualViewport && typeof g.visualViewport.addEventListener === 'function') {\n        g.visualViewport.addEventListener('resize', updateViewportVar, { passive: true });\n      } else if (typeof g.addEventListener === 'function') {\n        g.addEventListener('resize', updateViewportVar, { passive: true });\n      }\n\n      // Fix stuck fixed-header / displaced viewport when dismissing iOS 15 soft keyboard\n      var preFocusScrollY = null;\n      var preFocusScrollX = null;\n      doc.addEventListener(\n        'focusin',\n        function (e) {\n          var t = e && e.target;\n          if (!t) return;\n          var tag = (t.tagName || '').toUpperCase();\n          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) {\n            preFocusScrollY = g.scrollY || g.pageYOffset || 0;\n            preFocusScrollX = g.scrollX || g.pageXOffset || 0;\n          }\n        },\n        true\n      );\n\n      doc.addEventListener(\n        'focusout',\n        function (e) {\n          var t = e && e.target;\n          if (!t) return;\n          var tag = (t.tagName || '').toUpperCase();\n          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) {\n            g.setTimeout(function () {\n              var active = doc.activeElement;\n              var activeTag = active && active.tagName ? active.tagName.toUpperCase() : '';\n              if (\n                activeTag === 'INPUT' ||\n                activeTag === 'TEXTAREA' ||\n                activeTag === 'SELECT' ||\n                (active && active.isContentEditable)\n              ) {\n                return;\n              }\n              // Nudge scroll by 0px to force iOS 15 WebKit compositor to resync fixed layers\n              var curX = g.scrollX || g.pageXOffset || 0;\n              var curY = g.scrollY || g.pageYOffset || 0;\n              var maxScrollY = g.Math.max(\n                0,\n                (doc.documentElement ? doc.documentElement.scrollHeight : 0) - (g.innerHeight || 0)\n              );\n              if (curY > maxScrollY && preFocusScrollY !== null) {\n                g.scrollTo(preFocusScrollX || 0, g.Math.min(preFocusScrollY, maxScrollY));\n              } else {\n                g.scrollTo(curX, curY);\n              }\n            }, 90);\n          }\n        },\n        true\n      );\n      applied.push('KeyboardScrollFix');\n    }\n\n    // 2. Patch BOTH inline `<style>` tags AND external `<link rel=\"stylesheet\">` files\n    var needsCssTransform =\n      !caps.supportsMediaRange ||\n      !caps.supportsContainerQueries ||\n      !caps.supportsOverflowClip ||\n      !caps.supportsPopover ||\n      !caps.supportsColorMix ||\n      !caps.supportsOklch ||\n      !caps.supportsCssNesting ||\n      !caps.supportsCascadeLayers ||\n      !caps.supportsDvh;\n\n    if (options.fixCss !== false && needsCssTransform) {\n      if (!caps.supportsPopover && doc.createElement) {\n        var targetHead = doc.head || doc.documentElement;\n        if (targetHead && !(doc.getElementById && doc.getElementById('__slf_popover_ua__'))) {\n          var uaStyle = doc.createElement('style');\n          uaStyle.id = '__slf_popover_ua__';\n          uaStyle.__slfPatched = true;\n          uaStyle.textContent = '[popover]:not(.\\\\:popover-open):not([open]){display:none}';\n          if (targetHead.firstChild && targetHead.insertBefore) {\n            targetHead.insertBefore(uaStyle, targetHead.firstChild);\n          } else if (targetHead.appendChild) {\n            targetHead.appendChild(uaStyle);\n          }\n        }\n      }\n\n      var patchStyleNode = function (node) {\n        if (!node || node.tagName !== 'STYLE' || node.__slfPatched) return;\n        node.__slfPatched = true;\n        var raw = node.textContent;\n        if (!raw) return;\n        var next = transformCssForLegacyWebKit(raw, caps);\n        if (next !== raw) {\n          node.textContent = next;\n        }\n      };\n\n      var patchedLinkCount = 0;\n      var patchLinkNode = function (link) {\n        if (!link || link.tagName !== 'LINK' || link.__slfPatched) return;\n        var rel = (link.getAttribute ? link.getAttribute('rel') : link.rel) || '';\n        if (rel.toLowerCase().indexOf('stylesheet') === -1) return;\n        var href = link.href || (link.getAttribute && link.getAttribute('href'));\n        if (!href || typeof g.fetch !== 'function') return;\n        if (link.disabled) return;\n\n        link.__slfPatched = true;\n        var isSameOrigin = false;\n        try {\n          isSameOrigin =\n            new g.URL(href, g.location ? g.location.href : undefined).origin ===\n            (g.location && g.location.origin);\n        } catch (_) {}\n\n        g.fetch(href, {\n          credentials: isSameOrigin ? 'same-origin' : 'omit',\n          cache: 'force-cache'\n        })\n          .then(function (res) {\n            if (!res || !res.ok) return null;\n            return res.text();\n          })\n          .then(function (rawCss) {\n            if (!rawCss || !link.parentNode) return;\n            var transformed = transformCssForLegacyWebKit(rawCss, caps);\n            if (transformed === rawCss) return;\n\n            var rebased = rebaseRelativeCssUrls(transformed, href, g.URL);\n            var replacementStyle = doc.createElement('style');\n            replacementStyle.__slfPatched = true;\n            if (replacementStyle.setAttribute) {\n              replacementStyle.setAttribute('data-slf-href', href);\n              var mediaAttr = link.getAttribute && link.getAttribute('media');\n              if (mediaAttr) {\n                replacementStyle.setAttribute('media', convertMediaPreludeRanges(mediaAttr));\n              }\n            }\n            replacementStyle.textContent = rebased;\n\n            if (link.parentNode.insertBefore) {\n              link.parentNode.insertBefore(replacementStyle, link.nextSibling || null);\n            } else {\n              link.parentNode.appendChild(replacementStyle);\n            }\n            link.disabled = true;\n            if (link.remove) link.remove();\n\n            patchedLinkCount++;\n            var tagPrefix = 'ExternalCSS(';\n            var idx = -1;\n            for (var m = 0; m < applied.length; m++) {\n              if (applied[m].indexOf(tagPrefix) === 0) {\n                idx = m;\n                break;\n              }\n            }\n            var label = 'ExternalCSS(' + patchedLinkCount + ')';\n            if (idx === -1) applied.push(label);\n            else applied[idx] = label;\n\n            if (typeof doc.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {\n              doc.dispatchEvent(new g.CustomEvent('__SafariLegacyFixPing__'));\n            }\n          })\n          .catch(function () {});\n      };\n\n      var scanAllCssNodes = function () {\n        if (!doc.querySelectorAll) return;\n        var styles = doc.querySelectorAll('style');\n        for (var i = 0; i < styles.length; i++) patchStyleNode(styles[i]);\n        var links = doc.querySelectorAll('link[rel~=\"stylesheet\"][href], link[rel=\"stylesheet\"][href]');\n        for (var j = 0; j < links.length; j++) patchLinkNode(links[j]);\n      };\n\n      scanAllCssNodes();\n      if (doc.readyState === 'loading' && doc.addEventListener) {\n        doc.addEventListener('DOMContentLoaded', scanAllCssNodes, { once: true });\n      }\n\n      if (typeof g.MutationObserver === 'function' && doc.documentElement) {\n        var obs = new g.MutationObserver(function (mutations) {\n          for (var i = 0; i < mutations.length; i++) {\n            var mut = mutations[i];\n            if (mut.type === 'attributes' && mut.target && mut.target.tagName === 'LINK') {\n              mut.target.__slfPatched = false;\n              patchLinkNode(mut.target);\n              continue;\n            }\n            var added = mut.addedNodes;\n            if (!added) continue;\n            for (var j = 0; j < added.length; j++) {\n              var n = added[j];\n              if (!n || n.nodeType !== 1) continue;\n              if (n.tagName === 'STYLE') patchStyleNode(n);\n              else if (n.tagName === 'LINK') patchLinkNode(n);\n              else if (n.querySelectorAll) {\n                var innerS = n.querySelectorAll('style');\n                for (var k = 0; k < innerS.length; k++) patchStyleNode(innerS[k]);\n                var innerL = n.querySelectorAll('link[rel~=\"stylesheet\"][href], link[rel=\"stylesheet\"][href]');\n                for (var l = 0; l < innerL.length; l++) patchLinkNode(innerL[l]);\n              }\n            }\n          }\n        });\n        obs.observe(doc.documentElement, {\n          childList: true,\n          subtree: true,\n          attributes: true,\n          attributeFilter: ['href', 'disabled']\n        });\n      }\n      applied.push('CSSMediaRange&ContainerFix');\n    }\n  }\n\n  function computeModernSpoofedUa(origUa, customUa) {\n    if (customUa) return customUa;\n    var ua = String(origUa || '');\n    var isIPad = ua.indexOf('iPad') !== -1;\n    var isChrome = ua.indexOf('CriOS/') !== -1;\n    if (isChrome) return isIPad ? MODERN_IPAD_CHROME_UA : MODERN_IOS_CHROME_UA;\n    return isIPad ? MODERN_IPAD_SAFARI_UA : MODERN_IOS_SAFARI_UA;\n  }\n\n  function installUserAgentSpoof(g, customUa, applied) {\n    if (!g.navigator) return;\n    var targetUa = computeModernSpoofedUa(g.navigator.userAgent, customUa);\n    var targetAppVersion = targetUa.replace(/^Mozilla\\//, '');\n    try {\n      Object.defineProperty(g.navigator, 'userAgent', {\n        get: function () {\n          return targetUa;\n        },\n        configurable: true\n      });\n      Object.defineProperty(g.navigator, 'appVersion', {\n        get: function () {\n          return targetAppVersion;\n        },\n        configurable: true\n      });\n      applied.push(targetUa.indexOf('CriOS/') !== -1 ? 'UserAgentSpoof(Chrome131/iOS17.6)' : 'UserAgentSpoof(17.6)');\n    } catch (_) {}\n  }\n\n  function installDiagnosticsBridge(g, report) {\n    var emitToContentScript = function () {\n      try {\n        if (g.document && typeof g.CustomEvent === 'function') {\n          g.document.dispatchEvent(\n            new g.CustomEvent('__SafariLegacyFixReport__', {\n              detail: JSON.stringify(report)\n            })\n          );\n        }\n      } catch (_) {}\n    };\n\n    if (typeof g.addEventListener === 'function') {\n      g.addEventListener(\n        'error',\n        function (evt) {\n          var msg = String((evt && evt.message) || '');\n          var file = String((evt && evt.filename) || '');\n          var isRegexSyntax =\n            msg.indexOf('Invalid regular expression') !== -1 ||\n            msg.indexOf('SyntaxError') !== -1;\n          report.errors.push({\n            type: isRegexSyntax ? 'Syntax/RegExp' : 'RuntimeError',\n            message: msg.slice(0, 240),\n            source: file.slice(0, 180),\n            line: (evt && evt.lineno) || 0\n          });\n          if (report.errors.length > 15) report.errors.shift();\n          emitToContentScript();\n        },\n        true\n      );\n\n      g.addEventListener('unhandledrejection', function (evt) {\n        var reason = evt && evt.reason;\n        var msg = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled Promise rejection');\n        report.errors.push({\n          type: 'PromiseRejection',\n          message: msg.slice(0, 240),\n          source: '',\n          line: 0\n        });\n        if (report.errors.length > 15) report.errors.shift();\n        emitToContentScript();\n      });\n    }\n\n    if (g.document && typeof g.document.addEventListener === 'function') {\n      g.document.addEventListener('__SafariLegacyFixPing__', emitToContentScript);\n    }\n    emitToContentScript();\n  }\n\n  function installLegacyFixes(globalObj, options) {\n    var g = globalObj || (typeof window !== 'undefined' ? window : globalThis);\n    var opts = options || {};\n    if (g.__SAFARI_LEGACY_FIX_INSTALLED__) {\n      return g.__SAFARI_LEGACY_FIX_REPORT__;\n    }\n    if (opts.enabled === false) {\n      return { installed: false, applied: [], errors: [] };\n    }\n\n    var applied = [];\n    if (opts.fixJs !== false) {\n      installJsPolyfills(g, applied);\n    }\n    if (opts.spoofUa === true) {\n      installUserAgentSpoof(g, opts.customUa, applied);\n    }\n    installCssAndViewportFixes(g, opts, applied);\n\n    var report = {\n      installed: true,\n      applied: applied,\n      errors: [],\n      timestamp: Date.now()\n    };\n\n    g.__SAFARI_LEGACY_FIX_INSTALLED__ = true;\n    g.__SAFARI_LEGACY_FIX_REPORT__ = report;\n    installDiagnosticsBridge(g, report);\n    return report;\n  }\n\n  return {\n    MODERN_IOS_UA: MODERN_IOS_SAFARI_UA,\n    MODERN_IOS_CHROME_UA: MODERN_IOS_CHROME_UA,\n    detectCssCapabilities: detectCssCapabilities,\n    installLegacyFixes: installLegacyFixes,\n    transformCssForLegacyWebKit: transformCssForLegacyWebKit\n  };\n});" +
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
