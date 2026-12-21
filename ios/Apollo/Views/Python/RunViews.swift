import ApolloCore
import SwiftUI

/// What a run or a check shows under the editor, as #out-… of the site.
enum RunOutput: Equatable {
    case loading(String)
    case message(String, ok: Bool?)
    /// «Запустить»: the output and the error; `want` — the learner's expected output to compare with
    case run(PyResult, want: String?)
    /// «Отправить на проверку»: dots per test, the count, the first failed test
    case tests(PyResult, solvedNote: String)
}

/// whitespace-only input is invisible: name it (showIn of the site)
func showIn(_ s: String) -> String {
    guard s.allSatisfy({ $0.isWhitespace }) else { return s }
    let flat = s.replacingOccurrences(of: "\n", with: "")
    return flat.isEmpty ? "(пустая строка)" : flat.replacingOccurrences(of: " ", with: "␣")
}

struct RunOutputView: View {
    let output: RunOutput
    /// the tests of the task: shown or hidden, and what the first failed one shows (label, text) pairs
    let tests: [JSONValue]
    let describe: (JSONValue, PyResult.Test) -> [(String, String)]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            switch output {
            case .loading(let note):
                HStack(spacing: 8) { ProgressView(); Text(note).font(.subheadline).foregroundStyle(Palette.muted) }
            case .message(let text, let ok):
                Text(text).font(.subheadline).foregroundStyle(ok == false ? Palette.bad : ok == true ? Palette.ok : Palette.ink)
            case .run(let r, let want):
                runView(r, want: want)
            case .tests(let r, let solvedNote):
                FlowLayout(spacing: 6) {
                    ForEach(Array(r.results.enumerated()), id: \.offset) { k, x in
                        let shown = k < tests.count && JS.truthy(tests[k]["shown"])
                        Text("\(k + 1)")
                            .font(.caption.weight(.semibold).monospacedDigit())
                            .frame(minWidth: 26, minHeight: 26)
                            .foregroundStyle(.white)
                            .background((x.ok ? Palette.ok : Palette.bad).opacity(shown ? 1 : 0.6), in: Circle())
                            .accessibilityLabel("Тест \(k + 1)\(shown ? "" : " (скрытый)"): \(x.ok ? "пройден" : "не пройден")")
                    }
                }
                let all = r.allPassed == true
                Text("\(r.passed) из \(r.results.count) " + (all ? "— все тесты пройдены. " + solvedNote : "тестов пройдено."))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(all ? Palette.ok : Palette.ink)
                if let k = r.firstFailed, k < tests.count {
                    let shown = JS.truthy(tests[k]["shown"])
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Тест \(k + 1)\(shown ? "" : " (скрытый)") не пройден.").font(.subheadline.weight(.semibold))
                        ForEach(Array(describe(tests[k], r.results[k]).enumerated()), id: \.offset) { _, pair in
                            Text(pair.0).font(.caption2).foregroundStyle(Palette.muted)
                            ScrollView(.horizontal, showsIndicators: false) { Text(pair.1).font(.system(.footnote, design: .monospaced)) }
                        }
                        if let err = r.results[k].err {
                            Text("ошибка").font(.caption2).foregroundStyle(Palette.muted)
                            Text(err).font(.system(.footnote, design: .monospaced)).foregroundStyle(Palette.bad)
                        }
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.bad.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12))
    }

    @ViewBuilder
    func runView(_ r: PyResult, want: String?) -> some View {
        let out = r.out ?? ""
        if let want, !want.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, r.err == nil {
            let same = PythonCourse.normOut(out) == PythonCourse.normOut(want)
            Text(same ? "Совпало с ожидаемым выводом." : "Не совпало с ожидаемым выводом.").font(.subheadline.weight(.semibold))
                .foregroundStyle(same ? Palette.ok : Palette.bad)
            Text("Это только твой тест — засчитывает задачу кнопка «Отправить на проверку».").font(.caption).foregroundStyle(Palette.muted)
            labelled("вывод", out.isEmpty ? "(пусто)" : out, Palette.ink)
            if !same { labelled("ожидалось", want, Palette.ink) }
        } else {
            labelled("вывод", out.isEmpty ? "(пусто)" : out, Palette.ink)
            if let err = r.err { labelled("ошибка", err, Palette.bad) }
        }
    }

    func labelled(_ label: String, _ text: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption2.weight(.semibold)).foregroundStyle(Palette.muted)
            ScrollView(.horizontal, showsIndicators: false) {
                Text(text).font(.system(.footnote, design: .monospaced)).foregroundStyle(color).textSelection(.enabled)
            }
        }
    }
}

extension AppModel {
    /// Runs a job and turns what happened into what the screen shows. Returns the result, or nil when Python did not
    /// load (then nothing is recorded, as on the site).
    func runPython(_ job: JSONValue, limit: Int, show: (RunOutput) -> Void) async -> PyResult? {
        show(.loading(runner.note))
        do {
            return try await runner.run(job, limit: limit)
        } catch PythonRunner.Failure.notLoaded(let why) {
            show(.message("Python не загрузился: \(why). Проверь интернет и попробуй ещё раз.", ok: false))
            return nil
        } catch {
            show(.message("Python не загрузился: \(error.localizedDescription). Проверь интернет и попробуй ещё раз.", ok: false))
            return nil
        }
    }
}
