# SafariReborn.dylib — iOS 15 Chrome 原生 Rust 编译与内核增强插件 (TrollFools)

专为免越狱 **iOS 15.0 – 15.8**（已安装 **TrollStore 巨魔商店** + **TrollFools 巨魔注入器**）打造的 **Chrome 浏览器专用原生增强动态库（`.dylib`）**。

受苹果系统限制，iOS 端 Chrome 底层强制调用系统自带的旧版 `WKWebView`（WebKit 612/613），导致 iOS 15 用户在访问现代网站（GitHub、Vite / Rolldown / Next.js 重型单页应用、Tailwind CSS v4 站点、AI 流式对话站、AVIF 图床博客等）时频繁遭遇白屏、脚本报错、排版崩坏、按钮失灵、Passkey 登录死胡同与图片裂图。

`SafariReborn.dylib`（`v3.0+`）在不脱离 **Chrome 完整生态（100% 保留谷歌账号同步、密码自动填充、书签历史与默认浏览器跳转）** 的前提下，采用 **纯原生 Objective-C Runtime Swizzling + 静态内嵌 `arm64` Rust 工业级编译器（`SWC` + `LightningCSS`）+ WebKit UIProcess 底层特权注入**（零 `CydiaSubstrate` / `ElleKit` 越狱库依赖），免越狱直注即用、主线程零阻塞。

---

## 一、 整体架构概览

```mermaid
flowchart LR
    subgraph WebView["Chrome WKWebView (iOS 15)"]
        PW["pageWorld (153 KB 零侵入补丁 + 协调器)"]
        IW["SafariRebornIsolated (13 KB 按需 AVIF WASM 解码)"]
    end

    subgraph NativeDylib["SafariReborn.dylib (Objective-C + ARM64 Staticlib)"]
        Bridge["SLFCompilerBridgeHandler\n(GCD 多核并发队列 + 64MB NSCache)"]
        SWC["Rust SWC\n(JS / ESM 真实 AST 语法树降级)"]
        LCSS["Rust LightningCSS\n(现代 CSS 全语法降级 + URL 重定向)"]
        PageEval["WebKit C++ evaluateJavaScript:\n(突破 script-src / unsafe-eval CSP)"]
        UserStyle["单标签页 _WKUserStyleSheet\n(forWKWebView: 突破 style-src 'self' CSP)"]
    end

    PW -- "原始 ESM / JS / CSS" --> Bridge
    Bridge --> SWC
    Bridge --> LCSS
    SWC --> PageEval --> PW
    LCSS --> UserStyle --> WebView
```

---

## 二、 核心兼容与修复能力

### 1. 内置原生 ARM64 Rust 语法树编译引擎 (`SWC` + `LightningCSS`)
- **真 AST 编译替代手写正则**：内置交叉编译为 iPhone 原生 `aarch64-apple-ios` 机器码的 **`swc_ecma_*`** 与 **`lightningcss`** 静态库（`libsafarireborn_compiler.a`），只精确转换真实语法树节点（如嵌套 `class { static {} }`、正则后行断言 `(?<=...)` / `(?<!...)`、ES2024 `/v` 正则标志、ES2025 内联正则修饰符 `(?i:...)`、Import Attributes `with { type: "json" }`），绝不误伤字符串或模板字面量中的代码片段。
- **后台多核并发 + 64MB `NSCache` 缓存**：所有多兆级打包产物的编译均在 Objective-C `QOS_CLASS_USER_INITIATED` 后台并发线程执行，并按内容哈希缓存编译结果，保持网页 UI 主线程丝滑响应。

### 2. 单标签页隔离的 `_WKUserStyleSheet` 特权样式通道 & 全语法 CSS 降级
- **穿透严苛 `CSP: style-src 'self'`**：针对封锁内联 `<style>` 标签的现代站点（如 `api.hoody.com/auth/home`），自动调用 iOS WebKit 底层私有接口 `_WKUserStyleSheet`（`forWKWebView: + includeMatchPatternStrings: + _WKUserStyleAuthorLevel`）从系统 UI 进程按 DOM 顺序注入降级后的样式表，同时将原 `<link>` 设为 `disabled`（保留节点兼容 Vite 预加载去重），**严格绑定当前标签页与当前域名，多标签页绝不串样式**。
- **全特性 CSS 降级覆盖**：
  - 智能识别尺寸型 `@container [name] (360px <= width < 540px)` 并转换为 `@media` 交由 `LightningCSS` 降级，同时自动消除 Safari 15 不支持的 Level 4 `@media not (...)` / `(not (...))` 与媒体查询内 `calc()`；
  - 完整降级 `light-dark()`、静态与动态自定义变量 `color-mix()`、`oklch()` / `oklab()`、原生 CSS Nesting `&`、`@layer`、`overflow: clip`、`dvh` / `svh` / `lvh` / `cqw` / `cqi` 视口与容器单位，并自动将相对路径 `url(...)` 重定向为绝对地址；
  - 自动修复 iOS 15 软键盘收起后固定定位栏悬空错位的经典 WebKit 缺陷。

