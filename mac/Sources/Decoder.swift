import AVFoundation

// Liest alles, was macOS abspielen kann (MP3, M4A, ALAC, FLAC, CAF, Filme …), als Float-Stereo in Originalrate.
final class Decoder {
    private static var active: [String: Decoder] = [:]
    private static let lock = NSLock()
    private let reader: AVAssetReader, output: AVAssetReaderAudioMixOutput
    private var done = false

    private static func track(_ path: String) throws -> (AVURLAsset, [AVAssetTrack], Double, Double) {
        let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks = asset.tracks(withMediaType: .audio)
        guard let t = tracks.first, let d = t.formatDescriptions.first else { throw FileError(text: "kein lesbarer Ton") }
        if asset.hasProtectedContent { throw FileError(text: "kopiergeschützt") }
        let f = CMAudioFormatDescriptionGetStreamBasicDescription(d as! CMAudioFormatDescription)?.pointee
        let rate = f?.mSampleRate ?? 44100
        let sec = CMTimeGetSeconds(t.timeRange.duration)
        return (asset, [t], rate > 0 ? rate : 44100, sec.isFinite ? sec : 0)
    }

    static func info(_ path: String) throws -> [String: Any] {
        let (asset, _, rate, sec) = try track(path)
        var meta: [String: String] = [:], out: [String: Any] = ["rate": rate, "seconds": sec]
        for m in asset.commonMetadata {
            switch m.commonKey {
            case AVMetadataKey.commonKeyTitle: meta["title"] = m.stringValue
            case AVMetadataKey.commonKeyArtist: meta["performer"] = m.stringValue
            case AVMetadataKey.commonKeyAlbumName: meta["album"] = m.stringValue
            case AVMetadataKey.commonKeyCreationDate: meta["year"] = m.stringValue
            case AVMetadataKey.commonKeyArtwork:
                if let d = m.dataValue, d.count < 20_000_000, d.first == 0xFF || d.first == 0x89 { out["cover"] = d.base64EncodedString() }
            default: break
            }
        }
        for m in asset.metadata(forFormat: .iTunesMetadata) {
            if m.identifier == .iTunesMetadataAlbumArtist { meta["albumArtist"] = m.stringValue }
            if m.identifier == .iTunesMetadataComposer { meta["composer"] = m.stringValue }
            if m.identifier == .iTunesMetadataUserGenre { meta["genre"] = m.stringValue }
        }
        out["meta"] = meta
        return out
    }

    static func open(_ path: String) throws -> [String: Any] {
        let (asset, tracks, rate, sec) = try track(path)
        let d = try Decoder(asset, tracks, rate), id = UUID().uuidString
        lock.lock(); active[id] = d; lock.unlock()
        return ["id": id, "rate": rate, "seconds": sec]
    }

    static func close(_ id: String) { lock.lock(); let d = active.removeValue(forKey: id); lock.unlock(); d?.reader.cancelReading() }

    static func next(_ id: String) throws -> Data {
        lock.lock(); let d = active[id]; lock.unlock()
        guard let x = d else { throw FileError(text: "nicht geöffnet") }
        return try x.read()
    }

    private init(_ asset: AVURLAsset, _ tracks: [AVAssetTrack], _ rate: Double) throws {
        reader = try AVAssetReader(asset: asset)
        output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2,
            AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw FileError(text: "Format nicht lesbar") }
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? FileError(text: "Format nicht lesbar") }
    }

    private func read() throws -> Data {
        var out = Data()
        while !done && out.count < 524_288 {
            guard let s = output.copyNextSampleBuffer() else {
                done = true
                if reader.status == .failed { throw reader.error ?? FileError(text: "Datei beschädigt") }
                break
            }
            guard let b = CMSampleBufferGetDataBuffer(s) else { continue }
            let n = CMBlockBufferGetDataLength(b)
            if n == 0 { continue }
            var d = Data(count: n)
            let err = d.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(b, atOffset: 0, dataLength: n, destination: $0.baseAddress!) }
            if err != kCMBlockBufferNoErr { throw FileError(text: "Lesefehler") }
            out.append(d)
        }
        return out
    }
}
