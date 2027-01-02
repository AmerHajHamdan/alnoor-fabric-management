// ---- Suppliers: one running account for each, for all shops together (live) ----
// A bill adds to what we owe; a payment, a return or a discount takes from it, whatever the bill.
Object.assign(SALES_ERRORS, {
  'supplier has records': 'لهذا المورد حركات مسجلة، فلا يُحذف حتى لا تضيع السجلات. استخدم «أرشفة» ليختفي من القوائم ويبقى حسابه.',
  'supplier is archived': 'هذا المورد مؤرشف. أعد تفعيله أولًا.',
  'supplier name used': 'يوجد مورد بهذا الاسم.',
  'invalid supplier': 'تحقق من بيانات المورد.',
  'invalid supplier date': 'التاريخ غير صحيح، أو بعد تاريخ اليوم.',
  'invalid supplier amount': 'اكتب المبلغ، بمنزلتين عشريتين على الأكثر.',
  'bill number used': 'رقم الفاتورة مسجّل من قبل لهذا المورد.',
  'opening balance already set': 'الرصيد السابق مسجّل بهذه العملة. لتغييره ألغِه من الكشف ثم سجّله من جديد.',
  'dollar amount required': 'اكتب كم تساوي هذه الدفعة بالدولار.'
});
const SUPPLIER_KINDS = { opening: 'رصيد سابق', bill: 'فاتورة', payment: 'دفعة', return: 'مرتجع للمورد', discount: 'خصم من المورد' };
const SUPPLIER_CURRENCIES = { LYD: 'د.ل', USD: 'دولار' };
let supplierState = { rows: [], filter: 'owed', selectedId: null, editing: null, shopId: '' };
const supplierPeriod = { period: 'quarter', from: '', to: '' };

const supplierMoney = (cents, currency) => `${formatCents(cents)} ${SUPPLIER_CURRENCIES[currency]}`;
// Dinars and dollars are never added together; a settled side is left out.
const supplierSides = (balance, sign) => Object.keys(SUPPLIER_CURRENCIES).filter(currency => sign * balance[currency] > 0).map(currency => supplierMoney(sign * balance[currency], currency)).join(' + ');
const supplierStanding = balance => [['علينا', 1], ['لنا عنده', -1]].map(([label, sign]) => [label, supplierSides(balance, sign)]).filter(([, text]) => text).map(([label, text]) => `${label} ${text}`).join('<br>') || 'لا حساب مفتوح';
const supplierShopName = id => receiptShopName(window.AlnoorDemo.shops.find(shop => shop.id === id)?.name) || '';

