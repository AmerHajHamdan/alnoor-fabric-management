// ---- Change log and a copy of the data (live, management) ----
const LOG_KINDS = {
  prices: ['الأصناف والأسعار', ['product_categories.insert', 'product_categories.update', 'products.insert', 'products.update', 'product_variants.insert', 'product_variants.update', 'product_costs.update']],
  customers: ['العملاء والمسوقون', ['customers.insert', 'customers.update', 'customers.opening_balance', 'customers.import', 'customers.merge', 'customers.past_invoices', 'customers.past_invoice_deleted', 'customers.delete', 'suppliers.delete', 'marketers.update', 'invoices.update']],
  employees: ['الموظفون والصلاحيات', ['employee_profiles.insert', 'employee_profiles.update', 'employee_details.insert', 'employee_details.update', 'shop_memberships.insert', 'shop_memberships.update', 'employee.code_reset', 'employee.access_given']],
  shops: ['المحلات والإعدادات', ['shops.insert', 'shops.update', 'warehouses.insert', 'warehouses.update', 'shop_settings.insert', 'shop_settings.update', 'company_settings.insert', 'company_settings.update']],
  payments: ['طرق الدفع', ['customer_payments.method']],
  backup: ['نسخ البيانات', ['backup.download', 'past_sales.load']]
};
const LOG_TITLES = {
  'product_categories.insert': 'أُضيف تصنيف', 'product_categories.update': 'عُدّل تصنيف', 'products.insert': 'أُضيف صنف', 'products.update': 'عُدّل صنف', 'product_variants.insert': 'أُضيف لون', 'product_variants.update': 'عُدّل لون', 'product_costs.update': 'تغيّر سعر شراء',
  'customers.insert': 'أضاف موظف عميلًا', 'customers.update': 'عُدّل عميل', 'customers.opening_balance': 'تغيّر رصيد سابق', 'customers.past_invoices': 'نُقلت فواتير قديمة لعميل', 'customers.past_invoice_deleted': 'حُذفت فاتورة منقولة', 'customers.delete': 'حُذف عميل بلا حركات', 'suppliers.delete': 'حُذف مورد بلا حركات', 'customers.import': 'استُورد عملاء', 'customers.merge': 'دُمج عميلان', 'marketers.update': 'عُدّل مسوق', 'invoices.update': 'عُدّلت ملاحظة فاتورة',
  'employee_profiles.insert': 'أُضيف موظف', 'employee_profiles.update': 'عُدّل موظف', 'employee_details.insert': 'أُضيفت بيانات موظف', 'employee_details.update': 'عُدّلت بيانات موظف', 'shop_memberships.insert': 'رُبط موظف بمحل', 'shop_memberships.update': 'تغيّرت صلاحيات موظف', 'employee.code_reset': 'غُيّر رمز موظف', 'employee.access_given': 'أُعطي عامل دخولًا للبرنامج',
  'shops.insert': 'أُضيف محل', 'shops.update': 'عُدّل محل', 'warehouses.insert': 'أُضيف مخزن', 'warehouses.update': 'عُدّل مخزن', 'customer_payments.method': 'صُحّحت طريقة دفع', 'backup.download': 'نُزّلت نسخة من البيانات', 'past_sales.load': 'حُفظت المبيعات السابقة', 'shop_settings.insert': 'حُفظت إعدادات محل', 'shop_settings.update': 'عُدّلت إعدادات محل', 'company_settings.insert': 'حُفظت إعدادات البرنامج', 'company_settings.update': 'عُدّلت إعدادات البرنامج'
};
const LOG_FIELDS = {
  name: 'الاسم', full_name: 'الاسم', code: 'الكود', color_code: 'رقم اللون', color_name: 'اسم اللون', price_lyd: 'سعر البيع', cost_lyd: 'سعر الشراء', active: 'الحالة', category_id: 'التصنيف', shop_ids: 'يُباع في', image_path: 'الصورة', phone: 'الهاتف', area: 'المنطقة', city: 'المدينة',
  payment_term_days: 'أيام السداد', notes: 'الملاحظات', note: 'الملاحظة', tags: 'التاغ', marketer_id: 'المسوق', archived_at: 'الأرشفة', warehouse_id: 'المخزن', invoice_prefix: 'رمز الفواتير', supplied_by_shop_id: 'بضاعته تأتي من', own_stock_only: 'يرى مخزون محله فقط', cut_extra: 'زيادة القص', card_fee_rate: 'عمولة البطاقة', role: 'الدور', permission_overrides: 'الصلاحيات', amount: 'المبلغ', shop_id: 'المحل', previous_purchases_lyd: 'مشتريات سابقة',
  cashier_max_discount: 'أعلى خصم للكاشير', manager_max_discount: 'أعلى خصم للمدير', auto_sign_out_minutes: 'الخروج التلقائي', auto_sign_out_management: 'الخروج التلقائي للإدارة', hide_expected_cash: 'إخفاء فرق الصندوق عن الكاشير'
};
const LOG_PAGE = 200;
let logState = null;

