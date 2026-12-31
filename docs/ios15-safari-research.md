# iOS 15 Safari (WebKit 612 / 613) 内核缺陷与修复方案调研报告

> 调研目标：梳理 iOS 15（分为 `15.0–15.3` WebKit 612 与 `15.4–15.8` WebKit 613 两个子代）在浏览现代网页时的核心崩溃、白屏、排版错乱与版本拦截原因，并评估在免越狱 TrollStore 环境下通过 **Safari Web Extension (`.tipa`)** 可实现的修复手段与技术边界。

---

## 一、 iOS 15 Safari 网页故障的四大根源

现代前端工程（Vite 5+ / Next.js 14+ / Nuxt 3 / Tailwind CSS v3.4–v4）默认编译目标已普遍提升至 ES2022–ES2024 及 Baseline 2023+。iOS 15 用户打开现代网页时遇到的问题主要分为四类：

### 1. JS 运行时 API 缺失（导致 React/Vue 挂载失败直接白屏 —— **最高频且最易通过扩展完美修复**）

现代打包器未转译的新内置方法在执行时抛出 `TypeError: xxx is not a function` 或 `ReferenceError`，直接中断整个 SPA 应用渲染：

| 缺失 API / 特性 | 原生支持起始版本 | iOS 15.0–15.3 | iOS 15.4–15.8 | 典型故障表现 |
| :--- | :--- | :---: | :---: | :--- |
| `Object.hasOwn()` | Safari 15.4 | ❌ | ✅ | React/Vue 组件库、状态管理初始化直接白屏 |
| `Array / String / TypedArray.prototype.at()` | Safari 15.4 | ❌ | ✅ | 数组末尾取值 `arr.at(-1)` 崩溃 |
| `Array / TypedArray.prototype.findLast()` / `findLastIndex()` | Safari 15.4 | ❌ | ✅ | 列表查找逻辑报错 |
| `structuredClone()` | Safari 15.4 | ❌ | ✅ | 状态深拷贝报 `Can't find variable: structuredClone` |
| `crypto.randomUUID()` | Safari 15.4 | ❌ | ✅ | 前端生成临时 ID / 请求 TraceID 崩溃 |
| `BroadcastChannel` | Safari 15.4 | ❌ | ✅ | 多标签同步、登录态通知报错 |
| `Error` 构造器 `{ cause }` 选项 | Safari 15.4 | ❌ | ✅ | 链式错误丢失 `err.cause` |
| `Array / TypedArray.prototype.toSorted()` / `toReversed()` / `toSpliced()` / `with()` | **Safari 16.0** | ❌ | ❌ | **全系 iOS 15 重灾区**：React 不可变数组操作全面白屏 |
| `AbortSignal.timeout()` / `AbortSignal.any()` | Safari 16.0 / 17.4 | ❌ | ❌ | 现代 `fetch` 超时控制直接抛错 |
| `URL.canParse()` / `URL.parse()` | Safari 17.0 / 18.0 | ❌ | ❌ | 路由解析、链接校验直接崩溃 |
| `Object.groupBy()` / `Map.groupBy()` | Safari 17.4 | ❌ | ❌ | 数据分组聚合页面崩溃 |
| `Promise.withResolvers()` / `Promise.try()` | Safari 17.4 / 18.2 | ❌ | ❌ | 新版 PDF.js（如 v4+）、流式 AI 聊天界面全部白屏 |
| `Set.prototype.union / intersection / difference / symmetricDifference / isSubsetOf / isSupersetOf / isDisjointFrom` | Safari 17.0 | ❌ | ❌ | 集合运算逻辑报错 |
| `Iterator` Helpers (`Iterator.from`, `.map`, `.filter`, `.take`, `.drop`, `.toArray` 等) | Safari 18.2 | ❌ | ❌ | 新一代生成器/迭代器链式调用报错 |
| `RegExp.escape()` | Safari 18.2 | ❌ | ❌ | 搜索高亮/转义工具报错 |
| `Navigator.locks` (Web Locks API) | Safari 15.4 | ❌ | ✅ | 部分 PWA / 离线笔记应用初始化卡死 |
| `requestIdleCallback` / `cancelIdleCallback` | Safari 长期缺失 | ❌ | ❌ | 未做兼容判断的性能调度脚本直接报错 |

---

### 2. JS 语法级（Parse-time）不兼容（受引擎词法解析器限制 —— **需特殊处理或存在边界**）

这类问题在 `<script>` 下载完、**尚未执行第一行代码**的语法解析阶段就会直接抛出 `SyntaxError`：

| 语法特性 | 原生支持起始版本 | iOS 15 状态 | 扩展可修复性评估 |
| :--- | :--- | :---: | :--- |
| **正则后行断言 Lookbehind** `(?<=...)` / `(?<!...)` | **Safari 16.4** | ❌ 全系不支持 | **字面量 `/.../ ` 无法通过普通 Polyfill 拦截**；仅 `new RegExp()` 动态构造可尝试包装，或对故障脚本做降级提示 |
| 正则 `v` 标志 (`unicodeSets`) / 重复命名捕获组 | Safari 17.0+ | ❌ 全系不支持 | 同上，字面量由 JSC C++ 词法器直接报错 |
| Class `static {}` 静态初始化块 | Safari 16.4 (15.4 实验) | ❌ (15.0-16.3) | 无法通过运行时 JS Polyfill 修复语法树 |
| Top-level `await` / Private fields `#x` | Safari 15.0 | ✅ 已支持 | iOS 15 原生无此问题 |

