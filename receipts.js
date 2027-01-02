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

// How a shop's receipt looks. Whatever a shop has not chosen stays as written here.
const RECEIPT_DESIGN = { logo: '', logoSize: 'medium', title: 'النور للأقمشة', showTitle: true, showShop: true, extra: '', paper: 'فاتورة بيع', showCustomer: true, showSeller: true, showNote: true, items: 'two', product: 'both', colorName: true, textSize: 'normal', itemRules: false, showCount: false, showPrinted: true };
const RECEIPT_CHOICES = {
  logo: { '': 'بلا لوجو', alnoor: 'لوجو النور', custom: 'صورة من الجهاز' },
  logoSize: { small: 'صغير', medium: 'متوسط', large: 'كبير' },
  items: { two: 'سطران لكل صنف', one: 'سطر واحد مختصر', table: 'جدول بأعمدة' },
  product: { both: 'الرقم والاسم', name: 'الاسم فقط', code: 'الرقم فقط' },
  textSize: { small: 'صغير', normal: 'عادي', large: 'كبير' }
};
const LOGO_WIDTHS = { small: 160, medium: 250, large: 380 };
const ITEM_SIZES = { small: 20, normal: 24, large: 29 };
const receiptDesign = settings => ({ ...RECEIPT_DESIGN, ...settings.design });

