"""ИИ-наставник: Claude через Anthropic API. Все роли подчиняются одному промту — server/prompts/mentor.md
(его же показывает сайт на странице «Правила», GET /api/ai/prompt).

POST /api/ai/check    проверяет одну работу: код, письменный ответ, разминку, собеседование, шаг проекта Pulse Lite,
                      запись журнала или самопроверку недели → вердикт, короткий отзыв и следующий шаг.
POST /api/ai/draft    черновик журнала по кнопке: только факты сайта, чего нет — «[допиши: …]».
POST /api/ai/journal  журнал занятия целиком, когда занятие сделано: сайт сохраняет его сразу.
POST /api/ai/exam     экзамен недели: новая задача с эталоном и входами, код с ошибкой, 3 вопроса.
POST /api/ai/grade    оценка экзамена по 5 критериям проверки недели и решение.
POST /api/ai/hint     подсказка по ступеням — к задаче урока курса, к задаче занятия или в журнале занятия:
                      H1 — наводящий вопрос, H2 — подсказка без кода, H3 — план или одна ключевая строка,
                      H4 — подробный разбор решения без готовой программы. Сначала ИИ понимает задачу и, если ученик
                      написал, что непонятно, а из этого неясно что именно, — задаёт уточняющие вопросы (ступень не тратится).
Готовое решение и эталон ученику не показываются (кроме экзамена: эталон нужен сайту, чтобы получить ответы тестов).
Чат наставника в кружке (/api/tutor) — в server/tutor.py: роль tutor того же промта, ответ текстом через talk().

Переменные окружения сервиса API на Render:
    ANTHROPIC_API_KEY  ключ Anthropic (console.anthropic.com). Без него проверка отвечает 503.
    Проверка доступна только вошедшему (сессия, server/auth.py): отдельный пароль AI_CHECK_KEY больше не нужен.
    AI_DAILY_LIMIT     сколько запросов к ИИ в сутки (UTC) разрешено, по умолчанию 150.
    AI_MODEL           модель, по умолчанию claude-haiku-5-5.
    AI_EXAM_MODEL      модель для экзамена недели (составление и оценка), по умолчанию та же, что AI_MODEL.

Защита по деньгам двойная: лимит проверок в сутки здесь и месячный лимит трат в консоли Anthropic.
"""
import os
import re
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Literal

import anthropic
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

MODEL_DEFAULT = "claude-haiku-5-5"
DAILY_LIMIT_DEFAULT = 150
MAX_TOKENS = 4000  # отзыв короткий; запас нужен на внутренние рассуждения модели

# Промт наставника — один для всех ролей; роль приходит в первой строке запроса (<role>…</role>).
# Текст не меняется от запроса к запросу, поэтому кэшируется: повторные запросы читают его из кэша почти бесплатно.
MENTOR = (Path(__file__).resolve().parent / "prompts" / "mentor.md").read_text(encoding="utf-8")
SYSTEM = DRAFT_SYSTEM = MENTOR  # прежние имена: проверка и черновик журнала — роли того же промта


class CheckRequest(BaseModel):
    kind: Literal["code", "answer", "warm", "interview", "journal", "week", "project"]
    topic: str = Field("", max_length=300)
    week: str = Field("", max_length=6000)
    task: str = Field(..., min_length=1, max_length=12000)
    answer: str = Field(..., min_length=1, max_length=12000)
    reference: str = Field("", max_length=12000)
    tests: str = Field("", max_length=2000)


class Review(BaseModel):
    verdict: Literal["верно", "частично", "неверно"]
    feedback: str
    next_step: str


def build_user_message(req: CheckRequest) -> str:
    parts = ["<role>check</role>", f"<kind>{req.kind}</kind>", f"<topic>{req.topic}</topic>"]
    if req.week:
        parts.append(f"<week>\n{req.week}\n</week>")
    parts.append(f"<task>\n{req.task}\n</task>")
    if req.tests:
        parts.append(f"<tests>\n{req.tests}\n</tests>")
    if req.reference:
        parts.append(f"<reference>\n{req.reference}\n</reference>")
    parts.append(f"<answer>\n{req.answer}\n</answer>")
    return "\n".join(parts)


