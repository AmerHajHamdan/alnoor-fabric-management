// ---- Choosing a period, and taking what is on the screen as an Excel file or on paper ----
const periodFields = (id, state) => `<div class="customer-form period-form"><div class="field"><label for="${id}-period">الفترة</label><select id="${id}-period">${Object.entries(REPORT_PERIODS).map(([value, label]) => `<option value="${value}" ${value === state.period ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div class="field"><label for="${id}-from">من تاريخ</label><input id="${id}-from" type="date" value="${state.from}"></div><div class="field"><label for="${id}-to">إلى تاريخ</label><input id="${id}-to" type="date" value="${state.to}"></div></div>`;
function bindPeriod(id, state, today, reload) {
  const [from, to] = ['from', 'to'].map(end => document.getElementById(`${id}-${end}`));
  document.getElementById(`${id}-period`).onchange = event => {
    state.period = event.target.value;
    if (state.period === 'custom') { from.focus(); return; }
    [state.from, state.to] = reportPeriod(state.period, today);
    reload();
  };
  for (const input of [from, to]) input.onchange = () => {
    if (!from.value || !to.value || from.value > to.value) return showSalesMessage(SALES_ERRORS['invalid report']);
    Object.assign(state, { period: 'custom', from: from.value, to: to.value });
    reload();
  };
}
const dayText = day => day.split('-').reverse().join('/');
const periodText = state => state.from === state.to ? dayText(state.from) : `من ${dayText(state.from)} إلى ${dayText(state.to)}`;

const EXPORT_BUTTONS = '<div class="profile-actions export-actions"><button type="button" class="secondary-btn" data-export="excel">تنزيل Excel</button><button type="button" class="secondary-btn" data-export="print">طباعة أو PDF</button></div>';
// info: { title, lines }, where lines say whose numbers these are and for which period.
function bindExport(root, info) {
  root.querySelector('[data-export=excel]').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await giveWorkbook(`${info.title} ${info.lines.join(' ')}`.replace(/[\\/:*?"<>|]+/g, '-'), exportSheets(root, info)); } finally { button.disabled = false; }
  };
  root.querySelector('[data-export=print]').onclick = () => printScreen(root, info);
}

// Every table becomes a sheet and every tile a line of the first one. A column whose cells are all numbers
// with the same unit becomes real numbers, with the unit in its heading, so that Excel can add them.
function exportSheets(root, { title, lines }) {
  const clean = text => text.replace(/[\u200e\u200f\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const split = text => /^(-?\d+(?:\.\d+)?)(?: (\D+))?$/.exec(text.replace(/(\d),(?=\d{3})/g, '$1'));
  const summary = [[title, ''], ...lines.map(line => [line, '']), [`وقت التنزيل: ${dateTimeText(new Date())}`, '']];
  for (const tile of root.querySelectorAll('.cash-tile')) {
    const [label, value] = ['small', 'b'].map(tag => clean(tile.querySelector(tag).textContent));
    const number = split(value);
    summary.push([number?.[2] ? `${label} (${number[2]})` : label, number ? Number(number[1]) : value]);
  }
  const sheets = [{ name: 'الملخص', rows: summary, widths: [46, 18], numbers: [1] }];
  for (const table of root.querySelectorAll('table')) {
    const keep = [...table.querySelectorAll('thead th')].map(cell => !('noExport' in cell.dataset));
    const read = row => [...row.cells].filter((_, index) => keep[index]).map(cell => { const text = clean(cell.textContent); return text === '—' ? '' : text; });
    const heads = read(table.tHead.rows[0]);
    const rows = [...table.tBodies[0].rows].filter(row => row.cells.length === keep.length).map(read);
    if (!rows.length) continue;
    const numbers = [];
    heads.forEach((head, column) => {
      const cells = rows.map(row => split(row[column]));
      const known = cells.filter(Boolean);
      if (!known.length || rows.some((row, index) => !cells[index] && row[column]) || new Set(known.map(match => match[2] || '')).size > 1) return;
      numbers.push(column);
      if (known[0][2]) heads[column] = `${head} (${known[0][2]})`;
      rows.forEach((row, index) => { row[column] = cells[index] ? Number(cells[index][1]) : ''; });
    });
    const name = clean(table.closest('section').querySelector('h2,h3').textContent).replace(/[\\/?*:[\]]/g, '-').slice(0, 31);
    sheets.push({ name: sheets.some(sheet => sheet.name === name) ? `${name.slice(0, 28)} ${sheets.length}` : name, rows: [heads, ...rows], numbers,
      widths: heads.map((head, column) => Math.min(60, Math.max(12, ...[head, ...rows.slice(0, 200).map(row => row[column])].map(value => String(value).length + 3)))) });
  }
  return sheets;
}

// The saved app on an iPad has no downloads list, so there the file goes to the share window: Files, WhatsApp, mail.
async function giveWorkbook(name, sheets) {
  const file = new File([makeWorkbook(sheets)], `${name}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  if ('standalone' in navigator && navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (error) { if (error.name === 'AbortError') return; }
  }
  downloadWorkbook(name, sheets);
}

function printScreen(root, { title, lines }) {
  for (const id of ['receipt-paper', 'report-paper']) document.getElementById(id)?.remove();
  const paper = document.createElement('div');
  paper.id = 'report-paper';
  paper.innerHTML = `<style>@media print{@page{size:A4;margin:12mm}}</style><h1>${escapeLiveText(title)}</h1><p>النور للأقمشة · ${lines.map(escapeLiveText).join(' · ')}</p>`;
  for (const part of root.querySelectorAll('.cash-totals,table')) {
    const copy = part.cloneNode(true);
    if (copy.matches('table')) {
      const hidden = [...part.querySelectorAll('thead th')].map(cell => 'noExport' in cell.dataset);
      for (const row of copy.rows) if (row.cells.length === hidden.length) [...row.cells].forEach((cell, index) => { if (hidden[index]) cell.remove(); });
    }
    const heading = part.closest('section').querySelector('h2,h3');
    if (heading && copy.matches('table')) paper.append(heading.cloneNode(true));
    paper.append(copy);
  }
  document.body.append(paper);
  window.print();
}
