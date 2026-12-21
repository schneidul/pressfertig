import SwiftUI
import AppKit
import AVFoundation
import UniformTypeIdentifiers

let BD = Color(red: 0x5E / 255, green: 0x1A / 255, blue: 0x2B / 255)
let AC = Color(red: 0xC9 / 255, green: 0x56 / 255, blue: 0x6E / 255)
let HG = Color(red: 0xF6 / 255, green: 0xEF / 255, blue: 0xEC / 255)
let PAPIER = Color(red: 1, green: 0xFD / 255, blue: 0xFB / 255)
let TINTE = Color(red: 0x2B / 255, green: 0x1A / 255, blue: 0x1E / 255)
let MATT = Color(red: 0x75 / 255, green: 0x59 / 255, blue: 0x5F / 255)
let LINIE = Color(red: 0xE8 / 255, green: 0xDA / 255, blue: 0xD6 / 255)
let GUT = Color(red: 0x2E / 255, green: 0x7D / 255, blue: 0x4F / 255)
let ROT = Color(red: 0xB3 / 255, green: 0x26 / 255, blue: 0x1E / 255)

let VIDEO_ENDUNGEN: Set<String> = ["mov", "mp4", "m4v", "3gp", "3g2", "qt", "mkv", "avi", "webm", "mts", "m2ts", "wmv", "flv", "mpg", "mpeg"]

func mb(_ b: Int64) -> String { let f = ByteCountFormatter(); f.countStyle = .file; f.locale = Locale(identifier: "de_DE"); return f.string(fromByteCount: b) }
func zeit(_ s: Double) -> String {
    let t = Int(s.rounded()); return t >= 3600 ? String(format: "%d:%02d:%02d", t / 3600, t / 60 % 60, t % 60) : String(format: "%d:%02d", t / 60, t % 60)
}

enum Stand: Equatable { case wartet, laeuft, fertig, schonKlein, abgebrochen, fehler(String) }

struct Eintrag: Identifiable {
    let id = UUID()
    let url: URL
    var analyse: Analyse?
    var stand: Stand = .wartet
    var fortschritt: Double = 0
    var ergebnis: URL?
    var neu: Int64 = 0
}

final class Speicher: ObservableObject {
    @Published var eintraege: [Eintrag] = []
    @Published var groesse = 1080
    @Published var qualitaet: Qualitaet = .gut
    @Published var ordner: URL?
    @Published var laeuft = false
    @Published var lesen = 0
    private var aktuell: Umwandlung?
    private var stopp = false
    private var aktivitaet: NSObjectProtocol?

    func plan(_ a: Analyse) -> Plan { plane(a, groesse: groesse, qualitaet: qualitaet) }
    var offen: Int { eintraege.filter { $0.analyse != nil && ($0.stand == .wartet || $0.stand == .abgebrochen) }.count }

    func hinzufuegen(_ urls: [URL], danach: (() -> Void)? = nil) {
        lesen += 1
        DispatchQueue.global(qos: .userInitiated).async {
            var dateien: [URL] = []
            for u in urls { Speicher.sammle(u, &dateien, 0) }
            for d in dateien {
                let r = Result { try analysiere(d) }
                DispatchQueue.main.async {
                    guard !self.eintraege.contains(where: { $0.url == d }) else { return }
                    var e = Eintrag(url: d)
                    switch r { case .success(let a): e.analyse = a; case .failure(let x): e.stand = .fehler(x.localizedDescription) }
                    self.eintraege.append(e)
                }
            }
            DispatchQueue.main.async { self.lesen -= 1; danach?() }
        }
    }