window.renderLiveSuppliers = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>الموردون</h1><p>لكل مورد حساب واحد لكل المحلات. الفاتورة تزيد ما علينا، والدفعة تنقص من إجمالي الحساب.</p></div><div class="pos-toolbar"><button class="primary-btn" id="supplier-new" hidden>إضافة مورد</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid" id="supplier-screen"><section class="card pos-panel"><div class="field"><label for="supplier-search">بحث بالاسم أو الهاتف</label><input id="supplier-search"></div><div class="customer-filters">${Object.entries({ owed: 'علينا لهم', credit: 'لنا عندهم', all: 'الكل', archived: 'المؤرشفون' }).map(([key, label]) => `<button class="customer-filter" data-supplier-filter="${key}">${label}</button>`).join('')}</div><div class="subtle" id="supplier-count">جارٍ التحميل…</div><div class="customer-list" id="live-supplier-list"></div></section><section class="card pos-panel" id="supplier-panel"></section></div>`;
  const stale = () => request !== salesRequest || !document.getElementById('supplier-screen');
  let loaded;
  try {
    const shops = salesShops();
    const [managing, paying] = await Promise.all(['supplier.manage', 'treasury.manage'].map(code => shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: code })));
    if (stale()) return;
    if (!managing.size && !paying.size) { document.getElementById('supplier-screen').innerHTML = '<section class="card pos-panel"><div class="empty-cart">لا تملك صلاحية إدارة الموردين.</div></section>'; return; }
    const [suppliers, entries, staff, today, balances] = await Promise.all([
      fetchAllRows(() => db.from('suppliers').select('id,name,phone,city,notes,archived_at').eq('company_id', window.AlnoorLiveContext.companyId).order('name').order('id')),
      fetchAllRows(() => db.from('supplier_entries').select('id,supplier_id,shop_id,kind,currency,amount,cash_lyd,bank_lyd,document_number,notes,entry_date,created_by,created_at,cancelled_at').order('entry_date').order('created_at').order('id')),
      loadStaff(),
      businessToday(),
      Promise.all([...paying].map(async shopId => [shopId, await callSales('treasury_balance', { p_shop_id: shopId })]))
    ]);
    const own = new Map(suppliers.map(row => [row.id, []]));
    for (const entry of entries) own.get(entry.supplier_id)?.push({ ...entry, cents: toCents(entry.amount) });
    loaded = {
      managing, paying, staff, today, balances: new Map(balances),
      rows: suppliers.map(row => {
        const list = own.get(row.id);
        const balance = currency => list.filter(entry => entry.currency === currency && !entry.cancelled_at).reduce((sum, entry) => sum + entry.cents, 0);
        return { ...row, entries: list, balance: { LYD: balance('LYD'), USD: balance('USD') } };
      })
    };
  } catch (error) {
    if (stale()) return;
    document.getElementById('supplier-count').textContent = 'تعذر تحميل الموردين.';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (stale()) return;
  Object.assign(supplierState, loaded);
  const add = document.getElementById('supplier-new');
  add.hidden = !loaded.managing.size;
  add.onclick = () => { Object.assign(supplierState, { selectedId: null, editing: 'new' }); showSalesMessage(); drawSupplierList(); drawSupplierPanel(); };
  document.getElementById('supplier-search').oninput = drawSupplierList;
  document.querySelectorAll('[data-supplier-filter]').forEach(button => button.onclick = () => { supplierState.filter = button.dataset.supplierFilter; drawSupplierList(); });
  drawSupplierList();
  drawSupplierPanel();
};

function drawSupplierList() {
  const query = document.getElementById('supplier-search').value.trim().toLowerCase();
  const filters = { owed: row => supplierSides(row.balance, 1), credit: row => supplierSides(row.balance, -1), all: row => !row.archived_at, archived: row => row.archived_at };
  const rows = supplierState.rows.filter(row => filters[supplierState.filter](row) && `${row.name} ${row.phone || ''}`.toLowerCase().includes(query));
  const sign = supplierState.filter === 'credit' ? -1 : 1;
  const total = Object.fromEntries(Object.keys(SUPPLIER_CURRENCIES).map(currency => [currency, rows.reduce((sum, row) => sum + Math.max(0, sign * row.balance[currency]), 0)]));
  const text = supplierSides(total, 1);
  document.querySelectorAll('[data-supplier-filter]').forEach(button => button.classList.toggle('active', button.dataset.supplierFilter === supplierState.filter));
  document.getElementById('supplier-count').innerHTML = `العدد: ${rows.length}${text ? ` · ${sign > 0 ? 'علينا لهم' : 'لنا عندهم'} ${text}` : ''}${isManagement() ? '' : '<br>تظهر لك حركات محلك فقط، وليس كل حساب المورد.'}`;
  const list = document.getElementById('live-supplier-list');
  list.innerHTML = rows.map(row => `<button class="customer-row ${row.id === supplierState.selectedId ? 'selected' : ''}" data-live-supplier="${row.id}"><span class="customer-row-info"><b>${escapeLiveText(row.name)}</b><small>${escapeLiveText([row.phone, row.city].filter(Boolean).join(' · ') || 'بدون هاتف')}</small></span><span class="customer-due">${supplierStanding(row.balance)}</span></button>`).join('') || `<div class="empty-cart">${supplierState.rows.length ? 'لا يوجد موردون هنا.' : 'لا يوجد موردون بعد.'}</div>`;
  list.querySelectorAll('[data-live-supplier]').forEach(button => button.onclick = () => {
    Object.assign(supplierState, { selectedId: button.dataset.liveSupplier, editing: null });
    showSalesMessage();
    drawSupplierList();
    drawSupplierPanel();
  });
}

