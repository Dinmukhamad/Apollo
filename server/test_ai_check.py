"""Тесты ИИ-проверки без базы и без запросов в Anthropic: модель подменяется заглушкой.

Запуск: pytest server/test_ai_check.py
"""
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

from server import ai_check

BODY = {"kind": "code", "topic": "Цикл for", "task": "Выведи сумму чисел от 1 до n.",
        "answer": "n = int(input())\nprint(sum(range(n)))", "reference": "print(sum(range(1, n + 1)))",
        "tests": "Автотесты не пройдены: 2 из 5"}


class FakeMessages:
    def __init__(self, stop_reason="end_turn", parsed=True):
        self.calls, self.stop_reason, self.parsed = [], stop_reason, parsed
        self.exam_tests = ["abba", "abc", "a", "", "xyzzyx", "ab"]
        self.hint_text = " Какой индекс у последнего символа строки? "
        self.hint_questions = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        if not self.parsed:
            out = None
        elif kwargs["output_format"] is ai_check.JournalDraft:
            out = ai_check.JournalDraft(outcome=" Решил 3 задачи из 4. ", evidence="Задачи на сайте 1.1", tests="5/5 тестов",
                                        error="Задача 2 прошла с 3-й попытки. [допиши: причина]", docs="[допиши: что читал]",
                                        decision="частично повторить", missing=["минуты", " ", "причина ошибки"])
        elif kwargs["output_format"] is ai_check.JournalAuto:
            out = ai_check.JournalAuto(outcome=" Решил уроки 9.1 и 9.2: 20 задач из 20. ", evidence="Уроки курса 9.1, 9.2",
                                       tests="Все автотесты", error="Задача «Срез» прошла с 3-й попытки.", docs="Теория уроков",
                                       independence=3, decision="двигаться дальше")
        elif kwargs["output_format"] is ai_check.ExamMade:
            out = ai_check.ExamMade(task_title="Палиндром", task_text="Ввод: строка. Вывод: YES/NO.",
                                    solution="s = input()\nprint('YES' if s == s[::-1] else 'NO')",
                                    tests=self.exam_tests, bug_text="Печатает строку наоборот.", bug_code="print(input()[::1])",
                                    bug_solution="print(input()[::-1])", bug_tests=["abc", "xy"], bug_note="шаг среза 1 вместо -1",
                                    questions=["Что вернёт s[::-1]?", "Чем срез отличается от индекса?", " Что будет при s[5:2]? "],
                                    answers=["строку наоборот", "срез — строка", "пустая строка"])
        elif kwargs["output_format"] is ai_check.Hint:
            out = ai_check.Hint(understood=" Нужно вывести первые 12 символов;  берётся один символ. ",
                                questions=self.hint_questions, hint=self.hint_text)
        elif kwargs["output_format"] is ai_check.ExamGrade:
            out = ai_check.ExamGrade(theory=30, practice=22, independent=20, debug=-3, explain=12, evidence=" 6 из 6 тестов. ",
                                     decision="двигаться дальше", next_step="Повтори срезы с шагом.", feedback="Ошибка не найдена.")
        else:
            out = ai_check.Review(verdict="частично", feedback=" Сумма считается без `n`. ",
                                  next_step=" Проверь, какое последнее число даёт `range(n)`. ")
        usage = SimpleNamespace(input_tokens=900, cache_read_input_tokens=1100, cache_creation_input_tokens=0, output_tokens=350)
        return SimpleNamespace(stop_reason=self.stop_reason, parsed_output=out, usage=usage, model=kwargs["model"])


