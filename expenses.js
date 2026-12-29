// ---- Shop expenses: logistics, rent and services out of the treasury, beside the drawer's daily ones and the salaries (live) ----
const EXPENSE_SECTIONS = { logistics: 'مصاريف لوجستية', rent: 'الإيجارات', services: 'خدمات وصيانة' };
const EXPENSE_EXAMPLES = { logistics: 'مثال: شحن بضاعة من الميناء', rent: 'مثال: إيجار المحل', services: 'مثال: كهرباء أو إنترنت أو تصليح' };
Object.assign(SALES_ERRORS, {
  'invalid rent month': 'اختر أول شهر يغطيه الإيجار وعدد الأشهر (من 1 إلى 24).',
  'drawer expense is cash': 'مصروف الدرج نقدي فقط. ما يُدفع من البنك يسجله المدير في شاشة المصاريف.',
  'own salary': 'راتبك وإضافاتك وخصوماتك تحددها الإدارة.'
});
let expensePage = { month: '', section: 'logistics' };

const rentText = row => { const last = payrollMonthAdd(row.rent_from, row.rent_months - 1); return row.rent_months === 1 ? payrollMonthName(row.rent_from) : `من ${payrollMonthName(row.rent_from)} إلى ${payrollMonthName(last)}`; };
// Shops that have paid rent before and have not paid for this month: [shop id, first unpaid month].
async function loadRentDue(shopIds, today) {
  const rows = await fetchAllRows(() => db.from('shop_expenses').select('id,shop_id,rent_from,rent_months').in('shop_id', shopIds).eq('section', 'rent').is('cancelled_at', null).order('id'));
  const next = new Map();
  for (const row of rows) { const end = payrollMonthAdd(row.rent_from, row.rent_months); if (!(next.get(row.shop_id) > end)) next.set(row.shop_id, end); }
  return new Map([...next].filter(([, month]) => month <= today));
}

