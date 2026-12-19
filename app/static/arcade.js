/* OWERPASS Arcade — игры на игровые фишки. Исход каждого раунда считает сервер (provably fair). */
(() => {
const $ = id => document.getElementById(id);
const tg = window.Telegram?.WebApp;
const U = '💠';
const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const S = {cfg: null, chips: 0, bonusIn: 0, active: null, bet: 50, sound: true, turbo: false, loaded: false};
let ctl = null, timerId = 0;
try { S.sound = localStorage.getItem('arc_sound') !== '0'; } catch (_) {}

const fmt = n => Number(n || 0).toLocaleString('ru-RU', {maximumFractionDigits: 2});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rid = () => ((crypto.randomUUID && crypto.randomUUID()) || Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 40);
const post = (p, b) => api('/api/arcade/' + p, {method: 'POST', body: JSON.stringify({request_id: rid(), ...b})});
const get = p => api('/api/arcade/' + p);
const ask = msg => new Promise(res => tg?.showConfirm ? tg.showConfirm(msg, res) : res(confirm(msg)));

/* ---------- звук и вибро ---------- */
let ac;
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
  win: m => [523, 659, 784, 1047, 1319].slice(0, m >= 10 ? 5 : m >= 3 ? 4 : 3).forEach((f, i) => tone(f, .22, 'triangle', .06, i * .09)),
  lose: () => [330, 262, 196].forEach((f, i) => tone(f, .22, 'sawtooth', .04, i * .11)),
  boom: () => { tone(90, .5, 'sawtooth', .12); tone(60, .6, 'square', .08, .05); },
  stop: () => tone(260, .08, 'square', .05)
};
const hap = k => { try { k === 'ok' || k === 'bad' ? tg?.HapticFeedback?.notificationOccurred(k === 'ok' ? 'success' : 'error') : tg?.HapticFeedback?.impactOccurred(k || 'light'); } catch (_) {} };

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
  burst(x, y, n = 26, chars = [U, '✨', '❄️']) {
    if (reduced) return; this.ensure();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = 3 + Math.random() * 8;
      this.add({x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4, g: .3, life: 0, max: 60 + Math.random() * 40,
        ch: chars[i % chars.length], size: 14 + Math.random() * 16, rot: 0, vr: (Math.random() - .5) * .3});
    }
  },
  shower(n = 40, chars = [U, '✨', '❄️', '🪙']) {
    if (reduced) return; this.ensure();
    for (let i = 0; i < n; i++) this.add({x: Math.random() * innerWidth, y: -20 - Math.random() * 260, vx: (Math.random() - .5) * 2,
      vy: 2 + Math.random() * 3, g: .09, life: 0, max: 130 + Math.random() * 60, ch: chars[i % chars.length],
      size: 16 + Math.random() * 16, rot: 0, vr: (Math.random() - .5) * .2});
  },
  loop() {
    const cx = this.cx; cx.clearRect(0, 0, innerWidth, innerHeight);
    this.ps = this.ps.filter(p => p.life < p.max);
    for (const p of this.ps) {
      p.vx *= .99; p.vy += p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life++;
      cx.save(); cx.globalAlpha = Math.max(0, 1 - p.life / p.max); cx.translate(p.x, p.y); cx.rotate(p.rot);
      cx.font = p.size + 'px serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(p.ch, 0, 0); cx.restore();
    }
    if (this.ps.length) requestAnimationFrame(() => this.loop()); else { this.on = false; cx.clearRect(0, 0, innerWidth, innerHeight); }
  }
};
function celebrate(mult) {
  sfx.win(mult); hap('ok');
  FX.shower(mult >= 50 ? 150 : mult >= 10 ? 90 : mult >= 3 ? 50 : 26);
}

