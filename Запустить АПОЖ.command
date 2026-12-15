#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "Для игры нужен Node.js. Установите его с https://nodejs.org и запустите этот файл ещё раз."
  read -r -p "Нажмите Enter, чтобы закрыть окно."
  exit 1
fi
node server.mjs --open
