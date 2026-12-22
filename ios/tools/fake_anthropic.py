"""A stand-in for the Anthropic Messages API, for the iOS app's tests in CI only.

The real API server (server/main.py) runs in the CI job with ANTHROPIC_BASE_URL pointing here, so the app's AI requests go
through the server's own code (limits, prompts, schemas, the tutor table) without a real key and without spending money.
Each role of the mentor's prompt (<role>…</role> in the request) gets a fixed answer of the right shape; the exam is a real
small task, so the app can run its references in Python. Usage: python ios/tools/fake_anthropic.py 8099
"""
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

EXAM = {
    "task_title": "Сумма чётных",
    "task_text": "В строке через пробел записаны целые числа. Выведи сумму чётных из них.",
    "solution": "print(sum(x for x in map(int, input().split()) if x % 2 == 0))",
    "tests": ["1 2 3 4", "5", "2 2 2", "10 -4 7", "0", "1 3 5 8"],
    "bug_text": "Программа должна вывести наибольшее число строки, но иногда ошибается. Найди и исправь ошибку.",
    "bug_code": "a = input().split()\nprint(max(a))",
    "bug_solution": "a = list(map(int, input().split()))\nprint(max(a))",
    "bug_tests": ["9 10 2", "3 1 2", "100 99"],
    "bug_note": "max сравнивает строки, а не числа: '9' больше '10'.",
    "questions": ["Чем отличается map от цикла for?", "Почему max(['9', '10']) даёт '9'?", "Что вернёт sum([])?"],
    "answers": ["map применяет функцию к каждому элементу лениво.", "Строки сравниваются посимвольно.", "0"],
}

ANSWERS = {
    "check": {"verdict": "частично", "feedback": "Решение работает на примерах, но пустой ввод не учтён.", "next_step": "Добавь тест на пустую строку."},
    "draft": {"outcome": "Решил задачи дня про срезы.", "evidence": "solution.py", "tests": "тесты 1–6 пройдены", "error": "",
              "docs": "docs.python.org: срезы", "decision": "двигаться дальше", "missing": ["[допиши: сколько минут ушло]"]},
    "journal": {"outcome": "Решил все задачи дня.", "evidence": "задачи сайта", "tests": "все автотесты пройдены", "error": "",
                "docs": "", "independence": 3, "decision": "двигаться дальше"},
    "exam_make": EXAM,
    "exam_grade": {"theory": 18, "practice": 22, "independent": 21, "debug": 13, "explain": 12, "evidence": "Задача решена, ошибка найдена.",
                   "decision": "двигаться дальше", "next_step": "Повтори генераторы.", "feedback": "Хорошая работа."},
}


def text_of(content):
    if isinstance(content, str):
        return content
    return "".join(b.get("text", "") for b in content if isinstance(b, dict))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        last = text_of((body.get("messages") or [{}])[-1].get("content", ""))
        role = (re.search(r"<role>(\w+)</role>", last) or [None, ""])[1]
        if "STUDENT_ANSWER:" in last:  # the English course's check (server/english.py, schema Checked)
            tid = (re.search(r"TASK_ID: (\S+)", last) or [None, ""])[1]
            words = int((re.search(r"WORDS_IN_ANSWER: (\d+)", last) or [None, "0"])[1])
            score = 8 if words >= 5 else 4
            out = json.dumps({"task_id": tid, "score": score, "passed": score >= 7, "xp": 0,
                              "counts": [{"name": "words", "value": words}], "criteria": [{"name": "Ответ по заданию", "met": score >= 7}],
                              "mistakes": [{"wrong": "I am work", "right": "I work", "why_ru": "to be с глаголом не нужен."}],
                              "pronunciation": [], "good_ru": "Понятно и по делу.", "tip_ru": "Добавь фразы дня."}, ensure_ascii=False)
        elif role == "talk":  # the English conversation (schema TalkReply)
            out = json.dumps({"reply": "Nice to meet you! Where do you work?", "reply_ru": "Приятно познакомиться! Где ты работаешь?",
                              "done": False}, ensure_ascii=False)
        elif role == "tutor":
            q = (re.search(r"<question>\n(.*?)\n</question>", last, re.S) or [None, ""])[1]
            out = f"Срез `a[::-1]` идёт с конца. Ты спросил: {q}"
        elif role == "hint":
            asked = "<dialog>" in last
            if "<ask>" in last and not asked:
                out = json.dumps({"understood": "Задача про срезы.", "questions": ["Какой тест не проходит?"], "hint": ""}, ensure_ascii=False)
            else:
                level = (re.search(r"<level>H(\d)</level>", last) or [None, "1"])[1]
                out = json.dumps({"understood": "Задача про срезы.", "questions": [], "hint": f"H{level}: проверь, доходит ли цикл до конца списка."},
                                 ensure_ascii=False)
        else:
            out = json.dumps(ANSWERS.get(role, ANSWERS["check"]), ensure_ascii=False)
        reply = {"id": "msg_fake", "type": "message", "role": "assistant", "model": body.get("model", "fake"),
                 "content": [{"type": "text", "text": out}], "stop_reason": "end_turn", "stop_sequence": None,
                 "usage": {"input_tokens": 10, "output_tokens": 10, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}}
        data = json.dumps(reply, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1] if len(sys.argv) > 1 else 8099)), Handler).serve_forever()
