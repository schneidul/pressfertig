import AppKit
import AVFoundation

// Wird beim Bauen auf GitHub ausgeführt: Testvideos anlegen, kleiner machen, Ergebnis genau prüfen.
enum Selbsttest {
    static func los(_ pfad: String) {
        Thread.detachNewThread {
            var log: [String] = [], ok = true
            func pruefe(_ c: Bool, _ t: String) { log.append((c ? "ok      " : "FEHLER  ") + t); if !c { ok = false } }
            let ordner = URL(fileURLWithPath: pfad), aus = ordner.appendingPathComponent("aus")
            do {
                try FileManager.default.createDirectory(at: aus, withIntermediateDirectories: true)
                let pcm = try film(ordner, "Test PCM.mov", aac: false)
                let aac = try film(ordner, "Test AAC.mp4", aac: true)
                let qa = try analysiere(aac)
                pruefe(qa.ton.first?.format == kAudioFormatMPEG4AAC, "Testvideo mit AAC-Ton angelegt")

                let fertig = DispatchSemaphore(value: 0)
                DispatchQueue.main.async {
                    speicher.groesse = 720; speicher.qualitaet = .gut; speicher.ordner = aus
                    speicher.hinzufuegen([pcm, aac]) { fertig.signal() }
                }
                fertig.wait()
                var plaene: [String] = []
                DispatchQueue.main.sync {
                    plaene = speicher.eintraege.compactMap { $0.analyse.map { a in "\(a.url.lastPathComponent): geschätzt \(mb(speicher.plan(a).geschaetzt))" } }
                    speicher.start()
                }
                log += plaene
                var zeitUm = false
                for i in 0..<600 {
                    Thread.sleep(forTimeInterval: 0.5)
                    var weiter = true
                    DispatchQueue.main.sync { weiter = speicher.laeuft }
                    if !weiter { break }
                    if i == 599 { zeitUm = true }
                }
                pruefe(!zeitUm, "Umwandlung in unter 5 Minuten fertig")
                DispatchQueue.main.sync {
                    for e in speicher.eintraege { log.append("Stand \(e.url.lastPathComponent): \(e.stand)") }
                }

                let a1 = aus.appendingPathComponent("Test PCM klein.mp4"), a2 = aus.appendingPathComponent("Test AAC klein.mp4")
                for (quelle, ziel, tonAAC) in [(pcm, a1, false), (aac, a2, true)] {
                    guard FileManager.default.fileExists(atPath: ziel.path) else { pruefe(false, "\(ziel.lastPathComponent) fehlt"); continue }
                    let q = try analysiere(quelle), z = try analysiere(ziel)
                    log.append("\(ziel.lastPathComponent): \(mb(q.bytes)) → \(mb(z.bytes)), Bild \(Int(z.bildrate / 1000)) kbit/s, Ton \(z.ton.map { "\($0.name) \(Int($0.rate)) Hz \($0.kanaele) Kanäle \(Int($0.datenrate / 1000)) kbit/s" })")
                    pruefe(z.codec == kCMVideoCodecType_HEVC || z.codec == fourHEV1, "\(ziel.lastPathComponent): Bild ist HEVC")
                    pruefe(z.breite == 1280 && z.hoehe == 720, "\(ziel.lastPathComponent): 1280 × 720 (ist \(z.breite) × \(z.hoehe))")
                    pruefe(abs(z.dauer - q.dauer) < 0.12, "\(ziel.lastPathComponent): gleiche Länge (\(z.dauer) statt \(q.dauer))")
                    pruefe(z.bytes < q.bytes / 2, "\(ziel.lastPathComponent): deutlich kleiner")
                    pruefe(z.ton.count == 1, "\(ziel.lastPathComponent): eine Tonspur")
                    if let t = z.ton.first {
                        pruefe(t.format == kAudioFormatMPEG4AAC && t.kanaele == 2, "\(ziel.lastPathComponent): Ton AAC Stereo")
                        if tonAAC {
                            let vorher = q.ton.first?.datenrate ?? 0
                            pruefe(t.rate == 44_100 && abs(t.datenrate - vorher) < vorher * 0.05, "\(ziel.lastPathComponent): Ton unverändert übernommen (\(Int(t.datenrate / 1000)) statt \(Int(vorher / 1000)) kbit/s)")
                        } else {
                            pruefe(t.rate == 48_000 && t.datenrate > 250_000, "\(ziel.lastPathComponent): Ton 48 kHz mit hoher Rate (\(Int(t.datenrate / 1000)) kbit/s)")
                        }
                        // Ton und Bild gleich lang: kein Versatz am Ende
                        let as0 = AVURLAsset(url: ziel)
                        let tl = as0.tracks(withMediaType: .audio).first?.timeRange.duration.seconds ?? 0
                        pruefe(abs(tl - q.dauer) < 0.12, "\(ziel.lastPathComponent): Tonlänge passt (\(tl))")
                    }
                }
                // Gleiche Größe bei sparsamem Original: Bild wird nicht neu gerechnet
                let p = plane(try analysiere(a2), groesse: 0, qualitaet: .beste)
                pruefe(p.bildDurchreichen, "Schon kleines HEVC-Video wird nicht verschlechtert")
            } catch { pruefe(false, "Abbruch: \(error.localizedDescription)") }

            DispatchQueue.main.sync {
                if let v = NSApp.windows.first(where: { $0.isVisible })?.contentView, let r = v.bitmapImageRepForCachingDisplay(in: v.bounds) {
                    v.cacheDisplay(in: v.bounds, to: r)
                    try? r.representation(using: .png, properties: [:])?.write(to: ordner.appendingPathComponent("videokleiner.png"))
                }
            }
            log.append(ok ? "ALLES OK" : "ES GIBT FEHLER")
            try? log.joined(separator: "\n").write(to: ordner.appendingPathComponent("ergebnis.txt"), atomically: true, encoding: .utf8)
            exit(ok ? 0 : 1)
        }
    }

