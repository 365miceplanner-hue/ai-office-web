#!/usr/bin/env python3
"""ai-office-web 정적 점검(브라우저 없이).

1) app.js 문법  — esprima(있으면) 또는 deno check
2) HTML 태그 짝 — html.parser 로 열고 닫힘 확인
3) id 연결     — app.js 의 $('...') 가 index.html 에 실제로 있는지
4) CSS         — 중괄호 짝, 390px 미디어쿼리, 고정 폭(>390px) 남용
5) config.js   — 공개 값만 있는지(비밀값 패턴 금지)

사용: python tools/check_frontend.py
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "index.html"
APP_JS = ROOT / "assets" / "app.js"
CSS = ROOT / "assets" / "style.css"
CONFIG = ROOT / "config.js"

VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
failures: list[str] = []
notes: list[str] = []


def fail(message: str) -> None:
    failures.append(message)


def ok(message: str) -> None:
    notes.append(message)


# --------------------------------------------------------------------------- #
# 1. JS 문법
# --------------------------------------------------------------------------- #
def check_js_syntax() -> None:
    source = APP_JS.read_text(encoding="utf-8")
    parsed = False
    try:
        import esprima  # type: ignore

        try:
            esprima.parseScript(source)
            ok("app.js 문법 OK (esprima, ES2017)")
            parsed = True
        except Exception as exc:  # noqa: BLE001
            fail(f"app.js 문법 오류(esprima): {exc}")
            return
    except ImportError:
        pass

    if not parsed:
        deno = shutil.which("deno") or shutil.which("deno", path=str(Path.home() / ".local" / "bin"))
        if deno:
            result = subprocess.run([deno, "check", "--no-lock", str(APP_JS)], capture_output=True, text=True)
            if result.returncode == 0:
                ok("app.js 문법 OK (deno check)")
            else:
                fail(f"app.js 문법 오류(deno): {result.stderr.strip()[:400]}")
        else:
            fail("JS 문법을 확인할 도구가 없습니다(esprima/deno 둘 다 없음)")


# --------------------------------------------------------------------------- #
# 2. HTML 태그 짝
# --------------------------------------------------------------------------- #
class TagChecker(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[tuple[str, int]] = []
        self.errors: list[str] = []
        self.ids: set[str] = set()
        self.meta_viewport = False

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if attributes.get("id"):
            self.ids.add(attributes["id"])
        if tag == "meta" and attributes.get("name") == "viewport":
            self.meta_viewport = True
        if tag in VOID_TAGS:
            return
        self.stack.append((tag, self.getpos()[0]))

    def handle_startendtag(self, tag, attrs):
        attributes = dict(attrs)
        if attributes.get("id"):
            self.ids.add(attributes["id"])
        if tag == "meta" and attributes.get("name") == "viewport":
            self.meta_viewport = True

    def handle_endtag(self, tag):
        if tag in VOID_TAGS:
            return
        if not self.stack:
            self.errors.append(f"</{tag}> 에 대응하는 시작 태그가 없습니다 (line {self.getpos()[0]})")
            return
        open_tag, line = self.stack.pop()
        if open_tag != tag:
            self.errors.append(f"<{open_tag}>(line {line}) 가 </{tag}>(line {self.getpos()[0]}) 로 닫혔습니다")


def check_html() -> set[str]:
    parser = TagChecker()
    parser.feed(INDEX.read_text(encoding="utf-8"))
    parser.close()
    if parser.errors:
        for error in parser.errors:
            fail(f"HTML: {error}")
    elif parser.stack:
        fail(f"HTML: 닫히지 않은 태그 {[tag for tag, _ in parser.stack]}")
    else:
        ok("index.html 태그 짝 OK")

    if parser.meta_viewport:
        ok("viewport 메타 OK")
    else:
        fail("index.html 에 viewport meta 가 없습니다")
    return parser.ids


# --------------------------------------------------------------------------- #
# 3. id 연결
# --------------------------------------------------------------------------- #
def check_ids(html_ids: set[str]) -> None:
    source = APP_JS.read_text(encoding="utf-8")
    used = set(re.findall(r"\$\('([^']+)'\)", source))
    missing = sorted(used - html_ids)
    if missing:
        fail(f"app.js 가 찾는 id 가 HTML 에 없습니다: {', '.join(missing)}")
    else:
        ok(f"app.js → HTML id 연결 OK ({len(used)}개)")

    # 선택자(querySelectorAll('.pill') 등) 클래스 존재 확인
    for cls in ("pill", "tab"):
        if f".{cls}" in source and f'class="{cls}' not in INDEX.read_text(encoding="utf-8"):
            fail(f"app.js 가 쓰는 .{cls} 클래스가 HTML 에 없습니다")


# --------------------------------------------------------------------------- #
# 4. CSS
# --------------------------------------------------------------------------- #
def check_css() -> None:
    css = CSS.read_text(encoding="utf-8")
    if css.count("{") != css.count("}"):
        fail(f"style.css 중괄호 불일치: {{ {css.count('{')} / }} {css.count('}')}")
    else:
        ok("style.css 중괄호 OK")

    for width in ("480px", "390px"):
        if f"max-width: {width}" not in css:
            fail(f"style.css 에 @media (max-width: {width}) 가 없습니다")
    if "max-width: 390px" in css and "max-width: 480px" in css:
        ok("모바일 미디어쿼리(480px·390px) OK")

    # 390px 화면을 넘는 고정 폭(px) 사용 점검
    too_wide = []
    for value in re.findall(r"(?:^|[;{\s])width:\s*(\d{3,4})px", css):
        if int(value) > 390:
            too_wide.append(value)
    if too_wide:
        fail(f"390px 를 넘는 고정 width(px): {', '.join(sorted(set(too_wide)))}")
    else:
        ok("고정 width(px) 390px 이하 OK")

    if "env(safe-area-inset" in css:
        ok("safe-area inset OK")

    if "100dvh" in css:
        ok("100dvh 사용 OK")


# --------------------------------------------------------------------------- #
# 5. config.js 비밀값
# --------------------------------------------------------------------------- #
SECRET_PATTERNS = (
    "RELAY_SHARED_KEY",
    "SESSION_SECRET",
    "GITHUB_TOKEN",
    "client_secret",
    "PRIVATE KEY",
)


def check_config() -> None:
    src = CONFIG.read_text(encoding="utf-8")
    code_only = "\n".join(line for line in src.splitlines() if not line.strip().startswith(("*", "//", "/*")))
    hits = [pattern for pattern in SECRET_PATTERNS if pattern.lower() in code_only.lower()]
    if hits:
        fail(f"config.js 에 비밀값처럼 보이는 키가 있습니다: {', '.join(hits)}")
    else:
        ok("config.js 비밀값 없음")
    if re.search(r"[A-Za-z0-9_\-]{40,}", code_only):
        fail("config.js 에 40자 이상 긴 토큰처럼 보이는 문자열이 있습니다")
    if "GOOGLE_CLIENT_ID" in code_only and "RELAY_BASE_URL" in code_only:
        ok("config.js 공개 값 2개 OK")


def main() -> int:
    check_js_syntax()
    ids = check_html()
    check_ids(ids)
    check_css()
    check_config()

    for note in notes:
        print(f"  ✓ {note}")
    if failures:
        print()
        for item in failures:
            print(f"  ✗ {item}")
        print(f"\n실패 {len(failures)}건 / 통과 {len(notes)}건")
        return 1
    print(f"\n모든 점검 통과 ({len(notes)}건)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
