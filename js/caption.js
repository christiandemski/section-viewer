'use strict';

// Einblendung: kurzer, animierter Ortsname oder Kilometer als PNG-Sequenz für Videos, ohne laufende Werte.
// Schrift, Farben, Hintergrund, Größe und Bilder/s kommen aus der Gestaltung des Overlays, damit beides zusammenpasst.

const cpClamp = v => Math.min(1, Math.max(0, v));
// Fortschritt 0…1 zwischen den Zeitpunkten a und b (Sekunden ab Beginn der Einblendung)
const seg = (t, a, b) => cpClamp((t - a) / (b - a));
const EASE = {
  out: p => 1 - (1 - p) ** 3,
  inOut: p => p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2,
  // schießt etwas über das Ziel hinaus und federt zurück
  back: p => { const k = 1.70158; return 1 + (k + 1) * (p - 1) ** 3 + k * (p - 1) ** 2; },
  bounce: p => {
    const n = 7.5625, d = 2.75;
    if (p < 1 / d) return n * p * p;
    if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
    if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
    return n * (p -= 2.625 / d) * p + 0.984375;
  },
};

// ---------- Inhalt ----------
const cpDist = (r, c) => c.scope === 'stage' ? r.sDist : r.dist;
const cpSpeed = v => isRun() ? fmtPace(v) + ' /km' : nf1.format(v * 3.6) + ' km/h';
// Schnitt über den letzten Kilometer vor dem Punkt, in m/s
function cpLastKm(r) {
  const T = state.track;
  if (!T.t || r.dist < 1000) return null;
  const p = locate(T.dist, r.dist - 1000), j = Math.min(p.i + 1, T.n - 1);
  const dt = r.moving - (T.moving[p.i] + p.f * (T.moving[j] - T.moving[p.i]));
  return dt > 0 ? 1000 / dt : null;
}
// Werte für die Zusatzzeile, mit „ · “ verbunden
const CP_EXTRAS = [
  {id: 'dist', label: 'Kilometer', val: (r, c) => 'km ' + fmtKm(cpDist(r, c), 1)},
  {id: 'ele', label: 'Höhe', need: 'ele', val: r => r.ele == null ? '' : nf0.format(r.ele) + ' m'},
  {id: 'asc', label: 'Aufstieg', need: 'ele', val: (r, c) => nf0.format(c.scope === 'stage' ? r.sAsc : r.asc) + ' hm'},
  {id: 'moving', label: 'Fahrzeit', need: 'time', val: (r, c) => fmtDur(ovMoving(r, c)), run: {label: 'Laufzeit'}, hike: {label: 'Gehzeit'}},
  {id: 'clock', label: 'Uhrzeit', need: 'time', val: r => fmtClockShort(r.clock) + ' Uhr'},
  {id: 'avg', label: 'Ø Tempo', need: 'time', val: (r, c) => { const m = ovMoving(r, c); return m < 5 ? '' : 'Ø ' + cpSpeed(cpDist(r, c) / m); }, run: {label: 'Ø Pace'}},
  {id: 'last', label: 'Tempo letzter km', need: 'time', val: r => { const v = cpLastKm(r); return v == null ? '' : 'letzter km ' + cpSpeed(v); }, run: {label: 'Pace letzter km'}},
];
const cpNum = (v, dec) => dec ? (v / 10 ** dec).toFixed(dec).replace('.', ',') : String(v);