### 3. 原生 `pageWorld` C++ 模块执行与规范级 ESM 运行时
- **免 `'unsafe-eval'` 原位执行**：编译后的 ES Module 工厂函数通过 `-[WKWebView evaluateJavaScript:inFrame:inContentWorld:[WKContentWorld pageWorld]]` 直接在主世界 C++ 层注册运行，无视 `script-src 'self'` 限制，100% 共享原页面全局变量与原生 `CustomElements`。
- **完整打包器生态兼容**：原生支持 `<script type="importmap">`（如 GitHub React 19 模块架构），遵循 ES Module 规范命名空间结构（不注入污染 Rolldown / Vite `__toESM` 解包的 `__esModule` 标记），支持 `import.meta.url`、`import.meta.resolve`、循环依赖实时绑定（Live Bindings），以及异步转译后的 `DOMContentLoaded` / `readystatechange` / `window.load` 生命周期事件自动补发。

### 4. 零侵入 ES2022–ES2025 标准库与 WebIDL 安全 DOM API 补齐
- **彻底剥离臃肿 `core-js`**：绝不篡改或包装系统原生 C++ 极速实现的 `Promise`、`JSON`、`Symbol`、`URL`，仅以无侵入方式按需补齐 `Array.prototype.toSorted / toReversed / toSpliced / with`、`Array.fromAsync`、`Object.groupBy`、`Map.groupBy`、`Promise.withResolvers`、`Promise.try`、`Set` 7 项集合运算、`Iterator` 链式辅助方法、`String.prototype.isWellFormed / toWellFormed`、`URL.canParse / parse`、`RegExp.escape` 等新 API。
- **现代 Web 平台与交互组件补齐**：
  - **WebIDL 安全 Constructable Stylesheets**：完整实现 `new CSSStyleSheet()`（遮蔽底层原生 `StyleSheet.prototype` WebIDL 访问器，杜绝 `Illegal invocation` 崩溃）、`replaceSync`、`insertRule` 与 `document.adoptedStyleSheets`（严格 CSP 下自动走 `_WKUserStyleSheet` 通道）；
  - **iOS 15 Passkey 2FA 防死锁**：修正 iOS 15 `WKWebView` 谎报支持平台通行密钥的缺陷（`isUserVerifyingPlatformAuthenticatorAvailable` 返回真实 `false`），使 GitHub 等站点顺畅回退至验证码 / 密钥验证；
  - **流式与交互 API**：补齐 `ReadableStream` `for await...of` 异步迭代、`Element.prototype.checkVisibility`、Popover API（`[popovertarget]` / `showPopover` / `togglePopover`）、`HTMLFormElement.prototype.requestSubmit`、`HTMLElement.prototype.attachInternals`、`document.startViewTransition`、`scheduler.postTask / yield`、`navigator.locks`、`requestIdleCallback`、`screen.orientation`。

### 5. 全网通用 AVIF 图像双层兼容
- **第一层（0ms 云图床直转 WebP）**：自动识别 Cloudinary、阿里云 OSS、腾讯云 COS、七牛云、又拍云、Cloudflare Images、Imgix、Unsplash 等主流图床 `.avif` 地址（含 `src`、`srcset`、`data-lazy-src`、灯箱与 CSS 背景图），无缝改写为 iOS 15 硬件加速支持的 `.webp`。
- **第二层（按需懒加载 WebAssembly `libavif` 软解码）**：遇到不支持转码的纯静态 `.avif` 时，在独立的 `SafariRebornIsolated` 世界按需解压内置的 `avif_dec.wasm`（支持原生 `NSURLSession` 带 `Referer` 穿透防盗链）软解码渲染，无静态 AVIF 的普通网页 0 内存开销。

---

## 三、 下载与巨魔注入教程

