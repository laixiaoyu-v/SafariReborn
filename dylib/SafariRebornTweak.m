/**
 * SafariReborn.dylib v2.0 — Universal TrollFools Tweak for Chrome iOS (com.google.chrome.ios & WKWebView browsers on iOS 15)
 *
 * Pure Objective-C Runtime Swizzling (Zero CydiaSubstrate / ElleKit dependency — 100% stock non-jailbroken TrollStore + TrollFools ready!)
 *
 * Embeds full `core-js-bundle` (ES2015-ES2025+), Constructable Stylesheets, ReadableStream async iteration,
 * universal CSS downgrade compiler (`@media` ranges, `@container`, `color-mix`, `oklch`, CSS Nesting),
 * and automatic JS syntax / ES module transpiler across all opened tabs (Normal, Incognito, Popups, Subframes).
 */

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#import <os/log.h>

#include "generated/SafariRebornPayload.h"

static NSString *const kSLFPageMarkerPrefix = @"/*__SLF_PAGE_V2__*/";
static NSString *const kSLFIsoMarkerPrefix = @"/*__SLF_ISO_V2__*/";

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

#pragma mark - Idempotent UserScript Installer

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
  } @catch (NSException *exception) {
    // Never allow unexpected WebKit proxy exceptions to disrupt Chrome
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
    os_log_info(OS_LOG_DEFAULT, "[SafariReborn.dylib v2.0] Injected into %{public}@ (iOS %{public}@)",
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
