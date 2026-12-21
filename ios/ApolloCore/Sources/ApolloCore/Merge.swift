import Foundation

/// The site's merge3() (index.html), in Swift: when this phone and another device both changed the Python course
/// records, what changed on one side only is taken from that side, what changed on both — from the later save.
///
/// One thing more than the site: sections and fields the site does not know (it drops them when it loads the records)
/// are merged the same way instead of being lost, so a newer site's fields survive the app.
public enum PythonMerge {
    static var one: [String] { Site.rules.merge.one }      // start, activeWeek, theme, pauses
    static var maps: [String] { Site.rules.merge.maps }    // days, reviews, quiz, tasks, scores, gates, passed, plan
    static var notes: [String] { Site.rules.merge.notes }  // recall, steps, code, journal, … focus

    /// pick3 of the site. nil is a missing value (undefined): the base did not have it, or the side removed it.
    static func pick3(_ base: JSONValue?, _ local: JSONValue?, _ remote: JSONValue?, localWins: Bool) -> JSONValue? {
        if local == remote || local == base { return remote }
        if remote == base { return local }
        return localWins ? local : remote
    }

    static func mergeMap(_ base: JSONValue?, _ local: JSONValue?, _ remote: JSONValue?, localWins: Bool) -> JSONValue {
        let b = base?.object, l = local?.object ?? [:], r = remote?.object ?? [:]
        var out: [String: JSONValue] = [:]
        for key in Set(l.keys).union(r.keys) {
            if let v = pick3(b?[key], l[key], r[key], localWins: localWins) { out[key] = v }
        }
        return .object(out)
    }

    /// - Parameters:
    ///   - base: the last version this phone and the database agreed on; nil when it is not known
    ///   - localWins: this phone saved later than the database version (ui.savedAt > saved_at on the site)
    public static func merge(base: JSONValue?, local: JSONValue, remote: JSONValue, localWins: Bool) -> JSONValue {
        let known = Set(one + maps + ["notes"])
        var out = remote.object ?? [:]
        for key in one {
            out[key] = pick3(base?[key], local[key], remote[key], localWins: localWins)
        }
        for key in maps {
            out[key] = mergeMap(base?[key], local[key], remote[key], localWins: localWins)
        }
        // fields of a newer site: merged like a field of the course, none of them is dropped
        for key in Set(local.object?.keys.map { $0 } ?? []).union(remote.object?.keys.map { $0 } ?? []) where !known.contains(key) {
            if key == "version" { out[key] = remote[key] ?? local[key]; continue }
            out[key] = pick3(base?[key], local[key], remote[key], localWins: localWins)
        }
        var n: [String: JSONValue] = [:]
        let bn = base?["notes"], ln = local["notes"], rn = remote["notes"]
        for key in notes {
            n[key] = mergeMap(bn?[key], ln?[key], rn?[key], localWins: localWins)
        }
        let knownNotes = Set(notes)
        for key in Set(ln?.object?.keys.map { $0 } ?? []).union(rn?.object?.keys.map { $0 } ?? []) where !knownNotes.contains(key) {
            if let v = pick3(bn?[key], ln?[key], rn?[key], localWins: localWins) { n[key] = v }
        }
        out["notes"] = .object(n)
        return .object(out)
    }
}

/// The merge of the English course (merge() in public/english.js): every record (step, card, mistake) carries `upd`,
/// the later one wins; minutes of a day — the larger; the days with a flame — from both sides.
public enum EnglishMerge {
    /// newer(a, b) of english.js: b only when it is strictly newer
    static func newer(_ a: JSONValue?, _ b: JSONValue?) -> JSONValue? {
        if !JS.truthy(a) { return b }
        if !JS.truthy(b) { return a }
        let ua = JS.truthy(a?["upd"]) ? JS.number(a?["upd"]) : 0
        let ub = JS.truthy(b?["upd"]) ? JS.number(b?["upd"]) : 0
        return ub > ua ? b : a
    }

    static func mergeMap(_ a: JSONValue?, _ b: JSONValue?) -> JSONValue {
        let x = a?.object ?? [:], y = b?.object ?? [:]
        var out: [String: JSONValue] = [:]
        for key in Set(x.keys).union(y.keys) {
            if let v = newer(x[key], y[key]) { out[key] = v }
        }
        return .object(out)
    }

    /// merge(local, remote). The site also drops four fields of its earlier course (words, game, recs, stats);
    /// the app keeps whatever it got, and the site removes them itself.
    public static func merge(local: JSONValue, remote: JSONValue?) -> JSONValue {
        guard let remote, remote.object != nil else { return local }
        var out = remote.object ?? [:]
        for (k, v) in local.object ?? [:] { out[k] = v }
        out["version"] = .number(1)

        var time = remote["time"]?.object ?? [:]
        for (d, m) in local["time"]?.object ?? [:] {
            let mine = JS.number(m), theirs = JS.truthy(time[d]) ? JS.number(time[d]) : 0
            time[d] = .number(mine.isNaN || theirs.isNaN ? .nan : max(mine, theirs))
        }
        out["time"] = .object(time)

        var days = remote["days"]?.object ?? [:]
        for (k, v) in local["days"]?.object ?? [:] { days[k] = v }
        out["days"] = .object(days)

        // start: the earlier of the two
        let ls = local["start"], rs = remote["start"]
        let fallback = JS.truthy(rs) ? rs : ls
        if let l = ls?.string, let f = fallback?.string, JS.less(l, f) { out["start"] = ls } else { out["start"] = fallback }

        out["steps"] = mergeMap(local["steps"], remote["steps"])
        out["cards"] = mergeMap(local["cards"], remote["cards"])
        out["errors"] = mergeMap(local["errors"], remote["errors"])
        out["settings"] = newer(local["settings"], remote["settings"])
        return .object(out)
    }
}
