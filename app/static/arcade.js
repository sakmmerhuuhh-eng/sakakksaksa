/* OWERPASS Arcade — игры с основным балансом магазина. Исход каждого раунда считает сервер. */
(() => {
const $ = id => document.getElementById(id);
const tg = window.Telegram?.WebApp;
const U = '₴';
const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const S = {hist: [], cfg: null, balance: 0, active: null, bet: 50, sound: false, turbo: false, loaded: false};
let ctl = null;
try { S.sound = localStorage.getItem('arc_sound') === '1'; } catch (_) {}

const fmt = n => Number(n || 0).toLocaleString('ru-RU', {maximumFractionDigits: 2});
const ico = (name, cls='') => `<svg class="arc-icon-svg ${cls}" aria-hidden="true"><use href="#ico-${name}"></use></svg>`;
const mobileTelegram = () => !!(tg && ['ios','android'].includes(String(tg.platform || '').toLowerCase()) && tg.HapticFeedback);
const sleep = ms => new Promise(resolve => {
  let left = ms, started = 0, timer = 0, done = false;
  const finish = () => { if (done) return; done = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visibility); resolve(); };
  const run = () => { if (done || document.hidden) return; started = performance.now(); timer = setTimeout(finish, left); };
  const visibility = () => { if (document.hidden) { clearTimeout(timer); left = Math.max(0, left - (performance.now() - started)); } else if (left <= 0) finish(); else run(); };
  document.addEventListener('visibilitychange', visibility); run();
});
const rid = () => ((crypto.randomUUID && crypto.randomUUID()) || Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 40);
const post = (p, b) => api('/api/arcade/' + p, {method: 'POST', body: JSON.stringify({request_id: rid(), ...b})});
const get = p => api('/api/arcade/' + p);
const ask = msg => new Promise(res => tg?.showConfirm ? tg.showConfirm(msg, res) : res(confirm(msg)));

/* ---------- звук и вибро ---------- */
let ac;
const jackpotAudio = new Audio('/static/audio/jackpot-royal.wav'); jackpotAudio.preload = 'auto';
function playJackpot() { if (!S.sound) return; try { jackpotAudio.currentTime = 0; jackpotAudio.volume = .88; jackpotAudio.play().catch(() => {}); } catch (_) {} }
function tone(f, d = .09, type = 'sine', v = .05, when = 0) {
  if (!S.sound) return;
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + when;
    o.type = type; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + d + .02);
  } catch (_) {}
}
const sfx = {
  tick: () => tone(900 + Math.random() * 300, .03, 'square', .015),
  click: () => tone(520, .05, 'triangle', .04),
  gem: n => tone(500 + n * 70, .14, 'triangle', .06),
  win: m => { if (Number(m) >= 10) { playJackpot(); return; } [523, 659, 784, 1047, 1319].slice(0, m >= 3 ? 4 : 3).forEach((f, i) => tone(f, .22, 'triangle', .06, i * .09)); },
  lose: () => [330, 262, 196].forEach((f, i) => tone(f, .22, 'sawtooth', .04, i * .11)),
  boom: () => { tone(90, .5, 'sawtooth', .12); tone(60, .6, 'square', .08, .05); },
  stop: () => tone(260, .08, 'square', .05)
};
const hap = k => { if (!mobileTelegram()) return; try { k === 'ok' || k === 'bad' ? tg.HapticFeedback.notificationOccurred(k === 'ok' ? 'success' : 'error') : tg.HapticFeedback.impactOccurred(k || 'light'); } catch (_) {} };

/* ---------- частицы ---------- */
const FX = {
  ps: [], cv: null, cx: null, on: false,
  ensure() {
    if (this.cv) return;
    const c = document.createElement('canvas'); c.id = 'arcFx'; document.body.appendChild(c);
    this.cv = c; this.cx = c.getContext('2d');
    const rs = () => { const d = devicePixelRatio || 1; c.width = innerWidth * d; c.height = innerHeight * d; this.cx.setTransform(d, 0, 0, d, 0, 0); };
    rs(); addEventListener('resize', rs);
  },
  add(p) { this.ps.push(p); if (!this.on) { this.on = true; requestAnimationFrame(() => this.loop()); } },
  burst(x, y, n = 26) {
    if (reduced) return; this.ensure();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = 3 + Math.random() * 8;
      this.add({x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4, g: .3, life: 0, max: 60 + Math.random() * 40,
        size: 4 + Math.random() * 7, shape: i % 3, color: ['#7dffc4','#ffd166','#6fd3ff','#ff8fba'][i % 4],
        rot: 0, vr: (Math.random() - .5) * .3});
    }
  },
  shower(n = 40) {
    if (reduced || n < 1) return; this.ensure();
    for (let i = 0; i < n; i++) this.add({x: Math.random() * innerWidth, y: -20 - Math.random() * 260, vx: (Math.random() - .5) * 2,
      vy: 2 + Math.random() * 3, g: .9, life: 0, max: 70 + Math.random() * 25, shape: i % 3,
      color: ['#7dffc4','#ffd166','#6fd3ff','#ff8fba'][i % 4],
      size: 4 + Math.random() * 7, rot: 0, vr: (Math.random() - .5) * .2});
  },
  loop() {
    const cx = this.cx; cx.clearRect(0, 0, innerWidth, innerHeight);
    this.ps = this.ps.filter(p => p.life < p.max);
    for (const p of this.ps) {
      p.vx *= .99; p.vy += p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life++;
      cx.save(); cx.globalAlpha = Math.max(0, 1 - p.life / p.max); cx.translate(p.x, p.y); cx.rotate(p.rot);
      cx.fillStyle = p.color;
      if (p.shape === 0) { cx.beginPath(); cx.arc(0, 0, p.size / 2, 0, Math.PI * 2); cx.fill(); }
      else if (p.shape === 1) { cx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * .65); }
      else { cx.beginPath(); cx.moveTo(0, -p.size); cx.lineTo(p.size * .65, 0); cx.lineTo(0, p.size); cx.lineTo(-p.size * .65, 0); cx.closePath(); cx.fill(); }
      cx.restore();
    }
    if (document.hidden) { this.on = false; return; }
    if (this.ps.length) requestAnimationFrame(() => this.loop()); else { this.on = false; cx.clearRect(0, 0, innerWidth, innerHeight); }
  }
};
function celebrate(mult, winAmount) {
  sfx.win(mult); hap('ok');
  if (mult >= 10) FX.shower(120); else FX.burst(innerWidth / 2, innerHeight * .42, 28);
  const node = document.createElement('div'); node.className = 'arc-win-float'; node.textContent = `+${fmt(winAmount || 0)} ${U}`; document.body.appendChild(node);
  sleep(950).then(() => node.remove());
}
document.addEventListener('animationend', e => { const el=e.target; if (el instanceof HTMLElement && el.matches('.arc-stage.lose,.arc-stage.win,.arc-resbar,.dice-cube,.tile,.coin,.coin-shadow,.reel,.arcade')) el.style.willChange='auto'; });
document.addEventListener('transitionend', e => { const el=e.target; if (el instanceof HTMLElement && el.matches('.dice-track i')) el.style.willChange='auto'; });
document.addEventListener('visibilitychange', () => { document.body.classList.toggle('arc-page-hidden', document.hidden); if (!document.hidden) { if (FX.ps.length && !FX.on) { FX.on = true; requestAnimationFrame(() => FX.loop()); } if (window.Arcade?.resumeMotion) window.Arcade.resumeMotion(); } });

/* ---------- общие кусочки интерфейса ---------- */
function bezierProgress(t, x1=.2, y1=.8, x2=.2, y2=1) {
  const sample = (a,b,u) => 3*(1-u)*(1-u)*u*a + 3*(1-u)*u*u*b + u*u*u;
  let lo=0, hi=1, u=t; for(let i=0;i<12;i++){u=(lo+hi)/2; if(sample(x1,x2,u)<t) lo=u; else hi=u;} return sample(y1,y2,u);
}
const countTokens = new WeakMap();
function countTo(els, from, to, ms = 650, prefix = '') {
  const token = {}; els.forEach(e => { if (e) countTokens.set(e, token); });
  const t0 = performance.now();
  const step = now => {
    const p = Math.min(1, (now - t0) / ms), v = from + (to - from) * bezierProgress(p);
    els.forEach(e => { if (e && countTokens.get(e) === token) e.textContent = prefix + fmt(p < 1 ? v : to); });
    if (p < 1 && els.some(e => e && countTokens.get(e) === token)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function setBalance(v, animate = true) {
  const from = S.balance; S.balance = Number(v || 0);
  if (animate && !reduced) countTo([$('arcBalance'), $('arcBal')], from, S.balance, 400); else [$('arcBalance'), $('arcBal')].forEach(e => { if (e) { countTokens.set(e, null); e.textContent = fmt(S.balance); } });
  window.dispatchEvent(new CustomEvent('owerpass:balance', {detail: {balance: S.balance}}));
}

function betHTML() {
  return `<div class="arc-bet"><div class="arc-bet-in"><button type="button" data-bet="-">−</button><label><input id="arcBet" inputmode="decimal" autocomplete="off" value="${S.bet}"><span class="currency-mark">${U}</span></label><button type="button" data-bet="+">+</button></div>
  <div class="arc-bet-presets">${['½', '2×', '10', '100', '500', 'MAX'].map(x => `<button type="button" data-bet="${x}">${x}</button>`).join('')}</div></div>`;
}
function betValue() { return parseFloat(String($('arcBet')?.value || '').replace(',', '.')); }
function bindBet(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-bet]'); const inp = $('arcBet');
    if (!b || !inp) return;
    let v = betValue() || S.cfg.min; const k = b.dataset.bet, step = v < 100 ? 10 : v < 1000 ? 50 : 500;
    if (k === '-') v -= step; else if (k === '+') v += step; else if (k === '½') v /= 2; else if (k === '2×') v *= 2;
    else if (k === 'MAX') v = Math.min(S.balance, S.cfg.max); else v = +k;
    v = Math.max(S.cfg.min, Math.min(S.cfg.max, Math.floor(v * 100) / 100));
    inp.value = v; S.bet = v; sfx.click(); hap('light'); inp.dispatchEvent(new Event('input'));
  });
}
function getBet() {
  const v = betValue();
  if (!isFinite(v) || v < S.cfg.min || v > S.cfg.max) throw Error(`Ставка: от ${S.cfg.min} до ${fmt(S.cfg.max)} ${U}.`);
  if (v > S.balance) throw Error('Недостаточно средств на балансе магазина.');
  S.bet = v; return v;
}
function resultHTML(r) {
  const refund = r.payout === r.bet;
  const cls = r.win ? (Number(r.multiplier || 0) >= 10 ? 'win jackpot' : 'win') : refund ? 'push' : 'lose';
  const head = r.win ? `+${fmt(r.payout - r.bet)} ${U}` : refund ? `Возврат ${fmt(r.payout)} ${U}` : `−${fmt(r.bet)} ${U}`;
  const sub = r.payout > 0 ? `выплата ${fmt(r.payout)} · ×${r.multiplier.toFixed(2)}` : 'в этот раз не повезло';
  return `<div class="arc-resbar ${cls}"><b>${head}</b><small>${sub}</small></div>
  <details class="arc-fair"><summary>Проверить честность раунда</summary><small>HASH (БЫЛ ИЗВЕСТЕН ДО РАУНДА)</small><code>${r.hash}</code><small>SERVER SEED</small><code>${r.seed}</code><small>NONCE ${r.nonce} · CLIENT SEED ${r.client_seed}</small>
  <button type="button" data-verify="${r.seed}|${r.hash}">Проверить SHA-256</button><span class="vstat"></span></details>`;
}
function finalFx(r, anchor) {
  if (r.win) celebrate(r.multiplier, Math.max(0, Number(r.payout || 0) - Number(r.bet || 0))); else if (r.payout === 0) { sfx.lose(); hap('bad'); }
  setBalance(r.balance, !!r.win); loadHistory();
}

