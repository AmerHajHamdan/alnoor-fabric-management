// ---- Receipts: drawn as a picture, so Arabic prints exactly as shown, then sent to the shop's Epson TM-m30II ----
SALES_ERRORS['invalid receipt settings'] = 'راجع البيانات: عنوان الطابعة يكون مثل 192.168.1.50، والنصوص قصيرة.';
const RECEIPT_WIDTH = 576; // Dots across 80 mm paper; must stay a multiple of 8.
const RECEIPT_FONT = '"Segoe UI",Tahoma,Arial,sans-serif';
const PRINTER_ERRORS = {
  EPTR_COVER_OPEN: 'غطاء الطابعة مفتوح. أغلقه ثم أعد الطباعة.',
  EPTR_REC_EMPTY: 'انتهى ورق الطابعة. ركّب لفة جديدة ثم أعد الطباعة.',
  EPTR_CUTTER: 'قاطع الورق عالق. أطفئ الطابعة وأزل الورق العالق.',
  DeviceNotFound: 'الطابعة ترد، لكن اسم الجهاز فيها مختلف. يجب أن يكون local_printer في إعداداتها.'
};
// Keeps codes and numbers in their own order inside an Arabic line.
const ltrText = text => `\u2066${text}\u2069`;
const receiptTime = (value, withTime = true) => ltrText(new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Tripoli', day: '2-digit', month: '2-digit', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).replace(',', ''));
const receiptShopName = name => String(name || '').replace(/^النور للأقمشة\s*[-—–]\s*/, '');

// Lines: { text, size, bold, center }, { label, value, bold, size } or { rule: true }.
function drawReceipt(lines) {
  const margin = 12;
  const inner = RECEIPT_WIDTH - margin * 2;
  const canvas = document.createElement('canvas');
  canvas.width = RECEIPT_WIDTH;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const setFont = line => { context.font = `${line.bold ? '700' : '400'} ${line.size || 24}px ${RECEIPT_FONT}`; context.direction = 'rtl'; };
  const wrap = (text, width) => {
    const rows = [''];
    for (const word of String(text).split(/\s+/)) {
      const longer = rows.at(-1) ? `${rows.at(-1)} ${word}` : word;
      if (context.measureText(longer).width <= width) { rows[rows.length - 1] = longer; continue; }
      if (rows.at(-1)) rows.push('');
      for (const letter of word) {
        if (context.measureText(rows.at(-1) + letter).width > width) rows.push('');
        rows[rows.length - 1] += letter;
      }
    }
    return rows;
  };
  let height = 16;
  const placed = lines.map(line => {
    const top = height;
    if (line.rule) { height += 22; return { ...line, top }; }
    setFont(line);
    const step = Math.round((line.size || 24) * 1.5);
    const rows = line.value === undefined ? wrap(line.text, inner) : wrap(line.label, inner - context.measureText(line.value).width - 16);
    height += rows.length * step;
    return { ...line, top, step, rows };
  });
  canvas.height = height + 16;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  context.textBaseline = 'middle';
  for (const line of placed) {
    if (line.rule) { context.fillRect(margin, line.top + 10, inner, 2); continue; }
    setFont(line);
    line.rows.forEach((row, index) => {
      const y = line.top + line.step * (index + 0.5);
      context.textAlign = line.center ? 'center' : 'right';
      context.fillText(row, line.center ? RECEIPT_WIDTH / 2 : RECEIPT_WIDTH - margin, y);
    });
    if (line.value !== undefined) { context.textAlign = 'left'; context.fillText(line.value, margin, line.top + line.step * (line.rows.length - 0.5)); }
  }
  return canvas;
}

// One bit per dot, black where the picture is dark.
function receiptRaster(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const bytes = new Uint8Array(canvas.width * canvas.height / 8);
  for (let dot = 0; dot < canvas.width * canvas.height; dot++) if (data[dot * 4] < 140) bytes[dot >> 3] |= 128 >> (dot & 7);
  let text = '';
  for (let start = 0; start < bytes.length; start += 8192) text += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(text);
}

// Chrome and Edge may call a private address over http after the user allows local network access.
// Safari may not, so it uses https, which works once the printer's certificate is trusted on that device.
const printsOverHttp = () => Boolean(navigator.userAgentData?.brands.some(brand => brand.brand === 'Chromium'));

async function sendToPrinter(ip, canvas) {
  const body = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print"><image width="${canvas.width}" height="${canvas.height}" align="center">${receiptRaster(canvas)}</image><cut type="feed"/></epos-print></s:Body></s:Envelope>`;
  let reply;
  try {
    const answer = await fetch(`${printsOverHttp() ? 'http' : 'https'}://${ip}/cgi-bin/epos/service.cgi?devid=local_printer&timeout=10000`, { method: 'POST', body, signal: AbortSignal.timeout(20000) });
    reply = new DOMParser().parseFromString(await answer.text(), 'application/xml').querySelector('response');
  } catch { /* No answer: handled below. */ }
  // The paper may still have come out, so never print again without someone looking.
  if (!reply) throw new Error('لم يصل رد من الطابعة. انظر إن خرجت الورقة قبل إعادة الطباعة. إن لم تخرج، فتأكد أن الطابعة تعمل، وأن هذا الجهاز على شبكة المحل نفسها، وأنك سمحت للمتصفح بالوصول إلى الشبكة المحلية.');
  if (!/^(1|true)$/.test(reply.getAttribute('success'))) throw new Error(PRINTER_ERRORS[reply.getAttribute('code')] || `رفضت الطابعة الطباعة (${reply.getAttribute('code') || 'بلا رمز'}).`);
}

// For a computer with Epson's driver, or any other printer the device knows.
function printWithDevice(canvas) {
  document.getElementById('receipt-paper')?.remove();
  const paper = document.createElement('div');
  paper.id = 'receipt-paper';
  const image = new Image();
  image.alt = '';
  image.onload = () => window.print();
  paper.innerHTML = `<style>@media print{@page{size:80mm ${Math.ceil(canvas.height / 8) + 4}mm;margin:0}}</style>`;
  paper.append(image);
  document.body.append(paper);
  image.src = canvas.toDataURL('image/png');
}

const loadReceiptSettings = async shopId => {
  const { data, error } = await db.from('shop_receipts').select('phone,address,closing_line,printer_ip').eq('shop_id', shopId).maybeSingle();
  if (error) throw error;
  return data || {};
};
const receiptHead = (settings, shopName, title) => [
  { text: 'النور للأقمشة', size: 40, bold: true, center: true },
  { text: receiptShopName(shopName), size: 26, center: true },
  ...(settings.address ? [{ text: settings.address, size: 22, center: true }] : []),
  ...(settings.phone ? [{ text: `هاتف: ${ltrText(settings.phone)}`, size: 22, center: true }] : []),
  { rule: true }, { text: title, size: 28, bold: true, center: true }
];
const receiptFoot = settings => [
  { rule: true },
  ...(settings.closing_line ? [{ text: settings.closing_line, size: 24, center: true }] : []),
  { text: `طُبع في ${receiptTime(new Date())}`, size: 18, center: true }
];

// Read fresh each time, so a reprint shows what has been collected or returned since.
async function loadReceipt(invoiceId, paymentId) {
  const [{ data: invoice, error }, lines, payments, staff] = await Promise.all([
    db.from('invoices').select('id,shop_id,kind,invoice_number,customer_id,created_by,created_at,subtotal_lyd,discount_lyd,total_lyd,returned_lyd,refunded_lyd,note').eq('id', invoiceId).single(),
    fetchAllRows(() => db.from('invoice_lines').select('id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity,unit_price_lyd,line_total_lyd').eq('invoice_id', invoiceId).order('product_code_snapshot').order('color_code_snapshot').order('id')),
    fetchAllRows(() => db.from('customer_payments').select('id,received_by,created_at,amount_lyd,method,discount_lyd').eq('invoice_id', invoiceId).order('created_at').order('id')),
    loadStaff()
  ]);
  if (error) throw error;
  const [settings, returns, customer] = await Promise.all([
    loadReceiptSettings(invoice.shop_id),
    toCents(invoice.refunded_lyd) ? db.from('return_requests').select('refund_lyd').eq('invoice_id', invoiceId).eq('state', 'completed').eq('refund_method', 'deposit').then(result => { if (result.error) throw result.error; return result.data; }) : [],
    invoice.customer_id ? db.from('customers').select('name').eq('id', invoice.customer_id).maybeSingle() : null
  ]);
  const kept = returns.reduce((sum, row) => sum + toCents(row.refund_lyd), 0);
  const balance = kept || payments.some(row => row.method === 'deposit') ? (await loadDeposits([invoice.shop_id])).get(invoice.customer_id) || 0 : null;
  if (customer?.error) throw customer.error;
  const shopName = window.AlnoorDemo.shops.find(shop => shop.id === invoice.shop_id)?.name;
  const cents = Object.fromEntries(['subtotal', 'discount', 'total', 'returned', 'refunded'].map(key => [key, toCents(invoice[`${key}_lyd`])]));
  const due = cents.total - cents.returned + cents.refunded - payments.reduce((sum, row) => sum + toCents(row.amount_lyd), 0);
  const customerLine = customer?.data ? [{ text: `العميل: ${customer.data.name}` }] : [];
  const payment = payments.find(row => row.id === paymentId);
  if (paymentId && !payment) throw new Error('الدفعة غير موجودة.');
  const rows = payment ? [
    ...receiptHead(settings, shopName, 'سند قبض'),
    { text: `التاريخ: ${receiptTime(payment.created_at)}` }, ...customerLine,
    { text: invoice.kind === 'opening' ? 'عن: رصيد سابق' : `عن الفاتورة: ${ltrText(invoice.invoice_number)}` }, { text: `المستلم: ${staffName(staff, payment.received_by)}` },
    { rule: true },
    { label: `${payment.method === 'deposit' ? 'مدفوع' : 'المقبوض'} ${METHOD_LABELS[payment.method]}`, value: moneyText(toCents(payment.amount_lyd)), size: 28, bold: true },
    ...(toCents(payment.discount_lyd) ? [{ label: 'خصم', value: moneyText(toCents(payment.discount_lyd)) }] : []),
    { label: invoice.kind === 'opening' ? 'المتبقي من الرصيد السابق' : 'المتبقي على الفاتورة الآن', value: moneyText(due) },
    ...receiptFoot(settings)
  ] : [
    ...receiptHead(settings, shopName, `فاتورة بيع ${ltrText(invoice.invoice_number)}`),
    { text: `التاريخ: ${receiptTime(invoice.created_at)}` }, ...customerLine, { text: `البائع: ${staffName(staff, invoice.created_by)}` },
    ...(invoice.note ? [{ text: `ملاحظة: ${invoice.note}`, bold: true }] : []),
    { rule: true },
    ...lines.flatMap(line => [
      { text: line.color_code_snapshot ? `${ltrText(line.product_code_snapshot)} - ${line.product_name_snapshot} · ${ltrText(line.color_code_snapshot)} ${line.color_name_snapshot || ''}` : line.product_name_snapshot, bold: true },
      { label: `${formatQuantity(toHundredths(line.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]} × ${formatCents(toCents(line.unit_price_lyd))}`, value: formatCents(toCents(line.line_total_lyd)) }
    ]),
    { rule: true },
    ...(cents.discount ? [{ label: 'المجموع', value: moneyText(cents.subtotal) }, { label: 'الخصم', value: moneyText(cents.discount) }] : []),
    { label: 'الإجمالي', value: moneyText(cents.total), size: 30, bold: true },
    ...(cents.returned ? [{ label: 'المرتجع', value: moneyText(cents.returned) }] : []),
    ...payments.map(row => ({ label: `مدفوع ${METHOD_LABELS[row.method]}${receiptTime(row.created_at, false) === receiptTime(invoice.created_at, false) ? '' : ` · ${receiptTime(row.created_at, false)}`}`, value: moneyText(toCents(row.amount_lyd)) })),
    ...(cents.refunded > kept ? [{ label: 'مردود للزبون', value: moneyText(cents.refunded - kept) }] : []),
    ...(kept ? [{ label: 'من المرتجع إلى رصيد العميل', value: moneyText(kept) }] : []),
    ...(balance === null ? [] : [{ label: 'رصيد العميل الباقي عندنا الآن', value: moneyText(balance) }]),
    ...(due > 0 ? [{ label: 'المتبقي على العميل', value: moneyText(due), bold: true }] : []),
    ...receiptFoot(settings)
  ];
  return { canvas: drawReceipt(rows), ip: settings.printer_ip };
}

// For whoever cuts the order: the customer, the goods and the quantities, in large letters and without any price.
async function loadCutTicket(invoiceId) {
  const [{ data: invoice, error }, lines] = await Promise.all([
    db.from('invoices').select('shop_id,invoice_number,created_at,note,customers(name)').eq('id', invoiceId).single(),
    fetchAllRows(() => db.from('invoice_lines').select('id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity').eq('invoice_id', invoiceId).order('product_code_snapshot').order('color_code_snapshot').order('id'))
  ]);
  if (error) throw error;
  const settings = await loadReceiptSettings(invoice.shop_id);
  return { ip: settings.printer_ip, canvas: drawReceipt([
    { text: 'تذكرة قص', size: 34, bold: true, center: true },
    { text: `${ltrText(invoice.invoice_number)} · ${receiptTime(invoice.created_at)}`, center: true },
    { rule: true },
    { text: invoice.customers?.name || 'زبون نقدي', size: 38, bold: true, center: true },
    ...(invoice.note ? [{ text: `ملاحظة: ${invoice.note}`, size: 28, bold: true }] : []),
    { rule: true },
    ...lines.flatMap(line => {
      const name = line.product_name_snapshot === line.product_code_snapshot ? '' : ` ${line.product_name_snapshot}`;
      const colour = line.color_name_snapshot && line.color_name_snapshot !== `اللون ${line.color_code_snapshot}` ? ` ${line.color_name_snapshot}` : '';
      return [
        { text: `${ltrText(line.product_code_snapshot)}${name}`, size: 30, bold: true },
        { label: `اللون ${ltrText(line.color_code_snapshot)}${colour}`, value: `${formatQuantity(toHundredths(line.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]}`, size: 34, bold: true },
        { rule: true }
      ];
    }),
    { text: `عدد الألوان: ${lines.length}`, size: 26, center: true }
  ]) };
}
const printCutTicket = (opener, invoiceId) => window.printReceipt(opener, null, null, null, () => loadCutTicket(invoiceId));

// The customer's proof of money left with the shop, or handed back.
async function loadDepositReceipt(depositId) {
  const [{ data: entry, error }, staff] = await Promise.all([
    db.from('customer_deposits').select('shop_id,customer_id,kind,amount_lyd,method,note,created_by,created_at,customers(name)').eq('id', depositId).single(),
    loadStaff()
  ]);
  if (error) throw error;
  const [settings, balances] = await Promise.all([loadReceiptSettings(entry.shop_id), loadDeposits([entry.shop_id])]);
  const taken = entry.kind === 'deposit';
  return { ip: settings.printer_ip, canvas: drawReceipt([
    ...receiptHead(settings, window.AlnoorDemo.shops.find(shop => shop.id === entry.shop_id)?.name, taken ? 'سند إيداع' : 'سند إرجاع من الرصيد'),
    { text: `التاريخ: ${receiptTime(entry.created_at)}` }, { text: `العميل: ${entry.customers.name}` }, { text: `الموظف: ${staffName(staff, entry.created_by)}` },
    ...(entry.note ? [{ text: `ملاحظة: ${entry.note}` }] : []),
    { rule: true },
    { label: `${taken ? 'أودع' : 'استلم العميل'} ${PAYMENT_LABELS[entry.method]}`, value: moneyText(toCents(entry.amount_lyd)), size: 28, bold: true },
    { label: 'رصيد العميل عندنا الآن', value: moneyText(balances.get(entry.customer_id) || 0) },
    ...receiptFoot(settings)
  ]) };
}

// One press prints on the shop's printer; the window stays open only when something needs attention.
window.printReceipt = async function (opener, invoiceId, paymentId, depositId, load) {
  opener.disabled = true;
  document.getElementById('receipt-modal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'receipt-modal';
  modal.className = 'variant-modal';
  modal.innerHTML = '<section class="variant-box receipt-box" role="dialog" aria-modal="true" aria-label="طباعة الإيصال"><div class="variant-title"><h2>طباعة الإيصال</h2><button class="secondary-btn" data-close>إغلاق</button></div><div class="hint" id="receipt-status" role="status">جارٍ تجهيز الإيصال…</div><div class="profile-actions" id="receipt-actions" hidden><button class="primary-btn" id="receipt-send">طباعة</button><button class="secondary-btn" id="receipt-device">طباعة من نافذة الجهاز</button></div><div class="receipt-preview" id="receipt-preview"></div></section>';
  const close = () => { modal.remove(); opener.disabled = false; if (opener.isConnected) opener.focus(); };
  modal.onclick = event => { if (event.target === modal || event.target.closest('[data-close]')) close(); };
  modal.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); close(); } };
  // Over an open window, such as the customer's, or it would be hidden behind it.
  (document.querySelector('dialog[open]') || document.querySelector('.page')).append(modal);
  modal.querySelector('[data-close]').focus();
  const status = modal.querySelector('#receipt-status');
  let receipt;
  try {
    receipt = await (load ? load() : depositId ? loadDepositReceipt(depositId) : loadReceipt(invoiceId, paymentId));
  } catch (error) {
    status.textContent = `تعذر تجهيز الإيصال. ${salesErrorText(error)} ${depositId ? 'العملية' : 'الفاتورة'} محفوظة.`;
    return;
  }
  if (!modal.isConnected) return;
  modal.querySelector('#receipt-preview').append(receipt.canvas);
  modal.querySelector('#receipt-actions').hidden = false;
  modal.querySelector('#receipt-device').onclick = () => printWithDevice(receipt.canvas);
  const send = modal.querySelector('#receipt-send');
  send.hidden = !receipt.ip;
  if (!receipt.ip) { status.textContent = 'لم يُسجّل عنوان طابعة هذا المحل. يسجله المدير من «الإيصالات والطباعة»، أو اطبع من نافذة الجهاز.'; return; }
  send.onclick = async () => {
    send.disabled = true;
    status.textContent = 'جارٍ الإرسال إلى الطابعة…';
    try {
      await sendToPrinter(receipt.ip, receipt.canvas);
      if (modal.isConnected) close();
    } catch (error) {
      status.textContent = error.message;
      send.disabled = false;
      send.textContent = 'إعادة الطباعة';
    }
  };
  send.onclick();
};

