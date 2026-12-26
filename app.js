import { API } from './config.js';
import * as C from './calc.js';
import { FONTS, fontById, loadFonts, applyFont } from './fonts.js';

const VER = '1.5.1'; // та сама, що у sw.js
const $ = id => document.getElementById(id);
const app = $('app'), nav = $('nav');
const P = C.POSTS;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const api = LOCAL ? 'http://localhost:8787/exec' : API; // локально завжди тестовий стенд, не жива таблиця
const LS = { token: 'svodka-token', state: 'svodka-state', font: 'svodka-font', cur: 'svodka-cur', look: 'svodka-look', skip: 'svodka-skip' };

const f = n => Math.round(n).toLocaleString('uk-UA').replace(/\s/g, '\u00a0').replace('-', '−');
const z = n => (n ? f(n) : '<span class="z">0</span>');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const fmt = (d, o) => new Date(d + 'T12:00:00Z').toLocaleDateString('uk-UA', { timeZone: 'UTC', ...o });
const dm = d => fmt(d, { day: 'numeric', month: 'long' });
const cap = s => s[0].toUpperCase() + s.slice(1);
const mName = m => cap(new Date(m + '-01T12:00:00Z').toLocaleDateString('uk-UA', { timeZone: 'UTC', month: 'long' }));
const mShift = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
/** Порожнє поле = null, нечислове = NaN. */
const num = s => { s = s.replace(/[\s\u00a0]/g, '').replace(',', '.'); return s === '' ? null : /^\d+(\.\d{1,2})?$/.test(s) ? +s : NaN; };
const clock = t => new Date(t).toLocaleString('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

const LB = { vac: 'Пилосос', hand: 'Ручні мийки', cards: 'Картки клієнта', acc: 'Аксесуари', cc: 'Кафе, готівка', ck: 'Кафе, картка', handQ: 'Ручні мийки, шт.', cardsQ: 'Картки клієнта, шт.', accQ: 'Аксесуари, шт.', adm: 'Адміністратор' };
P.forEach(i => { LB['p' + 2 * i] = `Пост №${i + 1}, готівка`; LB['p' + (2 * i + 1)] = `Пост №${i + 1}, картка`; LB['r' + i] = `Пост №${i + 1}, номер чека`; });

let S = null;            // стан із сервера
let token = null;
let view = 'day', day = '', mon = '', year = '';
let edit = null;         // незбережені виправлення: {поле: значення | null}
let form = null;         // чернетка зведення дня
let move = false;        // відкрито екран перенесення з кафе
let back = 'day';        // звідки відкрили налаштування
let setMon = '';         // місяць у налаштуваннях
let daysOpen = false;
let more = 0;            // скільки попередніх місяців догорнуто у стрічці
let feedY = 0;           // де стояла стрічка, коли відкрили день
let plus = false;        // відкрито шторку «Додати»
let book = null;         // звіт бухгалтеру: {month, posts: [рядки]}
let busy = false, offline = false, dadCode = '';

const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* приватний режим */ } } };
let toastTimer;
const toast = t => { const x = $('toast'); x.textContent = t; x.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => x.classList.remove('on'), 4000); };

// ───── зв'язок ─────
const ERR = { read_only: 'Лише перегляд.', pair_invalid: 'Код не підходить або вже використаний.', pair_locked: 'Забагато спроб. Спробуйте за 10 хвилин.', offline: 'Немає зв\'язку. Нічого не збережено.' };
async function call(body) {
  let r;
  try {
    const res = await fetch(api, { method: 'POST', body: JSON.stringify(token ? { token, ...body } : body) }); // без заголовків: Apps Script не відповідає на preflight
    r = await res.json();
  } catch { throw new Error('offline'); }
  if (!r.ok) {
    if (r.error === 'unauthorized') { logout(); toast('Доступ відключено. Потрібен новий код.'); }
    throw new Error(r.error);
  }
  return r;
}
const why = e => ERR[e.message] || e.message;
function logout() { token = S = edit = form = book = null; move = false; store.set(LS.token, null); store.set(LS.state, null); draw(); }

function accept(s) {
  const was = S && S.today;
  S = C.load(s); offline = false;
  store.set(LS.state, JSON.stringify(s));
  // перший запуск або настала нова доба: те, що стояло на «сьогодні», переходить далі саме; обране вручну лишається
  if (was === S.today) return;
  const cut = n => (was || '').slice(0, n), now = n => S.today.slice(0, n);
  if (!was) view = own() && tasks(S.today).some(x => !x.ok) ? 'tasks' : home();
  if (!was || day === was) day = S.today;
  if (!was || mon === cut(7)) mon = now(7);
  if (!was || setMon === cut(7)) setMon = now(7);
  if (!was || year === cut(4)) year = now(4);
}
async function refresh() {
  if (!token || busy) return;
  document.body.classList.add('load');
  try { const s = await call({ action: 'state' }); if (!busy) accept(s); } catch (e) { if (e.message !== 'unauthorized') offline = true; }
  document.body.classList.toggle('load', busy);
  if (!edit && !form && !move && !app.contains(document.activeElement?.closest('input,select,textarea'))) draw();
}
/** Зберегти зміни; true, якщо сервер прийняв. */
async function save(ops, done) {
  if (busy) return false;
  busy = true; draw();
  try { accept(await call({ action: 'ops', ops })); toast(done || 'Збережено'); return true; } catch (e) { toast(why(e)); return false; } finally { busy = false; draw(); }
}

