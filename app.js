'use strict';
/* never run inside another website's frame */
if (window.top !== window.self) throw new Error('This page cannot be shown inside another page.');
{
/* ---------- small helpers ---------- */
const $ = i => document.getElementById(i), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2 = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => iso(new Date());
const dmy = s => s ? s.split('-').reverse().join('/') : '';
const r3 = n => Math.round(n * 1000) / 1000, IN = new Intl.NumberFormat('en-IN'), num = n => IN.format(r3(+n || 0)), money = n => IN.format(Math.round(+n || 0)); /* made once: making it again for every number was most of the work of a long list */
const counting = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }), natural = (a, b) => counting.compare(String(a), String(b)), up = (a, b) => a < b ? -1 : a > b ? 1 : 0; /* up: for dates such as 2026-12-24 */
/* product codes in counting order. A size such as 3/4'' is not the number 3: it stands just before the 300 series, as in the company's own list */
const place = c => { const m = /^\s*(\d+)\s*(\/\s*\d)?/.exec(c); return !m ? Infinity : m[2] ? m[1] * 100 - 0.5 : +m[1]; };
const byCode = (a, b) => { const x = place(a), y = place(b); return x === y ? natural(a, b) : x < y ? -1 : 1; };
const has = (q, ...v) => { q = q.trim().toLowerCase(); return !q || v.some(x => String(x ?? '').toLowerCase().includes(q)); };
const sum = (a, f) => r3(a.reduce((t, x) => t + f(x), 0)), nq = i => parseFloat($(i).value);
const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let toastTimer;
function toast(t, bad) { const e = $('toast'); e.textContent = t; e.className = 'toast' + (bad ? ' bad' : ''); e.hidden = false; if (e.showPopover) { e.popover = 'manual'; if (e.matches(':popover-open')) e.hidePopover(); e.showPopover(); } clearTimeout(toastTimer); toastTimer = setTimeout(() => e.hidden = true, bad ? 7000 : 3200); }
function why(e) {
  const m = e?.message || String(e);
  if (e?.code === '23505') return 'This is already on the list.';
  if (e?.code === '23503') return 'This is used in orders or stock entries, so it cannot be deleted.';
  if (/fetch|network|load failed/i.test(m)) return 'No connection. Nothing was saved, so try again.';
  if (e?.code === '42501' || /JWT|PGRST30/i.test(m + e?.code)) return 'Your sign-in has ended. Sign in again.';
  return m;
}

/* ---------- data ---------- */
const sb = supabase.createClient(APEX.url, APEX.key), TABLES = ['marketers', 'parties', 'products', 'orders', 'deliveries', 'receives'];
const DB = Object.fromEntries(TABLES.map(t => [t, new Map()]));
let V = null, tab = 'order', ord = 'entry', inv = 'opening', repView = 'grouped', rqView = 'product', mas = 'products', dl = 'entry', user = null, backups = [], limits = {};
const run = async q => { const { data, error } = await q; if (error) throw error; return data; };
/* how many thousands of lines each list has, remembered from the last time */
let sizes = {}; try { sizes = JSON.parse(keep.get('apex_sizes')) || {}; } catch {}
async function pages(t) {
  const out = [], part = i => run(sb.from('apex_' + t).select('*').order('created_at').order('id').range(i * 1000, i * 1000 + 999));
  for (let i = 0, ask = Math.min(sizes[t] || 1, 20); ; i += ask, ask = 1) {
    const got = await Promise.all(Array.from({ length: ask }, (_, k) => part(i + k)));
    for (const [k, d] of got.entries()) { out.push(...d); if (d.length < 1000) { if (sizes[t] !== i + k + 1) { sizes[t] = i + k + 1; keep.set('apex_sizes', JSON.stringify(sizes)); } return out; } }
  }
}
let loaded = false;
let arrived = 0; /* changes that came from another phone or computer */
async function loadAll() {
  let all, n, i = 0; do { n = arrived; all = await Promise.all(TABLES.map(pages)); } while (n !== arrived && ++i < 4); /* a change that came while the lists were loading must not be lost */
  if (!user) return;
  TABLES.forEach((t, i) => DB[t] = new Map(all[i].map(r => [r.id, r]))); loaded = true; changed();
}
const put = (t, rows) => { [].concat(rows).forEach(r => DB[t].set(r.id, r)); changed(); };
const drop = (t, id) => { DB[t].delete(id); changed(); };
let pending;
function changed() { V = null; clearTimeout(pending); pending = setTimeout(render, 30); }

/* what a party ordered on one day is one order */
const billKey = (date, party) => date + '|' + party;
/* everything the screens show is worked out here, once per change */
function view() {
  if (V) return V;
  const done = new Map(), prods = new Map(), mk = [...DB.marketers.values()].sort((a, b) => natural(a.name, b.name));
  DB.deliveries.forEach(d => { let a = done.get(d.order_id); if (!a) done.set(d.order_id, a = []); a.push(d); });
  DB.products.forEach(p => prods.set(p.id, { ...p, price: +p.price, opening: +p.opening_qty, forecast: +p.forecast_qty || 0, recv: [], out: [], pend: 0 }));
  const parties = [...DB.parties.values()].map(p => ({ ...p, marketer: DB.marketers.get(p.marketer_id)?.name || '' })).sort((a, b) => natural(a.name, b.name));
  const byParty = new Map(parties.map(p => [p.id, p]));
  DB.receives.forEach(r => prods.get(r.product_id)?.recv.push(r));
  const orders = [...DB.orders.values()].sort((a, b) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0).map((o, i) => {
    const p = prods.get(o.product_id) || { code: '?', name: '?', out: [], pend: 0 }, pa = byParty.get(o.party_id) || { name: '?', marketer: '?' }, ds = done.get(o.id) || [];
    const qty = +o.qty, del = sum(ds, d => +d.qty), pend = r3(qty - del), price = +o.price, disc = +o.discount_pct, after = price * (1 - disc / 100);
    ds.forEach(d => p.out.push(d)); p.pend = r3(p.pend + pend);
    return { id: o.id, i, bill: billKey(o.order_date, o.party_id), date: o.order_date, party: pa.name, party_id: o.party_id, marketer: pa.marketer, marketer_id: pa.marketer_id, code: p.code, name: p.name, product_id: o.product_id, qty, del, pend, price, disc, after, value: pend * after, note: o.note, ds };
  });
  prods.forEach(p => p.stock = r3(p.opening + sum(p.recv, r => +r.qty) - sum(p.out, d => +d.qty)));
  const bills = new Map(); orders.forEach(o => { const b = bills.get(o.bill); if (b) b.push(o); else bills.set(o.bill, [o]); }); bills.forEach(b => b.sort((x, y) => byCode(x.code, y.code) || x.i - y.i));
  return V = { bills, marketers: mk, parties, products: [...prods.values()].sort((a, b) => byCode(a.code, b.code)), prods, orders };
}

/* ---------- search boxes with Arrow + Enter ---------- */
const combos = {}; let pressing = false;
addEventListener('pointerdown', () => { pressing = true; }, true); ['pointerup', 'pointercancel'].forEach(t => addEventListener(t, () => setTimeout(() => { pressing = false; dispatchEvent(new Event('pressdone')); }), true));
function combo(id, { items, pick, clear }) {
  const inp = $(id), ul = document.createElement('ul'); let list = [], at = 0, sel = null;
  ul.hidden = true; ul.id = id + '-list'; ul.setAttribute('role', 'listbox'); inp.after(ul); inp.autocomplete = 'off'; inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-controls', ul.id); inp.setAttribute('aria-expanded', 'false');
  const draw = () => { ul.innerHTML = list.map((x, i) => `<li role="option" data-i="${i}" aria-selected="${i === at}">${x.html || esc(x.label)}</li>`).join('') || '<li>Nothing found</li>'; ul.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); };
  const open = all => { const q = all ? '' : inp.value; list = items().filter(x => has(q, x.label)).slice(0, 80); const w = q.trim().toLowerCase(); at = Math.max(0, w ? list.findIndex(x => { const l = x.label.toLowerCase(); return l === w || l.startsWith(w + ' - '); }) : 0); /* the exact name or code comes first */ ul.classList.remove('gone'); ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); draw(); };
  const shut = () => { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  const choose = x => { sel = x; inp.value = x.label; shut(); pick?.(x); };
  /* the list stays away until something is typed, or until Arrow Down asks for all of it */
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('input', () => { if (sel) { sel = null; clear?.(); } else if (!inp.value) clear?.(); if (inp.value.trim()) open(); else shut(); });
  /* while a button is being pressed the open list only turns invisible: if it went away at once the page would move under the mouse and the press would miss the button */
  const fade = () => { ul.classList.add('gone'); addEventListener('pressdone', () => { if (ul.classList.contains('gone')) { ul.classList.remove('gone'); shut(); } }, { once: true }); };
  inp.addEventListener('blur', () => { if (pressing && !ul.hidden) fade(); else shut(); if (!sel && inp.value) { const m = items().filter(x => x.label.toLowerCase() === inp.value.trim().toLowerCase()); if (m.length === 1) choose(m[0]); } });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (ul.hidden) return open(true); if (list.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; draw(); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (!ul.hidden && list[at]) choose(list[at]); }
    else if (e.key === 'Escape' && !ul.hidden) { e.preventDefault(); shut(); }
    else if (e.key === 'Tab' && !e.shiftKey && !ul.hidden && !sel && inp.value.trim() && list[at]) choose(list[at]); /* what was typed is taken, as with Enter */
  });
  ul.addEventListener('mousedown', e => { e.preventDefault(); const li = e.target.closest('[data-i]'); if (li) choose(list[li.dataset.i]); });
  return combos[id] = { get: () => sel, set: x => { sel = x; inp.value = x ? x.label : ''; }, el: inp };
}
const mkItems = () => view().marketers.map(m => ({ id: m.id, label: m.name }));
const paItems = m => () => view().parties.filter(p => !m() || p.marketer_id === m().id).map(p => ({ id: p.id, label: p.name, html: `<b>${esc(p.name)}</b>${m() ? '' : ' ' + esc(p.marketer)}` }));
const prItems = () => view().products.map(p => ({ id: p.id, label: `${p.code} - ${p.name}`, html: `<b>${esc(p.code)}</b> - ${esc(p.name)} - ${money(p.price)}` }));

/* the discount kept with the party is written in the order by itself; it can still be changed for one order */
const partyDisc = () => +DB.parties.get(combos.oParty.get()?.id)?.discount_pct || 0, useDisc = () => { $('oDisc').value = partyDisc(); if (combos.oParty.get()) cart.forEach(x => { if (x.auto) x.disc = partyDisc(); }); drawCart(); keepCart(); orderInfo(); };
combo('oMarketer', { items: mkItems, pick: () => { combos.oParty.set(null); useDisc(); $('oParty').focus(); }, clear: () => { combos.oParty.set(null); useDisc(); } });
combo('oParty', { items: paItems(() => combos.oMarketer.get()), pick: x => { const p = DB.parties.get(x.id); if (!combos.oMarketer.get()) combos.oMarketer.set(mkItems().find(m => m.id === p.marketer_id)); useDisc(); $('oProduct').focus(); }, clear: useDisc });
combo('oProduct', { items: prItems, pick: x => { $('oPrice').value = +DB.products.get(x.id).price; orderInfo(); $('oQty').focus(); }, clear: orderInfo });
combo('dMarketer', { items: mkItems, pick: () => { combos.dParty.set(null); pendingProducts(); $('dParty').focus(); }, clear: () => { combos.dParty.set(null); pendingProducts(); } });
combo('dParty', { items: paItems(() => combos.dMarketer.get()), pick: x => { const p = DB.parties.get(x.id); if (!combos.dMarketer.get()) combos.dMarketer.set(mkItems().find(m => m.id === p.marketer_id)); pendingProducts(); draw.delivery(); $('dProduct').focus(); }, clear: () => { pendingProducts(); draw.delivery(); } });
combo('rMarketer', { items: mkItems, pick: () => { combos.rParty.set(null); draw.report(); }, clear: () => { combos.rParty.set(null); draw.report(); } });
combo('rParty', { items: paItems(() => combos.rMarketer.get()), pick: () => draw.report(), clear: () => draw.report() });
combo('hMarketer', { items: mkItems, pick: () => { combos.hParty.set(null); draw.history(); }, clear: () => { combos.hParty.set(null); draw.history(); } });
combo('hParty', { items: paItems(() => combos.hMarketer.get()), pick: () => draw.history(), clear: () => draw.history() });
combo('fgProduct', { items: prItems, pick: () => $('fgQty').focus() });
combo('pmProduct', { items: prItems, pick: () => draw.inventory(), clear: () => draw.inventory() });

/* ---------- tables ---------- */
const q2 = t => `<span class="q l">${t}</span>`, q = (n, c) => `<span class="q ${c}">${num(n)}</span>`, note = o => o.note ? `<br><span class="note">${esc(o.note)}</span>` : '';
const status = o => o.pend > 0 ? '<span class="q p">PENDING</span>' : '<span class="q g">COMPLETED</span>';
const btn = (t, act, id, c = '') => `<button type="button" class="btn xs ${c}" data-act="${act}" data-id="${esc(id)}">${t}</button>`;
const PRESS = matchMedia('(pointer:fine)').matches ? 'Double-click' : 'Press';
const at = {}; /* the marked line of the stock report, the requisition reports and the window */
function mark(id, focus, tr) {
  const box = $(id), old = box.querySelector('tr.on'); tr ||= $$('tr.line', box).find(x => x.dataset.n === at[id]) || box.querySelector('tr.line'); if (!tr) return;
  if (old) { old.classList.remove('on'); old.tabIndex = -1; old.removeAttribute('aria-current'); }
  at[id] = tr.dataset.n; tr.classList.add('on'); tr.tabIndex = 0; tr.setAttribute('aria-current', 'true'); if (focus) tr.focus({ preventScroll: true });
}
/* how many lines are drawn before SHOW MORE */
const first = k => ['report', 'rqParty', 'delivery'].includes(k) ? 40 : k.startsWith('dl:') ? 50 : 200;
/* with tap, one line is always marked, the Up and Down keys move the mark, and a line that has something to open can be pressed. tap is an action, or gives [action, id] for a line */
function table(key, cols, rows, empty, tap) {
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  const n = limits[key] || first(key), a = c => ({ c: 'c', r: 'r' }[c[1]] || '');
  return `<div class="scroll"><table><thead><tr>${cols.map(c => `<th class="${a(c)}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, n).map(r => { const t = tap && (tap.call ? tap(r) : [tap, r.id]); return `<tr${tap ? ` class="line${t ? ' tap' : ''}" tabindex="-1" data-n="${esc(r.id)}"${t ? ` data-act="${t[0]}" data-id="${esc(t[1])}"` : ''}` : ''}>${cols.map(c => `<td class="${a(c)} ${c[3] || ''}">${c[2](r)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>${rows.length > n ? `<button type="button" class="btn sm more" data-act="more" data-id="${key}">SHOW MORE (${num(rows.length - n)} left)</button>` : ''}`;
}

/* the lists of products, parties and marketers */
const pct = n => `${+(+n || 0).toFixed(4)}%`, none = '<span class="none">-</span>', small = (...a) => a.some(Boolean) ? `<small class="under">${a.filter(Boolean).map(esc).join('<br>')}</small>` : ''; /* on a phone the details stand under the name */
const masters = {
  products: { one: 'Product', many: 'Products', page: 'Edit Product', hint: 'Search Code / Name', find: r => [r.code, r.name], cols: () => [['Code', 'l', r => `<b class="code">${esc(r.code)}</b>`, 'nw'], ['Product Name', 'l', r => esc(r.name)], ['Price', 'r', r => num(r.price)]] },
  parties: { one: 'Party', many: 'Parties', page: 'Edit Customer', hint: 'Search Party / Address / Marketer', find: r => [r.name, r.address, r.marketer], cols: () => [['Party Name', 'l', r => esc(r.name) + small(r.address, r.marketer)], ['Address', 'l', r => esc(r.address) || none], ['Marketer', 'l', r => esc(r.marketer)], ['Discount', 'c', r => `<span class="q ${+r.discount_pct ? 'a' : 'l'}">${pct(r.discount_pct)}</span>`]] },
  marketers: { one: 'Marketer', many: 'Marketers', page: 'Edit Marketer', hint: 'Search Marketer / Designation / Area', find: r => [r.name, r.designation, r.area], cols: v => { const n = new Map(); v.parties.forEach(p => n.set(p.marketer_id, (n.get(p.marketer_id) || 0) + 1)); return [['Marketer Name', 'l', r => esc(r.name) + small(r.designation, r.area)], ['Designation', 'l', r => esc(r.designation) || none], ['Area', 'l', r => esc(r.area) || none], ['Parties', 'c', r => q(n.get(r.id) || 0, 'l')]]; } }
};

const masterRows = () => view()[mas].filter(r => has($('maSearch').value, ...masters[mas].find(r)));

