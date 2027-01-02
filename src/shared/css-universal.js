/**
 * SafariReborn - Universal CSS Downgrade Compiler (`css-universal.js`)
 *
 * Compiles modern Baseline 2023–2025 / Tailwind CSS v4 / LightningCSS features down to Safari 15 (WebKit 612/613):
 * 1. `oklch(...)` & `oklab(...)` -> exact sRGB `rgb(...)` / `rgba(...)` math conversion
 * 2. `color-mix(in srgb|oklab|oklch, color1 p1%, color2 p2%)` -> resolves custom `--*` color variables from the sheet
 *    and computes exact `rgba(...)` (with safe non-transparent fallback for dynamic runtime variables / `currentColor`)
 * 3. Native CSS Nesting (`.card { color: red; &:hover { ... } .title { ... } @media (...) { ... } }`) -> flattened rules
 * 4. Forgiving selector list protection (prevents Safari 16.5–18+ pseudo-classes like `:user-invalid`, `:open`, `:state()`
 *    from invalidating entire comma-separated rule blocks!)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__SafariRebornCssUniversal__ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  var NAMED_COLORS = {
    transparent: [0, 0, 0, 0],
    black: [0, 0, 0, 1],
    white: [255, 255, 255, 1],
    red: [255, 0, 0, 1],
    green: [0, 128, 0, 1],
    blue: [0, 0, 255, 1],
    gray: [128, 128, 128, 1],
    grey: [128, 128, 128, 1],
    yellow: [255, 255, 0, 1],
    orange: [255, 165, 0, 1],
    purple: [128, 0, 128, 1],
    cyan: [0, 255, 255, 1],
    magenta: [255, 0, 255, 1]
  };

  function clampByte(v) {
    return Math.max(0, Math.min(255, Math.round(v)));
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function linearToSrgbChannel(c) {
    var v = Math.max(0, Math.min(1, c));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function srgbToLinearChannel(c255) {
    var v = clamp01(c255 / 255);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  /**
   * Convert Oklab (L in [0..1], a, b, alpha in [0..1]) -> [r(0-255), g(0-255), b(0-255), alpha]
   */
  function oklabToRgbaTuple(L, a, b, alpha) {
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.291485548 * b;

    var l = l_ * l_ * l_;
    var m = m_ * m_ * m_;
    var s = s_ * s_ * s_;

    var rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    var gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    var bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

    return [
      clampByte(linearToSrgbChannel(rLin) * 255),
      clampByte(linearToSrgbChannel(gLin) * 255),
      clampByte(linearToSrgbChannel(bLin) * 255),
      clamp01(alpha)
    ];
  }

  function rgbaTupleToOklab(rgba) {
    var r = srgbToLinearChannel(rgba[0]);
    var g = srgbToLinearChannel(rgba[1]);
    var b = srgbToLinearChannel(rgba[2]);

    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      rgba[3]
    ];
  }

  function formatRgbaTuple(t) {
    var a = Number(t[3].toFixed(4));
    if (a >= 1) {
      return 'rgb(' + t[0] + ', ' + t[1] + ', ' + t[2] + ')';
    }
    return 'rgba(' + t[0] + ', ' + t[1] + ', ' + t[2] + ', ' + a + ')';
  }

  function parseAlphaToken(tok) {
    if (!tok) return 1;
    var s = tok.trim();
    if (!s || s === 'none') return 0;
    if (s.slice(-1) === '%') return clamp01(parseFloat(s) / 100);
    var n = parseFloat(s);
    return isNaN(n) ? 1 : clamp01(n);
  }

  function parseAngleRad(tok) {
    var s = tok.trim().toLowerCase();
    if (s === 'none') return 0;
    var val = parseFloat(s);
    if (isNaN(val)) return 0;
    if (s.slice(-3) === 'rad') return val;
    if (s.slice(-4) === 'grad') return (val * 0.9 * Math.PI) / 180;
    if (s.slice(-4) === 'turn') return val * 2 * Math.PI;
    return (val * Math.PI) / 180;
  }

  function parseOklabArgs(inner) {
    var slashParts = inner.split('/');
    var coords = slashParts[0].trim().split(/\s+/);
    if (coords.length < 3) return null;
    var L = coords[0].slice(-1) === '%' ? parseFloat(coords[0]) / 100 : parseFloat(coords[0]);
    var a = coords[1].slice(-1) === '%' ? (parseFloat(coords[1]) / 100) * 0.4 : parseFloat(coords[1]);
    var b = coords[2].slice(-1) === '%' ? (parseFloat(coords[2]) / 100) * 0.4 : parseFloat(coords[2]);
    if (isNaN(L) || isNaN(a) || isNaN(b)) return null;
    var alpha = slashParts.length > 1 ? parseAlphaToken(slashParts[1]) : 1;
    return oklabToRgbaTuple(L, a, b, alpha);
  }

  function parseOklchArgs(inner) {
    var slashParts = inner.split('/');
    var coords = slashParts[0].trim().split(/\s+/);
    if (coords.length < 3) return null;
    var L = coords[0].slice(-1) === '%' ? parseFloat(coords[0]) / 100 : parseFloat(coords[0]);
    var C = coords[1].slice(-1) === '%' ? (parseFloat(coords[1]) / 100) * 0.4 : parseFloat(coords[1]);
    var H = parseAngleRad(coords[2]);
    if (isNaN(L) || isNaN(C) || isNaN(H)) return null;
    var alpha = slashParts.length > 1 ? parseAlphaToken(slashParts[1]) : 1;
    return oklabToRgbaTuple(L, C * Math.cos(H), C * Math.sin(H), alpha);
  }

  function parseHexColor(hexStr) {
    var h = hexStr.slice(1);
    if (h.length === 3 || h.length === 4) {
      var r3 = parseInt(h[0] + h[0], 16);
      var g3 = parseInt(h[1] + h[1], 16);
      var b3 = parseInt(h[2] + h[2], 16);
      var a3 = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r3, g3, b3, a3];
    }
    if (h.length === 6 || h.length === 8) {
      var r6 = parseInt(h.slice(0, 2), 16);
      var g6 = parseInt(h.slice(2, 4), 16);
      var b6 = parseInt(h.slice(4, 6), 16);
      var a6 = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [r6, g6, b6, a6];
    }
    return null;
  }

  function parseRgbFunc(inner) {
    var slash = inner.split('/');
    var nums = slash[0]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (nums.length < 3) return null;
    var parseChan = function (s) {
      return s.slice(-1) === '%' ? clampByte((parseFloat(s) / 100) * 255) : clampByte(parseFloat(s));
    };
    var alpha = slash.length > 1 ? parseAlphaToken(slash[1]) : nums.length >= 4 ? parseAlphaToken(nums[3]) : 1;
    return [parseChan(nums[0]), parseChan(nums[1]), parseChan(nums[2]), alpha];
  }

  function parseAnyStaticColor(rawToken, varMap, depth) {
    if (!rawToken || (depth || 0) > 4) return null;
    var s = rawToken.trim();
    var low = s.toLowerCase();
    if (NAMED_COLORS[low]) return NAMED_COLORS[low];
    if (s[0] === '#') return parseHexColor(s);

    var varMatch = s.match(/^var\(\s*(--[A-Za-z0-9_-]+)(?:\s*,\s*([^)]+))?\)$/);
    if (varMatch) {
      var varName = varMatch[1];
      if (varMap && varMap[varName]) {
        var resolved = parseAnyStaticColor(varMap[varName], varMap, (depth || 0) + 1);
        if (resolved) return resolved;
      }
      if (varMatch[2]) {
        return parseAnyStaticColor(varMatch[2], varMap, (depth || 0) + 1);
      }
      return null;
    }

    var fnMatch = s.match(/^([a-zA-Z]+)\(([\s\S]*)\)$/);
    if (!fnMatch) return null;
    var fn = fnMatch[1].toLowerCase();
    var args = fnMatch[2];
    if (fn === 'rgb' || fn === 'rgba') return parseRgbFunc(args);
    if (fn === 'oklch') return parseOklchArgs(args);
    if (fn === 'oklab') return parseOklabArgs(args);
    return null;
  }

  function collectCustomColorVariables(cssText) {
    var map = Object.create(null);
    var re = /(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+?)\s*(?:;|})/g;
    var m;
    while ((m = re.exec(cssText)) !== null) {
      var val = m[2].trim();
      if (
        val[0] === '#' ||
        /^(?:oklch|oklab|rgb|rgba|black|white|transparent)\b/i.test(val)
      ) {
        map[m[1]] = val;
      }
    }
    return map;
  }

  function splitTopLevelCommas(str) {
    var parts = [];
    var depth = 0;
    var start = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    parts.push(str.slice(start).trim());
    return parts;
  }

  function parseColorMixSide(sideStr) {
    var s = sideStr.trim();
    var pctMatch = s.match(/^(.*?)\s+([0-9.]+)%\s*$/);
    if (pctMatch && pctMatch[1]) {
      return { colorExpr: pctMatch[1].trim(), weight: parseFloat(pctMatch[2]) / 100 };
    }
    var leadPct = s.match(/^([0-9.]+)%\s+(.*)$/);
    if (leadPct && leadPct[2]) {
      return { colorExpr: leadPct[2].trim(), weight: parseFloat(leadPct[1]) / 100 };
    }
    return { colorExpr: s, weight: null };
  }

  function mixRgbaTuples(c1, w1, c2, w2, space) {
    var p1 = w1;
    var p2 = w2;
    if (p1 == null && p2 == null) {
      p1 = 0.5;
      p2 = 0.5;
    } else if (p1 == null) {
      p1 = clamp01(1 - p2);
    } else if (p2 == null) {
      p2 = clamp01(1 - p1);
    }
    var sum = p1 + p2;
    var alphaMultiplier = sum < 1 ? sum : 1;
    if (sum <= 0) return [0, 0, 0, 0];
    var n1 = p1 / sum;
    var n2 = p2 / sum;

    var a1 = c1[3] * n1;
    var a2 = c2[3] * n2;
    var outAlpha = (c1[3] * n1 + c2[3] * n2) * alphaMultiplier;
    if (outAlpha <= 0) return [0, 0, 0, 0];

    var premulSum = a1 + a2;
    var m1 = premulSum > 0 ? a1 / premulSum : n1;
    var m2 = premulSum > 0 ? a2 / premulSum : n2;

    if (space.indexOf('okl') === 0) {
      var lab1 = rgbaTupleToOklab(c1);
      var lab2 = rgbaTupleToOklab(c2);
      var mixed = oklabToRgbaTuple(
        lab1[0] * m1 + lab2[0] * m2,
        lab1[1] * m1 + lab2[1] * m2,
        lab1[2] * m1 + lab2[2] * m2,
        outAlpha
      );
      return mixed;
    }

    return [
      clampByte(c1[0] * m1 + c2[0] * m2),
      clampByte(c1[1] * m1 + c2[1] * m2),
      clampByte(c1[2] * m1 + c2[2] * m2),
      clamp01(outAlpha)
    ];
  }

  function replaceBalancedCall(cssText, fnName, handler) {
    var lower = cssText.toLowerCase();
    var needle = fnName.toLowerCase() + '(';
    var idx = lower.indexOf(needle);
    if (idx === -1) return cssText;

    var out = '';
    var cursor = 0;
    while (idx !== -1) {
      // Ensure word boundary
      if (idx > 0 && /[A-Za-z0-9_-]/.test(cssText[idx - 1])) {
        idx = lower.indexOf(needle, idx + needle.length);
        continue;
      }
      out += cssText.slice(cursor, idx);
      var argsStart = idx + needle.length;
      var depth = 1;
      var j = argsStart;
      while (j < cssText.length && depth > 0) {
        if (cssText[j] === '(') depth++;
        else if (cssText[j] === ')') depth--;
        j++;
      }
      if (depth !== 0) {
        out += cssText.slice(idx);
        cursor = cssText.length;
        break;
      }
      var innerArgs = cssText.slice(argsStart, j - 1);
      var fullCall = cssText.slice(idx, j);
      out += handler(innerArgs, fullCall);
      cursor = j;
      idx = lower.indexOf(needle, cursor);
    }
    out += cssText.slice(cursor);
    return out;
  }

  function downgradeLightDark(cssText, isDarkMode) {
    if (typeof cssText !== 'string' || cssText.indexOf('light-dark(') === -1) return cssText;
    return replaceBalancedCall(cssText, 'light-dark', function (innerArgs, fullCall) {
      var parts = splitTopLevelCommas(innerArgs);
      if (parts.length !== 2) return fullCall;
      return isDarkMode ? parts[1] : parts[0];
    });
  }

  /**
   * Resolves CSS Relative Color Syntax (Safari 16.4+), e.g.
   * `rgb(from #2350ff r g b / 0.2)` or `oklch(from var(--accent) l c h / 50%)`
   */
  function downgradeRelativeColors(cssText, varMap) {
    if (cssText.indexOf('(from ') === -1 && cssText.indexOf('( from ') === -1) return cssText;
    var out = cssText;
    var fns = ['rgb', 'rgba', 'oklch', 'oklab'];
    for (var f = 0; f < fns.length; f++) {
      var fnName = fns[f];
      if (out.indexOf(fnName + '(') === -1) continue;
      out = replaceBalancedCall(out, fnName, function (innerArgs, fullCall) {
        var m = innerArgs.match(/^\s*from\s+(\S+)\s+([\s\S]+)$/i);
        if (!m) return fullCall;
        var baseTuple = parseAnyStaticColor(m[1], varMap, 0);
        if (!baseTuple) return fullCall;
        var slashParts = m[2].split('/');
        var alpha = slashParts.length > 1 ? parseAlphaToken(slashParts[1]) : baseTuple[3];
        return formatRgbaTuple([baseTuple[0], baseTuple[1], baseTuple[2], alpha]);
      });
    }
    return out;
  }

  /**
   * Strips CSS Color 4 gradient interpolation color spaces (`linear-gradient(in oklch, ...)`, Safari 16.2+)
   * so gradients render normally instead of being dropped entirely on iOS 15.7.
   */
  function downgradeModernGradients(cssText) {
    if (cssText.indexOf('gradient(') === -1) return cssText;
    return cssText.replace(
      /(\b(?:linear|radial|conic)-gradient\(\s*(?:[^,()]*?\s+)?)in\s+(?:oklch|oklab|srgb(?:-linear)?|hsl|hwb|lab|lch)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?\s*,/gi,
      '$1'
    );
  }

  function downgradeModernColors(cssText, supportsColorMix, supportsOklch, supportsLightDark, isDarkMode) {
    var out = cssText;
    if (!supportsLightDark && out.indexOf('light-dark(') !== -1) {
      out = downgradeLightDark(out, Boolean(isDarkMode));
    }
    if (!supportsColorMix) {
      out = downgradeModernGradients(out);
    }

    var hasMix = !supportsColorMix && out.indexOf('color-mix(') !== -1;
    var hasOklch = out.indexOf('oklch(') !== -1 || out.indexOf('oklab(') !== -1;
    var hasRel = out.indexOf('(from ') !== -1;
    if (!hasMix && !hasRel && !(hasOklch && !supportsOklch)) return out;

    var varMap = (hasMix || hasRel) ? collectCustomColorVariables(out) : null;
    if (hasRel && !supportsColorMix) {
      out = downgradeRelativeColors(out, varMap);
    }

    if (hasMix) {
      // Resolve nested color-mix calls inside-out (up to 2 passes)
      for (var pass = 0; pass < 2; pass++) {
        if (out.indexOf('color-mix(') === -1) break;
        out = replaceBalancedCall(out, 'color-mix', function (innerArgs, fullCall) {
          var parts = splitTopLevelCommas(innerArgs);
          if (parts.length !== 3) return fullCall;
          var spaceMatch = parts[0].match(/^in\s+([a-zA-Z0-9-]+)/i);
          var space = spaceMatch ? spaceMatch[1].toLowerCase() : 'srgb';
          var s1 = parseColorMixSide(parts[1]);
          var s2 = parseColorMixSide(parts[2]);

          var c1 = parseAnyStaticColor(s1.colorExpr, varMap, 0);
          var c2 = parseAnyStaticColor(s2.colorExpr, varMap, 0);
          if (c1 && c2) {
            return formatRgbaTuple(mixRgbaTuples(c1, s1.weight, c2, s2.weight, space));
          }

          // Graceful fallback for runtime dynamic `var(--dynamic)` / `currentColor` mixed with `transparent`:
          // Keep the non-transparent dynamic color if its weight > 0 so buttons/cards don't vanish completely!
          var s1Transparent = s1.colorExpr.toLowerCase() === 'transparent' || (s1.weight !== null && s1.weight === 0);
          var s2Transparent = s2.colorExpr.toLowerCase() === 'transparent' || (s2.weight !== null && s2.weight === 0);
          if (s2Transparent && !s1Transparent) {
            return s1.weight !== null && s1.weight < 0.08 ? 'transparent' : s1.colorExpr;
          }
          if (s1Transparent && !s2Transparent) {
            return s2.weight !== null && s2.weight < 0.08 ? 'transparent' : s2.colorExpr;
          }
          return s1.colorExpr;
        });
      }
    }

    if (!supportsOklch && out.indexOf('oklch(') !== -1) {
      out = replaceBalancedCall(out, 'oklch', function (inner, full) {
        var t = parseOklchArgs(inner);
        return t ? formatRgbaTuple(t) : full;
      });
    }
    if (!supportsOklch && out.indexOf('oklab(') !== -1) {
      out = replaceBalancedCall(out, 'oklab', function (inner, full) {
        var t = parseOklabArgs(inner);
        return t ? formatRgbaTuple(t) : full;
      });
    }

    return out;
  }

  /**
   * Exact fast-path detector for Native CSS Nesting:
   * Returns true ONLY if at least one non-`@` style rule contains an inner `{ ... }` block!
   * Avoids unnecessary string rebuilding on large flat stylesheets (e.g. 400KB traditional CSS).
   */
  function hasActualCssNesting(cssText) {
    if (cssText.indexOf('{') === -1) return false;
    var len = cssText.length;
    var stack = []; // true = style rule, false = @-rule (like @media / @layer / @keyframes)
    var tokenStart = 0;
    var parenDepth = 0;
    var i = 0;

    while (i < len) {
      var ch = cssText[i];
      if (ch === '/' && cssText[i + 1] === '*') {
        i += 2;
        while (i < len && !(cssText[i] === '*' && cssText[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        var q = ch;
        i++;
        while (i < len) {
          if (cssText[i] === '\\') { i += 2; continue; }
          if (cssText[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      if (ch === '(') { parenDepth++; i++; continue; }
      if (ch === ')') { if (parenDepth > 0) parenDepth--; i++; continue; }

      if (parenDepth === 0) {
        if (ch === ';') {
          tokenStart = i + 1;
        } else if (ch === '{') {
          var pre = cssText.slice(tokenStart, i).trim();
          var isAt = pre.charAt(0) === '@';
          var isKeyframes = isAt && /^@(?:keyframes|-webkit-keyframes)\b/i.test(pre);
          if (stack.length > 0 && stack[stack.length - 1] === 'style') {
            return true;
          }
          stack.push(isKeyframes ? 'keyframes' : isAt ? 'at' : stack[stack.length - 1] === 'keyframes' ? 'keyframe-stop' : 'style');
          tokenStart = i + 1;
        } else if (ch === '}') {
          stack.pop();
          tokenStart = i + 1;
        }
      }
      i++;
    }
    return false;
  }

  function splitTopLevelCssStatements(blockBody) {
    var decls = [];
    var nestedBlocks = [];
    var len = blockBody.length;
    var start = 0;
    var i = 0;
    var parenDepth = 0;

    while (i < len) {
      var ch = blockBody[i];
      if (ch === '/' && blockBody[i + 1] === '*') {
        i += 2;
        while (i < len && !(blockBody[i] === '*' && blockBody[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        var q = ch;
        i++;
        while (i < len) {
          if (blockBody[i] === '\\') { i += 2; continue; }
          if (blockBody[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      if (ch === '(') { parenDepth++; i++; continue; }
      if (ch === ')') { if (parenDepth > 0) parenDepth--; i++; continue; }

      if (parenDepth === 0 && ch === ';') {
        var d = blockBody.slice(start, i).trim();
        if (d) decls.push(d);
        start = i + 1;
        i++;
        continue;
      }

      if (parenDepth === 0 && ch === '{') {
        var prelude = blockBody.slice(start, i).trim();
        var braceDepth = 1;
        var j = i + 1;
        while (j < len && braceDepth > 0) {
          var cj = blockBody[j];
          if (cj === '/' && blockBody[j + 1] === '*') {
            j += 2;
            while (j < len && !(blockBody[j] === '*' && blockBody[j + 1] === '/')) j++;
            j += 2;
            continue;
          }
          if (cj === '"' || cj === "'") {
            var qj = cj;
            j++;
            while (j < len) {
              if (blockBody[j] === '\\') { j += 2; continue; }
              if (blockBody[j] === qj) { j++; break; }
              j++;
            }
            continue;
          }
          if (cj === '{') braceDepth++;
          else if (cj === '}') braceDepth--;
          j++;
        }
        var inner = blockBody.slice(i + 1, j - 1);
        nestedBlocks.push({ prelude: prelude, body: inner });
        start = j;
        i = j;
        continue;
      }
      i++;
    }

    var trailing = blockBody.slice(start).trim();
    if (trailing) decls.push(trailing);
    return { decls: decls, nestedBlocks: nestedBlocks };
  }

  function combineNestedSelector(parentSel, childSel) {
    var pTrim = parentSel.trim();
    var pWrapped = pTrim.indexOf(',') !== -1 ? ':is(' + pTrim + ')' : pTrim;
    var childParts = splitTopLevelCommas(childSel);
    return childParts
      .map(function (c) {
        var ct = c.trim();
        if (!ct) return '';
        if (ct.indexOf('&') !== -1) {
          return ct.replace(/&/g, pWrapped);
        }
        return pWrapped + ' ' + ct;
      })
      .filter(Boolean)
      .join(', ');
  }

  function flattenCssNestingInScope(cssText, parentSelector) {
    var parsed = splitTopLevelCssStatements(cssText);
    var out = [];

    if (parentSelector && parsed.decls.length > 0) {
      out.push(parentSelector + '{' + parsed.decls.join(';') + '}');
    } else if (!parentSelector && parsed.decls.length > 0) {
      for (var d = 0; d < parsed.decls.length; d++) {
        out.push(parsed.decls[d] + ';');
      }
    }

    for (var i = 0; i < parsed.nestedBlocks.length; i++) {
      var blk = parsed.nestedBlocks[i];
      var pre = blk.prelude;
      if (!pre) continue;

      if (pre[0] === '@') {
        if (/^@(?:keyframes|-webkit-keyframes|font-face|property|counter-style)\b/i.test(pre)) {
          out.push(pre + '{' + blk.body + '}');
        } else if (parentSelector) {
          // `@media (...)` or `@supports (...)` nested INSIDE a selector rule!
          out.push(pre + '{' + flattenCssNestingInScope(blk.body, parentSelector) + '}');
        } else {
          out.push(pre + '{' + flattenCssNestingInScope(blk.body, null) + '}');
        }
      } else {
        var combined = parentSelector ? combineNestedSelector(parentSelector, pre) : pre;
        var checkInner = splitTopLevelCssStatements(blk.body);
        if (checkInner.nestedBlocks.length === 0) {
          out.push(combined + '{' + blk.body + '}');
        } else {
          out.push(flattenCssNestingInScope(blk.body, combined));
        }
      }
    }
    return out.join('');
  }

  function flattenCssNestingIfNeeded(cssText, supportsCssNesting) {
    if (supportsCssNesting || !hasActualCssNesting(cssText)) return cssText;
    return flattenCssNestingInScope(cssText, null);
  }

  /**
   * Forgiving Selector Protection:
   * Prevents unsupported Safari 16.5–18+ pseudo-classes (`:user-valid`, `:user-invalid`, `:state(...)`, `:open`)
   * from invalidating entire comma-separated rule lists in Safari 15!
   */
  function protectModernPseudoSelectors(cssText) {
    var out = cssText;
    if (out.indexOf(':user-') !== -1) {
      out = out.replace(/:user-invalid\b/g, '[data-slf-user-invalid]');
      out = out.replace(/:user-valid\b/g, '[data-slf-user-valid]');
    }
    if (out.indexOf(':state(') !== -1) {
      out = out.replace(/:state\(([^)]+)\)/g, '[data-slf-state="$1"]');
    }
    // `@scope (.root) { ... }` (Safari 17.4+) -> `@media all { ... }` so inner rules still apply
    if (out.indexOf('@scope') !== -1) {
      out = out.replace(/@scope(?:\s+[^{]+)?\s*\{/g, '@media all {');
    }
    // `@media (scripting: enabled)` (Safari 17.0+) -> `@media all`
    if (out.indexOf('scripting:') !== -1 || out.indexOf('scripting :') !== -1) {
      out = out.replace(/\(\s*scripting\s*:\s*enabled\s*\)/gi, 'all');
    }
    // `width: stretch` / `min-width: stretch` -> `-webkit-fill-available`
    if (out.indexOf('stretch') !== -1) {
      out = out.replace(/\b((?:min-|max-)?(?:width|height)\s*:\s*)stretch\b/g, '$1-webkit-fill-available');
    }
    return out;
  }

  return {
    downgradeModernColors: downgradeModernColors,
    flattenCssNestingIfNeeded: flattenCssNestingIfNeeded,
    protectModernPseudoSelectors: protectModernPseudoSelectors
  };
});
