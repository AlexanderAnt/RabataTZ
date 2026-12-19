'use strict';
/*
 * Квиз-Кнопка — сервер для вечеринки.
 * Без внешних зависимостей: только Node.js (>= 14).
 *
 *   node server.js            — запуск на порту 8080
 *   PORT=9000 node server.js  — другой порт
 *
 * Экраны:
 *   http://<ip>:8080/      — игрок (кнопка)
 *   http://<ip>:8080/tv    — телевизор
 *   http://<ip>:8080/host  — ведущий
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execSync, execFile, spawn } = require('child_process');
const qrcode = require('./lib/qrcode.js');
const updater = require('./lib/updater.js');
const siq = require('./lib/siq.js');

qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

let PORT = Number(process.env.PORT) || 8080;
// версия игры (sha коммита) — её пишет Mac-приложение при обновлении; по ней лаунчер понимает, что запущена старая версия
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '.version'), 'utf8').trim(); } catch (e) { return ''; } })();
const ROOT = __dirname;
// Mac-приложение: путь к его лаунчеру — через него кнопка «Обновить» скачивает свежую версию и перезапускает игру.
// Старые лаунчеры путь не передают — тогда находим его по родительскому процессу.
const LAUNCHER = (() => {
  let l = process.env.KK_LAUNCHER || '';
  if (!l && process.platform === 'darwin') { try { l = (execSync('ps -o command= -p ' + process.ppid, { encoding: 'utf8' }).match(/(\/\S.*\.app\/Contents\/MacOS\/[^\n]*)$/) || [])[1] || ''; } catch (e) { /* */ } }
  l = l.trim();
  return l && fs.existsSync(l) ? l : '';
})();
const UPDATE_REPO = process.env.KK_REPO || 'AlexanderAnt/RabataTZ';
const UPDATE_BRANCHES = (process.env.KK_BRANCHES || 'ccr-eb3c432a-afe15u master').split(/\s+/).filter(Boolean);
let restarting = 0; // время нажатия «Обновить»: при выключении шлём клиентам «перезапуск», а не «игра выключена»
// папка приложения в ~/Library/Application Support: data/ (KK_DATA) и game/ (скачанная версия)
const SUP = process.env.KK_DATA ? path.dirname(process.env.KK_DATA) : '';
// обновление: state = idle | checking | latest | downloading | restarting | error
let upd = { state: 'idle' };
const PUB = path.join(ROOT, 'public');
const PACKS = path.join(ROOT, 'packs');                 // встроенные паки
// KK_DATA задаёт приложение для macOS: настройки, счёт и загруженные паки живут в папке пользователя
const DATA = process.env.KK_DATA || path.join(ROOT, 'data');
const USER_PACKS = process.env.KK_DATA ? path.join(DATA, 'packs') : PACKS;
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const STATE_FILE = path.join(DATA, 'state.json');

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(USER_PACKS, { recursive: true });
function packPath(file) {
  const u = path.join(USER_PACKS, file);
  return fs.existsSync(u) ? u : path.join(PACKS, file);
}

// ---------------------------------------------------------------- utils
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJson(file, obj) {
  try { fs.writeFileSync(file, JSON.stringify(obj, null, 2)); } catch (e) { console.error('save failed', file, e.message); }
}
function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function rid(n) { return crypto.randomBytes(n || 8).toString('hex'); }

// ---------------------------------------------------------------- settings
const settings = Object.assign({
  wifiSsid: '',
  wifiPass: '',
  wifiType: 'WPA',       // WPA | WEP | nopass
  wifiHidden: false,
  hostIp: '',            // пусто = определить автоматически
  armDelay: 3,           // сек: чтение вопроса, кнопки ещё закрыты
  answerWindow: 15,      // сек: сколько ждём нажатия
  rearmWindow: 5,        // сек: минимум времени, если после неверного ответа осталось меньше
  wrongPenalty: true,    // минус за неверный ответ
  freezeOn: true,        // игроки могут за очки заморозить кнопку соперника
  freezeSec: 1,          // на сколько секунд позже откроется кнопка у замороженного
  freezeLimit: 0,        // сколько заморозок игрок может купить за раунд (0 — без ограничений, лишь бы хватало очков)
  packFile: 'party-media.json',
  pin: process.env.HOST_PIN || String(1000 + Math.floor(Math.random() * 9000)),
}, readJson(SETTINGS_FILE, {}));
if (process.env.HOST_PIN) settings.pin = process.env.HOST_PIN;
delete settings.freezePerRound; // старая настройка (была 1 за раунд) — теперь freezeLimit

