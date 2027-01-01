// ---- Payroll (live, management) ----
Object.assign(SALES_ERRORS, {
  'salary not set': 'لا يوجد راتب لهذا الموظف في هذا الشهر. حدّد راتبه أولًا.',
  'invalid salary': 'اكتب الراتب الشهري، بمنزلتين عشريتين على الأكثر.',
  'invalid payroll month': 'هذا الشهر خارج المدة المسموحة.',
  'payroll details required': 'اكتب سبب الإضافة أو الخصم.'
});
const PAYROLL_KINDS = { bonus: 'إضافة', deduction: 'خصم', advance: 'سلفة', salary: 'دفعة راتب' };
const PAYROLL_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
let payrollState = { month: '', current: '', rows: [], people: [], shopOf: new Map(), selectedId: null };

const payrollMonthName = month => `${PAYROLL_MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const payrollMonthAdd = (month, add) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + add, 1)).toISOString().slice(0, 10);
const payrollLeft = cents => cents < 0 ? `أخذ زيادة ${moneyText(-cents)}` : cents ? `الباقي له ${moneyText(cents)}` : 'مسدّد';

window.renderLivePayroll = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>الرواتب</h1><p>راتب شهري ثابت مع إضافات وخصومات وسلف. الدفع من خزينة المحل.</p></div><div class="pos-toolbar"><select class="branch" id="payroll-month" aria-label="الشهر"></select></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid" id="payroll-screen"><section class="card pos-panel"><div class="subtle" id="payroll-count">جارٍ التحميل…</div><div class="customer-list" id="payroll-list"></div></section><section class="card pos-panel" id="payroll-panel"></section></div>`;
  const stale = () => request !== salesRequest || !document.getElementById('payroll-screen');
  try {
    const shops = salesShops();
    const [viewing, editing, paying] = await Promise.all(['payroll.view', 'payroll.edit', 'treasury.view'].map(code => shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: code })));
    if (stale()) return;
    if (!viewing.size) {
      document.getElementById('payroll-month').hidden = true;
      document.getElementById('payroll-screen').innerHTML = '<section class="card pos-panel"><div class="empty-cart">الرواتب متاحة لمدير المحل والإدارة.</div></section>';
      return;
    }
    const current = `${(await callSales('business_today', {})).slice(0, 7)}-01`;
    // A page left open past the end of a month moves on to the new one.
    const month = payrollState.month && payrollState.current === current ? payrollState.month : current;
    const [rows, people, memberships, balances] = await Promise.all([
      callSales('payroll_month', { p_shop_ids: [...viewing], p_month: month }),
      fetchAllRows(() => db.from('employee_profiles').select('user_id,full_name,active,shop_id,job').eq('company_id', window.AlnoorLiveContext.companyId).order('full_name').order('user_id')),
      fetchAllRows(() => db.from('shop_memberships').select('shop_id,user_id').eq('active', true).order('shop_id').order('user_id')),
      Promise.all([...paying].map(async shopId => [shopId, await callSales('treasury_balance', { p_shop_id: shopId })]))
    ]);
    if (stale()) return;
    Object.assign(payrollState, {
      month, current, viewing, editing, paying, people, balances: new Map(balances), shopOf: new Map(memberships.map(row => [row.user_id, row.shop_id])),
      rows: rows.map(row => {
        const sum = (...kinds) => row.entries.filter(entry => !entry.cancelled && kinds.includes(entry.kind)).reduce((total, entry) => total + toCents(entry.amount), 0);
        const opening = toCents(row.opening);
        const monthly = toCents(row.monthly || 0);
        const [bonus, deduction, paid] = [sum('bonus'), sum('deduction'), sum('advance', 'salary')];
        return { ...row, opening, monthly, bonus, deduction, paid, left: opening + monthly + bonus - deduction - paid, set: row.monthly !== null };
      })
    });
  } catch (error) {
    if (stale()) return;
    document.getElementById('payroll-count').textContent = 'تعذر تحميل الرواتب.';
    showSalesMessage(salesErrorText(error));
    return;
  }
  const picker = document.getElementById('payroll-month');
  picker.innerHTML = Array.from({ length: 13 }, (_, index) => payrollMonthAdd(payrollState.current, -index)).map(month => `<option value="${month}" ${month === payrollState.month ? 'selected' : ''}>${payrollMonthName(month)}</option>`).join('');
  picker.onchange = () => { payrollState.month = picker.value; window.renderLivePayroll(); };
  drawPayrollList();
  drawPayrollPanel();
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('payroll-list') && payrollState.viewing) { drawPayrollList(); drawPayrollPanel(); }
});

