# SafariLegacyFix (iOS 15.7 巨魔 Safari 内核修复扩展) 设计方案

## 1. 目标与背景
为免越狱（已安装 TrollStore 巨魔商店）的 **iOS 15.7 (Safari 15.6 / WebKit 613)** 设备提供一套开箱即用、零闪退风险的原生 **Safari Web Extension (`.tipa`)**，解决因 WebKit 613 内核缺少 ES2023–ES2025 API、容器查询、现代 CSS 交互修复及浏览器版本检测导致的现代网页白屏、脚本崩溃与强制升级拦截。

## 2. 范围界定
- **核心目标 (Goals)**：
  - 在 `document_start` 同步向页面主环境（Main World）无损补齐 iOS 15.7 缺失的全部高频现代 JS API（同时向下兼容 iOS 15.0–15.3 缺失项，做到全系 iOS 15 通用，原生已存在的方法绝不覆盖）。
  - 修复 iOS 15 WebKit 经典交互与样式缺陷：输入框软键盘收起后视口偏移复位、`@container` 容器查询轻量解包兜底（按需/默认安全降级）、`CSS.supports` 兼容以及针对 15.4 以下设备的 `@layer` / `dvh` 自动兜底。
  - 提供按域名控制的 User-Agent 伪装（伪装为 iOS 17.6 Safari，包含 JS `navigator` 属性覆写及 iOS 15.4+ 原生支持的 `declarativeNetRequest` 请求头伪装选项）。
  - 提供实时错误捕获与诊断面板（在 Safari 扩展弹窗中直接查看当前页面补齐了哪些特性、是否捕获到诸如正则后行断言 `(?<=...)` 等语法级 `SyntaxError` 或 CSP 拦截，并支持一键对当前网站停用）。
  - 提供完整 iOS 宿主 App（含 WebKit 内核特性自检页与 TrollStore `Refresh App Registrations` 激活引导）及 GitHub Actions 一键云端构建无签名 `.tipa` 工作流。
- **非目标 (Non-Goals)**：
  - 不替换系统底层 WebKit C++ 二进制文件（免越狱沙盒不可行）。
  - 默认不全局劫持所有跨域 JS 做重度 AST 重写（避免拖慢所有正常网页加载速度），仅在捕获到正则 `SyntaxError` 时在诊断面板给出明确原因并提供同源脚本动态降级重试能力。

## 3. 方案选型 (Approaches)
1. **方案 A（已选）：Manifest V2 Safari Web Extension + 巨魔宿主 App (`.tipa`)**
   - 优势：不篡改系统 `MobileSafari` 签名，iOS 15.7 下 100% 零闪退；支持 `document_start` 同步 `<script>` 主环境注入、弹窗实时控制与 `declarativeNetRequest` 请求头修改。
2. **方案 B：TrollFools `.dylib` 注入系统 Safari**
   - 放弃原因：iOS 15.5+ AMFI 签名校验会导致系统 Safari 极易闪退，且无法突破沙盒注入 `WebContent` 渲染进程。

## 4. 关键架构设计 (针对 iOS 15.7 专项调优)
1. **双层注入机制 (`content-start.js` + `polyfills-main.js`)**：
   - `manifest.json` 采用 iOS 15 兼容性最佳的 **Manifest V2**（同时声明 `declarativeNetRequestWithHostAccess` 适配 iOS 15.7）。
   - `content-start.js` 在 `run_at: "document_start"` 同步读取 `localStorage` / 缓存站点策略并立即向 `document.documentElement` 注入内联主世界垫片代码（同步执行完毕后移除 `<script>` 节点，确保早于页面 `<head>` 内第一个模块脚本）；若页面严苛 CSP 阻止内联脚本，则自动回退通过 `browser.runtime.getURL("polyfills-main.js")` 挂载并上报状态。
2. **iOS 15.7 重点补齐的 JS API 清单（全量特性检测 `if (!...)`）**：
   - **iOS 15.7 必缺核心项**：
     - `Array.prototype` & `%TypedArray%.prototype`: `toSorted`, `toReversed`, `with`；`Array.prototype.toSpliced`
     - `Object.groupBy`, `Map.groupBy`
     - `Promise.withResolvers`, `Promise.try`
     - `URL.canParse`, `URL.parse`
     - `AbortSignal.timeout`, `AbortSignal.any`
     - `Set.prototype`: `union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`
     - `Iterator` 辅助方法 (`Iterator.from` 及原型链 `.map`, `.filter`, `.take`, `.drop`, `.flatMap`, `.reduce`, `.toArray`, `.forEach`, `.some`, `.every`, `.find`)
     - `RegExp.escape` 及 `new RegExp()` 动态后行断言安全兜底提示
     - `window.requestIdleCallback` / `cancelIdleCallback`
   - **向下兼容 15.0–15.3 缺失项**：
     - `Object.hasOwn`, `.at()`, `.findLast()`, `.findLastIndex()`, `structuredClone`, `crypto.randomUUID`, `BroadcastChannel`
3. **CSS 与交互修复模块 (`css-fixes.js`)**：
   - **键盘失焦视口复位**（iOS 15.7 高频痛点）：记录输入聚焦前滚动位置，软键盘收起后修正 WebKit `position: fixed` 悬空错位。
   - **容器查询 `@container` 轻量兼容**：可选开启对同源 `<style>` 中 `@container (min-width: ...)` 的媒体查询降级解包，并补充 `cqw`/`cqi` 回退变量。
   - **15.0–15.3 自适应兜底**：通过 `CSS.supports('height', '100dvh')` 自动判断，在 iOS 15.7 上跳过不必要的 `dvh` / `@layer` 重写以保持零性能损耗。
4. **构建与交付**：
   - 使用 **XcodeGen (`project.yml`)** 描述完整的 `SafariLegacyFix` 宿主 App 与 `SafariLegacyFixExtension` 扩展 Target，避免手写脆弱的 `.pbxproj`。
   - GitHub Actions (`macos-14` / Xcode) 自动编译 Release 无签名包并打包成标准 `Payload/SafariLegacyFix.app` 结构的 `SafariLegacyFix.tipa`，下载后直接分享给巨魔商店即可安装。
