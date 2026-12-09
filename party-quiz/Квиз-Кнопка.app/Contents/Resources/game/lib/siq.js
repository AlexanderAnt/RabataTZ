'use strict';
/*
 * Импорт пакетов в формате .siq (ZIP + content.xml) в формат игры.
 * Поддерживаются обе версии схемы: старая (scenario/atom) и новая (params/param/item).
 * Без зависимостей: свой мини-распаковщик ZIP и мини-парсер XML.
 */
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- ZIP
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Это не ZIP-архив (.siq)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Повреждённый архив');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    entries[name] = () => {
      const ln = buf.readUInt16LE(off + 26), le = buf.readUInt16LE(off + 28);
      const data = buf.slice(off + 30 + ln + le, off + 30 + ln + le + csize);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('Неподдерживаемое сжатие в архиве: ' + method);
    };
  }
  return entries;
}

// ---------------------------------------------------------------- XML
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  });
}
function parseXml(xml) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const node = { name: m[3].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
      const ar = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
      while ((a = ar.exec(m[4] || ''))) node.attrs[a[1].replace(/^.*:/, '')] = decodeEntities(a[2] !== undefined ? a[2] : a[3]);
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decodeEntities(m[6]);
  }
  return root;
}
const kids = (n, name) => (n ? n.children.filter(c => c.name === name) : []);
const kid = (n, name) => kids(n, name)[0];
const txt = (n) => (n ? (n.text + n.children.map(txt).join('')).trim() : '');

// ---------------------------------------------------------------- конвертация
const FOLDER = { image: 'Images', audio: 'Audio', voice: 'Audio', video: 'Video', html: 'Html' };

function convert(buf, opts) {
  const entries = readZip(buf);
  const contentName = Object.keys(entries).find(n => n.toLowerCase() === 'content.xml');
  if (!contentName) throw new Error('В архиве нет content.xml — это не пак .siq');
  const doc = parseXml(entries[contentName]().toString('utf8').replace(/^﻿/, ''));
  const pkg = kid(doc, 'package');
  if (!pkg) throw new Error('В content.xml нет <package>');

  // индекс медиафайлов: имена в архиве часто URL-кодированы
  const media = {};
  Object.keys(entries).forEach(full => {
    const m = full.match(/^([^/]+)\/(.+)$/); if (!m) return;
    let dec = m[2]; try { dec = decodeURIComponent(m[2]); } catch (e) { /* */ }
    media[m[1].toLowerCase() + '/' + dec.toLowerCase()] = full;
    media[m[1].toLowerCase() + '/' + m[2].toLowerCase()] = full;
  });
  const extracted = {};
  let fileNo = 0;
  fs.mkdirSync(opts.mediaDir, { recursive: true });
  function mediaUrl(kind, ref) {
    ref = ref.replace(/^@/, '');
    if (/^https?:\/\//i.test(ref)) return ref;
    const folder = (FOLDER[kind] || 'Images').toLowerCase();
    const full = media[folder + '/' + ref.toLowerCase()] || media[folder + '/' + encodeURIComponent(ref).toLowerCase()];
    if (!full) return null;
    if (!extracted[full]) {
      const ext = (path.extname(full).replace(/[^.\w]/g, '') || '.bin').toLowerCase();
      const name = (++fileNo) + ext;
      fs.writeFileSync(path.join(opts.mediaDir, name), entries[full]());
      extracted[full] = opts.mediaUrl + name;
    }
    return extracted[full];
  }

  // Достаём содержимое вопроса: текст + картинка/звук/видео
  function content(items) {
    const q = { text: [] };
    for (const it of items) {
      const kind = (it.type || 'text').toLowerCase();
      if (kind === 'marker') break; // дальше — часть, показываемая вместе с ответом
      if (kind === 'text' || kind === 'say') { if (it.value) q.text.push(it.value); continue; }
      const k = kind === 'voice' ? 'audio' : kind;
      if (!['image', 'audio', 'video'].includes(k) || q[k]) continue;
      const url = it.isRef || it.value.startsWith('@') ? mediaUrl(k, it.value) : (/^https?:/.test(it.value) ? it.value : null);
      if (url) q[k] = url;
    }
    return q;
  }

  let finals = 0, total = 0;
  const rounds = [];
  for (const r of kids(kid(pkg, 'rounds'), 'round')) {
    if ((r.attrs.type || '').toLowerCase() === 'final') { finals++; continue; }
    const cats = [];
    for (const th of kids(kid(r, 'themes'), 'theme')) {
      const qs = [];
      kids(kid(th, 'questions'), 'question').forEach((qn, qi) => {
        let items;
        const params = kid(qn, 'params');
        if (params) { // новая схема
          const p = kids(params, 'param').find(x => x.attrs.name === 'question');
          items = kids(p, 'item').map(i => ({ type: i.attrs.type || 'text', isRef: /^true$/i.test(i.attrs.isRef || ''), value: txt(i) }));
        } else { // старая схема
          items = kids(kid(qn, 'scenario'), 'atom').map(a => ({ type: a.attrs.type || 'text', isRef: false, value: txt(a) }));
        }
        const c = content(items);
        const answer = kids(kid(qn, 'right'), 'answer').map(txt).filter(Boolean)[0] || '';
        let value = parseInt(qn.attrs.price, 10);
        if (!(value > 0)) value = (qi + 1) * 100 * (rounds.length + 1);
        const q = { value, text: c.text.join('\n'), answer };
        if (c.image) q.image = c.image;
        if (c.audio) q.audio = c.audio;
        if (c.video) q.video = c.video;
        if (!q.text && !q.image && !q.audio && !q.video) q.text = '(пустой вопрос)';
        qs.push(q); total++;
      });
      if (qs.length) cats.push({ name: th.attrs.name || 'Тема', questions: qs });
    }
    if (cats.length) rounds.push({ name: r.attrs.name || 'Раунд ' + (rounds.length + 1), categories: cats });
  }
  if (!rounds.length) throw new Error('В паке не нашлось обычных раундов с вопросами');
  return {
    pack: { title: pkg.attrs.name || 'Пак', rounds },
    info: { rounds: rounds.length, questions: total, skippedFinals: finals, mediaFiles: fileNo },
  };
}

module.exports = { convert, readZip, parseXml };
