#!/usr/bin/env python3
"""Собирает самодостаточный HTML-файл приложения: все скрипты встраиваются
в одну страницу, которую можно открыть двойным щелчком без сервера.

Запуск:  python3 app/build.py
Результат: app/decision-tree.html
"""
import re
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "index.html"
OUT = ROOT / "decision-tree.html"

html = SRC.read_text(encoding="utf-8")

def inline(m):
    src = m.group(1).split("?")[0]
    js = (ROOT / src).read_text(encoding="utf-8")
    return "<script>\n" + js + "\n</script>"

html, n = re.subn(r'<script src="([^"]+)"></script>', inline, html)
if n == 0:
    raise SystemExit("не найдено ни одного <script src=…> — проверьте index.html")

OUT.write_text(html, encoding="utf-8")
print(f"OK: {OUT.name} ({len(html)} байт), встроено скриптов: {n}")
