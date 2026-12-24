/* Excel and PDF output. A report is {title, file, info, landscape, plain, parts:[{name, cols:[{h,w,a}], sections:[{bars,rows,total}], grand}]} */
window.Reports = (() => {
  const loaded = {};
  const load = src => window.APEX_ONE_FILE ? null : loaded[src] ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; s.remove(); no(new Error('Could not load the export tool. Check the internet.')); }; document.head.append(s); });
  const excel = async () => { await load('vendor/exceljs.min.js'); return window.ExcelJS; };
  function save(data, type, name) {
    const u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), a = document.createElement('a');
    a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000);
  }
  const T = 'FF008080', fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
  const edge = { style: 'thin', color: { argb: 'FFB4DCDC' } }, box = { top: edge, left: edge, bottom: edge, right: edge };
  const align = a => ({ horizontal: { l: 'left', c: 'center', r: 'right' }[a || 'l'], vertical: 'middle' });

  async function xlsx(rep) {
    const E = await excel(), wb = new E.Workbook();
    for (const p of rep.parts) {
      const ws = wb.addWorksheet(p.name || 'Report', { pageSetup: { orientation: rep.landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
      const n = p.cols.length;
      ws.columns = p.cols.map(c => ({ width: c.w || 14 }));
      const wide = (text, bg, color, size) => { const r = ws.addRow([text]); ws.mergeCells(r.number, 1, r.number, n); const c = r.getCell(1); c.font = { bold: true, size, color: { argb: color } }; c.fill = fill(bg); c.alignment = { vertical: 'middle' }; r.height = size + 11; };
      const line = (vals, o = {}) => { const r = ws.addRow(vals); for (let i = 1; i <= n; i++) { const c = r.getCell(i); c.border = box; c.alignment = align(o.head ? 'c' : p.cols[i - 1].a); if (o.bg) c.fill = fill(o.bg); c.font = { bold: !!(o.head || o.bold), color: { argb: o.head ? 'FFFFFFFF' : 'FF12302F' } }; if (typeof c.value === 'number') c.numFmt = '#,##0.##;-#,##0.##;0'; } return r; };
      if (rep.plain) { line(p.cols.map(c => c.h), { head: true, bg: T }); p.sections.forEach(s => s.rows.forEach(r => line(r))); ws.views = [{ state: 'frozen', ySplit: 1 }]; continue; }
      wide('APEX METAL INDUSTRIES - ' + rep.title, T, 'FFFFFFFF', 14);
      if (rep.info) wide(rep.info, 'FFF0FDFA', 'FF12302F', 10);
      ws.addRow([]);
      p.sections.forEach(s => {
        (s.bars || []).forEach((b, i) => wide(b, i || s.bars.length === 1 ? 'FF006E6E' : T, 'FFFFFFFF', 11));
        line(p.cols.map(c => c.h), { head: true, bg: T });
        s.rows.forEach(r => line(r));
        if (s.total) line(s.total, { bold: true, bg: 'FFCCFBF1' });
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

  async function pdf(rep) {
    await load('vendor/jspdf.umd.min.js'); await load('vendor/jspdf.plugin.autotable.min.js');
    const doc = new window.jspdf.jsPDF({ orientation: rep.landscape ? 'l' : 'p', unit: 'mm', format: 'a4', compress: true }), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 8;
    const show = v => typeof v === 'number' ? v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(v ?? '');
    const top = await looks(), B = 24; doc.setProperties({ title: 'APEX METAL INDUSTRIES - ' + rep.title });
    doc.setFillColor(0, 128, 128).rect(0, 0, W, B, 'F');
    if (top) doc.addImage(top.band, 'JPEG', 0, 0, W, B).addImage(top.logo, 'PNG', M, 4, 68.3, 16);
    doc.setTextColor(255).setFont('helvetica', 'bold'); if (!top) doc.setFontSize(14).text('APEX METAL INDUSTRIES', M, 13.5);
    doc.setFontSize(14).text(rep.title, W - M, 13.6, { align: 'right' });
    let y = B + 4;
    if (rep.info) { const t = doc.setFont('helvetica', 'normal').setFontSize(9.5).splitTextToSize(rep.info, W - 2 * M - 4), h = 3.4 + t.length * 4; doc.setFillColor(220, 247, 241).rect(0, B, W, h, 'F').setTextColor(18, 48, 47).text(t, M, B + 5); y = B + h + 4; }
    const base = { theme: 'grid', margin: { left: M, right: M, top: 10, bottom: 13 }, tableWidth: W - 2 * M };
    const bar = (text, rgb) => { if (y > H - 40) { doc.addPage(); y = 10; } doc.autoTable({ ...base, body: [[text]], startY: y, styles: { fillColor: rgb, textColor: 255, fontStyle: 'bold', fontSize: 10.5, cellPadding: 2.6, lineWidth: 0 } }); y = doc.lastAutoTable.finalY; };
    for (const p of rep.parts) {
      const tw = p.cols.reduce((t, c) => t + (c.w || 14), 0), ha = { l: 'left', c: 'center', r: 'right' };
      const columnStyles = Object.fromEntries(p.cols.map((c, i) => [i, { halign: ha[c.a || 'l'], cellWidth: (W - 2 * M) * (c.w || 14) / tw }]));
      p.sections.forEach(s => {
        if (s.bars && y > 30 && y + s.bars.length * 9 + 24 > H - 13) { doc.addPage(); y = 10; } /* a name never stays alone at the foot of a page */
        (s.bars || []).forEach((b, i) => bar(b, i || s.bars.length === 1 ? [0, 110, 110] : [0, 128, 128]));
        const rows = s.rows.map(r => r.map(show)), last = s.total ? rows.push(s.total.map(show)) - 1 : -1;
        doc.autoTable({ ...base, head: [p.cols.map(c => c.h)], body: rows, startY: y, columnStyles,
          styles: { fontSize: 9, cellPadding: 2, lineWidth: .2, lineColor: [180, 220, 220], valign: 'middle', textColor: [18, 48, 47], overflow: 'linebreak' },
          headStyles: { fillColor: [0, 128, 128], textColor: 255, fontStyle: 'bold', halign: 'center' }, alternateRowStyles: { fillColor: [246, 253, 251] },
          didParseCell: d => { if (d.section === 'body' && d.row.index === last) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [204, 251, 241]; } } });
        y = doc.lastAutoTable.finalY + 4;
      });
      if (p.grand) bar(p.grand, [0, 77, 77]);
      y += 3;
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8.5).setTextColor(90).setFont('helvetica', 'normal').text(`Page ${i} of ${n}`, W - M, H - 5, { align: 'right' }); }
    save(doc.output('blob'), 'application/pdf', rep.file + '.pdf');
  }
  return { xlsx, pdf, save, excel };
})();
