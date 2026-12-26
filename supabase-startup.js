const SUPABASE_URL = 'https://pbnyiljmscsjlbalgtte.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Kv63OlTBnH7XLxM_TboLsw_fmlSgHKz';
// The CDN build declares a global `supabase`, so the client needs a different name.
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

window.AlnoorSupabase = db;
let appStarted = false;

// Employee numbers sign in through an internal address that never receives mail.
const signInEmail = login => /^[0-9]{2,8}$/.test(login) ? `emp-${login}@staff.alnoor.invalid` : login;

function showAuthMessage(message, isError = true) {
  const output = document.getElementById('auth-message');
  output.textContent = message;
  output.style.color = isError ? '#9a3f45' : '#36754a';
}

async function loadCompanyData(user) {
  const membershipResult = await db
    .from('company_memberships')
    .select('company_id, role')
    .eq('user_id', user.id)
    .eq('active', true)
    .limit(1)
    .maybeSingle();
  if (membershipResult.error) throw membershipResult.error;
  const profileResult = await db.from('employee_profiles').select('company_id,full_name,active').eq('user_id', user.id).maybeSingle();
  if (profileResult.error) throw profileResult.error;
  const membership = membershipResult.data;
  const profile = profileResult.data;
  if (!membership && !profile) throw new Error('هذا الحساب غير مربوط بشركة النور بعد. اطلب من الإدارة تفعيل عضويتك.');
  if (!membership && !profile.active) throw new Error('هذا الحساب موقوف. راجع الإدارة.');

  const companyId = membership?.company_id || profile.company_id;
  const [shopsResult, warehousesResult] = await Promise.all([
    db.from('shops').select('id,name,city,warehouse_id,active').eq('company_id', companyId).order('name'),
    db.from('warehouses').select('id,name,city,active').eq('company_id', companyId).order('name')
  ]);
  if (shopsResult.error) throw shopsResult.error;
  if (warehousesResult.error) throw warehousesResult.error;
  if (!membership && !shopsResult.data.length) throw new Error('حسابك غير مرتبط بأي محل. راجع الإدارة.');

  const demo = window.AlnoorDemo;
  demo.shops.splice(0, demo.shops.length, ...shopsResult.data.map(shop => ({
    id: shop.id,
    name: shop.name,
    label: shop.name,
    city: shop.city,
    warehouseId: shop.warehouse_id,
    active: shop.active
  })));
  demo.warehouses.splice(0, demo.warehouses.length, ...warehousesResult.data.map(warehouse => ({
    id: warehouse.id,
    name: warehouse.name,
    city: warehouse.city || '',
    active: warehouse.active
  })));
  for (const key of Object.keys(demo.dashboard)) delete demo.dashboard[key];
  demo.dashboard.all = ['بيانات فروع النور من Supabase', '0', '0', '0'];
  for (const shop of demo.shops) demo.dashboard[shop.id] = [`${shop.name} — بيانات الفروع متصلة`, '0', '0', '0'];
  window.AlnoorLiveContext = { userId: user.id, companyId, role: membership?.role || 'employee', name: profile?.full_name || user.email };
}

