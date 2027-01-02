// ---- The customer from the selling screen: find, add, see invoices and take what is owed, without leaving the sale ----
Object.assign(SALES_ERRORS, { 'invalid marketer': 'اختر المسوق من القائمة.' });
let saleMarketers = null;
const loadSaleMarketers = async () => { saleMarketers ||= (await loadMarketers()).filter(row => row.active); return saleMarketers; };
const saleCustomer = id => saleData.customers.find(row => row.id === id);
function chooseSaleCustomer(id) { saleCart.customerId = id; dropUnusableDeposit(); drawSaleCart(); }
const PERSON_ICON = 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.5-7 8-7s8 3 8 7';

// The button under the invoice; on a phone it stands above the items and above the payment, because the invoice is not beside them.
function drawSaleCustomerButton() {
  const customer = saleCustomer(saleCart.customerId);
  document.querySelectorAll('.sale-customer-open').forEach(button => {
    button.innerHTML = `${menuIcon(PERSON_ICON, 20)}<b>${customer ? escapeLiveText(customer.name) : button.matches('.phone-customer') ? 'العميل: الحساب وتسديد الفواتير' : 'العميل'}</b>`;
    button.onclick = () => showSaleCustomers(saleCart.customerId);
  });
}

function showSaleCustomers(openId = '') {
  const shop = saleData.shop;
  const view = document.createElement('dialog');
  view.className = 'keypad customer-view';
  view.setAttribute('aria-label', 'العميل');
  let debts = null, mayCollect = false, session = saleData.session;
  const head = (title, back) => `<div class="customer-view-head">${back ? `<button class="sale-plain" data-view-back>${back}</button>` : ''}<h2>${title}</h2><button class="sale-plain" data-view-close>إغلاق</button></div><div class="hint" id="customer-view-message" role="status" hidden></div>`;
  const say = (text = '') => { const box = view.querySelector('#customer-view-message'); if (box) { box.textContent = text; box.hidden = !text; } };
  const show = (html, back) => {
    view.innerHTML = html;
    view.scrollTop = 0;
    view.querySelector('[data-view-close]').onclick = () => view.close();
    const button = view.querySelector('[data-view-back]');
    if (button) button.onclick = back;
  };
  const refreshMoney = async () => {
    const [owed, collect, open, deposits] = await Promise.all([callSales('customer_debts', { p_shop_id: shop.id }), mayInShop(shop.id, 'invoice.collect'), loadOpenSession(shop.id), loadDeposits([shop.id])]);
    debts = new Map(Object.entries(owed).map(([id, amount]) => [id, toCents(amount)]));
    [mayCollect, session, saleData.deposits] = [collect, open, deposits];
  };

  // Without a search: whoever owes most. With one: whoever matches.
  const drawFound = () => {
    const box = view.querySelector('#customer-view-list');
    if (!box) return;
    const text = view.querySelector('#customer-view-search').value.trim();
    const owed = customer => debts?.get(customer.id) || 0;
    const found = text ? findSaleCustomers(text) : saleData.customers.filter(owed).sort((a, b) => owed(b) - owed(a));
    box.innerHTML = `<p class="sale-note">${text ? found.length ? `النتائج: ${found.length}` : 'لا يوجد عميل بهذا الاسم أو الهاتف.' : debts ? found.length ? `عليهم ديون: ${found.length}` : 'لا توجد ديون على العملاء.' : 'جارٍ تحميل الديون…'}</p>${found.slice(0, 40).map(customer => `<button data-customer="${customer.id}"><span><b>${escapeLiveText(customer.name)}</b><small>${[customer.phone && `<bdi>${escapeLiveText(customer.phone)}</bdi>`, customer.area && escapeLiveText(customer.area)].filter(Boolean).join(' · ')}</small></span><span>${owed(customer) ? `<b class="due-value">عليه ${formatCents(owed(customer))}</b>` : ''}${saleData.deposits.has(customer.id) ? `<small>له رصيد ${formatCents(saleData.deposits.get(customer.id))}</small>` : ''}</span></button>`).join('')}${found.length > 40 ? '<p class="sale-note">اكتب أكثر لتضييق النتائج.</p>' : ''}`;
    box.querySelectorAll('[data-customer]').forEach(button => button.onclick = () => showProfile(button.dataset.customer));
  };
  const showList = () => {
    show(`${head('العملاء')}<div class="customer-view-search"><input id="customer-view-search" autocomplete="off" aria-label="بحث في العملاء" placeholder="ابحث بالاسم أو الهاتف">${saleData.maySell ? '<button class="sale-plain strong" id="customer-view-new">+ عميل جديد</button>' : ''}</div><div class="customer-view-list" id="customer-view-list"></div>`);
    view.querySelector('#customer-view-search').oninput = drawFound;
    view.querySelector('#customer-view-new')?.addEventListener('click', () => {
      const text = view.querySelector('#customer-view-search').value.trim();
      show(`${head('عميل جديد', 'كل العملاء')}<div id="customer-view-form"></div>`, showList);
      newCustomerForm(view.querySelector('#customer-view-form'), text, id => { chooseSaleCustomer(id); showProfile(id, 'أُضيف العميل واختير لهذه الفاتورة.'); }, showList);
    });
    drawFound();
  };

  const showProfile = async (id, note = '', receipt = null) => {
    const customer = saleCustomer(id);
    if (!customer) return showList();
    show(`${head(escapeLiveText(customer.name), 'كل العملاء')}<div class="customer-view-body"><p class="sale-note">جارٍ التحميل…</p></div>`, showList);
    const body = view.querySelector('.customer-view-body');
    let invoices, payments, marketers;
    try {
      [invoices, marketers] = await Promise.all([
        fetchAllRows(() => db.from('invoices').select('id,kind,invoice_number,sale_date,created_at,total_lyd,returned_lyd,refunded_lyd,note').eq('customer_id', id).eq('state', 'posted').order('created_at', { ascending: false }).order('id')),
        loadMarketers(),
        refreshMoney()
      ]);
      payments = [];
      // The address of a request has a limit, so the invoices are asked about in groups.
      for (let from = 0; from < invoices.length; from += 100) payments.push(...await fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,amount_lyd').in('invoice_id', invoices.slice(from, from + 100).map(row => row.id)).order('id')));
    } catch (error) {
      if (body.isConnected) body.innerHTML = `<p class="sale-note">تعذر تحميل بيانات العميل. ${escapeLiveText(salesErrorText(error))}</p>`;
      return;
    }
    if (!body.isConnected) return;
    const paid = new Map();
    for (const row of payments) paid.set(row.invoice_id, (paid.get(row.invoice_id) || 0) + toCents(row.amount_lyd));
    const rows = invoices.map(row => ({ ...row, total: toCents(row.total_lyd), due: toCents(row.total_lyd) - toCents(row.returned_lyd) + toCents(row.refunded_lyd) - (paid.get(row.id) || 0) }));
    const open = rows.filter(row => row.due > 0);
    const closed = rows.filter(row => row.due <= 0);
    const due = open.reduce((sum, row) => sum + row.due, 0);
    const marketer = marketers.find(row => row.id === customer.marketer_id)?.name;
    const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`;
    const line = row => `<button data-invoice="${row.id}"><span><b>${escapeLiveText(invoiceName(row))}</b><small><bdi>${dayText(row.sale_date)}</bdi> · الإجمالي ${formatCents(row.total)}</small></span><span>${row.due > 0 ? `<b class="due-value">باقٍ ${formatCents(row.due)}</b>` : '<small>مدفوعة</small>'}</span></button>`;
    body.innerHTML = `<p class="sale-note">${[customer.phone && `<bdi>${escapeLiveText(customer.phone)}</bdi>`, customer.area && escapeLiveText(customer.area), marketer && `المسوق: ${escapeLiveText(marketer)}`].filter(Boolean).join(' · ')}</p><div class="cash-totals three">${tile('عليه', moneyText(due))}${tile('رصيده عندنا', moneyText(saleData.deposits.get(id) || 0))}${tile('فواتير غير مدفوعة', open.length)}</div><div class="customer-view-actions">${saleCart.customerId === id ? '<button class="sale-plain" id="customer-view-drop">إزالته من الفاتورة</button>' : '<button class="sale-main" id="customer-view-choose">اختيار لهذه الفاتورة</button>'}<button class="sale-plain" id="customer-view-statement">كشف حساب</button><button class="sale-plain" id="customer-view-full">الملف الكامل والإيداع</button></div>${receipt ? '<button class="sale-plain strong" id="customer-view-receipt">طباعة سند القبض</button>' : ''}<div id="customer-view-pay"></div><div class="customer-view-list">${open.length ? `<h3>غير مدفوعة</h3>${[...open].reverse().map(line).join('')}` : ''}${closed.length ? `<h3>مدفوعة</h3>${closed.slice(0, 20).map(line).join('')}${closed.length > 20 ? `<p class="sale-note">أحدث 20 من ${closed.length}. البقية في شاشة الفواتير.</p>` : ''}` : ''}${rows.length ? '' : '<p class="sale-note">لا توجد فواتير لهذا العميل.</p>'}</div>`;
    say(note);
    const choose = body.querySelector('#customer-view-choose');
    // An unanswered sale keeps its customer until it is settled.
    if (saleCart.pending) body.querySelectorAll('#customer-view-choose,#customer-view-drop').forEach(button => { button.disabled = true; });
    if (choose) choose.onclick = () => { chooseSaleCustomer(id); view.close(); };
    body.querySelector('#customer-view-drop')?.addEventListener('click', () => { chooseSaleCustomer(''); showProfile(id); });
    body.querySelector('#customer-view-statement').onclick = () => openStatement(customer, shop);
    body.querySelector('#customer-view-full').onclick = () => { view.close(); Object.assign(liveCustomerState, { selectedId: id, filter: 'active' }); document.getElementById('branch').value = shop.id; openNavPage('العملاء'); showDetail(true); };
    body.querySelector('#customer-view-receipt')?.addEventListener('click', event => window.printReceipt(event.currentTarget, null, null, null, () => loadDebtReceipt(shop, customer, receipt)));
    body.querySelectorAll('[data-invoice]').forEach(button => button.onclick = () => showInvoice(customer, rows.find(row => row.id === button.dataset.invoice)));
    if (due > 0) payBox(body.querySelector('#customer-view-pay'), customer, due, null, open.length);
  };

  const showInvoice = async (customer, invoice) => {
    const back = () => showProfile(customer.id);
    show(`${head(escapeLiveText(invoiceName(invoice)), escapeLiveText(customer.name))}<div class="customer-view-body"><p class="sale-note">جارٍ التحميل…</p></div>`, back);
    const body = view.querySelector('.customer-view-body');
    let lines;
    try {
      lines = await fetchAllRows(() => db.from('invoice_lines').select('id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity,unit_price_lyd,line_total_lyd').eq('invoice_id', invoice.id).order('product_code_snapshot').order('color_code_snapshot').order('id'));
    } catch (error) {
      if (body.isConnected) body.innerHTML = `<p class="sale-note">تعذر تحميل الفاتورة. ${escapeLiveText(salesErrorText(error))}</p>`;
      return;
    }
    if (!body.isConnected) return;
    const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(value)}</b></div>`;
    body.innerHTML = `<p class="sale-note">${timeText(invoice.created_at)}${invoice.kind === 'opening' ? ' · دين من قبل هذا النظام' : invoice.kind === 'past' ? ' · منقولة من أودو' : ''}${invoice.note ? `<br>ملاحظة: ${escapeLiveText(invoice.note)}` : ''}</p><div class="cash-totals three">${tile('الإجمالي', invoice.total)}${toCents(invoice.returned_lyd) ? tile('المرتجع', toCents(invoice.returned_lyd)) : ''}${tile('المتبقي', Math.max(0, invoice.due))}</div><div class="invoice-lines">${lines.map(line => `<div class="invoice-line"><span>${lineLabel(line)}<small>${formatQuantity(toHundredths(line.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]} × ${formatCents(toCents(line.unit_price_lyd))}</small></span><b>${moneyText(toCents(line.line_total_lyd))}</b></div>`).join('')}</div><div id="customer-view-pay"></div><div class="customer-view-actions">${invoice.kind === 'opening' ? '' : '<button class="sale-plain" id="customer-view-print">طباعة الإيصال</button><button class="sale-plain" id="customer-view-ticket">تذكرة القص</button>'}<button class="sale-plain" id="customer-view-invoice">المرتجع والخصم</button></div>`;
    body.querySelector('#customer-view-print')?.addEventListener('click', event => window.printReceipt(event.currentTarget, invoice.id));
    body.querySelector('#customer-view-ticket')?.addEventListener('click', event => printCutTicket(event.currentTarget, invoice.id));
    body.querySelector('#customer-view-invoice').onclick = () => { view.close(); Object.assign(invoiceState, { selectedId: invoice.id, filter: 'all' }); document.getElementById('branch').value = shop.id; openNavPage('الفواتير'); showDetail(true); };
    if (invoice.due > 0) payBox(body.querySelector('#customer-view-pay'), customer, invoice.due, invoice, 1);
  };

  // Pays one invoice, or everything owed from the oldest on.
  const payBox = (box, customer, due, invoice, count) => {
    if (!mayCollect) return;
    if (!session) { box.innerHTML = `<div class="hint">للتسديد: ${SALES_ERRORS['no open session']}</div>`; return; }
    const deposit = saleData.deposits.get(customer.id) || 0;
    box.innerHTML = `<div class="return-box"><h3>${invoice ? 'تسديد هذه الفاتورة' : 'تسديد الدين'}</h3><div class="customer-view-fields"><div class="sale-field"><label for="debt-amount">المبلغ (د.ل)</label><input id="debt-amount" inputmode="decimal" dir="ltr" value="${invoice ? formatCents(due) : ''}"></div><div class="sale-field"><label for="debt-method">طريقة الدفع</label><select id="debt-method">${paymentOptions()}${deposit ? `<option value="deposit">من رصيده (${moneyText(deposit)})</option>` : ''}</select></div></div><p class="sale-note" id="debt-note" role="status"></p>${invoice ? '' : `<button class="sale-link" id="debt-all">كامل الدين (${moneyText(due)})</button>`}<button class="sale-main" id="debt-save">تسجيل الدفعة</button></div>`;
    const [amount, method, note, save] = ['debt-amount', 'debt-method', 'debt-note', 'debt-save'].map(id => box.querySelector(`#${id}`));
    let sent = null;
    const update = () => {
      const cents = readCents('debt-amount');
      const problem = cents === null ? SALES_ERRORS['invalid amount'] : !cents ? 'اكتب المبلغ.' : cents > due ? `المبلغ أكبر من المتبقي (${moneyText(due)}).` : method.value === 'deposit' && cents > deposit ? `المبلغ أكبر من رصيده (${moneyText(deposit)}).` : '';
      save.disabled = Boolean(problem);
      note.textContent = problem || `يبقى عليه ${moneyText(due - cents)}${invoice ? ' من هذه الفاتورة' : ''}.${!invoice && count > 1 ? ' يُسدَّد الأقدم أولًا.' : ''}`;
    };
    amount.oninput = method.onchange = update;
    box.querySelector('#debt-all')?.addEventListener('click', () => { amount.value = formatCents(due); update(); });
    amount.onfocus = () => amount.select();
    save.onclick = async () => {
      // Without an answer the same request goes again with the same id, so it is never recorded twice.
      sent ||= { p_amount: readCents('debt-amount') / 100, p_method: method.value, p_request_id: crypto.randomUUID(), ...(invoice ? { p_invoice_id: invoice.id, p_discount: 0 } : { p_customer_id: customer.id }) };
      const locked = [...view.querySelectorAll('button,input,select')].filter(field => !field.disabled);
      locked.forEach(field => { field.disabled = true; });
      save.textContent = 'جارٍ الحفظ…';
      say();
      let result;
      try {
        result = await callSales(invoice ? 'record_collection' : 'collect_customer_debt', sent);
      } catch (error) {
        if (!save.isConnected) return;
        if (error.code) { sent = null; locked.forEach(field => { field.disabled = false; }); save.textContent = 'تسجيل الدفعة'; return say(salesErrorText(error)); }
        save.disabled = false;
        save.textContent = 'إعادة المحاولة';
        return say('انقطع الاتصال قبل وصول الرد. اضغط «إعادة المحاولة»؛ لن تُسجّل الدفعة مرتين.');
      }
      const cents = toCents(sent.p_amount);
      const parts = invoice ? [{ payment_id: result, kind: invoice.kind, number: invoice.invoice_number, amount: sent.p_amount }] : result;
      if (view.isConnected) await showProfile(customer.id, `سُجّلت دفعة ${moneyText(cents)} من ${customer.name}.`, { parts, method: sent.p_method });
    };
    update();
  };

  view.oncancel = event => { if (view.querySelector('#debt-save')?.textContent === 'جارٍ الحفظ…') event.preventDefault(); };
  view.onclose = () => { view.remove(); if (document.getElementById('sale-panel') && !saleDone) { dropUnusableDeposit(); drawSaleCart(); } };
  document.body.append(view);
  if (openId) showProfile(openId); else showList();
  view.showModal();
  if (!openId) refreshMoney().then(drawFound, error => say(salesErrorText(error)));
}

// One paper for one payment, whatever number of invoices it settled.
async function loadDebtReceipt(shop, customer, { parts, method }) {
  const [settings, owed] = await Promise.all([loadReceiptSettings(shop.id), callSales('customer_debts', { p_shop_id: shop.id })]);
  const total = parts.reduce((sum, part) => sum + toCents(part.amount), 0);
  return { ip: settings.printer_ip, canvas: drawReceipt([
    ...receiptHead(settings, shop.name, 'سند قبض'),
    { text: `التاريخ: ${receiptTime(new Date())}` }, { text: `العميل: ${customer.name}` }, { text: `المستلم: ${window.AlnoorLiveContext.label}` },
    { rule: true },
    { label: `${method === 'deposit' ? 'مدفوع' : 'المقبوض'} ${METHOD_LABELS[method]}`, value: moneyText(total), size: 28, bold: true },
    ...parts.map(part => ({ label: part.kind === 'opening' ? 'عن رصيد سابق' : `عن الفاتورة ${ltrText(part.number)}`, value: formatCents(toCents(part.amount)) })),
    { rule: true },
    { label: 'الباقي على العميل الآن', value: moneyText(toCents(owed[customer.id] || 0)), bold: true },
    ...receiptFoot(settings)
  ]) };
}
