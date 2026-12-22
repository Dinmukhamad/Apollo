"""Описание API для нового сайта: web/src/api/openapi.json, из него собираются типы TypeScript.

    python3 tools/openapi.py          записать
    python3 tools/openapi.py --check  проверить, что файл не устарел (так делает CI)

Берёт только адреса платформы: /api/v1/* и общий вход /api/auth/*. База не нужна.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server.main import app  # noqa: E402

FILE = ROOT / "web" / "src" / "api" / "openapi.json"


def refs(node) -> set[str]:
    if isinstance(node, dict):
        own = {node["$ref"].rsplit("/", 1)[1]} if isinstance(node.get("$ref"), str) else set()
        return own.union(*(refs(v) for v in node.values()))
    return set().union(*(refs(v) for v in node)) if isinstance(node, list) else set()


def build() -> str:
    full = app.openapi()
    paths = {p: ops for p, ops in full["paths"].items() if p.startswith(("/api/v1/", "/api/auth/"))}
    schemas, queue = {}, refs(paths)
    while queue:
        name = queue.pop()
        if name not in schemas:
            schemas[name] = full["components"]["schemas"][name]
            queue |= refs(schemas[name])
    spec = {"openapi": full["openapi"], "info": full["info"], "paths": paths, "components": {"schemas": dict(sorted(schemas.items()))}}
    return json.dumps(spec, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    text = build()
    if "--check" in sys.argv:
        if not FILE.is_file() or FILE.read_text(encoding="utf-8") != text:
            sys.exit("web/src/api/openapi.json устарел: запусти python3 tools/openapi.py и npm run types в web/")
    else:
        FILE.parent.mkdir(parents=True, exist_ok=True)
        FILE.write_text(text, encoding="utf-8")