    private static func sammle(_ u: URL, _ aus: inout [URL], _ tiefe: Int) {
        var ordner: ObjCBool = false
        guard FileManager.default.fileExists(atPath: u.path, isDirectory: &ordner) else { return }
        if !ordner.boolValue { aus.append(u); return }
        guard tiefe < 8, let l = try? FileManager.default.contentsOfDirectory(at: u, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { return }
        for x in l.sorted(by: { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }) {
            var d: ObjCBool = false; FileManager.default.fileExists(atPath: x.path, isDirectory: &d)
            if d.boolValue && x.pathExtension.lowercased() != "app" { sammle(x, &aus, tiefe + 1) }
            else if VIDEO_ENDUNGEN.contains(x.pathExtension.lowercased()) { aus.append(x) }
        }
    }

    func waehlen() {
        let p = NSOpenPanel()
        p.canChooseFiles = true; p.canChooseDirectories = true; p.allowsMultipleSelection = true
        p.allowedContentTypes = [.movie, .folder]
        p.message = "Videos oder Ordner mit Videos wählen"; p.prompt = "Hinzufügen"
        if p.runModal() == .OK { hinzufuegen(p.urls) }
    }

    func zielWaehlen() {
        let p = NSOpenPanel()
        p.canChooseFiles = false; p.canChooseDirectories = true; p.canCreateDirectories = true
        p.message = "Wohin sollen die kleinen Videos?"; p.prompt = "Hier speichern"
        if p.runModal() == .OK { ordner = p.url }
    }

    func entfernen(_ id: UUID) { if !laeuft { eintraege.removeAll { $0.id == id } } }
    func leeren() { if !laeuft { eintraege.removeAll() } }

    func start() {
        guard !laeuft else { return }
        for i in eintraege.indices where eintraege[i].stand == .abgebrochen { eintraege[i].stand = .wartet }
        stopp = false; laeuft = true
        aktivitaet = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleSystemSleepDisabled], reason: "Videos werden kleiner gemacht")
        naechste()
    }

    func abbrechen() { stopp = true; aktuell?.abbrechen() }

    private func setze(_ id: UUID, _ f: (inout Eintrag) -> Void) { if let i = eintraege.firstIndex(where: { $0.id == id }) { f(&eintraege[i]) } }

    private func zielDatei(_ quelle: URL) -> URL {
        let ord = ordner ?? quelle.deletingLastPathComponent(), name = quelle.deletingPathExtension().lastPathComponent + " klein"
        var u = ord.appendingPathComponent(name + ".mp4"), n = 2
        while FileManager.default.fileExists(atPath: u.path) { u = ord.appendingPathComponent("\(name) \(n).mp4"); n += 1 }
        return u
    }

    private func naechste() {
        guard !stopp, let i = eintraege.firstIndex(where: { $0.stand == .wartet && $0.analyse != nil }) else {
            laeuft = false; aktuell = nil
            if let a = aktivitaet { ProcessInfo.processInfo.endActivity(a); aktivitaet = nil }
            return
        }
        let id = eintraege[i].id, a = eintraege[i].analyse!, p = plan(a), ziel = zielDatei(a.url)
        eintraege[i].stand = .laeuft; eintraege[i].fortschritt = 0
        let u = Umwandlung(); aktuell = u
        var zuletzt = -1.0
        u.start(a, p, nach: ziel, fortschritt: { f in
            guard f - zuletzt >= 0.004 || f >= 1 else { return }
            zuletzt = f
            DispatchQueue.main.async { self.setze(id) { $0.fortschritt = f } }
        }, fertig: { fehler in
            DispatchQueue.main.async {
                if let fehler = fehler {
                    self.setze(id) { $0.stand = self.stopp ? .abgebrochen : .fehler(fehler.localizedDescription) }
                } else {
                    let neu = ((try? FileManager.default.attributesOfItem(atPath: ziel.path))?[.size] as? NSNumber)?.int64Value ?? 0
                    if a.bytes > 0 && neu >= a.bytes {
                        try? FileManager.default.removeItem(at: ziel)
                        self.setze(id) { $0.stand = .schonKlein }
                    } else { self.setze(id) { $0.stand = .fertig; $0.ergebnis = ziel; $0.neu = neu } }
                }
                self.naechste()
            }
        })
    }
}

let speicher = Speicher()

final class Sammler: @unchecked Sendable {
    private let lock = NSLock(); private var liste: [URL] = []
    func dazu(_ u: URL) { lock.lock(); liste.append(u); lock.unlock() }
    var alle: [URL] { lock.lock(); defer { lock.unlock() }; return liste }
}

// MARK: Ansicht