function drawSupplierPanel() {
  const row = supplierState.rows.find(item => item.id === supplierState.selectedId);
  const { editing } = supplierState;
  if (editing === 'new' || (row && editing === 'edit')) return drawSupplierForm(row);
  if (row && editing === 'payment') return drawSupplierPayment(row);
  if (row && editing) return drawSupplierEntry(row, editing);
  if (row) return drawSupplier(row);
  document.getElementById('supplier-panel').innerHTML = '<div class="empty-cart">اختر موردًا لعرض حسابه.</div>';
}

const openSupplierView = (editing = null) => { supplierState.editing = editing; showSalesMessage(); drawSupplierPanel(); };
const supplierReload = filter => () => { Object.assign(supplierState, { editing: null }, filter ? { filter } : {}); return window.renderLiveSuppliers(); };

function drawSupplierForm(row) {
  const id = row?.id || crypto.randomUUID(); // Saving again after a lost answer adds one supplier.
  const field = (name, label, value, limit) => `<div class="field"><label for="live-supplier-${name}">${label}</label><input id="live-supplier-${name}" maxlength="${limit}" value="${escapeLiveText(value || '')}"></div>`;
  document.getElementById('supplier-panel').innerHTML = `<div data-form><h2>${row ? 'تعديل المورد' : 'مورد جديد'}</h2><div class="customer-form">${field('name', 'اسم المورد', row?.name, 120)}${field('phone', 'الهاتف', row?.phone, 100)}${field('city', 'المدينة', row?.city, 100)}${field('notes', 'ملاحظات', row?.notes, 1000)}</div><div class="profile-actions"><button class="primary-btn" id="supplier-save">حفظ</button><button class="secondary-btn" id="supplier-cancel">إلغاء</button></div></div>`;
  document.getElementById('supplier-cancel').onclick = () => openSupplierView();
  const save = document.getElementById('supplier-save');
  save.onclick = () => {
    const text = name => document.getElementById(`live-supplier-${name}`).value.trim();
    if (!text('name')) return showSalesMessage('اكتب اسم المورد.');
    sendSalesForm(save, 'save_supplier', { p_id: id, p_company_id: window.AlnoorLiveContext.companyId, p_name: text('name'), p_phone: text('phone'), p_city: text('city'), p_notes: text('notes'), p_archived: Boolean(row?.archived_at) },
      () => { supplierState.selectedId = id; return supplierReload(row ? '' : 'all')(); }, () => 'حُفظ المورد.');
  };
}

