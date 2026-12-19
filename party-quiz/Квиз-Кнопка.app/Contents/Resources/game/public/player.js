(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } },
  };
  let token = store.get('kk_token');
  let me = { id: store.get('kk_id'), name: store.get('kk_name') || '' };
  let S = null;
  let es = null;
  let flashMsg = null, flashUntil = 0;

  // ------------------------------------------------------------ вход
  const ua = navigator.userAgent;
  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone) {
    $('installTip').textContent = /iPhone|iPad/.test(ua)
      ? 'Совет: «Поделиться» → «На экран Домой» — кнопка откроется как приложение.'
      : 'Совет: меню браузера ⋮ → «Добавить на главный экран» — кнопка откроется как приложение.';
  }

  function showJoin(err) {
    $('game').classList.add('hidden');
    $('join').classList.remove('hidden');
    $('nameInput').value = me.name || '';
    $('joinErr').textContent = err || '';
  }

  $('joinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('nameInput').value.trim();
    if (!name) return;
    try {
      const r = await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, token }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      token = d.token; me = { id: d.id, name: d.name, color: d.color };
      store.set('kk_token', token); store.set('kk_id', d.id); store.set('kk_name', d.name);
      startGame();
    } catch (err) {
      $('joinErr').textContent = 'Не получилось: ' + err.message;
    }
  });

  $('rename').addEventListener('click', (e) => { e.preventDefault(); showJoin(); });

  // ------------------------------------------------------------ игра
  function startGame() {
    $('join').classList.add('hidden');
    $('game').classList.remove('hidden');
    connect();
  }

  let ver = null;
  function connect() {
    if (es) es.close();
    es = new EventSource('/api/events?role=player&token=' + encodeURIComponent(token));
    es.addEventListener('state', (e) => {
      $('net').textContent = ''; $('net').className = '';
      S = JSON.parse(e.data);
      // игру обновили — берём новый код страницы
      if (ver !== null && S.ver !== ver) { location.reload(); return; }
      ver = S.ver;
      render();
    });
    es.addEventListener('kicked', () => { es.close(); forget('Ведущий удалил вас из игры'); });
    es.onerror = () => {
      $('net').textContent = 'переподключение…'; $('net').className = 'bad';
      // токен мог устареть (сервер сбросил игроков)
      fetch('/api/me?token=' + encodeURIComponent(token))
        .then((r) => { if (r.status === 401) { es.close(); forget(); } })
        .catch(() => {});
    };
  }

  function forget(msg) {
    token = null; store.del('kk_token'); store.del('kk_id');
    showJoin(msg || 'Игра была перезапущена — войдите снова');
  }

  function player(id) { return S && S.players.find((p) => p.id === id); }

  function render() {
    if (!S) return;
    const p = player(me.id);
    if (!p) return;
    $('meName').textContent = p.name;
    $('meDot').style.background = p.color;
    $('meScore').textContent = p.score;
    $('meScore').className = 'score' + (p.score < 0 ? ' neg' : '');

    let cls = 'idle', label = 'ЖМИ', info = '', hint = '';
    const c = S.current;
    if (S.phase === 'lobby') {
      info = 'Вы в игре! Ждём начала.'; hint = 'Нажмите — ваше имя мигнёт на экране';
      label = 'ТЕСТ';
    } else if (S.phase === 'board') {
      info = S.chooserId === me.id ? '<b>Вы выбираете вопрос!</b><br>Назовите ведущему тему и цену' : 'Ведущий выбирает вопрос';
      label = 'ЖДЁМ';
    } else if (S.phase === 'question' && c) {
      info = esc(c.category) + ' · ' + c.value;
      if (c.locked.includes(me.id)) { cls = 'locked'; label = 'МИМО'; hint = 'Вы уже отвечали на этот вопрос'; }
      else if (c.state === 'reading') { cls = 'wait'; label = 'ГОТОВЬСЯ'; hint = 'Кнопка откроется через пару секунд'; }
      else if (c.state === 'armed') { cls = 'go'; label = 'ЖМИ!'; if (c.paused) hint = 'Ведущий дочитывает — время стоит'; }
      else if (c.state === 'answering') {
        if (c.answeringId === me.id) { cls = 'me'; label = 'ОТВЕЧАЙ!'; hint = 'Вы первый! Говорите ответ'; }
        else { const a = player(c.answeringId); label = 'ЖДЁМ'; hint = 'Отвечает ' + (a ? a.name : '…'); }
      }
    } else if (S.phase === 'answer' && c) {
      info = 'Ответ: <b>' + esc(c.answer || '') + '</b>';
      if (c.winnerId === me.id) { cls = 'me'; label = '+' + c.value; hint = 'Верно!'; }
      else label = 'ЖДЁМ';
    } else if (S.phase === 'results') {
      const sorted = S.players.slice().sort((a, b) => b.score - a.score);
      const place = sorted.findIndex((x) => x.id === me.id) + 1;
      info = 'Игра окончена'; label = place + ' место'; cls = place === 1 ? 'me' : 'idle';
    }
    if (flashMsg && Date.now() < flashUntil) hint = flashMsg;
    $('buzz').className = 'buzz ' + cls;
    $('buzzLabel').textContent = label;
    $('info').innerHTML = info;
    $('hint').textContent = hint;
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function say(msg, ms) { flashMsg = msg; flashUntil = Date.now() + (ms || 1500); render(); setTimeout(render, (ms || 1500) + 20); }

  // Нажатие ловим на pointerdown/touchstart — это быстрее, чем click.
  let last = 0;
  function press(e) {
    e.preventDefault();
    const now = Date.now();
    if (now - last < 250 || !token) return;
    last = now;
    $('buzz').classList.add('pressed');
    setTimeout(() => $('buzz').classList.remove('pressed'), 120);
    if (navigator.vibrate) navigator.vibrate(40);
    fetch('/api/buzz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), keepalive: true })
      .then((r) => r.json())
      .then((d) => {
        if (d.status === 'first') { if (navigator.vibrate) navigator.vibrate([80, 60, 200]); }
        else if (d.status === 'early') say('Рано! Дождитесь зелёного сигнала');
        else if (d.status === 'late') say('Не успели');
        else if (d.status === 'locked') say('Вы уже отвечали');
        else if (d.error === 'unknown player') forget();
      })
      .catch(() => say('Нет связи с сервером'));
  }
  const btn = $('buzz');
  if (window.PointerEvent) btn.addEventListener('pointerdown', press);
  else btn.addEventListener('touchstart', press, { passive: false });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());

  // Не даём экрану телефона гаснуть. Штатный Wake Lock браузеры дают только сайтам на https, а игра открыта
  // по http из локальной сети — поэтому, как NoSleep.js, крутим крошечное беззвучное видео: пока оно «играет»,
  // iPhone и Android экран не гасят. Запустить видео можно только по касанию — включаем на любом касании
  // (после блокировки экрана или сворачивания видео останавливается, и следующее касание включит его снова).
  let noSleep = null, noSleepAt = 0;
  function keepAwake() {
    const now = Date.now();
    if (now - noSleepAt < 1500 || !window.NoSleep) return;
    noSleepAt = now;
    try {
      if (!noSleep) noSleep = new window.NoSleep();
      const v = noSleep.noSleepVideo;
      if (!noSleep.isEnabled || (v && v.paused)) { const p = noSleep.enable(); if (p && p.catch) p.catch(() => {}); }
    } catch (e) { /* */ }
  }
  ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, keepAwake, { capture: true, passive: true }));
  async function wake() { try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake(); if (token) connect(); } });
  wake();

  if (token) startGame(); else showJoin();
})();