/* ---------- общие кусочки интерфейса ---------- */
function countTo(els, from, to, ms = 650) {
  const t0 = performance.now();
  const step = now => {
    const p = Math.min(1, (now - t0) / ms), v = from + (to - from) * (1 - Math.pow(1 - p, 3));
    els.forEach(e => e && (e.textContent = fmt(p < 1 ? v : to)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function setChips(v) { const from = S.chips; S.chips = v; countTo([$('arcChips'), $('arcBal')], from, v); }

function betHTML() {
  return `<div class="arc-bet"><div class="arc-bet-in"><button type="button" data-bet="-">−</button><label><input id="arcBet" inputmode="decimal" autocomplete="off" value="${S.bet}"><span>${U}</span></label><button type="button" data-bet="+">+</button></div>
  <div class="arc-chips">${['½', '2×', '10', '100', '500', 'MAX'].map(x => `<button type="button" data-bet="${x}">${x}</button>`).join('')}</div></div>`;
}
function betValue() { return parseFloat(String($('arcBet')?.value || '').replace(',', '.')); }
function bindBet(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-bet]'); const inp = $('arcBet');
    if (!b || !inp) return;
    let v = betValue() || S.cfg.min; const k = b.dataset.bet, step = v < 100 ? 10 : v < 1000 ? 50 : 500;
    if (k === '-') v -= step; else if (k === '+') v += step; else if (k === '½') v /= 2; else if (k === '2×') v *= 2;
    else if (k === 'MAX') v = Math.min(S.chips, S.cfg.max); else v = +k;
    v = Math.max(S.cfg.min, Math.min(S.cfg.max, Math.floor(v * 100) / 100));
    inp.value = v; S.bet = v; sfx.click(); hap('light'); inp.dispatchEvent(new Event('input'));
  });
}
function getBet() {
  const v = betValue();
  if (!isFinite(v) || v < S.cfg.min || v > S.cfg.max) throw Error(`Ставка: от ${S.cfg.min} до ${fmt(S.cfg.max)} фишек.`);
  if (v > S.chips) throw Error('Не хватает фишек — крутните колесо бонусов 🎡');
  S.bet = v; return v;
}
function resultHTML(r) {
  const refund = r.payout === r.bet;
  const cls = r.win ? 'win' : refund ? 'push' : 'lose';
  const head = r.win ? `+${fmt(r.payout - r.bet)} ${U}` : refund ? `Возврат ${fmt(r.payout)} ${U}` : `−${fmt(r.bet)} ${U}`;
  const sub = r.payout > 0 ? `выплата ${fmt(r.payout)} · ×${r.multiplier.toFixed(2)}` : 'в этот раз не повезло';
  return `<div class="arc-resbar ${cls}"><b>${head}</b><small>${sub}</small></div>
  <details class="arc-fair"><summary>🔐 Проверить честность раунда</summary><small>HASH (БЫЛ ИЗВЕСТЕН ДО РАУНДА)</small><code>${r.hash}</code><small>SERVER SEED</small><code>${r.seed}</code><small>NONCE ${r.nonce} · CLIENT SEED ${r.client_seed}</small>
  <button type="button" data-verify="${r.seed}|${r.hash}">Проверить SHA-256</button><span class="vstat"></span></details>`;
}
function finalFx(r, anchor) {
  if (r.win) celebrate(r.multiplier); else if (r.payout === 0) { sfx.lose(); hap('bad'); }
  setChips(r.balance); loadHistory();
}

/* ---------- Dice ---------- */
function diceGame(root) {
  let mode = 'under', target = 50, rolling = false, dead = false;
  root.innerHTML = `<div class="arc-stage" id="dStage"><div class="dice-num" id="dNum">50.00</div>
    <div class="dice-track" id="dTrack"><i id="dMark"></i><span style="left:0">0</span><span style="left:25%">25</span><span style="left:50%">50</span><span style="left:75%">75</span><span style="left:100%">100</span></div></div>
    <div class="arc-seg"><button type="button" data-m="under" class="on">⬇ Меньше</button><button type="button" data-m="over">⬆ Больше</button></div>
    <label class="arc-slider"><div class="arc-row"><span>Порог</span><b id="dTarget">50</b></div><input id="dRange" type="range" min="2" max="98" value="50"></label>
    <div class="arc-stats"><div><small>ШАНС</small><b id="dChance"></b></div><div><small>МНОЖИТЕЛЬ</small><b id="dMult"></b></div><div><small>ВЫИГРЫШ</small><b id="dPay"></b></div></div>
    ${betHTML()}<button class="arc-go" id="dGo" type="button">🎲 Бросить</button><div class="arc-res" id="dRes"></div>`;
  bindBet(root);
  const chance = () => mode === 'under' ? target : 100 - target;
  const mult = () => Math.floor(S.cfg.rtp / (chance() / 100) * 100) / 100;
  function upd() {
    $('dTarget').textContent = target; $('dChance').textContent = chance() + '%'; $('dMult').textContent = '×' + mult().toFixed(2);
    $('dPay').textContent = fmt(Math.floor((betValue() || 0) * mult() * 100) / 100);
    const tr = $('dTrack'); tr.style.setProperty('--t', target + '%'); tr.classList.toggle('over', mode === 'over');
  }
  root.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b || rolling) return; mode = b.dataset.m; root.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b)); sfx.click(); upd(); });
  $('dRange').addEventListener('input', e => { target = +e.target.value; if (!rolling) sfx.tick(); upd(); });
  root.addEventListener('input', e => { if (e.target.id === 'arcBet') upd(); });
  async function go() {
    if (rolling) return;
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    rolling = true; $('dGo').disabled = true; $('dRes').innerHTML = ''; $('dStage').className = 'arc-stage'; $('dMark').classList.remove('on');
    const num = $('dNum'); let n = 0;
    const fl = setInterval(() => { num.textContent = (Math.random() * 100).toFixed(2); if (++n % 3 === 0) sfx.tick(); }, 55);
    let r;
    try { [r] = await Promise.all([post('dice', {bet, mode, target}), sleep(reduced ? 100 : 900)]); }
    catch (e) { clearInterval(fl); rolling = false; $('dGo').disabled = false; return toast(e.message); }
    clearInterval(fl); if (dead) return;
    const to = r.result.roll, t0 = performance.now(), dur = reduced ? 1 : 700;
    $('dMark').style.left = to + '%'; $('dMark').classList.add('on');
    await new Promise(done => { const step = now => { const p = Math.min(1, (now - t0) / dur);
      num.textContent = (p < 1 ? Math.max(0, Math.min(100, to + (Math.random() - .5) * (1 - p) * 70)) : to).toFixed(2);
      p < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
    if (dead) return;
    $('dStage').className = 'arc-stage ' + (r.win ? 'win' : 'lose');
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
    <div class="coin-wrap"><div class="coin" id="cCoin"><div class="face h">🦅<small>ОРЁЛ</small></div><div class="face t">❄️<small>РЕШКА</small></div></div></div>
    <div class="coin-info" id="cInfo"></div></div>
    <div id="cSetup">${betHTML()}<button class="arc-go" id="cGo" type="button">🪙 Начать серию</button></div>
    <div id="cPlay" hidden><div class="arc-two"><button type="button" id="cH">🦅 Орёл</button><button type="button" id="cT">❄️ Решка</button></div><button class="arc-go alt" id="cCash" type="button"></button></div>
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
    $('cGo').disabled = true; $('cRes').innerHTML = ''; $('cStage').className = 'arc-stage';
    try { v = await post('start', {game: 'coin', bet}); setChips(v.balance); sfx.click(); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('cGo').disabled = false; draw();
  }
  async function flip(side) {
    if (busy) return; busy = true; $('cH').disabled = $('cT').disabled = $('cCash').disabled = true;
    let r; try { r = await post('action', {action: 'flip', round_id: v.round_id, side}); } catch (e) { toast(e.message); busy = false; $('cH').disabled = $('cT').disabled = $('cCash').disabled = false; return; }
    const res = r.flips[r.flips.length - 1].res, coin = $('cCoin');
    rot = Math.ceil(rot / 360) * 360 + 360 * 4 + (res === 't' ? 180 : 0);
    coin.style.transition = reduced ? 'none' : 'transform 1.1s cubic-bezier(.2,.7,.2,1)'; coin.style.transform = `rotateY(${rot}deg)`;
    if (!reduced) { coin.classList.remove('hop'); void coin.offsetWidth; coin.classList.add('hop'); for (let i = 0; i < 6; i++) setTimeout(sfx.tick, i * 170); }
    await sleep(reduced ? 50 : 1150); if (dead) return;
    v = r; busy = false; $('cH').disabled = $('cT').disabled = $('cCash').disabled = false;
    if (r.state === 'done') { $('cStage').className = 'arc-stage ' + (r.win ? 'win' : 'lose'); $('cPlay').hidden = true; $('cSetup').hidden = false; $('cRes').innerHTML = resultHTML(r); $('cInfo').innerHTML = res === side ? `<b>Максимум серии!</b>` : `<b>Выпало: ${res === 'h' ? 'орёл 🦅' : 'решка ❄️'}</b>`; finalFx(r); $('cLad').querySelectorAll('span').forEach((s, i) => s.classList.toggle('done', i < r.streak)); }
    else { sfx.gem(r.streak); hap('medium'); draw(); }
  }
  async function cash() {
    if (busy || !v) return; busy = true;
    try { const r = await post('action', {action: 'cashout', round_id: v.round_id}); v = r; $('cPlay').hidden = true; $('cSetup').hidden = false; $('cStage').className = 'arc-stage ' + (r.win ? 'win' : ''); $('cRes').innerHTML = resultHTML(r); finalFx(r); $('cInfo').innerHTML = r.win ? `<b>Забрал ×${r.multiplier.toFixed(2)}!</b>` : ''; }
    catch (e) { toast(e.message); }
    busy = false;
  }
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
      <div class="mines-pick" id="mPick">${[1, 3, 5, 10, 15, 20, 24].map(x => `<button type="button" data-mc="${x}">${x}</button>`).join('')}</div>
      <div class="arc-row" style="margin-bottom:12px"><span id="mHint"></span></div><button class="arc-go" id="mGo" type="button">💎 Начать игру</button></div>
    <div id="mPlay" hidden><button class="arc-go alt" id="mCash" type="button"></button></div><div class="arc-res" id="mRes"></div>`;
  bindBet(root);
  const tiles = () => [...$('mG').children];
  function pickUI() {
    $('mCnt').textContent = m; root.querySelectorAll('[data-mc]').forEach(b => b.classList.toggle('on', +b.dataset.mc === m));
    $('mHint').textContent = `Шанс безопасной клетки ${Math.round((25 - m) / 25 * 100)}% · первая = ×${minesMult(m, 1).toFixed(2)}`;
  }
  root.addEventListener('click', e => { const b = e.target.closest('[data-mc]'); if (b && !(v && v.state === 'active')) { m = +b.dataset.mc; sfx.click(); pickUI(); } });
  function hud(r) {
    const mm = $('mM'); mm.textContent = '×' + r.mult.toFixed(2); mm.classList.add('bump'); setTimeout(() => mm.classList.remove('bump'), 220);
    $('mN').textContent = r.next_mult ? '×' + r.next_mult.toFixed(2) : '—';
    const n = r.revealed.length;
    $('mCash').textContent = n ? `Забрать ${fmt(Math.floor(r.bet * r.mult * 100) / 100)} ${U}` : 'Отменить раунд (вернуть ставку)';
    $('mCash').className = 'arc-go ' + (n ? 'alt' : 'ghost');
  }
  function paint(r) {
    tiles().forEach((t, i) => { t.className = 'tile'; t.textContent = ''; t.disabled = !(r && r.state === 'active') || r.revealed.includes(i); if (r && r.revealed.includes(i)) { t.classList.add('safe'); t.textContent = '💎'; } });
    $('mSetup').hidden = !!(r && r.state === 'active'); $('mPlay').hidden = !(r && r.state === 'active');
    if (r && r.state === 'active') hud(r); else { $('mM').textContent = '×1.00'; $('mN').textContent = '—'; }
  }
  async function start() {
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    $('mGo').disabled = true; $('mRes').innerHTML = ''; $('mStage').className = 'arc-stage';
    try { v = await post('start', {game: 'mines', bet, mines: m}); setChips(v.balance); sfx.click(); paint(v); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('mGo').disabled = false;
  }
  async function revealBoard(r, hit) {
    const board = r.board || [];
    for (const [k, i] of board.filter(x => x !== hit).entries()) { await sleep(reduced ? 0 : 70); if (dead) return; const t = tiles()[i]; if (!r.revealed.includes(i)) { t.className = 'tile mine dim'; t.textContent = '💣'; } if (k < 6) sfx.tick(); }
    tiles().forEach((t, i) => { if (!board.includes(i) && !r.revealed.includes(i)) { t.className = 'tile dim'; t.textContent = '💎'; } });
  }
  async function reveal(i) {
    if (busy || !v) return; busy = true; tiles().forEach(t => t.disabled = true);
    let r; try { r = await post('action', {action: 'reveal', round_id: v.round_id, index: i}); } catch (e) { toast(e.message); busy = false; paint(v); return; }
    const t = tiles()[i]; v = r;
    if (r.state === 'active') { t.className = 'tile safe'; t.textContent = '💎'; sfx.gem(r.revealed.length); hap('light'); tiles().forEach((x, k) => x.disabled = r.revealed.includes(k)); hud(r); }
    else if (r.hit != null) {
      t.className = 'tile boom'; t.textContent = '💥'; sfx.boom(); hap('heavy'); $('mStage').className = 'arc-stage lose';
      tiles().forEach(x => x.disabled = true); await revealBoard(r, r.hit); if (dead) return;
      $('mPlay').hidden = true; $('mSetup').hidden = false; $('mRes').innerHTML = resultHTML(r); finalFx(r);
    } else {                                                          // поле зачищено — автовыплата
      t.className = 'tile safe'; t.textContent = '💎'; await endCash(r);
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
function crashGame(root, resume) {
  let round = null, running = false, cashing = false, dead = false, base = {perf: 0, el: 0}, raf = 0, pollId = 0, ended = false;
  root.innerHTML = `<div class="arc-stage crash-stage" id="kStage"><canvas id="kCv"></canvas><div class="crash-mul" id="kMul">1.00×</div><div class="crash-sub" id="kSub">Запусти ракету и забери выигрыш до взрыва</div></div>
    <div id="kSetup">${betHTML()}<div class="crash-auto"><label><input type="checkbox" id="kAutoOn"> Автовывод на</label><input type="number" id="kAuto" min="1.1" max="1000" step="0.1" value="2"><span>×</span></div><button class="arc-go" id="kGo" type="button">🚀 Запустить</button></div>
    <div id="kPlay" hidden><button class="arc-go alt" id="kCash" type="button">Забрать</button></div><div class="arc-res" id="kRes"></div>`;
  bindBet(root);
  const cv = $('kCv'), cx = cv.getContext('2d'), g = S.cfg.growth;
  const stars = Array.from({length: 46}, () => ({x: Math.random(), y: Math.random() * 270, r: 1 + Math.random() * 1.6, a: .3 + Math.random() * .6, v: .3 + Math.random()}));
  const colorFor = m => m < 2 ? '#ffffff' : m < 5 ? '#7fe3ff' : m < 10 ? '#ffd166' : '#ff7ad9';
  const fit = () => { const d = devicePixelRatio || 1; cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d; cx.setTransform(d, 0, 0, d, 0, 0); };
  const tNow = () => base.el + (performance.now() - base.perf) / 1000;
  function draw(t, m, boom) {
    const W = cv.clientWidth, H = cv.clientHeight, pad = 26;
    const sky = cx.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#07122a'); sky.addColorStop(1, '#0d2f52'); cx.fillStyle = sky; cx.fillRect(0, 0, W, H);
    stars.forEach(s => { cx.globalAlpha = s.a; cx.fillStyle = '#fff'; cx.fillRect(s.x * W, (s.y + t * s.v * 18) % H, s.r, s.r); }); cx.globalAlpha = 1;
    const tMax = Math.max(5, t * 1.1), yMax = Math.max(2, m * 1.2);
    const X = tt => pad + tt / tMax * (W - pad * 2), Y = tt => H - pad - (Math.exp(g * tt) - 1) / (yMax - 1) * (H - pad * 2 - 40);
    cx.strokeStyle = '#ffffff12'; cx.lineWidth = 1; cx.font = '10px sans-serif'; cx.fillStyle = '#7f98b6';
    [1.5, 2, 3, 5, 10, 20, 50, 100].filter(k => k < yMax).forEach(k => { const y = H - pad - (k - 1) / (yMax - 1) * (H - pad * 2 - 40); cx.beginPath(); cx.moveTo(pad, y); cx.lineTo(W - pad, y); cx.stroke(); cx.fillText(k + '×', 4, y - 3); });
    const c = colorFor(m); cx.beginPath(); cx.moveTo(X(0), Y(0));
    for (let i = 1; i <= 90; i++) { const tt = t * i / 90; cx.lineTo(X(tt), Y(tt)); }
    cx.lineWidth = 4; cx.strokeStyle = c; cx.shadowColor = c; cx.shadowBlur = 14; cx.lineJoin = 'round'; cx.stroke(); cx.shadowBlur = 0;
    cx.lineTo(X(t), H - pad); cx.lineTo(X(0), H - pad); cx.closePath(); const fg = cx.createLinearGradient(0, 0, 0, H); fg.addColorStop(0, c + '44'); fg.addColorStop(1, c + '00'); cx.fillStyle = fg; cx.fill();
    const px = X(t), py = Y(t), ang = Math.atan2(-(Y(t) - Y(Math.max(0, t - .05))), X(t) - X(Math.max(0, t - .05)));
    cx.save(); cx.translate(px, py); cx.textAlign = 'center'; cx.textBaseline = 'middle';
    if (boom) { cx.font = '54px serif'; cx.fillText('💥', 0, 0); } else { cx.rotate(-(ang - Math.PI / 4)); cx.font = '32px serif'; cx.fillText('🚀', 0, 0); }
    cx.restore();
  }
  const show = (t, m, boom) => { draw(t, m, boom); $('kMul').textContent = m.toFixed(2) + '×'; $('kMul').style.color = boom ? '#ff5d73' : colorFor(m); };
  function loop() {
    if (!running || dead) return;
    const t = tNow(), m = Math.exp(g * t); show(t, m);
    $('kCash').textContent = `Забрать ${fmt(Math.floor(round.bet * m * 100) / 100)} ${U}`; raf = requestAnimationFrame(loop);
  }
  function begin(v) {
    round = v; ended = false; cashing = false; running = true; base = {perf: performance.now(), el: v.elapsed};
    $('kSetup').hidden = true; $('kPlay').hidden = false; $('kCash').disabled = false; $('kRes').innerHTML = ''; $('kStage').className = 'arc-stage crash-stage';
    $('kSub').textContent = v.auto ? `Автовывод на ${v.auto.toFixed(2)}×` : 'Жми «Забрать» пока ракета летит!';
    loop(); clearInterval(pollId); pollId = setInterval(poll, 320);
  }
  async function poll() {
    if (!running || cashing) return;
    try { const r = await post('action', {action: 'poll', round_id: round.round_id}); if (r.state === 'done' && running && !cashing) finish(r); } catch (_) {}
  }
  async function finish(r) {
    if (ended) return; ended = true; running = false; clearInterval(pollId); cancelAnimationFrame(raf); setChips(r.balance);
    const crashT = Math.log(r.crash) / g, won = r.cash > 0;
    $('kPlay').hidden = true; $('kSetup').hidden = false;
    if (won) {
      const ct = Math.log(r.cash) / g; show(ct, r.cash); $('kStage').className = 'arc-stage crash-stage win'; $('kSub').textContent = `Забрал ×${r.cash.toFixed(2)}`;
      $('kRes').innerHTML = resultHTML(r); finalFx(r);
      const from = performance.now(), dur = Math.max(500, Math.min(2800, (crashT - ct) * 1000));
      await new Promise(done => { const st = now => { if (dead) return done(); const p = Math.min(1, (now - from) / dur), t = ct + (crashT - ct) * p; show(t, Math.exp(g * t)); p < 1 ? requestAnimationFrame(st) : done(); }; requestAnimationFrame(st); });
      if (dead) return; show(crashT, r.crash, true); $('kSub').textContent = `Ракета улетела на ×${r.crash.toFixed(2)}`;
    } else {
      show(crashT, r.crash, true); sfx.boom(); hap('heavy'); $('kStage').className = 'arc-stage crash-stage lose shake'; $('kSub').textContent = `Взрыв на ×${r.crash.toFixed(2)}`;
      $('kRes').innerHTML = resultHTML(r); finalFx(r);
    }
  }
  async function start() {
    let bet, auto = 0; try { bet = getBet(); } catch (e) { return toast(e.message); }
    if ($('kAutoOn').checked) { auto = parseFloat($('kAuto').value); if (!(auto >= 1.1 && auto <= 1000)) return toast('Автовывод: от 1.1 до 1000'); }
    $('kGo').disabled = true;
    try { const v = await post('start', {game: 'crash', bet, auto: auto || 0}); setChips(v.balance); sfx.click(); begin(v); }
    catch (e) { toast(e.message); if (/завершите/.test(e.message)) refresh('resume'); }
    $('kGo').disabled = false;
  }
  async function cash() {
    if (!running || cashing) return; cashing = true; const t = tNow(); $('kCash').disabled = true; sfx.click(); hap('medium');
    try { const r = await post('action', {action: 'cashout', round_id: round.round_id, t}); finish(r); }
    catch (e) { toast(e.message); cashing = false; $('kCash').disabled = false; }
  }
  $('kGo').onclick = start; $('kCash').onclick = cash;
  addEventListener('resize', fit); fit(); show(0, 1);
  if (resume && resume.state === 'active') begin(resume);
  return {destroy() { dead = true; running = false; clearInterval(pollId); cancelAnimationFrame(raf); removeEventListener('resize', fit); }, danger: () => running && !cashing};
}

/* ---------- Слоты ---------- */
function slotsGame(root) {
  let spinning = false, dead = false;
  const sy = S.cfg.slots.map(x => x.s);
  root.innerHTML = `<div class="slot-machine" id="sMach"><div class="slot-reels">${[0, 1, 2].map(i => `<div class="reel" id="reel${i}"><div class="strip" id="strip${i}"><div>${sy[(i * 2) % sy.length]}</div></div></div>`).join('')}<div class="payline"></div></div></div>
    <div class="paytable">${S.cfg.slots.map(x => `<div>${x.s}${x.s}${x.s}<b>×${x.x}</b></div>`).join('')}<div>🍒🍒<b>×${S.cfg.slots_two}</b></div><div>🍒<b>×${S.cfg.slots_one}</b></div></div>
    <label class="arc-row" style="margin-bottom:10px"><span>Быстрый спин</span><input type="checkbox" id="sTurbo"></label>
    ${betHTML()}<button class="arc-go" id="sGo" type="button">🎰 Крутить</button><div class="arc-res" id="sRes"></div>`;
  bindBet(root);
  const cellH = () => $('reel0').clientHeight;
  const rnd = () => sy[Math.floor(Math.random() * sy.length)];
  async function spin() {
    if (spinning) return;
    let bet; try { bet = getBet(); } catch (e) { return toast(e.message); }
    spinning = true; $('sGo').disabled = true; $('sRes').innerHTML = ''; $('sMach').classList.remove('win');
    let r; try { r = await post('slots', {bet}); } catch (e) { spinning = false; $('sGo').disabled = false; return toast(e.message); }
    const turbo = $('sTurbo').checked, cell = cellH(), res = r.result.reels;
    const near = res[0] === res[1] && res[1] !== res[2];
    const durs = (turbo ? [450, 650, 850] : [1100, 1650, 2200]).map((d, i) => i === 2 && near && !turbo ? d + 700 : d);
    await Promise.all([0, 1, 2].map(async i => {
      const reel = $('reel' + i), strip = $('strip' + i), prev = strip.lastElementChild.textContent;
      const items = [prev, ...Array.from({length: 18}, rnd), sy[res[i]]];
      strip.style.transition = 'none'; strip.style.transform = 'translateY(0)'; strip.innerHTML = items.map(x => `<div>${x}</div>`).join(''); void strip.offsetWidth;
      reel.classList.add('spin'); const d = reduced ? 50 : durs[i];
      strip.style.transition = `transform ${d}ms cubic-bezier(.12,.72,.16,1)`; strip.style.transform = `translateY(-${(items.length - 1) * cell}px)`;
      const tk = setInterval(sfx.tick, 90);
      await sleep(d + 30); clearInterval(tk); if (dead) return; reel.classList.remove('spin'); sfx.stop(); hap('light');
      strip.style.transition = 'none'; strip.style.transform = 'translateY(0)'; strip.innerHTML = `<div>${sy[res[i]]}</div>`;
    }));
    if (dead) return;
    if (r.payout > 0) { $('sMach').classList.add('win'); if (r.result.line === 'three') [0, 1, 2].forEach(i => $('reel' + i).classList.add('hit')); setTimeout(() => [0, 1, 2].forEach(i => $('reel' + i)?.classList.remove('hit')), 2600); }
    $('sRes').innerHTML = resultHTML(r); finalFx(r);
    spinning = false; $('sGo').disabled = false;
  }
  $('sGo').onclick = spin;
  return {destroy() { dead = true; }, danger: () => false};
}

/* ---------- колесо бонусов ---------- */
function wheelModal() {
  const W = S.cfg.wheel, n = W.length, seg = 360 / n, cols = ['#2a7de1', '#7a4fd6', '#1fa57a', '#d6892a'];
  const grad = W.map((_, i) => `${cols[i % cols.length]} ${i * seg}deg ${(i + 1) * seg}deg`).join(',');
  let m = $('arcModal'); if (!m) { m = document.createElement('div'); m.id = 'arcModal'; m.className = 'arc-modal'; document.body.appendChild(m); }
  m.hidden = false;
  m.innerHTML = `<div class="arc-card"><button class="arc-x" type="button" id="wClose">×</button><h3>🎡 Колесо бонусов</h3><p>Бесплатные фишки раз в ${S.cfg.bonus_every / 3600} часов</p>
    <div class="wheel-box"><div class="wheel" id="wheel" style="background:conic-gradient(${grad})">${W.map((x, i) => `<span style="--a:${(i + .5) * seg}deg"><b>${x}</b></span>`).join('')}</div><div class="wheel-hub">❄️</div></div>
    <button class="arc-go alt" id="wGo" type="button">Крутить</button><div class="arc-res" id="wRes"></div></div>`;
  const btn = $('wGo'); let rot = 0, spun = false;
  const close = () => { m.hidden = true; m.innerHTML = ''; };
  $('wClose').onclick = close; m.onclick = e => { if (e.target === m) close(); };
  if (S.bonusIn > 0) { btn.disabled = true; btn.textContent = 'Следующий бонус через ' + clock(S.bonusIn); }
  btn.onclick = async () => {
    if (spun) return; spun = true; btn.disabled = true;
    let r; try { r = await post('bonus', {}); } catch (e) { toast(e.message); spun = false; btn.disabled = false; refresh(); return; }
    const center = (r.segment + .5) * seg; rot = Math.ceil(rot / 360) * 360 + 360 * 6 - center;
    const w = $('wheel'); w.style.transition = reduced ? 'none' : 'transform 4.6s cubic-bezier(.12,.7,.12,1)'; w.style.transform = `rotate(${rot}deg)`;
    if (!reduced) for (let i = 0; i < 28; i++) setTimeout(sfx.tick, 150 * i + i * i * 4);
    await sleep(reduced ? 50 : 4700);
    $('wRes').innerHTML = `<div class="arc-resbar win"><b>+${fmt(r.amount)} ${U}</b><small>бонус зачислен</small></div>`;
    celebrate(r.amount >= 500 ? 10 : 3); setChips(r.balance); S.bonusIn = r.bonus_in; tickLobby();
    btn.textContent = 'Готово'; btn.disabled = false; btn.className = 'arc-go'; btn.onclick = close;
  };
}
const clock = s => [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(x => String(x).padStart(2, '0')).join(':');

/* ---------- лобби ---------- */
const GAMES = {
  dice: {ico: '🎲', name: 'Dice', tag: 'до ×49', desc: 'Выбери шанс сам: рискованнее — больше множитель', mod: diceGame},
  coin: {ico: '🪙', name: 'Монетка', tag: 'серия ×1.94', desc: 'Угадывай подряд. Забрать или рискнуть — решаешь ты', mod: coinGame},
  mines: {ico: '💣', name: 'Мины', tag: 'поле 5×5', desc: 'Открывай клетки и вовремя забирай выигрыш', mod: minesGame},
  crash: {ico: '🚀', name: 'Краш', tag: 'до ×1000', desc: 'Ракета растёт — успей нажать «Забрать»', mod: crashGame},
  slots: {ico: '🎰', name: 'Слоты', tag: 'до ×120', desc: 'Снежные барабаны с джекпотом 💎💎💎', mod: slotsGame}
};
function renderLobby() {
  const g = $('arcGames'); if (!g) return;
  g.innerHTML = Object.entries(GAMES).map(([k, x]) => `<article class="casino-game"><div class="game-icon">${x.ico}</div><div class="game-meta"><b>${x.name}</b><span>${x.tag}</span></div><div class="game-desc">${x.desc}</div><button type="button" data-arc="${k}">Играть <span>→</span></button></article>`).join('');
  const a = S.active;
  $('arcResume').innerHTML = a ? `<div class="arc-resume"><span>⏳ Незавершённый раунд: <b>${GAMES[a.game].name}</b>, ставка ${fmt(a.bet)} ${U}</span><button type="button" data-arc="${a.game}">Продолжить</button></div>` : '';
  $('arcSound').textContent = S.sound ? '🔊' : '🔇'; tickLobby();
}
function tickLobby() {
  const b = $('arcBonus'); if (!b) return;
  if (S.bonusIn > 0) { b.disabled = false; b.classList.remove('ready'); b.textContent = '🎡 Бонус через ' + clock(S.bonusIn); }
  else { b.disabled = false; b.classList.add('ready'); b.textContent = '🎁 Бонус готов — крутить колесо!'; }
}
async function loadHistory() {
  const box = $('arcHistory'); if (!box || !initData()) return;
  try {
    const rows = await get('history'), names = {dice: 'Dice', coin: 'Монетка', mines: 'Мины', crash: 'Краш', slots: 'Слоты'};
    box.innerHTML = rows.length ? rows.map(x => { const net = x.payout - x.bet; return `<div class="casino-history-row"><div><b>${GAMES[x.game]?.ico || ''} ${names[x.game] || x.game}</b><small>ставка ${fmt(x.bet)} ${U}${x.mult ? ' · ×' + x.mult.toFixed(2) : ''}</small></div><div><b style="color:${net > 0 ? '#7dffc4' : net < 0 ? '#ff9aa9' : '#a9e6ff'}">${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))} ${U}</b></div></div>`; }).join('') : '<div class="casino-empty">История появится после первой игры.</div>';
  } catch (e) { box.innerHTML = `<div class="casino-empty">${esc(e.message)}</div>`; }
}
async function refresh(mode) {
  if (!initData()) { $('arcHistory').innerHTML = '<div class="casino-empty">Откройте Mini App через Telegram-бота.</div>'; return; }
  try {
    const s = await get('state'); S.cfg = s.config; S.bonusIn = s.bonus_in; S.active = s.active; S.loaded = true; setChips(s.balance); renderLobby(); loadHistory();
    if (mode === 'resume' && S.active) openGame(S.active.game, S.active);
  } catch (e) { toast(e.message); }
}

/* ---------- оверлей игры ---------- */
function openGame(name, resume) {
  if (!S.loaded) return toast('Загрузка…');
  if (S.active && S.active.game !== name) { toast('Сначала завершите текущий раунд'); name = S.active.game; resume = S.active; }
  if (S.active && !resume) resume = S.active;
  ctl?.destroy?.(); const el = $('arcade'), G = GAMES[name];
  el.innerHTML = `<div class="arc-top"><button class="arc-back" type="button" id="arcBack" aria-label="Назад">‹</button><div class="arc-title">${G.ico} ${G.name}<small>${G.desc}</small></div><div class="arc-bal"><span id="arcBal">${fmt(S.chips)}</span> ${U}</div></div><div class="arc-body" id="arcBody"></div>`;
  el.hidden = false; el.scrollTop = 0; document.body.classList.add('arc-lock'); tg?.BackButton?.show();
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
    try { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)); const h = [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join(''); st.textContent = h === hash ? '✓ совпадает' : '✕ не совпадает'; st.style.color = h === hash ? '#7dffc4' : '#ff9aa9'; }
    catch (_) { st.textContent = 'недоступно в этом браузере'; }
    return;
  }
  const a = e.target.closest('[data-arc]'); if (a) { sfx.click(); openGame(a.dataset.arc); }
});
$('arcBonus')?.addEventListener('click', () => { if (S.loaded) wheelModal(); else toast('Загрузка…'); });
$('arcSound')?.addEventListener('click', () => { S.sound = !S.sound; try { localStorage.setItem('arc_sound', S.sound ? '1' : '0'); } catch (_) {} $('arcSound').textContent = S.sound ? '🔊' : '🔇'; sfx.click(); });
clearInterval(timerId); timerId = setInterval(() => { if (S.bonusIn > 0) { S.bonusIn--; tickLobby(); } }, 1000);

window.Arcade = {
  onTab() { refresh(); },
  isOpen: () => !$('arcade').hidden || !!$('arcModal') && !$('arcModal').hidden,
  handleBack() {
    const m = $('arcModal'); if (m && !m.hidden) { m.hidden = true; m.innerHTML = ''; return true; }
    if (!$('arcade').hidden) { closeGame(); return true; }
    return false;
  }
};
if ($('tab-casino') && !$('tab-casino').hidden) refresh();
})();
