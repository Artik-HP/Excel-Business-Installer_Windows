#!/usr/bin/env bash
# Проход 2: сравнение скорости стенда переноса на одном компьютере в одно время: нынешнее рабочее дерево против выбранного коммита (по умолчанию 1c1edc2 от 16.10.2026; второй параметр — другой коммит).
# Нужно, чтобы отличить замедление кода от нагрузки на машину: прогоны чередуются (новый, старый, новый, старый).
# Старый коммит выгружается через `git archive` во временную папку (рабочее дерево не трогается), зависимости ставятся `npm ci`.
# Результаты каждого прогона пишутся во временную папку запуска (bench-results.json), в корне репозитория ничего не перезаписывается.
set -u
ROOT="D:/Проекты/bisness-excel-desktop/Excel-Business-Installer_Windows"
REV="${2:-1c1edc2}"
EV="$ROOT/audit-evidence/20261019-pass2-remediation/evidence/final/bench-ab-$REV"
TMPU="$(cygpath -u "${TEMP:-/tmp}")"
OLD="$TMPU/sf-bench-old-$REV"
SIZE="${1:-1000000}"
mkdir -p "$EV"
cd "$ROOT" || exit 1
if [ ! -f "$OLD/package.json" ]; then
  mkdir -p "$OLD"
  # --force-local: без него tar принимает «C:» из пути за имя удалённого компьютера (первая попытка 23:55 выгрузила пустую папку)
  git archive --format=tar "$REV" | tar --force-local -x -C "$OLD"
  (cd "$OLD" && npm ci > "$EV/old-npm-ci.log" 2>&1; echo "old npm ci exit=$?" >> "$EV/old-npm-ci.log")
fi
run() { # $1 = метка (new|old), $2 = номер
  local label="$1" n="$2" dir script
  if [ "$label" = "new" ]; then script="$ROOT/scripts/bench-transfer.ts"; dir="$ROOT"; else script="$OLD/scripts/bench-transfer.ts"; dir="$OLD"; fi
  local work; work="$(mktemp -d "$TMPU/sf-bench-run-XXXXXX")"
  ( cd "$work" && "$dir/node_modules/.bin/tsx" "$script" "$SIZE" > "$EV/$label-$n.out" 2> "$EV/$label-$n.err"; echo "exit=$?" >> "$EV/$label-$n.out" )
  cp "$work/bench-results.json" "$EV/$label-$n.json" 2>/dev/null
  rm -rf "$work"
  echo "$(date +%H:%M:%S) $label-$n done"
}
for i in 1 2; do run new $i; run old $i; done
echo "AB DONE"