function detectSsid() {
  const tries = {
    darwin: ['ipconfig getsummary en0', 'networksetup -getairportnetwork en0', 'ipconfig getsummary en1', 'networksetup -getairportnetwork en1'],
    linux: ['iwgetid -r', 'nmcli -t -f active,ssid dev wifi'],
    win32: ['netsh wlan show interfaces'],
  }[process.platform] || [];
  for (const cmd of tries) {
    try {
      const out = execSync(cmd, { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
      let m;
      if (/redacted/i.test(out)) continue; // macOS 14+ скрывает SSID без прав «Службы геолокации»
      if ((m = out.match(/Current Wi-Fi Network:\s*(.+)/))) return m[1].trim();
      if ((m = out.match(/^yes:(.+)$/m))) return m[1].trim();
      if ((m = out.match(/^\s*SSID\s*:\s*(.+)$/m))) return m[1].trim();
      if (process.platform === 'linux' && cmd.startsWith('iwgetid') && out.trim()) return out.trim();
    } catch (e) { /* нет утилиты */ }
  }
  return '';
}
if (!settings.wifiSsid) settings.wifiSsid = detectSsid();
writeJson(SETTINGS_FILE, settings);

function lanIps() {
  const res = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const a of ifs[name] || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue;
      let score = 0;
      if (/^192\.168\./.test(a.address)) score = 30;
      else if (/^10\./.test(a.address)) score = 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) score = 10;
      if (/docker|vbox|vmnet|veth|br-|utun|tailscale|zt|virbr|vEthernet|wsl/i.test(name)) score -= 50;
      if (/wi-?fi|wlan|wl|en0|беспровод/i.test(name)) score += 5;
      res.push({ name, address: a.address, score });
    }
  }
  return res.sort((a, b) => b.score - a.score);
}
function ownAddresses() {
  const set = new Set(['127.0.0.1', '::1']);
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(n => (ifs[n] || []).forEach(a => set.add(a.address)));
  return set;
}
// Запрос с этого же компьютера (ведущий на макбуке) — PIN не нужен
function isLocal(req) {
  const a = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return ownAddresses().has(a);
}
function hostIp() { return settings.hostIp || (lanIps()[0] || {}).address || 'localhost'; }
function baseUrl() { return 'http://' + hostIp() + (PORT === 80 ? '' : ':' + PORT); }

