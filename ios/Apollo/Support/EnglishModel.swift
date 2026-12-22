import ApolloCore
import AVFoundation
import Foundation
import Observation
import Speech

/// The English course in the app: its records change through ApolloCore/English.swift exactly as public/english.js
/// changes them; the months come from /api/content/english/…; checks and conversations go to the site's own API.
extension AppModel {
    var englishCourse: EnglishCourse { EnglishCourse(state: englishState, months: enMonths) }
    static func nowMS() -> Double { (Date().timeIntervalSince1970 * 1000).rounded() }

    /// A change of the English records. The screens see it at once; the records on the phone get the same change
    /// (with the same moment) in order, and the database a moment later.
    @discardableResult
    func editEnglish<T>(_ change: @escaping @Sendable (inout EnglishCourse, Double) -> T) -> T {
        lastTouch = Date()
        let now = Self.nowMS(), months = enMonths
        var local = englishCourse
        let result = change(&local, now)
        if local.state != englishState {
            englishState = local.state
            english = EnglishSummary(state: local.state, today: StudyDate.today())
            enPending += 1
            let previous = enLastEdit, start = EnglishCourse.initial(today: StudyDate.today())
            enLastEdit = Task { [weak self] in
                await previous?.value
                guard let self, let sy = self.syncers[.english] else { return }
                await sy.edit(starting: start) { s in
                    var c = EnglishCourse(state: s, months: months)
                    _ = change(&c, now)
                    s = c.state
                }
                self.enPending -= 1
                self.schedulePush()
            }
        }
        return result
    }

    /// english/months.json and every month in it: the copy on the phone at once, then the server's
    func loadEnglish() async {
        guard let content else { return }
        if enMonths.isEmpty, let list = await content.local("english/months.json") {
            var got: [EnMonth] = []
            for (n, file) in EnMonth.list(list) { if let m = await content.local("english/\(file).json") { got.append(EnMonth(n: n, json: m)) } }
            if !got.isEmpty { enMonths = got; settleEnglish() }
        }
        do {
            let list = try await withWaking { try await content.json("english/months.json") }
            var got: [EnMonth] = []
            for (n, file) in EnMonth.list(list) {
                got.append(EnMonth(n: n, json: try await withWaking { try await content.json("english/\(file).json") }))
            }
            enMonthsError = nil
            if got != enMonths { enMonths = got; settleEnglish() }
        } catch APIError.unauthorized {
            sessionLost()
        } catch {
            if enMonths.isEmpty {
                enMonthsError = (error as? APIError) == .offline
                    ? "Уроки ещё не сохранены на телефоне, а сервер не отвечает. Бесплатный сервер просыпается до минуты — попробуй ещё раз."
                    : String(describing: error)
            }
        }
    }

    /// render() of the site: «где я» for «Мои курсы» and the day's flame
    func settleEnglish() {
        guard englishState != nil || !enMonths.isEmpty else { return }
        let lit = editEnglish { c, now in c.settle(now: now) }
        _ = lit
    }

    /// submit(key): the answer goes to Claude; the verdict is recorded as the site records it. nil — sent, else why not.
    func englishCheck(_ key: String) async -> String? {
        let c = englishCourse
        guard let p = c.place(of: key), !enChecking.contains(key) else { return nil }
        guard c.taskState(p.m, p.task, today: StudyDate.today()).open else { return nil }
        speech.stopDictation()
        let answer = c.answer(p.m, p.task)
        guard EnglishCourse.hasWords(answer) else {
            return p.task.type == "roleplay" ? "Сначала поговори с Claude или вставь свои реплики." : "Сначала напиши или надиктуй ответ."
        }
        guard aiOn else { return demo ? "В демо проверки Claude нет." : "Проверка работает после входа." }
        enChecking.insert(key)
        defer { enChecking.remove(key) }
        do {
            let data = try await withWaking { try await self.api.englishCheck(month: p.m, taskId: p.task.id, answer: answer) }
            let done = editEnglish { c, now in c.record(key, answer: answer, data: data, now: now) }
            if let done {
                showToast(done.message)
                if done.dayDone {
                    let d = p.day
                    showToast(d.isBoss ? "Все задания босса сданы на проверку." : "Урок сделан!\(d.phrases.isEmpty ? "" : " Фразы дня — в карточках.")")
                }
                if let r = done.reward, !r.isEmpty { showToast("Награда: " + r) }
            }
            return nil
        } catch APIError.unauthorized {
            sessionEnded(); return "Нужно войти."
        } catch APIError.offline {
            return "Нет связи с сервером. Бесплатный сервер просыпается до минуты — попробуй ещё раз."
        } catch {
            return String(describing: error)
        }
    }

