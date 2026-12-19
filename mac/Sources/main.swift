import Cocoa
import WebKit
import UniformTypeIdentifiers

// Gemeinsame Mac-Hülle für Pressfertig und Nur MP3.
// Oberfläche und DDP-Kern liegen in web/. Hier stecken Dateizugriff, Dialoge, Menüs und Ziehen aus dem Finder.

let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Pressfertig"
let onlyMP3 = appName == "Nur MP3"
let burgundy = NSColor(srgbRed: 0x5E / 255.0, green: 0x1A / 255.0, blue: 0x2B / 255.0, alpha: 1)

struct FileError: LocalizedError { let text: String; var errorDescription: String? { text } }

func readBytes(_ path: String, _ off: UInt64, _ len: Int) throws -> Data {
    let h = try FileHandle(forReadingFrom: URL(fileURLWithPath: path))
    defer { try? h.close() }
    try h.seek(toOffset: off)
    var out = Data()
    while out.count < len { // kurze Leseergebnisse (Netzlaufwerke) auffüllen
        guard let d = try h.read(upToCount: len - out.count), !d.isEmpty else { break }
        out.append(d)
    }
    return out
}

func writeBytes(_ path: String, _ off: UInt64, _ data: Data) throws {
    let url = URL(fileURLWithPath: path)
    if off == 0 { try data.write(to: url); return }
    let h = try FileHandle(forWritingTo: url)
    defer { try? h.close() }
    try h.seek(toOffset: off)
    try h.write(contentsOf: data)
}

// Liefert die Oberfläche und reicht große Audioblöcke direkt durch.
final class FileScheme: NSObject, WKURLSchemeHandler {
    private var active = Set<ObjectIdentifier>()
    private let queue = DispatchQueue(label: "dateien", qos: .userInitiated)

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        active.insert(id)
        guard let url = task.request.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        var q: [String: String] = [:]
        parts.queryItems?.forEach { q[$0.name] = $0.value }
        let body = task.request.httpBody ?? task.request.httpBodyStream.map(FileScheme.drain)
        queue.async {
            var status = 200, mime = "application/octet-stream", data = Data()
            do {
                switch parts.path {
                case "/read":
                    data = try readBytes(q["path"] ?? "", UInt64(q["off"] ?? "") ?? 0, Int(q["len"] ?? "") ?? 0)
                case "/pcm": data = try Decoder.next(q["id"] ?? "")
                case "/write":
                    if let b = body, b.count == Int(q["len"] ?? "") { try writeBytes(q["path"] ?? "", UInt64(q["off"] ?? "") ?? 0, b) } else { status = 422 }
                default:
                    let name = url.lastPathComponent
                    guard let f = Bundle.main.resourceURL?.appendingPathComponent("web/" + name) else { throw FileError(text: "fehlt") }
                    data = try Data(contentsOf: f)
                    mime = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "wasm": "application/wasm"][f.pathExtension] ?? mime
                }
            } catch { status = 500; data = Data(error.localizedDescription.utf8) }
            let head = ["Content-Type": mime, "Content-Length": String(data.count), "Cache-Control": "no-store"]
            DispatchQueue.main.async {
                guard self.active.remove(id) != nil, let r = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: head) else { return }
                task.didReceive(r); task.didReceive(data); task.didFinish()
            }
        }
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { active.remove(ObjectIdentifier(task)) }

    private static func drain(_ s: InputStream) -> Data {
        s.open(); defer { s.close() }
        var out = Data(), buf = [UInt8](repeating: 0, count: 1 << 16)
        while true { let n = s.read(&buf, maxLength: buf.count); if n <= 0 { break }; out.append(buf, count: n) }
        return out
    }
}

// Dateien aus dem Finder annehmen; alles andere (Titel umsortieren) bleibt bei der Oberfläche.
final class DropWebView: WKWebView {
    var onDrop: (([String]) -> Void)?
    private func files(_ i: NSDraggingInfo) -> [String] {
        (i.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []).map { $0.path }
    }
    override func draggingEntered(_ s: NSDraggingInfo) -> NSDragOperation { files(s).isEmpty ? super.draggingEntered(s) : .copy }
    override func draggingUpdated(_ s: NSDraggingInfo) -> NSDragOperation { files(s).isEmpty ? super.draggingUpdated(s) : .copy }
    override func prepareForDragOperation(_ s: NSDraggingInfo) -> Bool { files(s).isEmpty ? super.prepareForDragOperation(s) : true }
    override func performDragOperation(_ s: NSDraggingInfo) -> Bool {
        let f = files(s); if f.isEmpty { return super.performDragOperation(s) }
        onDrop?(f); return true
    }
    override func concludeDragOperation(_ s: NSDraggingInfo?) { if let s = s, files(s).isEmpty { super.concludeDragOperation(s) } }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    var window: NSWindow!
    var web: DropWebView!
    let scheme = FileScheme()
    var ready = false, busy = false
    var pending: [String] = []
    var made = Set<String>() // nur selbst angelegte Ordner dürfen wieder gelöscht werden
    var activity: NSObjectProtocol?
    let files = DispatchQueue(label: "befehle", qos: .userInitiated)

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(scheme, forURLScheme: "pressfertig")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bridge")
        config.mediaTypesRequiringUserActionForPlayback = []

