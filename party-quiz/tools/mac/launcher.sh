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
    # отдельный профиль табло: звук и видео играют без клика, окно помнит своё место на телевизоре
    open -na "$chrome" --args --user-data-dir="$SUP/data/tv-chrome" --autoplay-policy=no-user-gesture-required \
      --no-first-run --no-default-browser-check --app="$url/tv"
  else
    open "$url/host"; sleep 0.7; open "$url/tv"
  fi
}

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

# 3½. Обновление: берём свежую версию игры из репозитория на GitHub.
#     Нет интернета или GitHub недоступен — тихо играем на последней скачанной (или встроенной) версии.
REPO="AlexanderAnt/RabataTZ"
BRANCHES="ccr-eb3c432a-afe15u master"   # первая ветка, где есть party-quiz/server.js
update_game() {
  local br sha cur tmp dir
  cur="$(cat "$SUP/game.sha" 2>/dev/null)"
  for br in $BRANCHES; do
    sha="$(curl -fsSL -m 6 -H 'Accept: application/vnd.github.sha' "https://api.github.com/repos/$REPO/commits/$br" 2>/dev/null)"
    [ ${#sha} -eq 40 ] || continue
    if [ "$sha" = "$cur" ] && [ -f "$SUP/game/server.js" ] && [ -f "$SUP/game/.version" ]; then return 0; fi
    notify "Скачиваю обновление игры…"
    tmp="$(mktemp -d)"
    if curl -fsSL -m 300 "https://codeload.github.com/$REPO/tar.gz/$sha" -o "$tmp/repo.tgz" && tar -xzf "$tmp/repo.tgz" -C "$tmp" 2>/dev/null; then
      dir="$(ls -d "$tmp"/*/party-quiz 2>/dev/null | head -1)"
      if [ -n "$dir" ] && [ -f "$dir/server.js" ] && "$NODE" --check "$dir/server.js" 2>/dev/null; then
        rm -rf "$dir/"*.app "$SUP/game.old"
        [ -d "$SUP/game" ] && mv "$SUP/game" "$SUP/game.old"
        echo "$sha" > "$dir/.version"
        mv "$dir" "$SUP/game" && echo "$sha" > "$SUP/game.sha"
        rm -rf "$SUP/game.old" "$tmp"
        echo "$(date) обновлено до $br@${sha:0:7}" >> "$LOG"
        notify "Игра обновлена"
        return 0
      fi
    fi
    rm -rf "$tmp"
    echo "$(date) не удалось обновиться с $br@${sha:0:7}" >> "$LOG"
    return 1
  done
}
if [ -n "$KK_UPDATE" ]; then
  # запущено кнопкой «Обновить» из окна ведущего: не скачалось — ничего не трогаем
  update_game || { notify "Не удалось скачать обновление"; exit 1; }
else
  update_game
fi
if [ -f "$SUP/game/server.js" ]; then GAME="$SUP/game"; fi

# 3¾. Игра уже работает? Та же версия — просто снова открываем окна ведущего и табло.
#     Старая версия — выключаем её (настройки и счёт сохраняются) и запускаем свежую.
WANT="$(cat "$GAME/.version" 2>/dev/null)"
for port in $(seq 8080 8090); do
  pong="$(curl -s -m 1 "http://localhost:$port/api/ping" 2>/dev/null)"
  echo "$pong" | grep -q kviz-knopka || continue
  if [ -n "$WANT" ] && echo "$pong" | grep -q "\"ver\":\"$WANT\""; then
    [ -n "$KK_UPDATE" ] || open_windows "$port"
    exit 0
  fi
  echo "$(date) на порту $port работает старая версия — перезапускаю" >> "$LOG"
  curl -s -m 3 -X POST -H 'Content-Type: application/json' -d '{"action":"shutdown"}' "http://localhost:$port/api/host" >/dev/null 2>&1
  for i in 1 2 3 4 5 6 7 8 9 10; do
    curl -s -m 1 "http://localhost:$port/api/ping" >/dev/null 2>&1 || break
    sleep 0.5
  done
done

# 4. Данные игры (настройки, Wi-Fi, счёт, загруженные паки) — в папке пользователя.
#    При первом запуске забираем их из старой версии, запускавшейся из Терминала.
export KK_DATA="$SUP/data"
export KK_LAUNCHER="$APP/Contents/MacOS/$(basename "$0")"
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
