import ApolloCore
import AVFoundation
import Foundation
import MediaPlayer
import Observation
import UIKit

/// The audiobook player (the player of library.js): chapters in order, speed, −15/+30 s, the sleep timer, bookmarks,
/// playing in the background and controlled from the lock screen. The place is saved as the site saves it:
/// {track, time, rate}, every 15 s while playing and at once on pause; at the end of the last chapter — done.
@MainActor
@Observable
final class AudioPlayer {
    private(set) var item: LibItem?
    private(set) var track = 0
    private(set) var time: Double = 0
    private(set) var duration: Double = 0
    private(set) var playing = false
    private(set) var loading = false
    private(set) var rate: Double = 1
    /// minutes; −1 — to the end of the chapter
    private(set) var sleep = 0
    private(set) var sleepEnd: Date?
    var problem: String?
    /// the full player is on the screen
    var showFull = false

    @ObservationIgnored weak var library: LibraryModel?
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var endObserver: NSObjectProtocol?
    @ObservationIgnored private var statusObserver: NSKeyValueObservation?
    @ObservationIgnored private var savedAt = Date.distantPast
    @ObservationIgnored private var sleepTask: Task<Void, Never>?
    @ObservationIgnored private var retry = 0
    @ObservationIgnored private var commandsReady = false