/* ---------- filters: the same rows feed the screen, Excel and PDF ---------- */
const pick = (m, p) => o => (!combos[m].get() || o.marketer_id === combos[m].get().id) && (!combos[p].get() || o.party_id === combos[p].get().id);
/* the first and last day of the chosen period of the product report; '' is no limit */
function period() {
  const t = today(), [y, m, d] = t.split('-').map(Number), day = (a, b, x) => new Date(Date.UTC(a, b, x)).toISOString().slice(0, 10), last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return { today: [t, t], week: [day(y, m - 1, d - 6), t], month: [day(y, m - 2, Math.min(d, last) + 1), t], this: [day(y, m - 1, 1), t], prev: [day(y, m - 2, 1), day(y, m - 1, 0)], year: [day(y, 0, 1), t], all: ['', ''], own: [$('pmFrom').value, $('pmTo').value] }[$('pmPeriod').value];
}
const monthName = k => new Date(k + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const rqModes = { product: 'all', party: 'only' }, rqOrders = () => { const a = $('rqFrom').value, b = $('rqTo').value; return view().orders.filter(o => o.pend > 0 && (!a || o.date >= a) && (!b || o.date <= b)); };
/* the forecast is an extra quantity of each product that the user sets. It counts like one more pending order, never like stock */
const FC = 'forecast', withFc = () => $('rqFc').value === 'with';
/* stock below zero belongs to no party (only a restored old backup can hold it), so it is shown on its own */
const rqBelow = () => $('rqSearch').value.trim() ? 0 : sum(view().products, p => Math.max(0, -p.stock));
/* From and To over a list: an empty one sets no limit */
const within = (f, t, d) => (!$(f).value || d >= $(f).value) && (!$(t).value || !!d && d <= $(t).value);
const rowsOf = {
  orders() {
    const own = $('oeDate').value === 'range', a = own ? $('oeFrom').value : '', b = own ? $('oeTo').value : '', mk = $('oeMarketer').value, s = $('oeSearch').value;
    const by = { new: (x, y) => y.i - x.i, old: (x, y) => x.i - y.i, party: (x, y) => natural(x.party, y.party) || y.i - x.i, qty: (x, y) => y.pend - x.pend, value: (x, y) => y.value - x.value }[$('oeSort').value];
    return view().orders.filter(o => o.pend > 0 && (!mk || o.marketer_id === mk) && (!a || o.date >= a) && (!b || o.date <= b) && has(s, o.party, o.code, o.name, o.marketer)).sort(by);
  },
  /* The dates are the order dates. In Completed Delivery they are the dates on which the products were completed, and in Edit Delivery those of any delivery.
     Product by product: what is fully delivered is in Completed Delivery at once, the rest of the same order stays in Pending Delivery */
  delivery: () => view().orders.filter(o => (dl === 'edit' || o.pend > 0 === (dl !== 'completed')) && (dl === 'edit' ? !$('dlFrom').value && !$('dlTo').value || o.ds.some(d => within('dlFrom', 'dlTo', d.delivery_date)) : within('dlFrom', 'dlTo', dl === 'completed' ? last([o]) : o.date)) && has($('dlSearch').value, o.party, o.marketer, o.code, o.name)).reverse(),
  report: () => view().orders.filter(o => o.pend > 0 && within('rFrom', 'rTo', o.date) && pick('rMarketer', 'rParty')(o)),
  history: () => view().orders.filter(o => within('hFrom', 'hTo', o.date) && pick('hMarketer', 'hParty')(o)).sort((a, b) => up(b.date, a.date) || b.i - a.i),
  receive() { const a = $('fgFrom').value, b = $('fgTo').value; return received().filter(r => (!a || r.receive_date >= a) && (!b || r.receive_date <= b) && has($('fgSearch').value, r.code, r.name, r.voucher_no)); },
  requisition(s = $('rqSearch').value) {
    const ord = new Map(); rqOrders().forEach(o => ord.set(o.product_id, r3((ord.get(o.product_id) || 0) + o.pend)));
    return view().products.filter(p => has(s, p.code, p.name)).map(p => { const t = ord.get(p.id) || 0; return { ...p, order: t, req: r3(Math.max(0, t + (withFc() ? p.forecast : 0) - p.stock)) }; }).filter(p => $('rqMode').value === 'all' || p.req > 0);
  },
  /* the same shortage, party by party: the stock goes to the oldest pending order first, so both views add up to the same number. What is left of it goes to the forecast, which stands after the parties as a group of its own */
  partyRequisition(s = $('rqSearch').value) {
    const left = new Map(), g = new Map(), all = $('rqMode').value === 'all';
    rqOrders().sort((x, y) => up(x.date, y.date) || x.i - y.i).forEach(o => {
      const have = left.get(o.product_id) ?? (view().prods.get(o.product_id)?.stock || 0), from = Math.max(0, Math.min(o.pend, have)); left.set(o.product_id, r3(have - from));
      const p = g.get(o.party_id) || g.set(o.party_id, { id: o.party_id, marketer_id: o.marketer_id, marketer: o.marketer, party: o.party, items: new Map(), short: [] }).get(o.party_id), x = p.items.get(o.product_id) || p.items.set(o.product_id, { id: o.product_id, code: o.code, name: o.name, order: 0, from: 0, req: 0 }).get(o.product_id);
      x.order = r3(x.order + o.pend); x.from = r3(x.from + from); x.req = r3(x.order - x.from); if (o.pend > from) p.short.push(o);
    });
    const fc = withFc() ? view().products.filter(p => p.forecast > 0) : [];
    if (fc.length) g.set(FC, { id: FC, marketer_id: FC, marketer: 'Forecast', party: 'Forecast', short: [], items: new Map(fc.map(p => { const from = Math.max(0, Math.min(p.forecast, left.get(p.id) ?? p.stock)); return [p.id, { id: p.id, code: p.code, name: p.name, order: p.forecast, from, req: r3(p.forecast - from) }]; })) });
    return [...g.values()].map(p => { const every = [...p.items.values()].filter(x => all || x.req > 0), rows = every.filter(x => has(s, p.party, p.marketer, x.code, x.name)).sort((x, y) => byCode(x.code, y.code)); return { ...p, rows, all: every.length, order: sum(rows, x => x.order), from: sum(rows, x => x.from), req: sum(rows, x => x.req) }; }).filter(p => p.rows.length).sort((x, y) => (x.id === FC) - (y.id === FC) || natural(x.marketer, y.marketer) || natural(x.party, y.party));
  },
  movement() {
    const [a, b] = period(), end = b || '9999', monthly = $('pmBy').value === 'month', chosen = combos.pmProduct.get(), one = chosen && view().prods.get(chosen.id);
    const work = p => {
      const before = (l, k) => a ? sum(l.filter(x => x[k] < a), x => +x.qty) : 0, opening = r3(p.opening + before(p.recv, 'receive_date') - before(p.out, 'delivery_date')), g = new Map();
      const add = (l, k, to) => l.forEach(x => { if (x[k] < a || x[k] > end) return; const key = monthly ? x[k].slice(0, 7) : x[k], r = g.get(key) || g.set(key, { key, receive: 0, sold: 0 }).get(key); r[to] = r3(r[to] + +x.qty); });
      add(p.recv, 'receive_date', 'receive'); add(p.out, 'delivery_date', 'sold');
      let stock = opening; const rows = [...g.values()].sort((x, y) => x.key < y.key ? -1 : 1).map(r => ({ ...r, stock: stock = r3(stock + r.receive - r.sold) }));
      return { id: p.id, code: p.code, name: p.name, opening, receive: sum(rows, r => r.receive), sold: sum(rows, r => r.sold), closing: stock, rows };
    };
    const list = (one ? [one] : view().products).map(work), t = k => sum(list, x => x[k]);
    return { a, b, monthly, one: one ? list[0] : null, list: list.filter(x => x.rows.length), opening: t('opening'), receive: t('receive'), sold: t('sold'), closing: t('closing'), dates: a || b ? `${a === b ? dmy(a) : `${dmy(a) || 'Start'} to ${dmy(b) || 'now'}`}` : 'All dates' };
  },
  stock() {
    const b = $('stTo').value || '9999'; /* the stock at the end of the To date. Opening, receives and sales are in the window of the product */
    return view().products.filter(p => has($('stSearch').value, p.code, p.name)).map((p, i) => ({ ...p, sl: i + 1, closing: r3(p.opening + sum(p.recv.filter(r => r.receive_date <= b), r => +r.qty) - sum(p.out.filter(d => d.delivery_date <= b), d => +d.qty)) }));
  }
};
/* finish goods: everything received on one date under one voucher number is one line of the list. Inside it the products stand as they were entered: the first one on top, the last one at the bottom */
const voucherKey = r => r.receive_date + '|' + r.voucher_no.trim().toLowerCase();
const received = () => [...DB.receives.values()].map(r => ({ ...r, qty: +r.qty, key: voucherKey(r), code: DB.products.get(r.product_id)?.code || '?', name: DB.products.get(r.product_id)?.name || '?' }));
const vouchers = rows => { const g = new Map(), all = new Map(); DB.receives.forEach(r => { const k = voucherKey(r); all.set(k, (all.get(k) || 0) + 1); }); rows.forEach(r => { const v = g.get(r.key); if (v) v.rows.push(r); else g.set(r.key, { key: r.key, date: r.receive_date, no: r.voucher_no.trim() || '-', all: all.get(r.key), rows: [r] }); }); g.forEach(v => { v.rows.sort((a, b) => up(a.created_at, b.created_at) || byCode(a.code, b.code)); v.qty = sum(v.rows, x => x.qty); }); return [...g.values()].sort((a, b) => up(b.date, a.date) || natural(b.no, a.no)); };
const groups = rows => { const g = new Map(); rows.forEach(o => { const k = o.party_id; (g.get(k) || g.set(k, { marketer: o.marketer, party: o.party, rows: [] }).get(k)).rows.push(o); }); return [...g.values()].map(x => ({ ...x, qty: sum(x.rows, o => o.pend), value: x.rows.reduce((t, o) => t + o.value, 0) })).sort((a, b) => natural(a.marketer, b.marketer) || natural(a.party, b.party)); };
/* the parties of the pending report under their marketer */
const sellers = g => { const m = new Map(); g.forEach(x => { const k = x.rows[0].marketer_id, s = m.get(k); if (s) s.list.push(x); else m.set(k, { marketer: x.marketer, list: [x] }); }); return [...m.values()].map(s => ({ ...s, qty: sum(s.list, x => x.qty), value: val(s.list) })); };
const deliveries = () => sellers(bills(rowsOf.delivery())).map(m => ({ ...m, id: m.list[0].rows[0].marketer_id, del: sum(m.list, b => b.del), pend: sum(m.list, b => b.pend), list: m.list.sort((a, b) => up(b.date, a.date)) })).sort((a, b) => natural(a.marketer, b.marketer));
const market = rows => { const g = new Map(); rows.forEach(o => { const x = g.get(o.product_id) || g.set(o.product_id, { code: o.code, name: o.name, qty: 0, value: 0, parties: new Set() }).get(o.product_id); x.qty = r3(x.qty + o.pend); x.value += o.value; x.parties.add(o.party_id); }); return [...g.values()].sort((a, b) => byCode(a.code, b.code)); };
/* money is always shown in the same three steps: the gross amount, the discount, and what is left. The discount is the difference of the two shown numbers, so the three always add up. With different discounts in one list the percent is the average of the money */
const amounts = (rows, n = o => o.pend) => { const gross = rows.reduce((t, o) => t + n(o) * o.price, 0), net = rows.reduce((t, o) => t + n(o) * o.price * (1 - o.disc / 100), 0), g = Math.round(gross), v = Math.round(net); return { gross: g, off: g - v, net: v, pct: gross ? +((1 - net / gross) * 100).toFixed(2) + '%' : '0%' }; };
const counts = (...l) => `<div class="counts">${l.map(([t, v]) => `<span>${t}: ${v}</span>`).join('')}</div>`;
const ledger = a => `<div class="sumup"><span>Gross<i> Amount</i>: <b>${money(a.gross)}</b></span><span class="off">Disc<i>ount</i> ${a.pct}: <b>${a.off ? '\u2212 ' : ''}${money(a.off)}</b></span><span class="net">Grand Total: <b>${money(a.net)}</b></span></div>`;
const val = rows => rows.reduce((t, o) => t + o.value, 0);
/* the order and delivery lists: one line for each order, with all its products inside */
const last = rows => rows.flatMap(o => o.ds.map(d => d.delivery_date)).sort().at(-1);
const bills = rows => { const g = new Map(); rows.forEach(o => { const b = g.get(o.bill); if (b) b.push(o); else g.set(o.bill, [o]); }); return [...g].map(([key, rows]) => ({ key, rows, all: view().bills.get(key).length, date: rows[0].date, party: rows[0].party, marketer: rows[0].marketer, qty: sum(rows, o => o.qty), del: sum(rows, o => o.del), pend: sum(rows, o => o.pend), value: val(rows), last: last(rows) })); };
/* the order list in the order chosen on the page */
const orderBills = () => { const g = bills(rowsOf.orders()), by = $('oeSort').value; if (by === 'qty') g.sort((x, y) => y.pend - x.pend); if (by === 'value') g.sort((x, y) => y.value - x.value); return g; };
const items = b => b.rows.length === b.all ? num(b.all) : `${num(b.rows.length)} of ${num(b.all)}`, many = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;
const notes = b => { const n = [...new Set(b.rows.map(o => o.note).filter(Boolean))]; return n.length === 1 ? note({ note: n[0] }) : n.length ? note({ note: n.length + ' notes' }) : ''; };
const who1 = b => `${esc(b.party)}${notes(b)}<small class="under lines"><span>${dmy(b.date)}</span><span>${esc(b.marketer)}</span><span>Products: ${items(b)}</span></small>`; /* for narrow screens */
/* order history: what one party ordered on all dates */
const tally = rows => { const done = rows.filter(o => o.pend <= 0).length; return { n: rows.length, done, open: rows.length - done, qty: sum(rows, o => o.qty), del: sum(rows, o => o.del), pend: sum(rows, o => o.pend) }; };
const newest = (a, b) => up(b.date, a.date) || byCode(a.code, b.code) || a.i - b.i;
const histories = rows => { const g = new Map(); rows.forEach(o => { const b = g.get(o.party_id); if (b) b.push(o); else g.set(o.party_id, [o]); }); return [...g].map(([id, rows]) => ({ id, party: rows[0].party, marketer: rows[0].marketer, rows: rows.sort(newest), ...tally(rows) })).sort((a, b) => natural(a.marketer, b.marketer) || natural(a.party, b.party)); };
const states = x => `<div class="states">${x.done ? `<span class="q g">${num(x.done)} COMPLETED</span>` : ''}${x.open ? `<span class="q p">${num(x.open)} PENDING</span>` : ''}</div>`;
/* a window that opens from a list with dates shows the same dates */
const datedInfo = (f, t) => $(f).value || $(t).value ? [['Order Dates', span($(f).value, $(t).value)]] : [];
const tiles = x => [['Order Qty', num(x.qty), ''], ['Delivered', num(x.del), 'in'], ['Pending', num(x.pend), x.pend > 0 ? 'bad' : ''], ['Completed Products', `${num(x.done)} of ${num(x.n)}`, 'now']].map(([t, v, c]) => `<div class="tile ${c}"><small>${t}</small><b>${v}</b></div>`).join('');
function historyWin() {
  const rows = view().orders.filter(o => o.party_id === win.key && within('hFrom', 'hTo', o.date)).sort(newest); if (!rows.length) return false; const x = tally(rows);
  $('winTitle').textContent = rows[0].party; $('winInfo').innerHTML = [['Marketer', rows[0].marketer], ['Orders', num(new Set(rows.map(o => o.bill)).size)], ['Products', num(x.n)], ['Last Delivery', dmy(last(rows)) || '-'], ...datedInfo('hFrom', 'hTo')].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('') + states(x);
  $('winTiles').innerHTML = tiles(x); $('winTotal').hidden = true;
  $('winTable').innerHTML = table('win', [['Order Date', 'l', o => dmy(o.date), 'nw'], ['Code', 'l', o => `<span class="code">${esc(o.code)}</span>`, 'nw'], ['Product Name', 'l', o => `${esc(o.name)}${note(o)}<small class="under">${dmy(o.date)}<br>Order ${num(o.qty)}<br>Delivered ${num(o.del)}</small>`], ['Order Qty', 'c', o => q(o.qty, 't')], ['Delivered', 'c', o => q(o.del, 'l')], ['Pending', 'c', o => q(o.pend, o.pend > 0 ? 'p' : 'l')], ['Last Delivery', 'c', o => dmy(last([o])) || none, 'nw'], ['Status', 'c', status]], rows, '');
  return true;
}
/* everything that is pending for one party, in the dates of the page */
function pendingWin() {
  const [g] = groups(view().orders.filter(o => o.pend > 0 && o.party_id === win.key && within('rFrom', 'rTo', o.date))); if (!g) return false;
  $('winTitle').textContent = g.party; $('winTiles').innerHTML = ''; $('winTotal').hidden = false;
  $('winInfo').innerHTML = [['Marketer', g.marketer], ['Orders', num(new Set(g.rows.map(o => o.bill)).size)], ['Products', num(g.rows.length)], ...datedInfo('rFrom', 'rTo')].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('');
  $('winTable').innerHTML = table('win', [['Date', 'l', o => dmy(o.date), 'nw'], ['Code', 'l', o => `<span class="code">${esc(o.code)}</span>`, 'nw'], ['Name', 'l', o => `${esc(o.name)}${note(o)}<small class="under">${dmy(o.date)}<br>Price ${num(o.price)}<br>Disc ${num(o.disc)}%<br>After Disc ${money(o.after)}</small>`], ['Order Qty', 'c', o => q(o.pend, 'p')], ['Price', 'c', o => num(o.price)], ['Disc %', 'c', o => num(o.disc) + '%'], ['After Disc', 'c', o => money(o.after)], ['Total', 'r', o => `<b>${money(o.value)}</b>`]], g.rows, '');
  $('winTotal').innerHTML = counts(['Pending Qty', num(g.qty)]) + ledger(amounts(g.rows)); return true;
}
/* the whole life of one product: every receive and every sale from the start until now, with the stock after each. The dates of the page do not count here */
function stockWin() {
  const p = view().prods.get(win.key); if (!p) return false; let stock = p.opening;
  const all = [...p.recv.map(r => ({ id: r.id, date: r.receive_date, at: r.created_at, in: +r.qty, no: r.voucher_no.trim() || '-' })), ...view().orders.filter(o => o.product_id === p.id).flatMap(o => o.ds.map(d => ({ id: d.id, date: d.delivery_date, at: d.created_at, out: +d.qty, o })))]
    .sort((a, b) => up(a.date, b.date) || !!a.out - !!b.out || String(a.at).localeCompare(String(b.at))); /* on one day the goods come in first */
  all.forEach(x => { x.stock = stock = r3(stock + (x.in || 0) - (x.out || 0)); });
  const came = all.filter(x => x.in), sold = all.filter(x => x.out), dash = x => x || none;
  $('winTitle').textContent = `${p.code} - ${p.name}`; $('winTotal').hidden = true;
  $('winInfo').innerHTML = [['Period', all.length ? `${dmy(all[0].date)} to ${dmy(all.at(-1).date)}` : '-'], ['Received', many(came.length, 'time')], ['Sales', many(sold.length, 'time')]].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('') + (all.length ? `<div class="tip">${PRESS} a line to see its voucher or bill</div>` : '');
  $('winTiles').innerHTML = [['Opening Stock', p.opening, ''], ['Total Received', sum(came, x => x.in), 'in'], ['Total Sales', sum(sold, x => x.out), 'out'], ['Closing Stock', p.stock, 'now']].map(([t, n, c]) => `<div class="tile ${c}"><small>${t}</small><b>${num(n)}</b></div>`).join('');
  $('winTable').innerHTML = table('win', [['Date', 'l', x => dash(dmy(x.date)), 'nw'], ['Details', 'l', x => `<small class="under">${dmy(x.date)}</small>${x.first ? '<b>Opening Stock</b>' : x.in ? `<b>Received</b><small class="what">Voucher No: <span class="goto">${esc(x.no)}</span></small>` : `<b>Sales</b><small class="what"><span class="goto">${esc(x.o.party)}</span><br>Marketer: ${esc(x.o.marketer)}<br>Order Date: ${dmy(x.o.date)}</small>`}`], ['Received', 'c', x => x.in ? q(x.in, 'g') : none], ['Sales', 'c', x => x.out ? q(x.out, 'a') : none], ['Closing Stock', 'c', x => q(x.stock, x.stock > 0 ? 't' : 'p')]], [{ id: 'first', first: true, stock: p.opening }, ...all], '', x => x.out ? ['viewBill', x.o.id] : x.in && ['viewSlip', x.id]);
  return true;
}
/* the bill of one sale: every product of that order, with what was sold of each. Only to look at */
function billWin() {
  const [b] = bills(view().bills.get(win.key) || []); if (!b) return false; const worth = o => o.del * o.after, disc = o => num(o.disc) + '%';
  $('winTitle').textContent = `Sales Bill: ${b.party}`; $('winTiles').innerHTML = ''; $('winTotal').hidden = false;
  $('winInfo').innerHTML = [['Order Date', dmy(b.date)], ['Marketer', b.marketer], ['Products', num(b.all)]].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('') + `<div>${status(b)}</div>`;
  $('winTable').innerHTML = table('win', [['Code', 'l', o => `<span class="code">${esc(o.code)}</span>`, 'nw'], ['Product Name', 'l', o => `${esc(o.name)}${note(o)}${[...o.ds].sort((x, y) => up(x.delivery_date, y.delivery_date)).map(d => `<small class="what">Sales ${dmy(d.delivery_date)}: ${num(d.qty)} pcs</small>`).join('')}<small class="under">Order ${num(o.qty)}<br>Pending ${num(o.pend)}<br>Price ${num(o.price)}<br>Disc ${disc(o)}</small>`], ['Order Qty', 'c', o => q(o.qty, 'l')], ['Sales', 'c', o => q(o.del, 'a')], ['Pending', 'c', o => q(o.pend, o.pend > 0 ? 'p' : 'l')], ['Price', 'c', o => num(o.price)], ['Disc %', 'c', disc], ['After Disc', 'c', o => money(o.after)], ['Sales Value', 'r', o => `<b>${money(worth(o))}</b>`]], b.rows, '', () => null);
  $('winTotal').innerHTML = counts(['Order Qty', num(b.qty)], ['Sales', num(b.del)], ['Pending', num(b.pend)]) + ledger(amounts(b.rows, o => o.del)); return true;
}
/* what one party is short of. The dates and the choice on the page count here too, the search does not */
const requisitionOf = id => rowsOf.partyRequisition('').find(x => x.id === id);
function requisitionWin() {
  const x = requisitionOf(win.key); if (!x) return false;
  $('winTitle').textContent = x.party; $('winTiles').innerHTML = ''; $('winTotal').hidden = false;
  const want = x.id === FC ? 'Forecast' : 'Pending Order';
  $('winInfo').innerHTML = [...(x.id === FC ? [] : [['Marketer', x.marketer]]), ['Products', num(x.all)]].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('');
  $('winTable').innerHTML = table('win', [['Code', 'l', p => `<span class="code">${esc(p.code)}</span>`, 'nw'], ['Product Name', 'l', p => `${esc(p.name)}<small class="under">${x.id === FC ? 'Forecast' : 'Pending'} ${num(p.order)}<br>From Stock ${num(p.from)}</small>`], [want, 'c', p => q(p.order, 'a')], ['From Stock', 'c', p => q(p.from, 'l')], ['Requisition', 'c', p => q(p.req, p.req > 0 ? 'p' : 'l')]], x.rows, '', () => null);
  $('winTotal').innerHTML = `<span>${want}: ${num(x.order)}</span><span>From Stock: ${num(x.from)}</span><span>Total Requisition: <b>${num(x.req)}</b></span>`; return true;
}
/* the pending orders behind the Total Order of one product, marketer by marketer. The dates on the page count here too, so the sum is the number on the page */
function needsWin() {
  const p = view().prods.get(win.key); if (!p) return false;
  const rows = bills(rqOrders().filter(o => o.product_id === p.id)).sort((a, b) => natural(a.marketer, b.marketer) || natural(a.party, b.party) || up(a.date, b.date)).map(b => ({ ...b, id: b.key })), t = sum(rows, b => b.pend), from = $('rqFrom').value, to = $('rqTo').value;
  $('winTitle').textContent = `${p.code} - ${p.name}`; $('winTotal').hidden = !rows.length;
  $('winInfo').innerHTML = [['Orders', num(rows.length)], ['Parties', num(new Set(rows.map(b => b.rows[0].party_id)).size)], ...(from || to ? [['Order Date', `${dmy(from) || 'Start'} to ${dmy(to) || 'now'}`]] : [])].map(([a, b]) => `<div><small>${a}</small><b>${esc(b)}</b></div>`).join('');
  $('winTiles').innerHTML = [['Current Stock', p.stock, ''], ['Total Order', t, 'out'], ...(withFc() ? [['Forecast', p.forecast, 'out']] : []), ['Total Requisition', r3(Math.max(0, t + (withFc() ? p.forecast : 0) - p.stock)), 'now']].map(([a, n, c]) => `<div class="tile ${c}"><small>${a}</small><b>${num(n)}</b></div>`).join('');
  $('winTable').innerHTML = table('win', [['Marketer', 'l', b => esc(b.marketer)], ['Party Name', 'l', b => `${esc(b.party)}<small class="under">${esc(b.marketer)}<br>Date ${dmy(b.date)}<br>Order ${num(b.qty)}<br>Delivered ${num(b.del)}</small>`], ['Order Date', 'l', b => dmy(b.date), 'nw'], ['Order Qty', 'c', b => q(b.qty, 't')], ['Delivered', 'c', b => q(b.del, 'l')], ['Pending', 'c', b => q(b.pend, 'p')], ['Action', 'c', b => btn('VIEW', 'viewNeed', b.key)]], rows, 'No pending orders for this product.', b => ['viewNeed', b.key]);
  $('winTotal').innerHTML = `<span>Order Qty: ${num(sum(rows, b => b.qty))}</span><span>Delivered: ${num(sum(rows, b => b.del))}</span><span>Total Order (pending): <b>${num(t)}</b></span>`; return true;
}
/* everything that was received under one voucher. Opened from a product (slip) it is only to look at */
function voucherWin() {
  const slip = win.kind === 'slip';
  const [v] = vouchers(received().filter(r => r.key === win.key)); if (!v) return false;
  $('winTitle').textContent = `Voucher No: ${v.no}`; $('winTiles').innerHTML = ''; $('winTotal').hidden = false;
  $('winInfo').innerHTML = [['Receive Date', dmy(v.date)], ['Products', num(v.all)]].map(([t, x]) => `<div><small>${t}</small><b>${esc(x)}</b></div>`).join('');
  $('winTable').innerHTML = table('win', [['Code', 'l', x => `<span class="code">${esc(x.code)}</span>`, 'nw'], ['Product Name', 'l', x => esc(x.name)], [slip ? 'Received' : 'Qty', 'c', x => q(x.qty, slip ? 'g' : 't')], ...(slip ? [] : [['Action', 'c', x => `<div class="row">${btn('EDIT', 'editReceive', x.id)}${btn('X', 'delReceive', x.id, 'red')}</div>`]])], v.rows, '', slip && (() => null));
  $('winTotal').innerHTML = `<span>Total Qty: <b>${num(v.qty)}</b></span>`; return true;
}
/* Pending Delivery of the Entry Manager: all products of one order that are still to deliver, each with a box for what goes out now. The boxes start with everything that is pending, so one press delivers the whole order. A box that the stock is too small for is red from the start.
   A box that was not changed follows the pending quantity, also when another computer changes it. What was typed stays */
function openDeliver(key) { win = { kind: 'deliver', key, qty: new Map(), own: new Set(), ids: new Map() }; limits.win = Infinity; $('fWin').querySelector('.err').textContent = ''; drawWin(); if (win && !finger) $('winTable').querySelector('[data-dq]')?.focus(); }
const toDeliver = () => (view().bills.get(win.key) || []).filter(o => o.pend > 0), boxQty = o => Number(win.qty.get(o.id)) || 0;
function deliverWin() {
  const rows = toDeliver(); if (!rows.length) return false; const [b] = bills(rows), some = rows.some(o => o.del > 0), stock = o => view().prods.get(o.product_id)?.stock || 0;
  rows.forEach(o => { if (!win.own.has(o.id)) win.qty.set(o.id, String(o.pend)); });
  $('winTitle').textContent = b.party; $('winTiles').innerHTML = ''; $('winTotal').hidden = false; $('winTable').dataset.part = some;
  $('winInfo').innerHTML = [['Order Date', dmy(b.date)], ['Marketer', b.marketer], ['Products', items(b)], ...(b.last ? [['Last Delivery', dmy(b.last)]] : [])].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('');
  const html = table('win', [['Code', 'l', o => `<span class="code">${esc(o.code)}</span>`, 'nw'], ['Product Name', 'l', o => `${esc(o.name)}${note(o)}<small class="under">Stock ${num(stock(o))}${some ? `<br>Order ${num(o.qty)}<br>Delivered ${num(o.del)}` : ''}</small>`], ['Stock', 'c', o => q(stock(o), stock(o) < o.pend ? 'p' : 'l')], ['Order Qty', 'c', o => q(o.qty, 't')], ...(some ? [['Delivered', 'c', o => q(o.del, 'l')], ['Pending', 'c', o => q(o.pend, 'p')]] : []), ['Delivery Qty', 'c', o => `<input class="in" type="number" inputmode="decimal" min="0" step="any" data-dq="${esc(o.id)}" aria-label="Delivery Qty of ${esc(o.code)}">`]], rows, '');
  if (html !== win.html) { const was = document.activeElement.dataset.dq; win.html = html; $('winTable').innerHTML = html; if (was) $$('[data-dq]', $('winTable')).find(x => x.dataset.dq === was)?.focus(); } /* not drawn again under the fingers */
  $$('[data-dq]', $('winTable')).forEach(x => { const v = win.qty.get(x.dataset.dq); if (x.value !== v && !x.validity.badInput) x.value = v; }); deliverSum(); return true;
}
/* the boxes that cannot be saved as they are: [the line, the reason] for each */
function deliverWrong(rows) {
  const out = new Map();
  return rows.map(o => {
    const n = boxQty(o), box = $$('[data-dq]', $('winTable')).find(x => x.dataset.dq === o.id), all = r3((out.get(o.product_id) || 0) + n), have = view().prods.get(o.product_id)?.stock || 0; out.set(o.product_id, all);
    if (box?.validity.badInput || n < 0) return [o, `Enter the delivery quantity of ${o.code}. Enter 0 if it is not delivered now.`];
    if (n > o.pend) return [o, `Only ${num(o.pend)} pcs of ${o.code} are pending.`];
    if (n > 0 && all > have) return [o, have > 0 ? `Only ${num(have)} pcs of ${o.code} are in stock.` : `${o.code} is not in stock. Enter 0.`];
  }).filter(Boolean);
}
function deliverSum() {
  const rows = toDeliver(), now = sum(rows, boxQty), all = sum(rows, o => o.pend), bad = new Set(deliverWrong(rows).map(([o]) => o.id));
  $$('[data-dq]', $('winTable')).forEach(x => x.classList.toggle('bad', bad.has(x.dataset.dq)));
  $('winTotal').innerHTML = `<span>Pending Qty: ${num(all)}</span><span>Delivery Now: <b>${num(now)}</b></span><span>Left After: ${num(Math.max(0, all - now))}</span>`;
}
/* the window of one order stays open while its products are changed, and shows every change */
let win = null;
function drawWin() {
  if (!win) return; const d = $('win'), y = win.y ?? (d.querySelector('.scroll')?.scrollTop || 0), focus = win.y !== undefined || !d.open || $('winTable').contains(document.activeElement), show = () => { if (!d.open) d.showModal(); const s = d.querySelector('.scroll'); if (s) s.scrollTop = y; mark('winTable', focus); }; win.y = undefined; $('winTable').dataset.kind = win.kind; $('fWin').hidden = $('wDateBox').hidden = win.kind !== 'deliver';
  if (win.kind === 'deliver') return deliverWin() ? show() : shutWin();
  if (win.kind === 'history') return historyWin() ? show() : shutWin();
  if (win.kind === 'pending') return pendingWin() ? show() : shutWin();
  if (win.kind === 'stock') return stockWin() ? show() : shutWin();
  if (win.kind === 'bill') return billWin() ? show() : backWin();
  if (win.kind === 'slip') return voucherWin() ? show() : backWin();
  if (win.kind === 'requisition') return requisitionWin() ? show() : shutWin();
  if (win.kind === 'needs') return needsWin() ? show() : shutWin();
  if (win.kind === 'receive') return voucherWin() ? show() : shutWin();
  const all = view().bills.get(win.key)?.filter(o => win.kind === 'order' || win.edit || o.pend > 0 === win.pend), acts = f => win.edit ? [['Action', 'c', f]] : []; /* only the pages of the Edit Manager can change something */ if (!all?.length) return backWin(); $('winTiles').innerHTML = ''; $('winTotal').hidden = false;
  const [b] = bills(all), order = win.kind === 'order', code = ['Code', 'l', o => `<span class="code">${esc(o.code)}</span>`, 'nw'];
  const name = more => ['Product Name', 'l', o => `${esc(o.name)}${order ? note(o) : ''}<small class="under">${more(o)}</small>`], qty = [['Order Qty', 'c', o => q(o.qty, 't')], [order ? 'Delivered' : 'Del Qty', 'c', o => q(o.del, 'l')], [order ? 'Pending' : 'Pend Qty', 'c', o => q(o.pend, o.pend > 0 ? 'p' : 'l')]], short = o => `Order ${num(o.qty)}<br>Delivered ${num(o.del)}`;
  $('winTitle').textContent = b.party; $('winInfo').innerHTML = [['Order Date', dmy(b.date)], ['Marketer', b.marketer], ['Products', items(b)], ...(order ? [] : [['Last Delivery', dmy(b.last) || '-']])].map(([t, v]) => `<div><small>${t}</small><b>${esc(v)}</b></div>`).join('') + (order ? win.edit ? btn('EDIT PARTY / DATE', 'editBill', win.key) : '' : `<div>${status(b)}</div>`);
  $('winTable').innerHTML = table('win', order
    ? [code, name(o => `${short(o)}<br>Price ${num(o.price)}<br>Disc ${num(o.disc)}%<br>Value ${money(o.value)}`), ...qty, ['Price', 'c', o => num(o.price)], ['Disc %', 'c', o => `<span class="q l">${num(o.disc)}%</span>`], ['After Disc', 'c', o => money(o.after)], ['Pending Value', 'r', o => `<b>${money(o.value)}</b>`], ...acts(o => `<div class="row">${btn('EDIT', 'editOrder', o.id)}${btn('X', 'delOrder', o.id, 'red')}</div>`)]
    : [code, name(o => `${short(o)}${o.ds.length ? `<br>Last ${dmy(last([o]))}` : ''}`), ...qty, ['Last Delivery', 'c', o => dmy(last([o])) || none, 'nw'], ['Status', 'c', status], ...acts(o => btn('EDIT', 'editDelivery', o.id))], b.rows, '', win.back && (() => null)); /* opened from a product, that product is marked */
  $('winTotal').innerHTML = counts(['Order Qty', num(b.qty)], ['Delivered', num(b.del)], ['Pending', num(b.pend)]) + (order ? ledger(amounts(b.rows)) : '');
  show();
}
function shutWin() { win = null; if ($('win').open) $('win').close(); }
/* a bill or a voucher opened from a product: closing it goes back to that product, to the same line */
function opened(kind, key, line) {
  if (String(getSelection()).trim()) return;
  win = { kind, key, y: 0, back: { kind: win.kind, key: win.key, n: limits.win, at: at.winTable, y: $('winTable').querySelector('.scroll').scrollTop } }; at.winTable = line; delete limits.win; drawWin();
}
function backWin() { const b = win?.back; if (!b) return shutWin(); limits.win = b.n; at.winTable = b.at; win = { kind: b.kind, key: b.key, y: b.y }; drawWin(); }

/* ---------- drawing ---------- */
const draw = {
  order() {
    const edit = ord === 'edit', look = edit ? 'EDIT' : 'VIEW'; $('ordEntry').hidden = ord !== 'entry'; $('ordList').hidden = ord === 'entry'; $('orderDateShow').textContent = $('orderDate').value ? 'Selected Date: ' + dmy($('orderDate').value) : ''; drawCart(); if (ord === 'entry') return orderInfo();
    $('oeTitle').textContent = edit ? 'Edit Order' : 'Order List'; $('oeSum').hidden = edit; $$('.xl, .pdf, .prn', $('ordList')).forEach(b => b.hidden = edit);
    const cur = $('oeMarketer').value; $('oeMarketer').innerHTML = '<option value="">All Marketers</option>' + view().marketers.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join(''); $('oeMarketer').value = cur; if ($('oeMarketer').selectedIndex < 0) $('oeMarketer').value = '';
    $('oeRange').hidden = $('oeDate').value !== 'range';
    const r = rowsOf.orders();
    const g = orderBills();
    $('oeCount').textContent = `${many(g.length, 'Order')}, ${many(r.length, 'Product')}`;
    $('oeTable').innerHTML = table('orders', [['Date', 'l', b => dmy(b.date), 'nw'], ['Party Name', 'l', who1], ['Marketer', 'l', b => esc(b.marketer)], ['Products', 'c', b => q2(items(b))], ['Order Qty', 'c', b => q(b.pend, 'p')], ['Total Value', 'r', b => `<b>${money(b.value)}</b>`], ['Action', 'c', b => `<div class="row">${btn(look, 'viewOrder', b.key)}${edit ? btn('DELETE', 'delBill', b.key, 'red') : ''}</div>`]], g, 'No pending orders here.');
    $('oeTotal').innerHTML = counts(['Total Order Qty', num(sum(r, o => o.pend))]) + ledger(amounts(r));
    if (!edit) $('oeParty').innerHTML = '<br>' + table('oeParty', [['Marketer', 'l', g => esc(g.marketer)], ['Party Name', 'l', g => esc(g.party)], ['Items', 'c', g => g.rows.length], ['Order Qty', 'c', g => q(g.qty, 't')], ['Total Value', 'r', g => `<b>${money(g.value)}</b>`]], groups(r), 'No data.');
  },
  delivery() {
    $('fDelivery').hidden = dl !== 'entry'; $('dlList').hidden = dl === 'entry'; if (dl === 'entry') return pendingProducts();
    const edit = dl === 'edit', give = dl === 'deliver', pend = dl !== 'completed', all = deliveries(), g = all.flatMap(m => m.list), n = limits.delivery || 40;
    $('dlTitle').textContent = { deliver: 'Pending Delivery', pending: 'Pending Delivery', completed: 'Completed Delivery', edit: 'Edit Delivery' }[dl]; $$('.xl, .pdf, .prn', $('dlList')).forEach(b => b.hidden = edit || give); $('dlBy').textContent = pend && !edit ? 'Order From' : 'Delivery From';
    $('dlCount').textContent = `${many(g.length, 'Order')}, ${many(sum(g, b => b.rows.length), 'Product')}`; $('dlTable').dataset.kind = pend ? 'pending' : dl;
    const cols = [['Party Name', 'l', b => `<b>${esc(b.party)}</b><small class="under">${dmy(b.date)}<br>Products: ${items(b)}</small>`], ['Order Date', 'c', b => dmy(b.date), 'nw'], ['Products', 'c', b => q2(items(b))], ['Order Qty', 'c', b => q(b.qty, 't')], ['Del Qty', 'c', b => q(b.del, pend ? 'l' : 'g')], ...(pend ? [['Pend Qty', 'c', b => q(b.pend, 'p')]] : []), ['Last Delivery', 'c', b => dmy(b.last) || none, 'nw'], ['Action', 'c', b => btn(edit ? 'EDIT' : 'VIEW', 'viewDelivery', b.key)]];
    $('dlTable').innerHTML = all.slice(0, n).map(m => `<div class="group seller"><div class="gh"><div><small>Marketer</small><h3>${esc(m.marketer)}</h3></div><div class="sums"><span><small>Orders</small><b>${num(m.list.length)}</b></span><span><small>Delivered</small><b>${num(m.del)}</b></span>${pend ? `<span><small>Pending Qty</small><b>${num(m.pend)}</b></span>` : ''}</div></div>${table('dl:' + dl + m.id, cols, m.list, '')}</div>`).join('') + (all.length > n ? `<button type="button" class="btn sm more" data-act="more" data-id="delivery">SHOW MORE (${num(all.length - n)} left)</button>` : '') || `<p class="empty">${edit ? 'No orders here.' : `No ${give ? 'pending' : dl} deliveries here.`}</p>`;
  },
  report() {
    $('repTitle').textContent = repView === 'summary' ? 'Product Wise Pending' : 'Marketer Wise Pending'; const r = rowsOf.report();
    if (repView === 'summary') { const s = market(r); $('repView').innerHTML = `<div class="card">${table('summary', [['Code', 'l', x => `<span class="code">${esc(x.code)}</span>`], ['Name', 'l', x => esc(x.name)], ['Pend Qty', 'c', x => q(x.qty, 'p')], ['Parties', 'c', x => `${x.parties.size} Parties`], ['Total Value', 'r', x => `<b>${money(x.value)}</b>`]], s, 'No pending orders.')}<div class="total">${counts(['Total Models', s.length], ['Qty', num(sum(s, x => x.qty))])}${ledger(amounts(r))}</div></div>`; return; }
    const g = groups(r), all = sellers(g), n = limits.report || 40;
    $('repView').innerHTML = (g.length ? `<div class="total">${counts(['Total Pending Qty', num(sum(g, x => x.qty))])}${ledger(amounts(r))}</div>` : '<div class="card empty">No pending orders.</div>') + all.slice(0, n).map((m, i) => `<div class="group seller"><div class="gh"><div><small>Marketer</small><h3>${esc(m.marketer)}</h3></div><div class="sums"><span><small>Parties</small><b>${num(m.list.length)}</b></span><span><small>Pending Qty</small><b>${num(m.qty)}</b></span><span><small>Total Value</small><b>${money(m.value)}</b></span></div></div>${table('g' + i, [['Party Name', 'l', x => `<b>${esc(x.party)}</b><small class="under">Products: ${num(x.rows.length)}</small>`], ['Products', 'c', x => q(x.rows.length, 'l')], ['Pending Qty', 'c', x => q(x.qty, 'p')], ['Total Value', 'r', x => `<b>${money(x.value)}</b>`], ['Action', 'c', x => btn('VIEW', 'viewPending', x.rows[0].party_id)]], m.list, '')}</div>`).join('') + (all.length > n ? `<button type="button" class="btn sm more" data-act="more" data-id="report">SHOW MORE (${all.length - n} left)</button>` : '');
  },
  history() {
    const r = rowsOf.history(), g = histories(r), all = tally(r);
    $('hisCount').textContent = `${num(g.length)} ${g.length === 1 ? 'Party' : 'Parties'}, ${many(r.length, 'Product')}`; $('hisTiles').innerHTML = tiles(all);
    $('hisTable').innerHTML = table('history', [['Party Name', 'l', x => `${esc(x.party)}<small class="under">${esc(x.marketer)}<br>Order ${num(x.qty)}<br>Delivered ${num(x.del)}<br>Pending ${num(x.pend)}</small>`], ['Marketer', 'l', x => esc(x.marketer)], ['Products', 'c', x => q(x.n, 'l')], ['Order Qty', 'c', x => q(x.qty, 't')], ['Delivered', 'c', x => q(x.del, 'l')], ['Pending', 'c', x => q(x.pend, x.pend > 0 ? 'p' : 'l')], ['Status', 'c', states], ['Action', 'c', x => btn('VIEW', 'viewHistory', x.id)]], g, 'No orders yet.');
  },
  inventory() {
    const edit = inv === 'editReceive'; $('fReceive').hidden = inv !== 'receive'; ['opening', 'forecast', 'receives', 'requisition', 'stock', 'movement'].forEach(i => $('inv-' + i).hidden = i !== (edit ? 'receives' : inv));
    const code = p => `<span class="code">${esc(p.code)}</span>`;
    if (inv === 'opening') $('opTable').innerHTML = table('opening', [['Product Code', 'l', code], ['Product Name', 'l', p => esc(p.name)], ['Opening Qty', 'c', p => q(p.opening, 'l')], ['Current Stock', 'c', p => q(p.stock, p.stock > 0 ? 't' : 'p')], ['Action', 'c', p => btn('EDIT', 'editOpening', p.id)]], view().products.filter(p => has($('opSearch').value, p.code, p.name)), 'No products yet. Add them in Edit Product.');
    if (inv === 'forecast') {
      const held = $('fcTable').contains(document.activeElement);
      $('fcTable').innerHTML = table('forecast', [['Product Code', 'l', code], ['Product Name', 'l', p => `${esc(p.name)}<small class="under">Current Stock ${num(p.stock)}</small>`], ['Forecast Qty', 'c', p => q(p.forecast, p.forecast > 0 ? 't' : 'l')], ['Current Stock', 'c', p => q(p.stock, p.stock > 0 ? 'l' : 'p')], ['Action', 'c', p => btn('EDIT', 'editForecast', p.id)]], view().products.filter(p => has($('fcSearch').value, p.code, p.name)), 'No products yet. Add them in Edit Product.', () => null);
      const marked = at.fcTable && $$('tr.line', $('fcTable')).find(x => x.dataset.n === at.fcTable); if (marked) mark('fcTable', held, marked);
    }
    if (edit || inv === 'receives') {
      const r = rowsOf.receive(), g = vouchers(r); $('fgTitle').textContent = edit ? 'Edit Receive' : 'Product Receive List'; $$('.xl, .pdf, .prn', $('inv-receives')).forEach(b => b.hidden = edit); $('fgCount').textContent = `${many(g.length, 'Voucher')}, ${many(r.length, 'Product')}`;
      $('fgList').innerHTML = table('receive', [['Date', 'l', v => dmy(v.date), 'nw'], ['Voucher No', 'l', v => `<b>${esc(v.no)}</b><small class="under">Products: ${items(v)}</small>`], ['Products', 'c', v => q2(items(v))], ['Total Qty', 'c', v => q(v.qty, 't')], ['Action', 'c', v => `<div class="row">${btn(edit ? 'EDIT' : 'VIEW', 'viewVoucher', v.key)}${edit ? btn('DELETE', 'delVoucher', v.key, 'red') : ''}</div>`]], g, 'No finish goods here.');
      $('fgTotal').innerHTML = `<span>Total Vouchers: ${num(g.length)}</span><span>Total Received Qty: <b>${num(sum(r, x => x.qty))}</b></span>`;
    }
    if (inv === 'requisition') {
      const party = rqView === 'party'; $('rqTotal').hidden = !party; $('rqTitle').textContent = party ? 'Party Wise Requisition' : 'Product Wise Requisition';
      $('rqSearch').placeholder = party ? 'Search Party / Marketer / Code / Name' : 'Search Code / Name';
      $('rqNote').textContent = (party ? 'What each party is short of. The current stock is given to the oldest pending order first, and the rest is requisition.' + (withFc() ? ' The forecast stands after the parties.' : '') : `Requisition is the pending order quantity${withFc() ? ' plus the forecast,' : ''} minus the current stock. ${PRESS} a product to see its orders.`) + ' Leave the dates empty to count every pending order.' + (matchMedia('(pointer:fine)').matches ? party ? ' Type the name of a party or marketer on the keyboard to go to it. Keys: Up, Down and Enter.' : ' Type a code on the keyboard to go to it. Keys: Up, Down and Enter.' : '');
      const held = $('rqTable').contains(document.activeElement); $('rqTable').dataset.kind = party ? 'party' : withFc() ? 'forecast' : 'product';
      if (party) {
        const g = rowsOf.partyRequisition(), n = limits.rqParty || 40; $('rqTotal').innerHTML = `<span>Total Parties: ${num(g.filter(x => x.id !== FC).length)}</span>${withFc() ? `<span>Forecast Requisition: ${num(sum(g.filter(x => x.id === FC), x => x.req))}</span>` : ''}${rqBelow() ? `<span>Stock below zero (no party): ${num(rqBelow())}</span>` : ''}<span>Total Requisition: <b>${num(sum(g, x => x.req))}</b></span>`;
        const by = new Map(); g.forEach(x => { const m = by.get(x.marketer_id); if (m) m.push(x); else by.set(x.marketer_id, [x]); }); const all = [...by.values()];
        $('rqTable').innerHTML = all.slice(0, n).map((l, i) => `<div class="group seller"><div class="gh"><div><small>${l[0].id === FC ? 'Extra Quantity' : 'Marketer'}</small><h3>${esc(l[0].marketer)}</h3></div><div class="sums">${l[0].id === FC ? '' : `<span><small>Parties</small><b>${num(l.length)}</b></span>`}<span><small>${l[0].id === FC ? 'Forecast' : 'Pending Order'}</small><b>${num(sum(l, x => x.order))}</b></span><span><small>Total Requisition</small><b>${num(sum(l, x => x.req))}</b></span></div></div>${table('rq' + i, [[l[0].id === FC ? 'Name' : 'Party Name', 'l', x => `<b>${esc(x.party)}</b><small class="under">Products: ${items(x)}<br>${x.id === FC ? 'Forecast' : 'Pending'} ${num(x.order)}<br>From Stock ${num(x.from)}</small>`], ['Products', 'c', x => q2(items(x))], [l[0].id === FC ? 'Forecast' : 'Pending Order', 'c', x => q(x.order, 'a')], ['From Stock', 'c', x => q(x.from, 'l')], ['Requisition', 'c', x => q(x.req, x.req > 0 ? 'p' : 'l')], ['Action', 'c', x => `<div class="row">${btn('VIEW', 'viewRq', x.id)}${x.short.length ? btn('DELETE', 'delRq', x.id, 'red') : ''}</div>`]], l, '', () => null)}</div>`).join('') + (all.length > n ? `<button type="button" class="btn sm more" data-act="more" data-id="rqParty">SHOW MORE (${num(all.length - n)} left)</button>` : '') || '<p class="empty">No party has a requisition here.</p>';
      } else $('rqTable').innerHTML = table('requisition', [['Code', 'l', code], ['Product Name', 'l', p => `${esc(p.name)}<small class="under">Current Stock ${num(p.stock)}<br>Total Order ${num(p.order)}${withFc() ? `<br>Forecast ${num(p.forecast)}` : ''}</small>`], ['Current Stock', 'c', p => q(p.stock, 'l')], ['Total Order', 'c', p => q(p.order, 'a')], ...(withFc() ? [['Forecast', 'c', p => q(p.forecast, p.forecast > 0 ? 't' : 'l')]] : []), ['Total Requisition', 'c', p => q(p.req, p.req > 0 ? 'p' : 'l')]], rowsOf.requisition(), 'No products here.', 'viewNeeds');
      mark('rqTable', held);
    }
    if (inv === 'movement') {
      const m = rowsOf.movement(); $('pmOwn').hidden = $('pmPeriod').value !== 'own'; $('pmBy').disabled = !m.one;
      $('pmTiles').innerHTML = [['Opening Stock', m.opening], ['Received', m.receive, 'in'], ['Sales', m.sold, 'out'], ['Closing Stock', m.closing, 'now']].map(([t, n, k = '']) => `<div class="tile ${k}"><small>${t}</small><b>${num(n)}</b></div>`).join('');
      $('pmHead').textContent = `${m.one ? `${m.one.code} - ${m.one.name}` : 'All Products'} | ${m.dates}`;
      const cols = [['Received', 'c', r => q(r.receive, r.receive ? 'g' : 'l')], ['Sales', 'c', r => q(r.sold, r.sold ? 'a' : 'l')]];
      $('pmTable').innerHTML = m.one ? table('movement', [[m.monthly ? 'Month' : 'Date', 'l', r => m.monthly ? monthName(r.key) : dmy(r.key), 'nw'], ...cols, ['Stock After', 'c', r => q(r.stock, r.stock > 0 ? 't' : 'p')]], m.one.rows, 'Nothing was received or sold in these dates.')
        : table('movement', [['Code', 'l', code], ['Product Name', 'l', p => esc(p.name)], ...cols, ['Closing Stock', 'c', p => q(p.closing, p.closing > 0 ? 't' : 'p')], ['Action', 'c', p => btn('VIEW', 'viewProduct', p.id)]], m.list, 'Nothing was received or sold in these dates.');
    }
    if (inv === 'stock') { $('stNote').textContent = $('stTo').value ? `Stock at the end of ${dmy($('stTo').value)}.` : 'Showing all dates.'; $('stNote').textContent += ` ${PRESS} a product to see its opening stock, receives and sales.` + (matchMedia('(pointer:fine)').matches ? ' Type a code on the keyboard to go to it. Keys: Up, Down and Enter.' : ''); const held = $('stTable').contains(document.activeElement); $('stTable').innerHTML = table('stock', [['SL', 'c', p => p.sl, 'sl'], ['Code', 'l', code], ['Product Name', 'l', p => esc(p.name)], ['Current Stock', 'c', p => q(p.closing, p.closing > 0 ? 't' : 'p')]], rowsOf.stock(), 'No products here.', 'viewStock'); mark('stTable', held); }
  },
  master() {
    const v = view(), w = masters[mas], rows = masterRows(), all = v[mas].length;
    $('maTitle').textContent = w.page; $('maAdd').textContent = '+ ADD ' + w.one.toUpperCase(); $('maSearch').placeholder = w.hint; $('maSearch').setAttribute('aria-label', w.hint);
    $('maCount').textContent = !loaded ? '' : rows.length === all ? `Total: ${num(all)}` : `${num(rows.length)} of ${num(all)}`;
    const held = $('maTable').contains(document.activeElement); $('maTable').dataset.kind = mas; $('maTable').innerHTML = table('master', [...w.cols(v), ['Action', 'c', r => `<div class="row">${btn('EDIT', 'editMaster', mas + ':' + r.id)}${btn('DELETE', 'delMaster', mas + ':' + r.id, 'red')}</div>`]], rows, all ? 'Nothing matches your search.' : loaded ? 'Nothing here yet.' : 'Loading your data...', () => null);
    const marked = at.maTable && $$('tr.line', $('maTable')).find(x => x.dataset.n === at.maTable); if (marked) mark('maTable', held, marked); /* no line is marked before one was clicked or typed */
  },
  async backup() {
    $('autoDl').checked = autoDl();
    try {
      const [b, a] = await Promise.all([run(sb.from('apex_backups').select('id,created_at,kind,counts').order('created_at', { ascending: false }).limit(90)), run(sb.from('apex_activity').select('*').order('at', { ascending: false }).limit(60))]);
      const when = s => new Date(s).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase(); backups = b;
      $('bkTable').innerHTML = table('backups', [['Date', 'l', x => when(x.created_at), 'nw'], ['Type', 'l', x => ({ auto: 'Nightly', manual: 'By hand', 'before-restore': 'Before a restore' })[x.kind]], ['Order Lines', 'c', x => num(x.counts.orders)], ['Products', 'c', x => num(x.counts.products)], ['Action', 'c', x => `<div class="row">${btn('DOWNLOAD', 'dlBackup', x.id)}${btn('RESTORE', 'useBackup', x.id, 'red')}</div>`]], b, 'No backups yet. The first one is made tonight at 9:00 PM.');
      const word = { insert: 'Added', update: 'Changed', delete: 'Deleted', restore: 'Restored' }, one = { marketers: 'marketer', parties: 'party', products: 'product', orders: 'order', deliveries: 'delivery', receives: 'finish goods' };
      const what = x => { const r = x.after || x.before || {}, o = x.item === 'deliveries' ? DB.orders.get(r.order_id) : r, p = DB.products.get(o?.product_id)?.code; return [r.code || p, r.code ? r.name : r.name, r.qty != null && (x.action === 'update' && x.before?.qty !== x.after?.qty ? `Qty ${num(x.before.qty)} to ${num(r.qty)}` : `Qty ${num(r.qty)}`)].filter(Boolean).map(esc).join(', '); };
      $('acTable').innerHTML = '<br>' + table('activity', [['Time', 'l', x => when(x.at), 'nw'], ['Action', 'l', x => `${word[x.action] || esc(x.action)} ${esc(one[x.item] || x.item)}`], ['Details', 'l', what]], a, 'Nothing yet.');
    } catch (e) { $('bkTable').innerHTML = `<p class="err">${esc(why(e))}</p>`; }
  }
};
/* a computer starts with an empty page and shows only what is chosen in the menus; a phone starts with Order Entry */
const firstPage = () => matchMedia('(min-width:601px)').matches && !document.documentElement.classList.contains('phone') ? '' : 'order';
const NAME = document.title;
/* the line of the menus that opened this page */
const nowOn = () => $$('.mega button').find(({ dataset: d }) => tab === 'order' ? d.ord === ord : tab === 'delivery' ? d.dl === dl : tab === 'report' ? d.rv === repView : tab === 'master' ? d.mas === mas : tab !== 'inventory' ? d.tab === tab : inv === 'requisition' ? d.rq === rqView : d.inv === inv);
function render() {
  if (!user) return;
  document.documentElement.classList.toggle('blank', !tab); $$('main>section').forEach(s => s.hidden = s.id !== 'tab-' + tab); const b = nowOn(); $$('.menu button').forEach(x => x.setAttribute('aria-current', x === b || tab === 'backup' && x.dataset.tab === tab)); sideMenu();
  const m = b?.closest('.menu'); $$('#tabs button').forEach(x => x.setAttribute('aria-current', m ? 'menu-' + x.dataset.menu === m.id : x.dataset.tab === tab)); $('where').textContent = m ? [m.getAttribute('aria-label'), b.closest('.grp').getAttribute('aria-label'), b.querySelector('b').textContent].join('  \u203a  ') : ''; $('where').hidden = !m;
  document.title = (b ? b.querySelector('b').textContent + ' | ' : tab === 'backup' ? 'Backup | ' : '') + NAME; /* tells the tabs apart */
  $('loadStatus').textContent = `${num(DB.products.size)} Products, ${num(DB.parties.size)} Parties, ${num(view().bills.size)} Orders`;
  draw[tab]?.(); drawWin();
}

/* ---------- order and delivery forms ---------- */
function orderInfo() {
  const d = nq('oDisc') || 0; $('oDiscNote').textContent = combos.oParty.get() ? d === partyDisc() ? 'Party discount' : `Changed (party: ${pct(partyDisc())})` : ''; $('oDiscNote').classList.toggle('changed', d !== partyDisc());
  const x = combos.oProduct.get(), p = x && view().prods.get(x.id); $('oInfo').hidden = !p; $('oCalc').hidden = !p; if (!p) return;
  $('oInfo').textContent = `Default Price: ${num(p.price)} | Stock: ${num(p.stock)} | Pending in other orders: ${num(p.pend)}`;
  const price = nq('oPrice') || 0, after = price * (1 - (nq('oDisc') || 0) / 100);
  $('oCalc').innerHTML = `<span>${price === p.price ? 'DEFAULT' : 'CUSTOM'} Price: ${num(price)}</span><span>After Disc: <b>${money(after)}</b></span><span>Total: <b>${money(after * (nq('oQty') || 0))}</b></span>`;
}
/* the products of the order that is being written. They are kept on this device until SUBMIT ORDER, also when the page closes or signs out */
let cart = [], cartHtml = '', CART = 'apex_order_draft';
/* Every open tab has its own unfinished order, so that two tabs never write over each other. A tab holds its place with a lock, and gets the same place again after a refresh.
   An order that was left in a tab that is closed now is taken over by the next tab that opens */
let placed = null;
const ownCart = () => placed ||= (async () => {
  if (!navigator.locks) return; const key = i => 'apex_order_draft' + (i ? '_' + i : ''), kept = (() => { try { return sessionStorage.getItem('apex_place'); } catch { return null; } })();
  const take = i => new Promise(done => { navigator.locks.request('place_' + key(i), { ifAvailable: true }, l => { done(!!l); return l && new Promise(() => {}); }).catch(() => done(false)); });
  const sit = i => { CART = key(i); try { sessionStorage.setItem('apex_place', i); } catch {} };
  if (kept !== null) for (let n = 0; n < 6; n++) { if (await take(+kept)) return sit(+kept); await new Promise(r => setTimeout(r, 50)); } /* the page before a refresh may need a moment to let go */
  const whose = i => { try { const d = JSON.parse(keep.get(key(i)) || 'null'); return !d ? 1 : d.user === user?.id ? 0 : 2; } catch { return 1; } };
  for (const i of [...Array(30).keys()].sort((x, y) => whose(x) - whose(y) || x - y)) if (await take(i)) return sit(i);
})();
const lineValue = x => x.qty * x.price * (1 - x.disc / 100), cartTotal = () => counts(['Products', num(cart.length)], ['Qty', num(sum(cart, x => x.qty))]) + ledger(amounts(cart, x => x.qty));
const cartList = () => cart.length ? `<div class="head"><b>Products in this order</b><span class="tag wait">Not saved yet</span></div><ul>${cart.map(x => { const p = DB.products.get(x.id); return `<li><div class="cartname"><b class="code">${esc(p.code)}</b> - ${esc(p.name)}${note(x)}</div><button type="button" class="btn xs red" data-act="cartDrop" data-id="${esc(x.key)}" aria-label="Remove ${esc(p.code)}">X</button><div class="cartnums"><input class="in" type="number" inputmode="decimal" min="0" step="any" value="${x.qty}" data-cart="${esc(x.key)}" aria-label="Qty of ${esc(p.code)}"><span>x ${money(x.price * (1 - x.disc / 100))}${x.disc ? `<small>${num(x.price)} - ${num(x.disc)}%</small>` : ''}</span><b data-value="${esc(x.key)}">${money(lineValue(x))}</b></div></li>`; }).join('')}</ul><div class="calc" id="oCartTotal">${cartTotal()}</div><button type="button" class="linkbtn" data-act="cartClear">Remove all products</button>` : '<p class="muted">Add every product of this order here. Then press SUBMIT ORDER once.</p>';
function drawCart() {
  if (!user || !loaded) return;
  const there = cart.filter(x => DB.products.has(x.id)); if (there.length < cart.length) { cart = there; keepCart(); toast('A product was deleted from the product list, so it left this order.', true); }
  $('oSubmit').textContent = cart.length ? `SUBMIT ORDER (${many(cart.length, 'Product')})` : 'SUBMIT ORDER';
  const html = cartList();
  if (html !== cartHtml) { cartHtml = html; $('oCart').innerHTML = html; }
}
function keepCart() { if (!user || !loaded) return; const d = $('orderDate').value; keep.set(CART, cart.length ? JSON.stringify({ user: user.id, marketer: combos.oMarketer.get()?.id, party: combos.oParty.get()?.id, date: d === today() ? '' : d, items: cart }) : ''); }
function bringCart() {
  let d; try { d = JSON.parse(keep.get(CART) || 'null'); } catch {} if (!d || d.user !== user.id || !Array.isArray(d.items) || !d.items.length) return drawCart();
  cart = d.items; combos.oMarketer.set(mkItems().find(m => m.id === d.marketer) || null); combos.oParty.set(paItems(() => null)().find(p => p.id === d.party) || null); if (d.date) $('orderDate').value = d.date;
  $('oDisc').value = partyDisc(); drawCart(); render(); toast(tab === 'order' && ord === 'entry' ? 'Your unfinished order is still here. Press SUBMIT ORDER to save it.' : 'Your unfinished order is still here. Open Order Entry to finish it.');
}
/* puts the product that is written in the boxes on the list */
function addToCart() {
  const pr = combos.oProduct.get(), qty = nq('oQty'), price = nq('oPrice'), disc = nq('oDisc') || 0, words = $('oNote').value.trim();
  need(combos.oMarketer.get(), 'Select a marketer.', 'oMarketer'); need(combos.oParty.get(), 'Select a party.', 'oParty'); need(pr, 'Select a product.', 'oProduct'); need(qty > 0, 'Enter the quantity.', 'oQty'); need(price >= 0, 'Enter the price.', 'oPrice'); need(disc >= 0 && disc <= 100, 'Discount must be 0 to 100.', 'oDisc');
  const code = DB.products.get(pr.id)?.code || ''; need(!cart.some(x => x.id === pr.id && x.price === price && x.disc === disc && x.note === words), `${code} is already in this order. Change its quantity in the list below.`);
  cart.push({ key: crypto.randomUUID(), id: pr.id, qty, price, disc, auto: disc === partyDisc(), note: words });
  combos.oProduct.set(null); ['oQty', 'oPrice', 'oNote'].forEach(i => $(i).value = ''); useDisc(); return code;
}
function pendingProducts() {
  const s = $('dProduct'), cur = s.value, p = combos.dParty.get(), g = p ? market(view().orders.filter(o => o.party_id === p.id && o.pend > 0).map(o => ({ ...o }))) : [], ids = new Map(view().products.map(x => [x.code, x.id]));
  s.innerHTML = `<option value="">${!p ? 'Select a party first' : g.length ? 'Select Product' : 'Nothing pending for this party'}</option>` + g.map(x => `<option value="${esc(ids.get(x.code))}">${esc(x.code)} - ${esc(x.name)} - Pending ${num(x.qty)}</option>`).join(''); s.value = cur; if (s.selectedIndex < 0) s.value = ''; deliveryInfo();
}
function deliveryInfo() {
  const p = view().prods.get($('dProduct').value), pa = combos.dParty.get(); $('dInfo').hidden = !p || !pa; if (!p || !pa) return;
  $('dInfo').textContent = `Pending: ${num(sum(view().orders.filter(o => o.party_id === pa.id && o.product_id === p.id), o => o.pend))} | Current Stock: ${num(p.stock)}`;
}
/* runs one save: button off while saving, message under the form if it fails */
async function save(form, fn, by) {
  const near = by?.previousElementSibling, e = near?.matches('.err') ? near : form.querySelector('.err'), all = $$('button.btn:not([type=button])', form); if (all.some(b => b.disabled)) return; $$('.err', form).forEach(x => x.textContent = ''); all.forEach(b => b.disabled = true);
  try { const m = await fn(); if (m) toast(m); } catch (x) { e.textContent = why(x); } finally { all.forEach(b => b.disabled = false); }
}
const need = (ok, m, i) => { if (!ok) { if (i) $(i).focus(); throw new Error(m); } };
const forms = {
  fOrder: async by => {
    if (by === 'add') { const code = addToCart(); $('oProduct').focus(); return `${code} added to the list`; }
    if (combos.oProduct.get() || $('oProduct').value || $('oQty').value) addToCart(); /* the last product may still be in the boxes */
    need(cart.length, 'Add a product first.', 'oProduct'); need(combos.oMarketer.get(), 'Select a marketer.', 'oMarketer'); const pa = combos.oParty.get(); need(pa, 'Select a party.', 'oParty'); need(DB.parties.has(pa.id), 'This party was deleted. Select another party.', 'oParty'); need($('orderDate').value, 'Select the order date.', 'orderDate');
    const bad = cart.find(x => !(x.qty > 0)); need(!bad, `Enter the quantity of ${DB.products.get(bad?.id)?.code}.`);
    /* one request saves all of them or none. Each line has its own id, so pressing again after a lost connection cannot save it twice */
    const sent = cart.map(x => ({ id: x.key, order_date: $('orderDate').value, party_id: pa.id, product_id: x.id, qty: x.qty, price: x.price, default_price: DB.products.get(x.id).price, discount_pct: x.disc, note: x.note }));
    const { data, error } = await sb.from('apex_orders').insert(sent).select();
    if (error) { if (error.code !== '23505') throw error; await loadAll(); } else put('orders', data);
    const n = cart.length; cart = cart.filter(x => !DB.orders.has(x.key)); drawCart(); keepCart();
    if (cart.length) throw new Error(`${many(n - cart.length, 'product')} of this order was saved before. Press SUBMIT ORDER again for the rest.`);
    combos.oMarketer.set(null); combos.oParty.set(null); useDisc(); scrollTo(0, 0); return `Order submitted: ${pa.label}, ${many(n, 'product')}`;
  },
  fDelivery: async () => {
    const pa = combos.dParty.get(), pr = $('dProduct').value, qty = nq('dQty'), d = $('dDate').value;
    need(pa, 'Select a party.', 'dParty'); need(pr, 'Select a pending product.', 'dProduct'); need(qty > 0, 'Enter the quantity.', 'dQty'); need(d <= today(), 'The delivery date is in the future.', 'dDate');
    const got = [].concat(await run(sb.rpc('apex_deliver', { p_party: pa.id, p_product: pr, p_qty: qty, p_date: d }))); put('deliveries', got); $('dQty').value = '';
    const full = got.some(x => view().orders.find(o => o.id === x?.order_id)?.pend <= 0); return full ? 'Delivery saved. This product is now in Completed Delivery.' : 'Delivery saved';
  },
  /* all products of the window in one request: it saves all of them or none. Each line keeps its own id, so pressing again after a lost connection cannot save it twice */
  fWin: async () => {
    const w = win, rows = toDeliver(), date = $('wDate').value, party = rows[0]?.party, wrong = deliverWrong(rows); if (wrong.length) { $$('[data-dq]', $('winTable')).find(x => x.dataset.dq === wrong[0][0].id)?.focus(); throw new Error(wrong.slice(0, 3).map(x => x[1]).join(' ') + (wrong.length > 3 ? ` And ${num(wrong.length - 3)} more red boxes.` : '')); }
    const give = rows.filter(o => boxQty(o) > 0); need(give.length, 'Enter the quantity of at least one product.'); need(date, 'Select the delivery date.', 'wDate'); need(date <= today(), 'The delivery date is in the future.', 'wDate');
    const sent = give.map(o => { if (!w.ids.has(o.id)) w.ids.set(o.id, crypto.randomUUID()); return { id: w.ids.get(o.id), order_id: o.id, delivery_date: date, qty: boxQty(o) }; }), { data, error } = await sb.from('apex_deliveries').insert(sent).select();
    if (error) {
      if (error.code !== '23505') throw error; await loadAll(); const there = sent.filter(x => DB.deliveries.has(x.id)), same = x => { const d = DB.deliveries.get(x.id); return d && +d.qty === x.qty && d.delivery_date === x.delivery_date; };
      if (!sent.every(same)) { w.ids.clear(); there.forEach(x => { w.qty.set(x.order_id, '0'); w.own.add(x.order_id); }); throw new Error(`${many(there.length, 'product')} of this delivery was saved before. Check the quantities, then press CONFIRM DELIVERY again for the rest.`); }
    } else put('deliveries', data);
    if (win === w) shutWin(); return `Delivery saved: ${party}, ${many(sent.length, 'product')}, ${num(sum(sent, x => x.qty))} pcs.${view().bills.get(w.key)?.some(o => o.pend > 0) ? '' : ' This order is now in Completed Delivery.'}`;
  },
  fReceive: async () => {
    const pr = combos.fgProduct.get(), qty = nq('fgQty'), d = $('fgDate').value;
    need(pr, 'Select a product.', 'fgProduct'); need(qty > 0, 'Enter the quantity.', 'fgQty'); need(d <= today(), 'The date is in the future.', 'fgDate');
    put('receives', await run(sb.from('apex_receives').insert({ receive_date: d, voucher_no: $('fgVoucher').value.trim(), product_id: pr.id, qty }).select())); combos.fgProduct.set(null); $('fgQty').value = ''; $('fgProduct').focus(); return 'Finish goods added';
  },
  fLogin: async () => { const b = $('fLogin').querySelector('.btn'); b.textContent = 'SIGNING IN...'; fresh(); const { error } = await sb.auth.signInWithPassword({ email: $('liEmail').value.trim(), password: $('liPass').value }).finally(() => { b.textContent = 'SIGN IN'; }); if (error) throw new Error(/invalid/i.test(error.message) ? 'The email or password is not right.' : why(error)); $('liPass').value = ''; },
  fSetup: async () => {
    need($('suPass').value === $('suPass2').value, 'The two passwords are not the same.', 'suPass2'); const email = $('suEmail').value.trim(), password = $('suPass').value;
    const r = await fetch(APEX.url + '/functions/v1/apex-setup', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: APEX.key }, body: JSON.stringify({ code: $('suCode').value, email, password }) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
    fresh(); const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; ['suCode', 'suPass', 'suPass2'].forEach(i => $(i).value = '');
  }
};

/* ---------- pop-up windows ---------- */
let onSave = null;
function dialog(title, body, { ok = 'SAVE', danger, save: f, side, next } = {}) { onSave = f; $('dlg').className = side ? 'side' : ''; $('dlg').innerHTML = `<form id="fDlg">${side ? `<div class="head"><h2>${title}</h2><button type="button" class="x" data-act="close" aria-label="Close"></button></div>` : `<h2>${title}</h2>`}${body}<p class="err" role="alert"></p><div class="foot"><button type="button" class="btn white" data-act="close">${f ? 'CANCEL' : 'CLOSE'}</button>${f ? `<button class="btn ${danger ? 'danger' : ''}">${ok}</button>` : ''}${next ? '<button class="btn white" value="next">SAVE &amp; NEW</button>' : ''}</div></form>`; if (!$('dlg').open) $('dlg').showModal(); }
const shut = () => $('dlg').open && $('dlg').close();
const field = (id, label, v, a = '') => `<label>${label}<input id="${id}" class="in" value="${esc(v)}" ${a}></label>`, numeric = 'type="number" inputmode="decimal" step="any" min="0" required';
const sure = (title, text, ok, f) => dialog(title, `<p class="muted">${text}</p>`, { ok, danger: true, save: f });
const order = id => view().orders.find(o => o.id === id);
/* the open window stays with its order when the party or the date of that order changes */
const follow = (key, row) => { if (win?.kind === 'order' && win.key === key) win.key = billKey(row.order_date, row.party_id); };

const act = {
  async update() { /* the files kept on this device are renewed first, then the page opens again */
    const w = navigator.serviceWorker?.controller; $('update').disabled = true;
    if (w) await Promise.race([new Promise(ok => { const m = new MessageChannel(); m.port1.onmessage = ok; w.postMessage('refresh', [m.port2]); }), new Promise(ok => setTimeout(ok, 10000))]);
    location.reload();
  },
  close: shut, closeWin: backWin, viewNeeds(key) { if (String(getSelection()).trim()) return; win = { kind: 'needs', key, y: 0 }; at.winTable = ''; delete limits.win; drawWin(); }, viewNeed(key) { const p = win.key, o = view().bills.get(key)?.find(o => o.product_id === p); if (o) { at.winTable = key; opened('order', key, o.id); } }, viewOrder(key) { win = { kind: 'order', key, edit: ord === 'edit' }; delete limits.win; drawWin(); }, viewHistory(key) { win = { kind: 'history', key }; delete limits.win; drawWin(); }, viewPending(key) { win = { kind: 'pending', key }; delete limits.win; drawWin(); }, viewStock(key) { if (String(getSelection()).trim()) return; win = { kind: 'stock', key, y: 0 }; at.winTable = ''; delete limits.win; drawWin(); }, viewBill(id) { const o = view().orders.find(x => x.id === id); if (o) opened('bill', o.bill, id); }, viewSlip(id) { const r = DB.receives.get(id); if (r) opened('slip', voucherKey(r), id); }, viewRq(key) { win = { kind: 'requisition', key }; at.winTable = ''; delete limits.win; drawWin(); }, viewVoucher(key) { win = { kind: inv === 'editReceive' ? 'receive' : 'slip', key }; at.winTable = ''; delete limits.win; drawWin(); }, viewDelivery(key) { if (dl === 'deliver') return openDeliver(key); win = { kind: 'delivery', key, pend: dl === 'pending', edit: dl === 'edit' }; delete limits.win; drawWin(); },
  more(k) { limits[k] = (limits[k] || first(k)) * 3; render(); },
  toSetup() { $('fLogin').hidden = true; $('fSetup').hidden = false; $('suCode').focus(); }, toLogin() { $('fLogin').hidden = false; $('fSetup').hidden = true; },
  clearOe() { ['oeSearch', 'oeMarketer', 'oeFrom', 'oeTo'].forEach(i => $(i).value = ''); $('oeDate').value = 'all'; $('oeSort').value = 'new'; render(); },
  clearDl() { empty('dlSearch', 'dlFrom', 'dlTo'); render(); }, clearRep() { combos.rMarketer.set(null); combos.rParty.set(null); empty('rFrom', 'rTo'); render(); }, clearHis() { combos.hMarketer.set(null); combos.hParty.set(null); empty('hFrom', 'hTo'); render(); },
  clearFg() { ['fgFrom', 'fgTo', 'fgSearch'].forEach(i => $(i).value = ''); render(); }, clearRq() { ['rqFrom', 'rqTo', 'rqSearch'].forEach(i => $(i).value = ''); $('rqMode').value = rqView === 'party' ? 'only' : 'all'; $('rqFc').value = 'with'; render(); }, clearPm() { combos.pmProduct.set(null); $('pmPeriod').value = 'month'; $('pmBy').value = 'day'; $('pmFrom').value = $('pmTo').value = ''; render(); }, viewProduct(id) { combos.pmProduct.set(prItems().find(p => p.id === id)); render(); scrollTo(0, 0); },
  clearSt() { ['stFrom', 'stTo', 'stSearch'].forEach(i => $(i).value = ''); render(); },
  /* everything of one product in an order can change, also the product itself. A new product brings its own price, and what was delivered goes over to it, so the stock of both follows */
  editOrder(id) {
    const o = order(id), was = prItems().find(p => p.id === o.product_id);
    dialog('Edit Order', `<div class="info">${esc(o.party)} | ${esc(o.marketer)}<br>Order ${num(o.qty)} | Delivered ${num(o.del)} | Pending ${num(o.pend)}</div><label>Product Code / Name<span class="combo"><input id="eOrPr" class="in" placeholder="Type a code or name, then Enter"></span></label><p id="eOrSay" class="info" role="status" hidden></p><div class="g2">${field('eQty', 'Order Qty', o.qty, numeric + ' autofocus')}${field('ePrice', 'Price', o.price, numeric)}${field('eDisc', 'Discount %', o.disc, numeric + ' max="100"')}${field('eDate', 'Order Date', o.date, 'type="date" required')}</div><label>Order Note / Offer<textarea id="eNote" class="in" rows="2" maxlength="2000">${esc(o.note)}</textarea></label>`,
      { side: true, save: async () => {
        const pr = combos.eOrPr.get(), now = order(id); need(now, 'This product is no longer in the order. Close this and look again.'); need(pr, 'Select a product from the list.', 'eOrPr'); need(nq('eQty') > 0, 'Enter the quantity.', 'eQty');
        need(nq('eQty') >= now.del, `${num(now.del)} pcs are already delivered. The quantity cannot be less.`, 'eQty');
        const alone = view().bills.get(now.bill).length === 1, v = { qty: nq('eQty'), order_date: $('eDate').value, price: nq('ePrice'), discount_pct: nq('eDisc') || 0, note: $('eNote').value.trim() }; if (pr.id !== now.product_id) Object.assign(v, { product_id: pr.id, default_price: +DB.products.get(pr.id).price });
        const rows = await run(sb.from('apex_orders').update(v).eq('id', id).select()); need(rows.length, 'This product is no longer in the order. Close this and look again.'); if (alone) follow(now.bill, rows[0]); put('orders', rows); return 'Order changed';
      } });
    const say = x => {
      const p = x && x.id !== o.product_id && view().prods.get(x.id), twice = p && view().bills.get(o.bill)?.some(y => y.id !== id && y.product_id === p.id); $('eOrSay').hidden = !p; $('fDlg').querySelector('.err').textContent = '';
      if (p) $('eOrSay').innerHTML = `${esc(o.code)} changes to ${esc(p.code)}. The price is now ${num(p.price)}.${o.del > 0 ? `<br>The ${num(o.del)} pcs already delivered will count for ${esc(p.code)}. Its stock is ${num(p.stock)}.` : ''}${twice ? `<br>${esc(p.code)} is already in this order.` : ''}`;
    };
    combo('eOrPr', { items: prItems, pick: x => { $('ePrice').value = x.id === o.product_id ? o.price : +DB.products.get(x.id).price; say(x); $('eQty').focus(); $('eQty').select(); }, clear: () => say() }); combos.eOrPr.set(was); $('eQty').select();
  },
  /* the party, the date and the discount of a whole order. Its products and deliveries stay as they are */
  editBill(key) {
    const all = view().bills.get(key); if (!all) return; const o = all[0], same = all.every(x => x.disc === o.disc);
    dialog('Edit Party and Date', `<div class="info">${esc(o.party)} | ${esc(o.marketer)}<br>Order Date ${dmy(o.date)} | ${many(all.length, 'Product')}</div><label>Marketer Name<span class="combo"><input id="eOrMk" class="in" placeholder="Type, then Arrow + Enter"></span></label><label>Party Name<span class="combo"><input id="eOrPa" class="in" placeholder="Type, then Arrow + Enter"></span></label><div class="g2 mt">${field('eOrDate', 'Order Date', o.date, 'type="date" required')}${field('eOrDisc', 'Discount % of all products', same ? o.disc : '', `type="number" inputmode="decimal" step="any" min="0" max="100" placeholder="${same ? '' : 'Different'}"`)}</div><p id="eOrSay" class="info" role="status" hidden></p><p class="muted mt">This changes ${all.length === 1 ? 'the product' : `all ${num(all.length)} products`} of this order.${same ? '' : ' Leave the discount empty to keep the discount of each product.'}</p>`,
      { side: true, save: async () => {
        const pa = combos.eOrPa.get(), date = $('eOrDate').value, text = $('eOrDisc').value.trim(), now = view().bills.get(key); need(now, 'This order is no longer there. Close this and look again.'); need(pa, 'Select a party from the list.', 'eOrPa'); need(date, 'Enter the date.', 'eOrDate');
        const v = { party_id: pa.id, order_date: date }; if (text) v.discount_pct = nq('eOrDisc');
        const rows = await run(sb.from('apex_orders').update(v).in('id', now.map(x => x.id)).select()); need(rows.length, 'This order is no longer there. Close this and look again.'); follow(key, rows[0]); put('orders', rows); return 'Order changed';
      } });
    const say = () => { const pa = combos.eOrPa.get(), k = pa && billKey($('eOrDate').value, pa.id), p = pa && DB.parties.get(pa.id), lines = []; if (pa && pa.id !== o.party_id && +p.discount_pct !== nq('eOrDisc')) lines.push(`The discount kept with ${esc(p.name)} is ${num(p.discount_pct)}%.`); if (k && k !== key && view().bills.has(k)) lines.push('This party already has an order on this date. The two will stand as one order.'); $('eOrSay').innerHTML = lines.join('<br>'); $('eOrSay').hidden = !lines.length; $('fDlg').querySelector('.err').textContent = ''; };
    combo('eOrMk', { items: mkItems, pick: x => { const pa = combos.eOrPa.get(); if (pa && DB.parties.get(pa.id).marketer_id !== x.id) combos.eOrPa.set(null); say(); $('eOrPa').focus(); }, clear: () => { combos.eOrPa.set(null); say(); } });
    combo('eOrPa', { items: paItems(() => combos.eOrMk.get()), pick: x => { combos.eOrMk.set(mkItems().find(m => m.id === DB.parties.get(x.id).marketer_id)); say(); $('eOrDate').focus(); }, clear: say });
    combos.eOrMk.set(mkItems().find(m => m.id === o.marketer_id)); combos.eOrPa.set({ id: o.party_id, label: o.party }); ['eOrDate', 'eOrDisc'].forEach(i => $(i).addEventListener('input', say));
  },
  /* the whole order at once, also the products that a search or filter hides. What was delivered stays, because the stock counts on it */
  delBill(key) {
    const all = view().bills.get(key); if (!all) return; const b = bills(all)[0], gone = all.filter(o => !o.ds.length), kept = all.filter(o => o.ds.length), ids = gone.map(o => o.id);
    const head = `<div class="info">${esc(b.party)}<br>Order Date ${dmy(b.date)} | Marketer ${esc(b.marketer)}</div>`, list = (rows, more) => `<ul class="dellist">${rows.map(o => `<li><b>${esc(o.code)}</b> - ${esc(o.name)}, ${more(o)}</li>`).join('')}</ul>`;
    const stays = kept.length ? `<p class="muted"><b>${kept.length === 1 ? '1 product stays, because it has' : num(kept.length) + ' products stay, because they have'} deliveries:</b></p>${list(kept, o => `${num(o.del)} of ${num(o.qty)} pcs delivered`)}` : '';
    if (!gone.length) return dialog('This order has deliveries', head + stays + '<p class="muted">It cannot be deleted. To stop the rest of a product, open the order with EDIT, press EDIT beside the product, and set its order quantity to what was delivered.</p>');
    dialog(kept.length ? 'Delete the products not delivered?' : 'Delete this whole order?', `${head}<p class="muted"><b>${gone.length === 1 ? '1 product' : `All ${num(gone.length)} products`}${kept.length ? ' without a delivery' : ''} will be deleted:</b></p>${list(gone, o => num(o.qty) + ' pcs')}${stays}`, { ok: 'DELETE', danger: true, save: async () => {
      const { error } = await sb.from('apex_orders').delete().in('id', ids);
      if (error) throw error.code === '23503' ? new Error('A delivery was just added to this order, so nothing was deleted. Close this and try again.') : error;
      ids.forEach(id => drop('orders', id)); return kept.length ? `${many(ids.length, 'product')} deleted from the order` : 'Order deleted';
    } });
  },
  /* a requisition is not saved anywhere: it is worked out from the pending orders. So it goes away when the orders that are short of stock go. What was delivered stays */
  delRq(id) {
    const x = requisitionOf(id); if (!x) return; const old = [...x.short].sort((a, b) => byCode(a.code, b.code) || up(a.date, b.date)), gone = old.filter(o => !o.ds.length), kept = old.filter(o => o.ds.length), ids = gone.map(o => o.id);
    const head = `<div class="info">${esc(x.party)}<br>Marketer ${esc(x.marketer)} | Requisition ${num(x.req)}</div>`, list = (rows, more) => `<ul class="dellist">${rows.map(o => `<li><b>${esc(o.code)}</b> - ${esc(o.name)}, order of ${dmy(o.date)}, ${more(o)}</li>`).join('')}</ul>`;
    const stays = kept.length ? `<p class="muted"><b>${kept.length === 1 ? '1 order product stays, because it has' : num(kept.length) + ' order products stay, because they have'} deliveries:</b></p>${list(kept, o => `${num(o.del)} of ${num(o.qty)} pcs delivered`)}` : '';
    if (!gone.length) return dialog('These orders have deliveries', head + stays + '<p class="muted">They cannot be deleted. To stop the rest of a product, open the order in Edit Order, press EDIT, and set its order quantity to what was delivered.</p>');
    dialog('Delete the orders of this requisition?', `${head}<p class="muted">A requisition comes from pending orders. To remove it, <b>${gone.length === 1 ? 'this product is deleted from the order' : `these ${num(gone.length)} products are deleted from the orders`} of this party:</b></p>${list(gone, o => num(o.qty) + ' pcs')}${stays}`, { ok: 'DELETE ORDERS', danger: true, save: async () => {
      const { error } = await sb.from('apex_orders').delete().in('id', ids);
      if (error) throw error.code === '23503' ? new Error('A delivery was just added to one of these orders, so nothing was deleted. Close this and try again.') : error;
      ids.forEach(id => drop('orders', id)); return `${many(ids.length, 'product')} deleted from the orders`;
    } });
  },
  cartDrop(key) { cart = cart.filter(x => x.key !== key); drawCart(); keepCart(); },
  cartClear() { sure('Remove all products from this list?', `${many(cart.length, 'product')} will be removed. Saved orders are not changed.`, 'REMOVE', async () => { cart = []; drawCart(); keepCart(); }); },
  delOrder(id) {
    const o = order(id); if (o.del > 0) return dialog('This product has deliveries', `<p class="muted">${num(o.del)} pcs of it are already delivered, so it cannot be deleted. To stop the rest, press EDIT and set the order quantity to ${num(o.del)}.</p>`);
    sure('Delete this product from the order?', `${esc(o.party)}, ${esc(o.code)} - ${esc(o.name)}, ${num(o.qty)} pcs.`, 'DELETE', async () => { await run(sb.from('apex_orders').delete().eq('id', id)); drop('orders', id); return 'Product deleted from the order'; });
  },
  editDelivery(id) {
    const o = order(id), ds = [...o.ds].sort((a, b) => up(a.delivery_date, b.delivery_date)), line = (k, d, n) => `<div class="drow"><label>Date<input id="ddate-${k}" class="in" type="date" value="${esc(d)}" max="${today()}"></label><label>Qty<input id="dqty-${k}" class="in" type="number" inputmode="decimal" min="0" step="any" value="${esc(n)}"></label>`;
    dialog('Edit Delivery', `<div class="info">${esc(o.party)} | ${esc(o.code)} - ${esc(o.name)}<br>Order ${num(o.qty)} | Delivered ${num(o.del)} | Pending ${num(o.pend)}</div>${ds.map((d, i) => line(i, d.delivery_date, +d.qty) + '<span></span></div>').join('') || '<p class="muted">Nothing delivered yet.</p>'}${ds.length ? '<p class="muted">Set a quantity to 0 to remove that delivery.</p>' : ''}${o.pend > 0 ? `<p class="mt"><b>Add a delivery to this order</b></p>${line('new', today(), '')}<span></span></div>` : ''}`,
      { ok: 'UPDATE DELIVERY', save: async () => {
        const ch = ds.map((d, i) => ({ d, qty: nq('dqty-' + i) || 0, date: $('ddate-' + i).value })).filter(x => x.qty !== +x.d.qty || x.date !== x.d.delivery_date).sort((a, b) => (a.qty - a.d.qty) - (b.qty - b.d.qty));
        need(ch.every(x => x.qty >= 0 && x.date), 'Enter a date and a quantity.');
        for (const x of ch) if (!x.qty) { await run(sb.from('apex_deliveries').delete().eq('id', x.d.id)); drop('deliveries', x.d.id); } else put('deliveries', await run(sb.from('apex_deliveries').update({ qty: x.qty, delivery_date: x.date }).eq('id', x.d.id).select()));
        const n = $('dqty-new') && nq('dqty-new'); if (n > 0) put('deliveries', await run(sb.from('apex_deliveries').insert({ order_id: id, qty: n, delivery_date: $('ddate-new').value || today() }).select())); const done = view().orders.find(x => x.id === id)?.pend <= 0; return 'Delivery updated' + (done === (o.pend <= 0) ? '' : `. This product is now in ${done ? 'Completed' : 'Pending'} Delivery.`);
      } });
  },
  editOpening(id) { const p = view().prods.get(id); dialog('Edit Opening Stock', `<div class="info">${esc(p.code)} - ${esc(p.name)}</div>${field('eOpen', 'Opening Qty', p.opening, 'type="number" inputmode="decimal" step="any" required')}`, { ok: 'UPDATE', save: async () => { put('products', await run(sb.from('apex_products').update({ opening_qty: nq('eOpen') }).eq('id', id).select())); return 'Opening stock saved'; } }); },
  editForecast(id) { const p = view().prods.get(id); dialog('Edit Forecast', `<div class="info">${esc(p.code)} - ${esc(p.name)}</div>${field('eFc', 'Forecast Qty', p.forecast, numeric)}`, { ok: 'UPDATE', save: async () => { need(nq('eFc') >= 0, 'Enter the quantity.', 'eFc'); put('products', await run(sb.from('apex_products').update({ forecast_qty: nq('eFc') }).eq('id', id).select())); return 'Forecast saved'; } }); },
  editReceive(id) { const r = DB.receives.get(id), p = DB.products.get(r.product_id); dialog('Edit Finish Goods', `<div class="info">${esc(p.code)} - ${esc(p.name)}</div><div class="g2">${field('eRq', 'Qty', +r.qty, numeric)}${field('eRd', 'Date', r.receive_date, `type="date" max="${today()}" required`)}</div>${field('eRv', 'Voucher No', r.voucher_no, 'maxlength="60"')}`, { ok: 'UPDATE', save: async () => { need(nq('eRq') > 0, 'Enter the quantity.', 'eRq'); put('receives', await run(sb.from('apex_receives').update({ qty: nq('eRq'), receive_date: $('eRd').value, voucher_no: $('eRv').value.trim() }).eq('id', id).select())); return 'Finish goods changed'; } }); },
  delReceive(id) { const r = DB.receives.get(id), p = DB.products.get(r.product_id); sure('Delete this entry?', `${esc(p.code)} - ${esc(p.name)}, ${num(r.qty)} pcs, voucher ${esc(r.voucher_no)}.`, 'DELETE', async () => { await run(sb.from('apex_receives').delete().eq('id', id)); drop('receives', id); return 'Entry deleted'; }); },
  /* the whole voucher at once, also the products that a search hides. The database refuses it, all or nothing, when goods of it are already delivered */
  delVoucher(key) {
    const [v] = vouchers(received().filter(r => r.key === key)); if (!v) return; const ids = v.rows.map(r => r.id);
    dialog('Delete this whole voucher?', `<div class="info">Voucher No: ${esc(v.no)}<br>Receive Date ${dmy(v.date)} | Total Qty ${num(v.qty)}</div><p class="muted"><b>${ids.length === 1 ? '1 product' : `All ${num(ids.length)} products`} will be deleted, and the stock goes down by these quantities:</b></p><ul class="dellist">${v.rows.map(r => `<li><b>${esc(r.code)}</b> - ${esc(r.name)}, ${num(r.qty)} pcs</li>`).join('')}</ul>`, { ok: 'DELETE', danger: true, save: async () => {
      const { error } = await sb.from('apex_receives').delete().in('id', ids);
      if (error) throw /not enough stock/i.test(error.message) ? new Error(`${error.message} These goods are already delivered, so nothing was deleted.`) : error;
      ids.forEach(id => drop('receives', id)); return 'Voucher deleted';
    } });
  },
  addMaster: (id, m) => act.editMaster(mas + ':', m),
  /* the panel on the right: with an id it changes that line, without one it adds a new line */
  editMaster(k, m) {
    const [t, id] = k.split(':'), r = id ? DB[t].get(id) : null, w = masters[t], name = n => field('eN', n, r ? r.name : '', `maxlength="${t === 'products' ? 300 : 200}" required`);
    dialog(`${r ? 'Edit' : 'Add'} ${w.one}`, {
      marketers: () => name('Marketer Name') + field('eDe', 'Designation', r?.designation || '', 'maxlength="200"') + field('eAr', 'Area', r?.area || '', 'maxlength="200"'),
      parties: () => `<label>Marketer Name<span class="combo"><input id="eM" class="in" placeholder="Type, then Arrow + Enter"></span></label>${name('Party Name')}${field('eAd', 'Party Address', r?.address || '', 'maxlength="500"')}${field('eDi', 'Discount %', +r?.discount_pct || 0, numeric + ' max="100"')}<p class="muted mt">The discount comes by itself in new orders of this party. It can be changed in each order. Old orders keep their discount.</p>`,
      products: () => `<div class="g2">${field('eC', 'Code', r ? r.code : '', 'maxlength="60" required')}${field('eP', 'Price', r ? +r.price : '', numeric)}</div>${name('Product Name')}${r ? '<p class="muted mt">A new price is used for new orders. Old orders keep their price.</p>' : ''}`
    }[t](), { side: true, next: !r, save: async () => {
      const v = { name: $('eN').value.trim() }; need(v.name, 'Enter the name.', 'eN');
      if (t === 'parties') { need(combos.eM.get(), 'Select a marketer from the list.', 'eM'); v.marketer_id = combos.eM.get().id; v.address = $('eAd').value.trim(); v.discount_pct = nq('eDi') || 0; need(v.discount_pct >= 0 && v.discount_pct <= 100, 'Discount must be 0 to 100.', 'eDi'); }
      if (t === 'marketers') { v.designation = $('eDe').value.trim(); v.area = $('eAr').value.trim(); }
      if (t === 'products') { v.code = $('eC').value.trim(); v.price = nq('eP'); need(v.code, 'Enter the code.', 'eC'); }
      const db = sb.from('apex_' + t); put(t, await run(r ? db.update(v).eq('id', id).select() : db.insert(v).select())); return r ? 'Saved' : w.one + ' added';
    } });
    if (t === 'parties') { combo('eM', { items: mkItems, pick: () => $('eN').focus() }); combos.eM.set(m || (r && mkItems().find(x => x.id === r.marketer_id)) || null); }
    $(t === 'products' ? 'eC' : t === 'parties' && !r && !m ? 'eM' : 'eN').focus();
  },
  async template() { const b = $('maTemplate'); b.disabled = true; try { await Master.template(mas); toast(`${masters[mas].many} template downloaded. Fill it and press IMPORT EXCEL.`); } catch (e) { toast(why(e), true); } finally { b.disabled = false; } },
  delMaster(k) {
    const [t, id] = k.split(':'), r = DB[t].get(id), used = { marketers: () => view().parties.some(p => p.marketer_id === id) && 'This marketer has parties. Move or delete them first.', parties: () => view().orders.some(o => o.party_id === id) && 'This party has orders, so it cannot be deleted.', products: () => (view().orders.some(o => o.product_id === id) || view().prods.get(id).recv.length) && 'This product has orders or finish goods, so it cannot be deleted.' }[t]();
    if (used) return dialog('Cannot delete', `<p class="muted">${used}</p>`);
    sure('Delete this?', esc((r.code ? r.code + ' - ' : '') + r.name), 'DELETE', async () => { await run(sb.from('apex_' + t).delete().eq('id', id)); drop(t, id); return 'Deleted'; });
  },
  shortcuts() {
    keysNow = myKeys(); asking = '';
    dialog('Keyboard Shortcuts', '<p class="muted">Press SET KEY. Then hold <b>Alt</b> and press 1, 2 or 3 letters one after another, for example <b>Alt + PW</b> for Party Wise. Let go of Alt to finish. Keys like F2 work too.<br><b>Esc</b> always goes one step back, from any window or page. After a shortcut it goes back to the page before.<br><b>Ctrl + click</b> on a line of the menus opens that page in a new tab.<br><b>Tab</b> goes to the next box, <b>Shift + Tab</b> to the one before.<br><b>Home</b> goes to the first line of a list, <b>End</b> to the last one.</p><div id="keyList" class="keylist"></div>', { save: async () => {
      if (asking) throw new Error('Press the keys first, or press Esc.'); const { data, error } = await sb.auth.updateUser({ data: { apex_shortcuts: { ...keysNow } } }); if (error) throw error; user = data.user; return 'Shortcuts saved';
    } }); drawKeys();
  },
  setKey(id) { asking = asking === id ? '' : id; heard = ''; wrong = false; $('dlg').querySelector('.err').textContent = ''; drawKeys(); $$('.keyset').find(b => b.dataset.id === id).focus({ preventScroll: true }); },
  dropKey(id) { delete keysNow[id]; asking = heard = ''; $('dlg').querySelector('.err').textContent = ''; drawKeys(); },
  account() { dialog('Account', `<p class="muted">Signed in as ${esc(user.email)}</p><p class="muted">For safety, you are signed out after ${IDLE} minutes without work.</p>${field('aOld', 'Current password', '', 'type="password" autocomplete="current-password" required')}${field('aNew', 'New password (10 characters or more)', '', 'type="password" autocomplete="new-password" minlength="10" maxlength="72" required')}<button type="button" class="btn white wide mt keysin" data-act="shortcuts">KEYBOARD SHORTCUTS</button><button type="button" class="btn dark wide mt" data-act="signOut">SIGN OUT</button>`, { ok: 'CHANGE PASSWORD', save: async () => { const a = await sb.auth.signInWithPassword({ email: user.email, password: $('aOld').value }); if (a.error) throw new Error('The current password is not right.'); const { error } = await sb.auth.updateUser({ password: $('aNew').value, current_password: $('aOld').value }); if (error) throw error; return 'Password changed'; } }); },
  async signOut() { shut(); notice = ''; await sb.auth.signOut({ scope: 'local' }); },
  async backupNow() { try { const id = await run(sb.rpc('apex_backup_now')); await download(id); toast('Backup saved on the server and downloaded'); if (tab === 'backup') draw.backup(); } catch (e) { toast(why(e), true); } },
  async dlBackup(id) { try { await download(id); } catch (e) { toast(why(e), true); } },
  useBackup(id) { const b = backups.find(x => x.id === id); sure('Restore this backup?', `All data goes back to ${esc(new Date(b.created_at).toLocaleString('en-GB'))}, with ${num(b.counts.orders)} order lines. A backup of the current data is saved first.`, 'RESTORE', async () => { await run(sb.rpc('apex_restore_backup', { p_id: id })); await loadAll(); return 'Backup restored'; }); },
  pickFiles: () => $('files').click(), pickOpening: () => $('fileOpening').click(), pickForecast: () => $('fileForecast').click(), pickMaster: () => $('fileMaster').click()
};
async function download(id) { const [b] = await run(sb.from('apex_backups').select('created_at,data').eq('id', id)); const d = new Date(b.created_at); Reports.save(JSON.stringify(b.data), 'application/json', `APEX_BACKUP_${iso(d)}_${p2(d.getHours())}-${p2(d.getMinutes())}.json`); }
const autoDl = () => (keep.get('apex_auto_download') ?? (matchMedia('(pointer:fine)').matches ? '1' : '0')) === '1';
async function nightly() { if (!user || !autoDl()) return; try { const [b] = await run(sb.from('apex_backups').select('id').eq('kind', 'auto').order('created_at', { ascending: false }).limit(1)); if (b && keep.get('apex_last_download') !== b.id) { keep.set('apex_last_download', b.id); await download(b.id); toast('Nightly backup downloaded'); } } catch {} }
setInterval(nightly, 300000);

/* ---------- files ---------- */
function onFiles(id, f) { $(id).addEventListener('change', async e => { const a = [...e.target.files]; e.target.value = ''; if (a.length) try { await f(a); } catch (x) { toast(why(x), true); } }); }
onFiles('files', async a => {
  const got = {}; toast('Reading files...');
  for (const f of a) { const r = /\.xlsx$/i.test(f.name) ? await OldApp.book(f) : OldApp.text(await f.text()); if (got[r.kind]) throw new Error('Two files of the same kind were chosen. Choose one of each.'); got[r.kind] = r.data; }
  if (got.new && a.length > 1) throw new Error('Choose the new APEX backup file by itself.');
  const cur = Object.fromEntries(TABLES.map(t => [t, [...DB[t].values()]])), { data, notes } = got.new ? { data: got.new, notes: [] } : OldApp.build(cur, got);
  sure(got.new ? 'Restore this backup?' : 'Import this data?', `After this the system will hold ${num(data.products.length)} products, ${num(data.marketers.length)} marketers, ${num(data.parties.length)} parties, ${num(data.orders.length)} order lines and ${num(data.receives.length)} finish goods entries. The current data is replaced. A backup of it is saved first.${notes.length ? '</p><ul>' + notes.map(n => `<li>${esc(n)}</li>`).join('') + '</ul><p>' : ''}`, got.new ? 'RESTORE' : 'IMPORT', async () => { await run(sb.rpc('apex_restore', { p: data })); await loadAll(); return got.new ? 'Backup restored' : 'Data imported'; });
});
/* one quantity for each product code: the opening stock or the forecast */
const qtyFile = (id, head, name, rpc) => onFiles(id, async ([f]) => {
  const rows = OldApp.openings((await OldApp.sheets(f))[0] || [], head); if (!rows) throw new Error(`This file has no PRODUCT CODE and ${head} QTY columns. Use the template.`);
  const wrong = head === 'FORECAST' && rows.find(r => r.qty < 0); if (wrong) throw new Error(`The forecast of ${wrong.code} is below zero. Correct the file first.`);
  const by = new Map(view().products.map(p => [p.code, p.id])), set = {}, miss = []; rows.forEach(r => by.has(r.code) ? set[by.get(r.code)] = r.qty : miss.push(r.code)); const n = Object.keys(set).length; if (!n) throw new Error('No product code in this file matches Master Data.');
  sure(`Import ${name}?`, `The ${name} of ${num(n)} products will change. Other products stay the same.${miss.length ? ` ${num(miss.length)} codes are not in the product list and will be skipped: ${esc(miss.slice(0, 8).join(', '))}${miss.length > 8 ? '...' : ''}` : ''}`, 'IMPORT', async () => { put('products', await run(sb.rpc(rpc, { p: set }))); return `${name[0].toUpperCase() + name.slice(1)} imported`; });
});
qtyFile('fileOpening', 'OPENING', 'opening stock', 'apex_set_openings'); qtyFile('fileForecast', 'FORECAST', 'forecast', 'apex_set_forecasts');
/* the file is checked first and the changes are shown; nothing is saved until IMPORT is pressed */
onFiles('fileMaster', async ([f]) => {
  toast('Reading the file...'); const { got, report } = Master.read(await OldApp.sheets(f, true)); $('toast').hidden = true;
  const kinds = Object.keys(masters).filter(k => got[k]), stop = text => dialog('This file cannot be imported', `<p class="muted">${text}</p>`), help = `Press TEMPLATE to get an empty ${masters[mas].many} file, paste your data into it, and import that file.`;
  if (!kinds.length) return stop(report ? `This looks like a report, not a list. ${help}` : `The headings in this file are not known. ${help}`);
  if (kinds.every(k => !got[k].rows.length && !got[k].skip.length)) return stop('The headings are right, but there is no data under them.');
  const { lists, save: rows } = Master.plan({ marketers: [...DB.marketers.values()], parties: [...DB.parties.values()], products: [...DB.products.values()] }, got);
  const some = (title, a, n, f) => a.length ? `<h4>${title}</h4><ul>${a.slice(0, n).map(x => `<li>${f(x)}</li>`).join('')}${a.length > n ? `<li>and ${num(a.length - n)} more</li>` : ''}</ul>` : '', arrow = (a, b) => `${esc(a)} <b>&rarr; ${esc(b)}</b>`;
  const block = k => {
    const l = lists[k], add = { products: x => `<b>${esc(x.code)}</b> - ${esc(x.name)}, price ${num(x.price)}`, parties: x => `<b>${esc(x.name)}</b>, ${esc(x.marketer)}${x.address ? ', ' + esc(x.address) : ''}, discount ${pct(x.discount_pct)}`, marketers: x => [`<b>${esc(x.name)}</b>`, esc(x.designation), esc(x.area)].filter(Boolean).join(', ') }[k];
    const show = { price: num, discount_pct: pct }, title = { discount_pct: 'discount' };
    return `<h3>${masters[k].many}</h3><div class="tiles">${[['New', l.add.length, 'in'], ['Changed', l.change.length, 'out'], ['No change', l.same, ''], ['Left out', l.skip.length, 'bad']].map(([t, n, c]) => `<div class="tile ${n ? c : ''}"><small>${t}</small><b>${num(n)}</b></div>`).join('')}</div>`
      + l.notes.map(n => `<p class="muted">${esc(n)}</p>`).join('') + some('New', l.add, 5, add) + some('New marketers, added with their parties', l.marketers || [], 8, x => `<b>${esc(x)}</b>`)
      + some('Changed', l.change, 8, x => `<b>${esc(x.code || x.name)}</b> - ${Object.keys(x.was).filter(f => x[f] !== x.was[f]).map(f => `${title[f] || f} ${arrow((show[f] || String)(x.was[f]) || 'empty', (show[f] || String)(x[f]))}`).join(', ')}`)
      + some('Left out of the import', l.skip.sort((a, b) => a.row - b.row), 8, x => `Row ${num(x.row)}: ${esc(x.why)}`);
  };
  const total = rows.products.length + rows.marketers.length + rows.parties.length;
  const body = (got.loose ? '<p class="muted">This file has no headings, so its columns were read as Code, Name, Price. Check the lines below.</p>' : '') + kinds.map(block).join('') + `<p class="info">${total ? 'Nothing is deleted. A backup is saved before the import.' : 'There is nothing to import. Everything that can be used is already in the system.'}</p>`;
  dialog('Check before import', `<div class="review">${body}</div>`, total ? { ok: 'IMPORT', save: async () => {
    await run(sb.rpc('apex_backup_now'));
    const up = async (t, a, key) => { for (let i = 0; i < a.length; i += 500) await run(sb.from('apex_' + t).upsert(a.slice(i, i + 500), { onConflict: key })); };
    try {
      await up('products', rows.products, 'code'); await up('marketers', rows.marketers, 'name');
      if (rows.parties.length) { await loadAll(); const ids = new Map([...DB.marketers.values()].map(m => [m.name, m.id])); await up('parties', rows.parties.map(({ marketer, ...p }) => ({ marketer_id: ids.get(marketer), ...p })), 'marketer_id,name'); }
    } finally { await loadAll(); }
    if (!got[mas]) mas = kinds[0]; const changes = kinds.reduce((n, k) => n + lists[k].change.length, 0);
    return `Import finished: ${num(total - changes)} added${changes ? `, ${num(changes)} changed` : ''}`;
  } } : {});
});

/* ---------- Excel and PDF ---------- */
const C = (h, w, a) => ({ h, w, a }), who = (m, p) => `Marketer: ${combos[m].get()?.label || 'All'} | Party: ${combos[p].get()?.label || 'All'}`, stamp = () => 'Date: ' + dmy(today()), R = Math.round;
const steps = a => [['Gross Amount', money(a.gross)], [`Discount (${a.pct})`, `${a.off ? '- ' : ''}${money(a.off)}`], ['Grand Total', money(a.net)]], line = a => steps(a).map(x => x.join(': ')).join(' | ').replace('Grand Total', 'GRAND TOTAL');
/* order, delivery and history files are made like their pages: the summary, the list, and then what VIEW shows for each line */
const inside = b => [...b.rows].sort((x, y) => byCode(x.code, y.code) || x.i - y.i), named = o => o.note ? `${o.name} (Note: ${o.note})` : o.name, count = b => b.rows.length === b.all ? b.all : items(b);
const span = (a, b) => a || b ? `From ${dmy(a) || 'start'} to ${dmy(b) || 'now'}` : 'All dates', dated = (f, t, by = 'Order From') => $(f).value || $(t).value ? ` | ${by.replace(' From', '')} ${span($(f).value, $(t).value)}` : '';
const facts = t => [['Order Qty', num(t.qty)], ['Delivered', num(t.del)], ['Pending', num(t.pend)], ['Completed Products', `${num(t.done)} of ${num(t.n)}`]];
const reports = {
  orders() {
    const g = orderBills(), qty = sum(g, b => b.pend), value = val(g), sums = amounts(g.flatMap(b => b.rows));
    return { n: g.length, title: 'ORDER LIST', file: 'Order_List', landscape: true, info: stamp(), tiles: [['Orders', num(g.length)], ['Products', num(sum(g, b => b.rows.length))], ['Total Order Qty', num(qty)], ...steps(sums)], parts: [
      { name: 'Order List', heading: 'ORDER LIST', cols: [C('Date', 14, 'c'), C('Party Name', 38), C('Marketer', 28), C('Products', 13, 'c'), C('Order Qty', 14, 'c'), C('Total Value', 18, 'r')], sections: [{ rows: g.map(b => [dmy(b.date), b.party, b.marketer, count(b), b.pend, R(b.value)]), total: ['', 'TOTAL', '', '', qty, R(value)] }] },
      { name: 'Party Wise Summary', heading: 'PARTY WISE SUMMARY', cols: [C('Marketer', 34), C('Party Name', 42), C('Items', 13, 'c'), C('Order Qty', 15, 'c'), C('Total Value', 20, 'r')], sections: [{ rows: groups(g.flatMap(b => b.rows)).map(x => [x.marketer, x.party, x.rows.length, x.qty, R(x.value)]), total: ['', 'TOTAL', sum(g, b => b.rows.length), qty, R(value)] }] },
      { name: 'Products', heading: 'PRODUCTS OF EACH ORDER', cols: [C('Code', 12, 'c'), C('Product Name', 42), C('Order Qty', 12, 'c'), C('Delivered', 12, 'c'), C('Pending', 12, 'c'), C('Price', 12, 'c'), C('Disc %', 11, 'c'), C('After Disc', 13, 'c'), C('Pending Value', 17, 'r')], sections: g.map(b => ({ bars: [`${dmy(b.date)} | ${b.party} | ${b.marketer} | Products: ${items(b)}`], rows: inside(b).map(o => [o.code, named(o), o.qty, o.del, o.pend, o.price, o.disc, R(o.after), R(o.value)]), total: ['', 'Subtotal', b.qty, b.del, b.pend, '', '', '', R(b.value)] })), grand: `Order Qty: ${num(qty)} | ${line(sums)}` }] };
  },
  delivery() {
    const pend = dl === 'pending', all = deliveries(), g = all.flatMap(m => m.list), t = tally(g.flatMap(b => b.rows)), name = pend ? 'Pending Delivery' : 'Completed Delivery', text = $('dlSearch').value.trim(), state = o => o.pend > 0 ? 'PENDING' : 'COMPLETED', p = (...x) => pend ? x : [];
    return { n: g.length, title: name.toUpperCase(), file: name.replace(' ', '_'), landscape: true, info: `${stamp()}${dated('dlFrom', 'dlTo', $('dlBy').textContent)}${text ? ` | Search: ${text}` : ''}`, tiles: [...facts(t).slice(0, 3), ['Products', num(t.n)]], parts: [
      { name, heading: name.toUpperCase(), cols: [C('Party Name', 42), C('Order Date', 15, 'c'), C('Products', 13, 'c'), C('Order Qty', 13, 'c'), C('Del Qty', 13, 'c'), ...p(C('Pend Qty', 13, 'c')), C('Last Delivery', 16, 'c')], sections: all.map(m => ({ bars: [`MARKETER: ${m.marketer} | Orders: ${num(m.list.length)} | Delivered: ${num(m.del)}${pend ? ` | Pending: ${num(m.pend)}` : ''}`], rows: m.list.map(b => [b.party, dmy(b.date), count(b), b.qty, b.del, ...p(b.pend), dmy(b.last)]), total: ['Subtotal', '', '', m.qty, m.del, ...p(m.pend), ''] })), grand: `GRAND TOTAL | Orders: ${num(g.length)} | Order Qty: ${num(t.qty)} | Delivered: ${num(t.del)}${pend ? ` | Pending: ${num(t.pend)}` : ''}` },
      { name: 'Products', heading: 'PRODUCTS OF EACH ORDER', cols: [C('Code', 13, 'c'), C('Product Name', 46), C('Order Qty', 13, 'c'), C('Del Qty', 13, 'c'), C('Pend Qty', 13, 'c'), C('Last Delivery', 15, 'c'), C('Status', 16, 'c')], sections: g.map(b => ({ bars: [`${dmy(b.date)} | ${b.party} | ${b.marketer} | Products: ${items(b)} | ${state(b)}`], rows: inside(b).map(o => [o.code, o.name, o.qty, o.del, o.pend, dmy(last([o])), state(o)]), total: ['', 'Subtotal', b.qty, b.del, b.pend, '', ''] })), grand: `GRAND TOTAL | Order Qty: ${num(t.qty)} | Delivered: ${num(t.del)} | Pending: ${num(t.pend)}` }] };
  },
  report() {
    const r = rowsOf.report(), info = `${stamp()} | ${who('rMarketer', 'rParty')}${dated('rFrom', 'rTo')}`;
    if (repView === 'summary') { const s = market(r), qty = sum(s, x => x.qty); return { n: s.length, title: 'PRODUCT WISE PENDING', file: 'Product_Wise_Pending', info, tiles: [['Total Models', num(s.length)], ['Qty', num(qty)], ...steps(amounts(r))], parts: [{ cols: [C('Code', 14, 'c'), C('Name', 42), C('Pend Qty', 14, 'c'), C('Parties', 14, 'c'), C('Total Value', 18, 'r')], sections: [{ rows: s.map(x => [x.code, x.name, x.qty, `${x.parties.size} Parties`, R(x.value)]), total: ['', 'TOTAL', qty, '', R(val(s))] }] }] }; }
    const g = groups(r), qty = sum(g, x => x.qty); return { n: r.length, title: 'MARKETER WISE PENDING', file: 'Marketer_Wise_Pending', landscape: true, info, tiles: [['Total Pending Qty', num(qty)], ...steps(amounts(r))], parts: [{ cols: [C('Date', 13, 'c'), C('Code', 12, 'c'), C('Name', 44), C('Order Qty', 13, 'c'), C('Price', 13, 'c'), C('Disc %', 11, 'c'), C('After Disc', 13, 'c'), C('Total', 17, 'r')], sections: g.map(x => ({ bars: [`MARKETER: ${x.marketer} | PARTY: ${x.party} | Qty: ${num(x.qty)} | Total Value: ${money(x.value)}`], rows: x.rows.map(o => [dmy(o.date), o.code, named(o), o.pend, o.price, o.disc, R(o.after), R(o.value)]), total: ['', '', 'Subtotal', x.qty, '', '', '', R(x.value)] })), grand: `Pending Qty: ${num(qty)} | ${line(amounts(r))}` }] };
  },
  history() {
    const g = histories(rowsOf.history()), t = tally(g.flatMap(x => x.rows)), state = x => [x.done && `${num(x.done)} COMPLETED`, x.open && `${num(x.open)} PENDING`].filter(Boolean).join(', '); let seller;
    return { n: g.length, title: 'ORDER HISTORY', file: 'History', landscape: true, info: `${stamp()} | ${who('hMarketer', 'hParty')}${dated('hFrom', 'hTo')}`, tiles: facts(t), parts: [
      { name: 'Party List', heading: 'PARTY LIST', cols: [C('Party Name', 36), C('Marketer', 26), C('Products', 12, 'c'), C('Order Qty', 13, 'c'), C('Delivered', 13, 'c'), C('Pending', 13, 'c'), C('Status', 30, 'c')], sections: [{ rows: g.map(x => [x.party, x.marketer, x.n, x.qty, x.del, x.pend, state(x)]), total: ['TOTAL', '', t.n, t.qty, t.del, t.pend, state(t)] }] },
      { name: 'Products', heading: 'PRODUCTS OF EACH PARTY', cols: [C('Order Date', 14, 'c'), C('Code', 13, 'c'), C('Product Name', 42), C('Order Qty', 13, 'c'), C('Delivered', 13, 'c'), C('Pending', 13, 'c'), C('Last Delivery', 15, 'c'), C('Status', 16, 'c')], sections: g.map(x => { const bars = [`PARTY: ${x.party} | Order Qty: ${num(x.qty)} | Delivered: ${num(x.del)} | Pending: ${num(x.pend)} | ${state(x)}`]; if (x.marketer !== seller) bars.unshift('MARKETER: ' + (seller = x.marketer)); return { bars, rows: x.rows.map(o => [dmy(o.date), o.code, named(o), o.qty, o.del, o.pend, dmy(last([o])), o.pend > 0 ? 'PENDING' : 'COMPLETED']), total: ['', '', 'Subtotal', x.qty, x.del, x.pend, '', ''] }; }), grand: `GRAND TOTAL | Order Qty: ${num(t.qty)} | Delivered: ${num(t.del)} | Pending: ${num(t.pend)} | ${state(t)}` }] };
  },
  receive() {
    const r = rowsOf.receive(), g = vouchers(r), qty = sum(r, x => x.qty);
    return { n: g.length, title: 'PRODUCT RECEIVE LIST', file: 'Product_Receive_List', info: `${stamp()} | ${span($('fgFrom').value, $('fgTo').value)}`, tiles: [['Vouchers', num(g.length)], ['Products', num(r.length)], ['Total Received Qty', num(qty)]], parts: [
      { name: 'Receive List', heading: 'RECEIVE LIST', cols: [C('Date', 16, 'c'), C('Voucher No', 36), C('Products', 14, 'c'), C('Total Qty', 16, 'c')], sections: [{ rows: g.map(v => [dmy(v.date), v.no, count(v), v.qty]), total: ['', 'TOTAL', '', qty] }] },
      { name: 'Products', heading: 'PRODUCTS OF EACH VOUCHER', cols: [C('Code', 16, 'c'), C('Product Name', 50), C('Qty', 16, 'c')], sections: g.map(v => ({ bars: [`${dmy(v.date)} | Voucher No: ${v.no} | Products: ${items(v)}`], rows: v.rows.map(x => [x.code, x.name, x.qty]), total: ['', 'Subtotal', v.qty] })), grand: `GRAND TOTAL | Received Qty: ${num(qty)}` }] };
  },
  requisition() {
    const a = $('rqFrom').value, b = $('rqTo').value, info = `${stamp()} | ${$('rqMode').value === 'all' ? 'All products' : 'Requisition only'} | ${withFc() ? 'With' : 'Without'} forecast${a || b ? ` | Orders from ${dmy(a) || 'start'} to ${dmy(b) || 'now'}` : ''}`;
    if (rqView === 'party') { const g = rowsOf.partyRequisition(), req = sum(g, x => x.req), n = g.filter(x => x.id !== FC).length; return { n: g.length, title: 'PARTY WISE REQUISITION', file: 'Party_Wise_Requisition', info, tiles: [['Total Parties', num(n)], ...(withFc() ? [['Forecast Requisition', num(req - sum(g.filter(x => x.id !== FC), x => x.req))]] : []), ...(rqBelow() ? [['Stock below zero (no party)', num(rqBelow())]] : []), ['Total Requisition', num(req)]], parts: [{ cols: [C('Code', 14, 'c'), C('Product Name', 44), C('Pending Order', 15, 'c'), C('From Stock', 14, 'c'), C('Requisition', 15, 'c')], sections: g.map(x => ({ bars: [`${x.id === FC ? 'FORECAST (extra quantity)' : `MARKETER: ${x.marketer} | PARTY: ${x.party}`} | Total Requisition: ${num(x.req)}`], rows: x.rows.map(p => [p.code, p.name, p.order, p.from, p.req]), total: ['', 'Subtotal', x.order, x.from, x.req] })), grand: `GRAND TOTAL | Parties: ${num(n)} | Requisition: ${num(req)}` }] }; }
    const r = rowsOf.requisition(); return { n: r.length, title: 'PRODUCT WISE REQUISITION', file: 'Product_Wise_Requisition', info, parts: [{ cols: [C('SL', 7, 'c'), C('Code', 14, 'c'), C('Product Name', 42), C('Current Stock', 15, 'c'), C('Total Order', 14, 'c'), ...(withFc() ? [C('Forecast', 13, 'c')] : []), C('Total Requisition', 17, 'c')], sections: [{ rows: r.map((p, i) => [i + 1, p.code, p.name, p.stock, p.order, ...(withFc() ? [p.forecast] : []), p.req]) }] }] };
  },
  movement() {
    const m = rowsOf.movement(), heading = `${m.one ? `${m.one.code} - ${m.one.name}` : 'All Products'} | ${m.dates}`, rep = { title: 'PRODUCT REPORT', info: `${stamp()}${m.one ? ` | ${m.monthly ? 'Monthly' : 'Daily'}` : ''}`, tiles: [['Opening Stock', num(m.opening)], ['Received', num(m.receive)], ['Sales', num(m.sold)], ['Closing Stock', num(m.closing)]] };
    if (m.one) return { ...rep, n: m.one.rows.length, file: 'Product_Report_' + m.one.code.replace(/[^\w-]+/g, '_'), parts: [{ heading, cols: [C(m.monthly ? 'Month' : 'Date', 24, 'c'), C('Received', 18, 'c'), C('Sales', 18, 'c'), C('Stock After', 20, 'c')], sections: [{ rows: m.one.rows.map(r => [m.monthly ? monthName(r.key) : dmy(r.key), r.receive, r.sold, r.stock]), total: ['TOTAL', m.receive, m.sold, m.closing] }] }] };
    return { ...rep, n: m.list.length, file: 'Product_Report', parts: [{ heading, cols: [C('Code', 14, 'c'), C('Product Name', 44), C('Received', 14, 'c'), C('Sales', 14, 'c'), C('Closing Stock', 16, 'c')], sections: [{ rows: m.list.map(p => [p.code, p.name, p.receive, p.sold, p.closing]), total: ['', 'TOTAL', sum(m.list, p => p.receive), sum(m.list, p => p.sold), ''] }] }] };
  },
  stock() { const r = rowsOf.stock(), a = $('stFrom').value, b = $('stTo').value; return { n: r.length, title: 'STOCK REPORT', file: 'Stock_Report', info: `${a || b ? `From ${dmy(a) || 'start'} to ${dmy(b) || 'now'}` : 'All dates'} | Total Products: ${r.length}`, parts: [{ cols: [C('SL', 7, 'c'), C('Code', 14, 'c'), C('Product Name', 42), C('Current Stock', 17, 'c')], sections: [{ rows: r.map(p => [p.sl, p.code, p.name, p.closing]) }] }] }; },
  template() { const r = view().products; return { n: r.length, plain: true, title: 'OPENING', file: 'Opening_Template', parts: [{ cols: [C('PRODUCT CODE', 18), C('PRODUCT NAME', 42), C('OPENING QTY', 16, 'c')], sections: [{ rows: r.map(p => [p.code, p.name, p.opening]) }] }] }; },
  forecast() { const r = view().products; return { n: r.length, plain: true, title: 'FORECAST', file: 'Forecast_Template', parts: [{ cols: [C('PRODUCT CODE', 18), C('PRODUCT NAME', 42), C('FORECAST QTY', 16, 'c')], sections: [{ rows: r.map(p => [p.code, p.name, p.forecast]) }] }] }; },
  /* the list that is open, with its search */
  master() {
    const rows = masterRows(), w = masters[mas], text = $('maSearch').value.trim(), n = new Map(); view().parties.forEach(p => n.set(p.marketer_id, (n.get(p.marketer_id) || 0) + 1));
    const [cols, line] = { products: [[C('Code', 16), C('Product Name', 52), C('Price', 16, 'r')], p => [p.code, p.name, p.price]], parties: [[C('Party Name', 36), C('Address', 42), C('Marketer', 26), C('Discount %', 14, 'c')], p => [p.name, p.address || '', p.marketer, +p.discount_pct || 0]], marketers: [[C('Marketer Name', 36), C('Designation', 28), C('Area', 28), C('Parties', 12, 'c')], m => [m.name, m.designation || '', m.area || '', n.get(m.id) || 0]] }[mas];
    return { n: rows.length, title: w.many.toUpperCase(), file: w.many, info: `${stamp()} | Total: ${num(rows.length)}${text ? ` | Search: ${text}` : ''}`, parts: [{ name: w.many, cols, sections: [{ rows: rows.map(line) }] }] };
  }
};
/* on paper a requisition has an empty column at the end to write in; the other columns are only as wide as their longest text (reports.js, fit), the product name as the longest name of all products */
function withComments(rep) {
  rep.fit = true;
  rep.parts.forEach(p => { p.cols.find(c => c.h === 'Product Name').room = view().products.map(x => x.name); p.cols.push({ ...C('Comments', 0), fixed: p.cols[0].h === 'SL' ? 25.5 : 27 }); p.sections.forEach(s => { s.rows.forEach(r => r.push('')); s.total?.push(''); }); });
}
async function output(kind, name, b) {
  const rep = reports[name](); if (!rep.n) return toast('There is nothing to export.', true); rep.file += '_' + today(); b.disabled = true; if (name === 'requisition' && kind !== 'xlsx') withComments(rep);
  if (kind === 'print' && window.ApexPhone) { kind = 'pdf'; toast('The PDF is being saved. Press OPEN, then print it from there.'); } /* the Android app cannot print by itself */
  try { if (kind === 'pdf' && /[^\u0000-\u024f\u2010-\u2026]/.test(JSON.stringify(rep.parts))) toast('Bangla letters do not print in the PDF. Use EXCEL for those.', true); await Reports[kind](rep); } catch (e) { toast(why(e), true); } finally { b.disabled = false; }
}

/* ---------- events ---------- */
/* the pages that were visited, each one once, so that Esc can go back page by page on a small screen. On a computer Esc closes a page that was opened from the menu and shows the manager names of its menu again, to choose the next page.
   A page that was opened with a shortcut goes back to the page before it, as it was left, also over several pages */
let trail = [], byKey = false;
const here = () => ({ page: [tab, ...({ inventory: inv === 'requisition' ? [inv, rqView] : [inv], report: [repView], master: [mas], delivery: [dl], order: [ord] }[tab] || [])].join(), tab, ord, inv, repView, rqView, mas, dl });
const showRq = v => { rqModes[rqView] = $('rqMode').value; rqView = v; $('rqMode').value = rqModes[v]; };
const showMas = v => { if (mas !== v) { mas = v; at.maTable = ''; $('maSearch').value = ''; delete limits.master; } };
/* a list and its edit page use the same search boxes: they are emptied when the other one opens */
let ordOf = 'list', dlOf = 'pending', fgOf = 'receives';
const empty = (...l) => l.forEach(i => $(i).value = '');
const showDl = v => { dl = v; if (v !== 'entry' && dlOf !== v) { dlOf = v; empty('dlSearch', 'dlFrom', 'dlTo'); delete limits.delivery; } };
const showOrd = v => { ord = v; if (v !== 'entry' && ordOf !== v) { ordOf = v; empty('oeSearch', 'oeMarketer', 'oeFrom', 'oeTo'); $('oeDate').value = 'all'; $('oeSort').value = 'new'; delete limits.orders; } };
const showInv = v => { inv = v; if ((v === 'receives' || v === 'editReceive') && fgOf !== v) { fgOf = v; empty('fgFrom', 'fgTo', 'fgSearch'); delete limits.receive; } };
const go = f => {
  const was = { ...here(), y: scrollY, line: at[inv === 'stock' ? 'stTable' : 'rqTable'], limits: { ...limits }, boxes: $$('main [data-f]').filter(x => shows(x) && !DAILY.includes(x.id)).map(x => [x.id, x.value]), lists: $$('main .scroll').filter(shows).map(x => x.scrollTop) }; clearTimeout(hoverTimer); closeMenu(!!document.activeElement.closest('.menu')); sidePage = ''; exact(false); f(); const now = here().page;
  if (now !== was.page) trail = firstPage() ? [...trail.filter(p => p.page !== was.page && p.page !== now), was] : byKey ? [...trail, was].slice(-50) : []; render(); scrollTo(0, 0); anew = true;
};
/* The long lists are laid out part by part, as they come into sight. A page that opens again where it was left needs its exact height, so then everything is laid out at once */
const exact = on => document.documentElement.classList.toggle('exact', on);
function goBack() {
  if (!firstPage() && !trail.at(-1)?.tab) { if (!tab) { if (side()) sideName().focus(); return; } const b = nowOn(); tab = ''; trail = []; render(); atTop(); scrollTo(0, 0); return menuAgain(b); }
  const p = trail.pop() || (tab === firstPage() && (!tab || ord === 'entry') ? null : { tab: firstPage(), ord: 'entry', y: 0 }); if (!p) return; tab = p.tab;
  if (tab === 'order') showOrd(p.ord); if (tab === 'inventory') { showInv(p.inv); if (inv === 'requisition') { showRq(p.rqView); at.rqTable = p.line; } if (inv === 'stock') at.stTable = p.line; }
  if (tab === 'report') repView = p.repView; if (tab === 'master') showMas(p.mas); if (tab === 'delivery') showDl(p.dl);
  p.boxes?.forEach(([i, v]) => { $(i).value = v; }); if (p.limits) limits = p.limits;
  exact(p.y > 0); render(); atTop(); if (lined()) { mark(lined(), true); $(lined()).querySelector('tr.on')?.scrollIntoView({ block: 'nearest' }); } if (p.lists) $$('main .scroll').filter(shows).forEach((x, i) => { x.scrollTop = p.lists[i] || 0; }); scrollTo(0, p.y);
}
/* On a computer the managers of the chosen name stand in a column at the left of the page, and they stay there. A press on a manager opens its lines under it, and what is pressed there opens at the right side.
   The column changes with a press on SALES, INVENTORY or BACKUP, with Left and Right, and with the page, and then it shows only the managers. A small window and a phone have no room for it: there the lists drop down as below */
const wide = matchMedia('(min-width:1000px) and (min-height:501px)'), side = () => wide.matches && !document.documentElement.classList.contains('phone');
let sideOf = 'sales', sidePage = ''; const nameOf = b => b.dataset.menu || b.dataset.tab, sideName = () => $$('#tabs button').find(b => nameOf(b) === sideOf);
/* a line is in sight when its manager is open */
const managerOf = b => b.closest('.grp')?.querySelector('[data-fold]'), inSight = b => !b.closest('.sub')?.hidden;
function sideMenu(name) {
  const on = side(), was = document.documentElement.classList.contains('side'), page = here().page, before = sideOf; if (!on && !was) return;
  if (name) sideOf = name; else if (page !== sidePage) { const m = nowOn()?.closest('.menu').id.slice(5) || tab; if (m) sideOf = m; } sidePage = page;
  if (on !== was) { closeMenu(); $$('.menu').forEach(m => { m.style.left = m.style.top = m.style.maxHeight = ''; }); document.documentElement.classList.toggle('side', on); if (on) fitMenus(); }
  if (name || on !== was || sideOf !== before) $$('.menu [data-fold]').forEach(x => { x.setAttribute('aria-expanded', false); x.nextElementSibling.hidden = true; });
  $$('#tabs button').forEach(b => { if (on || b.dataset.menu) b.setAttribute('aria-expanded', on && nameOf(b) === sideOf); else b.removeAttribute('aria-expanded'); });
  $$('.menu').forEach(m => {
    m.hidden = !on || m.id !== 'menu-' + sideOf; const l = $$('button', m), line = l.find(x => x.getAttribute('aria-current') === 'true'), now = [line, document.activeElement, line && managerOf(line)].find(x => l.includes(x) && inSight(x)) || l[0];
    l.forEach(x => { x.tabIndex = !on || x === now ? 0 : -1; }); /* Tab stops once in the column */
    if (on && !m.hidden) m.scrollTop = Math.max(Math.min(m.scrollTop, now.offsetTop - 40), now.offsetTop + now.offsetHeight + 8 - m.clientHeight); /* on a low screen the column moves by itself */
  });
}
const sideLine = () => $$('#menu-' + sideOf + ' button').find(x => x.tabIndex === 0);
wide.addEventListener('change', () => sideMenu());
/* the lists that drop down from the names in the menu */
let menuOf = null, byHover = false, bySelf = false, hoverTimer = 0;
/* one main name of a menu is open at a time */
function setFold(b, open) { $$('[data-fold]', b.closest('.menu')).forEach(x => { const on = open && x === b; x.setAttribute('aria-expanded', on); x.nextElementSibling.hidden = !on; }); if (open) b.nextElementSibling.lastElementChild.scrollIntoView({ block: 'nearest' }); }
function closeMenu(back) { if (!menuOf) return; $('menu-' + menuOf.dataset.menu).hidden = true; menuOf.setAttribute('aria-expanded', 'false'); byHover = bySelf = false; if (back) menuOf.focus({ preventScroll: true }); menuOf = null; }
/* both menus are as wide as the longest line of the two, and a little more. The column at the left reaches to the divider between INVENTORY and BACKUP */
function fitMenus() {
  const w = $$('.mega').map(m => { const was = m.hidden; m.classList.add('size'); m.hidden = false; const x = m.getBoundingClientRect().width; m.hidden = was; m.classList.remove('size'); return x; }), t = $('tabs').querySelector('[data-menu=inventory]');
  if (side()) w.push(t.getBoundingClientRect().right - $('tabs').getBoundingClientRect().left - 2);
  document.documentElement.style.setProperty('--menu', Math.ceil(Math.max(...w)) + 2 + 'px');
}
/* a menu always opens with only its manager names; the lines of one come with a press */
function openMenu(name, b, first) {
  const same = menuOf === b; closeMenu(); if (same && !first) return;
  const m = $('menu-' + name), h = $('head').getBoundingClientRect(); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); fitMenus(); m.hidden = false; const f = m.querySelector('[data-fold]'); if (f) setFold(f, false); m.scrollTop = 0; const r = b.getBoundingClientRect(), top = r.bottom - h.top + 6;
  m.style.left = Math.max(8, Math.min(r.left - h.left, h.width - m.offsetWidth - 8)) + 'px'; m.style.top = top + 'px'; m.style.maxHeight = Math.max(130, innerHeight - r.bottom - 16) + 'px';
  b.setAttribute('aria-expanded', 'true'); menuOf = b; if (first) (m.querySelector('[aria-current=true]')?.closest('.grp') || m).querySelector('button').focus();
}
/* on a computer the menu of the first page is open as soon as the app opens. The first press on its name keeps it, and Tab goes to the boxes of the page as before */
function firstMenu() {
  if (side()) { sideMenu('sales'); if (!document.querySelector('dialog[open]')) sideName().focus({ preventScroll: true }); document.fonts?.ready.then(fitMenus); return; }
  if (!matchMedia('(min-width:601px) and (hover:hover)').matches || document.documentElement.classList.contains('phone') || document.querySelector('dialog[open]')) return;
  const b = $('tabs').querySelector('[aria-current=true]') || $('tabs').querySelector('button'); b.focus({ preventScroll: true }); if (!b.dataset.menu) return;
  openMenu(b.dataset.menu, b); bySelf = true; document.fonts?.ready.then(() => { if (menuOf) fitMenus(); });
}
/* the menu of a page that was closed, with the manager that the page is in marked. BACKUP has no list, so its name is marked */
function menuAgain(line) {
  if (side()) { (!line ? sideLine() : inSight(line) ? line : managerOf(line)).focus({ preventScroll: true }); return sideMenu(); }
  if (!line) return $('tabs').querySelector('[data-tab]').focus({ preventScroll: true });
  const name = line.closest('.menu').id.slice(5); openMenu(name, $('tabs').querySelector(`[data-menu=${name}]`)); bySelf = true; line.closest('.grp').querySelector('button').focus();
}
/* a mouse that rests on the name opens the list too; leaving it closes the list only after a short wait */
const later = (f, ms) => { clearTimeout(hoverTimer); hoverTimer = setTimeout(f, ms); };
$$('[data-menu], .menu').forEach(x => {
  x.addEventListener('pointerenter', e => { if (e.pointerType !== 'mouse' || side()) return; clearTimeout(hoverTimer); if (x.dataset.menu && menuOf !== x) later(() => { openMenu(x.dataset.menu, x); byHover = true; }, menuOf ? 60 : 90); });
  x.addEventListener('pointerleave', e => { if (e.pointerType !== 'mouse') return; clearTimeout(hoverTimer); if (byHover) later(closeMenu, 350); });
});
document.addEventListener('pointerdown', e => { if (menuOf && !e.target.closest('.menu') && e.target.closest('button') !== menuOf) closeMenu(); });
/* The menus with the arrow keys: Left and Right always go over SALES, INVENTORY and BACKUP, from the page, from a menu and from its lines. Down goes into the open menu, Up and Down go over its lines.
   Enter opens a manager or a page, Esc goes one step back: first the lines of a manager close and the three names stay, then the menu closes. F10 comes to the menus from anywhere. A box with something in it, a date and a choice list keep Left and Right for themselves */
