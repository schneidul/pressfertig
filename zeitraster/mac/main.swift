import Cocoa
import WebKit

// Mac-Hülle für Zeitraster. Die Analyse selbst liegt in web/ und läuft ganz ohne Internet.

let args = CommandLine.arguments
let testDir: String? = args.firstIndex(of: "--selbsttest").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }

final class AppFiles: NSObject, WKURLSchemeHandler {
    func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let root = Bundle.main.resourceURL?.appendingPathComponent("web").standardizedFileURL else { return }
        let f = root.appendingPathComponent(url.path).standardizedFileURL
        guard f.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: f) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let mime = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
                    "json": "application/json", "txt": "text/plain", "woff2": "font/woff2"][f.pathExtension] ?? "application/octet-stream"
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": mime, "Content-Length": String(data.count)])!)
        task.didReceive(data); task.didFinish()
    }
    func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    var window: NSWindow!
    var web: WKWebView!

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(AppFiles(), forURLScheme: "zeitraster")
        c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bridge")
        c.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self; web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Zeitraster"
        window.minSize = NSSize(width: 760, height: 560)
        window.contentView = web
        window.setFrameAutosaveName("Zeitraster")
        if !window.setFrameUsingName("Zeitraster") { window.center() }
        window.makeKeyAndOrderFront(nil)
        web.load(URLRequest(url: URL(string: "zeitraster://app/index.html")!))
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let o = m.body as? [String: Any], let cmd = o["cmd"] as? String else { reply(nil, "Unbekannt"); return }
        switch cmd {
        case "ready":
            var r: [String: Any] = [:]
            if let t = testDir { r["selftest"] = t }
            reply(r, nil)
        case "save":
            guard let d = Data(base64Encoded: o["data"] as? String ?? "") else { reply(nil, "Daten beschädigt"); return }
            let name = (o["name"] as? String ?? "Analyse").replacingOccurrences(of: "/", with: "-")
            let write: (URL) -> Void = { u in do { try d.write(to: u); reply(true, nil) } catch { reply(nil, error.localizedDescription) } }
            if let t = testDir { write(URL(fileURLWithPath: t).appendingPathComponent(name)); return }
            let p = NSSavePanel(); p.nameFieldStringValue = name; p.canCreateDirectories = true
            p.beginSheetModal(for: window) { r in if r == .OK, let u = p.url { write(u) } else { reply(false, nil) } }
        case "snapshot":
            guard testDir != nil, let path = o["path"] as? String else { reply(nil, "Nur im Selbsttest"); return }
            web.takeSnapshot(with: nil) { img, e in
                if let t = img?.tiffRepresentation, let b = NSBitmapImageRep(data: t), let d = b.representation(using: .png, properties: [:]) { try? d.write(to: URL(fileURLWithPath: path)) }
                reply(nil, e?.localizedDescription)
            }
        case "finish":
            guard let t = testDir else { reply(nil, "Nur im Selbsttest"); return }
            let s = o["text"] as? String ?? ""
            try? s.write(toFile: t + "/ergebnis.txt", atomically: true, encoding: .utf8)
            exit(s.contains("ALLES OK") ? 0 : 1)
        default: reply(nil, "Unbekannt")
        }
    }

    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = false; o.canChooseDirectories = false
        o.message = "WAV, MP3, MIDI oder ein gespeichertes Zeitraster-Projekt wählen"
        o.beginSheetModal(for: window) { r in done(r == .OK ? o.urls : nil) }
    }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        done(a.request.url?.scheme == "zeitraster" ? .allow : .cancel)
    }

    private func emit(_ what: String) { web.evaluateJavaScript("window.onNative({what:'\(what)'})", completionHandler: nil) }
    @objc func openFile(_ s: Any?) { emit("open") }
    @objc func saveProject(_ s: Any?) { emit("save") }

    private func buildMenu() {
        let main = NSMenu()
        func sub(_ t: String) -> NSMenu { let i = NSMenuItem(), m = NSMenu(title: t); i.submenu = m; main.addItem(i); return m }
        let a = sub("Zeitraster")
        a.addItem(withTitle: "Über Zeitraster", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        a.addItem(.separator())
        a.addItem(withTitle: "Zeitraster ausblenden", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        a.addItem(withTitle: "Zeitraster beenden", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let f = sub("Ablage")
        f.addItem(withTitle: "Öffnen …", action: #selector(openFile(_:)), keyEquivalent: "o").target = self
        f.addItem(withTitle: "Projekt sichern …", action: #selector(saveProject(_:)), keyEquivalent: "s").target = self
        let e = sub("Bearbeiten") // ⌘Z behandelt die Oberfläche selbst
        e.addItem(withTitle: "Ausschneiden", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        e.addItem(withTitle: "Kopieren", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        e.addItem(withTitle: "Einsetzen", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        e.addItem(withTitle: "Alles auswählen", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let w = sub("Fenster")
        w.addItem(withTitle: "Im Dock ablegen", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        w.addItem(withTitle: "Fenster schließen", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = w; NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