function logValue(key, value) {
  const { names } = logState;
  if (key === 'shop_ids') return value ? value.map(id => names.get(id) || 'محل').join('، ') : 'كل المحلات';
  if (key.endsWith('_max_discount')) return value === null || value === undefined ? 'بلا حد' : `${Number(value)}%`;
  if (key === 'auto_sign_out_minutes') return value ? `${value} دقيقة` : 'لا يخرج وحده';
  if (value === null || value === undefined || value === '') return key === 'archived_at' ? 'نشط' : '—';
  if (key === 'active') return value ? 'نشط' : 'موقوف';
  if (['own_stock_only', 'auto_sign_out_management', 'hide_expected_cash'].includes(key)) return value ? 'نعم' : 'لا';
  if (key === 'cut_extra') return Number(value) ? `${toHundredths(value)} سم` : 'بلا';
  if (key === 'card_fee_rate') return `${Number(value)}%`;
  if (key === 'archived_at') return 'مؤرشف';
  if (key === 'image_path') return 'صورة';
  if (['price_lyd', 'cost_lyd', 'amount', 'previous_purchases_lyd'].includes(key)) return moneyText(toCents(value));
  if (key === 'category_id') return names.get(value) || 'تصنيف محذوف';
  if (['marketer_id', 'warehouse_id', 'shop_id', 'supplied_by_shop_id'].includes(key)) return names.get(value) || 'غير معروف';
  if (key === 'role') return EMPLOYEE_ROLES[value] || value;
  if (key === 'permission_overrides') return Object.entries(value).map(([code, allowed]) => `${allowed ? 'سماح' : 'منع'}: ${EMPLOYEE_PERMISSIONS[code] || code}`).join('، ') || 'حسب الدور';
  return String(value);
}

// One line for each change; colours changed together in the same way share it.
function logEntries(rows) {
  const { names } = logState;
  const entries = new Map();
  for (const row of rows) {
    const [before, after] = [row.before_data || {}, row.after_data || {}];
    const changes = row.event_type.endsWith('.update') || row.event_type === 'customers.opening_balance'
      ? Object.keys(LOG_FIELDS).filter(key => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)).map(key => `${LOG_FIELDS[key]}: ${logValue(key, before[key])} ← ${logValue(key, after[key])}`)
      : row.event_type === 'customers.import' ? [`جدد: ${after.added}، موجودون: ${after.skipped}، ديون: ${moneyText(toCents(after.owed || 0))}`]
      : row.event_type === 'customers.past_invoices' ? [`الفواتير: ${after.added}، المجموع: ${moneyText(toCents(after.total || 0))}، الباقي: ${moneyText(toCents(after.owed || 0))}`]
      : row.event_type === 'customers.past_invoice_deleted' ? [`${after.number}، المجموع: ${moneyText(toCents(after.total))}`]
      : row.event_type === 'customer_payments.method' ? [`${after.number}، ${moneyText(toCents(after.amount))}`, `${METHOD_LABELS[before.method]} ← ${METHOD_LABELS[after.method]}${after.closed ? '، بعد إقفال الصندوق' : ''}`]
      : row.event_type === 'customers.merge' ? [`الاسم الذي دُمج: ${after.merged_name}`]
      : row.event_type === 'past_sales.load' ? [`${after.rows} سطر، المجموع: ${moneyText(toCents(after.amount))}`]
      : row.event_type === 'customers.insert' ? [names.get(after.shop_id), after.phone && `الهاتف: ${after.phone}`].filter(Boolean)
      : row.event_type === 'shop_memberships.insert' ? [`${names.get(after.shop_id) || 'محل'}، ${logValue('role', after.role)}`]
      : row.event_type === 'product_variants.insert' ? [`سعر البيع: ${moneyText(toCents(after.price_lyd))}`] : [];
    const color = row.event_type.startsWith('product_variants');
    const subject = color || row.event_type === 'product_costs.update' ? names.get(after.product_id) : row.event_type === 'products.insert' || row.event_type === 'products.update' ? `${after.code} - ${after.name}` : ['backup.download', 'past_sales.load'].includes(row.event_type) ? '' : after.name || after.full_name || names.get(row.entity_id);
    const shop = row.event_type === 'shop_memberships.update' ? names.get(after.shop_id) : '';
    const key = color ? [row.created_at, row.event_type, after.product_id, changes.join()].join('|') : row.id;
    if (!entries.has(key)) entries.set(key, { type: row.event_type, at: row.created_at, actor: row.actor_id, subject: [subject, shop].filter(Boolean).join(' · '), changes, colors: [] });
    if (color) entries.get(key).colors.push(after.color_name);
  }
  for (const entry of entries.values()) entry.colors.sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true }));
  return [...entries.values()];
}

