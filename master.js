/* Master Data from Excel: the empty templates, reading a filled file, and checking it before anything is saved */
window.Master = (() => {
  const { str } = OldApp, clean = v => str(v).replace(/\s+/g, ' '), key = v => clean(v).toLowerCase(), LIMIT = { code: 60, product: 300, address: 500, other: 200 };

  /* ---------- reading: columns are found by their heading, in any order ---------- */
  const HEADS = {
    code: ['code', 'product code', 'item code', 'model', 'model no', 'model number', 'sku'],
    product: ['product name', 'item name', 'product', 'item', 'product description', 'description', 'name'],
    price: ['price', 'unit price', 'sale price', 'sales price', 'selling price', 'rate', 'unit rate', 'mrp'],
    party: ['party name', 'party', 'customer name', 'customer', 'dealer name', 'dealer', 'client name', 'client'],
    marketer: ['marketer name', 'marketer', 'marketing officer', 'salesman', 'sales man', 'sales person', 'salesperson'],
    designation: ['designation', 'marketer designation', 'position', 'post'],
    area: ['area', 'marketer area', 'territory', 'zone', 'region'],
    address: ['party address', 'address', 'customer address', 'dealer address', 'client address'],
    discount: ['discount', 'party discount', 'disc', 'discount percent', 'discount pct', 'discount rate']
  };
  /* only this system's reports have these */
  const REPORT = ['order date', 'order qty', 'del qty', 'pend qty', 'pending', 'delivered', 'last delivery', 'pending value', 'total value', 'pending order', 'from stock', 'requisition', 'total requisition', 'closing stock', 'stock after'];
  const heading = v => key(v).replace(/[^a-z0-9]+/g, ' ').replace(/ (tk|bdt|taka)$/, '').trim();
  function columns(row) {
    const h = row.map(heading), at = k => { for (const n of HEADS[k]) { const i = h.indexOf(n); if (i >= 0) return i; } return -1; };
    const c = { code: at('code'), product: at('product'), price: at('price'), party: at('party'), marketer: at('marketer'), designation: at('designation'), area: at('area'), address: at('address'), discount: at('discount') };
    if (c.party < 0 && c.marketer >= 0 && c.code < 0) c.party = h.indexOf('name');
    if ((c.code >= 0 && (c.party >= 0 || c.marketer >= 0)) || h.some(x => REPORT.includes(x))) return { kind: 'report' };
    if (c.code >= 0 && c.product >= 0) return { kind: 'products', c };
    if (c.party >= 0 && c.marketer >= 0) return { kind: 'parties', c };
    if (c.marketer >= 0) return { kind: 'marketers', c };
    return null;
  }
  function price(v) {
    if (str(v) === '') return { value: null };
    const n = Number(String(v).replace(/[,\s\u09f3]|tk\.?|bdt|\/-$/gi, ''));
    return !Number.isFinite(n) ? { why: `the price "${str(v).slice(0, 20)}" is not a number` } : n < 0 ? { why: 'the price is below zero' } : n >= 1e11 ? { why: 'the price is too big' } : { value: Math.round(n * 100) / 100 };
  }
  function percent(v) {
    if (str(v) === '') return { value: null };
    const n = Number(String(v).replace(/[%\s]/g, ''));
    return !Number.isFinite(n) ? { why: `the discount "${str(v).slice(0, 20)}" is not a number` } : n < 0 || n > 100 ? { why: `the discount ${n} is not between 0 and 100` } : { value: Math.round(n * 1e4) / 1e4 };
  }
  const long = (v, n, what) => v.length > n && `the ${what} is longer than ${n} letters`;
  function read(sheets) {
    const got = {}; let report = false;
    const list = k => got[k] ??= { rows: [], skip: [] };
    for (const rows of sheets) {
      let at = -1, found = null; for (let i = 0; i < Math.min(rows.length, 20) && !found; i++) { found = columns(rows[i]); at = i; }
      if (!found) continue; if (found.kind === 'report') { report = true; continue; }
      const { kind, c } = found, out = list(kind);
      rows.slice(at + 1).forEach((r, i) => {
        const row = at + i + 2;
        if (columns(r)) return; /* the headings again */
        if (kind === 'products') {
          const code = clean(r[c.code]), name = clean(r[c.product]), p = c.price < 0 ? { value: null } : price(r[c.price]);
          if (!code && !name) return;
          const why = !code ? 'there is no code' : !name ? `code ${code} has no name` : /^\d{4}-\d\d-\d\d$/.test(code) ? 'Excel changed the code into a date' : long(code, LIMIT.code, 'code') || long(name, LIMIT.product, 'name') || p.why;
          if (why) out.skip.push({ row, why }); else out.rows.push({ row, code, name, price: p.value });
        } else {
          /* an empty cell or a missing column is null: what the system already has stays */
          const cell = k => (c[k] < 0 ? '' : clean(r[c[k]])) || null, marketer = clean(r[c.marketer]), party = kind === 'parties' ? clean(r[c.party]) : '';
          if (!marketer && !party) return;
          const more = kind === 'parties' ? { address: cell('address') } : { designation: cell('designation'), area: cell('area') }, d = kind === 'parties' && c.discount >= 0 ? percent(r[c.discount]) : { value: null };
          const why = !marketer ? `${party} has no marketer` : kind === 'parties' && !party ? 'there is no party name' : long(marketer, LIMIT.other, 'marketer name') || long(party, LIMIT.other, 'party name') || Object.entries(more).map(([k, v]) => v && long(v, LIMIT[k] || LIMIT.other, k)).find(Boolean) || d.why;
          if (why) out.skip.push({ row, why }); else out.rows.push({ row, marketer, name: party, ...more, ...(kind === 'parties' && { discount_pct: d.value }) });
        }
      });
    }
    /* a file without headings: sheet 1 is Code, Name, Price and sheet 2 is Marketer, Party */
    if (!Object.keys(got).length && !report) {
      (sheets[0] || []).forEach((r, i) => { const code = clean(r[0]), name = clean(r[1]), p = price(r[2]); if (code && name && p.value != null) list('products').rows.push({ row: i + 1, code, name, price: p.value }); });
      if (got.products) { got.loose = true; (sheets[1] || []).slice(1).forEach((r, i) => { const marketer = clean(r[0]), name = clean(r[1]); if (marketer && name) list('parties').rows.push({ row: i + 2, marketer, name, address: null, discount_pct: null }); }); }
    }
    return { got, report };
  }

  /* ---------- checking: what is new, what changes, what stays, what is left out ---------- */
  /* the name already in the system wins when only capital letters or spaces differ, so nothing is added twice */
  const finder = (rows, f) => { const exact = new Map(rows.map(r => [f(r), r])), loose = new Map(rows.map(r => [key(f(r)), r])); return v => exact.get(v) || loose.get(key(v)); };
  function plan(db, got) {
    const out = {}, blank = l => ({ add: [], change: [], same: 0, skip: [...l.skip], notes: [] }), marketer = finder(db.marketers, m => m.name), fresh = new Map();
    const once = (l, id, p) => { const last = new Map(); l.forEach(r => { const k = id(r), old = last.get(k); if (old) p.skip.push({ row: old.row, why: `the same line is in row ${r.row} again` }); last.set(k, r); }); return [...last.values()]; };
    if (got.products) {
      const p = out.products = blank(got.products), have = finder(db.products, x => x.code); let free = 0;
      once(got.products.rows, r => have(r.code)?.code ?? key(r.code), p).forEach(r => {
        const old = have(r.code);
        if (!old) { if (r.price == null) free++; return void p.add.push({ code: r.code, name: r.name, price: r.price ?? 0 }); }
        const now = { code: old.code, name: r.name, price: r.price ?? +old.price };
        if (clean(old.name) === now.name && +old.price === now.price) p.same++; else p.change.push({ ...now, was: { name: old.name, price: +old.price } });
      });
      if (free) p.notes.push(`${free} new ${free === 1 ? 'product has' : 'products have'} no price in the file. The price will be 0.`);
    }
    const need = name => { const m = marketer(name); if (m) return m.name; const k = key(name); if (!fresh.has(k)) fresh.set(k, name); return fresh.get(k); };
    /* one line against what the system has: only the details written in the file can change it */
    const weigh = (p, old, now, id) => { const was = Object.fromEntries(Object.keys(now).map(k => [k, typeof now[k] === 'number' ? +old[k] || 0 : old[k] || ''])); if (Object.keys(now).every(k => now[k] === was[k])) p.same++; else p.change.push({ ...id, ...now, was }); };
    if (got.marketers) {
      const p = out.marketers = blank(got.marketers);
      once(got.marketers.rows, r => key(r.marketer), p).forEach(r => {
        const old = marketer(r.marketer); if (!old) return void p.add.push({ name: need(r.marketer), designation: r.designation ?? '', area: r.area ?? '' });
        weigh(p, old, { designation: r.designation ?? (old.designation || ''), area: r.area ?? (old.area || '') }, { name: old.name });
      });
    }
    let extra = [];
    if (got.parties) {
      const p = out.parties = blank(got.parties), names = new Map(db.marketers.map(m => [m.id, m.name])), id = (m, n) => key(m) + '|' + key(n), before = new Set(fresh.keys());
      const have = finder(db.parties, x => names.get(x.marketer_id) + '|' + x.name), known = new Set(db.parties.map(x => key(x.name))); let twice = 0;
      once(got.parties.rows, r => id(r.marketer, r.name), p).forEach(r => {
        const m = need(r.marketer), old = have(m + '|' + r.name);
        if (old) return weigh(p, old, { address: r.address ?? (old.address || ''), discount_pct: r.discount_pct ?? (+old.discount_pct || 0) }, { marketer: names.get(old.marketer_id), name: old.name });
        if (known.has(key(r.name))) twice++; p.add.push({ marketer: m, name: r.name, address: r.address ?? '', discount_pct: r.discount_pct ?? 0 });
      });
      p.marketers = extra = [...fresh].filter(([k]) => !before.has(k)).map(([, name]) => name);
      if (twice) p.notes.push(`${twice} new ${twice === 1 ? 'party has a name' : 'parties have names'} that another marketer already has. Each is added as a separate party.`);
    }
    /* full lines to save: every line of one list has the same fields */
    const both = k => [...(out[k]?.add || []), ...(out[k]?.change || [])].map(({ was, ...x }) => x);
    return { lists: out, save: { products: both('products'), marketers: [...both('marketers'), ...extra.map(name => ({ name, designation: '', area: '' }))], parties: both('parties') } };
  }

  /* ---------- the templates: one empty sheet with the right headings ---------- */
  const SHEETS = { products: ['Products', [['PRODUCT CODE', 20], ['PRODUCT NAME', 52], ['PRICE', 16]]], parties: ['Parties', [['MARKETER NAME', 30], ['PARTY NAME', 42], ['PARTY ADDRESS', 52], ['DISCOUNT %', 14]]], marketers: ['Marketers', [['MARKETER NAME', 36], ['DESIGNATION', 30], ['AREA', 30]]] };
  async function template(kind) {
    const E = await Reports.excel(), wb = new E.Workbook(), [name, cols] = SHEETS[kind], ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    /* text cells keep codes such as 001 and 3/4 as they are typed */
    ws.columns = cols.map(([h, width]) => ({ width, style: { numFmt: h === 'PRICE' ? '#,##0.00' : h === 'DISCOUNT %' ? 'General' : '@' } })); ws.getRow(1).height = 24;
    cols.forEach(([h], i) => { const c = ws.getRow(1).getCell(i + 1); c.value = h; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF008080' } }; c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { horizontal: 'center', vertical: 'middle' }; });
    Reports.save(await wb.xlsx.writeBuffer(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name + '_Template.xlsx');
  }
  return { read, plan, template };
})();