DECISIONS = ("двигаться дальше", "частично повторить", "повторить тему", "провести диагностику",
             "уменьшить сложность", "увеличить сложность")

class DraftRequest(BaseModel):
    topic: str = Field("", max_length=300)
    week: str = Field("", max_length=8000)
    lesson: str = Field(..., min_length=1, max_length=4000)
    facts: str = Field(..., min_length=1, max_length=20000)
    notes: str = Field("", max_length=6000)


class JournalDraft(BaseModel):
    outcome: str
    evidence: str
    tests: str
    error: str
    docs: str
    decision: Literal[DECISIONS]
    missing: list[str]


def build_draft_message(req: DraftRequest, role: str = "draft") -> str:
    parts = [f"<role>{role}</role>", f"<topic>{req.topic}</topic>"]
    if req.week:
        parts.append(f"<week>\n{req.week}\n</week>")
    parts += [f"<lesson>\n{req.lesson}\n</lesson>", f"<facts>\n{req.facts}\n</facts>"]
    parts.append(f"<notes>\n{req.notes or 'ученик пока ничего не вписал'}\n</notes>")
    return "\n".join(parts)


class JournalAuto(BaseModel):
    """Журнал, который ИИ пишет сам: сайт сохраняет его сразу (минуты и помощь сайт знает точно и подставляет сам)."""
    outcome: str
    evidence: str
    tests: str
    error: str
    docs: str
    independence: Literal[0, 1, 2, 3, 4]
    decision: Literal[DECISIONS]


class ExamRequest(BaseModel):
    topic: str = Field("", max_length=300)
    week: str = Field(..., min_length=1, max_length=8000)
    covered: str = Field("", max_length=6000)


class ExamMade(BaseModel):
    task_title: str
    task_text: str
    solution: str
    tests: list[str]
    bug_text: str
    bug_code: str
    bug_solution: str
    bug_tests: list[str]
    bug_note: str
    questions: list[str]
    answers: list[str]


class GradeRequest(BaseModel):
    week: str = Field(..., min_length=1, max_length=8000)
    facts: str = Field("", max_length=8000)
    exam: str = Field(..., min_length=1, max_length=24000)
    answer: str = Field(..., min_length=1, max_length=24000)


class ExamGrade(BaseModel):
    theory: int
    practice: int
    independent: int
    debug: int
    explain: int
    evidence: str
    decision: Literal[DECISIONS]
    next_step: str
    feedback: str


# максимум каждого критерия проверки недели (как на сайте)
CRITERIA = {"theory": 20, "practice": 25, "independent": 25, "debug": 15, "explain": 15}


HINT_ROUNDS = 2  # сколько раз ИИ может уточнить, прежде чем обязан дать подсказку
HINT_PLACES = {"lesson": "задача урока курса «Поколение Python»", "task": "задача занятия плана на 44 недели",
               "journal": "журнал занятия: ученик пишет, где застрял; задачу определи сам",
               "english": "курс английского: перевод фразы с русского на английский"}


class HintTurn(BaseModel):
    who: Literal["ai", "me"]  # ai — уточняющие вопросы наставника, me — ответ ученика
    text: str = Field(..., min_length=1, max_length=2000)


class HintRequest(BaseModel):
    level: Literal[1, 2, 3, 4]
    place: Literal["lesson", "task", "journal", "english"] = "lesson"
    lesson: str = Field("", max_length=600)
    task: str = Field(..., min_length=1, max_length=12000)
    code: str = Field("", max_length=12000)
    tests: str = Field("", max_length=3000)
    reference: str = Field("", max_length=12000)
    previous: list[str] = Field(default_factory=list, max_length=4)  # подсказки прежних ступеней, H1 первой
    ask: str = Field("", max_length=2000)  # что ученику непонятно — его словами
    dialog: list[HintTurn] = Field(default_factory=list, max_length=2 * HINT_ROUNDS)


class Hint(BaseModel):
    understood: str  # как наставник понял задачу и где ученик застрял — одной фразой
    questions: list[str]  # уточняющие вопросы; если они есть, подсказки в ответе нет
    hint: str