// ───── шматки екрана ─────
const row = (...x) => `<tr>${x.map(y => `<td>${y}</td>`).join('')}</tr>`;
const ic = p => `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const chev = ic('<path d="M9 5l7 7-7 7"/>');
const gear = `<button class="ico" data-v="set" aria-label="Налаштування">${ic('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>')}</button>`;
/** now: підпис кнопки повернення до поточного дня чи місяця, якщо зараз відкрито інший. */
const head = (t, s, now = '') => `<div class="top"><h1>${t}<small>${s}</small></h1>${edit ? '' : `<div class="act">${now ? `<button class="now" data-now>${now}</button>` : ''}${gear}</div>`}</div>`;
/** Назва дня сама відкриває календар телефона: так можна перейти на будь-яку дату. */
const dayHead = (t, s) => (edit ? head(t, s) : head(`<label>${t}`, `${s} ▾</small><input type="date" id="go" aria-label="Обрати дату" min="${C.firstDay(S)}" max="${S.today}" value="${day}"></label><small hidden>`, day !== S.today && 'Сьогодні') + dayStrip());
/** Стрічка, яку гортають пальцем: місяць навколо обраного дня або останній місяць. */
function dayStrip() {
  let d = C.addDays(day, -30), h = '';
  const to = C.addDays(day, 30);
  if (d < C.firstDay(S)) d = C.firstDay(S);
  for (; d <= to && d <= S.today; d = C.addDays(d, 1)) h += `<button data-d="${d}" ${d === day ? 'aria-current="date"' : ''} aria-label="${dm(d)}"><small>${d.endsWith('-01') ? fmt(d, { month: 'short' }).replace('.', '') : fmt(d, { weekday: 'short' })}</small>${+d.slice(8)}</button>`;
  return `<div class="strip" data-strip="day">${h}</div>`;
}
function monStrip() {
  const many = C.firstDay(S).slice(0, 4) !== S.today.slice(0, 4);
  let h = '';
  for (let m = C.firstDay(S).slice(0, 7); m <= S.today.slice(0, 7); m = mShift(m, 1)) h += `<button data-m="${m}" ${m === mon ? 'aria-current="date"' : ''} aria-label="${mName(m)} ${m.slice(0, 4)}">${many ? `<small>${m.slice(0, 4)}</small>` : ''}${mName(m).slice(0, 3)}</button>`;
  return `<div class="strip" data-strip="mon">${h}</div>`;
}
const mix = (a, b, mx = a + b) => `<div class="mix"><b class="w" style="--v:${mx ? a / mx * 100 : 0}%"></b><b class="k" style="--v:${mx ? b / mx * 100 : 0}%"></b></div>`;
const hero = (l, a, b, u = '₴') => `<div class="hero"><p>${l}</p><div class="big"><span class="n" data-t="all">${f(a + b)}</span><i> ${u}</i></div>${mix(a, b)}</div><div class="two"><div class="card tile"><span class="dot w">Мийка</span><b><span data-t="wash">${f(a)}</span> ${u}</b></div><div class="card tile"><span class="dot k">Кафе</span><b><span data-t="cafe">${f(b)}</span> ${u}</b></div></div>`;
const grand = (t, n, k) => `<div class="grand"><span>${t}</span><b><span ${k ? `data-t="${k}"` : ''}>${f(n)}</span> ₴</b></div>`;
const own = () => S.role === 'owner';

/** Цифри дня разом із незбереженими виправленнями. */
function current() {
  if (!edit) return C.eff(S, day);
  const over = { ...S.over[day] };
  for (const k in edit) if (edit[k] === null) delete over[k]; else over[k] = edit[k];
  return C.eff({ ...S, over: { ...S.over, [day]: over } }, day);
}
const totals = e => ({ all: C.wash(e) + C.cafe(e), wash: C.wash(e), cafe: C.cafe(e), wash2: C.wash(e), cafe2: C.cafe(e), sc: C.cash(e), sk: C.card(e), sa: C.cash(e) + C.card(e), vac: e.vac, ...Object.fromEntries(P.map(i => ['p' + i, e['p' + 2 * i] + e['p' + (2 * i + 1)]])) });

/** Попередження про неповні дані Checkbox. */
const warns = b => (!own() || edit ? '' : (b.partial ? '<p class="warn">Checkbox мийки за цей період ще не зібрано. Картки клієнта, аксесуари й ручні мийки впишіть через «Виправити будь-яку суму».</p>' : '') + (b.unknown ? `<p class="warn">У Checkbox є невідомий товар на ${f(b.unknown)} ₴. Його не враховано. Подробиці у вкладці «Деталі».</p>` : ''));
/** Рядки таблиці кафе: хто на зміні й підтвердження. */
function admRows(o) {
  const adm = C.admin(S, day), chosen = edit && edit.adm !== undefined ? edit.adm : adm.name;
  const who = edit ? `<select data-k="adm" aria-label="Адміністратор">${S.admins.map(x => `<option ${x === chosen ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : 'adm' in o ? `<mark>${esc(adm.name)}</mark>` : esc(adm.name || 'не вказано') + (adm.sure ? '' : '<span class="z"> за графіком</span>');
  return row('Адміністратор', who) + (own() && !edit && !adm.sure && adm.name ? `<tr><td>Це правильно?</td><td class="lk"><button data-adm="${esc(adm.name)}">Так, підтвердити</button></td></tr>` : '');
}
/** Ручні виправлення дня з поверненням і кнопки власника. */
function fixes(e, b, o) {
  if (edit) return '';
  const val = (k, v) => (k === 'adm' || k[0] === 'r' ? esc(v || 'не вказано') : f(v));
  const L = Object.keys(o).filter(k => LB[k] && !(k === 'adm' && !b.adm)).map(k => `<div class="fix"><span>${LB[k]}: <s>${val(k, k in e ? b[k] || 0 : b[k])}</s> → ${val(k, o[k])}</span>${own() ? `<button data-undo="${k}">Повернути</button>` : ''}</div>`)
    .concat((S.tr[day] || []).map(x => `<div class="fix"><span>З кафе в мийку, ${LB[x.to].toLowerCase()}: ${f(x.sum)} ₴${x.note ? `<br><small>${esc(x.note)}</small>` : ''}</span>${own() ? `<button data-tr="${esc(x.id)}">Повернути</button>` : ''}</div>`));
  return (L.length ? `<section class="card"><h2>Ручні виправлення</h2>${L.join('')}</section>` : '') +
    (own() ? `<section class="card"><button class="nx" data-edit><span>Виправити будь-яку суму</span><span>${chev}</span></button>${S.msgs[day] ? `<button class="nx" data-wiz="cash"><span>Змінити зведення мийки</span><span>${chev}</span></button>` : ''}<button class="nx" data-move><span>Перенести з кафе в мийку</span><span>${chev}</span></button></section>` : '');
}
const noWash = () => (day === S.today ? 'Зведення за сьогодні ще немає.' : 'Цього дня зведення по мийці не було. Виторг увійде в наступне.');
const since = b => { const p = C.prevWash(S, day); return b.wash && p && C.addDays(p, 1) !== day ? `Сума від попереднього зведення, ${dm(p)}` : ''; };
const sums = d => { const e = C.eff(S, d); return [C.wash(e), C.cafe(e)]; };

// ───── вигляд ─────
const LOOKS = [['classic', 'Як раніше', 'День, місяць і рік таблицями'], ['feed', 'Стрічка днів', 'Усі дні підряд, день відкривається як чек'], ['tiles', 'Плитки постів', 'Замість таблиці дня великі плитки']];
const look = () => (LOOKS.some(x => x[0] === store.get(LS.look)) ? store.get(LS.look) : 'classic');
const home = () => (look() === 'feed' ? 'feed' : 'day');
const dayView = () => (look() === 'feed' ? 'rcpt' : 'day');
const sumSeg = () => (look() === 'feed' ? `<div class="seg" role="group" aria-label="Період"><button data-v="mon" aria-pressed="${view === 'mon'}">Місяць</button><button data-v="year" aria-pressed="${view === 'year'}">Рік</button></div>` : '');

// ───── справи дня (лише власник) ─────
/** Позначки «не рахували» і «нових чеків немає»: живуть на цьому телефоні. */
const skips = () => { try { return JSON.parse(store.get(LS.skip)) || {}; } catch { return {}; } };
function skip(d, k, on) {
  const a = skips(), was = new Set(a[d] || []);
  on ? was.add(k) : was.delete(k);
  a[d] = [...was];
  store.set(LS.skip, JSON.stringify(Object.fromEntries(Object.entries(a).sort().slice(-60))));
}
const kyivDay = t => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
function tasks(d) {
  const b = S.days[d] || {}, m = S.msgs[d], sk = skips()[d] || [], a = C.admin(S, d), e = C.eff(S, d);
  const last = ['cafe', 'wash'].map(p => (S.conn[p] && S.conn.last[p]) || {}), err = last.some(l => l.errAt > (l.at || 0)), at = Math.min(...last.map(l => l.at || 0));
  const off = !m && !b.wash && sk.includes('cash');
  const L = [
    { k: 'cb', ok: !!at && !err && kyivDay(at) >= d, t: 'Чеки Checkbox', s: !S.conn.cafe || !S.conn.wash ? 'Не всі каси підключено' : err ? 'Останній збір не вдався' : at ? `Кафе ${f(C.cafe(e))} ₴. Зібрано ${clock(at)}` : 'Ще не збирали' },
    { k: 'cash', ok: !!(m || b.wash) || off, off, t: 'Готівка з постів', s: m || b.wash ? `${f(C.cash(e))} ₴ разом із пилососом` : off ? 'Не рахували. Виторг увійде в наступне зведення' : 'Скопіюйте повідомлення менеджера у Viber' },
    { k: 'card', ok: off || b.wash === 'hist' || !!(m && (m.values.card.some(Boolean) || m.values.r.some(Boolean) || sk.includes('card'))), t: 'Картка за постами', s: off ? 'Увійде в наступне зведення' : C.card(e) ? `${f(C.card(e))} ₴` : m && sk.includes('card') ? 'Нових чеків немає' : 'П\'ять сум і номери чеків із ProCheck' },
    { k: 'adm', ok: a.sure, t: 'Хто працює в кафе?', s: a.sure ? esc(a.name) : a.name ? `За графіком ${esc(a.name)}` : 'Оберіть адміністратора', a },
  ];
  if (d === S.today && bookDue()) L.push({ k: 'book', ok: false, t: 'Звіт бухгалтеру', s: `За ${mName(bookMonth()).toLowerCase()}, текст для Viber` });
  return L;
}
const tick = ic('<path d="M5 12l5 5L19 7"/>');
const prog = L => { const hot = L.findIndex(x => !x.ok); return `<div class="prog" role="img" aria-label="Готово ${L.filter(x => x.ok).length} з ${L.length}">${L.map((x, i) => `<i class="${x.ok ? 'ok' : i === hot ? 'hot' : ''}"></i>`).join('')}</div>`; };
function steps(L) {
  const hot = L.findIndex(x => !x.ok), cashOk = L[1].ok;
  return L.map((x, i) => {
    const pri = i === hot ? 'pri' : '';
    let a = '';
    if (x.k === 'cb') a = x.ok ? `<button class="lnk" data-collect>${busy ? 'Збираю…' : 'Оновити'}</button>` : `<button class="btn ${pri}" data-collect ${busy ? 'disabled' : ''}>${busy ? 'Збираю…' : 'Зібрати зараз'}</button>`;
    if (x.k === 'cash') a = x.off ? '<button class="lnk" data-unskip>Змінити</button>' : x.ok ? '<button class="lnk" data-wiz="cash">Змінити</button>' : `<button class="btn ${pri}" data-paste>Вставити повідомлення</button><button class="lnk" data-skip>Цього дня не рахували</button>`;
    if (x.k === 'card' && !L[1].off) a = x.ok ? '<button class="lnk" data-wiz="card">Змінити</button>' : cashOk ? `<button class="btn ${pri}" data-wiz="card">Вписати суми</button>` : '';
    if (x.k === 'adm') { const names = [...S.admins].sort((p, q) => (q === x.a.name) - (p === x.a.name)); a = x.ok ? names.filter(n => n !== x.a.name).map(n => `<button class="lnk" data-adm="${esc(n)}">Змінити на: ${esc(n)}</button>`).join('') : `<div class="two">${names.map((n, j) => `<button class="btn ${j ? '' : pri}" data-adm="${esc(n)}">${esc(n)}</button>`).join('')}</div>`; }
    if (x.k === 'book') a = `<button class="btn ${pri}" data-v="book">Відкрити звіт</button>`;
    return `<section data-task="${x.k}" class="step ${x.ok ? 'done' : ''} ${i === hot ? 'hot' : ''}"><span class="mk" role="img" aria-label="${x.ok ? 'Готово' : 'Не зроблено'}">${x.ok ? tick : ''}</span><div><h3>${x.t}</h3><p>${x.s}</p>${a}</div></section>`;
  }).join('');
}
function week() {
  const mon0 = C.addDays(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  return `<section class="wk"><h3>Тиждень</h3><div>${Array.from({ length: 7 }, (_, i) => C.addDays(mon0, i)).map(d => { const fut = d > S.today, ok = (S.days[d] || {}).wash; return `<button data-td="${d}" ${fut || d < C.firstDay(S) ? 'disabled' : ''} ${d === day ? 'aria-current="date"' : ''} aria-label="${dm(d)}${fut ? '' : ok ? ', зведення є' : ', без зведення мийки'}"><small>${fmt(d, { weekday: 'short' })}</small>${+d.slice(8)}${fut ? '<i></i>' : ok ? tick : '<i class="on"></i>'}</button>`; }).join('')}</div><p class="note">Крапка: день без зведення мийки</p></section>`;
}

const V = {
  tasks() {
    const L = tasks(day), n = L.filter(x => x.ok).length, all = n === L.length, [a, b] = sums(day), e = C.eff(S, day), adm = C.admin(S, day).name;
    const title = all ? 'День готовий' : day === S.today ? 'Сьогодні' : 'Справи дня';
    let h = head(`<label>${title}`, `${cap(fmt(day, { weekday: 'long' }))}, ${dm(day)} ▾</small><input type="date" id="go" aria-label="Обрати дату" min="${C.firstDay(S)}" max="${S.today}" value="${day}"></label><small hidden>`, day !== S.today && 'Сьогодні');
    if (!all) return `${h}<div class="cnt">${prog(L)}<p>Готово ${n} з ${L.length}</p></div>${warns(S.days[day] || {})}${steps(L)}${week()}`;
    h += `<section class="gold"><p>Виторг за день</p><div class="big"><span class="n">${f(a + b)}</span> ₴</div><div class="sp"><span>Мийка<b>${f(a)}</b></span><span>Кафе${adm ? `, ${esc(adm)}` : ''}<b>${f(b)}</b></span></div></section>${warns(S.days[day] || {})}`;
    h += `<section class="card"><button class="nx" data-d="${day}"><span>Весь день докладно<small>Готівка ${f(C.cash(e) + e.cc)}, картка ${f(C.card(e) + e.ck)}</small></span><span>${chev}</span></button></section>`;
    return `${h}<details class="card"><summary>Кроки дня${chev}</summary>${steps(L)}</details>${week()}`;
  },

  feed() {
    let opts = '', h = '';
    for (let m = S.today.slice(0, 7); m >= C.firstDay(S).slice(0, 7); m = mShift(m, -1)) opts += `<option value="${m}" ${m === mon ? 'selected' : ''}>${mName(m)} ${m.slice(0, 4)}</option>`;
    let m = mon;
    for (let i = 0; i <= more; i++, m = mShift(m, -1)) {
      const t = C.month(S, m), D = C.datesOf(m).filter(d => d <= S.today).reverse().map(d => [d, ...sums(d)]), mx = Math.max(1, ...D.map(x => x[1] + x[2]));
      h += i ? `<div class="top fm"><h1><small>${mName(m)} ${m.slice(0, 4)}</small>${f(t.wash + t.cafe)} ₴</h1></div>` : `<div class="top"><h1><small>${mName(m)} ${m.slice(0, 4)}</small>${f(t.wash + t.cafe)} ₴</h1><div class="act"><label class="now pick">Місяць ▾<select id="feedMon" aria-label="Обрати місяць">${opts}</select></label>${gear}</div></div>`;
      if (D[0] && D[0][0] === S.today) {
        const [d, a, b] = D.shift(), left = own() ? tasks(d).filter(x => !x.ok).length : 0;
        h += `<button class="card tod" data-d="${d}"><span class="sp"><b>Сьогодні, ${dm(d)}</b>${!own() ? '' : left ? `<em class="wait">Ще справ: ${left}</em>` : `<em>${tick}Готово</em>`}</span><span class="big"><span class="n">${f(a + b)}</span><i> ₴</i></span>${mix(a, b)}<span class="sp"><span class="dot w">Мийка ${f(a)}</span><span class="dot k">Кафе ${f(b)}</span></span></button>`;
      }
      h += `<div class="feed">${D.filter(x => x[1] + x[2]).map(([d, a, b]) => `<button data-d="${d}" aria-label="${dm(d)}, ${f(a + b)} гривень"><span class="dn">${+d.slice(8)}<small>${fmt(d, { weekday: 'short' })}</small></span><span>${mix(a, b, mx)}<small>${a ? `Мийка ${f(a)} · Кафе ${f(b)}` : `Кафе ${f(b)}, без зведення мийки`}</small></span><b>${f(a + b)}</b></button>`).join('') || (m === S.today.slice(0, 7) ? '' : '<p class="note">Записів немає.</p>')}</div>`;
    }
    return h + (m >= C.firstDay(S).slice(0, 7) ? `<button class="btn" data-more>Показати ${mName(m).toLowerCase()}</button>` : '');
  },

  rcpt() {
    const e = C.eff(S, day), b = S.days[day] || {}, o = S.over[day] || {}, w = C.wash(e), k = C.cafe(e), prev = C.addDays(day, -1), next = C.addDays(day, 1), s = since(b);
    const v = x => (x in o ? `<mark>${f(e[x])}</mark>` : f(e[x])), li = (l, r, cls = '') => `<li class="${cls}"><span>${l}</span><i></i><b>${r}</b></li>`;
    let h = `<div class="top rc"><button class="ico" data-feed aria-label="До стрічки">${ic('<path d="M15 5l-7 7 7 7"/>')}</button><h1><label>${cap(fmt(day, { weekday: 'long' }))}<small>${dm(day)} ${day.slice(0, 4)} ▾</small><input type="date" id="go" aria-label="Обрати дату" min="${C.firstDay(S)}" max="${S.today}" value="${day}"></label></h1><span class="ico"></span></div>`;
    h += `<section class="chek"><h2><span class="dot w">Мийка</span>${b.wash || w ? '<small>готівка + картка</small>' : ''}</h2>`;
    if (b.wash || w) h += `${s ? `<p>${s}</p>` : ''}<ul>${P.map(i => li(`№${i + 1} <small>${v('p' + 2 * i)} + ${v('p' + (2 * i + 1))}</small>`, f(e['p' + 2 * i] + e['p' + (2 * i + 1)]))).join('')}${li('Пилосос <small>готівка</small>', v('vac'))}${['hand', 'cards', 'acc'].map(x => li(`${LB[x]} <small>${v(x + 'Q')} шт.</small>`, v(x))).join('')}${li('Мийка всього', f(w), 'sum')}</ul>`;
    else h += `<p>${noWash()}</p>`;
    const adm = C.admin(S, day);
    h += `<hr><h2><span class="dot k">Кафе${adm.name ? `, ${esc(adm.name)}` : ''}</span>${adm.sure || !adm.name ? '' : '<small>за графіком</small>'}</h2><ul>${li('Готівка', v('cc')) + li('Картка', v('ck')) + li('Кафе всього', f(k), 'sum')}</ul><hr><div class="all"><span>Разом</span><b data-t="all">${f(w + k)} ₴</b></div></section>`;
    h += `<div class="two">${prev >= C.firstDay(S) ? `<button class="btn" data-d="${prev}">← ${dm(prev)}</button>` : '<span></span>'}${next <= S.today ? `<button class="btn" data-d="${next}">${dm(next)} →</button>` : ''}</div>${warns(b)}`;
    if (own()) h += (!b.wash ? '<button class="btn pri" data-paste>Ввести зведення мийки</button>' : '') + (!adm.sure && adm.name ? `<button class="btn" data-adm="${esc(adm.name)}">Підтвердити: у кафі ${esc(adm.name)}</button>` : '') + '<button class="btn" data-v="dbg">Номери чеків і звірка</button>';
    return h + fixes(e, b, o);
  },

  tiles() {
    const e = C.eff(S, day), b = S.days[day] || {}, o = S.over[day] || {}, w = C.wash(e), k = C.cafe(e), s = since(b);
    const v = x => (x in o ? `<mark>${f(e[x])}</mark>` : f(e[x])), ln = (l, x) => `<span class="sp"><span>${l}</span><span>${x}</span></span>`;
    let h = dayHead(dm(day), `${fmt(day, { weekday: 'long' })}, ${day.slice(0, 4)}`);
    h += `<section class="gold"><p>Мийка</p><div class="big"><span class="n">${f(w)}</span> ₴</div><p>${b.wash || w ? `Готівка ${f(C.cash(e))} · картка ${f(C.card(e))} · інше ${f(e.hand + e.cards + e.acc)}` : noWash()}</p><div class="sp"><span>Кафе<b>${f(k)}</b></span><span>Разом<b data-t="all">${f(w + k)}</b></span></div></section>`;
    if (own() && !b.wash) h += `<button class="btn ${day === S.today ? 'pri' : ''}" data-paste>Ввести зведення мийки</button>`;
    if (s) h += `<p class="note">${s}</p>`;
    if (b.wash || w) h += `<div class="two">${P.map(i => `<section class="card post"><h3>Пост №${i + 1}</h3><b>${f(e['p' + 2 * i] + e['p' + (2 * i + 1)])}</b>${ln('Готівка', v('p' + 2 * i)) + ln('Картка', v('p' + (2 * i + 1)))}</section>`).join('')}<section class="card post"><h3>Пилосос</h3><b>${v('vac')}</b>${ln('Лише готівка', '')}</section></div><div class="three">${['hand', 'cards', 'acc'].map(x => `<section class="card post"><h3>${LB[x]}</h3><b>${v(x)}</b><span>${v(x + 'Q')} шт.</span></section>`).join('')}</div>`;
    h += warns(b) + `<section class="card"><h2><span class="dot k">Кафе</span></h2><table>${admRows(o)}${row('Готівка', v('cc')) + row('Картка', v('ck'))}</table>${grand('Кафе всього', k)}</section>`;
    return h + fixes(e, b, o);
  },

  /** Зведення по кроках: вставити, перевірити готівку, вписати картку. */
  wiz() {
    const L = tasks(form.date), at = form.step === 'card' ? 2 : 1, cash = form.cash.reduce((a, x) => a + (num(x) || 0), num(form.vac) || 0), prev = C.prevWash(S, form.date);
    const h = `<div class="cnt"><p>${dm(form.date)}. Крок ${at + 1} з ${L.length}</p><div class="prog">${L.map((x, i) => `<i class="${i === at ? 'hot' : x.ok ? 'ok' : ''}"></i>`).join('')}</div></div>`, err = '<p class="err" id="fe" role="alert"></p>';
    if (form.step === 'paste') return `${h}<h1 class="q">Повідомлення менеджера<small>Скопіюйте його у Viber і вставте сюди. Суми розберемо самі.</small></h1><textarea name="text" aria-label="Повідомлення менеджера" placeholder="1 пост 1120&#10;2 пост 2560&#10;Пилосос 300">${esc(form.text)}</textarea>${err}`;
    if (form.step === 'cash') return `${h}<h1 class="q">Готівка збігається?<small>Прочитали з повідомлення. Торкніться суми, щоб виправити.</small></h1>${form.bad.length ? `<p class="warn">Не розпізнано: ${form.bad.map(esc).join('; ')}</p>` : ''}<section class="card inp">${P.map(i => `<label><span>Пост №${i + 1}</span><input data-w="${i}" inputmode="numeric" placeholder="0" value="${esc(form.cash[i])}"></label>`).join('')}<label><span>Пилосос</span><input data-w="vac" inputmode="numeric" placeholder="0" value="${esc(form.vac)}"></label></section><div class="grand flat"><span>Разом готівка</span><b><span id="wsum">${f(cash)}</span> ₴</b></div>${err}<button class="btn" data-step="paste">Вставити інше повідомлення</button>${S.msgs[form.date] ? '<button class="btn del" data-unmsg>Видалити це зведення</button>' : ''}`;
    return `${h}<h1 class="q">Картка за постами<small>Із ProCheck${prev ? `, чеки після ${dm(prev)}` : ''}. Де нових чеків немає, лишіть порожнім.</small></h1><section class="card"><table><tr><th>Пост</th><th>Картка, ₴</th><th>№ чека</th></tr>${P.map(i => row(`№${i + 1} <small>…${esc(S.posts[i].prro)}</small>`, `<input data-c="${i}" inputmode="decimal" aria-label="Пост №${i + 1}, картка" value="${esc(form.card[i])}">`, `<input data-r="${i}" inputmode="numeric" maxlength="4" aria-label="Пост №${i + 1}, номер чека" placeholder="${esc(prev ? C.recNo(S, prev, i) : '')}" value="${esc(form.r[i])}">`)).join('')}</table></section>${err}`;
  },

  day() {
    if (look() === 'tiles' && !edit) return V.tiles();
    const e = current(), o = S.over[day] || {}, b = S.days[day] || {}, t = totals(e), prev = C.prevWash(S, day);
    const inp = (k, cls = '') => `<input class="${cls}" data-k="${k}" inputmode="decimal" aria-label="${LB[k]}" value="${e[k]}">`;
    const c = k => (edit ? inp(k) : k in o ? `<mark>${f(e[k])}</mark>` : z(e[k]));
    const q = k => row(LB[k], (edit ? inp(k + 'Q', 'q') : k + 'Q' in o ? `<mark>${f(e[k + 'Q'])}</mark>` : z(e[k + 'Q'])) + '<small>шт.</small>', c(k));
    const tt = k => `<span data-t="${k}">${f(t[k])}</span>`;
    let h = dayHead(dm(day), `${fmt(day, { weekday: 'long' })}, ${day.slice(0, 4)}`) + hero('Виторг за день', t.wash, t.cafe);
    if (own() && !edit && !b.wash) h += `<button class="btn ${day === S.today ? 'pri' : ''}" data-paste>Ввести зведення мийки</button>`;
    h += '<section class="card"><h2><span class="dot w">Мийка</span></h2>';
    if (b.wash || t.wash || edit) {
      if (b.wash && prev && C.addDays(prev, 1) !== day) h += `<p class="msg">Сума від попереднього зведення, ${dm(prev)}</p>`;
      h += `<table class="tot"><tr><th>Пост</th><th>Готівка</th><th>Картка</th><th>Всього</th></tr>${P.map(i => row('№' + (i + 1), c('p' + 2 * i), c('p' + (2 * i + 1)), tt('p' + i))).join('')}${row('Пилосос', c('vac'), '', tt('vac'))}<tr class="sum"><td>Разом</td><td>${tt('sc')}</td><td>${tt('sk')}</td><td>${tt('sa')}</td></tr></table><table style="margin-top:14px">${q('hand') + q('cards') + q('acc')}</table>${grand('Мийка всього', t.wash, 'wash2')}`;
    } else h += `<p class="msg">${day === S.today ? 'Зведення за сьогодні ще немає.' : 'Цього дня зведення по мийці не було. Виторг увійде в наступне.'}</p>`;
    h += '</section>';
    h += warns(b);
    h += `<section class="card"><h2><span class="dot k">Кафе</span></h2><table>${admRows(o)}${row('Готівка', c('cc')) + row('Картка', c('ck'))}</table>${grand('Кафе всього', t.cafe, 'cafe2')}</section>`;
    return h + fixes(e, b, o);
  },

  move() {
    const e = C.eff(S, day);
    return `<div class="top"><h1>З кафе в мийку<small>${dm(day)}. У кафе: готівка ${f(e.cc)} ₴, картка ${f(e.ck)} ₴</small></h1></div><section class="card"><form style="padding-top:16px" data-f="tr"><label>Сума<input name="a" inputmode="decimal" placeholder="60"></label><label>Кількість, шт.<input name="q" inputmode="numeric" placeholder="1"></label><label>Звідки<select name="from"><option value="cc">Кафе, готівка</option><option value="ck">Кафе, картка</option></select></label><label>Куди<select name="to"><option value="acc">Аксесуари</option><option value="cards">Картки клієнта</option><option value="hand">Ручні мийки</option></select></label><label>Коментар<input name="n" maxlength="300" placeholder="Не працював термінал мийки"></label><p class="err" role="alert"></p></form></section>`;
  },

  mon() {
    const t = C.month(S, mon), dates = C.datesOf(mon).filter(d => d <= S.today), sum = d => { const e = C.eff(S, d); return C.wash(e) + C.cafe(e); }, sums = Object.fromEntries(dates.map(d => [d, sum(d)]));
    const now = mon === S.today.slice(0, 7);
    let h = sumSeg() + head(mName(mon), mon.slice(0, 4) + (now ? `, по ${dm(S.today)}` : ''), !now && 'Цей місяць') + monStrip() + hero('Виторг за місяць', t.wash, t.cafe);
    const q = (k, n) => `${n} <small>${f(t[k])} шт.</small>`;
    h += `<section class="card"><h2><span class="dot w">Мийка</span></h2><table>${row('Готівка', f(t.cash)) + row('Картка', f(t.card)) + row(q('cardsQ', 'Картки клієнта'), f(t.cards)) + row(q('handQ', 'Ручні мийки'), f(t.hand)) + row(q('accQ', 'Аксесуари'), f(t.acc)) + row(`У доларах <small>курс ${rateText()}</small>`, '$' + f(t.wash / C.rate(S)))}</table>${grand('Мийка всього', t.wash)}</section>`;
    const B = C.bonus(S, mon), unsure = B.reduce((a, x) => a + x.unsure, 0);
    h += `<section class="card"><h2><span class="dot k">Кафе</span></h2><table><tr><th>Адміністратор</th><th>Зміни, ₴</th><th>Бонус 10%</th></tr>${B.map(x => row(esc(x.name), f(x.total), x.off ? '<span class="z">не рахуємо</span>' : f(x.sum))).join('')}${B.none ? row('Не вказано', f(B.none), '') : ''}</table>${unsure ? `<p class="msg">Днів без підтвердженого адміністратора: ${unsure}</p>` : ''}${grand('Кафе всього', t.cafe)}</section>`;
    if (own()) h += `<section class="card"><button class="nx" data-v="book"><span>Звіт бухгалтеру<small>За ${mName(now ? bookMonth() : mon).toLowerCase()}, текст для Viber</small></span><span>${chev}</span></button></section>`;
    h += `<details class="card" data-days ${daysOpen ? 'open' : ''}><summary>Дні місяця${chev}</summary>${dates.slice().reverse().filter(d => sums[d]).map(d => { const e = C.eff(S, d); return `<button class="li" data-d="${d}"><span>${fmt(d, { day: 'numeric', month: 'long', weekday: 'short' })}</span><small>Мийка ${f(C.wash(e))} · Кафе ${f(C.cafe(e))}</small><b>${f(sums[d])}</b></button>`; }).join('') || '<p class="msg">Записів ще немає.</p>'}</details>`;
    return h;
  },

  year() {
    const last = year === S.today.slice(0, 4) ? +S.today.slice(5, 7) : 12;
    const M = Array.from({ length: last }, (_, i) => { const m = `${year}-${String(i + 1).padStart(2, '0')}`; return { m, ...C.month(S, m) }; });
    const a = M.reduce((s, x) => s + x.wash, 0), b = M.reduce((s, x) => s + x.cafe, 0), mx = Math.max(1, ...M.map(x => x.wash + x.cafe));
    const now = S.today.slice(0, 4), first = C.firstDay(S).slice(0, 4), usd = store.get(LS.cur) === 'usd', k = usd ? 1 / C.rate(S) : 1, u = usd ? '$' : '₴';
    const years = Array.from({ length: now - first + 1 }, (_, i) => String(+first + i));
    return sumSeg() + head(year, year === now ? `рік, по ${dm(S.today)}` : 'рік') + (years.length > 1 ? `<div class="strip" data-strip="year">${years.map(y => `<button data-y="${y}" ${y === year ? 'aria-current="date"' : ''}>${y}</button>`).join('')}</div>` : '') +
      `<div class="seg" role="group" aria-label="Валюта"><button data-cur="uah" aria-pressed="${!usd}">Гривня, ₴</button><button data-cur="usd" aria-pressed="${usd}">Долар, $</button></div>` + hero('Виторг за рік', a * k, b * k, u) +
      `<section class="card"><h2>Місяці</h2>${M.map(x => `<button class="li yr" data-m="${x.m}" aria-label="${mName(x.m)}, ${f((x.wash + x.cafe) * k)} ${usd ? 'доларів' : 'гривень'}"><span>${mName(x.m).slice(0, 3)}</span>${mix(x.wash, x.cafe, mx)}<b>${f((x.wash + x.cafe) * k)}${usd ? ' $' : ''}</b></button>`).join('')}</section>` +
      (usd ? `<p class="note">За курсом ${rateText()}. ${own() ? 'Змінити можна в налаштуваннях.' : ''}</p>` : '');
  },

  set() {
    const B = C.bonus(S, setMon);
    let h = `<div class="top"><h1>Налаштування</h1><div class="act"><button class="now" data-back>Готово</button></div></div>
    <section class="card"><button class="nx" data-v="fonts"><span>Шрифт</span><span>${fontById(store.get(LS.font)).label || fontById(store.get(LS.font)).id}${chev}</span></button>${own() ? '' : `<div class="nx"><span>Курс долара</span><span>${rateText()}</span></div>`}</section>
    <section class="card" role="radiogroup" aria-label="Вигляд"><h2>Вигляд</h2>${LOOKS.map(([k, t, s]) => `<button class="nx" role="radio" aria-checked="${k === look()}" data-look="${k}"><span>${t}<small>${s}</small></span><span>${k === look() ? `<span aria-label="Обрано">${tick}</span>` : ''}</span></button>`).join('')}</section><p class="note">Вигляд і шрифт змінюються лише на цьому телефоні.</p>`;
    if (own()) {
      let opts = '';
      for (let m = S.today.slice(0, 7); m >= C.firstDay(S).slice(0, 7); m = mShift(m, -1)) opts += `<option value="${m}" ${m === setMon ? 'selected' : ''}>${mName(m)} ${m.slice(0, 4)}</option>`;
      h += `<section class="card"><h2>Курс долара</h2><form data-f="rate"><label>Гривень за 1 $. За ним рахуються всі суми в доларах<input name="v" inputmode="decimal" value="${rateText()}"></label><p class="err" role="alert"></p><button class="btn">Зберегти курс</button></form></section>`;
      h += `<section class="card"><h2>Бонуси за місяць</h2><div class="pad"><select id="setMon" aria-label="Місяць">${opts}</select></div>${B.map(x => `<div class="fix"><span>Бонус, ${esc(x.name)}: ${x.off ? 'вимкнено' : 'рахуємо'}</span><button data-bonus="${esc(x.name)}" data-off="${x.off ? '' : 1}">${x.off ? 'Увімкнути' : 'Вимкнути'}</button></div>`).join('')}</section>`;
      h += dad();
    }
    h += `<p class="note">Версія ${VER}</p>`;
    return h;
  },

  book() {
    const top = '<div class="top"><h1>Звіт бухгалтеру</h1><div class="act"><button class="now" data-back>Готово</button></div></div>';
    if (!S.book) return top + '<p class="warn">Спершу оновіть скрипт у таблиці «Зведення».</p>';
    book ||= openBook(bookMonth());
    const x = S.book.items[book.month] || {}, over = book.month < S.today.slice(0, 7);
    let opts = '';
    for (let m = S.today.slice(0, 7), i = 0; i < 24 && m >= C.firstDay(S).slice(0, 7); m = mShift(m, -1), i++) opts += `<option value="${m}" ${m === book.month ? 'selected' : ''}>${mName(m)} ${m.slice(0, 4)}</option>`;
    const cb = (name, y) => {
      const d = y.z && Math.round((y.cash + y.card - y.z.cash - y.z.card) * 100) / 100;
      return row(name, z(y.cash), z(y.card), f(y.cash + y.card)) + `<tr><td colspan="4" class="sub">${!y.z ? 'Z-звіти Checkbox не віддав, звірки немає' : d ? `<span style="color:var(--neg)">Не збігається із Z-звітами на ${f(d)} ₴</span>` : `Збігається із Z-звітами, змін: ${y.z.n}`}${y.z && y.z.open ? `. Незакритих змін: ${y.z.open}` : ''}${y.ret ? `. Повернення ${f(y.ret)} ₴ відняті` : ''}</td></tr>`;
    };
    return `${top}<select id="bookMon" aria-label="Місяць">${opts}</select>
    ${over ? '' : '<p class="warn">Місяць ще не закінчився, суми неповні.</p>'}
    <section class="card"><h2>Checkbox</h2>${x.cafe ? `<table class="tot"><tr><th>Каса</th><th>Готівка</th><th>Картка</th><th>Всього</th></tr>${cb('Кафе', x.cafe) + cb('Мийка', x.wash)}</table>${over && !x.done ? '<p class="msg">Зібрано до кінця місяця. Зберіть ще раз.</p>' : `<p class="msg">Зібрано ${clock(x.at)}</p>`}` : '<p class="msg">Суми за цей місяць ще не зібрано.</p>'}<div class="pad"><button class="btn ${x.cafe ? '' : 'pri'}" data-book ${busy ? 'disabled' : ''}>${busy ? 'Збираю, до хвилини…' : x.cafe ? 'Зібрати ще раз' : 'Зібрати Checkbox'}</button></div></section>
    <section class="card"><h2>ProCheck, підсумки за місяць</h2><table>${S.book.tpl.posts.map(p => row(`№${p.i + 1} <small>${esc(S.posts[p.i].name)}, …${esc(S.posts[p.i].prro)}</small>`, `<input data-b="${p.i}" inputmode="decimal" aria-label="Пост №${p.i + 1}, сума за місяць" value="${esc(book.posts[p.i])}">`)).join('')}</table></section>
    <section class="card"><h2>Повідомлення</h2><pre id="bookText">${esc(bookText() || 'Текст з\'явиться, коли буде зібрано Checkbox і заповнено всі п\'ять сум. Якщо чеків не було, впишіть 0.')}</pre></section>
    <button class="btn pri" data-copy ${busy ? 'disabled' : ''}>Скопіювати для бухгалтера</button>${x.sent ? `<p class="note">Скопійовано ${clock(x.sent)}</p>` : ''}`;
  },

  fonts() {
    loadFonts(FONTS);
    const cur = fontById(store.get(LS.font)).id;
    return `<div class="top"><h1>Шрифт</h1><div class="act"><button class="now" data-v="set">Готово</button></div></div><section class="card" role="radiogroup" aria-label="Шрифт">${FONTS.map(x => `<button class="nx" role="radio" aria-checked="${x.id === cur}" data-font="${x.id}" style="font-family:${esc(x.stack)}"><span>${x.label || x.id}</span><span>Мийка 12 345 ₴ ${x.id === cur ? `<span aria-label="Обрано">${ic('<path d="M5 12l5 5L19 7"/>')}</span>` : ''}</span></button>`).join('')}</section><p class="note">Шрифт змінюється лише на цьому телефоні.</p>`;
  },

  dbg() {
    const b = S.days[day] || {}, prev = C.prevWash(S, day), e = C.eff(S, day);
    let h = dayHead('Деталі', dm(day) + ', для звірки') + '<section class="card"><h2>Чеки ProCheck</h2>';
    if (!b.wash || !prev) h += '<p class="msg">Цього дня зведення по мийці не було, номери не змінювались.</p>';
    else {
      h += `<p class="msg">Рахуємо чеки після ${dm(prev)}</p>` + P.map(i => {
        // порожній номер у минулому зведенні: беремо останній відомий
        let p = prev; while (p && !C.recNo(S, p, i)) p = C.prevWash(S, p);
        const s = e['p' + (2 * i + 1)], a = p ? C.recNo(S, p, i) : '', n = C.recNo(S, day, i), ch = n && a !== n;
        const [t, c] = s && !ch ? ['Є сума, але номер чека не змінився', 'bad'] : !s && ch ? ['Номер змінився, а сума 0', 'bad'] : s ? ['Збігається', ''] : ['Нових чеків немає', 'off'];
        return `<div class="chk"><span class="n">№${i + 1} · ${esc(S.posts[i].name)}</span><span>${f(s)} ₴</span><span class="z">ПРРО …${esc(S.posts[i].prro)}</span><span>${esc(a || '?')} → ${esc(n || a || '?')}</span><span class="s ${c}">${t}</span></div>`;
      }).join('');
    }
    h += '</section>';
    if (day in S.old) { const m = C.wash(e), diff = m - S.old[day]; h += `<section class="card"><h2>Звірка з вашою таблицею</h2><table>${row('У застосунку', f(m)) + row('У таблиці', f(S.old[day])) + row('Різниця', diff ? `<b style="color:var(--neg)">${f(diff)}</b>` : '0')}</table></section>`; }
    const recs = (p, from) => S.recs.filter(r => r.p === p && r.d > from && r.d <= day);
    const list = (t, L, on) => `<section class="card"><h2>${t}<span class="off">${on ? L.length : ''}</span></h2>${!on ? '<p class="msg">Ще не підключено. У таблиці «Зведення» відкрийте меню «Зведення» і оберіть підключення.</p>' : L.map(r => `<div class="rec"><span>${dm(r.d)}, ${esc(r.h)}${r.t === 'RETURN' ? ' · повернення' : ''}</span><b>${f(r.s)} ₴</b><small>${esc(r.g)}${r.u ? '. Є невідомий товар' : ''}</small><small>Чек ${esc(r.n || 'без номера')}</small></div>`).join('') || '<p class="msg">Чеків немає.</p>'}</section>`;
    h += list('Checkbox мийки', recs('wash', b.wash && prev ? prev : C.addDays(day, -1)), S.conn.wash) + list('Checkbox кафе', recs('cafe', C.addDays(day, -1)), S.conn.cafe);
    const st = p => { const l = S.conn.last[p] || {}; return !S.conn[p] ? '<span class="z">не підключено</span>' : l.errAt > (l.at || 0) ? '<span style="color:var(--neg)">помилка</span>' : l.at ? clock(l.at) : 'ще не збирали'; };
    const bad = ['wash', 'cafe'].map(p => S.conn.last[p]).filter(l => l && l.errAt > (l.at || 0)).map(l => `<p class="msg">${esc(l.err)}</p>`).join('');
    h += `<section class="card"><h2>Стан</h2><table>${row('Checkbox мийки', st('wash')) + row('Checkbox кафе', st('cafe')) + row('ProCheck', '<span class="z">вручну</span>') + row('Копія', S.conn.backup ? clock(S.conn.backup.at) : '<span class="z">ще немає</span>')}</table>${bad}<div class="pad" style="padding-top:12px"><button class="btn" data-collect ${busy ? 'disabled' : ''}>${busy ? 'Збираю…' : 'Зібрати чеки зараз'}</button></div></section>`;
    return h;
  },

  gate() {
    const web = !(navigator.standalone || matchMedia('(display-mode: standalone)').matches) && /iPhone|iPad/.test(navigator.userAgent);
    return `<div class="gate"><h1>Зведення</h1>${web ? '<p>Спершу додайте застосунок на екран: кнопка «Поділитися», далі «На початковий екран». Відкрийте його звідти й введіть код.</p>' : '<p>Введіть одноразовий код доступу.</p>'}<form data-f="gate"><label>Код<input class="code" name="c" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="9" placeholder="ABCD-EFGH"></label><p class="err" role="alert"></p><button class="btn pri">Відкрити</button></form></div>`;
  },
};

const dad = () => `<section class="card"><h2>Доступ для тата</h2>${dadCode ? `<p class="bigcode">${dadCode}</p><p class="msg">Код одноразовий, діє годину. Лише перегляд.</p>` : '<div class="pad"><button class="btn" data-pair>Створити код</button></div>'}</section>`;
const rateText = () => String(C.rate(S)).replace('.', ',');

const bookMonth = () => mShift(S.today.slice(0, 7), -1);
/** З 2 по 15 число нагадуємо на головному екрані, доки звіт не скопійовано. */
const bookDue = () => S.book && +S.today.slice(8) >= 2 && +S.today.slice(8) <= 15 && !(S.book.items[bookMonth()] || {}).sent;
const openBook = month => ({ month, posts: P.map(i => String((S.book.items[month]?.posts || [])[i] ?? '').replace('.', ',')) });
const bookSums = () => { const v = book.posts.map(num); return v.every(n => n !== null && !Number.isNaN(n)) ? v : null; };
const bookText = () => { const x = S.book.items[book.month], v = bookSums(); return x?.cafe && v ? C.bookText(S.book.tpl, book.month, x, v) : ''; };

const T = [['tasks', 'Справи', '<path d="M4 6l2 2 3-4M4 16l2 2 3-4M13 7h7M13 17h7"/>'], ['feed', 'Стрічка', '<path d="M4 6h16M4 12h16M4 18h10"/>'], ['day', 'День', '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8 3v4M16 3v4"/>'], ['mon', 'Місяць', '<path d="M5 5h3v3H5zM11 5h3v3h-3zM17 5h3v3h-3zM5 11h3v3H5zM11 11h3v3h-3zM17 11h3v3h-3zM5 17h3v3H5zM11 17h3v3h-3z"/>'], ['year', 'Рік', '<path d="M5 20v-6M12 20V5M19 20v-9"/>'], ['dbg', 'Деталі', '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>']];
const TABS = () => (look() === 'feed' ? ['tasks', 'feed', 'plus', 'mon'] : ['tasks', 'day', 'mon', 'year', 'dbg']).filter(k => own() || !['tasks', 'plus', 'dbg'].includes(k));
function tabs() {
  const feed = look() === 'feed', on = feed ? { rcpt: 'feed', year: 'mon' }[view] || view : view;
  return TABS().map(k => {
    if (k === 'plus') return `<button class="plus" data-plus aria-label="Додати">${ic('<path d="M12 5v14M5 12h14"/>')}</button>`;
    const [, t, p] = T.find(x => x[0] === (feed && k === 'mon' ? 'year' : k));
    return `<button data-v="${k}" ${k === on ? 'aria-current="page"' : ''}>${ic(p)}${feed && k === 'mon' ? 'Підсумки' : t}${k === 'tasks' && view !== 'tasks' && tasks(S.today).some(x => !x.ok) ? '<i class="bdg" role="img" aria-label="є незроблені справи"></i>' : ''}</button>`;
  }).join('');
}
const sheet = () => { const it = (a, p, t, s, c = '') => `<button class="ad ${c}" ${a}><i>${ic(p)}</i><span>${t}<small>${s}</small></span></button>`, d = dm(day); return `<dialog id="sheet" aria-label="Що додати?"><h2>Що додати?</h2>${it('data-paste', '<path d="M4 5h16v11H9l-5 4z"/>', 'Зведення мийки', `Повідомлення менеджера за ${d}`, 'first') + it('data-edit', '<path d="M4 20h4L19 9l-4-4L4 16z"/>', 'Виправити суму', `За ${d}. Інший день спершу відкрийте у стрічці`) + it('data-move', '<path d="M4 8h15l-4-4M20 16H5l4 4"/>', 'З кафе в мийку', 'Якщо пробили не на той термінал') + it('data-v="book"', '<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7"/>', 'Звіт бухгалтеру', 'Текст за місяць, готовий для Viber')}<button class="btn" data-close>Закрити</button></dialog>`; };
function draw() {
  app.className = '';
  document.body.classList.toggle('load', busy);
  if (!token) { app.innerHTML = V.gate(); nav.hidden = true; return; }
  if (!S) { app.innerHTML = `<div class="gate"><h1>Зведення</h1>${offline ? '<p>Немає зв\'язку.</p>' : '<div class="sk" role="status" aria-label="Завантажую"><i></i><i></i><i></i></div>'}${offline ? '<button class="btn" data-retry>Спробувати ще раз</button>' : ''}</div>`; nav.hidden = true; return; }
  app.innerHTML = (offline ? `<p class="warn">Немає зв'язку. Цифри станом на ${clock(S.at)}.<button data-retry>Оновити</button></p>` : '') + (form ? V.wiz() : move ? V.move() : edit ? V.day() : V[view]()) + (plus ? sheet() : '');
  if (plus) $('sheet').showModal();
  nav.hidden = false;
  const sub = edit || form || move;
  nav.className = sub ? 'bar' : '';
  nav.innerHTML = sub ? `<button class="btn" data-cancel ${busy ? 'disabled' : ''}>Скасувати</button><button class="btn pri" data-save ${busy ? 'disabled' : ''}>${busy ? 'Зберігаю…' : move ? 'Перенести' : form ? wizBtn() : 'Зберегти'}</button>` : tabs();
  countUp(); cheer();
  const strip = app.querySelector('.strip'), cur = strip?.querySelector('[aria-current]');
  if (cur) {
    // та сама стрічка лишається, де її гортали, і плавно під'їжджає до обраного
    if (strip.dataset.strip === stripAt.k) strip.scrollLeft = stripAt.x;
    const x = cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2;
    strip.dataset.strip === stripAt.k && !matchMedia('(prefers-reduced-motion: reduce)').matches ? strip.scrollTo({ left: x, behavior: 'smooth' }) : (strip.scrollLeft = x);
    stripAt = { k: strip.dataset.strip, x };
  }
}
let stripAt = {};
/** Перейти на інший екран. dir: 'r' глибше або вперед, 'l' назад, 'u' сусідня вкладка. */
const go = (dir = 'u') => { dadCode = ''; draw(); scrollTo(0, 0); app.className = 'a-' + dir; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let shown = null; // головна сума, яку зараз видно: від неї добігаємо до нової
function countUp() {
  const el = app.querySelector('.big .n');
  if (!el || edit) return;
  const to = +el.textContent.replace('−', '-').replace(/[^\d-]/g, ''), from = shown ?? 0, t0 = performance.now();
  shown = to;
  if (from === to || calm()) return;
  const tick = t => { const k = Math.min(1, (t - t0) / 450); if (!el.isConnected) return; el.textContent = f(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(tick); };
  el.textContent = f(from); requestAnimationFrame(tick);
}
let wasOk = { d: '', ok: [] };
/** Щойно зроблена справа підстрибує, а коли готово все, пробігає душ. */
function cheer() {
  if (view !== 'tasks' || form || edit || move) return;
  const L = tasks(day), ok = L.filter(x => x.ok).map(x => x.k), same = wasOk.d === day, fresh = same ? ok.filter(k => !wasOk.ok.includes(k)) : [];
  wasOk = { d: day, ok };
  fresh.forEach(k => app.querySelector(`[data-task=${k}]`)?.classList.add('just'));
  if (!fresh.length || ok.length < L.length || calm()) return;
  const w = document.createElement('div'); w.className = 'rain'; w.setAttribute('aria-hidden', 'true');
  w.innerHTML = Array.from({ length: 22 }, (_, i) => `<i style="left:${(i * 37 + 5) % 100}%;--d:${(i * 53) % 420}ms;--s:${.6 + (i * 29 % 60) / 100}"></i>`).join('');
  document.body.append(w); setTimeout(() => w.remove(), 1900);
}

// ───── дії ─────
async function saveEdit() {
  const bad = app.querySelector('[data-bad]');
  if (bad) { bad.focus(); return toast('Перевірте суму: ' + LB[bad.dataset.k]); }
  const ops = Object.entries(edit).map(([field, value]) => ({ op: 'set', date: day, field, value }));
  const keep = edit;
  if (!ops.length) { edit = null; return go(); }
  if (await save(ops)) { edit = null; go(); } else edit = keep;
}
const wizBtn = () => ({ paste: 'Далі', cash: 'Так, далі' })[form.step] || (form.card.concat(form.r).some(x => x.trim()) ? 'Зберегти' : 'Нових чеків немає');
/** Розібрати повідомлення в поля кроку; false, якщо в тексті немає жодної суми. */
function readMsg(text) {
  const p = C.parseMessage(text), n = text.split(/[\n;]|,\s+/).filter(x => x.trim()).length;
  if (!n || p.bad.length >= n) return false;
  Object.assign(form, { text, bad: p.bad, cash: p.cash.map(x => (x ? String(x) : '')), vac: p.vac ? String(p.vac) : '', step: 'cash' });
  return true;
}
function openWiz(step) {
  const m = S.msgs[day], b = S.days[day] || {}, e = C.auto(S, day), s = x => (x ? String(x) : '');
  form = { date: day, ret: ['day', 'rcpt', 'dbg'].includes(view) ? view : 'tasks', text: m ? m.text : '', card: P.map(i => s(m ? m.values.card[i] : b['p' + (2 * i + 1)])), r: P.map(i => (m ? m.values.r[i] : b['r' + i]) || '') };
  Object.assign(form, { step, bad: m ? C.parseMessage(m.text).bad : [], cash: P.map(i => s(m ? m.values.cash[i] : e['p' + 2 * i])), vac: s(m ? m.values.vac : e.vac) });
  go('r');
}
async function saveWiz() {
  const fail = t => { $('fe').textContent = t; $('fe').scrollIntoView({ block: 'center' }); };
  if (form.step === 'paste') return readMsg(form.text) ? go('r') : fail('Не вдалося розібрати повідомлення. Приклад рядка: 1 пост 1120.');
  const cash = form.cash.map(num), vac = num(form.vac), card = form.card.map(num), date = form.date;
  if ([...cash, vac].some(x => x !== null && !Number.isInteger(x))) { if (form.step !== 'cash') { form.step = 'cash'; draw(); } return fail('Готівка: ціле число без копійок.'); }
  if (card.some(x => Number.isNaN(x))) return fail('Сума карткою має бути числом.');
  if (form.r.some(x => !/^\d{0,4}$/.test(x))) return fail('Номер чека: до 4 цифр.');
  // суми виправили руками: зберігаємо текст, який дає саме ці суми, щоб пізніша правка їх не повернула
  const p = C.parseMessage(form.text), same = p.vac === (vac || 0) && p.cash.every((x, i) => x === (cash[i] || 0));
  const text = same && form.text.trim() ? form.text : cash.map((x, i) => (x ? `${i + 1} пост ${x}\n` : '')).join('') + `Пилосос ${vac || 0}`;
  const none = !form.card.concat(form.r).some(x => x.trim()), step = form.step, keep = form;
  if (!await save([{ op: 'message', date, text, values: { cash: cash.map(x => x || 0), vac: vac || 0, card: card.map(x => x || 0), r: form.r } }])) return;
  skip(date, 'cash', false);
  day = date; view = keep.ret;
  if (step === 'cash') { form = { ...keep, text, step: 'card' }; return go('r'); }
  skip(date, 'card', none); form = null; go('l');
}
/** «Вставити»: пробуємо взяти повідомлення з буфера, інакше поле для вставки. */
async function paste() {
  if (S.msgs[day]) return openWiz('cash');
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* не дозволено: вставлять у поле */ }
  openWiz('paste');
  if (text && readMsg(text)) go('r');
}
document.addEventListener('click', async ev => {
  const b = ev.target.closest('button');
  if (!b || b.disabled || (b.closest('form') && b.type === 'submit')) return;
  const q = b.dataset;
  plus = 'plus' in q;
  if ('retry' in q) { b.disabled = true; await refresh(); if (offline) toast('Немає зв\'язку'); draw(); }
  else if ('plus' in q) { if (['feed', 'mon', 'year'].includes(view)) day = S.today; draw(); }
  else if ('close' in q) draw();
  else if ('paste' in q) paste();
  else if (q.wiz) openWiz(q.wiz);
  else if (q.step) { form.step = q.step; go('l'); }
  else if ('skip' in q) { skip(day, 'cash', true); draw(); }
  else if ('unskip' in q) { skip(day, 'cash', false); draw(); }
  else if (q.td) { const w = day; day = q.td; go(day > w ? 'r' : 'l'); }
  else if ('more' in q) { more++; draw(); }
  else if ('feed' in q) { view = 'feed'; go('l'); scrollTo(0, feedY); }
  else if (q.look) { store.set(LS.look, q.look); mon = S.today.slice(0, 7); more = 0; if (['day', 'feed', 'rcpt'].includes(back)) back = home(); draw(); }
  else if ('save' in q) form ? saveWiz() : move ? app.querySelector('form').requestSubmit() : saveEdit();
  else if ('cancel' in q) { edit = form = null; move = false; go('l'); }
  else if ('move' in q) { move = true; go('r'); }
  else if ('now' in q) { if (view === 'mon') mon = S.today.slice(0, 7); else day = S.today; draw(); }
  else if ('back' in q) { view = back; go('l'); }
  else if (q.font) { store.set(LS.font, q.font); applyFont(q.font); draw(); }
  else if (q.cur) { store.set(LS.cur, q.cur); draw(); }
  else if (q.y) { year = q.y; draw(); }
  else if ('edit' in q) { edit = {}; go('r'); }
  else if ('unmsg' in q && !('sure' in q)) { b.dataset.sure = ''; b.textContent = 'Точно видалити? Натисніть ще раз'; }
  else if ('unmsg' in q) { const date = form.date; if (await save([{ op: 'unmessage', date }], 'Зведення видалено')) { form = null; go(); } }
  else if (q.undo) save([{ op: 'set', date: day, field: q.undo, value: null }], 'Повернуто');
  else if (q.tr) save([{ op: 'untransfer', id: q.tr }], 'Повернуто');
  else if (q.adm) save([{ op: 'set', date: day, field: 'adm', value: q.adm }], 'Підтверджено');
  else if (q.bonus) save([{ op: 'bonus', month: setMon, name: q.bonus, off: !!q.off }]);
  else if ('collect' in q) { if (busy) return; busy = true; draw(); try { const r = await call({ action: 'collect' }); accept(r); toast(r.report.join(' ')); } catch (e) { toast(why(e)); } finally { busy = false; draw(); } }
  else if ('book' in q) {
    if (busy) return;
    busy = true; draw();
    try { accept(await call({ action: 'book', month: book.month })); toast('Зібрано'); } catch (e) { toast(why(e)); } finally { busy = false; draw(); }
  }
  else if ('copy' in q) {
    const text = bookText();
    if (!text) return toast(S.book.items[book.month]?.cafe ? 'Впишіть усі п\'ять сум ProCheck' : 'Спершу зберіть Checkbox');
    try { await navigator.clipboard.writeText(text); } catch { return toast('Не вдалося скопіювати. Виділіть текст вручну.'); }
    save([{ op: 'bookPosts', month: book.month, posts: bookSums() }, { op: 'bookSent', month: book.month, sent: true }], 'Скопійовано. Вставте у Viber');
  }
  else if ('pair' in q) { b.disabled = true; try { const c = (await call({ action: 'pair' })).code; dadCode = c.slice(0, 4) + '-' + c.slice(4); } catch (e) { toast(why(e)); } draw(); }
  else if (q.v) {
    if (q.v === 'book') { book = view === 'mon' && mon < S.today.slice(0, 7) && S.book ? openBook(mon) : null; back = view; }
    if (q.v === 'set' && view !== 'fonts') { back = view; setMon = view === 'mon' ? mon : S.today.slice(0, 7); }
    // повторний тап по вкладці повертає до сьогодні
    if (q.v === view) { day = S.today; mon = day.slice(0, 7); year = day.slice(0, 4); more = 0; }
    view = q.v; go(['set', 'book', 'fonts', 'dbg'].includes(q.v) && !b.closest('nav') ? 'r' : 'u');
  }
  else if (q.d) { const strip = b.closest('.strip'); if (strip) stripAt.x = strip.scrollLeft; if (view === 'feed') feedY = scrollY; const w = day, from = view; day = q.d; if (strip) draw(); else { view = dayView(); go(from === view && day < w ? 'l' : 'r'); } }
  else if (q.m) { const strip = b.closest('.strip'); if (strip) stripAt.x = strip.scrollLeft; mon = q.m; if (strip) draw(); else { view = 'mon'; go('r'); } }
});

document.addEventListener('input', ev => {
  const t = ev.target;
  if (form) {
    if (t.name === 'text') { form.text = t.value; }
    else if (t.dataset.w) { t.dataset.w === 'vac' ? form.vac = t.value : form.cash[t.dataset.w] = t.value; $('wsum').textContent = f(form.cash.reduce((a, x) => a + (num(x) || 0), num(form.vac) || 0)); }
    else if (t.dataset.c) form.card[t.dataset.c] = t.value;
    else if (t.dataset.r) form.r[t.dataset.r] = t.value.trim();
    if (form.step === 'card') nav.querySelector('[data-save]').textContent = wizBtn();
  } else if (t.dataset.b) {
    book.posts[t.dataset.b] = t.value;
    $('bookText').textContent = bookText() || 'Заповніть усі п\'ять сум.';
  } else if (edit && t.dataset.k) {
    const k = t.dataset.k;
    if (k === 'adm') { edit.adm = t.value; return; }
    const n = num(t.value);
    t.toggleAttribute('data-bad', Number.isNaN(n)); t.style.borderColor = Number.isNaN(n) ? 'var(--neg)' : '';
    if (Number.isNaN(n)) return;
    // порожньо або те саме, що порахувала автоматика: ручного виправлення немає
    const v = n === null || n === C.auto(S, day)[k] ? null : n, was = (S.over[day] || {})[k];
    if (v === (was ?? null)) delete edit[k]; else edit[k] = v;
    const x = totals(current());
    app.querySelectorAll('[data-t]').forEach(el => { el.textContent = f(x[el.dataset.t]); });
  }
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.id === 'feedMon') { mon = t.value; more = 0; go(); return; }
  if (t.id === 'bookMon') { book = openBook(t.value); draw(); return; }
  if (t.id === 'setMon') { setMon = t.value; draw(); return; }
  if (t.id === 'go' && t.value && t.value >= C.firstDay(S) && t.value <= S.today) { day = t.value; draw(); }
});

document.addEventListener('submit', async ev => {
  ev.preventDefault();
  const F = ev.target, err = F.querySelector('.err'), v = n => F.elements[n].value.trim(), kind = F.dataset.f;
  err.textContent = '';
  if (kind === 'tr') {
    const sum = num(v('a')), qty = num(v('q')) ?? 0, from = v('from'), has = C.eff(S, day)[from];
    if (!sum) { err.textContent = 'Введіть суму числом.'; return; }
    if (!Number.isInteger(qty)) { err.textContent = 'Кількість: ціле число.'; return; }
    if (sum > has) { err.textContent = `Цього дня тут лише ${f(has)} ₴.`; return; }
    if (await save([{ op: 'transfer', date: day, from, to: v('to'), sum, qty, note: v('n') }], 'Перенесено')) { move = false; go(); }
  } else if (kind === 'rate') {
    const n = num(v('v'));
    if (!(n > 1 && n < 1000)) { err.textContent = 'Введіть курс, наприклад 45,3.'; return; }
    save([{ op: 'rate', month: C.RATE_KEY, value: n }]);
  } else if (kind === 'gate') {
    if (!api) { err.textContent = 'Застосунок ще не з\'єднано з таблицею.'; return; }
    const btn = F.querySelector('button'); btn.disabled = true; btn.textContent = 'Відкриваю…';
    try { token = (await call({ action: 'redeem', code: v('c') })).token; store.set(LS.token, token); draw(); refresh(); } catch (e) { err.textContent = e.message === 'offline' ? 'Немає зв\'язку.' : why(e); btn.disabled = false; btn.textContent = 'Відкрити'; }
  }
});
document.addEventListener('cancel', () => { plus = false; }, true);
document.addEventListener('toggle', ev => { if (ev.target.matches?.('[data-days]')) daysOpen = ev.target.open; }, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
// тап по сумі виділяє її: можна одразу писати нову
document.addEventListener('focusin', ev => { if (ev.target.inputMode && ev.target.value) setTimeout(() => ev.target.select?.(), 0); });

// ───── жести ─────
/** Сусідній день, місяць або рік; false, якщо далі нікуди. */
function turn(n) {
  const first = C.firstDay(S);
  if (view === 'mon') { const m = mShift(mon, n); if (m < first.slice(0, 7) || m > S.today.slice(0, 7)) return false; mon = m; }
  else if (view === 'year') { const y = String(+year + n); if (y < first.slice(0, 4) || y > S.today.slice(0, 4)) return false; year = y; }
  else if (['day', 'rcpt', 'tasks', 'dbg'].includes(view)) { const d = C.addDays(day, n); if (d < first || d > S.today) return false; day = d; }
  else return false;
  go(n > 0 ? 'r' : 'l');
  return true;
}
const ptr = document.createElement('div');
ptr.className = 'ptr'; ptr.setAttribute('aria-hidden', 'true'); ptr.innerHTML = ic('<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>'); document.body.append(ptr);
let tch = null;
const pull = y => { ptr.style.transform = `translate(-50%, ${Math.min(y / 2, 64)}px)`; ptr.style.opacity = Math.min(1, y / 110); ptr.classList.toggle('full', y > 110); };
document.addEventListener('touchstart', ev => {
  const t = ev.touches[0];
  // край екрана лишаємо системному жесту «назад», поля й стрічки гортаються самі
  tch = S && ev.touches.length === 1 && !edit && !form && !move && !plus && t.clientX > 24 && !ev.target.closest('.strip,input,select,textarea,nav,dialog') ? { x: t.clientX, y: t.clientY, top: scrollY <= 0 } : null;
}, { passive: true });
document.addEventListener('touchmove', ev => {
  if (!tch) return;
  const dx = ev.touches[0].clientX - tch.x, dy = ev.touches[0].clientY - tch.y;
  if (tch.top && !tch.side && dy > 10 && dy > Math.abs(dx)) { tch.pull = dy; pull(dy); }
  else if (!tch.pull && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) tch.side = true;
}, { passive: true });
document.addEventListener('touchcancel', () => { tch = null; pull(0); }, { passive: true });
document.addEventListener('touchend', async ev => {
  const g = tch, t = ev.changedTouches[0]; tch = null;
  if (!g) return;
  if (g.pull > 110) { ptr.classList.add('spin'); await refresh(); ptr.classList.remove('spin'); toast(offline ? ERR.offline.split('.')[0] : 'Оновлено'); }
  if (g.pull) return pull(0);
  const dx = t.clientX - g.x, dy = t.clientY - g.y;
  if (g.side && Math.abs(dx) > 64 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
}, { passive: true });

// ───── старт ─────
applyFont(store.get(LS.font));
token = store.get(LS.token);
try { const c = JSON.parse(store.get(LS.state)); if (token && c) { accept(c); offline = false; } } catch { /* пошкоджений кеш */ }
draw();
refresh();
if ('serviceWorker' in navigator && !LOCAL) {
  const had = navigator.serviceWorker.controller; // перше встановлення перезавантаження не потребує
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !edit && !form && !move && !busy) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); }));
}
