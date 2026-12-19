const tg = window.Telegram?.WebApp;
tg?.ready(); tg?.expand();

let products = [], rating = 5, currency = '₴', cfg = {}, me = null, toastTimer;
const $ = id => document.getElementById(id);
const initData = () => tg?.initData || '';

function toast(message) {
  const el = $('toast'); el.textContent = message; el.style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.style.display = 'none', 3400);
}
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}
const money = n => `${Number(n || 0).toLocaleString('ru-RU', {maximumFractionDigits: 2})} ${currency}`;
function normalizeList(values) {
  return [...new Set(values.map(v => String(v ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}
function fillSelect(id, values, label) {
  const el = $(id), previous = el.value;
  el.innerHTML = `<option value="">${label}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (values.includes(previous)) el.value = previous;
}

async function api(url, opts = {}) {
  opts.headers = {'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData(), ...(opts.headers || {})};
  const r = await fetch(url, opts);
  let d = {};
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) {
    const detail = typeof d.detail === 'string' ? d.detail :
      Array.isArray(d.detail) ? d.detail.map(x => x.msg).join('; ') : '';
    const err = Error(detail || `Ошибка ${r.status}`);
    err.status = r.status;
    err.retryAfter = Number(r.headers.get('Retry-After')) || 0;
    throw err;
  }
  return d;
}

/* ---------- модальное окно ---------- */
function openModal(html) { $('modalBody').innerHTML = html; $('modal').hidden = false; tg?.BackButton?.show(); }
function closeModal() { $('modal').hidden = true; $('modalBody').innerHTML = ''; tg?.BackButton?.hide(); }
$('modalClose').onclick = closeModal;
$('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });

/* ---------- баланс ---------- */
async function loadMe() {
  if (!initData()) { $('balanceValue').textContent = 'Откройте через бота'; return null; }
  try {
    me = await api('/api/me');
    $('balanceValue').textContent = money(me.balance);
    $('ordersSection').hidden = false;
    loadOrders();
  } catch (e) { $('balanceValue').textContent = '—'; console.warn('Profile load:', e.message); }
  return me;
}

function openTopup() {
  if (!initData()) return toast('Откройте магазин через Telegram-бота.');
  const min = cfg.min_topup || 10;
  let html = `<h3>Пополнить баланс</h3><p>Баланс: <b>${money(me?.balance)}</b>. Минимум — ${money(min)}.</p>
    <div class="quick">${[100,250,500,1000].map(v => `<button type="button" data-amt="${v}">${v}</button>`).join('')}</div>
    <input id="topupAmount" type="number" inputmode="decimal" min="${min}" placeholder="Сумма, ${esc(currency)}">`;
  const methods = [
    ['cryptobot', cfg.crypto_enabled, 'CryptoBot'],
    ['xrocket', cfg.xrocket_enabled, 'xRocket'],
    ['monobank', cfg.monobank_enabled, 'Банковская карта (monobank)'],
    ['stars', cfg.stars_enabled, 'Telegram Stars ⭐'],
  ].filter(x => x[1]);
  if (!methods.length) html += '<p>Автоматические способы оплаты пока не подключены.</p>';
  for (const [id, enabled, title] of methods) html += `<button class="primary" type="button" id="pay_${id}">Оплатить через ${title} →</button>`;
  html += `<p>После подтверждения платежа баланс зачислится автоматически.</p>`;
  if (cfg.card_enabled) html += `<p>${esc(cfg.card_label || 'Пополнение картой')}: ${cfg.card_details ? `<b>${esc(cfg.card_details).replace(/\n/g, '<br>')}</b>` : 'реквизиты уточняйте у администратора'}. После оплаты отправьте чек ${cfg.support_contact ? `в ${esc(cfg.support_contact)}` : 'администратору'}.</p>`;
  openModal(html);
  document.querySelectorAll('[data-amt]').forEach(b => b.onclick = () => { $('topupAmount').value = b.dataset.amt; });
  async function pay(provider) {
    const amount = Number($('topupAmount')?.value);
    if (!amount || amount < min) return toast(`Минимальная сумма — ${money(min)}`);
    const btn = $(`pay_${provider}`); if (btn) btn.disabled = true;
    try {
      const before = me?.balance || 0;
      if (provider === 'stars') {
        const rate = Number(cfg.stars_rate || 1);
        const stars = Math.ceil(amount / rate);
        await api('/api/topup/stars', {method:'POST', body:JSON.stringify({stars})});
        closeModal(); toast(`Счёт на ${stars} ⭐ отправлен в чат с ботом.`);
      } else {
        const d = await api('/api/topup', {method:'POST', body:JSON.stringify({amount, provider})});
        closeModal();
        if (tg?.openTelegramLink && d.url.startsWith('https://t.me/')) tg.openTelegramLink(d.url);
        else if (tg?.openLink) tg.openLink(d.url); else window.open(d.url, '_blank');
      }
      waitForBalance(before);
    } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
  }
  for (const [id, enabled] of methods) $(`pay_${id}`).onclick = () => pay(id);
}
let balanceTimer;
function waitForBalance(before) {   // после оплаты опрашиваем баланс до 10 минут
  clearInterval(balanceTimer); let n = 0;
  balanceTimer = setInterval(async () => {
    n++;
    const m = await loadMe();
    if ((m && m.balance > before) || n > 120) {
      clearInterval(balanceTimer);
      if (m && m.balance > before) toast(`Баланс пополнен: ${money(m.balance)}`);
    }
  }, 5000);
}
$('balanceBtn').onclick = openTopup;
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) loadMe(); });
window.addEventListener('owerpass:balance', e => {
  const next = Number(e.detail?.balance);
  if (!Number.isFinite(next)) return;
  if (me) me.balance = next;
  $('balanceValue').textContent = money(next);
});

/* ---------- каталог ---------- */
let cats = [], slug = 'telegram', page = 1, seq = 0, searchTimer;
const flag = c => /^[a-z]{2}$/.test(c || '') ? `<img class="flag" src="https://flagcdn.com/w40/${c}.png" alt="">` : '';
// своя картинка раздела: положите app/static/art/<slug>.webp
const BRAND_ICONS = {telegram:'telegram',steam:'steam',fortnite:'epicgames',mihoyo:'hoyoverse',riot:'riotgames',supercell:'supercell',chatgpt:'openai',discord:'discord',tiktok:'tiktok',instagram:'instagram',roblox:'roblox',minecraft:'minecraft',epicgames:'epicgames',ea:'ea',uplay:'ubisoft',socialclub:'rockstargames',battlenet:'battle.net',vpn:'protonvpn'};
const BRAND_ICON_COLORS = {telegram:'229ED9',steam:'171A21',fortnite:'313131',riot:'D32936',supercell:'000000',chatgpt:'412991',discord:'5865F2',tiktok:'111111',instagram:'C13584',roblox:'111111',minecraft:'3C8527',epicgames:'313131',ea:'E53935',uplay:'F58220',socialclub:'D8A33E',battlenet:'148EFF',mihoyo:'00A3E0',vpn:'6D4AFF'};
const art = c => {
  const icon = BRAND_ICONS[c.slug];
  const iconColor = BRAND_ICON_COLORS[c.slug] || '263746';
  const src = icon ? `https://cdn.simpleicons.org/${encodeURIComponent(icon)}/${iconColor}` : '';
  const safeColor = /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#397f9d';
  const words = String(c.title || c.slug || 'OS').replace(/[^a-zа-яё0-9 ]/gi,' ').trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || 'OS').slice(0,2)).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${safeColor}"/><stop offset="1" stop-color="#101a2b"/></linearGradient><radialGradient id="h"><stop stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="128" height="128" rx="30" fill="url(#g)"/><circle cx="35" cy="22" r="62" fill="url(#h)"/><path d="M18 94 64 24l46 70-46 20z" fill="#fff" opacity=".08"/><text x="64" y="78" text-anchor="middle" font-family="Arial,sans-serif" font-size="42" font-weight="800" fill="#fff">${initials}</text><circle cx="100" cy="25" r="5" fill="#fff" opacity=".75"/></svg>`;
  const fallback = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return `<span class="art" style="--c:${safeColor}"><img src="${src || fallback}" data-fallback="${fallback}" alt="" onerror="this.onerror=null;this.src=this.dataset.fallback"></span>`;
};
const skeleton = '<div class="item skeleton"></div>'.repeat(4);

async function load(append = false) {
  const my = ++seq; page = append ? page + 1 : 1;
  if (!append) { products = []; $('catalog').innerHTML = skeleton; }
  $('more').hidden = true; $('count').textContent = '…';
  try {
    if (!cats.length) {
      const [c, k] = await Promise.all([api('/api/categories'), api('/api/config')]);
      cats = c; cfg = k; currency = k.currency || currency;
      applySeason(k.seasonal || 'off');
      $('cats').innerHTML = cats.map(x => `<button type="button" data-slug="${x.slug}">${art(x)}<b>${esc(x.title)}</b></button>`).join('');
    }
    $('cats').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.slug === slug));
    $('country').closest('label').hidden = slug !== 'telegram';
    document.querySelectorAll('.telegram-filter').forEach(el => el.hidden = slug !== 'telegram');
    const query = new URLSearchParams({page, q: $('search').value.trim(), country: $('country').value, sort: $('sort').value,
      premium: slug === 'telegram' ? $('premium').value : '',
      password: slug === 'telegram' ? $('password').value : ''});
    if ($('minPrice').value !== '') query.set('min_price', $('minPrice').value);
    if ($('maxPrice').value !== '') query.set('max_price', $('maxPrice').value);
    const d = await api(`/api/browse/${slug}?${query}`);
    if (my !== seq) return;
    products = products.concat(d.items); $('more').hidden = !d.has_next; render();
  } catch (e) {
    if (my !== seq) return;
    $('count').textContent = '';
    $('catalog').innerHTML = `<div class="state-card error">${esc(e.message)}<br><button class="primary" type="button" onclick="load()">Повторить</button></div>`;
  }
}