function renderConnectedHome() {
  const page = document.querySelector('.page');
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active);
  const warehouses = window.AlnoorDemo.warehouses;
  const sharedCount = new Map();
  for (const shop of shops) sharedCount.set(shop.warehouseId, (sharedCount.get(shop.warehouseId) || 0) + 1);
  page.innerHTML = `<div class="heading"><div><h1 id="welcome">أهلًا بك في النور للأقمشة</h1><p id="shop-label">المحلات والمخازن متصلة بقاعدة البيانات</p></div><div class="date-pill">Supabase · اتصال ناجح</div></div><div class="stats"><article class="card stat"><div class="stat-head"><span>مبيعات اليوم</span></div><div class="stat-value" id="sales">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">تشمل البيع على الحساب، بعد خصم المرتجعات</div></article><article class="card stat"><div class="stat-head"><span>مقبوض اليوم نقدًا</span></div><div class="stat-value" id="cash">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">يشمل تحصيل الفواتير السابقة، بعد خصم المردود</div></article><article class="card stat"><div class="stat-head"><span>مقبوض اليوم بالبطاقة</span></div><div class="stat-value" id="card">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">يشمل تحصيل الفواتير السابقة، بعد خصم المردود</div></article><article class="card stat"><div class="stat-head"><span>المحلات المتصلة</span></div><div class="stat-value">${shops.length}</div><div class="stat-note">محلات الشركة الفعالة</div></article></div><section class="card panel"><div class="panel-head"><div><h2>محلات النور</h2><span class="subtle">مقروءة مباشرة من Supabase</span></div></div><div class="rows">${shops.map(shop => { const warehouse = warehouses.find(item => item.id === shop.warehouseId); return `<div class="branch-row"><div class="branch-symbol">⌂</div><div class="branch-info"><b>${shop.name}</b><small>${warehouse?.name || 'مخزن غير محدد'}${sharedCount.get(shop.warehouseId) > 1 ? ' · مخزن مشترك' : ''}</small></div><span class="status">متصل</span></div>`; }).join('') || '<div class="empty-cart">لا توجد محلات مفعلة</div>'}</div><div class="hint">العملاء والموظفون والمخزون والبيع والتحصيل والمرتجعات والتحويلات والصندوق والخزينة والموردون والتقارير متصلة بقاعدة Supabase. الرواتب ما زالت تجريبية؛ لا تستخدمها لتسجيل معاملات فعلية.</div></section>`;
  window.loadHomeTotals?.();
}

function showPrototypeNotice() {
  if (document.querySelector('.live-connection-notice')) return;
  const notice = document.createElement('div');
  notice.className = 'live-connection-notice';
  const context = window.AlnoorLiveContext;
  const roleName = { executive: 'مدير تنفيذي', accountant: 'محاسب الشركة', employee: 'موظف' }[context.role];
  document.getElementById('user-name').textContent = context.name;
  document.getElementById('user-role').textContent = roleName;
  document.getElementById('user-avatar').textContent = context.name.slice(0, 1);
  notice.innerHTML = `<div class="live-user"><b>${escapeLiveText(context.name)} · ${roleName}</b><button class="secondary-btn" id="sign-out">تسجيل الخروج</button></div><span></span>`;
  notice.querySelector('#sign-out').onclick = async () => { await db.auth.signOut({ scope: 'local' }); window.location.reload(); };
  notice.querySelector('span').textContent = 'المتصل بقاعدة البيانات: الدخول والمحلات والعملاء والموظفون وصلاحياتهم والأصناف والمخزون والبيع والفواتير والتحصيل والمرتجعات والتحويلات والصندوق والمصاريف والخزينة والموردون والتقارير. الرواتب وتعديل المحلات ما زالت تجريبية في هذا المتصفح؛ لا تسجل فيها معاملات فعلية.';
  document.querySelector('.main')?.prepend(notice);
}

const isWeakPin = pin => !/^[0-9]{6,12}$/.test(pin) || /^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin);

// Management knows the temporary code, so the employee replaces it before entering.
function showPinChange() {
  const form = document.getElementById('auth-form');
  document.getElementById('auth-title').textContent = 'اختر رمزك الخاص';
  document.getElementById('auth-hint').textContent = 'الرمز الحالي مؤقت. اختر رمزًا جديدًا لا يعرفه غيرك.';
  const field = (id, label) => `<label class="auth-field">${label}<input id="${id}" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" required></label>`;
  const change = document.createElement('form');
  change.innerHTML = `${field('pin-new', 'الرمز الجديد (6 إلى 12 رقمًا)')}${field('pin-repeat', 'أعد كتابة الرمز')}<button class="primary-btn" type="submit">حفظ والدخول</button><div class="auth-message" id="auth-message" role="status"></div>`;
  form.replaceWith(change);
  change.onsubmit = async event => {
    event.preventDefault();
    const pin = document.getElementById('pin-new').value;
    if (isWeakPin(pin)) return showAuthMessage('استخدم 6 إلى 12 رقمًا، وتجنب التكرار والتسلسل.');
    if (pin !== document.getElementById('pin-repeat').value) return showAuthMessage('الرمزان غير متطابقين.');
    const button = change.querySelector('button');
    button.disabled = true;
    const { data, error } = await db.auth.updateUser({ password: pin, data: { must_change_pin: false } });
    if (error) {
      button.disabled = false;
      return showAuthMessage(error.code === 'same_password' ? 'اختر رمزًا مختلفًا عن الرمز المؤقت.' : `تعذر حفظ الرمز: ${error.message}`);
    }
    try { await startApp(data.user); } catch (loadError) { button.disabled = false; showAuthMessage(loadError.message); }
  };
}

