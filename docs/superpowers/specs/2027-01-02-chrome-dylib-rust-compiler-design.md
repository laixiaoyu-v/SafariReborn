# `SafariReborn.dylib` v3.0 Design — Native Rust (`SWC` + `LightningCSS`) Compiler & WebKit `_WKUserStyleSheet` Engine for Chrome on iOS 15

## 1. Intent & Why

The user wants to browse modern web applications (including heavy post-2024 SPAs such as `https://api.hoody.com/auth/home`, GitHub, and modern Vite/Rolldown/Next.js sites) directly inside **App Store Chrome for iOS (`com.google.chrome.ios`)** on a non-jailbroken **iOS 15.7** iPhone equipped with **TrollStore** and **TrollFools**.

Switching to a separate standalone third-party browser (such as Gecko-based Reynard) forces the user out of the Chrome ecosystem (losing Google Account sync, saved passwords autofill via Chrome's internal `__gCrWeb` scripts, synced bookmarks/tabs, and default-browser continuity). Therefore, we must keep Chrome's native `WKWebView` host intact and upgrade `SafariReborn.dylib` from an in-page JavaScript regex patcher (`v2.5.1`) to a **native background AST compiler + WebKit UIProcess privileged injector (`v3.0`)**.

### Root Causes Identified in `v2.5.1` Recon
1. **Main-Thread Starvation & Native Prototype Pollution**:
   - `v2.5.1` injected all 334 KB of `core-js-bundle/minified.js` into every frame at `AtDocumentStart`, wrapping fast native JavaScriptCore built-ins (`Promise`, `Symbol`, `RegExp`, `JSON`, `URL`, `TypedArray`).
   - On `api.hoody.com/auth/home`, the SPA boots 32 ES module chunks totaling **6.42 MB of JS** (including a 3.21 MB `boot-DWSSdhlz.js` with `class static {}` blocks, 25 lookbehind regexes, and `/v` regexes) plus **1.92 MB of CSS**. Scanning and running 14 fixed-point regex passes over 6.42 MB on the single WebView JS thread froze the tab for seconds.
2. **Regex-Based ESM / Syntax Rewriting Pitfalls & ESM Namespace Interop Bug**:
   - `esm-rescue.js` (`rewriteEsmSyntax`) ran regular expressions across raw source text without an AST, risking matches inside string/template literals and missing complex AST forms (e.g. local hoisted `export default function Name() {}` bindings).
   - `loadModuleSafe` defined `__esModule: true` on every synthetic ES module namespace object, violating the ES Module specification and breaking Rolldown/Vite's `__toESM` (`rolldown-runtime`) interop helper when importing modules without a `default` export.
   - `boot-DWSSdhlz.js` also uses `import.meta.resolve(...)` inside its chunk preloader, which `__slf_meta` previously omitted.
3. **Strict `CSP: style-src 'self'` Blocking All Compiled CSS**:
   - `api.hoody.com/auth/home` enforces `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'`.
   - Because DOM `<style>` tags are rejected by WebKit under `style-src 'self'`, `v2.5.1` aborted external stylesheet compilation completely—leaving **662 `@container` blocks** and **308 `color-mix()` rules** in `boot-D08Uvt4w.css` (689 KB) and `pages-D4k5RSmr.css` (1.23 MB) broken on iOS 15.7.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Remove `core-js-bundle` Completely**: Drop the 334 KB invasive `core-js-bundle` from the injected `WKUserScript`. Keep only surgical, non-invasive `if (target[name] === undefined)` polyfills in `src/shared/polyfills-core.js` and `src/shared/web-apis-universal.js`, expanded with post-Safari-15 built-ins (`Set.prototype.union` / `intersection` / `difference` / `symmetricDifference` / `isSubsetOf` / `isSupersetOf` / `isDisjointFrom`, `Iterator.from` & Iterator Helpers `.map` / `.filter` / `.take` / `.drop` / `.flatMap` / `.reduce` / `.toArray` / `.forEach` / `.some` / `.every` / `.find`, `Array.fromAsync`, `RegExp.escape`, and `Intl.Segmenter` fallback for iOS 15.0–15.3).
2. **Embed Native ARM64 Rust Compiler (`SWC` + `LightningCSS`) Inside `SafariReborn.dylib`**:
   - Compile a new Rust static library crate (`rust-compiler/`, producing `libsafarireborn_compiler.a` for `aarch64-apple-ios`) directly into `SafariReborn.dylib`.
   - Use **`swc_ecma_parser` + `swc_ecma_transforms_compat` + custom AST `VisitMut` passes + `swc_ecma_codegen`** to parse and lower modern JS/ESM accurately at the AST level (never touching string/template literals or comments).
   - Use **`lightningcss`** (targeting Safari `15.0`, with `error_recovery: true`) plus lightweight Rust pre/post-passes for `@container` unwrapping, `dvh`/`svh`/`lvh` units, and relative `url(...)` rebasing.
3. **Off-Main-Thread Compilation & Native LRU Caching**:
   - Run all Rust `SWC` and `LightningCSS` compilations on Objective-C GCD concurrent background queues (`QOS_CLASS_USER_INITIATED`).
   - Cache compiled JS and CSS outputs in a thread-safe native in-memory cache (`NSCache` keyed by SHA-256 / FNV-1a 64-bit hash + URL + mode, bounded to 64 MB total cost) so repeated chunk loads or SPA refreshes compile in 0 ms.
4. **Bypass `CSP: style-src 'self'` via WebKit `_WKUserStyleSheet` SPI**:
   - When a page's CSP blocks inline DOM `<style>` tags, inject compiled stylesheets from Objective-C UIProcess using WebKit's private **`_WKUserStyleSheet`** and **`-[WKUserContentController _addUserStyleSheet:]`** SPI, scoped to the current page's origin pattern (`https://host/*`) and automatically cleaned up via `_removeUserStyleSheet:` when the web view navigates to a different origin.
5. **Preserve 100% of Existing Working Sites & Features**:
   - Keep GitHub (`importmap`, `class static {}`, 2FA Passkey fallback, late lifecycle event replay), `blog.mska.ink` (Tier 1 CDN `.webp` + Tier 2 lazy zlib `avif_dec.wasm`), keyboard scroll fix, and the Shadow DOM `⚙` control panel intact.

### Non-Goals
- Replacing Chrome's `WKWebView` with Gecko or Blink.
- Requiring any external proxy App, VPN profile, or self-signed HTTPS root certificate.
- Re-introducing User-Agent spoofing (explicitly excluded on `chrome-dylib`).

### Anti-Goals (Failure Conditions Even If Technically Functional)
- Freezing touch interactions or blocking the WebView main thread on multi-megabyte SPAs.
- Breaking Chrome's own `__gCrWeb` scripts (password autofill, sync, translation).
- Adding any runtime dependency on `CydiaSubstrate.framework` or `libellekit.dylib` (the `.dylib` must link only Apple system frameworks/libraries so stock TrollFools injection works on non-jailbroken iOS 15).

---

## 3. Constraints

- **Target Runtime**: Non-jailbroken iOS 15.0–15.8 (primary device: iOS 15.7, arm64), injected into `com.google.chrome.ios` via TrollFools.
- **Build & CI Environment**: Local workspace is Windows (`Node.js v26.13.1`); iOS `arm64` Rust cross-compilation (`aarch64-apple-ios`), Clang Objective-C compilation, `otool -L` verification, and `ldid -S` signing run on GitHub Actions (`macos-latest`).
- **Binary Size Budget**: Final `SafariReborn.dylib` with `-O2` / Rust `opt-level = "z"` (or `"s"`), `lto = true`, ` panic = "abort"`, `strip = true`, and `-Wl,-dead_strip` should stay compact (~4–10 MB).

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **A. Single `.dylib` with Embedded Rust `SWC + LightningCSS` + `_WKUserStyleSheet` + `core-js` Removal** | Statically link native `arm64` Rust AST compilers into `SafariReborn.dylib`; compile JS/CSS on native GCD background threads; bypass `script-src` via `pageWorld` C++ `evaluateJavaScript:` and `style-src` via `_WKUserStyleSheet`. | **Pros**: Zero extra apps, zero root CA certs, zero VPN conflict, preserves 100% Chrome autofill/sync, true AST accuracy & native multi-core speed.<br>**Cons**: Larger `.dylib` (~5–8 MB); initial top-level `<script type="module">` still transitions through our ESM loader hook. | **Selected** (User chose Approach A). |
| **B. Local / Remote HTTPS MITM Pre-Compiling Proxy** | Intercept HTTP(S) traffic before `WKWebView`, strip `CSP` headers, and transpile `.js`/`.css` on the wire. | **Pros**: Pre-parser network-level rewriting.<br>**Cons**: Requires installing & trusting a custom root CA certificate; conflicts with iOS single-VPN slot (Shadowrocket/Clash); background daemon killed by iOS jetsam. | Rejected for now. |
| **C. Pure JS Transpiler Inside `WKUserScript` (e.g., Babel-standalone in JS)** | Bundle a JS-based parser inside the webpage script. | **Pros**: No Rust build step.<br>**Cons**: Injecting a 2+ MB JS compiler into every frame and parsing 6.4 MB bundles on the single JS thread would worsen memory and main-thread hangs, and still cannot bypass `CSP: style-src 'self'`. | Rejected. |

---

## 5. Detailed Design

### 5.1 Repository Layout Changes

- `rust-compiler/` (new Cargo package):
  - `Cargo.toml`: `name = "safarireborn_compiler"`, `crate-type = ["staticlib", "rlib"]`.
  - `src/lib.rs`: C FFI entrypoints (`slf_compile_js`, `slf_compile_css`, `slf_free_result`) + `#[cfg(test)]` comprehensive Rust unit tests.
  - `src/js_compiler.rs`: SWC parser, ES2022 compat transforms (`static_blocks`, `private_in_object`), AST `Safari15RegexPass`, and AST `EsmToAsyncFactoryPass`.
  - `src/css_compiler.rs`: `@container` safe unwrapper, `LightningCSS` Safari 15.0 lowering (`error_recovery: true`), `light-dark()` `:root` color-scheme variable header injection, `dvh`/`svh`/`lvh` unit rewrite, and relative `url(...)` rebasing.
- `dylib/SafariRebornCompilerFFI.h` (new C header): declares the Rust FFI struct and functions consumed by `dylib/SafariRebornTweak.m`.
- `dylib/SafariRebornTweak.m`:
  - Adds `__safariRebornCompiler` (`SLFCompilerBridgeHandler` conforming to `WKScriptMessageHandlerWithReply` in `WKContentWorld.pageWorld`).
  - Adds thread-safe `NSCache` for compiled JS/CSS artifacts.
  - Adds dynamic runtime lookup for `_WKUserStyleSheet` and `-[WKUserContentController _addUserStyleSheet:]` / `_removeUserStyleSheet:`, plus a lightweight `WKNavigationDelegate` / URL-observer cleanup hook so origin-scoped user stylesheets from previous origins are removed on cross-origin navigation without interfering with Chrome's own `navigationDelegate`.
- `scripts/build-dylib-payload.mjs`:
  - Removes `core-js-bundle` completely.
  - Bundles `css-universal.js` (kept only as an ultra-light synchronous fallback when native bridge is absent in Node unit tests), `avif-universal.js`, `web-apis-universal.js`, `polyfills-core.js`, `esm-rescue.js` (refactored to delegate compilation to `__safariRebornCompiler` first, falling back to local JS only in Node test environments), and `panel-ui.js` (`v3.0`).
- `.github/workflows/build-chrome-dylib.yml`:
  - Installs Rust stable toolchain + `aarch64-apple-ios` target with `Swatinem/rust-cache@v2`.
  - Runs `cargo test --manifest-path rust-compiler/Cargo.toml` and `npm test`.
  - Builds `cargo build --manifest-path rust-compiler/Cargo.toml --release --target aarch64-apple-ios` and links `libsafarireborn_compiler.a` into `dist/SafariReborn.dylib` (`-lc++ -lresolv -lz -Wl,-dead_strip`).

---

### 5.2 Rust FFI Contract (`dylib/SafariRebornCompilerFFI.h`)

```c
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
  char *data;       // UTF-8 output (null-terminated) when ok == true; NULL on error
  size_t len;       // Byte length excluding null terminator
  char *error;      // UTF-8 error message when ok == false; NULL on success
  bool ok;
  bool changed;     // For CSS/classic JS: false if input required zero Safari-15 modifications
} SLFCompileResult;

SLFCompileResult slf_compile_js(
    const char *src_utf8,
    size_t src_len,
    const char *url_utf8,
    size_t url_len,
    bool is_module);

SLFCompileResult slf_compile_css(
    const char *css_utf8,
    size_t css_len,
    const char *base_url_utf8,
    size_t base_url_len);

void slf_free_result(SLFCompileResult res);
```

All panics inside Rust FFI functions MUST be caught via `std::panic::catch_unwind` and converted into `SLFCompileResult { ok: false, error: ... }` so a malformed webpage script or stylesheet can never unwind across the C ABI boundary and crash Chrome.

---

### 5.3 Rust JS / ESM AST Pipeline (`rust-compiler/src/js_compiler.rs`)

1. **Parsing (`swc_ecma_parser`)**:
   - Parse with `Syntax::Es(EsSyntax { import_attributes: true, allow_return_outside_function: !is_module, ..Default::default() })` and `EsVersion::EsNext`.
   - When `is_module == true`, parse via `Parser::parse_module()`; when `is_module == false`, parse via `Parser::parse_script()` (with fallback to `parse_module()` if a script mistakenly uses module syntax).
2. **Official SWC ES2022 Compat Lowering**:
   - Apply `swc_ecma_transforms_compat::es2022::static_blocks()` (and `private_in_object` for iOS 15.0–15.3 safety) inside `swc_common::GLOBALS`.
   - Note: iOS 15.7 already natively supports `async/await`, classes, private fields/methods `#x`, optional chaining `?.`, nullish coalescing `??`, logical assignment `??=`, `BigInt`, and top-level `await`, so we intentionally **do not** lower down to ES5/ES2015—keeping generated code nearly identical in speed and size to the original bundle.
3. **AST-Only `Safari15RegexPass` (`VisitMut`)**:
   - Visits **only** `Lit::Regex(Regex { exp, flags, .. })` and `Expr::New` / `Expr::Call` where callee is bare identifier `RegExp` and the first argument is a `Lit::Str`. String literals elsewhere in the program are untouched.
   - Replaces `/v` flag (ES2024 `unicodeSets`) with `/u` (and flattens basic `[a--b]` / `[\q{...}]` escapes if encountered, or falls back cleanly).
   - Rewrites inline modifiers `(?i:...)` -> `(?:...)`.
   - Strips lookbehind assertions `(?<=...)` / `(?<!...)` while preserving capturing group indices with empty `()` placeholders, and **prevents empty-match infinite loops**: if stripping a lookbehind leaves either an empty branch (`a|(?<=b)` -> `a|(?!x)x`) OR a pure zero-width expression (e.g., `/(?<=a)/g` or `/(?<=a)(?=b)/g` where a `while (re.exec(s))` or `s.replace(re, ...)` loop could otherwise match without advancing or over-match), empty lookbehind-only patterns become `(?!x)x`.
4. **AST-Only `EsmToAsyncFactoryPass` (`VisitMut` when `is_module == true`)**:
   - Operates directly on `Module.body` (`Vec<ModuleItem>`) plus expression-level `import(...)` and `import.meta`:
     - **`import` declarations (`ModuleDecl::Import`)**:
       - Side-effect `import "spec"`: `await __slf_import("spec");`
       - Default / named / namespace imports (`import def, { a as b }, * as ns from "spec"`): hoisted/ordered `const __m0 = await __slf_import("spec"); var def = __m0.default, b = __m0.a, ns = __m0;` (using `var` at function top-level so hoisted functions declared earlier/later in the module can reference imported bindings just like native ESM!).
       - Import attributes (`with { type: "json" }` / `assert { type: "json" }`): stripped cleanly at AST level (`__slf_import` handles JSON modules automatically).
     - **`export` declarations**:
       - `export const/let/var a = 1, { b, c: d } = obj;` (`ModuleDecl::ExportDecl(Decl::Var)`): strips `export`, extracts **every** bound identifier (`Pat::Ident`, `Pat::Object`, `Pat::Array`, `Pat::Assign`) via an AST pattern walker, keeps the variable declaration intact, and registers live enumerable getters on `__slf_exports` for each exported name.
       - `export function foo() {}` / `export class Bar {}` (`ModuleDecl::ExportDecl(Decl::Fn | Decl::Class)`): keeps `function foo() {}` / `class Bar {}` as local declarations and registers live getters on `__slf_exports`.
       - `export default function foo() {}` / `export default class Bar {}` (`ModuleDecl::ExportDefaultDecl`): emits `function foo() {}` / `class Bar {}` locally (so intra-module references to `foo`/`Bar` work!) and registers getter `default: () => foo` (or `Bar`). Anonymous default functions/classes assign `__slf_exports.default = ...`.
       - `export default expr;` (`ModuleDecl::ExportDefaultExpr`): emits `const __slf_def = (expr);` and live getter `default: () => __slf_def` (or `__slf_exports.default = expr;`).
       - `export { a as b, c };` (`ModuleDecl::ExportNamed` with `src: None`): registers live getters `b: () => a`, `c: () => c` (handling `"string-export-name"` literals too!).
       - `export { a as b, default as d } from "spec";` (`ModuleDecl::ExportNamed` with `src: Some`): `const __re0 = await __slf_import("spec");` plus live getters forwarding `__re0[imported]` onto `__slf_exports[exported]`.
       - `export * from "spec";` (`ModuleDecl::ExportAll`) & `export * as ns from "spec";`: awaits `__slf_import("spec")` and copies/forwards all non-`default` enumerable keys (or binds `ns` getter).
     - **Expression-level ESM nodes**:
       - `Expr::Call` with `Callee::Import(_)` -> `__slf_import(arg)` (dropping optional second import-attributes argument if needed or passing it as second arg).
       - `Expr::MetaProp(MetaPropExpr { kind: MetaPropKind::ImportMeta, .. })` -> `__slf_meta`.
     - **Live Export Header**:
       - Prepends `Object.defineProperties(__slf_exports, { ... })` at the top of the emitted module body so circular dependencies see live bindings immediately.

---

### 5.4 ESM Loader & Runtime Fixes (`src/shared/esm-rescue.js` + `dylib/SafariRebornTweak.m`)

1. **Spec-Compliant Module Namespace Object**:
   - In `loadModuleSafe`:
     ```js
     var exportsObj = Object.create(null);
     Object.defineProperty(exportsObj, Symbol.toStringTag, { value: 'Module' });
     // DO NOT set `__esModule: true`! Native ES Module namespace objects never have `__esModule`,
     // and setting it breaks Rolldown/Vite's `__toESM` helper when a module has no `default` export.
     ```
2. **Complete `import.meta` Object (`__slf_meta`)**:
   - Pass `{ url: url, resolve: function (spec) { return resolveSpecifier(String(spec), url); } }` as `__slf_meta` so Vite/Rolldown chunk resolvers using `import.meta.resolve(spec)` work identically to modern browsers.
3. **Single-Hop Native Compile + `pageWorld` Evaluation (`__safariRebornCompiler`)**:
   - When `esm-rescue.js` loads a module `{ url, rawSource }`, it invokes:
     `webkit.messageHandlers.__safariRebornCompiler.postMessage({ cmd: 'compileAndRegisterEsm', key: url, code: rawSource })`
   - In `SafariRebornTweak.m`:
     1. Compute fast 64-bit hash of `code` + `key`; check `SLFCompiledJsCache()` (`NSCache`).
     2. On cache miss, dispatch to concurrent GCD queue (`QOS_CLASS_USER_INITIATED`) and call `slf_compile_js(...)` (`is_module = true`).
     3. Wrap compiled body into `(window.__SLF_ESM_FN__=window.__SLF_ESM_FN__||{})[<escapedKey>]=async function(__slf_import,__slf_exports,__slf_meta){\n<compiledBody>\n//# sourceURL=<url>\n};\ntrue;` and store in `NSCache`.
     4. On main thread, call `[webView evaluateJavaScript:wrappedCode inFrame:message.frameInfo inContentWorld:[WKContentWorld pageWorld] completionHandler:...]`.
     5. Reply `{ ok: true }` to JS, which immediately retrieves and invokes `window.__SLF_ESM_FN__[url](childImport, exportsObj, metaObj)`!
   - Result: **Zero** main-thread JS parsing/regex scanning, **zero** duplicate 3.2 MB string serialization back over IPC to JS, and **100%** bypass of `script-src 'self'` and `'unsafe-eval'` CSP.

---

### 5.5 Rust CSS Pipeline & `_WKUserStyleSheet` CSP Bypass (`rust-compiler/src/css_compiler.rs` + `SafariRebornTweak.m`)

1. **Rust CSS Lowering (`slf_compile_css`)**:
   - Fast pre-check: if the stylesheet contains none of `@media`, `@container`, `@layer`, `@scope`, `light-dark(`, `color-mix(`, `oklch(`, `oklab(`, `lch(`, `lab(`, `hwb(`, `dvh`, `svh`, `lvh`, `:popover-open`, `overflow: clip`, `overflow:clip`, or `&`, return `changed = false` immediately in < 0.2 ms.
   - Pre-pass:
     - **[Builder Call — Size-Aware `@container` Lowering]**: Convert size-based `@container [name] (<size-condition>)` rules (such as GitHub Primer's `@container (min-width: 768px)` and Hoody Hub's `@container window (360px<=width<540px)` / `@container content (width>=1100px)`) into `@media (<size-condition>)`—so `LightningCSS` subsequently lowers their range syntax (`360px <= width < 540px`) into iOS 15 `min-width` / `max-width` breakpoints that match a 390px iPhone viewport without applying desktop `>=800px` / `>=1100px` rules on mobile—and convert container query units `cqw`/`cqi` -> `vw`, `cqh`/`cqb` -> `vh`. Non-size `@container` queries (e.g. `style(...)`) are left untouched or safely unwrapped only when non-dimensional.
     - Rewrite `:popover-open` -> `.\:popover-open` so our Popover polyfill matches.
   - **LightningCSS Pass**:
     - Parse with `StyleSheet::parse(css, ParserOptions { filename: base_url, error_recovery: true, ..Default::default() })`.
     - Serialize with `PrinterOptions { targets: Targets { browsers: Some(Browsers { safari: Some(15 << 16), ..Default::default() }), ..Default::default() }, minify: false, ..Default::default() }`.
     - Automatically lowers `@media (width >= 768px)` ranges, `(-webkit-device-pixel-ratio <= 1.5)`, `color-mix()`, `oklch()`/`oklab()`, `light-dark()`, CSS Nesting `&`, `@layer`, and modern selectors!
   - Post-pass:
     - If output contains `--lightningcss-light`, prepend `:root{color-scheme:light dark;--lightningcss-light:initial;--lightningcss-dark: ;}@media(prefers-color-scheme:dark){:root{--lightningcss-light: ;--lightningcss-dark:initial;}}` if not already emitted on `:root`.
     - Rewrite `<num>dvh` / `svh` / `lvh` -> `calc(var(--slf-dvh, 1vh) * <num>)` and `overflow: clip` -> `overflow: hidden`.
     - Rebase relative `url(...)` paths against `base_url` (using the `url` crate or RFC 3986 path resolution) so injected `<style>` or `_WKUserStyleSheet` rules load relative fonts/icons/images from the right URL.

2. **Two-Mode CSS Delivery (Normal DOM `<style>` vs Per-Tab CSP-Bypassing `_WKUserStyleSheet`)**:
   - JS `polyfills-core.js` fetches `<link rel="stylesheet" href="...">` (using `cache: 'force-cache'`) or reads inline `<style>` text, and sends `{ cmd: 'compileCss', url: href, code: rawCss, cspBlocked: !inlineStyleAllowed, origin: location.origin }` to `__safariRebornCompiler`.
   - **When `cspBlocked == false`** (e.g. `github.com`, `hoody.com`, `blog.mska.ink`):
     - Objective-C compiles on background GCD thread and returns `{ changed: true, css: compiledCss }`.
     - JS inserts `<style data-slf-href="...">` right after `<link>` and sets `link.disabled = true` (keeping the `<link>` element in the DOM after its `load` event settles so Vite's `__vitePreload` `querySelector('link[href=...]')` deduplication check never loops).
   - **When `cspBlocked == true`** (e.g. `api.hoody.com` with `CSP: style-src 'self'`):
     - **[Builder Call — Ordered Author-Level Replacement + `<link>` Disable]**: To preserve exact CSS cascade order and prevent uncompiled Author rules in active `<link>` sheets from overriding `_WKUserStyleSheet` rules, JS processes all external `<link rel="stylesheet">` elements on a `cspBlocked` page sequentially in DOM order through `__safariRebornCompiler` (`forceInjectAllExternal: true`), and disables each original `<link>` (`link.disabled = true`, keeping the node in the DOM after ensuring its `load` event has fired for Vite chunk preloaders) once Objective-C confirms `_WKUserStyleSheet` registration.
     - **[Builder Call — Verified iOS 15 Per-Tab `forWKWebView:` + `_WKUserStyleAuthorLevel` SPI]**: Because Chrome for iOS shares a single `WKUserContentController` across tabs, Objective-C uses WebKit's exact iOS 14.0+ `_WKUserStyleSheet.h` initializer:
       ```objc
       - (instancetype)initWithSource:(NSString *)source
                         forWKWebView:(nullable WKWebView *)webView
                     forMainFrameOnly:(BOOL)forMainFrameOnly
           includeMatchPatternStrings:(nullable NSArray<NSString *> *)includeMatchPatternStrings
           excludeMatchPatternStrings:(nullable NSArray<NSString *> *)excludeMatchPatternStrings
                              baseURL:(nullable NSURL *)baseURL
                                level:(_WKUserStyleLevel)level
                         contentWorld:(nullable WKContentWorld *)contentWorld;
       ```
       passing:
       - `forWKWebView: message.webView` (binds strictly to that single tab's `WebPageProxy`, preventing any cross-tab CSS bleed or cross-tab eviction);
       - `forMainFrameOnly: NO`;
       - `includeMatchPatternStrings: @[ [NSString stringWithFormat:@"%@/*", origin] ]` (e.g. `@[@"https://api.hoody.com/*"]`);
       - `baseURL: [NSURL URLWithString:stylesheetUrl]`;
       - `level: 1` (`_WKUserStyleAuthorLevel`);
       - `contentWorld: nil` (`API::ContentWorld::pageContentWorldSingleton()`).
       If that selector is unavailable on an unexpected OS build, Objective-C safely aborts `cspBlocked` CSS replacement (leaving the original `<link>` enabled) rather than falling back to an unscoped global user stylesheet.
     - Active `_WKUserStyleSheet` instances are tracked per-`WKWebView` (via `objc_setAssociatedObject(webView, ...)`) keyed by `(origin, stylesheetUrl)`. When *that specific `WKWebView`* navigates to a new top-frame origin (or on full-page reload via a `resetPageStyles` message at `AtDocumentStart` in top frame), only *that `WKWebView`*'s stale `_WKUserStyleSheet`s are removed from `userContentController` via `-[WKUserContentController _removeUserStyleSheet:]`.

---

### 5.6 Non-Invasive Built-In Polyfill Additions (`src/shared/polyfills-core.js`)

With `core-js-bundle` removed, we ensure every standard ES2022–ES2025 built-in absent in iOS 15.7 is provided via non-enumerable `defineMethod(target, name, fn)` (which checks `if (target[name] !== undefined) return false;`):
- Already present: `Object.hasOwn`, `Object.groupBy`, `Map.groupBy`, `Array`/`String`/`TypedArray` `.at` / `.findLast` / `.findLastIndex` / `.toSorted` / `.toReversed` / `.toSpliced` / `.with`, `Promise.withResolvers`, `Promise.try`, `URL.canParse`, `URL.parse`, `String.prototype.isWellFormed` / `toWellFormed`, `structuredClone`, `crypto.randomUUID`, `AbortSignal.timeout` / `any` / `throwIfAborted`.
- Newly added lightweight implementations (~120 lines total):
  - **ES2025 Set Methods** (`Set.prototype.union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`).
  - **ES2025 Iterator Helpers** (`Iterator.from`, plus `IteratorPrototype` `.map`, `.filter`, `.take`, `.drop`, `.flatMap`, `.reduce`, `.toArray`, `.forEach`, `.some`, `.every`, `.find`).
  - **ES2024 `Array.fromAsync`** & **ES2025 `RegExp.escape`**.
  - **Fallback `Intl.Segmenter`** (for iOS 15.0–15.3; native on 15.4+).

---

### 5.7 What Is Left to the Builder

- Exact Cargo crate versions in `rust-compiler/Cargo.toml` (pinning compatible `swc_core` or `swc_common` + `swc_ecma_parser` + `swc_ecma_ast` + `swc_ecma_visit` + `swc_ecma_transforms_compat` + `swc_ecma_codegen` and `lightningcss` versions that compile cleanly on current stable Rust for `aarch64-apple-ios`).
- Internal data structure details of the Objective-C `NSCache` key and associated-object tracking dictionary for `_WKUserStyleSheet` cleanup.
- Test suite organization across `rust-compiler/src/*.rs` (`cargo test`) and `tests/*.test.mjs` (`npm test`), including regression tests modeled on `api.hoody.com/auth/home` (`rolldown-runtime` `__toESM` without `__esModule`, `import.meta.resolve`, `class static {}`, lookbehind regexes, `@container` + `color-mix()` under `CSP: style-src 'self'`).
