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

/* ---------- подарки (NFT, живут только в боте) ---------- */
const GA = {
  bear: '<circle cx="18" cy="18" r="9"/><circle cx="46" cy="18" r="9"/><circle cx="32" cy="35" r="21"/><ellipse cx="32" cy="42" rx="9" ry="7" fill="#fff" fill-opacity=".55" stroke="none"/><circle cx="25" cy="31" r="2.6" fill="#222" stroke="none"/><circle cx="39" cy="31" r="2.6" fill="#222" stroke="none"/><circle cx="32" cy="39" r="2.6" fill="#222" stroke="none"/>',
  heart: '<path d="M32 57C6 38 5 19 19 13c7-2 11 1 13 7 2-6 6-9 13-7 14 6 13 25-13 44Z"/><path d="M18 22q3-5 8-4" fill="none" stroke-width="3"/>',
  rose: '<path d="M32 30v28M32 46q-12-2-14-10 10 0 14 10Z"/><circle cx="32" cy="22" r="15"/><path d="M32 22q-7-1-7-7M32 22q8 0 8-7M32 22q-3 8-9 6" fill="none" stroke-width="2.5"/>',
  box: '<rect x="11" y="28" width="42" height="28" rx="3"/><rect x="7" y="19" width="50" height="11" rx="3"/><rect x="28" y="19" width="8" height="37" fill="#fff" fill-opacity=".7"/><path d="M32 19C20 4 8 14 22 19ZM32 19C44 4 56 14 42 19Z"/>',
  cake: '<rect x="8" y="40" width="48" height="16" rx="4"/><rect x="15" y="26" width="34" height="14" rx="4"/><path d="M15 31q5 6 9 0t9 0 8 0 8 0" fill="none" stroke-width="3"/><rect x="29.5" y="14" width="5" height="12" fill="#fff" fill-opacity=".8"/><path d="M32 6q-5 5 0 8 5-3 0-8Z" fill="#ffd24d"/>',
  champ: '<rect x="27" y="6" width="10" height="20" rx="2"/><path d="M27 24h10l9 12v20H18V36Z"/><rect x="22" y="40" width="20" height="10" fill="#fff" fill-opacity=".75" stroke="none"/>',
  rocket: '<path d="M32 4Q48 16 44 40H20Q16 16 32 4Z"/><circle cx="32" cy="24" r="6" fill="#173d69"/><path d="M20 36 8 52l14-4ZM44 36l12 16-14-4Z" fill="#ff7b50"/><path d="M26 44q6 16 12 0Z" fill="#ffd24d" stroke="none"/>',
  cup: '<path d="M17 8h30v18Q47 40 32 42 17 40 17 26Z"/><path d="M17 12H8q0 14 11 16M47 12h9q0 14-11 16" fill="none" stroke-width="3.5"/><rect x="28" y="42" width="8" height="10"/><rect x="18" y="52" width="28" height="7" rx="2"/>',
  ring: '<circle cx="32" cy="42" r="14" fill="none" stroke="var(--c)" stroke-width="7"/><path d="M32 6 43 16 32 28 21 16Z" fill="#fff" fill-opacity=".85"/>',
  gem: '<path d="M16 8H48L60 24 32 58 4 24Z"/><path d="M16 8 32 58 4 24M48 8 32 58 60 24M4 24H60" fill="none" stroke-width="2.4"/>',
  dragon: '<path d="M10 14 22 24Q32 20 42 24L54 14 50 32Q56 44 44 54H20Q8 44 14 32Z"/><circle cx="24" cy="34" r="3.4" fill="#fff" stroke="none"/><circle cx="40" cy="34" r="3.4" fill="#fff" stroke="none"/><circle cx="24" cy="34" r="1.5" fill="#222" stroke="none"/><circle cx="40" cy="34" r="1.5" fill="#222" stroke="none"/><path d="M27 46h10" fill="none" stroke-width="3"/>',
  crown: '<path d="M7 50 11 17 23 31 32 10 41 31 53 17 57 50Z"/><rect x="7" y="50" width="50" height="8" rx="2"/><circle cx="32" cy="38" r="4" fill="#fff" stroke="none"/>'
};
const giftArt = k => `<svg class="gt-svg" viewBox="0 0 64 64" aria-hidden="true"><g fill="var(--c)" stroke="#fff" stroke-opacity=".8" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">${GA[k] || GA.gem}</g></svg>`;
// TGS renderer: при CORS/сети/невалидной анимации оставляет в карточке векторный fallback.
async function renderTgsGift(url, container) {
  if (!container) return false; const fallback = container.dataset.fallback || giftArt(container.dataset.gift || 'gem');
  const showFallback = () => { container.innerHTML = fallback; container.classList.add('gift-vector-fallback'); };
  try {
    if (!url || !window.pako || !window.lottie) throw new Error('TGS runtime unavailable');
    const response = await fetch(url, {mode:'cors',credentials:'omit',cache:'force-cache'}); if (!response.ok) throw new Error('TGS unavailable');
    const compressed = new Uint8Array(await response.arrayBuffer());
    let json; try { json = JSON.parse(new TextDecoder().decode(window.pako.ungzip(compressed))); } catch (_) { json = JSON.parse(new TextDecoder().decode(window.pako.inflate(compressed))); }
    container.innerHTML = ''; window.lottie.loadAnimation({container,renderer:'svg',loop:true,autoplay:true,animationData:json}); container.classList.add('gift-tgs-ready'); return true;
  } catch (_) { showFallback(); return false; }
}
window.renderTgsGift = renderTgsGift;
const GM = () => Object.fromEntries(S.cfg.gifts.map(g => [g.key, g]));
const gTile = (g, attrs = '', cls = '') => `<button type="button" class="gift-tile ${cls}" style="--c:${g.color}" ${attrs}><span class="gt-art ${Number(g.price)>=3000?'tier-legendary':Number(g.price)>=800?'tier-epic':Number(g.price)>=180?'tier-rare':'tier-common'}" data-gift="${esc(g.key)}" data-tgs="${esc(g.asset_tgs || '')}" data-fallback="${esc(giftArt(g.key))}">${giftArt(g.key)}</span><b>${esc(g.name)}</b><small>${fmt(g.price)} ${U}</small></button>`;
function giftPanel(el, inv, done) {
  const M = GM();
  el.innerHTML = `<h4 class="gp-h">Мои подарки <span>${inv.length}</span></h4>` + (inv.length
    ? `<div class="gift-grid">${inv.map(it => { const g = {...M[it.key], ...it}; return `<div class="gift-own" style="--c:${g.color}"><span class="gt-art">${giftArt(g.key)}</span><b>${esc(g.name)}</b><em>#${it.num}</em><button type="button" data-sell="${it.id}">Продать ${fmt(it.price * S.cfg.sell)} ${U}</button></div>`; }).join('')}</div>`
    : `<div class="casino-empty">Пока пусто — купи подарок или выиграй его в апгрейдере.</div>`)
    + `<h4 class="gp-h">Магазин подарков</h4><div class="gift-grid">${S.cfg.gifts.map(g => `<div class="gift-own" style="--c:${g.color}"><span class="gt-art">${giftArt(g.key)}</span><b>${esc(g.name)}</b><button type="button" data-buy="${g.key}">${fmt(g.price)} ${U}</button></div>`).join('')}</div>`;
  el.querySelectorAll('.gt-art[data-tgs]').forEach(node => renderTgsGift(node.dataset.tgs, node));
  el.onclick = async e => {
    const b = e.target.closest('[data-sell],[data-buy]'); if (!b || b.disabled) return; b.disabled = true;
    try {
      const buy = !!b.dataset.buy, r = buy ? await post('gift/buy', {key: b.dataset.buy}) : await post('gift/sell', {id: +b.dataset.sell});
      setBalance(r.balance); sfx.click(); hap('ok'); toast(buy ? 'Подарок куплен' : 'Подарок продан'); done(r.inv);
    } catch (err) { toast(err.message); b.disabled = false; }
  };
}
function giftsGame(root) {
  let dead = false;
  root.innerHTML = '<div class="gp-note">NFT-подарки хранятся в профиле бота. Их можно ставить в апгрейдере или продать обратно за 85% цены.</div><div id="gsBox"><div class="casino-empty">Загрузка…</div></div>';
  const draw = inv => { if (!dead) giftPanel($('gsBox'), inv, draw); };
  get('gifts').then(g => { setBalance(g.balance, false); draw(g.inv); }).catch(e => toast(e.message));
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- апгрейдер ---------- */
function upgraderGame(root) {
  let inv = [], target = null, gift = null, mode = 'bal', rollMode = 'under', targetFilter = 'all', busy = false, dead = false;
  const C = 2 * Math.PI * 90, M = GM();
  root.innerHTML = `<div class="up-wrap"><div class="up-roll-mode"><button type="button" data-roll="under" class="on">Roll Under · 0–X</button><button type="button" data-roll="over">Roll Over · Y–100</button></div><div class="up-wheel"><svg viewBox="0 0 220 220"><circle cx="110" cy="110" r="90" class="up-track"/><circle cx="110" cy="110" r="90" class="up-win" id="upArc" transform="rotate(-90 110 110)" stroke-dasharray="0 ${C}"/></svg><div class="up-ptr" id="upPtr"><i></i></div><div class="up-center"><b id="upPct">—</b><small id="upLbl">выбери цель</small></div></div>
    <div class="up-pair"><div class="up-slot" id="upFrom"></div><div class="up-arrow">→</div><div class="up-slot" id="upTo"></div></div>
    <div class="up-tabs"><button type="button" data-t="bal" class="on">Баланс</button><button type="button" data-t="inv">Мои подарки</button></div>
    <div id="upStake"></div><div class="gp-h">Каталог целей</div><div class="up-filter"><button type="button" data-filter="all" class="on">Все</button><button type="button" data-filter="1.5">×1.5</button><button type="button" data-filter="2">×2</button><button type="button" data-filter="5">×5</button><button type="button" data-filter="10">×10+</button></div><div class="up-targets" id="upTargets"></div>
    <button class="arc-go" id="upGo" type="button" disabled>Апгрейд</button><div class="arc-res" id="upRes"></div></div>`;
  bindBet(root);
  const stake = () => gift ? gift.price : (betValue() || 0);
  const chanceOf = (s, t) => Math.min(.8, Math.max(.01, .95 * s / t));
  function setArc(p) { $('upArc').setAttribute('stroke-dasharray', `${p / 100 * C} ${C}`); $('upArc').style.stroke = p > 50 ? '#39e99b' : p >= 20 ? '#ffbd4a' : '#ff456e'; }
  function paint() {
    if (dead) return;
    const sv = stake(), t = target ? M[target] : null, ok = !!t && sv > 0 && sv < t.price, p = ok ? chanceOf(sv, t.price) * 100 : 0;
    setArc(p); $('upPct').textContent = ok ? p.toFixed(2) + '%' : '—';
    $('upLbl').textContent = !t ? 'выбери цель' : ok ? (p >= 50 ? 'высокий шанс' : p >= 20 ? 'средний шанс' : 'риск') : 'цель дороже ставки';
    $('upPct').style.color = p >= 50 ? '#7dffc4' : p >= 20 ? '#f8d477' : '#ff9aa9';
    $('upFrom').innerHTML = gift ? gTile({...M[gift.key], price: gift.price}) : `<div class="up-bal"><span>${ico('coin-head')}</span><b>${fmt(sv)} ${U}</b><small>с баланса</small></div>`;
    $('upTo').innerHTML = t ? gTile(t) : '<div class="up-bal"><span>?</span><small>цель</small></div>';
    const visibleTargets = S.cfg.gifts.filter(g => { const ratio = sv > 0 ? g.price / sv : 0; if (targetFilter === 'all') return true; const f = Number(targetFilter); return f === 10 ? ratio >= 10 : ratio >= f && ratio < (f === 1.5 ? 2 : f === 2 ? 5 : 10); });
    $('upTargets').innerHTML = visibleTargets.map(g => gTile(g, `data-target="${g.key}"`, (g.price <= sv ? 'dim ' : '') + (g.key === target ? 'sel' : ''))).join('') || '<div class="casino-empty">Нет целей в выбранном диапазоне.</div>';
    root.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('on', b.dataset.filter === targetFilter));
    $('upGo').disabled = !ok || busy;
  }
  function stakePanel() {
    const box = $('upStake');
    if (mode === 'bal') { box.innerHTML = betHTML(); }
    else box.innerHTML = inv.length ? `<div class="up-targets">${inv.map(it => gTile({...M[it.key], price: it.price}, `data-gid="${it.id}"`, gift && gift.id === it.id ? 'sel' : '')).join('')}</div>` : '<div class="casino-empty">У тебя нет подарков. Купи в «Подарки» или в профиле.</div>';
  }
  root.addEventListener('input', paint);
  root.addEventListener('click', e => {
    const tab = e.target.closest('[data-t]'), tg2 = e.target.closest('[data-target]'), gi = e.target.closest('[data-gid]'), rm = e.target.closest('[data-roll]'), flt = e.target.closest('[data-filter]');
    if (flt) { targetFilter = flt.dataset.filter; paint(); sfx.click(); }
    if (rm) { rollMode = rm.dataset.roll; root.querySelectorAll('[data-roll]').forEach(b => b.classList.toggle('on', b === rm)); sfx.click(); }
    if (tab) { mode = tab.dataset.t; if (mode === 'bal') gift = null; root.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b === tab)); stakePanel(); paint(); }
    if (tg2) { target = tg2.dataset.target; sfx.click(); paint(); }
    if (gi) { gift = inv.find(x => x.id === +gi.dataset.gid); sfx.click(); stakePanel(); paint(); }
  });
  async function go() {
    if (busy) return; const body = {target, roll_mode: rollMode};
    try { if (gift) body.gift_id = gift.id; else body.bet = getBet(); } catch (e) { return toast(e.message); }
    busy = true; $('upGo').disabled = true; $('upRes').innerHTML = ''; hap('light');
    let r; try { r = await post('upgrade', body); } catch (e) { busy = false; paint(); return toast(e.message); }
    const rs = r.result, ptr = $('upPtr'); setArc(rs.chance);
    ptr.style.transition = 'none'; ptr.style.transform = 'rotate(0deg)'; void ptr.offsetWidth;
    const finalRotation = (reduced ? 0 : 1620) + rs.roll * 3.6;
    if (!reduced && window.gsap) {
      try {
        if (window.CustomEase) gsap.registerPlugin(CustomEase);
        const ease = window.CustomEase ? CustomEase.create('upgraderSlow', 'M0,0 C0.08,0.72 0.18,1 1,1') : 'power4.out';
        await new Promise(resolve => gsap.to(ptr, {rotation: finalRotation, duration: 4.1, ease, onComplete: resolve}));
      } catch (_) { ptr.style.transition = 'transform 4s cubic-bezier(.12,.7,.15,1)'; ptr.style.transform = `rotate(${finalRotation}deg)`; await sleep(4200); }
    } else { ptr.style.transform = `rotate(${finalRotation}deg)`; await sleep(reduced ? 100 : 4200); }
    if (dead) return;
    setBalance(r.balance, r.win); inv = r.inv; gift = null; busy = false;
    const t = M[rs.target];
    $('upRes').innerHTML = `<div class="arc-result ${r.win ? 'win' : 'lose'}"><div class="up-got">${r.win ? `<span class="gt-art" style="--c:${t.color}">${giftArt(t.key)}</span>` : ico('explosion')}</div><b>${r.win ? `Апгрейд удался: ${esc(t.name)}` : 'Не повезло — ставка сгорела'}</b><small>Выпало ${rs.roll.toFixed(2)} · шанс ${rs.chance.toFixed(2)}% · ${rs.roll_mode === 'over' ? 'Roll Over' : 'Roll Under'}</small><div class="up-ver"><button type="button" data-verify="${r.seed}|${r.hash}">Проверить честность</button> <span class="vstat"></span></div></div>`;
    r.win ? (sfx.win(5), hap('ok')) : (sfx.lose(), hap('bad'));
    stakePanel(); paint();
  }
  $('upGo').onclick = go;
  get('gifts').then(g => { inv = g.inv; setBalance(g.balance, false); }).catch(() => {});
  stakePanel(); paint();
  return {destroy() { dead = true; }, danger: () => busy};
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
    const p = await get('profile'), u = tg?.initDataUnsafe?.user || {}, ini = esc((p.name || '?').slice(0, 1).toUpperCase());
    const ava = u.photo_url ? `<img src="${esc(u.photo_url)}" alt="">` : `<span>${ini}</span>`;
    box.innerHTML = `<div class="pf-head"><div class="pf-ava">${ava}</div><div><h2>${esc(p.name || 'Игрок')}</h2><small>${p.username ? '@' + esc(p.username) + ' · ' : ''}ID ${p.id}</small></div></div>
      <div class="pf-bal"><small>БАЛАНС</small><b>${fmt(p.balance)} ${U}</b></div>
      <div class="pf-stats"><div><b>${p.rounds}</b><small>раундов</small></div><div><b>${fmt(p.wagered)}</b><small>поставлено</small></div><div><b>${p.inv.length}</b><small>подарков</small></div></div>
      <div class="pf-gifts" id="pfGifts"></div><button class="arc-go" type="button" data-arc="upgrade">${ico('upgrade','button-art')} В апгрейдер</button>`;
    setBalance(p.balance, false);
    const draw = inv => { giftPanel($('pfGifts'), inv, draw); box.querySelector('.pf-stats div:last-child b').textContent = inv.length; };
    draw(p.inv);
  } catch (e) { box.innerHTML = `<div class="casino-empty">${esc(e.message)}</div>`; }
}

