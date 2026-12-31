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

  var MODERN_IOS_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';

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
   * Transform unsupported modern CSS syntax for older iOS 15 WebKit:
   * - Unwraps `@container (...) { ... }` into `@media (...) { ... }` when container queries aren't supported (all iOS 15 including 15.7)
   * - Unwraps `@layer name { ... }` when cascade layers aren't supported (iOS 15.0 - 15.3)
   * - Adds `vh` fallback for `100dvh`/`svh`/`lvh` when dynamic viewport units aren't supported (iOS 15.0 - 15.3)
   */
  function transformCssForLegacyWebKit(cssText, caps) {
    if (typeof cssText !== 'string' || !cssText) return cssText;
    var out = cssText;

    // Container queries fallback (missing on iOS 15.7!)
    if (!caps.supportsContainerQueries && out.indexOf('@container') !== -1) {
      // Convert `@container optionalName (min-width: 400px)` -> `@media (min-width: 400px)`
      out = out.replace(/@container\s+(?:[a-zA-Z0-9_-]+\s+)?(\([^{]+\))\s*\{/g, '@media $1 {');
      // Replace container query units `cqw`/`cqi` with `vw` fallback
      out = out.replace(/(\d+(?:\.\d+)?)(?:cqw|cqi)\b/g, '$1vw');
      out = out.replace(/(\d+(?:\.\d+)?)(?:cqh|cqb)\b/g, '$1vh');
    }

    // Cascade layers fallback (only needed on iOS 15.0-15.3; skipped automatically on 15.7)
    if (!caps.supportsCascadeLayers && out.indexOf('@layer') !== -1) {
      // Remove `@layer a, b, c;` order declarations
      out = out.replace(/@layer\s+[^{;]+;/g, '');
      // Unwrap `@layer name { ... }` by replacing `@layer name {` with `@media all {` (keeps balanced braces!)
      out = out.replace(/@layer(?:\s+[a-zA-Z0-9_.-]+)?\s*\{/g, '@media all {');
    }

    // Dynamic viewport unit fallback (only needed on iOS 15.0-15.3; skipped on 15.7)
    if (!caps.supportsDvh && /\d+(?:\.\d+)?[dsl]vh\b/.test(out)) {
      out = out.replace(/(\d+(?:\.\d+)?)[dsl]vh\b/g, 'calc(var(--slf-dvh, 1vh) * $1)');
    }

    return out;
  }

  function detectCssCapabilities(g) {
    var cssSupports = g.CSS && typeof g.CSS.supports === 'function' ? g.CSS.supports.bind(g.CSS) : null;
    if (!cssSupports) {
      return {
        supportsContainerQueries: false,
        supportsCascadeLayers: true,
        supportsDvh: true
      };
    }
    var supportsContainerQueries = false;
    var supportsDvh = false;
    var supportsCascadeLayers = false;
    try {
      supportsContainerQueries = cssSupports('container-type', 'inline-size');
    } catch (_) {}
    try {
      supportsDvh = cssSupports('height', '100dvh');
    } catch (_) {}
    try {
      // `:has()` and `@layer` both landed in Safari 15.4 alongside `100dvh`
      supportsCascadeLayers = supportsDvh || cssSupports('selector(:has(*))');
    } catch (_) {
      supportsCascadeLayers = supportsDvh;
    }
    return {
      supportsContainerQueries: supportsContainerQueries,
      supportsCascadeLayers: supportsCascadeLayers,
      supportsDvh: supportsDvh
    };
  }

  function installCssAndViewportFixes(g, options, applied) {
    var doc = g.document;
    if (!doc) return;

    var caps = detectCssCapabilities(g);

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

    // 2. Patch inline `<style>` tags when container queries or legacy CSS features need downgrading
    if (options.fixCss !== false && (!caps.supportsContainerQueries || !caps.supportsCascadeLayers || !caps.supportsDvh)) {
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

      var scanStyles = function () {
        if (!doc.querySelectorAll) return;
        var styles = doc.querySelectorAll('style');
        for (var i = 0; i < styles.length; i++) patchStyleNode(styles[i]);
      };

      if (doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', scanStyles, { once: true });
      } else {
        scanStyles();
      }

      if (typeof g.MutationObserver === 'function' && doc.documentElement) {
        var obs = new g.MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var added = mutations[i].addedNodes;
            for (var j = 0; j < added.length; j++) {
              var n = added[j];
              if (!n || n.nodeType !== 1) continue;
              if (n.tagName === 'STYLE') patchStyleNode(n);
              else if (n.querySelectorAll) {
                var inner = n.querySelectorAll('style');
                for (var k = 0; k < inner.length; k++) patchStyleNode(inner[k]);
              }
            }
          }
        });
        obs.observe(doc.documentElement, { childList: true, subtree: true });
      }
      applied.push('CSSContainerFallback');
    }
  }

  function installUserAgentSpoof(g, customUa, applied) {
    if (!g.navigator) return;
    var targetUa = customUa || MODERN_IOS_UA;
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
      applied.push('UserAgentSpoof(17.6)');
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
    MODERN_IOS_UA: MODERN_IOS_UA,
    installLegacyFixes: installLegacyFixes,
    transformCssForLegacyWebKit: transformCssForLegacyWebKit
  };
});