function drawSupplier(row) {
  const { managing, paying, staff, today } = supplierState;
  const active = !row.archived_at;
  const standing = (currency, name) => `<div class="cash-tile"><small>${row.balance[currency] < 0 ? `لنا عنده ${name}` : `علينا له ${name}`}</small><b>${supplierMoney(Math.abs(row.balance[currency]), currency)}</b></div>`;
  const button = (view, label, primary) => `<button class="${primary ? 'primary' : 'secondary'}-btn" data-supplier-view="${view}">${label}</button>`;
  if (supplierPeriod.period !== 'custom') [supplierPeriod.from, supplierPeriod.to] = reportPeriod(supplierPeriod.period, today);
  document.getElementById('supplier-panel').innerHTML = `<div class="panel-head"><div><h2>${escapeLiveText(row.name)}</h2><span class="subtle">${escapeLiveText([row.phone, row.city].filter(Boolean).join(' · '))}</span></div>${active ? '' : '<span class="status">مؤرشف</span>'}</div>${row.notes ? `<div class="subtle">${escapeLiveText(row.notes)}</div>` : ''}<div class="cash-totals two">${standing('LYD', 'بالدينار')}${standing('USD', 'بالدولار')}</div><div class="profile-actions supplier-actions">${paying.size ? button('payment', 'تسجيل دفعة', true) : ''}${managing.size && active ? button('bill', 'فاتورة جديدة', !paying.size) + button('return', 'مرتجع أو خصم') : ''}${isManagement() && active ? button('opening', 'رصيد سابق') : ''}${managing.size ? button('edit', 'تعديل البيانات') : ''}${managing.size ? `<span data-form><button class="secondary-btn" id="supplier-archive">${active ? 'أرشفة' : 'إعادة التفعيل'}</button></span>` : ''}${isManagement() ? '<span data-form><button class="secondary-btn" id="supplier-delete">حذف</button></span>' : ''}</div><h2 style="margin-top:22px">كشف الحساب</h2>${periodFields('supplier', supplierPeriod)}<div id="supplier-statement"></div>`;
  document.querySelectorAll('[data-supplier-view]').forEach(item => item.onclick = () => openSupplierView(item.dataset.supplierView));
  const archive = document.getElementById('supplier-archive');
  const removal = document.getElementById('supplier-delete');
  if (removal) removal.onclick = () => {
    if (!removal.dataset.sure) { removal.dataset.sure = '1'; removal.textContent = 'اضغط مرة أخرى للحذف'; return; }
    sendSalesForm(removal, 'delete_supplier', { p_supplier_id: row.id }, supplierReload('all'), () => `حُذف المورد ${row.name}.`);
  };
  if (archive) archive.onclick = () => sendSalesForm(archive, 'save_supplier', { p_id: row.id, p_company_id: window.AlnoorLiveContext.companyId, p_name: row.name, p_phone: row.phone, p_city: row.city, p_notes: row.notes, p_archived: active }, supplierReload('all'), () => active ? 'أُرشف المورد. حسابه محفوظ.' : 'أُعيد تفعيل المورد.');
  bindPeriod('supplier', supplierPeriod, today, () => drawSupplier(row));

  const { from, to } = supplierPeriod;
  const signed = cents => cents < 0 ? `<bdi dir="ltr">-${formatCents(-cents)}</bdi>` : formatCents(cents);
  const mayCancel = entry => !entry.cancelled_at && (entry.kind === 'payment' ? paying.has(entry.shop_id) : entry.kind === 'opening' ? isManagement() : managing.has(entry.shop_id));
  const sides = entry => entry.kind !== 'payment' ? '' : [['كاش', entry.cash_lyd], ['بنك', entry.bank_lyd]].filter(([, value]) => toCents(value)).map(([label, value]) => `${label} ${moneyText(toCents(value))}`).join(' + ');
  // An account with no dollars shows the dinars alone.
  const currencies = Object.keys(SUPPLIER_CURRENCIES).filter(currency => currency === 'LYD' ? row.entries.some(entry => entry.currency === 'LYD') || !row.entries.length : row.entries.some(entry => entry.currency === 'USD'));
  const box = document.getElementById('supplier-statement');
  box.innerHTML = `${EXPORT_BUTTONS}${currencies.map(currency => {
    const counted = row.entries.filter(entry => entry.currency === currency && !entry.cancelled_at);
    const sum = (list, sign) => list.reduce((total, entry) => total + Math.max(0, sign * entry.cents), 0);
    const before = counted.filter(entry => entry.entry_date < from).reduce((total, entry) => total + entry.cents, 0);
    const inside = counted.filter(entry => entry.entry_date >= from && entry.entry_date <= to);
    const payments = sum(inside.filter(entry => entry.kind === 'payment'), -1);
    const added = sum(inside, 1);
    const less = sum(inside.filter(entry => entry.kind !== 'payment'), -1);
    let running = before;
    const lines = row.entries.filter(entry => entry.currency === currency && entry.entry_date >= from && entry.entry_date <= to).map(entry => {
      if (!entry.cancelled_at) running += entry.cents;
      const details = [entry.shop_id && supplierShopName(entry.shop_id), sides(entry), entry.notes, staffName(staff, entry.created_by)].filter(Boolean).map(escapeLiveText).join(' · ');
      return `<tr data-form ${entry.cancelled_at ? 'class="cancelled"' : ''}><td><bdi>${dayText(entry.entry_date)}</bdi></td><td>${SUPPLIER_KINDS[entry.kind]}${entry.document_number ? ` ${escapeLiveText(entry.document_number)}` : ''}${entry.cancelled_at ? ` · ملغاة (${formatCents(Math.abs(entry.cents))})` : ''}<small> ${details}</small></td><td>${!entry.cancelled_at && entry.cents > 0 ? formatCents(entry.cents) : '—'}</td><td>${!entry.cancelled_at && entry.cents < 0 ? formatCents(-entry.cents) : '—'}</td><td>${signed(running)}</td><td>${mayCancel(entry) ? `<button class="secondary-btn" data-cancel-entry="${entry.id}">إلغاء</button>` : ''}</td></tr>`;
    });
    const unit = SUPPLIER_CURRENCIES[currency];
    const tile = (label, cents) => `<div class="cash-tile"><small>${label}</small><b>${signed(cents)} ${unit}</b></div>`;
    return `<section><h3>${currency === 'LYD' ? 'حساب الدينار' : 'حساب الدولار'}</h3><div class="cash-totals three">${tile('الباقي قبل الفترة', before)}${tile('فواتير ورصيد سابق', added)}${tile('دفعاتنا', payments)}${less ? tile('مرتجعات وخصومات', less) : ''}${tile('الباقي آخر الفترة', running)}</div><div class="table-wrap"><table class="supplier-table"><thead><tr><th>التاريخ</th><th>البيان</th><th>زاد علينا</th><th>نقص</th><th>الباقي</th><th data-no-export></th></tr></thead><tbody>${before ? `<tr><td></td><td>الباقي قبل ${dayText(from)}</td><td>—</td><td>—</td><td>${signed(before)}</td><td></td></tr>` : ''}${lines.join('') || '<tr><td colspan="6">لا توجد حركات في هذه المدة.</td></tr>'}</tbody></table></div></section>`;
  }).join('')}<div class="subtle">الباقي هو ما علينا للمورد. الرقم السالب يعني أن لنا عنده.</div>`;
  bindExport(box, { title: 'كشف حساب مورد', lines: [row.name, periodText(supplierPeriod)] });
  box.querySelectorAll('[data-cancel-entry]').forEach(item => {
    const entry = row.entries.find(one => one.id === item.dataset.cancelEntry);
    let confirmed = false;
    item.onclick = () => {
      if (!confirmed) { confirmed = true; item.textContent = 'تأكيد الإلغاء'; return; }
      sendSalesForm(item, 'cancel_supplier_entry', { p_entry_id: entry.id }, supplierReload(), () => entry.kind === 'payment' ? 'أُلغيت الدفعة وعاد المبلغ إلى الخزينة.' : 'أُلغيت الحركة، وبقيت ظاهرة في الكشف.');
    };
  });
}

