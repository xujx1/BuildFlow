import AppKit
import WebKit

let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true
func label(_ en: String, _ zh: String) -> String { chinese ? zh : en }

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private let resources = Bundle.main.resourceURL!
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
    private let status = NSTextField(labelWithString: "")
    private let web = WKWebView()
    private let install = NSButton()
    private let project = NSButton()
    private let demo = NSButton()
    private let browser = NSButton()
    private var url: URL?
    private var server: Process?
    private var starting: Process?
    private var selected: [String] = []
    private var installing = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let main = NSMenu()
        let menu = NSMenu()
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = menu
        menu.addItem(withTitle: label("Quit BuildFlow", "退出 BuildFlow"),
                     action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(title: label("Edit", "编辑"))
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = edit
        for (title, key, action) in [(label("Copy","复制"),"c","copy:"),
                                    (label("Paste","粘贴"),"v","paste:"),
                                    (label("Select All","全选"),"a","selectAll:")] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        NSApp.mainMenu = main
        window.title = "BuildFlow · " + (Bundle.main.infoDictionary?["BuildFlowVersion"] as? String ?? "")
        window.minSize = NSSize(width: 820, height: 510)
        window.isReleasedWhenClosed = false
        window.center()
        let bar = NSStackView()
        bar.spacing = 10
        bar.edgeInsets = NSEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
        func add(_ button: NSButton, _ title: String, _ symbol: String, _ action: Selector) {
            button.title = title
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            button.imagePosition = .imageLeading
            button.bezelStyle = .rounded
            button.target = self
            button.action = action
            bar.addArrangedSubview(button)
        }
        add(demo, label("Demo","示例看板"), "rectangle.grid.2x2", #selector(showDemo))
        add(project, label("Open project…","打开项目…"), "folder", #selector(chooseProject))
        status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        bar.addArrangedSubview(status)
        let spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        bar.addArrangedSubview(spacer)
        add(browser, label("Open in browser","浏览器打开"), "safari", #selector(openBrowser))
        browser.isEnabled = false
        add(install, label("Install Codex plugin","安装 Codex 插件"), "arrow.down.circle", #selector(addPlugin))
        install.bezelColor = .controlAccentColor
        let content = window.contentView!
        web.navigationDelegate = self
        for v in [bar, web] {
            content.addSubview(v)
            v.translatesAutoresizingMaskIntoConstraints = false
            v.leadingAnchor.constraint(equalTo: content.leadingAnchor).isActive = true
            v.trailingAnchor.constraint(equalTo: content.trailingAnchor).isActive = true
        }
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: content.topAnchor),
            bar.heightAnchor.constraint(equalToConstant: 50),
            web.topAnchor.constraint(equalTo: bar.bottomAnchor),
            web.bottomAnchor.constraint(equalTo: content.bottomAnchor)
        ])
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        showDemo()
    }

    private func alert(_ title: String, _ message: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = message
        a.beginSheetModal(for: window)
    }

    @objc func showDemo() { launch(["demo"], label("Sample data", "演示数据")) }
    @objc func openBrowser() {
        if let target = url { NSWorkspace.shared.open(target) }
    }

    @objc func chooseProject() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.message = label("Choose a trusted local project.", "请选择可信的本地项目。")
        guard panel.runModal() == .OK, let dir = panel.url else { return }
        let dialog = NSAlert()
        dialog.messageText = label("Project ID","项目代号")
        dialog.informativeText = label("Use the same ID in Codex. Use 1–56 letters, digits, underscores or hyphens, starting with a letter or digit.",
                                      "请和 Codex 使用同一代号。限 1–56 位英文字母、数字、短横线或下划线，以字母或数字开头。")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 26))
        field.stringValue = dir.lastPathComponent
        dialog.accessoryView = field
        dialog.window.initialFirstResponder = field
        dialog.addButton(withTitle: label("Open", "打开"))
        dialog.addButton(withTitle: label("Cancel", "取消"))
        while dialog.runModal() == .alertFirstButtonReturn {
            let id = field.stringValue
            if id.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,55}\z"#, options: .regularExpression) != nil {
                launch(["serve", "--root", dir.path, "--project", id], id)
                return
            }
            field.selectText(nil)
            NSSound.beep()
        }
    }

    // The wrapper replaces itself with Python and then Node. The same PID owns the listener.
    private func launch(_ args: [String], _ title: String) {
        guard starting == nil else { return }
        if selected == args, let current = url, server?.isRunning == true {
            web.load(URLRequest(url: current))
            return
        }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/sh")
        task.arguments = [resources.appendingPathComponent("BuildFlow/plugins/buildflow/runtime/scripts/bf").path] + args
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = FileHandle.nullDevice
        task.currentDirectoryURL = resources
        let lastStatus = status.stringValue
        starting = task
        demo.isEnabled = false
        project.isEnabled = false
        status.stringValue = label("Starting…", "启动中…")
        func failed() {
            starting = nil
            project.isEnabled = true
            demo.isEnabled = true
            status.stringValue = lastStatus
            alert(label("Could not open dashboard", "看板启动失败"),
                  label("Check the app files, project permissions and whether another server is using the project port.",
                        "请检查应用是否完整、项目目录权限，以及项目端口是否已被其他服务占用。"))
        }
        task.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                guard let self = self, self.server === finished else { return }
                self.server = nil
                self.url = nil
                self.browser.isEnabled = false
                self.status.stringValue = label("Stopped · reopen the project", "已停止，请重新打开项目")
            }
        }
        do { try task.run() } catch { failed(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 100) { [weak self] in
            if self?.starting === task && task.isRunning { task.terminate() }
        }
        DispatchQueue.global().async {
            let data = pipe.fileHandleForReading.availableData
            let line = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async {
                guard let origin = URL(string: line), origin.scheme == "http", origin.host == "127.0.0.1",
                      origin.port != nil, task.isRunning else {
                    if task.isRunning { task.terminate() }
                    failed()
                    return
                }
                let previous = self.server
                self.server = task
                if previous?.isRunning == true { previous?.terminate() }
                self.starting = nil
                self.demo.isEnabled = true
                self.project.isEnabled = true
                self.selected = args
                self.browser.isEnabled = true
                self.status.stringValue = title + "  ·  127.0.0.1:" + String(origin.port!)
                self.url = URL(string: "/dev", relativeTo: origin)?.absoluteURL
                self.web.load(URLRequest(url: self.url!))
            }
        }
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let target = action.request.url
        let local = target?.scheme == "http" && target?.host == "127.0.0.1" && target?.port == url?.port
        decisionHandler(local ? .allow : .cancel)
    }

    @objc func addPlugin() {
        guard !installing else { return }
        let task = Process()
        task.executableURL = resources.appendingPathComponent("BuildFlow/plugins/buildflow/runtime/portable/bin/python3")
        task.arguments = ["-IB", resources.appendingPathComponent("install.py").path]
        task.currentDirectoryURL = resources
        task.standardError = FileHandle.nullDevice
        install.isEnabled = false
        installing = true
        install.title = label("Installing…","安装中…")
        task.terminationHandler = { finished in
            DispatchQueue.main.async { self.installResult(finished.terminationStatus) }
        }
        do { try task.run() } catch { installResult(12) }
    }

    private func installResult(_ result: Int32) {
        installing = false
        install.isEnabled = result != 0
        install.title = result == 0 ? label("Installed", "已安装") : label("Install Codex plugin","安装 Codex 插件")
        switch result {
        case 0:
            alert(label("BuildFlow is enabled","BuildFlow 已启用"),
                  label("Start a new Codex thread in your project and type $buildflow followed by your request.",
                        "在项目中新开 Codex 会话，输入 $buildflow 和你的需求。"))
        case 10:
            alert(label("Codex not found","未找到 Codex"),
                  label("Install Codex with local plugin support, then try again. The demo works independently.",
                        "请先安装支持本地插件的 Codex，再点击安装。看板演示可独立运行。"))
        case 11:
            alert(label("Existing installation","检测到已有安装"),
                  label("An existing BuildFlow source differs. It was left unchanged. Check the marketplace in Codex.",
                        "已有 BuildFlow 插件来源与当前安装包不同，已保留原配置。请在 Codex 中检查插件市场。"))
        default:
            alert(label("Could not verify installation","未能确认安装状态"),
                  label("Check Codex plugin support and folder permissions. Review the plugin in Codex before retrying.",
                        "请检查 Codex 的本地插件支持和目录权限，在 Codex 中核实安装状态后重试。"))
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        for t in [starting, server] where t?.isRunning == true { t?.terminate() }
    }
}

let app = NSApplication.shared
let delegate = Desktop()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
