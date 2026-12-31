// ---- Shops and warehouses (live, management) ----
Object.assign(SALES_ERRORS, {
  'invalid shop': 'راجع البيانات: الاسم والمدينة مطلوبان، ورمز الفواتير من 2 إلى 6 أحرف إنجليزية أو أرقام ويبدأ بحرف.',
  'invalid supplier shop': 'المحل المورّد يجب أن يكون محلًا آخر يبيع من مخزن مختلف. اختر لكل منهما مخزنه أولًا.',
  'prefix in use': 'رمز الفواتير مستخدم في محل آخر.',
  'shop drawer open': 'أقفل صندوق المحل قبل إيقافه.',
  'shop has transfers': 'للمحل تحويل لم يُستلم بعد. أكمله أو ألغه أولًا.',
  'warehouse in use': 'المخزن مرتبط بمحل نشط. غيّر مخزن المحل أو أوقف المحل أولًا.',
  'warehouse has stock': 'في المخزن بضاعة. حوّلها أو صحّح جردها إلى صفر أولًا.'
});
let shopState = { shops: [], warehouses: [], selected: null };

window.renderLiveShops = async function () {
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = '<div class="pos-head"><div><h1>المحلات والمخازن</h1><p>كل محل يبيع من مخزن واحد، ويمكن أن يشترك محلان في المخزن نفسه.</p></div><div class="profile-actions"><button class="primary-btn" id="shop-new">إضافة محل</button><button class="secondary-btn" id="warehouse-new">إضافة مخزن</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid"><section class="card pos-panel"><div class="customer-list" id="shop-list"><div class="subtle">جارٍ التحميل…</div></div></section><section class="card pos-panel" id="shop-panel"></section></div>';
  try {
    const companyId = window.AlnoorLiveContext.companyId;
    const [shops, warehouses] = await Promise.all([
      fetchAllRows(() => db.from('shops').select('id,name,city,warehouse_id,invoice_prefix,active,supplied_by_shop_id,own_stock_only,cut_extra,card_fee_rate').eq('company_id', companyId).order('name').order('id')),
      fetchAllRows(() => db.from('warehouses').select('id,name,city,active').eq('company_id', companyId).order('name').order('id'))
    ]);
    if (request !== salesRequest || !document.getElementById('shop-list')) return;
    Object.assign(shopState, { shops, warehouses });
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('shop-list')) return;
    document.getElementById('shop-list').innerHTML = '<div class="subtle">تعذر تحميل المحلات.</div>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  const open = selected => { shopState.selected = selected; showSalesMessage(); drawShops(); };
  document.getElementById('shop-new').onclick = () => open({ kind: 'shop', id: null });
  document.getElementById('warehouse-new').onclick = () => open({ kind: 'warehouse', id: null });
  drawShops();
};