function render() {
  const c = cats.find(x => x.slug === slug);
  $('count').textContent = `${products.length}`; $('heroCount').textContent = cats.length;
  $('catalog').innerHTML = products.map((p, i) => `<article class="item" style="--d:${(i % 8) * 45}ms">${art(c)}
    <div class="item-body"><h3>${flag(p.code)}${esc(p.name)}</h3><p>${esc(p.description)}</p>
    <div class="item-bottom"><div class="price">${money(p.price)}</div><button class="buy-btn" type="button" data-buy="${p.id}">Купить</button></div></div></article>`).join('')
    || '<div class="state-card">Сейчас здесь нет доступных товаров.</div>';
}
$('cats').addEventListener('click', e => {
  const b = e.target.closest('[data-slug]'); if (!b) return;
  slug = b.dataset.slug; tg?.HapticFeedback?.selectionChanged(); load();
});
$('more').addEventListener('click', () => load(true));

/* ---------- покупка ---------- */
$('catalog').addEventListener('click', e => {
  const b = e.target.closest('[data-buy]'); if (!b) return;
  startBuy(Number(b.dataset.buy));
});

function confirmBox(text) {
  return new Promise(res => {
    if (tg?.showConfirm) tg.showConfirm(text, ok => res(ok)); else res(confirm(text));
  });
}