struct Knopf: ButtonStyle {
    var haupt = false
    func makeBody(configuration c: Configuration) -> some View { Inhalt(c: c, haupt: haupt) }
    struct Inhalt: View {
        let c: ButtonStyleConfiguration; let haupt: Bool
        @Environment(\.isEnabled) var an
        var body: some View {
            c.label.font(.system(size: 13, weight: .semibold))
                .padding(.horizontal, 16).padding(.vertical, 7)
                .foregroundColor(haupt ? .white : BD)
                .background(RoundedRectangle(cornerRadius: 8).fill(haupt ? BD : Color.white))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(haupt ? BD : LINIE, lineWidth: 1))
                .opacity(!an ? 0.45 : c.isPressed ? 0.8 : 1)
                .contentShape(Rectangle())
        }
    }
}

struct Wahl<T: Hashable>: View {
    let titel: String
    let werte: [(T, String)]
    @Binding var auswahl: T
    var aus = false
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(titel).font(.system(size: 12, weight: .medium)).foregroundColor(MATT)
            HStack(spacing: 0) {
                ForEach(werte.indices, id: \.self) { i in
                    let (w, t) = werte[i], an = w == auswahl
                    Button { auswahl = w } label: {
                        Text(t).font(.system(size: 13, weight: an ? .semibold : .regular)).foregroundColor(an ? .white : TINTE)
                            .padding(.horizontal, 12).padding(.vertical, 6).frame(maxHeight: .infinity)
                            .background(an ? BD : Color.white).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    if i < werte.count - 1 { Rectangle().fill(LINIE).frame(width: 1) }
                }
            }
            .fixedSize()
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(LINIE, lineWidth: 1))
            .disabled(aus).opacity(aus ? 0.55 : 1)
        }
    }
}