function beside(b, by, into) {
  const l = $$('#tabs button').filter(x => x.offsetParent), to = l[(l.indexOf(b) + by + l.length) % l.length]; clearTimeout(hoverTimer); closeMenu(); byHover = false; to.focus(); if (side()) { sideMenu(nameOf(to)); if (into) sideLine().focus(); } else if (to.dataset.menu) openMenu(to.dataset.menu, to, into);
}
const ownSides = t => !!t.closest('select, [contenteditable]') || t.matches('input, textarea') && !/^(checkbox|radio|button|submit)$/.test(t.type) && (t.value !== '' || /^(date|time|month|range)$/.test(t.type) || t.validity.badInput);
document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || !user) return;
  const t = e.target, b = t.closest?.('#tabs button'), m = (menuOf || side()) && t.closest?.('.menu'), by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], did = () => e.preventDefault(), at = () => side() && sideName() || menuOf || $('tabs').querySelector('[aria-current=true]') || $('tabs').querySelector('button');
  if (e.key === 'Tab' && bySelf && tab) { closeMenu(); document.activeElement.blur(); been[''] = null; }
  else if (e.key === 'Escape' && menuOf) { did(); if (e.repeat) return; /* a long press does not close the menu that it just opened */ const x = $('menu-' + menuOf.dataset.menu).querySelector('[data-fold][aria-expanded=true]'); if (x) { byHover = false; setFold(x, false); x.focus(); } else closeMenu(true); }
  else if (document.querySelector('dialog[open]')) return;
  else if (e.key === 'Escape' && side() && !tab && m?.querySelector('[data-fold][aria-expanded=true]')) { did(); const x = m.querySelector('[data-fold][aria-expanded=true]'); setFold(x, false); x.focus(); sideMenu(); }
  else if (e.key === 'F10') { did(); at().focus(); }
  else if (by && !ownSides(t)) { did(); beside(b || at(), by, !!m); }
  else if (b && e.key === 'ArrowDown') { did(); if (side()) sideLine().focus(); else if (!b.dataset.menu) b.click(); else if (menuOf === b) { byHover = false; $('menu-' + b.dataset.menu).querySelector('button').focus(); } else openMenu(b.dataset.menu, b, true); }
  else if (m && ['ArrowDown', 'ArrowUp', ...(side() && tab ? [] : ['Home', 'End'])].includes(e.key)) { did(); const l = $$('button', m).filter(x => x.offsetParent), i = l.indexOf(t); l[{ ArrowDown: (i + 1) % l.length, ArrowUp: (i - 1 + l.length) % l.length, Home: 0, End: l.length - 1 }[e.key]].focus(); }
});
/* ---------- keyboard shortcuts ----------
   The user chooses the keys. They are kept with the account, so they are the same on every computer.
   A key is remembered by its place on the keyboard (KeyO), so it also works while a Bangla keyboard is on. */
