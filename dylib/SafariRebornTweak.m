/**
 * SafariReborn.dylib v3.0 — Native Rust (SWC + LightningCSS) & WebKit SPI Tweak for Chrome iOS (iOS 15)
 *
 * Pure Objective-C Runtime Swizzling + Statically Linked ARM64 Rust Compiler (Zero CydiaSubstrate / ElleKit dependency)
 *
 * Architecture highlights (v3.0):
 * 1. Embedded Native ARM64 Rust AST Compiler (`__safariRebornCompiler` -> `slf_compile_js` / `slf_compile_css`):
 *    Offloads multi-MB ES2022–2025 JS/ESM AST lowering (SWC) and modern CSS lowering (LightningCSS) onto concurrent
 *    GCD background threads with a 64 MB `NSCache`, keeping the WebView main thread 100% responsive.
 * 2. Per-Tab Author-Level `_WKUserStyleSheet` CSP Bypass (`forWKWebView:` + `includeMatchPatternStrings:` + `level:1`):
 *    Injects compiled external stylesheets natively from UIProcess on strict `CSP: style-src 'self'` sites (e.g. Hoody Hub)
 *    without leaking styles across Chrome's shared-controller tabs.
 * 3. Native `pageWorld` C++ Script Evaluator (`-[WKWebView evaluateJavaScript:inFrame:inContentWorld:pageWorld]`):
 *    Registers compiled ESM module factories and classic scripts directly in `pageWorld`, bypassing `script-src` & `'unsafe-eval'`.
 * 4. Lightweight `SafariRebornIsolated` world dedicated solely to lazy zlib-compressed `libavif` WASM image decoding.
 */

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <os/log.h>
#include <stdint.h>
#include <zlib.h>

#include "SafariRebornCompilerFFI.h"
#include "generated/SafariRebornPayload.h"

@interface NSObject (SLFWKPrivateSPI)
- (instancetype)initWithSource:(NSString *)source
                  forWKWebView:(nullable WKWebView *)webView
              forMainFrameOnly:(BOOL)forMainFrameOnly
    includeMatchPatternStrings:(nullable NSArray<NSString *> *)includeMatchPatternStrings
    excludeMatchPatternStrings:(nullable NSArray<NSString *> *)excludeMatchPatternStrings
                       baseURL:(nullable NSURL *)baseURL
                         level:(NSInteger)level
                  contentWorld:(nullable WKContentWorld *)contentWorld;
- (void)_addUserStyleSheet:(id)userStyleSheet;
- (void)_removeUserStyleSheet:(id)userStyleSheet;
@end

static const NSInteger kSLFUserStyleAuthorLevel = 1;
static const void *kSLFBridgesInstalledKey = &kSLFBridgesInstalledKey;
static const void *kSLFWebViewUserStylesKey = &kSLFWebViewUserStylesKey;

static NSString *const kSLFAvifHandlerName = @"__safariRebornAvif";
static NSString *const kSLFPageEvalHandlerName = @"__safariRebornPageEval";
static NSString *const kSLFCompilerHandlerName = @"__safariRebornCompiler";
static NSString *const kSLFPageMarkerPrefix = @"/*__SLF_PAGE_V" SAFARI_REBORN_VERSION_CSTR "__*/";
static NSString *const kSLFIsoMarkerPrefix = @"/*__SLF_ISO_V" SAFARI_REBORN_VERSION_CSTR "__*/";

static uint64_t SLFFnv1a64(const void *bytes, size_t len) {
  const uint8_t *p = (const uint8_t *)bytes;
  uint64_t h = 14695981039346656037ULL;
  for (size_t i = 0; i < len; i++) {
    h ^= (uint64_t)p[i];
    h *= 1099511628211ULL;
  }
  return h;
}

static NSCache<NSString *, id> *SLFCompilerCache(void) {
  static NSCache<NSString *, id> *sCache = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sCache = [[NSCache alloc] init];
    sCache.countLimit = 384;
    sCache.totalCostLimit = 64 * 1024 * 1024;
  });
  return sCache;
}

static NSString *SLFJsonQuoteString(NSString *raw) {
  NSData *arrData = [NSJSONSerialization dataWithJSONObject:@[ raw ?: @"" ] options:0 error:nil];
  NSString *arrJson = arrData ? [[NSString alloc] initWithData:arrData encoding:NSUTF8StringEncoding] : @"[\"\"]";
  return (arrJson.length >= 2)
             ? [arrJson substringWithRange:NSMakeRange(1, arrJson.length - 2)]
             : @"\"\"";
}