struct Zeile: View {
    let e: Eintrag
    @ObservedObject var s: Speicher

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(e.url.lastPathComponent).font(.system(size: 14, weight: .medium)).foregroundColor(TINTE).lineLimit(1).truncationMode(.middle)
                if let a = e.analyse {
                    let p = s.plan(a)
                    Text(bildText(a, p)).font(.system(size: 12)).foregroundColor(MATT).lineLimit(1)
                    Text(tonText(a)).font(.system(size: 12)).foregroundColor(MATT).lineLimit(1)
                }
            }
            Spacer(minLength: 12)
            stand.frame(width: 230, alignment: .trailing)
            Button { s.entfernen(e.id) } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundColor(MATT).frame(width: 26, height: 26).contentShape(Rectangle())
            }.buttonStyle(.plain).disabled(s.laeuft).opacity(s.laeuft ? 0.3 : 1).help("Aus der Liste nehmen")
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .background(RoundedRectangle(cornerRadius: 10).fill(PAPIER))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(LINIE, lineWidth: 1))
    }

    func bildText(_ a: Analyse, _ p: Plan) -> String {
        var t = "\(a.breite) × \(a.hoehe) · \(zeit(a.dauer)) · \(mb(a.bytes))"
        if a.hdr { t += " · HDR" }
        if p.bildDurchreichen { t += " · Bild bleibt, wie es ist" }
        else if p.breite != a.breite || p.hoehe != a.hoehe { t += " → \(p.breite) × \(p.hoehe)" }
        return t
    }

    func tonText(_ a: Analyse) -> String {
        guard let t = a.ton.first else { return "Ohne Ton" }
        let mehr = a.ton.count > 1 ? " (\(a.ton.count) Tonspuren)" : ""
        if t.durchreichen { return "Ton bleibt unverändert: \(t.name)\(t.datenrate > 0 ? ", \(Int(t.datenrate / 1000)) kbit/s" : "")" + mehr }
        return "Ton: \(t.name) → AAC \(t.kanaele <= 1 ? 192 : 320) kbit/s, beste Stufe" + mehr
    }

    @ViewBuilder var stand: some View {
        switch e.stand {
        case .wartet:
            if let a = e.analyse {
                let g = s.plan(a).geschaetzt
                VStack(alignment: .trailing, spacing: 2) {
                    Text("ca. \(mb(g))").font(.system(size: 13, weight: .semibold)).foregroundColor(TINTE)
                    Text(a.bytes > 0 ? (g < a.bytes ? "\(Int((1 - Double(g) / Double(a.bytes)) * 100)) % kleiner" : "wird kaum kleiner") : "").font(.system(size: 12)).foregroundColor(MATT)
                }
            } else { Text("Wird gelesen …").font(.system(size: 12)).foregroundColor(MATT) }
        case .laeuft:
            VStack(alignment: .trailing, spacing: 4) {
                ProgressView(value: e.fortschritt).progressViewStyle(.linear).accentColor(BD).frame(width: 180)
                Text("\(Int(e.fortschritt * 100)) %").font(.system(size: 12).monospacedDigit()).foregroundColor(MATT)
            }
        case .fertig:
            VStack(alignment: .trailing, spacing: 2) {
                Text("Fertig: \(mb(e.neu))").font(.system(size: 13, weight: .semibold)).foregroundColor(GUT)
                HStack(spacing: 8) {
                    if let a = e.analyse, a.bytes > 0 { Text("\(Int((1 - Double(e.neu) / Double(a.bytes)) * 100)) % kleiner").font(.system(size: 12)).foregroundColor(MATT) }
                    Button("Im Finder zeigen") { if let u = e.ergebnis { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
                        .buttonStyle(.plain).font(.system(size: 12, weight: .medium)).foregroundColor(BD)
                }
            }
        case .schonKlein:
            Text("Original ist schon kleiner, nichts geändert").font(.system(size: 12)).foregroundColor(MATT).multilineTextAlignment(.trailing)
        case .abgebrochen:
            Text("Abgebrochen").font(.system(size: 12)).foregroundColor(MATT)
        case .fehler(let t):
            Text(t).font(.system(size: 12)).foregroundColor(ROT).multilineTextAlignment(.trailing).lineLimit(3)
        }
    }
}

struct Hauptansicht: View {
    @ObservedObject var s: Speicher
    @State private var drueber = false

    var body: some View {
        VStack(spacing: 0) {
            kopf
            if s.eintraege.isEmpty && s.lesen == 0 { leer } else { liste; fuss }
        }
        .background(HG)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(AC, style: StrokeStyle(lineWidth: 3, dash: [10, 6])).padding(6).opacity(drueber ? 1 : 0))
        .onDrop(of: [UTType.fileURL], isTargeted: $drueber) { anbieter in
            let gruppe = DispatchGroup(), sammler = Sammler()
            for a in anbieter {
                gruppe.enter()
                _ = a.loadObject(ofClass: URL.self) { u, _ in if let u = u { sammler.dazu(u) }; gruppe.leave() }
            }
            gruppe.notify(queue: .main) { s.hinzufuegen(sammler.alle) }
            return true
        }
        .preferredColorScheme(.light)
    }

    var kopf: some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text("Video kleiner").font(.system(size: 21, weight: .semibold)).foregroundColor(.white)
            Text("Kleinere Dateien, gutes Bild, Ton in bester Qualität").font(.system(size: 13)).foregroundColor(Color(red: 0xF0 / 255, green: 0xD3 / 255, blue: 0xD9 / 255))
            Spacer()
        }
        .padding(.leading, 24).padding(.trailing, 24).padding(.top, 34).padding(.bottom, 16)
        .background(BD)
    }

    var leer: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "film").font(.system(size: 44, weight: .light)).foregroundColor(AC)
            Text("Videos hierher ziehen").font(.system(size: 22, weight: .semibold)).foregroundColor(TINTE)
            Text("Einzelne Videos oder ganze Ordner, auch viele auf einmal.\nDas Original bleibt immer erhalten.").font(.system(size: 14)).foregroundColor(MATT).multilineTextAlignment(.center)
            Button("Videos wählen") { s.waehlen() }.buttonStyle(Knopf(haupt: true)).padding(.top, 6)
            Spacer()
        }.frame(maxWidth: .infinity)
    }

    var liste: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: 22) {
                Wahl(titel: "Größe", werte: [(0, "Wie bisher"), (2160, "4K"), (1080, "Full HD"), (720, "720p"), (480, "480p")], auswahl: $s.groesse, aus: s.laeuft)
                Wahl(titel: "Bildqualität", werte: Qualitaet.allCases.map { ($0, $0.rawValue) }, auswahl: $s.qualitaet, aus: s.laeuft)
                VStack(alignment: .leading, spacing: 5) {
                    Text("Speichern").font(.system(size: 12, weight: .medium)).foregroundColor(MATT)
                    HStack(spacing: 8) {
                        Text(s.ordner.map { "In „\($0.lastPathComponent)“" } ?? "Neben dem Original").font(.system(size: 13)).foregroundColor(TINTE).lineLimit(1).frame(maxWidth: 190, alignment: .leading)
                        Button("Ändern …") { s.zielWaehlen() }.buttonStyle(.plain).font(.system(size: 13, weight: .medium)).foregroundColor(BD).disabled(s.laeuft)
                        if s.ordner != nil { Button("Zurück") { s.ordner = nil }.buttonStyle(.plain).font(.system(size: 13)).foregroundColor(MATT).disabled(s.laeuft) }
                    }.frame(height: 30)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 14)
            ScrollView {
                LazyVStack(spacing: 8) { ForEach(s.eintraege) { e in Zeile(e: e, s: s) } }
                    .padding(.horizontal, 24).padding(.bottom, 16)
                if s.lesen > 0 { Text("Videos werden gelesen …").font(.system(size: 12)).foregroundColor(MATT).padding(.bottom, 12) }
            }
        }
    }

    var fuss: some View {
        let mit = s.eintraege.compactMap { e in e.analyse.map { (e, $0) } }
        let vorher = mit.reduce(Int64(0)) { $0 + $1.1.bytes }
        let nachher = mit.reduce(Int64(0)) { $0 + ($1.0.stand == .fertig ? $1.0.neu : s.plan($1.1).geschaetzt) }
        return HStack(spacing: 12) {
            Text("\(s.eintraege.count) \(s.eintraege.count == 1 ? "Video" : "Videos") · \(mb(vorher)) → ca. \(mb(nachher))").font(.system(size: 13).monospacedDigit()).foregroundColor(MATT)
            Spacer()
            Button("Mehr hinzufügen") { s.waehlen() }.buttonStyle(Knopf()).disabled(s.laeuft)
            Button("Liste leeren") { s.leeren() }.buttonStyle(Knopf()).disabled(s.laeuft)
            if s.laeuft { Button("Abbrechen") { s.abbrechen() }.buttonStyle(Knopf()) }
            Button("Kleiner machen") { s.start() }.buttonStyle(Knopf(haupt: true)).disabled(s.laeuft || s.offen == 0 || s.lesen > 0)
                .keyboardShortcut(.return, modifiers: [.command])
        }
        .padding(.horizontal, 24).padding(.vertical, 14)
        .background(Color.white.overlay(Rectangle().fill(LINIE).frame(height: 1), alignment: .top))
    }
}

