/*
 * «Бренды средних веков»: современные бренды, перерисованные как средневековые гербы.
 * Это не копии логотипов, а геральдические пародии: щит, пергамент, сусальное золото,
 * лента с латинским девизом. Рисуется в SVG и снимается в PNG через Playwright.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const font = (f) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(__dirname, 'fonts', f)).toString('base64');

// Цвета геральдических «тинктур»
const T = { gules: '#a3201c', azure: '#1f3f8f', vert: '#2e6b34', sable: '#1d1a17', purpure: '#5b2a6e' };
const INK = '#2a170c';

// Фигуры на щите. Координаты щита: ширина 440, высота 520, центр фигуры около (220, 250).
const CHARGES = {
  apple: () => `
    <mask id="bite"><rect width="440" height="520" fill="#fff"/><circle cx="322" cy="238" r="44" fill="#000"/></mask>
    <g mask="url(#bite)">
      <path d="M220 168 C200 150 128 140 122 228 C116 306 168 378 200 380 C212 381 215 372 220 372 C225 372 228 381 240 380
               C272 378 324 306 318 228 C312 140 240 150 220 168 Z" fill="url(#gold)" stroke="${INK}" stroke-width="5"/>
      <path d="M160 210 C150 240 152 280 168 310" stroke="#fff6c8" stroke-width="9" fill="none" stroke-linecap="round" opacity=".6"/>
    </g>
    <path d="M224 160 C220 120 246 94 280 90 C280 126 258 152 224 160 Z" fill="url(#gold)" stroke="${INK}" stroke-width="5"/>
    <path d="M232 152 C246 130 258 116 272 102" stroke="${INK}" stroke-width="2.5" fill="none"/>`,

  arches: () => {
    // две готические арки буквой «М» одним контуром — средняя опора общая
    const d = 'M112 392 V268 Q112 178 166 146 Q220 178 220 268 V392 V268 Q220 178 274 146 Q328 178 328 268 V392';
    let bricks = '';
    for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) {
      const x = 92 + i * 44 + (r ? 22 : 0); if (x > 330) continue;
      bricks += `<rect x="${x}" y="${396 + r * 22}" width="42" height="20" rx="3" fill="#8d7a63" stroke="${INK}" stroke-width="2.5"/>`;
    }
    return bricks + `<path d="${d}" fill="none" stroke="${INK}" stroke-width="50" stroke-linejoin="round"/>
                     <path d="${d}" fill="none" stroke="url(#gold)" stroke-width="38" stroke-linejoin="round"/>`;
  },

  star: () => {
    const cx = 220, cy = 250, R = 128, r = 24;
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 3;
      const rad = i % 2 ? r : R;
      pts.push((cx + Math.cos(a) * rad).toFixed(1) + ',' + (cy + Math.sin(a) * rad).toFixed(1));
    }
    return `<circle cx="${cx}" cy="${cy}" r="150" fill="none" stroke="${INK}" stroke-width="30"/>
            <circle cx="${cx}" cy="${cy}" r="150" fill="none" stroke="url(#silver)" stroke-width="20"/>
            <polygon points="${pts.join(' ')}" fill="url(#silver)" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
            <path d="M${cx} ${cy - R} L${cx} ${cy} M${cx} ${cy} L${(cx + Math.cos(Math.PI / 6) * R).toFixed(1)} ${(cy + Math.sin(Math.PI / 6) * R).toFixed(1)}
                     M${cx} ${cy} L${(cx - Math.cos(Math.PI / 6) * R).toFixed(1)} ${(cy + Math.sin(Math.PI / 6) * R).toFixed(1)}" stroke="#8c96a3" stroke-width="3"/>`;
  },

  rings: () => {
    const xs = [109, 183, 257, 331], y = 250, R = 52;
    // сплетение: правая половина каждого кольца рисуется поверх следующего
    let back = '', front = '';
    xs.forEach((x) => {
      back += `<circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="${INK}" stroke-width="22"/><circle cx="${x}" cy="${y}" r="${R}" fill="none" stroke="url(#silver)" stroke-width="13"/>`;
    });
    xs.slice(0, 3).forEach((x) => {
      front += `<path d="M${x + R * Math.cos(-0.7)} ${y + R * Math.sin(-0.7)} A${R} ${R} 0 0 1 ${x + R * Math.cos(0.15)} ${y + R * Math.sin(0.15)}" fill="none" stroke="${INK}" stroke-width="22"/>
                <path d="M${x + R * Math.cos(-0.7)} ${y + R * Math.sin(-0.7)} A${R} ${R} 0 0 1 ${x + R * Math.cos(0.15)} ${y + R * Math.sin(0.15)}" fill="none" stroke="url(#silver)" stroke-width="13"/>`;
    });
    return back + front;
  },

  shell: () => {
    // раковина-гребешок: веер рёбер с волнистым краем и «ушками» у основания
    const hx = 220, hy = 392, n = 11, R = 210, a0 = -Math.PI * 0.86, a1 = -Math.PI * 0.14;
    let edge = '', ribs = '';
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n;
      const x = hx + Math.cos(a) * R, y = hy + Math.sin(a) * R * 0.98;
      if (i === 0) edge += `M${x.toFixed(1)} ${y.toFixed(1)}`;
      else {
        const am = a0 + (a1 - a0) * (i - 0.5) / n;
        const cx = hx + Math.cos(am) * (R + 26), cy = hy + Math.sin(am) * (R + 26);
        edge += ` Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      if (i > 0 && i < n + 1) {
        const am = a0 + (a1 - a0) * (i - 0.5) / n;
        ribs += `<path d="M${hx} ${hy - 6} L${(hx + Math.cos(am) * (R + 10)).toFixed(1)} ${(hy + Math.sin(am) * (R + 10)).toFixed(1)}" stroke="${INK}" stroke-width="3"/>`;
      }
    }
    const fan = edge + ` L${hx + 26} ${hy - 4} L${hx - 26} ${hy - 4} Z`;
    return `<path d="M${hx - 62} ${hy + 4} L${hx - 26} ${hy - 30} L${hx + 26} ${hy - 30} L${hx + 62} ${hy + 4} L${hx + 30} ${hy + 22} L${hx - 30} ${hy + 22} Z" fill="url(#gold)" stroke="${INK}" stroke-width="5"/>
            <path d="${fan}" fill="url(#gold)" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>${ribs}`;
  },
};

const BRANDS = {
  apple: { field: 'azure', charge: 'apple', motto: 'Morsus scientiae' },
  mcdonalds: { field: 'gules', charge: 'arches', motto: 'Panis et caro celeriter' },
  mercedes: { field: 'sable', charge: 'star', motto: 'Terra · Mare · Aer' },
  audi: { field: 'gules', charge: 'rings', motto: 'Quattuor in uno' },
  shell: { field: 'gules', charge: 'shell', motto: 'Oleum et ignis' },
};

function html(key) {
  const b = BRANDS[key];
  const shield = 'M0 0 H440 V240 C440 400 310 478 220 520 C130 478 0 400 0 240 Z';
  return `<!doctype html><html><head><style>
    @font-face { font-family: Fraktur; src: url(${font('UnifrakturMaguntia.woff2')}) format('woff2'); }
    @font-face { font-family: Medieval; src: url(${font('MedievalSharp.woff2')}) format('woff2'); }
    html, body { margin: 0; background: transparent; }
  </style></head><body>
  <svg id="card" xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
    <defs>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fff0a8"/><stop offset=".35" stop-color="#e2b33c"/><stop offset=".7" stop-color="#b4801f"/><stop offset="1" stop-color="#f3d57a"/>
      </linearGradient>
      <linearGradient id="silver" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#c9ced6"/><stop offset="1" stop-color="#8f98a5"/>
      </linearGradient>
      <radialGradient id="vignette" cx="50%" cy="50%" r="70%">
        <stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#4a2a0c" stop-opacity=".55"/>
      </radialGradient>
      <filter id="paper" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="3" seed="7" result="n"/>
        <feColorMatrix in="n" type="matrix" values="0 0 0 0 .45  0 0 0 0 .3  0 0 0 0 .12  0 0 0 .22 0"/>
        <feComposite in2="SourceGraphic" operator="in" result="grain"/>
        <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="grain"/></feMerge>
      </filter>
      <filter id="stains" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".012" numOctaves="2" seed="3"/>
        <feColorMatrix type="matrix" values="0 0 0 0 .5  0 0 0 0 .33  0 0 0 0 .12  0 0 0 .5 -.12"/>
      </filter>
      <filter id="hand" x="-5%" y="-5%" width="110%" height="110%">
        <feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="5" result="t"/>
        <feDisplacementMap in="SourceGraphic" in2="t" scale="4" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <pattern id="diaper" width="36" height="36" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="36" height="36" fill="${T[b.field]}"/>
        <path d="M0 0 H36 M0 0 V36" stroke="#000" stroke-opacity=".18" stroke-width="2"/>
        <circle cx="18" cy="18" r="2.4" fill="#000" fill-opacity=".18"/>
      </pattern>
      <clipPath id="shieldclip"><path d="${shield}"/></clipPath>
      <path id="mottoPath" d="M330 706 Q600 666 870 706"/>
    </defs>

    <!-- пергамент -->
    <rect width="1200" height="800" rx="26" fill="#ecdcae" filter="url(#paper)"/>
    <rect width="1200" height="800" rx="26" filter="url(#stains)"/>
    <rect width="1200" height="800" rx="26" fill="url(#vignette)"/>
    <rect x="26" y="26" width="1148" height="748" rx="14" fill="none" stroke="#7a1f1a" stroke-width="6"/>
    <rect x="40" y="40" width="1120" height="720" rx="8" fill="none" stroke="#b4801f" stroke-width="2.5"/>
    ${[[60, 60], [1140, 60], [60, 740], [1140, 740]].map(([x, y]) => `<g transform="translate(${x} ${y})"><circle r="13" fill="url(#gold)" stroke="${INK}" stroke-width="2"/><circle r="4" fill="#7a1f1a"/></g>`).join('')}

    <!-- щит -->
    <g transform="translate(380 52)" filter="url(#hand)">
      <path d="${shield}" transform="translate(8 10)" fill="#000" opacity=".25"/>
      <path d="${shield}" fill="url(#diaper)"/>
      <g clip-path="url(#shieldclip)">${CHARGES[b.charge]()}</g>
      <path d="${shield}" fill="none" stroke="url(#gold)" stroke-width="16"/>
      <path d="${shield}" fill="none" stroke="${INK}" stroke-width="4"/>
      <path d="M12 12 H428 V240 C428 392 304 466 220 506 C136 466 12 392 12 240 Z" fill="none" stroke="${INK}" stroke-width="2"/>
    </g>

    <!-- лента с девизом -->
    <g filter="url(#hand)">
      <path d="M262 668 L318 676 L306 704 L318 732 L262 724 L280 696 Z" fill="#cdb98a" stroke="${INK}" stroke-width="3"/>
      <path d="M938 668 L882 676 L894 704 L882 732 L938 724 L920 696 Z" fill="#cdb98a" stroke="${INK}" stroke-width="3"/>
      <path d="M310 678 Q600 636 890 678 L890 734 Q600 692 310 734 Z" fill="#f4e7c3" stroke="${INK}" stroke-width="3.5"/>
      <text font-family="Fraktur" font-size="44" fill="#6b150f" text-anchor="middle" dy="2"><textPath href="#mottoPath" startOffset="50%">${b.motto}</textPath></text>
    </g>
  </svg></body></html>`;
}

module.exports = { BRANDS, html };