static WKContentWorld *SLFIsolatedContentWorld(void) API_AVAILABLE(ios(14.0)) {
  static WKContentWorld *sWorld = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sWorld = [WKContentWorld worldWithName:@"SafariRebornIsolated"];
  });
  return sWorld;
}

static NSString *SLFPagePayloadString(void) {
  static NSString *sPageSource = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sPageSource = [[NSString alloc] initWithBytes:kSafariRebornPagePayload
                                           length:kSafariRebornPagePayload_len
                                         encoding:NSUTF8StringEncoding];
  });
  return sPageSource;
}

static NSString *SLFIsolatedPayloadString(void) {
  static NSString *sIsoSource = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sIsoSource = [[NSString alloc] initWithBytes:kSafariRebornIsolatedPayload
                                          length:kSafariRebornIsolatedPayload_len
                                        encoding:NSUTF8StringEncoding];
  });
  return sIsoSource;
}

static NSDictionary *SLFLazyAvifWasmCodecBundle(void) {
  static NSDictionary *sBundle = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    NSString *glue = [[NSString alloc] initWithBytes:kSafariRebornAvifGluePayload
                                              length:kSafariRebornAvifGluePayload_len
                                            encoding:NSUTF8StringEncoding];
    NSMutableData *rawWasm = [NSMutableData dataWithLength:kSafariRebornAvifWasmRawLen];
    uLongf destLen = (uLongf)kSafariRebornAvifWasmRawLen;
    int zRet = uncompress((Bytef *)rawWasm.mutableBytes,
                          &destLen,
                          (const Bytef *)kSafariRebornAvifWasmZlib,
                          (uLong)kSafariRebornAvifWasmZlib_len);
    if (zRet == Z_OK && glue.length > 0) {
      [rawWasm setLength:destLen];
      NSString *b64 = [rawWasm base64EncodedStringWithOptions:0];
      sBundle = @{@"glue" : glue, @"wasmBase64" : b64};
    }
  });
  return sBundle;
}

static WKUserScript *SLFSharedPageUserScript(void) {
  static WKUserScript *sScript = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    NSString *src = SLFPagePayloadString();
    if (!src.length) return;
    if (@available(iOS 14.0, *)) {
      sScript = [[WKUserScript alloc] initWithSource:src
                                       injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                    forMainFrameOnly:NO
                                      inContentWorld:[WKContentWorld pageWorld]];
    } else {
      sScript = [[WKUserScript alloc] initWithSource:src
                                       injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                    forMainFrameOnly:NO];
    }
  });
  return sScript;
}

static WKUserScript *SLFSharedIsolatedUserScript(void) {
  static WKUserScript *sIsoScript = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    if (@available(iOS 14.0, *)) {
      NSString *src = SLFIsolatedPayloadString();
      if (!src.length) return;
      sIsoScript = [[WKUserScript alloc] initWithSource:src
                                          injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                       forMainFrameOnly:YES
                                         inContentWorld:SLFIsolatedContentWorld()];
    }
  });
  return sIsoScript;
}

#pragma mark - Per-Tab _WKUserStyleSheet Manager (Strict CSP style-src 'self' Bypass)