const JOBS = [
  ['Sales: Entry Manager', [['order', 'Order Entry', '[data-ord=entry]', () => $(combos.oParty.get() ? 'oProduct' : 'oMarketer').focus()], ['delivery', 'Delivery Entry', '[data-dl=entry]', () => $(combos.dParty.get() ? 'dProduct' : 'dMarketer').focus()], ['deliver', 'Pending Delivery', '[data-dl=deliver]']]],
  ['Sales: Report Manager', [['orderList', 'Order List', '[data-ord=list]'], ['completed', 'Completed Delivery', '[data-dl=completed]'], ['pendingList', 'Pending Delivery', '[data-dl=pending]'], ['grouped', 'Marketer Wise Pending', '[data-rv=grouped]'], ['summary', 'Product Wise Pending', '[data-rv=summary]'], ['history', 'Order History', '[data-tab=history]']]],
  ['Sales: Edit Manager', [['editOrder', 'Edit Order', '[data-ord=edit]'], ['editDelivery', 'Edit Delivery', '[data-dl=edit]'], ['parties', 'Edit Customer', '[data-mas=parties]'], ['addParty', 'Add New Party', '[data-mas=parties]', () => act.addMaster('')], ['marketers', 'Edit Marketer', '[data-mas=marketers]'], ['addMarketer', 'Add New Marketer', '[data-mas=marketers]', () => act.addMaster('')]]],
  ['Inventory: Entry Manager', [['opening', 'Opening Stock', '[data-inv=opening]'], ['forecast', 'Forecast', '[data-inv=forecast]'], ['receive', 'Finish Goods Receive', '[data-inv=receive]', () => $('fgVoucher').focus()]]],
  ['Inventory: Report Manager', [['receiveList', 'Product Receive List', '[data-inv=receives]'], ['stock', 'Stock Report', '[data-inv=stock]'], ['movement', 'Product Report', '[data-inv=movement]'], ['rqParty', 'Party Wise Requisition', '[data-rq=party]'], ['rqProduct', 'Product Wise Requisition', '[data-rq=product]']]],
  ['Inventory: Edit Manager', [['editReceive', 'Edit Receive', '[data-inv=editReceive]'], ['products', 'Edit Product', '[data-mas=products]'], ['addProduct', 'Add New Product', '[data-mas=products]', () => act.addMaster('')]]],
  ['Backup', [['backup', 'Backup', '[data-tab=backup]']]]
], ALLJOBS = JOBS.flatMap(g => g[1]);
/* one to three letters or numbers with Alt or Ctrl held (Alt+KeyP+KeyW is written "Alt + PW"), or one of F1 to F12 */
const ISKEY = /^((Ctrl|Alt|Shift)\+)*(F\d{1,2}|(Key[A-Z]|Digit\d)(\+(Key[A-Z]|Digit\d)){0,2})$/, held = k => k.match(/^((Ctrl|Alt|Shift)\+)*/)[0], letters = k => k.slice(held(k).length).split('+');
const keyName = k => held(k).replaceAll('+', ' + ') + letters(k).map(x => x.replace(/Key|Digit/, '')).join('');
const myKeys = () => { const m = user?.user_metadata?.apex_shortcuts; return Object.fromEntries(ALLJOBS.map(([id]) => [id, m?.[id]]).filter(([, k]) => typeof k === 'string' && ISKEY.test(k))); };
const holding = e => (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : ''), added = (k, e) => k && held(k) === holding(e) ? k + '+' + e.code : holding(e) + e.code;
let keysNow = {}, asking = '', heard = '', typed = '', typedTimer = 0, wrong = false; /* after wrong keys the rest is not read until Alt or Ctrl is let go */
/* why these keys cannot be used, or '' */
function badKey(k) {
  const h = held(k), l = letters(k), ctrl = h.includes('Ctrl') && !h.includes('Alt'), one = x => keyName(h + x); if (!ISKEY.test(k)) return 'Use letters, numbers or F1 to F12, for example Alt + PW.';
  if (!/^F\d/.test(l[0]) && !/Ctrl|Alt/.test(h)) return `${keyName(k)} is needed for typing. Hold Alt with it, for example Alt + ${keyName(l[0])}.`;
  const taken = l.find((x, i) => ctrl && (/^Key[NTW]$|^Digit/.test(x) || !i && x === 'KeyR') || /^F(5|11|12)$/.test(x) || x === 'F4' && /Ctrl|Alt/.test(h)); if (taken) return `${one(taken)} belongs to the browser. ${ctrl ? 'Use Alt, or other letters.' : 'Choose other keys.'}`;
  return h === 'Ctrl+' && /^Key[ACVXYZ]$/.test(l[0]) ? `${one(l[0])} is needed for copy, paste and undo. Use Alt, or start with another letter.` : '';
}
/* the keys pressed after SET KEY are taken when Alt or Ctrl is let go */
function takeKey() {
  const k = heard, id = asking, err = $('dlg').querySelector('.err'), other = ALLJOBS.find(([x]) => x !== id && keysNow[x] === k); heard = '';
  if (other) { err.textContent = `${keyName(k)} is already used for "${other[1]}". Choose other keys, or remove it there first.`; return drawKeys(); }
  keysNow[id] = k; asking = ''; err.textContent = ''; drawKeys(); $$('.keyset').find(b => b.dataset.id === id).focus({ preventScroll: true });
}
const listening = () => asking && $('dlg').open && $('keyList');
function runJob(k) { const m = myKeys(), job = ALLJOBS.find(([id]) => m[id] === k); typed = ''; clearTimeout(typedTimer); if (!job) return; shutWin(); byKey = true; try { document.querySelector('#head ' + job[2]).click(); } finally { byKey = false; } job[3]?.(); }
function drawKeys() { const y = $('keyList').scrollTop; $('keyList').innerHTML = JOBS.map(([t, l]) => `<h3>${t}</h3>${l.map(([id, name]) => `<div class="keyrow"><span>${name}</span><button type="button" class="btn xs keyset ${asking === id ? 'ask' : keysNow[id] ? '' : 'white'}" data-act="setKey" data-id="${id}" aria-label="Keys for ${name}">${asking === id ? 'PRESS KEYS...' : keysNow[id] ? keyName(keysNow[id]) : 'SET KEY'}</button>${keysNow[id] ? `<button type="button" class="btn xs red" data-act="dropKey" data-id="${id}" aria-label="Remove the keys of ${name}">X</button>` : '<i></i>'}</div>`).join('')}`).join(''); $('keyList').scrollTop = y; }
addEventListener('keydown', e => {
  if (!user || !loaded || e.isComposing && !e.altKey && !e.ctrlKey) return; const only = /^(Control|Alt|Shift|Meta|OS)/.test(e.code) || !e.code;
  if (listening()) {
    e.preventDefault(); e.stopPropagation(); if (e.repeat) return; const err = $('dlg').querySelector('.err'), show = t => { document.querySelector('.keyset.ask').textContent = t; };
    if (e.key === 'Escape') { asking = heard = ''; wrong = false; err.textContent = ''; return drawKeys(); }
    if (wrong) return; if (only) { if (!heard && holding(e)) show(holding(e).replaceAll('+', ' + ') + '...'); return; }
    heard = added(heard, e); err.textContent = e.metaKey ? 'Use Alt or Ctrl.' : badKey(heard); if (err.textContent) { heard = ''; wrong = !!(e.ctrlKey || e.altKey); return show('PRESS KEYS...'); }
    if (/^F\d/.test(e.code) || letters(heard).length === 3) return takeKey(); return show(keyName(heard) + '...');
  }
  if (only || !e.altKey && !e.ctrlKey && !/^F\d/.test(e.code)) return;
  const all = Object.values(myKeys()), longer = k => all.some(x => x.startsWith(k + '+')), fits = k => all.includes(k) || longer(k); if (e.repeat && typed.endsWith(e.code)) return e.preventDefault();
  const k = [added(typed, e), holding(e) + e.code].find(fits); if (!k) { typed = ''; return; }
  e.preventDefault(); e.stopPropagation(); if (e.repeat) return;
  if ($('dlg').open) { typed = ''; return toast('Save or close the open window first.', true); } /* nothing half written may be lost */
  if (!longer(k)) return runJob(k); typed = k; clearTimeout(typedTimer); /* Alt + P waits, because Alt + PW may be coming */
}, true);
addEventListener('keyup', e => {
  if (!/^(Control|Alt)/.test(e.code) || e.altKey || e.ctrlKey) return;
  if (listening()) { e.preventDefault(); wrong = false; if (heard) takeKey(); else drawKeys(); return; }
  if (!typed) return; e.preventDefault(); if (Object.values(myKeys()).includes(typed)) return runJob(typed); clearTimeout(typedTimer); typedTimer = setTimeout(() => { typed = ''; }, 1200); /* Alt may be let go between two letters */
}, true);
addEventListener('blur', () => { typed = ''; wrong = false; if (heard) { heard = ''; if (listening()) drawKeys(); } });
$('dlg').addEventListener('close', () => { asking = heard = ''; });
addEventListener('resize', () => { closeMenu(); if (side()) fitMenus(); }); $('tabs').addEventListener('scroll', () => { if (menuOf) { const r = menuOf.getBoundingClientRect(), m = $('menu-' + menuOf.dataset.menu), h = $('head').getBoundingClientRect(); m.style.left = Math.max(8, Math.min(r.left - h.left, h.width - m.offsetWidth - 8)) + 'px'; } }, { passive: true });
/* a page of the menus opens in a new tab of the browser with Ctrl + click, Ctrl + Enter or the middle button of the mouse. The address of the new tab says which page (#inv=stock) */
const PAGES = ['tab', 'ord', 'dl', 'rv', 'mas', 'inv', 'rq'], pageLine = e => { const b = e.target.closest?.('#head button'), k = b && PAGES.find(x => b.dataset[x]); return k && `#${k}=${b.dataset[k]}`; };
const newTab = e => { const p = pageLine(e); if (p) { e.preventDefault(); open(location.pathname + location.search + p, '_blank', 'noopener'); } return !!p; };
document.addEventListener('mousedown', e => { if (e.button === 1 && pageLine(e)) e.preventDefault(); }); document.addEventListener('auxclick', e => { if (e.button === 1) newTab(e); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.repeat && user && !document.querySelector('dialog[open]')) newTab(e); });
function askedPage() { const m = /^#(tab|ord|dl|rv|mas|inv|rq)=(\w+)$/.exec(location.hash); if (!m) return; history.replaceState(null, '', location.pathname + location.search); return document.querySelector(`#head [data-${m[1]}="${m[2]}"]`); }
/* one click of the mouse only marks a line, two open what is behind it. A finger opens it with one touch, and so does Enter */
let finger = false, clicked = null; document.addEventListener('pointerdown', e => { finger = e.pointerType === 'touch'; }, true);
const lineAt = e => { const l = e.target.closest('tbody tr'); return [l, l?.closest(LISTS + ', #winTable')]; };
document.addEventListener('mousedown', e => {
  if (finger || e.button) return; const [l, list] = lineAt(e); if (list && !l.matches('.on')) { if (list.id !== 'winTable') onlyIn(list); mark(list.id, false, l); } /* in one step: never two lines at a time */
  if (e.detail > 1 && l?.matches('.line') && !e.target.closest('button')) e.preventDefault(); /* the second click does not mark a word */
});
document.addEventListener('click', e => {
  if ((e.ctrlKey || e.metaKey) && newTab(e)) return;
  const [l, list] = lineAt(e); if (list) { if (list.id !== 'winTable') onlyIn(list); mark(list.id, !e.target.closest('button, input') && getSelection().isCollapsed, l); }
  let b = e.target.closest('button, tr.tap'); const again = l && clicked === l && e.detail === 2; clicked = l;
  if (list && e.detail && !finger && !e.target.closest('button')) { if (!again) return; b ||= l.querySelector('[data-act=viewRq]'); }
  if (!b) return; const d = b.dataset;
  if (side() && d.menu) { sideMenu(d.menu); if (!e.detail && document.activeElement === b) sideLine().focus(); return; } /* Enter goes into the column */
  if (d.fold !== undefined) { byHover = false; setFold(b, b.getAttribute('aria-expanded') !== 'true'); sideMenu(); return; }
  if (d.menu) { clearTimeout(hoverTimer); if (menuOf === b && (byHover || bySelf)) byHover = bySelf = false; else openMenu(d.menu, b); return; }
  if (d.tab) go(() => tab = d.tab); else if (d.inv) { go(() => { tab = 'inventory'; showInv(d.inv); at.stTable = at.fcTable = ''; }); if (inv === 'stock') mark('stTable', true); } else if (d.rv) go(() => { tab = 'report'; repView = d.rv; });
  else if (d.ord) go(() => { tab = 'order'; showOrd(d.ord); });
  else if (d.mas) go(() => { tab = 'master'; showMas(d.mas); at.maTable = ''; });
  else if (d.dl) go(() => { tab = 'delivery'; showDl(d.dl); });
  else if (d.rq) go(() => { tab = 'inventory'; inv = 'requisition'; showRq(d.rq); at.rqTable = ''; }), mark('rqTable', true);
  else if (d.xls) output('xlsx', d.xls, b); else if (d.pdf) output('pdf', d.pdf, b); else if (d.print) output('print', d.print, b); else if (d.act) act[d.act](d.id);
});
/* after a save in one of these lists it goes back to how it was: search box empty, full list, from the top */
function home() {
  if (tab !== 'master') return;
  const s = $('tab-master'); $$('input[type=search]', s).forEach(i => i.value = ''); limits = {}; changed();
  setTimeout(() => {
    $$('.list,.scroll', s).forEach(x => x.scrollTop = 0);
    const first = $$('.list,.scroll,.group', s).find(x => x.offsetParent); const y = $('head').offsetHeight + $('where').offsetHeight + 30; if (first && first.getBoundingClientRect().top < y) scrollBy(0, first.getBoundingClientRect().top - y);
  }, 80);
}
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'fDlg') { const next = e.submitter?.value === 'next'; save(f, async () => { const m = await onSave(); if (next) act.addMaster('', $('eM') && combos.eM.get()); else shut(); home(); return m; }); }
  else save(f, async () => { const m = await forms[f.id](e.submitter?.value); if (m) home(); return m; }, e.submitter);
});
document.addEventListener('input', e => { const f = e.target.dataset.f; if (f) { clearTimeout(pending); pending = setTimeout(() => draw[f](), 0); } });
['oQty', 'oPrice', 'oDisc'].forEach(i => $(i).addEventListener('input', orderInfo)); $('dProduct').addEventListener('change', () => { deliveryInfo(); if ($('dProduct').value) $('dQty').focus(); }); $('orderDate').addEventListener('change', () => { render(); keepCart(); }); $('orderDate').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('oMarketer').focus(); } }); /* Enter in the date goes on to the next box, it adds nothing */
/* a quantity typed in the list counts at once, without drawing the list again under the fingers */
$('oCart').addEventListener('input', e => { const x = cart.find(x => x.key === e.target.dataset.cart); if (!x) return; x.qty = Number(e.target.value) || 0; $$('[data-value]', $('oCart')).find(b => b.dataset.value === x.key).textContent = money(lineValue(x)); $('oCartTotal').innerHTML = cartTotal(); cartHtml = cartList(); keepCart(); });
$('oCart').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.cart) { e.preventDefault(); $('oProduct').focus(); } });
$('oCart').addEventListener('change', drawCart);
$('oQty').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('oDisc').focus(); $('oDisc').select(); } });
/* the delivery boxes: what is typed counts at once. Enter and Down go to the next product, Up to the one before, and after the last one Enter goes to CONFIRM DELIVERY */
$('winTable').addEventListener('input', e => { const id = e.target.dataset.dq; if (!id) return; win.qty.set(id, e.target.value); win.own.add(id); $('fWin').querySelector('.err').textContent = ''; deliverSum(); });
$('winTable').addEventListener('focusin', e => { if (e.target.dataset.dq) { const tr = e.target.closest('tr'); mark('winTable', false, tr); tr.tabIndex = -1; e.target.select(); } });
/* a press on a box takes the whole number, so what is typed stands in its place */
$('winTable').addEventListener('mousedown', e => { if (e.target.dataset.dq && !finger && !e.button) { e.preventDefault(); e.target.focus(); e.target.select(); } });
$('winTable').addEventListener('click', e => { const x = e.target; if (x.dataset.dq && finger) setTimeout(() => { if (document.activeElement === x) x.select(); }); });
$('winTable').addEventListener('keydown', e => {
  if (!e.target.dataset.dq || !['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return; e.preventDefault();
  const l = $$('[data-dq]', $('winTable')), to = l[l.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1)] || (e.key === 'Enter' && !e.repeat ? $('fWin').querySelector('.btn') : null); to?.focus(); to?.scrollIntoView({ block: 'nearest' });
});
$('wDate').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('winTable').querySelector('[data-dq]')?.focus(); } }); $('wDate').addEventListener('input', () => { $('fWin').querySelector('.err').textContent = ''; });
/* Esc goes one step back from anywhere: an open list, menu or window closes first (they do that themselves), then the page before is shown. What was typed stays where it is */
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector('dialog[open]')) return;
  if (!user) { if (!$('fSetup').hidden) { e.preventDefault(); act.toLogin(); $('liEmail').focus(); } return; }
  const t = e.target; if (t.type === 'search' && t.value) return; /* the first Esc empties the search box */
  try { if (t.matches('select:open')) return; } catch {}
  e.preventDefault(); goBack();
});
/* Tab goes from box to box, one press for each, also for a date. After the last box of a page it starts again at the menus, inside a window it stays in the window. Shift + Tab goes the other way */
const been = {}, shows = x => x.getClientRects().length > 0;
const remember = e => { const d = e.target.closest?.('dialog'); been[d ? d.id : ''] = e.target; };
document.addEventListener('focusin', remember); document.addEventListener('pointerdown', e => { anew = false; remember(e); });
/* a page that was just opened starts at its first box */
let anew = false; function atTop() { document.activeElement.blur(); anew = true; }
function stops(box) {
  const l = $$('input, select, textarea, button, a[href], [tabindex], .scroll', box).filter(x => !x.disabled && (x.matches('.scroll') ? x.scrollHeight > x.clientHeight + 1 && !x.querySelector('button, input, [tabindex="0"]') : x.tabIndex >= 0) && shows(x));
  if (!menuOf || !l.includes(menuOf)) return l;
  const m = $('menu-' + menuOf.dataset.menu), inside = l.filter(x => m.contains(x)), rest = l.filter(x => !m.contains(x)); rest.splice(rest.indexOf(menuOf) + 1, 0, ...inside); return rest; /* the lines of an open menu come after its name */
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  if (document.activeElement !== e.target && document.activeElement !== document.body) return e.preventDefault(); /* a choice was just taken and the next box is ready */
  const box = $$('dialog[open]').at(-1) || document.body, l = stops(box), back = e.shiftKey; if (!l.length) return; let t = document.activeElement;
  if (t === document.body || t === box) { t = been[box.id]; if (t && !(t.isConnected && shows(t))) t = t.dataset?.act && l.find(x => x.dataset.act === t.dataset.act && x.dataset.id === t.dataset.id); }
  if (anew && box === document.body && !menuOf && (document.activeElement === box || !shows(document.activeElement) || !back && document.activeElement.closest('#tabs'))) t = null; anew = false;
  let i = l.indexOf(t);
  if (i >= 0) i += back ? -1 : 1;
  else if (t && t !== box) i = back ? l.findLastIndex(x => t.compareDocumentPosition(x) & 2 && !x.contains(t)) : l.findIndex(x => t.compareDocumentPosition(x) & 4);
  else if (box === document.body && user) i = back ? l.findIndex(x => x.matches('#tabs [aria-current=true]')) : l.findIndex(x => x.closest('main'));
  else i = back ? -1 : 0;
  if (!tab && box === document.body && !l.includes(t)) i = l.findIndex(x => x.matches('#tabs button')); /* the empty page has no boxes: the menus are first */
  e.preventDefault(); let to;
  for (let n = l.length; n--; i += back ? -1 : 1) { i = (i + l.length) % l.length; to = l[i]; to.focus(); if (document.activeElement === to) break; }
  if (to.matches('input:not([type=checkbox], [type=radio], [type=date], [type=file])')) to.select();
  if (menuOf && to !== menuOf && !to.closest('.menu')) closeMenu();
});
/* Home goes to the first line of the list on the page or in the window, End to the very last one, also when SHOW MORE still hides it. Where a page has two lists, a second press goes on to the other one.
   A box with something in it keeps both keys until its cursor is already at that side */
