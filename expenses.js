// ---- Shop expenses: logistics, rent and services out of the treasury, beside the drawer's daily ones and the salaries (live) ----
const EXPENSE_SECTIONS = { logistics: 'مصاريف لوجستية', rent: 'الإيجارات', services: 'خدمات وصيانة' };
const EXPENSE_EXAMPLES = { logistics: 'مثال: شحن بضاعة من الميناء', rent: 'مثال: إيجار المحل', services: 'مثال: كهرباء أو إنترنت أو تصليح' };
Object.assign(SALES_ERRORS, {
  'invalid rent month': 'اختر أول شهر يغطيه الإيجار وعدد الأشهر (من 1 إلى 24).',
  'drawer expense is cash': 'مصروف الدرج نقدي فقط. ما يُدفع من البنك يسجله المدير في شاشة المصاريف.',
  'own salary': 'راتبك وإضافاتك وخصوماتك تحددها الإدارة.'
});
const expensePage = { period: 'month', from: '', to: '', section: 'logistics' };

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
  page.innerHTML = `<div class="pos-head"><div><h1>المصاريف</h1><p>${escapeLiveText(receiptShopName(shop.name))} · تُدفع من خزينة المحل. المصروف اليومي الصغير يُسجَّل في الصندوق.</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div id="expense-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  const stale = () => request !== salesRequest || !document.getElementById('expense-screen');
  const screen = document.getElementById('expense-screen');
  let today, manages, salaries, balance, totals, rows, daily, categories, due, staff;
  try {
    const [sees, ...rest] = await Promise.all([mayInShop(shop.id, 'treasury.view'), mayInShop(shop.id, 'expense.manage'), mayInShop(shop.id, 'payroll.view'), businessToday(), loadStaff()]);
    [manages, salaries, today, staff] = rest;
    if (stale()) return;
    if (!sees) { screen.innerHTML = '<section class="card pos-panel"><div class="empty-cart">مصاريف المحل متاحة لمدير المحل والإدارة.</div></section>'; return; }
    if (expensePage.period !== 'custom') [expensePage.from, expensePage.to] = reportPeriod(expensePage.period, today);
    const { from, to } = expensePage;
    [balance, [totals], rows, daily, categories, due] = await Promise.all([
      callSales('treasury_balance', { p_shop_id: shop.id }),
      callSales('expense_report', { p_shop_ids: [shop.id], p_from: from, p_to: to }),
      fetchAllRows(() => db.from('shop_expenses').select('id,section,details,cash_lyd,bank_lyd,amount_lyd,rent_from,rent_months,created_by,created_at,cancelled_at').eq('shop_id', shop.id).gte('entry_date', from).lte('entry_date', to).order('created_at', { ascending: false }).order('id')),
      fetchAllRows(() => db.from('expenses').select('id,category_id,details,amount_lyd,method,created_by,created_at').eq('shop_id', shop.id).gte('expense_date', from).lte('expense_date', to).order('created_at', { ascending: false }).order('id')),
      fetchAllRows(() => db.from('expense_categories').select('id,name').eq('shop_id', shop.id).order('id')),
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
  const category = new Map(categories.map(row => [row.id, row.name]));
  const amount = value => toCents(value) ? formatCents(toCents(value)) : '—';
  // The drawer's expenses and the treasury's together, newest first. A cancelled one keeps its place but no amount.
  const list = [
    ...rows.map(row => ({ row, section: EXPENSE_SECTIONS[row.section], details: `${row.details}${row.rent_from ? ` (${rentText(row)})` : ''}${row.cancelled_at ? ` · ملغى، كان ${formatCents(toCents(row.amount_lyd))}` : ''}`, sums: row.cancelled_at ? [0, 0, 0] : [0, row.cash_lyd, row.bank_lyd] })),
    ...daily.map(row => ({ row, section: 'يومي من الدرج', details: `${row.details}${category.has(row.category_id) ? ` (${category.get(row.category_id)})` : ''}`, sums: [row.amount_lyd, 0, 0] }))
  ].sort((a, b) => a.row.created_at < b.row.created_at ? 1 : -1);
  const log = `<div id="expense-log">${EXPORT_BUTTONS}<section class="card pos-panel"><div class="cash-totals three">${tile('يومية من الدرج', cents('daily'))}${tile('لوجستية', cents('logistics'))}${tile('الإيجارات', cents('rent'))}${tile('خدمات وصيانة', cents('services'))}${totals.salaries === null ? '' : tile('الرواتب والسلف المدفوعة', cents('salaries'))}${tile('المجموع', all)}</div><h2>تفاصيل المصاريف</h2><div class="table-wrap"><table><thead><tr>${['التاريخ', 'القسم', 'التفاصيل', 'الموظف', 'من الدرج (د.ل)', 'كاش الخزينة (د.ل)', 'البنك (د.ل)'].map(head => `<th>${head}</th>`).join('')}<th data-no-export></th></tr></thead><tbody>${list.map(({ row, section: name, details, sums }) => `<tr data-form><td><bdi>${dateTimeText(row.created_at)}</bdi></td><td>${name}</td><td>${escapeLiveText(details)}</td><td>${escapeLiveText(staffName(staff, row.created_by))}</td>${sums.map(value => `<td>${amount(value)}</td>`).join('')}<td>${manages && row.section && !row.cancelled_at ? `<button class="secondary-btn" data-cancel-expense="${row.id}">إلغاء</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8">لا توجد مصاريف في هذه المدة.</td></tr>'}</tbody></table></div>${totals.salaries === null ? '' : '<div class="subtle">تفاصيل الرواتب في شاشة الرواتب.</div>'}</section></div>`;
  screen.innerHTML = `${rentStart ? `<div class="hint">إيجار ${payrollMonthName(rentStart)} لم يُسجَّل بعد.</div>` : ''}${form}<section class="card pos-panel">${periodFields('expense', expensePage)}</section>${log}`;
  bindPeriod('expense', expensePage, today, reload);
  bindExport(document.getElementById('expense-log'), { title: 'مصاريف', lines: [receiptShopName(shop.name), periodText(expensePage)] });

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
    // What was just paid belongs to today, so show a period that has it.
    if (today < expensePage.from || today > expensePage.to) expensePage.period = 'month';
    sendSalesForm(save, 'record_shop_expense', { p_shop_id: shop.id, p_section: section, p_details: details, p_cash: fromCash / 100, p_bank: fromBank / 100, p_rent_from: section === 'rent' ? document.getElementById('expense-rent-from').value : null, p_rent_months: months, p_request_id: crypto.randomUUID() }, reload, () => `سُجّل المصروف وخرج من الخزينة ${moneyText(fromCash + fromBank)}.`);
  };
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('expense-screen')) window.alnoorPages['المصاريف']();
});