    /// send(key): my line to Claude; its answer is recorded and read aloud while the task is on the screen
    func englishTalk(_ key: String, _ text: String, onScreen: @escaping () -> Bool) async -> String? {
        let c = englishCourse
        guard let p = c.place(of: key), enSending[key] == nil, !text.jsTrimmed.isEmpty else { return nil }
        guard aiOn else { return demo ? "В демо Claude не отвечает." : "Разговор работает после входа." }
        let mine = text.jsTrimmed
        speech.stopDictation()
        enSending[key] = mine
        defer { enSending[key] = nil }
        do {
            let reply = try await withWaking { try await self.api.englishTalk(c.talkBody(key, p.task, text: mine)) }
            editEnglish { c, now in c.recordTalk(key, mine: mine, reply: reply, now: now) }
            if onScreen() { speech.say(JS.text(reply["reply"]), rate: englishCourse.rate) }
            return nil
        } catch APIError.unauthorized {
            sessionEnded(); return "Нужно войти."
        } catch APIError.offline {
            return "Нет связи с сервером. Бесплатный сервер просыпается до минуты — попробуй ещё раз."
        } catch {
            return String(describing: error)
        }
    }
}

/// Speech in the English course: phrases read aloud (AVSpeechSynthesizer, as speechSynthesis of the site),
/// dictation into a field (Speech framework, as SpeechRecognition of the site), and a recording of my own voice
/// kept on this phone only to listen to myself (the site does not keep voice any more).
@MainActor
@Observable
final class Speech: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
    /// what is being read now
    private(set) var speaking: String?
    /// the field dictation writes into now, and what it heard so far
    private(set) var listening: String?
    private(set) var heard = ""
    /// the task whose answer is being recorded or played
    private(set) var recording: String?
    private(set) var playing: String?

    @ObservationIgnored private let synth = AVSpeechSynthesizer()
    @ObservationIgnored private var queue: [(String, Float)] = []
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var player: AVAudioPlayer?

    override init() {
        super.init()
        synth.delegate = self
    }

    // MARK: reading aloud

    /// the site's rate (1 — normal speech of the voice, 0.65 — slowly) on the scale of AVSpeechUtterance
    static func rate(_ r: Double) -> Float {
        let base = Double(AVSpeechUtteranceDefaultSpeechRate)
        return Float(min(Double(AVSpeechUtteranceMaximumSpeechRate), max(Double(AVSpeechUtteranceMinimumSpeechRate), base * r)))
    }

    static let voice: AVSpeechSynthesisVoice? = {
        let us = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == "en-US" }
        return us.first { $0.quality == .premium } ?? us.first { $0.quality == .enhanced } ?? AVSpeechSynthesisVoice(language: "en-US")
    }()

    func say(_ text: String, slow: Bool = false, rate: Double = 0.9) {
        guard !text.isEmpty else { return }
        stopDictation()
        synth.stopSpeaking(at: .immediate)
        queue = []
        speak(text, Self.rate(slow ? 0.65 : rate))
    }

    /// «Прослушать все»: the phrases one after another
    func sayAll(_ lines: [String], rate: Double = 0.9) {
        stop()
        queue = lines.filter { !$0.isEmpty }.map { ($0, Self.rate(rate)) }
        next()
    }

    private func next() {
        guard !queue.isEmpty else { speaking = nil; return }
        let (t, r) = queue.removeFirst()
        speak(t, r)
    }

    private func speak(_ text: String, _ rate: Float) {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        let u = AVSpeechUtterance(string: text)
        u.voice = Self.voice
        u.rate = rate
        speaking = text
        synth.speak(u)
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
        Task { @MainActor in self.next() }
    }

    func stop() {
        queue = []
        synth.stopSpeaking(at: .immediate)
        speaking = nil
        stopDictation()
        stopRecording()
        stopPlaying()
    }

    // MARK: dictation

    enum DictationError: Error, CustomStringConvertible {
        case denied, unavailable, failed(String)
        var description: String {
            switch self {
            case .denied: return "Нет доступа к микрофону или распознаванию речи. Разреши их в Настройках → Apollo."
            case .unavailable: return "Распознавание английской речи сейчас недоступно. Можно говорить через микрофон на клавиатуре (English)."
            case .failed(let s): return "Не получилось распознать речь: \(s)"
            }
        }
    }

    /// Listens until stopped (or about a minute, the limit of the system): what is heard goes to `onText` as
    /// the field's text before + what was said. Text is not corrected by hand: a wrong word is a hint about pronunciation.
    func dictate(field: String, before: String, onText: @escaping (String) -> Void) async throws {
        if listening != nil { stopDictation(); return }
        stop()
        guard await Self.permitted() else { throw DictationError.denied }
        guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), rec.isAvailable else { throw DictationError.unavailable }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.duckOthers, .defaultToSpeaker])
            try session.setActive(true, options: .notifyOthersOnDeactivation)
        } catch { throw DictationError.failed(error.localizedDescription) }
        let engine = AVAudioEngine(), request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        let input = engine.inputNode, format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in request.append(buf) }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); throw DictationError.failed(error.localizedDescription) }
        self.engine = engine; self.request = request
        listening = field; heard = ""
        let joined: (String) -> String = { said in before.isEmpty ? said : before + (before.hasSuffix(" ") || before.hasSuffix("\n") ? "" : " ") + said }
        task = rec.recognitionTask(with: request) { [weak self] result, error in
            let text = result?.bestTranscription.formattedString, final = result?.isFinal ?? false
            Task { @MainActor in
                guard let self, self.listening == field else { return }
                if let text { self.heard = text; onText(joined(text)) }
                if final || error != nil { self.stopDictation() }
            }
        }
    }

    func stopDictation() {
        guard listening != nil || engine != nil else { return }
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        task?.finish()
        engine = nil; request = nil; task = nil
        listening = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    static func permitted() async -> Bool {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) } }
        guard speech else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }

    // MARK: my own voice, on this phone only

    static func file(_ key: String) -> URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("voice", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(key.replacingOccurrences(of: ":", with: "_") + ".m4a")
    }

    func hasRecording(_ key: String) -> Bool { FileManager.default.fileExists(atPath: Self.file(key).path) }

    func record(_ key: String) async throws {
        if recording == key { stopRecording(); return }
        stop()
        guard await AVAudioApplication.requestRecordPermission() else { throw DictationError.denied }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
        try session.setActive(true)
        let r = try AVAudioRecorder(url: Self.file(key), settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100,
                                                                     AVNumberOfChannelsKey: 1, AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue])
        r.record(forDuration: 300)
        recorder = r
        recording = key
    }

    func stopRecording() {
        guard recorder != nil else { return }
        recorder?.stop()
        recorder = nil
        recording = nil
    }

    func play(_ key: String) {
        if playing == key { stopPlaying(); return }
        stop()
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        guard let p = try? AVAudioPlayer(contentsOf: Self.file(key)) else { return }
        p.delegate = self
        p.play()
        player = p
        playing = key
    }

    func stopPlaying() {
        player?.stop()
        player = nil
        playing = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully: Bool) {
        Task { @MainActor in self.player = nil; self.playing = nil }
    }

    func deleteRecording(_ key: String) {
        if playing == key { stopPlaying() }
        try? FileManager.default.removeItem(at: Self.file(key))
    }
}