const LISTS = '#oeTable, #oeParty, #dlTable, #repView, #hisTable, #opTable, #fcTable, #fgList, #rqTable, #stTable, #pmTable, #maTable, #bkTable, #acTable';
const onlyIn = box => $$(LISTS).forEach(b => b !== box && b.querySelector('tr.on')?.classList.remove('on')); /* one marked line on the page */
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || !['Home', 'End'].includes(e.key) || !user || menuOf) return;
  const t = e.target, end = e.key === 'End', d = $$('dialog[open]').at(-1); if (d && d.id !== 'win' || t.closest('select, textarea')) return;
  if (t.matches('input') && t.type !== 'date' && t.value && !(t.selectionStart === t.selectionEnd && t.selectionStart === (end ? t.value.length : 0))) return;
  if (t.dataset.f) { clearTimeout(pending); draw[t.dataset.f](); } /* what was just typed counts at once */
  const boxes = d ? [$('winTable')] : $$(LISTS).filter(x => x.getClientRects().length && x.querySelector('tbody tr')), rows = b => $$('tbody tr', b); if (!boxes.length || !rows(boxes[0]).length) return; e.preventDefault();
  const all = b => { for (let m; (m = $$('.more', b)).length;) { m.forEach(x => { limits[x.dataset.id] = Infinity; }); render(); } return rows(b); };
  let i = boxes.findIndex(b => b.contains(document.activeElement) && b.querySelector('tr.on')); if (i < 0) i = 0;
  else if (rows(boxes[i]).at(end ? -1 : 0).matches('.on') && !(end && boxes[i].querySelector('.more'))) i = Math.min(Math.max(i + (end ? 1 : -1), 0), boxes.length - 1);
  const box = boxes[i], to = end ? all(box).at(-1) : rows(box)[0]; if (!d) onlyIn(box); mark(box.id, true, to);
  if (!end) { $$('.scroll', box).forEach(x => { x.scrollTop = 0; }); if (!d && !i) scrollTo(0, 0); } to.scrollIntoView({ block: 'nearest' });
});
/* In the stock report and in the two requisition reports a code that is typed, without going to any box, marks the line of that product at once. Nothing else shows on the screen. Spaces and signs do not count: 101a finds 101 A.
   Codes may follow each other without a pause: a letter that no longer fits after a whole model number starts the next code (102205 is 102, then 205). cut is where that number ended.
   The lines of Party Wise Requisition are parties, so there the name of a party or a marketer is typed, and a code in the window of a party.
   Edit Product, Edit Customer and Edit Marketer work in the same way: a code, or the first letters of the name. Forecast too: a code, Enter, the quantity, Enter */
