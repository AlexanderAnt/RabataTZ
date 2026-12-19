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
  let frozenUntil = 0, frozenTimer = null;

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
      // заморозили: кнопка оттает через frozenMs — перерисуем в этот момент сами
      const fm = S.me && S.me.frozenMs;
      frozenUntil = fm ? Date.now() + fm : 0;
      clearTimeout(frozenTimer);
      if (fm) frozenTimer = setTimeout(render, fm + 30);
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
    const F = S.me || {};
    $('meScore').innerHTML = p.score + (F.debt ? '<small title="спишется в конце раунда">−' + F.debt + '</small>' : '');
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
      else if (c.state === 'armed' && frozenUntil > Date.now()) { cls = 'frozen'; label = '❄'; hint = 'Вас заморозили! Кнопка сейчас оттает'; }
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
    renderFreeze(F, c);
  }

  // ------------------------------------------------------------ заморозка соперника
  function renderFreeze(F, c) {
    const calm = S.phase === 'board' || S.phase === 'answer' || (S.phase === 'question' && c && c.state === 'reading');
    const show = F.on && calm;
    $('frz').classList.toggle('hidden', !show);
    if (!show) { $('frzPick').classList.add('hidden'); return; }
    $('frzCost').textContent = F.cost;
    $('frzBtn').disabled = !F.can;
    const when = { next: 'сработает на следующем вопросе', now: 'сработает на этом вопросе', done: 'сработала' };
    const notes = (F.mine || []).map((m) => '❄ ' + esc(m.target) + ' — ' + when[m.state]);
    if (F.debt) notes.push('−' + F.debt + ' спишется в конце раунда');
    if (!notes.length && F.why) notes.push(esc(F.why));
    else if (!notes.length) notes.push(F.left == null ? 'Сколько угодно раз, пока хватает очков' : 'Можно ' + F.left + (F.left >= 2 && F.left <= 4 ? ' раза' : ' раз') + ' за раунд');
    $('frzNote').innerHTML = notes.join('<br>');
    if (!F.can) $('frzPick').classList.add('hidden');
  }
  $('frzBtn').addEventListener('click', () => {
    if (!S || !S.me || !S.me.can) return;
    $('frzList').innerHTML = S.players.filter((p) => p.id !== me.id).map((p) =>
      '<button data-id="' + p.id + '" style="--pc:' + p.color + '">' + esc(p.name) + ' <small style="opacity:.6">' + p.score + '</small></button>').join('');
    $('frzPick').classList.remove('hidden');
  });
  $('frzCancel').addEventListener('click', () => $('frzPick').classList.add('hidden'));
  $('frzPick').addEventListener('click', (e) => { if (e.target.id === 'frzPick') $('frzPick').classList.add('hidden'); });
  $('frzList').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-id]');
    if (!b) return;
    $('frzPick').classList.add('hidden');
    try {
      const r = await fetch('/api/freeze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, target: b.dataset.id }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      say('❄ ' + d.target + ' заморожен — ' + (d.now ? 'на этом вопросе' : 'на следующем вопросе'), 2500);
    } catch (err) { say(err.message, 2500); }
  });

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
        else if (d.status === 'frozen') say('❄ Заморожено! Ещё чуть-чуть');
        else if (d.error === 'unknown player') forget();
      })
      .catch(() => say('Нет связи с сервером'));
  }
  const btn = $('buzz');
  if (window.PointerEvent) btn.addEventListener('pointerdown', press);
  else btn.addEventListener('touchstart', press, { passive: false });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());

  // Не даём экрану гаснуть там, где это доступно
  async function wake() { try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake(); if (token) connect(); } });
  wake();

  if (token) startGame(); else showJoin();
})();
