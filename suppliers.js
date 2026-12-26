// ---- Suppliers, their bills and payments (live) ----
Object.assign(SALES_ERRORS, {
  'supplier is archived': 'هذا المورد مؤرشف. أعد تفعيله أولًا.',
  'invalid bill date': 'تاريخ الفاتورة غير صحيح، أو بعد تاريخ اليوم.',
  'invalid bill': 'اكتب إجمالي الفاتورة، بمنزلتين عشريتين على الأكثر.',
  'bill number used': 'رقم الفاتورة مسجّل من قبل لهذا المورد.',
  'bill already paid': 'على هذه الفاتورة دفعات، فلا يمكن إلغاؤها. ألغِ الدفعات أولًا.',
  'bill already cancelled': 'أُلغيت هذه الفاتورة من قبل.',
  'dollar amount required': 'اكتب كم تساوي هذه الدفعة بالدولار.',
  'payment exceeds bill balance': 'المبلغ أكبر من المتبقي على فاتورة المورد.'
});
let supplierState = { rows: [], filter: 'due', selectedId: null, billId: null, editing: null };

const supplierMoney = (cents, currency) => currency === 'USD' ? `${formatCents(cents)} دولار` : moneyText(cents);
// Dinars and dollars are never added together; a zero side is left out.
const supplierDue = row => [['LYD', row.dueLyd], ['USD', row.dueUsd]].filter(([, cents]) => cents).map(([currency, cents]) => supplierMoney(cents, currency)).join(' + ');

window.renderLiveSuppliers = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>الموردون</h1><p>فواتير الموردين بالدينار أو الدولار. الدفع بالدينار من خزينة المحل.</p></div><div class="pos-toolbar"><button class="primary-btn" id="supplier-new" hidden>إضافة مورد</button><button class="secondary-btn" id="supplier-home-back">العودة للرئيسية</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid" id="supplier-screen"><section class="card pos-panel"><div class="field"><label for="supplier-search">بحث بالاسم أو الهاتف</label><input id="supplier-search"></div><div class="customer-filters"><button class="customer-filter" data-supplier-filter="due">لهم مستحق</button><button class="customer-filter" data-supplier-filter="all">الكل</button><button class="customer-filter" data-supplier-filter="archived">المؤرشفون</button></div><div class="subtle" id="supplier-count">جارٍ التحميل…</div><div class="customer-list" id="live-supplier-list"></div></section><section class="card pos-panel" id="supplier-panel"></section></div>`;
  document.getElementById('supplier-home-back').onclick = () => openNavPage('الرئيسية');
  let loaded;
  try {
    const shops = salesShops();
    const [managing, paying] = await Promise.all(['supplier.manage', 'treasury.manage'].map(code => shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: code })));
    if (request !== salesRequest || !document.getElementById('supplier-screen')) return;
    if (!managing.size && !paying.size) { document.getElementById('supplier-screen').innerHTML = '<section class="card pos-panel"><div class="empty-cart">لا تملك صلاحية إدارة الموردين.</div></section>'; return; }
    const [suppliers, bills, payments, staff, today, balances] = await Promise.all([
      fetchAllRows(() => db.from('suppliers').select('id,shop_id,name,phone,city,notes,archived_at').order('name').order('id')),
      fetchAllRows(() => db.from('supplier_bills').select('id,supplier_id,bill_number,bill_date,total_lyd,total_usd,notes,created_by,created_at,cancelled_at').order('bill_date', { ascending: false }).order('created_at', { ascending: false }).order('id')),
      fetchAllRows(() => db.from('supplier_bill_payments').select('id,supplier_bill_id,paid_by,amount_lyd,amount_usd,cash_lyd,bank_lyd,created_at,cancelled_at').order('created_at').order('id')),
      loadStaff(),
      callSales('business_today', {}),
      Promise.all([...paying].map(async shopId => [shopId, await callSales('treasury_balance', { p_shop_id: shopId })]))
    ]);
    const full = bills.map(bill => {
      const currency = toCents(bill.total_usd) ? 'USD' : 'LYD';
      const column = currency === 'USD' ? 'amount_usd' : 'amount_lyd';
      const own = payments.filter(row => row.supplier_bill_id === bill.id);
      const total = toCents(currency === 'USD' ? bill.total_usd : bill.total_lyd);
      const paid = own.filter(row => !row.cancelled_at).reduce((sum, row) => sum + toCents(row[column]), 0);
      return { ...bill, currency, total, paid, due: bill.cancelled_at ? 0 : total - paid, payments: own };
    });
    loaded = {
      managing, paying, staff, today, balances: new Map(balances),
      rows: suppliers.map(row => {
        const own = full.filter(bill => bill.supplier_id === row.id);
        const due = currency => own.filter(bill => bill.currency === currency).reduce((sum, bill) => sum + bill.due, 0);
        return { ...row, bills: own, dueLyd: due('LYD'), dueUsd: due('USD') };
      })
    };
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('supplier-screen')) return;
    document.getElementById('supplier-count').textContent = 'تعذر تحميل الموردين.';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('supplier-screen')) return;
  Object.assign(supplierState, loaded);
  const add = document.getElementById('supplier-new');
  add.hidden = !loaded.managing.size;
  add.onclick = () => { Object.assign(supplierState, { selectedId: null, billId: null, editing: 'new' }); showSalesMessage(); drawSupplierList(); drawSupplierPanel(); };
  document.getElementById('supplier-search').oninput = drawSupplierList;
  document.querySelectorAll('[data-supplier-filter]').forEach(button => button.onclick = () => { supplierState.filter = button.dataset.supplierFilter; drawSupplierList(); });
  drawSupplierList();
  drawSupplierPanel();
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('live-supplier-list') && supplierState.managing) drawSupplierList();
});