function signInErrorText(error) {
  if (error.code === 'email_not_confirmed') return 'البريد غير مؤكد. راجع الإدارة.';
  if (error.status === 429) return 'محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.';
  if (error.code === 'invalid_credentials' || error.status === 400) return 'الرقم أو الرمز غير صحيح. نسيت الرمز؟ اطلب من الإدارة إعادة ضبطه.';
  return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
}

async function startApp(user) {
  if (user.user_metadata?.must_change_pin) return showPinChange();
  await loadCompanyData(user);
  renderConnectedHome();
  document.body.classList.remove('auth-required');
  document.getElementById('auth-gate').hidden = true;
  showPrototypeNotice();
  if (!appStarted) {
    appStarted = true;
    const app = document.createElement('script');
    app.src = 'app.js';
    document.body.append(app);
  }
  showAuthMessage('تم الاتصال بحساب النور.', false);
}

document.getElementById('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.getElementById('auth-submit');
  button.disabled = true;
  showAuthMessage('جارٍ التحقق من الحساب…', false);
  const { data, error } = await db.auth.signInWithPassword({
    email: signInEmail(document.getElementById('auth-email').value.trim()),
    password: document.getElementById('auth-password').value
  });
  if (error) {
    showAuthMessage(signInErrorText(error));
    button.disabled = false;
    return;
  }
  try {
    await startApp(data.user);
  } catch (loadError) {
    await db.auth.signOut();
    document.body.classList.add('auth-required');
    showAuthMessage(loadError.message || 'تعذر تحميل بيانات الشركة.');
    button.disabled = false;
  }
});

async function restoreSession() {
  const { data: sessionData } = await db.auth.getSession();
  if (!sessionData.session) return;
  try {
    await startApp(sessionData.session.user);
  } catch (error) {
    await db.auth.signOut();
    showAuthMessage(error.message || 'تعذر تحميل بيانات الشركة.');
  }
}
restoreSession();

// ---- Customers (live) ----
const CUSTOMER_COLUMNS = 'id,shop_id,name,phone,area,payment_term_days,marketer_user_id,notes,archived_at,created_at';
const PAGE_SIZE = 1000;
let liveCustomerState = { rows: [], invoices: [], paidByInvoice: new Map(), employees: [], shopMembers: new Set(), writableShops: new Set(), filter: 'active', selectedId: null, posWorkspace: false };
let liveCustomerRequest = 0;