static NSMutableDictionary<NSString *, NSMutableDictionary<NSString *, id> *> *
SLFStyleRegistryForWebView(WKWebView *wv) {
  if (!wv) return nil;
  NSMutableDictionary *reg = objc_getAssociatedObject(wv, kSLFWebViewUserStylesKey);
  if (!reg) {
    reg = [NSMutableDictionary dictionary];
    objc_setAssociatedObject(wv, kSLFWebViewUserStylesKey, reg, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  return reg;
}

static void SLFClearWebViewUserStyleSheets(WKWebView *wv, NSString *_Nullable keepOriginOnly) {
  if (!wv) return;
  WKUserContentController *ucc = wv.configuration.userContentController;
  NSMutableDictionary<NSString *, NSMutableDictionary<NSString *, id> *> *reg =
      objc_getAssociatedObject(wv, kSLFWebViewUserStylesKey);
  if (!reg.count) return;

  BOOL canRemove = [ucc respondsToSelector:@selector(_removeUserStyleSheet:)];
  NSArray<NSString *> *origins = [reg.allKeys copy];
  for (NSString *orig in origins) {
    if (keepOriginOnly.length > 0 && [orig isEqualToString:keepOriginOnly]) {
      continue;
    }
    NSDictionary<NSString *, id> *sheetsByUrl = reg[orig];
    if (canRemove) {
      for (id sheet in sheetsByUrl.allValues) {
        @try {
          [ucc _removeUserStyleSheet:sheet];
        } @catch (NSException *ex) {
        }
      }
    }
    [reg removeObjectForKey:orig];
  }
}

static BOOL SLFInjectPerTabAuthorStyleSheet(WKWebView *wv,
                                            NSString *cssSource,
                                            NSString *stylesheetUrl,
                                            NSString *pageOrigin) {
  if (!wv || !cssSource.length) return NO;
  if (!([pageOrigin hasPrefix:@"https://"] || [pageOrigin hasPrefix:@"http://"])) {
    return NO;
  }

  WKUserContentController *ucc = wv.configuration.userContentController;
  Class sheetCls = NSClassFromString(@"_WKUserStyleSheet");
  SEL initSel = @selector(initWithSource:
                            forWKWebView:
                        forMainFrameOnly:
              includeMatchPatternStrings:
              excludeMatchPatternStrings:
                                 baseURL:
                                   level:
                            contentWorld:);
  if (!ucc || !sheetCls || ![sheetCls instancesRespondToSelector:initSel] ||
      ![ucc respondsToSelector:@selector(_addUserStyleSheet:)]) {
    return NO;
  }

  // Evict any stale origins previously visited in THIS specific WKWebView tab
  SLFClearWebViewUserStyleSheets(wv, pageOrigin);

  NSMutableDictionary<NSString *, NSMutableDictionary<NSString *, id> *> *reg = SLFStyleRegistryForWebView(wv);
  NSMutableDictionary<NSString *, id> *originMap = reg[pageOrigin];
  if (!originMap) {
    originMap = [NSMutableDictionary dictionary];
    reg[pageOrigin] = originMap;
  }

  NSString *sheetKey = stylesheetUrl.length > 0 ? stylesheetUrl : [NSString stringWithFormat:@"inline:%lu", (unsigned long)cssSource.hash];
  id existing = originMap[sheetKey];
  if (existing && [ucc respondsToSelector:@selector(_removeUserStyleSheet:)]) {
    @try {
      [ucc _removeUserStyleSheet:existing];
    } @catch (NSException *ex) {
    }
    [originMap removeObjectForKey:sheetKey];
  }

  NSString *matchPattern = [NSString stringWithFormat:@"%@/*", pageOrigin];
  NSURL *baseUrl = stylesheetUrl.length > 0 ? [NSURL URLWithString:stylesheetUrl] : nil;

  @try {
    id sheet = [[sheetCls alloc] initWithSource:cssSource
                                   forWKWebView:wv
                               forMainFrameOnly:NO
                     includeMatchPatternStrings:@[ matchPattern ]
                     excludeMatchPatternStrings:@[]
                                        baseURL:baseUrl
                                          level:kSLFUserStyleAuthorLevel
                                   contentWorld:nil];
    if (!sheet) return NO;
    [ucc _addUserStyleSheet:sheet];
    originMap[sheetKey] = sheet;
    return YES;
  } @catch (NSException *ex) {
    return NO;
  }
}

#pragma mark - Native Rust (SWC + LightningCSS) Background Compiler Bridge (`__safariRebornCompiler`)

API_AVAILABLE(ios(14.0))
@interface SLFCompilerBridgeHandler : NSObject <WKScriptMessageHandlerWithReply>
+ (instancetype)sharedHandler;
@end

@implementation SLFCompilerBridgeHandler

+ (instancetype)sharedHandler {
  static SLFCompilerBridgeHandler *sHandler = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sHandler = [[SLFCompilerBridgeHandler alloc] init];
  });
  return sHandler;
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id _Nullable, NSString *_Nullable))replyHandler {
  WKWebView *wv = message.webView;
  if (!wv || ![message.body isKindOfClass:[NSDictionary class]]) {
    replyHandler(@{@"ok" : @NO, @"error" : @"Invalid compiler message"}, nil);
    return;
  }

  NSDictionary *req = (NSDictionary *)message.body;
  NSString *cmd = [req[@"cmd"] isKindOfClass:[NSString class]] ? req[@"cmd"] : @"";

  if ([cmd isEqualToString:@"resetPageStyles"]) {
    SLFClearWebViewUserStyleSheets(wv, nil);
    replyHandler(@{@"ok" : @YES}, nil);
    return;
  }

  if ([cmd isEqualToString:@"compileAndRegisterEsm"]) {
    NSString *key = [req[@"key"] isKindOfClass:[NSString class]] ? req[@"key"] : @"";
    NSString *code = [req[@"code"] isKindOfClass:[NSString class]] ? req[@"code"] : @"";
    if (!key.length || !code.length) {
      replyHandler(@{@"ok" : @NO, @"error" : @"Empty ESM key or source"}, nil);
      return;
    }

    WKFrameInfo *frameInfo = message.frameInfo;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *utf8 = [code dataUsingEncoding:NSUTF8StringEncoding];
      uint64_t h = SLFFnv1a64(utf8.bytes, utf8.length);
      NSString *cacheKey = [NSString stringWithFormat:@"esm:%@:%llu:%lu", key, (unsigned long long)h, (unsigned long)utf8.length];

      NSString *wrappedFactory = [SLFCompilerCache() objectForKey:cacheKey];
      NSString *compileErr = nil;

      if (!wrappedFactory) {
        NSData *urlUtf8 = [key dataUsingEncoding:NSUTF8StringEncoding];
        SLFCompileResult res = slf_compile_js(
            (const char *)utf8.bytes,
            utf8.length,
            (const char *)urlUtf8.bytes,
            urlUtf8.length,
            true);
        if (res.ok && res.data) {
          NSString *compiledBody = [[NSString alloc] initWithBytes:res.data
                                                            length:res.len
                                                          encoding:NSUTF8StringEncoding];
          NSString *escapedKey = SLFJsonQuoteString(key);
          wrappedFactory = [NSString stringWithFormat:
                                         @"(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[%@]=async function(__slf_import,__slf_exports,__slf_meta){\n'use strict';\n%@\n//# sourceURL=%@\n};\ntrue;",
                                         escapedKey, compiledBody ?: @"", key];
          [SLFCompilerCache() setObject:wrappedFactory
                                 forKey:cacheKey
                                   cost:(NSUInteger)wrappedFactory.length];
        } else {
          compileErr = res.error ? [NSString stringWithUTF8String:res.error] : @"SWC ESM compile failed";
        }
        slf_free_result(res);
      }

      dispatch_async(dispatch_get_main_queue(), ^{
        if (!wrappedFactory) {
          replyHandler(@{@"ok" : @NO, @"error" : compileErr ?: @"SWC ESM compile failed"}, nil);
          return;
        }
        [wv evaluateJavaScript:wrappedFactory
                       inFrame:frameInfo
                inContentWorld:[WKContentWorld pageWorld]
             completionHandler:^(id _Nullable result, NSError *_Nullable error) {
               if (error) {
                 NSString *errMsg = error.userInfo[@"WKJavaScriptExceptionMessage"]
                                        ?: error.localizedDescription
                                        ?: @"PageEval ESM factory exception";
                 replyHandler(@{@"ok" : @NO, @"error" : errMsg}, nil);
               } else {
                 replyHandler(@{@"ok" : @YES}, nil);
               }
             }];
      });
    });
    return;
  }

  if ([cmd isEqualToString:@"compileAndEvalClassic"]) {
    NSString *key = [req[@"key"] isKindOfClass:[NSString class]] ? req[@"key"] : @"";
    NSString *code = [req[@"code"] isKindOfClass:[NSString class]] ? req[@"code"] : @"";
    if (!code.length) {
      replyHandler(@{@"ok" : @YES, @"changed" : @NO}, nil);
      return;
    }

    WKFrameInfo *frameInfo = message.frameInfo;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *utf8 = [code dataUsingEncoding:NSUTF8StringEncoding];
      uint64_t h = SLFFnv1a64(utf8.bytes, utf8.length);
      NSString *cacheKey = [NSString stringWithFormat:@"cls:%@:%llu:%lu", key, (unsigned long long)h, (unsigned long)utf8.length];

      NSDictionary *cached = [SLFCompilerCache() objectForKey:cacheKey];
      NSString *compileErr = nil;

      if (!cached) {
        NSData *urlUtf8 = [key dataUsingEncoding:NSUTF8StringEncoding];
        SLFCompileResult res = slf_compile_js(
            (const char *)utf8.bytes,
            utf8.length,
            (const char *)urlUtf8.bytes,
            urlUtf8.length,
            false);
        if (res.ok) {
          if (res.changed && res.data) {
            NSString *compiled = [[NSString alloc] initWithBytes:res.data
                                                          length:res.len
                                                        encoding:NSUTF8StringEncoding];
            NSString *withSourceUrl = [NSString stringWithFormat:@"%@\n//# sourceURL=%@", compiled ?: @"", key];
            cached = @{@"changed" : @YES, @"code" : withSourceUrl};
            [SLFCompilerCache() setObject:cached forKey:cacheKey cost:(NSUInteger)withSourceUrl.length];
          } else {
            cached = @{@"changed" : @NO};
            [SLFCompilerCache() setObject:cached forKey:cacheKey cost:64];
          }
        } else {
          compileErr = res.error ? [NSString stringWithUTF8String:res.error] : @"SWC classic compile failed";
        }
        slf_free_result(res);
      }

      dispatch_async(dispatch_get_main_queue(), ^{
        if (!cached) {
          replyHandler(@{@"ok" : @NO, @"error" : compileErr ?: @"SWC classic compile failed"}, nil);
          return;
        }
        if (![cached[@"changed"] boolValue]) {
          replyHandler(@{@"ok" : @YES, @"changed" : @NO}, nil);
          return;
        }
        [wv evaluateJavaScript:cached[@"code"]
                       inFrame:frameInfo
                inContentWorld:[WKContentWorld pageWorld]
             completionHandler:^(id _Nullable result, NSError *_Nullable error) {
               if (error) {
                 NSString *errMsg = error.userInfo[@"WKJavaScriptExceptionMessage"]
                                        ?: error.localizedDescription
                                        ?: @"Classic PageEval exception";
                 replyHandler(@{@"ok" : @NO, @"error" : errMsg}, nil);
               } else {
                 replyHandler(@{@"ok" : @YES, @"changed" : @YES}, nil);
               }
             }];
      });
    });
    return;
  }

  if ([cmd isEqualToString:@"compileCss"]) {
    NSString *urlStr = [req[@"url"] isKindOfClass:[NSString class]] ? req[@"url"] : @"";
    NSString *code = [req[@"code"] isKindOfClass:[NSString class]] ? req[@"code"] : @"";
    BOOL cspBlocked = [req[@"cspBlocked"] respondsToSelector:@selector(boolValue)] && [req[@"cspBlocked"] boolValue];
    NSString *origin = [req[@"origin"] isKindOfClass:[NSString class]] ? req[@"origin"] : @"";

    if (!code.length) {
      replyHandler(@{@"ok" : @YES, @"changed" : @NO}, nil);
      return;
    }

    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSData *utf8 = [code dataUsingEncoding:NSUTF8StringEncoding];
      uint64_t h = SLFFnv1a64(utf8.bytes, utf8.length);
      NSString *cacheKey = [NSString stringWithFormat:@"css:%@:%llu:%lu", urlStr, (unsigned long long)h, (unsigned long)utf8.length];

      NSDictionary *cached = [SLFCompilerCache() objectForKey:cacheKey];
      NSString *compileErr = nil;

      if (!cached) {
        NSData *urlUtf8 = [urlStr dataUsingEncoding:NSUTF8StringEncoding];
        SLFCompileResult res = slf_compile_css(
            (const char *)utf8.bytes,
            utf8.length,
            (const char *)urlUtf8.bytes,
            urlUtf8.length);
        if (res.ok && res.data) {
          NSString *compiledCss = [[NSString alloc] initWithBytes:res.data
                                                           length:res.len
                                                         encoding:NSUTF8StringEncoding]
                                      ?: code;
          cached = @{@"changed" : @(res.changed), @"css" : compiledCss};
          [SLFCompilerCache() setObject:cached forKey:cacheKey cost:(NSUInteger)compiledCss.length];
        } else {
          compileErr = res.error ? [NSString stringWithUTF8String:res.error] : @"LightningCSS compile failed";
        }
        slf_free_result(res);
      }

      dispatch_async(dispatch_get_main_queue(), ^{
        if (!cached) {
          replyHandler(@{@"ok" : @NO, @"error" : compileErr ?: @"LightningCSS compile failed"}, nil);
          return;
        }
        BOOL changed = [cached[@"changed"] boolValue];
        NSString *compiledCss = cached[@"css"];

        if (cspBlocked) {
          BOOL injected = SLFInjectPerTabAuthorStyleSheet(wv, compiledCss, urlStr, origin);
          replyHandler(@{
            @"ok" : @YES,
            @"changed" : @(changed),
            @"injectedViaUserStyleSheet" : @(injected)
          }, nil);
          return;
        }

        if (!changed) {
          replyHandler(@{@"ok" : @YES, @"changed" : @NO}, nil);
          return;
        }
        replyHandler(@{
          @"ok" : @YES,
          @"changed" : @YES,
          @"css" : compiledCss
        }, nil);
      });
    });
    return;
  }

  replyHandler(@{@"ok" : @NO, @"error" : @"Unknown compiler command"}, nil);
}