// MARK: Programm

final class Programm: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ n: Notification) {
        let a = CommandLine.arguments
        if let i = a.firstIndex(of: "--selbsttest"), i + 1 < a.count { Selbsttest.los(a[i + 1]) }
    }
    func application(_ app: NSApplication, open urls: [URL]) { speicher.hinzufuegen(urls.filter { $0.isFileURL }) }
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        guard speicher.laeuft, !CommandLine.arguments.contains("--selbsttest") else { return .terminateNow }
        let w = NSAlert(); w.messageText = "Video kleiner arbeitet noch."
        w.informativeText = "Wenn du jetzt beendest, wird das aktuelle Video nicht fertig. Die Originale bleiben in jedem Fall erhalten."
        w.addButton(withTitle: "Weiterarbeiten"); w.addButton(withTitle: "Trotzdem beenden")
        if w.runModal() == .alertSecondButtonReturn { speicher.abbrechen(); return .terminateNow }
        return .terminateCancel
    }
}

@main
struct VideoKleiner: App {
    @NSApplicationDelegateAdaptor(Programm.self) var programm
    var body: some Scene {
        WindowGroup {
            Hauptansicht(s: speicher).frame(minWidth: 900, minHeight: 560)
        }
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Videos hinzufügen …") { speicher.waehlen() }.keyboardShortcut("o")
            }
        }
    }
}