const supplierShopName = id => window.AlnoorDemo.shops.find(shop => shop.id === id)?.name || '';

function drawSupplierList() {
  const branch = document.getElementById('branch').value;
  const query = document.getElementById('supplier-search').value.trim().toLowerCase();
  const filters = { due: row => row.dueLyd || row.dueUsd, all: row => !row.archived_at, archived: row => row.archived_at };
  const rows = supplierState.rows.filter(row => (branch === 'all' || row.shop_id === branch) && filters[supplierState.filter](row) && `${row.name} ${row.phone || ''}`.toLowerCase().includes(query));
  const due = supplierDue({ dueLyd: rows.reduce((sum, row) => sum + row.dueLyd, 0), dueUsd: rows.reduce((sum, row) => sum + row.dueUsd, 0) });
  document.querySelectorAll('[data-supplier-filter]').forEach(button => button.classList.toggle('active', button.dataset.supplierFilter === supplierState.filter));
  document.getElementById('supplier-count').textContent = `العدد: ${rows.length}${due ? ` · المستحق لهم ${due}` : ''}`;
  const list = document.getElementById('live-supplier-list');
  list.innerHTML = rows.map(row => `<button class="customer-row ${row.id === supplierState.selectedId ? 'selected' : ''}" data-live-supplier="${row.id}"><span class="customer-row-info"><b>${escapeLiveText(row.name)}</b><small>${escapeLiveText(supplierShopName(row.shop_id))}${row.phone ? ` · ${escapeLiveText(row.phone)}` : ''}</small></span><span class="customer-due">${supplierDue(row) || 'لا مستحق'}</span></button>`).join('') || `<div class="empty-cart">${supplierState.rows.length ? 'لا يوجد موردون هنا.' : 'لا يوجد موردون بعد.'}</div>`;
  list.querySelectorAll('[data-live-supplier]').forEach(button => button.onclick = () => {
    Object.assign(supplierState, { selectedId: button.dataset.liveSupplier, billId: null, editing: null });
    showSalesMessage();
    drawSupplierList();
    drawSupplierPanel();
  });
}

function drawSupplierPanel() {
  const row = supplierState.rows.find(item => item.id === supplierState.selectedId);
  const bill = row?.bills.find(item => item.id === supplierState.billId);
  if (supplierState.editing === 'new' || (row && supplierState.editing === 'edit')) return drawSupplierForm(row);
  if (row && supplierState.editing === 'bill') return drawBillForm(row);
  if (bill) return drawSupplierBill(row, bill);
  if (row) return drawSupplier(row);
  document.getElementById('supplier-panel').innerHTML = '<div class="empty-cart">اختر موردًا لعرض فواتيره ودفعاته.</div>';
}

const openSupplierView = view => { Object.assign(supplierState, { editing: null, billId: null, ...view }); showSalesMessage(); drawSupplierPanel(); };