// ---- Settings: one set for each shop ----
window.renderLiveReceipts = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  const shop = salesShop();
  const page = document.querySelector('.page');
  if (!shop) { page.innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  page.innerHTML = `<div class="pos-head"><div><h1>الإيصالات والطباعة</h1><p>ما يُطبع على إيصال المحل، وعنوان طابعته.</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid"><section class="card pos-panel" id="receipts-form"><div class="subtle">جارٍ التحميل…</div></section><section class="card pos-panel"><h2>شكل الإيصال</h2><div class="receipt-preview" id="receipts-sample"></div></section></div>`;
  let settings, mayEdit;
  try {
    [settings, mayEdit] = await Promise.all([loadReceiptSettings(shop.id), mayInShop(shop.id, 'shop.settings')]);
  } catch (error) {
    if (request === salesRequest) { showSalesMessage(salesErrorText(error)); document.getElementById('receipts-form').innerHTML = '<div class="subtle">تعذر تحميل إعدادات الطباعة.</div>'; }
    return;
  }
  if (request !== salesRequest) return;
  const field = (id, label, value, extra = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${escapeLiveText(value || '')}" ${mayEdit ? '' : 'disabled'} ${extra}></div>`;
  document.getElementById('receipts-form').innerHTML = `<div data-form><h2>${escapeLiveText(shop.name)}</h2>${field('receipt-phone', 'الهاتف', settings.phone, 'maxlength="60" dir="ltr"')}${field('receipt-address', 'العنوان', settings.address, 'maxlength="160"')}${field('receipt-closing', 'جملة آخر الإيصال', settings.closing_line, 'maxlength="160" placeholder="مثال: شكرًا لزيارتكم"')}${field('receipt-ip', 'عنوان الطابعة على الشبكة', settings.printer_ip, 'dir="ltr" inputmode="decimal" placeholder="192.168.1.50"')}${mayEdit ? '<button class="primary-btn" id="receipts-save">حفظ</button>' : '<div class="subtle">تعديل هذه البيانات للمدير.</div>'}</div><button class="secondary-btn" id="receipts-test">طباعة إيصال تجربة</button><h3>تجهيز الجهاز، مرة واحدة</h3><ul class="receipt-help"><li><b>ويندوز وماك وأندرويد:</b> استعمل كروم أو Edge محدّثًا. عند أول طباعة يسأل المتصفح عن الوصول إلى الشبكة المحلية، فاضغط «سماح».</li><li><b>آيباد وآيفون:</b> يجب تثبيت شهادة الطابعة على الجهاز والوثوق بها قبل أول طباعة.</li><li>الجهاز والطابعة على شبكة المحل نفسها، وعنوان الطابعة ثابت لا يتغير.</li></ul>`;
  const value = id => document.getElementById(id).value.trim();
  const typed = () => ({ phone: value('receipt-phone'), address: value('receipt-address'), closing_line: value('receipt-closing') });
  const sample = () => {
    const now = typed();
    const canvas = drawReceipt([...receiptHead(now, shop.name, 'إيصال تجربة'), { text: 'ليست فاتورة بيع', center: true }, { rule: true }, { text: `${ltrText('2714')} - اسم الصنف · ${ltrText('01')} اللون`, bold: true }, { label: '12.5 متر × 8.00', value: '100.00' }, { rule: true }, { label: 'الإجمالي', value: moneyText(10000), size: 30, bold: true }, ...receiptFoot(now)]);
    document.getElementById('receipts-sample').replaceChildren(canvas);
    return canvas;
  };
  sample();
  ['receipt-phone', 'receipt-address', 'receipt-closing'].forEach(id => document.getElementById(id).addEventListener('input', sample));
  const test = document.getElementById('receipts-test');
  test.onclick = async () => {
    const ip = westernDigits(value('receipt-ip'));
    if (!/^(10|172|192)(\.\d{1,3}){3}$/.test(ip)) return showSalesMessage('اكتب عنوان الطابعة أولًا، مثل 192.168.1.50.');
    test.disabled = true;
    showSalesMessage('جارٍ الإرسال إلى الطابعة…');
    let result = 'وصل إيصال التجربة إلى الطابعة وطُبع.';
    try { await sendToPrinter(ip, sample()); } catch (error) { result = error.message; }
    if (!test.isConnected) return;
    test.disabled = false;
    showSalesMessage(result);
  };
  const save = document.getElementById('receipts-save');
  if (save) save.onclick = () => sendSalesForm(save, 'save_shop_receipt', { p_shop_id: shop.id, p_phone: value('receipt-phone'), p_address: value('receipt-address'), p_closing_line: value('receipt-closing'), p_printer_ip: westernDigits(value('receipt-ip')) }, window.renderLiveReceipts, () => 'حُفظت بيانات الإيصال.');
};