function drawShops() {
  const { shops, warehouses, selected } = shopState;
  const row = (kind, item, detail) => `<button class="customer-row ${selected?.id === item.id ? 'selected' : ''}" data-kind="${kind}" data-id="${item.id}"><span class="customer-row-info"><b>${escapeLiveText(item.name)}</b><small>${detail}</small></span>${item.active ? '' : '<span class="status due">موقوف</span>'}</button>`;
  const list = document.getElementById('shop-list');
  list.innerHTML = `<h3>المحلات</h3>${shops.map(shop => row('shop', shop, `${escapeLiveText(shop.city)} · يبيع من ${escapeLiveText(warehouses.find(item => item.id === shop.warehouse_id)?.name || '—')}${shop.supplied_by_shop_id ? ` · بضاعته من ${escapeLiveText(receiptShopName(shops.find(item => item.id === shop.supplied_by_shop_id)?.name || '—'))}` : ''}`)).join('')}<h3>المخازن</h3>${warehouses.map(item => {
    const users = shops.filter(shop => shop.active && shop.warehouse_id === item.id).map(shop => receiptShopName(shop.name));
    return row('warehouse', item, users.length ? `يستعمله: ${escapeLiveText(users.join('، '))}` : 'لا يستعمله أي محل');
  }).join('')}`;
  list.querySelectorAll('[data-id]').forEach(button => button.onclick = () => { shopState.selected = { ...button.dataset }; showSalesMessage(); drawShops(); });

  const panel = document.getElementById('shop-panel');
  if (!selected) { panel.innerHTML = '<div class="empty-cart">اختر محلًا أو مخزنًا لتعديله.</div>'; return; }
  const isShop = selected.kind === 'shop';
  const item = (isShop ? shops : warehouses).find(entry => entry.id === selected.id) || { name: '', city: '', active: true };
  const choices = warehouses.filter(entry => entry.active || entry.id === item.warehouse_id);
  panel.innerHTML = `<div data-form><h2>${item.id ? escapeLiveText(item.name) : isShop ? 'محل جديد' : 'مخزن جديد'}</h2><div class="customer-form">${inventoryField('shop-name', 'الاسم', item.name, 'maxlength="80"')}${inventoryField('shop-city', 'المدينة', item.city || '', 'maxlength="80"')}${isShop ? `<div class="field"><label for="shop-warehouse">يبيع من مخزن</label><select id="shop-warehouse"><option value="">اختر المخزن</option>${choices.map(entry => `<option value="${entry.id}" ${entry.id === item.warehouse_id ? 'selected' : ''}>${escapeLiveText(entry.name)}</option>`).join('')}</select></div>${inventoryField('shop-prefix', 'رمز الفواتير', item.invoice_prefix || '', 'dir="ltr" maxlength="6" autocapitalize="characters" placeholder="TR"')}<div class="field"><label for="shop-supplier">بضاعته تأتي من</label><select id="shop-supplier"><option value="">إدخال كميات وتحويلات من أي محل</option>${shops.filter(shop => shop.id !== item.id && (shop.active || shop.id === item.supplied_by_shop_id)).map(shop => `<option value="${shop.id}" ${shop.id === item.supplied_by_shop_id ? 'selected' : ''}>تحويلات ${escapeLiveText(shop.name)} فقط</option>`).join('')}</select></div><div class="field"><label for="shop-own-stock">موظفوه يرون مخزون</label><select id="shop-own-stock"><option value="">كل المحلات</option><option value="1" ${item.own_stock_only ? 'selected' : ''}>محلهم فقط</option></select></div><div class="field"><label for="shop-cut-extra">زيادة القص لكل قصّة</label><select id="shop-cut-extra">${Array.from({ length: 21 }, (_, step) => `<option value="${step / 20}" ${step * 5 === toHundredths(item.cut_extra ?? 0.1) ? 'selected' : ''}>${step ? `${step * 5} سم` : 'بلا زيادة'}</option>`).join('')}</select></div>${inventoryField('shop-card-fee', 'عمولة البطاقة (%)', String(Number(item.card_fee_rate ?? 1)), 'inputmode="decimal" dir="ltr"')}` : ''}${activeField(item.active)}</div>${isShop ? `<p class="subtle">الرمز يظهر في أول رقم الفاتورة، مثل TR-0001.${item.id ? ' تغيير المخزن لا ينقل البضاعة؛ انقلها بتحويل.' : ''}</p><p class="subtle">إذا اخترت محلًا مورّدًا، تدخل تحويلاته فورًا بلا تأكيد وبلا ثمن، ولا تُقبل بضاعة من غيره.</p><p class="subtle">زيادة القص تُخصم من المخزون في كل بيع بالمتر ولا يدفعها الزبون، ولا تظهر في الفاتورة أو تذكرة القص. تجدها في التقارير.</p><p class="subtle">عمولة البطاقة يتحمّلها المحل: تُخصم من البنك في الخزينة عند إقفال الصندوق، والزبون يدفع السعر نفسه.</p>` : ''}<button class="primary-btn" id="shop-save">حفظ</button></div>`;
  const save = document.getElementById('shop-save');
  save.onclick = async () => {
    const common = { p_id: item.id || null, p_name: fieldText('shop-name'), p_city: fieldText('shop-city'), p_active: document.getElementById('item-active').value === 'true' };
    if (!common.p_name || (isShop && (!common.p_city || !document.getElementById('shop-warehouse').value))) return showSalesMessage(isShop ? 'أكمل الاسم والمدينة والمخزن.' : 'اكتب اسم المخزن.');
    const feeRate = isShop ? readCents('shop-card-fee') : 0;
    if (feeRate === null || feeRate > 1000) return showSalesMessage(SALES_ERRORS['invalid card fee']);
    const values = isShop ? { ...common, p_warehouse_id: document.getElementById('shop-warehouse').value, p_prefix: fieldText('shop-prefix'), p_supply: { supplied_by: document.getElementById('shop-supplier').value || null, own_stock_only: Boolean(document.getElementById('shop-own-stock').value), cut_extra: Number(document.getElementById('shop-cut-extra').value), card_fee_rate: feeRate / 100 } } : common;
    if (isShop && item.id && item.active && !common.p_active && !save.dataset.sure) {
      // Nothing is lost, but debts and money of a stopped shop leave the daily screens.
      const request = salesRequest;
      save.disabled = true;
      let left;
      try {
        const today = await callSales('business_today', {});
        const [report, treasury] = await Promise.all([callSales('sales_report', { p_shop_ids: [item.id], p_from: today, p_to: today }), callSales('treasury_balance', { p_shop_id: item.id })]);
        left = [['ديون على العملاء', toCents(report.owed)], ['مال في الخزينة', toCents(treasury.cash) + toCents(treasury.bank)]].filter(([, cents]) => cents > 0);
      } catch (error) {
        if (request === salesRequest && save.isConnected) { save.disabled = false; showSalesMessage(salesErrorText(error)); }
        return;
      }
      if (request !== salesRequest || !save.isConnected) return;
      save.disabled = false;
      if (left.length) {
        save.dataset.sure = '1';
        save.textContent = 'إيقاف المحل رغم ذلك';
        document.getElementById('item-active').addEventListener('change', () => { delete save.dataset.sure; save.textContent = 'حفظ'; showSalesMessage(); }, { once: true });
        return showSalesMessage(`ما زال لهذا المحل ${left.map(([label, cents]) => `${label}: ${moneyText(cents)}`).join('، و')}. لن يُحذف شيء، لكنه لن يظهر في شاشات العمل اليومي ما دام المحل موقوفًا. الأفضل أن تنهيه أولًا.`);
      }
    }
    sendSalesForm(save, isShop ? 'save_shop' : 'save_warehouse', values, async () => {
      // Every other screen reads its shops from here.
      await loadCompanyData({ id: window.AlnoorLiveContext.userId, email: window.AlnoorLiveContext.name });
      refreshShopSelector();
      drawAccount();
      await window.renderLiveShops();
    }, () => `حُفظ ${isShop ? 'المحل' : 'المخزن'} «${common.p_name}».`);
  };
}