// ---------- Zeichenhilfen ----------
function cpWidth(font, text, ls = '0px') {
  ovMeasure.font = font; ovMeasure.letterSpacing = ls;
  const w = ovMeasure.measureText(text).width;
  ovMeasure.letterSpacing = '0px';
  return w;
}
const cpShadow = (g, c, on) => { g.shadowColor = on && c.shadow ? 'rgba(0,0,0,.55)' : 'transparent'; g.shadowBlur = 5 * c.s; g.shadowOffsetY = c.s; };
const cpPanel = (g, c, x, y, w, h, rad = c.rad) => { if (!c.bgFill) return; g.beginPath(); g.roundRect(x, y, w, h, rad); g.fillStyle = c.bgFill; g.fill(); };
const cpClip = (g, x, y, w, h) => { g.beginPath(); g.rect(x, y, Math.max(0, w), Math.max(0, h)); g.clip(); };
// Zeile aus cpLines; y ist die Oberkante des Blocks
function cpText(g, ln, x, y, o = {}) {
  g.font = ln.font; g.letterSpacing = ln.ls || '0px'; g.textAlign = 'left';
  g.fillStyle = o.color || ln.color;
  g.globalAlpha = o.alpha ?? 1;
  g.fillText(o.text ?? ln.text, x + (o.dx || 0), y + ln.y + (o.dy || 0));
  g.globalAlpha = 1; g.letterSpacing = '0px';
}
// Bis zu drei Zeilen untereinander: kleine Beschriftung, Haupttext, Zusatzzeile; y sind die Grundlinien
function cpLines(c, k, bigPx = 44, tagColor = c.accent) {
  const u = c.u, lines = [];
  let y = 0;
  const add = (id, font, px, text, color, ls, gap) => {
    y += (lines.length ? gap : 0) + px * 0.74;
    lines.push({id, font, px, text, color, ls, y, w: cpWidth(font, text, ls)});
    y += px * (id === 'tag' ? 0.06 : 0.24);
  };
  if (k.tag) add('tag', c.F(c.wght, 18 * u), 18 * u, k.tag, tagColor, 2 * u + 'px', 0);
  add('big', c.F(c.wght, bigPx * u), bigPx * u, k.big, c.text, '', 10 * u);
  if (k.sub) add('sub', c.F(c.light, 22 * u), 22 * u, k.sub, c.textDim, '', 10 * u);
  return {lines, h: y, w: Math.max(...lines.map(l => l.w))};
}
// Ortssymbol wie im Overlay: Tropfen mit Loch, Spitze bei cy + 2,3 R
function cpPin(g, cx, cy, R, color) {
  g.beginPath();
  g.arc(cx, cy, R, Math.PI - 0.5, 0.5); g.lineTo(cx, cy + 2.3 * R); g.closePath();
  g.moveTo(cx + R * 0.4, cy); g.arc(cx, cy, R * 0.4, 0, Math.PI * 2);
  g.fillStyle = color; g.fill('evenodd');
}
// Zählwerk: jede Ziffer rollt wie bei einem Kilometerzähler, sobald alle Stellen rechts davon von 9 auf 0 springen
function cpOdometer(g, c, L, num, v, x, base) {
  const n = L.cols.length, lh = L.N * 1.08;
  g.save();
  cpClip(g, x - 6 * c.u, base - L.N * 0.84, L.numW + 12 * c.u, L.N * 0.94);
  g.font = L.fN; g.fillStyle = c.text;
  let cx = x;
  for (let k = n - 1; k >= 0; k--) {
    const pos = v / 10 ** k, d = Math.floor(pos) % 10;
    const frac = k === 0 ? pos - Math.floor(pos) : Math.max(0, v % 10 ** k - (10 ** k - 1));
    const lead = k > num.dec && Math.floor(pos) === 0, y = base - frac * lh;
    g.textAlign = 'center';
    const w = L.cols[n - 1 - k];
    if (!lead) g.fillText(d, cx + w / 2, y);
    if (frac > 0) g.fillText((d + 1) % 10, cx + w / 2, y + lh);
    cx += w;
    if (k === num.dec && num.dec) { g.textAlign = 'left'; g.fillText(',', cx, base); cx += L.comW; }
  }
  g.restore();
}
const MOUNTAIN = [[0, 1], [0.34, 0.18], [0.5, 0.47], [0.66, 0.29], [1, 1]];
// Nachpulsen der Stecknadel alle 2,5 s, solange die Einblendung steht
const cpPulse = h => { const q = h % 2.5 - 1.2; return q > 0 ? q / 1.1 : 0; };
// Laufschuh von der Seite, Spitze nach rechts; Ursprung unten an der Ferse, L = Länge
function cpShoe(g, c, L) {
  const P = (x, y) => [x * L, y * L];
  g.beginPath();
  g.moveTo(...P(0.03, -0.1));
  g.bezierCurveTo(...P(0, -0.22), ...P(0.02, -0.36), ...P(0.09, -0.41));
  g.lineTo(...P(0.22, -0.41));
  g.quadraticCurveTo(...P(0.27, -0.31), ...P(0.38, -0.32));
  g.lineTo(...P(0.6, -0.25));
  g.bezierCurveTo(...P(0.78, -0.2), ...P(0.93, -0.16), ...P(0.975, -0.085));
  g.closePath();
  g.fillStyle = c.accent; g.fill();
  cpShadow(g, c, false);
  // Sohle mit leicht hochgezogener Spitze
  g.beginPath();
  g.moveTo(...P(0.02, -0.115)); g.lineTo(...P(0.97, -0.08));
  g.quadraticCurveTo(...P(1.02, -0.06), ...P(0.98, -0.03));
  g.quadraticCurveTo(...P(0.93, 0), ...P(0.82, 0));
  g.lineTo(...P(0.06, 0)); g.quadraticCurveTo(...P(0, 0), ...P(0, -0.05));
  g.closePath();
  g.fillStyle = c.text; g.fill();
  // Schnürung quer über den Rist, zwei Streifen an der Seite
  g.lineWidth = 0.022 * L; g.strokeStyle = c.text;
  g.beginPath();
  for (const f of [0.25, 0.55, 0.85]) { const x = 0.38 + 0.22 * f, y = -0.3 + 0.07 * f; g.moveTo(...P(x, y)); g.lineTo(...P(x - 0.015, y + 0.05)); }
  for (const d of [0, 0.08]) { g.moveTo(...P(0.4 + d, -0.13)); g.lineTo(...P(0.5 + d, -0.235)); }
  g.stroke();
}
// Kurze Striche, die beim Aufsetzen nach außen spritzen; p 0…1, dir dreht den Fächer
function cpDust(g, c, x, y, p, dir = 0) {
  if (p <= 0 || p >= 1) return;
  const u = c.u;
  g.lineWidth = 3 * u; g.strokeStyle = c.text; g.globalAlpha = 1 - p;
  g.beginPath();
  for (const a of [-2.6, -2.15, -1.7, -1.35, -0.95, -0.5]) {
    const b = a + dir, r0 = (8 + 22 * p) * u, r1 = r0 + 10 * u * (1 - p);
    g.moveTo(x + Math.cos(b) * r0, y + Math.sin(b) * r0); g.lineTo(x + Math.cos(b) * r1, y + Math.sin(b) * r1);
  }
  g.stroke(); g.globalAlpha = 1;
}
// Speichenrad, um den Winkel a gedreht
function cpWheel(g, c, cx, cy, R, a) {
  const u = c.u;
  g.beginPath(); g.arc(cx, cy, R - 2.5 * u, 0, Math.PI * 2); g.lineWidth = 5 * u; g.strokeStyle = c.text; g.stroke();
  cpShadow(g, c, false);
  g.beginPath(); g.arc(cx, cy, R - 7 * u, 0, Math.PI * 2); g.lineWidth = 2 * u; g.strokeStyle = c.accent; g.stroke();
  g.beginPath();
  for (let n = 0; n < 12; n++) { const b = a + n * Math.PI / 6; g.moveTo(cx, cy); g.lineTo(cx + Math.cos(b) * (R - 8 * u), cy + Math.sin(b) * (R - 8 * u)); }
  g.lineWidth = 1.2 * u; g.strokeStyle = c.text; g.stroke();
  // Ventil und Nabe; das Ventil zeigt die Drehung auch bei feinen Speichen
  g.beginPath(); g.arc(cx + Math.cos(a) * (R - 7 * u), cy + Math.sin(a) * (R - 7 * u), 2.5 * u, 0, Math.PI * 2);
  g.moveTo(cx + 4 * u, cy); g.arc(cx, cy, 4 * u, 0, Math.PI * 2); g.fillStyle = c.accent; g.fill();
}
// Wegweiser-Brett mit Spitze nach rechts; x, y oben links
function cpArrow(g, x, y, w, h, tip, rad) {
  g.beginPath();
  g.moveTo(x + rad, y); g.lineTo(x + w - tip, y); g.lineTo(x + w, y + h / 2); g.lineTo(x + w - tip, y + h);
  g.lineTo(x + rad, y + h); g.arcTo(x, y + h, x, y + h - rad, rad); g.lineTo(x, y + rad); g.arcTo(x, y, x + rad, y, rad);
  g.closePath();
}
// Schwingt vom Winkel a0 aus und kommt bei p = 1 zur Ruhe
const cpSwing = (p, a0) => p <= 0 ? a0 : a0 * (1 - p) * Math.exp(-3 * p) * Math.cos(3 * Math.PI * p);
// Fallblatt: feste Zeichenfolge je Stelle, damit Vorschau und Export gleich aussehen
const FLAP_POOL = {d: '0123456789', a: 'ABCDEFGHIKLMNOPRSTUVWZ'};
function cpFlaps(text, start, gap) {
  return [...text].map((ch, i) => {
    const pool = /\d/.test(ch) ? FLAP_POOL.d : /\p{L}/u.test(ch) ? FLAP_POOL.a : '';
    const n = pool ? 3 + (i * 7 + 3) % 4 : 1, seq = [' '];
    for (let j = 1; j < n; j++) seq.push(pool[(i * 13 + j * 7 + text.length) % pool.length]);
    seq.push(ch);
    return {seq, t0: start + i * gap};
  });
}
// Eine Stelle zum Zeitpunkt ti: die obere Hälfte klappt nach unten und gibt das nächste Zeichen frei
function cpFlap(g, c, L, f, x, y, ti) {
  const {cw, ch, fd} = L, mid = y + ch / 2, last = f.seq.length - 1;
  const q = (ti - f.t0) / fd, k = q < 0 ? 0 : Math.min(last, Math.floor(q)), fr = k >= last ? 0 : Math.max(0, q - k);
  const half = (chr, top, sy = 1) => {
    g.save();
    cpClip(g, x, top ? y : mid, cw, ch / 2);
    g.translate(0, mid); g.scale(1, Math.max(0.001, sy)); g.translate(0, -mid);
    g.beginPath(); g.roundRect(x, y, cw, ch, L.r); g.fillStyle = L.cell; g.fill();
    if (top) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x, y, cw, ch / 2); }
    g.font = L.fN; g.fillStyle = c.text; g.textAlign = 'center';
    g.fillText(chr, x + cw / 2, mid + L.px * 0.36);
    g.restore();
  };
  const cur = f.seq[k], next = f.seq[Math.min(last, k + 1)];
  if (fr <= 0) { half(cur, true); half(cur, false); }
  else {
    half(next, true); half(cur, false);
    if (fr < 0.5) half(cur, true, 1 - 2 * fr); else half(next, false, 2 * fr - 1);
  }
  g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x, mid - c.u, cw, 2 * c.u);
}

