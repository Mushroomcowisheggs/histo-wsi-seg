"""File-based localization loader for define/<locale>/*.txt bundles.

Format (inspired by Popoo's define/ directory):
    < KEY_NAME >
    Localized text (supports multiple lines)

    [EOF]
"""

import pathlib
import re
import typing

DEFAULT_LOCALE = "en"
META_FILENAME = "_meta.txt"
KEY_HEADER_RE = re.compile(r"^<\s*([^\s<>]+)\s*>$")


def parse_define_file(path: pathlib.Path) -> typing.Dict[str, str]:
    """Parse a single define/*.txt file into a key -> text mapping."""
    entries: typing.Dict[str, str] = {}
    if not path.is_file():
        return entries

    text = path.read_text(encoding="utf-8-sig")
    current_key: typing.Optional[str] = None
    buffer: typing.List[str] = []

    def flush() -> None:
        nonlocal current_key, buffer
        if current_key is None:
            return
        while buffer and buffer[-1] == "":
            buffer.pop()
        entries[current_key] = "\n".join(buffer)
        current_key = None
        buffer = []

    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if stripped.upper() == "[EOF]":
            break
        match = KEY_HEADER_RE.match(stripped)
        if match:
            flush()
            current_key = match.group(1)
            continue
        if current_key is not None:
            buffer.append(raw_line)

    flush()
    return entries


class LocaleCatalog:
    """Discovers and loads localization packs from a define/ directory."""

    def __init__(self, define_dir: pathlib.Path, default_locale: str = DEFAULT_LOCALE) -> None:
        self.define_dir = pathlib.Path(define_dir)
        self.default_locale = default_locale

    def _scan_locale_dirs(self) -> typing.List[typing.Dict[str, typing.Any]]:
        locales: typing.List[typing.Dict[str, typing.Any]] = []
        if not self.define_dir.is_dir():
            return locales

        for child in sorted(self.define_dir.iterdir(), key=lambda p: p.name.lower()):
            if not child.is_dir() or child.name.startswith("."):
                continue
            meta = parse_define_file(child / META_FILENAME)
            code = (meta.get("LOCALE_CODE") or child.name).strip()
            label = (meta.get("LOCALE_NAME") or code).strip()
            aliases_raw = meta.get("LOCALE_ALIASES") or ""
            aliases = [a.strip() for a in aliases_raw.split(",") if a.strip()]
            locales.append(
                {
                    "code": code,
                    "label": label,
                    "dir_name": child.name,
                    "aliases": aliases,
                    "path": child,
                }
            )

        locales.sort(key=lambda item: (item["code"] != self.default_locale, item["code"].lower()))
        return locales

    def list_locales(self) -> typing.List[typing.Dict[str, typing.Any]]:
        return [
            {
                "code": item["code"],
                "label": item["label"],
                "aliases": list(item["aliases"]),
            }
            for item in self._scan_locale_dirs()
        ]

    def _find_locale_entry(self, raw: typing.Optional[str]) -> typing.Optional[typing.Dict[str, typing.Any]]:
        entries = self._scan_locale_dirs()
        if not entries:
            return None

        target = str(raw or "").strip().lower()
        if target:
            # 1. Exact code or directory match
            for item in entries:
                if item["code"].lower() == target or item["dir_name"].lower() == target:
                    return item
            # 2. Exact alias match
            for item in entries:
                if any(a.lower() == target for a in item["aliases"]):
                    return item
            # 3. Primary language subtag match (e.g. "zh-SG" -> "zh" alias or "zh-CN")
            primary = target.replace("_", "-").split("-", 1)[0]
            for item in entries:
                code_primary = item["code"].lower().replace("_", "-").split("-", 1)[0]
                if code_primary == primary or any(a.lower() == primary for a in item["aliases"]):
                    return item

        for item in entries:
            if item["code"].lower() == self.default_locale.lower():
                return item
        return entries[0]

    def resolve_locale(self, raw: typing.Optional[str]) -> str:
        entry = self._find_locale_entry(raw)
        return entry["code"] if entry else self.default_locale

    def _load_dir_messages(self, locale_dir: pathlib.Path) -> typing.Dict[str, str]:
        messages: typing.Dict[str, str] = {}
        if not locale_dir.is_dir():
            return messages
        txt_files = sorted(
            (p for p in locale_dir.rglob("*.txt") if p.is_file() and p.name != META_FILENAME),
            key=lambda p: p.relative_to(locale_dir).as_posix().lower(),
        )
        for path in txt_files:
            messages.update(parse_define_file(path))
        return messages

    def get_messages(self, locale: typing.Optional[str] = None) -> typing.Dict[str, str]:
        default_entry = self._find_locale_entry(self.default_locale)
        target_entry = self._find_locale_entry(locale)

        messages: typing.Dict[str, str] = {}
        if default_entry is not None:
            messages.update(self._load_dir_messages(default_entry["path"]))
        if target_entry is not None and (default_entry is None or target_entry["path"] != default_entry["path"]):
            messages.update(self._load_dir_messages(target_entry["path"]))
        return messages

    def get_payload(self, locale: typing.Optional[str] = None) -> typing.Dict[str, typing.Any]:
        resolved = self.resolve_locale(locale)
        return {
            "locale": resolved,
            "default_locale": self.default_locale,
            "locales": self.list_locales(),
            "messages": self.get_messages(resolved),
        }
