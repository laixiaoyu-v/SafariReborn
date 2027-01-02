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
        var delay = opts && typeof opts.timeout === 'number' && opts.timeout > 0
          ? g.Math.min(opts.timeout, 16)
          : 1;
        return g.setTimeout(function () {
          // Record slice start INSIDE timer callback so `timeRemaining()` starts at ~16ms instead of 0ms!
          var sliceStart = g.Date.now();
          cb({
            didTimeout: false,
            timeRemaining: function () {
              return g.Math.max(0, 16 - (g.Date.now() - sliceStart));
            }
          });
        }, delay);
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

    // 15. ES2024 Array.fromAsync (missing on iOS 15.7; added in Safari 16.4)
    if (defineMethod(Arr, 'fromAsync', async function fromAsync(asyncItems, mapfn, thisArg) {
      if (asyncItems == null) throw new g.TypeError('Array.fromAsync requires an iterable or array-like object');
      if (mapfn !== undefined && typeof mapfn !== 'function') {
        throw new g.TypeError('Array.fromAsync mapper must be a function');
      }
      var result = [];
      var i = 0;
      var asyncIter = asyncItems[g.Symbol && g.Symbol.asyncIterator];
      var syncIter = asyncItems[g.Symbol && g.Symbol.iterator];
      if (typeof asyncIter === 'function') {
        for await (var item of asyncItems) {
          var awaitedVal = mapfn ? await mapfn.call(thisArg, item, i) : item;
          result.push(awaitedVal);
          i++;
        }
      } else if (typeof syncIter === 'function') {
        for (var sItem of asyncItems) {
          var resolvedItem = await sItem;
          var mappedVal = mapfn ? await mapfn.call(thisArg, resolvedItem, i) : resolvedItem;
          result.push(mappedVal);
          i++;
        }
      } else {
        var len = Obj(asyncItems).length >>> 0;
        while (i < len) {
          var elem = await asyncItems[i];
          result.push(mapfn ? await mapfn.call(thisArg, elem, i) : elem);
          i++;
        }
      }
      return result;
    })) {
      applied.push('Array.fromAsync');
    }

    // 16. ES2024 String.prototype.isWellFormed & toWellFormed (missing on iOS 15.7; added in Safari 16.4)
    if (defineMethod(Str.prototype, 'isWellFormed', function isWellFormed() {
      var s = Str(this);
      for (var i = 0; i < s.length; i++) {
        var code = s.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          var next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
          if (next < 0xdc00 || next > 0xdfff) return false;
          i++;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return false;
        }
      }
      return true;
    })) {
      applied.push('String.prototype.isWellFormed');
    }

    if (defineMethod(Str.prototype, 'toWellFormed', function toWellFormed() {
      var s = Str(this);
      var out = '';
      for (var i = 0; i < s.length; i++) {
        var code = s.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          var next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
          if (next >= 0xdc00 && next <= 0xdfff) {
            out += s[i] + s[i + 1];
            i++;
          } else {
            out += '\ufffd';
          }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          out += '\ufffd';
        } else {
          out += s[i];
        }
      }
      return out;
    })) {
      applied.push('String.prototype.toWellFormed');
    }

    // 17. Intl.Segmenter fallback (missing in iOS 15.0-15.3; native in 15.4+)
    if (g.Intl && typeof g.Intl.Segmenter !== 'function') {
      var FallbackSegmenter = function Segmenter(locales, options) {
        this._locales = locales;
        this._granularity = (options && options.granularity) || 'grapheme';
      };
      FallbackSegmenter.prototype.resolvedOptions = function () {
        return { locale: Str(this._locales || 'en'), granularity: this._granularity };
      };
      FallbackSegmenter.prototype.segment = function (input) {
        var str = Str(input == null ? '' : input);
        var gran = this._granularity;
        var list = [];
        if (gran === 'word') {
          var re = /\w+|[^\w]/g;
          var m;
          while ((m = re.exec(str)) !== null) {
            list.push({ segment: m[0], index: m.index, input: str, isWordLike: /\w/.test(m[0]) });
          }
        } else if (gran === 'sentence') {
          var sRe = /[^.!?]+[.!?]*\s*/g;
          var sm;
          while ((sm = sRe.exec(str)) !== null) {
            list.push({ segment: sm[0], index: sm.index, input: str });
          }
        } else {
          var idx = 0;
          for (var ch of Arr.from(str)) {
            list.push({ segment: ch, index: idx, input: str });
            idx += ch.length;
          }
        }
        var segObj = {
          containing: function (codeUnitIndex) {
            for (var k = 0; k < list.length; k++) {
              var e = list[k];
              if (codeUnitIndex >= e.index && codeUnitIndex < e.index + e.segment.length) return e;
            }
            return undefined;
          }
        };
        segObj[g.Symbol.iterator] = function () {
          return list[g.Symbol.iterator]();
        };
        return segObj;
      };
      defineMethod(g.Intl, 'Segmenter', FallbackSegmenter);
      applied.push('Intl.Segmenter');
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
    if (prop === '-webkit-device-pixel-ratio' || prop === 'device-pixel-ratio') {
      if (op === '>=') return '(-webkit-min-device-pixel-ratio: ' + val + ')';
      if (op === '<=') return '(-webkit-max-device-pixel-ratio: ' + val + ')';
      return '(-webkit-device-pixel-ratio: ' + val + ')';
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

    // 2. Standard single-sided: `(width >= 768px)`, `(-webkit-device-pixel-ratio<=1.5)`, `(resolution>=192dpi)`
    out = out.replace(
      /\(\s*(-webkit-device-pixel-ratio|device-pixel-ratio|width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\s*(<=|<|>=|>)\s*([^()<>]+?)\s*\)/gi,
      function (_, prop, op, val) {
        return convertSingleComparison(prop, op, val);
      }
    );

    // 3. Reversed single-sided: `(768px <= width)`
    out = out.replace(
      /\(\s*([^()<>=\s]+)\s*(<=|<|>=|>)\s*(-webkit-device-pixel-ratio|device-pixel-ratio|width|height|device-width|device-height|inline-size|block-size|resolution|aspect-ratio)\s*\)/gi,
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

    // 0. Native CSS Nesting flattening + light-dark() / color-mix() / oklch() / modern pseudo-selector protection + AVIF CSS url() rewrite
    if (cssUni) {
      if (caps.supportsCssNesting === false) {
        out = cssUni.flattenCssNestingIfNeeded(out, false);
      }
      if (caps.supportsColorMix === false || caps.supportsOklch === false || caps.supportsLightDark === false) {
        out = cssUni.downgradeModernColors(
          out,
          caps.supportsColorMix !== false,
          caps.supportsOklch !== false,
          caps.supportsLightDark !== false,
          Boolean(caps.isDarkMode)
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
    var isDarkMode = false;
    try {
      if (typeof g.matchMedia === 'function') {
        supportsMediaRange = Boolean(g.matchMedia('(width >= 0px)').matches);
        isDarkMode = Boolean(g.matchMedia('(prefers-color-scheme: dark)').matches);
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
        supportsLightDark: false,
        isDarkMode: isDarkMode,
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
    var supportsLightDark = false;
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
      supportsLightDark = cssSupports('color', 'light-dark(#000, #fff)');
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
      supportsLightDark: supportsLightDark,
      isDarkMode: isDarkMode,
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
      !caps.supportsLightDark ||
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

      var getNativeCompilerBridge = function () {
        return (
          g.webkit &&
          g.webkit.messageHandlers &&
          g.webkit.messageHandlers.__safariRebornCompiler
        );
      };

      var compilerBridge = getNativeCompilerBridge();
      var isTopWindow = true;
      try {
        if (g.top && g.self && g.top !== g.self) isTopWindow = false;
      } catch (_) {}

      if (isTopWindow && compilerBridge && typeof compilerBridge.postMessage === 'function') {
        try {
          compilerBridge.postMessage({
            cmd: 'resetPageStyles',
            origin: (g.location && g.location.origin) || ''
          });
        } catch (_) {}
      }

      var patchStyleNode = function (node) {
        if (!node || node.tagName !== 'STYLE' || node.__slfPatched) return;
        node.__slfPatched = true;
        var raw = node.textContent;
        if (!raw) return;
        var bridge = getNativeCompilerBridge();
        if (bridge && typeof bridge.postMessage === 'function') {
          bridge
            .postMessage({
              cmd: 'compileCss',
              url: (g.location && g.location.href) || '',
              code: raw,
              cspBlocked: false,
              origin: (g.location && g.location.origin) || ''
            })
            .then(function (res) {
              if (res && res.ok && res.changed && typeof res.css === 'string') {
                node.textContent = res.css;
              }
            })
            .catch(function () {});
          return;
        }
        var next = transformCssForLegacyWebKit(raw, caps);
        if (next !== raw) {
          node.textContent = next;
        }
      };

      var patchedLinkCount = 0;
      var inlineStyleCspChecked = false;
      var inlineStyleBlockedByCsp = false;
      var cssLinkChain = Promise.resolve();

      var checkInlineStyleAllowedByCsp = function () {
        if (inlineStyleCspChecked) return !inlineStyleBlockedByCsp;
        var mount = doc.head || doc.documentElement;
        if (!mount || !doc.createElement) return true;
        inlineStyleCspChecked = true;
        try {
          var probeStyle = doc.createElement('style');
          probeStyle.__slfPatched = true;
          probeStyle.textContent = '/*slf*/';
          mount.appendChild(probeStyle);
          if (probeStyle.sheet === null) {
            inlineStyleBlockedByCsp = true;
          }
          if (probeStyle.remove) probeStyle.remove();
        } catch (_) {}
        return !inlineStyleBlockedByCsp;
      };

      var recordExternalCssApplied = function () {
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
      };

      var patchLinkNode = function (link) {
        if (!link || link.tagName !== 'LINK' || link.__slfPatched) return;
        var rel = (link.getAttribute ? link.getAttribute('rel') : link.rel) || '';
        if (rel.toLowerCase().indexOf('stylesheet') === -1) return;
        var href = link.href || (link.getAttribute && link.getAttribute('href'));
        if (!href || typeof g.fetch !== 'function') return;
        if (link.disabled) return;

        var inlineAllowed = checkInlineStyleAllowedByCsp();
        var bridge = getNativeCompilerBridge();
        var hasNativeBridge = Boolean(bridge && typeof bridge.postMessage === 'function');

        // Without native `_WKUserStyleSheet` bridge, inline `<style>` replacement is impossible under `style-src 'self'`
        if (!inlineAllowed && !hasNativeBridge) {
          link.__slfPatched = true;
          return;
        }

        link.__slfPatched = true;
        var pageOrigin = (g.location && g.location.origin) || '';
        var resolvedHref = href;
        var isSameOrigin = false;
        try {
          var u = new g.URL(href, g.location ? g.location.href : undefined);
          resolvedHref = u.href;
          isSameOrigin = u.origin === pageOrigin;
        } catch (_) {}

        var rawFetchPromise = g
          .fetch(resolvedHref, {
            credentials: isSameOrigin ? 'same-origin' : 'omit',
            cache: 'force-cache'
          })
          .then(function (res) {
            if (!res || !res.ok) return null;
            return res.text();
          })
          .catch(function () {
            return null;
          });

        // Process external `<link>` compilation/injection in strict DOM sequence so cascade order is preserved!
        cssLinkChain = cssLinkChain
          .then(function () {
            return rawFetchPromise;
          })
          .then(function (rawCss) {
            if (!rawCss || !link.parentNode) return;

            if (hasNativeBridge) {
              return bridge
                .postMessage({
                  cmd: 'compileCss',
                  url: resolvedHref,
                  code: rawCss,
                  cspBlocked: !inlineAllowed,
                  origin: pageOrigin
                })
                .then(function (res) {
                  if (!res || !res.ok) return;
                  if (!inlineAllowed) {
                    if (res.injectedViaUserStyleSheet) {
                      // Keep `<link>` in DOM (only set `disabled = true`) so Vite's `__vitePreload`
                      // `querySelector('link[href=...]')` deduplication check sees it and never loops!
                      link.disabled = true;
                      recordExternalCssApplied();
                    }
                    return;
                  }
                  if (!res.changed || typeof res.css !== 'string') return;
                  var nativeStyle = doc.createElement('style');
                  nativeStyle.__slfPatched = true;
                  if (nativeStyle.setAttribute) {
                    nativeStyle.setAttribute('data-slf-href', resolvedHref);
                    var mAttr = link.getAttribute && link.getAttribute('media');
                    if (mAttr) nativeStyle.setAttribute('media', convertMediaPreludeRanges(mAttr));
                  }
                  nativeStyle.textContent = res.css;
                  if (link.parentNode.insertBefore) {
                    link.parentNode.insertBefore(nativeStyle, link.nextSibling || null);
                  } else {
                    link.parentNode.appendChild(nativeStyle);
                  }
                  if (nativeStyle.sheet === null) {
                    if (nativeStyle.remove) nativeStyle.remove();
                    return;
                  }
                  link.disabled = true;
                  recordExternalCssApplied();
                });
            }

            var transformed = transformCssForLegacyWebKit(rawCss, caps);
            if (transformed === rawCss) return;

            var rebased = rebaseRelativeCssUrls(transformed, resolvedHref, g.URL);
            var replacementStyle = doc.createElement('style');
            replacementStyle.__slfPatched = true;
            if (replacementStyle.setAttribute) {
              replacementStyle.setAttribute('data-slf-href', resolvedHref);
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

            if (replacementStyle.sheet === null) {
              if (replacementStyle.remove) replacementStyle.remove();
              return;
            }

            link.disabled = true;
            recordExternalCssApplied();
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
          if (!msg) return;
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

    // Passively record up to 8 Error-object `console.error` calls in memory (ZERO DOM / CustomEvent dispatch to prevent re-entrancy loops!)
    if (g.console && typeof g.console.error === 'function' && !g.console.error.__slfWrapped) {
      var origConsoleError = g.console.error.bind(g.console);
      var wrappedConsoleError = function error() {
        try {
          if (report.errors.length < 8) {
            var parts = [];
            var hasErrObj = false;
            for (var i = 0; i < arguments.length; i++) {
              var arg = arguments[i];
              if (arg && arg instanceof g.Error) {
                hasErrObj = true;
                parts.push((arg.name || 'Error') + ': ' + (arg.message || ''));
              } else if (typeof arg === 'string') {
                parts.push(arg);
              }
            }
            if (hasErrObj) {
              report.errors.push({
                type: 'CaughtError',
                message: parts.join(' ').trim().slice(0, 220),
                source: '',
                line: 0
              });
            }
          }
        } catch (_) {}
        return origConsoleError.apply(g.console, arguments);
      };
      wrappedConsoleError.__slfWrapped = true;
      try {
        g.console.error = wrappedConsoleError;
      } catch (_) {}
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
    detectCssCapabilities: detectCssCapabilities,
    installLegacyFixes: installLegacyFixes,
    transformCssForLegacyWebKit: transformCssForLegacyWebKit
  };
});
