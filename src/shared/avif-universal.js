/**
 * SafariReborn - Universal AVIF Image Compatibility Engine (`avif-universal.js`)
 *
 * iOS 15.0 – 15.8 lacks native AVIF decoding in Apple's ImageIO framework (added in iOS 16.0),
 * while natively supporting WebP at hardware speed (added in iOS 14.0).
 *
 * Two-tier universal solution:
 * 1. Tier 1 (0ms Zero-CPU Smart CDN Rewriter):
 *    Automatically rewrites `.avif` URLs on Cloudinary (e.g. blog.mska.ink), Aliyun OSS, Tencent COS,
 *    Qiniu, Upyun, Cloudflare Images, Imgix, Unsplash, Contentful, Shopify, etc. to `.webp` across
 *    `<img src>`, `srcset`, `data-lazy-src`, `data-src`, `data-original`, `[data-fancybox]`,
 *    inline `style="background-image:..."`, JS `.src = ...`, and external CSS stylesheets!
 * 2. Tier 2 (On-Demand Embedded WebAssembly `libavif` Software Decoder):
 *    For raw static `.avif` files hosted on plain servers without dynamic WebP transcoding,
 *    fetches the `.avif` binary and decodes it via embedded `@jsquash/avif` WASM (loaded lazily over IPC
 *    from `SafariReborn.dylib` only when needed — 0 KB memory cost on pages without static AVIF!)
 *    into a PNG Data/Blob URL and renders it seamlessly onto `<img>` and CSS `background-image`!
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__SafariRebornAvif__ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  var TRANSPARENT_1PX_GIF =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  var LAZY_ATTRS = [
    'data-lazy-src',
    'data-src',
    'data-original',
    'data-actualsrc',
    'data-echo',
    'data-url',
    'data-bg'
  ];

  function isIosBelow16(uaString) {
    var ua = String(uaString || '');
    var m = ua.match(/(?:iPhone OS|CPU OS)\s+(\d+)_/);
    if (m) {
      var major = parseInt(m[1], 10);
      return major > 0 && major < 16;
    }
    return false;
  }

  function isAvifUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    if (url.indexOf('data:image/avif') === 0) return true;
    return (
      /\.avif(?:[?#]|$)/i.test(url) ||
      /[?&](?:fm|format)=avif\b/i.test(url) ||
      /\bf_avif\b/i.test(url) ||
      /format[,/]avif\b/i.test(url)
    );
  }

  /**
   * Tier 1: Rewrites known dynamic image CDN URLs from AVIF to WebP (supported natively on iOS 14+).
   * Returns `{ rewritten: string, isCdn: boolean }`.
   */
  function tryRewriteCdnAvifToWebp(rawUrl) {
    if (typeof rawUrl !== 'string' || !isAvifUrl(rawUrl)) {
      return { rewritten: rawUrl, isCdn: false };
    }
    var u = rawUrl;

    // 1. Cloudinary (`/image/upload/.../*.avif` or `f_avif`)
    if (u.indexOf('/image/upload/') !== -1 || u.indexOf('cloudinary.com/') !== -1) {
      var next = u.replace(/\bf_avif\b/gi, 'f_webp').replace(/\.avif(?=[?#]|$)/i, '.webp');
      if (next !== u) return { rewritten: next, isCdn: true };
    }

    // 2. Aliyun OSS / Volcengine TOS / Huawei OBS (`x-oss-process=image/.../format,avif`)
    if (/format,avif\b/i.test(u)) {
      return { rewritten: u.replace(/format,avif\b/gi, 'format,webp'), isCdn: true };
    }

    // 3. Tencent COS / Qiniu Kodo / Upyun (`imageMogr2/.../format/avif`, `imageView2/.../format/avif`, `!/format/avif`)
    if (/\/format\/avif\b/i.test(u)) {
      return { rewritten: u.replace(/\/format\/avif\b/gi, '/format/webp'), isCdn: true };
    }

    // 4. Cloudflare Image Resizing (`/cdn-cgi/image/...format=avif...`)
    if (u.indexOf('/cdn-cgi/image/') !== -1 && /format=avif\b/i.test(u)) {
      return { rewritten: u.replace(/format=avif\b/gi, 'format=webp'), isCdn: true };
    }

    // 5. Imgix / Unsplash / Contentful / Sanity / Shopify / WordPress Photon (`?fm=avif` or `?format=avif`)
    if (/[?&](?:fm|format)=avif\b/i.test(u)) {
      return {
        rewritten: u.replace(/([?&](?:fm|format)=)avif\b/gi, '$1webp'),
        isCdn: true
      };
    }

    return { rewritten: rawUrl, isCdn: false };
  }

  function rewriteSrcsetAvif(srcsetValue) {
    if (typeof srcsetValue !== 'string' || srcsetValue.indexOf('avif') === -1) return srcsetValue;
    return srcsetValue
      .split(',')
      .map(function (entry) {
        var trimmed = entry.trim();
        if (!trimmed) return entry;
        var spaceIdx = trimmed.search(/\s/);
        var urlPart = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
        var descPart = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx);
        var res = tryRewriteCdnAvifToWebp(urlPart);
        return res.isCdn ? res.rewritten + descPart : entry;
      })
      .join(', ');
  }

  function rewriteCssAvifUrls(cssText) {
    if (typeof cssText !== 'string' || cssText.indexOf('avif') === -1) return cssText;
    return cssText.replace(/url\(\s*(['"]?)([^'")\s]+)\1\s*\)/gi, function (full, quote, rawUrl) {
      if (!isAvifUrl(rawUrl)) return full;
      var res = tryRewriteCdnAvifToWebp(rawUrl);
      if (res.isCdn) {
        return 'url(' + quote + res.rewritten + quote + ')';
      }
      return full;
    });
  }

  /**
   * Installs pageWorld DOM & attribute observers + JS property interceptors for `.avif` images.
   * Static non-CDN `.avif` URLs are delegated via DOM CustomEvent to `SafariRebornIsolated` world's WASM decoder.
   */
  function installPageWorldAvifSupport(g, report) {
    var doc = g.document;
    if (!doc || !g.navigator) return;
    if (!isIosBelow16(g.navigator.userAgent) && !g.__SLF_FORCE_AVIF_POLYFILL__) return;

    var pendingNodesByJobId = Object.create(null);
    var decodedCache = Object.create(null);
    var jobSeq = 0;

    function resolveAbsUrl(raw) {
      try {
        return new g.URL(raw, (g.location && g.location.href) || undefined).href;
      } catch (_) {
        return raw;
      }
    }

    function requestStaticAvifWasmDecode(absUrl, onDecoded, onFailed) {
      if (decodedCache[absUrl]) {
        onDecoded(decodedCache[absUrl]);
        return;
      }
      var jobId = 'avif_' + (++jobSeq);
      pendingNodesByJobId[jobId] = { url: absUrl, onDecoded: onDecoded, onFailed: onFailed };
      try {
        doc.dispatchEvent(
          new g.CustomEvent('__SafariRebornDecodeAvifReq__', {
            detail: JSON.stringify({ jobId: jobId, url: absUrl })
          })
        );
      } catch (_) {
        delete pendingNodesByJobId[jobId];
        if (onFailed) onFailed();
      }
    }

    doc.addEventListener('__SafariRebornDecodeAvifRes__', function (evt) {
      try {
        var payload = JSON.parse((evt && evt.detail) || '{}');
        var entry = pendingNodesByJobId[payload.jobId];
        if (!entry) return;
        delete pendingNodesByJobId[payload.jobId];
        if (payload.ok && payload.dataUrl) {
          decodedCache[entry.url] = payload.dataUrl;
          entry.onDecoded(payload.dataUrl);
        } else if (entry.onFailed) {
          entry.onFailed();
        }
      } catch (_) {}
    });

    function processImgElement(img) {
      if (!img || img.tagName !== 'IMG') return;

      // 1. Rewrite lazy-load attributes (`data-lazy-src`, `data-src`, etc.) BEFORE LazyLoad reads them!
      for (var i = 0; i < LAZY_ATTRS.length; i++) {
        var attr = LAZY_ATTRS[i];
        var val = img.getAttribute && img.getAttribute(attr);
        if (val && isAvifUrl(val)) {
          var cdnRes = tryRewriteCdnAvifToWebp(val);
          if (cdnRes.isCdn) {
            img.setAttribute(attr, cdnRes.rewritten);
          } else {
            // Static non-CDN `.avif` in lazy attribute: decode via WASM when lazy loader moves it to `src`
            // or pre-decode right away if near viewport
            (function (targetImg, attrName, rawLazyUrl) {
              var abs = resolveAbsUrl(rawLazyUrl);
              requestStaticAvifWasmDecode(abs, function (pngDataUrl) {
                if (targetImg.getAttribute(attrName) === rawLazyUrl) {
                  targetImg.setAttribute(attrName, pngDataUrl);
                }
                var curSrc = targetImg.getAttribute('src') || '';
                if (isAvifUrl(curSrc) || curSrc.indexOf('404') !== -1) {
                  targetImg.src = pngDataUrl;
                }
              });
            })(img, attr, val);
          }
        }
      }

      // 2. Rewrite `srcset` / `data-lazy-srcset` / `data-srcset`
      var srcsetAttrs = ['srcset', 'data-lazy-srcset', 'data-srcset'];
      for (var s = 0; s < srcsetAttrs.length; s++) {
        var sa = srcsetAttrs[s];
        var sv = img.getAttribute && img.getAttribute(sa);
        if (sv && sv.indexOf('avif') !== -1) {
          var nextSv = rewriteSrcsetAvif(sv);
          if (nextSv !== sv) img.setAttribute(sa, nextSv);
        }
      }

      // 3. Rewrite active `src` attribute
      var rawSrc = (img.getAttribute && img.getAttribute('src')) || img.src || '';
      if (rawSrc && isAvifUrl(rawSrc) && !img.__slfAvifDecoding) {
        var res = tryRewriteCdnAvifToWebp(rawSrc);
        if (res.isCdn) {
          img.src = res.rewritten;
        } else {
          img.__slfAvifDecoding = true;
          var absSrc = resolveAbsUrl(rawSrc);
          var savedOnError = img.getAttribute && img.getAttribute('onerror');
          if (savedOnError) img.removeAttribute('onerror');
          img.src = TRANSPARENT_1PX_GIF;

          requestStaticAvifWasmDecode(
            absSrc,
            function (pngDataUrl) {
              img.__slfAvifDecoding = false;
              img.src = pngDataUrl;
            },
            function () {
              img.__slfAvifDecoding = false;
              if (savedOnError) {
                img.setAttribute('onerror', savedOnError);
                img.src = rawSrc;
              }
            }
          );
        }
      }
    }

    function processAnyElement(el) {
      if (!el || el.nodeType !== 1) return;
      var tag = el.tagName;
      if (tag === 'IMG') {
        processImgElement(el);
      } else if (tag === 'SOURCE') {
        var typeAttr = (el.getAttribute && el.getAttribute('type')) || '';
        var srcset = (el.getAttribute && el.getAttribute('srcset')) || '';
        if (typeAttr === 'image/avif' || isAvifUrl(srcset)) {
          var rewrittenSet = rewriteSrcsetAvif(srcset);
          if (rewrittenSet !== srcset) {
            el.setAttribute('srcset', rewrittenSet);
            if (typeAttr === 'image/avif') el.setAttribute('type', 'image/webp');
          } else if (typeAttr === 'image/avif') {
            // Remove `<source type="image/avif">` if not CDN-rewritable so `<picture>` falls back to `<img>`!
            el.removeAttribute('srcset');
          }
        }
      } else if (tag === 'A') {
        // Lightbox links (e.g. Fancybox `<a data-fancybox href="...avif">`)
        var href = el.getAttribute && el.getAttribute('href');
        if (href && isAvifUrl(href) && (el.hasAttribute('data-fancybox') || el.classList.contains('fancybox'))) {
          var rHref = tryRewriteCdnAvifToWebp(href);
          if (rHref.isCdn) el.setAttribute('href', rHref.rewritten);
        }
      }

      // Inline `style="background-image: url(...avif)"` or `data-bg="...avif"`
      var inlineStyle = el.getAttribute && el.getAttribute('style');
      if (inlineStyle && inlineStyle.indexOf('avif') !== -1) {
        var nextStyle = rewriteCssAvifUrls(inlineStyle);
        if (nextStyle !== inlineStyle) {
          el.setAttribute('style', nextStyle);
        } else {
          // Static non-CDN AVIF inside inline background-image!
          var bgMatch = inlineStyle.match(/url\(\s*(['"]?)([^'")\s]+\.avif[^'")\s]*)\1\s*\)/i);
          if (bgMatch && bgMatch[2] && !el.__slfBgDecoding) {
            el.__slfBgDecoding = true;
            var rawBgUrl = bgMatch[2];
            requestStaticAvifWasmDecode(resolveAbsUrl(rawBgUrl), function (pngDataUrl) {
              el.__slfBgDecoding = false;
              var cur = el.getAttribute('style') || '';
              el.setAttribute('style', cur.split(rawBgUrl).join(pngDataUrl));
            });
          }
        }
      }
    }

    function scanTree(rootNode) {
      if (!rootNode) return;
      if (rootNode.nodeType === 1) processAnyElement(rootNode);
      if (!rootNode.querySelectorAll) return;
      var candidates = rootNode.querySelectorAll(
        'img, source, a[data-fancybox], [style*="avif"], [data-lazy-src*="avif"], [data-src*="avif"], [data-bg*="avif"]'
      );
      for (var i = 0; i < candidates.length; i++) {
        processAnyElement(candidates[i]);
      }
    }

    // Intercept `HTMLImageElement.prototype.src` setter so JS-driven `new Image().src = "...avif"` or `LazyLoad` works instantaneously!
    var ImgProto = g.HTMLImageElement && g.HTMLImageElement.prototype;
    if (ImgProto) {
      var srcDesc = Object.getOwnPropertyDescriptor(ImgProto, 'src');
      if (srcDesc && typeof srcDesc.set === 'function' && !srcDesc.set.__slfAvifWrapped) {
        var origSetSrc = srcDesc.set;
        var wrappedSetSrc = function (val) {
          var s = String(val == null ? '' : val);
          if (isAvifUrl(s)) {
            var cdn = tryRewriteCdnAvifToWebp(s);
            if (cdn.isCdn) {
              return origSetSrc.call(this, cdn.rewritten);
            }
            var selfImg = this;
            origSetSrc.call(selfImg, TRANSPARENT_1PX_GIF);
            requestStaticAvifWasmDecode(
              resolveAbsUrl(s),
              function (dataUrl) {
                origSetSrc.call(selfImg, dataUrl);
              },
              function () {
                origSetSrc.call(selfImg, s);
              }
            );
            return;
          }
          return origSetSrc.call(this, val);
        };
        wrappedSetSrc.__slfAvifWrapped = true;
        try {
          Object.defineProperty(ImgProto, 'src', {
            configurable: true,
            enumerable: srcDesc.enumerable,
            get: srcDesc.get,
            set: wrappedSetSrc
          });
        } catch (_) {}
      }
    }

    scanTree(doc.documentElement);
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', function () {
        scanTree(doc.documentElement);
      });
    }

    if (typeof g.MutationObserver === 'function' && doc.documentElement) {
      var mo = new g.MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          var mut = mutations[i];
          if (mut.type === 'attributes' && mut.target) {
            processAnyElement(mut.target);
          } else if (mut.addedNodes) {
            for (var j = 0; j < mut.addedNodes.length; j++) {
              var n = mut.addedNodes[j];
              if (n && n.nodeType === 1) scanTree(n);
            }
          }
        }
      });
      mo.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'srcset', 'data-lazy-src', 'data-src', 'style']
      });
    }

    if (report && Array.isArray(report.applied)) {
      report.applied.push('AVIFImageCompat(CDN+WASM)');
    }
  }

  /**
   * Runs inside `SafariRebornIsolated` WKContentWorld (where WebAssembly & eval are ALWAYS allowed by WebKit C++,
   * regardless of the webpage's CSP!). Lazily pulls zlib-decompressed `avif_dec.wasm` over native bridge only when
   * a static non-CDN `.avif` image actually requests software decoding!
   */
  function installIsolatedWorldAvifDecoder(g) {
    var doc = g.document;
    if (!doc) return;

    var wasmModPromise = null;

    function base64ToUint8Array(b64) {
      var bin = g.atob(b64);
      var len = bin.length;
      var bytes = new g.Uint8Array(len);
      for (var i = 0; i < len; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    }

    function getAvifWasmModule() {
      if (wasmModPromise) return wasmModPromise;
      var handler =
        g.webkit && g.webkit.messageHandlers && g.webkit.messageHandlers.__safariRebornAvif;
      if (!handler || typeof handler.postMessage !== 'function') {
        return Promise.reject(new g.Error('Native AVIF WASM provider unavailable'));
      }
      wasmModPromise = handler.postMessage('getCodec').then(function (bundle) {
        if (!bundle || !bundle.glue || !bundle.wasmBase64) {
          throw new g.Error('Empty AVIF codec payload');
        }
        var wasmBytes = base64ToUint8Array(bundle.wasmBase64);
        // eslint-disable-next-line no-new-func
        var factory = new g.Function(bundle.glue)();
        return factory({
          wasmBinary: wasmBytes,
          locateFile: function () {
            return 'avif_dec.wasm';
          }
        });
      });
      return wasmModPromise;
    }

    function imageDataToPngDataUrl(imgData) {
      var canvas = doc.createElement('canvas');
      canvas.width = imgData.width;
      canvas.height = imgData.height;
      var ctx2d = canvas.getContext('2d');
      var clamped = new g.Uint8ClampedArray(
        imgData.data.buffer,
        imgData.data.byteOffset,
        imgData.data.byteLength
      );
      var realImgData = new g.ImageData(clamped, imgData.width, imgData.height);
      ctx2d.putImageData(realImgData, 0, 0);
      return canvas.toDataURL('image/png');
    }

    doc.addEventListener('__SafariRebornDecodeAvifReq__', function (evt) {
      var req;
      try {
        req = JSON.parse((evt && evt.detail) || '{}');
      } catch (_) {
        return;
      }
      if (!req || !req.jobId || !req.url) return;

      var sameOrigin = false;
      try {
        sameOrigin = new g.URL(req.url).origin === (g.location && g.location.origin);
      } catch (_) {}

      var handler =
        g.webkit && g.webkit.messageHandlers && g.webkit.messageHandlers.__safariRebornAvif;

      var fetchAvifBuffer = function () {
        return g
          .fetch(req.url, { credentials: sameOrigin ? 'same-origin' : 'omit', cache: 'force-cache' })
          .then(function (r) {
            if (!r.ok) throw new g.Error('HTTP ' + r.status);
            return r.arrayBuffer();
          })
          .catch(function (fetchErr) {
            // Fallback to native Objective-C NSURLSession when cross-origin image host lacks CORS headers!
            if (handler && typeof handler.postMessage === 'function') {
              return handler
                .postMessage({
                  cmd: 'fetchBytes',
                  url: req.url,
                  referer: (g.location && g.location.href) || ''
                })
                .then(function (b64) {
                  if (!b64 || typeof b64 !== 'string') throw fetchErr;
                  return base64ToUint8Array(b64).buffer;
                });
            }
            throw fetchErr;
          });
      };

      Promise.all([getAvifWasmModule(), fetchAvifBuffer()])
        .then(function (pair) {
          var mod = pair[0];
          var buf = pair[1];
          var decoded = mod.decode(buf, 8);
          if (!decoded || !decoded.width) throw new g.Error('AVIF decode returned null');
          var dataUrl = imageDataToPngDataUrl(decoded);
          doc.dispatchEvent(
            new g.CustomEvent('__SafariRebornDecodeAvifRes__', {
              detail: JSON.stringify({ jobId: req.jobId, ok: true, dataUrl: dataUrl })
            })
          );
        })
        .catch(function (err) {
          doc.dispatchEvent(
            new g.CustomEvent('__SafariRebornDecodeAvifRes__', {
              detail: JSON.stringify({
                jobId: req.jobId,
                ok: false,
                error: String((err && err.message) || err)
              })
            })
          );
        });
    });
  }

  return {
    isIosBelow16: isIosBelow16,
    isAvifUrl: isAvifUrl,
    tryRewriteCdnAvifToWebp: tryRewriteCdnAvifToWebp,
    rewriteSrcsetAvif: rewriteSrcsetAvif,
    rewriteCssAvifUrls: rewriteCssAvifUrls,
    installPageWorldAvifSupport: installPageWorldAvifSupport,
    installIsolatedWorldAvifDecoder: installIsolatedWorldAvifDecoder
  };
});
