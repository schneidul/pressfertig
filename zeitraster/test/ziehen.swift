import Cocoa
// Prüft das Herausziehen mit echter Maus: von x y nach x y (Bildschirmpunkte).
func post(_ t: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(40000) }
func go(_ a: CGPoint, _ b: CGPoint, _ hold: UInt32) {
    post(.mouseMoved, a); usleep(400000); post(.leftMouseDown, a)
    for i in 1...10 { post(.leftMouseDragged, CGPoint(x: a.x + CGFloat(i) * 2, y: a.y + CGFloat(i) * 2)) }
    usleep(hold)
    for i in 1...30 { let f = CGFloat(i) / 30; post(.leftMouseDragged, CGPoint(x: a.x + 20 + (b.x - a.x - 20) * f, y: a.y + 20 + (b.y - a.y - 20) * f)) }
    usleep(800000); post(.leftMouseUp, b); usleep(1500000)
}
let a = CommandLine.arguments
go(CGPoint(x: Double(a[1])!, y: Double(a[2])!), CGPoint(x: Double(a[3])!, y: Double(a[4])!), 2000000)
