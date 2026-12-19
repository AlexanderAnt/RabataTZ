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
    es.addEventListener('state', (e) => {
      S = JSON.parse(e.data);
      // сервер перезапустился с новой версией — перезагружаем страницу, чтобы взять новый код
      if (ver !== null && S.ver !== ver) { location.reload(); return; }
      ver = S.ver;
      render();
    });
    es.addEventListener('restart', () => showUpdating('Перезапускаю игру с новой версией…'));
    es.addEventListener('bye', () => { es.close(); document.body.innerHTML = '<div style="text-align:center;margin-top:30vh;font-size:22px">Игра выключена.<br><br>Чтобы начать снова — откройте приложение «Квиз-Кнопка».<br>Это окно можно закрыть.</div>'; });
    es.onerror = () => {
      fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action: 'login' }) })
        .then((r) => { if (r.status === 403) { es.close(); showLogin(); } }).catch(() => {});
    };
  }
  let ver = null, updWait = null;
  function showUpdating(msg) {
    let o = $('updating');
    if (!o) { o = document.createElement('div'); o.id = 'updating'; document.body.appendChild(o); }
    o.innerHTML = '<div>' + msg + '</div>';
    clearTimeout(updWait);
    updWait = setTimeout(() => {
      o.innerHTML = '<div>Не получилось обновиться.<br><small>Закройте приложение и откройте «Квиз-Кнопку» снова.</small><br><br><button>Закрыть</button></div>';
      o.querySelector('button').onclick = () => o.remove();
    }, 180000);
  }
  function hideUpdating() { clearTimeout(updWait); const o = $('updating'); if (o) o.remove(); }
  function banner(msg, ms) {
    let b = $('updbanner');
    if (!b) { b = document.createElement('div'); b.id = 'updbanner'; document.body.appendChild(b); b.onclick = () => b.remove(); }
    b.innerHTML = msg;
    clearTimeout(banner.t);
    if (ms) banner.t = setTimeout(() => b.remove(), ms);
  }
  const mb = (n) => (n / 1048576).toFixed(1).replace('.', ',');
  // ход обновления: игра сама проверяет его при запуске и по кнопке «Обновить игру»
  let lastUpd = 'idle';
  function renderUpdate() {
    const u = S.update || { state: 'idle' };
    if (u.state === 'checking') {
      if (u.auto) banner('⟳ Проверяю обновления…'); else showUpdating('Проверяю обновления…');
    } else if (u.state === 'downloading') {
      const b = $('updbanner'); if (b) b.remove();
      showUpdating('Скачиваю обновление игры…<br><small>' + (u.filesTotal ? u.files + ' из ' + u.filesTotal + ' файлов · ' + mb(u.bytes) + ' из ' + mb(u.bytesTotal) + ' МБ' : 'смотрю, что изменилось') +
        '</small><br><small>Потом игра перезапустится сама. Счёт и игроки сохранятся.</small>');
    } else if (u.state === 'restarting') {
      showUpdating('Перезапускаю игру с новой версией…');
    } else if (u.state !== lastUpd) {
      hideUpdating();
      if (u.state === 'latest') banner('✓ У вас последняя версия игры', u.auto ? 3000 : 4000);
      else if (u.state === 'error') banner('⚠ ' + esc(u.msg || 'Не удалось обновиться') + ' <small>(нажмите, чтобы скрыть)</small>', u.auto ? 8000 : 0);
    }
    lastUpd = u.state;
  }
  function showLogin() { $('main').classList.add('hidden'); $('login').classList.remove('hidden'); }

  // ------------------------------------------------------------ отрисовка
  const player = (id) => S.players.find((p) => p.id === id);
  let tickTimer = null, deadline = 0;

  function render() {
    const phaseName = { lobby: 'Подключение игроков', board: 'Табло', question: 'Вопрос', answer: 'Ответ', results: 'Итоги' }[S.phase];
    $('hdr').innerHTML = esc(S.title) + '<small>' + esc(S.roundName) + ' · ' + phaseName + '</small>';
    $('undoBtn').disabled = !S.canUndo;
    $('update').classList.toggle('hidden', !(isLocal && S.canUpdate));
    renderUpdate();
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
          (c.image ? '<img class="qthumb" src="' + esc(c.image) + '">' : '') +
          (c.audio || c.video ? '<button class="replay" data-act="replay">↻ Повторить ' + (c.video ? 'видео' : 'музыку') + ' с начала <kbd class="desk">R</kbd></button>' : '') +
          '<div class="qans">Ответ: <b>' + esc(c.answer) + '</b></div>' +
          (S.tvBlocked ? '<div class="tvblocked">🔇 Браузер не даёт табло играть звук. Кликните один раз по окну табло — и нажмите «Повторить».</div>' : '');
        const pauseBtn = '<button data-act="pause" style="width:100%;margin:8px 0" class="' + (c.paused ? 'primary' : '') + '">' +
          (c.paused ? '▶ Продолжить время' : '⏸ Пауза (кнопки открыты, время стоит)') + ' <kbd class="desk">P</kbd></button>';
        if (c.state === 'answering') {
          const p = player(c.answeringId);
          h += '<div class="ansname" style="background:' + (p ? p.color : '#ffd740') + '">' + esc(p ? p.name : '?') + '</div>' +
            '<div class="judge"><button class="ok" data-judge="1">✓ Верно</button><button class="no" data-judge="0">✗ Неверно</button></div>' +
            '<div class="row2"><button data-act="armNow">Сброс нажатия (без штрафа)</button><button data-act="reveal">Показать ответ</button></div>' +
            (c.paused ? '<div class="note">⏸ Пауза: после неверного ответа время так и будет стоять</div>' : '');
        } else if (c.state === 'reading') {
          h += '<div class="state">Читайте вопрос… кнопки откроются через <span id="tmr"></span></div>' +
            '<div class="row2"><button class="primary" data-act="armNow">Открыть кнопки сейчас</button><button data-act="reveal">Показать ответ</button></div>' + pauseBtn;
        } else {
          const w = c.lastWrongId && player(c.lastWrongId);
          h += '<div class="state">' + (w ? esc(w.name) + ' — неверно. ' : '') +
            (c.paused ? '⏸ Пауза: жать можно, время стоит (осталось ' + Math.ceil(c.pausedMs / 1000) + ' с)' : 'Ждём нажатия… <span id="tmr"></span>') + '</div>' +
            pauseBtn + '<button class="big" data-act="reveal">Никто не знает → показать ответ</button>';
        }
        return h;
      }
      case 'answer': {
        let res = c.result === 'correct' ? '✓ ' + esc((player(c.winnerId) || {}).name) + ' +' + c.value : c.result === 'timeout' ? 'Время вышло' : 'Никто не ответил';
        return '<div class="qcat">' + esc(c.category) + ' · ' + c.value + '</div><div class="qtext">' + esc(c.text) + '</div>' +
          '<div class="qans">Ответ: <b>' + esc(c.answer) + '</b></div><div class="state">' + res + '</div>' +
          (c.answerAudio ? '<button class="replay" data-act="replay">↻ Повторить песню <kbd class="desk">R</kbd></button>' : '') +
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
    // ведущему видно, кто кого заморозил (игрокам и на ТВ — нет)
    const fz = S.freezes || [];
    $('freezeLog').innerHTML = !S.settings.freezeOn ? '' :
      '❄ Заморозка стоит ' + S.freezeCost + ' (списывается в конце раунда)' +
      fz.map((f) => '<br>' + esc(f.by) + ' → ' + esc(f.target) + ' · ' + f.when + ' · −' + f.cost).join('');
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
  const fields = ['wifiSsid', 'wifiPass', 'wifiType', 'wifiHidden', 'hostIp', 'armDelay', 'answerWindow', 'rearmWindow', 'wrongPenalty', 'pin', 'freezeOn', 'freezeSec', 'freezeLimit'];
  function fillSettings() {
    const s = S.settings;
    $('s_hostIp').innerHTML = '<option value="">Автоматически</option>' +
      S.ips.map((i) => '<option value="' + i.address + '">' + i.address + ' (' + esc(i.name) + ')</option>').join('');
    fields.forEach((k) => {
      const el = $('s_' + k);
      if (el.type === 'checkbox') el.checked = !!s[k]; else el.value = s[k];
    });
    $('packSel').innerHTML = S.packs.map((p) => '<option value="' + esc(p.file) + '"' + (p.file === s.packFile ? ' selected' : '') + '>' + esc(p.title) + ' (' + esc(p.file) + ')</option>').join('');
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
  async function loadPackFile(f) {
    if (S && S.phase !== 'lobby' && !confirm('Загрузить пак «' + f.name + '»? Табло начнётся заново (счёт сохранится).')) return;
    try {
      if (/\.siq$/i.test(f.name)) {
        toast('Импорт «' + f.name + '»… (' + Math.round(f.size / 1048576) + ' МБ)');
        const r = await fetch('/api/host/import?pin=' + encodeURIComponent(pin) + '&name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Ошибка импорта');
        toast('«' + d.title + '»: ' + d.rounds + ' раунд(ов), ' + d.questions + ' вопросов' + (d.skippedFinals ? ' (финал пропущен)' : ''));
      } else {
        const pack = JSON.parse(await f.text());
        await act('pack', { pack, name: f.name });
        toast('Пакет «' + (pack.title || f.name) + '» загружен');
      }
      settingsFilled = false; closeSettings();
    } catch (err) { toast('Ошибка: ' + err.message); }
  }
  $('packFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) loadPackFile(f); e.target.value = ''; });
  // перетаскивание файла пака прямо в окно
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (!f) return;
    if (/\.(siq|json)$/i.test(f.name)) loadPackFile(f);
    else if (f.type.startsWith('image/')) useWifiImage(f);
    else toast('Перетащите файл .siq, .json или картинку с QR Wi-Fi');
  });

  // На том же компьютере, где сервер, PIN не спрашиваем
  fetch('/api/host', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action: 'login' }) })
    .then((r) => (r.ok ? r.json().then((d) => { isLocal = !!d.local; $('keychain').classList.toggle('hidden', !isLocal || !/Mac/.test(navigator.platform)); $('shutdown').classList.toggle('hidden', !isLocal); start(); }) : showLogin()))
    .catch(showLogin);

  // ------------------------------------------------------------ ноутбук: превью табло, окно ТВ, клавиши
  const frame = $('prevFrame');
  function fitPreview() { const w = $('preview').clientWidth; if (w) frame.style.transform = 'scale(' + (w / 1920) + ')'; }
  if (window.ResizeObserver) new ResizeObserver(fitPreview).observe($('preview')); else window.addEventListener('resize', fitPreview);
  fitPreview();
  $('openTv').addEventListener('click', () => window.open('/tv', 'kk_tv', 'popup,width=1280,height=760'));

  $('shutdown').addEventListener('click', async () => {
    if (!confirm('Выключить игру? Телефоны гостей отключатся. Счёт сохранится до следующего запуска.')) return;
    await act('shutdown');
  });
  $('update').addEventListener('click', async () => {
    if (!confirm('Скачать новую версию и перезапустить игру? Счёт и игроки сохранятся, телефоны переподключатся сами.')) return;
    closeSettings();
    await act('update');
  });
  $('keychain').addEventListener('click', async () => {
    const ssid = $('s_wifiSsid').value.trim();
    toast('Подтвердите доступ в окне macOS…');
    try { const d = await act('keychain', { ssid }); $('s_wifiPass').value = d.pass; toast('Пароль получен — нажмите «Сохранить»'); } catch (e) { /* toast уже показан */ }
  });

  // ------------------------------------------------------------ QR-код Wi-Fi с картинки
  // Формат: WIFI:T:WPA;S:имя;P:пароль;H:true;;  (\ экранирует ; , : " \)
  function parseWifi(text) {
    if (!/^WIFI:/i.test(text)) return null;
    const out = {}; let key = '', val = '', inKey = true, escp = false;
    for (const ch of text.slice(5)) {
      if (escp) { val += ch; escp = false; continue; }
      if (inKey) { if (ch === ':') inKey = false; else if (ch !== ';') key += ch; continue; }
      if (ch === '\\') escp = true;
      else if (ch === ';') { out[key.trim().toUpperCase()] = val; key = ''; val = ''; inKey = true; }
      else val += ch;
    }
    if (!inKey && key) out[key.trim().toUpperCase()] = val;
    const unq = (v) => (v && v.length > 1 && v[0] === '"' && v[v.length - 1] === '"' ? v.slice(1, -1) : v || '');
    const t = (out.T || '').toUpperCase();
    return { ssid: unq(out.S), pass: unq(out.P), type: !t || t === 'NOPASS' ? 'nopass' : t === 'WEP' ? 'WEP' : 'WPA', hidden: /^true$/i.test(out.H || '') };
  }
  function decodeImage(blob) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        // пробуем несколько масштабов: большие фото сжимаем, маленькие скриншоты увеличиваем
        for (const max of [1200, 800, 2000, 500]) {
          const k = Math.min(max / img.width, max / img.height, img.width < 400 ? 3 : 1);
          const w = Math.round(img.width * k), h = Math.round(img.height * k);
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
          const r = window.jsQR && jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
          if (r && r.data) { URL.revokeObjectURL(img.src); return resolve(r.data); }
        }
        URL.revokeObjectURL(img.src);
        reject(new Error('QR-код на картинке не найден'));
      };
      img.onerror = () => reject(new Error('Не удалось открыть картинку'));
      img.src = URL.createObjectURL(blob);
    });
  }
  async function useWifiImage(blob) {
    try {
      const text = await decodeImage(blob);
      const w = parseWifi(text);
      if (!w || !w.ssid) throw new Error('Это не QR-код Wi-Fi: ' + text.slice(0, 40));
      $('s_wifiSsid').value = w.ssid; $('s_wifiPass').value = w.pass;
      $('s_wifiType').value = w.type; $('s_wifiHidden').checked = w.hidden;
      await act('settings', { wifiSsid: w.ssid, wifiPass: w.pass, wifiType: w.type, wifiHidden: w.hidden });
      toast('Wi-Fi «' + w.ssid + '» сохранён — QR уже на телевизоре');
    } catch (e) { toast(e.message); }
  }
  $('wifiQrFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) useWifiImage(f); e.target.value = ''; });
  document.addEventListener('paste', (e) => {
    if ($('settings').classList.contains('hidden')) return;
    const item = [...(e.clipboardData || {}).items || []].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); useWifiImage(item.getAsFile()); }
  });

  document.addEventListener('keydown', (e) => {
    if (!S || !$('settings').classList.contains('hidden')) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const c = S.current;
    const k = e.code;
    if ((e.metaKey || e.ctrlKey) && k === 'KeyZ') { e.preventDefault(); act('undo'); return; }
    if (k === 'KeyP' && !e.metaKey && !e.ctrlKey && S.phase === 'question') { e.preventDefault(); act('pause'); return; }
    if (k === 'KeyR' && !e.metaKey && !e.ctrlKey && c && (c.audio || c.video || c.answerAudio)) { e.preventDefault(); act('replay'); return; }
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