// The shop chosen last time, or the one chosen above the page.
function supplierShopField(allowed, label) {
  const shops = salesShops().filter(shop => allowed.has(shop.id));
  const branch = document.getElementById('branch').value;
  const chosen = [branch, supplierState.shopId].find(id => allowed.has(id)) || (shops.length === 1 ? shops[0].id : '');
  return `<div class="field"><label for="supplier-shop">${label}</label><select id="supplier-shop">${chosen ? '' : '<option value="">اختر المحل</option>'}${shops.map(shop => `<option value="${shop.id}" ${shop.id === chosen ? 'selected' : ''}>${escapeLiveText(receiptShopName(shop.name))}</option>`).join('')}</select></div>`;
}
// The currency this supplier is usually owed in comes first.
const supplierCurrencyField = row => { const usual = row.entries.findLast(entry => !entry.cancelled_at)?.currency || 'LYD'; return `<div class="field"><label for="supplier-currency">الحساب</label><select id="supplier-currency"><option value="LYD">بالدينار</option><option value="USD" ${usual === 'USD' ? 'selected' : ''}>بالدولار</option></select></div>`; };
const supplierDateField = () => `<div class="field"><label for="supplier-date">التاريخ</label><input id="supplier-date" type="date" max="${supplierState.today}" value="${supplierState.today}"></div>`;
const supplierNoteField = () => '<div class="field"><label for="supplier-note">ملاحظة (اختياري)</label><input id="supplier-note" maxlength="500"></div>';
const supplierAfter = (row, currency, change) => { const rest = row.balance[currency] + change; return rest < 0 ? `يصير لنا عنده ${supplierMoney(-rest, currency)}` : rest ? `يبقى علينا له ${supplierMoney(rest, currency)}` : 'يصير الحساب مسدّدًا'; };
const supplierDateProblem = () => { const date = document.getElementById('supplier-date').value; return !date || date > supplierState.today ? SALES_ERRORS['invalid supplier date'] : ''; };

