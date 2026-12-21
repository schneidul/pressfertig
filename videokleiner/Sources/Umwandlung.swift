import AVFoundation
import VideoToolbox

// Video kleiner: Bild mit HEVC (Hardware im Apple-Chip) neu rechnen, Ton möglichst unverändert lassen.

struct Fehler: LocalizedError { let text: String; init(_ t: String) { text = t }; var errorDescription: String? { text } }

struct TonSpur {
    let format: AudioFormatID
    let rate: Double
    let kanaele: Int
    let datenrate: Float
    var durchreichen: Bool { [kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2, kAudioFormatMPEG4AAC_LD, kAudioFormatAC3, kAudioFormatEnhancedAC3].contains(format) }
    var name: String {
        switch format {
        case kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2, kAudioFormatMPEG4AAC_LD: return "AAC"
        case kAudioFormatAC3: return "AC3"
        case kAudioFormatEnhancedAC3: return "E-AC3"
        case kAudioFormatLinearPCM: return "PCM, unkomprimiert"
        case kAudioFormatAppleLossless: return "Apple Lossless"
        case kAudioFormatMPEGLayer3: return "MP3"
        case kAudioFormatOpus: return "Opus"
        case kAudioFormatFLAC: return "FLAC"
        default: return "anderes Format"
        }
    }
}

struct Analyse {
    let url: URL
    let dauer: Double
    let breite: Int, hoehe: Int
    let fps: Double
    let bildrate: Float
    let codec: FourCharCode
    let hdr: Bool
    let ton: [TonSpur]
    let bytes: Int64
}

struct Plan {
    let breite: Int, hoehe: Int
    let bitrate: Double
    let bildDurchreichen: Bool
    let geschaetzt: Int64
}

enum Qualitaet: String, CaseIterable, Identifiable {
    case beste = "Sehr gut", gut = "Gut", klein = "Klein"
    var id: String { rawValue }
    var bitsProPixel: Double { switch self { case .beste: return 0.09; case .gut: return 0.06; case .klein: return 0.035 } }
}

let fourHEV1: FourCharCode = 0x68657631 // 'hev1'

func formatBeschreibung(_ t: AVAssetTrack) -> CMFormatDescription? {
    guard let f = t.formatDescriptions.first else { return nil }
    return (f as! CMFormatDescription)
}

