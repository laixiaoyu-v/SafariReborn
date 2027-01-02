/**
 * SafariReborn.dylib v2.5 — Universal TrollFools Tweak for Chrome iOS (com.google.chrome.ios & WKWebView browsers on iOS 15)
 *
 * Pure Objective-C Runtime Swizzling (Zero CydiaSubstrate / ElleKit dependency — 100% stock non-jailbroken TrollStore + TrollFools ready!)
 *
 * Architecture highlights (v2.5):
 * 1. Native `pageWorld` C++ Script Evaluator (`__safariRebornPageEval` via `-[WKWebView evaluateJavaScript:inFrame:inContentWorld:pageWorld]`):
 *    Executes transpiled ES Modules (`importmap`, `class static {}`, lookbehind regexes, `/v` regexes) and classic scripts
 *    DIRECTLY inside `WKContentWorld.pageWorld` via WebKit C++ `JSExecState::profiledEvaluate` — 100% bypassing `script-src` and
 *    `'unsafe-eval'` CSP without any split-window isolated-world side effects!
 * 2. Lightweight `SafariRebornIsolated` world (12 KB) dedicated solely to on-demand zlib-compressed `libavif` WebAssembly decoding
 *    and CORS-bypassing `NSURLSession` image byte fetching (`__safariRebornAvif`).
 */

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <os/log.h>
#include <zlib.h>

#include "generated/SafariRebornPayload.h"

static const void *kSLFBridgesInstalledKey = &kSLFBridgesInstalledKey;
static NSString *const kSLFAvifHandlerName = @"__safariRebornAvif";
static NSString *const kSLFPageEvalHandlerName = @"__safariRebornPageEval";
static NSString *const kSLFPageMarkerPrefix = @"/*__SLF_PAGE_V25__*/";
static NSString *const kSLFIsoMarkerPrefix = @"/*__SLF_ISO_V25__*/";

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

#pragma mark - Native pageWorld C++ Script Evaluator (Bypasses 'unsafe-eval' & script-src CSP in Main World!)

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
    NSData *keyData = [NSJSONSerialization dataWithJSONObject:@[ key ] options:0 error:nil];
    NSString *keyArrJson = keyData ? [[NSString alloc] initWithData:keyData encoding:NSUTF8StringEncoding] : @"[\"\"]";
    // Extract `"escapedKey"` from `["escapedKey"]`
    NSString *escapedKeyLiteral = (keyArrJson.length >= 2)
                                      ? [keyArrJson substringWithRange:NSMakeRange(1, keyArrJson.length - 2)]
                                      : @"\"\"";
    jsToEvaluate = [NSString stringWithFormat:
                                 @"(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[%@]=async function(__slf_import,__slf_exports,__slf_meta){\n%@\n};\ntrue;",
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
    os_log_info(OS_LOG_DEFAULT, "[SafariReborn.dylib v2.5] Injected into %{public}@ (iOS %{public}@)",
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
