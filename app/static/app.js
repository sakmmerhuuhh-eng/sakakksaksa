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
    throw Error(detail || `Ошибка ${r.status}`);
  }
  return d;
}

/* ---------- модальное окно ---------- */
function openModal(html) { $('modalBody').innerHTML = html; $('modal').hidden = false; }
function closeModal() { $('modal').hidden = true; $('modalBody').innerHTML = ''; }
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
  let html = `<h3>Пополнить баланс</h3><p>Баланс: <b>${money(me?.balance)}</b>. Минимум — ${money(min)}.</p>`;
  if (cfg.crypto_enabled) {
    html += `<div class="quick">${[100, 250, 500, 1000].map(v => `<button type="button" data-amt="${v}">${v}</button>`).join('')}</div>
      <input id="topupAmount" type="number" inputmode="decimal" min="${min}" placeholder="Сумма, ${esc(currency)}">
      <button class="primary" id="topupGo" type="button">Оплатить через CryptoBot →</button>
      <p>После оплаты баланс обновится автоматически (обычно за минуту).</p>`;
  } else {
    html += `<p>Автоматическое пополнение пока не подключено.</p>`;
  }
  if (cfg.card_enabled || !cfg.crypto_enabled) {
    html += `<p>${esc(cfg.card_label || 'Пополнение картой')}: ${cfg.card_details ? `<b>${esc(cfg.card_details).replace(/\\n/g, '<br>')}</b>` : 'реквизиты уточняйте у администратора'}. После оплаты отправьте чек ${cfg.support_contact ? `в ${esc(cfg.support_contact)}` : 'администратору'} и укажите свой ID: <b>${esc(me?.id || '')}</b>.</p>`;
  }
  openModal(html);
  document.querySelectorAll('[data-amt]').forEach(b => b.onclick = () => { $('topupAmount').value = b.dataset.amt; });
  $('topupGo')?.addEventListener('click', async () => {
    const amount = Number($('topupAmount').value);
    if (!amount || amount < min) return toast(`Минимальная сумма — ${money(min)}`);
    const btn = $('topupGo'); btn.disabled = true;
    try {
      const d = await api('/api/topup', {method: 'POST', body: JSON.stringify({amount})});
      closeModal();
      if (tg?.openTelegramLink && d.url.startsWith('https://t.me/')) tg.openTelegramLink(d.url);
      else if (tg?.openLink) tg.openLink(d.url); else window.open(d.url, '_blank');
      waitForBalance(me?.balance || 0);
    } catch (e) { toast(e.message); btn.disabled = false; }
  });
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

/* ---------- каталог ---------- */
async function load() {
  const catalog = $('catalog'); $('refresh').disabled = true;
  catalog.innerHTML = '<div class="state-card">Загружаем каталог…</div>';
  try {
    const [catalogResponse, configResponse] = await Promise.all([
      fetch('/api/catalog', {cache: 'no-store'}), fetch('/api/config', {cache: 'no-store'}).catch(() => null)]);
    if (!catalogResponse.ok) throw Error(`Сервер каталога ответил: ${catalogResponse.status}`);
    const data = await catalogResponse.json();
    if (!Array.isArray(data)) throw Error('Сервер вернул каталог в неизвестном формате.');
    products = data;
    if (configResponse?.ok) { cfg = await configResponse.json(); currency = cfg.currency || currency; }
    fillSelect('category', normalizeList(products.map(p => p.category)), 'Все категории');
    fillSelect('country', normalizeList(products.map(p => p.country)), 'Все страны');
    $('heroCount').textContent = products.length;
    render();
  } catch (error) {
    console.error('Catalog load error:', error);
    catalog.innerHTML = `<div class="state-card error">Не удалось загрузить каталог.<br>${esc(error.message)}<br><button class="primary" type="button" onclick="load()">Попробовать ещё раз</button></div>`;
    $('count').textContent = ''; $('heroCount').textContent = '—';
  } finally { $('refresh').disabled = false; }
}