window.alnoorPages = window.alnoorPages || {};
window.alnoorPages['المصاريف'] = async function renderShopExpenses() {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  const shop = salesShop();
  const page = document.querySelector('.page');
  if (!shop) { page.innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  page.innerHTML = `<div class="pos-head"><div><h1>المصاريف</h1><p>${escapeLiveText(receiptShopName(shop.name))} · تُدفع من خزينة المحل. المصروف اليومي الصغير يُسجَّل في الصندوق.</p></div><div class="pos-toolbar"><select class="branch" id="expense-month" aria-label="الشهر"></select></div></div><div class="hint" id="sales-message" role="status" hidden></div><div id="expense-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  const picker = document.getElementById('expense-month');
  const stale = () => request !== salesRequest || !document.getElementById('expense-screen');
  const screen = document.getElementById('expense-screen');
  let today, manages, salaries, balance, totals, rows, due, staff;
  try {
    const [sees, ...rest] = await Promise.all([mayInShop(shop.id, 'treasury.view'), mayInShop(shop.id, 'expense.manage'), mayInShop(shop.id, 'payroll.view'), businessToday(), loadStaff()]);
    [manages, salaries, today, staff] = rest;
    if (stale()) return;
    if (!sees) { picker.hidden = true; screen.innerHTML = '<section class="card pos-panel"><div class="empty-cart">مصاريف المحل متاحة لمدير المحل والإدارة.</div></section>'; return; }
    const current = `${today.slice(0, 7)}-01`;
    const month = expensePage.month || current;
    const last = reportDay(payrollMonthAdd(month, 1), -1);
    picker.innerHTML = Array.from({ length: 13 }, (_, index) => payrollMonthAdd(current, -index)).map(value => `<option value="${value}" ${value === month ? 'selected' : ''}>${payrollMonthName(value)}</option>`).join('');
    picker.onchange = () => { expensePage.month = picker.value === current ? '' : picker.value; renderShopExpenses(); };
    [balance, [totals], rows, due] = await Promise.all([
      callSales('treasury_balance', { p_shop_id: shop.id }),
      callSales('expense_report', { p_shop_ids: [shop.id], p_from: month, p_to: last }),
      fetchAllRows(() => db.from('shop_expenses').select('id,section,details,cash_lyd,bank_lyd,amount_lyd,rent_from,rent_months,created_by,created_at,cancelled_at').eq('shop_id', shop.id).gte('entry_date', month).lte('entry_date', last).order('created_at', { ascending: false }).order('id')),
      loadRentDue([shop.id], today)
    ]);
  } catch (error) {
    if (stale()) return;
    screen.innerHTML = '<section class="card pos-panel"><div class="subtle">تعذر تحميل المصاريف.</div></section>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (stale()) return;

  const reload = () => renderShopExpenses();
  const { section } = expensePage;
  const current = `${today.slice(0, 7)}-01`;
  const rentStart = due.get(shop.id);
  const [cash, bank] = [toCents(balance.cash), toCents(balance.bank)];
  const cents = key => toCents(totals[key] || 0);
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(value)}</b></div>`;
  const all = ['daily', 'logistics', 'rent', 'services', 'salaries'].reduce((sum, key) => sum + cents(key), 0);
  const firsts = Array.from({ length: 25 }, (_, index) => payrollMonthAdd(current, index - 12));
  const rentFields = `<div class="field"><label for="expense-rent-from">الإيجار ابتداءً من شهر</label><select id="expense-rent-from">${firsts.map(value => `<option value="${value}" ${value === (rentStart && rentStart >= firsts[0] ? rentStart : current) ? 'selected' : ''}>${payrollMonthName(value)}</option>`).join('')}</select></div><div class="field"><label for="expense-rent-months">عدد الأشهر</label><input id="expense-rent-months" inputmode="numeric" dir="ltr" value="1"></div>`;
  const form = !manages ? '' : `<section class="card pos-panel" data-form><h2>تسجيل مصروف</h2><div class="category-chips" role="group" aria-label="القسم">${Object.entries(EXPENSE_SECTIONS).map(([key, label]) => `<button type="button" data-section="${key}" aria-pressed="${key === section}">${label}</button>`).join('')}${salaries ? '<button type="button" data-section="salaries">الرواتب</button>' : ''}</div>${section === 'rent' ? rentFields : ''}<div class="field"><label for="expense-details">التفاصيل</label><input id="expense-details" maxlength="300" placeholder="${EXPENSE_EXAMPLES[section]}"></div><div class="field"><label for="expense-cash">من الكاش (د.ل) · المتوفر ${moneyText(cash)}</label><input id="expense-cash" inputmode="decimal" dir="ltr" placeholder="0"></div><div class="field"><label for="expense-bank">من البنك (د.ل) · المتوفر ${moneyText(bank)}</label><input id="expense-bank" inputmode="decimal" dir="ltr" placeholder="0"></div><button class="primary-btn" id="expense-save">تسجيل المصروف</button></section>`;
  const sides = row => { const used = [['الكاش', toCents(row.cash_lyd)], ['البنك', toCents(row.bank_lyd)]].filter(([, value]) => value); return used.length === 1 ? `من ${used[0][0]}` : used.map(([label, value]) => `${label} ${moneyText(value)}`).join(' + '); };
  screen.innerHTML = `${rentStart ? `<div class="hint">إيجار ${payrollMonthName(rentStart)} لم يُسجَّل بعد.</div>` : ''}<section class="card pos-panel"><div class="cash-totals three">${tile('يومية من الدرج', cents('daily'))}${tile('لوجستية', cents('logistics'))}${tile('الإيجارات', cents('rent'))}${tile('خدمات وصيانة', cents('services'))}${totals.salaries === null ? '' : tile('الرواتب والسلف المدفوعة', cents('salaries'))}${tile('المجموع', all)}</div></section><div class="cash-grid">${form}<section class="card pos-panel"><div class="collection-log"><h3>مصاريف ${payrollMonthName(picker.value)} من الخزينة</h3>${rows.map(row => `<div class="collection-item" data-form><span>${EXPENSE_SECTIONS[row.section]} · ${escapeLiveText(row.details)}${row.cancelled_at ? ' · ملغى' : ''}<small>${row.rent_from ? `${rentText(row)} · ` : ''}${timeText(row.created_at)} · ${escapeLiveText(staffName(staff, row.created_by))} · ${sides(row)}</small></span><span><b>${moneyText(toCents(row.amount_lyd))}</b>${manages && !row.cancelled_at ? ` <button class="secondary-btn" data-cancel-expense="${row.id}">إلغاء</button>` : ''}</span></div>`).join('') || '<div class="subtle">لا توجد مصاريف من الخزينة في هذا الشهر.</div>'}</div></section></div>`;

  screen.querySelectorAll('[data-section]').forEach(button => button.onclick = () => {
    if (button.dataset.section === 'salaries') return openNavPage('الرواتب');
    expensePage.section = button.dataset.section;
    renderShopExpenses();
  });
  screen.querySelectorAll('[data-cancel-expense]').forEach(button => {
    let confirmed = false;
    button.onclick = () => {
      if (!confirmed) { confirmed = true; button.textContent = 'اضغط مرة أخرى للتأكيد'; return; }
      sendSalesForm(button, 'cancel_shop_expense', { p_expense_id: button.dataset.cancelExpense }, reload, () => 'أُلغي المصروف وعاد مبلغه إلى الخزينة.');
    };
  });
  const save = document.getElementById('expense-save');
  if (save) save.onclick = () => {
    const details = document.getElementById('expense-details').value.trim();
    const [fromCash, fromBank] = [readCents('expense-cash'), readCents('expense-bank')];
    const months = section === 'rent' ? Number(westernDigits(document.getElementById('expense-rent-months').value)) : null;
    if (section === 'rent' && !(Number.isInteger(months) && months >= 1 && months <= 24)) return showSalesMessage(SALES_ERRORS['invalid rent month']);
    if (!details) return showSalesMessage(SALES_ERRORS['expense details required']);
    if (fromCash === null || fromBank === null) return showSalesMessage(SALES_ERRORS['invalid amount']);
    if (!(fromCash + fromBank)) return showSalesMessage('اكتب المبلغ الخارج من الكاش أو البنك أو من الاثنين معًا.');
    if (fromCash > cash) return showSalesMessage(SALES_ERRORS['treasury cash too low']);
    if (fromBank > bank) return showSalesMessage(SALES_ERRORS['treasury bank too low']);
    // What was just paid belongs to today, so show the month it is in.
    expensePage.month = '';
    sendSalesForm(save, 'record_shop_expense', { p_shop_id: shop.id, p_section: section, p_details: details, p_cash: fromCash / 100, p_bank: fromBank / 100, p_rent_from: section === 'rent' ? document.getElementById('expense-rent-from').value : null, p_rent_months: months, p_request_id: crypto.randomUUID() }, reload, () => `سُجّل المصروف وخرج من الخزينة ${moneyText(fromCash + fromBank)}.`);
  };
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('expense-screen')) window.alnoorPages['المصاريف']();
});