// Everyone with a salary, then active employees who have none yet.
function payrollPeople() {
  const branch = document.getElementById('branch').value;
  const paid = new Map(payrollState.rows.map(row => [row.user_id, row]));
  return payrollState.people.map(person => ({ ...person, row: paid.get(person.user_id), shop_id: paid.get(person.user_id)?.shop_id || person.shop_id || payrollState.shopOf.get(person.user_id) }))
    .filter(person => (person.row || (person.active && payrollState.editing.has(person.shop_id))) && (branch === 'all' || person.shop_id === branch))
    .sort((a, b) => Boolean(b.row) - Boolean(a.row));
}
const payrollShopName = id => window.AlnoorDemo.shops.find(shop => shop.id === id)?.name || '';

function drawPayrollList() {
  const people = payrollPeople();
  const rows = people.filter(person => person.row).map(person => person.row);
  const total = key => rows.reduce((sum, row) => sum + row[key], 0);
  const due = rows.reduce((sum, row) => sum + Math.max(0, row.left), 0);
  document.getElementById('payroll-count').textContent = people.length ? `رواتب الشهر ${moneyText(total('monthly'))} · دُفع ${moneyText(total('paid'))} · الباقي للموظفين ${moneyText(due)}` : 'لا يوجد موظفون هنا. أضفهم من شاشة الموظفين.';
  const list = document.getElementById('payroll-list');
  list.innerHTML = people.map(person => `<button class="customer-row ${person.user_id === payrollState.selectedId ? 'selected' : ''}" data-payroll-person="${person.user_id}"><span class="customer-row-info"><b>${escapeLiveText(person.full_name)}</b><small>${escapeLiveText([person.job, payrollShopName(person.shop_id)].filter(Boolean).join(' · '))}${person.active ? '' : ' · موقوف'}</small></span><span class="customer-due">${person.row ? payrollLeft(person.row.left) : 'بلا راتب'}</span></button>`).join('');
  list.querySelectorAll('[data-payroll-person]').forEach(button => button.onclick = () => { payrollState.selectedId = button.dataset.payrollPerson; showSalesMessage(); drawPayrollList(); drawPayrollPanel(); });
}

