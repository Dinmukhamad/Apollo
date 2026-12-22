import ApolloCore
import SwiftUI

/// The mini player at the bottom of every tab (the site's mini player): the book, the chapter, play and pause.
struct MiniPlayer: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let p = model.library.player
        if let it = p.item {
            HStack(spacing: 10) {
                Button { p.showFull = true } label: {
                    HStack(spacing: 10) {
                        BookCover(item: it).scaleEffect(0.5).frame(width: 42, height: 42)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(it.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text(it.files.count > 1 ? "Глава \(p.track + 1) из \(it.files.count) · \(Library.clock(p.time))" : Library.clock(p.time))
                                .font(.caption).foregroundStyle(Palette.muted).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Открыть плеер: \(it.title)")
                Button { p.jump(-15) } label: { Image(systemName: "gobackward.15").font(.title3) }.accessibilityLabel("Назад на 15 секунд")
                Button { p.toggle() } label: {
                    Group { if p.loading { ProgressView() } else { Image(systemName: p.playing ? "pause.fill" : "play.fill").font(.title2) } }
                        .frame(width: 40, height: 40)
                }
                .accessibilityLabel(p.playing ? "Пауза" : "Играть")
                Button { p.stop() } label: { Image(systemName: "xmark").font(.subheadline) }.accessibilityLabel("Закрыть плеер")
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(alignment: .bottom) {
                GeometryReader { g in
                    Capsule().fill(Palette.now).frame(width: g.size.width * (p.duration > 0 ? min(1, p.time / p.duration) : 0), height: 2)
                }
                .frame(height: 2).padding(.horizontal, 14)
            }
            .shadow(color: .black.opacity(0.15), radius: 10, y: 4)
            .padding(.horizontal, 12)
        }
    }
}

/// The full player (paintPlayer): the cover, the chapter, the time, the controls, the speed, the sleep timer, bookmarks.
struct PlayerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var seeking: Double?
    @State private var chapters = false

    var body: some View {
        let p = model.library.player
        NavigationStack {
            ScrollView {
                if let it = p.item {
                    VStack(spacing: 18) {
                        BookCover(item: it, big: true).padding(.top, 8)
                        VStack(spacing: 4) {
                            Text(it.title).font(.title3.weight(.bold)).multilineTextAlignment(.center)
                            if !it.author.isEmpty { Text(it.author).foregroundStyle(Palette.muted) }
                            Text(it.files.count > 1 ? "Глава \(p.track + 1) из \(it.files.count) · \(p.chapterName)" : p.chapterName)
                                .font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
                            Text(p.totalLine).font(.caption).foregroundStyle(Palette.muted)
                        }
                        VStack(spacing: 4) {
                            Slider(value: Binding(get: { seeking ?? p.time }, set: { seeking = $0 }), in: 0...max(1, p.duration), onEditingChanged: { editing in
                                if !editing, let v = seeking { p.seek(v); seeking = nil }
                            })
                            HStack {
                                Text(Library.clock(seeking ?? p.time))
                                Spacer()
                                Text("−" + Library.clock(max(0, p.duration - (seeking ?? p.time))))
                            }
                            .font(.caption.monospacedDigit()).foregroundStyle(Palette.muted)
                        }
                        HStack(spacing: 28) {
                            Button { if p.track > 0 { p.chapter(p.track - 1) } } label: { Image(systemName: "backward.end.fill").font(.title2) }
                                .disabled(p.track == 0).accessibilityLabel("Предыдущая глава")
                            Button { p.jump(-15) } label: { Image(systemName: "gobackward.15").font(.title) }.accessibilityLabel("Назад на 15 секунд")
                            Button { p.toggle() } label: {
                                Group { if p.loading { ProgressView().controlSize(.large) } else { Image(systemName: p.playing ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 64)) } }
                                    .frame(width: 70, height: 70)
                            }
                            .accessibilityLabel(p.playing ? "Пауза" : "Играть")
                            Button { p.jump(30) } label: { Image(systemName: "goforward.30").font(.title) }.accessibilityLabel("Вперёд на 30 секунд")
                            Button { if p.track < it.files.count - 1 { p.chapter(p.track + 1) } } label: { Image(systemName: "forward.end.fill").font(.title2) }
                                .disabled(p.track >= it.files.count - 1).accessibilityLabel("Следующая глава")
                        }
                        .buttonStyle(.plain)
                        HStack(spacing: 10) {
                            Button { p.nextRate() } label: { Text(String(format: "%g×", p.rate).replacingOccurrences(of: ".", with: ",")) }
                                .buttonStyle(PillButtonStyle()).accessibilityLabel("Скорость")
                            Button { model.showToast(p.nextSleep()) } label: {
                                Label(p.sleep == -1 ? "конец главы" : p.sleep > 0 ? sleepLeft(p) : "сон", systemImage: "moon")
                            }
                            .buttonStyle(PillButtonStyle(primary: p.sleep != 0)).accessibilityLabel("Таймер сна")
                            Button { p.mark(); model.showToast("Закладка добавлена.") } label: { Label("Закладка", systemImage: "bookmark") }
                                .buttonStyle(PillButtonStyle())
                        }
                        if it.files.count > 1 {
                            DisclosureGroup(isExpanded: $chapters) {
                                ForEach(Array(it.files.enumerated()), id: \.offset) { k, f in
                                    Button { p.chapter(k) } label: {
                                        HStack {
                                            Text("\(k + 1). \(Library.trackName(it, k))").fontWeight(k == p.track ? .semibold : .regular).lineLimit(1)
                                            Spacer()
                                            if f.seconds > 0 { Text(Library.clock(f.seconds)).font(.caption.monospacedDigit()).foregroundStyle(Palette.muted) }
                                        }
                                        .padding(.vertical, 4)
                                    }
                                    .buttonStyle(.plain)
                                }
                            } label: { Text("Главы").font(.headline) }
                            .tint(Palette.ink)
                        }
                        let marks = it.marks
                        if !marks.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Закладки").font(.headline)
                                ForEach(Array(marks.enumerated()), id: \.offset) { i, m in
                                    HStack {
                                        Button { p.goMark(m) } label: {
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(JS.text(m["label"]))
                                                Text(JS.text(m["where"])).font(.caption).foregroundStyle(Palette.muted)
                                            }
                                        }
                                        .buttonStyle(.plain)
                                        Spacer()
                                        Button { p.dropMark(i) } label: { Image(systemName: "trash").foregroundStyle(Palette.muted) }
                                            .buttonStyle(.plain).accessibilityLabel("Удалить закладку")
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        if let problem = p.problem { Note(tint: Palette.bad) { Text(problem) } }
                    }
                    .padding(20)
                } else {
                    Text("Ничего не играет.").foregroundStyle(Palette.muted).padding(40)
                }
            }
            .background(Palette.bg)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button { dismiss() } label: { Image(systemName: "chevron.down") }.accessibilityLabel("Свернуть") }
                ToolbarItem(placement: .confirmationAction) { Button("Закрыть") { p.stop(); dismiss() } }
            }
        }
    }

    func sleepLeft(_ p: AudioPlayer) -> String {
        guard let end = p.sleepEnd else { return "сон" }
        return Library.clock(max(0, end.timeIntervalSinceNow))
    }
}
