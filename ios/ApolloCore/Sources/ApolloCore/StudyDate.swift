import Foundation

/// Study days are written as "2026-12-21", as on the site. "Today" is taken in the site's time zone (Asia/Qyzylorda),
/// so the phone and the site agree on which day it is.
public enum StudyDate {
    public static let timeZone = TimeZone(identifier: "Asia/Qyzylorda") ?? TimeZone(secondsFromGMT: 5 * 3600)!

    static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    public static func today(_ now: Date = Date()) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        let p = c.dateComponents([.year, .month, .day], from: now)
        return format(p.year!, p.month!, p.day!)
    }

    static func format(_ y: Int, _ m: Int, _ d: Int) -> String {
        String(y).leftPadded(to: 4) + "-" + String(m).leftPadded(to: 2) + "-" + String(d).leftPadded(to: 2)
    }

    /// noon UTC of the day, as the site's new Date(s+'T12:00:00Z')
    public static func noon(_ s: String) -> Date? {
        let parts = s.split(separator: "-", omittingEmptySubsequences: false)
        guard s.utf8.count == 10, parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }),
              let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]) else { return nil }
        let date = utc.date(from: DateComponents(year: y, month: m, day: d, hour: 12))
        guard let date else { return nil }
        let back = utc.dateComponents([.year, .month, .day], from: date)
        return back.year == y && back.month == m && back.day == d ? date : nil
    }

    /// dateValid() of the site: a real calendar day in the form YYYY-MM-DD
    public static func isValid(_ s: String?) -> Bool { s.flatMap(noon) != nil }

    public static func isValid(_ v: JSONValue?) -> Bool { isValid(v?.string) }

    /// add(s, n) of the site
    public static func add(_ s: String, _ n: Int) -> String? {
        guard let d = noon(s), let r = utc.date(byAdding: .day, value: n, to: d) else { return nil }
        let p = utc.dateComponents([.year, .month, .day], from: r)
        return format(p.year!, p.month!, p.day!)
    }

    /// getUTCDay(): 0 — Sunday … 6 — Saturday
    public static func weekday(_ s: String) -> Int? {
        guard let d = noon(s) else { return nil }
        return utc.component(.weekday, from: d) - 1
    }

    /// whole days from b to a
    public static func diff(_ a: String, _ b: String) -> Int? {
        guard let x = noon(a), let y = noon(b) else { return nil }
        return Int((x.timeIntervalSince(y) / 86_400).rounded())
    }
}