@end

#pragma mark - Legacy Direct pageWorld C++ Script Evaluator (`__safariRebornPageEval`)

API_AVAILABLE(ios(14.0))
@interface SLFPageEvalBridgeHandler : NSObject <WKScriptMessageHandlerWithReply>
+ (instancetype)sharedHandler;
@end

@implementation SLFPageEvalBridgeHandler

+ (instancetype)sharedHandler {
  static SLFPageEvalBridgeHandler *sHandler = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sHandler = [[SLFPageEvalBridgeHandler alloc] init];
  });
  return sHandler;
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id _Nullable, NSString *_Nullable))replyHandler {
  WKWebView *wv = message.webView;
  if (!wv || ![message.body isKindOfClass:[NSDictionary class]]) {
    replyHandler(nil, @"Invalid PageEval request");
    return;
  }

  NSDictionary *req = (NSDictionary *)message.body;
  NSString *kind = req[@"kind"];
  NSString *code = req[@"code"];
  NSString *key = req[@"key"];
  if (![code isKindOfClass:[NSString class]] || code.length == 0) {
    replyHandler(@YES, nil);
    return;
  }

  NSString *jsToEvaluate = code;
  if ([kind isEqualToString:@"esm"] && [key isKindOfClass:[NSString class]]) {
    NSString *escapedKeyLiteral = SLFJsonQuoteString(key);
    jsToEvaluate = [NSString stringWithFormat:
                                 @"(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[%@]=async function(__slf_import,__slf_exports,__slf_meta){\n'use strict';\n%@\n};\ntrue;",
                                 escapedKeyLiteral, code];
  }

  [wv evaluateJavaScript:jsToEvaluate
                 inFrame:message.frameInfo
          inContentWorld:[WKContentWorld pageWorld]
       completionHandler:^(id _Nullable result, NSError *_Nullable error) {
         if (error) {
           NSString *errMsg = error.userInfo[@"WKJavaScriptExceptionMessage"] ?: error.localizedDescription ?: @"PageEval exception";
           replyHandler(nil, errMsg);
         } else {
           replyHandler(@YES, nil);
         }
       }];
}