async function startBuy(id) {
  const p = products.find(x => x.id === id); if (!p) return;
  if (!initData()) return toast('Откройте магазин через Telegram-бота.');
  if (!me) await loadMe();
  if (!me) return toast('Не удалось определить аккаунт. Перезапустите Mini App.');
  if (me.balance < p.price) {
    toast(`Не хватает ${money(p.price - me.balance)} — пополните баланс.`);
    return openTopup();
  }
  openModal(`<div class="promo-checkout"><div class="eyebrow">ПОДТВЕРЖДЕНИЕ</div><h3>${esc(p.name)}</h3><p>Цена: <b>${money(p.price)}</b></p><label class="promo-label">Промокод</label><div class="promo-entry"><input id="promoInput" maxlength="40" placeholder="Введите промокод"><button type="button" id="promoApply">Применить</button></div><div id="promoStatus" class="promo-status"></div><div class="promo-total" id="promoTotal">К оплате: <b>${money(p.price)}</b></div><button class="primary" id="confirmPurchase" type="button">Подтвердить покупку →</button></div>`);
  let promoCode = '', discount = 0;
  $('promoApply').onclick = async () => {
    const code = $('promoInput').value.trim().toUpperCase(); if (!code) return toast('Введите промокод.');
    $('promoApply').disabled = true;
    try { const v = await api('/api/promo/validate', {method:'POST', body:JSON.stringify({code})}); promoCode = v.code; discount = Number(v.discount_percent); $('promoStatus').textContent = `Промокод применён: −${discount}%`; $('promoStatus').className='promo-status ok'; $('promoTotal').innerHTML = `К оплате: <b>${money(p.price*(1-discount/100))}</b>`; }
    catch(e) { promoCode=''; discount=0; $('promoStatus').textContent=e.message; $('promoStatus').className='promo-status bad'; $('promoTotal').innerHTML=`К оплате: <b>${money(p.price)}</b>`; }
    finally { $('promoApply').disabled=false; }
  };
  $('confirmPurchase').onclick = async () => {
    const btn = document.querySelector(`[data-buy="${id}"]`); if (btn) {btn.disabled=true;btn.textContent='Покупаем…';}
    $('confirmPurchase').disabled=true; $('confirmPurchase').textContent='Покупаем…';
    $('promoInput').disabled=true; $('promoApply').disabled=true;
    try { const d = await api('/api/buy', {method:'POST', body:JSON.stringify({product_id:id,promo_code:promoCode})}); showOrder(d.order); }
    catch(e) { closeModal(); toast(e.message); }
    finally { await Promise.all([loadMe(), load()]); }
  };
}