/* ---------- лобби ---------- */
const GAMES = {
  dice: {ico: ico('dice'), name: 'Dice', tag: 'до ×49', desc: 'Выбери шанс сам: рискованнее — больше множитель', mod: diceGame},
  coin: {ico: ico('coin-head'), name: 'Монетка', tag: 'серия', desc: 'Угадывай подряд. Забрать или рискнуть — решаешь ты', mod: coinGame},
  mines: {ico: ico('mine'), name: 'Мины', tag: 'поле 5×5', desc: 'Открывай клетки и вовремя забирай выигрыш', mod: minesGame},
  crash: {ico: ico('rocket'), name: 'Ракета', tag: 'до ×1000', desc: 'Ракета растёт — успей нажать «Забрать»', mod: (r, res) => crashGame(r, res, res ? (localStorage.getItem('arc_skin') || 'rocket') : 'rocket')},
  plane: {ico: ico('plane'), name: 'Aviamasters', tag: 'авиа-аркада', desc: 'Авианосцы, бонусные грузы, ракеты и полёт над океаном', mod: (r, res) => window.PremiumArcade ? window.PremiumArcade.aviGame(r) : crashGame(r, res, 'plane')},
  fish: {ico: ico('fish'), name: 'Ice Fishing', tag: 'рыба + авианалёт', desc: 'Ледяное колесо, случайные бусты и воздушная бонусная фаза', mod: (r, res) => window.PremiumArcade ? window.PremiumArcade.iceGame(r) : fishGame(r, res)},
  upgrade: {ico: ico('upgrade'), name: 'Апгрейдер', tag: 'NFT', desc: 'Ваш предмет → колесо шанса → желаемый NFT', mod: upgraderGame},
  gifts: {ico: ico('gift'), name: 'Подарки', tag: 'NFT', desc: 'Купить, продать и собрать коллекцию', mod: giftsGame},
  slots: {ico: ico('seven'), name: 'Слоты', tag: 'до ×120', desc: 'Барабаны и комбинации', mod: slotsGame}
};
function renderLobby() {
  const g = $('arcGames'); if (!g) return;
  g.innerHTML = Object.entries(GAMES).map(([k, x]) => `<article class="casino-game"><div class="game-icon">${x.ico}</div><div class="game-meta"><b>${x.name}</b><span>${x.tag}</span></div><div class="game-desc">${x.desc}</div><button type="button" data-arc="${k}">Играть ${ico('arrow')}</button></article>`).join('');
  if (!reduced && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    g.querySelectorAll('.casino-game').forEach(card => {
      card.addEventListener('pointermove', e => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - .5;
        const y = (e.clientY - r.top) / r.height - .5;
        card.style.transform = `perspective(900px) translateY(-5px) rotateX(${-y * 5}deg) rotateY(${x * 7}deg)`;
      });
      card.addEventListener('pointerleave', () => { card.style.transform = ''; });
    });
  }
  const a = S.active;
  $('arcResume').innerHTML = a ? `<div class="arc-resume"><span>Незавершённый раунд: <b>${GAMES[a.game].name}</b>, ставка ${fmt(a.bet)} ${U}</span><button type="button" data-arc="${a.game}">Продолжить</button></div>` : '';
  $('arcSound').textContent = S.sound ? 'Звук: вкл' : 'Звук: выкл'; tickLobby();
}
function tickLobby() {
  const sound = $('arcSound'); if (sound) sound.textContent = S.sound ? 'Звук: вкл' : 'Звук: выкл';
}
async function loadHistory() {
  const box = $('arcHistory'); if (!box || !initData()) return;
  try {
    const rows = await get('history'), names = {dice: 'Dice', coin: 'Монетка', mines: 'Мины', crash: 'Ракета', slots: 'Слоты', fish: 'Рыбалка', upgrade: 'Апгрейдер'};
    box.innerHTML = rows.length ? rows.map(x => { const net = x.payout - x.bet; return `<div class="casino-history-row"><div><b>${GAMES[x.game]?.ico || ''} ${names[x.game] || x.game}</b><small>ставка ${fmt(x.bet)} ${U}${x.mult ? ' · ×' + x.mult.toFixed(2) : ''}</small></div><div><b style="color:${net > 0 ? '#7dffc4' : net < 0 ? '#ff9aa9' : '#a9e6ff'}">${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))} ${U}</b></div></div>`; }).join('') : '<div class="casino-empty">История появится после первой игры.</div>';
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