@end

#pragma mark - Lazy AVIF WASM & Cross-Origin Image Byte Provider (Isolated World Only)

API_AVAILABLE(ios(14.0))
@interface SLFAvifBridgeHandler : NSObject <WKScriptMessageHandlerWithReply>
+ (instancetype)sharedHandler;
@end

@implementation SLFAvifBridgeHandler

+ (instancetype)sharedHandler {
  static SLFAvifBridgeHandler *sHandler = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sHandler = [[SLFAvifBridgeHandler alloc] init];
  });
  return sHandler;
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id _Nullable, NSString *_Nullable))replyHandler {
  id body = message.body;
  if ([body isKindOfClass:[NSString class]] && [(NSString *)body isEqualToString:@"getCodec"]) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSDictionary *bundle = SLFLazyAvifWasmCodecBundle();
      dispatch_async(dispatch_get_main_queue(), ^{
        if (bundle) {
          replyHandler(bundle, nil);
        } else {
          replyHandler(nil, @"Failed to inflate embedded AVIF WASM codec");
        }
      });
    });
    return;
  }

  if ([body isKindOfClass:[NSDictionary class]]) {
    NSDictionary *req = (NSDictionary *)body;
    NSString *cmd = req[@"cmd"];
    if ([cmd isEqualToString:@"fetchBytes"]) {
      NSString *urlStr = req[@"url"];
      NSString *referer = req[@"referer"];
      NSURL *url = [urlStr isKindOfClass:[NSString class]] ? [NSURL URLWithString:urlStr] : nil;
      NSString *scheme = url.scheme.lowercaseString;
      if (!url || (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"])) {
        replyHandler(nil, @"Invalid AVIF image URL");
        return;
      }

      NSMutableURLRequest *urlReq = [NSMutableURLRequest requestWithURL:url
                                                            cachePolicy:NSURLRequestReturnCacheDataElseLoad
                                                        timeoutInterval:15.0];
      if ([referer isKindOfClass:[NSString class]] && referer.length > 0) {
        [urlReq setValue:referer forHTTPHeaderField:@"Referer"];
      }
      NSURLSessionDataTask *task = [[NSURLSession sharedSession]
          dataTaskWithRequest:urlReq
            completionHandler:^(NSData *_Nullable data, NSURLResponse *_Nullable response, NSError *_Nullable error) {
              NSHTTPURLResponse *httpRes = [response isKindOfClass:[NSHTTPURLResponse class]]
                                               ? (NSHTTPURLResponse *)response
                                               : nil;
              if (error || !data.length || (httpRes && (httpRes.statusCode < 200 || httpRes.statusCode >= 300))) {
                dispatch_async(dispatch_get_main_queue(), ^{
                  replyHandler(nil, error.localizedDescription ?: @"HTTP error fetching AVIF");
                });
                return;
              }
              NSString *b64 = [data base64EncodedStringWithOptions:0];
              dispatch_async(dispatch_get_main_queue(), ^{
                replyHandler(b64, nil);
              });
            }];
      [task resume];
      return;
    }
  }

  replyHandler(nil, @"Unsupported command");
}

