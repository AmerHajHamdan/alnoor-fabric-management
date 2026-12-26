// ---- Marketers: people with a car who show samples and carry goods to showrooms. They do not sign in. ----
Object.assign(SALES_ERRORS, { 'invalid marketer': 'اكتب اسم المسوق، بحد أقصى 80 حرفًا.' });
let marketerId = null;

// Opened from the customers screen, whose loaded customers and invoices it adds up.
window.renderMarketers = function () {
  ++salesRequest;
  const branch = document.getElementById('branch');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>المسوقون</h1><p>من يوزّع المساطر وينقل البضاعة إلى المعارض، ومعارض كل واحد منهم وديونها.${branch.value === 'all' ? '' : ` المعروض: ${escapeLiveText(branch.selectedOptions[0].textContent)}.`}</p></div><div class="profile-actions">${liveCustomerState.writableShops.size ? '<button class="primary-btn" id="marketer-new">إضافة مسوق</button>' : ''}<button class="secondary-btn" id="marketers-back">العودة إلى العملاء</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid"><section class="card pos-panel"><div class="customer-list" id="marketer-list"></div></section><section class="card pos-panel" id="marketer-panel"></section></div>`;
  document.getElementById('marketers-back').onclick = () => openNavPage('العملاء');
  document.getElementById('marketer-new')?.addEventListener('click', () => { marketerId = 'new'; showSalesMessage(); drawMarketers(); });
  drawMarketers();
};

document.getElementById('branch').addEventListener('change', async () => {
  if (!window.AlnoorLiveContext || !document.getElementById('marketer-list')) return;
  // The totals follow the chosen shop, so its customers are read again first.
  await window.renderLiveCustomers();
  if (document.getElementById('live-customer-list')) window.renderMarketers();
});

function drawMarketers() {
  const customers = liveCustomerState.rows.filter(customer => !customer.archived_at || liveCustomerTotals(customer.id).due);
  const group = id => {
    const rows = customers.filter(customer => (customer.marketer_id || '') === id).map(customer => ({ customer, ...liveCustomerTotals(customer.id) })).sort((a, b) => b.due - a.due);
    const sum = key => rows.reduce((total, row) => total + row[key], 0);
    return { rows, total: sum('total'), paid: sum('paid'), due: sum('due') };
  };
  const row = (id, name, note = '') => { const { rows, due } = group(id); return `<button class="customer-row ${id === marketerId ? 'selected' : ''}" data-marketer="${id}"><span class="customer-row-info"><b>${escapeLiveText(name)}</b><small>عدد المعارض: ${rows.length}${note}</small></span><span class="customer-due">مستحق ${formatCents(due)} د.ل</span></button>`; };
  const list = document.getElementById('marketer-list');
  const { marketers } = liveCustomerState;
  list.innerHTML = marketers.map(item => row(item.id, item.name, item.active ? '' : ' · موقوف')).join('') + (marketers.length ? '' : '<div class="empty-cart">لا يوجد مسوقون بعد. أضفهم هنا، أو يُضافون من تاغات أودو عند الاستيراد.</div>') + row('', 'معارض وعملاء بلا مسوق');
  list.querySelectorAll('[data-marketer]').forEach(button => button.onclick = () => { marketerId = button.dataset.marketer; showSalesMessage(); drawMarketers(); });

  const panel = document.getElementById('marketer-panel');
  const item = marketers.find(entry => entry.id === marketerId);
  if (marketerId === null || (marketerId && marketerId !== 'new' && !item)) { panel.innerHTML = '<div class="empty-cart">اختر مسوقًا لعرض معارضه.</div>'; return; }
  const isNew = marketerId === 'new';
  const form = (isNew || item) && liveCustomerState.writableShops.size ? `<div data-form><div class="customer-form">${inventoryField('marketer-name', 'اسم المسوق', item?.name, 'maxlength="80" placeholder="مثال: إبراهيم الكيلاني"')}${inventoryField('marketer-phone', 'الهاتف', item?.phone || '', 'type="tel" dir="ltr" maxlength="60"')}${activeField(item ? item.active : true)}</div><button class="primary-btn" id="marketer-save">حفظ</button></div>` : '';
  if (isNew) panel.innerHTML = `<h2>مسوق جديد</h2>${form}`;
  else {
    const { rows, total, paid, due } = group(marketerId);
    const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`;
    panel.innerHTML = `<h2>${item ? escapeLiveText(item.name) : 'بلا مسوق'}</h2>${item?.phone ? `<div class="subtle"><bdi>${escapeLiveText(item.phone)}</bdi></div>` : ''}<div class="cash-totals three">${tile('المعارض', rows.length)}${tile('إجمالي الفواتير', moneyText(total))}${tile('المقبوض', moneyText(paid))}${tile('المستحق', moneyText(due))}</div><h3>معارضه</h3><div class="customer-list">${rows.map(entry => `<button class="customer-row" data-showroom="${entry.customer.id}"><span class="customer-row-info"><b>${escapeLiveText(entry.customer.name)}</b><small>${escapeLiveText(entry.customer.phone || 'بدون هاتف')}${entry.customer.tags ? ` · ${escapeLiveText(entry.customer.tags)}` : ''}</small></span><span class="customer-due">مستحق ${formatCents(entry.due)} د.ل</span></button>`).join('') || '<div class="subtle">لا توجد معارض مرتبطة. اربط المعرض من ملف العميل.</div>'}</div>${form ? `<details><summary>تعديل بيانات المسوق</summary>${form}</details>` : ''}`;
    panel.querySelectorAll('[data-showroom]').forEach(button => button.onclick = async () => {
      Object.assign(liveCustomerState, { selectedId: button.dataset.showroom, filter: customers.find(entry => entry.id === button.dataset.showroom).archived_at ? 'archived' : 'active' });
      openNavPage('العملاء');
      showDetail(true);
    });
  }
  const save = document.getElementById('marketer-save');
  if (save) save.onclick = () => {
    const name = fieldText('marketer-name');
    if (!name) return showSalesMessage(SALES_ERRORS['invalid marketer']);
    sendSalesForm(save, 'save_marketer', { p_id: item?.id || null, p_name: name, p_phone: fieldText('marketer-phone'), p_active: document.getElementById('item-active').value === 'true' }, async () => {
      liveCustomerState.marketers = await loadMarketers();
      marketerId = liveCustomerState.marketers.find(entry => entry.name === name)?.id ?? null;
      drawMarketers();
    }, () => `حُفظ المسوق «${name}».`);
  };
}