    init() {
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
            let resume = ((n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt).map { AVAudioSession.InterruptionOptions(rawValue: $0) })?.contains(.shouldResume) ?? false
            Task { @MainActor in
                guard let self else { return }
                if type == .began { self.save(force: true); self.playing = false; self.nowPlaying() }
                else if type == .ended && resume { self.player?.play(); self.player?.rate = Float(self.rate); self.playing = true; self.nowPlaying() }
            }
        }
    }

    var chapterName: String { item.map { Library.trackName($0, track) } ?? "" }

    /// openPlayer(it): a new book starts where it was left (2 s back), a finished one — from the start
    func open(_ it: LibItem) {
        if item?.id == it.id { if !playing { toggle() }; return }
        if item != nil { save(force: true); player?.pause() }
        item = it
        library?.openIds.insert(it.id)
        retry = 0
        setSleep(0)
        let s = it.state, k = min(EnglishCourse.int(s["track"]), max(0, it.files.count - 1)), done = JS.truthy(s["done"]) && k == it.files.count - 1
        rate = JS.truthy(s["rate"]) ? JS.number(s["rate"]) : 1
        Task { await load(done ? 0 : k, at: done ? 0 : max(0, (JS.truthy(s["time"]) ? JS.number(s["time"]) : 0) - 2), play: true) }
        if done { library?.setState(it.id, ["done": .bool(false), "track": .number(0), "time": .number(0)], soon: 6) }
        setupCommands()
    }

    func load(_ k: Int, at seconds: Double, play: Bool) async {
        guard let it = item, k >= 0, k < it.files.count else { return }
        let f = it.files[k]
        track = k; time = seconds; duration = f.seconds; loading = true
        let url: URL
        do {
            if let local = library?.localURL(f), library?.local.contains(f.id) == true, FileManager.default.fileExists(atPath: local.path) { url = local }
            else if library?.demo == true { loading = false; nowPlaying(); return }
            else { url = try await library!.link(f) }
        } catch {
            loading = false
            problem = String(describing: error)
            return
        }
        guard item?.id == it.id, track == k else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [])
        try? AVAudioSession.sharedInstance().setActive(true)
        let p = player ?? AVPlayer()
        if player == nil {
            player = p
            p.automaticallyWaitsToMinimizeStalling = true
            timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] t in
                Task { @MainActor in self?.tick(t.seconds) }
            }
        }
        let playerItem = AVPlayerItem(url: url)
        playerItem.audioTimePitchAlgorithm = .timeDomain
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: playerItem, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.ended() }
        }
        statusObserver = playerItem.observe(\.status) { [weak self] pi, _ in
            let failed = pi.status == .failed, ready = pi.status == .readyToPlay, d = pi.duration.seconds
            Task { @MainActor in
                guard let self else { return }
                if ready { self.loading = false; self.retry = 0; if d.isFinite && d > 0 { self.duration = d }; self.nowPlaying() }
                if failed { await self.failed() }
            }
        }
        p.replaceCurrentItem(with: playerItem)
        if seconds > 0 { _ = await p.seek(to: CMTime(seconds: seconds, preferredTimescale: 600)) }
        if play { p.playImmediately(atRate: Float(rate)); playing = true } else { playing = false }
        library?.setState(it.id, ["track": .number(Double(k)), "time": .number((seconds * 10).rounded() / 10)], soon: 6)
        nowPlaying()
    }

    /// the link expired or the network dropped: a new link and on from the same place (twice), then say so
    private func failed() async {
        guard let it = item else { return }
        if retry < 2 {
            retry += 1
            library?.forgetLink(it.files[track])
            try? await Task.sleep(nanoseconds: 800_000_000)
            await load(track, at: time, play: playing)
        } else {
            loading = false; playing = false; retry = 0
            problem = "Аудио не загрузилось. Проверь интернет и нажми «Играть» ещё раз."
            nowPlaying()
        }
    }

    private func tick(_ t: Double) {
        guard item != nil, !loading, t.isFinite else { return }
        time = t
        if let d = player?.currentItem?.duration.seconds, d.isFinite, d > 0 { duration = d }
        if Date().timeIntervalSince(savedAt) > 15 { save(force: false) }
        if sleep > 0, let end = sleepEnd, end <= Date() { fadeOut() }
    }

    private func ended() {
        guard let it = item else { return }
        if sleep == -1 { setSleep(0); playing = false; save(force: true); nowPlaying(); return }
        if track < it.files.count - 1 { Task { await load(track + 1, at: 0, play: true) } }
        else {
            playing = false
            library?.setState(it.id, ["track": .number(Double(track)), "time": .number(duration), "done": .bool(true)], soon: 0)
            library?.model?.showToast("«\(it.title)» прослушана до конца.")
            nowPlaying()
        }
    }

    /// saveAudio(): the place now
    func save(force: Bool) {
        guard let it = item, !loading else { return }
        savedAt = Date()
        library?.setState(it.id, ["track": .number(Double(track)), "time": .number((time * 10).rounded() / 10), "rate": .number(rate)], soon: force ? 0.8 : 6)
    }

    func toggle() {
        guard let p = player, item != nil else {
            if let it = item { Task { await load(track, at: time, play: true) } ; _ = it }
            return
        }
        if playing { p.pause(); playing = false; save(force: true) }
        else {
            if p.currentItem == nil { Task { await load(track, at: time, play: true) }; return }
            try? AVAudioSession.sharedInstance().setActive(true)
            p.playImmediately(atRate: Float(rate)); playing = true
        }
        nowPlaying()
    }

    /// jump(sec): across the edge of a chapter into the next or the previous one
    func jump(_ sec: Double) {
        guard let it = item, let p = player else { return }
        let t = time + sec, dur = duration > 0 ? duration : it.files[track].seconds
        if t < 0 && track > 0 { Task { await load(track - 1, at: max(0, it.files[track - 1].seconds + t), play: playing) }; return }
        if dur > 0 && t > dur - 0.5 && track < it.files.count - 1 { Task { await load(track + 1, at: 0, play: playing) }; return }
        let to = max(0, dur > 0 ? min(dur - 0.3, t) : t)
        time = to
        p.seek(to: CMTime(seconds: to, preferredTimescale: 600))
        save(force: false)
        nowPlaying()
    }

    func seek(_ t: Double) {
        time = t
        player?.seek(to: CMTime(seconds: t, preferredTimescale: 600))
        save(force: false)
        nowPlaying()
    }

    func chapter(_ k: Int) { Task { await load(k, at: 0, play: true) } }

    func setRate(_ r: Double) {
        rate = r
        if playing { player?.rate = Float(r) }
        save(force: false)
        nowPlaying()
    }

    /// the next speed of RATES
    func nextRate() {
        let i = Library.rates.firstIndex { abs($0 - rate) < 0.01 } ?? 1
        setRate(Library.rates[(i + 1) % Library.rates.count])
    }

    func setSleep(_ m: Int) {
        sleep = m
        sleepEnd = m > 0 ? Date().addingTimeInterval(Double(m) * 60) : nil
        player?.volume = 1
        sleepTask?.cancel()
        if m > 0 {
            sleepTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(m) * 60_000_000_000)
                guard !Task.isCancelled else { return }
                self?.fadeOut()
            }
        }
    }

    func nextSleep() -> String {
        let i = Library.sleep.firstIndex(of: sleep) ?? 0
        setSleep(Library.sleep[(i + 1) % Library.sleep.count])
        return sleep == -1 ? "Остановлю в конце главы." : sleep > 0 ? "Остановлю через \(sleep) мин." : "Таймер сна выключен."
    }

    private func fadeOut() {
        guard let p = player, sleep > 0 else { return }
        sleep = 0; sleepEnd = nil
        Task { [weak self] in
            var v: Float = 1
            while v > 0 {
                v -= 0.1
                p.volume = max(0, v)
                try? await Task.sleep(nanoseconds: 400_000_000)
            }
            p.pause(); p.volume = 1
            self?.playing = false
            self?.save(force: true)
            self?.nowPlaying()
        }
    }

    /// a bookmark here: chapter, time, the label the site writes
    func mark() {
        guard let it = item else { return }
        var marks = it.marks
        marks.insert(.object(["track": .number(Double(track)), "time": .number((time * 10).rounded() / 10),
                              "label": .string("\(it.files.count > 1 ? "Глава \(track + 1) · " : "")\(Library.clock(time))"),
                              "where": .string(Library.trackName(it, track)), "at": .number(AppModel.nowMS())]), at: 0)
        if marks.count > 200 { marks = Array(marks.prefix(200)) }
        library?.setState(it.id, ["marks": .array(marks)], soon: 1.5)
        item = library?.item(it.id) ?? item
    }

    func goMark(_ m: JSONValue) {
        let k = EnglishCourse.int(m["track"]), t = JS.number(m["time"])
        if k == track { seek(t.isFinite ? t : 0) } else { Task { await load(k, at: t.isFinite ? t : 0, play: true) } }
    }

    func dropMark(_ i: Int) {
        guard let it = library?.item(item?.id ?? -1) else { return }
        var marks = it.marks
        guard i < marks.count else { return }
        marks.remove(at: i)
        library?.setState(it.id, ["marks": .array(marks)], soon: 1.5)
        item = library?.item(it.id) ?? item
    }

    func refreshItem() { if let id = item?.id, let it = library?.item(id) { item = it } }

    /// stopAudio(): the place saved, the player closed
    func stop() {
        guard let it = item else { return }
        save(force: true)
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        playing = false
        library?.openIds.remove(it.id)
        item = nil
        setSleep(0)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        Task { await library?.flush() }
    }

    /// the total left and the share listened (tick() of the site)
    var totalLine: String {
        guard let it = item, it.seconds > 0 else { return "" }
        let done = it.files.prefix(track).reduce(0) { $0 + $1.seconds }
        return "Осталось \(Library.longTime(max(0, (it.seconds - done - time) / rate))) · \(Int((min(1, (done + time) / it.seconds) * 100).rounded(.down)))%"
    }

    // MARK: the lock screen (Media Session of the site)

    private func nowPlaying() {
        guard let it = item else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: it.files.count > 1 ? Library.trackName(it, track) : it.title,
            MPMediaItemPropertyArtist: it.author.isEmpty ? "Apollo" : it.author,
            MPMediaItemPropertyAlbumTitle: it.title,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: time,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? rate : 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: rate,
            MPNowPlayingInfoPropertyChapterNumber: track,
            MPNowPlayingInfoPropertyChapterCount: it.files.count,
        ]
        if let icon = UIImage(named: "AppIcon") ?? UIImage(named: "ApolloMark") {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: icon.size) { _ in icon }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        let c = MPRemoteCommandCenter.shared()
        c.nextTrackCommand.isEnabled = it.files.count > 1
        c.previousTrackCommand.isEnabled = it.files.count > 1
    }

    private func setupCommands() {
        guard !commandsReady else { return }
        commandsReady = true
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in Task { @MainActor in if self?.playing == false { self?.toggle() } }; return .success }
        c.pauseCommand.addTarget { [weak self] _ in Task { @MainActor in if self?.playing == true { self?.toggle() } }; return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in Task { @MainActor in self?.toggle() }; return .success }
        c.skipBackwardCommand.preferredIntervals = [15]
        c.skipForwardCommand.preferredIntervals = [30]
        c.skipBackwardCommand.addTarget { [weak self] _ in Task { @MainActor in self?.jump(-15) }; return .success }
        c.skipForwardCommand.addTarget { [weak self] _ in Task { @MainActor in self?.jump(30) }; return .success }
        c.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in if let s = self, let it = s.item, s.track < it.files.count - 1 { await s.load(s.track + 1, at: 0, play: true) } }
            return .success
        }
        c.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in if let s = self, s.track > 0 { await s.load(s.track - 1, at: 0, play: true) } }
            return .success
        }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            Task { @MainActor in self?.seek(e.positionTime) }
            return .success
        }
    }
}
