// ---- Shop treasury: cash and bank, apart from the daily drawer (live, management) ----
const TREASURY_KINDS = { session_close: 'إقفال الصندوق', deposit: 'إيداع', withdrawal: 'سحب', move: 'نقل بين الكاش والبنك', supplier_payment: 'دفعة لمورد', supplier_payment_cancelled: 'إلغاء دفعة مورد', payroll_payment: 'راتب أو سلفة', payroll_payment_cancelled: 'إلغاء راتب أو سلفة', shop_expense: 'مصروف', shop_expense_cancelled: 'إلغاء مصروف' };
const TREASURY_ACCOUNTS = { cash: 'الكاش', bank: 'البنك' };
const TREASURY_MOVES = {
  deposit_cash: ['إيداع في الكاش', null, 'cash'], deposit_bank: ['إيداع في البنك', null, 'bank'],
  withdraw_cash: ['سحب من الكاش', 'cash', null], withdraw_bank: ['سحب من البنك', 'bank', null],
  cash_to_bank: ['نقل من الكاش إلى البنك', 'cash', 'bank'], bank_to_cash: ['نقل من البنك إلى الكاش', 'bank', 'cash']
};
Object.assign(SALES_ERRORS, {
  'treasury cash too low': 'كاش الخزينة لا يكفي لهذا المبلغ.',
  'treasury bank too low': 'رصيد البنك في الخزينة لا يكفي لهذا المبلغ.',
  'treasury details required': 'اكتب سبب الإيداع أو السحب.',
  'left cash too large': 'النقد الذي يبقى في الدرج أكبر من النقد المعدود.'
});

window.renderLiveTreasury = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  const shop = salesShop();
  if (!shop) { document.querySelector('.page').innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>خزينة المحل</h1><p>كاش وبنك بالدينار، منفصلة عن درج الكاشير. تمتلئ عند إقفال الصندوق وتُدفع منها المصاريف والرواتب وفواتير الموردين.</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="cash-grid" id="treasury-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  let allowed, moves, balance, entries, staff;
  try {
    [allowed, moves] = await Promise.all(['treasury.view', 'treasury.manage'].map(code => mayInShop(shop.id, code)));
    if (allowed) {
      [balance, entries, staff] = await Promise.all([
        callSales('treasury_balance', { p_shop_id: shop.id }),
        db.from('treasury_entries').select('id,account,amount_lyd,kind,details,created_by,created_at').eq('shop_id', shop.id).order('created_at', { ascending: false }).order('id').limit(50).then(({ data, error }) => { if (error) throw error; return data; }),
        loadStaff()
      ]);
    }
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('treasury-screen')) return;
    document.getElementById('treasury-screen').innerHTML = '<section class="card pos-panel"><div class="subtle">تعذر تحميل الخزينة.</div></section>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  const screen = document.getElementById('treasury-screen');
  if (request !== salesRequest || !screen) return;
  if (!allowed) { screen.innerHTML = '<section class="card pos-panel"><div class="empty-cart">الخزينة متاحة لمدير المحل والإدارة.</div></section>'; return; }
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(value)}</b></div>`;
  const cash = toCents(balance.cash);
  const bank = toCents(balance.bank);
  screen.innerHTML = `<section class="card pos-panel"><div class="cash-totals three">${tile('الكاش', cash)}${tile('البنك', bank)}${tile('الإجمالي', cash + bank)}</div>${moves ? `<div data-form><h3>تسجيل حركة</h3><div class="field"><label for="treasury-kind">نوع الحركة</label><select id="treasury-kind">${Object.entries(TREASURY_MOVES).map(([value, [label]]) => `<option value="${value}">${label}</option>`).join('')}</select></div><div class="field"><label for="treasury-amount">المبلغ (د.ل)</label><input id="treasury-amount" inputmode="decimal" dir="ltr"></div><div class="field"><label for="treasury-details">السبب</label><input id="treasury-details" maxlength="500" placeholder="مثال: رصيد البداية"></div><button class="primary-btn" id="treasury-save">تسجيل الحركة</button></div>` : '<div class="subtle">الإيداع والسحب والنقل للإدارة. المصاريف والرواتب تُدفع من شاشتيهما.</div>'}</section><section class="card pos-panel"><div class="collection-log"><h3>آخر الحركات</h3>${entries.map(row => { const amount = toCents(row.amount_lyd); return `<div class="collection-item"><span>${TREASURY_KINDS[row.kind]} · ${TREASURY_ACCOUNTS[row.account]}${row.details ? ` · ${escapeLiveText(row.details)}` : ''}<small>${timeText(row.created_at)} · ${escapeLiveText(staffName(staff, row.created_by))}</small></span><b>${amount > 0 ? 'دخل' : 'خرج'} ${moneyText(Math.abs(amount))}</b></div>`; }).join('') || '<div class="subtle">لا توجد حركات بعد. سجّل رصيد البداية كإيداع في الكاش وإيداع في البنك.</div>'}</div></section>`;
  const save = document.getElementById('treasury-save');
  if (save) save.onclick = () => {
    const [label, from, to] = TREASURY_MOVES[document.getElementById('treasury-kind').value];
    const amount = readCents('treasury-amount');
    const details = document.getElementById('treasury-details').value.trim();
    if (!amount) return showSalesMessage(SALES_ERRORS['invalid payment']);
    if (!(from && to) && !details) return showSalesMessage(SALES_ERRORS['treasury details required']);
    sendSalesForm(save, 'record_treasury_move', { p_shop_id: shop.id, p_from: from, p_to: to, p_amount: amount / 100, p_details: details, p_request_id: crypto.randomUUID() }, () => window.renderLiveTreasury(), () => `سُجّلت الحركة: ${label} ${moneyText(amount)}.`);
  };
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('treasury-screen')) window.renderLiveTreasury();
});