@end

#pragma mark - Idempotent UserScript & Bridge Installer

static id (*orig_uccInit)(id, SEL) = NULL;
static void (*orig_addUserScript)(id, SEL, WKUserScript *) = NULL;
static void (*orig_removeAllUserScripts)(id, SEL) = NULL;
static WKWebView *(*orig_webViewInit)(id, SEL, CGRect, WKWebViewConfiguration *) = NULL;

static void SLFEnsureScriptsInstalledOnController(WKUserContentController *controller) {
  if (!controller) return;

  @try {
    WKUserScript *pageScript = SLFSharedPageUserScript();
    WKUserScript *isoScript = SLFSharedIsolatedUserScript();

    BOOL hasPage = NO;
    BOOL hasIso = NO;
    NSArray<WKUserScript *> *currentScripts = controller.userScripts;
    for (WKUserScript *s in currentScripts) {
      if (s == pageScript || [s.source hasPrefix:kSLFPageMarkerPrefix]) {
        hasPage = YES;
      } else if (s == isoScript || [s.source hasPrefix:kSLFIsoMarkerPrefix]) {
        hasIso = YES;
      }
      if (hasPage && (hasIso || !isoScript)) break;
    }

    if (!hasPage && pageScript) {
      if (orig_addUserScript) {
        orig_addUserScript(controller, @selector(addUserScript:), pageScript);
      } else {
        [controller addUserScript:pageScript];
      }
    }

    if (!hasIso && isoScript) {
      if (orig_addUserScript) {
        orig_addUserScript(controller, @selector(addUserScript:), isoScript);
      } else {
        [controller addUserScript:isoScript];
      }
    }

    if (@available(iOS 14.0, *)) {
      NSNumber *bridgesAdded = objc_getAssociatedObject(controller, kSLFBridgesInstalledKey);
      if (![bridgesAdded boolValue]) {
        objc_setAssociatedObject(controller, kSLFBridgesInstalledKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);

        [controller removeScriptMessageHandlerForName:kSLFCompilerHandlerName
                                         contentWorld:[WKContentWorld pageWorld]];
        [controller addScriptMessageHandlerWithReply:[SLFCompilerBridgeHandler sharedHandler]
                                        contentWorld:[WKContentWorld pageWorld]
                                                name:kSLFCompilerHandlerName];

        [controller removeScriptMessageHandlerForName:kSLFPageEvalHandlerName
                                         contentWorld:[WKContentWorld pageWorld]];
        [controller addScriptMessageHandlerWithReply:[SLFPageEvalBridgeHandler sharedHandler]
                                        contentWorld:[WKContentWorld pageWorld]
                                                name:kSLFPageEvalHandlerName];

        [controller removeScriptMessageHandlerForName:kSLFAvifHandlerName
                                         contentWorld:SLFIsolatedContentWorld()];
        [controller addScriptMessageHandlerWithReply:[SLFAvifBridgeHandler sharedHandler]
                                        contentWorld:SLFIsolatedContentWorld()
                                                name:kSLFAvifHandlerName];
      }
    }
  } @catch (NSException *exception) {
    // Never allow unexpected WebKit proxy exceptions to disrupt Chrome
  }
}

