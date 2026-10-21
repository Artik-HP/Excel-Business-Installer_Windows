#!/usr/bin/env bash
# Итоговая страховочная копия незакоммиченной работы прохода 4 (вне репозитория). Ничего в репозитории не меняет.
set -u
ROOT="D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows"
OUT="/d/Проекты/bisness-excel-desktop/storeflow-safety-snapshots"
TS="${1:?метка}"
P="$OUT/$TS-pass4-final"
cd "$ROOT" || exit 1
HEAD_FULL="$(git rev-parse HEAD)"
git diff --binary HEAD > "$P-tracked-changes-vs-HEAD.patch" 2>/dev/null
git status --porcelain -uall > "$P-git-status.txt" 2>/dev/null
{ git diff --name-only HEAD 2>/dev/null; git ls-files --others --exclude-standard 2>/dev/null; } | sort -u > "$P-files.txt"
# только существующие файлы (удалённые отслеживаемые в архив не кладём)
: > "$P-files-existing.txt"
while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f" >> "$P-files-existing.txt"; done < "$P-files.txt"
tar --force-local -czf "$P-uncommitted-work.tar.gz" -T "$P-files-existing.txt"
: > "$P-sha256.txt"
while IFS= read -r f; do sha256sum "$f" >> "$P-sha256.txt"; done < "$P-files-existing.txt"
# журналы доказательств (*.log) игнорируются .gitignore и в список выше не попадают: отдельный архив только для папки прохода 4
git ls-files --others --ignored --exclude-standard -- audit-evidence/20261020-pass4-audit 2>/dev/null | sort -u > "$P-evidence-ignored-files.txt"
if [ -s "$P-evidence-ignored-files.txt" ]; then
  tar --force-local -czf "$P-evidence-ignored-logs.tar.gz" -T "$P-evidence-ignored-files.txt"
  while IFS= read -r f; do sha256sum "$f" >> "$P-sha256.txt"; done < "$P-evidence-ignored-files.txt"
fi
{
  echo "Страховочная копия итогового состояния аудита, проход 4 (20.10.2026; включает незакоммиченную работу проходов 2 и 3), создана $TS"
  echo "HEAD: $HEAD_FULL (ветка feature/storeflow-expansion)"
  echo "Состав: патч отслеживаемых изменений относительно HEAD, список файлов, архив изменённых и неотслеживаемых файлов (без игнорируемых), отдельный архив журналов доказательств прохода 4 (*.log игнорируются .gitignore), SHA-256 каждого файла."
  echo "Восстановление: git apply патча на чистый HEAD возвращает отслеживаемые изменения; архив — неотслеживаемые файлы и точную копию остальных."
} > "$P-README.txt"
# проверка патча: он должен точно соответствовать рабочему дереву (обратное применение проходит без ошибок)
git apply -R --check "$P-tracked-changes-vs-HEAD.patch" && echo "git apply -R --check: успешно" >> "$P-README.txt" || echo "git apply -R --check: ОШИБКА" >> "$P-README.txt"
echo "готово: $P-*"
# проверка содержимого архивов (число записей)
echo "записей в архиве изменённых/неотслеживаемых: $(tar --force-local -tzf "$P-uncommitted-work.tar.gz" | wc -l)"
[ -f "$P-evidence-ignored-logs.tar.gz" ] && echo "записей в архиве журналов доказательств: $(tar --force-local -tzf "$P-evidence-ignored-logs.tar.gz" | wc -l)"
ls -la "$OUT" | grep "$TS" | awk '{print $5, $9}'
wc -l "$P-files-existing.txt"