// The app's own logo is light on maroon, so it is turned round for white paper. Greys become dots, as the printer has no grey.
const loadPicture = async source => { const image = new Image(); image.src = source; await image.decode(); return image; };
async function receiptLogo(settings) {
  const { logo, logoSize } = receiptDesign(settings);
  const own = logo === 'alnoor';
  if (!own && !(logo === 'custom' && settings.logo)) return null;
  let image;
  // A receipt without its logo is better than none.
  try { image = await loadPicture(own ? 'icon-512.png' : settings.logo); } catch { return null; }
  const [x, y, w, h] = own ? [88, 36, 336, 440] : [0, 0, image.naturalWidth, image.naturalHeight];
  const scale = Math.min((LOGO_WIDTHS[logoSize] || LOGO_WIDTHS.medium) / w, 420 / h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const picture = context.getImageData(0, 0, canvas.width, canvas.height);
  const grey = Float32Array.from({ length: canvas.width * canvas.height }, (_, dot) => {
    const [red, green, blue] = picture.data.subarray(dot * 4, dot * 4 + 3);
    const light = red * 0.3 + green * 0.59 + blue * 0.11;
    return Math.min(255, Math.max(0, own ? (200 - light) * 2.5 : (light - 110) * 2.4));
  });
  for (let dot = 0; dot < grey.length; dot++) {
    const value = grey[dot] < 128 ? 0 : 255;
    const rest = own ? 0 : grey[dot] - value;
    const column = dot % canvas.width;
    if (column + 1 < canvas.width) grey[dot + 1] += rest * 7 / 16;
    if (column) grey[dot + canvas.width - 1] += rest * 3 / 16;
    grey[dot + canvas.width] += rest * 5 / 16;
    if (column + 1 < canvas.width) grey[dot + canvas.width + 1] += rest / 16;
    picture.data.fill(value, dot * 4, dot * 4 + 3);
  }
  context.putImageData(picture, 0, 0);
  return canvas;
}

// A chosen picture is made small enough to keep with the shop's settings.
async function shrinkLogo(file) {
  const address = URL.createObjectURL(file);
  try {
    const image = await loadPicture(address);
    for (const [width, type] of [[380, 'image/png'], [300, 'image/png'], [380, 'image/jpeg'], [240, 'image/jpeg'], [160, 'image/jpeg']]) {
      const scale = Math.min(1, width / image.naturalWidth, width * 1.2 / image.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const text = canvas.toDataURL(type, 0.8);
      if (text.length <= 32000) return text;
    }
  } finally { URL.revokeObjectURL(address); }
  throw new Error('too large');
}

// Lines: { text, size, bold, center }, { label, value, bold, size }, { cells: [{ text, part }], bold, size }, { picture } or { rule: true }.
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
    if (line.picture) { height += line.picture.height + 12; return { ...line, top }; }
    setFont(line);
    const step = Math.round((line.size || 24) * 1.5);
    if (line.cells) {
      const cells = line.cells.map(cell => ({ ...cell, rows: wrap(cell.text, inner * cell.part - 8) }));
      height += Math.max(...cells.map(cell => cell.rows.length)) * step;
      return { ...line, top, step, cells };
    }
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
    if (line.picture) { context.drawImage(line.picture, Math.round((RECEIPT_WIDTH - line.picture.width) / 2), line.top); continue; }
    setFont(line);
    if (line.cells) {
      // The first column starts at the right, the last ends at the left, and those between stand in the middle.
      let edge = RECEIPT_WIDTH - margin;
      line.cells.forEach((cell, index) => {
        const width = inner * cell.part;
        const last = index === line.cells.length - 1;
        context.textAlign = !index ? 'right' : last ? 'left' : 'center';
        cell.rows.forEach((row, place) => context.fillText(row, !index ? edge : last ? margin : edge - width / 2, line.top + line.step * (place + 0.5)));
        edge -= width;
      });
      continue;
    }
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
  const { data, error } = await db.from('shop_receipts').select('phone,address,closing_line,printer_ip,design,logo').eq('shop_id', shopId).maybeSingle();
  if (error) throw error;
  const settings = data || {};
  return { ...settings, picture: await receiptLogo(settings) };
};
const receiptHead = (settings, shopName, title) => {
  const design = receiptDesign(settings);
  return [
    ...(settings.picture ? [{ picture: settings.picture }] : []),
    ...(design.showTitle && design.title ? [{ text: design.title, size: 40, bold: true, center: true }] : []),
    ...(design.showShop ? [{ text: receiptShopName(shopName), size: 26, center: true }] : []),
    ...(settings.address ? [{ text: settings.address, size: 22, center: true }] : []),
    ...(settings.phone ? [{ text: `هاتف: ${ltrText(settings.phone)}`, size: 22, center: true }] : []),
    ...(design.extra ? [{ text: design.extra, size: 22, center: true }] : []),
    { rule: true }, { text: title, size: 28, bold: true, center: true }
  ];
};
const receiptFoot = settings => [
  { rule: true },
  ...(settings.closing_line ? [{ text: settings.closing_line, size: 24, center: true }] : []),
  ...(receiptDesign(settings).showPrinted ? [{ text: `طُبع في ${receiptTime(new Date())}`, size: 18, center: true }] : [])
];

// The goods, the way the shop chose to show them.
function receiptItems(settings, lines) {
  const design = receiptDesign(settings);
  const size = ITEM_SIZES[design.textSize] || ITEM_SIZES.normal;
  const nameOf = line => {
    const [code, name, color] = [ltrText(line.product_code_snapshot), line.product_name_snapshot, line.color_code_snapshot];
    // An item brought over by its name only has no code, and one without a name repeats its code.
    const product = !color ? name : name === line.product_code_snapshot || design.product === 'code' ? code : design.product === 'name' ? name : `${code} - ${name}`;
    const colorName = design.colorName && line.color_name_snapshot && ![color, `اللون ${color}`].includes(line.color_name_snapshot) ? ` ${line.color_name_snapshot}` : '';
    return color ? `${product} · لون ${ltrText(color)}${colorName}` : product;
  };
  const amount = line => `${formatQuantity(toHundredths(line.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]}`;
  const price = line => formatCents(toCents(line.unit_price_lyd));
  const total = line => formatCents(toCents(line.line_total_lyd));
  const parts = [0.4, 0.2, 0.18, 0.22];
  const cells = texts => texts.map((text, index) => ({ text, part: parts[index] }));
  const shown = {
    two: line => [{ text: nameOf(line), size, bold: true }, { label: `${amount(line)} × ${price(line)}`, value: total(line), size }],
    one: line => [{ label: `${nameOf(line)} · ${amount(line)} × ${price(line)}`, value: total(line), size }],
    table: line => [{ cells: cells([nameOf(line), amount(line), price(line), total(line)]), size: size - 2 }]
  }[design.items] || (() => []);
  const sums = Object.keys(INVENTORY_UNITS).map(unit => [unit, lines.filter(line => line.unit === unit).reduce((sum, line) => sum + toHundredths(line.quantity), 0)]).filter(([, sum]) => sum);
  return [
    { rule: true },
    ...(design.items === 'table' ? [{ cells: cells(['الصنف', 'الكمية', 'السعر', 'المجموع']), size: size - 2, bold: true }, { rule: true }] : []),
    ...lines.flatMap((line, index) => [...(design.itemRules && index ? [{ rule: true }] : []), ...shown(line)]),
    { rule: true },
    ...(design.showCount ? [{ label: `عدد الأصناف: ${lines.length}`, value: sums.map(([unit, sum]) => `${formatQuantity(sum, unit)} ${INVENTORY_UNITS[unit]}`).join(' + ') }] : [])
  ];
}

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
  const design = receiptDesign(settings);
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
    ...receiptHead(settings, shopName, `${design.paper || RECEIPT_DESIGN.paper} ${ltrText(invoice.invoice_number)}`),
    { text: `التاريخ: ${receiptTime(invoice.created_at)}` }, ...(design.showCustomer ? customerLine : []), ...(design.showSeller ? [{ text: `البائع: ${staffName(staff, invoice.created_by)}` }] : []),
    ...(invoice.note && design.showNote ? [{ text: `ملاحظة: ${invoice.note}`, bold: true }] : []),
    ...receiptItems(settings, lines),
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
  page.innerHTML = `<div class="pos-head"><div><h1>الإيصالات والطباعة</h1><p>تصميم الفاتورة المطبوعة، وعنوان الطابعة. كل تغيير يظهر في المعاينة فورًا.</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid"><section class="card pos-panel" id="receipts-form"><div class="subtle">جارٍ التحميل…</div></section><section class="card pos-panel receipt-side"><h2>معاينة الفاتورة</h2><div class="receipt-preview" id="receipts-sample"></div></section></div>`;
  let settings, mayEdit;
  try {
    [settings, mayEdit] = await Promise.all([loadReceiptSettings(shop.id), mayInShop(shop.id, 'shop.settings')]);
  } catch (error) {
    if (request === salesRequest) { showSalesMessage(salesErrorText(error)); document.getElementById('receipts-form').innerHTML = '<div class="subtle">تعذر تحميل إعدادات الطباعة.</div>'; }
    return;
  }
  if (request !== salesRequest) return;
  const field = (id, label, value, extra = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${escapeLiveText(value || '')}" ${mayEdit ? '' : 'disabled'} ${extra}></div>`;
  const design = receiptDesign(settings);
  const off = mayEdit ? '' : 'disabled';
  const pick = (key, label) => `<div class="field"><label for="design-${key}">${label}</label><select id="design-${key}" data-design="${key}" ${off}>${Object.entries(RECEIPT_CHOICES[key]).map(([value, text]) => `<option value="${value}" ${value === design[key] ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
  const words = (key, label, length, hint = '') => `<div class="field"><label for="design-${key}">${label}</label><input id="design-${key}" data-design="${key}" maxlength="${length}" value="${escapeLiveText(design[key])}" placeholder="${hint}" ${off}></div>`;
  const check = (key, label) => `<label class="receipt-check"><input type="checkbox" data-design="${key}" ${design[key] ? 'checked' : ''} ${off}> ${label}</label>`;
  const designForm = `<h3>رأس الفاتورة</h3><div class="customer-form">${pick('logo', 'اللوجو')}${pick('logoSize', 'حجم اللوجو')}</div><div class="field" id="receipt-logo-box" hidden><label for="receipt-logo">صورة اللوجو</label><input type="file" id="receipt-logo" accept="image/*" ${off}><small>الأفضل لوجو غامق على خلفية بيضاء، لأن الطابعة تطبع بالأسود فقط.</small></div>${words('title', 'الاسم الكبير', 40)}${words('extra', 'سطر إضافي تحت العنوان', 80, 'مثل: فيسبوك أو واتساب')}${words('paper', 'عنوان الورقة', 30)}<div class="receipt-checks">${check('showTitle', 'الاسم الكبير')}${check('showShop', 'اسم المحل')}</div><h3>الأصناف</h3><div class="customer-form">${pick('items', 'طريقة العرض')}${pick('product', 'الصنف يظهر بـ')}${pick('textSize', 'حجم الخط')}</div><div class="receipt-checks">${check('colorName', 'اسم اللون مع رقمه')}${check('itemRules', 'خط بين الأصناف')}${check('showCount', 'عدد الأصناف ومجموع الأمتار')}</div><h3>ما يظهر أيضًا</h3><div class="receipt-checks">${check('showCustomer', 'اسم العميل')}${check('showSeller', 'اسم البائع')}${check('showNote', 'ملاحظة الفاتورة')}${check('showPrinted', 'وقت الطباعة')}</div>`;
  document.getElementById('receipts-form').innerHTML = `<div data-form><h2>${escapeLiveText(shop.name)}</h2>${designForm}<h3>بيانات المحل والطابعة</h3>${field('receipt-phone', 'الهاتف', settings.phone, 'maxlength="60" dir="ltr"')}${field('receipt-address', 'العنوان', settings.address, 'maxlength="160"')}${field('receipt-closing', 'جملة آخر الإيصال', settings.closing_line, 'maxlength="160" placeholder="مثال: شكرًا لزيارتكم"')}${field('receipt-ip', 'عنوان الطابعة على الشبكة', settings.printer_ip, 'dir="ltr" inputmode="decimal" placeholder="192.168.1.50"')}${mayEdit ? `${isManagement() && salesShops().length > 1 ? '<label class="receipt-check"><input type="checkbox" id="receipt-all"> طبّق التصميم واللوجو على كل المحلات</label>' : ''}<button class="primary-btn" id="receipts-save">حفظ</button>` : '<div class="subtle">تعديل هذه البيانات للمدير.</div>'}</div><button class="secondary-btn" id="receipts-test">طباعة إيصال تجربة</button><h3>تجهيز الجهاز، مرة واحدة</h3><ul class="receipt-help"><li><b>ويندوز وماك وأندرويد:</b> استعمل كروم أو Edge محدّثًا. عند أول طباعة يسأل المتصفح عن الوصول إلى الشبكة المحلية، فاضغط «سماح».</li><li><b>آيباد وآيفون:</b> يجب تثبيت شهادة الطابعة على الجهاز والوثوق بها قبل أول طباعة.</li><li>الجهاز والطابعة على شبكة المحل نفسها، وعنوان الطابعة ثابت لا يتغير.</li></ul>`;
  const value = id => document.getElementById(id).value.trim();
  let logo = settings.logo || '';
  const chosen = () => Object.fromEntries([...document.querySelectorAll('#receipts-form [data-design]')].map(box => [box.dataset.design, box.type === 'checkbox' ? box.checked : box.value.trim()]));
  const typed = () => ({ phone: value('receipt-phone'), address: value('receipt-address'), closing_line: value('receipt-closing'), design: chosen(), logo });
  const goods = [['2714', 'فيرونا', '05', 'بيج', 12.5, 25], ['2607', 'ميلانو', '11', 'اللون 11', 3, 35], ['D900', 'هولند', '04', 'اللون 04', 4.5, 23]].map(([code, name, color, colorName, quantity, price]) => ({ product_code_snapshot: code, product_name_snapshot: name, color_code_snapshot: color, color_name_snapshot: colorName, unit: 'meter', quantity, unit_price_lyd: price, line_total_lyd: quantity * price }));
  const subtotal = goods.reduce((sum, line) => sum + toCents(line.line_total_lyd), 0);
  let drawing = 0;
  const sample = async () => {
    const turn = ++drawing;
    const now = typed();
    now.picture = await receiptLogo(now);
    const box = document.getElementById('receipts-sample');
    const canvas = drawReceipt([...receiptHead(now, shop.name, `${now.design.paper || RECEIPT_DESIGN.paper} ${ltrText('0000')}`), { text: 'تجربة، ليست فاتورة بيع', center: true }, { text: `التاريخ: ${receiptTime(new Date())}` },
      ...(now.design.showCustomer ? [{ text: 'العميل: اسم العميل' }] : []), ...(now.design.showSeller ? [{ text: 'البائع: اسم البائع' }] : []), ...(now.design.showNote ? [{ text: 'ملاحظة: يستلمها السائق', bold: true }] : []),
      ...receiptItems(now, goods), { label: 'المجموع', value: moneyText(subtotal) }, { label: 'الخصم', value: moneyText(2100) }, { label: 'الإجمالي', value: moneyText(subtotal - 2100), size: 30, bold: true }, { label: 'مدفوع نقدًا', value: moneyText(20000) }, { label: 'المتبقي على العميل', value: moneyText(subtotal - 22100), bold: true }, ...receiptFoot(now)]);
    if (turn === drawing && box?.isConnected) box.replaceChildren(canvas);
    return canvas;
  };
  const showLogoBox = () => { document.getElementById('receipt-logo-box').hidden = document.getElementById('design-logo').value !== 'custom'; };
  showLogoBox();
  sample();
  document.getElementById('receipts-form').addEventListener('input', event => { if (event.target.matches('[data-design],#receipt-phone,#receipt-address,#receipt-closing')) { showLogoBox(); sample(); } });
  document.getElementById('receipt-logo').onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    showSalesMessage();
    try { logo = await shrinkLogo(file); } catch { return showSalesMessage('تعذر استعمال هذه الصورة. اختر صورة PNG أو JPG أبسط.'); }
    if (event.target.isConnected) sample();
  };
  const test = document.getElementById('receipts-test');
  test.onclick = async () => {
    const ip = westernDigits(value('receipt-ip'));
    if (!/^(10|172|192)(\.\d{1,3}){3}$/.test(ip)) return showSalesMessage('اكتب عنوان الطابعة أولًا، مثل 192.168.1.50.');
    test.disabled = true;
    showSalesMessage('جارٍ الإرسال إلى الطابعة…');
    let result = 'وصل إيصال التجربة إلى الطابعة وطُبع.';
    try { await sendToPrinter(ip, await sample()); } catch (error) { result = error.message; }
    if (!test.isConnected) return;
    test.disabled = false;
    showSalesMessage(result);
  };
  const save = document.getElementById('receipts-save');
  if (save) save.onclick = () => {
    if (value('design-logo') === 'custom' && !logo) return showSalesMessage('اختر صورة اللوجو أولًا.');
    const all = Boolean(document.getElementById('receipt-all')?.checked);
    sendSalesForm(save, 'save_shop_receipt', { p_shop_id: shop.id, p_phone: value('receipt-phone'), p_address: value('receipt-address'), p_closing_line: value('receipt-closing'), p_printer_ip: westernDigits(value('receipt-ip')), p_design: chosen(), p_logo: logo, p_all: all }, window.renderLiveReceipts, () => all ? 'حُفظ التصميم لكل المحلات.' : 'حُفظ تصميم الفاتورة وبيانات المحل.');
  };
};
