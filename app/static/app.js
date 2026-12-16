const tg=window.Telegram?.WebApp;tg?.ready();tg?.expand();
let products=[],rating=5;
const $=id=>document.getElementById(id);
function toast(t){$('toast').textContent=t;$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',3200)}
async function load(){try{products=await (await fetch('/api/catalog')).json();const countries=[...new Set(products.map(p=>p.country).filter(Boolean))];$('country').innerHTML='<option value="">Все страны</option>'+countries.map(c=>`<option>${esc(c)}</option>`).join('');render()}catch(e){$('catalog').innerHTML='<div class="empty">Не удалось загрузить каталог.</div>'}}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function render(){const q=$('search').value.toLowerCase(),cat=$('category').value,country=$('country').value;const arr=products.filter(p=>(!q||(p.name+' '+p.description+' '+p.country).toLowerCase().includes(q))&&(!cat||p.category===cat)&&(!country||p.country===country));$('count').textContent=arr.length+' поз.';$('catalog').innerHTML=arr.length?arr.map(p=>`<article class="item"><div class="tag">${esc(p.category)} · ${esc(p.country)}</div><h3>${esc(p.name)}</h3><p>${esc(p.description)}</p><div class="price">${Number(p.price).toLocaleString('ru-RU')} ${esc(window.storeCurrency||'₴')}</div></article>`).join(''):'<div class="empty">По вашему запросу ничего не найдено.</div>'}
['search','category','country'].forEach(id=>$(id).addEventListener('input',render));$('refresh').onclick=load;
$('stars').onclick=e=>{const r=Math.max(1,Math.min(5,Math.round((e.offsetX/e.target.clientWidth)*5)));rating=r;$('stars').textContent='★'.repeat(r)+'☆'.repeat(5-r)};
$('sendReview').onclick=async()=>{const text=$('reviewText').value.trim();if(!text)return toast('Напишите текст отзыва.');try{const res=await fetch('/api/reviews',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Init-Data':tg?.initData||''},body:JSON.stringify({text,rating})});const data=await res.json();if(!res.ok)throw Error(data.detail||'Ошибка отправки');$('reviewText').value='';toast(data.message||'Отзыв отправлен.')}catch(e){toast(e.message)}};
load();