/* ---------- Dice ---------- */
function diceGame(root) {
  let mode = 'under', target = 50, rolling = false, dead = false;
  root.innerHTML = `<div class="arc-stage" id="dStage"><div class="dice-scene"><div class="dice-cube" id="dArt" aria-label="Игральный кубик"><i class="dice-face f1">●</i><i class="dice-face f2">● ●</i><i class="dice-face f3">● ● ●</i><i class="dice-face f4">● ● ● ●</i><i class="dice-face f5">● ● ● ● ●</i><i class="dice-face f6">● ● ● ● ● ●</i></div></div><div class="dice-num" id="dNum">50.00</div>
    <div class="dice-track" id="dTrack"><i id="dMark"></i><span style="left:0">0</span><span style="left:25%">25</span><span style="left:50%">50</span><span style="left:75%">75</span><span style="left:100%">100</span></div></div>
    <div class="arc-seg"><button type="button" data-m="under" class="on">Меньше</button><button type="button" data-m="over">Больше</button></div>
    <label class="arc-slider"><div class="arc-row"><span>Порог</span><b id="dTarget">50</b></div><input id="dRange" type="range" min="2" max="98" value="50"></label>
    <div class="arc-stats"><div><small>ШАНС</small><b id="dChance"></b></div><div><small>МНОЖИТЕЛЬ</small><b id="dMult"></b></div><div><small>ВЫИГРЫШ</small><b id="dPay"></b></div></div>
    ${betHTML()}<button class="arc-go" id="dGo" type="button">${ico('dice','button-art') } Бросить</button><div class="arc-res" id="dRes"></div>`;
  bindBet(root);
  const chance = () => mode === 'under' ? target : 100 - target;
  const mult = () => Math.floor(S.cfg.rtp / (chance() / 100) * 100) / 100;
  function upd() {
    $('dTarget').textContent = target; $('dChance').textContent = chance() + '%'; $('dMult').textContent = '×' + mult().toFixed(2);
    $('dPay').textContent = fmt(Math.floor((betValue() || 0) * mult() * 100) / 100);
    const tr = $('dTrack'); tr.style.setProperty('--t', target + '%'); tr.classList.toggle('over', mode === 'over');
  }
  root.addEventListener('animationend', e => { if (e.target?.classList?.contains('dice-cube') || e.target?.classList?.contains('tile')) e.target.style.willChange = 'auto'; });
  root.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b || rolling) return; mode = b.dataset.m; root.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b)); sfx.click(); upd(); });
  $('dRange').addEventListener('input', e => { target = +e.target.value; if (!rolling) sfx.tick(); upd(); });
  root.addEventListener('input', e => { if (e.target.id === 'arcBet') upd(); });
  async function go() {
    if (rolling) return;
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    rolling = true; $('dGo').disabled = true; $('dRes').innerHTML = ''; $('dStage').className = 'arc-stage'; $('dStage').style.removeProperty('will-change'); $('dMark').classList.remove('on'); $('dMark').style.removeProperty('will-change');
    const num = $('dNum'); let n = 0; $('dArt').classList.remove('dice-roll','dice-land'); $('dArt').style.removeProperty('will-change'); hap('light');
    const fl = setInterval(() => { if (document.hidden) return; num.textContent = (Math.random() * 100).toFixed(2); if (++n % 3 === 0) sfx.tick(); }, 55);
    let r;
    try { [r] = await Promise.all([post('dice', {bet, mode, target}), sleep(reduced ? 50 : 600)]); }
    catch (e) { clearInterval(fl); rolling = false; $('dGo').disabled = false; return toast(e.message); }
    clearInterval(fl); if (dead) return;
    const to = r.result.roll, t0 = performance.now(), dur = reduced ? 1 : 900;
    $('dArt').classList.remove('dice-roll'); $('dArt').style.removeProperty('will-change'); void $('dArt').offsetWidth; if (!reduced) $('dArt').classList.add('dice-roll');
    const track = $('dTrack'); track.style.setProperty('--roll-x', `${track.clientWidth * to / 100}px`); $('dMark').classList.add('on');
    await new Promise(done => { const step = now => { const p = Math.min(1, (now - t0) / dur);
      num.textContent = (p < 1 ? Math.max(0, Math.min(100, to + (Math.random() - .5) * (1 - p) * 70)) : to).toFixed(2);
      p < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
    if (dead) return;
    $('dArt').classList.remove('dice-roll'); const face = Math.max(1,Math.min(6,Math.ceil(to/100*6))); const rx=[0,0,0,0,0,-90,90][face], ry=[0,0,-90,180,90,0,0][face]; $('dArt').style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`; $('dArt').classList.add('dice-land'); $('dStage').className = 'arc-stage ' + (r.win ? 'win' : 'lose'); const overlay=$('arcade'); overlay.classList.add('dice-land-shake'); overlay.style.willChange='transform'; sleep(120).then(()=>overlay.classList.remove('dice-land-shake')); 
    $('dRes').innerHTML = resultHTML(r); finalFx(r);
    rolling = false; $('dGo').disabled = false;
  }
  $('dGo').onclick = go; upd();
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- Монетка: серия ---------- */
function coinGame(root, resume) {
  let v = resume && resume.state === 'active' ? resume : null, busy = false, rot = 0, dead = false;
  const ladder = () => { let m = 10000, out = []; for (let i = 1; i <= S.cfg.coin_max; i++) { m = Math.floor(m * 194 / 100); out.push(m / 10000); } return out; };
  root.innerHTML = `<div class="arc-stage" id="cStage"><div class="coin-ladder" id="cLad"></div>
    <div class="coin-wrap"><div class="coin-shadow" id="cShadow"></div><div class="coin" id="cCoin"><div class="coin-core"><div class="face h">${ico('coin-head')}<small>ОРЁЛ</small></div><div class="face t">${ico('coin-tail')}<small>РЕШКА</small></div></div></div></div>
    <div class="coin-info" id="cInfo"></div></div>
    <div id="cSetup">${betHTML()}<button class="arc-go" id="cGo" type="button">${ico('coin-head','button-art') } Начать серию</button></div>
    <div id="cPlay" hidden><div class="arc-two"><button type="button" id="cH">${ico('coin-head','button-art') } Орёл</button><button type="button" id="cT">${ico('coin-tail','button-art')} Решка</button></div><button class="arc-go alt" id="cCash" type="button"></button></div>
    <div class="arc-res" id="cRes"></div>`;
  bindBet(root);
  const L = ladder();
  function draw() {
    const n = v ? v.streak : 0, active = v && v.state === 'active';
    $('cLad').innerHTML = L.map((m, i) => `<span class="${i < n ? 'done' : i === n && active ? 'next' : ''}">${i + 1}→ ×${m.toFixed(2)}</span>`).join('');
    $('cSetup').hidden = !!active; $('cPlay').hidden = !active;
    if (active) {
      $('cInfo').innerHTML = n ? `<b>×${v.mult.toFixed(2)}</b>Серия ${n} · можно забрать ${fmt(v.bet * v.mult)} ${U} или рискнуть ради ×${v.next_mult.toFixed(2)}` : `<b>Выбери сторону</b>Угадал — множитель ×1.94 и ты решаешь, забрать или рискнуть дальше`;
      $('cCash').textContent = n ? `Забрать ${fmt(Math.floor(v.bet * v.mult * 100) / 100)} ${U}` : 'Отменить раунд (вернуть ставку)';
      $('cCash').className = 'arc-go ' + (n ? 'alt' : 'ghost');
    }
    const sc = $('cLad'); const nx = sc.querySelector('.next'); if (nx) sc.scrollLeft = nx.offsetLeft - 80;
  }
  async function start() {
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    $('cGo').disabled = true; hap('light'); $('cRes').innerHTML = ''; $('cStage').className = 'arc-stage'; $('cStage').style.removeProperty('will-change');
    try { v = await post('start', {game: 'coin', bet}); setBalance(v.balance); sfx.click(); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('cGo').disabled = false; draw();
  }
  async function flip(side) {
    if (busy) return; busy = true; $('cH').disabled = $('cT').disabled = $('cCash').disabled = true;
    let r; try { r = await post('action', {action: 'flip', round_id: v.round_id, side}); } catch (e) { toast(e.message); busy = false; $('cH').disabled = $('cT').disabled = $('cCash').disabled = false; return; }
    const res = r.flips[r.flips.length - 1].res, coin = $('cCoin');
    coin.style.removeProperty('will-change'); coin.classList.remove('gold-hit','flipping'); $('cShadow').style.removeProperty('will-change'); $('cShadow').classList.remove('compress'); void coin.offsetWidth;
    rot = Math.ceil(rot / 360) * 360 + 1800 + (res === 't' ? 180 : 0);
    coin.style.setProperty('--coin-end', `${rot}deg`); coin.classList.remove('flipping'); void coin.offsetWidth; if (!reduced) coin.classList.add('flipping'); else coin.style.transform = `rotateY(${rot}deg)`;
    $('cShadow').classList.toggle('compress', !reduced); if (!reduced) for (let i = 0; i < 6; i++) sleep(i * 170).then(() => { if (!dead) sfx.tick(); });
    await sleep(reduced ? 50 : 1180); coin.classList.remove('flipping'); coin.style.transform = `rotateY(${rot}deg)`; if (dead) return;
    v = r; busy = false; $('cH').disabled = $('cT').disabled = $('cCash').disabled = false;
    if (r.state === 'done') { if (r.win) coin.classList.add('gold-hit'); $('cStage').className = 'arc-stage ' + (r.win ? 'win' : 'lose'); $('cPlay').hidden = true; $('cSetup').hidden = false; $('cRes').innerHTML = resultHTML(r); $('cInfo').innerHTML = res === side ? `<b>Максимум серии!</b>` : `<b>Выпало: ${res === 'h' ? 'орёл' : 'решка'}</b>`; finalFx(r); $('cLad').querySelectorAll('span').forEach((s, i) => s.classList.toggle('done', i < r.streak)); }
    else { sfx.gem(r.streak); hap('medium'); draw(); }
  }
  async function cash() {
    if (busy || !v) return; busy = true;
    try { const r = await post('action', {action: 'cashout', round_id: v.round_id}); v = r; $('cPlay').hidden = true; $('cSetup').hidden = false; $('cStage').className = 'arc-stage ' + (r.win ? 'win' : ''); $('cRes').innerHTML = resultHTML(r); finalFx(r); $('cInfo').innerHTML = r.win ? `<b>Забрал ×${r.multiplier.toFixed(2)}!</b>` : ''; }
    catch (e) { toast(e.message); }
    busy = false;
  }
  $('cCoin').addEventListener('animationend', () => { $('cCoin').style.willChange = 'auto'; });
  $('cGo').onclick = start; $('cH').onclick = () => flip('h'); $('cT').onclick = () => flip('t'); $('cCash').onclick = cash; draw();
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- Мины ---------- */
function minesGame(root, resume) {
  let v = resume && resume.state === 'active' ? resume : null, m = resume?.mines || 5, busy = false, dead = false;
  const minesMult = (mm, k) => { let p = 1; for (let i = 0; i < k; i++) p *= (25 - mm - i) / (25 - i); return Math.max(1, Math.floor(S.cfg.rtp / p * 100) / 100); };
  root.innerHTML = `<div class="arc-stage" id="mStage"><div class="mines-hud"><div><small>МНОЖИТЕЛЬ</small><b id="mM">×1.00</b></div><div style="text-align:right"><small>СЛЕДУЮЩАЯ КЛЕТКА</small><b id="mN" style="font-size:18px;color:#ffe3a1">—</b></div></div>
    <div class="mines-grid" id="mG">${Array.from({length: 25}, (_, i) => `<button type="button" class="tile" data-i="${i}" disabled></button>`).join('')}</div></div>
    <div id="mSetup">${betHTML()}<div class="arc-row"><span>Мин на поле</span><b id="mCnt"></b></div>
      <div class="mines-pick" id="mPick">${[1, 3, 5, 7, 10].map(x => `<button type="button" data-mc="${x}">${x}</button>`).join('')}</div>
      <div class="arc-row" style="margin-bottom:12px"><span id="mHint"></span></div><button class="arc-go" id="mGo" type="button">${ico('gem','button-art') } Начать игру</button></div>
    <div id="mPlay" hidden><button class="arc-go alt" id="mCash" type="button"></button></div><div class="arc-res" id="mRes"></div>`;
  bindBet(root);
  const tiles = () => [...$('mG').children];
  function pickUI() {
    $('mCnt').textContent = m; root.querySelectorAll('[data-mc]').forEach(b => b.classList.toggle('on', +b.dataset.mc === m));
    $('mHint').textContent = `Шанс безопасной клетки ${Math.round((25 - m) / 25 * 100)}% · первая = ×${minesMult(m, 1).toFixed(2)}`;
  }
  root.addEventListener('click', e => { const b = e.target.closest('[data-mc]'); if (b && !(v && v.state === 'active')) { m = +b.dataset.mc; sfx.click(); pickUI(); } });
  function hud(r) {
    const mm = $('mM'); const prev = Number(mm.dataset.value || 1); mm.dataset.value = r.mult; if (reduced) mm.textContent = '×' + r.mult.toFixed(2); else countTo([mm], prev, r.mult, 400, '×'); mm.classList.add('bump'); sleep(220).then(() => mm.classList.remove('bump'));
    $('mN').textContent = r.next_mult ? '×' + r.next_mult.toFixed(2) : '—';
    const n = r.revealed.length;
    $('mCash').textContent = n ? `Забрать ${fmt(Math.floor(r.bet * r.mult * 100) / 100)} ${U}` : 'Отменить раунд (вернуть ставку)';
    $('mCash').className = 'arc-go ' + (n ? 'alt' : 'ghost');
  }
  function paint(r) {
    tiles().forEach((t, i) => { t.style.removeProperty('will-change'); t.className = 'tile'; t.textContent = '';  t.disabled = !(r && r.state === 'active') || r.revealed.includes(i); if (r && r.revealed.includes(i)) { t.classList.add('safe'); t.innerHTML = ico('gem'); } });
    $('mSetup').hidden = !!(r && r.state === 'active'); $('mPlay').hidden = !(r && r.state === 'active');
    if (r && r.state === 'active') hud(r); else { $('mM').textContent = '×1.00'; $('mN').textContent = '—'; }
  }
  async function start() {
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    $('mGo').disabled = true; hap('light'); $('mRes').innerHTML = ''; $('mStage').className = 'arc-stage'; $('mStage').style.removeProperty('will-change');
    try { v = await post('start', {game: 'mines', bet, mines: m}); setBalance(v.balance); sfx.click(); paint(v); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('mGo').disabled = false;
  }
  async function revealBoard(r, hit) {
    const board = r.board || [];
    for (const [k, i] of board.filter(x => x !== hit).entries()) { await sleep(reduced ? 0 : 40); if (dead) return; const t = tiles()[i]; if (!r.revealed.includes(i)) { t.className = 'tile mine dim'; t.innerHTML = ico('mine'); } if (k < 6) sfx.tick(); }
    tiles().forEach((t, i) => { if (!board.includes(i) && !r.revealed.includes(i)) { t.className = 'tile dim'; t.innerHTML = ico('gem'); } });
  }
  async function reveal(i) {
    if (busy || !v) return; busy = true; tiles().forEach(t => t.disabled = true);
    let r; try { r = await post('action', {action: 'reveal', round_id: v.round_id, index: i}); } catch (e) { toast(e.message); busy = false; paint(v); return; }
    const t = tiles()[i]; v = r;
    if (r.state === 'active') { t.className = 'tile safe'; t.innerHTML = ico('gem'); sfx.gem(r.revealed.length); hap('light'); tiles().forEach((x, k) => x.disabled = r.revealed.includes(k)); hud(r); }
    else if (r.hit != null) {
      t.className = 'tile boom'; t.innerHTML = ico('explosion'); sfx.boom(); hap('heavy'); $('mStage').className = 'arc-stage lose';
      tiles().forEach(x => x.disabled = true); await revealBoard(r, r.hit); if (dead) return;
      $('mPlay').hidden = true; $('mSetup').hidden = false; $('mRes').innerHTML = resultHTML(r); finalFx(r);
    } else {                                                          // поле зачищено — автовыплата
      t.className = 'tile safe'; t.innerHTML = ico('gem'); await endCash(r);
    }
    busy = false;
  }
  async function endCash(r) {
    $('mStage').className = 'arc-stage ' + (r.win ? 'win' : ''); tiles().forEach(x => x.disabled = true);
    await revealBoard(r, -1); if (dead) return;
    $('mPlay').hidden = true; $('mSetup').hidden = false; $('mRes').innerHTML = resultHTML(r); finalFx(r);
  }
  async function cash() {
    if (busy || !v) return; busy = true;
    try { const r = await post('action', {action: 'cashout', round_id: v.round_id}); v = r; await endCash(r); } catch (e) { toast(e.message); }
    busy = false;
  }
  $('mG').addEventListener('click', e => { const t = e.target.closest('.tile'); if (t && !t.disabled) reveal(+t.dataset.i); });
  $('mGo').onclick = start; $('mCash').onclick = cash; pickUI(); paint(v);
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- Краш ---------- */
const ROCKET_WORLD = `<div class="crash-world" aria-hidden="true">
      <div class="crash-nebula nebula-a"></div><div class="crash-nebula nebula-b"></div>
      <div class="crash-orbit orbit-a"></div><div class="crash-orbit orbit-b"></div>
      <div class="crash-rocket-3d" id="kRocket">
        <div class="rocket-shadow"></div><div class="rocket-body"><i class="rocket-window"></i><i class="rocket-band"></i></div>
        <div class="rocket-nose"></div><div class="rocket-fin fin-left"></div><div class="rocket-fin fin-right"></div>
        <div class="rocket-engine"><i></i><b></b></div><div class="rocket-aura"></div>
      </div>
      <div class="crash-explosion-3d" id="kExplosion"><i></i><i></i><i></i><b></b><em></em></div>
      <div class="crash-speed-lines"></div>
    </div>`;
const PLANE_WORLD = `<div class="crash-world" aria-hidden="true"><div class="crash-plane" id="kRocket"><svg viewBox="0 0 140 76"><path d="M22 36 6 14h20l14 18Z" fill="#c92b2b" stroke="#2a0a0a" stroke-width="2"/><path d="M14 40Q18 28 46 27H100Q128 30 132 40 128 50 100 53H46Q18 52 14 40Z" fill="#e23a2e" stroke="#2a0a0a" stroke-width="2.5"/><rect x="40" y="10" width="68" height="9" rx="4" fill="#ff5a4a" stroke="#2a0a0a" stroke-width="2"/><rect x="36" y="52" width="64" height="9" rx="4" fill="#d93232" stroke="#2a0a0a" stroke-width="2"/><path d="M54 19 52 52M96 19 94 52" stroke="#2a0a0a" stroke-width="2.5"/><circle cx="82" cy="31" r="7" fill="#f3d2b0" stroke="#2a0a0a" stroke-width="2"/><path d="M75 29q7-9 14 0Z" fill="#333"/><rect x="132" y="22" width="4" height="36" rx="2" fill="#d6dde8" class="pl-prop"/><circle cx="58" cy="66" r="6" fill="#222"/><circle cx="92" cy="66" r="6" fill="#222"/><path d="M58 56v10M92 56v10" stroke="#2a0a0a" stroke-width="2.5"/></svg></div><div class="pl-label" id="kLabel">0.00</div><div class="crash-explosion-3d" id="kExplosion"><i></i><i></i><i></i><b></b><em></em></div></div>`;
function crashGame(root, resume, skin = 'rocket') {
  let round = null, running = false, cashing = false, dead = false, base = {perf: 0, el: 0}, raf = 0, pollId = 0, ended = false;
  root.innerHTML = `<div class="arc-stage crash-stage skin-${skin}" id="kStage"><canvas id="kCv"></canvas>
    ${skin === 'plane' ? PLANE_WORLD : ROCKET_WORLD}
    <div class="crash-mul" id="kMul">1.00×</div><div class="crash-sub" id="kSub">Запусти ракету и забери выигрыш до взрыва</div></div>
    ${skin === 'plane' ? `<div class="pl-hud"><div class="pl-stat"><small>ВЫСОТА</small><b id="kAlt">0.0m</b></div><div class="pl-stat"><small>ДИСТАНЦИЯ</small><b id="kDist">0.0m</b></div><div class="pl-speed" id="kSpd">${['<path d="M5 12h14M13 6l6 6-6 6"/>','<path d="M3 12h8M8 6l6 6-6 6M12 6l6 6-6 6"/>','<path d="M2 12h6M5 6l6 6-6 6M9 6l6 6-6 6M13 6l6 6-6 6"/>','<path d="M13 2 5 13h6l-1 9 9-12h-6Z"/>'].map(d => `<i><svg viewBox="0 0 24 24">${d}</svg></i>`).join('')}</div></div>` : ''}<div class="crash-hist" id="kHist"></div><div id="kSetup">${betHTML()}<div class="crash-auto"><label><input type="checkbox" id="kAutoOn"> Автовывод на</label><input type="number" id="kAuto" min="1.1" max="1000" step="0.1" value="2"><span>×</span></div><button class="arc-go" id="kGo" type="button">${ico('rocket','button-art')} Запустить</button></div>
    <div id="kPlay" hidden><button class="arc-go alt" id="kCash" type="button">Забрать</button></div><div class="arc-res" id="kRes"></div>`;
  bindBet(root);
  if (skin === 'plane') { $('kSub').textContent = 'Взлетай и забери выигрыш до ракеты'; $('kGo').innerHTML = `${ico('plane', 'button-art')} Взлёт`; }
  const cv = $('kCv'), cx = cv.getContext('2d'), g = S.cfg.growth;
  const stars = Array.from({length: 46}, () => ({x: Math.random(), y: Math.random() * 270, r: 1 + Math.random() * 1.6, a: .3 + Math.random() * .6, v: .3 + Math.random()}));
  const renderHist = () => { const h = $('kHist'); if (h) h.innerHTML = S.hist.slice(0, 15).map(v => { let cls = v >= 10 ? 'gold' : v >= 2 ? 'purple' : 'blue'; return `<span class="${cls}">x${v.toFixed(2)}</span>`; }).join(''); };
  const rocketEl = $('kRocket'), explosionEl = $('kExplosion');
  const colorFor = m => Number(m || 1) >= 5 ? '#f4c978' : '#70e6d0';
  const fit = () => { const d = devicePixelRatio || 1; cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d; cx.setTransform(d, 0, 0, d, 0, 0); };
  const tNow = () => base.el + (performance.now() - base.perf) / 1000;

  const pl = {clouds: Array.from({length: 9}, (_, i) => ({x: i / 9, y: .55 + (i * 37 % 40) / 100, s: .6 + (i * 53 % 70) / 100, v: 14 + i * 5}))};
  const PL_TXT = ['+2', '5', '×2', '×3', '×5'];
  function drawPlane(t, m, boom) {
    const W = cv.clientWidth, H = cv.clientHeight, px = W * .27, py = H * .5 + (boom ? 0 : Math.sin(t * 2.4) * 7 - Math.min(40, (m - 1) * 8));
    const sky = cx.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#0b1f9e'); sky.addColorStop(1, '#1d4fe0'); cx.fillStyle = sky; cx.fillRect(0, 0, W, H);
    pl.clouds.forEach(c => { const span = W * 1.5, x = ((c.x * span - t * c.v * 6) % span + span) % span - W * .25, y = H * c.y, r = 26 * c.s; cx.fillStyle = '#6f9cff55'; [[0, 0, 1], [1.1, .25, .8], [-1.1, .3, .75], [.4, .4, .9]].forEach(([a, b, k]) => { cx.beginPath(); cx.arc(x + a * r, y + b * r, r * k, 0, 7); cx.fill(); }); });
    for (let k = 0; k < 40; k++) {       // пузырьки с множителями
      const sx = 300 + k * 230 - t * 120; if (sx < -50) continue; if (sx > W + 50) break;
      const sy = H * (.14 + (k * 37 % 50) / 100), txt = PL_TXT[k % 5], num = txt[0] !== '+';
      if (num) { cx.fillStyle = '#0a1f7acc'; cx.strokeStyle = '#7fa6ff'; cx.lineWidth = 2; cx.beginPath(); cx.arc(sx, sy, 19, 0, 7); cx.fill(); cx.stroke(); }
      cx.fillStyle = num ? '#fff' : '#2effc0'; cx.font = '800 17px sans-serif'; cx.textAlign = 'center'; cx.fillText(txt, sx, sy + 6);
    }
    for (let k = 0; k < 30; k++) {       // ракеты-помехи
      const sx = 520 + k * 410 - t * 230; if (sx < -60) continue; if (sx > W + 60) break;
      const sy = H * (.12 + (k * 29 % 62) / 100); cx.fillStyle = '#fff'; cx.fillRect(sx, sy - 2, 26, 4); cx.fillStyle = '#ff4d4d'; cx.fillRect(sx - 5, sy - 2, 5, 4); cx.fillStyle = '#ffb347'; cx.fillRect(sx + 26, sy - 1, 9 + Math.random() * 5, 2);
    }
    cx.textAlign = 'left';
    if (!boom) for (let j = 1; j <= 9; j++) { cx.fillStyle = `rgba(15,15,30,${.55 - j * .055})`; cx.beginPath(); cx.arc(px - 40 - j * 13, py + 4 + Math.sin(t * 5 + j) * 3, 5 + j * .9, 0, 7); cx.fill(); }
    if (rocketEl) { rocketEl.style.left = px + 'px'; rocketEl.style.top = py + 'px'; rocketEl.style.setProperty('--flight-angle', Math.sin(t * 2.4) * -4 + 'deg'); rocketEl.classList.toggle('is-hidden', !!boom); }
    const lb = $('kLabel'); if (lb) { lb.style.left = px + 'px'; lb.style.top = py - 52 + 'px'; lb.hidden = !!boom; }
    if (explosionEl) { explosionEl.style.left = px + 'px'; explosionEl.style.top = py + 'px'; explosionEl.classList.toggle('is-active', !!boom); }
    const alt = $('kAlt'); if (alt) { alt.textContent = (25 + (m - 1) * 85).toFixed(1) + 'm'; $('kDist').textContent = (t * 42).toFixed(1) + 'm'; $('kSpd').querySelectorAll('i').forEach((e, i) => e.classList.toggle('on', i === (m < 1.5 ? 0 : m < 3 ? 1 : m < 10 ? 2 : 3))); }
  }
  function draw(t, m, boom) {
    if (cv.width !== Math.round(cv.clientWidth * (devicePixelRatio || 1)) || cv.height !== Math.round(cv.clientHeight * (devicePixelRatio || 1))) fit();
    if (skin === 'plane') return drawPlane(t, m, boom);
    const W = cv.clientWidth, H = cv.clientHeight, pad = 26;
    const sky = cx.createLinearGradient(0, 0, 0, H); if (skin === 'plane') { sky.addColorStop(0, '#171447'); sky.addColorStop(.55, '#6b2f7a'); sky.addColorStop(1, '#ff9b6b'); } else { sky.addColorStop(0, '#07122a'); sky.addColorStop(1, '#0d2f52'); } cx.fillStyle = sky; cx.fillRect(0, 0, W, H);
    stars.forEach(s => { cx.globalAlpha = s.a; cx.fillStyle = '#fff'; cx.fillRect(s.x * W, (s.y + t * s.v * 18) % H, s.r, s.r); }); cx.globalAlpha = 1;
    const tMax = Math.max(5, t * 1.1), yMax = Math.max(2, m * 1.2);
    const X = tt => pad + tt / tMax * (W - pad * 2), Y = tt => H - pad - (Math.exp(g * tt) - 1) / (yMax - 1) * (H - pad * 2 - 40);
    cx.strokeStyle = '#ffffff12'; cx.lineWidth = 1; cx.font = '10px sans-serif'; cx.fillStyle = '#7f98b6';
    [1.5, 2, 3, 5, 10, 20, 50, 100].filter(k => k < yMax).forEach(k => { const y = H - pad - (k - 1) / (yMax - 1) * (H - pad * 2 - 40); cx.beginPath(); cx.moveTo(pad, y); cx.lineTo(W - pad, y); cx.stroke(); cx.fillText(k + '×', 4, y - 3); });
    const c = boom ? '#ef4444' : colorFor(m); cx.beginPath(); cx.moveTo(X(0), Y(0));
    for (let i = 1; i <= 90; i++) { const tt = t * i / 90; cx.lineTo(X(tt), Y(tt)); }
    cx.lineWidth = 4; cx.strokeStyle = c; cx.shadowColor = c; cx.shadowBlur = 12; cx.lineJoin = 'round'; if (boom) cx.setLineDash([9,6]); cx.stroke(); cx.setLineDash([]); cx.shadowBlur = 0;
    if (!boom) { for (let j=0;j<9;j++){ const tt=Math.max(0,t-j*.035); cx.globalAlpha=1-j/10; cx.fillStyle=c; cx.beginPath(); cx.arc(X(tt),Y(tt),Math.max(1.2,3-j*.2),0,Math.PI*2); cx.fill(); } cx.globalAlpha=1; }
    cx.lineTo(X(t), H - pad); cx.lineTo(X(0), H - pad); cx.closePath(); const fg = cx.createLinearGradient(0, 0, 0, H); fg.addColorStop(0, c + '44'); fg.addColorStop(1, c + '00'); cx.fillStyle = fg; cx.fill();
    const px = X(t), py = Y(t), ang = Math.atan2(-(Y(t) - Y(Math.max(0, t - .05))), X(t) - X(Math.max(0, t - .05)));
    if (rocketEl) {
      rocketEl.style.left = `${px}px`; rocketEl.style.top = `${py}px`;
      rocketEl.style.setProperty('--flight-angle', skin === 'plane' ? `${-Math.min(32, ang * 180 / Math.PI * .6)}deg` : `${Math.max(25, Math.min(90, 90 - ang * 180 / Math.PI))}deg`);
      rocketEl.classList.toggle('is-hidden', !!boom);
    }
    if (explosionEl) {
      explosionEl.style.left = `${px}px`; explosionEl.style.top = `${py}px`;
      explosionEl.classList.toggle('is-active', !!boom);
    }
  }
  const show = (t, m, boom) => { draw(t, m, boom); if (skin === 'plane' && $('kLabel') && round) $('kLabel').textContent = fmt(Math.floor(round.bet * m * 100) / 100) + ' ' + U; $('kMul').textContent = m.toFixed(2) + '×'; $('kMul').style.color = boom ? '#ff5d73' : colorFor(m); };
  function loop() {
    if (!running || dead || document.hidden) return;
    const t = tNow(), m = Math.exp(g * t); if (reduced) { $('kMul').textContent = m.toFixed(2) + '×'; $('kMul').style.color = '#22d3a6'; } else show(t, m);
    $('kCash').textContent = `Забрать ${fmt(Math.floor(round.bet * m * 100) / 100)} ${U}`; raf = requestAnimationFrame(loop);
  }
  function begin(v) {
    round = v; ended = false; cashing = false; running = true; base = {perf: performance.now(), el: v.elapsed};
    $('kSetup').hidden = true; $('kPlay').hidden = false; $('kCash').disabled = false; $('kRes').innerHTML = ''; $('kStage').className = 'arc-stage crash-stage skin-' + skin + '';
    $('kSub').textContent = v.auto ? `Автовывод на ${v.auto.toFixed(2)}×` : (skin === 'plane' ? 'Жми «Забрать» пока самолёт в воздухе!' : 'Жми «Забрать» пока ракета летит!');
    $('kRocket')?.classList.remove('is-hidden'); $('kExplosion')?.classList.remove('is-active');
    loop(); clearInterval(pollId); pollId = setInterval(poll, 320);
  }
  async function poll() {
    if (!running || cashing) return;
    try { const r = await post('action', {action: 'poll', round_id: round.round_id}); if (r.state === 'done' && running && !cashing) finish(r); } catch (_) {}
  }
  async function finish(r) {
    if (ended) return; ended = true; running = false; clearInterval(pollId); cancelAnimationFrame(raf); setBalance(r.balance, r.cash > 0);
    const crashT = Math.log(r.crash) / g, won = r.cash > 0; S.hist.unshift(r.crash); renderHist();
    $('kPlay').hidden = true; $('kSetup').hidden = false;
    if (won) {
      const ct = Math.log(r.cash) / g; show(ct, r.cash); $('kStage').className = 'arc-stage crash-stage skin-' + skin + ' win'; $('kSub').textContent = `Забрал ×${r.cash.toFixed(2)}`;
      $('kRes').innerHTML = resultHTML(r); finalFx(r);
      if (!reduced) { const from = performance.now(), dur = Math.max(500, Math.min(2800, (crashT - ct) * 1000));
        await new Promise(done => { const st = now => { if (dead) return done(); const p = Math.min(1, (now - from) / dur), t = ct + (crashT - ct) * p; show(t, Math.exp(g * t)); p < 1 ? requestAnimationFrame(st) : done(); }; requestAnimationFrame(st); });
      }
      if (dead) return; show(crashT, r.crash, true); $('kSub').textContent = (skin === 'plane' ? `Самолёт улетел на ×${r.crash.toFixed(2)}` : `Ракета улетела на ×${r.crash.toFixed(2)}`);
    } else {
      show(crashT, r.crash, true); sfx.boom(); hap('heavy'); $('kStage').className = 'arc-stage crash-stage skin-' + skin + ' lose shake'; $('kSub').textContent = (skin === 'plane' ? `Сбит ракетой на ×${r.crash.toFixed(2)}` : `Взрыв на ×${r.crash.toFixed(2)}`);
      $('kRes').innerHTML = resultHTML(r); finalFx(r);
    }
  }
  async function start() {
    let bet, auto = 0; try { bet = getBet(); } catch (e) { return toast(e.message); }
    if ($('kAutoOn').checked) { auto = parseFloat($('kAuto').value); if (!(auto >= 1.1 && auto <= 1000)) return toast('Автовывод: от 1.1 до 1000'); }
    $('kGo').disabled = true; hap('light'); $('kStage').style.removeProperty('will-change');
    try { const v = await post('start', {game: 'crash', bet, auto: auto || 0}); setBalance(v.balance); sfx.click(); begin(v); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('kGo').disabled = false;
  }
  async function cash() {
    if (!running || cashing) return; cashing = true; const t = tNow(); $('kCash').disabled = true; sfx.click(); hap('medium');
    try { const r = await post('action', {action: 'cashout', round_id: round.round_id, t}); finish(r); }
    catch (e) { toast(e.message); cashing = false; $('kCash').disabled = false; }
  }
  $('kGo').onclick = start; $('kCash').onclick = cash;
  addEventListener('resize', fit); fit(); show(0, 1); renderHist();
  if (resume && resume.state === 'active') begin(resume);
  return {destroy() { dead = true; running = false; clearInterval(pollId); cancelAnimationFrame(raf); removeEventListener('resize', fit); }, resumeMotion() { if (running && !dead && !document.hidden) { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); } }, danger: () => running && !cashing};
}

/* ---------- Слоты ---------- */
function slotsGame(root) {
  let spinning = false, dead = false;
  const SLOT_ART = ['casino-gem.svg','casino-seven.svg','casino-bell.svg','casino-lemon.svg','casino-cherry.svg','casino-snowflake.svg'];
  const slotNames = ['gem','seven','bell','lemon','cherry','snowflake'];
  const slotImg = i => ico(slotNames[i] || 'gem');
  const sy = S.cfg.slots.map((x, i) => i);
  root.innerHTML = `<div class="slot-machine" id="sMach"><div class="slot-reels">${[0, 1, 2].map(i => `<div class="reel" id="reel${i}"><div class="strip" id="strip${i}"><div data-symbol="${sy[(i * 2) % sy.length]}">${slotImg(sy[(i * 2) % sy.length])}</div></div></div>`).join('')}<div class="payline"></div></div></div>
    <div class="paytable">${S.cfg.slots.map((x, i) => `<div>${slotImg(i)}<b>×${x.x}</b></div>`).join('')}<div>${slotImg(4)}${slotImg(4)}<b>×${S.cfg.slots_two}</b></div><div>${slotImg(4)}<b>×${S.cfg.slots_one}</b></div></div>
    <label class="arc-row" style="margin-bottom:10px"><span>Быстрый спин</span><input type="checkbox" id="sTurbo"></label>
    ${betHTML()}<button class="arc-go" id="sGo" type="button">${ico('seven','button-art') } Крутить</button><div class="arc-res" id="sRes"></div>`;
  bindBet(root);
  const cellH = () => $('reel0').clientHeight;
  const rnd = () => Math.floor(Math.random() * sy.length);
  async function spin() {
    if (spinning) return;
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    spinning = true; hap('light'); $('sGo').disabled = true; $('sRes').innerHTML = ''; $('sMach').classList.remove('win'); [0,1,2].forEach(i=>{const re=$('reel'+i); re.classList.remove('hit'); re.style.removeProperty('will-change');});
    let r; try { r = await post('slots', {bet}); } catch (e) { spinning = false; $('sGo').disabled = false; return toast(e.message); }
    const turbo = $('sTurbo').checked, cell = cellH(), res = r.result.reels;
    const near = res[0] === res[1] && res[1] !== res[2];
    const durs = (turbo ? [450, 650, 850] : [1100, 1650, 2200]).map((d, i) => i === 2 && near && !turbo ? d + 700 : d);
    await Promise.all([0, 1, 2].map(async i => {
      const reel = $('reel' + i), strip = $('strip' + i), prev = strip.lastElementChild.textContent;
      const items = [prev, ...Array.from({length: 18}, rnd), sy[res[i]]];
      strip.style.transition = 'none'; strip.style.transform = 'translateY(0)'; strip.innerHTML = items.map(x => `<div data-symbol="${x}">${slotImg(x)}</div>`).join(''); void strip.offsetWidth;
      reel.classList.add('spin'); const d = reduced ? 50 : durs[i];
      strip.style.transition = `transform ${d}ms cubic-bezier(.12,.72,.16,1)`; strip.style.transform = `translateY(-${(items.length - 1) * cell}px)`;
      const tk = setInterval(() => { if (!document.hidden) sfx.tick(); }, 90);
      await sleep(d + 30); clearInterval(tk); if (dead) return; reel.classList.remove('spin'); sfx.stop(); hap('light');
      strip.style.transition = 'none'; strip.style.transform = 'translateY(0)'; strip.innerHTML = `<div data-symbol="${res[i]}">${slotImg(res[i])}</div>`;
    }));
    if (dead) return;
    if (r.payout > 0) { $('sMach').classList.add('win'); if (r.result.line === 'three') [0, 1, 2].forEach(i => { const re=$('reel'+i); re.style.removeProperty('will-change'); void re.offsetWidth; re.classList.add('hit'); }); sleep(2600).then(() => [0, 1, 2].forEach(i => $('reel' + i)?.classList.remove('hit'))); }
    $('sRes').innerHTML = resultHTML(r); finalFx(r);
    spinning = false; $('sGo').disabled = false;
  }
  $('sGo').onclick = spin;
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- Коллекционные изображения подарков из каталога Telegram ---------- */
const nftFallback = `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="nft-fb" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#effcff"/><stop offset=".48" stop-color="#70cbe7"/><stop offset="1" stop-color="#274c79"/></linearGradient></defs><path d="M50 7 83 27 83 69 50 92 17 69 17 27Z" fill="url(#nft-fb)" stroke="#e9fcff" stroke-width="3"/><path d="M17 27 50 47 83 27M50 47V92M32 17 50 29 68 17" fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="2"/><circle cx="50" cy="48" r="9" fill="#fff" fill-opacity=".35"/></svg>`;
const nftStickerUrl = id => `/api/arcade/telegram-gift-sticker?file_id=${encodeURIComponent(id || '')}`;
const giftRequestId = () => ((crypto.randomUUID && crypto.randomUUID()) || Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 48);
function colorHex(v) { return `#${Math.max(0, Number(v || 0)).toString(16).padStart(6, '0').slice(-6)}`; }
async function renderTgsGift(url, container) {
  if (!container) return false;
  const showFallback = () => { container.innerHTML = nftFallback; container.classList.add('gift-vector-fallback'); };
  try {
    if (!url || !window.pako || !window.lottie) throw new Error('TGS runtime unavailable');
    const response = await fetch(url, { credentials: 'same-origin', cache: 'force-cache' });
    if (!response.ok) throw new Error('TGS unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    let json;
    try { json = JSON.parse(new TextDecoder().decode(window.pako.ungzip(bytes))); }
    catch (_) { json = JSON.parse(new TextDecoder().decode(window.pako.inflate(bytes))); }
    container.innerHTML = '';
    window.lottie.loadAnimation({ container, renderer: 'svg', loop: true, autoplay: true, animationData: json });
    container.classList.add('gift-tgs-ready'); return true;
  } catch (_) { showFallback(); return false; }
}
function giftArt(g, extra = '') {
  const file = g.sticker_file_id || '';
  const url = g.image_url || (file && !file.startsWith('cdn:') ? nftStickerUrl(file) : '');
  const bg = g.background || {};
  const style = bg.center_color !== undefined
    ? `style="--gift-center:${colorHex(bg.center_color)};--gift-edge:${colorHex(bg.edge_color)};--gift-text:${colorHex(bg.text_color)}"` : '';
  return `<div class="gshop-art ${extra}" ${style} data-gift-file="${esc(file)}" data-animated="${g.animated ? '1' : '0'}">${url && !g.animated ? `<img src="${url}" alt="${esc(g.name || 'Подарок Telegram')}" loading="lazy">` : nftFallback}</div>`;
}
function activateGiftArt(root) {
  root.querySelectorAll('.gshop-art[data-animated="1"]').forEach(node => {
    if (node.dataset.giftFile) renderTgsGift(nftStickerUrl(node.dataset.giftFile), node);
  });
  root.querySelectorAll('.gshop-art img').forEach(img => img.addEventListener('error', () => {
    img.replaceWith(document.createRange().createContextualFragment(nftFallback));
  }, { once: true }));
}
function rarityName(r) { return ({common:'ОБЫЧНЫЙ',rare:'РЕДКИЙ',epic:'ЭПИЧЕСКИЙ',legendary:'ЛЕГЕНДАРНЫЙ'})[r] || 'КОЛЛЕКЦИОННЫЙ'; }
function giftShopCard(g) {
  const priceNote = g.market_priced
    ? `Floor коллекции · ${fmt(g.market_floor_usd)} USD${g.price_capped ? ' · лимит 100 000 ₴' : ''}`
    : 'Визуальный предмет · рыночный floor не найден';
  return `<article class="gshop-card rarity-${esc(g.rarity || 'common')}">${giftArt(g)}<div class="gshop-info"><span class="gshop-rarity">${g.market_priced ? 'MARKET FLOOR' : rarityName(g.rarity)}</span><b>${esc(g.name || 'Telegram Gift')}</b><small>${priceNote}</small><strong>${fmt(g.price)} ${U}</strong><button type="button" data-gift-buy="${esc(g.key)}">Купить за ${fmt(g.price)} ${U}</button>${g.owned ? `<em>В коллекции: ${g.owned}</em>` : ''}</div></article>`;
}
function giftInventoryCard(g) {
  const equipped = Number(g.equipped_slot) >= 0;
  const valueNote = g.market_priced ? `Ориентир floor: ${fmt(g.price)} ${U}` : `Внутренняя стоимость: ${fmt(g.price)} ${U}`;
  return `<article class="gshop-card rarity-${esc(g.rarity || 'common')} ${equipped ? 'is-equipped' : ''}" data-inventory-card="${g.id}">${giftArt(g)}<div class="gshop-info"><span class="gshop-rarity">${rarityName(g.rarity)}</span><b>${esc(g.name || 'Подарок')}</b><small>${valueNote} · куплено за ${fmt(g.paid_price ?? g.price)} ${U}</small>${equipped ? `<em>В профиле · слот ${Number(g.equipped_slot)+1}</em>` : `<select class="gshop-slot" data-gift-slot="${g.id}" aria-label="Слот профиля"><option value="0">Слот профиля 1</option><option value="1">Слот профиля 2</option><option value="2">Слот профиля 3</option></select>`}<button type="button" data-gift-equip="${g.id}" data-slot="${equipped ? -1 : 0}">${equipped ? 'Снять с профиля' : 'Поставить в профиль'}</button></div></article>`;
}
async function loadGiftShopData() {
  const [shop, inventory] = await Promise.all([get('gift-catalog'), get('gift-inventory')]);
  return { shop, inventory };
}
function giftsGame(root) {
  let dead = false, tab = 'shop', data = null, search = '';
  root.innerHTML = `<section class="gshop-head"><div class="eyebrow">COLLECTIBLE GIFT ART</div><h3>Подарки для профиля</h3><p>Покупай изображения коллекционных подарков за баланс магазина, собирай коллекцию и выставляй до трёх предметов в профиле. Это внутриигровые предметы, не передача NFT в Telegram.</p><div class="gshop-wallet">БАЛАНС <b id="giftShopBalance">—</b></div></section><div class="gshop-tabs"><button type="button" data-gift-tab="shop" class="active">Магазин</button><button type="button" data-gift-tab="collection">Моя коллекция <i id="giftOwnCount">0</i></button></div><div class="gshop-search"><input id="giftSearch" type="search" placeholder="Найти подарок…"><span id="giftCatalogCount"></span></div><div id="giftShopGrid"><div class="casino-empty">Загружаем коллекцию подарков…</div></div><div class="gshop-note">Цены привязаны к минимальному floor коллекций на рынке (снимок 19.12.2026) и пересчитаны в гривну по курсу НБУ на 20.12.2026. Floor — ориентир коллекции: конкретная модель, фон и номер NFT могут стоить иначе. Это игровые изображения, не передача NFT в Telegram.</div>`;
  const grid = $('giftShopGrid');
  function render() {
    if (!data || dead) return;
    $('giftShopBalance').textContent = `${fmt(data.inventory.balance)} ${U}`;
    $('giftOwnCount').textContent = data.inventory.items.length;
    root.querySelectorAll('[data-gift-tab]').forEach(b => b.classList.toggle('active', b.dataset.giftTab === tab));
    if (tab === 'collection') {
      const items = data.inventory.items;
      $('giftCatalogCount').textContent = `${items.length} предметов`;
      grid.innerHTML = items.length ? `<div class="gshop-grid">${items.filter(g => !search || g.name.toLowerCase().includes(search)).map(giftInventoryCard).join('')}</div>` : '<div class="casino-empty gshop-empty">Коллекция пока пустая. Купи первый подарок в магазине.</div>';
    } else {
      const items = data.shop.items.filter(g => !search || `${g.name} ${g.emoji} ${g.rarity}`.toLowerCase().includes(search));
      $('giftCatalogCount').textContent = `${data.shop.items.length} дизайнов`;
      const catalogNote = root.querySelector('.gshop-note'); if (catalogNote) { const priced = data.shop.items.filter(g => g.market_priced).length; const visual = data.shop.items.length - priced; catalogNote.innerHTML = `${data.shop.items.length} изображений: ${priced} дизайнов имеют рыночный floor, ${visual} доступны как визуальные предметы без найденной рыночной цены. Снимок рынка: 19.12.2026; пересчёт в ₴ по курсу НБУ на 20.12.2026. Это floor всей коллекции, а не точная цена конкретного NFT: модель, фон и номер меняют стоимость. <a href="https://fawristars.com/en/telegram-gift-price/" target="_blank" rel="noopener noreferrer">Источник рыночных цен</a>. Покупки и апгрейды действуют только внутри игры.`; }
      grid.innerHTML = items.length ? `<div class="gshop-grid">${items.map(giftShopCard).join('')}</div>` : '<div class="casino-empty">Ничего не найдено.</div>';
    }
    activateGiftArt(grid);
  }
  async function reload() {
    try { data = await loadGiftShopData(); render(); }
    catch (e) { if (!dead) grid.innerHTML = `<div class="casino-empty gshop-empty">${esc(e.message)}<small>Проверь соединение с сервером и повтори загрузку каталога.</small></div>`; }
  }
  root.addEventListener('input', e => { if (e.target.id === 'giftSearch') { search = e.target.value.trim().toLowerCase(); render(); } });
  root.addEventListener('click', async e => {
    const tabBtn = e.target.closest('[data-gift-tab]');
    if (tabBtn) { tab = tabBtn.dataset.giftTab; render(); return; }
    const buy = e.target.closest('[data-gift-buy]');
    if (buy) {
      if (buy.disabled) return;
      buy.disabled = true; buy.textContent = 'Покупка…';
      try {
        const result = await api('/api/arcade/gift-buy', { method:'POST', body:JSON.stringify({request_id:giftRequestId(), gift_key:buy.dataset.giftBuy}) });
        setBalance(result.balance, true); toast('Подарок добавлен в коллекцию.'); await reload();
      } catch (err) { toast(err.message); buy.disabled = false; buy.textContent = `Купить`; }
      return;
    }
    const equip = e.target.closest('[data-gift-equip]');
    if (equip) {
      const selector = root.querySelector(`[data-gift-slot="${equip.dataset.giftEquip}"]`);
      const slot = Number(equip.dataset.slot) < 0 ? -1 : Number(selector?.value ?? 0);
      equip.disabled = true;
      try {
        data.inventory = await api('/api/arcade/gift-equip', { method:'POST', body:JSON.stringify({item_id:Number(equip.dataset.giftEquip), slot}) });
        data.inventory.items.forEach(x => { if (x.equipped_slot >= 0) x.equipped_slot = Number(x.equipped_slot); });
        render(); toast(slot < 0 ? 'Подарок снят с профиля.' : 'Подарок украшает профиль.');
      } catch (err) { toast(err.message); equip.disabled = false; }
    }
  });
  reload();
  return { destroy() { dead = true; }, danger: () => false };
}

/* ---------- Внутриигровой апгрейдер коллекции ---------- */
function upgraderGame(root) {
  let dead = false, data = null, sourceId = 0, targetKey = '', busy = false, resultMarkup = '';
  let activeTab = 'inventory', invert = false, topup = 0, spinTimer = 0;
  root.innerHTML = `<section class="upgrade-visual-shell upgrade-pro-shell">
    <header class="upgrade-visual-head"><div><div class="eyebrow">COLLECTIBLE WORKSHOP</div><h3>Апгрейд <span>›</span></h3></div><button type="button" class="upgrade-shop-link" data-arc="gifts">🛒 <b>Со встроенным магазином</b></button></header>
    <div id="upgradeWallet" class="gshop-wallet">БАЛАНС <b>—</b></div>
    <div class="upgrade-duel-row">
      <section class="upgrade-duel-card source"><small>ВАШ ПРЕДМЕТ</small><div id="upgradeSourceCard" class="upgrade-picked"><div class="upgrade-empty-art">+</div><b>Выбрать</b></div></section>
      <div class="upgrade-duel-bridge"><span>⇄</span><i></i><small id="upgradeTargetMultiple">x—</small></div>
      <section class="upgrade-duel-card target"><small>ЦЕЛЬ АПГРЕЙДА</small><div id="upgradeTargetCard" class="upgrade-picked"><div class="upgrade-empty-art">✦</div><b>Выбрать цель</b></div></section>
    </div>
    <div class="upgrade-wheel-area">
      <div class="upgrade-wheel" id="upgradeWheel">
        <svg class="upgrade-wheel-svg" viewBox="0 0 240 240" aria-label="Колесо шанса апгрейда">
          <defs><linearGradient id="upgWinGradient" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#10b981"/><stop offset=".52" stop-color="#34d399"/><stop offset="1" stop-color="#3b82f6"/></linearGradient><linearGradient id="upgMetal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#334155"/><stop offset="1" stop-color="#0f172a"/></linearGradient><filter id="upgGlow"><feGaussianBlur stdDeviation="3" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
          <circle cx="120" cy="120" r="111" fill="none" stroke="url(#upgMetal)" stroke-width="12"/>
          <circle cx="120" cy="120" r="99" fill="none" stroke="#090d16" stroke-width="18"/>
          <g id="upgradeTicks" class="upgrade-ticks"></g>
          <circle id="upgradeWinSector" cx="120" cy="120" r="99" fill="none" stroke="url(#upgWinGradient)" stroke-width="18" stroke-linecap="butt" stroke-dasharray="0 622.035" transform="rotate(-90 120 120)" filter="url(#upgGlow)"/>
          <g id="upgradePointer" class="upgrade-pointer"><path d="M110 8 L130 8 L120 25 Z" fill="#f8fafc" stroke="#fbbf24" stroke-width="1.5"/><circle cx="120" cy="22" r="3.2" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1"/></g>
          <circle cx="120" cy="120" r="69" fill="#0d121d" stroke="#334155" stroke-width="1.5"/>
          <circle cx="120" cy="120" r="62" fill="none" stroke="#1e293b" stroke-width="1"/>
        </svg>
        <div class="upgrade-wheel-display"><b id="upgradeChance">—%</b><small id="upgradeWheelLabel">ШАНС УСПЕХА</small></div>
        <button type="button" id="upgradeInvert" class="upgrade-invert" aria-label="Переместить сектор на другую половину">⇄</button>
      </div>
    </div>
    <div class="upgrade-fast-multipliers"><span>БЫСТРЫЙ ВЫБОР ЦЕЛИ</span>${[1.5,2,3,5,10,50].map(x=>`<button type="button" data-upgrade-mult="${x}">${x}x</button>`).join('')}</div>
    <div class="upgrade-topup"><div><b>ДОПЛАТА С БАЛАНСА</b><strong id="upgradeTopupValue">0 ₴</strong></div><input id="upgradeTopup" type="range" min="0" max="0" step="1" value="0"><small>Доплата увеличивает эффективную стоимость ставки и шанс. Она списывается с баланса вместе с предметом.</small></div>
    <div class="upgrade-bottom-tabs"><button type="button" data-upgrade-tab="inventory" class="active">Ваш инвентарь</button><button type="button" data-upgrade-tab="shop">Магазин целей</button></div>
    <div id="upgradeGrid" class="upgrade-grid"></div>
    <div class="upgrade-machine"><div id="upgradeResult" class="upgrade-result">Выбери предмет в инвентаре и цель апгрейда</div><button type="button" id="upgradeRun" class="upgrade-run" disabled>АПГРЕЙД</button><small class="upgrade-warning">Шанс и угол остановки определяет сервер. При неудаче игровой предмет и доплата сгорают; реальные Telegram NFT не затрагиваются.</small></div>
  </section>`;

  const source = () => data?.inventory.items.find(x => x.id === sourceId) || null;
  const target = () => data?.shop.items.find(x => x.key === targetKey) || null;
  const chance = () => {
    const src = source(), tgt = target(); if (!src || !tgt) return 0;
    return Math.min(80, Math.max(1, ((Number(src.price) + topup) / Math.max(1, Number(tgt.price))) * 95));
  };
  const price = item => `${fmt(item?.price || 0)} ${U}`;
  function preview(item, emptyText, type) {
    if (!item) return `<div class="upgrade-picked-empty"><div class="upgrade-empty-art">${type === 'source' ? '+' : '✦'}</div><b>${emptyText}</b></div>`;
    const mult = source() && type === 'target' ? Number(item.price) / Math.max(.01, Number(source().price)) : 0;
    return `<div class="upgrade-picked-art">${giftArt(item, 'upgrade-product-art')}</div>${type === 'target' ? `<em class="upgrade-target-mult">x${mult.toFixed(2)}</em>` : ''}<b>${esc(item.name)}</b><strong>★ ${price(item)}</strong>`;
  }
  function updateWheel() {
    const p = chance(), circumference = 2 * Math.PI * 99, arc = circumference * p / 100;
    const sector = $('upgradeWinSector');
    sector.style.transition = 'stroke-dasharray .4s cubic-bezier(.22,1,.36,1),stroke-dashoffset .3s ease';
    sector.setAttribute('stroke-dasharray', `${arc.toFixed(3)} ${(circumference - arc).toFixed(3)}`);
    sector.setAttribute('stroke-dashoffset', invert ? (circumference / 2).toFixed(3) : '0');
    $('upgradeChance').textContent = source() && target() ? `${p.toFixed(2)}%` : '—%';
    $('upgradeWheelLabel').textContent = 'ШАНС УСПЕХА';
    $('upgradeWheel').style.setProperty('--chance', `${p}%`);
  }
  function makeTicks() {
    let html = '';
    for (let i = 0; i < 60; i++) {
      const a = i * Math.PI / 30, r1 = i % 5 === 0 ? 102 : 105, r2 = 110;
      const x1 = 120 + Math.sin(a) * r1, y1 = 120 - Math.cos(a) * r1;
      const x2 = 120 + Math.sin(a) * r2, y2 = 120 - Math.cos(a) * r2;
      html += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`;
    }
    $('upgradeTicks').innerHTML = html;
  }
  function renderGrid() {
    const items = activeTab === 'inventory' ? (data?.inventory.items || []) : (data?.shop.items || []);
    if (!items.length) { $('upgradeGrid').innerHTML = `<div class="upgrade-grid-empty">${activeTab === 'inventory' ? 'В инвентаре пока нет подарков. Купи предмет в магазине.' : 'Каталог недоступен.'}</div>`; return; }
    $('upgradeGrid').innerHTML = items.map(item => {
      const selected = activeTab === 'inventory' ? sourceId === item.id : targetKey === item.key;
      const serial = activeTab === 'inventory' ? ` · #${String(item.number || item.id || 0).padStart(4, '0')}` : '';
      return `<button type="button" class="upgrade-grid-card ${selected ? 'selected' : ''}" ${activeTab === 'inventory' ? `data-upgrade-source="${item.id}"` : `data-upgrade-target="${esc(item.key)}"`}>
        ${giftArt(item, 'upgrade-grid-art')}<b>${esc(item.name)}</b><strong>${price(item)}</strong><small>${esc(item.rarity || 'COLLECTIBLE')}${serial}</small>
      </button>`;
    }).join('');
    activateGiftArt($('upgradeGrid'));
  }
  function updateTopup() {
    const src = source(), tgt = target(), bal = Number(data?.inventory.balance || 0);
    const needed = src && tgt ? Math.max(0, Number(tgt.price) * (80 / 95) - Number(src.price)) : 0;
    const max = Math.max(0, Math.floor(Math.min(10000, bal, needed)));
    const slider = $('upgradeTopup'); slider.max = String(max); slider.value = String(Math.min(max, topup)); topup = Number(slider.value);
    $('upgradeTopupValue').textContent = `${fmt(topup)} ${U}`;
    slider.disabled = !src || !tgt || max <= 0 || busy;
  }
  function render() {
    if (!data || dead) return;
    const src = source(), tgt = target();
    $('upgradeWallet').innerHTML = `БАЛАНС <b>${fmt(data.inventory.balance)} ${U}</b>`;
    $('upgradeSourceCard').innerHTML = preview(src, 'Выбрать предмет', 'source');
    $('upgradeTargetCard').innerHTML = preview(tgt, 'Выбрать цель', 'target');
    $('upgradeTargetMultiple').textContent = src && tgt ? `x${(Number(tgt.price) / Math.max(.01, Number(src.price))).toFixed(2)}` : 'x—';
    updateWheel(); updateTopup(); renderGrid();
    $('upgradeRun').disabled = !(src && tgt) || busy;
    $('upgradeRun').textContent = busy ? 'АПГРЕЙД…' : 'АПГРЕЙД';
    if (!busy) $('upgradeResult').innerHTML = resultMarkup || 'Выбери исходный предмет и цель. Шанс рассчитывается с учётом 5% комиссии.';
    activateGiftArt(root);
  }
  async function reload() {
    try {
      const [shop, inventory] = await Promise.all([get('gift-catalog'), get('gift-inventory')]);
      data = { shop, inventory };
      if (!sourceId && inventory.items.length) sourceId = inventory.items[0].id;
      if (!targetKey && shop.items.length) {
        const src = source(); const preferred = src && shop.items.find(g => Number(g.price) >= Number(src.price) * 1.7);
        targetKey = (preferred || shop.items.reduce((best, g) => !best || Number(g.price) > Number(best.price) ? g : best, null))?.key || '';
      }
      render();
    } catch (e) { if (!dead) $('upgradeResult').textContent = e.message; }
  }
  function spinTo(angle) {
    const pointer = $('upgradePointer');
    pointer.style.transition = 'none'; pointer.style.transform = 'rotate(-8deg)'; void pointer.getBoundingClientRect();
    requestAnimationFrame(() => { pointer.style.transition = 'transform 4.8s cubic-bezier(.08,.85,.18,1)'; pointer.style.transform = `rotate(${2160 + Number(angle || 0)}deg)`; });
    if (reduced) { pointer.style.transition = 'transform .25s ease-out'; pointer.style.transform = `rotate(${2160 + Number(angle || 0)}deg)`; return; }
    let ticks = 0, started = performance.now(); clearInterval(spinTimer);
    spinTimer = setInterval(() => {
      const t = performance.now() - started; if (t > 4800) { clearInterval(spinTimer); return; }
      const tickNow = t < 3200 || ((t - 3200) % 400) < 10;
      if (tickNow) { tone(1200, .008, 'square', .012); if (ticks % 8 === 0) { try { tg?.HapticFeedback?.selectionChanged?.(); } catch (_) {} } ticks++; }
    }, 10);
  }
  root.addEventListener('change', e => {
    if (e.target.id === 'upgradeTopup') { topup = Number(e.target.value) || 0; $('upgradeTopupValue').textContent = `${fmt(topup)} ${U}`; updateWheel(); }
  });
  root.addEventListener('input', e => {
    if (e.target.id === 'upgradeTopup') { topup = Number(e.target.value) || 0; $('upgradeTopupValue').textContent = `${fmt(topup)} ${U}`; updateWheel(); }
  });
  root.addEventListener('click', async e => {
    const sourceBtn = e.target.closest('[data-upgrade-source]'), targetBtn = e.target.closest('[data-upgrade-target]');
    const tab = e.target.closest('[data-upgrade-tab]'), fast = e.target.closest('[data-upgrade-mult]');
    if (sourceBtn && !busy) { sourceId = Number(sourceBtn.dataset.upgradeSource); topup = 0; resultMarkup = ''; render(); return; }
    if (targetBtn && !busy) { targetKey = targetBtn.dataset.upgradeTarget; topup = 0; resultMarkup = ''; render(); return; }
    if (tab && !busy) { activeTab = tab.dataset.upgradeTab; root.querySelectorAll('[data-upgrade-tab]').forEach(b => b.classList.toggle('active', b === tab)); renderGrid(); return; }
    if (e.target.closest('#upgradeInvert') && !busy) { invert = !invert; $('upgradeInvert').classList.toggle('active', invert); updateWheel(); return; }
    if (fast && !busy && source()) {
      const desired = Number(source().price) * Number(fast.dataset.upgradeMult);
      const found = data.shop.items.reduce((best, item) => !best || Math.abs(Math.log(Math.max(1, Number(item.price)) / Math.max(1, desired))) < Math.abs(Math.log(Math.max(1, Number(best.price)) / Math.max(1, desired))) ? item : best, null);
      if (found) { targetKey = found.key; topup = 0; activeTab = 'shop'; root.querySelectorAll('[data-upgrade-tab]').forEach(b => b.classList.toggle('active', b.dataset.upgradeTab === 'shop')); render(); }
      return;
    }
    if (!e.target.closest('#upgradeRun') || busy || !source() || !target()) return;
    busy = true; resultMarkup = ''; $('upgradeWheel').classList.remove('is-win', 'is-fail'); $('upgradeWheelLabel').textContent = 'ШАНС УСПЕХА'; render(); $('upgradeResult').classList.add('rolling'); $('upgradeResult').textContent = 'КОЛЕСО ЗАПУЩЕНО…';
    try {
      const result = await api('/api/arcade/gift-upgrade', { method: 'POST', body: JSON.stringify({ request_id: giftRequestId(), source_id: sourceId, target_key: targetKey, topup, invert }) });
      if (dead) return;
      $('upgradeWheel').classList.add('spinning'); spinTo(result.target_angle);
      await sleep(reduced ? 500 : 4800);
      if (dead) return;
      clearInterval(spinTimer); $('upgradeWheel').classList.remove('spinning'); $('upgradeResult').classList.remove('rolling');
      const pointer = $('upgradePointer'); pointer.style.transition = 'transform .2s cubic-bezier(.34,1.56,.64,1)'; pointer.style.transform = `rotate(${2160 + Number(result.target_angle || 0) + 1.8}deg)`;
      await sleep(reduced ? 40 : 180); pointer.style.transform = `rotate(${2160 + Number(result.target_angle || 0)}deg)`;
      if (result.success && result.item) {
        const duelRow = $('upgradeSourceCard').closest('.upgrade-duel-row');
        duelRow?.classList.add('upgrade-flight-active');
        $('upgradeSourceCard').classList.add('upgrade-transfer'); $('upgradeTargetCard').classList.add('upgrade-receive');
        await sleep(reduced ? 80 : 350);
        duelRow?.classList.remove('upgrade-flight-active');
        $('upgradeWheel').classList.add('is-win'); $('upgradeChance').textContent = 'УСПЕШНО!'; $('upgradeWheelLabel').textContent = 'АПГРЕЙД ПОЛУЧЕН';
        $('upgradeTargetCard').innerHTML = `${giftArt(result.item, 'upgrade-product-art')}<b>${esc(result.item.name)}</b><strong>★ ${fmt(result.item.price)} ${U}</strong>`;
        resultMarkup = `<div class="upgrade-win upgrade-outcome-win">${giftArt(result.item, 'upgrade-result-art')}<b>АПГРЕЙД УДАЛСЯ!</b><span>${esc(result.item.name)} · шанс ${fmt(result.chance)}%</span></div>`;
        tone(880, .24, 'triangle', .06); hap('ok'); FX.shower(50); resultMarkup += `<small class="upgrade-ledger">Потрачено с баланса: ${fmt(result.topup || 0)} ${U}</small>`;
      } else {
        $('upgradeWheel').classList.add('is-fail'); $('upgradeChance').textContent = 'НЕУДАЧА'; $('upgradeWheelLabel').textContent = 'ПРЕДМЕТ СГОРЕЛ';
        $('upgradeSourceCard').classList.add('upgrade-burned');
        $('upgradeSourceCard').insertAdjacentHTML('beforeend', '<svg class="upgrade-crack-overlay" viewBox="0 0 100 100" aria-hidden="true"><path d="M49 0 43 20 55 30 38 44 47 57 31 72 35 100 M43 20 25 26 18 42 31 52 M55 30 73 25 81 40 66 55 77 70 M47 57 59 69 54 84 69 95"/><path d="M38 44 20 39 9 51 M66 55 89 53 96 65"/></svg><span class="upgrade-loss-pixels">' + Array.from({length:25},(_,i)=>`<i style="--i:${i};--x:${(i%5-2)*10}px;--y:${(Math.floor(i/5)-2)*8}px"></i>`).join('') + '</span>');
        resultMarkup = `<div class="upgrade-fail upgrade-outcome-fail"><b>НЕУДАЧА</b><span>${esc(result.source_name)} сгорел · шанс был ${fmt(result.chance)}%</span></div>`;
        tone(115, .3, 'sawtooth', .05); hap('bad');
        setTimeout(() => { if (!dead && !busy) hap('bad'); }, 140);
      }
      data.inventory.balance = Number(result.balance || data.inventory.balance);
      await sleep(reduced ? 100 : 1800);
      $('upgradeSourceCard').classList.remove('upgrade-transfer', 'upgrade-burned'); $('upgradeTargetCard').classList.remove('upgrade-receive');
      $('upgradeSourceCard').closest('.upgrade-duel-row')?.classList.remove('upgrade-flight-active');
      const [shop, inventory] = await Promise.all([get('gift-catalog'), get('gift-inventory')]);
      data = { shop, inventory }; sourceId = result.success && result.item ? result.item.id : 0; targetKey = '';
      if (!sourceId && inventory.items.length) sourceId = inventory.items[0].id;
      $('upgradeWheel').classList.remove('is-win', 'is-fail'); render(); activateGiftArt($('upgradeResult'));
    } catch (err) {
      clearInterval(spinTimer); $('upgradeWheel').classList.remove('spinning', 'is-win', 'is-fail'); $('upgradeResult').classList.remove('rolling');
      resultMarkup = `<div class="upgrade-fail">${esc(err.message)}</div>`; if (!dead) render();
    } finally { busy = false; if (!dead) render(); }
  });
  makeTicks(); reload();
  return { destroy() { dead = true; clearInterval(spinTimer); }, danger: () => busy };
}

/* ---------- ледяная рыбалка ---------- */
function fishGame(root) {
  let busy = false, dead = false;
  const COL = ['#6b7a90', '#4aa3ff', '#4be3a0', '#ffd24d', '#ff9a3d', '#b58cff', '#ff3d5a', '#ffd700'];
  const fishSvg = c => `<svg viewBox="0 0 120 80"><path d="M8 40Q40-2 92 30L116 8 108 40 116 72 92 50Q40 82 8 40Z" fill="${c}" stroke="#fff8" stroke-width="3"/><circle cx="30" cy="34" r="5" fill="#fff"/><circle cx="29" cy="34" r="2.4" fill="#111"/><path d="M50 22Q60 40 50 58" stroke="#fff6" stroke-width="3" fill="none"/></svg>`;
  root.innerHTML = `<div class="arc-stage fish-stage" id="fStage"><svg class="fish-scene" viewBox="0 0 360 210" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="fSky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#27507f"/><stop offset="1" stop-color="#b9d6ef"/></linearGradient></defs><rect width="360" height="210" fill="url(#fSky)"/><path d="M0 120Q60 98 120 116T250 108T360 118V210H0Z" fill="#dff0fb"/><rect x="40" y="92" width="52" height="34" fill="#7a5a43"/><path d="M34 94L66 74 98 94Z" fill="#e8f4ff"/><rect x="56" y="104" width="12" height="22" fill="#3b2a20"/><path d="M0 140Q180 126 360 140V210H0Z" fill="#f4fbff"/><ellipse cx="205" cy="168" rx="46" ry="11" fill="#0d2640"/><g id="fRod" style="transform-origin:150px 150px"><circle cx="148" cy="130" r="8" fill="#243a55"/><rect x="141" y="136" width="14" height="22" rx="4" fill="#d94b3d"/><path d="M152 138Q190 80 232 90" stroke="#5a3a22" stroke-width="3" fill="none"/><path id="fLine" d="M232 90L232 160" stroke="#fff" stroke-width="1.2"/></g></svg><i class="fish-snow"></i><div class="fish-pop" id="fPop"></div><div class="fish-badge" id="fBadge">?×</div><div class="crash-sub" id="fSub">Закинь удочку и вытяни рыбку</div></div>
    <div class="fish-pay">${S.cfg.fish.slice(1).map((f, i) => `<span style="--c:${COL[i + 1]}">${fishSvg(COL[i + 1])}<b>×${f.x}</b></span>`).join('')}</div>
    ${betHTML()}<button class="arc-go" id="fGo" type="button">${ico('fish','button-art')} Закинуть</button><div class="arc-res" id="fRes"></div>`;
  bindBet(root);
  async function cast() {
    if (busy) return; let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    busy = true; $('fGo').disabled = true; $('fRes').innerHTML = ''; $('fPop').innerHTML = ''; $('fBadge').className = 'fish-badge'; $('fBadge').textContent = '?×'; hap('light'); sfx.click();
    let r; try { r = await post('fish', {bet}); } catch (e) { busy = false; $('fGo').disabled = false; return toast(e.message); }
    const st = $('fStage'); st.classList.remove('bite', 'win', 'lose'); void st.offsetWidth; st.classList.add('cast'); $('fSub').textContent = 'Клюёт…';
    await sleep(reduced ? 200 : 1500); if (dead) return;
    const x = r.result.x; st.classList.remove('cast'); st.classList.add('bite');
    $('fPop').innerHTML = x ? fishSvg(COL[r.result.fish]) : '<span class="fish-boot">пусто</span>'; $('fPop').className = 'fish-pop jump';
    $('fBadge').textContent = x ? `${x}×` : '0×'; $('fBadge').classList.add(x ? 'hit' : 'miss'); $('fSub').textContent = x ? `Поймал на ×${x}!` : 'Сорвалась… только ботинок';
    setBalance(r.balance, r.win); st.classList.add(x ? 'win' : 'lose'); x ? (sfx.win(x), hap('ok')) : (sfx.lose(), hap('bad'));
    $('fRes').innerHTML = resultHTML(r); finalFx(r); busy = false; $('fGo').disabled = false;
  }
  $('fGo').onclick = cast;
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- профиль ---------- */
async function loadProfile() {
  const box = $('profileBox'); if (!box) return;
  if (!initData()) { box.innerHTML = '<div class="casino-empty">Откройте Mini App через Telegram-бота.</div>'; return; }
  try {
    if (!S.cfg) { const s = await get('state'); S.cfg = s.config; S.active = s.active; S.loaded = true; setBalance(s.balance, false); }
    const p = await get('profile'); const cosmetics = {inv: p.inv || []};
    const u = tg?.initDataUnsafe?.user || {}, ini = esc((p.name || '?').slice(0, 1).toUpperCase());
    const ava = u.photo_url ? `<img src="${esc(u.photo_url)}" alt="">` : `<span>${ini}</span>`;
    box.innerHTML = `<div class="pf-head"><div class="pf-ava">${ava}</div><div><h2>${esc(p.name || 'Игрок')}</h2><small>${p.username ? '@' + esc(p.username) + ' · ' : ''}ID ${p.id}</small></div></div>
      <div class="pf-bal"><small>БАЛАНС</small><b>${fmt(p.balance)} ${U}</b></div>
      <div class="pf-stats"><div><b>${p.rounds}</b><small>раундов</small></div><div><b>${fmt(p.wagered)}</b><small>поставлено</small></div><div><b>${cosmetics.inv.length}</b><small>предметов</small></div></div>
      <div class="pf-gifts" id="pfGifts"></div><button class="arc-go" type="button" data-arc="gifts">${ico('gift','button-art')} Мои подарки</button>`;
    setBalance(p.balance, false);
    const equipped = cosmetics.inv.filter(x => Number(x.equipped_slot) >= 0).sort((a,b) => a.equipped_slot-b.equipped_slot);
    $('pfGifts').innerHTML = equipped.length ? `<div class="pf-decor-grid">${equipped.map(g => `<div class="pf-decor-item">${giftArt(g, 'pf-decor-art')}<small>${esc(g.name)}</small></div>`).join('')}</div>` : '<div class="casino-empty">Укрась профиль подарками из коллекции.</div>';
    activateGiftArt($('pfGifts'));
  } catch (e) { box.innerHTML = `<div class="casino-empty">${esc(e.message)}</div>`; }
}

/* ---------- лобби ---------- */
const GAMES = {
  plane: {ico: ico('gm-avia'), name: 'Aviamasters', tag: 'ХИТ', cat: 'feature', c: '#4cc3ff', desc: 'Самолёт летит сам: собирает бонусы, уворачивается от ракет и садится на авианосец', mod: (r, res) => window.AviMasters ? window.AviMasters.game(r) : crashGame(r, res, 'plane')},
  crash: {ico: ico('gm-rocket'), name: 'Ракета', tag: 'до ×1000', cat: 'arcade', c: '#c77dff', desc: 'Ракета растёт — успей нажать «Забрать»', mod: (r, res) => crashGame(r, res, res ? (localStorage.getItem('arc_skin') || 'rocket') : 'rocket')},
  fish: {ico: ico('gm-ice'), name: 'Ice Fishing', tag: 'рыба + авианалёт', cat: 'arcade', c: '#5ee6ff', desc: 'Ледяное колесо, бусты и воздушная бонусная фаза', mod: (r, res) => window.PremiumArcade ? window.PremiumArcade.iceGame(r) : fishGame(r, res)},
  dice: {ico: ico('gm-dice'), name: 'Dice', tag: 'до ×49', cat: 'classic', c: '#8c9bff', desc: 'Выбери шанс сам: рискованнее — больше множитель', mod: diceGame},
  coin: {ico: ico('gm-coin'), name: 'Монетка', tag: 'серия', cat: 'classic', c: '#ffc94d', desc: 'Угадывай подряд. Забрать или рискнуть — решаешь ты', mod: coinGame},
  mines: {ico: ico('gm-mines'), name: 'Мины', tag: 'поле 5×5', cat: 'classic', c: '#ff7a59', desc: 'Открывай клетки и вовремя забирай выигрыш', mod: minesGame},
  slots: {ico: ico('gm-slots'), name: 'Слоты', tag: 'до ×120', cat: 'classic', c: '#ff5d73', desc: 'Барабаны и комбинации', mod: slotsGame},
  upgrade: {ico: ico('gm-upgrade'), name: 'Gift Upgrader', tag: 'COLLECTIBLES', cat: 'collect', c: '#46f0b0', desc: 'Улучшай игровые подарки и собирай редкие изображения', mod: upgraderGame},
  gifts: {ico: ico('gm-gift'), name: 'Подарки', tag: 'COLLECTION', cat: 'collect', c: '#ff7ac6', desc: 'Покупай изображения подарков и украшай профиль', mod: giftsGame}
};
const HIST_KEY = {aviamasters: 'plane', ice_fishing: 'fish', crash: 'crash', fish: 'fish', upgrade: 'upgrade'};
const LB_SCENE = `<svg class="lb-scene" viewBox="0 0 360 220" aria-hidden="true" preserveAspectRatio="xMaxYMid slice"><defs><linearGradient id="lbSea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3db6ee"/><stop offset="1" stop-color="#0a5b9c"/></linearGradient></defs>
<circle cx="285" cy="52" r="26" fill="#fff3b0" opacity=".95"/><circle cx="285" cy="52" r="42" fill="#fff3b0" opacity=".25"/>
<g class="lb-cl lb-cl1" fill="#fff" opacity=".95"><circle cx="70" cy="50" r="14"/><circle cx="88" cy="42" r="18"/><circle cx="108" cy="52" r="13"/><rect x="58" y="50" width="62" height="14" rx="7"/></g>
<g class="lb-cl lb-cl2" fill="#fff" opacity=".7"><circle cx="230" cy="100" r="10"/><circle cx="244" cy="94" r="13"/><circle cx="260" cy="102" r="9"/><rect x="222" y="100" width="46" height="10" rx="5"/></g>
<rect x="0" y="150" width="360" height="70" fill="url(#lbSea)"/>
<g stroke="#17213d" stroke-width="2.5" stroke-linejoin="round"><path d="M170 150h190v-2l-14-12H190z" fill="#7d8ca3"/><path d="M178 136h170v6H178z" fill="#aeb9cb"/><rect x="262" y="118" width="30" height="20" fill="#8795ad"/><rect x="270" y="106" width="16" height="12" fill="#6b7a92"/></g>
<path d="M0 152q30-6 60 0t60 0 60 0 60 0 60 0 60 0V220H0z" fill="#1b9ad8" opacity=".55" class="lb-wave"/>
<g class="lb-plane"><g transform="translate(120 84) rotate(-12)" stroke="#17213d" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
<path d="M-26 -4-42 -22-30 -23-14 -8z" fill="#e0343d"/><path d="M-30 2Q-24-12 4-13H28Q46-10 49 2 46 14 28 16H4Q-24 16-30 2Z" fill="#ff4b4b"/>
<path d="M-24 5Q8 1 42 4" fill="none" stroke="#fff" stroke-width="4"/><path d="M-6 4 10 4 18 18 0 19z" fill="#ffd13f"/>
<ellipse cx="8" cy="-12" rx="11" ry="8" fill="#bfe9ff"/><circle cx="7" cy="-14" r="5" fill="#f2c79e" stroke-width="2"/>
<rect class="lb-prop" x="50" y="-20" width="4" height="40" rx="2" fill="#e8eefc" stroke-width="2"/></g></g>
<g class="lb-bonus" transform="translate(222 58)"><circle r="17" fill="#2fcf7a" stroke="#17213d" stroke-width="2.5"/><path d="M0-8v16M-8 0h16" stroke="#fff" stroke-width="4" stroke-linecap="round"/></g>
<g class="lb-bonus lb-b2" transform="translate(300 96)"><path d="M0-22 6-8 21-10 10 0l6 14-16-8-16 8 6-14-11-10 15 2z" fill="#ffc83a" stroke="#17213d" stroke-width="2.5" stroke-linejoin="round"/></g></svg>`;
const CATS = [
  ['arcade', 'Краш-аркада', 'мгновенные раунды'],
  ['classic', 'Классика', 'твой риск, твой выбор'],
  ['collect', 'Коллекции', 'подарки и апгрейды']
];
const card = (k, x) => `<article class="lb-card" style="--c:${x.c}" data-arc="${k}"><div class="lb-ico">${x.ico}</div><div class="lb-body"><div class="lb-top"><b>${x.name}</b><span class="lb-tag">${x.tag}</span></div><p>${x.desc}</p></div><button type="button" class="lb-go" data-arc="${k}" aria-label="Играть: ${x.name}">${ico('arrow')}</button></article>`;
function renderLobby() {
  const g = $('arcGames'); if (!g) return;
  const f = GAMES.plane;
  g.innerHTML = `<article class="lb-feature" data-arc="plane"><div class="lb-fcopy"><span class="lb-hit">ХИТ · НОВАЯ ВЕРСИЯ</span><h3>${f.name}</h3><p>${f.desc}</p><div class="lb-chips"><i>RTP 97%</i><i>до ×250</i><i>без кэшаута</i></div><button type="button" class="lb-play" data-arc="plane">Играть ${ico('arrow')}</button></div>${LB_SCENE}</article>`
    + CATS.map(([id, title, sub]) => { const list = Object.entries(GAMES).filter(([, x]) => x.cat === id); return `<section class="lb-sec"><div class="lb-sec-head"><h4>${title}</h4><small>${sub}</small></div><div class="lb-grid">${list.map(([k, x]) => card(k, x)).join('')}</div></section>`; }).join('');
  if (!reduced && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    g.querySelectorAll('.lb-card').forEach(c => {
      c.addEventListener('pointermove', e => { const r = c.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; c.style.transform = `perspective(900px) translateY(-4px) rotateX(${-y * 5}deg) rotateY(${x * 6}deg)`; });
      c.addEventListener('pointerleave', () => { c.style.transform = ''; });
    });
  }
  const a = S.active;
  $('arcResume').innerHTML = a ? `<div class="arc-resume"><span>Незавершённый раунд: <b>${GAMES[a.game === 'aviamasters' ? 'plane' : a.game]?.name || a.game}</b>, ставка ${fmt(a.bet)} ${U}</span><button type="button" data-arc="${a.game === 'aviamasters' ? 'plane' : a.game}">Продолжить</button></div>` : '';
  $('arcSound').textContent = S.sound ? 'Звук: вкл' : 'Звук: выкл'; tickLobby();
}
function tickLobby() {
  const sound = $('arcSound'); if (sound) sound.textContent = S.sound ? 'Звук: вкл' : 'Звук: выкл';
}
async function loadHistory() {
  const box = $('arcHistory'); if (!box || !initData()) return;
  try {
    const rows = await get('history'), names = {dice: 'Dice', coin: 'Монетка', mines: 'Мины', crash: 'Ракета', slots: 'Слоты', fish: 'Рыбалка', aviamasters: 'Aviamasters', ice_fishing: 'Ice Fishing', upgrade: 'NFT Upgrader'};
    box.innerHTML = rows.length ? rows.map(x => { const net = x.payout - x.bet; return `<div class="casino-history-row"><div><b>${GAMES[HIST_KEY[x.game] || x.game]?.ico || ''} ${names[x.game] || x.game}</b><small>ставка ${fmt(x.bet)} ${U}${x.mult ? ' · ×' + x.mult.toFixed(2) : ''}</small></div><div><b style="color:${net > 0 ? '#7dffc4' : net < 0 ? '#ff9aa9' : '#a9e6ff'}">${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))} ${U}</b></div></div>`; }).join('') : '<div class="casino-empty">История появится после первой игры.</div>';
  } catch (e) { box.innerHTML = `<div class="casino-empty">${esc(e.message)}</div>`; }
}
async function refresh(mode) {
  if (!initData()) { $('arcHistory').innerHTML = '<div class="casino-empty">Откройте Mini App через Telegram-бота.</div>'; return; }
  try {
    const s = await get('state'); S.cfg = s.config; S.active = s.active; S.loaded = true; setBalance(s.balance); renderLobby(); loadHistory();
    if (mode === 'resume' && S.active) openGame(S.active.game, S.active);
  } catch (e) { toast(e.message); }
}

/* ---------- оверлей игры ---------- */
function openGame(name, resume) {
  if (!S.loaded) return toast('Загрузка…');
  if (S.active && S.active.game !== name) { toast('Сначала завершите текущий раунд'); name = S.active.game; resume = S.active; }
  if (S.active && !resume) resume = S.active;
  ctl?.destroy?.(); const el = $('arcade'), G = GAMES[name];
  el.innerHTML = `<div class="arc-top"><button class="arc-back" type="button" id="arcBack" aria-label="Назад">${ico('back')}</button><div class="arc-title">${G.ico} ${G.name}<small>${G.desc}</small></div><div class="arc-bal"><span id="arcBal">${fmt(S.balance)}</span> ${U}</div></div><div class="arc-body" id="arcBody"></div>`;
  el.style.removeProperty('will-change'); el.hidden = false; el.scrollTop = 0; document.body.classList.add('arc-lock'); tg?.BackButton?.show();
  $('arcBack').onclick = closeGame; ctl = G.mod($('arcBody'), resume);
}
async function closeGame() {
  if (ctl?.danger?.() && !(await ask('Ракета уже летит — если выйти, она улетит без вас и ставка сгорит. Выйти?'))) return;
  ctl?.destroy?.(); ctl = null; $('arcade').hidden = true; $('arcade').innerHTML = ''; document.body.classList.remove('arc-lock'); tg?.BackButton?.hide(); refresh();
}

/* ---------- события ---------- */
document.addEventListener('click', async e => {
  const v = e.target.closest('[data-verify]');
  if (v) {
    const [seed, hash] = v.dataset.verify.split('|'), st = v.parentElement.querySelector('.vstat');
    try { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)); const h = [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join(''); st.textContent = h === hash ? 'Совпадает' : 'Не совпадает'; st.style.color = h === hash ? '#7dffc4' : '#ff9aa9'; }
    catch (_) { st.textContent = 'недоступно в этом браузере'; }
    return;
  }
  const a = e.target.closest('[data-arc]'); if (a) { sfx.click(); openGame(a.dataset.arc); }
});
$('arcSound')?.addEventListener('click', () => { S.sound = !S.sound; try { localStorage.setItem('arc_sound', S.sound ? '1' : '0'); } catch (_) {} $('arcSound').textContent = S.sound ? 'Звук: вкл' : 'Звук: выкл'; sfx.click(); });


window.Arcade = {
  onTab() { refresh(); },
  onProfile: loadProfile,
  isOpen: () => !$('arcade').hidden || !!$('arcModal') && !$('arcModal').hidden,
  resumeMotion: () => { if (ctl?.resumeMotion) ctl.resumeMotion(); },
  handleBack() {
    const m = $('arcModal'); if (m && !m.hidden) { m.hidden = true; m.innerHTML = ''; return true; }
    if (!$('arcade').hidden) { closeGame(); return true; }
    return false;
  }
};
if ($('tab-casino') && !$('tab-casino').hidden) refresh();
})();