def build_hint_message(req: HintRequest) -> str:
    asked = sum(t.who == "ai" for t in req.dialog)
    parts = ["<role>hint</role>", f"<level>H{req.level}</level>", f"<place>{HINT_PLACES[req.place]}</place>",
             f"<lesson>\n{req.lesson}\n</lesson>", f"<task>\n{req.task}\n</task>",
             f"<code>\n{req.code.strip() or ('ученик ещё ничего не написал' if req.place == 'english' else 'ученик ещё не написал код')}\n</code>"]
    if req.tests:
        parts.append(f"<tests>\n{req.tests}\n</tests>")
    for k, text in enumerate(req.previous[: req.level - 1], 1):
        parts.append(f'<previous level="H{k}">\n{text}\n</previous>')
    if req.ask.strip():
        parts.append(f"<ask>\n{req.ask.strip()}\n</ask>")
    if req.dialog:
        lines = "\n".join(f"{'Наставник' if t.who == 'ai' else 'Ученик'}: {t.text.strip()}" for t in req.dialog)
        parts.append(f"<dialog>\n{lines}\n</dialog>")
    parts.append(f"<questions_left>{max(0, HINT_ROUNDS - asked)}</questions_left>")
    if req.reference:
        parts.append(f"<reference>\n{req.reference}\n</reference>")
    return "\n".join(parts)


FENCE = re.compile(r"```.*?(?:```|$)", re.S)


def repeats_reference(hint_text: str, reference: str) -> bool:
    """Подсказка пересказывает эталон: три и больше его строк (и большая их часть) стоят в ней слово в слово.
    Короткий эталон (одна-две строки) так не ловится: на H3 одна ключевая строка разрешена."""
    lines = [" ".join(l.split()) for l in reference.splitlines() if len(l.strip()) >= 8]
    flat = " ".join(hint_text.split())
    found = sum(1 for l in lines if l in flat)
    return found >= 3 and found * 5 >= len(lines) * 3


def plain(text: str) -> str:
    """Только буквы и цифры строчными: чтобы фразу узнать в тексте при любых знаках и пробелах."""
    return " ".join(re.findall(r"[a-z0-9]+", text.lower().replace("’", "").replace("'", "")))


def gives_away(text: str, answers: list[str]) -> bool:
    """Подсказка или замечание называет готовый перевод: один из образцов стоит в тексте целиком."""
    flat = f" {plain(text)} "
    return any(len(plain(a).split()) >= 2 and f" {plain(a)} " in flat for a in answers)


def hint(req: HintRequest) -> dict:
    out, model, usage = ask(MENTOR, build_hint_message(req), Hint)
    base = {"level": req.level, "understood": " ".join(out.understood.split())[:300], "model": model, "usage": usage}
    questions = [" ".join(q.split()) for q in out.questions if q.strip()][:3]
    if questions and sum(t.who == "ai" for t in req.dialog) < HINT_ROUNDS:
        # сначала уточнить: подсказки в ответе нет, ступень не тратится
        return {**base, "questions": questions, "hint": ""}
    text = out.hint.strip()
    if req.level < 3:
        text = FENCE.sub("", text).strip()  # H1 и H2 — только слова: блок кода, если модель его всё же дала, убирается
    if not text or repeats_reference(text, req.reference) or (req.place == "english" and gives_away(text, req.reference.splitlines())):
        raise HTTPException(502, "ИИ не смог дать подсказку без готового решения. Попробуй ещё раз.")
    return {**base, "questions": [], "hint": text[:3000]}


_client: anthropic.Anthropic | None = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        # ключ берётся из ANTHROPIC_API_KEY; минута на ответ и две повторные попытки при сбоях сети и 429/5xx
        _client = anthropic.Anthropic(timeout=60.0, max_retries=2)
    return _client


