/* Excel, PDF and printed output. A report is {title, file, info, landscape, plain, tiles:[[label,value]], parts:[{name, heading, cols:[{h,w,a}], sections:[{bars,rows,total}], grand}]} */
window.Reports = (() => {
  const loaded = {};
  const load = src => window.APEX_ONE_FILE ? null : loaded[src] ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; s.remove(); no(new Error('Could not load the export tool. Check the internet.')); }; document.head.append(s); });
  const excel = async () => { await load('vendor/exceljs.min.js'); return window.ExcelJS; };
  function save(data, type, name) {
    /* in the Android app the phone saves the file */
    if (window.ApexPhone) { const f = new FileReader(); f.onload = () => window.ApexPhone.save(name, type, f.result.split(',')[1] || ''); f.readAsDataURL(new Blob([data], { type })); return; }
    const u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), a = document.createElement('a');
    a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000);
  }
  const T = 'FF008080', fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
  const edge = { style: 'thin', color: { argb: 'FFB4DCDC' } }, box = { top: edge, left: edge, bottom: edge, right: edge };
  const align = a => ({ horizontal: { l: 'left', c: 'center', r: 'right' }[a || 'l'], vertical: 'middle' });

  /* the colours of the page: what is pending is red, what is completed is green */
  const RED = ['Pending', 'Pend Qty', 'Requisition', 'Total Requisition'];
  const tone = (col, v) => typeof v === 'string' ? (/PENDING/.test(v) ? /COMPLETED/.test(v) ? ['92400E', 'FEF3C7'] : ['B91C1C', 'FEE2E2'] : /COMPLETED/.test(v) ? ['047857', 'D1FAE5'] : null) : v > 0 && RED.includes(col.h) ? ['B91C1C', 'FEE2E2'] : null;
  /* the same commas as the page, such as 1,73,668 */
  const commas = v => { const a = Math.abs(v), n = Math.min(4, (String(v).split('.')[1] || '').length), part = n ? '.' + '0'.repeat(n) : ''; return (a >= 1e7 ? '##\\,##\\,##\\,##0' : a >= 1e5 ? '##\\,##\\,##0' : '#,##0') + part; };
  const sums = s => s.total && !(s.bars && s.rows.length === 1); /* a group of one line needs no subtotal */
  const show = v => typeof v === 'number' ? v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(v ?? '');
  const rgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));

  async function xlsx(rep) {
    const E = await excel(), wb = new E.Workbook();
    for (const p of rep.parts) {
      const ws = wb.addWorksheet(p.name || 'Report', { pageSetup: { orientation: rep.landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
      const n = p.cols.length;
      ws.columns = p.cols.map(c => ({ width: c.w || 14 }));
      const wide = (text, bg, color, size) => { const r = ws.addRow([text]); ws.mergeCells(r.number, 1, r.number, n); const c = r.getCell(1); c.font = { name: 'Calibri', bold: true, size, color: { argb: color } }; c.fill = fill(bg); c.alignment = { vertical: 'middle' }; r.height = size + 11; };
      const line = (vals, o = {}) => { const r = ws.addRow(vals); for (let i = 1; i <= n; i++) { const c = r.getCell(i); c.border = box; c.alignment = align(o.head ? 'c' : p.cols[i - 1].a); if (o.bg) c.fill = fill(o.bg); c.font = { name: 'Calibri', size: 11, bold: !!(o.head || o.bold), color: { argb: o.head ? 'FFFFFFFF' : 'FF12302F' } }; const t = !o.head && !o.bold && tone(p.cols[i - 1], c.value); if (t) { c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF' + t[0] } }; c.fill = fill('FF' + t[1]); } if (typeof c.value === 'number') c.numFmt = commas(c.value); } return r; };
      if (rep.plain) { line(p.cols.map(c => c.h), { head: true, bg: T }); p.sections.forEach(s => s.rows.forEach(r => line(r))); ws.views = [{ state: 'frozen', ySplit: 1 }]; continue; }
      wide('APEX METAL INDUSTRIES - ' + rep.title, T, 'FFFFFFFF', 14);
      if (rep.info) wide(rep.info, 'FFF0FDFA', 'FF12302F', 10);
      if (rep.tiles) wide(rep.tiles.map(t => t.join(': ')).join('   |   '), 'FFCCFBF1', 'FF004D4D', 11);
      ws.addRow([]);
      if (p.heading) wide(p.heading, 'FF004D4D', 'FFFFFFFF', 12);
      p.sections.forEach(s => {
        (s.bars || []).forEach((b, i) => wide(b, i || s.bars.length === 1 ? 'FF006E6E' : T, 'FFFFFFFF', 11));
        line(p.cols.map(c => c.h), { head: true, bg: T });
        s.rows.forEach(r => line(r));
        if (sums(s)) line(s.total, { bold: true, bg: 'FFCCFBF1' });
        if (p.sections.length > 1) ws.addRow([]);
      });
      if (p.grand) wide(p.grand, T, 'FFFFFFFF', 12);
    }
    save(await wb.xlsx.writeBuffer(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', rep.file + '.xlsx');
  }

  /* the top of every PDF looks like the top of the app: the white logo on the teal band */
  let art; const looks = () => art ??= (async () => {
    const i = new Image(); i.src = 'logo-white.svg'; await i.decode();
    const draw = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d')); return c; };
    const logo = draw(1418, 332, x => x.drawImage(i, 0, 0, 1418, 332)).toDataURL('image/png');
    const band = draw(840, 96, x => { const g = x.createLinearGradient(0, 0, 840, 96); g.addColorStop(0, '#004d4d'); g.addColorStop(.55, '#008080'); g.addColorStop(1, '#12a594'); x.fillStyle = g; x.fillRect(0, 0, 840, 96); }).toDataURL('image/jpeg', .95);
    return { logo, band };
  })().catch(() => { art = null; return null; });

  /* every column as wide as its longest text, so that nothing stands on two lines: the letters get a little smaller until all columns fit the width of the page (mm).
     What is left over goes to the numbers, never to the name. measure(text, bold, points) gives mm */
  function fit(rep, width, measure) {
    const EDGE = 1.6, longest = (l, bold) => l.reduce((m, v) => Math.max(m, measure(show(v), bold, 10)), 0) / 10; /* per point of size */
    const parts = rep.parts.map(p => p.cols.map((c, i) => ({ c, head: longest([c.h], true), body: c.fixed ? 0 : Math.max(longest([...p.sections.flatMap(s => s.rows.map(r => r[i])), ...(c.room || [])], c.a === 'c'), longest(p.sections.filter(sums).map(s => s.total[i]), true)) })));
    for (let body = 9; body >= 6.5; body = +(body - .1).toFixed(1)) for (const head of [body, body - .5, body - 1]) {
      const need = parts.map(l => l.map(x => x.c.fixed || Math.max(x.head * head, x.body * body) + EDGE + (x.c.a === 'c' ? 0 : 1))), free = need.map(l => width - l.reduce((a, b) => a + b, 0)); if (free.some(f => f < 0)) continue;
      parts.forEach((l, k) => { const n = l.filter(x => x.c.a === 'c').length; l.forEach((x, i) => { x.c.w = need[k][i] + (x.c.a === 'c' ? free[k] / n : 0); }); });
      return { body, head };
    }
    /* a name too long for one line even in small letters: it gets what the others leave and wraps */
    parts.forEach(l => { l.forEach(x => { x.c.w = x.c.fixed || Math.max(x.head, x.c.room ? 0 : x.body) * 7 + EDGE; }); const n = l.find(x => x.c.room), rest = width - l.reduce((t, x) => t + (x === n ? 0 : x.c.w), 0); n.c.w = Math.max(30, rest); });
    return { body: 7, head: 7, wrap: true };
  }

  async function pdf(rep) {
    await load('vendor/jspdf.umd.min.js'); await load('vendor/jspdf.plugin.autotable.min.js');
    const doc = new window.jspdf.jsPDF({ orientation: rep.landscape ? 'l' : 'p', unit: 'mm', format: 'a4', compress: true }), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 8;
    const top = await looks(), B = 24; doc.setProperties({ title: 'APEX METAL INDUSTRIES - ' + rep.title });
    doc.setFillColor(0, 128, 128).rect(0, 0, W, B, 'F');
    if (top) doc.addImage(top.band, 'JPEG', 0, 0, W, B).addImage(top.logo, 'PNG', M, 4, 68.3, 16);
    doc.setTextColor(255).setFont('helvetica', 'bold'); if (!top) doc.setFontSize(14).text('APEX METAL INDUSTRIES', M, 13.5);
    doc.setFontSize(14).text(rep.title, W - M, 13.6, { align: 'right' });
    let y = B + 4;
    if (rep.info) { const t = doc.setFont('helvetica', 'normal').setFontSize(9.5).splitTextToSize(rep.info, W - 2 * M - 4), h = 3.4 + t.length * 4; doc.setFillColor(220, 247, 241).rect(0, B, W, h, 'F').setTextColor(18, 48, 47).text(t, M, B + 5); y = B + h + 4; }
    if (rep.tiles) {
      const n = rep.tiles.length, g = 3, w = (W - 2 * M - g * (n - 1)) / n;
      rep.tiles.forEach(([label, value], i) => { const x = M + i * (w + g), end = i === n - 1; doc.setFillColor(...(end ? [0, 128, 128] : [240, 253, 250])).setDrawColor(153, 220, 210).setLineWidth(.3).roundedRect(x, y, w, 15, 2, 2, 'FD'); doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...(end ? [255, 255, 255] : [85, 113, 112])).text(label, x + 4, y + 5.6); doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(...(end ? [255, 255, 255] : [0, 77, 77])).text(value, x + 4, y + 11.8); });
      y += 19;
    }
    const base = { theme: 'grid', margin: { left: M, right: M, top: 10, bottom: 13 }, tableWidth: W - 2 * M };
    const bar = (text, rgb) => { if (y > H - 40) { doc.addPage(); y = 10; } const w = rep.fit ? doc.setFont('helvetica', 'bold').setFontSize(10.5).getTextWidth(text) : 0, room = W - 2 * M - 6; doc.autoTable({ ...base, body: [[text]], startY: y, styles: { fillColor: rgb, textColor: 255, fontStyle: 'bold', fontSize: w > room ? Math.max(6, 10.5 * room / w) : 10.5, cellPadding: 2.6, lineWidth: 0 } }); y = doc.lastAutoTable.finalY; };
    const size = rep.fit ? fit(rep, W - 2 * M, (t, bold, pt) => doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(pt).getTextWidth(t)) : { body: 9, head: 9 };
    const slim = left => rep.fit ? { cellPadding: { top: 2, bottom: 2, left, right: .5 }, ...(size.wrap ? {} : { overflow: 'visible' }) } : {};
    for (const p of rep.parts) {
      const tw = p.cols.reduce((t, c) => t + (c.w || 14), 0), ha = { l: 'left', c: 'center', r: 'right' };
      const columnStyles = Object.fromEntries(p.cols.map((c, i) => [i, { halign: ha[c.a || 'l'], cellWidth: (W - 2 * M) * (c.w || 14) / tw, ...slim(c.a === 'c' ? .5 : 1.5) }]));
      if (p.heading) { if (y > H - 60) { doc.addPage(); y = 10; } bar(p.heading, [0, 77, 77]); }
      p.sections.forEach(s => {
        if (s.bars && y > 30 && y + s.bars.length * 9 + 24 > H - 13) { doc.addPage(); y = 10; } /* a name never stays alone at the foot of a page */
        (s.bars || []).forEach((b, i) => bar(b, i || s.bars.length === 1 ? [0, 110, 110] : [0, 128, 128]));
        const rows = s.rows.map(r => r.map(show)), last = sums(s) ? rows.push(s.total.map(show)) - 1 : -1;
        doc.autoTable({ ...base, head: [p.cols.map(c => c.h)], body: rows, startY: y, columnStyles,
          styles: { fontSize: size.body, cellPadding: 2, lineWidth: .2, lineColor: [180, 220, 220], valign: 'middle', textColor: [18, 48, 47], overflow: 'linebreak' },
          headStyles: { fillColor: [0, 128, 128], textColor: 255, fontStyle: 'bold', halign: 'center', fontSize: size.head, ...slim(.5) }, alternateRowStyles: { fillColor: [246, 253, 251] },
          didParseCell: d => { if (d.section === 'body' && d.row.index === last) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [204, 251, 241]; } else if (d.section === 'body') { const t = tone(p.cols[d.column.index], s.rows[d.row.index][d.column.index]); if (t) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = rgb(t[0]); d.cell.styles.fillColor = rgb(t[1]); } } } });
        y = doc.lastAutoTable.finalY + 4;
      });
      if (p.grand) bar(p.grand, [0, 77, 77]);
      y += 3;
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8.5).setTextColor(90).setFont('helvetica', 'normal').text(`Page ${i} of ${n}`, W - M, H - 5, { align: 'right' }); }
    save(doc.output('blob'), 'application/pdf', rep.file + '.pdf');
  }
  /* straight to the printer: the report is laid out like the PDF in a part of the page that only the printer sees (#paper), and the browser's print window opens */
  let tidy, name, own; const clear = () => { if (name === undefined) return; if (document.title === own) document.title = name; name = undefined; document.documentElement.classList.remove('printing'); document.getElementById('paper')?.remove(); };
  addEventListener('afterprint', () => { clearTimeout(tidy); tidy = setTimeout(clear, 500); });
  async function print(rep) {
    clearTimeout(tidy); clear();
    const esc = v => show(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])), box = document.createElement('div'); box.id = 'paper'; box.className = `${rep.landscape ? 'land' : ''}${rep.fit ? ' fit' : ''}`;
    const PAINT = { B91C1C: 'late', '92400E': 'both', '047857': 'done' };
    const cells = (p, r, total) => r.map((v, i) => { const t = !total && tone(p.cols[i], v); return `<td class="${p.cols[i].a || 'l'}${t ? ' ' + PAINT[t[0]] : ''}">${esc(v)}</td>`; }).join('');
    /* the names over a list, with the name of its party, come again on every sheet */
    const table = (p, s) => `<table><colgroup>${p.cols.map(() => '<col>').join('')}</colgroup><thead>${(s.bars || []).map((b, i) => `<tr><th class="bar${i || s.bars.length === 1 ? '' : ' first'}" colspan="${p.cols.length}">${esc(b)}</th></tr>`).join('')}<tr>${p.cols.map(c => `<th>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${s.rows.map(r => `<tr>${cells(p, r)}</tr>`).join('')}${sums(s) ? `<tr class="sum">${cells(p, s.total, true)}</tr>` : ''}</tbody></table>`;
    box.innerHTML = `<div class="band"><img src="logo-white.svg" alt="APEX METAL INDUSTRIES"><b>${esc(rep.title)}</b></div>${rep.info ? `<p class="info">${esc(rep.info)}</p>` : ''}${rep.tiles ? `<div class="facts">${rep.tiles.map(([a, b]) => `<div><small>${esc(a)}</small><b>${esc(b)}</b></div>`).join('')}</div>` : ''}`
      + rep.parts.map(p => `${p.heading ? `<h3>${esc(p.heading)}</h3>` : ''}${p.sections.map(s => table(p, s)).join('')}${p.grand ? `<h3>${esc(p.grand)}</h3>` : ''}`).join('');
    if (rep.fit) {
      const fam = `Inter,"Noto Sans Bengali","Nirmala UI",sans-serif`, x = document.createElement('canvas').getContext('2d'); await Promise.all([500, 700].map(w => document.fonts.load(`${w} 40px Inter`))).catch(() => {});
      const measure = (t, bold, pt) => { x.font = `${bold ? 700 : 500} 100px ${fam}`; return x.measureText(t).width / 100 * pt * 25.4 / 72; }, size = fit(rep, 193.4, measure);
      box.querySelectorAll('.bar').forEach(b => { const w = measure(b.textContent, true, 10); if (w > 188) b.style.fontSize = Math.max(6, 1880 / w) + 'pt'; }); /* a long party name stays on one line too */
      box.style.setProperty('--paper-body', size.body + 'pt'); box.style.setProperty('--paper-head', size.head + 'pt'); if (size.wrap) box.classList.remove('fit');
    }
    let at = 0; const all = box.querySelectorAll('table'); rep.parts.forEach(p => { const w = p.cols.reduce((t, c) => t + (c.w || 14), 0); p.sections.forEach(() => all[at++].querySelectorAll('col').forEach((c, i) => { c.style.width = (p.cols[i].w || 14) / w * 100 + '%'; })); });
    name = document.title; document.body.append(box); await box.querySelector('img').decode().catch(() => {});
    document.title = own = rep.file; document.documentElement.classList.add('printing'); window.print();
  }
  return { xlsx, pdf, print, save, excel };
})();
