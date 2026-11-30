#!/bin/bash
# Двойной клик в Finder — запускает игру и открывает окна ведущего и табло
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo "Установите Node.js: https://nodejs.org (кнопка LTS)"; read -n1; exit 1; fi
node server.js