@contextmanager
def anthropic_errors():
    """Ошибки Anthropic — понятными ответами API."""
    try:
        yield
    except anthropic.AuthenticationError:
        raise HTTPException(503, "Ключ Anthropic не подходит: проверь ANTHROPIC_API_KEY в настройках Render.")
    except anthropic.PermissionDeniedError:
        raise HTTPException(503, "У ключа Anthropic нет доступа к модели.")
    except anthropic.RateLimitError:
        raise HTTPException(429, "Anthropic временно ограничил запросы. Попробуй через минуту.")
    except anthropic.BadRequestError as e:
        # сюда же попадает «закончился баланс» и достигнутый лимит трат в консоли Anthropic
        raise HTTPException(502, f"Anthropic отклонил запрос: {e.message}")
    except anthropic.APIStatusError as e:
        raise HTTPException(502, f"Ошибка Anthropic ({e.status_code}). Попробуй позже.")
    except anthropic.APIConnectionError:
        raise HTTPException(502, "Нет связи с Anthropic. Попробуй позже.")


def usage_of(response) -> dict:
    u = response.usage
    return {"input": u.input_tokens, "cache_read": u.cache_read_input_tokens or 0,
            "cache_write": u.cache_creation_input_tokens or 0, "output": u.output_tokens}


def ask(system: str, user: str, schema: type[BaseModel], *, model: str | None = None, effort: str = "low",
        max_tokens: int = MAX_TOKENS, thinking: dict | None = None):
    """Один запрос к модели с ответом по схеме. Ошибки Anthropic превращаются в понятные ответы API."""
    with anthropic_errors():
        response = client().messages.parse(
            model=model or os.environ.get("AI_MODEL", MODEL_DEFAULT),
            max_tokens=max_tokens,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
            output_format=schema,
            output_config={"effort": effort},  # проверка и журнал — low; экзамен — medium
            **({"thinking": thinking} if thinking else {}),  # разговор по-английски отвечает без обдумывания
        )
    if response.stop_reason == "refusal":
        raise HTTPException(422, "Модель отказалась отвечать на этот запрос. Переформулируй и попробуй ещё раз.")
    if response.stop_reason == "max_tokens" or response.parsed_output is None:
        raise HTTPException(502, "Модель не успела закончить ответ. Попробуй ещё раз.")
    return response.parsed_output, response.model, usage_of(response)


def talk(system: str, messages: list[dict], *, model: str | None = None, effort: str = "low",
         max_tokens: int = MAX_TOKENS) -> tuple[str, str, dict]:
    """Свободный ответ текстом — чат наставника (server/tutor.py): переписка целиком в messages."""
    with anthropic_errors():
        response = client().messages.create(
            model=model or os.environ.get("AI_MODEL", MODEL_DEFAULT),
            max_tokens=max_tokens,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=messages,
            output_config={"effort": effort},
        )
    if response.stop_reason == "refusal":
        raise HTTPException(422, "Модель отказалась отвечать на этот запрос. Переформулируй и попробуй ещё раз.")
    text = "".join(b.text for b in response.content if getattr(b, "type", "") == "text").strip()
    if not text:
        raise HTTPException(502, "Модель не успела ответить. Попробуй ещё раз.")
    if response.stop_reason == "max_tokens":
        text += "\n\n…(ответ оборвался — спроси «продолжи»)"
    return text, response.model, usage_of(response)


def review(req: CheckRequest) -> dict:
    out, model, usage = ask(SYSTEM, build_user_message(req), Review)
    return {"verdict": out.verdict, "feedback": out.feedback.strip(), "next_step": out.next_step.strip(),
            "model": model, "usage": usage}


def draft(req: DraftRequest) -> dict:
    out, model, usage = ask(DRAFT_SYSTEM, build_draft_message(req), JournalDraft)
    fields = {k: getattr(out, k).strip() for k in ("outcome", "evidence", "tests", "error", "docs")}
    return {**fields, "decision": out.decision, "missing": [m.strip() for m in out.missing if m.strip()][:10],
            "model": model, "usage": usage}


def journal(req: DraftRequest) -> dict:
    out, model, usage = ask(MENTOR, build_draft_message(req, "journal"), JournalAuto)
    fields = {k: getattr(out, k).strip() for k in ("outcome", "evidence", "tests", "error", "docs")}
    return {**fields, "independence": out.independence, "decision": out.decision, "model": model, "usage": usage}


def exam_model() -> str:
    return os.environ.get("AI_EXAM_MODEL") or os.environ.get("AI_MODEL", MODEL_DEFAULT)