let spelled = '', spelledAt = 0, cut = 0; const bare = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const lined = () => ({ stock: 'stTable', requisition: 'rqTable' })[tab === 'inventory' && !menuOf && !$('app').hidden && inv];
const typedIn = () => lined() || (!menuOf && !$('app').hidden && (tab === 'master' ? 'maTable' : tab === 'inventory' && inv === 'forecast' && 'fcTable'));
/* the product of what was typed. What was typed before it is dropped */
function codeTyped() {
  const codes = view().products.map(p => [bare(p.code), p]), find = w => (codes.find(([c]) => c === w) || codes.find(([c]) => c.startsWith(w)))?.[1];
  const whole = w => { const x = new RegExp('^[^a-z0-9]*' + [...w].join('[^a-z0-9]*') + (/\d$/.test(w) ? '(?!\\d)' : '(?![a-z0-9])'), 'i'); return codes.find(([c, p]) => c.startsWith(w) && x.test(p.code))?.[1]; };
  let p = find(spelled); if (!p && cut && cut < spelled.length && (p = find(spelled.slice(cut)))) { spelled = spelled.slice(cut); cut = 0; }
  for (let n = cut + 1; !p && n < spelled.length; n++) if (p = whole(spelled.slice(n))) { spelled = spelled.slice(n); cut = 0; } /* after a wrong letter */
  if (p && whole(spelled)) cut = spelled.length; return p;
}
/* the party of what was typed: its whole name, the start of its name, the name of its marketer, then the other words of both */
function partyTyped(rows) {
  const words = s => s.split(/[^a-z0-9]+/i).filter(Boolean).map((_, i, l) => bare(l.slice(i).join(''))), all = rows.map(r => [r, words(r.party), words(r.marketer)]);
  const by = [w => ([, a]) => a[0] === w, w => ([, a]) => a[0]?.startsWith(w), w => ([, , m]) => m[0]?.startsWith(w), w => ([, a]) => a.some(x => x.startsWith(w)), w => ([, , m]) => m.some(x => x.startsWith(w))];
  for (let n = 0; n < spelled.length; n++) for (const f of by) { const x = all.find(f(spelled.slice(n))); if (x) { spelled = spelled.slice(n); return x[0]; } }
}
document.addEventListener('pointerdown', () => { spelled = ''; });
document.addEventListener('keydown', e => {
  if (e.key === 'Shift') return;
  const t = e.target, key = /^[ -~]$/.test(e.key) ? e.key : e.key.length === 1 ? e.code.replace(/^(Key|Digit|Numpad)(?=.$)/, '') : '', back = e.key === 'Backspace'; /* a Bangla keyboard gives the same letters */
  const d = $$('dialog[open]').at(-1), id = d ? d.id === 'win' && win?.kind === 'requisition' && 'winTable' : typedIn();
  if (e.timeStamp - spelledAt > 1500) spelled = '';
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || !user || !id || t.closest('input, textarea, select:not(#rqMode, #rqFc), option') || !(key.length === 1 || back) || !spelled && !bare(key)) { spelled = ''; return; }
  e.preventDefault(); spelledAt = e.timeStamp; if (!back && !bare(key)) return; if (!spelled) cut = 0; spelled = back ? spelled.slice(0, -1) : spelled + bare(key); cut = Math.min(cut, spelled.length); if (!spelled) return;
  const names = id === 'maTable' && mas !== 'products', party = names || id === 'rqTable' && rqView === 'party', rows = names ? view()[mas].map(r => ({ id: r.id, party: r.name, marketer: '' })) : party ? rowsOf.partyRequisition('') : id === 'rqTable' ? rowsOf.requisition('') : id === 'winTable' ? requisitionOf(win.key)?.rows || [] : null;
  let p = party ? partyTyped(rows) : codeTyped(); if (!p) return;
  if (rows && !rows.some(r => r.id === p.id)) p = rows.find(r => bare(r.code).startsWith(spelled)); if (!p) return; /* a product without a requisition is not in every list */
  const line = () => $$('tr.line', $(id)).find(x => x.dataset.n === p.id);
  if (id === 'maTable' && !line()) { const place = () => masterRows().findIndex(r => r.id === p.id); if (place() < 0) $('maSearch').value = ''; limits.master = Math.max(limits.master || first('master'), place() + 60); draw.master(); } /* only as many lines as are needed */
  for (let m; !line() && (m = $$('.more', $(id))).length;) { m.forEach(x => { limits[x.dataset.id] = Infinity; }); if (d) drawWin(); else draw.inventory(); }
  if (!line() && !d && id !== 'maTable') { $({ stTable: 'stSearch', fcTable: 'fcSearch' }[id] || 'rqSearch').value = ''; limits.stock = limits.forecast = limits.requisition = limits.rqParty = Infinity; draw.inventory(); } /* the search box was hiding it */
  const tr = line(); if (!tr) return; const box = tr.closest('.scroll'); mark(id, true, tr); box.scrollTop = tr.offsetTop - (box.clientHeight - tr.offsetHeight) / 2; tr.scrollIntoView({ block: party ? 'center' : 'nearest' }); /* in the middle of the list */
});
/* Up and Down move the marked line, Enter opens it. It also works from the search box of these reports. In the other lists a line is marked by a click, and from then on Up and Down move it */
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
  const t = e.target, enter = e.key === 'Enter', d = $$('dialog[open]').at(-1), id = d ? d.id === 'win' && 'winTable' : typedIn() || !enter && !menuOf && user && $$(LISTS).find(x => shows(x) && x.querySelector('tr.on'))?.id, search = t.matches('#stSearch, #rqSearch'); if (!id) return;
  if (t.closest('[data-menu], .menu') || (enter && t.closest('button')) || (t.closest('input, select, textarea') && !search)) return;
  if (search) { clearTimeout(pending); draw.inventory(); } /* what was just typed counts at once */
  let l = $$('tbody tr', $(id)), i = l.findIndex(x => x.classList.contains('on')); if (i < 0) return; e.preventDefault();
  if (enter) { if (!e.repeat) { l[i].focus({ preventScroll: true }); getSelection().removeAllRanges(); (l[i].querySelector('[data-act=viewRq], [data-act=editMaster], [data-act=editForecast]') || l[i]).click(); } return; }
  if (e.key === 'ArrowDown' && i === l.length - 1) { $(id).querySelector('.more')?.click(); l = $$('tbody tr', $(id)); }
  const to = l[e.key === 'ArrowDown' ? Math.min(i + 1, l.length - 1) : Math.max(i - 1, 0)]; mark(id, true, to); to.scrollIntoView({ block: 'nearest' });
});
$('fgVoucher').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('fgProduct').focus(); } });
$('autoDl').addEventListener('change', e => keep.set('apex_auto_download', e.target.checked ? '1' : '0'));

