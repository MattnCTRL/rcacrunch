// RCA Crunch for macOS: a native window around the local engine.
// The app starts the engine's server if it is not already running, shows the interface in a
// web view, and stops the server again when it quits.

import AppKit
import PDFKit
import UserNotifications
import WebKit

let port = Int(ProcessInfo.processInfo.environment["RCA_PORT"] ?? "") ?? 4477
let base = URL(string: "http://127.0.0.1:\(port)")!

/// A strip across the top of the window that behaves like a title bar: drag to move,
/// double-click to zoom or minimise, according to the system setting.
final class TitleStrip: NSView {
    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        if event.clickCount == 2 { AppDelegate.titleBarDoubleClick(window) } else { window.performDrag(with: event) }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var status: NSTextField!
    var server: Process?
    let defaults = UserDefaults.standard
    let handlers = ["saveFile", "drag", "zoomWindow", "notify", "badge", "copy", "exportPdf", "printReport", "reveal"]

    // The report being rendered off screen for PDF export or printing.
    var reportView: WKWebView?
    var reportFile: URL?
    var reportDone: ((URL?) -> Void)?

    /// Set when the app is run as `RCACrunch --export-pdf <investigation> <file>`: write the report and exit.
    var exportJob: (id: String, file: URL)?

    var projectPath: String { Bundle.main.object(forInfoDictionaryKey: "RCAProjectPath") as? String ?? FileManager.default.currentDirectoryPath }
    var logURL: URL {
        let dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/RCACrunch")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("server.log")
    }

    func applicationDidFinishLaunching(_ note: Notification) {
        if let job = exportJob { return exportHeadless(job.id, to: job.file) }
        buildMenu()
        buildWindow()
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        Task { await boot() }
    }

