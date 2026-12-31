// ---- Reports (live) ----
Object.assign(SALES_ERRORS, { 'invalid report': 'تحقق من الفترة: تاريخ البداية قبل النهاية أو يساويه.' });
let reportState = { profit: new Set(), period: 'week', from: '', to: '', chosen: new Set(), variants: [], shops: [], staff: new Map(), today: '' };

const reportDay = (day, add) => new Date(Date.parse(`${day}T00:00:00Z`) + add * 86400000).toISOString().slice(0, 10);
// The work week runs from Saturday to Thursday; on Friday it is the week that has just ended.
function reportPeriod(period, today) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const month = add => new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + add, 1)).toISOString().slice(0, 10);
  const saturday = reportDay(today, -((weekday + 1) % 7));
  return {
    today: [today, today], yesterday: [reportDay(today, -1), reportDay(today, -1)],
    week: [saturday, reportDay(saturday, 5)], last_week: [reportDay(saturday, -7), reportDay(saturday, -2)],
    month: [month(0), reportDay(month(1), -1)], last_month: [month(-1), reportDay(month(0), -1)],
    quarter: [month(-2), reportDay(month(1), -1)], year: [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`], last_year: [`${today.slice(0, 4) - 1}-01-01`, `${today.slice(0, 4) - 1}-12-31`]
  }[period];
}
const REPORT_PERIODS = { today: 'اليوم', yesterday: 'أمس', week: 'أسبوع العمل (السبت إلى الخميس)', last_week: 'أسبوع العمل الماضي', month: 'هذا الشهر', last_month: 'الشهر الماضي', quarter: 'آخر 3 أشهر', year: 'هذه السنة', last_year: 'السنة الماضية', custom: 'فترة مخصصة' };

window.renderLiveReports = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>التقارير</h1><p id="report-scope">المبيعات والمقبوضات والمصاريف حسب الفترة والمحل والصنف.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><div id="report-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  try {
    const shops = salesShops();
    const allowed = await shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'reports.view' });
    if (request !== salesRequest || !document.getElementById('report-screen')) return;
    if (!allowed.size) { document.getElementById('report-screen').innerHTML = '<section class="card pos-panel"><div class="empty-cart">لا تملك صلاحية عرض التقارير.</div></section>'; return; }
    const [products, variants, staff, today, profit] = await Promise.all([
      fetchAllRows(() => db.from('products').select('id,code,name').order('code').order('id')),
      fetchAllRows(() => db.from('product_variants').select('id,product_id,color_code,color_name').order('color_code').order('id')),
      loadStaff(),
      callSales('business_today', {}),
      menuCan('profit.view') ? shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'profit.view' }) : new Set()
    ]);
    if (request !== salesRequest || !document.getElementById('report-screen')) return;
    const names = new Map(products.map((row, index) => [row.id, { ...row, index }]));
    Object.assign(reportState, {
      staff, today, profit, shops: shops.filter(shop => allowed.has(shop.id)),
      variants: variants.filter(row => names.has(row.product_id)).map(row => { const product = names.get(row.product_id); return { id: row.id, index: product.index, label: reportItemName({ ...product, ...row }) }; }).sort((a, b) => a.index - b.index)
    });
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('report-screen')) return;
    document.getElementById('report-screen').innerHTML = '<section class="card pos-panel"><div class="subtle">تعذر تحميل التقارير.</div></section>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  drawReportForm();
  loadReport();
};

const reportItemName = item => `${item.code} · ${item.name} · ${item.color_code} ${item.color_name}`;

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('report-output')) loadReport();
});

function drawReportForm() {
  if (reportState.period !== 'custom') [reportState.from, reportState.to] = reportPeriod(reportState.period, reportState.today);
  const known = new Set(reportState.variants.map(row => row.id));
  reportState.chosen = new Set([...reportState.chosen].filter(id => known.has(id)));
  document.getElementById('report-screen').innerHTML = `<section class="card pos-panel"><div class="customer-form"><div class="field"><label for="live-report-period">الفترة</label><select id="live-report-period">${Object.entries(REPORT_PERIODS).map(([value, label]) => `<option value="${value}" ${value === reportState.period ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div class="field"><label for="live-report-from">من تاريخ</label><input id="live-report-from" type="date" value="${reportState.from}"></div><div class="field"><label for="live-report-to">إلى تاريخ</label><input id="live-report-to" type="date" value="${reportState.to}"></div></div><details id="report-items" ${reportState.chosen.size ? 'open' : ''}><summary id="report-items-title"></summary><div class="report-product-tools" style="margin-top:10px"><input id="live-report-search" type="search" aria-label="بحث في الأصناف" placeholder="ابحث بكود الصنف أو اسمه أو اللون"><button type="button" class="secondary-btn" id="report-items-all">تحديد الظاهر</button><button type="button" class="secondary-btn" id="report-items-clear">مسح التحديد</button></div><div class="report-product-list">${reportState.variants.map(row => `<label><input type="checkbox" value="${row.id}" ${reportState.chosen.has(row.id) ? 'checked' : ''}><span>${escapeLiveText(row.label)}</span></label>`).join('') || '<div class="subtle">لا توجد أصناف بعد.</div>'}</div></details></section><div id="report-output"></div>`;
  const rows = [...document.querySelectorAll('.report-product-list label')];
  const from = document.getElementById('live-report-from');
  const to = document.getElementById('live-report-to');
  const title = () => { document.getElementById('report-items-title').textContent = reportState.chosen.size ? `الأصناف المختارة: ${reportState.chosen.size}` : 'كل الأصناف (اضغط لاختيار صنف أو أكثر)'; };
  const choose = () => { reportState.chosen = new Set(rows.map(row => row.querySelector('input')).filter(input => input.checked).map(input => input.value)); title(); loadReport(); };
  title();
  document.getElementById('live-report-period').onchange = event => {
    reportState.period = event.target.value;
    if (reportState.period === 'custom') { from.focus(); return; }
    [from.value, to.value] = [reportState.from, reportState.to] = reportPeriod(reportState.period, reportState.today);
    loadReport();
  };
  for (const input of [from, to]) input.onchange = () => {
    Object.assign(reportState, { period: 'custom', from: from.value, to: to.value });
    document.getElementById('live-report-period').value = 'custom';
    loadReport();
  };
  document.getElementById('live-report-search').oninput = event => {
    const query = event.target.value.trim().toLowerCase();
    rows.forEach(row => { row.hidden = !row.textContent.toLowerCase().includes(query); });
  };
  rows.forEach(row => { row.querySelector('input').onchange = choose; });
  document.getElementById('report-items-all').onclick = () => { rows.forEach(row => { if (!row.hidden) row.querySelector('input').checked = true; }); choose(); };
  document.getElementById('report-items-clear').onclick = () => { rows.forEach(row => { row.querySelector('input').checked = false; }); choose(); };
}

async function loadReport() {
  const request = ++salesRequest;
  const output = document.getElementById('report-output');
  const branch = document.getElementById('branch').value;
  const shops = reportState.shops.filter(shop => branch === 'all' || shop.id === branch);
  document.getElementById('report-scope').textContent = `المحل: ${shops.length === 1 ? shops[0].name : shops.length ? `كل المحلات (${shops.length})` : '—'}. غيّره من القائمة أعلى الصفحة.`;
  showSalesMessage();
  if (!shops.length) { output.innerHTML = '<section class="card pos-panel"><div class="empty-cart">لا تملك صلاحية عرض تقارير هذا المحل.</div></section>'; return; }
  if (!reportState.from || !reportState.to || reportState.from > reportState.to) { output.innerHTML = ''; return showSalesMessage(SALES_ERRORS['invalid report']); }
  output.innerHTML = '<section class="card pos-panel"><div class="subtle">جارٍ حساب التقرير…</div></section>';
  try {
    const profitShops = reportState.chosen.size ? [] : shops.filter(shop => reportState.profit.has(shop.id));
    const [report, profit, spending, cuts, cardFees] = await Promise.all([callSales('sales_report', { p_shop_ids: shops.map(shop => shop.id), p_from: reportState.from, p_to: reportState.to, p_variant_ids: reportState.chosen.size ? [...reportState.chosen] : null }),
      profitShops.length ? callSales('profit_report', { p_shop_ids: profitShops.map(shop => shop.id), p_from: reportState.from, p_to: reportState.to }) : null,
      reportState.chosen.size ? null : callSales('expense_report', { p_shop_ids: shops.map(shop => shop.id), p_from: reportState.from, p_to: reportState.to }),
      callSales('cut_extra_report', { p_shop_ids: shops.map(shop => shop.id), p_from: reportState.from, p_to: reportState.to, p_variant_ids: reportState.chosen.size ? [...reportState.chosen] : null }),
      reportState.chosen.size ? [] : callSales('card_fee_report', { p_shop_ids: shops.map(shop => shop.id), p_from: reportState.from, p_to: reportState.to })]);
    if (request !== salesRequest || !output.isConnected) return;
    drawReport(output, report, shops, profit, profitShops, spending, cuts, cardFees);
  } catch (error) {
    if (request !== salesRequest || !output.isConnected) return;
    output.innerHTML = '<section class="card pos-panel"><button class="secondary-btn" id="report-retry">إعادة المحاولة</button></section>';
    document.getElementById('report-retry').onclick = loadReport;
    showSalesMessage(salesErrorText(error));
  }
}

function drawReport(output, report, shops, profit, profitShops, spending, cuts, cardFees) {
  // Every expense of a shop, whoever paid it: the drawer, the treasury and the salaries.
  const sections = [['daily', 'يومية من الدرج'], ['logistics', 'لوجستية'], ['rent', 'الإيجارات'], ['services', 'خدمات وصيانة'], ['salaries', 'الرواتب والسلف المدفوعة']];
  const spentBy = new Map((spending || []).map(row => [row.shop_id, row]));
  const spentOf = (list, keys = sections.map(([key]) => key)) => list.reduce((sum, shop) => sum + keys.reduce((part, key) => part + toCents(spentBy.get(shop.id)[key] || 0), 0), 0);
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`;
  const cutCost = list => list.reduce((sum, shop) => sum + toCents(cuts.shops.find(row => row.shop_id === shop.id)?.cost || 0), 0);
  const feeOf = list => list.reduce((sum, shop) => sum + toCents(cardFees.find(row => row.shop_id === shop.id)?.fee || 0), 0);
  const net = row => toCents(row.sold) - toCents(row.returned);
  const signed = cents => cents < 0 ? `<bdi dir="ltr">-${formatCents(-cents)}</bdi>` : formatCents(cents);
  const table = (title, heads, rows, empty) => `<section class="card pos-panel"><h2>${title}</h2><div class="table-wrap"><table><thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${heads.length}">${empty}</td></tr>`}</tbody></table></div></section>`;
  const person = userId => escapeLiveText(staffName(reportState.staff, userId));
  const quantity = (value, unit) => `${formatQuantity(toHundredths(value), unit)} ${INVENTORY_UNITS[unit]}`;
  const { sales } = report;
  const discount = toCents(sales.gross) - toCents(sales.sold);
  const whole = 'received' in report;
  const parts = [`<section class="card pos-panel"><div class="cash-totals three">${tile('صافي المبيعات', moneyText(net(sales)))}${tile('عدد الفواتير', sales.invoices)}${tile('الخصومات', moneyText(discount))}${tile('المرتجعات', moneyText(toCents(sales.returned)))}</div><div class="subtle">صافي المبيعات بعد الخصم والمرتجعات، ويشمل البيع على الحساب. المرتجع يُحسب في يوم إتمامه.</div></section>`];
  if (profit) {
    const [value, cost, unpriced] = ['value', 'cost', 'unpriced'].map(key => toCents(profit[key]));
    const spent = spentOf(profitShops);
    const noSalaries = profitShops.some(shop => spentBy.get(shop.id).salaries === null);
    const gain = row => toCents(row.value) - toCents(row.cost);
    const money = cents => `${signed(cents)} د.ل`;
    parts.push(`<section class="card pos-panel"><h2>الأرباح</h2><div class="cash-totals three">${tile('المبيعات', money(value))}${tile('سعر شرائها', money(cost))}${tile('الربح', money(value - cost))}${tile('المصاريف', money(spent))}${tile('كلفة زيادة القص', money(cutCost(profitShops)))}${tile('عمولة البطاقة', money(feeOf(profitShops)))}${tile('صافي الربح', money(value - cost - spent - cutCost(profitShops) - feeOf(profitShops)))}</div><div class="subtle">المصاريف تشمل الدرج والخزينة${noSalaries ? '، والرواتب غير محسوبة لأن حسابك لا يراها' : ' والرواتب والسلف'}، وتُحسب في يوم دفعها.</div>${unpriced ? `<div class="hint">مبيعات بقيمة ${money(unpriced)} لأصناف بلا سعر شراء، وهي غير داخلة في الربح. اكتب سعر شرائها من شاشة المخزون.</div>` : ''}</section>`);
    parts.push(table('ربح كل صنف', ['الصنف', 'الكمية', 'المبيعات', 'سعر الشراء', 'الربح (د.ل)'], profit.products.map(row => [escapeLiveText(`${row.code} · ${row.name}`), quantity(row.quantity, row.unit), signed(toCents(row.value)), ...(row.cost === null ? ['غير مسجّل', '—'] : [signed(toCents(row.cost)), signed(gain(row))])]), 'لا توجد مبيعات في هذه الفترة.'));
    if (profitShops.length > 1) parts.push(table('ربح كل محل', ['المحل', 'الربح (د.ل)', 'المصاريف', 'كلفة زيادة القص', 'عمولة البطاقة', 'صافي الربح'], profitShops.map(shop => { const row = profit.shops.find(item => item.shop_id === shop.id); return [escapeLiveText(receiptShopName(shop.name)), signed(gain(row)), formatCents(spentOf([shop])), formatCents(cutCost([shop])), formatCents(feeOf([shop])), signed(gain(row) - spentOf([shop]) - cutCost([shop]) - feeOf([shop]))]; }), ''));
  }
  if (whole) {
    const methods = Object.entries(PAYMENT_LABELS).map(([method, label]) => { const [received, deposited, returned, refunded, spent] = [report.received, report.deposited, report.deposits_returned, report.refunded, report.spent].map(part => toCents(part[method] || 0)); return [label, received, deposited - returned, refunded, spent, received + deposited - returned - refunded - spent]; });
    methods.push(['المجموع', ...[1, 2, 3, 4, 5].map(column => methods.reduce((sum, row) => sum + row[column], 0))]);
    parts.push(table('المال الداخل والخارج (د.ل)', ['الطريقة', 'مقبوض من الفواتير', 'إيداعات العملاء', 'مردود للزبائن', 'مصاريف الدرج', 'الباقي'], methods.map(([label, ...values]) => [label, ...values.map(signed)]), ''));
    const drawers = report.drawers;
    parts.push(`<section class="card pos-panel"><div class="cash-totals three">${tile('مستحق على الزبائن الآن', moneyText(toCents(report.owed)))}${tile('أرصدة العملاء عندنا الآن', moneyText(toCents(report.deposits_held)))}${tile('عجز الصناديق', moneyText(-toCents(drawers.short)))}${tile('زيادة الصناديق', moneyText(toCents(drawers.over)))}${toCents(report.transfers_in) ? tile('مقبوض من محلات أخرى', moneyText(toCents(report.transfers_in))) : ''}${toCents(report.transfers_out) ? tile('مدفوع لمحلات أخرى', moneyText(toCents(report.transfers_out))) : ''}</div><div class="subtle">العجز والزيادة من ${drawers.closed} إقفال في الفترة. المستحق والأرصدة هما الموجود الآن كله، مهما كانت الفترة. إيداعات العملاء بعد طرح ما أُرجع منها، وليست مبيعات. مصاريف الخزينة والرواتب ودفعات الموردين والمحلات الأخرى غير داخلة في الجدول أعلاه.</div></section>`);
  } else parts.push('<div class="hint">اخترت أصنافًا محددة، فتظهر مبيعاتها فقط. المقبوضات والمصاريف تخص المحل كله ولا تتبع صنفًا.</div>');
  parts.push(table('الأصناف', ['الصنف / اللون', 'المباع', 'المرتجع', 'صافي القيمة (د.ل)'], report.items.map(item => [escapeLiveText(reportItemName(item)), quantity(item.sold_qty, item.unit), Number(item.returned_qty) ? quantity(item.returned_qty, item.unit) : '—', signed(net(item))]), 'لا توجد مبيعات في هذه الفترة.'));
  // The bank's part of the card totals, borne by the shop.
  if (cardFees.length) {
    const row = list => { const card = list.reduce((sum, item) => sum + toCents(item.card), 0); const fee = list.reduce((sum, item) => sum + toCents(item.fee), 0); return [card, fee, card - fee].map(formatCents); };
    parts.push(table('عمولة البطاقة (د.ل)', ['المحل', 'إجمالي البطاقة', 'العمولة', 'الباقي للمحل'], [...cardFees.map(item => [escapeLiveText(receiptShopName(shops.find(shop => shop.id === item.shop_id).name)), ...row([item])]), ...(cardFees.length > 1 ? [['المجموع', ...row(cardFees)]] : [])], ''));
    parts.push('<div class="subtle">تُحسب عند إقفال الصندوق من إجمالي جهاز البطاقات.</div>');
  }
  // Length given above what was sold, at the cut.
  if (cuts.lines) {
    const metres = value => quantity(value, 'meter');
    const cutTable = (title, head, rows, name) => table(title, [head, 'مرات القص', 'المباع', 'الزيادة', ...(cuts.costs ? ['كلفتها (د.ل)'] : [])], rows.map(row => [name(row), row.lines, metres(row.sold), metres(row.extra), ...(cuts.costs ? [row.cost === null ? 'غير مسجّلة' : formatCents(toCents(row.cost))] : [])]), '');
    parts.push(`<section class="card pos-panel"><h2>زيادة القص</h2><div class="cash-totals three">${tile('مرات القص', cuts.lines)}${tile('أمتار الزيادة', metres(cuts.extra))}${cuts.costs ? tile('كلفتها بسعر الشراء', moneyText(toCents(cuts.cost))) : ''}</div><div class="subtle">أمتار خرجت من المخزون فوق المباع ولم يدفعها الزبون. تبقى محسوبة حتى لو أُرجعت البضاعة.${cuts.costs && Number(cuts.unpriced) ? ` منها ${metres(cuts.unpriced)} لأصناف بلا سعر شراء، فلا تدخل في الكلفة.` : ''}</div></section>`);
    parts.push(cutTable('زيادة القص حسب الصنف', 'الصنف', cuts.products, row => escapeLiveText(`${row.code} · ${row.name}`)));
    if (shops.length > 1) parts.push(cutTable('زيادة القص حسب المحل', 'المحل', cuts.shops, row => escapeLiveText(receiptShopName(shops.find(shop => shop.id === row.shop_id).name))));
    parts.push(cutTable('زيادة القص حسب الموظف', 'الموظف', cuts.sellers, row => person(row.user_id)));
  }
  if (shops.length > 1) parts.push(table('المحلات', ['المحل', 'الفواتير', 'صافي المبيعات (د.ل)'], shops.map(shop => { const row = report.shops.find(item => item.shop_id === shop.id) || { invoices: 0, sold: 0, returned: 0 }; return [escapeLiveText(shop.name), row.invoices, signed(net(row))]; }), ''));
  const collected = new Map((report.collectors || []).map(row => [row.user_id, toCents(row.total)]));
  const sellers = new Map(report.sellers.map(row => [row.user_id, row]));
  parts.push(table('الموظفون', ['الموظف', 'الفواتير', 'صافي مبيعاته (د.ل)', ...(whole ? ['ما قبضه (د.ل)'] : [])], [...new Set([...sellers.keys(), ...collected.keys()])].map(userId => { const row = sellers.get(userId) || { invoices: 0, sold: 0, returned: 0 }; return [person(userId), row.invoices, signed(net(row)), ...(whole ? [formatCents(collected.get(userId) || 0)] : [])]; }), 'لا توجد مبيعات في هذه الفترة.'));
  if (reportState.from !== reportState.to) parts.push(table('الأيام', ['اليوم', 'الفواتير', 'صافي المبيعات (د.ل)'], report.days.map(row => [`<bdi>${row.day}</bdi>`, row.invoices, signed(net(row))]), 'لا توجد مبيعات في هذه الفترة.'));
  if (spending) parts.push(table('كل المصاريف حسب القسم (د.ل)', ['القسم', ...(shops.length > 1 ? shops.map(shop => escapeLiveText(receiptShopName(shop.name))) : []), 'المجموع'], [...sections.filter(([key]) => key !== 'salaries' || spending.some(row => row.salaries !== null)).map(([key, label]) => [label, key]), ['المجموع']].map(([label, key]) => { const keys = key ? [key] : undefined; return [label, ...(shops.length > 1 ? shops.map(shop => formatCents(spentOf([shop], keys))) : []), formatCents(spentOf(shops, keys))]; }), ''));
  if (whole) parts.push(table('مصاريف الدرج حسب التصنيف', ['التصنيف', 'العدد', 'المجموع (د.ل)'], report.expenses.map(row => [row.category ? escapeLiveText(row.category) : 'بلا تصنيف', row.entries, formatCents(toCents(row.total))]), 'لا توجد مصاريف في هذه الفترة.'));
  output.innerHTML = `${EXPORT_BUTTONS}<div class="report-parts">${parts.join('')}</div>`;
  bindExport(output, { title: 'تقرير', lines: [shops.length === 1 ? receiptShopName(shops[0].name) : `كل المحلات (${shops.length})`, periodText(reportState), ...(whole ? [] : [`أصناف مختارة (${reportState.chosen.size})`])] });
}
