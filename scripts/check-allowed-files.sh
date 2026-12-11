#!/usr/bin/env bash
# Проверяет, что все изменённые файлы входят в список допустимых.
#
# Использование:
#   scripts/check-allowed-files.sh <allowed.txt> <changed.txt>
#
# Оба файла: один путь на строку. Пробелы по краям строки и CR в
# конце игнорируются, пустые строки пропускаются.
# Код 0 — все изменённые файлы разрешены. Код 1 — есть файлы вне
# списка (они печатаются по одному на строку). Код 2 — ошибка
# вызова. Git и сеть не используются.
set -eu

if [ "$#" -ne 2 ]; then
  echo "Использование: $0 <allowed.txt> <changed.txt>" >&2
  exit 2
fi

allowed_file=$1
changed_file=$2

for file in "$allowed_file" "$changed_file"; do
  if [ ! -f "$file" ]; then
    echo "Ошибка: файл не найден: $file" >&2
    exit 2
  fi
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Убирает CR, пробелы по краям и пустые строки.
normalize() {
  sed -e 's/\r$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "$1" | grep -v '^$' || true
}

normalize "$allowed_file" > "$work/allowed.txt"
normalize "$changed_file" > "$work/changed.txt"

if [ ! -s "$work/changed.txt" ]; then
  echo "Изменённых файлов нет: проверять нечего"
  exit 0
fi

# Пути сравниваются целиком, посимвольно. Пустой список допустимых
# означает, что не разрешён ни один файл.
awk -v allowed="$work/allowed.txt" '
  BEGIN {
    while ((getline line < allowed) > 0) { ok[line] = 1 }
    close(allowed)
  }
  { if (!($0 in ok)) print }
' "$work/changed.txt" > "$work/extra.txt"

if [ -s "$work/extra.txt" ]; then
  echo "Файлы вне списка допустимых:"
  cat "$work/extra.txt"
  exit 1
fi

allowed_count=$(wc -l < "$work/allowed.txt" | tr -d ' ')
changed_count=$(wc -l < "$work/changed.txt" | tr -d ' ')
echo "Все изменённые файлы разрешены: изменено $changed_count, допустимых $allowed_count"
exit 0
