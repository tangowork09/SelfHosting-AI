#!/usr/bin/env python3
"""One-shot rebrand: Tango -> Tango across the codebase.

Protects things that must NOT change:
  - the external GitHub repo URL (github.com/pewdiepie-archdaemon/odysseus)
  - the real filesystem install path (/Users/tango/odysseus)
Renames files whose names contain 'tango', then rewrites file contents
with case preserved. Skips build/vendor/data dirs and binaries.
"""
import os
import re

ROOT = "/Users/tango/odysseus"
EXCLUDE_DIRS = {"venv", ".git", "node_modules", "data", "__pycache__", "dist", "logs"}
SKIP_EXT = {".gguf", ".png", ".jpg", ".jpeg", ".ico", ".icns", ".woff", ".woff2",
            ".ttf", ".otf", ".pdf", ".zip", ".gz", ".so", ".dylib", ".pyc",
            ".webp", ".mp4", ".webm", ".mp3", ".wav"}

# Patterns to shield (longest first), replaced with sentinels before edits.
PROTECT = [
    "github.com/pewdiepie-archdaemon/odysseus",
    "pewdiepie-archdaemon/odysseus",
    "/Users/tango/odysseus",
]

REPLACEMENTS = [("TANGO", "TANGO"), ("Tango", "Tango"), ("tango", "tango")]


def rebrand_text(s: str) -> str:
    sent = {}
    for i, pat in enumerate(PROTECT):
        token = f"\x00PROTECT{i}\x00"
        if pat in s:
            s = s.replace(pat, token)
            sent[token] = pat
    for a, b in REPLACEMENTS:
        s = s.replace(a, b)
    for token, pat in sent.items():
        s = s.replace(token, pat)
    return s


def iter_files():
    for dp, dns, fns in os.walk(ROOT):
        dns[:] = [d for d in dns if d not in EXCLUDE_DIRS]
        for fn in fns:
            yield os.path.join(dp, fn)


def main():
    changed, renamed = [], []

    # 1. content rewrite
    for path in iter_files():
        ext = os.path.splitext(path)[1].lower()
        if ext in SKIP_EXT:
            continue
        try:
            with open(path, "r", encoding="utf-8") as f:
                orig = f.read()
        except (UnicodeDecodeError, IsADirectoryError, PermissionError):
            continue
        new = rebrand_text(orig)
        if new != orig:
            with open(path, "w", encoding="utf-8") as f:
                f.write(new)
            changed.append(os.path.relpath(path, ROOT))

    # 2. rename files containing 'tango' in their basename (case-insensitive)
    #    walk bottom-up so we rename leaves before parents
    for dp, dns, fns in os.walk(ROOT, topdown=False):
        if any(part in EXCLUDE_DIRS for part in dp.split(os.sep)):
            continue
        for fn in fns:
            if "tango" in fn.lower():
                newfn = (fn.replace("TANGO", "TANGO")
                           .replace("Tango", "Tango")
                           .replace("tango", "tango"))
                src, dst = os.path.join(dp, fn), os.path.join(dp, newfn)
                if not os.path.exists(dst):
                    os.rename(src, dst)
                    renamed.append((os.path.relpath(src, ROOT), os.path.relpath(dst, ROOT)))

    print(f"CONTENT: {len(changed)} files rewritten")
    for c in sorted(changed):
        print("  ~", c)
    print(f"RENAMED: {len(renamed)} files")
    for a, b in renamed:
        print("  ->", a, "=>", b)


if __name__ == "__main__":
    main()
