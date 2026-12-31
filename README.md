# SafariReborn — iOS 15 巨魔 Safari 内核修复扩展 (`.tipa`)

专为已安装 **TrollStore（巨魔商店）** 的免越狱 **iOS 15（重点针对 iOS 15.7 / WebKit 613 调优，同时向下兼容 iOS 15.0–15.3）** 打造的原生 **Safari Web Extension** 扩展应用。

无需冒险用 TrollFools 注入系统 `MobileSafari`（零闪退、不破坏系统签名），安装 `.tipa` 后在系统 Safari 设置中开启扩展，即可在网页加载最前端（`document_start`）同步补齐缺失的现代 JS/CSS 特性。

---

## 一、 解决了 iOS 15.7 Safari 的哪些网页故障？

1. **现代前端框架（React / Vue / Next.js / Vite / PDF.js v4+ / AI 网页）直接白屏崩溃**
   - 同步无损补齐 iOS 15.7 缺失的 ES2023–ES2025 核心 API（原生已有的方法绝不覆盖）：
     - 不可变数组与 TypedArray 方法：`toSorted`、`toReversed`、`toSpliced`、`with`
     - Promise 扩展：`Promise.withResolvers`、`Promise.try`
     - 数据分组：`Object.groupBy`、`Map.groupBy`
     - 路由与 URL：`URL.canParse`、`URL.parse`
     - 请求超时控制：`AbortSignal.timeout`、`AbortSignal.any`
     - ES2025 集合运算：`Set.prototype.union / intersection / difference / symmetricDifference / isSubsetOf / isSupersetOf / isDisjointFrom`
     - Iterator 链式辅助方法：`Iterator.from`、`.map`、`.filter`、`.take`、`.drop`、`.flatMap`、`.toArray` 等
     - 其他缺失项：`RegExp.escape`、`requestIdleCallback` / `cancelIdleCallback`
   - 若运行在更早的 iOS 15.0–15.3，还会自动补齐 `Object.hasOwn`、`.at()`、`.findLast()`、`structuredClone`、`crypto.randomUUID`、`BroadcastChannel`。
2. **CSS 排版失效与经典软键盘错位 Bug**
   - 自动将页面 `<style>` 中的 `@container` 容器查询与 `cqw`/`cqi` 单位平滑降级为响应式 `@media` 查询（iOS 15.0–15.3 还会额外解包 `@layer` 并换算 `100dvh`）。
   - 修复 iOS 15 Safari 点击输入框弹出软键盘、收起后页面卡在半空导致顶部/底部固定按钮点不到的经典 WebKit 缺陷。
3. **“您的浏览器版本过低，请升级 iOS 16/17” 网站拦截**
   - 在 Safari 地址栏点击扩展图标，可**针对当前域名一键开启 iOS 17.6 Safari 版本号伪装**，不影响其他正常网站的排版。
4. **白屏故障实时诊断**
   - 若某网页使用了无法通过运行时垫片拦截的 iOS 16.4+ 语法（如正则后行断言字面量 `(?<=...)`），扩展角标会亮起 `!`，点开面板即可直接看到具体报错原因。

---

## 二、 如何获取 `.tipa` 安装包（Windows 环境下通过 GitHub Actions 云端一键编译）

由于苹果限制 iOS App Extension (`.appex`) 必须在 macOS + Xcode 环境下编译链接，本项目已配置好全自动 GitHub Actions 流水线：

1. 在 GitHub 新建一个仓库（公开或私有均可），在本目录执行：
   ```powershell
   git init
   git add .
   git commit -m "feat: SafariLegacyFix for iOS 15.7 TrollStore"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/<你的仓库名>.git
   git push -u origin main
   ```
2. 打开 GitHub 仓库的 **Actions** 标签页，等待 `Build TrollStore TIPA` 工作流运行完成（约 2–3 分钟）。
3. 在构建详情页底部的 **Artifacts** 下载 `SafariReborn-TrollStore-TIPA`，解压即可得到 **`SafariReborn.tipa`**。

---

## 三、 iOS 15.7 巨魔安装与启用教程

1. 将 `SafariReborn.tipa` 发送到手机，选择**用 TrollStore（巨魔商店）打开并安装**。
2. 先在桌面打开一次 **「SafariReborn」** App（可查看当前设备裸内核的缺失项自检报告）。
3. 前往系统 **设置 → Safari 浏览器 → 扩展 → SafariReborn**：
   - 打开扩展总开关；
   - 将下方的网站权限全部设为 **“允许”（所有网站）**。
4. **⚠️ 巨魔常见必看提示**：
   - 如果装完后去 `设置 → Safari 浏览器 → 扩展` 里**没看到**「Safari 内核修复」，这是因为巨魔安装带 `.appex` 插件的应用有时不会立即触发系统 PlugInKit 注册：
   - 请打开 **TrollStore → 右下角 Settings → 点击 `Refresh App Registrations`**（或者点 `Respring` 注销一次桌面），再进 `设置 → Safari 浏览器 → 扩展` 就一定会出现了！

---

## 四、 本地开发与测试命令

```powershell
# 生成 Safari 扩展资源包与图标
npm run build:ext

# 运行 iOS 15.7 / 15.1 内核模拟测试与同步注入集成测试
npm test
```