/* ---------- выдача кода входа ---------- */
function startCooldown(btn, label, seconds) {
  if (!btn) return;
  let left = Math.max(1, Math.ceil(Number(seconds) || 0));
  btn.disabled = true;
  btn.textContent = `Повтор через ${left} с`;
  const tick = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(tick);
      btn.disabled = false;
      btn.textContent = label || 'Получить код';
      delete btn.dataset.busy;
      return;
    }
    btn.textContent = `Повтор через ${left} с`;
  }, 1000);
}

function showCode(box, code, ttl) {
  if (!box) return;
  box.hidden = false;
  box.innerHTML = '';
  const value = document.createElement('b');
  value.textContent = code;
  const copy = document.createElement('button');
  copy.type = 'button'; copy.className = 'buy-btn ghost'; copy.textContent = 'Копировать';
  copy.onclick = () => navigator.clipboard?.writeText(code)
    .then(() => toast('Скопировано')).catch(() => toast('Скопируйте вручную'));
  const timer = document.createElement('small');
  box.append(value, copy, timer);
  let left = Math.max(1, Number(ttl) || 120);
  timer.textContent = ` · ${left} с`;
  const tick = setInterval(() => {
    left -= 1;
    if (left <= 0) { clearInterval(tick); timer.textContent = ' · истёк'; return; }
    timer.textContent = ` · ${left} с`;
  }, 1000);
}

async function requestCode(orderId, btn, box) {
  if (!initData()) return toast('Откройте магазин через Telegram-бота.');
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  const label = btn.textContent;
  btn.disabled = true;
  try {
    const d = await api(`/api/orders/${orderId}/code`, {method: 'POST'});
    showCode(box, d.code, d.ttl);
    tg?.HapticFeedback?.notificationOccurred?.('success');
    startCooldown(btn, label, 60);
  } catch (e) {
    toast(e.message);
    if (e.status === 429) startCooldown(btn, label, e.retryAfter || 60);
    else { btn.disabled = false; delete btn.dataset.busy; }
  }
}

