#!/bin/bash
# Квиз-Кнопка для macOS: запуск игры двойным кликом, без Терминала.
# Лежит внутри Квиз-Кнопка.app/Contents/MacOS/.

APP="$(cd "$(dirname "$0")/../.." && pwd)"
GAME="$APP/Contents/Resources/game"
SUP="$HOME/Library/Application Support/Kviz-Knopka"
LOG="$HOME/Library/Logs/Kviz-Knopka.log"
NODE_VER="v22.12.0"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
mkdir -p "$SUP" "$(dirname "$LOG")"

alert() {
  osascript -e "display dialog \"$1\" with title \"Квиз-Кнопка\" buttons {\"OK\"} default button 1 with icon caution" >/dev/null 2>&1
}
notify() { osascript -e "display notification \"$1\" with title \"Квиз-Кнопка\"" >/dev/null 2>&1; }

open_windows() {
  local url="http://localhost:$1" chrome=""
  for c in "/Applications/Google Chrome.app" "$HOME/Applications/Google Chrome.app"; do
    [ -d "$c" ] && chrome="$c" && break
  done
  if [ -n "$chrome" ]; then
    open -na "$chrome" --args --new-window "$url/host"
    sleep 0.7
    open -na "$chrome" --args --app="$url/tv"
  else
    open "$url/host"; sleep 0.7; open "$url/tv"
  fi
}

# 1. Игра уже работает — просто снова открываем окна ведущего и табло
for port in $(seq 8080 8090); do
  if curl -s -m 1 "http://localhost:$port/api/ping" 2>/dev/null | grep -q kviz-knopka; then
    open_windows "$port"
    exit 0
  fi
done

# 2. Ищем Node.js (свой скачанный, Homebrew, nvm, официальный установщик)
NODE=""
for n in "$SUP/node/bin/node" /opt/homebrew/bin/node /usr/local/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME/.volta/bin/node"; do
  if [ -x "$n" ] && "$n" -e 'process.exit(+process.versions.node.split(".")[0] >= 14 ? 0 : 1)' 2>/dev/null; then
    NODE="$n"; break
  fi
done

# 3. Node.js нет — один раз скачиваем официальную сборку в папку приложения
if [ -z "$NODE" ]; then
  ans=$(osascript -e 'button returned of (display dialog "Для работы игры нужен компонент Node.js (около 50 МБ).\n\nСкачать его сейчас? Это нужно сделать только один раз." with title "Квиз-Кнопка" buttons {"Отмена", "Скачать"} default button 2)' 2>/dev/null)
  [ "$ans" = "Скачать" ] || exit 0
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ]; then arch="arm64"; else arch="x64"; fi
  notify "Скачиваю Node.js… Окна игры откроются сами."
  tmp="$(mktemp -d)"
  name="node-$NODE_VER-darwin-$arch"
  if curl -fsSL "https://nodejs.org/dist/$NODE_VER/$name.tar.gz" -o "$tmp/node.tgz" && tar -xzf "$tmp/node.tgz" -C "$tmp"; then
    rm -rf "$SUP/node"
    mv "$tmp/$name" "$SUP/node"
    NODE="$SUP/node/bin/node"
  else
    rm -rf "$tmp"
    alert "Не удалось скачать Node.js. Проверьте интернет и откройте приложение ещё раз."
    exit 1
  fi
  rm -rf "$tmp"
fi

# 4. Данные игры (настройки, Wi-Fi, счёт, загруженные паки) — в папке пользователя.
#    При первом запуске забираем их из старой версии, запускавшейся из Терминала.
export KK_DATA="$SUP/data"
if [ ! -f "$KK_DATA/settings.json" ]; then
  for old in "$APP/../data" "$APP/../../data" "$HOME/Desktop/RabataTZ/party-quiz/data" "$HOME/RabataTZ/party-quiz/data" \
             "$HOME/Documents/RabataTZ/party-quiz/data" "$HOME/Downloads/RabataTZ/party-quiz/data"; do
    if [ -f "$old/settings.json" ]; then
      mkdir -p "$KK_DATA"
      cp "$old/settings.json" "$KK_DATA/"
      [ -f "$old/state.json" ] && cp "$old/state.json" "$KK_DATA/"
      break
    fi
  done
fi

# 5. Запускаем игру. Окна ведущего и табло сервер откроет сам.
echo "===== $(date) =====" >> "$LOG"
"$NODE" "$GAME/server.js" >> "$LOG" 2>&1
code=$?
if [ $code -ne 0 ]; then
  err="$(tail -n 3 "$LOG" | tr '"\\' "'/" )"
  alert "Игра остановилась с ошибкой:\n\n$err\n\nПодробности: ~/Library/Logs/Kviz-Knopka.log"
fi
exit $code