1. 前往本仓库 **[Releases 页面](https://github.com/laixiaoyu-v/SafariReborn/releases)** 下载最新版本的 **`SafariReborn.dylib`** 到手机「文件」App。
2. 打开 **TrollFools（巨魔注入器）** → 选择 **Chrome**：
   - 若此前注入过旧版插件，请先点击 **Eject（撤出）** 解绑旧版；
   - 点击 **Inject（注入）**，选中刚下载的最新 `SafariReborn.dylib` 完成注入。
3. 打开 Chrome 访问任意网页，点击右下角半透明 **`⚙`** 悬浮球，确认面板顶部标题显示的精确版本号（例如 **`SafariReborn 原生内核增强 v3.0.1`**，每次发版均与 `package.json` 自动同步）即表示当前最新版本已生效。

### 页面内 `⚙` 控制面板说明
> 隐藏右下角 `⚙` 悬浮球后，仍可通过 **双击屏幕右下角区域**、**三指轻触** 或在网址末尾添加 `#slf-panel` 随时呼出面板。

- **在此网站启用内核修复**：可按单域名独立开关。
- **CSS 全语法编译与软键盘错位修复**：控制当前站点的 `LightningCSS` 降级、`_WKUserStyleSheet` 注入与键盘视口复位。
- **强制深度转译此网站全部 JS**：默认检测到 `importmap` 或捕获到语法报错时自动介入；如遇个别站点静默吞掉模块加载异常卡骨架屏，可勾选此项在页面启动时主动接管编译。
- **拦截此网站 ServiceWorker**：针对后台 `ServiceWorker` 线程包含高版本语法导致离线缓存死循环的 PWA 站点，开启后可一键注销并屏蔽其 `ServiceWorker`。
- **隐藏右下角半透明 ⚙ 悬浮球**：沉浸式无感浏览。

---

## 四、 物理边界说明（免越狱系统级限制）

在不替换系统 WebKit 进程、不脱离 App Store Chrome 沙盒的前提下，以下非语法类底层硬件能力受限于 iOS 15 系统本身：
- 依赖 iOS 17+ 底层图形与媒体硬件管线的 **WebGPU**、**WebCodecs**；
- 单标签页内存峰值超出 iOS 15 `WebContent` 进程沙盒上限导致的系统级页面重载；
- 校验客户端底层系统 TLS 握手（JA3/JA4 指纹）而非前端特性的严苛网关风控。

---

## 五、 仓库目录结构与开发构建

```text
├── .github/workflows/
│   └── build-chrome-dylib.yml      # GitHub Actions: Rust + Node 双测试、arm64 交叉编译、clang 链接与 ldid 签名发版
├── dylib/
│   ├── SafariRebornCompilerFFI.h   # Objective-C 调用 Rust 静态编译器的 C ABI 头文件
│   └── SafariRebornTweak.m         # Objective-C Runtime Hook、多线程编译缓存桥、单标签页 _WKUserStyleSheet 与 AVIF 桥
├── rust-compiler/
│   ├── Cargo.toml                  # Rust 静态库配置 (swc_ecma_* + lightningcss，构建 libsafarireborn_compiler.a)
│   └── src/
│       ├── lib.rs                  # C FFI 导出入口 (catch_unwind 异常隔离) 与 Rust 单元测试
│       ├── js_compiler.rs          # 基于 SWC AST 的 ES2022–2025 语法、正则与 ES Module 异步工厂编译器
│       └── css_compiler.rs         # 基于 LightningCSS 的 Safari 15 CSS 全语法降级、@container 转换与 URL 重定向器
├── scripts/
│   └── build-dylib-payload.mjs     # 自动同步 package.json 版本号，将前端载荷与 zlib 压缩的 avif_dec.wasm 打包为 C 头文件
├── src/
│   ├── shared/
│   │   ├── avif-universal.js       # 云图床 AVIF->WebP 直转与隔离世界 WebAssembly 软解码引擎
│   │   ├── css-universal.js        # 轻量同步 CSS 降级回退辅助（供行内动态样式及无原生桥单测环境使用）
│   │   ├── esm-rescue.js           # 原生 SWC 编译协调器、规范级 ESM 模块加载器与生命周期事件补发器
│   │   ├── polyfills-core.js       # 零侵入 ES2022–2025 标准库补丁、外链样式保序拦截与软键盘视口修复
│   │   └── web-apis-universal.js   # WebIDL 安全 Constructable Stylesheets、Passkey 回退、ReadableStream 与现代 DOM API
│   └── ui/
│       └── panel-ui.js             # Shadow DOM 隔离的悬浮控制面板（支持严格 CSP 行内样式回退与精确版本号展示）
└── tests/                          # 覆盖载荷体积、原生桥协议、ESM 规范、WebIDL 兼容性与 AVIF 解码的自动化测试套件
```

### 本地构建载荷与运行全量测试

```bash
# 1. 安装依赖并生成 dylib/generated/SafariRebornPayload.h（自动同步 package.json 版本号）
npm install
npm run build:dylib

# 2. 运行前端 iOS 15.7 沙箱测试套件（21 项）与 Rust SWC/LightningCSS 编译器单元测试（5 项）
npm test
npm run test:rust
```