function escapeLiveText(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

// Money is summed in whole dirham-hundredths so repeated additions never drift.
const toCents = value => Math.round(Number(value) * 100);
const formatCents = cents => (cents / 100).toFixed(2);

function liveErrorText(error) {
  if (error?.code === '42501' || error?.code === 'PGRST116') return 'رفضت قاعدة البيانات الحفظ. تحقق من صلاحية إدارة العملاء، ومن أن المسوق المحدد ما زال موظفًا نشطًا في هذا المحل.';
  return error?.message || 'خطأ غير معروف';
}

// The API returns at most 1000 rows per request; balances need every row.
async function fetchAllRows(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

async function shopsAllowedBy(shops, rpcName, extra = {}) {
  const checks = await Promise.all(shops.map(shop => db.rpc(rpcName, { target_shop_id: shop.id, ...extra })));
  const failed = checks.find(check => check.error);
  if (failed) throw failed.error;
  return new Set(shops.filter((shop, index) => checks[index].data === true).map(shop => shop.id));
}

window.renderLiveCustomers = async function ({ posWorkspace = false } = {}) {
  const request = ++liveCustomerRequest;
  const page = document.querySelector('.page');
  const branch = document.getElementById('branch');
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && (branch.value === 'all' || shop.id === branch.value));
  liveCustomerState.posWorkspace = posWorkspace;
  page.innerHTML = `<div class="pos-head"><div><h1>العملاء</h1><p>سجلات محفوظة في Supabase ضمن المحلات المسموح بها</p></div><div class="profile-actions" id="live-customer-toolbar">${posWorkspace ? '<button class="secondary-btn" id="live-customer-pos">العودة لنقطة البيع</button><button class="secondary-btn" id="live-customer-home">الخلفية</button>' : '<button class="secondary-btn" id="live-customer-home">العودة للرئيسية</button>'}</div></div><div class="hint" id="live-customer-scope" hidden></div><div class="customer-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>دليل العملاء</h2><span class="subtle" id="live-customer-count">جارٍ تحميل السجلات…</span></div><div class="customer-filters"><button class="customer-filter" id="live-customers-active">النشطون</button><button class="customer-filter" id="live-customers-archived">المؤرشفون</button></div></div><input class="search" id="live-customer-search" aria-label="بحث في العملاء" placeholder="ابحث بالاسم أو الهاتف أو المنطقة أو المسوق"><div class="customer-list" id="live-customer-list"></div></section><section class="card pos-panel"><div class="panel-head"><h2 id="live-profile-name">ملف العميل</h2><div class="profile-actions" id="live-profile-actions"></div></div><div class="hint" id="live-customer-message" role="status" hidden></div><div id="live-customer-profile" class="subtle">اختر عميلًا لعرض ملفه.</div><div id="live-customer-form-wrap" style="display:none"></div></section></div>`;
  document.getElementById('live-customer-home').onclick = () => document.querySelector('[data-page="الرئيسية"]')?.click();
  document.getElementById('live-customer-pos')?.addEventListener('click', () => document.querySelector('[data-page="نقطة البيع"]')?.click());

  let loaded;
  try {
    const readable = await shopsAllowedBy(shops, 'user_has_shop_access');
    const shopIds = [...readable];
    if (shopIds.length) {
      const [writable, rows, invoices, payments, employees, members] = await Promise.all([
        shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'customer.manage' }),
        fetchAllRows(() => db.from('customers').select(CUSTOMER_COLUMNS).in('shop_id', shopIds).order('name').order('id')),
        fetchAllRows(() => db.from('invoices').select('id,invoice_number,customer_id,sale_date,total_lyd,returned_lyd,refunded_lyd').in('shop_id', shopIds).eq('state', 'posted').order('sale_date', { ascending: false }).order('id')),
        fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,amount_lyd').in('shop_id', shopIds).order('id')),
        fetchAllRows(() => db.from('employee_profiles').select('user_id,full_name,active').eq('company_id', window.AlnoorLiveContext.companyId).order('full_name').order('user_id')),
        fetchAllRows(() => db.from('shop_memberships').select('shop_id,user_id').in('shop_id', shopIds).eq('active', true).order('shop_id').order('user_id'))
      ]);
      loaded = { writable, rows, invoices, payments, employees, members, readable };
    } else {
      loaded = { readable };
    }
  } catch (error) {
    if (request !== liveCustomerRequest || !document.getElementById('live-customer-list')) return;
    document.getElementById('live-customer-count').textContent = 'تعذر تحميل بيانات العملاء.';
    document.getElementById('live-customer-list').innerHTML = `<div class="hint">${escapeLiveText(liveErrorText(error))}</div>`;
    return;
  }
  // The user may have changed page or branch while the request was running.
  if (request !== liveCustomerRequest || !document.getElementById('live-customer-list')) return;

  const blocked = shops.filter(shop => !loaded.readable.has(shop.id));
  if (blocked.length) {
    const scope = document.getElementById('live-customer-scope');
    scope.hidden = false;
    scope.textContent = `لا يملك حسابك صلاحية عرض عملاء: ${blocked.map(shop => shop.name).join('، ')}. الأرصدة المعروضة لا تشملها.`;
  }
  if (!loaded.readable.size) {
    document.getElementById('live-customer-count').textContent = 'لا توجد محلات متاحة لهذا الحساب.';
    return;
  }
  const paidByInvoice = new Map();
  for (const payment of loaded.payments) paidByInvoice.set(payment.invoice_id, (paidByInvoice.get(payment.invoice_id) || 0) + toCents(payment.amount_lyd));
  Object.assign(liveCustomerState, {
    rows: loaded.rows,
    invoices: loaded.invoices,
    paidByInvoice,
    employees: loaded.employees,
    shopMembers: new Set(loaded.members.map(member => `${member.shop_id}:${member.user_id}`)),
    writableShops: loaded.writable
  });

  const setFilter = filter => { liveCustomerState.filter = filter; drawLiveCustomerList(); };
  document.getElementById('live-customers-active').onclick = () => setFilter('active');
  document.getElementById('live-customers-archived').onclick = () => setFilter('archived');
  document.getElementById('live-customer-search').oninput = drawLiveCustomerList;
  if (loaded.writable.size) {
    document.getElementById('live-customer-toolbar').insertAdjacentHTML('afterbegin', '<button class="secondary-btn" id="live-customer-add">إضافة عميل</button>');
    document.getElementById('live-customer-add').onclick = () => showLiveCustomerForm();
  }
  const selected = loaded.rows.find(row => row.id === liveCustomerState.selectedId) || loaded.rows.find(row => matchesLiveFilter(row));
  liveCustomerState.selectedId = selected?.id || null;
  if (selected) drawLiveCustomerProfile(selected.id);
  else drawLiveCustomerList();
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('live-customer-list')) window.renderLiveCustomers({ posWorkspace: liveCustomerState.posWorkspace });
});