window.renderChangeLog = async function () {
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = `<div class="pos-head"><div><h1>سجل التغييرات</h1><p>من غيّر الأسعار والعملاء والصلاحيات والمحلات، ومتى. لا يمكن تعديل السجل أو حذفه.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><section class="card pos-panel"><div class="field"><label for="log-kind">ما الذي تريد رؤيته؟</label><select id="log-kind"><option value="">كل التغييرات</option>${Object.entries(LOG_KINDS).map(([key, [label]]) => `<option value="${key}">${label}</option>`).join('')}</select></div><div id="log-list" class="subtle">جارٍ التحميل…</div><button class="secondary-btn" id="log-more" hidden>عرض الأقدم</button></section>`;
  const { companyId } = window.AlnoorLiveContext;
  try {
    const [staff, products, customers, marketers, shops, warehouses, categories] = await Promise.all([
      loadStaff(),
      fetchAllRows(() => db.from('products').select('id,code,name').eq('company_id', companyId).order('id')),
      fetchAllRows(() => db.from('customers').select('id,name').order('id')),
      loadMarketers(),
      fetchAllRows(() => db.from('shops').select('id,name').eq('company_id', companyId).order('id')),
      fetchAllRows(() => db.from('warehouses').select('id,name').eq('company_id', companyId).order('id')),
      loadCategories()
    ]);
    if (request !== salesRequest) return;
    logState = { staff, rows: [], names: new Map([...staff, ...[...customers, ...marketers, ...warehouses, ...categories].map(row => [row.id, row.name]), ...shops.map(row => [row.id, receiptShopName(row.name)]), ...products.map(row => [row.id, `${row.code} - ${row.name}`])]) };
  } catch (error) {
    if (request !== salesRequest) return;
    document.getElementById('log-list').textContent = 'تعذر تحميل السجل.';
    showSalesMessage(salesErrorText(error));
    return;
  }
  const load = async () => {
    const mine = ++salesRequest;
    const more = document.getElementById('log-more');
    more.disabled = true;
    const kind = document.getElementById('log-kind').value;
    let query = db.from('audit_events').select('id,actor_id,event_type,entity_id,before_data,after_data,created_at').eq('company_id', companyId);
    if (kind) query = query.in('event_type', LOG_KINDS[kind][1]);
    const { data, error } = await query.order('created_at', { ascending: false }).order('id').range(logState.rows.length, logState.rows.length + LOG_PAGE - 1);
    if (mine !== salesRequest || !document.getElementById('log-list')) return;
    more.disabled = false;
    if (error) return showSalesMessage(salesErrorText(error));
    showSalesMessage();
    // A change made meanwhile shifts the pages by one.
    logState.rows.push(...data.filter(row => !logState.rows.some(old => old.id === row.id)));
    more.hidden = data.length < LOG_PAGE;
    document.getElementById('log-list').innerHTML = logEntries(logState.rows).map(entry => `<div class="collection-item log-item"><span><b>${LOG_TITLES[entry.type] || escapeLiveText(entry.type)}</b>${entry.subject ? `: ${escapeLiveText(entry.subject)}` : ''}${entry.colors.length ? ` · ${escapeLiveText(entry.colors.slice(0, 3).join('، '))}${entry.colors.length > 3 ? ` وغيرها (${entry.colors.length})` : ''}` : ''}${entry.changes.map(change => `<small>${escapeLiveText(change)}</small>`).join('')}<small>${dateTimeText(entry.at)} · ${escapeLiveText(staffName(logState.staff, entry.actor))}</small></span></div>`).join('') || '<div class="empty-cart">لا توجد تغييرات هنا بعد.</div>';
  };
  document.getElementById('log-kind').onchange = () => { logState.rows = []; load(); };
  document.getElementById('log-more').onclick = load;
  load();
};
const dateTimeText = value => new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Tripoli', dateStyle: 'short', timeStyle: 'short' });

