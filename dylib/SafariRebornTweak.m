/**
 * SafariReborn.dylib — Dedicated TrollFools Tweak for Chrome iOS (com.google.chrome.ios & WKWebView browsers on iOS 15)
 *
 * Pure Objective-C Runtime Swizzling (Zero CydiaSubstrate / ElleKit dependency — 100% stock non-jailbroken TrollStore + TrollFools ready!)
 *
 * Injects SafariReborn automatically into EVERY webpage opened in Chrome (normal tabs, incognito tabs, popups, pre-rendered tabs).
 */

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <os/log.h>

#include "generated/SafariRebornPayload.h"

static const void *kSLFBridgeInstalledKey = &kSLFBridgeInstalledKey;
static NSString *const kSLFBridgeHandlerName = @"__safariRebornBridge";
static NSString *const kSLFSpoofHostsDefaultsKey = @"__SafariRebornSpoofUaHosts_v1__";
static NSString *const kSLFPageMarkerPrefix = @"/*__SLF_PAGE_V1__*/";
static NSString *const kSLFIsoMarkerPrefix = @"/*__SLF_ISO_V1__*/";

static NSString *SLFModernChromeUserAgent(void) {
  static NSString *sUa = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    BOOL isPad = ([[UIDevice currentDevice] userInterfaceIdiom] == UIUserInterfaceIdiomPad);
    sUa = isPad
        ? @"Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1"
        : @"Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
  });
  return sUa;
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
      WKContentWorld *isoWorld = [WKContentWorld worldWithName:@"SafariRebornIsolated"];
      sIsoScript = [[WKUserScript alloc] initWithSource:src
                                          injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                       forMainFrameOnly:YES
                                         inContentWorld:isoWorld];
    }
  });
  return sIsoScript;
}

#pragma mark - Native Bridge Handler (Per-Host HTTP User-Agent Spoofing)

@interface SLFScriptMessageHandler : NSObject <WKScriptMessageHandler>
+ (instancetype)sharedHandler;
@end

@implementation SLFScriptMessageHandler

+ (instancetype)sharedHandler {
  static SLFScriptMessageHandler *sHandler = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sHandler = [[SLFScriptMessageHandler alloc] init];
  });
  return sHandler;
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if (![message.body isKindOfClass:[NSDictionary class]]) return;
  NSDictionary *dict = (NSDictionary *)message.body;
  NSString *type = dict[@"type"];
  if (![type isEqualToString:@"SYNC_UA_PREF"]) return;

  NSString *host = dict[@"host"];
  BOOL spoof = [dict[@"spoofUa"] boolValue];
  if (![host isKindOfClass:[NSString class]] || host.length == 0) return;

  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  NSMutableDictionary *hostsMap =
      [[defaults dictionaryForKey:kSLFSpoofHostsDefaultsKey] mutableCopy] ?: [NSMutableDictionary dictionary];

  if (spoof) {
    hostsMap[host] = @YES;
  } else {
    [hostsMap removeObjectForKey:host];
  }
  [defaults setObject:hostsMap forKey:kSLFSpoofHostsDefaultsKey];

  WKWebView *wv = message.webView;
  NSString *modernUa = SLFModernChromeUserAgent();
  if (wv) {
    if (spoof) {
      if (![wv.customUserAgent isEqualToString:modernUa]) {
        wv.customUserAgent = modernUa;
      }
    } else if ([wv.customUserAgent isEqualToString:modernUa]) {
      wv.customUserAgent = nil;
    }
  }
}

@end

#pragma mark - Idempotent UserScript Installer

static id (*orig_uccInit)(id, SEL) = NULL;
static void (*orig_addUserScript)(id, SEL, WKUserScript *) = NULL;
static void (*orig_removeAllUserScripts)(id, SEL) = NULL;
static WKWebView *(*orig_webViewInit)(id, SEL, CGRect, WKWebViewConfiguration *) = NULL;
static WKNavigation *(*orig_loadRequest)(id, SEL, NSURLRequest *) = NULL;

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

    NSNumber *bridgeAdded = objc_getAssociatedObject(controller, kSLFBridgeInstalledKey);
    if (![bridgeAdded boolValue]) {
      objc_setAssociatedObject(controller, kSLFBridgeInstalledKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      if (@available(iOS 14.0, *)) {
        [controller removeScriptMessageHandlerForName:kSLFBridgeHandlerName
                                         contentWorld:[WKContentWorld pageWorld]];
        [controller addScriptMessageHandler:[SLFScriptMessageHandler sharedHandler]
                               contentWorld:[WKContentWorld pageWorld]
                                       name:kSLFBridgeHandlerName];
      } else {
        [controller removeScriptMessageHandlerForName:kSLFBridgeHandlerName];
        [controller addScriptMessageHandler:[SLFScriptMessageHandler sharedHandler]
                                       name:kSLFBridgeHandlerName];
      }
    }
  } @catch (NSException *exception) {
    // Never allow unexpected WebKit proxy exceptions to disrupt Chrome
  }
}

static void SLFApplySavedCustomUserAgentForURL(WKWebView *webView, NSURL *url) {
  if (!webView || !url.host.length) return;
  NSDictionary *hostsMap = [[NSUserDefaults standardUserDefaults] dictionaryForKey:kSLFSpoofHostsDefaultsKey];
  BOOL shouldSpoof = [hostsMap[url.host] boolValue];
  NSString *modernUa = SLFModernChromeUserAgent();
  if (shouldSpoof) {
    if (![webView.customUserAgent isEqualToString:modernUa]) {
      webView.customUserAgent = modernUa;
    }
  } else if ([webView.customUserAgent isEqualToString:modernUa]) {
    webView.customUserAgent = nil;
  }
}

#pragma mark - Swizzled Methods

static id slf_uccInit(id self, SEL _cmd) {
  id instance = orig_uccInit ? orig_uccInit(self, _cmd) : self;
  if (instance) {
    // Attach at index 0 immediately upon creation so our AtDocumentStart scripts run BEFORE Chrome's own scripts!
    SLFEnsureScriptsInstalledOnController((WKUserContentController *)instance);
  }
  return instance;
}

static void slf_removeAllUserScripts(id self, SEL _cmd) {
  if (orig_removeAllUserScripts) {
    orig_removeAllUserScripts(self, _cmd);
  }
  objc_setAssociatedObject(self, kSLFBridgeInstalledKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  // Chrome's JavaScriptFeatureManager calls removeAllUserScripts before re-adding its features;
  // immediately re-seed ours at index 0!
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

static WKNavigation *slf_webViewLoadRequest(id self, SEL _cmd, NSURLRequest *request) {
  WKWebView *wv = (WKWebView *)self;
  if (wv.configuration.userContentController) {
    SLFEnsureScriptsInstalledOnController(wv.configuration.userContentController);
  }
  SLFApplySavedCustomUserAgentForURL(wv, request.URL);
  return orig_loadRequest(self, _cmd, request);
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
    os_log_info(OS_LOG_DEFAULT, "[SafariReborn.dylib] Injected into %{public}@ (iOS %{public}@)",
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

    SLFSwizzleInstanceMethod(
        wvClass,
        @selector(loadRequest:),
        (IMP)slf_webViewLoadRequest,
        (IMP *)&orig_loadRequest);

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