def make_exam(req: ExamRequest) -> dict:
    user = "\n".join(["<role>exam_make</role>", f"<topic>{req.topic}</topic>", f"<week>\n{req.week}\n</week>",
                      f"<covered>\n{req.covered or 'см. неделю'}\n</covered>"])
    out, model, usage = ask(MENTOR, user, ExamMade, model=exam_model(), effort="medium", max_tokens=12000)
    # пустой ввод — законный граничный случай; входы, на которых падает эталон, сайт отбросит сам после запуска
    tests = list(dict.fromkeys(out.tests))[:10]
    bug_tests = list(dict.fromkeys(out.bug_tests))[:8]
    questions = [q.strip() for q in out.questions if q.strip()][:3]
    if len(tests) < 4 or len(bug_tests) < 2 or len(questions) < 3 or not out.solution.strip() or not out.bug_code.strip():
        raise HTTPException(502, "ИИ составил неполный экзамен. Попробуй ещё раз.")
    return {"task": {"title": out.task_title.strip(), "text": out.task_text.strip(), "solution": out.solution, "tests": tests},
            "bug": {"text": out.bug_text.strip(), "code": out.bug_code, "solution": out.bug_solution, "tests": bug_tests,
                    "note": out.bug_note.strip()},
            "questions": questions, "answers": [a.strip() for a in out.answers][:3], "model": model, "usage": usage}


def grade_exam(req: GradeRequest) -> dict:
    user = "\n".join(["<role>exam_grade</role>", f"<week>\n{req.week}\n</week>", f"<facts>\n{req.facts}\n</facts>",
                      f"<exam>\n{req.exam}\n</exam>", f"<answer>\n{req.answer}\n</answer>"])
    out, model, usage = ask(MENTOR, user, ExamGrade, model=exam_model(), effort="medium", max_tokens=6000)
    scores = {k: max(0, min(top, int(getattr(out, k)))) for k, top in CRITERIA.items()}  # баллы в пределах критериев
    total = sum(scores.values())
    # решение следует из итога, как в правилах проверки недели
    decision = out.decision if (total >= 80) == (out.decision == "двигаться дальше") else (
        "двигаться дальше" if total >= 80 else "частично повторить" if total >= 60 else "повторить тему")
    return {**scores, "total": total, "evidence": out.evidence.strip(), "decision": decision,
            "next_step": out.next_step.strip(), "feedback": out.feedback.strip(), "model": model, "usage": usage}


def check_configured() -> None:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise HTTPException(503, "ИИ-проверка не настроена: на сервере нет ANTHROPIC_API_KEY.")


def daily_limit() -> int:
    try:
        return max(0, int(os.environ.get("AI_DAILY_LIMIT", DAILY_LIMIT_DEFAULT)))
    except ValueError:
        return DAILY_LIMIT_DEFAULT


def make_router(reserve: Callable[[int], int], require_user: Callable) -> APIRouter:
    """reserve(limit) засчитывает проверку за сегодня и возвращает её номер; при превышении лимита — HTTP 429.
    require_user — зависимость входа: без сессии проверка отвечает 401."""
    router = APIRouter()

    @router.post("/api/ai/check")
    def ai_check(body: CheckRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())  # засчитывается до запроса: даже упавшая проверка не обходит лимит
        result = review(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.post("/api/ai/draft")
    def ai_draft(body: DraftRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())  # черновик тратит тот же дневной лимит, что и проверка
        result = draft(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.post("/api/ai/journal")
    def ai_journal(body: DraftRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())
        result = journal(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.post("/api/ai/exam")
    def ai_exam(body: ExamRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())
        result = make_exam(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.post("/api/ai/grade")
    def ai_grade(body: GradeRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())
        result = grade_exam(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.post("/api/ai/hint")
    def ai_hint(body: HintRequest, user: dict = Depends(require_user)):
        check_configured()
        used = reserve(daily_limit())  # подсказка тратит тот же дневной лимит
        result = hint(body)
        result["today"] = {"used": used, "limit": daily_limit()}
        return result

    @router.get("/api/ai/prompt")
    def ai_prompt(user: dict = Depends(require_user)):
        """Промт наставника — сайт показывает его на странице «Правила»."""
        return {"prompt": MENTOR}

    return router