// ---------- Animationen ----------
// layout(c, k) bestimmt Größe (W, H) und Lage, draw(g, c, k, L, {ti, hold}) zeichnet zum Zeitpunkt ti der Einblendung
// (0 … in Sekunden; beim Ausblenden läuft ti rückwärts). hold: Sekunden seit dem Ende der Einblendung, sonst -1.
// live(hold) liefert für stehende Bilder, die sich trotzdem ändern, einen Schlüssel.
const CP_ANIMS = {
  slide: {label: 'Balken', in: 1,
    layout(c, k) {
      const u = c.u, B = cpLines(c, k), pad = 18 * u, bar = 7 * u, w = bar + B.w + 2 * pad, h = B.h + 1.7 * pad;
      return {B, pad, bar, w, h, W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Balken wächst aus der Mitte, der Kasten klappt nach rechts auf, die Zeilen schieben sich hinter dem Balken hervor
    draw(g, c, k, L, {ti}) {
      const u = c.u, x = c.M, y = c.M, {w, h, bar, pad} = L;
      const pb = EASE.out(seg(ti, 0, 0.3)), pw = EASE.inOut(seg(ti, 0.2, 0.65));
      if (pw > 0) {
        g.save();
        cpClip(g, x + bar, 0, (w - bar) * pw, L.H);
        cpPanel(g, c, x + bar, y, w - bar, h, [0, c.rad, c.rad, 0]);
        cpShadow(g, c, true);
        L.B.lines.forEach((ln, n) => {
          const p = EASE.out(seg(ti, 0.35 + 0.08 * n, 0.8 + 0.08 * n));
          cpText(g, ln, x + bar + pad, y + 0.85 * pad, {dx: -(1 - p) * 40 * u, alpha: p});
        });
        g.restore();
      }
      if (pb > 0) {
        cpShadow(g, c, !c.bgFill);
        const r = Math.min(c.rad, bar / 2);
        g.beginPath(); g.roundRect(x, y + h / 2 * (1 - pb), bar, h * pb, [r, 0, 0, r]);
        g.fillStyle = c.accent; g.fill();
      }
    },
  },

  pin: {label: 'Stecknadel', in: 1.1,
    layout(c, k) {
      const u = c.u, B = cpLines(c, k), R = 12 * u, pad = c.bgFill ? 16 * u : 0;
      const bw = B.w + 2 * pad, bh = B.h + 1.6 * pad, h = Math.max(bh, 3.3 * R);
      const px = c.M + 2.2 * R, bx = px + R + 14 * u;
      // Nadel senkrecht mittig zum Text; unter der Spitze Platz für die Welle
      return {B, R, pad, bw, bh, px, bx, by: c.M + (h - bh) / 2, cy: c.M + h / 2 - 0.65 * R,
        W: Math.ceil(bx + bw + c.M), H: Math.ceil(h + 2 * c.M + R)};
    },
    // Nadel fällt mit Aufprall herein, eine Welle läuft am Boden aus, der Name wächst nach rechts
    draw(g, c, k, L, {ti, hold}) {
      const u = c.u, {R, px, cy} = L, tip = cy + 2.3 * R;
      const ripple = p => {
        if (p <= 0 || p >= 1) return;
        const rx = R * (0.4 + 2 * p);
        g.beginPath(); g.ellipse(px, tip, rx, rx * 0.32, 0, 0, Math.PI * 2);
        g.globalAlpha = 1 - p; g.lineWidth = 2.5 * u; g.strokeStyle = c.accent; g.stroke(); g.globalAlpha = 1;
      };
      cpShadow(g, c, false);
      ripple(seg(ti, 0.4, 1.05));
      if (hold >= 0) ripple(cpPulse(hold));
      const pw = EASE.out(seg(ti, 0.3, 0.75));
      if (pw > 0) {
        g.save();
        cpClip(g, L.bx, 0, L.bw * pw, L.H);
        cpPanel(g, c, L.bx, L.by, L.bw, L.bh);
        cpShadow(g, c, true);
        L.B.lines.forEach((ln, n) => {
          const p = EASE.out(seg(ti, 0.4 + 0.08 * n, 0.85 + 0.08 * n));
          cpText(g, ln, L.bx + L.pad, L.by + 0.8 * L.pad, {dy: (1 - p) * 18 * u, alpha: p});
        });
        g.restore();
      }
      const pd = seg(ti, 0, 0.5);
      if (pd > 0) { cpShadow(g, c, true); cpPin(g, px, cy - (1 - EASE.bounce(pd)) * (tip + R), R, c.accent); }
    },
    live: h => { const p = cpPulse(h); return p > 0 && p < 1 ? p.toFixed(3) : ''; },
  },

  type: {label: 'Schreibmaschine',
    layout(c, k) {
      const u = c.u, B = cpLines(c, k), pad = 18 * u, n = [...k.big].length;
      // gleichmäßiges Tippen; lange Namen etwas schneller, damit die Einblendung nicht ewig dauert
      const pc = Math.min(0.065, 1.4 / Math.max(1, n)), t1 = 0.25 + n * pc;
      const w = B.w + 14 * u + 2 * pad, h = B.h + 1.7 * pad;
      return {B, pad, pc, t1, in: t1 + (k.sub ? 0.4 : 0.1), w, h, W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Kasten öffnet sich, der Name wird Buchstabe für Buchstabe getippt, danach blinkt der Cursor
    draw(g, c, k, L, {ti, hold}) {
      const u = c.u, x = c.M, y = c.M, tx = x + L.pad, ty = y + 0.85 * L.pad;
      const pb = EASE.out(seg(ti, 0, 0.22));
      if (pb <= 0) return;
      g.save();
      cpClip(g, x, 0, L.w * pb, L.H);
      cpPanel(g, c, x, y, L.w, L.h);
      cpShadow(g, c, true);
      const chars = [...k.big], shown = chars.slice(0, Math.round(seg(ti, 0.25, L.t1) * chars.length)).join('');
      let big = null;
      for (const ln of L.B.lines) {
        if (ln.id === 'tag') cpText(g, ln, tx, ty, {alpha: seg(ti, 0.1, 0.3)});
        else if (ln.id === 'sub') { const p = EASE.out(seg(ti, L.t1, L.t1 + 0.4)); cpText(g, ln, tx, ty, {alpha: p, dy: (1 - p) * 8 * u}); }
        else { big = ln; cpText(g, ln, tx, ty, {text: shown}); }
      }
      if (hold < 0 ? ti > 0.15 : Math.floor(hold / 0.5) % 2 === 0) {
        g.fillStyle = c.accent;
        g.fillRect(tx + cpWidth(big.font, shown) + 4 * u, ty + big.y - big.px * 0.74, 5 * u, big.px * 0.9);
      }
      g.restore();
    },
    live: h => String(Math.floor(h / 0.5) % 2),
  },

  summit: {label: 'Gipfel mit Höhe', in: 1.4,
    layout(c, k) {
      const u = c.u, B = cpLines(c, {...k, sub: ''}), pad = c.bgFill ? 18 * u : 0, iw = 50 * u, ih = 38 * u, gap = 18 * u;
      const fe = c.F(c.wght, 24 * u), fs = c.F(c.light, 22 * u);
      const ele = k.ele != null ? nf0.format(k.ele) + ' m' : '', rest = k.sub ? (ele ? ' · ' : '') + k.sub : '';
      const eleW = ele ? cpWidth(fe, ele) : 0, restW = rest ? cpWidth(fs, rest) : 0;
      const lineY = B.h + 12 * u, subY = lineY + 14 * u + 24 * u * 0.74, bh = ele || rest ? subY + 24 * u * 0.24 : lineY + 2 * u;
      const tw = Math.max(B.w, eleW + restW), w = 2 * pad + iw + gap + tw, h = Math.max(bh, ih) + 1.6 * pad;
      const per = MOUNTAIN.reduce((a, p, i) => { const q = MOUNTAIN[(i + 1) % MOUNTAIN.length]; return a + Math.hypot((q[0] - p[0]) * iw, (q[1] - p[1]) * ih); }, 0);
      return {B, pad, iw, ih, gap, fe, fs, rest, eleW, lineY, subY, bh, tw, w, h, per, sub: !!(ele || rest),
        W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Bergsilhouette zeichnet sich, eine Linie läuft unter dem Namen entlang, der Name steigt aus ihr auf, die Höhe zählt hoch
    draw(g, c, k, L, {ti}) {
      const u = c.u, x = c.M, y = c.M;
      const pf = EASE.out(seg(ti, 0, 0.3));
      if (pf > 0 && c.bgFill) { g.globalAlpha = pf; cpPanel(g, c, x, y, L.w, L.h); g.globalAlpha = 1; }
      const ix = x + L.pad, iy = y + (L.h - L.ih) / 2, pd = EASE.inOut(seg(ti, 0, 0.7));
      if (pd > 0) {
        g.beginPath();
        MOUNTAIN.forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](ix + a * L.iw, iy + b * L.ih));
        g.closePath();
        cpShadow(g, c, false);
        g.globalAlpha = seg(ti, 0.45, 0.9) * 0.35; g.fillStyle = c.accent; g.fill(); g.globalAlpha = 1;
        cpShadow(g, c, true);
        g.setLineDash([L.per * pd, L.per]); g.lineWidth = 3 * u; g.lineJoin = 'round'; g.strokeStyle = c.accent; g.stroke(); g.setLineDash([]);
      }
      const tx = ix + L.iw + L.gap, ty = y + (L.h - L.bh) / 2, ly = ty + L.lineY;
      const pl = EASE.inOut(seg(ti, 0.25, 0.8));
      if (pl > 0) { cpShadow(g, c, true); g.fillStyle = c.accent; g.fillRect(tx, ly - u, L.tw * pl, 2 * u); }
      g.save();
      cpClip(g, tx - 10 * u, 0, L.W, ly - 2 * u);
      cpShadow(g, c, true);
      const pn = EASE.out(seg(ti, 0.35, 0.85));
      for (const ln of L.B.lines) cpText(g, ln, tx, ty, {dy: (1 - pn) * L.lineY});
      g.restore();
      if (!L.sub) return;
      g.save();
      cpClip(g, tx - 10 * u, ly + 2 * u, L.W, L.H);
      cpShadow(g, c, true);
      const dy = -(1 - EASE.out(seg(ti, 0.45, 0.95))) * 34 * u, base = ty + L.subY + dy;
      if (k.ele != null) {
        // rechtsbündig in der Breite des Endwerts, damit der Rest der Zeile nicht wandert
        g.font = L.fe; g.fillStyle = c.accent; g.textAlign = 'right';
        g.fillText(nf0.format(Math.round(k.ele * EASE.out(seg(ti, 0.45, 1.35)))) + ' m', tx + L.eleW, base);
      }
      if (L.rest) { g.font = L.fs; g.fillStyle = c.textDim; g.textAlign = 'left'; g.fillText(L.rest, tx + L.eleW, base); }
      g.restore();
    },
  },

  count: {label: 'Zähler', in: 1.6,
    layout(c, k) {
      const u = c.u, N = (k.num ? 84 : 56) * u, pad = 18 * u;
      const fN = c.F(c.wght, N), fU = c.F(c.wght, N * 0.4), fT = c.F(c.wght, 18 * u), fS = c.F(c.light, 22 * u);
      let numW, cols = [], comW = 0;
      if (k.num) {
        // feste Spalte je Stelle, so breit wie deren Endziffer: die Zahl zappelt beim Zählen nicht
        // und steht am Ende ohne Lücken, auch bei schmalen Ziffern wie der 1
        cols = [...String(k.num.to).padStart(k.num.dec + 1, '0')].map(d => cpWidth(fN, d));
        comW = cpWidth(fN, ',');
        numW = cols.reduce((a, w) => a + w, 0) + (k.num.dec ? comW : 0);
      } else numW = cpWidth(fN, k.big);
      const unitW = k.unit ? 8 * u + cpWidth(fU, k.unit) : 0, ls = 2 * u + 'px';
      const cw = Math.max(numW + unitW, k.tag ? cpWidth(fT, k.tag, ls) : 0, k.sub ? cpWidth(fS, k.sub) : 0);
      let yy = 0;
      const tagY = k.tag ? (yy += 18 * u * 0.74) : 0;
      if (k.tag) yy += 14 * u;
      const numY = yy += N * 0.74;
      yy += N * (k.num ? 0.04 : 0.24);
      const barY = yy += 12 * u;
      yy += 4 * u;
      const subY = k.sub ? (yy += 14 * u + 22 * u * 0.74) : 0;
      if (k.sub) yy += 22 * u * 0.24;
      const w = cw + 2 * pad, h = yy + 1.7 * pad;
      return {N, pad, fN, fU, fT, fS, ls, cols, comW, numW, cw, tagY, numY, barY, subY, w, h, W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Ziffern rollen von 0 bis zum Kilometer, ein Balken läuft mit, am Ende ein kurzer Puls der Zahl
    draw(g, c, k, L, {ti}) {
      const u = c.u, x = c.M, y = c.M, tx = x + L.pad, ty = y + 0.85 * L.pad;
      const pb = EASE.out(seg(ti, 0, 0.3));
      if (pb <= 0) return;
      g.save();
      cpClip(g, x, 0, L.w * pb, L.H);
      cpPanel(g, c, x, y, L.w, L.h);
      cpShadow(g, c, true);
      if (k.tag) {
        const p = EASE.out(seg(ti, 0.1, 0.45));
        cpText(g, {font: L.fT, ls: L.ls, text: k.tag, color: c.accent, y: L.tagY}, tx, ty, {dx: -(1 - p) * 20 * u, alpha: p});
      }
      const pv = EASE.out(seg(ti, 0.15, 1.25)), punch = k.num ? 1 + 0.07 * Math.sin(Math.PI * seg(ti, 1.25, 1.5)) : 1;
      const cx = tx + L.numW / 2, cy = ty + L.numY - L.N * 0.37;
      g.save();
      g.translate(cx, cy); g.scale(punch, punch); g.translate(-cx, -cy);
      if (k.num) cpOdometer(g, c, L, k.num, k.num.to * pv, tx, ty + L.numY);
      else {
        cpClip(g, tx - 6 * u, ty, L.w, L.numY + L.N * 0.26);
        g.font = L.fN; g.fillStyle = c.text; g.textAlign = 'left';
        g.fillText(k.big, tx, ty + L.numY + (1 - EASE.out(seg(ti, 0.15, 0.7))) * L.N);
      }
      g.restore();
      if (k.unit) {
        const p = EASE.out(seg(ti, 0.9, 1.3));
        g.globalAlpha = p; g.font = L.fU; g.fillStyle = c.accent; g.textAlign = 'left';
        g.fillText(k.unit, tx + L.numW + 8 * u - (1 - p) * 12 * u, ty + L.numY);
        g.globalAlpha = 1;
      }
      cpShadow(g, c, false);
      g.fillStyle = rgba(c.text, 0.22); g.fillRect(tx, ty + L.barY, L.cw, 4 * u);
      g.fillStyle = c.accent; g.fillRect(tx, ty + L.barY, L.cw * pv, 4 * u);
      if (k.sub) {
        cpShadow(g, c, true);
        const p = EASE.out(seg(ti, 1.1, 1.6));
        cpText(g, {font: L.fS, text: k.sub, color: c.textDim, y: L.subY}, tx, ty, {alpha: p, dy: (1 - p) * 10 * u});
      }
      g.restore();
    },
  },

  stripe: {label: 'Streifen', in: 1.05,
    layout(c, k) {
      const u = c.u, pad = 16 * u, sk = 0.21, ls = 2 * u + 'px';
      const fT = c.F(c.wght, 18 * u), fB = c.F(c.wght, 46 * u), fS = c.F(c.wght, 21 * u);
      const x0 = 54 * u, tagH = k.tag ? 30 * u : 0, mainH = 46 * u * 0.98 + 1.3 * pad, subH = k.sub ? 34 * u : 0;
      const tagW = k.tag ? cpWidth(fT, k.tag, ls) + 24 * u : 0, mainW = cpWidth(fB, k.big) + 2 * pad, subW = k.sub ? cpWidth(fS, k.sub) + 24 * u : 0;
      const h = tagH + mainH + subH, w = Math.max(x0 + tagW, x0 + mainW, x0 + 26 * u + subW);
      return {sk, ls, fT, fB, fS, x0, tagH, mainH, subH, tagW, mainW, subW, pad, h, W: Math.ceil(w + sk * h + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // schräg wie die Laufansicht: Streifen schießen herein, dahinter klappen Name, Beschriftung und Zusatz auf
    draw(g, c, k, L, {ti}) {
      const u = c.u, my = L.tagH, sy = my + L.mainH;
      g.translate(c.M, c.M);
      g.transform(1, 0, -L.sk, 1, L.sk * L.h, 0);
      cpShadow(g, c, true);
      for (let j = 0; j < 4; j++) {
        const p = EASE.out(seg(ti, 0.05 * j, 0.05 * j + 0.35));
        if (p <= 0) continue;
        g.globalAlpha = p; g.fillStyle = c.accent;
        g.fillRect(j * 12 * u - (1 - p) * 120 * u, my, 6 * u, L.mainH);
      }
      g.globalAlpha = 1;
      const box = (p, bx, by, bw, bh, fill, fn) => {
        if (p <= 0) return;
        g.save();
        cpClip(g, bx, by - 2 * u, bw * p, bh + 4 * u);
        if (fill) { g.fillStyle = fill; g.fillRect(bx, by, bw, bh); }
        fn();
        g.restore();
      };
      box(EASE.out(seg(ti, 0.15, 0.55)), L.x0, my, L.mainW, L.mainH, null, () => {
        cpShadow(g, c, false);
        if (c.bgFill) { g.fillStyle = c.bgFill; g.fillRect(L.x0, my, L.mainW, L.mainH); }
        cpShadow(g, c, true);
        g.font = L.fB; g.fillStyle = c.text; g.textAlign = 'left';
        g.fillText(k.big, L.x0 + L.pad - (1 - EASE.out(seg(ti, 0.3, 0.75))) * 50 * u, my + 0.65 * L.pad + 46 * u * 0.74);
      });
      if (k.tag) box(EASE.out(seg(ti, 0.4, 0.75)), L.x0, 0, L.tagW, L.tagH, c.accent, () => {
        g.font = L.fT; g.letterSpacing = L.ls; g.fillStyle = c.text; g.textAlign = 'left';
        g.fillText(k.tag, L.x0 + 12 * u, 22 * u); g.letterSpacing = '0px';
      });
      if (k.sub) box(EASE.out(seg(ti, 0.5, 0.9)), L.x0 + 26 * u, sy, L.subW, L.subH, c.text, () => {
        g.font = L.fS; g.fillStyle = c.bgCol; g.textAlign = 'left';
        g.fillText(k.sub, L.x0 + 38 * u, sy + 24 * u);
      });
    },
  },

  sign: {label: 'Schild', in: 1.05,
    layout(c, k) {
      const u = c.u, pad = 22 * u, N = (k.num ? 76 : 46) * u, ls = 2 * u + 'px';
      const fT = c.F(c.wght, 18 * u), fB = c.F(c.wght, N), fS = c.F(c.light, 22 * u);
      // Kilometer ohne Beschriftung: „KM“ klein über der Zahl
      const tag = k.tag || k.unit.toUpperCase(), tagW = tag ? cpWidth(fT, tag, ls) : 0;
      const big = k.value ?? k.big, sw = Math.max(cpWidth(fB, big), tagW) + 2 * pad;
      const tagY = tag ? 0.8 * pad + 18 * u * 0.74 : 0, bigY = (tag ? tagY + 12 * u : 0.8 * pad) + N * 0.74;
      const sh = bigY + N * (k.num ? 0.04 : 0.24) + 0.9 * pad, ex = 0.08 * sh;
      const pw = k.sub ? cpWidth(fS, k.sub) + 32 * u : 0, ph = 22 * u * 1.9;
      return {pad, N, ls, fT, fB, fS, tag, big, sw, sh, tagY, bigY, ex, pw, ph, W: Math.ceil(sw + pw + 2 * c.M), H: Math.ceil(sh + 2 * ex + 2 * c.M)};
    },
    // Schild klappt auf und federt nach, ein Glanz läuft darüber, der Zusatz schiebt sich dahinter hervor
    draw(g, c, k, L, {ti}) {
      const u = c.u, x = c.M, y = c.M + L.ex, cx = x + L.sw / 2, cy = y + L.sh / 2, rad = Math.min(c.rad, 16 * u);
      if (k.sub) {
        const p = EASE.out(seg(ti, 0.45, 0.9));
        if (p > 0) {
          g.save();
          cpClip(g, cx, 0, L.W, L.H);
          const px = x + L.sw - (1 - p) * (L.pw + 20 * u), py = cy - L.ph / 2;
          cpPanel(g, c, px - 20 * u, py, L.pw + 20 * u, L.ph, [0, rad, rad, 0]);
          cpShadow(g, c, true);
          g.font = L.fS; g.fillStyle = c.text; g.textAlign = 'left';
          g.fillText(k.sub, px + 16 * u, cy + 22 * u * 0.36);
          g.restore();
        }
      }
      const pf = seg(ti, 0, 0.55);
      if (pf <= 0) return;
      g.save();
      g.translate(cx, cy); g.scale(1, Math.max(0.001, EASE.back(pf))); g.translate(-cx, -cy);
      cpShadow(g, c, true);
      g.beginPath(); g.roundRect(x, y, L.sw, L.sh, rad); g.fillStyle = c.accent; g.fill();
      cpShadow(g, c, false);
      g.beginPath(); g.roundRect(x + 6 * u, y + 6 * u, L.sw - 12 * u, L.sh - 12 * u, Math.max(0, rad - 6 * u));
      g.lineWidth = 2.5 * u; g.strokeStyle = c.text; g.stroke();
      g.fillStyle = c.text; g.textAlign = 'center';
      if (L.tag) { g.font = L.fT; g.letterSpacing = L.ls; g.fillText(L.tag, cx, y + L.tagY); g.letterSpacing = '0px'; }
      g.font = L.fB; g.fillText(L.big, cx, y + L.bigY);
      const ps = seg(ti, 0.55, 1);
      if (ps > 0 && ps < 1) {
        g.beginPath(); g.roundRect(x, y, L.sw, L.sh, rad); g.clip();
        const bx = x - 0.4 * L.sw + ps * 1.8 * L.sw, bw = 0.22 * L.sw, sl = 0.3 * L.sh;
        g.beginPath(); g.moveTo(bx + sl, y); g.lineTo(bx + sl + bw, y); g.lineTo(bx + bw - sl, y + L.sh); g.lineTo(bx - sl, y + L.sh); g.closePath();
        g.globalAlpha = 0.35 * Math.sin(Math.PI * ps); g.fillStyle = '#ffffff'; g.fill();
      }
      g.restore();
    },
  },

  shoe: {label: 'Laufschuh', in: 1.3,
    layout(c, k) {
      const u = c.u, B = cpLines(c, k, k.num ? 60 : 44), pad = c.bgFill ? 18 * u : 6 * u, SL = 150 * u;
      const bw = B.w + 2 * pad, bh = B.h + 1.7 * pad, cw = Math.max(bw, SL), top = 0.45 * SL;
      const bx = c.M + (cw - bw) / 2, by = c.M + top;
      // Schuh mittig über dem Wert, die Sohle auf dessen Unterkante; rechts Platz für den Absprung
      return {B, pad, SL, bw, bh, bx, by, hx: c.M + (cw - SL) / 2, gy: by + bh,
        W: Math.ceil(cw + 2 * c.M + 0.4 * SL), H: Math.ceil(top + bh + 2 * c.M + 12 * u)};
    },
    // Schuh setzt mit der Ferse auf, rollt ab und stößt sich über die Spitze ab; dabei springt der Wert hervor
    draw(g, c, k, L, {ti}) {
      const u = c.u, {SL, hx, gy} = L;
      const pv = seg(ti, 0.6, 1.05);
      if (pv > 0) {
        const s = 0.55 + 0.45 * EASE.back(pv), cx = L.bx + L.bw / 2, cy = L.by + L.bh, a = Math.min(1, pv * 2.5);
        g.save();
        g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy);
        g.globalAlpha = a;
        cpPanel(g, c, L.bx, L.by, L.bw, L.bh);
        cpShadow(g, c, true);
        for (const ln of L.B.lines) cpText(g, ln, L.bx + L.pad, L.by + 0.85 * L.pad, {alpha: a});
        g.restore();
      }
      // Abdruck der Sohle, bis der Wert ihn ablöst
      const pa = seg(ti, 0.42, 0.5) * (1 - seg(ti, 0.62, 0.95));
      if (pa > 0) {
        cpShadow(g, c, false);
        g.globalAlpha = 0.4 * pa; g.fillStyle = c.accent;
        g.beginPath(); g.ellipse(hx + SL / 2, gy, SL * 0.5, 5 * u, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      }
      cpDust(g, c, hx, gy, seg(ti, 0.3, 0.6), -0.3);
      cpDust(g, c, hx + SL, gy, seg(ti, 0.44, 0.74), 0.3);
      const fall = EASE.inOut(seg(ti, 0, 0.3)), roll = EASE.out(seg(ti, 0.3, 0.44)), lift = seg(ti, 0.58, 0.82), off = EASE.inOut(seg(ti, 0.74, 1.1));
      if (off >= 1 || ti <= 0) return;
      g.save();
      g.globalAlpha = Math.min(1, ti * 5) * (1 - off);
      if (lift > 0) {
        // Abstoßen: um die Spitze kippen, dann nach rechts oben davon
        g.translate(hx + SL + off * 70 * u, gy - off * 0.6 * SL);
        g.rotate(0.6 * EASE.inOut(lift) + 0.25 * off);
        g.translate(-SL, 0);
      } else {
        // Aufsetzen auf der Ferse, die Spitze noch oben; beim Abrollen kurz gestaucht
        const squash = 1 - 0.07 * Math.sin(Math.PI * seg(ti, 0.42, 0.56));
        g.translate(hx - (1 - fall) * 60 * u, gy - (1 - fall) * 0.5 * SL);
        g.rotate(-0.4 * (1 - roll));
        g.scale(1 / squash, squash);
      }
      cpShadow(g, c, true);
      cpShoe(g, c, SL);
      g.restore();
    },
  },

  wheel: {label: 'Laufrad', in: 1.25,
    layout(c, k) {
      const u = c.u, B = cpLines(c, k), pad = c.bgFill ? 18 * u : 4 * u, R = 28 * u, gap = 18 * u;
      const ih = Math.max(B.h + 12 * u, 2 * R + 3 * u), w = 2 * pad + B.w + gap + 2 * R, h = ih + 1.7 * pad;
      const track = c.M + 0.85 * pad + ih;
      // Text steht auf der Spur, das Rad rollt von links bis rechts neben den Text
      return {B, pad, R, w, h, track, ty: track - 12 * u - B.h, cy: track - 2 * u - R,
        x0: c.M + pad + R, x1: c.M + pad + B.w + gap + R, W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Ein Rad rollt herein, zieht die Spur und gibt dahinter Ort oder Kilometer frei
    draw(g, c, k, L, {ti}) {
      if (ti <= 0) return;
      const u = c.u, x = c.M, y = c.M, p = seg(ti, 0, 1.15), cx = L.x0 + (L.x1 - L.x0) * EASE.out(p);
      g.save();
      cpClip(g, x, 0, cx + L.R + L.pad - x, L.H);
      cpPanel(g, c, x, y, L.w, L.h);
      g.restore();
      cpShadow(g, c, true);
      g.fillStyle = c.accent; g.fillRect(x + L.pad, L.track - 1.5 * u, cx - x - L.pad, 3 * u);
      g.save();
      cpClip(g, x, 0, cx - 0.6 * L.R - x, L.H);
      L.B.lines.forEach((ln, n) => {
        const q = EASE.out(seg(ti, 0.15 + 0.1 * n, 0.75 + 0.1 * n));
        cpText(g, ln, x + L.pad, L.ty, {dy: (1 - q) * 14 * u});
      });
      g.restore();
      g.globalAlpha = Math.min(1, ti * 6);
      cpShadow(g, c, true);
      cpWheel(g, c, cx, L.cy, L.R, (cx - L.x0) / L.R);
      g.globalAlpha = 1;
    },
  },

  post: {label: 'Wegweiser', in: 1.45,
    layout(c, k) {
      const u = c.u, pad = 18 * u, ls = 2 * u + 'px', N = (k.num ? 60 : 42) * u;
      const fT = c.F(c.wght, 17 * u), fB = c.F(c.wght, N), fS = c.F(c.light, 22 * u);
      const tagW = k.tag ? cpWidth(fT, k.tag, ls) : 0, tagY = k.tag ? 0.75 * pad + 17 * u * 0.74 : 0;
      const bigY = (k.tag ? tagY + 8 * u : 0.75 * pad) + N * 0.74, sh = bigY + N * (k.num ? 0.06 : 0.24) + 0.7 * pad;
      const sw = Math.max(cpWidth(fB, k.big), tagW) + 2 * pad + 0.4 * sh;
      const subH = k.sub ? 22 * u * 1.9 : 0, subW = k.sub ? cpWidth(fS, k.sub) + 2 * pad + 0.4 * subH : 0;
      const pw = 10 * u, px = c.M + 8 * u, sx = px + pw / 2, sy = c.M + 16 * u, s2y = sy + sh + 10 * u;
      const ground = (k.sub ? s2y + subH : sy + sh) + 30 * u;
      return {pad, ls, fT, fB, fS, tagY, bigY, sh, sw, subH, subW, pw, px, sx, sy, s2y, ground,
        W: Math.ceil(sx + Math.max(sw, subW) + c.M), H: Math.ceil(ground + c.M)};
    },
    // Pfosten wächst aus dem Boden, die Schilder klappen herunter und pendeln aus
    draw(g, c, k, L, {ti}) {
      const u = c.u, rad = Math.min(c.rad, 8 * u), pp = EASE.out(seg(ti, 0, 0.35));
      if (pp <= 0) return;
      cpShadow(g, c, true);
      const top = L.ground - (L.ground - L.sy + 8 * u) * pp;
      g.fillStyle = c.text;
      g.beginPath(); g.roundRect(L.px, top, L.pw, L.ground - top, [L.pw / 2, L.pw / 2, 0, 0]); g.fill();
      g.fillRect(L.px - 10 * u, L.ground - 3 * u, L.pw + 20 * u, 3 * u);
      const board = (t0, by, w, h, a0, fill, fn) => {
        const p = seg(ti, t0, t0 + 1);
        if (p <= 0) return;
        g.save();
        // schwingt wie eine Tür am Pfosten auf; abgewandt etwas dunkler
        const sx = Math.max(0.001, Math.cos(cpSwing(p, a0)));
        g.translate(L.sx, 0); g.scale(sx, 1); g.translate(-L.sx, 0);
        cpShadow(g, c, true);
        cpArrow(g, L.sx, by, w, h, 0.4 * h, rad); g.fillStyle = fill; g.fill();
        cpShadow(g, c, false);
        fn();
        if (sx < 1) { cpArrow(g, L.sx, by, w, h, 0.4 * h, rad); g.fillStyle = `rgba(0,0,0,${0.45 * (1 - sx)})`; g.fill(); }
        // Schraube am Pfosten
        g.beginPath(); g.arc(L.sx + 3 * u, by + h / 2, 3 * u, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,.35)'; g.fill();
        g.restore();
      };
      board(0.25, L.sy, L.sw, L.sh, Math.PI / 2, c.accent, () => {
        g.fillStyle = c.text; g.textAlign = 'left';
        if (k.tag) { g.font = L.fT; g.letterSpacing = L.ls; g.fillText(k.tag, L.sx + L.pad, L.sy + L.tagY); g.letterSpacing = '0px'; }
        g.font = L.fB; g.fillText(k.big, L.sx + L.pad, L.sy + L.bigY);
      });
      if (k.sub) board(0.42, L.s2y, L.subW, L.subH, Math.PI / 2, c.bgFill || rgba(c.bgCol, 0.8), () => {
        g.font = L.fS; g.fillStyle = c.text; g.textAlign = 'left';
        g.fillText(k.sub, L.sx + L.pad, L.s2y + L.subH / 2 + 22 * u * 0.36);
      });
    },
  },

  flap: {label: 'Fallblatt',
    layout(c, k) {
      const text = k.num ? k.value : k.big.toUpperCase(), chars = [...text];
      // lange Namen kleiner, damit die Tafel nicht übers halbe Bild reicht
      const u = c.u, pad = c.bgFill ? 16 * u : 0, px = (k.num ? 64 : 42 * Math.min(1, Math.max(0.7, 16 / chars.length))) * u, ls = 2 * u + 'px';
      const fN = c.F(c.wght, px), fT = c.F(c.wght, 18 * u), fS = c.F(c.light, 22 * u), fU = c.F(c.wght, px * 0.42);
      // gleich breite Zellen wie auf der Anzeigetafel
      const cw = Math.ceil(Math.max(...chars.map(ch => cpWidth(fN, ch)), cpWidth(fN, '0')) + 12 * u), ch = Math.round(px * 1.25), gap = 4 * u;
      const fd = 0.065, flaps = cpFlaps(text, 0.15, Math.min(0.06, 0.9 / chars.length));
      const done = Math.max(...flaps.map(f => f.t0 + (f.seq.length - 1) * fd));
      const unitW = k.num ? 10 * u + cpWidth(fU, k.unit) : 0, rowW = chars.length * (cw + gap) - gap + unitW;
      const tagH = k.tag ? 18 * u * 0.74 + 12 * u : 0, subY = tagH + ch + 12 * u + 22 * u * 0.74;
      const w = Math.max(rowW, k.tag ? cpWidth(fT, k.tag, ls) : 0, k.sub ? cpWidth(fS, k.sub) : 0) + 2 * pad;
      const h = (k.sub ? subY + 22 * u * 0.24 : tagH + ch) + 2 * pad;
      return {pad, px, fN, fT, fS, fU, ls, flaps, cw, ch, gap, fd, done, r: Math.min(c.rad, 6 * u), cell: rgba(c.bgCol, 0.92),
        tagH, subY, rowW, w, h, in: done + (k.sub ? 0.45 : 0.25), W: Math.ceil(w + 2 * c.M), H: Math.ceil(h + 2 * c.M)};
    },
    // Anzeigetafel: jede Stelle blättert durch einige Zeichen, bis Ort oder Kilometer stehen
    draw(g, c, k, L, {ti}) {
      const u = c.u, x = c.M + L.pad, y = c.M + L.pad, pa = EASE.out(seg(ti, 0, 0.25));
      if (pa <= 0) return;
      g.globalAlpha = pa;
      cpPanel(g, c, c.M, c.M, L.w, L.h);
      cpShadow(g, c, true);
      if (k.tag) {
        g.font = L.fT; g.letterSpacing = L.ls; g.fillStyle = c.accent; g.textAlign = 'left';
        g.fillText(k.tag, x, y + 18 * u * 0.74); g.letterSpacing = '0px';
      }
      const cy = y + L.tagH;
      L.flaps.forEach((f, i) => cpFlap(g, c, L, f, x + i * (L.cw + L.gap), cy, ti));
      cpShadow(g, c, true);
      if (k.num) {
        const p = EASE.out(seg(ti, L.done - 0.1, L.done + 0.2));
        g.globalAlpha = pa * p; g.font = L.fU; g.fillStyle = c.accent; g.textAlign = 'left';
        g.fillText(k.unit, x + L.rowW - cpWidth(L.fU, k.unit) - (1 - p) * 10 * u, cy + L.ch / 2 + L.px * 0.36);
      }
      if (k.sub) {
        const p = EASE.out(seg(ti, L.done, L.done + 0.4));
        cpText(g, {font: L.fS, text: k.sub, color: c.textDim, y: L.subY}, x, y, {alpha: pa * p, dy: (1 - p) * 8 * u});
      }
      g.globalAlpha = 1;
    },
  },
};

// ---------- Bedienelemente ----------
const cpAnimOpts = def => Object.entries(CP_ANIMS).map(([id, a]) => `<option value="${id}"${id === def ? ' selected' : ''}>${a.label}</option>`).join('');
$('cpAnimPlace').innerHTML = cpAnimOpts('slide');
$('cpAnimKm').innerHTML = cpAnimOpts('sign');
const cpChecks = (pre, on) => CP_EXTRAS.map(f => `<label><input type="checkbox" id="${pre}${f.id}"${on.includes(f.id) ? ' checked' : ''}>${bySport(f).label}</label>`).join('');
$('cpChecksPlace').innerHTML = cpChecks('cpp_', ['dist']);
$('cpChecksKm').innerHTML = cpChecks('cpk_', ['moving']);

// Gestaltung je Sportart merken; Punkte und Beschriftung gehören zur Tour und stehen nur in der Session
const CP_SAVED = ['cpKind', 'cpAnimPlace', 'cpAnimKm', 'cpDur', 'cpOut', ...CP_EXTRAS.flatMap(f => ['cpp_' + f.id, 'cpk_' + f.id])];
const CP_TEXTS = ['cpAt', 'cpLabel'];
const CP_DEFAULTS = defaultsOf(CP_SAVED);
const CP_SPORT = {ride: {}, run: {cpKind: 'km', cpAnimPlace: 'stripe', cpAnimKm: 'count', cpk_last: true},
  hike: {cpAnimPlace: 'summit', cpp_ele: true}};
const cpStore = () => sportKey('sectionviewer.caption');
const cpSettings = () => Object.fromEntries(CP_SAVED.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
function cpLoadStored() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(cpStore())); } catch {}
  ovApply({...CP_DEFAULTS, ...CP_SPORT[state.sport]}, CP_SAVED);
  if (saved && typeof saved === 'object') ovApply(saved, CP_SAVED);
}
cpLoadStored();
function cpSportChanged(design) {
  for (const f of CP_EXTRAS) for (const pre of ['cpp_', 'cpk_']) $(pre + f.id).nextSibling.textContent = bySport(f).label;
  if (design) cpLoadStored();
}

const cp = {cfg: null, rows: [], raf: 0, play: 0, busy: false, cancel: false, fonts: new Set(), placeRun: 0};

// Eigene Liste oder, wenn leer, die Punkte der Tabelle: Standard-Abschnitte, Wettkampf-Marken (wenn angehakt) und eigene Punkte
function cpPoints() {
  const own = $('cpAt').value.trim();
  return own ? parseCustom(own).out.sort((a, b) => a.dist - b.dist) : state.rows.filter(r => !r.end);
}

function cpConfig(r) {
  const T = state.track, s = +$('ovSize').value, u = s * ovNum('ovScale', 100, 50, 300) / 100;
  const fam = $('ovFont').value, font = ovFontStack(fam), wv = $('ovWeight').value, wght = +wv.replace('c', '');
  // wie im Overlay: schmale Schnitte gibt es nur bei Open Sans, die Breite muss im font-Kürzel stehen
  const st = wv[0] === 'c' && fam === 'Open Sans' ? 'condensed ' : '';
  const kind = $('cpKind').value, text = $('ovText').value;
  const c = {
    r0: r, s, u, fam, kind, M: 18 * s, wght, light: wght >= 700 ? 600 : wght >= 500 ? 400 : wght,
    F: (w, px) => `${st}${w} ${px}px ${font}`,
    accent: $('ovAccent').value, text, textDim: rgba(text, 0.85), bgCol: $('ovBgCol').value,
    bgFill: $('ovBox').checked ? rgba($('ovBgCol').value, ovNum('ovBgAlpha', 55, 0, 100) / 100) : null,
    rad: ovNum('ovRadius', 14, 0, 60) * s, shadow: $('ovShadow').checked, upper: $('ovUpper').checked,
    fps: +$('ovFps').value, scope: multi() ? $('ovScope').value : 'tour',
  };
  c.anim = CP_ANIMS[$(kind === 'km' ? 'cpAnimKm' : 'cpAnimPlace').value] || CP_ANIMS.slide;
  const has = {ele: T.hasEle, time: !!T.t}, pre = kind === 'km' ? 'cpk_' : 'cpp_';
  const sub = CP_EXTRAS.filter(f => $(pre + f.id).checked && (!f.need || has[f.need])).map(f => bySport(f).val(r, c)).filter(Boolean).join(' · ');
  const label = $('cpLabel').value.trim(), place = placeOf(r);
  const k = c.k = {tag: '', big: '', sub: c.upper ? sub.toUpperCase() : sub, num: null, unit: '', ele: T.hasEle && r.ele != null ? Math.round(r.ele) : null};
  if (kind === 'km') {
    // ganze Kilometer ohne, alles andere mit einer Nachkommastelle; Halbmarathon und Marathon beschriftet
    const km = cpDist(r, c) / 1000, dec = Math.abs(km - Math.round(km)) < 0.05 ? 0 : 1, to = Math.round(km * 10 ** dec);
    const race = isRun() && c.scope !== 'stage' && RACE_MARKS.find(([m]) => m > 20000 && Math.abs(r.dist - m) < 150);
    // value: nur die Zahl, für Zähler und Schild, die die Einheit selbst setzen
    Object.assign(k, {num: {to, dec}, value: cpNum(to, dec), big: cpNum(to, dec) + ' km', unit: 'km', tag: label || (race ? race[1] : '')});
  } else {
    // ohne Ortsnamen steht die Beschriftung oder der Kilometer an seiner Stelle
    Object.assign(k, {big: place || label || 'km ' + fmtKm(cpDist(r, c), 1), tag: place ? label : ''});
  }
  k.tag = k.tag.toUpperCase();
  c.L = c.anim.layout(c, k);
  c.IN = c.L.in ?? c.anim.in;
  c.OUT = $('cpOut').checked ? 0.6 : 0;
  c.dur = Math.max(ovNum('cpDur', 5, 1, 60), Math.ceil((c.IN + c.OUT + 0.5) * 2) / 2);
  c.frames = Math.max(1, Math.round(c.dur * c.fps));
  return c;
}

// Ausblenden spielt die Einblendung schneller rückwärts
function cpPhase(c, t) {
  if (c.OUT && t > c.dur - c.OUT) return {ti: c.IN * cpClamp((c.dur - t) / c.OUT), hold: -1};
  return {ti: Math.min(t, c.IN), hold: t >= c.IN ? t - c.IN : -1};
}
// Gleiche Schlüssel = gleiches Bild; stehende Bilder werden beim Export nur einmal gerendert
function cpKey(c, t) {
  const {ti, hold} = cpPhase(c, t);
  return ti.toFixed(4) + '|' + (hold >= 0 && c.anim.live ? c.anim.live(hold) : '');
}
function cpDraw(cv, c, t) {
  cv.width = c.L.W; cv.height = c.L.H;
  const g = cv.getContext('2d');
  g.lineCap = 'round';
  c.anim.draw(g, c, c.k, c.L, cpPhase(c, t));
}

// Lädt die Schriftschnitte für alle Texte; true, wenn dabei etwas neu geladen wurde
async function cpFonts(list) {
  let fresh = false;
  for (const c of list) {
    const text = '0123456789,· km' + FLAP_POOL.a + [c.k.tag, c.k.big, c.k.big.toUpperCase(), c.k.sub, c.L.rest || ''].join('');
    for (const spec of [c.F(c.wght, 40), c.F(c.light, 40)]) {
      const id = spec + '|' + text;
      if (cp.fonts.has(id)) continue;
      try { await document.fonts.load(spec, text); } catch {}
      cp.fonts.add(id);
      fresh = true;
    }
  }
  return fresh;
}

function cpRender() {
  const c = cp.cfg, cv = $('cpCanvas');
  if (!c) { cv.width = 300; cv.height = 40; cv.style.width = ''; $('cpTime').textContent = ''; return; }
  const t = Math.min(+$('cpSlider').value, c.dur - 1 / c.fps);
  cpDraw(cv, c, t);
  // Vorschau in 1080p-Größe, auch wenn für 4K gerendert wird
  cv.style.width = c.L.W / c.s + 'px';
  $('cpTime').textContent = t.toFixed(1).replace('.', ',') + ' s';
}

function cpUpdate() {
  cp.raf = 0;
  const T = state.track;
  if (!T) return;
  const km = $('cpKind').value === 'km', has = {ele: T.hasEle, time: !!T.t};
  $('cpAnimPlaceWrap').hidden = $('cpChecksPlace').hidden = km;
  $('cpAnimKmWrap').hidden = $('cpChecksKm').hidden = !km;
  $('cpLabel').placeholder = km ? 'optional, z. B. Halbmarathon' : 'optional, z. B. Gipfel';
  for (const f of CP_EXTRAS) for (const pre of ['cpp_', 'cpk_']) $(pre + f.id).disabled = !!f.need && !has[f.need];
  const rows = cp.rows = cpPoints(), sel = $('cpPick');
  const opts = rows.map((r, n) => `<option value="${n}">${esc(r.label + (placeOf(r) ? ' · ' + placeOf(r) : ''))}</option>`).join('');
  if (sel.innerHTML !== opts) { const v = +sel.value || 0; sel.innerHTML = opts; sel.value = String(Math.min(v, Math.max(0, rows.length - 1))); }
  sel.disabled = rows.length < 2;
  const r = rows[+sel.value] || rows[0];
  const place = $('cpPlace');
  place.disabled = !r || km || !placeKey(r);
  if (place !== document.activeElement) place.value = r && !km ? placeOf(r) : '';
  $('cpFetch').hidden = !cp.placeRun && !(T.hasGps && !km && rows.some(x => placeKey(x) && !placeOf(x)));
  if (!r) {
    cp.cfg = null;
    $('cpInfo').textContent = 'Keine Punkte: Standard-Abschnitte wählen oder unter „Punkte“ eintragen, z. B. ' + (isRun() ? '10 21,1 30 42,2' : '12,5 @14:35') + '.';
    cpRender();
    return;
  }
  const c = cp.cfg = cpConfig(r), slider = $('cpSlider');
  slider.max = c.dur;
  if (+slider.value > c.dur) slider.value = c.dur;
  const missing = !km && rows.filter(x => !placeOf(x)).length;
  $('cpInfo').textContent = `${r.label}` + (multi() ? ` (Tag ${r.stage})` : '') + ` · ${c.L.W} × ${c.L.H} px · ${nf0.format(c.frames)} Bilder (${nf1.format(c.dur)} s, Einblenden ${nf1.format(c.IN)} s)` +
    (rows.length > 1 ? ` · ${rows.length} Punkte` : '') + (missing ? ` · ${missing} ohne Ortsnamen` : '') +
    (fontAvailable(c.fam) ? '' : ` · ${c.fam} nicht verfügbar – Ersatzschrift wird verwendet`);
  cpFonts([c]).then(fresh => { if (fresh && cp.cfg === c) cpRefresh(); });
  cpRender();
}
function cpRefresh() {
  if (!state.track) return;
  try { localStorage.setItem(cpStore(), JSON.stringify(cpSettings())); } catch {}
  if (!cp.raf) cp.raf = requestAnimationFrame(cpUpdate);
}
$('cpCard').addEventListener('input', ev => {
  const id = ev.target.id;
  if (id === 'cpSlider') { cpRender(); return; }
  if (id === 'cpPlace') {
    const r = cp.rows[+$('cpPick').value] || cp.rows[0], key = r && placeKey(r);
    if (key) { setPlace(key, ev.target.value.trim()); ovRefresh(); }
  }
  cpRefresh();
});

$('cpPlay').addEventListener('click', () => {
  const btn = $('cpPlay'), slider = $('cpSlider');
  if (cp.play) { cancelAnimationFrame(cp.play); cp.play = 0; btn.textContent = '▶'; return; }
  const c = cp.cfg;
  if (!c) return;
  // läuft in Schleife, bis angehalten wird
  let t0 = performance.now() - (+slider.value >= c.dur - 0.05 ? 0 : +slider.value) * 1000;
  btn.textContent = '❚❚';
  const tick = now => {
    const cur = cp.cfg;
    if (!cur) { cp.play = 0; btn.textContent = '▶'; return; }
    let tau = (now - t0) / 1000;
    if (tau >= cur.dur) { t0 = now; tau = 0; }
    slider.value = tau;
    cpRender();
    cp.play = requestAnimationFrame(tick);
  };
  cp.play = requestAnimationFrame(tick);
});

// Holt die fehlenden Ortsnamen der Einblendungs-Punkte; sie landen wie alle Orte in der gemeinsamen Liste
$('cpFetch').addEventListener('click', async ev => {
  const btn = ev.currentTarget, prog = $('cpProg');
  if (cp.placeRun) { cp.placeRun = 0; return; }
  const todo = [...new Set(cp.rows.filter(r => placeKey(r) && !placeOf(r)).map(placeKey))];
  if (!todo.length) return;
  const run = cp.placeRun = Date.now(), label = btn.textContent;
  btn.textContent = 'Abbrechen';
  let found = 0;
  try {
    for (const [n, key] of todo.entries()) {
      prog.textContent = `Ort ${n + 1} von ${todo.length} …`;
      const name = await fetchPlace(key);
      if (cp.placeRun !== run) break;
      if (name && !(key in places)) { setPlace(key, name); found++; ovRefresh(); dcRefresh(); }
    }
    prog.textContent = cp.placeRun !== run ? 'Abgebrochen.' : `${found} von ${todo.length} Orten gefunden.`;
  } catch (e) {
    console.error(e);
    prog.textContent = 'Ortsabfrage fehlgeschlagen (offline oder Dienst nicht erreichbar).';
  } finally {
    if (cp.placeRun === run) cp.placeRun = 0;
    btn.textContent = label;
    cpRefresh();
  }
});

// ---------- Export ----------
const cpName = c => (c.kind === 'km' ? 'einblendung_km' : 'einblendung_ort_km') + (c.r0.dist / 1000).toFixed(1).replace('.', '-');
// Jede Einblendung in einen eigenen Ordner des ZIP; Einblendungen sind kurz, daher ohne Aufteilen auf mehrere Dateien
async function cpExport(btn, list, zipName) {
  const prog = $('cpProg');
  if (cp.busy) { if (cp.busy === btn) cp.cancel = true; return; }
  cp.busy = btn; cp.cancel = false;
  const label = btn.textContent;
  btn.textContent = 'Abbrechen';
  try {
    await cpFonts(list.map(x => x.c));
    const cv = document.createElement('canvas'), files = [];
    let total = 0;
    for (const [n, {c, base}] of list.entries()) {
      const pre = list.length > 1 ? `Punkt ${n + 1} von ${list.length} · ` : '';
      let last = null, bytes = null;
      for (let f = 0; f < c.frames && !cp.cancel; f++) {
        const t = f / c.fps, key = cpKey(c, t);
        if (key !== last) {
          cpDraw(cv, c, t);
          bytes = new Uint8Array(await (await toPng(cv)).arrayBuffer());
          last = key;
        } else if (f % 50 === 0) await new Promise(res => setTimeout(res));
        total += bytes.length;
        if (total > 3.5e9) throw new Error('Zu groß für ein ZIP – bitte weniger Punkte auf einmal speichern.');
        files.push({name: `${base}/${base}_${String(f).padStart(5, '0')}.png`, bytes});
        if (f % 10 === 0) prog.textContent = `${pre}Bild ${f + 1} von ${c.frames} …`;
      }
    }
    if (cp.cancel) { prog.textContent = 'Abgebrochen.'; return; }
    prog.textContent = 'ZIP wird erstellt …';
    await new Promise(res => setTimeout(res));
    download(makeZip(files), zipName);
    prog.textContent = (list.length > 1 ? `${list.length} Einblendungen, ` : '') + `${nf0.format(files.length)} Bilder gespeichert (${nf0.format(total / 1048576)} MB).`;
  } catch (e) {
    console.error(e);
    prog.textContent = e.message || 'Export fehlgeschlagen.';
  } finally {
    cp.busy = false;
    btn.textContent = label;
  }
}
$('cpZip').addEventListener('click', ev => {
  const c = cp.cfg;
  if (c) cpExport(ev.currentTarget, [{c, base: cpName(c)}], cpName(c) + '.zip');
});
$('cpAll').addEventListener('click', ev => {
  if (cp.busy) { cpExport(ev.currentTarget, []); return; }
  if (!cp.rows.length) return;
  const list = cp.rows.map((r, n) => { const c = cpConfig(r); return {c, base: pad2(n + 1) + '_' + cpName(c)}; });
  cpExport(ev.currentTarget, list, (multi() ? 'tour' : state.stages[0].name.replace(/\.[^.]+$/, '')) + '_einblendungen.zip');
});
// Standbild der fertig eingeblendeten Einblendung, z. B. für eine eigene Animation im Schnittprogramm
$('cpPng').addEventListener('click', async () => {
  const c = cp.cfg;
  if (!c) return;
  await cpFonts([c]);
  const cv = document.createElement('canvas');
  cpDraw(cv, c, c.IN);
  download(await toPng(cv), cpName(c) + '.png');
});
