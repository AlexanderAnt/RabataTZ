/* Экран телевизора. Намеренно ES5 + XHR: работает и на старых LG webOS (Chromium 38+). */
(function () {
  'use strict';
  var S = null;               // последнее состояние
  var deadline = 0, total = 0; // для полоски таймера
  var lastHtml = '', lastScores = '';
  var $screen = document.getElementById('screen');
  var $scores = document.getElementById('scores');
  var $flash = document.getElementById('flash');
  var $conn = document.getElementById('conn');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function qr(text) { return '/qr.svg?d=' + encodeURIComponent(text); }
  function byId(id) {
    if (!S) return null;
    for (var i = 0; i < S.players.length; i++) if (S.players[i].id === id) return S.players[i];
    return null;
  }
  function name(id) { var p = byId(id); return p ? p.name : '—'; }

  // ------------------------------------------------------------ звук
  var PREVIEW = /[?&]preview=1/.test(location.search);   // мини-копия табло на экране ведущего
  var WEBOS = /Web0S|webOS/i.test(navigator.userAgent);
  var AC = window.AudioContext || window.webkitAudioContext;
  var ctx = null;
  function tone(freq, dur, type, when, vol) {
    if (PREVIEW) return;
    try {
      if (!ctx) ctx = new AC();
      var t = ctx.currentTime + (when || 0);
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.3, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.05);
    } catch (e) { /* без звука */ }
  }
  var sounds = {
    buzz: function () { tone(880, 0.12, 'square', 0, 0.25); tone(1320, 0.25, 'square', 0.1, 0.25); },
    correct: function () { tone(523, 0.15, 'triangle'); tone(659, 0.15, 'triangle', 0.12); tone(784, 0.35, 'triangle', 0.24); },
    wrong: function () { tone(180, 0.5, 'sawtooth', 0, 0.25); },
    timeout: function () { tone(440, 0.2, 'sine'); tone(330, 0.4, 'sine', 0.2); },
    ping: function () { tone(1000, 0.08, 'sine', 0, 0.15); },
    open: function () { tone(660, 0.1, 'sine', 0, 0.15); tone(990, 0.15, 'sine', 0.08, 0.15); }
  };
  function flash(color) {
    $flash.style.background = color;
    $flash.className = 'on';
    setTimeout(function () { $flash.className = ''; }, 60);
  }

  // ------------------------------------------------------------ экраны
  function renderLobby() {
    var j = S.join, wifi;
    if (j.wifi) {
      wifi = '<div class="qrcard"><div class="step">1. Wi-Fi</div><img src="' + qr(j.wifi) + '">' +
        '<div class="cap"><b>' + esc(j.ssid) + '</b>' + (j.pass ? '<small>пароль: ' + esc(j.pass) + '</small>' : '') + '</div></div>' +
        '<div class="arrow">&#10140;</div>';
    } else {
      wifi = '<div class="qrcard nowifi"><div class="step">1. Wi-Fi</div><div class="cap">Подключитесь к той же сети Wi-Fi, что и телевизор.<br><br>' +
        'Ведущий может указать сеть в настройках — тогда здесь появится QR-код.</div></div><div class="arrow">&#10140;</div>';
    }
    var n = S.players.length;
    return '<div class="lobby">' +
      '<div class="title">' + esc(S.title) + '</div>' +
      '<div class="subtitle">Сканируйте камерой телефона — кнопка откроется в браузере</div>' +
      '<div class="qrs">' + wifi +
      '<div class="qrcard"><div class="step">2. Игра</div><img src="' + qr(j.url) + '">' +
      '<div class="cap"><b>' + esc(j.url) + '</b><small>Android и iPhone</small></div></div>' +
      '</div>' +
      '<div class="waiting">' + (n ? 'Игроков: <b>' + n + '</b> · нажмите кнопку на телефоне, чтобы проверить' : 'Ждём игроков…') + '</div>' +
      '</div>';
  }

  function renderBoard() {
    // как в «Своей игре»: каждая рубрика — строка, цены идут вправо
    var b = S.board, cols = 0, i, k, h;
    for (i = 0; i < b.length; i++) cols = Math.max(cols, b[i].q.length);
    var rowH = 86 / Math.max(b.length, 1);                       // высота строки в vh
    var valFs = Math.min(5, rowH * 0.55).toFixed(2) + 'vh';
    var catFs = Math.min(2.8, rowH * 0.3).toFixed(2) + 'vh';
    h = '<div class="roundname">' + esc(S.roundName) + (S.roundDone ? ' — завершён' : '') + '</div><table class="board rows">';
    h += '<colgroup><col style="width:28%">';
    for (k = 0; k < cols; k++) h += '<col>';
    h += '</colgroup>';
    for (i = 0; i < b.length; i++) {
      h += '<tr><td class="cat" style="font-size:' + catFs + '">' + esc(b[i].name) + '</td>';
      for (k = 0; k < cols; k++) {
        var q = b[i].q[k];
        h += q ? '<td class="' + (q.used ? 'used' : '') + '" style="font-size:' + valFs + '">' + q.value + '</td>' : '<td class="empty"></td>';
      }
      h += '</tr>';
    }
    h += '</table>';
    if (S.chooserId && !S.roundDone) h += '<div class="chooserline">Выбирает: <b>' + esc(name(S.chooserId)) + '</b></div>';
    return h;
  }

  function renderQuestion() {
    var c = S.current, st = '', h;
    var long = c.text.length > 140 ? ' long' : '';
    if (!c.text && (c.image || c.video)) long = ' none';
    if (c.state === 'reading') {
      st = '<div class="status-text wait">ВНИМАНИЕ…</div><div class="bar wait"><i id="barfill"></i></div>';
    } else if (c.state === 'armed') {
      if (c.paused) st = '<div class="status-text go">ЖМИТЕ КНОПКУ!</div><div class="bar paused"><i style="width:' +
        Math.round(100 * Math.min(1, c.pausedMs / Math.max(1, c.totalMs))) + '%"></i></div><div class="pausedline">⏸ Пауза — время стоит</div>';
      else st = '<div class="status-text go">ЖМИТЕ КНОПКУ!</div><div class="bar"><i id="barfill"></i></div>';
      if (c.lastWrongId) st += '<div class="wrongline">' + esc(name(c.lastWrongId)) + ' — неверно</div>';
    } else if (c.state === 'answering') {
      var p = byId(c.answeringId);
      st = '<div class="answerer" style="background:' + (p ? p.color : '#ffd740') + '">' + esc(p ? p.name : '?') + '</div>';
    }
    h = '<div class="q"><div class="qhead">' + esc(c.category) + '<span>' + c.value + '</span></div>' +
      '<div class="qbody">' + (c.image || c.audio || c.video ? '<div id="qmedia"></div>' : '') +
      '<div class="qtext' + long + '">' + esc(c.text) + '</div></div>' +
      '<div class="qstatus">' + st + '</div></div>';
    return h;
  }

  // Медиа вопроса. Проигрыватели постоянные (по одному на звук и видео): первый клик по табло
  // их «разблокирует», и дальше браузер (в т.ч. Safari) разрешает им играть без новых кликов.
  // Между перерисовками экрана переносим тот же блок, чтобы музыка/видео не начинались заново.
  var SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
  var audioEl = document.createElement('audio');
  var videoEl = document.createElement('video');
  videoEl.className = 'qimg';
  videoEl.setAttribute('playsinline', ''); videoEl.setAttribute('webkit-playsinline', '');
  audioEl.preload = videoEl.preload = 'auto';
  var mediaKey = null, mediaEl = null, blocked = false;
  var $hint = document.createElement('div');
  $hint.id = 'mediahint'; $hint.className = 'hidden';
  $hint.innerHTML = '&#128264; Кликните по табло, чтобы запустить звук и видео';
  document.getElementById('app').appendChild($hint);

  function setBlocked(b) {
    if (!PREVIEW && b !== blocked) {
      try { var x = new XMLHttpRequest(); x.open('POST', '/api/tv-status'); x.setRequestHeader('Content-Type', 'application/json'); x.send(JSON.stringify({ blocked: b })); } catch (e) { /* */ }
    }
    blocked = b; $hint.className = b && !PREVIEW ? '' : 'hidden';
  }
  function tryPlay(el, allowMute) {
    var p;
    try { p = el.play(); } catch (e) { p = null; }
    if (p && p.then) {
      p.then(function () { if (el === audioEl || !el.muted) setBlocked(false); }, function () {
        if (allowMute && !el.muted) { el.muted = true; tryPlay(el, false); setBlocked(true); } // видео покажем хотя бы без звука
        else setBlocked(true);
      });
    }
  }
  function stopMedia() {
    try { audioEl.pause(); } catch (e) { /* */ }
    try { videoEl.pause(); } catch (e) { /* */ }
    setBlocked(false);
  }
  function startMedia(c) {
    if (c.audio) { audioEl.muted = PREVIEW; audioEl.src = c.audio; audioEl.currentTime = 0; tryPlay(audioEl, false); }
    if (c.video) { videoEl.muted = PREVIEW; videoEl.src = c.video; tryPlay(videoEl, true); }
  }
  // вызывается на первом клике/клавише: «разблокировать» проигрыватели и продолжить то, что не запустилось
  function unlockMedia() {
    if (mediaKey && blocked) {
      var c = S && S.current;
      if (c && (c.audio || (S.phase === 'answer' && c.answerAudio))) { audioEl.muted = false; tryPlay(audioEl, false); }
      if (c && c.video) { videoEl.muted = false; tryPlay(videoEl, true); }
      return;
    }
    if (!audioEl.src || audioEl.src === SILENT) {
      audioEl.src = SILENT;
      var p; try { p = audioEl.play(); } catch (e) { /* */ }
      if (p && p.catch) p.catch(function () {});
    }
  }
  // на экране ответа ведущий может показать видео вопроса ещё раз — вместо картинки ответа, пока оно идёт
  var ansVideo = null;
  function qk() { var c = S.current; return c ? S.round + '-' + c.c + '-' + c.q : null; }
  videoEl.addEventListener('ended', function () {
    if (ansVideo && S.phase === 'answer') { ansVideo = null; lastHtml = ''; render(); }
  });
  function replayMedia() {
    var c = S.current;
    if (c && S.phase === 'answer' && c.video) {
      if (ansVideo === qk() && mediaEl) { videoEl.currentTime = 0; tryPlay(videoEl, true); return; }
      ansVideo = qk(); lastHtml = ''; render(); return;
    }
    if (!mediaKey) return;
    if (c.audio || (S.phase === 'answer' && c.answerAudio)) { audioEl.currentTime = 0; tryPlay(audioEl, false); }
    if (c.video && S.phase !== 'answer') { videoEl.currentTime = 0; tryPlay(videoEl, true); }
  }

  function placeMedia() {
    var c = S.current, slot = document.getElementById('qmedia');
    var key = c && S.phase === 'question' ? S.round + '-' + c.c + '-' + c.q : null;
    if (c && S.phase === 'answer' && c.answerAudio) key = 'ans-' + S.round + '-' + c.c + '-' + c.q;
    if (S.phase !== 'answer' || ansVideo !== qk()) ansVideo = null;
    if (c && ansVideo) { key = 'ansvid-' + ansVideo; slot = document.getElementById('ansvid'); }
    if (key !== mediaKey) {
      stopMedia();
      mediaEl = null; mediaKey = key;
      if (ansVideo) {
        mediaEl = document.createElement('div');
        mediaEl.className = 'qmedia';
        mediaEl.appendChild(videoEl);
        videoEl.muted = PREVIEW;
        if (videoEl.getAttribute('src') !== c.video) videoEl.src = c.video;
        try { videoEl.currentTime = 0; } catch (e) { /* */ }
        tryPlay(videoEl, true);
      } else if (key && S.phase === 'answer') {
        audioEl.muted = PREVIEW; audioEl.src = c.answerAudio; audioEl.currentTime = 0; tryPlay(audioEl, false); return;
      } else if (key && (c.image || c.audio || c.video)) {
        mediaEl = document.createElement('div');
        mediaEl.className = 'qmedia';
        if (c.image) { var img = document.createElement('img'); img.className = 'qimg'; img.src = c.image; mediaEl.appendChild(img); }
        if (c.video) mediaEl.appendChild(videoEl);
        if (c.audio) { var note = document.createElement('div'); note.className = 'qaudio'; note.innerHTML = '&#9835;'; mediaEl.appendChild(note); }
        startMedia(c);
      }
    }
    if (slot && mediaEl && mediaEl.parentNode !== slot) slot.appendChild(mediaEl);
    // кнопку нажали — пауза, чтобы было слышно ответ; после неверного ответа — продолжаем
    if (mediaEl && c) {
      // только проигрыватели этого вопроса: в audioEl/videoEl может остаться трек прошлого вопроса
      var own = [];
      if (c.audio) own.push(audioEl);
      if (c.video) own.push(videoEl);
      own.forEach(function (el) {
        if (!el.src || el.src === SILENT) return;
        if (c.state === 'answering') el.pause();
        else if (c.state === 'armed' && el.paused && !el.ended && el.currentTime > 0) tryPlay(el, el === videoEl);
      });
    }
  }

  function renderAnswer() {
    var c = S.current, res = '';
    if (c.result === 'correct') {
      var p = byId(c.winnerId);
      res = '<div class="result" style="color:' + (p ? p.color : '#fff') + '">' + esc(p ? p.name : '') + ' +' + c.value + '</div>';
    } else if (c.result === 'timeout') res = '<div class="result">Время вышло</div>';
    else res = '<div class="result">Никто не ответил</div>';
    return '<div class="q"><div class="qhead">' + esc(c.category) + '<span>' + c.value + '</span></div>' +
      '<div class="qbody"><div class="ans-q">' + esc(c.text) + '</div>' +
      '<div class="ans-label">Ответ</div>' +
      (ansVideo && ansVideo === qk() ? '<div id="ansvid"></div>' : c.answerImage ? '<img class="qimg ansimg" src="' + esc(c.answerImage) + '">' : '') + '<div class="ans">' + esc(c.answer) + '</div>' + res + '</div></div>';
  }

  function sorted() {
    return S.players.slice().sort(function (a, b) { return b.score - a.score; });
  }

  function renderResults() {
    var s = sorted(), h = '<div class="results"><div class="title">Итоги</div><div class="podium">';
    var order = [1, 0, 2], heights = ['34vh', '24vh', '16vh'], medals = ['#ffd740', '#cfd8dc', '#ffab40'];
    for (var i = 0; i < 3; i++) {
      var idx = order[i], p = s[idx];
      if (!p) continue;
      h += '<div class="pod"><div class="nm" style="color:' + p.color + '">' + esc(p.name) + '</div>' +
        '<div class="sc">' + p.score + '</div><div class="blk" style="height:' + heights[idx] + ';background:' + medals[idx] + '">' + (idx + 1) + '</div></div>';
    }
    h += '</div>';
    if (s.length > 3) {
      var rest = [];
      for (var k = 3; k < s.length; k++) rest.push((k + 1) + '. ' + esc(s[k].name) + ' — ' + s[k].score);
      h += '<div class="rest">' + rest.join(' &nbsp;·&nbsp; ') + '</div>';
    }
    return h + '</div>';
  }

  function renderScores() {
    var list = S.phase === 'lobby' ? S.players : S.players, h = '', c = S.current;
    for (var i = 0; i < list.length; i++) {
      var p = list[i], cls = 'pl';
      if (!p.online) cls += ' off';
      if (S.chooserId === p.id && S.phase === 'board') cls += ' chooser';
      if (c && S.phase === 'question') {
        if (c.answeringId === p.id) cls += ' answering';
        else if (c.locked.indexOf(p.id) >= 0) cls += ' locked';
      }
      h += '<div class="' + cls + '" id="pl-' + p.id + '" style="border-left-color:' + p.color + '">' + esc(p.name) +
        (S.phase === 'lobby' ? '' : '<b class="' + (p.score < 0 ? 'neg' : '') + '">' + p.score + '</b>') + '</div>';
    }
    var n = list.length;
    $scores.className = (S.phase === 'results' ? 'hidden' : '') + (n > 24 ? ' tiny' : n > 10 ? ' small' : '');
    if (h !== lastScores) { $scores.innerHTML = h; lastScores = h; }
  }

  function render() {
    var h;
    switch (S.phase) {
      case 'lobby': h = renderLobby(); break;
      case 'board': h = renderBoard(); break;
      case 'question': h = S.current ? renderQuestion() : renderBoard(); break;
      case 'answer': h = S.current ? renderAnswer() : renderBoard(); break;
      case 'results': h = renderResults(); break;
      default: h = '';
    }
    $screen.style.bottom = S.phase === 'results' ? '0' : '';
    if (h !== lastHtml) { $screen.innerHTML = h; lastHtml = h; }
    placeMedia();
    renderScores();
    // таймер
    var c = S.current;
    if (S.phase === 'question' && c && (c.state === 'reading' || c.state === 'armed') && c.leftMs > 0) {
      deadline = Date.now() + c.leftMs;
      total = Math.max(c.totalMs || 0, c.leftMs);
    } else deadline = 0;
  }

  function tick() {
    var el = document.getElementById('barfill');
    if (el && deadline) {
      var left = Math.max(0, deadline - Date.now());
      el.style.width = (total ? (left / total) * 100 : 0) + '%';
    }
    (window.requestAnimationFrame || function (f) { setTimeout(f, 50); })(tick);
  }
  tick();

  // ------------------------------------------------------------ связь
  var prevPhase = null, prevState = null;
  // обновление игры: пока качаем и перезапускаемся — показываем на телевизоре, что происходит
  var $upd = document.createElement('div');
  $upd.id = 'updbox'; $upd.className = 'hidden';
  document.getElementById('app').appendChild($upd);
  function renderUpdate(u) {
    var s = u && u.state, h = '';
    if (s === 'downloading') h = 'Обновляем игру…<small>' + (u.filesTotal ? Math.round(100 * (u.bytesTotal ? u.bytes / u.bytesTotal : u.files / u.filesTotal)) + '%' : '') + '</small>';
    else if (s === 'restarting') h = 'Перезапускаем игру…<small>секунду</small>';
    $upd.className = h ? '' : 'hidden';
    if (h) $upd.innerHTML = '<div>' + h + '</div>';
  }
  function onState(data) {
    var st = data.current ? data.current.state : null;
    if (prevPhase !== 'question' && data.phase === 'question') sounds.open();
    if (prevState !== 'armed' && st === 'armed' && data.phase === 'question') tone(1200, 0.08, 'sine', 0, 0.2);
    prevPhase = data.phase; prevState = st;
    S = data;
    renderUpdate(data.update);
    render();
  }

  var ver = null;
  function connect() {
    var es = new EventSource('/api/events?role=tv');
    es.addEventListener('state', function (e) {
      $conn.className = 'hidden';
      var st = JSON.parse(e.data);
      // сервер перезапустился с новой версией (кнопка «Обновить») — перезагружаемся за новым кодом
      if (ver !== null && st.ver !== ver) {
        try { sessionStorage.setItem('kk_reload_full', isFull() ? '1' : ''); } catch (err) { /* */ }
        location.reload(); return;
      }
      ver = st.ver;
      onState(st);
    });
    es.addEventListener('sound', function (e) {
      var d = JSON.parse(e.data);
      if (sounds[d.type]) sounds[d.type]();
      if (d.type === 'buzz') { var p = byId(d.id); flash(p ? p.color : '#fff'); }
      if (d.type === 'correct') flash('#69f0ae');
      if (d.type === 'wrong') flash('#ff1744');
    });
    es.addEventListener('media', function (e) {
      var d = JSON.parse(e.data);
      if (d.cmd === 'replay') replayMedia();
    });
    es.addEventListener('bye', function () {
      es.close();
      $screen.innerHTML = '<div class="lobby"><div class="title" style="margin-top:30vh">Спасибо за игру!</div></div>';
      lastHtml = ''; $scores.className = 'hidden';
    });
    es.addEventListener('ping', function (e) {
      var d = JSON.parse(e.data), el = document.getElementById('pl-' + d.id);
      sounds.ping();
      if (el) {
        el.className += ' ping';
        setTimeout(function () { el.className = el.className.replace(/\s*ping/g, ''); }, 400);
      }
    });
    es.onerror = function () { $conn.className = ''; };
  }
  connect();

  // ------------------------------------------------------------ звук и полный экран
  // Браузер на компьютере не даёт играть звук без клика по странице — просим кликнуть один раз.
  function unlockAudio() {
    try { if (!ctx) ctx = new AC(); if (ctx.state === 'suspended') ctx.resume(); } catch (e) { /* */ }
    if (!PREVIEW) unlockMedia();
  }
  function isFull() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function toggleFull() {
    var d = document.documentElement;
    try {
      if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
    } catch (e) { /* */ }
  }
  var $start = document.getElementById('start');
  function reloadedWindowed() {
    var v = null;
    try { v = sessionStorage.getItem('kk_reload_full'); sessionStorage.removeItem('kk_reload_full'); } catch (e) { /* */ }
    return v === '';
  }
  if (PREVIEW) {
    document.body.className += ' preview';
  } else if (!WEBOS && $start && reloadedWindowed()) {
    // перезагрузились после обновления и окно не было на весь экран — звук уже разрешён, кликать не нужно
  } else if (!WEBOS && $start) {
    $start.className = '';
    $start.onclick = function () { unlockAudio(); toggleFull(); sounds.open(); $start.className = 'hidden'; };
  }

  document.addEventListener('keydown', function (e) {
    // На webOS «Назад» не должен закрывать приложение случайно
    if (e.keyCode === 461 || e.keyCode === 8) { e.preventDefault(); }
    if (e.keyCode === 70) toggleFull(); // F
    unlockAudio();
    if ($start && !PREVIEW) $start.className = 'hidden';
  });
  document.addEventListener('click', unlockAudio);
  // Курсор прячем, если мышь не двигается
  var curT = null;
  document.addEventListener('mousemove', function () {
    document.body.style.cursor = 'default';
    clearTimeout(curT); curT = setTimeout(function () { document.body.style.cursor = 'none'; }, 1500);
  });
})();