function matchesLiveFilter(customer) {
  return (liveCustomerState.filter === 'archived') === Boolean(customer.archived_at);
}

function liveMarketer(customer) {
  const employee = liveCustomerState.employees.find(row => row.user_id === customer.marketer_user_id);
  if (!customer.marketer_user_id) return { name: '', eligible: true };
  const eligible = Boolean(employee?.active) && liveCustomerState.shopMembers.has(`${customer.shop_id}:${customer.marketer_user_id}`);
  return { name: employee?.full_name || 'موظف غير معروف', eligible };
}

function liveCustomerTotals(customerId) {
  const invoices = liveCustomerState.invoices.filter(invoice => invoice.customer_id === customerId).map(invoice => {
    const total = toCents(invoice.total_lyd) - toCents(invoice.returned_lyd);
    const paid = (liveCustomerState.paidByInvoice.get(invoice.id) || 0) - toCents(invoice.refunded_lyd);
    return { ...invoice, total, paid, status: paid >= total ? 'مدفوعة' : paid ? 'مدفوعة جزئيًا' : 'مستحقة' };
  });
  const total = invoices.reduce((sum, invoice) => sum + invoice.total, 0);
  const paid = invoices.reduce((sum, invoice) => sum + invoice.paid, 0);
  return { invoices, total, paid, due: total - paid };
}

function showLiveMessage(text = '') {
  const message = document.getElementById('live-customer-message');
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
}

function drawLiveCustomerList() {
  const list = document.getElementById('live-customer-list');
  if (!list) return;
  document.getElementById('live-customers-active').classList.toggle('active', liveCustomerState.filter === 'active');
  document.getElementById('live-customers-archived').classList.toggle('active', liveCustomerState.filter === 'archived');
  const query = document.getElementById('live-customer-search').value.trim().toLowerCase();
  const rows = liveCustomerState.rows.filter(customer => matchesLiveFilter(customer) && `${customer.name} ${customer.phone || ''} ${customer.area || ''} ${liveMarketer(customer).name}`.toLowerCase().includes(query));
  document.getElementById('live-customer-count').textContent = `العدد: ${rows.length} · من بيانات Supabase`;
  list.innerHTML = rows.map(customer => {
    const marketer = liveMarketer(customer).name;
    return `<button class="customer-row ${customer.id === liveCustomerState.selectedId ? 'selected' : ''}" data-live-customer="${customer.id}"><span class="customer-avatar">${escapeLiveText(customer.name.slice(0, 1))}</span><span class="customer-row-info"><b>${escapeLiveText(customer.name)}</b><small>${escapeLiveText(customer.phone || 'بدون هاتف')} · ${escapeLiveText(customer.area || 'بدون منطقة')}${marketer ? ` · مسوق: ${escapeLiveText(marketer)}` : ''}</small></span><span class="customer-due">مستحق ${formatCents(liveCustomerTotals(customer.id).due)} د.ل</span></button>`;
  }).join('') || '<div class="empty-cart">لا توجد نتائج.</div>';
  list.querySelectorAll('[data-live-customer]').forEach(button => button.onclick = () => drawLiveCustomerProfile(button.dataset.liveCustomer));
}

function closeLiveCustomerForm() {
  const wrap = document.getElementById('live-customer-form-wrap');
  wrap.style.display = 'none';
  wrap.innerHTML = '';
  document.getElementById('live-customer-profile').style.display = '';
}

