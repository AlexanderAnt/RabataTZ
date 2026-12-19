/*
 * Обновление игры с GitHub без скачивания всего репозитория.
 * Берём список файлов папки party-quiz нужного коммита (git tree), сравниваем с файлами текущей игры
 * по git-хешу и скачиваем только изменившиеся. Обычно это несколько файлов, а не сотня мегабайт.
 */
'use strict';
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SUBDIR = 'party-quiz';
// что нужно игре для работы (исходники картинок/видео в tools и копия .app — не нужны)
function wanted(p) {
  return p === 'server.js' || p === 'package.json' || p === 'tools/mac/launcher.sh' || /^(lib|public|packs)\//.test(p);
}

function get(url, accept) {
  return new Promise((resolve, reject) => {
    const r = https.get(url, { headers: { 'User-Agent': 'kviz-knopka', Accept: accept || '*/*' }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve(get(res.headers.location, accept)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks)) : reject(new Error('GitHub ответил ' + res.statusCode))));
      res.on('error', reject);
    });
    r.on('timeout', () => r.destroy(new Error('GitHub не отвечает')));
    r.on('error', reject);
  });
}
async function retry(fn, n) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= n) throw e; await new Promise((r) => setTimeout(r, 700 * i)); }
  }
}

// последний коммит: первая ветка из списка, где он есть
async function latest(repo, branches) {
  let err;
  for (const br of branches) {
    try {
      const sha = String(await get('https://api.github.com/repos/' + repo + '/commits/' + encodeURIComponent(br), 'application/vnd.github.sha')).trim();
      if (/^[0-9a-f]{40}$/.test(sha)) return sha;
    } catch (e) { err = e; }
  }
  throw err || new Error('Нет коммитов');
}

async function listFiles(repo, sha) {
  const root = JSON.parse(await get('https://api.github.com/repos/' + repo + '/git/trees/' + sha, 'application/vnd.github+json'));
  const sub = (root.tree || []).find((e) => e.path === SUBDIR && e.type === 'tree');
  if (!sub) throw new Error('В репозитории нет папки ' + SUBDIR);
  const t = JSON.parse(await get('https://api.github.com/repos/' + repo + '/git/trees/' + sub.sha + '?recursive=1', 'application/vnd.github+json'));
  if (t.truncated) throw new Error('Слишком много файлов');
  return t.tree.filter((e) => e.type === 'blob' && wanted(e.path)).map((e) => ({ path: e.path, sha: e.sha, size: e.size || 0, mode: e.mode }));
}

function blobSha(buf) {
  return crypto.createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');
}

/*
 * Собирает новую версию игры в папке `to`: совпадающие файлы копирует из `from` (текущая игра),
 * остальные скачивает. onProgress({ files, filesTotal, bytes, bytesTotal }).
 */
async function build({ repo, sha, from, to, onProgress }) {
  const list = await retry(() => listFiles(repo, sha), 3);
  fs.rmSync(to, { recursive: true, force: true });
  const need = [];
  for (const f of list) {
    const dst = path.join(to, f.path);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const src = path.join(from, f.path);
    let same = false;
    try { const st = fs.statSync(src); same = st.size === f.size && blobSha(fs.readFileSync(src)) === f.sha; } catch (e) { /* нет такого файла */ }
    if (same) fs.copyFileSync(src, dst); else need.push(f);
  }
  const prog = { files: 0, filesTotal: need.length, bytes: 0, bytesTotal: need.reduce((s, f) => s + f.size, 0) };
  if (onProgress) onProgress(prog);
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  let i = 0;
  async function worker() {
    while (i < need.length) {
      const f = need[i++];
      const buf = await retry(() => get('https://raw.githubusercontent.com/' + repo + '/' + sha + '/' + SUBDIR + '/' + enc(f.path)), 4);
      if (blobSha(buf) !== f.sha) throw new Error('Файл скачался с ошибкой: ' + f.path);
      const dst = path.join(to, f.path);
      fs.writeFileSync(dst, buf);
      if (f.mode === '100755') fs.chmodSync(dst, 0o755);
      prog.files++; prog.bytes += buf.length;
      if (onProgress) onProgress(prog);
    }
  }
  await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
  const chk = spawnSync(process.execPath, ['--check', path.join(to, 'server.js')]);
  if (chk.status !== 0) throw new Error('Новая версия повреждена');
  fs.writeFileSync(path.join(to, '.version'), sha + '\n');
  return prog;
}

// Ставит собранную версию на место: sup/game (старая уезжает в game.old и удаляется при следующем обновлении)
function install(sup, dir, sha) {
  const game = path.join(sup, 'game'), old = path.join(sup, 'game.old');
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(game)) fs.renameSync(game, old);
  fs.renameSync(dir, game);
  fs.writeFileSync(path.join(sup, 'game.sha'), sha + '\n');
}

module.exports = { latest, build, install, blobSha };
