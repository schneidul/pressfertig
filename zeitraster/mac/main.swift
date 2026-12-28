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

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, NSDraggingSource {
    var window: NSWindow!
    var web: WKWebView!
    private var lastMouse: NSEvent?
    private var dragDone: ((Any?, String?) -> Void)?
    private let clips = FileManager.default.temporaryDirectory.appendingPathComponent("Zeitraster-Auszug", isDirectory: true)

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
        NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged]) { [weak self] e in
            if e.window === self?.window { self?.lastMouse = e }
            return e
        }
        web.load(URLRequest(url: URL(string: "zeitraster://app/index.html")!))
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { true }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let o = m.body as? [String: Any], let cmd = o["cmd"] as? String else { reply(nil, "Unbekannt"); return }
        switch cmd {
        case "ready":
            var r: [String: Any] = [:]
            if let t = testDir { r["selftest"] = t; r["cpu"] = ProcessInfo.processInfo.environment["ZR_CPU"] == "1"; r["zieh"] = ProcessInfo.processInfo.environment["ZR_ZIEH"] == "1" }
            reply(r, nil)
        case "save":
            guard let d = Data(base64Encoded: o["data"] as? String ?? "") else { reply(nil, "Daten beschädigt"); return }
            let name = (o["name"] as? String ?? "Analyse").replacingOccurrences(of: "/", with: "-")
            let write: (URL) -> Void = { u in do { try d.write(to: u); reply(true, nil) } catch { reply(nil, error.localizedDescription) } }
            if let t = testDir { write(URL(fileURLWithPath: t).appendingPathComponent(name)); return }
            let p = NSSavePanel(); p.nameFieldStringValue = name; p.canCreateDirectories = true
            p.beginSheetModal(for: window) { r in if r == .OK, let u = p.url { write(u) } else { reply(false, nil) } }
        case "stage": // Auszug bereitlegen, damit er sofort gezogen werden kann
            guard let d = Data(base64Encoded: o["data"] as? String ?? "") else { reply(nil, "Daten beschädigt"); return }
            let name = (o["name"] as? String ?? "Auszug").replacingOccurrences(of: "/", with: "-")
            let dir = clips.appendingPathComponent(UUID().uuidString, isDirectory: true), u = dir.appendingPathComponent(name)
            do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true); try d.write(to: u); reply(u.path, nil) } catch { reply(nil, error.localizedDescription) }
        case "desk":
            guard let u = staged(o["path"]) else { reply(nil, "Datei nicht gefunden"); return }
            let fm = FileManager.default
            let desk = testDir.map { URL(fileURLWithPath: $0) } ?? fm.urls(for: .desktopDirectory, in: .userDomainMask)[0]
            let base = u.deletingPathExtension().lastPathComponent
            var to = desk.appendingPathComponent(u.lastPathComponent), n = 2
            while fm.fileExists(atPath: to.path) { to = desk.appendingPathComponent("\(base) \(n).\(u.pathExtension)"); n += 1 }
            do { try fm.copyItem(at: u, to: to); reply(to.lastPathComponent, nil) } catch { reply(nil, "Der Schreibtisch ist nicht erreichbar: \(error.localizedDescription)") }
        case "drag":
            guard let u = staged(o["path"]) else { reply(nil, "Datei nicht gefunden"); return }
            guard dragDone == nil, NSEvent.pressedMouseButtons & 1 == 1, let e = lastMouse else { reply(false, nil); return }
            dragDone = reply
            _ = drag(u, e)
        case "dragtest":
            guard testDir != nil, let u = staged(o["path"]),
                  let e = NSEvent.mouseEvent(with: .leftMouseDragged, location: NSPoint(x: 200, y: 200), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                             windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else { reply(nil, "Nur im Selbsttest"); return }
            let s = drag(u, e)
            reply((s.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first?.path, nil)
        case "snapshot":
            guard testDir != nil, let path = o["path"] as? String else { reply(nil, "Nur im Selbsttest"); return }
            web.takeSnapshot(with: nil) { img, e in
                if let t = img?.tiffRepresentation, let b = NSBitmapImageRep(data: t), let d = b.representation(using: .png, properties: [:]) { try? d.write(to: URL(fileURLWithPath: path)) }
                reply(nil, e?.localizedDescription)
            }
        case "menu":
            guard testDir != nil else { reply(nil, "Nur im Selbsttest"); return }
            switch o["item"] as? String { case "copy": copyPart(nil); case "cut": cutPart(nil); default: pastePart(nil) }
            reply(true, nil)
        case "klein":
            guard testDir != nil, let s = NSScreen.main?.visibleFrame else { reply(nil, "Nur im Selbsttest"); return }
            window.setFrame(NSRect(x: s.minX, y: s.maxY - 600, width: 760, height: 600), display: true); reply(true, nil)
        case "pos":
            guard let t = testDir, let x = o["x"] as? Double, let y = o["y"] as? Double, let h = NSScreen.screens.first?.frame.height else { reply(nil, "Nur im Selbsttest"); return }
            let p = window.convertPoint(toScreen: web.convert(NSPoint(x: x, y: web.isFlipped ? y : web.bounds.height - y), to: nil))
            try? "\(p.x) \(h - p.y)".write(toFile: t + "/pos.txt", atomically: true, encoding: .utf8); reply(true, nil)
        case "log":
            if testDir != nil { print(o["text"] as? String ?? ""); fflush(stdout) }
            reply(true, nil)
        case "finish":
            guard let t = testDir else { reply(nil, "Nur im Selbsttest"); return }
            let s = o["text"] as? String ?? ""
            try? s.write(toFile: t + "/ergebnis.txt", atomically: true, encoding: .utf8)
            exit(s.contains("ALLES OK") ? 0 : 1)
        default: reply(nil, "Unbekannt")
        }
    }

    private func staged(_ p: Any?) -> URL? {
        guard let p = p as? String else { return nil }
        let u = URL(fileURLWithPath: p).standardizedFileURL
        return u.path.hasPrefix(clips.standardizedFileURL.path + "/") && FileManager.default.fileExists(atPath: u.path) ? u : nil
    }
    private func drag(_ u: URL, _ e: NSEvent) -> NSDraggingSession {
        let i = NSDraggingItem(pasteboardWriter: u as NSURL), p = web.convert(e.locationInWindow, from: nil)
        let icon = NSWorkspace.shared.icon(forFile: u.path)
        i.setDraggingFrame(NSRect(x: p.x - 24, y: p.y - 24, width: 48, height: 48), contents: icon)
        let s = web.beginDraggingSession(with: [i], event: e, source: self)
        s.animatesToStartingPositionsOnCancelOrFail = true
        return s
    }
    // Kopieren nach draußen; im eigenen Fenster fallen lassen tut nichts.
    func draggingSession(_ s: NSDraggingSession, sourceOperationMaskFor c: NSDraggingContext) -> NSDragOperation { c == .outsideApplication ? .copy : [] }
    func draggingSession(_ s: NSDraggingSession, endedAt p: NSPoint, operation: NSDragOperation) {
        // Die Oberfläche hat das Loslassen nicht mitbekommen: nachreichen.
        if let e = NSEvent.mouseEvent(with: .leftMouseUp, location: window.convertPoint(fromScreen: p), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                      windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 0) { web.mouseUp(with: e) }
        let done = dragDone; dragDone = nil
        done?(operation != [], nil)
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

    // Bearbeiten-Menü: erst die Zeitleiste fragen; in Textfeldern und Dialogen gilt das normale Verhalten.
    private func edit(_ what: String, _ native: Selector) {
        guard NSApp.keyWindow === window || testDir != nil, window.attachedSheet == nil else { NSApp.sendAction(native, to: nil, from: nil); return }
        web.evaluateJavaScript("window.zrEdit ? window.zrEdit('\(what)') : false") { r, _ in
            if (r as? Bool) != true { NSApp.sendAction(native, to: nil, from: nil) }
        }
    }
    @objc func cutPart(_ s: Any?) { edit("cut", #selector(NSText.cut(_:))) }
    @objc func copyPart(_ s: Any?) { edit("copy", #selector(NSText.copy(_:))) }
    @objc func pastePart(_ s: Any?) { edit("paste", #selector(NSText.paste(_:))) }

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
        e.addItem(withTitle: "Ausschneiden", action: #selector(cutPart(_:)), keyEquivalent: "x").target = self
        e.addItem(withTitle: "Kopieren", action: #selector(copyPart(_:)), keyEquivalent: "c").target = self
        e.addItem(withTitle: "Einsetzen", action: #selector(pastePart(_:)), keyEquivalent: "v").target = self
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