func analysiere(_ url: URL) throws -> Analyse {
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let bytes = ((try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? NSNumber)?.int64Value ?? 0
    guard asset.isReadable else { throw Fehler("Kann der Mac nicht lesen (MKV, AVI und WebM gehen leider nicht)") }
    guard let v = asset.tracks(withMediaType: .video).first, let fd = formatBeschreibung(v) else { throw Fehler("Kein Bild darin gefunden") }
    let dim = CMVideoFormatDescriptionGetDimensions(fd)
    var w = Int(dim.width), h = Int(dim.height)
    if w <= 0 || h <= 0 { w = Int(v.naturalSize.width); h = Int(v.naturalSize.height) }
    let ton = asset.tracks(withMediaType: .audio).compactMap { a -> TonSpur? in
        guard let afd = formatBeschreibung(a), let b = CMAudioFormatDescriptionGetStreamBasicDescription(afd)?.pointee else { return nil }
        return TonSpur(format: b.mFormatID, rate: b.mSampleRate, kanaele: Int(b.mChannelsPerFrame), datenrate: a.estimatedDataRate)
    }
    let dauer = asset.duration.seconds
    return Analyse(url: url, dauer: dauer.isFinite ? dauer : 0, breite: w, hoehe: h, fps: v.nominalFrameRate > 1 ? Double(v.nominalFrameRate) : 30,
                   bildrate: v.estimatedDataRate, codec: CMFormatDescriptionGetMediaSubType(fd), hdr: v.hasMediaCharacteristic(.containsHDRVideo), ton: ton, bytes: bytes)
}

/// groesse: Grenze für die kürzere Seite (0 = wie bisher)
func plane(_ a: Analyse, groesse: Int, qualitaet: Qualitaet) -> Plan {
    let kurz = min(a.breite, a.hoehe)
    let s = groesse > 0 && kurz > groesse ? Double(groesse) / Double(kurz) : 1
    let w = max(2, Int((Double(a.breite) * s / 2).rounded()) * 2), h = max(2, Int((Double(a.hoehe) * s / 2).rounded()) * 2)
    let wirksam = 30 * pow(min(a.fps, 120) / 30, 0.75)
    var br = max(400_000, qualitaet.bitsProPixel * Double(w * h) * wirksam)
    let quelle = Double(a.bildrate)
    let gutesFormat = [kCMVideoCodecType_H264, kCMVideoCodecType_HEVC, fourHEV1].contains(a.codec)
    // Gleiche Größe und das Original ist schon sparsamer: Bild unverändert übernehmen, das kostet keine Qualität.
    let durch = s == 1 && gutesFormat && quelle > 0 && br > quelle * 0.8
    if !durch && quelle > 0 && gutesFormat { br = min(br, quelle) }
    let bild = durch ? quelle : br
    let tonRate = a.ton.reduce(0.0) { $0 + ($1.durchreichen ? Double($1.datenrate) : ($1.kanaele <= 1 ? 192_000 : 320_000 * Double(max(2, min($1.kanaele, 8))) / 2)) }
    let geschaetzt = Int64((bild + tonRate) * a.dauer / 8 * 1.01)
    return Plan(breite: w, hoehe: h, bitrate: br, bildDurchreichen: durch, geschaetzt: geschaetzt)
}

private func farbangaben(_ fd: CMFormatDescription) -> [String: Any]? {
    let e = CMFormatDescriptionGetExtensions(fd) as? [String: Any] ?? [:]
    guard let p = e[kCMFormatDescriptionExtension_ColorPrimaries as String] as? String,
          let t = e[kCMFormatDescriptionExtension_TransferFunction as String] as? String,
          let m = e[kCMFormatDescriptionExtension_YCbCrMatrix as String] as? String else { return nil }
    return [AVVideoColorPrimariesKey: p, AVVideoTransferFunctionKey: t, AVVideoYCbCrMatrixKey: m]
}

private func layoutDaten(_ tag: AudioChannelLayoutTag) -> Data {
    var l = AudioChannelLayout(); l.mChannelLayoutTag = tag
    return Data(bytes: &l, count: MemoryLayout<AudioChannelLayout>.size)
}

final class Merker: @unchecked Sendable { var an = false }

final class Umwandlung: @unchecked Sendable {
    private var reader: AVAssetReader?
    private var writer: AVAssetWriter?
    private var abgebrochen = false
    private let lock = NSLock()

    func abbrechen() { lock.lock(); abgebrochen = true; lock.unlock(); reader?.cancelReading() }
    private var istAbgebrochen: Bool { lock.lock(); defer { lock.unlock() }; return abgebrochen }

    func start(_ a: Analyse, _ p: Plan, nach ziel: URL, fortschritt: @escaping (Double) -> Void, fertig: @escaping (Error?) -> Void) {
        do { try los(a, p, ziel, fortschritt, fertig) } catch {
            writer?.cancelWriting(); try? FileManager.default.removeItem(at: ziel); fertig(error)
        }
    }

    private func los(_ a: Analyse, _ p: Plan, _ ziel: URL, _ fortschritt: @escaping (Double) -> Void, _ fertig: @escaping (Error?) -> Void) throws {
        let asset = AVURLAsset(url: a.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let reader = try AVAssetReader(asset: asset)
        let writer = try AVAssetWriter(outputURL: ziel, fileType: .mp4)
        self.reader = reader; self.writer = writer
        writer.shouldOptimizeForNetworkUse = true
        writer.metadata = asset.commonMetadata.filter { $0.commonKey != .commonKeyArtwork }

        var paare: [(AVAssetReaderOutput, AVAssetWriterInput, Bool)] = []

        // Bild
        guard let vt = asset.tracks(withMediaType: .video).first, let vfd = formatBeschreibung(vt) else { throw Fehler("Kein Bild darin gefunden") }
        let vin: AVAssetWriterInput, vout: AVAssetReaderTrackOutput
        if p.bildDurchreichen {
            vout = AVAssetReaderTrackOutput(track: vt, outputSettings: nil)
            vin = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: vfd)
        } else {
            let pf = a.hdr ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange : kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
            vout = AVAssetReaderTrackOutput(track: vt, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: pf])
            let druck: [String: Any] = [AVVideoAverageBitRateKey: Int(p.bitrate), AVVideoExpectedSourceFrameRateKey: Int(a.fps.rounded()),
                                        AVVideoMaxKeyFrameIntervalDurationKey: 2.0, AVVideoAllowFrameReorderingKey: true]
            var mitProfil = druck
            mitProfil[AVVideoProfileLevelKey] = (a.hdr ? kVTProfileLevel_HEVC_Main10_AutoLevel : kVTProfileLevel_HEVC_Main_AutoLevel) as String
            func einst(_ d: [String: Any], _ farbe: Bool) -> [String: Any] {
                var s: [String: Any] = [AVVideoCodecKey: AVVideoCodecType.hevc, AVVideoWidthKey: p.breite, AVVideoHeightKey: p.hoehe,
                                        AVVideoScalingModeKey: AVVideoScalingModeResizeAspect, AVVideoCompressionPropertiesKey: d]
                if farbe, let f = farbangaben(vfd) { s[AVVideoColorPropertiesKey] = f }
                return s
            }
            let wahl = [einst(mitProfil, true), einst(druck, true), einst(druck, false)].first { writer.canApply(outputSettings: $0, forMediaType: .video) }
            guard let s = wahl else { throw Fehler("Dieser Mac kann kein HEVC schreiben") }
            vin = AVAssetWriterInput(mediaType: .video, outputSettings: s)
        }
        vout.alwaysCopiesSampleData = false
        vin.transform = vt.preferredTransform
        vin.expectsMediaDataInRealTime = false
        guard reader.canAdd(vout), writer.canAdd(vin) else { throw Fehler("Das Bild lässt sich nicht übernehmen") }
        reader.add(vout); writer.add(vin); paare.append((vout, vin, true))

        // Ton: AAC und AC3 bleiben bitgenau, alles andere wird AAC mit 320 kbit/s
        for at in asset.tracks(withMediaType: .audio) {
            guard let afd = formatBeschreibung(at), let b = CMAudioFormatDescriptionGetStreamBasicDescription(afd)?.pointee else { continue }
            let spur = TonSpur(format: b.mFormatID, rate: b.mSampleRate, kanaele: Int(b.mChannelsPerFrame), datenrate: at.estimatedDataRate)
            var aout: AVAssetReaderTrackOutput, ain: AVAssetWriterInput
            if spur.durchreichen {
                aout = AVAssetReaderTrackOutput(track: at, outputSettings: nil)
                ain = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: afd)
            } else {
                let rate = spur.rate > 48_000 || spur.rate < 8_000 ? 48_000 : spur.rate
                var k = max(1, spur.kanaele), layout: Data
                if k > 2 {
                    var groesse = 0
                    if let l = CMAudioFormatDescriptionGetChannelLayout(afd, sizeOut: &groesse), groesse > 0, k <= 8 {
                        layout = Data(bytes: l, count: groesse)
                    } else { k = 2; layout = layoutDaten(kAudioChannelLayoutTag_Stereo) }
                } else { layout = layoutDaten(k == 1 ? kAudioChannelLayoutTag_Mono : kAudioChannelLayoutTag_Stereo) }
                aout = AVAssetReaderTrackOutput(track: at, outputSettings: [
                    AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: k, AVChannelLayoutKey: layout,
                    AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
                let grenze = 5.4 * rate * Double(k) // höchste Rate, die AAC bei dieser Abtastrate zulässt
                let basis: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: k, AVChannelLayoutKey: layout]
                func mit(_ br: Double) -> [String: Any] { var s = basis; s[AVEncoderBitRateKey] = Int(min(br, grenze)); return s }
                var vbr = basis; vbr[AVEncoderBitRateStrategyKey] = AVAudioBitRateStrategy_Variable; vbr[AVEncoderAudioQualityKey] = AVAudioQuality.max.rawValue
                let beste = k == 1 ? 192_000.0 : 320_000.0 * Double(k) / 2
                guard let s = [mit(beste), mit(beste * 0.8), vbr].first(where: { writer.canApply(outputSettings: $0, forMediaType: .audio) }) else { continue }
                ain = AVAssetWriterInput(mediaType: .audio, outputSettings: s)
            }
            aout.alwaysCopiesSampleData = false
            ain.expectsMediaDataInRealTime = false
            if reader.canAdd(aout), writer.canAdd(ain) { reader.add(aout); writer.add(ain); paare.append((aout, ain, false)) }
        }

        guard reader.startReading() else { throw reader.error ?? Fehler("Das Video lässt sich nicht lesen") }
        guard writer.startWriting() else { throw writer.error ?? Fehler("Die neue Datei lässt sich nicht anlegen") }
        writer.startSession(atSourceTime: .zero)

        let gruppe = DispatchGroup(), dauer = max(a.dauer, 0.001)
        for (n, (aus, ein, istBild)) in paare.enumerated() {
            gruppe.enter()
            let zu = Merker()
            ein.requestMediaDataWhenReady(on: DispatchQueue(label: "spur\(n)", qos: .userInitiated)) { [weak self] in
                while ein.isReadyForMoreMediaData && !zu.an {
                    let ende: Bool
                    if self?.istAbgebrochen ?? true || reader.status != .reading { ende = true }
                    else if let sb = aus.copyNextSampleBuffer() {
                        if istBild { fortschritt(min(1, max(0, CMSampleBufferGetPresentationTimeStamp(sb).seconds / dauer))) }
                        ende = !ein.append(sb)
                        if ende { reader.cancelReading() }
                    } else { ende = true }
                    if ende { zu.an = true; ein.markAsFinished(); gruppe.leave() }
                }
            }
        }
        gruppe.notify(queue: .global(qos: .userInitiated)) { [weak self] in
            let weg = { writer.cancelWriting(); try? FileManager.default.removeItem(at: ziel) }
            if self?.istAbgebrochen ?? true { weg(); fertig(Fehler("Abgebrochen")); return }
            if reader.status == .failed || writer.status == .failed {
                let e = writer.error ?? reader.error; weg(); fertig(e ?? Fehler("Unbekannter Fehler")); return
            }
            writer.finishWriting {
                if writer.status == .completed {
                    let a0 = try? FileManager.default.attributesOfItem(atPath: a.url.path)
                    var neu: [FileAttributeKey: Any] = [:]
                    if let c = a0?[.creationDate] { neu[.creationDate] = c }
                    if let m = a0?[.modificationDate] { neu[.modificationDate] = m }
                    try? FileManager.default.setAttributes(neu, ofItemAtPath: ziel.path)
                    fortschritt(1); fertig(nil)
                } else { let e = writer.error; weg(); fertig(e ?? Fehler("Speichern ging nicht")) }
            }
        }
    }
}