function drawSupplierEntry(row, view) {
  const opening = view === 'opening';
  const titles = { bill: 'فاتورة جديدة من', return: 'مرتجع أو خصم من', opening: 'الرصيد السابق مع' };
  document.getElementById('supplier-panel').innerHTML = `<div data-form><h2>${titles[view]} ${escapeLiveText(row.name)}</h2><div class="customer-form">${view === 'return' ? `<div class="field"><label for="supplier-kind">النوع</label><select id="supplier-kind"><option value="return">${SUPPLIER_KINDS.return}</option><option value="discount">${SUPPLIER_KINDS.discount}</option></select></div>` : ''}${opening ? '<div class="field"><label for="supplier-side">الحساب قبل البرنامج</label><select id="supplier-side"><option value="1">علينا له</option><option value="-1">لنا عنده</option></select></div>' : supplierShopField(supplierState.managing, 'المحل')}${supplierCurrencyField(row)}<div class="field"><label for="supplier-amount">المبلغ</label><input id="supplier-amount" inputmode="decimal" dir="ltr"></div>${view === 'bill' ? '<div class="field"><label for="supplier-number">رقم الفاتورة (اختياري)</label><input id="supplier-number" maxlength="100"></div>' : ''}${supplierDateField()}${supplierNoteField()}</div><div class="subtle">${opening ? 'يُكتب مرة واحدة لكل عملة.' : view === 'bill' ? 'الفاتورة تزيد الحساب فقط. أدخل كميات البضاعة من شاشة المخزون.' : 'ينقص من الحساب ولا يدخل الخزينة. إذا رجعت بضاعة فأنقصها من شاشة المخزون.'}</div><div class="hint" id="supplier-summary" role="status"></div><div class="profile-actions"><button class="primary-btn" id="supplier-entry-save" disabled>حفظ</button><button class="secondary-btn" id="supplier-back">رجوع</button></div></div>`;
  document.getElementById('supplier-back').onclick = () => openSupplierView();
  const value = id => document.getElementById(`supplier-${id}`)?.value.trim() || '';
  const save = document.getElementById('supplier-entry-save');
  const read = () => {
    const amount = readCents('supplier-amount');
    if (!amount) return { problem: SALES_ERRORS['invalid supplier amount'] };
    if (!opening && !value('shop')) return { problem: 'اختر المحل.' };
    return { problem: supplierDateProblem(), amount: amount * (Number(value('side')) || 1) };
  };
  const update = () => {
    const { problem, amount } = read();
    save.disabled = Boolean(problem);
    document.getElementById('supplier-summary').textContent = problem || `${supplierAfter(row, value('currency'), view === 'return' ? -amount : amount)}.`;
  };
  document.querySelectorAll('#supplier-panel input,#supplier-panel select').forEach(field => field.addEventListener('input', update));
  save.onclick = () => {
    const { problem, amount } = read();
    if (problem) return showSalesMessage(problem);
    const kind = value('kind') || view;
    if (!opening) supplierState.shopId = value('shop');
    sendSalesForm(save, 'record_supplier_entry', { p_supplier_id: row.id, p_shop_id: opening ? null : value('shop'), p_kind: kind, p_currency: value('currency'), p_amount: amount / 100, p_number: value('number'), p_date: value('date'), p_notes: value('note'), p_request_id: crypto.randomUUID() },
      supplierReload('all'), () => `${SUPPLIER_KINDS[kind]}: سُجّل ${supplierMoney(Math.abs(amount), value('currency') || 'LYD')}.`);
  };
  update();
}

