// ---- Shop treasury: cash and bank, apart from the daily drawer (live, management) ----
const TREASURY_KINDS = { session_close: 'إقفال الصندوق', deposit: 'إيداع', withdrawal: 'سحب', move: 'نقل بين الكاش والبنك', supplier_payment: 'دفعة لمورد', supplier_payment_cancelled: 'إلغاء دفعة مورد', payroll_payment: 'راتب أو سلفة', payroll_payment_cancelled: 'إلغاء راتب أو سلفة', shop_expense: 'مصروف', shop_expense_cancelled: 'إلغاء مصروف', card_fee: 'عمولة البطاقة', payment_method: 'تصحيح طريقة دفع' };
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

// What each choice of the list shows.
const TREASURY_FILTERS = {
  all: ['كل الحركات'], session: ['إقفال الصندوق', 'session_close', 'payment_method'], card_fee: ['عمولة البطاقة', 'card_fee'], manual: ['إيداع وسحب ونقل', 'deposit', 'withdrawal', 'move'],
  expenses: ['المصاريف', 'shop_expense', 'shop_expense_cancelled'], payroll: ['الرواتب والسلف', 'payroll_payment', 'payroll_payment_cancelled'], suppliers: ['الموردون', 'supplier_payment', 'supplier_payment_cancelled']
};
const treasuryPeriod = { period: 'month', from: '', to: '', kinds: 'all', account: 'all' };

window.renderLiveTreasury = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  const shop = salesShop();
  if (!shop) { document.querySelector('.page').innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>خزينة المحل</h1><p>كاش وبنك بالدينار، منفصلة عن درج الكاشير. تمتلئ عند إقفال الصندوق وتُدفع منها المصاريف والرواتب وفواتير الموردين.</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div id="treasury-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  let allowed, moves, balance, entries, staff, today;
  try {
    [allowed, moves] = await Promise.all(['treasury.view', 'treasury.manage'].map(code => mayInShop(shop.id, code)));
    if (allowed) {
      today = await businessToday();
      if (treasuryPeriod.period !== 'custom') [treasuryPeriod.from, treasuryPeriod.to] = reportPeriod(treasuryPeriod.period, today);
      [balance, entries, staff] = await Promise.all([
        callSales('treasury_balance', { p_shop_id: shop.id }),
        // Up to today, not only to the end of the period: the balances then are counted back from the balance now.
        fetchAllRows(() => db.from('treasury_entries').select('id,account,amount_lyd,kind,details,entry_date,created_by,created_at').eq('shop_id', shop.id).gte('entry_date', treasuryPeriod.from).order('created_at', { ascending: false }).order('id')),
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
  screen.innerHTML = `<section class="card pos-panel"><div class="cash-totals three">${tile('الكاش', cash)}${tile('البنك', bank)}${tile('الإجمالي', cash + bank)}</div>${moves ? `<div data-form><h3>تسجيل حركة</h3><div class="field"><label for="treasury-kind">نوع الحركة</label><select id="treasury-kind">${Object.entries(TREASURY_MOVES).map(([value, [label]]) => `<option value="${value}">${label}</option>`).join('')}</select></div><div class="field"><label for="treasury-amount">المبلغ (د.ل)</label><input id="treasury-amount" inputmode="decimal" dir="ltr"></div><div class="field"><label for="treasury-details">السبب</label><input id="treasury-details" maxlength="500" placeholder="مثال: رصيد البداية"></div><button class="primary-btn" id="treasury-save">تسجيل الحركة</button></div>` : '<div class="subtle">الإيداع والسحب والنقل للإدارة. المصاريف والرواتب تُدفع من شاشتيهما.</div>'}</section><section class="card pos-panel"><h2>كشف حركة الخزينة</h2>${periodFields('treasury', treasuryPeriod)}<div class="customer-form"><div class="field"><label for="treasury-kinds">الحركات</label><select id="treasury-kinds">${Object.entries(TREASURY_FILTERS).map(([key, [label]]) => `<option value="${key}" ${key === treasuryPeriod.kinds ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div class="field"><label for="treasury-account">الحساب</label><select id="treasury-account">${Object.entries({ all: 'الكاش والبنك', ...TREASURY_ACCOUNTS }).map(([key, label]) => `<option value="${key}" ${key === treasuryPeriod.account ? 'selected' : ''}>${label}</option>`).join('')}</select></div></div><div id="treasury-statement"></div></section>`;
  bindPeriod('treasury', treasuryPeriod, today, () => window.renderLiveTreasury());

  // Newest first, each with the balance of its account after it.
  const running = { cash, bank };
  const rows = entries.map(row => { const amount = toCents(row.amount_lyd); const after = running[row.account]; running[row.account] -= amount; return { ...row, amount, after }; });
  const inside = rows.filter(row => row.entry_date <= treasuryPeriod.to);
  const signed = cents => cents < 0 ? `<bdi dir="ltr">-${formatCents(-cents)}</bdi>` : formatCents(cents);
  const drawStatement = () => {
    const [name, ...kinds] = TREASURY_FILTERS[treasuryPeriod.kinds];
    const accounts = treasuryPeriod.account === 'all' ? ['cash', 'bank'] : [treasuryPeriod.account];
    const ofAccounts = inside.filter(row => accounts.includes(row.account));
    const shown = ofAccounts.filter(row => !kinds.length || kinds.includes(row.kind));
    const opening = accounts.reduce((sum, account) => sum + running[account], 0);
    const closing = opening + ofAccounts.reduce((sum, row) => sum + row.amount, 0);
    const total = sign => shown.reduce((sum, row) => sum + Math.max(0, sign * row.amount), 0);
    const balanceTile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${signed(value)} د.ل</b></div>`;
    const box = document.getElementById('treasury-statement');
    box.innerHTML = `<div class="cash-totals">${balanceTile('الرصيد أول المدة', opening)}${tile(kinds.length ? `دخل: ${name}` : 'دخل', total(1))}${tile(kinds.length ? `خرج: ${name}` : 'خرج', total(-1))}${balanceTile('الرصيد آخر المدة', closing)}</div>${EXPORT_BUTTONS}<section><h3>${kinds.length ? name : 'الحركات'} (${shown.length})</h3><div class="table-wrap"><table><thead><tr>${['التاريخ', 'الحركة', 'البيان', 'الموظف', 'الحساب', 'دخل (د.ل)', 'خرج (د.ل)', 'رصيد الحساب بعدها'].map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${shown.map(row => `<tr><td><bdi>${dateTimeText(row.created_at)}</bdi></td><td>${TREASURY_KINDS[row.kind]}</td><td>${row.details ? escapeLiveText(row.details) : '—'}</td><td>${escapeLiveText(staffName(staff, row.created_by))}</td><td>${TREASURY_ACCOUNTS[row.account]}</td><td>${row.amount > 0 ? formatCents(row.amount) : '—'}</td><td>${row.amount < 0 ? formatCents(-row.amount) : '—'}</td><td>${signed(row.after)}</td></tr>`).join('') || '<tr><td colspan="8">لا توجد حركات في هذه المدة.</td></tr>'}</tbody></table></div></section>`;
    bindExport(box, { title: 'خزينة المحل', lines: [receiptShopName(shop.name), periodText(treasuryPeriod), ...(kinds.length ? [name] : []), ...(accounts.length === 1 ? [TREASURY_ACCOUNTS[accounts[0]]] : [])] });
  };
  for (const [id, key] of [['treasury-kinds', 'kinds'], ['treasury-account', 'account']]) document.getElementById(id).onchange = event => { treasuryPeriod[key] = event.target.value; drawStatement(); };
  drawStatement();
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