        web = DropWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.onDrop = { [weak self] p in self?.emit(["type": "drop", "paths": p]) }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = appName
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = burgundy
        window.minSize = NSSize(width: 880, height: 560)
        window.contentView = web
        window.delegate = self
        window.setFrameAutosaveName(appName + "Hauptfenster")
        if !window.setFrameUsingName(appName + "Hauptfenster") { window.center() }
        window.makeKeyAndOrderFront(nil)
        web.load(URLRequest(url: URL(string: "pressfertig://app/index.html")!))
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply { mayClose() ? .terminateNow : .terminateCancel }
    func windowShouldClose(_ w: NSWindow) -> Bool { if mayClose() { busy = false; return true }; return false }
    private func mayClose() -> Bool {
        if !busy { return true }
        let a = NSAlert(); a.messageText = appName + " arbeitet noch."
        a.informativeText = "Wenn du jetzt beendest, bleibt ein unvollständiger Ordner zurück."
        a.addButton(withTitle: "Weiterarbeiten"); a.addButton(withTitle: "Trotzdem beenden")
        return a.runModal() == .alertSecondButtonReturn
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        let p = urls.filter { $0.isFileURL }.map { $0.path }
        if ready { emit(["type": "open", "paths": p]) } else { pending.append(contentsOf: p) }
    }

