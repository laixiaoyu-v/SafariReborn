# SafariReborn.dylib — iOS 15 Chrome 浏览器全量内核增强插件 (TrollFools)

专为免越狱 **iOS 15.0 – 15.8**（已安装 **TrollStore 巨魔商店** + **TrollFools 巨魔注入器**）打造的 **Chrome 浏览器专用原生动态库（`.dylib`）**。

由于 iOS 系统限制所有浏览器均共用系统内置的旧版 WebKit 渲染引擎，iOS 15 用户在访问现代网站（GitHub、Tailwind CSS v4 站点、AI 对话站、Vite / Next.js 应用、使用 AVIF 图片的新博客等）时普遍遭遇白屏、按钮失灵、排版错乱与图片全挂。

`SafariReborn.dylib` 采用**纯原生 Objective-C Runtime Hook**（零 `CydiaSubstrate` / `ElleKit` 越狱库依赖），注入 App Store 正版 Chrome 后 **100% 稳定不闪退**，并在所有打开的网页（普通标签页、无痕模式、弹窗新页面）加载最前端自动生效。

---

## 一、 核心兼容与修复能力

### 1. 工业级 JavaScript 标准库全量内置 (`core-js` 3.52+)
- 直接在二进制内存段内嵌完整的 `core-js-bundle`，在网页第一行代码运行前（`AtDocumentStart`）同步补齐 **ES2015 – ES2025 / ESNext 全部 400+ 个标准内置方法与最新提案**（如 `Array.prototype.toSorted / toReversed / toSpliced / with`、`Array.fromAsync`、`Object.groupBy`、`Map.groupBy`、`Promise.withResolvers`、`Promise.try`、`Set` 集合运算、`Iterator` 链式辅助方法、`URL.canParse / parse`、`RegExp.escape` 等），原生已存在的方法绝不重复覆盖。

### 2. 全网通用 AVIF 图片自动兼容（云图床直转 WebP + 嵌入式 WebAssembly 软解码）
iOS 系统直到 iOS 16.0 才在底层加入 `.avif` 图像解码器，导致大量使用 `.avif` 的现代博客与图床在 iOS 15 上全部裂图或变成 404 占位图。本插件内置双层解决方案：
- **第一层（0ms 零开销云图床直转 WebP）**：自动识别 Cloudinary、阿里云 OSS、腾讯云 COS、七牛云、又拍云、Cloudflare Images、Imgix、Unsplash 等主流图床的 `.avif` 链接（覆盖 `<img src>`、`srcset`、`data-lazy-src`、`data-src`、Fancybox 灯箱、行内样式与外链 CSS `background-image`），在请求发出前直接改写为 iOS 15 原生硬件加速支持的 **WebP** 格式。
- **第二层（嵌入式 `libavif` WebAssembly 软解码 + 原生 `NSURLSession` 跨域防盗链穿透）**：针对自建服务器上不支持动态转码的纯静态 `.avif` 文件，插件在只读段内置了 zlib 高压缩的 `avif_dec.wasm`（平时 0 内存占用，仅在遇到静态 `.avif` 时通过 `WKScriptMessageHandlerWithReply` 按需懒加载），自动拉取字节流（若遇无 CORS 头的跨域防盗链图床，自动回退至原生 Objective-C `NSURLSession` 带 `Referer` 抓取）并在隔离环境中软解码渲染到页面上。

### 3. 全语法通用 CSS 降级编译器（原位无损重写外链 `<link>` 与 `<style>`）
- **`@media` 范围比较语法与 `calc()` 编译**：将 Safari 16.4+ 才支持的 `@media (width >= 768px)`、`@media (width <= calc(48rem - .02px))` 精准编译为 `(min-width: ...)` / `(max-width: ...)`，彻底修复 GitHub 等大型站点的移动端响应式排版错乱（同时兼容 JS 层 `window.matchMedia`）。
- **Tailwind CSS v4 现代色彩空间换算**：自动提取样式表内的 `--*` 自定义颜色变量，将 `color-mix(in oklab, ...)`、`oklch(...)`、`oklab(...)` 实时通过色彩空间矩阵换算为标准 `rgb()` / `rgba()`。
- **原生 CSS Nesting 嵌套展平 & `@container` 容器查询降级**：自动将 `.card { &:hover {...} .title {...} }` 原生嵌套语法展平，并将 `@container` 与 `cqw`/`cqi` 单位平滑降级。
- **新伪类防连坐保护 & 软键盘错位复位**：防止 `:popover-open`、`:user-invalid`、`:state()` 等新版伪类导致整条逗号选择器列表作废；将 `overflow: clip` 降级为 `hidden`；自动修复 iOS 15 收起软键盘后固定栏悬空点不到的经典 WebKit 缺陷。

### 4. 现代浏览器 DOM / Web API 补齐
- **Constructable Stylesheets**：完整支持 `new CSSStyleSheet()`、`replaceSync()`、`replace()` 与 `document.adoptedStyleSheets` / `shadowRoot.adoptedStyleSheets`（同时自动接入上述 CSS 降级编译器）。
- **流式传输与任务调度**：补齐 `ReadableStream.prototype[Symbol.asyncIterator]`（`for await...of`，现代 AI 流式对话站必备）、`scheduler.postTask / yield`、`navigator.locks` Web Locks API、`requestIdleCallback`。
- **交互组件 API**：补齐 `Element.prototype.checkVisibility`、声明式 `[popovertarget]` 与命令式 `showPopover / hidePopover / togglePopover`、`HTMLFormElement.prototype.requestSubmit`、`HTMLElement.prototype.attachInternals`、`screen.orientation`。

