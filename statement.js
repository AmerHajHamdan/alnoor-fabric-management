// ---- A customer's account statement: drawn page by page, so Arabic looks the same everywhere, and sent as a PDF ----
const STATEMENT_PERIODS = { all: 'كل الحساب', month: 'هذا الشهر', last_month: 'الشهر الماضي', quarter: 'آخر 3 أشهر', year: 'هذه السنة', custom: 'فترة مخصصة' };
const STATEMENT_FONT = '"IBM Plex Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';
const [PAGE_WIDTH, PAGE_HEIGHT, PAGE_SCALE, PAGE_MARGIN] = [1240, 1754, 1.5, 70]; // A4 in units of 150 to the inch.
const STATEMENT_COLORS = { brand: '#612742', gold: '#c98a3c', ink: '#2f1c25', soft: '#75656c', line: '#e6dbd1', band: '#faf6f1', good: '#2f6b4f' };
const STATEMENT_METHODS = { cash: 'نقدًا', card: 'بالبطاقة', bank_transfer: 'بحوالة بنكية', past: 'سابقة' };
const tripoliDay = value => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Africa/Tripoli' });

// Everything that changed what the customer owes, oldest first. Money left with the shop counts for the customer from
// the day it is left, so using it later on an invoice changes nothing here. cents above zero: the customer owes more.
async function loadStatement(customer) {
  const [invoices, deposits] = await Promise.all([
    fetchAllRows(() => db.from('invoices').select('id,kind,invoice_number,sale_date,created_at,total_lyd').eq('customer_id', customer.id).eq('state', 'posted').order('created_at').order('id')),
    fetchAllRows(() => db.from('customer_deposits').select('id,kind,amount_lyd,method,entry_date,created_at').eq('customer_id', customer.id).order('id'))
  ]);
  const groups = Array.from({ length: Math.ceil(invoices.length / 100) }, (_, group) => invoices.slice(group * 100, group * 100 + 100).map(row => row.id));
  const inGroups = async load => (await Promise.all(groups.map(load))).flat();
  const [payments, returns] = await Promise.all([
    inGroups(ids => fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,amount_lyd,discount_lyd,method,note,received_at,created_at').in('invoice_id', ids).order('id'))),
    inGroups(ids => fetchAllRows(() => db.from('return_requests').select('id,invoice_id,value_lyd,refund_lyd,refund_method,approved_at').in('invoice_id', ids).eq('state', 'completed').order('id')))
  ]);
  const nameOf = new Map(invoices.map(row => [row.id, row.kind === 'opening' ? '' : row.invoice_number]));
  const discounts = new Map();
  for (const row of payments) discounts.set(row.invoice_id, (discounts.get(row.invoice_id) || 0) + toCents(row.discount_lyd));
  const entries = invoices.map(row => ({
    at: row.created_at, day: row.sale_date, kind: 'sale', invoiceId: row.kind === 'opening' ? null : row.id,
    label: row.kind === 'opening' ? 'دين سابق قبل هذا النظام' : `فاتورة ${ltrText(row.invoice_number)}`,
    // As it was sold: what was taken off while collecting has a line of its own.
    cents: toCents(row.total_lyd) + (discounts.get(row.id) || 0)
  }));
  // One payment that settled several invoices is one line.
  const paid = new Map();
  for (const row of payments) {
    for (const [kind, cents] of [['paid', row.method === 'deposit' ? 0 : toCents(row.amount_lyd)], ['less', toCents(row.discount_lyd)]]) {
      if (!cents) continue;
      const key = [kind, row.created_at, row.method, row.note].join();
      const line = paid.get(key) || { at: row.created_at, day: row.received_at, kind, method: row.method, note: row.note, cents: 0, names: new Set() };
      line.cents -= cents;
      if (nameOf.get(row.invoice_id)) line.names.add(nameOf.get(row.invoice_id));
      paid.set(key, line);
    }
  }
  for (const line of paid.values()) {
    const about = line.names.size === 1 ? ` عن ${ltrText([...line.names][0])}` : '';
    entries.push({ ...line, label: line.kind === 'paid' ? `${line.note || `دفعة ${STATEMENT_METHODS[line.method]}`}${about}` : `خصم${about}` });
  }
  for (const row of returns) {
    const about = nameOf.get(row.invoice_id) ? ` من ${ltrText(nameOf.get(row.invoice_id))}` : '';
    entries.push({ at: row.approved_at, day: tripoliDay(row.approved_at), kind: 'less', label: `مرتجع بضاعة${about}`, cents: -toCents(row.value_lyd) });
    if (toCents(row.refund_lyd) && row.refund_method !== 'deposit') entries.push({ at: row.approved_at, day: tripoliDay(row.approved_at), kind: 'paid', label: `أُعيد لكم ثمن المرتجع ${STATEMENT_METHODS[row.refund_method]}`, cents: toCents(row.refund_lyd) });
  }
  for (const row of deposits) entries.push({ at: row.created_at, day: row.entry_date, kind: 'paid', label: row.kind === 'deposit' ? `إيداع في رصيدكم ${STATEMENT_METHODS[row.method]}` : `أُعيد لكم من رصيدكم ${STATEMENT_METHODS[row.method]}`, cents: (row.kind === 'deposit' ? -1 : 1) * toCents(row.amount_lyd) });
  const order = { sale: 0, less: 1, paid: 2 };
  return entries.sort((a, b) => a.day.localeCompare(b.day) || Date.parse(a.at) - Date.parse(b.at) || order[a.kind] - order[b.kind]);
}

async function loadStatementItems(entries) {
  const ids = entries.map(entry => entry.invoiceId).filter(Boolean);
  const items = new Map();
  await Promise.all(Array.from({ length: Math.ceil(ids.length / 50) }, async (_, group) => {
    const rows = await fetchAllRows(() => db.from('invoice_lines').select('id,invoice_id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity,unit_price_lyd,line_total_lyd').in('invoice_id', ids.slice(group * 50, group * 50 + 50)).order('product_code_snapshot').order('color_code_snapshot').order('id'));
    for (const row of rows) items.set(row.invoice_id, [...items.get(row.invoice_id) || [], row]);
  }));
  return items;
}

// What the chosen period shows: what was left before it, its lines with the balance after each, and the sums.
function statementOf(entries, from, to) {
  const add = list => list.reduce((sum, entry) => sum + entry.cents, 0);
  const inside = entries.filter(entry => entry.day >= from && entry.day <= to);
  const before = add(entries.filter(entry => entry.day < from));
  let balance = before;
  const lines = inside.map(entry => ({ ...entry, balance: balance += entry.cents }));
  const of = kind => add(inside.filter(entry => entry.kind === kind));
  return { before, lines, balance, sales: of('sale'), paid: -of('paid'), less: -of('less') };
}
const statementBalance = cents => cents < 0 ? `لكم ${ltrText(formatCents(-cents))}` : ltrText(formatCents(cents));

// ---- The pages ----
async function drawStatement({ customer, shop, receipt, statement, items, period, today }) {
  // The picture is drawn at once, so the font must have arrived; without internet the device's own font is used.
  await Promise.race([Promise.all(['400', '600', '700'].map(weight => document.fonts.load(`${weight} 24px "IBM Plex Sans Arabic"`, 'كشف 123').catch(() => {}))), new Promise(resolve => setTimeout(resolve, 3000))]);
  const logo = new Image();
  logo.src = 'icon-512.png';
  await logo.decode().catch(() => {});
  const { brand, gold, ink, soft, line, band, good } = STATEMENT_COLORS;
  const right = PAGE_WIDTH - PAGE_MARGIN;
  const pages = [];
  let c, y;
  const write = (text, x, top, { size = 24, weight = 400, color = ink, align = 'right', width } = {}) => {
    c.font = `${weight} ${size}px ${STATEMENT_FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    let shown = String(text);
    if (width && c.measureText(shown).width > width) { while (shown.length > 1 && c.measureText(`${shown}…`).width > width) shown = shown.slice(0, -1); shown += '…'; }
    c.fillText(shown, x, top);
  };
  const box = (x, top, width, height, color, radius = 18, border = '') => {
    c.beginPath();
    c.roundRect(x, top, width, height, radius);
    c.fillStyle = color;
    c.fill();
    if (border) { c.strokeStyle = border; c.lineWidth = 2; c.stroke(); }
  };
  const shopLine = [receiptShopName(shop.name), receipt.address].filter(Boolean).join(' · ');
  // A finished page is kept as a small picture and its canvas given back: an iPad allows only so many at once.
  let canvas = null;
  const finishPage = () => {
    c.fillStyle = line;
    c.fillRect(PAGE_MARGIN, PAGE_HEIGHT - 92, PAGE_WIDTH - 2 * PAGE_MARGIN, 2);
    write(receipt.closing_line || 'شكرًا لتعاملكم معنا', right, PAGE_HEIGHT - 52, { size: 22, weight: 600, color: brand, width: 620 });
    write(`صدر في ${ltrText(dayText(today))} · صفحة ${ltrText(`${pages.length + 1}`)}`, PAGE_MARGIN, PAGE_HEIGHT - 52, { size: 20, color: soft, align: 'left' });
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.9).split(',')[1]), letter => letter.charCodeAt(0));
    pages.push({ width: canvas.width, height: canvas.height, bytes });
    canvas.width = canvas.height = 0;
    canvas = null;
  };
  const newPage = () => {
    if (canvas) finishPage();
    canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [PAGE_WIDTH * PAGE_SCALE, PAGE_HEIGHT * PAGE_SCALE];
    c = canvas.getContext('2d');
    c.scale(PAGE_SCALE, PAGE_SCALE);
    c.direction = 'rtl';
    c.textBaseline = 'middle';
    c.fillStyle = '#fff';
    c.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    const first = !pages.length;
    const height = first ? 250 : 110;
    c.fillStyle = brand;
    c.fillRect(0, 0, PAGE_WIDTH, height);
    c.fillStyle = gold;
    c.fillRect(0, height, PAGE_WIDTH, 7);
    if (first) {
      if (logo.naturalWidth) c.drawImage(logo, right - 218, 16, 218, 218);
      write('النور للأقمشة', right - 244, 88, { size: 40, weight: 700, color: '#fff' });
      write(shopLine, right - 244, 140, { size: 25, color: '#eadbe2', width: 430 });
      if (receipt.phone) write(ltrText(receipt.phone), right - 244, 182, { size: 25, color: '#eadbe2' });
      write('كشف حساب', PAGE_MARGIN, 92, { size: 58, weight: 700, color: '#fff', align: 'left' });
      write(period, PAGE_MARGIN, 158, { size: 25, color: '#f3dcb9', align: 'left' });
    } else {
      write(`كشف حساب · ${customer.name}`, right, 56, { size: 30, weight: 700, color: '#fff', width: 760 });
      write('النور للأقمشة', PAGE_MARGIN, 56, { size: 26, color: '#f3dcb9', align: 'left' });
    }
    y = height + 7 + 44;
  };

  const columns = { day: right - 22, label: right - 190, more: 560, less: 395, balance: PAGE_MARGIN + 22 };
  const tableHead = () => {
    box(PAGE_MARGIN, y, PAGE_WIDTH - 2 * PAGE_MARGIN, 56, brand, 12);
    const head = { size: 23, weight: 600, color: '#fff' };
    write('التاريخ', columns.day, y + 29, head);
    write('البيان', columns.label, y + 29, head);
    write('عليكم', columns.more, y + 29, { ...head, align: 'left' });
    write('لكم', columns.less, y + 29, { ...head, align: 'left' });
    write('الباقي', columns.balance, y + 29, { ...head, align: 'left' });
    y += 62;
  };
  const room = height => { if (y + height > PAGE_HEIGHT - 120) { newPage(); tableHead(); } };

  newPage();
  // Whose account, and the one number that matters.
  const { before, lines, balance, sales, paid, less } = statement;
  const tone = balance > 0 ? brand : good;
  box(PAGE_MARGIN + 500, y, PAGE_WIDTH - 2 * PAGE_MARGIN - 500, 176, band, 20, line);
  write('السيد / المحل', right - 30, y + 40, { size: 22, color: soft });
  write(customer.name, right - 30, y + 88, { size: 36, weight: 700, width: 540 });
  write([customer.phone && ltrText(customer.phone), customer.area].filter(Boolean).join(' · ') || ' ', right - 30, y + 137, { size: 24, color: soft, width: 540 });
  box(PAGE_MARGIN, y, 476, 176, tone, 20);
  write(balance > 0 ? 'المبلغ المستحق عليكم' : balance < 0 ? 'رصيد لكم عندنا' : 'حسابكم مسدّد بالكامل', PAGE_MARGIN + 238, y + 48, { size: 25, weight: 600, color: '#fff', align: 'center' });
  write(ltrText(formatCents(Math.abs(balance))), PAGE_MARGIN + 238, y + 108, { size: 56, weight: 700, color: '#fff', align: 'center' });
  write('دينار ليبي', PAGE_MARGIN + 238, y + 150, { size: 21, color: '#ffffffcc', align: 'center' });
  y += 200;
  const tiles = [['الباقي قبل الفترة', statementBalance(before)], [lines.some(entry => entry.kind === 'sale' && !entry.invoiceId) ? 'فواتير ودين سابق' : 'المشتريات', ltrText(formatCents(sales))], ['المدفوع', ltrText(formatCents(paid))], ['مرتجعات وخصم', ltrText(formatCents(less))]];
  const tileWidth = (PAGE_WIDTH - 2 * PAGE_MARGIN - 3 * 18) / 4;
  tiles.forEach(([label, value], index) => {
    const x = right - tileWidth - index * (tileWidth + 18);
    box(x, y, tileWidth, 108, '#fff', 16, line);
    write(label, x + tileWidth - 22, y + 36, { size: 21, color: soft });
    write(value, x + tileWidth - 22, y + 76, { size: 30, weight: 700, width: tileWidth - 44 });
  });
  y += 140;

  tableHead();
  const row = ({ day, label, more = '', less: minus = '', balance: after, bold, shade, details = [] }) => {
    // An invoice with many items may cross to the next page between its items, never away from its first.
    room(56 + Math.min(details.length, 2) * 38);
    if (shade) { c.fillStyle = band; c.fillRect(PAGE_MARGIN, y, PAGE_WIDTH - 2 * PAGE_MARGIN, 56); }
    const weight = bold ? 700 : 400;
    if (day) write(ltrText(dayText(day)), columns.day, y + 29, { size: 22, color: soft });
    write(label, columns.label, y + 29, { size: 24, weight: bold ? 700 : 600, width: 400 });
    if (more) write(ltrText(more), columns.more, y + 29, { size: 24, weight, align: 'left' });
    if (minus) write(ltrText(minus), columns.less, y + 29, { size: 24, weight, color: good, align: 'left' });
    write(after, columns.balance, y + 29, { size: 24, weight: 700, align: 'left' });
    y += 56;
    for (const detail of details) {
      room(38);
      if (shade) { c.fillStyle = band; c.fillRect(PAGE_MARGIN, y, PAGE_WIDTH - 2 * PAGE_MARGIN, 38); }
      write(detail, columns.label, y + 16, { size: 20, color: soft, width: 860 });
      y += 38;
    }
    c.fillStyle = line;
    c.fillRect(PAGE_MARGIN, y - 1, PAGE_WIDTH - 2 * PAGE_MARGIN, 1);
  };
  if (before) row({ label: 'الباقي قبل الفترة', balance: statementBalance(before), bold: true });
  lines.forEach((entry, index) => row({
    day: entry.day, label: entry.label, balance: statementBalance(entry.balance), shade: index % 2,
    [entry.cents > 0 ? 'more' : 'less']: formatCents(Math.abs(entry.cents)),
    details: (items?.get(entry.invoiceId) || []).map(item => `${item.product_name_snapshot === item.product_code_snapshot ? ltrText(item.product_code_snapshot) : `${ltrText(item.product_code_snapshot)} ${item.product_name_snapshot}`}${item.color_code_snapshot ? ` · ${/لون/.test(item.color_name_snapshot) ? '' : 'لون '}${item.color_name_snapshot || ltrText(item.color_code_snapshot)}` : ''} · ${ltrText(formatQuantity(toHundredths(item.quantity), item.unit))} ${INVENTORY_UNITS[item.unit]} × ${ltrText(formatCents(toCents(item.unit_price_lyd)))} = ${ltrText(formatCents(toCents(item.line_total_lyd)))}`)
  }));
  if (!lines.length) { write('لا توجد حركات في هذه الفترة.', PAGE_WIDTH / 2, y + 44, { color: soft, align: 'center' }); y += 84; }

  room(96);
  y += 16;
  box(PAGE_MARGIN, y, PAGE_WIDTH - 2 * PAGE_MARGIN, 76, band, 16, tone);
  write(balance > 0 ? 'المستحق عليكم حتى آخر الفترة' : balance < 0 ? 'رصيدكم عندنا حتى آخر الفترة' : 'الحساب مسدّد بالكامل', right - 26, y + 39, { size: 27, weight: 700, color: tone });
  write(`${ltrText(formatCents(Math.abs(balance)))} د.ل`, PAGE_MARGIN + 26, y + 39, { size: 32, weight: 700, color: tone, align: 'left' });

  finishPage();
  return pages;
}

// A PDF whose every page is one picture.
function picturesPdf(pictures) {
  const encoder = new TextEncoder();
  const parts = [];
  const places = [];
  let size = 0;
  const put = part => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; parts.push(bytes); size += bytes.length; };
  const object = (number, ...body) => { places[number] = size; put(`${number} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n');
  put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  object(1, '<</Type/Catalog/Pages 2 0 R>>');
  object(2, `<</Type/Pages/Count ${pictures.length}/Kids[${pictures.map((_, index) => `${3 + index * 3} 0 R`).join(' ')}]>>`);
  pictures.forEach((picture, index) => {
    const number = 3 + index * 3;
    const content = 'q 595.28 0 0 841.89 0 0 cm /P Do Q';
    object(number, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</P ${number + 2} 0 R>>>>/Contents ${number + 1} 0 R>>`);
    object(number + 1, `<</Length ${content.length}>>stream\n${content}\nendstream`);
    object(number + 2, `<</Type/XObject/Subtype/Image/Width ${picture.width}/Height ${picture.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${picture.bytes.length}>>stream\n`, picture.bytes, '\nendstream');
  });
  const start = size;
  put(`xref\n0 ${places.length}\n0000000000 65535 f \n${places.slice(1).map(place => `${String(place).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${places.length}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

// ---- The window: choose the period, see the pages, send them ----
function openStatement(customer, shop) {
  const view = document.createElement('dialog');
  view.className = 'keypad customer-view statement-view';
  view.setAttribute('aria-label', 'كشف حساب');
  const choices = Object.entries(STATEMENT_PERIODS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
  view.innerHTML = `<div class="customer-view-head"><h2>كشف حساب ${escapeLiveText(customer.name)}</h2><button class="sale-plain" data-view-close>إغلاق</button></div><div class="customer-view-fields"><div class="sale-field"><label for="statement-period">الفترة</label><select id="statement-period">${choices}</select></div><div class="sale-field"><label for="statement-items">الفواتير</label><select id="statement-items"><option value="">سطر لكل فاتورة</option><option value="1">مع الأصناف</option></select></div><div class="sale-field" data-custom hidden><label for="statement-from">من تاريخ</label><input type="date" id="statement-from"></div><div class="sale-field" data-custom hidden><label for="statement-to">إلى تاريخ</label><input type="date" id="statement-to"></div></div><div class="customer-view-actions statement-actions"><button class="sale-main" id="statement-send" disabled>إرسال واتساب</button><button class="sale-plain" id="statement-save" disabled>تنزيل PDF</button><button class="sale-plain" id="statement-excel" disabled>Excel</button></div><p class="sale-note" id="statement-note" role="status">جارٍ التحضير…</p><div class="statement-pages"></div>`;
  const part = id => view.querySelector(`#statement-${id}`);
  const box = view.querySelector('.statement-pages');
  let links = [], request = 0, source = null, file = null, sheets = null;
  const forget = () => { links.forEach(link => URL.revokeObjectURL(link)); links = []; };
  const ready = on => ['send', 'save', 'excel'].forEach(id => { part(id).disabled = !on; });
  const draw = async () => {
    const current = ++request;
    ready(false);
    part('note').textContent = 'جارٍ التحضير…';
    try {
      source ||= await Promise.all([loadStatement(customer), loadReceiptSettings(shop.id), businessToday()]);
      const [entries, receipt, today] = source;
      const choice = part('period').value;
      const [from, to] = choice === 'custom' ? [part('from').value, part('to').value] : choice === 'all' ? [entries[0]?.day || today, today] : reportPeriod(choice, today);
      if (!from || !to || from > to) { if (current === request) part('note').textContent = 'اختر تاريخ البداية والنهاية.'; return; }
      const end = to > today ? today : to;
      const statement = statementOf(entries, from, end);
      const items = part('items').value ? await loadStatementItems(statement.lines) : null;
      const period = periodText({ from, to: end < from ? from : end }).replace(/\d\d\/\d\d\/\d{4}/g, ltrText('$&'));
      const pages = await drawStatement({ customer, shop, receipt, statement, items, period, today });
      const pdf = picturesPdf(pages);
      if (current !== request || !view.isConnected) return;
      const name = `كشف حساب ${customer.name} ${end}`.replace(/[\\/:*?"<>|]+/g, '-');
      file = new File([pdf], `${name}.pdf`, { type: 'application/pdf' });
      const plain = text => text.replace(/[\u2066-\u2069]/g, '');
      sheets = [{ name: 'كشف حساب', widths: [14, 42, 14, 14, 14], numbers: [2, 3, 4], rows: [['التاريخ', 'البيان', 'عليه (د.ل)', 'له (د.ل)', 'الباقي (د.ل)'], ...statement.before ? [['', 'الباقي قبل الفترة', '', '', statement.before / 100]] : [], ...statement.lines.map(row => [dayText(row.day), plain(row.label), row.cents > 0 ? row.cents / 100 : '', row.cents < 0 ? -row.cents / 100 : '', row.balance / 100])] }];
      sheets.fileName = name;
      forget();
      links = pages.map(picture => URL.createObjectURL(new Blob([picture.bytes], { type: 'image/jpeg' })));
      box.innerHTML = links.map((link, index) => `<img src="${link}" alt="صفحة ${index + 1}">`).join('');
      const shares = Boolean(navigator.canShare?.({ files: [file] }));
      part('send').hidden = !shares;
      part('note').textContent = shares ? 'اضغط «إرسال واتساب»، ثم اختر واتساب واسم العميل. ومن النافذة نفسها يمكن الطباعة.' : 'نزّل الملف، ثم أرفقه في محادثة العميل على واتساب.';
      ready(true);
    } catch (error) {
      if (current !== request || !view.isConnected) return;
      source = null;
      part('note').innerHTML = `تعذر تحضير الكشف. ${escapeLiveText(salesErrorText(error))} <button class="sale-plain">إعادة المحاولة</button>`;
      part('note').querySelector('button').onclick = draw;
    }
  };
  part('period').onchange = () => { view.querySelectorAll('[data-custom]').forEach(field => { field.hidden = part('period').value !== 'custom'; }); draw(); };
  ['items', 'from', 'to'].forEach(id => { part(id).onchange = draw; });
  // The file is ready before the touch: a device opens its share window only right after one.
  part('send').onclick = async () => { try { await navigator.share({ files: [file] }); } catch (error) { if (error.name !== 'AbortError') part('note').textContent = 'تعذر فتح نافذة الإرسال. نزّل الملف ثم أرفقه في المحادثة.'; } };
  part('save').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    view.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  };
  part('excel').onclick = () => giveWorkbook(sheets.fileName, sheets);
  view.querySelector('[data-view-close]').onclick = () => view.close();
  view.onclose = () => { forget(); view.remove(); };
  document.body.append(view);
  view.showModal();
  draw();
}