---

### 3. CSS 特性缺失与 WebKit 经典交互 Bug

| 问题类别 | 原生支持起始版本 | iOS 15 表现 | 扩展修复策略 |
| :--- | :--- | :--- | :--- |
| 动态视口单位 `100dvh` / `svh` / `lvh` | Safari 15.4 | `15.0–15.3` 完全不识别导致高度塌陷为 `auto` | 扫描样式表与行内样式，为 `15.0–15.3` 将 `dvh`/`svh`/`lvh` 动态换算为基于 `visualViewport.height` 的像素值或 `--dvh` 变量 |
| `@layer` 级联层 & `:has()` 选择器 | Safari 15.4 | `15.0–15.3` 整块忽略 `@layer` 内样式（Tailwind CSS 站点样式全丢） | 在 `15.0–15.3` 下扫描同源/可读 `<style>` 与 CSS，剥离 `@layer xxx { ... }` 外壳，保留内部样式规则 |
| `@container` 容器查询 & `cqw`/`cqi` 单位 | Safari 16.0 | 全系 iOS 15 忽略 `@container` 块，响应式卡片消失或错位 | 可选开启轻量级 `@container` 规则解包/降级兜底 |
| 软键盘收起后页面卡在半空（`position: fixed` 错位） | WebKit Bug 238047 | 点击底部输入框弹出键盘，收起后页面未滚回原位，顶部/底部固定栏悬空或点不到 | 监听 `focusin` / `focusout` 与 `visualViewport`，失焦收起键盘后自动平滑复位异常视口偏移 |
| `CSS.supports()` 误判拦截 | 各版本 | 部分网页用 `CSS.supports` 检测非核心特性后直接拒绝渲染 | 按需对已降级处理的特性提供 `CSS.supports` 兼容兜底 |

---

### 4. 网站主动的“浏览器版本过低”拦截（User-Agent 嗅探）

许多网站（银行、办公 SaaS、流媒体、AI 对话站）本身代码加了 Polyfill 就能跑，但前端或网关直接读取 `User-Agent` 中的 `Version/15.x` 弹出全屏遮罩“请升级至 iOS 16/17 或使用最新版 Safari”。

- **修复策略**：
  1. **JS 层伪装**：按需（全局或针对指定域名）覆写 `navigator.userAgent`、`navigator.appVersion` 为 iOS 17.6 Safari UA。
  2. **网络请求头层伪装（iOS 15.4+）**：通过 Safari 扩展 `declarativeNetRequest` (`modifyHeaders`) 将 `main_frame` / `sub_frame` 请求头中的 `User-Agent` 修改为新版 Safari，绕过服务端网关拦截。（注：iOS 15.0–15.3 尚不支持 `declarativeNetRequest`，自动回退至 JS 层伪装）。

---

## 二、 iOS 15 Safari Web Extension 的关键技术限制与突破点

在调研 Apple 官方文档与 WebKit 源码（Bugzilla 230035 等）时，发现 iOS 15 的 Safari 扩展有 **3 个必须专门适配的底层限制**：

1. **必须使用 Manifest V2（而非 MV3）**：
   - iOS 15.0–15.8 对 Manifest V2 支持最完整稳定；MV3 的 `world: "MAIN"` 和动态 `declarativeNetRequest` 直到 **iOS 16.4** 才支持。
2. **主世界（Page Main World）极早同步注入技巧**：
   - Safari 15 的 `content_scripts` 运行在隔离环境（Isolated World），直接改 `window.Array.prototype.toSorted` 页面脚本是看不到的。
   - 解决方案：在 `run_at: "document_start"` 时，**同步创建 `<script>` 节点并写入内联 Polyfill 代码（`script.textContent = ...`），立即插入 `document.documentElement` 并随即移除标签**，使垫片在网页自身 `<head>` 脚本执行前同步跑完；若遇到开启了极严格 CSP（禁止 `'unsafe-inline'`）的网站导致内联执行未成功，自动回退注入 `web_accessible_resources` 中的扩展脚本 URL，并在弹窗面板中提示当前页面的注入状态。
3. **TrollStore（巨魔商店）安装 `.appex` 插件的注册要求**：
   - 打包结构必须是标准宿主 App 内嵌 `PlugIns/Extension.appex`，且宿主与扩展具有匹配的 Bundle ID 前缀（如 `com.legacyfix.safari` 与 `com.legacyfix.safari.extension`）及标准 `NSExtensionPointIdentifier` (`com.apple.Safari.web-extension`)。
   - 巨魔安装 `.tipa` 后，需要在宿主 App 首页提供清晰的引导说明（提示用户如在 `设置 -> Safari 浏览器 -> 扩展` 未看到，点击 TrollStore 设置里的 `Refresh App Registrations` 刷新注册即可出现）。
