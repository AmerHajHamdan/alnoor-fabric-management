// ---- Past sales from Square and Odoo: to look at only, for management. Nothing else in the app reads them ----
Object.assign(SALES_ERRORS, {
  'invalid past sales': 'الملف غير صالح أو فيه صف مكرر. لم يتغيّر شيء.',
  'past sales shop unknown': 'في الملف محل اسمه غير مطابق لأسماء المحلات هنا. لم يتغيّر شيء.'
});
const PAST_COLUMNS = ['shop', 'day', 'source', 'item', 'colour', 'unit', 'quantity', 'amount'];
const PAST_MODES = { items: 'حسب الصنف', months: 'حسب الشهر', days: 'حسب اليوم' };
const PAST_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
let pastState = { period: '', from: '', to: '', item: '', mode: 'items', open: new Set(), known: null, data: null };

const pastNumber = (value, digits = 0) => `<bdi dir="ltr">${(Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 })}</bdi>`;
const pastShop = () => { const id = document.getElementById('branch').value; return id === 'all' ? null : id; };
const pastMonth = month => `${PAST_MONTHS[month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;

window.renderPastSales = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = '<div class="pos-head"><div><h1>المبيعات السابقة</h1><p>من Square وأودو معًا، للقراءة فقط. لا تدخل في المخزون ولا الصندوق ولا الديون ولا أرباح البرنامج.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><div id="past-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>';
  await loadPastSales(request);
};

async function loadPastSales(request = ++salesRequest) {
  const { from, to, item } = pastState;
  let data;
  try {
    data = await callSales('past_sales_report', { p_shop_id: pastShop(), p_from: from || '2000-01-01', p_to: to || '2100-01-01', p_item: item || null });
  } catch (error) {
    if (request === salesRequest && document.getElementById('past-screen')) showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('past-screen')) return;
  const { known } = data;
  // The first look is at the last year that has sales.
  if (known.from && !pastState.period) {
    choosePastPeriod(known.to.slice(0, 4), known);
    return loadPastSales(request);
  }
  Object.assign(pastState, { data, known });
  showSalesMessage();
  drawPastSales();
}

// all, a year (2026), or a month (2026-03).
function choosePastPeriod(period, { from, to }) {
  pastState.period = period;
  if (period === 'all') Object.assign(pastState, { from, to });
  else if (period.length === 4) Object.assign(pastState, { from: `${period}-01-01`, to: `${period}-12-31` });
  else Object.assign(pastState, { from: `${period}-01`, to: `${period}-${new Date(Date.UTC(+period.slice(0, 4), +period.slice(5), 0)).getUTCDate()}` });
}

function drawPastSales() {
  const { data, known, period, item, mode } = pastState;
  const screen = document.getElementById('past-screen');
  const upload = `<section class="card pos-panel"><details ${known.from ? '' : 'open'}><summary>${known.from ? 'تنزيل ملف أحدث' : 'تنزيل المبيعات السابقة'}</summary><p class="subtle">اختر ملف past-sales.csv. ${known.from ? 'يحل محل الأرقام الموجودة في هذه الصفحة كلها، ولا يغيّر شيئًا غيرها.' : 'تُحفظ الأرقام في قاعدة البيانات ولا يراها إلا حساب الإدارة.'}</p><label class="secondary-btn past-file">اختيار الملف<input type="file" id="past-file" accept=".csv,text/csv"></label></details></section>`;
  if (!known.from) { screen.innerHTML = upload; bindPastFile(); return; }
  const branch = pastShop();
  const shops = window.AlnoorDemo.shops.filter(shop => known.shops.includes(shop.id));
  const years = [];
  for (let year = +known.to.slice(0, 4); year >= +known.from.slice(0, 4); year--) years.push(String(year));
  const months = years.flatMap(year => PAST_MONTHS.map((_, index) => `${year}-${String(index + 1).padStart(2, '0')}`)).filter(month => month >= known.from.slice(0, 7) && month <= known.to.slice(0, 7));
  const option = (value, label, chosen) => `<option value="${escapeLiveText(value)}" ${value === chosen ? 'selected' : ''}>${escapeLiveText(label)}</option>`;
  const chips = (key, rows, chosen) => `<div class="category-chips" role="group">${rows.map(([value, label]) => `<button type="button" data-${key}="${value}" aria-pressed="${value === chosen}">${escapeLiveText(label)}</button>`).join('')}</div>`;
  const items = [...known.items].sort((a, b) => a.localeCompare(b));

  // Added in hundredths, as everywhere: metres in centimetres and money in dirhams of two places.
  const sum = (rows, key) => rows.reduce((total, row) => total + Math.round(row[key] * 100), 0) / 100;
  const sold = data.colors.filter(row => row.unit !== 'discount');
  const discount = sum(data.colors.filter(row => row.unit === 'discount'), 'amount');
  const pieces = sum(sold.filter(row => row.unit === 'piece'), 'quantity');
  // One item sold by the piece is counted in pieces; every other view counts metres only.
  const byPiece = Boolean(item) && sold.length > 0 && sold.every(row => row.unit === 'piece');
  const [unit, quantityKey] = byPiece ? ['قطعة', 'pieces'] : ['متر', 'metres'];
  const quantity = byPiece ? pieces : sum(sold.filter(row => row.unit === 'm'), 'quantity');
  const net = sum(data.colors, 'amount');
  const tile = (label, value, digits) => `<div class="cash-tile"><small>${label}</small><b>${pastNumber(value, digits)}</b></div>`;
  const note = item ? 'خصومات أودو مسجّلة على الفاتورة كلها، فلا تظهر عند اختيار صنف واحد.' : `بعد الخصومات والمرتجعات.${pieces ? ` ما يباع بالقطعة (${pastNumber(pieces)}) داخل في المبلغ وليس في الأمتار.` : ''}`;
  const line = (label, amount, value, attributes = '') => `<tr ${attributes}><td>${label}</td><td>${amount}</td><td>${pastNumber(value, 2)}</td></tr>`;
  let heads, rows;
  if (mode === 'items') {
    heads = ['الصنف', 'الكمية', 'المبلغ (د.ل)'];
    const groups = new Map();
    for (const row of sold) groups.set(row.item, [...(groups.get(row.item) || []), row]);
    const list = [...groups].map(([name, colors]) => ({ name, colors: colors.sort((a, b) => b.amount - a.amount), quantity: sum(colors, 'quantity'), amount: sum(colors, 'amount'), unit: colors[0].unit })).sort((a, b) => b.amount - a.amount);
    const amountOf = row => row.unit === 'amount_only' ? '—' : `${pastNumber(row.quantity)} ${row.unit === 'piece' ? 'قطعة' : 'متر'}`;
    rows = list.map(row => {
      const single = row.colors.length === 1 && !row.colors[0].color;
      const open = !single && (pastState.open.has(row.name) || Boolean(item));
      const name = escapeLiveText(row.name);
      return line(single ? name : `<button type="button" class="past-item" data-past-item="${name}" aria-expanded="${open}">${name}</button>`, amountOf(row), row.amount)
        + (open ? row.colors.map(color => line(color.color ? `${/^[A-C]?\d/.test(color.color) ? 'لون ' : ''}${escapeLiveText(color.color)}` : 'بدون لون', amountOf(color), color.amount, 'class="past-color"')).join('') : '');
    }).join('') + (discount ? line('خصومات فواتير أودو', '—', discount) : '');
  } else {
    const byMonth = new Map();
    for (const day of data.days) byMonth.set(day.day.slice(0, 7), [...(byMonth.get(day.day.slice(0, 7)) || []), day]);
    const list = mode === 'days' ? data.days.map(day => [dayText(day.day), [day]]) : [...byMonth].map(([month, days]) => [pastMonth(month), days]);
    heads = [mode === 'days' ? 'اليوم' : 'الشهر', `الكمية (${unit})`, 'المبلغ (د.ل)'];
    rows = list.map(([label, days]) => line(label, pastNumber(sum(days, quantityKey)), sum(days, 'amount'))).join('');
  }
  const title = `${item || 'كل الأصناف'} · ${branch ? receiptShopName(shops.find(shop => shop.id === branch)?.name || window.AlnoorDemo.shops.find(shop => shop.id === branch)?.name) : 'كل المحلات'} · ${periodText(pastState)}`;
  screen.innerHTML = `<section class="card pos-panel">${chips('past-shop', [['all', 'كل المحلات'], ...shops.map(shop => [shop.id, receiptShopName(shop.name)])], branch || 'all')}<div class="customer-form period-form"><div class="field"><label for="past-period">الفترة</label><select id="past-period">${option('all', 'كل الفترة', period)}${years.map(year => option(year, `سنة ${year}`, period)).join('')}${months.map(month => option(month, pastMonth(month), period)).join('')}<option value="custom" ${period === 'custom' ? 'selected' : ''} hidden>فترة مختارة</option></select></div><div class="field"><label for="past-from">من</label><input type="date" id="past-from" value="${pastState.from}" min="${known.from}" max="${known.to}"></div><div class="field"><label for="past-to">إلى</label><input type="date" id="past-to" value="${pastState.to}" min="${known.from}" max="${known.to}"></div><div class="field"><label for="past-item">الصنف</label><select id="past-item">${option('', 'كل الأصناف', item)}${items.map(name => option(name, name, item)).join('')}</select></div></div></section>
    <section class="card pos-panel" id="past-result"><h2>${escapeLiveText(title)}</h2><div class="cash-totals">${tile('صافي المبيعات (د.ل)', net, 2)}${tile(`الكمية (${unit})`, quantity)}${tile('منها من Square (د.ل)', data.sources.square, 2)}${tile('منها من أودو (د.ل)', data.sources.odoo, 2)}</div><p class="subtle">${note}</p>${chips('past-mode', Object.entries(PAST_MODES), mode)}${rows ? `<div class="table-wrap"><table class="past-table"><thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${rows}</tbody><tfoot><tr><th>الصافي</th><th>${pastNumber(quantity)}</th><th>${pastNumber(net, 2)}</th></tr></tfoot></table></div>${EXPORT_BUTTONS}` : '<div class="empty-cart">لا توجد مبيعات سابقة بهذا الاختيار.</div>'}</section>${upload}`;

  const branchSelect = document.getElementById('branch');
  screen.querySelectorAll('[data-past-shop]').forEach(button => button.onclick = () => { branchSelect.value = button.dataset.pastShop; branchSelect.dispatchEvent(new Event('change', { bubbles: true })); });
  screen.querySelectorAll('[data-past-mode]').forEach(button => button.onclick = () => { pastState.mode = button.dataset.pastMode; drawPastSales(); });
  screen.querySelectorAll('[data-past-item]').forEach(button => button.onclick = () => {
    const { open } = pastState;
    if (!open.delete(button.dataset.pastItem)) open.add(button.dataset.pastItem);
    drawPastSales();
  });
  document.getElementById('past-period').onchange = event => { choosePastPeriod(event.target.value, known); loadPastSales(); };
  document.getElementById('past-item').onchange = event => { pastState.item = event.target.value; loadPastSales(); };
  const [from, to] = ['past-from', 'past-to'].map(id => document.getElementById(id));
  for (const input of [from, to]) input.onchange = () => {
    if (!from.value || !to.value || from.value > to.value) return showSalesMessage(SALES_ERRORS['invalid report']);
    Object.assign(pastState, { period: 'custom', from: from.value, to: to.value });
    loadPastSales();
  };
  if (rows) bindExport(document.getElementById('past-result'), { title: 'المبيعات السابقة', lines: [title] });
  bindPastFile();
}

function bindPastFile() {
  document.getElementById('past-file').onchange = async event => {
    const input = event.target;
    const [file] = input.files;
    if (!file) return;
    input.disabled = true;
    showSalesMessage('جارٍ حفظ المبيعات السابقة…');
    try {
      const [heads, ...rows] = readCsv(await file.text());
      const places = PAST_COLUMNS.map(name => heads.findIndex(head => head.replace(/^\ufeff/, '').trim() === name));
      if (places.includes(-1)) throw new Error('invalid past sales');
      // The file has the short shop names; the shops here may carry the company's name in front.
      const shopNames = new Map(window.AlnoorDemo.shops.map(shop => [receiptShopName(shop.name), shop.name]));
      const kept = rows.filter(row => row.length > 1).map(row => places.map((place, index) => index ? row[place] : shopNames.get(row[place]) || row[place]));
      const saved = await callSales('load_past_sales', { p_rows: kept });
      Object.assign(pastState, { period: '', from: '', to: '', item: '', open: new Set() });
      await window.renderPastSales();
      showSalesMessage(`حُفظت المبيعات السابقة من ${dayText(saved.from)} إلى ${dayText(saved.to)}. المجموع ${Number(saved.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} د.ل و${Number(saved.metres).toLocaleString('en-US')} متر.`);
    } catch (error) {
      if (!input.isConnected) return;
      input.disabled = false;
      input.value = '';
      showSalesMessage(salesErrorText(error));
    }
  };
}

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('past-screen')) loadPastSales();
});
window.alnoorPages = { ...window.alnoorPages, 'المبيعات السابقة': () => window.renderPastSales() };
