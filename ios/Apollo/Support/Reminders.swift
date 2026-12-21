import ApolloCore
import Foundation
import UserNotifications

/// Reminders as local notifications (they need no paid Apple account and no network): a daily one at the chosen time,
/// one in the evening while the streak's goal of the day is not reached, and two for focus blocks — before leaving the
/// app breaks a block, and when the rest after a block is over. The settings stay on this phone (the site has no
/// reminders, and the records have no place for them).
enum Reminders {
    static let defaults = UserDefaults.standard
    static var daily: Bool { get { defaults.bool(forKey: "apollo.remind.on") } set { defaults.set(newValue, forKey: "apollo.remind.on") } }
    static var weekdaysOnly: Bool {
        get { defaults.object(forKey: "apollo.remind.weekdays") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "apollo.remind.weekdays") }
    }
    static var evening: Bool { get { defaults.bool(forKey: "apollo.remind.streak") } set { defaults.set(newValue, forKey: "apollo.remind.streak") } }
    static var hour: Int { get { defaults.object(forKey: "apollo.remind.h") as? Int ?? 9 } set { defaults.set(newValue, forKey: "apollo.remind.h") } }
    static var minute: Int { get { defaults.object(forKey: "apollo.remind.m") as? Int ?? 0 } set { defaults.set(newValue, forKey: "apollo.remind.m") } }
    static let eveningHour = 20

    static var center: UNUserNotificationCenter { UNUserNotificationCenter.current() }

    /// asks once; later answers come from Settings
    @discardableResult
    static func ask() async -> Bool {
        let s = await center.notificationSettings()
        switch s.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return true
        case .denied: return false
        default: return (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        }
    }

    static func allowed() async -> Bool {
        let s = await center.notificationSettings()
        return [.authorized, .provisional, .ephemeral].contains(s.authorizationStatus)
    }

    /// what a day's reminder says: the reviews due that day, otherwise the quest
    static func dailyText(_ rules: PythonRules, on d: String) -> String {
        let due = rules.reviewItems().filter { !$0.passed && !JS.less(d, $0.due) }.count
        let q = rules.nextQuest()
        let quest = q.allDone ? "Неделя \(q.week.n): пора на проверку недели." : "Квест дня: «\(q.week.days[q.day].title)»."
        if due > 0 { return "Повторение дня: \(due) \(plural(due, "тема ждёт", "темы ждут", "тем ждут")). \(quest)" }
        return quest + " Выбери план часов и начни."
    }

    /// the next 7 days, from the records as they are now; called whenever the records change
    static func schedule(_ rules: PythonRules) async {
        let ids = (0..<8).map { "apollo.daily.\($0)" } + ["apollo.evening"]
        center.removePendingNotificationRequests(withIdentifiers: ids)
        guard daily || evening, await allowed() else { return }
        let today = StudyDate.today()
        var cal = Calendar.current
        cal.timeZone = .current
        if daily {
            for k in 0..<7 {
                guard let d = StudyDate.add(today, k), let wd = StudyDate.weekday(d) else { continue }
                if weekdaysOnly && (wd == 0 || wd == 6) { continue }
                guard let comps = components(d, hour: hour, minute: minute), let when = cal.date(from: comps), when > Date() else { continue }
                add("apollo.daily.\(k)", title: "Apollo · Python Backend", body: dailyText(rules, on: d), at: comps)
            }
        }
        if evening {
            let sk = rules.streaks(), goal = Site.rules.streakGoal
            if sk.today < goal, let comps = components(today, hour: eveningHour, minute: 0), let when = cal.date(from: comps), when > Date() {
                let left = goal - sk.today
                add("apollo.evening", title: "Серия: \(sk.today) из \(goal)",
                    body: "Сегодня решено задач на код: \(sk.today). Ещё \(left) — и день засчитан в серию\(sk.current > 0 ? " (сейчас \(sk.current) \(plural(sk.current, "день", "дня", "дней")) подряд)" : "").",
                    at: comps)
            }
        }
    }

    static func components(_ d: String, hour: Int, minute: Int) -> DateComponents? {
        let p = d.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return DateComponents(year: p[0], month: p[1], day: p[2], hour: hour, minute: minute)
    }

    static func add(_ id: String, title: String, body: String, at comps: DateComponents) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        center.add(UNNotificationRequest(identifier: id, content: c, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)))
    }

    // MARK: focus blocks

    static func focusAway(in seconds: Double) {
        let c = UNMutableNotificationContent()
        c.title = "Фокус-блок идёт"
        c.body = "Вернись в Apollo в течение минуты — иначе блок сорвётся."
        c.sound = .default
        center.add(UNNotificationRequest(identifier: "apollo.focus.away", content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)))
    }

    static func cancelFocusAway() { center.removePendingNotificationRequests(withIdentifiers: ["apollo.focus.away"]) }

    static func focusRest(at date: Date) {
        let c = UNMutableNotificationContent()
        c.title = "Отдых окончен"
        c.body = "Можно начать следующий фокус-блок."
        c.sound = .default
        center.add(UNNotificationRequest(identifier: "apollo.focus.rest", content: c,
                                         trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, date.timeIntervalSinceNow), repeats: false)))
    }

    static func cancelFocus() { center.removePendingNotificationRequests(withIdentifiers: ["apollo.focus.away", "apollo.focus.rest"]) }
}
