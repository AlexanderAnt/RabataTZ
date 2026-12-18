/*
 * Генерирует пак «Смотри и слушай» со своими картинками, музыкой и видео.
 * Нужны: Node, Playwright (Chromium), ffmpeg. Запуск: node tools/build-media-pack.js
 * Музыка — мелодии в общественном достоянии, синтезированные по нотам.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const medieval = require('./medieval-brands.js');

const ROOT = path.join(__dirname, '..');
const SLUG = 'party-media';
const OUT = path.join(ROOT, 'packs', 'media', SLUG);
const URL = '/media/' + SLUG + '/';
// «Назовите блюдо»: tools/dishes/<имя>.jpg (вырезает tools/dishes/crop.py)
function dish(name) {
  fs.copyFileSync(path.join(__dirname, 'dishes', name + '.jpg'), path.join(OUT, 'dish-' + name + '.jpg'));
  return { image: URL + 'dish-' + name + '.jpg' };
}
// «Допреальность»: tools/addreal/<имя>-q.jpg (с закрытым куском) и <имя>-a.jpg (ответ) — делает tools/addreal/crop.py
function addreal(name) {
  const out = {};
  [['q', 'image'], ['a', 'answerImage']].forEach(([suf, key]) => {
    fs.copyFileSync(path.join(__dirname, 'addreal', name + '-' + suf + '.jpg'), path.join(OUT, 'addreal-' + name + '-' + suf + '.jpg'));
    out[key] = URL + 'addreal-' + name + '-' + suf + '.jpg';
  });
  return out;
}
// «Лапы убрал»: tools/paws/<имя>.jpg (делает tools/paws/crop.py)
function paw(name) {
  fs.copyFileSync(path.join(__dirname, 'paws', name + '.jpg'), path.join(OUT, 'paw-' + name + '.jpg'));
  return { image: URL + 'paw-' + name + '.jpg' };
}
// «Музыка из Никелодеон»: tools/nick/<имя>.mp3 (заставки с archive.org, громкость выровнена)
function nick(name) {
  fs.copyFileSync(path.join(__dirname, 'nick', name + '.mp3'), path.join(OUT, 'nick-' + name + '.mp3'));
  return { audio: URL + 'nick-' + name + '.mp3' };
}
// «В молодости»: tools/young/<имя>-q.jpg (только молодое фото) и <имя>-a.jpg (полный кадр) — их делает tools/young/crop.py
function young(name) {
  const out = {};
  [['q', 'image'], ['a', 'answerImage']].forEach(([suf, key]) => {
    fs.copyFileSync(path.join(__dirname, 'young', name + '-' + suf + '.jpg'), path.join(OUT, 'young-' + name + '-' + suf + '.jpg'));
    out[key] = URL + 'young-' + name + '-' + suf + '.jpg';
  });
  return out;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-pack-'));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ================================================================= МУЗЫКА
const SR = 44100;
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(n) {
  const m = /^([A-G])(#|b)?(\d)$/.exec(n);
  if (!m) throw new Error('bad note ' + n);
  const midi = 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}
const TIMBRE = {
  piano: { h: [1, 0.5, 0.28, 0.14, 0.07, 0.04], decay: 0.7, attack: 0.004, legato: 0.92 },
  bells: { h: [1, 0.2, 0.45, 0, 0.15], decay: 0.45, attack: 0.002, legato: 0.95 },
  box: { h: [1, 0, 0.35, 0, 0.12], decay: 0.55, attack: 0.002, legato: 0.98 },
  organ: { h: [1, 0.8, 0.55, 0.4, 0.25, 0.15, 0.08], sub: 0.5, decay: 0, attack: 0.02, legato: 0.97 },
  strings: { h: [1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14, 0.12], sub: 0.7, decay: 0, attack: 0.03, legato: 0.95, vibrato: 0.004 },
};
// "E5:1.5 R:0.5 ..." — длительность в долях, R — пауза
function render(parts) {
  const chunks = [];
  for (const { notes, bpm, timbre, transpose } of parts) {
    const T = TIMBRE[timbre];
    const beat = 60 / bpm;
    for (const tok of notes.trim().split(/\s+/)) {
      if (tok === '|') continue;
      const [n, d] = tok.split(':');
      const dur = (d ? parseFloat(d) : 1) * beat;
      const len = Math.round(dur * SR);
      const buf = new Float32Array(len);
      if (n !== 'R') {
        const f = freq(n) * Math.pow(2, (transpose || 0) / 12);
        const play = Math.min(len, Math.round(dur * T.legato * SR));
        for (let i = 0; i < play; i++) {
          const t = i / SR;
          let env = Math.min(1, t / T.attack);
          if (T.decay) env *= Math.exp(-t / T.decay);
          env *= Math.min(1, (play - i) / (0.03 * SR));
          const vib = T.vibrato ? 1 + T.vibrato * Math.sin(2 * Math.PI * 5.5 * t) : 1;
          let s = 0;
          T.h.forEach((a, k) => { if (a) s += a * Math.sin(2 * Math.PI * f * (k + 1) * vib * t); });
          if (T.sub) s += T.sub * Math.sin(2 * Math.PI * f / 2 * t);
          buf[i] = s * env;
        }
      }
      chunks.push(buf);
    }
  }
  const total = chunks.reduce((a, c) => a + c.length, 0) + SR; // +1 с на «хвост» реверберации
  const out = new Float32Array(total);
  let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
  // простая реверберация
  const taps = [[0.043, 0.28], [0.071, 0.2], [0.113, 0.14], [0.167, 0.09]];
  const wet = new Float32Array(total);
  for (const [d, g] of taps) { const o = Math.round(d * SR); for (let i = o; i < total; i++) wet[i] += out[i - o] * g; }
  for (let i = 0; i < total; i++) out[i] += wet[i];
  let peak = 0; for (const v of out) peak = Math.max(peak, Math.abs(v));
  return out.map(v => (v / peak) * 0.85);
}
function saveAudio(name, parts) {
  const s = render(parts);
  const wav = Buffer.alloc(44 + s.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + s.length * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(SR, 24);
  wav.writeUInt32LE(SR * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(s.length * 2, 40);
  s.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2));
  const tmp = path.join(TMP, name + '.wav');
  fs.writeFileSync(tmp, wav);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-codec:a', 'libmp3lame', '-q:a', '4', path.join(OUT, name + '.mp3')]);
  return URL + name + '.mp3';
}

const MUSIC = {
  ode: [{ timbre: 'piano', bpm: 150, notes: 'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 E5:1.5 D5:0.5 D5:2 E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 D5:1.5 C5:0.5 C5:2' }],
  fifth: [{ timbre: 'strings', bpm: 108, notes: 'R:0.5 G4:0.5 G4:0.5 G4:0.5 Eb4:3 R:0.5 F4:0.5 F4:0.5 F4:0.5 D4:4' }],
  elise: [{ timbre: 'piano', bpm: 330, notes: 'E5 D#5 E5 D#5 E5 B4 D5 C5 A4:2 R C4 E4 A4 B4:2 R E4 G#4 B4 C5:2 R E4 E5 D#5 E5 D#5 E5 B4 D5 C5 A4:2 R C4 E4 A4 B4:2 R E4 C5 B4 A4:5' }],
  king: [
    { timbre: 'piano', bpm: 260, notes: 'B3 C#4 D4 E4 F#4 D4 F#4:2 F4 C#4 F4:2 E4 C4 E4:2 B3 C#4 D4 E4 F#4 D4 F#4 B4 A4 F#4 D4 F#4 A4:4' },
    { timbre: 'piano', bpm: 360, transpose: 12, notes: 'B3 C#4 D4 E4 F#4 D4 F#4:2 F4 C#4 F4:2 E4 C4 E4:2 B3 C#4 D4 E4 F#4 D4 F#4 B4 A4 F#4 D4 F#4 A4:6' },
  ],
  toccata: [{ timbre: 'organ', bpm: 60, notes: 'A5:0.12 G5:0.12 A5:1.3 R:0.4 G5:0.17 F5:0.17 E5:0.17 D5:0.17 C#5:0.9 D5:1.7 R:0.6 A4:0.12 G4:0.12 A4:1.3 R:0.4 E4:0.25 F4:0.25 C#4:0.6 D4:2.2' }],
  birthday: [{ timbre: 'piano', bpm: 150, notes: 'G4:0.75 G4:0.25 A4 G4 C5 B4:2 G4:0.75 G4:0.25 A4 G4 D5 C5:2 G4:0.75 G4:0.25 G5 E5 C5 B4 A4:2 F5:0.75 F5:0.25 E5 C5 D5 C5:3' }],
  jingle: [{ timbre: 'bells', bpm: 210, notes: 'E5 E5 E5:2 E5 E5 E5:2 E5 G5 C5:1.5 D5:0.5 E5:4 F5 F5 F5:1.5 F5:0.5 F5 E5 E5 E5:0.5 E5:0.5 E5 D5 D5 E5 D5:2 G5:2' }],
  twinkle: [{ timbre: 'box', bpm: 130, notes: 'C5 C5 G5 G5 A5 A5 G5:2 F5 F5 E5 E5 D5 D5 C5:2 G5 G5 F5 F5 E5 E5 D5:2' }],
  brahms: [{ timbre: 'box', bpm: 140, notes: 'E5:0.5 E5:0.5 G5:2 E5:0.5 E5:0.5 G5:2 E5:0.5 G5:0.5 C6 B5:1.5 A5:0.5 A5 G5 D5:0.5 E5:0.5 F5 D5 D5:0.5 E5:0.5 F5:2 D5:0.5 F5:0.5 B5:0.5 A5:0.5 G5 B5 C6:3' }],
  turca: [{ timbre: 'piano', bpm: 260, notes: 'B4:0.5 A4:0.5 G#4:0.5 A4:0.5 C5:2 D5:0.5 C5:0.5 B4:0.5 C5:0.5 E5:2 F5:0.5 E5:0.5 D#5:0.5 E5:0.5 B5:0.5 A5:0.5 G#5:0.5 A5:0.5 B5:0.5 A5:0.5 G#5:0.5 A5:0.5 C6:4' }],
};

// ================================================================= КАРТИНКИ
const FLAGS = {
  japan: '<svg viewBox="0 0 900 600"><rect width="900" height="600" fill="#fff"/><circle cx="450" cy="300" r="180" fill="#BC002D"/></svg>',
  italy: '<svg viewBox="0 0 3 2"><rect width="1" height="2" fill="#009246"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#CE2B37"/></svg>',
  sweden: '<svg viewBox="0 0 16 10"><rect width="16" height="10" fill="#006AA7"/><rect x="5" width="2" height="10" fill="#FECC02"/><rect y="4" width="16" height="2" fill="#FECC02"/></svg>',
  brazil: '<svg viewBox="0 0 20 14"><rect width="20" height="14" fill="#009C3B"/><path d="M10 1.7 L18.3 7 L10 12.3 L1.7 7z" fill="#FFDF00"/><circle cx="10" cy="7" r="3.5" fill="#002776"/><path d="M6.6 6.2 Q10 5.2 13.4 7.6" stroke="#fff" stroke-width="0.55" fill="none"/></svg>',
  greece: '<svg viewBox="0 0 27 18">' + Array.from({ length: 9 }, (_, i) => '<rect y="' + i * 2 + '" width="27" height="2" fill="' + (i % 2 ? '#fff' : '#0D5EAF') + '"/>').join('') +
    '<rect width="10" height="10" fill="#0D5EAF"/><rect x="4" width="2" height="10" fill="#fff"/><rect y="4" width="10" height="2" fill="#fff"/></svg>',
};
const EMOJI = { lion: '🦁👑', titanic: '🚢🧊💔', potter: '🧙‍♂️⚡👓', rat: '🐀👨‍🍳🇫🇷', up: '👴🎈🏠' };

async function makeImages(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const res = {};
  for (const [k, svg] of Object.entries(FLAGS)) {
    await page.setContent('<style>body{margin:0;background:transparent}#f{width:900px;display:inline-block;box-shadow:0 10px 40px rgba(0,0,0,.45)}#f svg{display:block;width:900px}</style><div id="f">' + svg + '</div>');
    await page.locator('#f').screenshot({ path: path.join(OUT, 'flag-' + k + '.png'), omitBackground: true });
    res['flag-' + k] = URL + 'flag-' + k + '.png';
  }
  for (const [k, e] of Object.entries(EMOJI)) {
    await page.setContent('<style>body{margin:0}#c{width:1000px;height:380px;display:flex;align-items:center;justify-content:center;gap:40px;background:#fff;border-radius:40px;font:220px "Noto Color Emoji"}</style><div id="c">' + [...new Intl.Segmenter().segment(e)].map(s => '<span>' + s.segment + '</span>').join('') + '</div>');
    await page.locator('#c').screenshot({ path: path.join(OUT, 'emoji-' + k + '.png'), omitBackground: true });
    res['emoji-' + k] = URL + 'emoji-' + k + '.png';
  }
  // «Бренды средних веков» — гербы на пергаменте
  for (const k of Object.keys(medieval.BRANDS)) {
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.setContent(medieval.html(k));
    await page.evaluate(() => document.fonts.ready);
    await page.locator('#card').screenshot({ path: path.join(OUT, 'medieval-' + k + '.png'), omitBackground: true });
    res['medieval-' + k] = URL + 'medieval-' + k + '.png';
  }
  await page.close();
  return res;
}

// ================================================================= ВИДЕО
// Каждый ролик — функция draw(ctx, t) на холсте 1280×720, рендерим покадрово (30 к/с).
const VIDEOS = {
  basket: { sec: 5, draw: `
    const W=1280,H=720; ctx.fillStyle='#c98a4b'; ctx.fillRect(0,0,W,H);
    ctx.strokeStyle='rgba(255,255,255,.6)'; ctx.lineWidth=6; ctx.beginPath(); ctx.arc(1180,640,300,Math.PI,1.5*Math.PI); ctx.stroke();
    ctx.fillStyle='#7a5230'; ctx.fillRect(0,640,W,80);
    ctx.fillStyle='#eee'; ctx.fillRect(1120,140,20,300); ctx.fillStyle='#fff'; ctx.fillRect(1080,120,24,200); ctx.strokeStyle='#d33'; ctx.lineWidth=4; ctx.strokeRect(1084,190,16,60);
    const hx=1010, hy=270;
    function rimBack(){ ctx.strokeStyle='#e65100'; ctx.lineWidth=7; ctx.beginPath(); ctx.ellipse(hx,hy,62,14,0,Math.PI,2*Math.PI); ctx.stroke(); }
    function rimFront(){ ctx.strokeStyle='#e65100'; ctx.lineWidth=7; ctx.beginPath(); ctx.ellipse(hx,hy,62,14,0,0,Math.PI); ctx.stroke();
      ctx.strokeStyle='rgba(255,255,255,.85)'; ctx.lineWidth=3; for(let i=0;i<6;i++){ const x=hx-60+i*24; ctx.beginPath(); ctx.moveTo(x,hy+4); ctx.lineTo(hx-30+i*12,hy+90); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(hx-30,hy+90); ctx.lineTo(hx+30,hy+90); ctx.stroke(); }
    rimBack();
    let x,y; const T=2.6;
    if(t<T){ const k=t/T; x=150+(hx-150)*k; y=560-(560-hy)*k - 420*Math.sin(Math.PI*k)*0.9; } else { const k=Math.min(1,(t-T)/1.2); x=hx; y=hy+ (600-hy)*k*k; }
    ctx.save(); ctx.translate(x,y); ctx.rotate(t*5); ctx.fillStyle='#ef6c00'; ctx.beginPath(); ctx.arc(0,0,44,0,7); ctx.fill();
    ctx.strokeStyle='#3e2723'; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(0,0,44,0,7); ctx.moveTo(-44,0); ctx.lineTo(44,0); ctx.moveTo(0,-44); ctx.lineTo(0,44); ctx.stroke();
    ctx.beginPath(); ctx.arc(-60,0,44,-0.8,0.8); ctx.stroke(); ctx.beginPath(); ctx.arc(60,0,44,Math.PI-0.8,Math.PI+0.8); ctx.stroke(); ctx.restore();
    rimFront();` },
  germany: { sec: 5, draw: `
    ctx.fillStyle='#0b1033'; ctx.fillRect(0,0,1280,720);
    const cols=['#000000','#DD0000','#FFCE00'], fw=900, fh=540, x0=190, y0=90;
    cols.forEach((c,i)=>{ const k=Math.max(0,Math.min(1,(t-0.3-i*1.1)/0.8)); const e=1-Math.pow(1-k,3);
      ctx.fillStyle=c; ctx.fillRect(x0-1300*(1-e), y0+i*fh/3, fw, fh/3+1); });` },
  clock: { sec: 7, draw: `
    ctx.fillStyle='#0b1033'; ctx.fillRect(0,0,1280,720);
    const cx=640, cy=360, R=300; ctx.fillStyle='#fff'; ctx.beginPath(); ctx.arc(cx,cy,R,0,7); ctx.fill();
    ctx.strokeStyle='#1d2a8f'; ctx.lineWidth=14; ctx.stroke();
    for(let i=0;i<60;i++){ const a=i*Math.PI/30, l=i%5?14:34; ctx.lineWidth=i%5?3:8; ctx.strokeStyle='#333';
      ctx.beginPath(); ctx.moveTo(cx+Math.sin(a)*(R-20),cy-Math.cos(a)*(R-20)); ctx.lineTo(cx+Math.sin(a)*(R-20-l),cy-Math.cos(a)*(R-20-l)); ctx.stroke(); }
    ctx.fillStyle='#222'; ctx.font='bold 46px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle';
    for(let h=1;h<=12;h++){ const a=h*Math.PI/6; ctx.fillText(h, cx+Math.sin(a)*(R-90), cy-Math.cos(a)*(R-90)); }
    const k=Math.max(0,Math.min(1,(t-0.8)/5)); const e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
    const minutes = 180 + 90*e; // 3:00 → 4:30
    const ha=(minutes/720)*2*Math.PI, ma=(minutes%60)/60*2*Math.PI;
    ctx.lineCap='round'; ctx.strokeStyle='#111'; ctx.lineWidth=18; ctx.beginPath(); ctx.moveTo(cx,cy); ctx.lineTo(cx+Math.sin(ha)*160,cy-Math.cos(ha)*160); ctx.stroke();
    ctx.lineWidth=10; ctx.beginPath(); ctx.moveTo(cx,cy); ctx.lineTo(cx+Math.sin(ma)*240,cy-Math.cos(ma)*240); ctx.stroke();
    ctx.fillStyle='#c62828'; ctx.beginPath(); ctx.arc(cx,cy,16,0,7); ctx.fill();` },
  count: { sec: 9, draw: `
    ctx.fillStyle='#0b1033'; ctx.fillRect(0,0,1280,720);
    // 16 фигур по очереди: 5 красных кругов + отвлекающие (красные квадраты, круги других цветов)
    const S=[['c','#e53935',300,250],['s','#e53935',900,420],['c','#1e88e5',620,200],['c','#e53935',1000,230],['t','#fdd835',420,500],
      ['c','#43a047',800,520],['s','#1e88e5',250,480],['c','#e53935',640,420],['c','#fb8c00',1050,560],['s','#e53935',500,220],
      ['c','#e53935',180,300],['t','#e53935',860,250],['c','#8e24aa',400,380],['c','#e53935',1100,380],['s','#43a047',700,580],['c','#1e88e5',300,600]];
    const i=Math.floor((t-0.5)/0.45), f=(t-0.5)-i*0.45;
    if(t>=0.5 && i<S.length && f<0.33){ const [k,c,x,y]=S[i]; ctx.fillStyle=c; ctx.beginPath();
      if(k==='c') ctx.arc(x,y,80,0,7); else if(k==='s') ctx.rect(x-75,y-75,150,150); else { ctx.moveTo(x,y-85); ctx.lineTo(x+85,y+70); ctx.lineTo(x-85,y+70); ctx.closePath(); }
      ctx.fill(); }
    if(t>=0.5+S.length*0.45){ ctx.fillStyle='#ffd740'; ctx.font='bold 220px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText('?',640,360); }` },
  balloons: { sec: 8, draw: `
    ctx.fillStyle='#0b1033'; ctx.fillRect(0,0,1280,720);
    const C=['#1e88e5','#e53935','#fdd835','#8e24aa','#43a047','#fb8c00'];
    const n=Math.min(C.length, Math.floor((t-0.4)/0.7)+1);
    if(t<5.2){ for(let i=0;i<n;i++){ const x=170+i*188, y=330+Math.sin(t*2+i)*14, k=Math.min(1,(t-0.4-i*0.7)/0.25);
      ctx.strokeStyle='#ccc'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(x,y+95*k); ctx.quadraticCurveTo(x+20,y+180,x,y+260); ctx.stroke();
      ctx.fillStyle=C[i]; ctx.beginPath(); ctx.ellipse(x,y,72*k,92*k,0,0,7); ctx.fill();
      ctx.fillStyle='rgba(255,255,255,.35)'; ctx.beginPath(); ctx.ellipse(x-24*k,y-34*k,14*k,24*k,-0.4,0,7); ctx.fill(); } }
    else { ctx.fillStyle='#ffd740'; ctx.font='bold 150px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText('4-й ?',640,360); }` },
};
async function makeVideos(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const res = {};
  for (const [k, v] of Object.entries(VIDEOS)) {
    await page.setContent('<canvas id="c" width="1280" height="720"></canvas>');
    const dir = path.join(TMP, 'v-' + k); fs.mkdirSync(dir);
    const frames = Math.round(v.sec * 30);
    for (let f = 0; f < frames; f++) {
      const data = await page.evaluate(([code, t]) => {
        const ctx = document.getElementById('c').getContext('2d');
        ctx.save(); new Function('ctx', 't', code)(ctx, t); ctx.restore();
        return document.getElementById('c').toDataURL('image/jpeg', 0.9);
      }, [v.draw, f / 30]);
      fs.writeFileSync(path.join(dir, String(f).padStart(4, '0') + '.jpg'), Buffer.from(data.split(',')[1], 'base64'));
    }
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(dir, '%04d.jpg'),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', path.join(OUT, k + '.mp4')]);
    res[k] = URL + k + '.mp4';
    process.stdout.write('  видео ' + k + '\n');
  }
  await page.close();
  return res;
}

// ================================================================= ПАК
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const img = await makeImages(browser);
  const vid = await makeVideos(browser);
  await browser.close();
  const mus = {};
  for (const k of Object.keys(MUSIC)) mus[k] = saveAudio(k, MUSIC[k]);

  const Q = (value, text, answer, media) => Object.assign({ value, text, answer }, media);
  const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', 'sample.json'), 'utf8'));
  const pack = {
    title: 'Смотри и слушай',
    rounds: [
      { name: 'Смотри и слушай', categories: [
        { name: 'Флаги', questions: [
          Q(100, 'Флаг какой страны?', 'Япония', { image: img['flag-japan'] }),
          Q(200, 'Флаг какой страны?', 'Италия', { image: img['flag-italy'] }),
          Q(300, 'Флаг какой страны?', 'Швеция', { image: img['flag-sweden'] }),
          Q(400, 'Флаг какой страны?', 'Бразилия', { image: img['flag-brazil'] }),
          Q(500, 'Флаг какой страны?', 'Греция', { image: img['flag-greece'] }),
        ] },
        { name: 'Кино в эмодзи', questions: [
          Q(100, 'Какой мультфильм зашифрован?', '«Король Лев»', { image: img['emoji-lion'] }),
          Q(200, 'Какой фильм зашифрован?', '«Титаник»', { image: img['emoji-titanic'] }),
          Q(300, 'Какой фильм зашифрован?', '«Гарри Поттер»', { image: img['emoji-potter'] }),
          Q(400, 'Какой мультфильм зашифрован?', '«Рататуй»', { image: img['emoji-rat'] }),
          Q(500, 'Какой мультфильм зашифрован?', '«Вверх»', { image: img['emoji-up'] }),
        ] },
        { name: 'Песенки', questions: [
          Q(100, 'Угадайте мелодию', '«С днём рождения тебя» (Happy Birthday)', { audio: mus.birthday }),
          Q(200, 'Угадайте мелодию', '«Jingle Bells» («Бубенцы»)', { audio: mus.jingle }),
          Q(300, 'Угадайте мелодию', '«Мерцай, мерцай, звёздочка» (Twinkle, Twinkle, Little Star)', { audio: mus.twinkle }),
          Q(400, 'Угадайте мелодию', 'Колыбельная Брамса', { audio: mus.brahms }),
          Q(500, 'Угадайте мелодию и композитора', '«Турецкий марш», Моцарт', { audio: mus.turca }),
        ] },
        { name: 'Классика', questions: [
          Q(100, 'Угадайте мелодию', '«Ода к радости» (Бетховен, 9-я симфония)', { audio: mus.ode }),
          Q(200, 'Чья это симфония?', 'Бетховен, Симфония № 5', { audio: mus.fifth }),
          Q(300, 'Угадайте мелодию', '«К Элизе» (Бетховен)', { audio: mus.elise }),
          Q(400, 'Угадайте мелодию', '«В пещере горного короля» (Григ)', { audio: mus.king }),
          Q(500, 'Угадайте композитора и произведение', 'Бах, Токката и фуга ре минор', { audio: mus.toccata }),
        ] },
        { name: 'Бренды средних веков', questions: [
          Q(100, 'Какой современный бренд скрывается за этим гербом?', 'Apple', { image: img['medieval-apple'] }),
          Q(200, 'Какой современный бренд скрывается за этим гербом?', 'McDonald’s', { image: img['medieval-mcdonalds'] }),
          Q(300, 'Какой современный бренд скрывается за этим гербом?', 'Mercedes-Benz (звезда — «земля, море, воздух»)', { image: img['medieval-mercedes'] }),
          Q(400, 'Какой современный бренд скрывается за этим гербом?', 'Audi (четыре кольца — союз четырёх компаний)', { image: img['medieval-audi'] }),
          Q(500, 'Какой современный бренд скрывается за этим гербом?', 'Shell', { image: img['medieval-shell'] }),
        ] },
        { name: 'Видео-задачки', questions: [
          Q(100, 'Что за вид спорта?', 'Баскетбол', { video: vid.basket }),
          Q(200, 'Флаг какой страны собирается?', 'Германия', { video: vid.germany }),
          Q(300, 'Сколько времени прошло на часах?', 'Полтора часа (с 3:00 до 4:30)', { video: vid.clock }),
          Q(400, 'Сколько будет КРАСНЫХ КРУГОВ?', 'Пять', { video: vid.count }),
          Q(500, 'Запоминайте шарики! Какого цвета был ЧЕТВЁРТЫЙ?', 'Фиолетовый', { video: vid.balloons }),
        ] },
      ] },
      Object.assign({}, sample.rounds[1], { categories: sample.rounds[1].categories.concat([
        { name: 'Поп-эзия', questions: [
          Q(200, 'Да, это верно, но подумай сама,\nсегодня вторник, значит, он — это я,\nи я тебе звоню —\nposition number two.', 'Кай Метов — «Position №2»'), // сложность 2
          Q(400, 'На квадрате пола — тысяча ошалелых ног,\nи лучом проколот твой загорелый бок.\nПесню «Красных перцев» кто-то поставит под конец,\nэто играет сердце с дырками для колец.', 'Филипп Киркоров — «Огонь и вода»'), // сложность 3
          Q(600, 'Иду по стеклам босиком,\nпродляя стену в бесконечность,\nа ночь становится песком\nи тихо падает на плечи.', 'Группа «Пропаганда»'), // сложность 4
        ] },
        { name: 'В молодости', questions: [
          Q(200, 'Кто это?', 'Билл Мюррей', young('murray')), // сложность 3
          Q(400, 'Кто это?', 'Сэмюэл Л. Джексон', young('jackson')), // сложность 2
          Q(600, 'Кто это?', 'Фредди Меркьюри', young('mercury')), // сложность 2
          Q(800, 'Назовите российского певца', 'Михаил Горшенёв (Горшок)', young('gorshok')), // сложность 3
          Q(1000, 'Назовите российского певца', 'Борис Моисеев', young('moiseev')), // сложность 3
          Q(1200, 'Кто это?', 'Уиллем Дефо', young('dafoe')), // сложность 2
        ] },
        { name: 'Назовите блюдо', questions: [
          Q(200, 'Назовите блюдо', 'Бешбармак', dish('beshbarmak')), // сложность 2
          Q(400, 'Популярное венгерское блюдо — нечто среднее между супом и рагу, очень густой консистенции. Существует немало вариантов его приготовления.', 'Гуляш'), // сложность 1
          Q(600, 'Традиционное овощное блюдо провансальской кухни из перца, баклажанов и кабачков, во многом похожее на венгерское лечо.', 'Рататуй'), // сложность 1
          Q(800, 'Натирание картофеля и лука, а затем обжаривание их в масле — так белорусы традиционно готовят это блюдо. Обычно подаётся со сметаной.', 'Драники'), // сложность 1
          Q(1000, 'Блюдо грузинской кухни, национальное мучное изделие: булка с начинкой из сыра и яйца.', 'Хачапури (по-аджарски)'), // сложность 1
        ] },
        { name: 'Школьная программа', questions: [
          Q(200, 'Химия: как называется химический элемент, который обозначается в таблице Менделеева «As»?', 'Мышьяк'), // сложность 3
          Q(400, 'Какой учёный, если верить легенде, сжёг корабли римлян с помощью зеркал? Дело было во время осады Сиракуз.', 'Архимед'), // сложность 1
          Q(600, 'Сколько будет 80 : 0,5?', '160'), // сложность 2
          Q(800, 'В каком году закончилась Первая мировая война?', '1918'), // сложность 2
          Q(1000, 'Притяжение всех тел друг к другу называется …', 'Всемирное тяготение (гравитация)'), // сложность 1
          Q(1200, 'Назовите прибор для изучения небесных тел.', 'Телескоп'), // сложность 1
        ] },
        { name: 'Допреальность', questions: [
          Q(200, 'Что добавили на картинку?', 'Ручку зонтика', addreal('umbrella')), // сложность 2
          Q(400, 'Что добавили на картинку?', 'Цоколь лампочки', addreal('bulb')), // сложность 3
          Q(600, 'Что добавили на картинку?', 'Катушку спиннинга', addreal('reel')), // сложность 4
          Q(800, 'Что добавили на картинку?', 'Дрель (небоскрёб — это сверло)', addreal('drill')), // сложность 2
          Q(1000, 'Что добавили на картинку?', 'Точилку (лестница — это стружка карандаша)', addreal('sharpener')), // сложность 3
        ] },
        { name: 'Называлось раньше', questions: [
          Q(200, 'Назовите современное название страны: это островное государство со времён португальского вторжения и до 1972 года в европейских языках называлось Цейлон.', 'Шри-Ланка'), // сложность 1
          Q(400, 'Назовите современное название страны: до 1939 года она называлась Сиам.', 'Таиланд'), // сложность 2
          Q(600, 'Назовите современное название страны: до 1935 года в Европе её называли Персией.', 'Иран'), // сложность 2
          Q(800, 'Назовите современное название города: Константинополь.', 'Стамбул'), // сложность 1
          Q(1000, 'Назовите современное название города: до 1946 года он назывался Кёнигсберг.', 'Калининград'), // сложность 2
          Q(1200, 'Назовите современное название столицы: до 1925 года она называлась Кристиания.', 'Осло'), // сложность 4
          Q(1400, 'Назовите современное название города: до 1664 года он назывался Новый Амстердам.', 'Нью-Йорк'), // сложность 2
        ] },
        { name: 'Чей был город', questions: [
          Q(200, 'Хельсинки, 1809–1917 годы.\nКакой стране принадлежал город?', 'Российской империи'), // сложность 2
          Q(400, 'Вильнюс, 1922–1939 годы.\nКакой стране принадлежал город?', 'Польше'), // сложность 3
          Q(600, 'Венеция, 1815–1866 годы.\nКакой стране принадлежал город?', 'Австрийской империи'), // сложность 4
          Q(800, 'Брюссель, 1556–1714 годы.\nКакой стране принадлежал город?', 'Испании'), // сложность 5
          Q(1000, 'Белград, 1718–1739 годы.\nКакой стране принадлежал город?', 'Австрии'), // сложность 5
          Q(1200, 'Рига, 1621–1710 годы.\nКакой стране принадлежал город?', 'Швеции'), // сложность 3
        ] },
        { name: 'Лапы убрал', questions: [
          Q(200, 'Чья это лапка?', 'Тарантула', paw('tarantula')), // сложность 4
          Q(400, 'Чья это лапка?', 'Крокодила', paw('crocodile')), // сложность 2
          Q(600, 'Чья это лапка?', 'Кенгуру', paw('kangaroo')), // сложность 3
          Q(800, 'Чья это лапка?', 'Крота', paw('mole')), // сложность 3
          Q(1000, 'Чья это лапка?', 'Верблюда', paw('camel')), // сложность 2
        ] },
        { name: 'Музыка из Никелодеон', questions: [
          Q(200, 'Заставка какого мультфильма?', 'Губка Боб Квадратные Штаны', nick('spongebob')), // сложность 1
          Q(400, 'Заставка какого мультфильма?', 'Ох уж эти детки (Rugrats)', nick('rugrats')), // сложность 2
          Q(600, 'Заставка какого мультфильма?', 'Котопёс (CatDog)', nick('catdog')), // сложность 2
          Q(800, 'Заставка какого мультфильма?', 'Новая жизнь Рокко', nick('rocko')), // сложность 3
          Q(1000, 'Заставка какого мультфильма?', 'Ааах!!! Настоящие монстры', nick('monsters')), // сложность 4
          Q(1200, 'Заставка какого мультфильма?', 'Крутые бобры', nick('beavers')), // сложность 4
        ] },
      ]) }),
    ],
  };
  fs.writeFileSync(path.join(ROOT, 'packs', SLUG + '.json'), JSON.stringify(pack, null, 2));
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('Готово: packs/' + SLUG + '.json');
})();
