"""Содержимое урока: блоки со строгой схемой, а не готовый HTML.

Преподаватель присылает JSON, и сервер принимает только то, что описано здесь: лишние поля, неизвестные виды и опасные ссылки
отклоняются. Сайт строит из этих данных обычные элементы страницы и нигде не вставляет разметку как HTML.

Новый вид блока: класс с полем type, добавить его в Block и в problems(). Остальные блоки при этом не меняются.
Если меняется вид уже сохранённых данных — увеличить SCHEMA_VERSION и преобразовать старые при чтении.
"""
import re
from typing import Annotated, Iterator, Literal, Union
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1
MAX_BLOCKS = 100
MAX_DEPTH = 100  # вложенность JSON одного урока: список в списке — это 6 уровней
CONTROL = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]")  # невидимые символы и половинки пар: PostgreSQL их не хранит


def _plain(value: str) -> str:
    return CONTROL.sub("", value)


def _line(value: str) -> str:
    return " ".join(_plain(value).split())


def _href(value: str) -> str:
    value = value.strip()
    try:
        parts = urlsplit(value)
    except ValueError:
        parts = None
    good = parts and not re.search("[\\s\\\\\x00-\x1f\ud800-\udfff]", value) and (
        (parts.scheme in ("http", "https") and parts.hostname) or (parts.scheme == "mailto" and "@" in parts.path))
    if not good:
        raise ValueError("ссылка должна начинаться с https://, http:// или mailto:")
    return value