### 5. 双 `WKContentWorld` 突破严格 CSP & 全站 JS 新语法自动急救
- 利用原生 `WKUserScript` 同时挂载 `pageWorld` 与独立的 `SafariRebornIsolated` 隔离世界（WebKit C++ 底层对非普通世界无条件开启 `eval` 与 `WebAssembly` 权限，100% 免疫任何严苛网站的 CSP 封锁）。
- 内置运行时词法与模块转译器：不仅完整支持 `<script type="importmap">`（如 GitHub 的 60+ 个 React 19 模块包与带 `#private` 私有字段的 Custom Elements 原位升级），而且当任意 Vite / Next.js / Nuxt / Webpack 网站因 `class { static {} }` 静态初始化块或正则后行断言 `(?<=...)` 抛出 `SyntaxError` 时，能够自动拦截、重编译并恢复执行。

---

## 二、 下载与巨魔注入教程

1. 前往本仓库 **[Releases 页面](https://github.com/laixiaoyu-v/SafariReborn/releases)** 下载最新版本的 **`SafariReborn.dylib`** 到手机系统「文件」App。
2. 打开 **TrollFools（巨魔注入器）**，在应用列表中找到 **Chrome**（若此前注入过旧版 `SafariReborn.dylib`，请先点 **Eject / 撤出** 解绑旧版）。
3. 点击 **Inject（注入）**，选择下载好的 **`SafariReborn.dylib`**，等待重签注入完成。
4. 直接打开 Chrome 访问任意网页，页面右下角出现半透明 **`⚙`** 悬浮图标即表示注入生效！

### 页面内 `⚙` 控制面板功能
点击右下角半透明 `⚙`（隐藏悬浮球后可通过**双击屏幕右下角空白处**或在网址末尾加上 `#slf-panel` 随时呼出）：
- **在此网站启用内核修复**：如遇极个别老网站出现兼容冲突，可针对当前域名单独关闭。
- **CSS 全语法编译与软键盘错位修复**：控制当前站点的样式表实时降级与键盘视口复位。
- **强制深度转译此网站全部 JS**：默认仅在检测到 `importmap` 或捕获到 `SyntaxError` 时自动转译；若某网站仍卡在骨架屏，可手动勾选强开全量转译。
- **拦截此网站 ServiceWorker**：部分重度 PWA 网站将新语法写进了无法注入补丁的后台 `ServiceWorker` 线程导致无限转圈，开启此开关可自动注销并屏蔽其 `ServiceWorker`，强制回退到主线程正常加载。
- **隐藏右下角半透明 ⚙ 悬浮球**：日常无感浏览零遮挡。

---

## 三、 物理边界说明（免越狱 iOS 15 无法突破的系统限制）

由于苹果在 iOS 内核（XNU）与硬件（PAC/APRR）层面锁死了多进程网页 JIT 权限与只读系统分区（SSV），任何 `.dylib` 插件均无法将底层 `com.apple.WebKit.WebContent` 引擎二进制替换为桌面版 Blink 或新版 iOS 17+ WebKit。因此在以下极少数场景仍受系统限制：
- 强依赖底层硬件图形/编解码管线（如 **WebGPU**、**WebCodecs**）的 3D/视频编辑网页；
- 单页内存占用超过 iOS 15 系统 `WebContent` 进程沙盒上限导致的标签页崩溃重载；
- 校验客户端底层 TLS 加密握手（JA3/JA4 指纹）而非浏览器特性的严苛网关风控。

---

## 四、 目录结构与构建验证

```text
├── .github/workflows/
│   └── build-chrome-dylib.yml   # GitHub Actions 自动测试、clang 交叉编译 arm64 dylib 与 ldid 签名流水线
├── dylib/
│   └── SafariRebornTweak.m      # 纯原生 Objective-C Runtime Hook 与懒加载 zlib WASM IPC 桥接源码
├── scripts/
│   └── build-dylib-payload.mjs  # 将 core-js、各兼容引擎与 zlib 压缩的 avif_dec.wasm 打包为 C 字节数组头文件
├── src/
│   ├── shared/
│   │   ├── avif-universal.js    # 云图床 AVIF->WebP 直转与隔离世界 WebAssembly 软解码引擎
│   │   ├── css-universal.js     # color-mix / oklch 换算、CSS Nesting 展平与新伪类防连坐编译器
│   │   ├── esm-rescue.js        # ImportMap / ES Module / class static{} / 正则后行断言运行时转译拯救器
│   │   ├── polyfills-core.js    # 外链 <link> CSS 拦截、@media 范围语法编译、软键盘复位与核心补丁
│   │   └── web-apis-universal.js# Constructable Stylesheets、ReadableStream 异步迭代、scheduler、locks 等
│   └── ui/
│       └── panel-ui.js          # Shadow DOM 隔离的页面内控制面板与报错急救胶囊
└── tests/                       # Node.js VM 模拟 iOS 15.7 双世界与真实 WASM 解码的自动化测试套件
```

本地生成 C 载荷头文件并运行自动化测试：

```bash
npm install
npm run build:dylib
npm test
```
