# Pressfertig

DDP-Master für die CD-Pressung erstellen, anhören, prüfen und umwandeln. Mac-App, kostenlos, ohne Werbung, ohne Konto. Alles läuft auf dem eigenen Rechner.

## Herunterladen
Unter **Releases** liegt immer die neueste `Pressfertig.dmg` (Apple-Chip und Intel, ab macOS 12).

Die App ist nicht bei Apple registriert. Beim ersten Öffnen: *Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“.*

## Was es kann
- **DDP 2.00 erstellen** aus WAV oder AIFF, eine Datei pro Titel. 44,1 kHz / 16 Bit wird bitgenau übernommen, anderes umgerechnet (mit Dither). Pausen pro Titel, 0 Sekunden heißt nahtlos.
- **DDP öffnen und anhören**, mit Wellenform und Sprung zum nächsten Übergang
- **DDP prüfen**: MD5-Prüfsummen, Aufbau, Zeiten, ISRC, EAN, CD-Text, Stille und Übersteuerung
- **In WAV oder MP3 umwandeln**, mit Tags und Coverbild (MP3)
- **Metadaten**: ISRC (auch fortlaufend), EAN/UPC, CD-Text, Kopierschutz-Kennzeichen, Master-ID. Auch in vorhandenen DDPs änderbar; der Ton bleibt dabei bitgenau gleich.

## Zusatzprogramm: Nur MP3
Macht aus Dateien, Ordnern und DDPs MP3s mit 320 kbit/s: WAV, AIFF, FLAC, M4A/AAC, ALAC, CAF, AC3, Ogg, Opus, Ton aus MP4/MOV. Vorhandene MP3s werden ohne Neukodierung übernommen. Liegt als `Nur-MP3.dmg` im selben Release.

## Zusatzprogramm: Video kleiner
Macht Videos kleiner: Bild mit HEVC über den Videochip, Größe wählbar (wie bisher, 4K, Full HD, 720p, 480p), drei Qualitätsstufen. Der Ton bleibt bitgenau (AAC, AC3) oder wird AAC mit 320 kbit/s. HDR, Datum und Ort bleiben erhalten, das Original auch. Liegt als `Video-kleiner.dmg` in den Releases `video-kleiner-…`. Quellen in `videokleiner/` (Swift, SwiftUI, AVFoundation).

## Grenzen
- Vor der ersten echten Pressung das DDP zusätzlich mit einem zweiten Programm oder vom Presswerk prüfen lassen.
- Nur Audio-CDs, keine Daten- oder Mixed-Mode-CDs. CD-Text in westeuropäischen Zeichen (ISO 8859-1).

## Aufbau
- `web/engine.js` – DDP-Kern · `web/app.js`, `web/index.html` – Oberfläche · `mac/` – Mac-Hülle (Swift, WKWebView)
- `test/test.js` – Prüfungen, auch gegen echte DDP-Dateien anderer Programme · `tools/dev.js` – Testserver

DDP ist eine Marke der DCA, Inc. Pressfertig ist davon unabhängig.