    static func warte(_ f: (@escaping () -> Void) -> Void) { let s = DispatchSemaphore(value: 0); f { s.signal() }; s.wait() }

    static func film(_ ordner: URL, _ name: String, aac: Bool) throws -> URL {
        let bild = ordner.appendingPathComponent("bild-" + name + ".mov"), ton = ordner.appendingPathComponent(aac ? "ton.m4a" : "ton.wav")
        try bildSpur(bild); try tonSpur(ton, aac: aac)
        let va = AVURLAsset(url: bild), ta = AVURLAsset(url: ton), comp = AVMutableComposition()
        guard let vs = va.tracks(withMediaType: .video).first, let ts = ta.tracks(withMediaType: .audio).first,
              let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
              let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw Fehler("Testspuren fehlen") }
        try cv.insertTimeRange(CMTimeRange(start: .zero, duration: va.duration), of: vs, at: .zero)
        try ca.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(ta.duration, va.duration)), of: ts, at: .zero)
        let ziel = ordner.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: ziel)
        guard let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough) else { throw Fehler("Kein Export") }
        ex.outputURL = ziel; ex.outputFileType = aac ? .mp4 : .mov
        warte { s in ex.exportAsynchronously { s() } }
        guard ex.status == .completed else { throw ex.error ?? Fehler("Testvideo ging nicht") }
        return ziel
    }

    static func bildSpur(_ url: URL) throws {
        try? FileManager.default.removeItem(at: url)
        let w = try AVAssetWriter(outputURL: url, fileType: .mov)
        let i = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 1920, AVVideoHeightKey: 1080,
                                                                       AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 25_000_000]])
        i.expectsMediaDataInRealTime = false
        let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: i, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 1920, kCVPixelBufferHeightKey as String: 1080])
        w.add(i)
        guard w.startWriting() else { throw w.error ?? Fehler("Testbild") }
        w.startSession(atSourceTime: .zero)
        var z: UInt32 = 12345
        for f in 0..<90 {
            while !i.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.005) }
            var pb: CVPixelBuffer?
            guard let pool = ad.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb) == kCVReturnSuccess, let b = pb else { throw Fehler("Kein Bildpuffer") }
            CVPixelBufferLockBaseAddress(b, [])
            let basis = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self), zeile = CVPixelBufferGetBytesPerRow(b)
            for y in 0..<1080 {
                let p = basis + y * zeile
                for x in 0..<1920 {
                    z = z &* 1_664_525 &+ 1_013_904_223
                    let n = UInt8(truncatingIfNeeded: z >> 27)
                    p[x * 4] = UInt8(truncatingIfNeeded: x / 8 + f * 3) &+ n
                    p[x * 4 + 1] = UInt8(truncatingIfNeeded: y / 5 + f) &+ n
                    p[x * 4 + 2] = UInt8(truncatingIfNeeded: (x + y) / 9 - f * 2) &+ n
                    p[x * 4 + 3] = 255
                }
            }
            CVPixelBufferUnlockBaseAddress(b, [])
            guard ad.append(b, withPresentationTime: CMTime(value: Int64(f), timescale: 30)) else { throw w.error ?? Fehler("Testbild") }
        }
        i.markAsFinished()
        warte { s in w.finishWriting { s() } }
        guard w.status == .completed else { throw w.error ?? Fehler("Testbild") }
    }

    static func tonSpur(_ url: URL, aac: Bool) throws {
        try? FileManager.default.removeItem(at: url)
        let rate: Double = aac ? 44_100 : 48_000
        let einst: [String: Any] = aac
            ? [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 256_000]
            : [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 24, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
        let datei = try AVAudioFile(forWriting: url, settings: einst, commonFormat: .pcmFormatFloat32, interleaved: false)
        let n = AVAudioFrameCount(rate * 3.2)
        guard let puf = AVAudioPCMBuffer(pcmFormat: datei.processingFormat, frameCapacity: n), let k = puf.floatChannelData else { throw Fehler("Testton") }
        puf.frameLength = n
        for i in 0..<Int(n) {
            let t = Double(i) / rate
            k[0][i] = Float(0.3 * sin(2 * .pi * 440 * t) + 0.1 * sin(2 * .pi * 3_520 * t))
            k[1][i] = Float(0.3 * sin(2 * .pi * 660 * t) + 0.1 * sin(2 * .pi * 7_040 * t))
        }
        try datei.write(from: puf)
    }
}