PlainText = Annotated[str, AfterValidator(_plain)]
Line = Annotated[str, AfterValidator(_line)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- текст: дерево узлов, как у редактора TipTap, но только с разрешёнными видами ----
class LinkAttrs(Strict):
    href: Annotated[str, Field(max_length=2000), AfterValidator(_href)]


class SimpleMark(Strict):
    type: Literal["bold", "italic", "code"]


class LinkMark(Strict):
    type: Literal["link"]
    attrs: LinkAttrs


Mark = Annotated[Union[SimpleMark, LinkMark], Field(discriminator="type")]


class TextNode(Strict):
    type: Literal["text"]
    text: Annotated[PlainText, Field(max_length=100_000)]
    marks: Annotated[list[Mark], Field(max_length=4)] = []


class HardBreak(Strict):
    type: Literal["hardBreak"]


Inline = Annotated[Union[TextNode, HardBreak], Field(discriminator="type")]


class Paragraph(Strict):
    type: Literal["paragraph"]
    content: list[Inline] = []


class HeadingAttrs(Strict):
    level: Literal[2, 3]


class Heading(Strict):
    type: Literal["heading"]
    attrs: HeadingAttrs
    content: list[Inline] = []


class CodeAttrs(Strict):
    language: Literal["", "python", "sql", "bash", "json", "javascript", "html", "css"] = ""


class CodeBlock(Strict):
    type: Literal["codeBlock"]
    attrs: CodeAttrs
    content: list[TextNode] = []


class ListItem(Strict):
    type: Literal["listItem"]
    content: list["Flow"]


class ListNode(Strict):
    type: Literal["bulletList", "orderedList"]
    content: Annotated[list[ListItem], Field(min_length=1)]


class CalloutAttrs(Strict):
    kind: Literal["tip", "important"]


class Callout(Strict):
    type: Literal["callout"]
    attrs: CalloutAttrs
    content: list["Flow"]


class TableCell(Strict):
    type: Literal["tableCell", "tableHeader"]
    content: list["Flow"]


class TableRow(Strict):
    type: Literal["tableRow"]
    content: Annotated[list[TableCell], Field(max_length=20)]


class Table(Strict):
    type: Literal["table"]
    content: Annotated[list[TableRow], Field(min_length=1, max_length=200)]


Flow = Annotated[Union[Paragraph, ListNode, CodeBlock], Field(discriminator="type")]
Node = Annotated[Union[Paragraph, Heading, ListNode, CodeBlock, Callout, Table], Field(discriminator="type")]


class Doc(Strict):
    type: Literal["doc"]
    content: Annotated[list[Node], Field(max_length=2000)] = []


def check_depth(value):
    """До разбора схемы: слишком глубокое дерево исчерпало бы стек сервера. Поэтому без рекурсии."""
    layer = [value]
    for _ in range(MAX_DEPTH):
        layer = [child for v in layer for child in (v.values() if isinstance(v, dict) else v if isinstance(v, list) else ())]
        if not layer:
            return value
    raise ValueError("слишком глубокая вложенность")


# ---- блоки ----
class TextBlock(Strict):
    id: UUID
    type: Literal["text"]
    doc: Doc


class ImageBlock(Strict):
    id: UUID
    type: Literal["image"]
    file_id: UUID | None = None
    alt: Annotated[Line, Field(max_length=500)] = ""
    caption: Annotated[Line, Field(max_length=500)] = ""


class FileBlock(Strict):
    id: UUID
    type: Literal["file"]
    file_id: UUID | None = None
    title: Annotated[Line, Field(max_length=200)] = ""


class VideoBlock(Strict):
    id: UUID
    type: Literal["video"]
    url: Annotated[Line, Field(max_length=500)] = ""  # в черновике может быть недописан: проверка — при публикации
    title: Annotated[Line, Field(max_length=200)] = ""


Block = Annotated[Union[TextBlock, ImageBlock, FileBlock, VideoBlock], Field(discriminator="type")]
for model in (ListItem, Callout, TableCell, ListNode, TableRow, Table, Doc, TextBlock):
    model.model_rebuild()


# ---- видео: только сервисы из списка ----
YOUTUBE = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com"}


def parse_video(url: str) -> tuple[str, str] | None:
    """(сервис, номер ролика) или None. У закрытого ролика Vimeo номер вида 123/ключ. Такой же разбор — в web/src/lesson/video.ts."""
    try:
        u = urlsplit(url.strip())
        host = (u.hostname or "").lower()
    except ValueError:
        return None
    if u.scheme not in ("http", "https"):
        return None
    path = [p for p in u.path.split("/") if p]
    if host in YOUTUBE or host == "youtu.be":
        if host == "youtu.be":
            video = path[0] if path else ""
        elif path[:1] == ["watch"]:
            video = parse_qs(u.query).get("v", [""])[0]
        else:
            video = path[1] if len(path) > 1 and path[0] in ("embed", "shorts", "live") else ""
        return ("youtube", video) if re.fullmatch(r"[A-Za-z0-9_-]{11}", video) else None
    if host in ("vimeo.com", "www.vimeo.com", "player.vimeo.com"):
        if path[:1] == ["video"]:
            path = path[1:]
        key = path[1] if len(path) > 1 else parse_qs(u.query).get("h", [""])[0]
        if not path or not re.fullmatch(r"\d{1,12}", path[0]) or (key and not re.fullmatch(r"[0-9a-f]{6,20}", key)):
            return None
        return ("vimeo", f"{path[0]}/{key}" if key else path[0])
    return None


# ---- проверка перед публикацией ----
def has_text(node: dict) -> bool:
    return bool(node.get("text", "").strip()) or any(has_text(n) for n in node.get("content", []))


def file_ids(blocks: list[dict]) -> Iterator[str]:
    for block in blocks:
        if block.get("file_id"):
            yield block["file_id"]


def problem(block: dict, ready: set[str]) -> str | None:
    """Что мешает опубликовать блок. ready — готовые файлы этого курса."""
    kind = block["type"]
    if kind == "text":
        return None if has_text(block["doc"]) else "Пустой текст: напиши что-нибудь или удали блок."
    if kind == "image":
        if block["file_id"] not in ready:
            return "Картинка не загружена."
        return None if block["alt"] else "У картинки нет описания для тех, кто её не видит."
    if kind == "file":
        return None if block["file_id"] in ready else "Файл не загружен."
    if kind == "video":
        if not block["url"]:
            return "Нет ссылки на видео."
        if not parse_video(block["url"]):
            return "Ссылка на видео не подходит. Нужен ролик с YouTube или Vimeo."
        return None if block["title"] else "У видео нет названия."
    raise ValueError(f"неизвестный вид блока: {kind}")