#pragma mark - Swizzled Methods

static id slf_uccInit(id self, SEL _cmd) {
  id instance = orig_uccInit ? orig_uccInit(self, _cmd) : self;
  if (instance) {
    SLFEnsureScriptsInstalledOnController((WKUserContentController *)instance);
  }
  return instance;
}

static void slf_removeAllUserScripts(id self, SEL _cmd) {
  if (orig_removeAllUserScripts) {
    orig_removeAllUserScripts(self, _cmd);
  }
  objc_setAssociatedObject(self, kSLFBridgesInstalledKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  SLFEnsureScriptsInstalledOnController((WKUserContentController *)self);
}

static WKWebView *slf_webViewInitWithFrameConfiguration(id self, SEL _cmd, CGRect frame, WKWebViewConfiguration *configuration) {
  WKWebViewConfiguration *cfg = configuration ?: [[WKWebViewConfiguration alloc] init];
  if (!cfg.userContentController) {
    cfg.userContentController = [[WKUserContentController alloc] init];
  }
  SLFEnsureScriptsInstalledOnController(cfg.userContentController);

  WKWebView *wv = orig_webViewInit(self, _cmd, frame, cfg);
  if (wv && wv.configuration.userContentController) {
    SLFEnsureScriptsInstalledOnController(wv.configuration.userContentController);
  }
  return wv;
}

#pragma mark - Safe Objective-C Runtime Swizzle Helper

static void SLFSwizzleInstanceMethod(Class cls, SEL sel, IMP newImp, IMP *outOrigImp) {
  if (!cls) return;
  Method m = class_getInstanceMethod(cls, sel);
  if (!m) return;
  const char *typeEncoding = method_getTypeEncoding(m);
  if (class_addMethod(cls, sel, newImp, typeEncoding)) {
    Method superMethod = class_getInstanceMethod(class_getSuperclass(cls), sel);
    if (outOrigImp && superMethod) {
      *outOrigImp = method_getImplementation(superMethod);
    }
  } else {
    IMP prev = method_setImplementation(m, newImp);
    if (outOrigImp) {
      *outOrigImp = prev;
    }
  }
}

static void SLFRetrofitExistingWebViewsInView(UIView *rootView) {
  if (!rootView) return;
  if ([rootView isKindOfClass:[WKWebView class]]) {
    WKWebView *wv = (WKWebView *)rootView;
    SLFEnsureScriptsInstalledOnController(wv.configuration.userContentController);
  }
  for (UIView *sub in rootView.subviews) {
    SLFRetrofitExistingWebViewsInView(sub);
  }
}

#pragma mark - Dylib Constructor

__attribute__((constructor))
static void SafariRebornDylibInit(void) {
  @autoreleasepool {
    NSString *bundleId = [[NSBundle mainBundle] bundleIdentifier] ?: @"unknown";
    os_log_info(OS_LOG_DEFAULT, "[SafariReborn.dylib v" SAFARI_REBORN_VERSION_CSTR "] Injected into %{public}@ (iOS %{public}@)",
                bundleId, [[UIDevice currentDevice] systemVersion]);

    Class uccClass = [WKUserContentController class];
    Method addMethod = class_getInstanceMethod(uccClass, @selector(addUserScript:));
    if (addMethod) {
      orig_addUserScript = (void (*)(id, SEL, WKUserScript *))method_getImplementation(addMethod);
    }

    SLFSwizzleInstanceMethod(
        uccClass,
        @selector(init),
        (IMP)slf_uccInit,
        (IMP *)&orig_uccInit);

    SLFSwizzleInstanceMethod(
        uccClass,
        @selector(removeAllUserScripts),
        (IMP)slf_removeAllUserScripts,
        (IMP *)&orig_removeAllUserScripts);

    Class wvClass = [WKWebView class];
    SLFSwizzleInstanceMethod(
        wvClass,
        @selector(initWithFrame:configuration:),
        (IMP)slf_webViewInitWithFrameConfiguration,
        (IMP *)&orig_webViewInit);

    dispatch_async(dispatch_get_main_queue(), ^{
      NSSet<UIScene *> *scenes = [[UIApplication sharedApplication] connectedScenes];
      for (UIScene *scene in scenes) {
        if ([scene isKindOfClass:[UIWindowScene class]]) {
          for (UIWindow *win in [(UIWindowScene *)scene windows]) {
            SLFRetrofitExistingWebViewsInView(win);
          }
        }
      }
    });
  }
}