function drawPayrollPanel() {
  const panel = document.getElementById('payroll-panel');
  const person = payrollPeople().find(item => item.user_id === payrollState.selectedId);
  if (!person) { panel.innerHTML = '<div class="empty-cart">اختر موظفًا لعرض راتبه وسلفه.</div>'; return; }
  const { row } = person;
  const { month, current } = payrollState;
  const edits = payrollState.editing.has(person.shop_id);
  // One's own salary is set by management.
  const sets = edits && (isManagement() || person.user_id !== window.AlnoorLiveContext.userId);
  const balance = payrollState.paying.has(person.shop_id) ? payrollState.balances.get(person.shop_id) : null;
  const input = (id, label, placeholder = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" dir="ltr" placeholder="${placeholder}"></div>`;
  const tile = (label, cents) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(cents)}</b></div>`;
  const summary = row ? `<div class="cash-totals three">${row.opening ? tile(row.opening > 0 ? 'باقٍ من أشهر سابقة' : 'زيادة أخذها سابقًا', Math.abs(row.opening)) : ''}${tile('راتب الشهر', row.monthly)}${row.bonus ? tile('الإضافات', row.bonus) : ''}${row.deduction ? tile('الخصومات', row.deduction) : ''}${tile('المدفوع والسلف', row.paid)}${tile(row.left < 0 ? 'أخذ زيادة' : 'الباقي له', Math.abs(row.left))}</div>${row.left < 0 ? '<div class="subtle">الزيادة تُخصم تلقائيًا من راتب الشهر التالي.</div>' : ''}${row.next_month ? `<div class="subtle">من ${payrollMonthName(row.next_month)} يصبح الراتب ${moneyText(toCents(row.next_monthly))}.</div>` : ''}` : '<div class="hint">لم يُحدَّد راتب لهذا الموظف بعد.</div>';
  const payForm = row?.set && edits ? balance ? `<div class="return-box" data-form><h3>دفع من الخزينة</h3><div class="field"><label for="payroll-kind">النوع</label><select id="payroll-kind"><option value="advance">سلفة</option><option value="salary">دفعة راتب</option></select></div>${input('payroll-cash', `من الكاش (د.ل) · المتوفر ${moneyText(toCents(balance.cash))}`, '0')}${input('payroll-bank', `من البنك (د.ل) · المتوفر ${moneyText(toCents(balance.bank))}`, '0')}<div class="hint" id="payroll-summary" role="status"></div><button class="primary-btn" id="payroll-pay" disabled>تسجيل الدفع</button></div>` : '<div class="subtle">الدفع يحتاج صلاحية خزينة المحل.</div>' : '';
  const adjustForm = row?.set && sets ? `<div data-form><h3>إضافة أو خصم</h3><div class="field"><label for="payroll-adjust-kind">النوع</label><select id="payroll-adjust-kind"><option value="bonus">إضافة إلى الراتب</option><option value="deduction">خصم من الراتب</option></select></div>${input('payroll-adjust-amount', 'المبلغ (د.ل)')}<div class="field"><label for="payroll-adjust-details">السبب</label><input id="payroll-adjust-details" maxlength="500"></div><button class="secondary-btn" id="payroll-adjust-save">تسجيل</button></div>` : '';
  const shops = salesShops().filter(shop => payrollState.editing.has(shop.id));
  const starts = [-1, 0, 1].map(add => payrollMonthAdd(current, add));
  const salaryForm = sets && month === current ? `<div data-form><h3>${row ? 'تغيير الراتب' : 'تحديد الراتب'}</h3>${input('payroll-salary', 'الراتب الشهري (د.ل)')}<div class="field"><label for="payroll-from">ابتداءً من</label><select id="payroll-from">${starts.map(value => `<option value="${value}" ${value === current ? 'selected' : ''}>${payrollMonthName(value)}</option>`).join('')}</select></div><div class="field"><label for="payroll-shop">يُدفع من خزينة</label><select id="payroll-shop">${shops.map(shop => `<option value="${shop.id}" ${shop.id === person.shop_id ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div><div class="subtle">يُحسب الشهر كاملًا. لمن بدأ أو ترك خلال الشهر سجّل خصمًا، ولإيقاف الراتب اكتب 0.</div><button class="${row ? 'secondary' : 'primary'}-btn" id="payroll-salary-save">حفظ الراتب</button></div>` : '';
  const sides = entry => [['الكاش', entry.cash], ['البنك', entry.bank]].filter(([, value]) => toCents(value)).map(([label, value]) => `${label} ${moneyText(toCents(value))}`).join(' + ');
  const mayCancel = entry => edits && !entry.cancelled && (['bonus', 'deduction'].includes(entry.kind) ? sets : balance);
  const log = row?.entries.length ? `<div class="collection-log"><h3>حركات ${payrollMonthName(month)}</h3>${row.entries.map(entry => `<div class="collection-item" data-form><span>${PAYROLL_KINDS[entry.kind]}${entry.details ? ` · ${escapeLiveText(entry.details)}` : ''}${entry.cancelled ? ' · ملغاة' : ''}<small>${timeText(entry.created_at)} · ${escapeLiveText(staffName(new Map(payrollState.people.map(item => [item.user_id, item.full_name])), entry.created_by))}${sides(entry) ? ` · ${sides(entry)}` : ''}</small></span><span><b>${moneyText(toCents(entry.amount))}</b>${mayCancel(entry) ? ` <button class="secondary-btn" data-cancel-payroll="${entry.id}">إلغاء</button>` : ''}</span></div>`).join('')}</div>` : '';
  panel.innerHTML = `<div class="panel-head"><div><h2>${escapeLiveText(person.full_name)}</h2><span class="subtle">${escapeLiveText(payrollShopName(person.shop_id))} · ${payrollMonthName(month)}</span></div></div>${summary}${payForm}${log}${adjustForm}${salaryForm}`;

  const reload = () => window.renderLivePayroll();
  document.querySelectorAll('[data-cancel-payroll]').forEach(button => {
    let confirmed = false;
    button.onclick = () => {
      if (!confirmed) { confirmed = true; button.textContent = 'اضغط مرة أخرى للتأكيد'; return; }
      sendSalesForm(button, 'cancel_payroll_entry', { p_entry_id: button.dataset.cancelPayroll }, reload, () => 'أُلغيت الحركة. إن كانت دفعة فقد عاد مبلغها إلى الخزينة.');
    };
  });
  const adjust = document.getElementById('payroll-adjust-save');
  if (adjust) adjust.onclick = () => {
    const amount = readCents('payroll-adjust-amount');
    const kind = document.getElementById('payroll-adjust-kind').value;
    const details = document.getElementById('payroll-adjust-details').value.trim();
    if (!amount) return showSalesMessage(SALES_ERRORS['invalid payment']);
    if (!details) return showSalesMessage(SALES_ERRORS['payroll details required']);
    sendSalesForm(adjust, 'record_payroll_adjustment', { p_user_id: person.user_id, p_month: month, p_kind: kind, p_amount: amount / 100, p_details: details, p_request_id: crypto.randomUUID() }, reload, () => `${kind === 'bonus' ? 'سُجّلت إضافة' : 'سُجّل خصم'} بقيمة ${moneyText(amount)}.`);
  };
  const salary = document.getElementById('payroll-salary-save');
  if (salary) salary.onclick = () => {
    const typed = document.getElementById('payroll-salary').value.trim();
    const monthly = readCents('payroll-salary');
    const from = document.getElementById('payroll-from').value;
    if (!typed || monthly === null) return showSalesMessage(SALES_ERRORS['invalid salary']);
    sendSalesForm(salary, 'set_employee_salary', { p_user_id: person.user_id, p_shop_id: document.getElementById('payroll-shop').value, p_from_month: from, p_monthly: monthly / 100, p_request_id: crypto.randomUUID() }, reload, () => monthly ? `أصبح الراتب ${moneyText(monthly)} ابتداءً من ${payrollMonthName(from)}.` : `أُوقف الراتب ابتداءً من ${payrollMonthName(from)}.`);
  };
  const save = document.getElementById('payroll-pay');
  if (!save) return;
  let confirmed = false;
  const read = () => {
    const cash = readCents('payroll-cash');
    const bank = readCents('payroll-bank');
    if (cash === null || bank === null) return { problem: SALES_ERRORS['invalid amount'] };
    if (!(cash + bank)) return { problem: 'اكتب المبلغ الخارج من الكاش أو البنك أو من الاثنين معًا.' };
    if (cash > toCents(balance.cash)) return { problem: SALES_ERRORS['treasury cash too low'] };
    if (bank > toCents(balance.bank)) return { problem: SALES_ERRORS['treasury bank too low'] };
    return { cash, bank, after: row.left - cash - bank };
  };
  const update = () => {
    const { problem, cash, bank, after } = read();
    confirmed = false;
    save.textContent = 'تسجيل الدفع';
    save.disabled = Boolean(problem);
    document.getElementById('payroll-summary').textContent = problem || `يخرج من الخزينة ${moneyText(cash + bank)}. ${after < 0 ? `هذا أكثر من المستحق له بمقدار ${moneyText(-after)}، ويُخصم من الشهر التالي.` : `يبقى له ${moneyText(after)}.`}`;
  };
  document.getElementById('payroll-kind').onchange = event => {
    // A salary payment usually settles the month, so offer what is left in cash.
    if (event.target.value === 'salary' && row.left > 0 && !document.getElementById('payroll-cash').value && !document.getElementById('payroll-bank').value) document.getElementById('payroll-cash').value = formatCents(row.left);
    update();
  };
  ['payroll-cash', 'payroll-bank'].forEach(id => document.getElementById(id).addEventListener('input', update));
  save.onclick = () => {
    const { cash, bank, after } = read();
    if (after < 0 && !confirmed) { confirmed = true; save.textContent = 'تأكيد دفع الزيادة'; return; }
    sendSalesForm(save, 'record_payroll_payment', { p_user_id: person.user_id, p_month: month, p_kind: document.getElementById('payroll-kind').value, p_cash: cash / 100, p_bank: bank / 100, p_details: '', p_request_id: crypto.randomUUID() }, reload, () => `سُجّل الدفع وخرج من الخزينة ${moneyText(cash + bank)}.`);
  };
  update();
}