    static func titleBarDoubleClick(_ window: NSWindow) {
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window.performMiniaturize(nil)
        case "None": break
        default: window.performZoom(nil)
        }
    }

    // MARK: Window

    func buildWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1400, height: 880),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "RCA Crunch"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.minSize = NSSize(width: 900, height: 600)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.setFrameAutosaveName("RCACrunchMain")
        if !window.setFrameUsingName("RCACrunchMain") { window.center() }

        let config = WKWebViewConfiguration()
        config.userContentController.addUserScript(
            WKUserScript(source: "window.__RCA_NATIVE__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        handlers.forEach { config.userContentController.add(self, name: $0) }
        webView = WKWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.isHidden = true
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")
        let zoom = defaults.double(forKey: "pageZoom")
        webView.pageZoom = zoom > 0 ? zoom : 1

        status = NSTextField(labelWithString: "Starting the engine…")
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: 13)
        status.alignment = .center
        status.autoresizingMask = [.width, .minYMargin, .maxYMargin]

        let content = NSView(frame: NSRect(origin: .zero, size: window.frame.size))
        webView.frame = content.bounds
        status.frame = NSRect(x: 0, y: content.bounds.midY - 10, width: content.bounds.width, height: 20)
        let strip = TitleStrip(frame: NSRect(x: 0, y: content.bounds.height - 28, width: content.bounds.width, height: 28))
        strip.autoresizingMask = [.width, .minYMargin]
        content.addSubview(status)
        content.addSubview(webView)
        content.addSubview(strip)
        window.contentView = content
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: Engine server

    func healthy() async -> Bool {
        var req = URLRequest(url: base.appendingPathComponent("api/health"))
        req.timeoutInterval = 1.5
        guard let (_, res) = try? await URLSession.shared.data(for: req) else { return false }
        return (res as? HTTPURLResponse)?.statusCode == 200
    }

    @MainActor func boot() async {
        if await !healthy() {
            startServer()
            for _ in 0..<80 {
                try? await Task.sleep(nanoseconds: 250_000_000)
                if await healthy() { break }
            }
        }
        guard await healthy() else {
            status.stringValue = "The engine did not start. Choose View > Show Engine Log for details."
            return
        }
        webView.load(URLRequest(url: base))
        webView.isHidden = false
    }

    func startServer() {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-c", "exec node_modules/.bin/tsx --disable-warning=ExperimentalWarning src/server.ts"]
        p.currentDirectoryURL = URL(fileURLWithPath: projectPath)
        var env = ProcessInfo.processInfo.environment
        if let path = Bundle.main.object(forInfoDictionaryKey: "RCAPath") as? String { env["PATH"] = path }
        env["RCA_PORT"] = String(port)
        env["RCA_OWNER_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        p.environment = env
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        if let log = try? FileHandle(forWritingTo: logURL) {
            log.seekToEndOfFile()
            p.standardOutput = log
            p.standardError = log
        }
        do {
            try p.run()
            server = p
        } catch {
            status.stringValue = "Could not start the engine: \(error.localizedDescription)"
        }
    }

    func runningCount() -> Int {
        var count = 0
        let done = DispatchSemaphore(value: 0)
        var req = URLRequest(url: base.appendingPathComponent("api/investigations"))
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let data, let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
                count = rows.filter { ($0["status"] as? String) == "running" }.count
            }
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 2)
        return count
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard server != nil else { return .terminateNow }
        let n = runningCount()
        guard n > 0 else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = n == 1 ? "An investigation is still running." : "\(n) investigations are still running."
        alert.informativeText = "Quitting stops the engine. Findings so far are kept, but the investigation will not finish. Closing the window instead keeps it running."
        alert.addButton(withTitle: "Keep Running")
        alert.addButton(withTitle: "Quit Anyway")
        return alert.runModal() == .alertFirstButtonReturn ? .terminateCancel : .terminateNow
    }

    func applicationWillTerminate(_ note: Notification) {
        server?.terminate()
        NSApp.dockTile.badgeLabel = nil
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    // MARK: Messages from the interface

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = message.body as? [String: Any] ?? [:]
        switch message.name {
        case "drag":
            if let event = NSApp.currentEvent, event.type == .leftMouseDown || event.type == .leftMouseDragged {
                window.performDrag(with: event)
            }
        case "zoomWindow":
            AppDelegate.titleBarDoubleClick(window)
        case "saveFile":
            guard let name = body["name"] as? String, let text = body["text"] as? String else { return }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = name
            panel.beginSheetModal(for: window) { result in
                guard result == .OK, let url = panel.url else { return }
                do {
                    try text.write(to: url, atomically: true, encoding: .utf8)
                    self.toast("Saved \(url.lastPathComponent)")
                } catch {
                    self.fail("The report could not be saved.", error.localizedDescription)
                }
            }
        case "exportPdf":
            guard let id = body["id"] as? String else { return }
            exportPDF(id: id, name: body["name"] as? String ?? "rca-report.pdf")
        case "printReport":
            guard let id = body["id"] as? String else { return }
            printReport(id: id)
        case "reveal":
            guard let path = body["path"] as? String else { return }
            NSWorkspace.shared.open(URL(fileURLWithPath: path, isDirectory: true))
        case "copy":
            guard let text = body["text"] as? String else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        case "badge":
            let count = body["count"] as? Int ?? 0
            NSApp.dockTile.badgeLabel = count > 0 ? String(count) : nil
        case "notify":
            if !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
            let content = UNMutableNotificationContent()
            content.title = body["title"] as? String ?? "RCA Crunch"
            content.body = body["body"] as? String ?? ""
            content.sound = .default
            content.userInfo = ["id": body["id"] as? String ?? ""]
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        default:
            break
        }
    }

    // Show notifications only when the app is in the background; open the investigation when one is clicked.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler(NSApp.isActive ? [] : [.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.content.userInfo["id"] as? String ?? ""
        DispatchQueue.main.async {
            self.window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            if !id.isEmpty { self.send("open", id) }
        }
        completionHandler()
    }

    // MARK: Web view delegates

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.host != base.host, action.navigationType == .linkActivated {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    // MARK: Report document

    /// Renders a report without showing the app, for scripts: no window, no panels.
    func exportHeadless(_ id: String, to file: URL) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 816, height: 1056), styleMask: [.borderless], backing: .buffered, defer: false)
        Task { @MainActor in
            if await !healthy() {
                startServer()
                for _ in 0..<80 {
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    if await healthy() { break }
                }
            }
            renderReport(id: id) { pdf in
                var code: Int32 = 1
                if let pdf {
                    try? FileManager.default.removeItem(at: file)
                    if (try? FileManager.default.moveItem(at: pdf, to: file)) != nil {
                        print(file.path)
                        code = 0
                    }
                }
                if code != 0 { FileHandle.standardError.write("The report could not be created.\n".data(using: .utf8)!) }
                self.server?.terminate()
                exit(code)
            }
        }
    }

    func toast(_ message: String) {
        let text = message.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        webView.evaluateJavaScript("window.rcaToast && window.rcaToast('\(text)')")
    }

    func fail(_ message: String, _ detail: String = "") {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = message
        alert.informativeText = detail
        alert.beginSheetModal(for: window)
    }

    /// Loads the report page off screen and renders it to a paginated Letter PDF.
    func renderReport(id: String, then done: @escaping (URL?) -> Void) {
        guard reportView == nil else { return }
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 816, height: 1056))
        view.navigationDelegate = self
        window.contentView?.addSubview(view, positioned: .below, relativeTo: status)
        reportView = view
        reportDone = done
        view.load(URLRequest(url: base.appendingPathComponent("api/investigations/\(id)/report.html")))
    }

    func finishReport(_ url: URL?) {
        reportView?.removeFromSuperview()
        reportView = nil
        let done = reportDone
        reportDone = nil
        done?(url)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === reportView else { return }
        // Give fonts and layout a moment to settle before paginating.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.paginate(webView) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === reportView { finishReport(nil) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === reportView { finishReport(nil) }
    }

    func paginate(_ view: WKWebView) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("rca-\(UUID().uuidString).pdf")
        let info = NSPrintInfo()
        info.paperSize = NSSize(width: 612, height: 792)
        info.topMargin = 54
        info.bottomMargin = 62
        info.leftMargin = 54
        info.rightMargin = 54
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        info.jobDisposition = .save
        info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = file
        let op = view.printOperation(with: info)
        op.showsPrintPanel = false
        op.showsProgressPanel = false
        // Lay the page out at the printable width in CSS pixels (96 per inch), so that fitting it
        // to the paper leaves point sizes in the stylesheet at their true size.
        let scale: CGFloat = 96.0 / 72.0
        op.view?.frame = NSRect(x: 0, y: 0, width: (info.paperSize.width - info.leftMargin - info.rightMargin) * scale,
                                height: (info.paperSize.height - info.topMargin - info.bottomMargin) * scale)
        reportFile = file
        op.runModal(for: window, delegate: self, didRun: #selector(paginated(_:success:contextInfo:)), contextInfo: nil)
    }

    @objc func paginated(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        // The print system reports back on its own thread.
        DispatchQueue.main.async {
            guard success, let file = self.reportFile, let doc = PDFDocument(url: file) else { return self.finishReport(nil) }
            let title = self.reportView?.title ?? ""
            self.finishReport(self.addFooters(to: doc, title: title))
            try? FileManager.default.removeItem(at: file)
        }
    }

    /// Redraws each page with a running footer: the brand, the report title and the page number.
    func addFooters(to doc: PDFDocument, title: String) -> URL? {
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("rca-\(UUID().uuidString).pdf")
        var box = CGRect(x: 0, y: 0, width: 612, height: 792)
        guard let ctx = CGContext(out as CFURL, mediaBox: &box, nil) else { return nil }
        let grey = NSColor(white: 0.48, alpha: 1)
        let small: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 7.5), .foregroundColor: grey]
        let brand = NSMutableAttributedString(string: "RCA Crunch", attributes: [.font: NSFont.systemFont(ofSize: 7.5, weight: .bold), .foregroundColor: NSColor(white: 0.1, alpha: 1)])
        brand.append(NSAttributedString(string: "  by Nublear", attributes: small))
        let count = doc.pageCount
        for index in 0..<count {
            guard let page = doc.page(at: index) else { continue }
            var bounds = page.bounds(for: .mediaBox)
            ctx.beginPage(mediaBox: &bounds)
            page.draw(with: .mediaBox, to: ctx)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
            NSColor(white: 0.85, alpha: 1).setFill()
            NSRect(x: 54, y: 40, width: bounds.width - 108, height: 0.5).fill()
            brand.draw(at: NSPoint(x: 54, y: 26))
            let number = NSAttributedString(string: "Page \(index + 1) of \(count)", attributes: small)
            number.draw(at: NSPoint(x: bounds.width - 54 - number.size().width, y: 26))
            if index > 0 {
                let middle = NSAttributedString(string: title, attributes: small)
                let width = min(middle.size().width, 300)
                middle.draw(with: NSRect(x: (bounds.width - width) / 2, y: 24, width: width, height: 12), options: [.truncatesLastVisibleLine, .usesLineFragmentOrigin])
            }
            NSGraphicsContext.restoreGraphicsState()
            ctx.endPage()
        }
        ctx.closePDF()

        // Redrawing drops link annotations, so carry them across.
        guard let stamped = PDFDocument(url: out) else { return out }
        for index in 0..<count {
            guard let from = doc.page(at: index), let to = stamped.page(at: index) else { continue }
            for note in from.annotations where note.type == "Link" {
                from.removeAnnotation(note)
                to.addAnnotation(note)
            }
        }
        stamped.documentAttributes = [PDFDocumentAttribute.titleAttribute: title, PDFDocumentAttribute.creatorAttribute: "RCA Crunch by Nublear"]
        stamped.write(to: out)
        return out
    }

    func exportPDF(id: String, name: String) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.allowedContentTypes = [.pdf]
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let target = panel.url else { return }
            self.toast("Preparing the report…")
            self.renderReport(id: id) { file in
                guard let file else { return self.fail("The report could not be created.") }
                do {
                    _ = try FileManager.default.replaceItemAt(target, withItemAt: file)
                    self.toast("Saved \(target.lastPathComponent)")
                    NSWorkspace.shared.open(target)
                } catch {
                    self.fail("The report could not be saved.", error.localizedDescription)
                }
            }
        }
    }

    func printReport(id: String) {
        toast("Preparing the report…")
        renderReport(id: id) { file in
            guard let file, let doc = PDFDocument(url: file),
                  let op = doc.printOperation(for: NSPrintInfo.shared, scalingMode: .pageScaleNone, autoRotate: false)
            else { return self.fail("The report could not be created.") }
            op.runModal(for: self.window, delegate: nil, didRun: nil, contextInfo: nil)
        }
    }

    // MARK: Menu actions

    func send(_ name: String, _ arg: String = "") {
        window.makeKeyAndOrderFront(nil)
        webView.evaluateJavaScript("window.rcaCommand && window.rcaCommand('\(name)', '\(arg)')")
    }

    @objc func command(_ sender: NSMenuItem) {
        let parts = (sender.representedObject as? String ?? "").split(separator: ":", maxSplits: 1).map(String.init)
        if let name = parts.first { send(name, parts.count > 1 ? parts[1] : "") }
    }

    @objc func reload() { webView.reload() }
    @objc func showLog() { NSWorkspace.shared.open(logURL) }
    func setZoom(_ value: Double) {
        let z = min(1.6, max(0.7, value))
        webView.pageZoom = z
        defaults.set(z, forKey: "pageZoom")
    }
    @objc func zoomIn() { setZoom(webView.pageZoom + 0.1) }
    @objc func zoomOut() { setZoom(webView.pageZoom - 0.1) }
    @objc func zoomReset() { setZoom(1) }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let item = NSMenuItem()
            let sub = NSMenu(title: title)
            items.forEach { sub.addItem($0) }
            item.submenu = sub
            main.addItem(item)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            return i
        }
        // An item that is handled by the interface.
        func ui(_ title: String, _ name: String, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = item(title, #selector(command(_:)), key, mods)
            i.target = self
            i.representedObject = name
            return i
        }
        menu("RCA Crunch", [
            item("About RCA Crunch", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            ui("Settings…", "settings", ","),
            .separator(),
            item("Hide RCA Crunch", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Quit RCA Crunch", #selector(NSApplication.terminate(_:)), "q"),
        ])
        menu("File", [
            ui("New Investigation", "new", "n"),
            .separator(),
            ui("Export as PDF…", "export", "e"),
            ui("Export as Markdown…", "exportMd", "e", [.command, .shift]),
            ui("Print Report…", "print", "p"),
            .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            ui("Search Investigations", "search", "f"),
        ])
        menu("View", [
            ui("Findings", "tab:1", "1"),
            ui("Causal Map", "tab:2", "2"),
            ui("Matrix", "tab:3", "3"),
            ui("Evidence", "tab:4", "4"),
            ui("Activity", "tab:5", "5"),
            ui("Report", "tab:6", "6"),
            .separator(),
            ui("Show or Hide Sidebar", "sidebar", "s", [.command, .control]),
            ui("Show or Hide Inspector", "inspector", "i", [.command, .option]),
            ui("Command Palette…", "palette", "k"),
            .separator(),
            item("Actual Size", #selector(zoomReset), "0"),
            item("Zoom In", #selector(zoomIn), "+"),
            item("Zoom Out", #selector(zoomOut), "-"),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
            .separator(),
            item("Reload", #selector(reload), "r"),
            item("Show Engine Log", #selector(showLog)),
        ])
        menu("Go", [
            ui("Back", "back", "["),
            ui("Forward", "forward", "]"),
        ])
        menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
let arguments = CommandLine.arguments
if let flag = arguments.firstIndex(of: "--export-pdf"), arguments.count > flag + 2 {
    delegate.exportJob = (arguments[flag + 1], URL(fileURLWithPath: arguments[flag + 2]))
    app.setActivationPolicy(.accessory)
} else {
    app.setActivationPolicy(.regular)
}
app.run()
