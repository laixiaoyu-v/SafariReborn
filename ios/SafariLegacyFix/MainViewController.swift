import UIKit
import WebKit

class MainViewController: UIViewController, WKScriptMessageHandler {
    private var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground

        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "openSettings")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.isOpaque = false
        webView.backgroundColor = .systemGroupedBackground
        webView.scrollView.backgroundColor = .systemGroupedBackground
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        loadDashboardHtml()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "openSettings" {
            if let url = URL(string: UIApplication.openSettingsURLString),
               UIApplication.shared.canOpenURL(url) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
        }
    }

    private func loadDashboardHtml() {
        let sysVer = UIDevice.current.systemVersion
        let html = """
        <!DOCTYPE html>
        <html lang="zh-CN">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
          <style>
            :root {
              color-scheme: light dark;
              --bg: #f2f2f7;
              --card: #ffffff;
              --text: #1c1c1e;
              --sub: #6e6e73;
              --accent: #007aff;
              --ok: #34c759;
              --miss: #ff3b30;
              --border: rgba(60, 60, 67, 0.14);
            }
            @media (prefers-color-scheme: dark) {
              :root {
                --bg: #000000;
                --card: #1c1c1e;
                --text: #f2f2f7;
                --sub: #98989d;
                --border: rgba(235, 235, 245, 0.16);
              }
            }
            * { box-sizing: border-box; margin: 0; padding: 0; }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
              background: var(--bg);
              color: var(--text);
              padding: 18px 16px 40px;
              line-height: 1.5;
            }
            .hero { margin-bottom: 16px; }
            .badge {
              display: inline-block;
              font-size: 12px;
              font-weight: 600;
              color: var(--accent);
              background: rgba(0, 122, 255, 0.12);
              padding: 3px 10px;
              border-radius: 999px;
              margin-bottom: 8px;
            }
            h1 { font-size: 24px; font-weight: 700; }
            .sub { font-size: 13px; color: var(--sub); margin-top: 4px; }
            .card {
              background: var(--card);
              border-radius: 14px;
              padding: 14px 16px;
              margin-bottom: 14px;
            }
            .card h2 {
              font-size: 15px;
              font-weight: 600;
              margin-bottom: 10px;
            }
            ol { padding-left: 20px; font-size: 14px; }
            ol li { margin-bottom: 8px; }
            .tip {
              margin-top: 10px;
              padding: 10px 12px;
              border-radius: 10px;
              background: rgba(255, 149, 0, 0.12);
              font-size: 12.5px;
              color: var(--text);
            }
            .btn {
              display: block;
              width: 100%;
              margin-top: 12px;
              padding: 12px;
              border: none;
              border-radius: 11px;
              background: var(--accent);
              color: #fff;
              font-size: 15px;
              font-weight: 600;
              text-align: center;
            }
            .check-row {
              display: flex;
              justify-content: space-between;
              align-items: center;
              padding: 7px 0;
              border-bottom: 1px solid var(--border);
              font-size: 13px;
            }
            .check-row:last-child { border-bottom: none; }
            .code { font-family: ui-monospace, "SF Mono", Menlo, monospace; }
            .tag-ok { color: var(--ok); font-weight: 600; font-size: 12px; }
            .tag-miss { color: var(--miss); font-weight: 600; font-size: 12px; }
          </style>
        </head>
        <body>
          <div class="hero">
            <span class="badge">iOS \(sysVer) · TrollStore 版</span>
            <h1>SafariReborn</h1>
            <p class="sub">免越狱修复 iOS 15 Safari 现代网页白屏、脚本报错与版本过低拦截</p>
          </div>

          <div class="card">
            <h2>巨魔安装后启用步骤（必读）</h2>
            <ol>
              <li><b>关键第一步（巨魔必做）：</b>打开 <b>TrollStore</b>，在应用列表点击 <b>SafariReborn</b>，选择 <b>Switch to "User" Registration</b>（切换为用户级注册）！系统级注册的 App 扩展会被 Safari 安全策略拦截提示“不再可用”。</li>
              <li>前往系统 <b>设置 → Safari 浏览器 → 扩展</b>，找到 <b>SafariReborn (内核修复)</b> 并打开开关。</li>
              <li>将下方的网站权限设为 <b>“允许” (所有网站)</b>，即可在打开任何现代网页时自动补齐缺失内核特性。</li>
            </ol>
            <div class="tip">
              <b>巨魔提示：</b>如果系统「设置 → Safari → 扩展」列表中暂时没出现本插件，请打开 <b>TrollStore → Settings → 点击 Refresh App Registrations</b>（或注销 Respring 一次），插件就会立即出现在 Safari 设置里！
            </div>
            <button class="btn" onclick="window.webkit.messageHandlers.openSettings.postMessage('open')">前往系统设置</button>
          </div>

          <div class="card">
            <h2>当前设备裸 WebKit 内核缺失项自检</h2>
            <p class="sub" style="margin-bottom:8px;">以下为当前系统原生内核未加载扩展前的真实支持情况（标红项将在 Safari 启用扩展后被自动补齐）：</p>
            <div id="probeList"></div>
          </div>

          <script>
            (function() {
              var probes = [
                ['Object.hasOwn (15.4+)', typeof Object.hasOwn === 'function'],
                ['Array.prototype.at (15.4+)', typeof Array.prototype.at === 'function'],
                ['structuredClone (15.4+)', typeof window.structuredClone === 'function'],
                ['CSS 100dvh 动态视口 (15.4+)', window.CSS && CSS.supports && CSS.supports('height', '100dvh')],
                ['Array.prototype.toSorted (16.0+)', typeof Array.prototype.toSorted === 'function'],
                ['Array.prototype.with (16.0+)', typeof Array.prototype.with === 'function'],
                ['AbortSignal.timeout (16.0+)', typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'],
                ['CSS @container 容器查询 (16.0+)', window.CSS && CSS.supports && CSS.supports('container-type', 'inline-size')],
                ['URL.canParse (17.0+)', typeof URL !== 'undefined' && typeof URL.canParse === 'function'],
                ['Set.prototype.union (17.0+)', typeof Set.prototype.union === 'function'],
                ['Object.groupBy (17.4+)', typeof Object.groupBy === 'function'],
                ['Promise.withResolvers (17.4+)', typeof Promise.withResolvers === 'function'],
                ['Iterator.prototype.toArray (18.2+)', (function(){ try { return typeof [][Symbol.iterator]().toArray === 'function'; } catch(e){ return false; } })()],
                ['requestIdleCallback', typeof window.requestIdleCallback === 'function']
              ];
              var html = probes.map(function(item) {
                return '<div class="check-row">' +
                  '<span class="code">' + item[0] + '</span>' +
                  (item[1]
                    ? '<span class="tag-ok">原生支持</span>'
                    : '<span class="tag-miss">原生缺失 → 扩展补齐</span>') +
                  '</div>';
              }).join('');
              document.getElementById('probeList').innerHTML = html;
            })();
          </script>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }
}
