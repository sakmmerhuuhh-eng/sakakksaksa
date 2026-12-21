/* OWERPASS · Aviamasters
 * Аркадный полёт без кэшаута: самолёт сам собирает бонусы, ловит ракеты и садится на авианосец.
 * Исход раунда полностью считает сервер (POST /api/arcade/avi) — клиент только проигрывает
 * готовый сценарий (path + events), поэтому анимация не может повлиять на выплату.
 */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const mod = (a, n) => ((a % n) + n) % n;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const money = n => Number(n || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const api = (path, opts) => {
    if (typeof window.api !== 'function') throw new Error('API магазина не загружен. Обновите страницу.');
    return window.api(path, opts);
  };
  const requestId = () => (crypto.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 48);

  /* ------------------------------------------------------------------ мир */
  const W = 960, H = 600;                       // логические размеры сцены
  const Y_HOR = 425, Y_SEA = 506, Y_DECK = 462; // горизонт, ватерлиния, палуба
  const H_PX = 200, PLANE_LIFT = 16;            // 1.0 высоты = 200 px
  const H_WATER = -0.27;                        // высота центра самолёта у воды
  const TRACK = 3600, X_START = 300, X_P0 = 1000;
  const T_TAKE = 3.0, T_FLY = 11.0;             // секунды «игрового времени» при скорости ×1
  const V_PLANE = TRACK / T_FLY;                // px / игровую секунду
  const GLIDE_PX = 400, ROLL_PX = 230;
  const START_DECK = { x: -320, len: 920 };
  const xw = p => X_P0 + p * TRACK;
  const FIN_DECK = { x: xw(1) - 100, len: 800 };
  const CAM_MAX = FIN_DECK.x + FIN_DECK.len + 70 - W;
  const SPEEDS = [1, 1.7, 2.8, 4.6];
  const planeY = h => Y_DECK - PLANE_LIFT - H_PX * h;

  const ADD_COL = { 1: ['#7dffb0', '#1fb85a'], 2: ['#6ff0d0', '#14ac8e'], 5: ['#7fdcff', '#1486c9'], 10: ['#9fb0ff', '#4a52e0'] };
  const MULT_COL = { 2: ['#fff08a', '#f5a800'], 3: ['#ffc06a', '#ee6a00'], 4: ['#ff9bc2', '#e0306f'], 5: ['#d6a8ff', '#8a3df0'] };

  /* ------------------------------------------------------------------ звук */
  let actx = null;
  const soundOn = () => { try { return localStorage.getItem('arc_sound') === '1'; } catch (_) { return false; } };
  function tone(freq, dur = .1, type = 'sine', vol = .05, slide = 0) {
    if (!soundOn()) return;
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + .02);
    } catch (_) {}
  }
  function noise(dur = .4, vol = .09, lp = 900) {
    if (!soundOn()) return;
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const n = Math.floor(actx.sampleRate * dur), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
      s.buffer = buf; f.type = 'lowpass'; f.frequency.value = lp; g.gain.value = vol;
      s.connect(f); f.connect(g); g.connect(actx.destination); s.start();
    } catch (_) {}
  }
  const sfx = {
    take() { tone(120, .5, 'sawtooth', .03, 90); },
    add(v) { tone(520 + v * 22, .09, 'triangle', .06); setTimeout(() => tone(780 + v * 22, .12, 'triangle', .05), 70); },
    mult(v) { [440, 554, 659, 880].slice(0, 2 + (v > 3 ? 2 : 1)).forEach((f, i) => setTimeout(() => tone(f, .14, 'square', .035), i * 70)); },
    boom() { noise(.55, .12, 700); tone(90, .4, 'sawtooth', .07, -50); },
    splash() { noise(.6, .08, 1800); },
    land() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, .22, 'triangle', .06), i * 110)); },
    lose() { tone(260, .5, 'sawtooth', .05, -150); }
  };
  const haptic = kind => {
    try {
      const h = window.Telegram?.WebApp?.HapticFeedback;
      if (kind === 'success' || kind === 'error') h?.notificationOccurred(kind); else h?.impactOccurred(kind || 'light');
    } catch (_) {}
  };

  /* ------------------------------------------------------------------ сценарий полёта */
  const ease = {
    lin: u => u,
    lift: u => 1 - Math.pow(1 - u, 3),
    hit: u => 1 - Math.pow(1 - u, 2.4),
    dive: u => Math.pow(u, 2.1),
    fall: u => Math.pow(u, 1.5)
  };
  function buildFlight(res) {
    const path = res.path || [], events = res.events || [];
    const evAt = k => events.find(e => e.i === k - 1);         // path[k] <-> шаг k-1
    const nodes = [{ p: path[0].p, h: path[0].h, e: 'lin' }];
    for (let k = 1; k < path.length; k++) {
      const prev = evAt(k - 1);
      nodes.push({ p: path[k].p, h: path[k].h, e: !prev ? 'lin' : prev.kind === 'rocket' ? 'hit' : 'lift' });
    }
    let crashP = null, lethal = null;
    if (res.crashed) {
      const last = nodes[nodes.length - 1], ev = evAt(nodes.length - 1);
      crashP = Math.max(res.crash_p ?? last.p + .02, last.p + .02);
      if (ev && ev.h <= 0) { lethal = ev; nodes.push({ p: crashP, h: H_WATER, e: 'fall' }); }
      else {
        if (ev) nodes.push({ p: last.p + (crashP - last.p) * .28, h: Math.max(ev.h, .02), e: ev.kind === 'rocket' ? 'hit' : 'lift' });
        nodes.push({ p: crashP, h: H_WATER, e: 'dive' });
      }
    }
    const tFlyEnd = T_TAKE + (res.crashed ? crashP : 1) * T_FLY;
    const hEnd = res.crashed ? 0 : nodes[nodes.length - 1].h;
    const tGlide = GLIDE_PX / V_PLANE, tRoll = 2 * ROLL_PX / V_PLANE;
    const tauEnd = res.crashed ? tFlyEnd + 2.4 : tFlyEnd + tGlide + tRoll + 1.9;
    return { res, nodes, events: events.map(e => ({ ...e, tau: T_TAKE + e.p * T_FLY })), crashP, lethal,
             tFlyEnd, hEnd, tGlide, tRoll, tauEnd, h0: nodes[0].h };
  }
  function hAtP(F, p) {
    const n = F.nodes;
    if (p <= n[0].p) return n[0].h;
    for (let k = 0; k < n.length - 1; k++) {
      if (p <= n[k + 1].p) {
        const u = clamp((p - n[k].p) / Math.max(1e-6, n[k + 1].p - n[k].p), 0, 1);
        return lerp(n[k].h, n[k + 1].h, ease[n[k + 1].e](u));
      }
    }
    return n[n.length - 1].h;
  }
  // положение и состояние самолёта в момент tau (игровые секунды)
  function planeAt(F, tau) {
    if (tau < T_TAKE) {                                         // разбег и взлёт
      const u = clamp(tau / T_TAKE, 0, 1), x = X_START + (X_P0 - X_START) * Math.pow(u, 1.45);
      const s = clamp((x - 540) / (X_P0 - 540), 0, 1), h = F.h0 * (1 - Math.pow(1 - s, 2));
      return { x, y: planeY(h), h, p: (x - X_P0) / TRACK, phase: s > 0 ? 'climb' : 'roll', alpha: 1 };
    }
    if (tau <= F.tFlyEnd) {                                     // основной полёт
      const p = (tau - T_TAKE) / T_FLY, h = hAtP(F, p);
      return { x: xw(p), y: planeY(h), h, p, phase: 'fly', alpha: 1 };
    }
    if (F.res.crashed) {                                        // погружение
      const ts = tau - F.tFlyEnd, xc = xw(F.crashP), yc = planeY(H_WATER);
      return { x: xc + 80 * (1 - Math.exp(-2.4 * ts)), y: yc + 8 + 46 * ts, h: H_WATER, p: F.crashP,
               phase: 'sink', alpha: clamp(1 - ts / 1.9, 0, 1), ts };
    }
    const tg = tau - F.tFlyEnd;
    if (tg <= F.tGlide) {                                       // глиссада
      const s = tg / F.tGlide, p = 1 + (GLIDE_PX / TRACK) * s, h = F.hEnd * Math.pow(1 - s, 1.5);
      return { x: xw(p), y: planeY(h), h, p, phase: 'glide', alpha: 1 };
    }
    const tr = Math.min(tau - F.tFlyEnd - F.tGlide, F.tRoll), a = V_PLANE / F.tRoll;   // пробег по палубе
    const x = xw(1) + GLIDE_PX + V_PLANE * tr - .5 * a * tr * tr;
    return { x, y: planeY(0), h: 0, p: 1 + GLIDE_PX / TRACK, phase: tau - F.tFlyEnd - F.tGlide >= F.tRoll ? 'stop' : 'roll2', alpha: 1 };
  }

  /* ------------------------------------------------------------------ SVG-иконки для интерфейса */
  const SPEED_ICONS = [
    '<svg viewBox="0 0 24 24"><path d="M3 16c0-4.2 3.4-7.4 7.5-7.4S18 11.800 18 16z" fill="currentColor"/><path d="M18.5 14.500c1-1.800 3.200-1.700 3.700-.1.400 1.300-.8 2.400-2.400 2.400h-1.300" fill="currentColor"/><path d="M6 16v3M13 16v3" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/><path d="M7 12.500l2.500 3M11 11.500v4.500M14.500 12.500l-1.500 3.500" stroke="#0b1d2e" stroke-opacity=".35" stroke-width="1.200" stroke-linecap="round"/></svg>',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4.300" r="2" fill="currentColor"/><path d="M13 7.500v5.500l-3 3.500v4M13 13l3.500 3 .5 4M13 9.500l-3.500 2.500-1 3M13 9.500l3 2.500h2.500"/></svg>',
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9.500 4.500c-1.800-2-.5-3.500.8-3.200 1.300.4 1.800 2.400 1.200 5.200" opacity=".9"/><path d="M12.200 6.400c-.6-2.500.3-4.500 1.800-4.200 1.500.4 1.400 2.600.3 4.800z"/><path d="M6.500 20.500c-2.600 0-4-2-3.200-4 1-2.500 3.700-4 7.200-4 2.600 0 4.700 1.100 5.900 3l3.400 1.400-3.200 1.400c-1.300 1.400-3.400 2.200-10.100 2.200z"/><circle cx="14.800" cy="10.800" r="2.800"/></svg>',
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.500 1.500L4.500 13.500h6l-1.500 9 10.500-13h-6.500z"/></svg>'
  ];
  const LEG_ADD = '<svg viewBox="0 0 40 40"><defs><radialGradient id="amLa" cx=".35" cy=".3"><stop offset="0" stop-color="#9dffc0"/><stop offset="1" stop-color="#1fb85a"/></radialGradient></defs><circle cx="20" cy="20" r="16" fill="url(#amLa)" stroke="#0b5a2b" stroke-width="2.500"/><circle cx="20" cy="20" r="11.500" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="1.500"/><path d="M20 13v14M13 20h14" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>';
  const LEG_MULT = '<svg viewBox="0 0 40 40"><defs><linearGradient id="amLm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff08a"/><stop offset="1" stop-color="#f08a00"/></linearGradient></defs><path d="M20 2l4.200 8.600 9.500-1.300-3.900 8.800 7.700 5.700-9.200 2.600L28 36.500 20 31.700 12 36.500l.7-9.700-9.200-2.600 7.700-5.700-3.900-8.800 9.500 1.300z" fill="url(#amLm)" stroke="#8a4a00" stroke-width="2" stroke-linejoin="round"/><path d="M14.500 15l11 11M25.500 15l-11 11" stroke="#7a3a00" stroke-width="3.200" stroke-linecap="round"/></svg>';
  const LEG_ROCKET = '<svg viewBox="0 0 40 40"><path d="M2 20c0-6 6-8.500 14-8.500H30c5 0 8 3 8 8.500s-3 8.500-8 8.500H16C8 28.500 2 26 2 20z" fill="#e8353f" stroke="#5a0f16" stroke-width="2.500" transform="rotate(180 20 20)"/><path d="M2 20c0-3.500 2-5.800 5-7v14c-3-1.200-5-3.500-5-7z" fill="#5a0f16" transform="translate(0 0)"/><rect x="14" y="13" width="5" height="14" fill="#fff" opacity=".85"/><circle cx="28" cy="17" r="2.800" fill="#fff"/><circle cx="28.800" cy="17" r="1.300" fill="#111"/><path d="M38 14l-4 6 4 6z" fill="#ffb02e"/></svg>';

  /* ------------------------------------------------------------------ рисование */
  const OL = '#17213d';
  function cloudShape(c, x, y, s) {
    c.beginPath();
    c.arc(x, y, 26 * s, 0, 7); c.arc(x + 30 * s, y - 12 * s, 32 * s, 0, 7); c.arc(x + 64 * s, y - 2 * s, 28 * s, 0, 7);
    c.arc(x + 92 * s, y + 6 * s, 20 * s, 0, 7); c.arc(x + 20 * s, y + 10 * s, 24 * s, 0, 7); c.arc(x + 58 * s, y + 12 * s, 24 * s, 0, 7);
    c.fill();
  }
  function fuselagePath(c) {
    c.beginPath(); c.moveTo(-58, -2); c.quadraticCurveTo(-52, -17, -20, -19); c.lineTo(22, -19);
    c.quadraticCurveTo(48, -17, 52, 0); c.quadraticCurveTo(48, 15, 20, 17); c.lineTo(-20, 17); c.quadraticCurveTo(-52, 14, -58, 3); c.closePath();
  }
  function drawPlane(c, o) {
    c.save(); c.translate(o.x, o.y); c.rotate(o.ang); c.scale(o.scale || 1, o.scale || 1); c.globalAlpha = o.alpha ?? 1;
    c.lineJoin = 'round'; c.lineCap = 'round'; c.lineWidth = 3.2; c.strokeStyle = OL;
    // хвостовое оперение
    c.fillStyle = '#d8323c'; c.beginPath(); c.moveTo(-40, -6); c.lineTo(-64, -34); c.lineTo(-50, -35); c.lineTo(-24, -10); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#b72832'; c.beginPath(); c.moveTo(-46, 4); c.lineTo(-68, 10); c.lineTo(-64, 2); c.lineTo(-40, -3); c.closePath(); c.fill(); c.stroke();
    // колесо
    c.strokeStyle = OL; c.lineWidth = 4; c.beginPath(); c.moveTo(12, 14); c.lineTo(18, 28); c.stroke();
    c.fillStyle = '#26304d'; c.beginPath(); c.arc(18, 31, 8, 0, 7); c.fill(); c.lineWidth = 3; c.stroke();
    c.fillStyle = '#c8d4ea'; c.beginPath(); c.arc(18, 31, 2.800, 0, 7); c.fill();
    c.lineWidth = 3.200;
    // фюзеляж
    const g = c.createLinearGradient(0, -19, 0, 17); g.addColorStop(0, '#ff7a68'); g.addColorStop(.55, '#ea3a40'); g.addColorStop(1, '#b82a35');
    c.fillStyle = g; fuselagePath(c); c.fill();
    c.save(); fuselagePath(c); c.clip(); c.fillStyle = 'rgba(255,255,255,.92)'; c.fillRect(-70, 1, 140, 6); c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(-70, -15, 140, 4); c.restore();
    fuselagePath(c); c.stroke();
    // капот и втулка
    c.fillStyle = '#394667'; c.beginPath(); c.moveTo(38, -17); c.quadraticCurveTo(57, -12, 57, 0); c.quadraticCurveTo(57, 12, 38, 16); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#ffd24a'; c.beginPath(); c.ellipse(58, 0, 7, 9, 0, 0, 7); c.fill(); c.stroke();
    // звезда-эмблема
    c.fillStyle = '#fff'; c.beginPath(); c.arc(-22, 4, 8, 0, 7); c.fill(); c.lineWidth = 2; c.stroke();
    c.fillStyle = '#2f6ee0'; c.beginPath(); c.arc(-22, 4, 4.500, 0, 7); c.fill();
    c.lineWidth = 3.200;
    // кабина и пилот
    c.fillStyle = '#f2c79e'; c.beginPath(); c.arc(-3, -22, 8, 0, 7); c.fill(); c.lineWidth = 2.600; c.stroke();
    c.fillStyle = '#6d3f22'; c.beginPath(); c.arc(-3, -23, 8.500, Math.PI * 1.05, Math.PI * 1.98); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(1, -22, 3.600, 0, 7); c.fill(); c.fillStyle = '#16203b'; c.beginPath(); c.arc(2, -22, 1.700, 0, 7); c.fill();
    c.lineWidth = 3.200; c.fillStyle = 'rgba(190,235,255,.55)'; c.beginPath(); c.ellipse(-2, -18, 17, 12, 0, Math.PI, 0); c.closePath(); c.fill(); c.stroke();
    // крыло
    c.fillStyle = '#ffd13f'; c.beginPath(); c.moveTo(-26, 3); c.quadraticCurveTo(2, -3, 34, 3); c.quadraticCurveTo(38, 8, 30, 10); c.quadraticCurveTo(0, 13, -26, 8); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.ellipse(4, 4.500, 20, 1.700, 0, 0, 7); c.fill();
    // пропеллер
    const a = Math.abs(Math.cos(o.t * 34));
    c.save(); c.translate(62, 0); c.fillStyle = 'rgba(235,245,255,.28)'; c.beginPath(); c.ellipse(0, 0, 6, 33, 0, 0, 7); c.fill();
    c.fillStyle = '#e8eefc'; c.strokeStyle = OL; c.lineWidth = 2.200;
    c.beginPath(); c.ellipse(0, -(8 + 24 * a) / 2 - 3, 3.600, (8 + 24 * a) / 2, 0, 0, 7); c.fill(); c.stroke();
    c.beginPath(); c.ellipse(0, (8 + 24 * a) / 2 + 3, 3.600, (8 + 24 * a) / 2, 0, 0, 7); c.fill(); c.stroke(); c.restore();
    // реактивный выхлоп при бусте
    if (o.boost > 0) {
      c.globalAlpha = (o.alpha ?? 1) * clamp(o.boost, 0, 1);
      const f = c.createLinearGradient(-60, 0, -105, 0); f.addColorStop(0, 'rgba(255,230,120,.95)'); f.addColorStop(1, 'rgba(255,110,30,0)');
      c.fillStyle = f; c.beginPath(); c.moveTo(-58, -6); c.lineTo(-104 - Math.random() * 14, 0); c.lineTo(-58, 7); c.closePath(); c.fill();
    }
    c.restore();
  }
  function drawMissile(c, x, y, ang, t) {
    c.save(); c.translate(x, y); c.rotate(ang); c.lineJoin = 'round'; c.lineWidth = 3; c.strokeStyle = OL;
    const fl = 24 + Math.sin(t * 60) * 7;                                           // пламя сзади (справа)
    const g = c.createLinearGradient(30, 0, 30 + fl + 20, 0); g.addColorStop(0, '#fff3a0'); g.addColorStop(.5, '#ff9a2e'); g.addColorStop(1, 'rgba(255,60,20,0)');
    c.fillStyle = g; c.beginPath(); c.moveTo(30, -8); c.lineTo(30 + fl + 20, 0); c.lineTo(30, 8); c.closePath(); c.fill();
    c.fillStyle = '#7b1520'; c.beginPath(); c.moveTo(18, -10); c.lineTo(38, -26); c.lineTo(38, -6); c.closePath(); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(18, 10); c.lineTo(38, 26); c.lineTo(38, 6); c.closePath(); c.fill(); c.stroke();
    const b = c.createLinearGradient(0, -14, 0, 14); b.addColorStop(0, '#ff6b62'); b.addColorStop(1, '#c4202c');
    c.fillStyle = b; c.beginPath(); c.moveTo(-42, 0); c.quadraticCurveTo(-30, -15, -6, -15); c.lineTo(30, -14); c.quadraticCurveTo(36, 0, 30, 14);
    c.lineTo(-6, 15); c.quadraticCurveTo(-30, 15, -42, 0); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#fff'; c.fillRect(14, -14, 7, 28); c.strokeRect(14, -14, 7, 28);
    c.fillStyle = '#2a2f45'; c.beginPath(); c.moveTo(-42, 0); c.quadraticCurveTo(-35, -9, -26, -11); c.lineTo(-26, 11); c.quadraticCurveTo(-35, 9, -42, 0); c.closePath(); c.fill(); c.stroke();
    // злые глазки
    c.fillStyle = '#fff'; c.lineWidth = 2; for (const ey of [-5, 5]) { c.beginPath(); c.ellipse(-12, ey, 5.200, 4.600, 0, 0, 7); c.fill(); c.stroke(); }
    c.fillStyle = '#111'; for (const ey of [-5, 5]) { c.beginPath(); c.arc(-14, ey, 2, 0, 7); c.fill(); }
    c.lineWidth = 3; c.beginPath(); c.moveTo(-19, -12); c.lineTo(-6, -8); c.moveTo(-19, 12); c.lineTo(-6, 8); c.stroke();
    c.restore();
  }
  function drawAddItem(c, x, y, v, t) {
    const [c1, c2] = ADD_COL[v] || ADD_COL[1], bob = Math.sin(t * 3 + x * .01) * 5, pulse = 1 + Math.sin(t * 5 + x) * .04;
    c.save(); c.translate(x, y + bob); c.scale(pulse, pulse);
    const gl = c.createRadialGradient(0, 0, 8, 0, 0, 56); gl.addColorStop(0, c2 + 'aa'); gl.addColorStop(1, c2 + '00'); c.fillStyle = gl; c.beginPath(); c.arc(0, 0, 56, 0, 7); c.fill();
    const g = c.createRadialGradient(-9, -10, 3, 0, 0, 32); g.addColorStop(0, c1); g.addColorStop(1, c2);
    c.fillStyle = g; c.strokeStyle = OL; c.lineWidth = 3.500; c.beginPath(); c.arc(0, 0, 30, 0, 7); c.fill(); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.65)'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, 23, 0, 7); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.5)'; c.beginPath(); c.ellipse(-10, -16, 9, 4.500, -.6, 0, 7); c.fill();
    c.font = '900 25px "Segoe UI",system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 5; c.strokeStyle = OL; c.fillStyle = '#fff';
    const s = '+' + v; c.strokeText(s, 0, 2); c.fillText(s, 0, 2); c.restore();
  }
  function drawMultItem(c, x, y, v, t) {
    const [c1, c2] = MULT_COL[v] || MULT_COL[2], bob = Math.sin(t * 2.600 + x * .013) * 6, pulse = 1 + Math.sin(t * 6 + x) * .05;
    c.save(); c.translate(x, y + bob); c.scale(pulse, pulse);
    const gl = c.createRadialGradient(0, 0, 10, 0, 0, 74); gl.addColorStop(0, c2 + 'bb'); gl.addColorStop(1, c2 + '00'); c.fillStyle = gl; c.beginPath(); c.arc(0, 0, 74, 0, 7); c.fill();
    c.rotate(t * .5); c.beginPath();
    for (let i = 0; i < 20; i++) { const r = i % 2 ? 30 : 44, a = i * Math.PI / 10; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    c.closePath(); const g = c.createLinearGradient(0, -44, 0, 44); g.addColorStop(0, c1); g.addColorStop(1, c2);
    c.fillStyle = g; c.strokeStyle = OL; c.lineWidth = 3.500; c.lineJoin = 'round'; c.fill(); c.stroke(); c.rotate(-t * .5);
    c.font = '900 30px "Segoe UI",system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 6; c.strokeStyle = OL; c.fillStyle = '#fff';
    const s = '×' + v; c.strokeText(s, 0, 2); c.fillText(s, 0, 2); c.restore();
  }
  function drawCarrier(c, d, camX, t, finish) {
    const x0 = d.x, L = d.len, xr = x0 + L;
    if (xr + 120 < camX || x0 - 120 > camX + W) return;
    c.save(); c.lineJoin = 'round'; c.lineWidth = 3.500; c.strokeStyle = OL;
    // корпус
    const hg = c.createLinearGradient(0, Y_DECK, 0, Y_SEA + 36); hg.addColorStop(0, '#7d8ca3'); hg.addColorStop(.5, '#56647c'); hg.addColorStop(1, '#2d3850');
    c.fillStyle = hg; c.beginPath(); c.moveTo(x0 - 40, Y_DECK + 8); c.lineTo(xr + 24, Y_DECK + 8); c.lineTo(xr + 78, Y_DECK - 6);
    c.lineTo(xr + 60, Y_DECK + 24); c.lineTo(xr + 14, Y_SEA + 38); c.lineTo(x0 + 30, Y_SEA + 38); c.lineTo(x0 - 48, Y_DECK + 30); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.14)'; c.fillRect(x0, Y_DECK + 12, L + 20, 4);
    c.fillStyle = '#c0313a'; c.fillRect(x0 + 10, Y_SEA - 8, L, 8);
    for (let i = 0; i < 9; i++) { c.fillStyle = 'rgba(20,30,55,.55)'; c.beginPath(); c.arc(x0 + 80 + i * (L - 160) / 8, Y_DECK + 24, 3.200, 0, 7); c.fill(); }
    c.font = '900 22px "Segoe UI",system-ui,sans-serif'; c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.9)'; c.fillText(finish ? 'AVI-02' : 'AVI-01', x0 + L * .56, Y_DECK + 38);
    // надстройка (со стороны правого борта — за палубой)
    const ix = x0 + L * (finish ? .22 : .2);
    c.fillStyle = '#6b7a92'; c.fillRect(ix, Y_DECK - 52, 86, 52); c.strokeRect(ix, Y_DECK - 52, 86, 52);
    c.fillStyle = '#8795ad'; c.fillRect(ix + 12, Y_DECK - 84, 58, 34); c.strokeRect(ix + 12, Y_DECK - 84, 58, 34);
    c.fillStyle = '#ffe58a'; for (let i = 0; i < 4; i++) c.fillRect(ix + 18 + i * 13, Y_DECK - 76, 9, 12);
    c.fillStyle = '#2a3552'; for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(ix + 16 + i * 26, Y_DECK - 30, 5, 0, 7); c.fill(); }
    c.beginPath(); c.moveTo(ix + 41, Y_DECK - 84); c.lineTo(ix + 41, Y_DECK - 112); c.stroke();
    c.save(); c.translate(ix + 41, Y_DECK - 108); c.strokeStyle = '#d9e3f5'; c.lineWidth = 3; const ra = t * 2; c.beginPath(); c.moveTo(-18 * Math.cos(ra), -3); c.lineTo(18 * Math.cos(ra), -3); c.stroke(); c.restore();
    c.strokeStyle = OL; c.lineWidth = 3.500; c.fillStyle = '#e8453c'; c.beginPath(); c.arc(ix + 41, Y_DECK - 114, 3.600, 0, 7); c.fill();
    // полётная палуба
    const dg = c.createLinearGradient(0, Y_DECK - 2, 0, Y_DECK + 10); dg.addColorStop(0, '#aeb9cb'); dg.addColorStop(1, '#6f7d94');
    c.fillStyle = dg; c.fillRect(x0 - 40, Y_DECK - 2, L + 90, 12); c.strokeRect(x0 - 40, Y_DECK - 2, L + 90, 12);
    c.fillStyle = 'rgba(255,255,255,.9)'; for (let x = x0; x < xr; x += 46) c.fillRect(x, Y_DECK + 3, 24, 3);
    // бегущие огни
    for (let x = x0 + 10; x < xr; x += 44) {
      const on = (Math.floor(t * 8 - x / 44) % 6 + 6) % 6 === 0, hot = on || finish && x > xr - 330;
      c.fillStyle = on ? '#fff6a8' : finish ? '#ffb02e' : '#42f5a3'; c.globalAlpha = on ? 1 : .55;
      c.beginPath(); c.arc(x, Y_DECK - 5, hot ? 3.200 : 2.400, 0, 7); c.fill();
    }
    c.globalAlpha = 1;
    if (finish) {                                                                 // тормозные тросы и посадочный маркер
      c.strokeStyle = 'rgba(30,40,70,.75)'; c.lineWidth = 2.500;
      for (let i = 0; i < 4; i++) { const wx = xw(1) + GLIDE_PX - 52 + i * 26; c.beginPath(); c.moveTo(wx, Y_DECK - 3); c.lineTo(wx, Y_DECK + 7); c.stroke(); }
      const pu = .5 + .5 * Math.sin(t * 5);
      c.fillStyle = `rgba(255,236,120,${.35 + pu * .4})`; c.beginPath(); c.ellipse(xw(1) + GLIDE_PX, Y_DECK - 3, 54, 8, 0, 0, 7); c.fill();
      const fx = xr - 26;                                                         // клетчатый флаг финиша
      c.strokeStyle = OL; c.lineWidth = 3.500; c.beginPath(); c.moveTo(fx, Y_DECK - 2); c.lineTo(fx, Y_DECK - 70); c.stroke();
      for (let r = 0; r < 3; r++) for (let q = 0; q < 5; q++) {
        c.fillStyle = (r + q) % 2 ? '#fff' : '#1c2540'; const wv = Math.sin(t * 6 + q * .9) * 2.5;
        c.fillRect(fx + 2 + q * 8, Y_DECK - 68 + r * 8 + wv, 8, 8);
      }
    } else {
      c.fillStyle = 'rgba(255,255,255,.85)'; c.font = '900 14px "Segoe UI",system-ui,sans-serif'; c.textAlign = 'left'; c.fillText('СТАРТ', x0 + 600, Y_DECK - 8);
    }
    // пена у борта
    c.fillStyle = 'rgba(255,255,255,.75)';
    for (let i = 0; i < 14; i++) { const fx = xr + 20 - i * 42 + Math.sin(t * 3 + i) * 5; c.beginPath(); c.ellipse(fx, Y_SEA + 5 + Math.sin(t * 4 + i) * 1.500, 20, 4.500, 0, 0, 7); c.fill(); }
    c.restore();
  }
  function waveLine(c, camX, base, amp, len, spd, par, t, col) {
    c.beginPath(); c.moveTo(0, H);
    for (let x = 0; x <= W + 14; x += 14) {
      const wx = x + camX * par;
      c.lineTo(x, base + Math.sin(wx / len + t * spd) * amp + Math.sin(wx / (len * .47) - t * spd * 1.3) * amp * .45);
    }
    c.lineTo(W, H); c.closePath(); c.fillStyle = col; c.fill();
  }

  /* ------------------------------------------------------------------ игра */
  function game(root) {
    let dead = false, raf = 0, lastT = 0, anim = 0;
    let mode = 'idle';                      // idle | wait | fly | done
    let speedIdx = 1;
    try { const s = Number(localStorage.getItem('avi_speed')); if (s >= 0 && s <= 3) speedIdx = s; } catch (_) {}
    let F = null, tau = 0, evIdx = 0, bet = 0, balance = 0, pending = null, round = null;
    let counter = 10, counterTarget = 10, ang = 0, hitT = 0, boostT = 0, smokeT = 0, tumble = 0, spinRate = 0;
    let cam = 0, shake = 0, curtain = 0, hudT = 0, crashedFx = false, touchFx = false, rollFx = false, endFx = false;
    const parts = [], pops = [], seen = [];
    let hist = [];
    try { hist = JSON.parse(sessionStorage.getItem('avi_hist') || '[]'); } catch (_) {}
    const clouds = Array.from({ length: 16 }, (_, i) => ({ x: i * 230 + rnd(0, 120), y: rnd(38, 300), s: rnd(.55, 1.3), l: i % 3 }));
    const flocks = Array.from({ length: 3 }, (_, i) => ({ x: i * 1500 + 300, y: 90 + i * 55, s: rnd(.8, 1.2) }));

    root.innerHTML = `<section class="px-shell px-premium am-shell">
      <header class="px-head"><div><div class="px-kicker">OWERPASS · BGAMING-СТИЛЬ</div><h2>Aviamasters</h2><p>Самолёт летит сам: собирает бонусы, уворачивается от ракет и пытается сесть на авианосец. Кэшаута нет — всё решает полёт.</p></div><div class="px-real-wallet"><small>ОСНОВНОЙ БАЛАНС</small><b id="pxWallet">Загрузка…</b><span>Баланс магазина · UAH</span></div></header>
      <div class="am-stage" id="amStage">
        <canvas id="amCanvas" aria-label="Полёт самолёта Aviamasters"></canvas>
        <div class="am-hud"><div class="am-tele">
          <div><small>ВЫСОТА</small><b id="amAlt">0 м</b></div><div><small>ДИСТАНЦИЯ</small><b id="amDist">0 м</b></div><div class="am-x"><small>МНОЖИТЕЛЬ</small><b id="amMult">×1.00</b></div>
        </div></div>
        <div class="am-track" aria-hidden="true"><i id="amFill"></i><em id="amPin"><svg viewBox="0 0 40 24"><path d="M3 12c0-4 8-7 22-7 8 0 12 3 12 7s-4 7-12 7C11 19 3 16 3 12z" fill="#ff5148" stroke="#17213d" stroke-width="2"/><path d="M10 12l-7-7M3 5h6" stroke="#17213d" stroke-width="2" fill="none"/></svg></em><span class="s"></span><span class="f"></span></div>
        <div class="am-status" id="amStatus">ГОТОВ К ВЗЛЁТУ</div>
        <div class="am-banner" id="amBanner"></div>
      </div>
      <div class="am-controls">
        <div class="am-speed" id="amSpeed" role="group" aria-label="Скорость анимации"><small>СКОРОСТЬ</small>${SPEED_ICONS.map((s, i) => `<button type="button" data-spd="${i}" aria-label="${['Черепаха', 'Шаг', 'Заяц', 'Молния'][i]}" title="${['Черепаха', 'Идущий человек', 'Заяц', 'Молния'][i]} · ×${SPEEDS[i]}">${s}</button>`).join('')}</div>
        <div class="am-hist" id="amHist"></div>
      </div>
      <div class="am-legend">
        <div>${LEG_ADD}<b>+1 +2 +5 +10</b><small>прибавка к счётчику</small></div>
        <div>${LEG_MULT}<b>×2 ×3 ×4 ×5</b><small>умножает счётчик</small></div>
        <div>${LEG_ROCKET}<b>÷ 2</b><small>ракета делит пополам</small></div>
      </div>
      <div class="px-bet"><label>Ставка, ₴<input id="pxBet" type="number" inputmode="decimal" min="10" max="10000" step="1" value="50"></label><div class="px-presets"><button type="button" data-bet="50">50</button><button type="button" data-bet="100">100</button><button type="button" data-bet="250">250</button><button type="button" data-bet="500">500</button><button type="button" data-bet="max">MAX</button></div></div>
      <button class="am-go" id="amGo" type="button" disabled><svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 15.500v-2l-8-5V3.500a1.500 1.500 0 0 0-3 0V8.500l-8 5v2l8-2.500V19l-2 1.500V22l3.500-1 3.500 1v-1.500L13 19v-6z"/></svg><span>ВЗЛЁТ</span></button>
      <div class="px-log" id="amLog">Счётчик стартует со ставки (10 ед. = 100 %). Приземлился на авианосец — счётчик становится выплатой. Упал в океан — ставка сгорает. Максимум ×250.</div>
      <div class="px-secure-note"><i></i> Весь раунд считает сервер до начала анимации. Скорость и анимация исход не меняют. <span id="amFair"></span></div>
    </section>`;

    const canvas = $('amCanvas'), c = canvas.getContext('2d'), stage = $('amStage');
    let kScale = 1;
    const fit = () => {
      const w = Math.max(280, stage.clientWidth), dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * H / W * dpr); kScale = canvas.width / W;
    };
    const ro = new ResizeObserver(fit); ro.observe(stage); fit();

    const setWallet = v => {
      balance = Number(v || 0);
      ['arcBal', 'arcBalance'].forEach(id => { const el = $(id); if (el) el.textContent = money(balance).replace(/,00$/, ''); });
      const w = $('pxWallet'); if (w) w.textContent = `${money(balance)} ₴`;
      const bi = $('pxBet'); if (bi) bi.maxBalance = balance;
    };
    const log = t => { const el = $('amLog'); if (el) el.textContent = t; };
    const status = (t, cls = '') => { const el = $('amStatus'); if (el) { el.textContent = t; el.className = 'am-status ' + cls; } };
    const renderSpeed = () => root.querySelectorAll('[data-spd]').forEach(b => b.classList.toggle('on', Number(b.dataset.spd) === speedIdx));
    const renderHist = () => {
      $('amHist').innerHTML = hist.slice(0, 10).map(h => `<i class="${h.w ? (h.x >= 1 ? 'w' : 'm') : 'l'}">${h.w ? '×' + h.x.toFixed(2) : '✕'}</i>`).join('');
    };
    renderSpeed(); renderHist();

    /* --- эффекты --- */
    const P = o => { parts.push({ life: 1, max: 1, g: 0, drag: 1, grow: 0, rot: 0, vr: 0, r: 4, ...o, max: o.life ?? 1 }); };
    function burst(x, y, cols, n, spd, life = .7, r = 4) {
      if (reduced) n = Math.ceil(n / 3);
      for (let i = 0; i < n; i++) { const a = rnd(0, 7), v = rnd(spd * .3, spd); P({ k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(life * .6, life), r: rnd(r * .5, r), col: cols[i % cols.length], drag: .94 }); }
    }
    function explosion(x, y) {
      P({ k: 'flash', x, y, life: .3, r: 120 });
      P({ k: 'ring', x, y, life: .5, r: 20, grow: 220, col: '255,200,90' });
      burst(x, y, ['#fff3a0', '#ffb02e', '#ff5a1f', '#e8353f'], reduced ? 12 : 34, 420, .8, 8);
      for (let i = 0; i < (reduced ? 4 : 12); i++) P({ k: 'smoke', x: x + rnd(-14, 14), y: y + rnd(-14, 14), vx: rnd(-60, 60), vy: rnd(-90, -20), life: rnd(1, 1.8), r: rnd(16, 26), grow: 30, col: '60,66,84' });
      for (let i = 0; i < (reduced ? 3 : 9); i++) P({ k: 'chunk', x, y, vx: rnd(-260, 260), vy: rnd(-300, -40), g: 700, life: rnd(.8, 1.3), r: rnd(3, 6), rot: rnd(0, 6), vr: rnd(-9, 9), col: i % 2 ? '#e8353f' : '#394667' });
    }
    function splash(x) {
      P({ k: 'ring', x, y: Y_SEA + 2, life: 1.1, r: 12, grow: 150, col: '235,250,255', flat: true });
      P({ k: 'ring', x, y: Y_SEA + 2, life: 1.4, r: 6, grow: 110, col: '235,250,255', flat: true });
      for (let i = 0; i < (reduced ? 10 : 34); i++) P({ k: 'drop', x: x + rnd(-24, 24), y: Y_SEA - 2, vx: rnd(-140, 140), vy: rnd(-520, -180), g: 1100, life: rnd(.7, 1.1), r: rnd(2.500, 6), col: '#eaf8ff' });
    }
    function confetti(x, y, n) {
      const cols = ['#ffd23f', '#ff5d8f', '#4cf2b1', '#6bb8ff', '#fff', '#ff8a3d'];
      for (let i = 0; i < (reduced ? Math.ceil(n / 4) : n); i++) P({ k: 'conf', x: x + rnd(-40, 40), y, vx: rnd(-230, 230), vy: rnd(-620, -240), g: 520, life: rnd(1.6, 2.6), r: rnd(4, 8), rot: rnd(0, 6), vr: rnd(-12, 12), col: cols[i % cols.length], drag: .985 });
    }
    function popup(x, y, text, col, big) { pops.push({ x, y, text, col, big, life: 1.5, max: 1.5 }); }

    function stepParts(dt) {
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]; p.life -= dt; if (p.life <= 0) { parts.splice(i, 1); continue; }
        p.vy += p.g * dt; p.vx *= Math.pow(p.drag, dt * 60); p.vy *= p.k === 'conf' ? Math.pow(p.drag, dt * 60) : 1;
        p.x += (p.vx || 0) * dt; p.y += (p.vy || 0) * dt; p.r += (p.grow || 0) * dt; p.rot += p.vr * dt;
      }
      for (let i = pops.length - 1; i >= 0; i--) { const p = pops[i]; p.life -= dt; p.y -= 46 * dt; if (p.life <= 0) pops.splice(i, 1); }
    }
    function drawParts(back) {
      for (const p of parts) {
        if ((p.k === 'smoke') !== !!back) continue;
        const a = clamp(p.life / p.max, 0, 1);
        c.save();
        if (p.k === 'spark') { c.globalCompositeOperation = 'lighter'; c.globalAlpha = a; c.fillStyle = p.col; c.beginPath(); c.arc(p.x, p.y, p.r * (.4 + a * .6), 0, 7); c.fill(); }
        else if (p.k === 'flash') { const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r); g.addColorStop(0, `rgba(255,255,230,${a})`); g.addColorStop(.4, `rgba(255,170,60,${a * .6})`); g.addColorStop(1, 'rgba(255,100,0,0)'); c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, p.r, 0, 7); c.fill(); }
        else if (p.k === 'ring') { c.strokeStyle = `rgba(${p.col},${a * .8})`; c.lineWidth = 4 * a + 1; c.beginPath(); if (p.flat) c.ellipse(p.x, p.y, p.r, p.r * .18, 0, 0, 7); else c.arc(p.x, p.y, p.r, 0, 7); c.stroke(); }
        else if (p.k === 'smoke') { c.globalAlpha = a * .55; c.fillStyle = `rgb(${p.col})`; c.beginPath(); c.arc(p.x, p.y, p.r, 0, 7); c.fill(); }
        else if (p.k === 'drop') { c.globalAlpha = a; c.fillStyle = p.col; c.beginPath(); c.ellipse(p.x, p.y, p.r * .8, p.r, 0, 0, 7); c.fill(); }
        else { c.translate(p.x, p.y); c.rotate(p.rot); c.globalAlpha = Math.min(1, a * 2); c.fillStyle = p.col; c.fillRect(-p.r, -p.r * .55, p.r * 2, p.r * 1.1); }
        c.restore();
      }
    }

    /* --- события сценария --- */
    function onEvent(ev) {
      const pos = planeAt(F, ev.tau), unit = bet / 10;
      counterTarget = ev.counter;
      if (ev.kind === 'rocket') {
        explosion(pos.x + 20, pos.y); hitT = .95; smokeT = 3; shake = reduced ? 0 : 14;
        popup(pos.x, pos.y - 40, '÷2', '#ff6a78', true); sfx.boom(); haptic('heavy');
        if (F.lethal && F.lethal.i === ev.i) { spinRate = 7.5; tumble = 0.0001; }
      } else {
        const col = ev.kind === 'mult' ? (MULT_COL[ev.value] || MULT_COL[2]) : (ADD_COL[ev.value] || ADD_COL[1]);
        burst(pos.x + 24, pos.y, [col[0], col[1], '#fff'], ev.kind === 'mult' ? 30 : 18, ev.kind === 'mult' ? 330 : 240, .75, 6);
        P({ k: 'ring', x: pos.x + 24, y: pos.y, life: .45, r: 18, grow: 150, col: ev.kind === 'mult' ? '255,220,90' : '120,255,180' });
        boostT = ev.kind === 'mult' ? 1 : .6; shake = ev.kind === 'mult' && !reduced ? 4 : 0;
        popup(pos.x, pos.y - 44, ev.kind === 'mult' ? '×' + ev.value : '+' + ev.value, ev.kind === 'mult' ? '#ffd84a' : '#6dffb0', ev.kind === 'mult');
        ev.kind === 'mult' ? sfx.mult(ev.value) : sfx.add(ev.value);
        haptic('light');
      }
    }
    function onFlightEnd() {
      endFx = true;
      const r = round, win = !!r.result.landed;
      counterTarget = win ? r.result.counter : 0;
      setWallet(r.balance); pending = null;
      hist.unshift({ w: win, x: Number(r.multiplier || 0) }); hist = hist.slice(0, 20);
      try { sessionStorage.setItem('avi_hist', JSON.stringify(hist)); } catch (_) {}
      renderHist();
      const b = $('amBanner'), pay = Number(r.payout || 0);
      if (win) {
        const x = Number(r.multiplier || 0), cls = x >= 1 ? 'win' : 'meh';
        b.className = `am-banner show ${cls}`;
        b.innerHTML = `<small>${x >= 1 ? 'ПОСАДКА НА АВИАНОСЕЦ!' : 'ПОСАДКА · НО НЕ В ПЛЮС'}</small><b>${pay > 0 ? '+' : ''}${money(pay)} ₴</b><span>×${x.toFixed(2)}${r.result.capped ? ' · максимум ×250' : ''}</span>`;
        status(x >= 1 ? 'ПОСАДКА!' : 'ПОСАДКА', 'good'); sfx.land(); haptic('success');
        log(`Посадка на авианосец. Счётчик ${(r.result.counter).toFixed(2)} ед. → ×${x.toFixed(2)}, выплата ${money(pay)} ₴ при ставке ${money(r.bet)} ₴.`);
      } else {
        b.className = 'am-banner show lose';
        b.innerHTML = `<small>${F.lethal ? 'СБИТ РАКЕТОЙ' : 'НЕ ДОТЯНУЛ ДО АВИАНОСЦА'}</small><b>−${money(r.bet)} ₴</b><span>самолёт упал в океан</span>`;
        status('ПАДЕНИЕ В ОКЕАН', 'bad'); sfx.lose(); haptic('error');
        log(F.lethal ? 'Ракета попала в самолёт — он упал в океан. Ставка проиграна.' : 'Высоты не хватило до авианосца — самолёт упал в океан. Ставка проиграна.');
      }
      const fair = $('amFair'); if (fair && r.seed) fair.innerHTML = `<button type="button" class="am-fair" data-verify="${r.seed}|${r.hash}">Проверить честность</button><span class="vstat"></span>`;
      mode = 'done'; $('amGo').disabled = false; setGo(false); root.classList.remove('am-busy');
    }

    /* --- запуск --- */
    function setGo(busy, label) {
      const g = $('amGo'); if (!g) return;
      g.querySelector('span').textContent = label || (busy ? 'ПОЛЁТ…' : 'ВЗЛЁТ'); g.classList.toggle('busy', !!busy);
    }
    function getBet() {
      const v = Number($('pxBet')?.value);
      if (!Number.isFinite(v) || v < 10 || v > 10000) throw new Error('Ставка должна быть от 10 до 10 000 ₴.');
      return Math.round(v * 100) / 100;
    }
    async function start() {
      if (dead || mode === 'wait' || mode === 'fly') return;
      let b; try { b = getBet(); } catch (e) { log(e.message); return; }
      if (b > balance) { log('Недостаточно средств на балансе магазина. Пополните баланс.'); return; }
      mode = 'wait'; $('amGo').disabled = true; setGo(true, 'ЗАПУСК…'); status('ЗАПУСК…'); $('amBanner').className = 'am-banner'; $('amFair').innerHTML = '';
      try {
        const r = await api('/api/arcade/avi', { method: 'POST', body: JSON.stringify({ request_id: requestId(), bet: b }) });
        if (dead) { setWallet(r.balance); return; }
        if (!r?.result?.path?.length) throw new Error('Сервер вернул раунд старого формата. Обновите страницу.');
        round = r; bet = r.bet; pending = r.balance;
        F = buildFlight(r.result); tau = 0; evIdx = 0; counter = 10; counterTarget = 10;
        ang = 0; hitT = 0; boostT = 0; smokeT = 0; tumble = 0; spinRate = 0; shake = 0; cam = 0; crashedFx = touchFx = rollFx = endFx = false;
        parts.length = 0; pops.length = 0; curtain = 1; seen.length = 0;
        setWallet(balance - bet);                                   // ставка списана; выплата покажется после посадки
        root.classList.add('am-busy'); mode = 'fly'; status('ПОЛЁТ'); setGo(true); sfx.take(); haptic('medium');
        log(`Раунд #${r.round_id}: ставка ${money(bet)} ₴. Самолёт взлетает…`);
      } catch (err) {
        mode = F ? 'done' : 'idle'; $('amGo').disabled = false; setGo(false); status('ГОТОВ К ВЗЛЁТУ'); log(err.message || String(err));
      }
    }

    /* --- кадр --- */
    function frame(ts) {
      if (dead) return; raf = requestAnimationFrame(frame);
      const now = ts / 1000, dt = Math.min(.05, now - (lastT || now)); lastT = now; anim = now;
      let pl, planeScale = 1;
      if (mode === 'fly') {
        tau += dt * SPEEDS[speedIdx];
        while (evIdx < F.events.length && F.events[evIdx].tau <= tau) onEvent(F.events[evIdx++]);
        pl = planeAt(F, tau);
        if (pl.phase === 'sink' && !crashedFx) { crashedFx = true; splash(pl.x); sfx.splash(); shake = reduced ? 0 : 8; haptic('heavy'); counterTarget = 0; }
        if (pl.phase === 'glide' && !touchFx) { touchFx = true; status('ЗАХОД НА ПОСАДКУ'); }
        if (pl.phase === 'roll2' && !rollFx) { rollFx = true; confetti(pl.x, Y_DECK - 20, 90); P({ k: 'ring', x: pl.x, y: Y_DECK, life: .5, r: 10, grow: 160, col: '255,255,255', flat: true }); }
        if (!endFx && tau >= F.tauEnd) onFlightEnd();
        if (rollFx && !endFx && Math.random() < dt * 5) confetti(pl.x + rnd(-60, 60), Y_DECK - 20, 12);
      } else if (mode === 'done' && F) {
        pl = planeAt(F, F.tauEnd);
      } else {
        pl = { x: X_START, y: planeY(0) + Math.sin(anim * 30) * .6, h: 0, p: -.2, phase: 'idle', alpha: 1 };
      }
      const sp = SPEEDS[speedIdx], dtp = dt * Math.min(sp, 2.2);
      hitT = Math.max(0, hitT - dtp); boostT = Math.max(0, boostT - dtp); smokeT = Math.max(0, smokeT - dtp); shake = Math.max(0, shake - dtp * 26);
      curtain = Math.max(0, curtain - dt * 2.5);
      counter += (counterTarget - counter) * (1 - Math.exp(-dt * 9));

      // тангаж по касательной траектории
      let target = 0;
      if (mode === 'fly' && pl.phase !== 'idle') {
        const nx = planeAt(F, Math.min(tau + .07, F.tauEnd + 1));
        const ddx = nx.x - pl.x, ddy = nx.y - pl.y;
        target = pl.phase === 'roll' || pl.phase === 'roll2' || pl.phase === 'stop' ? 0 : clamp(Math.atan2(ddy, Math.max(1, ddx)), -.55, pl.phase === 'sink' || pl.phase === 'fly' && F.res.crashed && F.tFlyEnd - tau < 1.2 ? 1.25 : .62);
        if (pl.phase === 'climb') target = Math.min(target, -.05);
      }
      ang += (target - ang) * (1 - Math.exp(-dt * 8));
      let drawAng = ang + (hitT > 0 ? Math.sin(hitT * 24) * .45 * (hitT / .95) : 0);
      if (tumble > 0) { tumble += spinRate * dtp; spinRate = Math.max(1.5, spinRate - dtp * 2.5); drawAng = ang + tumble; }

      // шлейфы: дым после попадания, искры при бусте, струя
      if (mode === 'fly' && !reduced) {
        if (smokeT > 0 && pl.phase !== 'sink' && Math.random() < dt * 40) P({ k: 'smoke', x: pl.x - 40, y: pl.y, vx: -40, vy: rnd(-30, 10), life: rnd(.7, 1.2), r: rnd(9, 15), grow: 16, col: '70,74,92' });
        if (boostT > 0 && Math.random() < dt * 60) P({ k: 'spark', x: pl.x - 56, y: pl.y + rnd(-5, 5), vx: -90, vy: rnd(-20, 20), life: .4, r: rnd(3, 6), col: Math.random() < .5 ? '#ffe27a' : '#ff9a3d', drag: .96 });
      }
      stepParts(dtp);

      // камера
      const camT = clamp(pl.x - W * .3, 0, CAM_MAX);
      cam = mode === 'idle' ? 0 : camT;
      if (mode === 'done' && F && !F.res.crashed) cam = CAM_MAX;

      render(pl, drawAng, sp);
      hudT -= dt; if (hudT <= 0) { hudT = .08; updateHud(pl); }
    }

    function updateHud(pl) {
      const alt = Math.max(0, pl.h) * 100, p = clamp(pl.p, 0, 1.1), dist = Math.round(clamp(p, 0, 1) * 1500);
      $('amAlt').textContent = `${Math.round(alt)} м`;
      $('amDist').textContent = `${dist} м`;
      const m = counter / 10; $('amMult').textContent = `×${m.toFixed(2)}`;
      $('amMult').parentElement.classList.toggle('up', m >= 1.005); $('amMult').parentElement.classList.toggle('down', m < .995);
      const pr = mode === 'idle' ? 0 : clamp((pl.x - X_START) / (xw(1) + GLIDE_PX - X_START), 0, 1) * 100;
      $('amFill').style.width = pr + '%'; $('amPin').style.left = pr + '%';
    }

    function render(pl, drawAng, sp) {
      c.setTransform(kScale, 0, 0, kScale, 0, 0);
      const sx = shake ? rnd(-shake, shake) * .6 : 0, sy = shake ? rnd(-shake, shake) * .6 : 0;
      c.save(); c.translate(sx, sy);
      // небо
      const sky = c.createLinearGradient(0, 0, 0, Y_HOR); sky.addColorStop(0, '#2a86e0'); sky.addColorStop(.55, '#78c4f6'); sky.addColorStop(1, '#d9f1ff');
      c.fillStyle = sky; c.fillRect(-20, -20, W + 40, Y_HOR + 24);
      const sunx = 730 - cam * .02, sg = c.createRadialGradient(sunx, 118, 6, sunx, 118, 190); sg.addColorStop(0, 'rgba(255,250,210,1)'); sg.addColorStop(.18, 'rgba(255,240,170,.9)'); sg.addColorStop(.19, 'rgba(255,236,150,.35)'); sg.addColorStop(1, 'rgba(255,236,150,0)');
      c.fillStyle = sg; c.fillRect(sunx - 200, -80, 400, 400);
      // облака и птицы
      for (const l of [0, 1, 2]) {
        const par = [.07, .18, .38][l];
        c.fillStyle = ['rgba(255,255,255,.55)', 'rgba(255,255,255,.78)', 'rgba(255,255,255,.95)'][l];
        for (const cl of clouds) if (cl.l === l) { const x = mod(cl.x - cam * par + anim * (2 + l * 2.500), 3000) - 260; if (x > -150 && x < W + 50) cloudShape(c, x, cl.y * (1 - l * .08) + l * 20, cl.s * (.75 + l * .22)); }
      }
      c.strokeStyle = 'rgba(30,50,90,.55)'; c.lineWidth = 2.200; c.lineCap = 'round';
      for (const f of flocks) for (let i = 0; i < 5; i++) { const x = mod(f.x - cam * .3 + anim * 18, 4500) - 300 + i * 26, y = f.y + Math.sin(anim * 1.200 + i) * 6 + (i % 2) * 10, fl = Math.sin(anim * 9 + i * 1.500) * 5; if (x > -20 && x < W + 20) { c.beginPath(); c.moveTo(x - 9, y + fl); c.quadraticCurveTo(x - 4, y - 3, x, y); c.quadraticCurveTo(x + 4, y - 3, x + 9, y + fl); c.stroke(); } }
      // острова на горизонте
      for (let i = 0; i < 4; i++) {
        const x = mod(i * 1500 + 420 - cam * .22, 4100) - 400;
        if (x < -400 || x > W + 100) continue;
        c.fillStyle = '#6fa7b8'; c.beginPath(); c.moveTo(x, Y_HOR + 2); c.quadraticCurveTo(x + 90, Y_HOR - 70 - (i % 2) * 24, x + 190, Y_HOR - 30); c.quadraticCurveTo(x + 250, Y_HOR - 58, x + 330, Y_HOR + 2); c.closePath(); c.fill();
        c.fillStyle = '#4f9a86'; c.beginPath(); c.moveTo(x + 40, Y_HOR + 2); c.quadraticCurveTo(x + 110, Y_HOR - 46, x + 190, Y_HOR - 22); c.quadraticCurveTo(x + 240, Y_HOR - 34, x + 290, Y_HOR + 2); c.closePath(); c.fill();
      }
      // море
      const sea = c.createLinearGradient(0, Y_HOR, 0, H); sea.addColorStop(0, '#5cc6ee'); sea.addColorStop(.35, '#1b9ad8'); sea.addColorStop(1, '#0a5b98');
      c.fillStyle = sea; c.fillRect(-20, Y_HOR, W + 40, H - Y_HOR + 20);
      c.fillStyle = 'rgba(255,255,255,.5)'; c.fillRect(-20, Y_HOR - 1, W + 40, 2);
      for (let i = 0; i < 26; i++) { const x = mod(i * 97 - cam * .5 + Math.sin(anim * 2 + i) * 4, W + 120) - 60, y = Y_HOR + 10 + (i * 37) % 56; c.fillStyle = 'rgba(255,255,255,.3)'; c.fillRect(x, y, 16 + (i % 4) * 8, 2); }
      waveLine(c, cam, Y_HOR + 46, 3, 70, 1.100, .5, anim, 'rgba(255,255,255,.1)');
      waveLine(c, cam, Y_HOR + 84, 4, 90, 1.400, .7, anim, 'rgba(7,80,140,.22)');
      // скоростные линии
      if (mode === 'fly' && sp > 2) { c.strokeStyle = `rgba(255,255,255,${.14 + (sp - 2) * .06})`; c.lineWidth = 2; for (let i = 0; i < 14; i++) { const y = 30 + ((i * 83) % 360), x = mod(i * 211 - anim * 1400 * sp, W + 400) - 200; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 90 + sp * 24, y); c.stroke(); } }
      // мир
      c.save(); c.translate(-cam, 0);
      drawCarrier(c, START_DECK, cam, anim, false);
      drawCarrier(c, FIN_DECK, cam, anim, true);
      if (F && (mode === 'fly' || mode === 'done')) {
        const lead = 1.45;
        for (const ev of F.events) {
          if (ev.tau < tau - .01 && mode === 'fly' || mode === 'done' && ev.tau <= F.tauEnd) continue;
          const y = planeY(hAtP(F, ev.p)), x = xw(ev.p);
          if (ev.kind === 'add') { if (x > cam - 80 && x < cam + W + 80) drawAddItem(c, x + 24, y, ev.value, anim); }
          else if (ev.kind === 'mult') { if (x > cam - 80 && x < cam + W + 80) drawMultItem(c, x + 24, y, ev.value, anim); }
          else {
            const d = ev.tau - tau; if (d < 0 || d > lead) continue;
            const mx = x + 24 + d * 640, wob = Math.sin(anim * 11 + ev.p * 90) * 18 * (d / lead);
            drawMissile(c, mx, y + wob, Math.cos(anim * 11 + ev.p * 90) * .12 * (d / lead), anim);
            if (!reduced && Math.random() < .8) P({ k: 'smoke', x: mx + 62, y: y + wob, vx: 30, vy: rnd(-12, 12), life: .6, r: rnd(6, 11), grow: 14, col: '230,236,248' });
          }
        }
      }
      drawParts(true);
      if (pl.alpha > 0) {
        // тень на воде/палубе
        const onDeck = pl.phase === 'roll' || pl.phase === 'roll2' || pl.phase === 'stop' || pl.phase === 'idle' || pl.phase === 'glide' || pl.phase === 'climb' || (pl.phase === 'fly' && pl.x < START_DECK.x + START_DECK.len + 40) || pl.x > FIN_DECK.x && pl.x < FIN_DECK.x + FIN_DECK.len + 60;
        const gy = onDeck ? Y_DECK + 4 : Y_SEA + 14, hh = Math.max(0, (gy - pl.y) / 220);
        if (pl.phase !== 'sink') { c.fillStyle = `rgba(8,30,60,${clamp(.3 - hh * .18, .06, .3)})`; c.beginPath(); c.ellipse(pl.x, gy, 52 - hh * 12, 6 - hh, 0, 0, 7); c.fill(); }
        drawPlane(c, { x: pl.x, y: pl.y, ang: drawAng, t: anim, boost: boostT, alpha: pl.alpha, scale: 1 });
        if (hitT > 0 && pl.phase !== 'sink') { c.globalAlpha = clamp(hitT, 0, 1) * (.5 + .5 * Math.sin(hitT * 40)) * .28; c.fillStyle = '#ff2a2a'; c.beginPath(); c.ellipse(pl.x, pl.y, 66, 30, drawAng, 0, 7); c.fill(); c.globalAlpha = 1; }
      }
      drawParts(false);
      // передний план воды
      const fg = c.createLinearGradient(0, Y_SEA, 0, H); fg.addColorStop(0, 'rgba(32,158,222,.95)'); fg.addColorStop(1, 'rgba(8,76,132,.98)');
      c.beginPath(); c.moveTo(cam - 20, H);
      for (let x = cam - 20; x <= cam + W + 24; x += 14) c.lineTo(x, Y_SEA + 3 + Math.sin(x / 38 + anim * 1.800) * 3.200 + Math.sin(x / 17 - anim * 2.400) * 1.400);
      c.lineTo(cam + W + 24, H); c.closePath(); c.fillStyle = fg; c.fill();
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 2.200; c.beginPath();
      for (let x = cam - 20; x <= cam + W + 24; x += 14) { const y = Y_SEA + 3 + Math.sin(x / 38 + anim * 1.800) * 3.200 + Math.sin(x / 17 - anim * 2.400) * 1.400; x === cam - 20 ? c.moveTo(x, y) : c.lineTo(x, y); }
      c.stroke();
      c.restore();
      waveLine(c, cam, Y_SEA + 50, 5, 60, 1.700, 1.1, anim, 'rgba(6,66,118,.35)');
      waveLine(c, cam, Y_SEA + 82, 6, 80, 2, 1.350, anim, 'rgba(4,48,92,.4)');
      // счётчик над самолётом и всплывающие надписи
      c.save(); c.translate(-cam, 0);
      if ((mode === 'fly' || mode === 'done') && pl.alpha > .05) {
        const val = counter * bet / 10, low = counter < 9.99, cx = pl.x, cy = Math.max(46, pl.y - 66);
        c.font = '900 20px "Segoe UI",system-ui,sans-serif'; const txt = money(val) + ' ₴', tw = Math.max(92, c.measureText(txt).width + 34);
        c.globalAlpha = clamp(pl.alpha * 1.2, 0, 1);
        c.fillStyle = 'rgba(9,18,40,.86)'; c.strokeStyle = low ? '#ff7480' : '#5dffb4'; c.lineWidth = 2.500;
        c.beginPath(); c.moveTo(cx - tw / 2 + 14, cy - 16); c.lineTo(cx + tw / 2 - 14, cy - 16); c.arcTo(cx + tw / 2, cy - 16, cx + tw / 2, cy, 14); c.arcTo(cx + tw / 2, cy + 16, cx + tw / 2 - 14, cy + 16, 14);
        c.lineTo(cx + 8, cy + 16); c.lineTo(cx, cy + 25); c.lineTo(cx - 8, cy + 16); c.lineTo(cx - tw / 2 + 14, cy + 16); c.arcTo(cx - tw / 2, cy + 16, cx - tw / 2, cy, 14); c.arcTo(cx - tw / 2, cy - 16, cx - tw / 2 + 14, cy - 16, 14); c.closePath(); c.fill(); c.stroke();
        c.fillStyle = low ? '#ff9aa4' : '#c8ffe4'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, cx, cy + 1); c.globalAlpha = 1;
      }
      for (const p of pops) {
        const a = clamp(p.life / p.max, 0, 1), s = p.big ? 38 : 28, pop = 1 + Math.max(0, .35 - (p.max - p.life)) * 1.6;
        c.save(); c.globalAlpha = Math.min(1, a * 1.6); c.translate(p.x, p.y); c.scale(pop, pop);
        c.font = `900 ${s}px "Segoe UI",system-ui,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 7; c.strokeStyle = OL; c.fillStyle = p.col; c.strokeText(p.text, 0, 0); c.fillText(p.text, 0, 0); c.restore();
      }
      c.restore();
      if (curtain > 0) { c.fillStyle = `rgba(255,255,255,${curtain * .75})`; c.fillRect(-20, -20, W + 40, H + 40); }
      c.restore();
    }

    /* --- управление --- */
    root.addEventListener('click', e => {
      const sb = e.target.closest('[data-spd]');
      if (sb) { speedIdx = Number(sb.dataset.spd); try { localStorage.setItem('avi_speed', String(speedIdx)); } catch (_) {} renderSpeed(); tone(500 + speedIdx * 90, .06, 'triangle', .04); return; }
      const bb = e.target.closest('[data-bet]');
      if (bb) { const input = $('pxBet'); if (!input) return; input.value = bb.dataset.bet === 'max' ? Math.max(10, Math.min(10000, Math.floor(balance))) : bb.dataset.bet; tone(540, .04); }
    });
    $('amGo').onclick = start;
    api('/api/arcade/state').then(s => {
      if (dead) return; setWallet(s.balance); $('amGo').disabled = false; status('ГОТОВ К ВЗЛЁТУ');
      if (s.active?.game === 'aviamasters') log('Завершается незаконченный раунд прошлой версии — запуск будет доступен через несколько секунд.');
    }).catch(err => { $('pxWallet').textContent = 'Недоступен'; log(err.message); });
    raf = requestAnimationFrame(frame);

    return {
      // раунд уже рассчитан сервером, поэтому выйти посреди анимации безопасно
      danger: () => false,
      resumeMotion() {},
      destroy() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); }
    };
  }

  window.AviMasters = { game };
})();