    // MARK: Befehle aus der Oberfläche

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let o = m.body as? [String: Any], let cmd = o["cmd"] as? String else { reply(nil, "Unbekannt"); return }
        let path = o["path"] as? String ?? ""
        switch cmd {
        case "ready":
            ready = true
            var r: [String: Any] = ["open": pending]; pending = []
            let a = CommandLine.arguments
            if let i = a.firstIndex(of: "--selbsttest"), i + 1 < a.count { r["selftest"] = a[i + 1] }
            reply(r, nil)
        case "busy":
            busy = o["on"] as? Bool ?? false
            if busy, activity == nil { activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated], reason: "Musik wird bearbeitet") }
            if !busy, let x = activity { ProcessInfo.processInfo.endActivity(x); activity = nil }
            reply(nil, nil)
        case "pick": pick(o["kind"] as? String ?? "", o["message"] as? String, reply)
        case "save": saveText(o["text"] as? String ?? "", o["name"] as? String ?? "Protokoll.txt", reply)
        case "reveal": NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)]); reply(nil, nil)
        case "snapshot":
            web.takeSnapshot(with: nil) { img, e in
                if let t = img?.tiffRepresentation, let b = NSBitmapImageRep(data: t), let d = b.representation(using: .png, properties: [:]) { try? d.write(to: URL(fileURLWithPath: path)) }
                reply(nil, e?.localizedDescription)
            }
        case "finish":
            guard CommandLine.arguments.contains("--selbsttest") else { reply(nil, "Nur im Selbsttest"); return }
            try? (o["text"] as? String ?? "").write(toFile: path, atomically: true, encoding: .utf8)
            exit(Int32(o["code"] as? Int ?? 1))
        default:
            let made = self.made
            files.async {
                var value: Any?, err: String?
                let fm = FileManager.default
                do {
                    switch cmd {
                    case "size":
                        let a = try fm.attributesOfItem(atPath: URL(fileURLWithPath: path).resolvingSymlinksInPath().path)
                        value = (a[.size] as? NSNumber)?.doubleValue ?? 0
                    case "list":
                        value = try fm.contentsOfDirectory(atPath: path).filter { !$0.hasPrefix(".") }.sorted().map { n -> [String: Any] in
                            var d: ObjCBool = false; fm.fileExists(atPath: path + "/" + n, isDirectory: &d); return ["name": n.precomposedStringWithCanonicalMapping, "dir": d.boolValue]
                        }
                    case "exists": value = fm.fileExists(atPath: path)
                    case "mkdir": try fm.createDirectory(atPath: path, withIntermediateDirectories: false)
                    case "remove":
                        guard !path.contains("/../"), made.contains(where: { path == $0 || path.hasPrefix($0 + "/") }) else { throw FileError(text: "Das wurde nicht von diesem Programm angelegt.") }
                        try fm.removeItem(atPath: path)
                    case "audio.info": value = try Decoder.info(path)
                    case "audio.open": value = try Decoder.open(path)
                    case "audio.close": Decoder.close(o["id"] as? String ?? "")
                    case "write64":
                        guard let d = Data(base64Encoded: o["data"] as? String ?? "") else { throw FileError(text: "Daten beschädigt") }
                        try writeBytes(path, UInt64((o["off"] as? NSNumber)?.int64Value ?? 0), d)
                    default: throw FileError(text: "Unbekannter Befehl " + cmd)
                    }
                } catch { err = error.localizedDescription }
                DispatchQueue.main.async {
                    if cmd == "mkdir", err == nil { self.made.insert(path) }
                    if cmd == "remove", err == nil { self.made.remove(path) }
                    reply(value, err)
                }
            }
        }
    }

    func emit(_ msg: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: msg), let js = String(data: d, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.onNative&&window.onNative(\(js))", completionHandler: nil)
    }

    private func pick(_ kind: String, _ message: String?, _ reply: @escaping (Any?, String?) -> Void) {
        let p = NSOpenPanel()
        p.canChooseFiles = ["audio", "image", "media"].contains(kind)
        p.canChooseDirectories = kind == "media" || kind == "ddp" || kind == "target"
        p.allowsMultipleSelection = kind == "audio" || kind == "media"
        p.canCreateDirectories = kind == "target"
        switch kind {
        case "audio":
            p.allowedContentTypes = [.wav, .aiff] + ["aifc", "bwf"].compactMap { UTType(filenameExtension: $0) }
            p.message = "Fertig gemasterte Titel wählen (WAV oder AIFF)"; p.prompt = "Hinzufügen"
        case "media": p.message = "Musikdateien, Ordner oder DDPs wählen, auch mehrere"; p.prompt = "Hinzufügen"
        case "image": p.allowedContentTypes = [.jpeg, .png]; p.message = "Coverbild wählen"; p.prompt = "Wählen"
        case "ddp": p.message = "Den Ordner wählen, in dem DDPID und DDPMS liegen"; p.prompt = "Öffnen"
        default: p.message = message ?? "Zielordner wählen"; p.prompt = "Hier speichern"
        }
        p.beginSheetModal(for: window) { r in reply(r == .OK ? p.urls.map { $0.path } : [String](), nil) }
    }

    private func saveText(_ text: String, _ name: String, _ reply: @escaping (Any?, String?) -> Void) {
        let p = NSSavePanel()
        p.allowedContentTypes = [.plainText]; p.nameFieldStringValue = name
        p.beginSheetModal(for: window) { r in
            guard r == .OK, let u = p.url else { reply(false, nil); return }
            do { try text.write(to: u, atomically: true, encoding: .utf8); reply(true, nil) } catch { reply(nil, error.localizedDescription) }
        }
    }

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        done(a.request.url?.scheme == "pressfertig" ? .allow : .cancel)
    }

    @objc func addAudio(_ s: Any?) { emit(["type": "menu", "what": "add"]) }
    @objc func openDDP(_ s: Any?) { emit(["type": "menu", "what": "ddp"]) }

    private func buildMenu() {
        let main = NSMenu()
        func sub(_ title: String) -> NSMenu { let i = NSMenuItem(), m = NSMenu(title: title); i.submenu = m; main.addItem(i); return m }
        let a = sub(appName)
        a.addItem(withTitle: "Über \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        a.addItem(.separator())
        a.addItem(withTitle: "\(appName) ausblenden", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        a.addItem(.separator())
        a.addItem(withTitle: "\(appName) beenden", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let f = sub("Ablage")
        if onlyMP3 {
            f.addItem(withTitle: "Musik hinzufügen …", action: #selector(addAudio(_:)), keyEquivalent: "o").target = self
        } else {
            f.addItem(withTitle: "DDP öffnen …", action: #selector(openDDP(_:)), keyEquivalent: "o").target = self
            f.addItem(withTitle: "Audiodateien hinzufügen …", action: #selector(addAudio(_:)), keyEquivalent: "i").target = self
        }
        let e = sub("Bearbeiten")
        e.addItem(withTitle: "Widerrufen", action: Selector(("undo:")), keyEquivalent: "z")
        e.addItem(withTitle: "Wiederholen", action: Selector(("redo:")), keyEquivalent: "Z")
        e.addItem(.separator())
        e.addItem(withTitle: "Ausschneiden", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        e.addItem(withTitle: "Kopieren", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        e.addItem(withTitle: "Einsetzen", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        e.addItem(withTitle: "Alles auswählen", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let w = sub("Fenster")
        w.addItem(withTitle: "Im Dock ablegen", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        w.addItem(withTitle: "Zoomen", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        w.addItem(withTitle: "Fenster schließen", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = w
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
