/* Reads backup files, and brings data over from the old APEX app (V50). */
window.OldApp = (() => {
  const str = v => String(v ?? '').trim();
  const numb = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
  const date = s => {
    s = str(s); let m, y, mo, d;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [, y, mo, d] = m; else if ((m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/))) [, d, mo, y] = m; else return '';
    const t = new Date(+y, mo - 1, +d); return t.getMonth() === mo - 1 && t.getDate() === +d ? `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}` : '';
  };
  function text(t) {
    const i = t.indexOf('{'); if (i < 0) throw new Error('This file is not an APEX backup.');
    let j; try { j = JSON.parse(t.slice(i)); } catch { throw new Error('This backup file is damaged or not complete.'); }
    if (j.app === 'APEX' && Array.isArray(j.deliveries)) return { kind: 'new', data: j };
    if (Array.isArray(j.orders) && Array.isArray(j.products)) return { kind: 'old', data: j };
    throw new Error('This file is not an APEX backup.');
  }
  /* pct: a cell with Excel's percent look holds 0.05 for 5%, so it is given back as 5% */
  async function sheets(file, pct) {
    const E = await Reports.excel(), wb = new E.Workbook();
    try { await wb.xlsx.load(await file.arrayBuffer()); } catch { throw new Error(`${file.name} could not be read. Save it as .xlsx and try again.`); }
    const val = v => v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' ? (v.richText ? v.richText.map(x => x.text).join('') : v.result ?? v.text ?? '') : v;
    return wb.worksheets.map(ws => { const rows = []; ws.eachRow({ includeEmpty: true }, r => { const a = []; for (let i = 1; i <= ws.columnCount; i++) { const c = r.getCell(i), v = val(c.value); a.push(pct && typeof v === 'number' && /%/.test(c.numFmt || '') ? Math.round(v * 1e6) / 1e4 + '%' : v); } rows.push(a); }); return rows; });
  }
  function openings(rows, head = 'OPENING') {
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const h = rows[i].map(x => str(x).toUpperCase()), c = h.findIndex(x => x === 'CODE' || x === 'PRODUCT CODE'), q = h.findIndex(x => x === head || x === head + ' QTY' || x === 'QTY'), n = h.findIndex(x => x === 'PRODUCT NAME' || x === 'PRODUCT' || x === 'NAME'), s = h.indexOf('CURRENT STOCK');
      if (c >= 0 && q >= 0) return rows.slice(i + 1).filter(r => str(r[c]) && str(r[q]) !== '').map(r => ({ code: str(r[c]), name: str(r[n]), qty: numb(r[q]), ...(s >= 0 && { now: numb(r[s]) }) }));
    }
    return null;
  }
  function receives(rows) {
    if (!rows.slice(0, 3).some(r => /FINISH(ED)? GOODS/i.test(str(r[0])))) return null;
    const out = []; let d = '', v = '';
    for (const r of rows) {
      const a = str(r[0]), m = a.match(/^Date:\s*([\d\/-]+)\s*\|\s*Voucher(?: No)?:\s*([^|]*)/i);
      if (m) { d = date(m[1]); v = str(m[2]); } else if (d && a && a.toUpperCase() !== 'CODE' && numb(r[2]) > 0) out.push({ date: d, voucher: v, code: a, name: str(r[1]), qty: numb(r[2]) });
    }
    return out;
  }
  async function book(file) {
    const s = await sheets(file), f = receives(s[0] || []); if (f) return { kind: 'fg', data: f };
    const o = openings(s[0] || []); if (o) return { kind: 'open', data: o };
    throw new Error(`${file.name} is not a Finish Goods or Stock Report file from the old app.`);
  }
  /* cur is the current data as arrays. Returns a full snapshot and a list of notes for the person. */
  function build(cur, { old, fg, open }) {
    const id = () => crypto.randomUUID(), notes = [], t0 = Date.now(); let k = 0; const at = () => new Date(t0 + k++).toISOString();
    const products = new Map(), marketers = new Map(), parties = new Map(); let orders = [], deliveries = [], recv = [];
    const product = (code, name, price) => { code = str(code).slice(0, 60); if (!products.has(code)) products.set(code, { id: id(), code, name: (str(name) || code).slice(0, 300), price: Math.max(0, numb(price)), opening_qty: 0, created_at: at() }); return products.get(code); };
    const marketer = n => { n = str(n).slice(0, 200) || 'No Marketer'; if (!marketers.has(n)) marketers.set(n, { id: id(), name: n, created_at: at() }); return marketers.get(n); };
    const party = (m, n) => { n = str(n).slice(0, 200) || 'No Party'; const mk = marketer(m), key = mk.id + '|' + n; if (!parties.has(key)) parties.set(key, { id: id(), marketer_id: mk.id, name: n, created_at: at() }); return parties.get(key); };
    const codeOf = new Map(cur.products.map(p => [p.id, p]));
    if (old) {
      old.products.forEach(p => str(p.code) && product(p.code, p.name, p.price));
      (old.marketers || []).forEach(m => str(m) && marketer(m)); (old.parties || []).forEach(p => str(p.party) && party(p.marketer, p.party));
      let bad = 0, over = 0;
      old.orders.forEach(o => {
        const d = date(o.date), qty = numb(o.orderQty ?? o.qty); if (!d || !(qty > 0) || !str(o.code)) return void bad++;
        const price = numb(o.priceOriginal ?? o.price), p = product(o.code, o.name, price), row = { id: id(), order_date: d, party_id: party(o.marketer, o.party).id, product_id: p.id, qty, price: Math.max(0, price), default_price: Math.max(0, numb(o.priceDefault ?? price)), discount_pct: Math.min(100, Math.max(0, numb(o.discountPct))), note: str(o.orderNote).slice(0, 2000), created_at: at() };
        orders.push(row); let del = numb(o.delQty); if (del > qty) { del = qty; over++; }
        if (del > 0) deliveries.push({ id: id(), order_id: row.id, delivery_date: d, qty: del, created_at: at() });
      });
      if (bad) notes.push(`${bad} old orders have no valid date, code or quantity and will be left out.`);
      if (over) notes.push(`${over} old orders had more delivered than ordered. The delivered quantity is set to the order quantity.`);
      if (deliveries.length) notes.push('The old app did not save delivery dates, so old deliveries use their order date.');
      if (!open) { cur.products.forEach(p => { if (+p.opening_qty) product(p.code, p.name, p.price).opening_qty = +p.opening_qty; }); notes.push('No Stock Report file was chosen, so opening stock is not brought from the old app.'); }
      if (!fg) { recv = cur.receives.map(r => ({ ...r, product_id: product(codeOf.get(r.product_id).code, codeOf.get(r.product_id).name, 0).id })); notes.push('No Finish Goods file was chosen, so finish goods are not brought from the old app.'); }
    } else {
      cur.products.forEach(p => products.set(p.code, { ...p })); cur.marketers.forEach(m => marketers.set(m.name, m)); cur.parties.forEach(p => parties.set(p.marketer_id + '|' + p.name, p));
      orders = cur.orders; deliveries = cur.deliveries; recv = cur.receives;
    }
    const strip = ({ code, name }) => product(code, name, 0);
    if (fg) recv = fg.map(r => ({ id: id(), receive_date: r.date, voucher_no: r.voucher.slice(0, 60), product_id: strip(r).id, qty: r.qty, created_at: at() }));
    const op = new Map(orders.map(o => [o.id, o.product_id]));
    /* A Stock Report holds today's stock, so the opening is worked back from it and the final stock matches the old app. */
    if (open) open.forEach(o => { const p = strip(o); p.opening_qty = o.now == null ? o.qty : o.now - recv.reduce((t, r) => r.product_id === p.id ? t + +r.qty : t, 0) + deliveries.reduce((t, d) => op.get(d.order_id) === p.id ? t + +d.qty : t, 0); });
    cur.products.forEach(p => { if (+p.forecast_qty && products.has(p.code)) products.get(p.code).forecast_qty = +p.forecast_qty; });
    const st = new Map([...products.values()].map(p => [p.id, +p.opening_qty]));
    recv.forEach(r => st.set(r.product_id, st.get(r.product_id) + +r.qty)); deliveries.forEach(d => st.set(op.get(d.order_id), st.get(op.get(d.order_id)) - d.qty));
    const neg = [...products.values()].filter(p => st.get(p.id) < 0).length; if (neg) notes.push(`${neg} products will show stock below zero. Correct their opening stock or finish goods after the import.`);
    return { notes, data: { app: 'APEX', version: 60, marketers: [...marketers.values()], parties: [...parties.values()], products: [...products.values()], orders, deliveries, receives: recv } };
  }
  return { text, book, build, sheets, openings, str, numb };
})();