function drawLiveCustomerProfile(customerId) {
  const customer = liveCustomerState.rows.find(row => row.id === customerId);
  if (!customer || !document.getElementById('live-customer-profile')) return;
  liveCustomerState.selectedId = customerId;
  closeLiveCustomerForm();
  showLiveMessage();
  const shop = window.AlnoorDemo.shops.find(row => row.id === customer.shop_id);
  const marketer = liveMarketer(customer);
  const totals = liveCustomerTotals(customerId);
  const marketerText = marketer.name ? marketer.name + (marketer.eligible ? '' : ' (غير نشط في المحل)') : 'غير محدد';
  const termDays = Number(customer.payment_term_days);
  const detail = (label, value) => `<div><small>${label}</small><b>${escapeLiveText(value)}</b></div>`;
  document.getElementById('live-profile-name').textContent = customer.name;
  document.getElementById('live-customer-profile').innerHTML = `<div class="profile-details">${detail('المحل', shop?.name || '—')}${detail('الهاتف', customer.phone || '—')}${detail('المدينة / المنطقة', customer.area || '—')}${detail('المسوق المسؤول', marketerText)}${detail('شروط الدفع', termDays ? `${termDays} يوم` : 'الدفع عند البيع')}${detail('الحالة', customer.archived_at ? 'مؤرشف' : 'نشط')}${detail('عدد الفواتير المسجلة', totals.invoices.length)}${detail('إجمالي الفواتير', `${formatCents(totals.total)} د.ل`)}${detail('إجمالي المقبوض', `${formatCents(totals.paid)} د.ل`)}${detail('المستحق عليه', `${formatCents(totals.due)} د.ل`)}</div><div class="subtle">ملاحظات: ${escapeLiveText(customer.notes || 'لا توجد ملاحظات')}</div><div class="customer-history"><h3 style="font-size:13px">الفواتير</h3>${totals.invoices.map(invoice => `<div class="collection-item"><span>#${escapeLiveText(invoice.invoice_number)}<small>${escapeLiveText(invoice.sale_date)} · ${invoice.status}</small></span><b>${formatCents(invoice.total)} د.ل</b></div>`).join('') || '<div class="subtle">لا توجد فواتير في قاعدة البيانات. فواتير نقطة البيع التجريبية لا تظهر هنا.</div>'}</div>`;
  const canManage = liveCustomerState.writableShops.has(customer.shop_id);
  document.getElementById('live-profile-actions').innerHTML = canManage ? `<button class="secondary-btn" id="live-customer-edit">تعديل</button><button class="secondary-btn" id="live-customer-archive">${customer.archived_at ? 'إلغاء الأرشفة' : 'أرشفة'}</button>` : '<span class="subtle">عرض فقط</span>';
  if (canManage) {
    document.getElementById('live-customer-edit').onclick = () => showLiveCustomerForm(customer);
    document.getElementById('live-customer-archive').onclick = () => toggleLiveCustomerArchive(customer);
  }
  drawLiveCustomerList();
}

// The database only accepts a marketer who is an active member of the customer's shop.
function liveMarketerOptions(shopId, selectedId) {
  const eligible = liveCustomerState.employees.filter(employee => employee.active && liveCustomerState.shopMembers.has(`${shopId}:${employee.user_id}`));
  return `<option value="">غير محدد</option>${eligible.map(employee => `<option value="${employee.user_id}" ${employee.user_id === selectedId ? 'selected' : ''}>${escapeLiveText(employee.full_name)}</option>`).join('')}`;
}