// ---- A copy of the data ----
// Every table with its key, so nothing is skipped between pages. Passwords and pictures are not in tables and are not here.
const BACKUP_TABLES = {
  companies: 'id', shops: 'id', warehouses: 'id', shop_receipts: 'shop_id', company_memberships: 'user_id', employee_profiles: 'user_id', employee_details: 'user_id', shop_memberships: 'shop_id,user_id', employee_salaries: 'id', payroll_entries: 'id',
  product_categories: 'id', products: 'id', product_variants: 'id', product_costs: 'product_id', stock_levels: 'warehouse_id,variant_id', stock_movements: 'id', marketers: 'id', customers: 'id', invoices: 'id', invoice_lines: 'id', invoice_line_costs: 'invoice_line_id', customer_payments: 'id', customer_deposits: 'id',
  return_requests: 'id', return_lines: 'id', cash_sessions: 'id', cash_session_members: 'session_id,user_id', expense_categories: 'id', expenses: 'id', stock_transfers: 'id', stock_transfer_lines: 'id', intershop_cash_settlements: 'id',
  shop_settings: 'shop_id', suppliers: 'id', supplier_entries: 'id', shop_expenses: 'id', treasury_entries: 'id', audit_events: 'id'
};

// The first sheets are for reading; the rest hold every column, for rebuilding the system if it is ever lost.
function backupSheets(data, when) {
  const nameOf = table => { const names = new Map(data[table].map(row => [row.id, row.name])); return id => names.get(id) || ''; };
  const [shop, marketer, category, product] = [nameOf('shops'), nameOf('marketers'), nameOf('product_categories'), new Map(data.products.map(row => [row.id, row]))];
  const paid = new Map();
  for (const row of data.customer_payments) paid.set(row.invoice_id, (paid.get(row.invoice_id) || 0) + toCents(row.amount_lyd));
  const invoices = data.invoices.filter(row => row.state === 'posted').map(row => {
    const received = (paid.get(row.id) || 0) - toCents(row.refunded_lyd);
    return { ...row, received, due: toCents(row.total_lyd) - toCents(row.returned_lyd) - received };
  });
  const customers = new Map(data.customers.map(row => [row.id, { ...row, total: 0, due: 0, balance: 0 }]));
  for (const row of invoices) { const customer = customers.get(row.customer_id); if (customer) { customer.total += toCents(row.total_lyd) - toCents(row.returned_lyd); customer.due += row.due; } }
  for (const row of data.customer_deposits) customers.get(row.customer_id).balance += (row.kind === 'deposit' ? 1 : -1) * toCents(row.amount_lyd);
  const buyer = new Map(data.invoices.map(row => [row.id, customers.get(row.customer_id)]));
  for (const row of data.customer_payments) if (row.method === 'deposit') buyer.get(row.invoice_id).balance -= toCents(row.amount_lyd);
  for (const row of data.return_requests) if (row.refund_method === 'deposit' && row.state === 'completed') buyer.get(row.invoice_id).balance += toCents(row.refund_lyd);
  const costs = new Map(data.product_costs.map(row => [row.product_id, Number(row.cost_lyd)]));
  const stock = new Map(data.stock_levels.map(row => [`${row.warehouse_id}:${row.variant_id}`, Number(row.quantity)]));
  const colors = [...data.product_variants].sort((a, b) => product.get(a.product_id).code.localeCompare(product.get(b.product_id).code, 'en', { numeric: true }) || a.color_code.localeCompare(b.color_code, 'en', { numeric: true }));
  const readable = [
    ['العملاء والديون', ['الاسم', 'المحل', 'الهاتف', 'المنطقة', 'المسوق', 'التاغ', 'صافي الفواتير', 'الدين', 'رصيده عندنا', 'الحالة'], [...customers.values()].map(row => [row.name, shop(row.shop_id), row.phone, row.area, marketer(row.marketer_id), row.tags, row.total / 100, row.due / 100, row.balance / 100, row.archived_at ? 'مؤرشف' : 'نشط'])],
    ['الأصناف والكميات', ['كود الصنف', 'اسم الصنف', 'التصنيف', 'رقم اللون', 'اسم اللون', 'الوحدة', 'سعر البيع', 'سعر الشراء', ...data.warehouses.map(row => row.name)], colors.map(row => [product.get(row.product_id).code, product.get(row.product_id).name, category(product.get(row.product_id).category_id), row.color_code, row.color_name, INVENTORY_UNITS[row.unit], Number(row.price_lyd), costs.get(row.product_id) ?? '', ...data.warehouses.map(store => stock.get(`${store.id}:${row.id}`) || 0)])],
    ['الفواتير', ['الرقم', 'التاريخ', 'المحل', 'العميل', 'الإجمالي', 'المرتجع', 'المقبوض', 'المتبقي'], [...invoices].sort((a, b) => a.created_at < b.created_at ? 1 : -1).map(row => [invoiceName(row), row.sale_date, shop(row.shop_id), customers.get(row.customer_id)?.name || 'بيع مباشر', Number(row.total_lyd), Number(row.returned_lyd), row.received / 100, row.due / 100])]
  ].map(([name, heads, rows]) => ({ name, rows: [heads, ...rows.map(row => row.map(value => value ?? ''))], widths: heads.map((head, index) => index ? 16 : 28) }));
  const raw = Object.keys(BACKUP_TABLES).map(table => {
    const heads = [...new Set(data[table].flatMap(row => Object.keys(row)))];
    return { name: table, rows: [heads.length ? heads : ['—'], ...data[table].map(row => heads.map(head => { const value = row[head]; return value === null || value === undefined ? '' : typeof value === 'number' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value); }))], widths: (heads.length ? heads : ['—']).map(() => 18) };
  });
  return [...readable, { name: 'شرح', rows: [['نسخة من بيانات النور للأقمشة'], [`وقت التنزيل: ${when}`], ['الأوراق الثلاث الأولى للقراءة. الأوراق ذات الأسماء الإنجليزية هي كل جداول النظام، وتلزم لاسترجاع البيانات.'], ['لا تشمل صور الأصناف ولا كلمات المرور. احفظ الملف في مكان خاص، ففيه الديون والرواتب وأسعار الشراء.']], widths: [110] }, ...raw];
}

