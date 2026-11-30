(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let pin = '';
  try { pin = localStorage.getItem('kk_pin') || ''; } catch (e) { /* */ }
  let S = null, es = null, settingsFilled = false, isLocal = false;

  // ------------------------------------------------------------ API
  async function act(action, extra) {
    try {
      const r = await fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ pin, action }, extra || {})) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ошибка');
      return d;
    } catch (e) { toast(e.message); throw e; }
  }
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2500);
  }

  // ------------------------------------------------------------ вход
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    pin = $('pin').value.trim();
    const r = await fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action: 'login' }) });
    if (r.ok) { try { localStorage.setItem('kk_pin', pin); } catch (err) { /* */ } isLocal = !!(await r.json()).local; start(); }
    else $('loginErr').textContent = 'Неверный PIN';
  });

  function start() {
    $('login').classList.add('hidden');
    $('main').classList.remove('hidden');
    if (es) es.close();
    es = new EventSource('/api/events?role=host&pin=' + encodeURIComponent(pin));
    es.addEventListener('state', (e) => { S = JSON.parse(e.data); render(); });
    es.onerror = () => {
      fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action: 'login' }) })
        .then((r) => { if (r.status === 403) { es.close(); showLogin(); } }).catch(() => {});
    };
  }
  function showLogin() { $('main').classList.add('hidden'); $('login').classList.remove('hidden'); }

  // ------------------------------------------------------------ отрисовка
  const player = (id) => S.players.find((p) => p.id === id);
  let tickTimer = null, deadline = 0;

  function render() {
    const phaseName = { lobby: 'Подключение игроков', board: 'Табло', question: 'Вопрос', answer: 'Ответ', results: 'Итоги' }[S.phase];
    $('hdr').innerHTML = esc(S.title) + '<small>' + esc(S.roundName) + ' · ' + phaseName + '</small>';
    $('undoBtn').disabled = !S.canUndo;
    $('panel').innerHTML = panelHtml();
    renderPlayers();
    if (!settingsFilled) fillSettings();
    const c = S.current;
    deadline = c && c.leftMs && S.phase === 'question' ? Date.now() + c.leftMs : 0;
    clearInterval(tickTimer);
    if (deadline) tickTimer = setInterval(updTimer, 250);
    updTimer();
  }
  function updTimer() {
    const el = $('tmr');
    if (el) el.textContent = deadline ? Math.ceil(Math.max(0, deadline - Date.now()) / 1000) + ' с' : '';
  }

  function panelHtml() {
    const c = S.current;
    switch (S.phase) {
      case 'lobby': {
        const on = S.players.filter((p) => p.online).length;
        return '<div>Пусть гости отсканируют QR-коды на телевизоре.</div>' +
          '<div class="note">Подключено: <b>' + on + '</b> из ' + S.players.length + '</div>' +
          '<button class="primary big" data-act="start"' + (S.players.length ? '' : ' disabled') + '>Начать игру</button>';
      }
      case 'board': {
        let h = '';
        if (S.chooserId && player(S.chooserId)) h += '<div class="note" style="margin:0 0 10px">Выбирает: <b>' + esc(player(S.chooserId).name) + '</b></div>';
        h += '<div class="cats">';
        S.board.forEach((cat, ci) => {
          h += '<div class="cat" style="--n:' + cat.q.length + '"><div class="cn">' + esc(cat.name) + '</div>';
          cat.q.forEach((q, qi) => {
            h += '<button data-open="' + ci + ',' + qi + '" class="' + (q.used ? 'used' : '') + '"' + (q.used ? ' disabled' : '') + '>' + q.value + '</button>';
          });
          h += '</div>';
        });
        h += '</div>';
        if (S.roundDone) {
          const last = S.round >= S.rounds.length - 1;
          h += '<button class="primary big" data-act="' + (last ? 'results' : 'nextRound') + '">' + (last ? 'Показать итоги' : 'Следующий раунд →') + '</button>';
        }
        return h;
      }
      case 'question': {
        let h = '<div class="qcat">' + esc(c.category) + ' · ' + c.value + '</div><div class="qtext">' + esc(c.text) + '</div>' +
          '<div class="qans">Ответ: <b>' + esc(c.answer) + '</b></div>';
        if (c.state === 'answering') {
          const p = player(c.answeringId);
          h += '<div class="ansname" style="background:' + (p ? p.color : '#ffd740') + '">' + esc(p ? p.name : '?') + '</div>' +
            '<div class="judge"><button class="ok" data-judge="1">✓ Верно</button><button class="no" data-judge="0">✗ Неверно</button></div>' +
            '<div class="row2"><button data-act="armNow">Сброс нажатия (без штрафа)</button><button data-act="reveal">Показать ответ</button></div>';
        } else if (c.state === 'reading') {
          h += '<div class="state">Читайте вопрос… кнопки откроются через <span id="tmr"></span></div>' +
            '<div class="row2"><button class="primary" data-act="armNow">Открыть кнопки сейчас</button><button data-act="reveal">Показать ответ</button></div>';
        } else {
          const w = c.lastWrongId && player(c.lastWrongId);
          h += '<div class="state">' + (w ? esc(w.name) + ' — неверно. ' : '') + 'Ждём нажатия… <span id="tmr"></span></div>' +
            '<button class="big" data-act="reveal">Никто не знает → показать ответ</button>';
        }
        return h;
      }
      case 'answer': {
        let res = c.result === 'correct' ? '✓ ' + esc((player(c.winnerId) || {}).name) + ' +' + c.value : c.result === 'timeout' ? 'Время вышло' : 'Никто не ответил';
        return '<div class="qcat">' + esc(c.category) + ' · ' + c.value + '</div><div class="qtext">' + esc(c.text) + '</div>' +
          '<div class="qans">Ответ: <b>' + esc(c.answer) + '</b></div><div class="state">' + res + '</div>' +
          '<button class="primary big" data-act="board">К табло →</button>';
      }
      case 'results':
        return '<div class="state">Игра окончена — итоги на телевизоре</div>' +
          '<div class="row2"><button data-act="board">Вернуться к табло</button><button class="danger" data-act="reset">Новая игра</button></div>';
    }
    return '';
  }

  function renderPlayers() {
    $('pcount').textContent = '(' + S.players.length + ')';
    const step = S.current ? S.current.value : 100;
    $('players').innerHTML = S.players.slice().sort((a, b) => b.score - a.score).map((p) =>
      '<div class="pr' + (p.online ? '' : ' off') + '" style="border-left-color:' + p.color + '">' +
      '<div class="nm" data-chooser="' + p.id + '">' + (S.chooserId === p.id ? '★ ' : '') + esc(p.name) + (p.online ? '' : ' <small>офлайн</small>') + '</div>' +
      '<div class="sc">' + p.score + '</div>' +
      '<button data-score="' + p.id + '" data-d="-' + step + '">−' + step + '</button>' +
      '<button data-score="' + p.id + '" data-d="' + step + '">+' + step + '</button>' +
      '<button class="x" data-kick="' + p.id + '">✕</button></div>'
    ).join('') || '<div class="note">Пока никого</div>';
  }

  // ------------------------------------------------------------ клики
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button,[data-chooser]');
    if (!t || t.disabled) return;
    if (t.blur) t.blur(); // чтобы пробел/Enter не «нажимали» эту кнопку повторно
    const d = t.dataset;
    if (d.act) {
      if (d.act === 'reset') { if (confirm('Обнулить счёт и начать заново?')) await act('reset'); }
      else if (d.act === 'resetAll') { if (confirm('Удалить всех игроков и начать заново?')) await act('reset', { players: true }); }
      else await act(d.act);
      if (t.closest('#settings')) closeSettings();
    } else if (d.open) {
      const [c, q] = d.open.split(',').map(Number);
      await act('open', { c, q });
    } else if (d.judge) {
      if (navigator.vibrate) navigator.vibrate(30);
      await act('judge', { correct: d.judge === '1' });
    } else if (d.score) {
      await act('score', { id: d.score, delta: Number(d.d) });
    } else if (d.kick) {
      const p = player(d.kick);
      if (confirm('Удалить игрока ' + (p ? p.name : '') + '?')) await act('kick', { id: d.kick });
    } else if (d.chooser) {
      await act('chooser', { id: S.chooserId === d.chooser ? null : d.chooser });
    } else if (d.round !== undefined) {
      await act('round', { round: Number(d.round) }); closeSettings();
    }
  });
  $('undoBtn').addEventListener('click', () => act('undo'));

  // ------------------------------------------------------------ настройки
  const fields = ['wifiSsid', 'wifiPass', 'wifiType', 'wifiHidden', 'hostIp', 'armDelay', 'answerWindow', 'rearmWindow', 'wrongPenalty', 'pin'];
  function fillSettings() {
    const s = S.settings;
    $('s_hostIp').innerHTML = '<option value="">Автоматически</option>' +
      S.ips.map((i) => '<option value="' + i.address + '">' + i.address + ' (' + esc(i.name) + ')</option>').join('');
    fields.forEach((k) => {
      const el = $('s_' + k);
      if (el.type === 'checkbox') el.checked = !!s[k]; else el.value = s[k];
    });
    $('packSel').innerHTML = S.packs.map((f) => '<option' + (f === s.packFile ? ' selected' : '') + '>' + esc(f) + '</option>').join('');
    $('roundBtns').innerHTML = S.rounds.map((r, i) => '<button data-round="' + i + '" class="' + (i === S.round ? 'cur' : '') + '">' + esc(r) + '</button>').join('');
    settingsFilled = true;
  }
  function closeSettings() { $('settings').classList.add('hidden'); }
  $('setBtn').addEventListener('click', () => { fillSettings(); $('settings').classList.remove('hidden'); });
  $('closeSet').addEventListener('click', closeSettings);
  $('saveSet').addEventListener('click', async () => {
    const body = {};
    fields.forEach((k) => { const el = $('s_' + k); body[k] = el.type === 'checkbox' ? el.checked : el.value; });
    await act('settings', body);
    if (body.pin !== pin) { pin = body.pin; try { localStorage.setItem('kk_pin', pin); } catch (e) { /* */ } start(); }
    toast('Сохранено'); closeSettings();
  });
  $('loadPack').addEventListener('click', async () => {
    if (!confirm('Загрузить пакет? Табло начнётся заново (счёт сохранится).')) return;
    await act('pack', { file: $('packSel').value }); toast('Пакет загружен'); closeSettings();
  });
  $('packFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const pack = JSON.parse(await f.text());
      await act('pack', { pack, name: f.name });
      toast('Пакет «' + (pack.title || f.name) + '» загружен'); closeSettings();
    } catch (err) { toast('Ошибка в файле: ' + err.message); }
    e.target.value = '';
  });

  // На том же компьютере, где сервер, PIN не спрашиваем
  fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action: 'login' }) })
    .then((r) => (r.ok ? r.json().then((d) => { isLocal = !!d.local; $('keychain').classList.toggle('hidden', !isLocal || !/Mac/.test(navigator.platform)); start(); }) : showLogin()))
    .catch(showLogin);

  // ------------------------------------------------------------ ноутбук: превью табло, окно ТВ, клавиши
  const frame = $('prevFrame');
  function fitPreview() { const w = $('preview').clientWidth; if (w) frame.style.transform = 'scale(' + (w / 1920) + ')'; }
  if (window.ResizeObserver) new ResizeObserver(fitPreview).observe($('preview')); else window.addEventListener('resize', fitPreview);
  fitPreview();
  $('openTv').addEventListener('click', () => window.open('/tv', 'kk_tv', 'popup,width=1280,height=760'));

  $('keychain').addEventListener('click', async () => {
    const ssid = $('s_wifiSsid').value.trim();
    toast('Подтвердите доступ в окне macOS…');
    try { const d = await act('keychain', { ssid }); $('s_wifiPass').value = d.pass; toast('Пароль получен — нажмите «Сохранить»'); } catch (e) { /* toast уже показан */ }
  });

  document.addEventListener('keydown', (e) => {
    if (!S || !$('settings').classList.contains('hidden')) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const c = S.current;
    const k = e.code;
    if ((e.metaKey || e.ctrlKey) && k === 'KeyZ') { e.preventDefault(); act('undo'); return; }
    if (S.phase === 'question' && c && c.state === 'answering') {
      if (k === 'Enter' || k === 'NumpadEnter') { e.preventDefault(); act('judge', { correct: true }); }
      else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); act('judge', { correct: false }); }
    } else if (k === 'Space') {
      e.preventDefault();
      if (S.phase === 'question' && c && c.state === 'reading') act('armNow');
      else if (S.phase === 'question') act('reveal');
      else if (S.phase === 'answer') act('board');
      else if (S.phase === 'lobby' && S.players.length) act('start');
    }
  });
})();