async function requestLoginHelp(orderId, btn) {
  if (!initData()) return toast('Откройте магазин через Telegram-бота.');
  const label = btn?.textContent || 'Проблема со входом';
  if (btn) { btn.disabled = true; btn.textContent = 'Отправляем…'; }
  try {
    const d = await api(`/api/orders/${orderId}/login-help`, {method: 'POST'});
    toast(d.message);
    if (btn) btn.textContent = 'Обращение отправлено';
  } catch (e) {
    toast(e.message);
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function safeTelegramDelivery(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  let phone = '';
  for (const line of lines) {
    const m = line.match(/(?:телефон|phone|номер|логин\s*\/\s*номер|login)\s*[:：]\s*(.+)$/i);
    if (!m) continue;
    const candidate = m[1].trim();
    if (/^[a-f0-9]{48,}$/i.test(candidate.replace(/\s/g, ''))) continue;
    const digits = candidate.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) { phone = (candidate.trim().startsWith('+') ? '+' : '+') + digits; break; }
  }
  return phone ? `Номер телефона: ${phone}` : 'Номер не удалось распознать автоматически. Обратитесь в поддержку — заказ проверят вручную.';
}

function showOrder(o) {
  if (o.status !== 'delivered') {
    return openModal(`<h3>Заказ #${o.id} обрабатывается</h3><p>Мы проверяем покупку. Как только всё будет готово, данные придут сюда в бота и появятся в «Мои заказы».</p>`);
  }
  const canCode = (o.category || 'telegram') === 'telegram';
  const deliveryView = canCode ? safeTelegramDelivery(o.delivery) : String(o.delivery || 'Данные заказа уточняются у поддержки.');
  openModal(`<h3>Готово! Заказ #${o.id}</h3><p>${esc(o.name)}</p>
    <div class="secret-box" id="secretBox">${esc(deliveryView)}</div>
    <div class="row-btns"><button class="buy-btn ghost" id="copyBtn" type="button">Скопировать данные</button>
    ${canCode ? '<button class="buy-btn" id="codeBtn" type="button">Получить код</button>' : ''}</div>
    ${canCode ? '<div class="secret-box order-code" id="codeBox" hidden></div>' : ''}
    ${canCode ? '<button class="order-help-link" id="helpBtn" type="button">Не получается войти — написать в поддержку</button>' : ''}
    <p>Данные сохранены в разделе «Мои заказы».</p>`);
  $('copyBtn').onclick = () => { navigator.clipboard?.writeText(deliveryView).then(() => toast('Скопировано')).catch(() => toast('Выделите и скопируйте вручную')); };
  if ($('codeBtn')) $('codeBtn').onclick = () => requestCode(o.id, $('codeBtn'), $('codeBox'));
  if ($('helpBtn')) $('helpBtn').onclick = () => requestLoginHelp(o.id, $('helpBtn'));
}

/* ---------- мои заказы ---------- */
const STATUS = {delivered: 'Выдан', review: 'Проверка', processing: 'В процессе', refunded: 'Возврат'};
let orders = [];
async function loadOrders() {
  try {
    orders = await api('/api/orders');
    $('orders').innerHTML = orders.length ? orders.map(o => `<div class="order" id="order-${o.id}"><div><b>#${o.id} · ${esc(o.name)}</b><small>${money(o.price)}</small></div>
      <div class="order-right"><span class="st ${esc(o.status)}">${STATUS[o.status] || esc(o.status)}</span>
      ${o.status === 'delivered' ? `<div class="order-btns"><button class="buy-btn ghost" type="button" data-show="${o.id}">Данные</button>
        ${o.can_code ? `<button class="buy-btn" type="button" data-code="${o.id}">Код</button>` : ''}</div>` : ''}</div>
      ${o.can_code ? `<div class="secret-box order-code" id="code-${o.id}" hidden></div>` : ''}</div>`).join('')
      : '<div class="state-card">Покупок пока нет.</div>';
    orders.forEach(o => {
      if (!o.can_code || !(o.code_retry_in > 0)) return;
      const btn = document.querySelector(`[data-code="${o.id}"]`);
      if (btn) startCooldown(btn, 'Код', o.code_retry_in);
    });
  } catch (e) { /* не критично */ }
}
$('orders').addEventListener('click', e => {
  const codeBtn = e.target.closest('[data-code]');
  if (codeBtn) {
    const id = Number(codeBtn.dataset.code);
    return requestCode(id, codeBtn, $(`code-${id}`));
  }
  const b = e.target.closest('[data-show]'); if (!b) return;
  const o = orders.find(x => x.id === Number(b.dataset.show)); if (o) showOrder({...o, status: 'delivered'});
});

/* ---------- остальное ---------- */
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(load, 600); });
['country', 'sort', 'premium', 'password'].forEach(id => $(id).addEventListener('change', () => load()));
['minPrice', 'maxPrice'].forEach(id => $(id).addEventListener('change', () => load()));
$('resetFilters').addEventListener('click', () => { ['search','country','sort','minPrice','maxPrice','premium','password'].forEach(id => { const el=$(id); if (el) el.value = id==='sort' ? 'cheap' : ''; }); load(); });
$('country').innerHTML = '<option value="">Все страны</option>' + 'UA:Украина,RU:Россия,KZ:Казахстан,BY:Беларусь,US:США,GB:Великобритания,DE:Германия,PL:Польша,TR:Турция,IN:Индия,ID:Индонезия'.split(',').map(x => x.split(':')).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('refresh').addEventListener('click', () => { load(); loadMe(); });
$('stars').addEventListener('click', event => {
  const button = event.target.closest('button[data-rating]'); if (!button) return;
  rating = Number(button.dataset.rating);
  $('stars').querySelectorAll('button').forEach(b => b.classList.toggle('selected', Number(b.dataset.rating) <= rating));
});
$('stars').querySelector('[data-rating="5"]').click();
$('sendReview').addEventListener('click', async () => {
  const text = $('reviewText').value.trim(), button = $('sendReview');
  if (!initData()) return toast('Откройте Mini App через кнопку в Telegram-боте.');
  if (!text) return toast('Напишите текст отзыва.');
  button.disabled = true;
  try {
    const d = await api('/api/reviews', {method: 'POST', body: JSON.stringify({text, rating})});
    $('reviewText').value = ''; toast(d.message || 'Отзыв отправлен на модерацию.');
  } catch (error) { toast(error.message); } finally { button.disabled = false; }
});