function wifiEsc(s) { return String(s).replace(/([\\;,:"])/g, '\\$1'); }
function wifiQrText() {
  if (!settings.wifiSsid) return '';
  const t = settings.wifiType === 'nopass' ? 'nopass' : settings.wifiType;
  let s = 'WIFI:T:' + t + ';S:' + wifiEsc(settings.wifiSsid) + ';';
  if (t !== 'nopass') s += 'P:' + wifiEsc(settings.wifiPass) + ';';
  if (settings.wifiHidden) s += 'H:true;';
  return s + ';';
}

// ---------------------------------------------------------------- pack
let pack = null;
function validatePack(p) {
  if (!p || !Array.isArray(p.rounds) || !p.rounds.length) throw new Error('В пакете нет раундов (rounds)');
  p.title = String(p.title || 'Квиз');
  p.rounds.forEach((r, ri) => {
    r.name = String(r.name || 'Раунд ' + (ri + 1));
    if (!Array.isArray(r.categories) || !r.categories.length) throw new Error('Раунд ' + (ri + 1) + ': нет категорий');
    r.categories.forEach((c, ci) => {
      c.name = String(c.name || 'Тема ' + (ci + 1));
      if (!Array.isArray(c.questions)) throw new Error('Тема "' + c.name + '": нет вопросов');
      c.questions.forEach((q, qi) => {
        q.value = Number(q.value) || (qi + 1) * 100 * (ri + 1);
        q.text = String(q.text || '');
        q.answer = String(q.answer || '');
        ['image', 'audio', 'video', 'answerImage', 'answerAudio'].forEach(k => { if (q[k]) q[k] = String(q[k]); else delete q[k]; });
      });
    });
  });
  return p;
}
function loadPackFile(file) {
  const safe = path.basename(file);
  const p = validatePack(JSON.parse(fs.readFileSync(packPath(safe), 'utf8')));
  pack = p;
  settings.packFile = safe;
  writeJson(SETTINGS_FILE, settings);
}
function listPacks() {
  try {
    const files = new Set();
    [PACKS, USER_PACKS].forEach(d => { try { fs.readdirSync(d).filter(f => f.endsWith('.json')).forEach(f => files.add(f)); } catch (e) { /* */ } });
    return [...files].sort().map(f => {
      let title = f;
      try { title = JSON.parse(fs.readFileSync(packPath(f), 'utf8')).title || f; } catch (e) { /* */ }
      return { file: f, title };
    });
  } catch (e) { return []; }
}
// Однократно: у тех, кто ещё не выбирал пак сам, включаем новый пак с медиа
let packMigrated = false;
if (!settings.packChosen && settings.packFile === 'sample.json' && fs.existsSync(packPath('party-media.json'))) {
  settings.packFile = 'party-media.json';
  packMigrated = true;
}
try { loadPackFile(settings.packFile); } catch (e) {
  console.error('Не удалось загрузить пакет', settings.packFile, '-', e.message);
  loadPackFile('sample.json');
}

// ---------------------------------------------------------------- game state
const COLORS = ['#ff5252', '#40c4ff', '#ffd740', '#69f0ae', '#e040fb', '#ff9100', '#18ffff', '#b2ff59',
  '#ff4081', '#7c4dff', '#eeff41', '#64ffda', '#ffab40', '#536dfe', '#f48fb1', '#a1887f'];

let game = {
  phase: 'lobby',     // lobby | board | question | answer | results
  round: 0,
  used: {},           // "r-c-q": true
  current: null,
  chooserId: null,
  players: [],        // {id, token, name, color, score}
  freezes: [],        // {id, by, target, round, cost, qk, charged}: qk — вопрос, на котором сработает (null — следующий)
};
const saved = readJson(STATE_FILE, null);
if (saved && saved.players) {
  game = Object.assign(game, saved);
  if (!Array.isArray(game.freezes)) game.freezes = [];
  if (packMigrated) { // табло от старого пака не подходит новому
    game.used = {}; game.current = null; game.round = 0;
    if (game.phase !== 'lobby') game.phase = 'board';
  } else if (game.phase === 'question' && game.current) { // таймеры не пережили перезапуск
    delete game.used[qkey(game.current.r, game.current.c, game.current.q)];
    game.current = null;
    game.phase = 'board';
  }
}
let history = [];
let timer = null;
const online = {};    // playerId -> число открытых соединений

function qkey(r, c, q) { return r + '-' + c + '-' + q; }
function getQ(r, c, q) {
  const R = pack.rounds[r]; if (!R) return null;
  const C = R.categories[c]; if (!C) return null;
  return C.questions[q] || null;
}
function player(id) { return game.players.find(p => p.id === id); }
function roundDone() {
  const R = pack.rounds[game.round];
  if (!R) return true;
  return R.categories.every((c, ci) => c.questions.every((q, qi) => game.used[qkey(game.round, ci, qi)]));
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJson(STATE_FILE, game), 300);
}

function snapshot() {
  history.push(clone({
    phase: game.phase, round: game.round, used: game.used, current: game.current, chooserId: game.chooserId,
    freezes: game.freezes,
    scores: game.players.reduce((m, p) => (m[p.id] = p.score, m), {}),
  }));
  if (history.length > 50) history.shift();
}
function undo() {
  const s = history.pop();
  if (!s) return false;
  clearTimer();
  game.phase = s.phase; game.round = s.round; game.used = s.used; game.current = s.current; game.chooserId = s.chooserId;
  game.players.forEach(p => { if (s.scores[p.id] !== undefined) p.score = s.scores[p.id]; });
  if (s.freezes) {
    // заморозки, купленные игроками уже после снимка, отмена ведущего не трогает
    const had = new Set(s.freezes.map(f => f.id));
    const later = game.freezes.filter(f => !had.has(f.id) && !f.charged);
    later.forEach(f => { if (f.qk && !game.used[f.qk]) f.qk = null; });
    game.freezes = s.freezes.concat(later);
  }
  if (game.phase === 'question' && game.current) {
    if (game.current.state === 'reading') startReading();
    else if (game.current.state === 'armed') { if (game.current.paused) armPaused(); else arm(settings.rearmWindow); }
  }
  return true;
}

function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
function startReading() {
  clearTimer();
  game.current.state = 'reading';
  game.current.until = Date.now() + settings.armDelay * 1000;
  timer = setTimeout(() => { arm(settings.answerWindow); broadcast(); }, settings.armDelay * 1000);
}
function arm(sec) {
  clearTimer();
  const cur = game.current;
  cur.state = 'armed';
  if (!cur.armedAt) cur.armedAt = Date.now(); // от этого момента считаем заморозки
  cur.answeringId = null;
  cur.until = Date.now() + sec * 1000;
  timer = setTimeout(() => { reveal('timeout'); broadcast(); emit('sound', { type: 'timeout' }); }, sec * 1000);
}
// Продолжить отсчёт с того места, где его остановило нажатие (но не меньше rearmWindow)
function resume() {
  const cur = game.current;
  if (cur.paused) return armPaused(); // ведущий поставил паузу — после неверного ответа время так и стоит
  const left = (cur.leftMs || 0) / 1000;
  arm(Math.max(left, settings.rearmWindow));
}
// Пауза: кнопки открыты (жать можно), но время вопроса не идёт — пока ведущий дочитывает длинный текст.
// Остаток времени лежит в cur.leftMs.
function armPaused() {
  clearTimer();
  const cur = game.current;
  cur.state = 'armed';
  if (!cur.armedAt) cur.armedAt = Date.now();
  cur.answeringId = null;
  cur.until = 0;
}
function togglePause() {
  const cur = game.current;
  if (!cur || game.phase !== 'question') throw new Error('Пауза — только во время вопроса');
  if (!cur.paused) {
    if (cur.state === 'reading') cur.leftMs = settings.answerWindow * 1000;
    else if (cur.state === 'armed') cur.leftMs = Math.max(0, cur.until - Date.now());
    // во время ответа время и так стоит (cur.leftMs уже сохранён)
    cur.paused = true;
    if (cur.state !== 'answering') armPaused();
  } else {
    cur.paused = false;
    if (cur.state === 'armed') arm(Math.max((cur.leftMs || 0) / 1000, settings.rearmWindow));
  }
}
function reveal(result) {
  clearTimer();
  if (!game.current) return;
  game.current.state = 'done';
  game.current.result = result;
  game.current.until = 0;
  game.phase = 'answer';
}

// ---------------------------------------------------------------- actions
function openQuestion(c, q) {
  const Q = getQ(game.round, c, q);
  if (!Q) throw new Error('Нет такого вопроса');
  snapshot();
  game.used[qkey(game.round, c, q)] = true;
  game.current = {
    r: game.round, c, q, state: 'reading', until: 0, answeringId: null, lastWrongId: null,
    locked: [], result: null, winnerId: null,
  };
  game.phase = 'question';
  // заморозки, купленные между вопросами, срабатывают на этом вопросе
  const k = qkey(game.round, c, q);
  game.freezes.forEach(f => { if (!f.qk && f.round === game.round) f.qk = k; });
  startReading();
}

// ---------------------------------------------------------------- заморозка соперника
// Цена — самый дешёвый вопрос раунда. Очки списываются в конце раунда, чтобы по табло нельзя было понять, кто заморозил.
function freezeCost() {
  const R = pack.rounds[game.round];
  const vals = R ? [].concat(...R.categories.map(c => c.questions.map(q => Number(q.value) || 0))).filter(v => v > 0) : [];
  return vals.length ? Math.min(...vals) : 100;
}
function freezeDebt(pid) { return game.freezes.filter(f => f.by === pid && !f.charged).reduce((s, f) => s + f.cost, 0); }
// null — без ограничений
function freezesLeft(pid) {
  if (!settings.freezeLimit) return null;
  return Math.max(0, settings.freezeLimit - game.freezes.filter(f => f.by === pid && f.round === game.round).length);
}
function curKey() { const c = game.current; return c ? qkey(c.r, c.c, c.q) : null; }
// сколько ещё мс кнопка игрока заморожена (заморозки складываются)
function frozenMs(pid) {
  const cur = game.current;
  if (!cur || !cur.armedAt || cur.state === 'done') return 0;
  const k = curKey(), n = game.freezes.filter(f => f.qk === k && f.target === pid).length;
  return n ? Math.max(0, cur.armedAt + n * settings.freezeSec * 1000 - Date.now()) : 0;
}
// на какой вопрос сработает заморозка, купленная сейчас: текущий (пока его читают) или следующий (null)
function freezeTargetQk() { return game.phase === 'question' ? curKey() : null; }
// на один вопрос игрок покупает не больше одной заморозки
function boughtForThisQ(pid) { const k = freezeTargetQk(); return game.freezes.some(f => f.by === pid && !f.charged && f.qk === k); }
function freezeWindowOpen() {
  return game.phase === 'board' || game.phase === 'answer' || (game.phase === 'question' && game.current && game.current.state === 'reading');
}
function buyFreeze(p, targetId) {
  if (!settings.freezeOn) throw new Error('Ведущий выключил заморозку');
  const t = player(targetId);
  if (!t || t.id === p.id) throw new Error('Выберите соперника');
  if (!freezeWindowOpen()) throw new Error('Заморозку покупают между вопросами — пока кнопки закрыты');
  if (freezesLeft(p.id) === 0) throw new Error('В этом раунде заморозки кончились');
  if (boughtForThisQ(p.id)) throw new Error('На этот вопрос вы уже заморозили соперника');
  const cost = freezeCost();
  if (p.score - freezeDebt(p.id) < cost) throw new Error('Нужно ' + cost + ' очков');
  const now = game.phase === 'question';
  game.freezes.push({ id: rid(4), by: p.id, target: t.id, round: game.round, cost, qk: freezeTargetQk(), charged: false });
  return { ok: true, cost, now, target: t.name };
}
// конец раунда: списываем сработавшие заморозки, несработавшие отменяем бесплатно
function settleFreezes() {
  game.freezes.forEach(f => { const p = player(f.by); if (f.qk && !f.charged && p) { p.score -= f.cost; f.charged = true; } });
  game.freezes = [];
}
function freezeInfo(pid) {
  const p = player(pid);
  const cost = freezeCost(), left = freezesLeft(pid), debt = freezeDebt(pid);
  let why = '';
  if (!settings.freezeOn) why = 'off';
  else if (left === 0) why = 'Заморозки на этот раунд кончились';
  else if (boughtForThisQ(pid)) why = 'На этот вопрос вы уже заморозили соперника';
  else if (p && p.score - debt < cost) why = 'Нужно ' + cost + ' очков';
  else if (game.players.length < 2) why = 'Нет соперников';
  return {
    on: settings.freezeOn, cost, left, debt, why, open: freezeWindowOpen(),
    can: settings.freezeOn && !why && freezeWindowOpen(),
    frozenMs: frozenMs(pid),
    // мои заморозки: next — сработает на следующем вопросе, now — на этом (кнопки ещё закрыты), done — уже сработала
    mine: game.freezes.filter(f => f.by === pid && !f.charged).map(f => ({ target: (player(f.target) || {}).name || '?',
      state: !f.qk ? 'next' : (f.qk === curKey() && game.current && !game.current.armedAt ? 'now' : 'done') })),
  };
}

function buzz(p) {
  const cur = game.current;
  if (game.phase !== 'question' || !cur) {
    emit('ping', { id: p.id });
    return { status: 'ping' };
  }
  if (cur.locked.indexOf(p.id) >= 0) return { status: 'locked' };
  if (cur.state === 'reading') return { status: 'early' };
  const fz = cur.state === 'armed' ? frozenMs(p.id) : 0;
  if (fz > 0) return { status: 'frozen', ms: fz };
  if (cur.state !== 'armed') return { status: cur.answeringId === p.id ? 'you' : 'late' };
  clearTimer();
  cur.state = 'answering';
  cur.answeringId = p.id;
  if (!cur.paused) cur.leftMs = Math.max(0, cur.until - Date.now()); // время на табло «замирает», пока игрок отвечает
  cur.until = 0;
  emit('sound', { type: 'buzz', id: p.id });
  return { status: 'first' };
}

function judge(correct) {
  const cur = game.current;
  if (!cur || cur.state !== 'answering') throw new Error('Сейчас никто не отвечает');
  const p = player(cur.answeringId);
  const Q = getQ(cur.r, cur.c, cur.q);
  snapshot();
  if (correct) {
    if (p) { p.score += Q.value; game.chooserId = p.id; }
    cur.winnerId = cur.answeringId;
    reveal('correct');
    emit('sound', { type: 'correct' });
  } else {
    if (p && settings.wrongPenalty) p.score -= Q.value;
    cur.locked.push(cur.answeringId);
    cur.lastWrongId = cur.answeringId;
    emit('sound', { type: 'wrong' });
    // Остальные могут отвечать, пока не ответили все игроки. Офлайн-статус не учитываем:
    // телефон с погасшим экраном часто выглядит «офлайн», но игрок за столом.
    const left = game.players.filter(x => cur.locked.indexOf(x.id) < 0);
    if (!left.length) reveal('nobody');
    else resume();
  }
}

function hostAction(a, body) {
  switch (a) {
    case 'start': snapshot(); game.phase = 'board'; game.round = 0; break;
    case 'open': openQuestion(Number(body.c), Number(body.q)); break;
    case 'armNow':
      if (game.current && game.current.state === 'reading') arm(settings.answerWindow);
      else if (game.current && game.current.state === 'answering') resume();
      break;
    case 'judge': judge(!!body.correct); break;
    case 'pause': togglePause(); break;
    case 'replay': emit('media', { cmd: 'replay' }); return;
    case 'reveal': if (game.current) { snapshot(); reveal('nobody'); } break;
    case 'board': clearTimer(); snapshot(); game.phase = 'board'; game.current = null; break;
    case 'round':
      snapshot(); clearTimer();
      if (Number(body.round) !== game.round) settleFreezes();
      game.round = Math.max(0, Math.min(pack.rounds.length - 1, Number(body.round)));
      game.phase = 'board'; game.current = null; break;
    case 'nextRound':
      snapshot(); clearTimer(); game.current = null; settleFreezes();
      if (game.round + 1 < pack.rounds.length) { game.round++; game.phase = 'board'; } else game.phase = 'results';
      break;
    case 'results': snapshot(); clearTimer(); game.current = null; settleFreezes(); game.phase = 'results'; break;
    case 'lobby': snapshot(); clearTimer(); game.current = null; game.phase = 'lobby'; break;
    case 'reset':
      clearTimer(); history = [];
      game.phase = 'lobby'; game.round = 0; game.used = {}; game.current = null; game.chooserId = null; game.freezes = [];
      if (body.players) game.players = []; else game.players.forEach(p => { p.score = 0; });
      break;
    case 'undo': if (!undo()) throw new Error('Нечего отменять'); break;
    case 'kick':
      game.players = game.players.filter(p => p.id !== body.id); kickClients(body.id);
      game.freezes = game.freezes.filter(f => f.by !== body.id && f.target !== body.id);
      break;
    case 'score': {
      const p = player(body.id); if (!p) throw new Error('Нет игрока');
      snapshot();
      if (body.set !== undefined) p.score = Number(body.set) || 0; else p.score += Number(body.delta) || 0;
      break;
    }
    case 'chooser': game.chooserId = body.id || null; break;
    case 'settings': {
      const keys = ['wifiSsid', 'wifiPass', 'wifiType', 'wifiHidden', 'hostIp', 'armDelay', 'answerWindow', 'rearmWindow', 'wrongPenalty', 'pin', 'freezeOn', 'freezeSec', 'freezeLimit'];
      keys.forEach(k => { if (body[k] !== undefined) settings[k] = body[k]; });
      ['armDelay', 'answerWindow', 'rearmWindow'].forEach(k => { settings[k] = Math.max(0, Number(settings[k]) || 0); });
      settings.wifiHidden = !!settings.wifiHidden; settings.wrongPenalty = !!settings.wrongPenalty; settings.freezeOn = !!settings.freezeOn;
      settings.freezeSec = Math.min(10, Math.max(0.5, Number(settings.freezeSec) || 1));
      settings.freezeLimit = Math.min(20, Math.max(0, Math.round(Number(settings.freezeLimit) || 0)));
      settings.pin = String(settings.pin || '').trim() || '0000';
      writeJson(SETTINGS_FILE, settings);
      break;
    }
    case 'pack': {
      settings.packChosen = true;
      if (body.pack) {
        const p = validatePack(body.pack);
        const name = (String(body.name || p.title).replace(/[^\wА-Яа-яЁё.-]+/g, '_').replace(/\.json$/i, '') || 'pack') + '.json';
        fs.writeFileSync(path.join(USER_PACKS, name), JSON.stringify(p, null, 2));
        loadPackFile(name);
      } else loadPackFile(body.file);
      clearTimer(); history = [];
      game.round = 0; game.used = {}; game.current = null; game.freezes = [];
      if (game.phase !== 'lobby') game.phase = 'board';
      break;
    }
    default: throw new Error('Неизвестное действие ' + a);
  }
}

// ---------------------------------------------------------------- views
function publicView(role) {
  const R = pack.rounds[game.round] || pack.rounds[0];
  const cur = game.current;
  let current = null;
  if (cur) {
    const Q = getQ(cur.r, cur.c, cur.q) || {};
    current = {
      c: cur.c, q: cur.q, category: R.categories[cur.c] ? R.categories[cur.c].name : '',
      value: Q.value, text: Q.text, image: Q.image || null, audio: Q.audio || null, video: Q.video || null,
      state: cur.state, leftMs: cur.until ? Math.max(0, cur.until - Date.now()) : 0,
      totalMs: (cur.state === 'reading' ? settings.armDelay : Math.max(settings.answerWindow, settings.rearmWindow)) * 1000,
      answeringId: cur.answeringId, lastWrongId: cur.lastWrongId, locked: cur.locked,
      paused: !!cur.paused, pausedMs: cur.paused ? (cur.leftMs || 0) : 0,
      result: cur.result, winnerId: cur.winnerId,
      // кто сейчас заморожен (кто заморозил — не показываем)
      frozen: game.players.map(p => ({ id: p.id, ms: frozenMs(p.id) })).filter(x => x.ms > 0),
      answer: (game.phase === 'answer' || role === 'host') ? Q.answer : null,
      answerImage: (game.phase === 'answer' || role === 'host') ? (Q.answerImage || null) : null,
      answerAudio: (game.phase === 'answer' || role === 'host') ? (Q.answerAudio || null) : null,
    };
  }
  const v = {
    phase: game.phase,
    title: pack.title,
    round: game.round,
    roundName: R.name,
    rounds: pack.rounds.map(r => r.name),
    roundDone: roundDone(),
    board: R.categories.map((c, ci) => ({
      name: c.name,
      q: c.questions.map((q, qi) => ({ value: q.value, used: !!game.used[qkey(game.round, ci, qi)] })),
    })),
    current,
    chooserId: game.chooserId,
    players: game.players.map(p => ({ id: p.id, name: p.name, color: p.color, score: p.score, online: !!online[p.id] })),
    join: {
      url: baseUrl() + '/',
      ssid: settings.wifiSsid,
      pass: settings.wifiType === 'nopass' ? '' : settings.wifiPass,
      wifi: wifiQrText(),
      hostUrl: baseUrl() + '/host',
    },
  };
  v.ver = VERSION;
  if (role !== 'player') v.update = upd;
  if (role === 'host') v.join.pin = settings.pin;
  if (role === 'host') {
    v.settings = Object.assign({}, settings);
    v.ips = lanIps();
    v.packs = listPacks();
    v.canUndo = history.length > 0;
    v.tvBlocked = tvBlocked;
    v.canUpdate = !!(LAUNCHER && SUP);
    const nm = (id) => (player(id) || {}).name || '?';
    v.freezes = game.freezes.map(f => ({ by: nm(f.by), target: nm(f.target), cost: f.cost, when: !f.qk ? 'следующий вопрос' : (f.qk === curKey() && game.current && !game.current.armedAt ? 'этот вопрос' : 'сработала') }));
    v.freezeCost = freezeCost();
  }
  return v;
}

// ---------------------------------------------------------------- SSE
const clients = new Set();
let tvBlocked = false;
function sseSend(c, event, data) {
  if (c.res.writableEnded || c.res.destroyed) return;
  try { c.res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch (e) { /* закрыт */ }
}
function broadcast() {
  const cache = {};
  for (const c of clients) {
    const role = c.role === 'host' ? 'host' : c.role === 'tv' ? 'tv' : 'player';
    if (!cache[role]) cache[role] = publicView(role);
    sseSend(c, 'state', c.playerId ? Object.assign({}, cache[role], { me: freezeInfo(c.playerId) }) : cache[role]);
  }
  save();
}
function emit(event, data) { for (const c of clients) sseSend(c, event, data); }
function kickClients(id) {
  for (const c of clients) if (c.playerId === id) { sseSend(c, 'kicked', {}); dropClient(c); c.res.end(); }
}
function dropClient(c) {
  if (!clients.delete(c)) return false;
  if (c.playerId) online[c.playerId] = Math.max(0, (online[c.playerId] || 1) - 1);
  return !!c.playerId;
}
setInterval(() => { for (const c of clients) { if (!c.res.writableEnded) { try { c.res.write(': ka\n\n'); } catch (e) { /* */ } } } }, 15000);

// ---------------------------------------------------------------- http
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.bmp': 'image/bmp',
  '.webmanifest': 'application/manifest+json',
};
function sendFile(res, file, req) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    // Range нужен Safari для аудио/видео
    const m = req && /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]);
      const end = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}