function showLiveCustomerForm(customer = null) {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && liveCustomerState.writableShops.has(shop.id));
  if (!shops.length) return;
  const defaultShopId = customer?.shop_id || shops.find(shop => shop.id === document.getElementById('branch').value)?.id || (shops.length === 1 ? shops[0].id : '');
  const marketer = customer ? liveMarketer(customer) : { name: '', eligible: true };
  const wrap = document.getElementById('live-customer-form-wrap');
  const field = (id, label, value, attributes = '') => `<label for="${id}">${label}</label><input id="${id}" value="${escapeLiveText(value)}" ${attributes}>`;
  showLiveMessage();
  document.getElementById('live-profile-name').textContent = customer ? customer.name : 'عميل جديد';
  document.getElementById('live-profile-actions').innerHTML = '';
  document.getElementById('live-customer-profile').style.display = 'none';
  wrap.style.display = 'block';
  wrap.innerHTML = `<div class="hint">${customer ? 'تعديل بيانات العميل' : 'إضافة عميل إلى قاعدة البيانات'}</div><div class="customer-form"><div class="field"><label for="live-customer-shop">المحل</label><select id="live-customer-shop" ${customer ? 'disabled' : ''}>${defaultShopId ? '' : '<option value="">اختر المحل</option>'}${shops.map(shop => `<option value="${shop.id}" ${shop.id === defaultShopId ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div><div class="field">${field('live-customer-name', 'اسم العميل', customer?.name)}</div><div class="field">${field('live-customer-phone', 'رقم الهاتف', customer?.phone, 'type="tel" dir="ltr"')}</div><div class="field">${field('live-customer-area', 'المدينة / المنطقة', customer?.area)}</div><div class="field"><label for="live-customer-marketer">المسوق المسؤول / التاغ</label><select id="live-customer-marketer">${liveMarketerOptions(defaultShopId, customer?.marketer_user_id)}</select><small class="subtle">تظهر هنا ملفات الموظفين النشطين المرتبطين بهذا المحل فقط.</small></div><div class="field">${field('live-customer-terms', 'مدة الدفع بالأيام', Number(customer?.payment_term_days || 0), 'type="number" min="0" step="1"')}</div><div class="field wide">${field('live-customer-notes', 'ملاحظات', customer?.notes)}</div></div><div class="profile-actions"><button class="primary-btn" id="live-customer-save">حفظ العميل</button><button class="secondary-btn" id="live-customer-cancel">إلغاء</button></div>`;
  if (!marketer.eligible) showLiveMessage(`المسوق الحالي «${marketer.name}» لم يعد نشطًا في هذا المحل. اختر بديلًا، وإلا سيُحفظ العميل بلا مسوق.`);
  document.getElementById('live-customer-shop').onchange = event => {
    document.getElementById('live-customer-marketer').innerHTML = liveMarketerOptions(event.target.value, null);
  };
  document.getElementById('live-customer-cancel').onclick = () => {
    if (liveCustomerState.selectedId) return drawLiveCustomerProfile(liveCustomerState.selectedId);
    closeLiveCustomerForm();
    showLiveMessage();
    document.getElementById('live-profile-name').textContent = 'ملف العميل';
  };
  document.getElementById('live-customer-save').onclick = async event => {
    const text = id => document.getElementById(id).value.trim();
    const terms = Number(text('live-customer-terms') || 0);
    if (!text('live-customer-shop')) return showLiveMessage('اختر محل العميل.');
    if (!text('live-customer-name')) return showLiveMessage('أدخل اسم العميل.');
    if (!Number.isInteger(terms) || terms < 0 || terms > 3650) return showLiveMessage('أدخل مدة دفع صحيحة بالأيام (0 أو أكثر).');
    const values = { name: text('live-customer-name'), phone: text('live-customer-phone') || null, area: text('live-customer-area') || null, payment_term_days: terms, marketer_user_id: text('live-customer-marketer') || null, notes: text('live-customer-notes') || null };
    if (!customer) values.shop_id = text('live-customer-shop');
    await saveLiveCustomer(customer, values, event.currentTarget);
  };
  document.getElementById('live-customer-name').focus();
}

async function saveLiveCustomer(customer, values, button) {
  const request = liveCustomerRequest;
  button.disabled = true;
  const query = customer ? db.from('customers').update(values).eq('id', customer.id) : db.from('customers').insert(values);
  const { data, error } = await query.select(CUSTOMER_COLUMNS).single();
  // A reload or another page replaced this screen; it already shows, or will load, the saved row.
  if (request !== liveCustomerRequest || !button.isConnected) return;
  if (error) {
    button.disabled = false;
    showLiveMessage(`تعذر الحفظ: ${liveErrorText(error)}`);
    return;
  }
  liveCustomerState.rows = [...liveCustomerState.rows.filter(row => row.id !== data.id), data].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  liveCustomerState.filter = data.archived_at ? 'archived' : 'active';
  drawLiveCustomerProfile(data.id);
}

function toggleLiveCustomerArchive(customer) {
  return saveLiveCustomer(customer, { archived_at: customer.archived_at ? null : new Date().toISOString() }, document.getElementById('live-customer-archive'));
}