function drawSupplierForm(row) {
  const shops = salesShops().filter(shop => supplierState.managing.has(shop.id));
  const branch = document.getElementById('branch').value;
  const field = (id, label, value) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" maxlength="300" value="${escapeLiveText(value || '')}"></div>`;
  document.getElementById('supplier-panel').innerHTML = `<div data-form><h2>${row ? 'تعديل المورد' : 'مورد جديد'}</h2><div class="customer-form">${row ? '' : `<div class="field"><label for="supplier-of-shop">المحل</label><select id="supplier-of-shop">${shops.map(shop => `<option value="${shop.id}" ${shop.id === branch ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div>`}${field('live-supplier-name', 'اسم المورد', row?.name)}${field('live-supplier-phone', 'الهاتف', row?.phone)}${field('live-supplier-city', 'المدينة', row?.city)}${field('live-supplier-notes', 'ملاحظات', row?.notes)}</div><div class="profile-actions"><button class="primary-btn" id="supplier-save">حفظ</button><button class="secondary-btn" id="supplier-cancel">إلغاء</button></div></div>`;
  document.getElementById('supplier-cancel').onclick = () => openSupplierView();
  const save = document.getElementById('supplier-save');
  save.onclick = async () => {
    const text = id => document.getElementById(`live-supplier-${id}`).value.trim();
    const values = { name: text('name'), phone: text('phone') || null, city: text('city') || null, notes: text('notes') || null };
    if (!values.name) return showSalesMessage('اكتب اسم المورد.');
    const shopId = row?.shop_id || document.getElementById('supplier-of-shop').value;
    if (supplierState.rows.some(item => item.shop_id === shopId && item.id !== row?.id && item.name.trim().toLowerCase() === values.name.toLowerCase())) return showSalesMessage('يوجد مورد بهذا الاسم في المحل نفسه.');
    saveSupplier(save, row ? db.from('suppliers').update(values).eq('id', row.id) : db.from('suppliers').insert({ ...values, shop_id: shopId }), 'حُفظ المورد.');
  };
}

async function saveSupplier(button, query, done) {
  const request = salesRequest;
  button.disabled = true;
  showSalesMessage();
  const { data, error } = await query.select('id').single();
  if (request !== salesRequest || !button.isConnected) return;
  if (error) { button.disabled = false; return showSalesMessage(error.code ? salesErrorText(error) : 'انقطع الاتصال. افتح شاشة الموردين من جديد وتأكد إن كان الحفظ قد تم قبل إعادته.'); }
  Object.assign(supplierState, { selectedId: data.id, editing: null, filter: 'all' });
  await window.renderLiveSuppliers();
  showSalesMessage(done);
}

function drawSupplier(row) {
  const manage = supplierState.managing.has(row.shop_id);
  document.getElementById('supplier-panel').innerHTML = `<div class="panel-head"><div><h2>${escapeLiveText(row.name)}</h2><span class="subtle">${escapeLiveText([supplierShopName(row.shop_id), row.phone, row.city].filter(Boolean).join(' · '))}</span></div>${row.archived_at ? '<span class="status">مؤرشف</span>' : ''}</div>${row.notes ? `<div class="subtle">${escapeLiveText(row.notes)}</div>` : ''}<div class="cash-totals two"><div class="cash-tile"><small>المستحق بالدينار</small><b>${supplierMoney(row.dueLyd, 'LYD')}</b></div><div class="cash-tile"><small>المستحق بالدولار</small><b>${supplierMoney(row.dueUsd, 'USD')}</b></div></div>${manage ? `<div class="profile-actions">${row.archived_at ? '' : '<button class="primary-btn" id="bill-new">فاتورة جديدة</button>'}<button class="secondary-btn" id="supplier-edit">تعديل البيانات</button><button class="secondary-btn" id="supplier-archive">${row.archived_at ? 'إعادة التفعيل' : 'أرشفة'}</button></div>` : ''}<div class="collection-log"><h3>الفواتير</h3><div class="customer-list">${row.bills.map(bill => `<button class="customer-row" data-supplier-bill="${bill.id}"><span class="customer-row-info"><b>${bill.bill_number ? `فاتورة ${escapeLiveText(bill.bill_number)}` : 'فاتورة بلا رقم'}</b><small><bdi>${bill.bill_date.slice(0, 10)}</bdi> · الإجمالي ${supplierMoney(bill.total, bill.currency)}</small></span><span class="customer-due">${bill.cancelled_at ? 'ملغاة' : bill.due ? `المتبقي ${supplierMoney(bill.due, bill.currency)}` : 'مدفوعة'}</span></button>`).join('') || '<div class="subtle">لا توجد فواتير بعد.</div>'}</div></div>`;
  document.querySelectorAll('[data-supplier-bill]').forEach(button => button.onclick = () => openSupplierView({ billId: button.dataset.supplierBill }));
  if (!manage) return;
  document.getElementById('bill-new')?.addEventListener('click', () => openSupplierView({ editing: 'bill' }));
  document.getElementById('supplier-edit').onclick = () => openSupplierView({ editing: 'edit' });
  const archive = document.getElementById('supplier-archive');
  archive.onclick = () => saveSupplier(archive, db.from('suppliers').update({ archived_at: row.archived_at ? null : new Date().toISOString() }).eq('id', row.id), row.archived_at ? 'أُعيد تفعيل المورد.' : 'أُرشف المورد. فواتيره ومستحقاته محفوظة.');
}

function drawBillForm(row) {
  document.getElementById('supplier-panel').innerHTML = `<div data-form><h2>فاتورة جديدة من ${escapeLiveText(row.name)}</h2><div class="customer-form"><div class="field"><label for="bill-number">رقم الفاتورة (اختياري)</label><input id="bill-number" maxlength="100"></div><div class="field"><label for="bill-date">تاريخ الفاتورة</label><input id="bill-date" type="date" max="${supplierState.today}" value="${supplierState.today}"></div><div class="field"><label for="bill-currency">العملة</label><select id="bill-currency"><option value="LYD">دينار</option><option value="USD">دولار</option></select></div><div class="field"><label for="bill-total">إجمالي الفاتورة</label><input id="bill-total" inputmode="decimal" dir="ltr"></div><div class="field"><label for="bill-notes">ملاحظة (اختياري)</label><input id="bill-notes" maxlength="500"></div></div><div class="subtle">الفاتورة تسجّل الدين فقط. أدخل كميات البضاعة من شاشة المخزون.</div><div class="profile-actions"><button class="primary-btn" id="bill-save">حفظ الفاتورة</button><button class="secondary-btn" id="bill-back">إلغاء</button></div></div>`;
  document.getElementById('bill-back').onclick = () => openSupplierView();
  const save = document.getElementById('bill-save');
  save.onclick = () => {
    const total = readCents('bill-total');
    const currency = document.getElementById('bill-currency').value;
    const date = document.getElementById('bill-date').value;
    if (!total) return showSalesMessage(SALES_ERRORS['invalid bill']);
    if (!date || date > supplierState.today) return showSalesMessage(SALES_ERRORS['invalid bill date']);
    sendSalesForm(save, 'record_supplier_bill', { p_supplier_id: row.id, p_number: document.getElementById('bill-number').value.trim(), p_date: date, p_currency: currency, p_total: total / 100, p_notes: document.getElementById('bill-notes').value.trim(), p_request_id: crypto.randomUUID() },
      () => { supplierState.editing = null; return window.renderLiveSuppliers(); }, () => `سُجّلت فاتورة بقيمة ${supplierMoney(total, currency)}.`);
  };
}

function drawSupplierBill(row, bill) {
  const dollars = bill.currency === 'USD';
  const pays = supplierState.paying.has(row.shop_id);
  const balance = supplierState.balances.get(row.shop_id);
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${supplierMoney(value, bill.currency)}</b></div>`;
  const actor = userId => escapeLiveText(staffName(supplierState.staff, userId));
  const money = id => `<input id="${id}" inputmode="decimal" dir="ltr" placeholder="0">`;
  const form = pays && bill.due > 0 ? `<div class="return-box" data-form><h3>تسجيل دفعة من الخزينة</h3><div class="field"><label for="pay-cash">من الكاش (د.ل) · المتوفر ${moneyText(toCents(balance.cash))}</label>${money('pay-cash')}</div><div class="field"><label for="pay-bank">من البنك (د.ل) · المتوفر ${moneyText(toCents(balance.bank))}</label>${money('pay-bank')}</div>${dollars ? `<div class="field"><label for="pay-usd">كم تساوي الدفعة بالدولار</label>${money('pay-usd')}</div>` : ''}<div class="hint" id="pay-summary" role="status"></div><button class="primary-btn" id="pay-save" disabled>تسجيل الدفعة</button></div>` : bill.due > 0 ? '<div class="subtle">الدفع من الخزينة تسجّله الإدارة.</div>' : '';
  const active = bill.payments.filter(payment => !payment.cancelled_at);
  const sides = payment => [['الكاش', payment.cash_lyd], ['البنك', payment.bank_lyd]].filter(([, value]) => toCents(value)).map(([label, value]) => `${label} ${moneyText(toCents(value))}`).join(' + ');
  document.getElementById('supplier-panel').innerHTML = `<button class="secondary-btn" id="bill-to-supplier">كل فواتير ${escapeLiveText(row.name)}</button><div class="panel-head" style="margin-top:12px"><div><h2>${bill.bill_number ? `فاتورة ${escapeLiveText(bill.bill_number)}` : 'فاتورة بلا رقم'}</h2><span class="subtle"><bdi>${bill.bill_date.slice(0, 10)}</bdi> · سجّلها ${actor(bill.created_by)}</span></div>${bill.cancelled_at ? '<span class="status">ملغاة</span>' : ''}</div>${bill.notes ? `<div class="subtle">${escapeLiveText(bill.notes)}</div>` : ''}<div class="cash-totals three">${tile('الإجمالي', bill.total)}${tile('المدفوع', bill.paid)}${tile('المتبقي', bill.due)}</div>${form}${bill.payments.length ? `<div class="collection-log"><h3>الدفعات</h3>${bill.payments.map(payment => `<div class="collection-item" data-form><span>${sides(payment)}${payment.cancelled_at ? ' · ملغاة' : ''}<small>${timeText(payment.created_at)} · ${actor(payment.paid_by)}</small></span><span><b>${supplierMoney(toCents(dollars ? payment.amount_usd : payment.amount_lyd), bill.currency)}</b>${pays && !payment.cancelled_at ? ` <button class="secondary-btn" data-cancel-payment="${payment.id}">إلغاء الدفعة</button>` : ''}</span></div>`).join('')}</div>` : ''}${supplierState.managing.has(row.shop_id) && !bill.cancelled_at && !active.length ? '<div data-form style="margin-top:14px"><button class="secondary-btn" id="bill-cancel">إلغاء الفاتورة</button></div>' : ''}`;
  document.getElementById('bill-to-supplier').onclick = () => openSupplierView();
  const reload = () => window.renderLiveSuppliers();
  const confirmTwice = (button, name, values, done) => {
    let confirmed = false;
    button.onclick = () => {
      if (!confirmed) { confirmed = true; button.textContent = 'اضغط مرة أخرى للتأكيد'; return; }
      sendSalesForm(button, name, values, reload, () => done);
    };
  };
  document.querySelectorAll('[data-cancel-payment]').forEach(button => confirmTwice(button, 'cancel_supplier_payment', { p_payment_id: button.dataset.cancelPayment }, 'أُلغيت الدفعة وعاد المبلغ إلى الخزينة.'));
  const cancel = document.getElementById('bill-cancel');
  if (cancel) confirmTwice(cancel, 'cancel_supplier_bill', { p_bill_id: bill.id }, 'أُلغيت الفاتورة.');
  const save = document.getElementById('pay-save');
  if (!save) return;
  const read = () => {
    const cash = readCents('pay-cash');
    const bank = readCents('pay-bank');
    const usd = dollars ? readCents('pay-usd') : 0;
    if (cash === null || bank === null || usd === null) return { problem: SALES_ERRORS['invalid amount'] };
    if (!(cash + bank)) return { problem: 'اكتب المبلغ الخارج من الكاش أو البنك أو من الاثنين معًا.' };
    if (cash > toCents(balance.cash)) return { problem: SALES_ERRORS['treasury cash too low'] };
    if (bank > toCents(balance.bank)) return { problem: SALES_ERRORS['treasury bank too low'] };
    if (dollars && !usd) return { problem: SALES_ERRORS['dollar amount required'] };
    if ((dollars ? usd : cash + bank) > bill.due) return { problem: SALES_ERRORS['payment exceeds bill balance'] };
    return { cash, bank, usd };
  };
  const update = () => {
    const { problem, cash, bank, usd } = read();
    save.disabled = Boolean(problem);
    document.getElementById('pay-summary').textContent = problem || `يخرج من الخزينة ${moneyText(cash + bank)}${dollars ? `، أي ${formatCents(Math.round((cash + bank) * 100 / usd))} د.ل للدولار` : ''}. يبقى على الفاتورة ${supplierMoney(bill.due - (dollars ? usd : cash + bank), bill.currency)}.`;
  };
  ['pay-cash', 'pay-bank', 'pay-usd'].forEach(id => document.getElementById(id)?.addEventListener('input', update));
  save.onclick = () => {
    const { cash, bank, usd } = read();
    sendSalesForm(save, 'record_supplier_payment', { p_bill_id: bill.id, p_cash: cash / 100, p_bank: bank / 100, p_usd: usd / 100, p_request_id: crypto.randomUUID() }, reload, () => `سُجّلت الدفعة وخرج من الخزينة ${moneyText(cash + bank)}.`);
  };
  update();
}
