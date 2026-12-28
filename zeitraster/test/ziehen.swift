import Cocoa
// Prüft das Herausziehen mit echter Maus: App muss laufen. Zieht "Auszug > MIDI" auf den Schreibtisch.
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
guard let w = list.first(where: { ($0[kCGWindowOwnerName as String] as? String) == "Zeitraster" && ($0[kCGWindowLayer as String] as? Int) == 0 }),
      let r = CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary) else { print("kein Fenster"); exit(1) }
let screen = CGDisplayBounds(CGMainDisplayID()); print("Fenster", r, "Bildschirm", screen)
func post(_ t: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(40000) }
func go(_ a: CGPoint, _ b: CGPoint, _ hold: UInt32) {
    post(.mouseMoved, a); usleep(400000); post(.leftMouseDown, a)
    for i in 1...10 { post(.leftMouseDragged, CGPoint(x: a.x + CGFloat(i) * 2, y: a.y + CGFloat(i) * 2)) }
    usleep(hold)
    for i in 1...30 { let f = CGFloat(i) / 30; post(.leftMouseDragged, CGPoint(x: a.x + 20 + (b.x - a.x - 20) * f, y: a.y + 20 + (b.y - a.y - 20) * f)) }
    usleep(800000); post(.leftMouseUp, b); usleep(1500000)
}
let a = CommandLine.arguments
let from = CGPoint(x: r.minX + CGFloat(Double(a[1])!), y: r.minY + CGFloat(Double(a[2])!))
go(from, CGPoint(x: CGFloat(Double(a[3])!), y: CGFloat(Double(a[4])!)), 1500000)