@pytest.fixture()
def setup(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.delenv("AI_DAILY_LIMIT", raising=False)
    monkeypatch.delenv("AI_MODEL", raising=False)
    fake = FakeMessages()
    monkeypatch.setattr(ai_check, "client", lambda: SimpleNamespace(messages=fake))
    used = []

    def reserve(limit):
        used.append(limit)
        if len(used) > limit:
            raise HTTPException(429, "лимит")
        return len(used)

    def require_user(authorization: str | None = Header(default=None)):
        # вместо настоящей сессии (server/auth.py): вошёл тот, кто прислал «Bearer good»
        if authorization != "Bearer good":
            raise HTTPException(401, "Нужно войти.")
        return {"id": 1, "login": "me", "token": "good"}

    app = FastAPI()
    app.include_router(ai_check.make_router(reserve, require_user))
    return TestClient(app), fake, used


AUTH = {"Authorization": "Bearer good"}


def post(c, body=BODY, key="good"):
    return c.post("/api/ai/check", json=body, headers={"Authorization": f"Bearer {key}"} if key else {})


def test_returns_review_and_counts_the_check(setup):
    c, fake, used = setup
    r = post(c)
    assert r.status_code == 200
    data = r.json()
    assert data["verdict"] == "частично"
    assert data["feedback"] == "Сумма считается без `n`."
    assert data["next_step"].startswith("Проверь")
    assert data["today"] == {"used": 1, "limit": 150}
    assert data["usage"]["cache_read"] == 1100
    call = fake.calls[0]
    assert call["model"] == "claude-haiku-5-5"
    assert call["output_format"] is ai_check.Review
    assert call["output_config"] == {"effort": "low"}
    # правила одинаковы для всех запросов и кэшируются; всё изменчивое — в сообщении ученика
    assert call["system"][0]["text"] == ai_check.MENTOR == ai_check.SYSTEM
    assert call["messages"][0]["content"].startswith("<role>check</role>")
    assert call["system"][0]["cache_control"] == {"type": "ephemeral"}
    msg = call["messages"][0]["content"]
    for tag in ("<kind>code</kind>", "<topic>Цикл for</topic>", "<task>", "<tests>", "<reference>", "<answer>"):
        assert tag in msg
    assert msg.index("<answer>") > msg.index("<reference>")


def test_requires_login(setup):
    c, fake, used = setup
    assert post(c, key=None).status_code == 401
    assert post(c, key="wrong").status_code == 401
    assert fake.calls == [] and used == []  # запрос без входа не тратит ни деньги, ни лимит


def test_disabled_without_server_keys(setup, monkeypatch):
    c, fake, used = setup
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert post(c).status_code == 503
    assert fake.calls == []


def test_daily_limit(setup, monkeypatch):
    c, fake, used = setup
    monkeypatch.setenv("AI_DAILY_LIMIT", "2")
    assert post(c).status_code == 200
    assert post(c).status_code == 200
    r = post(c)
    assert r.status_code == 429
    assert len(fake.calls) == 2  # после лимита модель не вызывается


def test_refusal_and_unfinished_answer(setup, monkeypatch):
    c, fake, used = setup
    fake.stop_reason = "refusal"
    assert post(c).status_code == 422
    fake.stop_reason, fake.parsed = "max_tokens", False
    assert post(c).status_code == 502


def test_validates_the_request(setup):
    c, fake, used = setup
    assert post(c, {**BODY, "answer": ""}).status_code == 422
    assert post(c, {**BODY, "kind": "essay"}).status_code == 422
    assert post(c, {**BODY, "answer": "x" * 12001}).status_code == 422
    assert fake.calls == []


def test_journal_and_week_kinds(setup):
    c, fake, used = setup
    for kind in ("journal", "week"):
        r = post(c, {"kind": kind, "task": "Неделя 3", "answer": "Теория: 18/20", "tests": "Выполнено занятий: 5 из 5"})
        assert r.status_code == 200
        assert f"<kind>{kind}</kind>" in fake.calls[-1]["messages"][0]["content"]


DRAFT = {"topic": "Ввод и типы", "week": "Неделя 1: Опора. Выполнено 0 из 5.", "lesson": "Темы: str, int",
         "facts": "Задача «Сложение»: решена со 2-й попытки, помощь H1.", "notes": ""}


def test_journal_draft(setup):
    c, fake, used = setup
    r = c.post("/api/ai/draft", json=DRAFT, headers=AUTH)
    assert r.status_code == 200
    data = r.json()
    assert data["outcome"] == "Решил 3 задачи из 4."
    assert data["decision"] == "частично повторить"
    assert data["missing"] == ["минуты", "причина ошибки"]
    call = fake.calls[-1]
    assert call["output_format"] is ai_check.JournalDraft
    assert call["system"][0]["text"] == ai_check.DRAFT_SYSTEM
    msg = call["messages"][0]["content"]
    for tag in ("<week>", "<lesson>", "<facts>", "<notes>"):
        assert tag in msg
    assert "ученик пока ничего не вписал" in msg


def test_draft_needs_password_and_shares_the_limit(setup, monkeypatch):
    c, fake, used = setup
    assert c.post("/api/ai/draft", json=DRAFT).status_code == 401
    monkeypatch.setenv("AI_DAILY_LIMIT", "1")
    assert post(c).status_code == 200
    assert c.post("/api/ai/draft", json=DRAFT, headers=AUTH).status_code == 429


def test_week_context_goes_to_the_reviewer(setup):
    c, fake, used = setup
    post(c, {**BODY, "week": "Неделя 2: цикл for. Выполнено 3 из 5."})
    msg = fake.calls[-1]["messages"][0]["content"]
    assert "<week>\nНеделя 2: цикл for." in msg and msg.index("<week>") < msg.index("<task>")


def test_decision_options_match_the_site():
    html = open("index.html", encoding="utf-8").read()
    for d in ai_check.DECISIONS:
        assert f"'{d}'" in html


def test_optional_parts_are_left_out():
    req = ai_check.CheckRequest(kind="warm", task="1. Что такое список?", answer="Изменяемая коллекция.")
    msg = ai_check.build_user_message(req)
    assert "<tests>" not in msg and "<reference>" not in msg
    assert msg.endswith("<answer>\nИзменяемая коллекция.\n</answer>")


# ---- роли наставника: журнал, экзамен, оценка, промт ----
def test_one_prompt_describes_every_role():
    for role in ("check", "hint", "draft", "journal", "exam_make", "exam_grade"):
        assert f"## Роль `{role}`" in ai_check.MENTOR
    assert "project" in ai_check.MENTOR and "Pulse Lite" in ai_check.MENTOR


def test_journal_is_written_whole(setup):
    c, fake, used = setup
    r = c.post("/api/ai/journal", json=DRAFT, headers=AUTH)
    assert r.status_code == 200
    data = r.json()
    assert data["outcome"] == "Решил уроки 9.1 и 9.2: 20 задач из 20." and data["independence"] == 3
    assert data["decision"] == "двигаться дальше" and "missing" not in data
    call = fake.calls[-1]
    assert call["messages"][0]["content"].startswith("<role>journal</role>")
    assert call["system"][0]["text"] == ai_check.MENTOR and call["output_config"] == {"effort": "low"}
    assert c.post("/api/ai/journal", json=DRAFT).status_code == 401


def test_exam_is_made_with_its_own_model(setup, monkeypatch):
    c, fake, used = setup
    monkeypatch.setenv("AI_EXAM_MODEL", "claude-sonnet-5-5")
    r = c.post("/api/ai/exam", json={"topic": "Строки", "week": "Неделя 4: строки", "covered": "уроки 2.1–10.2"}, headers=AUTH)
    assert r.status_code == 200
    data = r.json()
    assert data["task"]["tests"] == ["abba", "abc", "a", "", "xyzzyx", "ab"]  # пустой ввод — тоже граничный случай
    assert data["bug"]["code"] == "print(input()[::1])" and len(data["questions"]) == 3
    assert data["questions"][2] == "Что будет при s[5:2]?"
    call = fake.calls[-1]
    assert call["model"] == "claude-sonnet-5-5" and call["output_config"] == {"effort": "medium"}
    assert call["messages"][0]["content"].startswith("<role>exam_make</role>")


def test_incomplete_exam_is_refused(setup):
    c, fake, used = setup
    fake.exam_tests = ["a", "a", "b"]  # меньше четырёх разных входов
    r = c.post("/api/ai/exam", json={"week": "Неделя 4"}, headers=AUTH)
    assert r.status_code == 502


def test_grade_keeps_scores_in_range_and_decision_follows_total(setup):
    c, fake, used = setup
    body = {"week": "Неделя 4", "facts": "журналы", "exam": "условия", "answer": "ответы"}
    r = c.post("/api/ai/grade", json=body, headers=AUTH)
    assert r.status_code == 200
    data = r.json()
    assert (data["theory"], data["debug"]) == (20, 0)  # 30 → максимум 20, −3 → 0
    assert data["total"] == 20 + 22 + 20 + 0 + 12 == 74
    assert data["decision"] == "частично повторить"  # «двигаться дальше» при 74 противоречит правилам
    assert fake.calls[-1]["messages"][0]["content"].startswith("<role>exam_grade</role>")


def test_prompt_is_shown_only_after_login(setup):
    c, fake, used = setup
    assert c.get("/api/ai/prompt").status_code == 401
    assert c.get("/api/ai/prompt", headers=AUTH).json()["prompt"] == ai_check.MENTOR
    assert fake.calls == []  # показ промта ничего не стоит


def test_project_check_is_a_kind(setup):
    c, fake, used = setup
    assert post(c, {**BODY, "kind": "project"}).status_code == 200
    assert "<kind>project</kind>" in fake.calls[-1]["messages"][0]["content"]


# ---- подсказки по ступеням H1–H4: задачи уроков, задачи занятий, журнал ----
HINT = {"level": 1, "lesson": "Урок 9.2 «Срезы» курса «Поколение Python»", "task": "Выведи первые 12 символов строки s.",
        "code": "s = 'In 2010, someone paid'\nprint(s[12])", "tests": "0 из 1 теста пройдено",
        "reference": "s = 'In 2010, someone paid'\nprint(s[:12])", "previous": []}


def test_hint_goes_to_the_mentor_with_its_level(setup):
    client, fake, used = setup
    r = client.post("/api/ai/hint", json=HINT, headers=AUTH)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["level"] == 1 and body["hint"] == "Какой индекс у последнего символа строки?" and body["today"]["used"] == 1
    assert body["questions"] == [] and body["understood"] == "Нужно вывести первые 12 символов; берётся один символ."
    call = fake.calls[-1]
    msg = call["messages"][0]["content"]
    assert msg.startswith("<role>hint</role>\n<level>H1</level>") and "<code>\ns = 'In 2010" in msg and "<reference>" in msg
    assert "<place>задача урока курса" in msg and "<questions_left>2</questions_left>" in msg and "<ask>" not in msg
    assert call["system"][0]["text"] == ai_check.MENTOR and used == [150]


def test_hint_sends_earlier_hints_in_order_and_says_when_there_is_no_code(setup):
    client, fake, _ = setup
    r = client.post("/api/ai/hint", json={**HINT, "level": 3, "code": "  ", "previous": ["Что такое срез?", "Нужен срез с пустым началом."]}, headers=AUTH)
    assert r.status_code == 200, r.text
    msg = fake.calls[-1]["messages"][0]["content"]
    assert '<previous level="H1">\nЧто такое срез?' in msg and '<previous level="H2">\nНужен срез' in msg
    assert msg.index('level="H1"') < msg.index('level="H2"') and "<code>\nученик ещё не написал код\n</code>" in msg
    # на H1 прежних подсказок нет, даже если сайт их прислал
    client.post("/api/ai/hint", json={**HINT, "previous": ["лишнее"]}, headers=AUTH)
    assert "<previous" not in fake.calls[-1]["messages"][0]["content"]


def test_h1_and_h2_are_words_only_h3_may_show_a_line(setup):
    client, fake, _ = setup
    fake.hint_text = "Посмотри на границы среза.\n```python\nprint(s[:12])\n```"
    assert client.post("/api/ai/hint", json={**HINT, "level": 2}, headers=AUTH).json()["hint"] == "Посмотри на границы среза."
    assert "```" in client.post("/api/ai/hint", json={**HINT, "level": 3}, headers=AUTH).json()["hint"]


def test_english_hint_never_says_the_whole_translation(setup):
    """Курс английского: образец — одно предложение, поэтому подсказка с ним целиком не отдаётся ни на какой ступени."""
    client, fake, _ = setup
    body = {"level": 4, "place": "english", "task": "Переведи: «Он живёт в этом районе.»", "reference": "He lives in this area."}
    fake.hint_text = "Подлежащее he, глагол с -s, потом предлог и место."
    assert client.post("/api/ai/hint", json=body, headers=AUTH).status_code == 200
    msg = fake.calls[-1]["messages"][0]["content"]
    assert "<place>курс английского" in msg and "<code>\nученик ещё ничего не написал\n</code>" in msg
    for text in ("Собери так: He lives in this area.", "Получится «he lives in this area» — проверь."):
        fake.hint_text = text
        assert client.post("/api/ai/hint", json=body, headers=AUTH).status_code == 502, text


def test_a_translation_is_recognised_at_any_punctuation():
    assert ai_check.gives_away("Скажи: i don’t know, how to use it!", ["I don't know how to use it."])
    assert not ai_check.gives_away("Начни с I don't know, потом how to.", ["I don't know how to use it."])
    assert not ai_check.gives_away("Слово yes тут лишнее.", ["Yes."])


def test_hint_that_retells_the_whole_reference_is_refused(setup):
    client, fake, _ = setup
    ref = "n = int(input())\ntotal = 0\nfor i in range(1, n + 1):\n    total += i\nprint(total)"
    fake.hint_text = "Сделай так: n = int(input()) затем total = 0 и for i in range(1, n + 1): total += i"
    r = client.post("/api/ai/hint", json={**HINT, "level": 3, "reference": ref}, headers=AUTH)
    assert r.status_code == 502 and "без готового решения" in r.json()["detail"]
    fake.hint_text = "1. Прочитай n.\n2. Заведи сумму.\n3. Пройди циклом `for i in range(1, n + 1):` и копи сумму."
    assert client.post("/api/ai/hint", json={**HINT, "level": 3, "reference": ref}, headers=AUTH).status_code == 200


def test_h4_is_a_detailed_walkthrough_with_code_but_not_the_reference(setup):
    client, fake, _ = setup
    fake.hint_text = "1. Срез берёт часть строки.\n2. Начало пустое — значит с нуля.\n```python\nprint(s[:12])\n```\nПроверь на примере."
    r = client.post("/api/ai/hint", json={**HINT, "level": 4, "previous": ["a", "b", "c", "d"]}, headers=AUTH)
    assert r.status_code == 200 and "```" in r.json()["hint"] and r.json()["level"] == 4
    msg = fake.calls[-1]["messages"][0]["content"]
    assert [f'level="H{k}"' in msg for k in (1, 2, 3, 4)] == [True, True, True, False]  # прежние — только до H3


def test_unclear_ask_gets_questions_first_and_no_hint(setup):
    client, fake, used = setup
    fake.hint_questions = [" Что именно непонятно: условие или почему падает тест? ", " ", "Какой вывод ты ждёшь?", "4", "5"]
    body = {**HINT, "ask": "ничего не понятно"}
    r = client.post("/api/ai/hint", json=body, headers=AUTH)
    data = r.json()
    assert r.status_code == 200 and data["hint"] == "" and data["questions"] == [
        "Что именно непонятно: условие или почему падает тест?", "Какой вывод ты ждёшь?", "4"]
    msg = fake.calls[-1]["messages"][0]["content"]
    assert "<ask>\nничего не понятно\n</ask>" in msg and "<questions_left>2</questions_left>" in msg
    # ответ ученика уходит в <dialog>; после двух раундов вопросов ИИ обязан дать подсказку
    dialog = [{"who": "ai", "text": "Что непонятно?"}, {"who": "me", "text": "почему печатается одна буква"}]
    r = client.post("/api/ai/hint", json={**body, "dialog": dialog}, headers=AUTH)
    assert r.json()["questions"] and r.json()["hint"] == ""  # ещё один раунд можно
    msg = fake.calls[-1]["messages"][0]["content"]
    assert "<dialog>\nНаставник: Что непонятно?\nУченик: почему печатается одна буква\n</dialog>" in msg and "<questions_left>1</questions_left>" in msg
    two = dialog + [{"who": "ai", "text": "Какой вывод ждёшь?"}, {"who": "me", "text": "In 2010, som"}]
    r = client.post("/api/ai/hint", json={**body, "dialog": two}, headers=AUTH)
    assert r.json()["questions"] == [] and r.json()["hint"] == "Какой индекс у последнего символа строки?"
    assert "<questions_left>0</questions_left>" in fake.calls[-1]["messages"][0]["content"]
    # вопросы без подсказки после всех раундов — ошибка, а не пустая подсказка
    fake.hint_text = " "
    assert client.post("/api/ai/hint", json={**body, "dialog": two}, headers=AUTH).status_code == 502


def test_hint_in_the_journal_and_for_a_week_task(setup):
    client, fake, _ = setup
    for place, words in (("journal", "журнал занятия"), ("task", "задача занятия")):
        assert client.post("/api/ai/hint", json={**HINT, "place": place}, headers=AUTH).status_code == 200
        assert f"<place>{words}" in fake.calls[-1]["messages"][0]["content"]
    assert client.post("/api/ai/hint", json={**HINT, "place": "exam"}, headers=AUTH).status_code == 422
    too_long = [{"who": "ai", "text": "?"}, {"who": "me", "text": "!"}] * 3
    assert client.post("/api/ai/hint", json={**HINT, "dialog": too_long}, headers=AUTH).status_code == 422


def test_hint_checks_level_and_login_and_shares_the_limit(setup, monkeypatch):
    client, _, used = setup
    for level in (0, 5):
        assert client.post("/api/ai/hint", json={**HINT, "level": level}, headers=AUTH).status_code == 422
    assert client.post("/api/ai/hint", json=HINT).status_code == 401
    monkeypatch.setenv("AI_DAILY_LIMIT", "1")
    assert client.post("/api/ai/hint", json=HINT, headers=AUTH).status_code == 200
    assert client.post("/api/ai/hint", json=HINT, headers=AUTH).status_code == 429
