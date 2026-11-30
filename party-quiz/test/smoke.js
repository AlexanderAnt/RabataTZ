// Быстрый автотест: поднимает сервер на свободном порту и проигрывает один вопрос.
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const PORT = 18000 + Math.floor(Math.random() * 1000);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-'));
// копия проекта, чтобы не трогать data/ рядом с сервером
for (const d of ['lib', 'public', 'packs']) fs.cpSync(path.join(__dirname, '..', d), path.join(tmp, d), { recursive: true });
fs.copyFileSync(path.join(__dirname, '..', 'server.js'), path.join(tmp, 'server.js'));

const srv = spawn(process.execPath, ['server.js', '--no-open'], { cwd: tmp, env: Object.assign({}, process.env, { PORT, HOST_PIN: '1234' }) });
let out = ''; srv.stdout.on('data', d => out += d); srv.stderr.on('data', d => out += d);

function req(method, p, body) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { 'Content-Type': 'application/json' } }, (resp) => {
      let s = ''; resp.on('data', d => s += d); resp.on('end', () => { try { res({ code: resp.statusCode, body: JSON.parse(s) }); } catch (e) { res({ code: resp.statusCode, body: s }); } });
    });
    r.on('error', rej); if (body) r.write(JSON.stringify(body)); r.end();
  });
}
function sse(p) {
  const st = { last: null };
  st.req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (resp) => {
    let buf = '';
    resp.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (chunk.match(/^event: (.*)$/m) || [])[1], data = (chunk.match(/^data: (.*)$/m) || [])[1];
        if (ev === 'state') st.last = JSON.parse(data);
      }
    });
  });
  st.req.on('error', () => {});
  return st;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const host = (action, extra) => req('POST', '/api/host', Object.assign({ pin: '1234', action }, extra));

(async () => {
  try {
    await wait(600);
    assert.equal((await req('GET', '/api/ping')).body.app, 'kviz-knopka');
    assert.equal((await host('login')).code, 200);
    await host('pack', { file: 'sample.json' });
    // с того же компьютера ведущему PIN не нужен
    assert.equal((await req('POST', '/api/host', { pin: '', action: 'login' })).body.local, true);

    const a = (await req('POST', '/api/join', { name: 'Аня' })).body;
    const b = (await req('POST', '/api/join', { name: 'Боря' })).body;
    const sa = sse('/api/events?role=player&token=' + a.token);
    const sb = sse('/api/events?role=player&token=' + b.token);
    const tv = sse('/api/events?role=tv');
    await wait(200);
    assert.equal(tv.last.players.length, 2);
    assert.ok(tv.last.players.every(p => p.online));
    assert.equal(tv.last.current, null);

    await host('settings', { armDelay: 0.3, answerWindow: 2, rearmWindow: 2, wifiSsid: 'Дача', wifiPass: 'p;ss' });
    await wait(100);
    assert.equal(tv.last.join.wifi, 'WIFI:T:WPA;S:Дача;P:p\\;ss;;');

    await host('start');
    await host('open', { c: 0, q: 0 });
    await wait(50);
    assert.equal(tv.last.phase, 'question');
    assert.equal(tv.last.current.answer, null, 'ТВ не должен видеть ответ заранее');
    assert.equal((await req('POST', '/api/buzz', { token: a.token })).body.status, 'early');
    await wait(400);
    assert.equal(tv.last.current.state, 'armed');
    assert.equal((await req('POST', '/api/buzz', { token: a.token })).body.status, 'first');
    assert.equal((await req('POST', '/api/buzz', { token: b.token })).body.status, 'late');
    sb.req.destroy(); // у Бори погас экран — он «офлайн», но всё равно может отвечать
    await wait(100);
    await host('judge', { correct: false });
    await wait(50);
    assert.equal(tv.last.players.find(p => p.id === a.id).score, -100);
    assert.ok(tv.last.current.leftMs <= 2000, 'время продолжает идти, а не начинается заново');
    assert.equal(tv.last.current.state, 'armed');
    assert.equal((await req('POST', '/api/buzz', { token: a.token })).body.status, 'locked');
    assert.equal((await req('POST', '/api/buzz', { token: b.token })).body.status, 'first');
    await host('judge', { correct: true });
    await wait(50);
    assert.equal(tv.last.phase, 'answer');
    assert.equal(tv.last.current.answer, 'Канберра');
    assert.equal(tv.last.players.find(p => p.id === b.id).score, 100);
    assert.equal(tv.last.chooserId, b.id);

    await host('undo');
    await wait(50);
    assert.equal(tv.last.players.find(p => p.id === b.id).score, 0);
    assert.equal(tv.last.current.state, 'answering');
    await host('reveal');
    await host('board');

    // таймаут без нажатий
    await host('open', { c: 1, q: 0 });
    await wait(2600);
    assert.equal(tv.last.phase, 'answer');
    assert.equal(tv.last.current.result, 'timeout');
    await host('board');
    await wait(50);
    assert.equal(tv.last.board[0].q[0].used, true);

    await host('kick', { id: a.id });
    assert.equal((await req('GET', '/api/me?token=' + a.token)).code, 401);
    [sa, sb, tv].forEach(s => s.req.destroy());
    console.log('OK: все проверки прошли');
    srv.kill(); process.exit(0);
  } catch (e) {
    console.error('FAIL', e); console.error(out); srv.kill(); process.exit(1);
  }
})();