/* dates that still hold yesterday move to the new day when the app is left open overnight */
let day = today(); const DAILY = ['orderDate', 'dDate', 'wDate', 'fgDate', 'stFrom', 'stTo'];
DAILY.forEach(i => $(i).value = day);
/* CHOOSE DATES starts from the dates that were on the screen */
let shown = period(); $('pmPeriod').addEventListener('focus', () => { if ($('pmPeriod').value !== 'own') shown = period(); }); $('pmPeriod').addEventListener('change', () => { if ($('pmPeriod').value === 'own') { if (!$('pmFrom').value && !$('pmTo').value) [$('pmFrom').value, $('pmTo').value] = shown; } else shown = period(); });
$('win').addEventListener('cancel', e => { if (win?.back) { e.preventDefault(); backWin(); } });
$('win').addEventListener('close', () => { if (win?.back) backWin(); else win = null; });
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; } if (!user) return;
  if (day !== today()) { DAILY.forEach(i => { if ($(i).value === day) $(i).value = today(); }); day = today(); render(); }
  if (Date.now() - hiddenAt > 5000) { loadAll().catch(e => toast(why(e), true)); nightly(); }
});
addEventListener('offline', () => { document.documentElement.dataset.live = 'off'; toast('No internet. Changes cannot be saved now.', true); }); addEventListener('online', () => user && loadAll().then(() => toast('Connected again')).catch(() => {}));