load(); loadMe();


/* ---------- мобильная навигация: DOM является источником вкладок ---------- */
const TABS = [...document.querySelectorAll('#bottomNav [data-page]')]
  .map(button => button.dataset.page)
  .filter(tab => document.querySelector(`[data-view="${tab}"]`));
function switchTab(requested) {
  const page = TABS.includes(requested) ? requested : (TABS[0] || 'catalog');
  document.querySelectorAll('[data-view]').forEach(section => {
    section.hidden = section.dataset.view !== page;
    section.classList.toggle('tab-enter', !section.hidden);
  });
  document.querySelectorAll('#bottomNav [data-page]').forEach(button => {
    const active = button.dataset.page === page;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'page' : 'false');
  });
  if (page === 'orders' && me) loadOrders();
  if (page === 'casino') window.Arcade?.onTab();
  if (page === 'profile') window.Arcade?.onProfile();
  window.scrollTo({top: 0, behavior: 'smooth'});
}
$('bottomNav')?.addEventListener('click', event => {
  const button = event.target.closest('[data-page]');
  if (button) switchTab(button.dataset.page);
});
const requestedTab = new URLSearchParams(location.search).get('tab') ||
  new URLSearchParams(location.hash.replace(/^#/, '')).get('tab') || location.hash.slice(1).split('&')[0];
switchTab(requestedTab);
tg?.setHeaderColor?.('#0b0e14'); tg?.setBackgroundColor?.('#0b0e14'); tg?.setBottomBarColor?.('#0b0e14');
tg?.disableVerticalSwipes?.(); tg?.BackButton?.onClick(() => { if (!window.Arcade?.handleBack()) closeModal(); });
tg?.onEvent?.('activated', loadMe);

window.addEventListener('load', () => {
  document.body.classList.remove('app-loading');
  document.body.classList.add('app-ready');
  setTimeout(() => $('splash')?.remove(), 650);
});


/* Казино (аркада на игровых фишках) вынесено в arcade.js */


/* ---------- зимний сезон: лёгкий canvas-снег с паузой в фоне ---------- */
let snowFrame = 0, snowParticles = [], snowEnabled = true, snowContext = null;
let snowWidth = 0, snowHeight = 0, snowReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
function applySeason(season) {
  const active = season === 'winter';
  document.body.classList.toggle('season-winter', active);
  $('seasonToggle')?.toggleAttribute('hidden', !active);
  if (!active) { stopSnow(); return; }
  try { snowEnabled = localStorage.getItem('owerpass-snow') !== 'off'; } catch (_) { snowEnabled = true; }
  updateSnowButton();
  if (snowEnabled) startSnow(); else stopSnow();
}
function updateSnowButton() {
  const button = $('seasonToggle'); if (!button) return;
  button.textContent = snowEnabled ? '❄' : '✧';
  button.setAttribute('aria-label', snowEnabled ? 'Выключить снег' : 'Включить снег');
  button.classList.toggle('snow-off', !snowEnabled);
}
function resizeSnow() {
  const canvas = $('snowCanvas'); if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  snowWidth = window.innerWidth; snowHeight = window.innerHeight;
  canvas.width = Math.round(snowWidth*dpr); canvas.height = Math.round(snowHeight*dpr);
  canvas.style.width = `${snowWidth}px`; canvas.style.height = `${snowHeight}px`;
  snowContext = canvas.getContext('2d'); snowContext?.setTransform(dpr,0,0,dpr,0,0);
  if (!snowParticles.length) createSnow();
}
function createSnow() {
  const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  const count = snowReduced || weak ? 25 : 70;
  snowParticles = Array.from({length:count},()=>({x:Math.random()*snowWidth,y:Math.random()*snowHeight,r:1+Math.random()*2.3,v:0.25+Math.random()*0.75,drift:(Math.random()-.5)*.35,a:.25+Math.random()*.5,phase:Math.random()*6.28}));
}
function drawSnow(animate=true) {
  if (!snowContext) return;
  snowContext.clearRect(0,0,snowWidth,snowHeight);
  for (const p of snowParticles) {
    snowContext.beginPath(); snowContext.fillStyle=`rgba(225,242,255,${p.a})`;
    snowContext.arc(p.x,p.y,p.r,0,Math.PI*2); snowContext.fill();
    if (animate) { p.y += p.v; p.x += p.drift + Math.sin(p.phase += .008)*.12; if(p.y>snowHeight+5){p.y=-5;p.x=Math.random()*snowWidth;} if(p.x<-5)p.x=snowWidth+5; if(p.x>snowWidth+5)p.x=-5; }
  }
}
function snowTick() { if (!snowEnabled || document.hidden) { snowFrame=0; return; } drawSnow(true); snowFrame=requestAnimationFrame(snowTick); }
function startSnow() {
  const canvas=$('snowCanvas'); if(!canvas || !snowEnabled) return;
  resizeSnow(); if(!snowParticles.length) createSnow();
  if (snowReduced) { drawSnow(false); return; }
  if (!snowFrame && !document.hidden) snowFrame=requestAnimationFrame(snowTick);
}
function stopSnow() { if(snowFrame) cancelAnimationFrame(snowFrame); snowFrame=0; snowContext?.clearRect(0,0,snowWidth,snowHeight); }
$('seasonToggle')?.addEventListener('click',()=>{
  snowEnabled=!snowEnabled; try{localStorage.setItem('owerpass-snow',snowEnabled?'on':'off');}catch(_){}
  updateSnowButton(); if(snowEnabled)startSnow();else stopSnow();
});
window.addEventListener('resize',()=>{if(snowEnabled){resizeSnow();if(snowReduced)drawSnow(false);}});
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(snowFrame)cancelAnimationFrame(snowFrame);snowFrame=0;}else if(snowEnabled)startSnow();});
