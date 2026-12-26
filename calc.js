// Розрахунки застосунку. Правило effDay_ у скрипті таблиці таке саме; тест звіряє їх на всіх днях.
export const POSTS = [0, 1, 2, 3, 4];
export const NUM = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'vac', 'cards', 'cardsQ', 'acc', 'accQ', 'hand', 'handQ', 'cc', 'ck'];

export const load = s => ({ ...s, days: s.days || {}, over: s.over || {}, tr: s.tr || {}, bonusOff: s.bonusOff || {}, rates: s.rates || {} });

/** Один курс долара на все: вводить власник; доки не ввів, останній курс зі старої таблиці. Сервер зберігає курси за місяцями, тож беремо службовий місяць. */
export const RATE_KEY = '2000-01';
export const rate = s => s.rates[RATE_KEY] || s.rate;

/** Дані кас і повідомлень разом із перенесеннями, але без ручних виправлень. */
export function auto(s, d) {
  const b = s.days[d] || {}, e = {};
  for (const k of NUM) e[k] = b[k] || 0;
  for (const t of s.tr[d] || []) { e[t.from] -= t.sum; e[t.to] += t.sum; e[t.to + 'Q'] += t.qty; }
  return e;
}
/** Остаточні цифри дня: ручне виправлення завжди важливіше. */
export function eff(s, d) {
  const e = auto(s, d), o = s.over[d] || {};
  for (const k of NUM) if (k in o) e[k] = o[k];
  return e;
}
export const cash = e => e.p0 + e.p2 + e.p4 + e.p6 + e.p8 + e.vac;
export const card = e => e.p1 + e.p3 + e.p5 + e.p7 + e.p9;
export const wash = e => cash(e) + card(e) + e.cards + e.acc + e.hand;
export const cafe = e => e.cc + e.ck;
export const recNo = (s, d, i) => (s.over[d] || {})['r' + i] || (s.days[d] || {})['r' + i] || '';

export const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const daysIn = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
export const datesOf = m => Array.from({ length: daysIn(m) }, (_, i) => m + '-' + String(i + 1).padStart(2, '0'));

/** Дні, коли було зведення по мийці. */
export const washDays = s => Object.keys(s.days).filter(d => s.days[d].wash).sort();
export const prevWash = (s, d) => washDays(s).filter(x => x < d).pop();
export const firstDay = s => Object.keys(s.days).sort()[0] || s.today;

/**
 * Хто на зміні: ручний вибір, потім стара таблиця, інакше припущення за графіком 3 через 3.
 * sure=false означає припущення, яке треба підтвердити.
 */
export function admin(s, d) {
  const known = x => (s.over[x] || {}).adm || (s.days[x] || {}).adm;
  if (known(d)) return { name: known(d), sure: true };
  let p = d, gap = 0;
  while (gap < 60 && !known(p)) { p = addDays(p, -1); gap++; }
  if (!known(p)) return { name: '', sure: false };
  let name = known(p), run = 1;
  while (run < 3 && known(addDays(p, -run)) === name) run++;
  for (let i = 0; i < gap; i++) {
    if (run >= 3) { name = s.admins.find(a => a !== name); run = 1; } else run++;
  }
  return { name, sure: false };
}

export function month(s, m) {
  const t = { wash: 0, cafe: 0, cash: 0, card: 0, cards: 0, cardsQ: 0, hand: 0, handQ: 0, acc: 0, accQ: 0 };
  for (const d of datesOf(m)) {
    const e = eff(s, d);
    t.wash += wash(e); t.cafe += cafe(e); t.cash += cash(e); t.card += card(e);
    for (const k of ['cards', 'cardsQ', 'hand', 'handQ', 'acc', 'accQ']) t[k] += e[k];
  }
  return t;
}

export function bonus(s, m) {
  const by = Object.fromEntries(s.admins.map(n => [n, { name: n, total: 0, unsure: 0 }]));
  let none = 0;
  for (const d of datesOf(m)) {
    const c = cafe(eff(s, d));
    if (!c) continue;
    const a = admin(s, d);
    if (!by[a.name]) { none += c; continue; }
    by[a.name].total += c;
    if (!a.sure) by[a.name].unsure++;
  }
  const off = s.bonusOff[m] || [];
  const list = Object.values(by).map(x => ({ ...x, off: off.includes(x.name), sum: off.includes(x.name) ? 0 : x.total / 10 }));
  list.none = none;
  return list;
}

/** Текст бухгалтеру. posts: п'ять сум ProCheck у порядку постів. */
export function bookText(tpl, month, item, posts) {
  const n = x => { const r = Math.round(x * 100) / 100; return String(Number.isInteger(r) ? r : r.toFixed(2)).replace('.', ','); };
  const cb = (name, x) => `${name}: ${n(x.cash + x.card)} (нал ${n(x.cash)}, безнал ${n(x.card)})`;
  return [tpl.head.replace('{m}', +month.slice(5)), '', ...tpl.posts.map(p => `${p.label} - ${n(posts[p.i])}`), '', cb(tpl.cafe, item.cafe), cb(tpl.wash, item.wash)].join('\n');
}

/**
 * Повідомлення менеджера: «1 пост 1120», «Пилосос 300». Номер = порядок поста на мойці, немає рядка = 0 готівки.
 * bad: рядки, які не зрозуміли; показуємо їх, а не вгадуємо.
 */
export function parseMessage(text) {
  const r = { cash: [0, 0, 0, 0, 0], vac: 0, bad: [] }, seen = {};
  const sum = x => { const m = x.replace(/(\d)[\s\u00a0.,](?=\d{3}(\D|$))/g, '$1').match(/\d+/); return m ? +m[0] : null; };
  for (const raw of String(text || '').split(/[\n;]|,\s+/)) {
    const line = raw.trim();
    if (!line) continue;
    let key = null, n = null, m;
    if ((m = line.match(/^(?:пилосос|пылесос)\D*(.*)$/i))) { key = 'vac'; n = sum(line.replace(/^\D+/, '')); }
    else if ((m = line.match(/^№?\s*([1-5])\s*(?:-?\s*(?:й|ий|ый))?\s*пост(?!\w)\D*(.*)$/i)) || (m = line.match(/^(?:пост\s*№?|№)\s*([1-5])(?!\d)\D*(.*)$/i))) { key = +m[1] - 1; n = sum(m[2]); }
    if (key === null || n === null || seen[key]) { r.bad.push(line); continue; }
    seen[key] = true;
    if (key === 'vac') r.vac = n; else r.cash[key] = n;
  }
  return r;
}