/* the company name, the menu and the line that tells where the page is stay in place while the data scrolls under them */
['head', 'where'].forEach(i => new ResizeObserver(() => document.documentElement.style.setProperty('--' + i, $(i).offsetHeight + 'px')).observe($(i)));
addEventListener('scroll', () => $('head').classList.toggle('stuck', scrollY > 4), { passive: true });

/* ---------- a newer version of this app on the website ---------- */
async function newer() {
  const mine = document.querySelector('script[src^="app.js?"]')?.getAttribute('src'); if (!mine || !$('update').hidden) return;
  try { const r = await fetch('./?t=' + Date.now(), { cache: 'no-store' }), t = await r.text(); if (r.ok && t.includes('src="app.js?') && !t.includes('"' + mine + '"')) $('update').hidden = false; } catch {}
}
/* the app's own files are kept on this device, so it opens at once (sw.js) */
if ('serviceWorker' in navigator && !window.APEX_ONE_FILE) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}));
  /* a newer version has arrived: on an empty sign-in page it opens by itself, otherwise the yellow button shows */
  navigator.serviceWorker.addEventListener('message', e => { if (e.data !== 'newer') return; if (!$('login').hidden && !$('liEmail').value && !$('liPass').value && !document.documentElement.classList.contains('opening') && !sessionStorage.getItem('apex_new')) { sessionStorage.setItem('apex_new', '1'); location.reload(); } else newer(); });
}
setInterval(newer, 120000); document.addEventListener('visibilitychange', () => document.hidden || newer());

/* ---------- automatic sign out when nobody is working ---------- */
const IDLE = window.APEX_IDLE || 30, SEEN = 'apex_seen', LATE = `You were signed out for safety after ${IDLE} minutes without work. Please sign in again.`; let seenAt = 0, notice = window.apexLate ? LATE : '';
const seen = () => Math.max(seenAt, Number(keep.get(SEEN)) || 0), stale = () => seen() > 0 && Date.now() - seen() >= IDLE * 60000;
const fresh = () => { seenAt = Date.now(); keep.set(SEEN, seenAt); };
async function tired() { notice = LATE; leave(); try { await sb.auth.signOut({ scope: 'local' }); } catch {} }
function working() { if (!user) return; if (stale()) return void tired(); if (Date.now() - seenAt > 3000) { const warned = Date.now() - seen() > (IDLE - 1) * 60000; fresh(); if (warned) $('toast').hidden = true; } }
function resting() { if (!user) return; if (stale()) return void tired(); const left = Math.ceil((IDLE * 60000 - (Date.now() - seen())) / 1000); if (left <= 60) toast(`No work for a while. Signing out in ${left} seconds. Move the mouse or touch the screen to stay.`, true); }
['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove', 'input'].forEach(t => addEventListener(t, working, { passive: true, capture: true }));
setInterval(resting, 5000); document.addEventListener('visibilitychange', () => document.hidden || resting()); addEventListener('pageshow', resting);

/* ---------- sign in and live updates ---------- */
let channel = null, refused = false, joined = false, joinTimer = 0;
/* after every new connection the lists are read again, so what was changed elsewhere in the meantime is shown too */
function linked(s) { const on = s === 'SUBSCRIBED'; document.documentElement.dataset.live = on ? 'on' : navigator.onLine ? '' : 'off'; if (!on || !user) return; clearTimeout(joinTimer); joinTimer = setTimeout(() => { if (user) loadAll().catch(() => {}); }, joined ? 0 : 2500); joined = true; } /* right after sign-in the lists are only seconds old, so the screen comes first */
async function enter(u) {
  if (refused || user?.id === u.id) return; if (stale()) return void tired(); user = u; fresh(); notice = '';
  try {
    /* the app shows at once; the database itself gives nothing to an account that may not use the system */
    if (!firstPage()) { tab = ''; render(); } $('login').hidden = true; $('app').hidden = false; $('loadStatus').textContent = 'Loading...'; joined = false; const asked = askedPage(); if (asked) asked.click(); else firstMenu();
    const mine = ownCart(), lists = loadAll(); lists.catch(() => {}); const member = await run(sb.rpc('apex_is_member')); if (user?.id !== u.id) return;
    if (!member) { notice = 'This account may not use this system.'; refused = true; leave(); try { await sb.auth.signOut({ scope: 'local' }); } finally { setTimeout(() => { refused = false; }, 0); } return; }
    await lists; await mine; if (user?.id !== u.id) return; bringCart(); nightly();
    sb.auth.getUser().then(({ data }) => { if (user && data?.user?.id === user.id) { user = data.user; } }, () => {}); /* shortcuts changed on another computer */
    channel = sb.channel('apex'); TABLES.forEach(t => channel.on('postgres_changes', { event: '*', schema: 'public', table: 'apex_' + t }, m => { arrived++; if (m.eventType === 'DELETE') drop(t, m.old.id); else put(t, m.new); })); channel.subscribe(linked);
  } catch (e) { user = null; document.documentElement.classList.remove('opening'); $('app').hidden = true; $('login').hidden = false; $('fLogin').querySelector('.err').textContent = why(e); }
}
function leave() { document.documentElement.classList.remove('opening'); closeMenu(); trail = []; user = null; loaded = false; cart = []; cartHtml = ''; $('oCart').innerHTML = ''; ['oMarketer', 'oParty', 'oProduct'].forEach(i => combos[i].set(null)); ['oQty', 'oPrice', 'oNote'].forEach(i => $(i).value = ''); if (channel) sb.removeChannel(channel); channel = null; TABLES.forEach(t => DB[t] = new Map()); V = null; shut(); shutWin(); ['winTitle', 'winInfo', 'winTiles', 'winTable', 'winTotal', 'hisTiles', 'oeTable', 'oeParty', 'dlTable', 'repView', 'hisTable', 'opTable', 'fgList', 'fgTotal', 'rqTable', 'stTable', 'pmTable', 'pmTiles', 'pmHead', 'maTable', 'bkTable', 'acTable'].forEach(i => $(i).innerHTML = ''); $('app').hidden = true; $('login').hidden = false; document.title = NAME; act.toLogin(); $('fLogin').querySelector('.err').textContent = notice; }
sb.auth.onAuthStateChange((_, s) => setTimeout(() => s?.user ? enter(s.user) : leave(), 0));
window.apexReady = true; if (window.apexEarly) $('fLogin').requestSubmit();
}