function render() {
  const q = $('search').value.trim().toLocaleLowerCase('ru'), cat = $('category').value, country = $('country').value;
  const dir = $('sort').value === 'expensive' ? -1 : 1;
  const list = products
    .filter(p => (!q || [p.name, p.description, p.country, p.category].join(' ').toLocaleLowerCase('ru').includes(q))
      && (!cat || p.category === cat) && (!country || p.country === country))
    .sort((a, b) => dir * (a.price - b.price));
  $('count').textContent = `${list.length} ${list.length === 1 ? 'товар' : list.length < 5 && list.length > 0 ? 'товара' : 'товаров'}`;
  $('heroCount').textContent = products.length;
  if (!list.length) {
    $('catalog').innerHTML = `<div class="state-card">${products.length ? 'По выбранным фильтрам ничего не найдено. Попробуйте изменить запрос.' : 'Пока товаров нет — загляните позже.'}</div>`;
    return;
  }
  $('catalog').innerHTML = list.map(p => `<article class="item"><div class="item-top"><span class="tag">${esc(p.category || 'Товар')}</span><span class="country-tag">${esc(p.country || '')}</span></div>
    <h3>${esc(p.name)}</h3><p>${esc(p.description || 'Описание скоро появится.')}</p>
    <div class="item-bottom"><div><span class="price-label">Стоимость</span><div class="price">${money(p.price)}</div></div>
    ${p.buyable ? `<button class="buy-btn" type="button" data-buy="${p.id}">Купить</button>` : ''}</div></article>`).join('');
}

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
  if (!await confirmBox(`Купить «${p.name}» за ${money(p.price)}?`)) return;
  const btn = document.querySelector(`[data-buy="${id}"]`);
  if (btn) { btn.disabled = true; btn.textContent = 'Покупаем…'; }
  openModal('<h3>Покупаем аккаунт…</h3><p>Это занимает до минуты. Не закрывайте окно.</p>');
  try {
    const d = await api('/api/buy', {method: 'POST', body: JSON.stringify({product_id: id})});
    showOrder(d.order);
  } catch (e) {
    closeModal(); toast(e.message);
  } finally {
    await Promise.all([loadMe(), load()]);
  }
}

function showOrder(o) {
  if (o.status !== 'delivered') {
    return openModal(`<h3>Заказ #${o.id} обрабатывается</h3><p>Мы проверяем покупку. Как только всё будет готово, данные придут сюда в бота и появятся в «Мои заказы».</p>`);
  }
  openModal(`<h3>Готово! Заказ #${o.id}</h3><p>${esc(o.name)}</p>
    <div class="secret-box" id="secretBox">${esc(o.delivery)}</div>
    <div class="row-btns"><button class="buy-btn ghost" id="copyBtn" type="button">Скопировать</button>
    <button class="buy-btn" id="codeBtn" type="button">Получить код входа</button></div>
    <p>Войдите в Telegram по номеру, затем нажмите «Получить код входа». Данные сохранены в разделе «Мои заказы».</p>`);
  $('copyBtn').onclick = () => { navigator.clipboard?.writeText(o.delivery).then(() => toast('Скопировано')).catch(() => toast('Выделите и скопируйте вручную')); };
  $('codeBtn').onclick = () => getCode(o.id);
}

async function getCode(orderId) {
  try { const d = await api(`/api/orders/${orderId}/code`, {method: 'POST'}); toast(d.message); }
  catch (e) { toast(e.message); }
}

/* ---------- мои заказы ---------- */
const STATUS = {delivered: 'Выдан', review: 'Проверка', processing: 'В процессе', refunded: 'Возврат'};
let orders = [];
async function loadOrders() {
  try {
    orders = await api('/api/orders');
    $('orders').innerHTML = orders.length ? orders.map(o => `<div class="order"><div><b>#${o.id} · ${esc(o.name)}</b><small>${money(o.price)}</small></div>
      <div style="text-align:right"><span class="st ${esc(o.status)}">${STATUS[o.status] || esc(o.status)}</span>
      ${o.status === 'delivered' ? `<div><button class="buy-btn ghost" style="margin-top:8px;padding:8px 12px" type="button" data-show="${o.id}">Данные</button></div>` : ''}</div></div>`).join('')
      : '<div class="state-card">Покупок пока нет.</div>';
  } catch (e) { /* не критично */ }
}
$('orders').addEventListener('click', e => {
  const b = e.target.closest('[data-show]'); if (!b) return;
  const o = orders.find(x => x.id === Number(b.dataset.show)); if (o) showOrder({...o, status: 'delivered'});
});

/* ---------- остальное ---------- */
['search', 'category', 'country', 'sort'].forEach(id => $(id).addEventListener(id === 'search' ? 'input' : 'change', render));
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

load().then(loadMe);


/* ---------- мобильная навигация ---------- */
function showPage(page) {
  const allowed = ['catalog', 'orders', 'reviews', 'help'];
  if (!allowed.includes(page)) page = 'catalog';
  document.querySelectorAll('[data-view]').forEach(section => {
    section.hidden = section.dataset.view !== page;
  });
  document.querySelectorAll('#bottomNav [data-page]').forEach(button => {
    const active = button.dataset.page === page;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'page' : 'false');
  });
  if (page === 'orders' && me) loadOrders();
  window.scrollTo({top: 0, behavior: 'smooth'});
}
$('bottomNav')?.addEventListener('click', event => {
  const button = event.target.closest('[data-page]');
  if (button) showPage(button.dataset.page);
});
if (location.hash === '#reviews') showPage('reviews');
else showPage('catalog');

window.addEventListener('load', () => {
  document.body.classList.remove('app-loading');
  document.body.classList.add('app-ready');
  setTimeout(() => $('splash')?.remove(), 650);
});