function drawSupplierPayment(row) {
  const money = (id, label) => `<div class="field"><label for="supplier-${id}">${label}</label><input id="supplier-${id}" inputmode="decimal" dir="ltr" placeholder="0"></div>`;
  document.getElementById('supplier-panel').innerHTML = `<div data-form><h2>دفعة إلى ${escapeLiveText(row.name)}</h2><div class="subtle">تنقص من إجمالي حسابه، مهما كانت الفواتير.</div><div class="customer-form">${supplierCurrencyField(row)}${supplierShopField(supplierState.paying, 'من خزينة')}${money('cash', 'من الكاش (د.ل) <span id="supplier-cash-left"></span>')}${money('bank', 'من البنك (د.ل) <span id="supplier-bank-left"></span>')}<div id="supplier-dollars">${money('usd', 'كم تساوي الدفعة بالدولار')}</div>${supplierDateField()}${supplierNoteField()}</div><div class="hint" id="supplier-summary" role="status"></div><div class="profile-actions"><button class="primary-btn" id="supplier-pay" disabled>تسجيل الدفعة</button><button class="secondary-btn" id="supplier-back">رجوع</button></div></div>`;
  document.getElementById('supplier-back').onclick = () => openSupplierView();
  const value = id => document.getElementById(`supplier-${id}`).value.trim();
  const save = document.getElementById('supplier-pay');
  const read = () => {
    const balance = supplierState.balances.get(value('shop'));
    const dollars = value('currency') === 'USD';
    const [cash, bank, usd] = [readCents('supplier-cash'), readCents('supplier-bank'), dollars ? readCents('supplier-usd') : 0];
    if (!balance) return { problem: 'اختر المحل الذي يخرج المال من خزينته.' };
    if (cash === null || bank === null || usd === null) return { problem: SALES_ERRORS['invalid amount'] };
    if (!(cash + bank)) return { problem: 'اكتب المبلغ الخارج من الكاش أو البنك أو من الاثنين معًا.' };
    if (cash > toCents(balance.cash)) return { problem: SALES_ERRORS['treasury cash too low'] };
    if (bank > toCents(balance.bank)) return { problem: SALES_ERRORS['treasury bank too low'] };
    if (dollars && !usd) return { problem: SALES_ERRORS['dollar amount required'] };
    return { problem: supplierDateProblem(), cash, bank, usd, dollars };
  };
  const update = () => {
    const balance = supplierState.balances.get(value('shop'));
    for (const side of ['cash', 'bank']) document.getElementById(`supplier-${side}-left`).textContent = balance ? `· المتوفر ${moneyText(toCents(balance[side]))}` : '';
    document.getElementById('supplier-dollars').hidden = value('currency') !== 'USD';
    const { problem, cash, bank, usd, dollars } = read();
    save.disabled = Boolean(problem);
    document.getElementById('supplier-summary').textContent = problem || `يخرج من الخزينة ${moneyText(cash + bank)}${dollars ? `، أي ${formatCents(Math.round((cash + bank) * 100 / usd))} د.ل للدولار` : ''}. ${supplierAfter(row, value('currency'), -(dollars ? usd : cash + bank))}.${value('date') === supplierState.today ? '' : ' المبلغ يخرج من الخزينة بتاريخ اليوم.'}`;
  };
  document.querySelectorAll('#supplier-panel input,#supplier-panel select').forEach(field => field.addEventListener('input', update));
  save.onclick = () => {
    const { problem, cash, bank, usd } = read();
    if (problem) return showSalesMessage(problem);
    supplierState.shopId = value('shop');
    sendSalesForm(save, 'record_supplier_payment', { p_supplier_id: row.id, p_shop_id: value('shop'), p_currency: value('currency'), p_cash: cash / 100, p_bank: bank / 100, p_usd: usd / 100, p_date: value('date'), p_notes: value('note'), p_request_id: crypto.randomUUID() },
      supplierReload('all'), () => `سُجّلت الدفعة وخرج من الخزينة ${moneyText(cash + bank)}.`);
  };
  update();
}