window.renderBackup = async function () {
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = '<div class="pos-head"><div><h1>نسخة من البيانات</h1><p>ملف Excel فيه كل ما سُجّل في النظام، تحفظه عندك.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><section class="card pos-panel" id="backup-panel"><p id="backup-last" class="subtle">جارٍ التحميل…</p><button class="primary-btn" id="backup-run">تنزيل نسخة الآن</button><ul class="receipt-help"><li>نزّلها بعد إقفال الصناديق، مرة في الأسبوع على الأقل.</li><li>في الملف الديون والرواتب وأسعار الشراء، فاحفظه في مكان خاص ولا ترسله لأحد.</li><li>لا تشمل النسخة صور الأصناف ولا كلمات المرور.</li></ul></section>';
  const last = async () => {
    const at = await lastBackup().catch(() => undefined);
    if (request === salesRequest && document.getElementById('backup-last')) document.getElementById('backup-last').textContent = at ? `آخر نسخة: ${dateTimeText(at)}` : at === null ? 'لم تُنزّل أي نسخة بعد.' : '';
  };
  last();
  const button = document.getElementById('backup-run');
  button.onclick = async () => {
    button.disabled = true;
    showSalesMessage();
    const data = {};
    try {
      const tables = Object.entries(BACKUP_TABLES);
      for (const [index, [table, keys]] of tables.entries()) {
        button.textContent = `جارٍ التجهيز… ${index + 1} من ${tables.length}`;
        data[table] = await fetchAllRows(() => keys.split(',').reduce((query, key) => query.order(key), db.from(table).select('*')));
        if (request !== salesRequest) return;
      }
      const when = dateTimeText(new Date());
      downloadWorkbook(`نسخة النور ${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Tripoli' })}`, backupSheets(data, when));
      showSalesMessage('نُزّلت النسخة. افتح الملف وتأكد منه، ثم احفظه خارج هذا الجهاز أيضًا.');
      // The file is already saved; failing to note the date must not look like a failed copy.
      await callSales('record_backup', {}).catch(() => {});
      await last();
    } catch (error) {
      if (request !== salesRequest) return;
      showSalesMessage(`لم تُنزّل النسخة. ${salesErrorText(error)}`);
    }
    if (request !== salesRequest) return;
    button.disabled = false;
    button.textContent = 'تنزيل نسخة الآن';
  };
};

// The time of the latest copy, or null when there is none.
async function lastBackup() {
  const { data, error } = await db.from('audit_events').select('created_at').eq('company_id', window.AlnoorLiveContext.companyId).eq('event_type', 'backup.download').order('created_at', { ascending: false }).limit(1);
  if (error) throw error;
  return data[0]?.created_at || null;
}
const BACKUP_DAYS = 7;

window.alnoorPages = { ...window.alnoorPages, 'سجل التغييرات': () => window.renderChangeLog(), 'نسخة من البيانات': () => window.renderBackup() };