function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, decodeURIComponent(rel)));
  return p.startsWith(base + path.sep) ? p : null;
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', d => { size += d.length; if (size > limit) { reject(new Error('Файл слишком большой')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', d => { size += d.length; if (size > 5e6) { reject(new Error('too big')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  try {
    if (p === '/' || p === '/join') return sendFile(res, path.join(PUB, 'player.html'));
    if (p === '/tv') return sendFile(res, path.join(PUB, 'tv.html'));
    if (p === '/host') return sendFile(res, path.join(PUB, 'host.html'));
    if (p === '/manifest.webmanifest') return sendFile(res, path.join(PUB, 'manifest.webmanifest'));
    if (p.startsWith('/static/')) { const f = safeJoin(PUB, p.slice(8)); return f ? sendFile(res, f) : json(res, 404, {}); }
    if (p.startsWith('/media/')) {
      const u = safeJoin(path.join(USER_PACKS, 'media'), p.slice(7)), b = safeJoin(path.join(PACKS, 'media'), p.slice(7));
      const f = u && fs.existsSync(u) ? u : b;
      return f ? sendFile(res, f, req) : json(res, 404, {});
    }

    if (p === '/qr.svg') {
      const text = u.searchParams.get('d') || '';
      const qr = qrcode(0, 'M'); qr.addData(text, 'Byte'); qr.make();
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=60' });
      return res.end(qr.createSvgTag({ cellSize: 8, margin: 16, scalable: true }));
    }

    if (p === '/api/ping') return json(res, 200, { ok: true, app: 'kviz-knopka', url: baseUrl(), ver: VERSION });
    if (p === '/api/me') {
      const pl = game.players.find(x => x.token === u.searchParams.get('token'));
      return pl ? json(res, 200, { id: pl.id, name: pl.name }) : json(res, 401, { error: 'unknown player' });
    }

    if (p === '/api/events') {
      const role = u.searchParams.get('role') || 'player';
      const c = { res, role, playerId: null };
      if (role === 'host' && !isLocal(req) && u.searchParams.get('pin') !== settings.pin) return json(res, 403, { error: 'Неверный PIN' });
      if (role === 'player') {
        const pl = game.players.find(x => x.token === u.searchParams.get('token'));
        if (!pl) return json(res, 401, { error: 'unknown player' });
        c.playerId = pl.id;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 1500\n\n');
      clients.add(c);
      if (c.playerId) online[c.playerId] = (online[c.playerId] || 0) + 1;
      sseSend(c, 'state', c.playerId ? Object.assign(publicView('player'), { me: freezeInfo(c.playerId) }) : publicView(role === 'player' ? 'player' : role));
      if (c.playerId) broadcast();
      res.on('error', () => {});
      req.on('close', () => { if (dropClient(c)) broadcast(); });
      return;
    }

    if (req.method !== 'POST') return json(res, 404, { error: 'not found' });

    // Импорт пака .siq: тело запроса — сам файл
    if (p === '/api/host/import') {
      if (!isLocal(req) && u.searchParams.get('pin') !== settings.pin) return json(res, 403, { error: 'Неверный PIN' });
      const buf = await readRaw(req, 500e6);
      const base = String(u.searchParams.get('name') || 'pack').replace(/\.siq$/i, '');
      const slug = base.replace(/[^\wА-Яа-яЁё.-]+/g, '_').slice(0, 60) || 'pack';
      const mediaDir = path.join(USER_PACKS, 'media', slug);
      fs.rmSync(mediaDir, { recursive: true, force: true });
      const r = siq.convert(buf, { mediaDir, mediaUrl: '/media/' + encodeURIComponent(slug) + '/' });
      validatePack(r.pack);
      fs.writeFileSync(path.join(USER_PACKS, slug + '.json'), JSON.stringify(r.pack, null, 2));
      hostAction('pack', { file: slug + '.json' });
      broadcast();
      console.log('  Импортирован пак «' + r.pack.title + '»: ' + r.info.rounds + ' раунд(ов), ' + r.info.questions + ' вопросов');
      return json(res, 200, Object.assign({ ok: true, title: r.pack.title }, r.info));
    }

    const body = await readBody(req);

    // табло сообщает, что браузер не даёт играть звук (нужен клик по окну табло) — показываем ведущему
    if (p === '/api/tv-status') {
      const b = !!body.blocked;
      if (b !== tvBlocked) { tvBlocked = b; broadcast(); }
      return json(res, 200, { ok: true });
    }

    if (p === '/api/join') {
      const name = String(body.name || '').trim().slice(0, 20);
      let pl = body.token && game.players.find(x => x.token === body.token);
      if (!pl) {
        if (!name) return json(res, 400, { error: 'Введите имя' });
        pl = { id: rid(4), token: rid(16), name, color: COLORS[game.players.length % COLORS.length], score: 0 };
        game.players.push(pl);
      } else if (name) pl.name = name;
      broadcast();
      return json(res, 200, { id: pl.id, token: pl.token, name: pl.name, color: pl.color });
    }

    if (p === '/api/freeze') {
      const pl = game.players.find(x => x.token === body.token);
      if (!pl) return json(res, 401, { error: 'unknown player' });
      const r = buyFreeze(pl, body.target);
      broadcast();
      return json(res, 200, r);
    }

    if (p === '/api/buzz') {
      const pl = game.players.find(x => x.token === body.token);
      if (!pl) return json(res, 401, { error: 'unknown player' });
      const r = buzz(pl);
      if (r.status === 'first') broadcast();
      return json(res, 200, r);
    }

    if (p === '/api/host') {
      const local = isLocal(req);
      if (!local && String(body.pin) !== settings.pin) return json(res, 403, { error: 'Неверный PIN' });
      if (body.action === 'login') return json(res, 200, { ok: true, local });
      if (body.action === 'shutdown') {
        if (!local) return json(res, 403, { error: 'Выключить можно только с компьютера, где запущена игра' });
        json(res, 200, { ok: true });
        emit(Date.now() - restarting < 300000 ? 'restart' : 'bye', {});
        writeJson(STATE_FILE, game);
        console.log('  Игра выключена из окна ведущего');
        return setTimeout(() => process.exit(0), 300);
      }
      if (body.action === 'update') {
        if (!local) return json(res, 403, { error: 'Обновить можно только с компьютера, где запущена игра' });
        if (!LAUNCHER || !SUP) return json(res, 400, { error: 'Обновление работает только в приложении «Квиз-Кнопка» для Mac' });
        runUpdate(false);
        return json(res, 200, { ok: true });
      }
      if (body.action === 'keychain') {
        // macOS покажет системное окно с запросом пароля администратора / Touch ID
        if (!local || process.platform !== 'darwin') return json(res, 400, { error: 'Только на Mac, где запущен сервер' });
        const ssid = String(body.ssid || settings.wifiSsid || '');
        if (!ssid) return json(res, 400, { error: 'Сначала укажите имя сети' });
        return execFile('security', ['find-generic-password', '-D', 'AirPort network password', '-a', ssid, '-w'], { timeout: 120000 }, (err, out) => {
          if (err) return json(res, 400, { error: 'Пароль не найден в Связке ключей или доступ отклонён' });
          json(res, 200, { pass: String(out).trim() });
        });
      }
      hostAction(body.action, body);
      broadcast();
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
});

// ---------------------------------------------------------------- обновление игры
// Качаем только изменившиеся файлы (lib/updater.js), ставим в SUP/game и просим лаунчер перезапустить игру.
// Ведущий и ТВ видят ход обновления; после перезапуска все страницы перезагружаются сами.
let updBroadcastAt = 0;
function setUpd(u, force) {
  upd = u;
  const now = Date.now();
  if (force || now - updBroadcastAt > 400) { updBroadcastAt = now; broadcast(); }
}
async function runUpdate(auto) {
  if (['checking', 'downloading', 'restarting'].includes(upd.state)) return;
  setUpd({ state: 'checking', auto }, true);
  let sha;
  try {
    sha = await updater.latest(UPDATE_REPO, UPDATE_BRANCHES);
  } catch (e) {
    console.log('  Обновление: не удалось проверить — ' + e.message);
    return setUpd({ state: 'error', auto, msg: 'Нет связи с GitHub — играем на текущей версии' }, true);
  }
  if (sha === VERSION) return setUpd({ state: 'latest', auto }, true);
  console.log('  Обновление: скачиваю ' + sha.slice(0, 7));
  try {
    const dir = path.join(SUP, 'game.new');
    await updater.build({ repo: UPDATE_REPO, sha, from: ROOT, to: dir,
      onProgress: (p) => setUpd(Object.assign({ state: 'downloading', auto }, p), p.files === p.filesTotal) });
    updater.install(SUP, dir, sha);
  } catch (e) {
    console.log('  Обновление: ошибка — ' + e.message);
    return setUpd({ state: 'error', auto, msg: 'Не удалось скачать обновление: ' + e.message }, true);
  }
  // лаунчер увидит новую версию, выключит эту (счёт сохранится) и запустит новую без новых окон
  restarting = Date.now();
  setUpd({ state: 'restarting', auto }, true);
  const env = Object.assign({}, process.env, { KK_UPDATE: '1', KK_NO_OPEN: '1', KK_LAUNCHER: LAUNCHER });
  const child = spawn('/bin/bash', [LAUNCHER], { env, stdio: 'ignore', detached: true });
  child.on('exit', (code) => { if (code) setUpd({ state: 'error', msg: 'Не удалось перезапустить игру — закройте и откройте приложение' }, true); });
  child.unref();
}
// Старый лаунчер внутри .app при каждом запуске качал весь репозиторий и молчал. Меняем его на новый из скачанной версии.
function refreshLauncher() {
  const fresh = path.join(ROOT, 'tools', 'mac', 'launcher.sh');
  if (!LAUNCHER || !fs.existsSync(fresh)) return;
  try {
    const a = fs.readFileSync(fresh), b = fs.readFileSync(LAUNCHER);
    if (!a.equals(b)) { fs.writeFileSync(LAUNCHER, a); fs.chmodSync(LAUNCHER, 0o755); console.log('  Лаунчер приложения обновлён'); }
  } catch (e) { console.log('  Не удалось обновить лаунчер: ' + e.message); }
}

// Если порт занят другой программой — пробуем следующие
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && !process.env.PORT && PORT < 8090) { PORT++; server.listen(PORT, '0.0.0.0'); }
  else { console.error('Не удалось запустить сервер:', e.message); process.exit(1); }
});
server.listen(PORT, '0.0.0.0');
server.on('listening', () => {
  const b = baseUrl();
  console.log('\n  🎮  Квиз-Кнопка запущена\n');
  console.log('  Ведущий:    http://localhost:' + PORT + '/host   (на этом компьютере без PIN)');
  console.log('  Табло (ТВ): http://localhost:' + PORT + '/tv     — окно перетащите на телевизор');
  console.log('  С телефона: ' + b + '/host   PIN: ' + settings.pin);
  console.log('  Игроки:     ' + b + '/');
  console.log('  Пакет:      ' + settings.packFile + ' — ' + pack.title);
  console.log('  Wi-Fi:      ' + (settings.wifiSsid || '(не задан — укажите в настройках ведущего)'));
  const ips = lanIps();
  if (ips.length > 1) console.log('  Другие IP:  ' + ips.slice(1).map(i => i.address + ' (' + i.name + ')').join(', '));
  console.log('');
  if (process.platform === 'darwin') {
    // не даём макбуку уснуть, пока идёт игра
    try { spawn('caffeinate', ['-dis', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).unref(); } catch (e) { /* */ }
    // после «Обновить» старые окна сами переподключатся и перезагрузятся — новые не открываем
    if (process.argv.indexOf('--no-open') < 0 && !process.env.KK_NO_OPEN) openWindows();
  }
  // Mac-приложение: сразу после запуска проверяем обновление (окна уже открыты — ведущий и ТВ видят, что происходит)
  if (LAUNCHER && SUP) {
    refreshLauncher();
    setTimeout(() => runUpdate(true), process.env.KK_UPDATE ? 0 : 2500);
  }
});

// Открываем два окна: пульт ведущего и отдельное окно табло (его перетаскивают на ТВ)
function openWindows() {
  const local = 'http://localhost:' + PORT;
  const chrome = ['/Applications/Google Chrome.app', path.join(os.homedir(), 'Applications/Google Chrome.app')].find(p => fs.existsSync(p));
  const run = (args) => { try { spawn('open', args, { stdio: 'ignore', detached: true }).unref(); } catch (e) { /* */ } };
  if (chrome) {
    run(['-na', chrome, '--args', '--new-window', local + '/host']);
    // --app: окно без вкладок и адресной строки — идеально для телевизора
    // отдельный профиль: флаги точно применятся, звук играет без клика, а окно запоминает своё место на телевизоре
    const prof = path.join(process.env.KK_DATA || DATA, 'tv-chrome');
    setTimeout(() => run(['-na', chrome, '--args', '--user-data-dir=' + prof, '--autoplay-policy=no-user-gesture-required',
      '--no-first-run', '--no-default-browser-check', '--app=' + local + '/tv']), 700);
  } else {
    run([local + '/host']);
    setTimeout(() => run([local + '/tv']), 700);
  }
}
