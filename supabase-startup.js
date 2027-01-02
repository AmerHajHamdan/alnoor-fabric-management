// The test copy has its own project and made-up data. Every other address uses the real one.
const TEST_COPY = window.location.hostname === 'test.nourtextiles.com';
const [SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY] = TEST_COPY
  ? ['https://lpjlhmwrlnnazbzbejgy.supabase.co', 'sb_publishable_wv4Ic9jKVS1DB9KJTFwHCw_zq-5S_hz']
  : ['https://pbnyiljmscsjlbalgtte.supabase.co', 'sb_publishable_Kv63OlTBnH7XLxM_TboLsw_fmlSgHKz'];
if (TEST_COPY) {
  document.title = 'نسخة تجريبية';
  document.body.classList.add('test-copy');
  // Saved on the same iPad as the real one, it keeps its own name, colour and icon.
  document.querySelector('meta[name="theme-color"]').content = '#0b5563';
  document.querySelector('meta[name="apple-mobile-web-app-title"]').content = 'النور تجريبي';
  document.querySelector('link[rel="manifest"]').href = 'app-test.webmanifest';
  document.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"]').forEach(link => { link.href = 'icon-test-180.png'; });
  document.querySelectorAll('.logo,.auth-brand b').forEach(name => { name.textContent = 'نسخة تجريبية'; });
}
// The CDN build declares a global `supabase`, so the client needs a different name.
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

window.AlnoorSupabase = db;
let appStarted = false;
// The last touch on this device and the minutes allowed without one; settings.js keeps it.
const IDLE_KEY = 'alnoor-idle';
function idleLeft() {
  try { const { minutes, at } = JSON.parse(localStorage.getItem(IDLE_KEY)); return at + minutes * 60000 - Date.now(); } catch { return Infinity; }
}
const DEFAULT_SETTINGS = { cashier_max_discount: null, manager_max_discount: null, auto_sign_out_minutes: 0, auto_sign_out_management: false, hide_expected_cash: false };
// Each shop has its own rules; the answer holds those of the shops this account works in.
async function loadShopSettings() {
  const { data, error } = await db.from('shop_settings').select(`shop_id,${Object.keys(DEFAULT_SETTINGS).join()}`);
  if (error) throw error;
  const settings = new Map(data.map(row => [row.shop_id, row]));
  if (window.AlnoorLiveContext) window.AlnoorLiveContext.settings = settings;
  return settings;
}
// The first requests leave before the later scripts have run; their answers wait for them.
const scriptsReady = new Promise(resolve => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', resolve, { once: true }) : resolve());

// The shops' date comes from the database, and is asked for again when the day changes.
let todayAnswer = {};
function businessToday() {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Tripoli' });
  if (todayAnswer.day !== day) {
    const answer = { day, date: db.rpc('business_today', {}).then(({ data, error }) => { if (error) throw error; return data; }) };
    answer.date.catch(() => { if (todayAnswer === answer) todayAnswer = {}; });
    todayAnswer = answer;
  }
  return todayAnswer.date;
}

// Management signs in with an email. An employee number goes through the server, which counts wrong codes.
async function signIn(login, password) {
  if (!/^[0-9]{2,8}$/.test(login)) return db.auth.signInWithPassword({ email: login, password });
  const { data, error } = await db.functions.invoke('employee-sign-in', { body: { code: login, pin: password } });
  if (error) return { error };
  if (!data.ok) return { error: { code: data.error === 'locked' ? 'locked' : 'invalid_credentials', minutes: data.minutes } };
  return db.auth.setSession(data);
}

function showAuthMessage(message, isError = true) {
  const output = document.getElementById('auth-message');
  output.textContent = message;
  output.style.color = isError ? '#9a3f45' : '#36754a';
}

// The server answered and this account may not enter. Any other failure keeps the session.
class AccountRefused extends Error {}

// Everything the first screen needs is asked for at once: each wait is a trip to the server and back.
async function loadCompanyData(user) {
  const [membershipResult, profileResult, shopsResult, warehousesResult, shopRolesResult, settings] = await Promise.all([
    db.from('company_memberships').select('company_id, role').eq('user_id', user.id).eq('active', true).limit(1).maybeSingle(),
    db.from('employee_profiles').select('company_id,full_name,active').eq('user_id', user.id).maybeSingle(),
    db.from('shops').select('id,name,city,warehouse_id,active,company_id').order('name'),
    db.from('warehouses').select('id,name,city,active,company_id').order('name'),
    db.from('shop_memberships').select('role,permission_overrides').eq('user_id', user.id).eq('active', true),
    // The database keeps the rules; without an answer the screens only miss the early hints.
    loadShopSettings().catch(() => new Map())
  ]);
  if (membershipResult.error) throw membershipResult.error;
  if (profileResult.error) throw profileResult.error;
  const membership = membershipResult.data;
  const profile = profileResult.data;
  if (!membership && !profile) throw new AccountRefused('هذا الحساب غير مربوط بشركة النور بعد. اطلب من الإدارة تفعيل عضويتك.');
  if (!membership && !profile.active) throw new AccountRefused('هذا الحساب موقوف. راجع الإدارة.');

  const companyId = membership?.company_id || profile.company_id;
  if (shopsResult.error) throw shopsResult.error;
  if (warehousesResult.error) throw warehousesResult.error;
  const [shops, warehouses] = [shopsResult, warehousesResult].map(result => result.data.filter(row => row.company_id === companyId));
  if (!membership && !shops.length) throw new AccountRefused('حسابك غير مرتبط بأي محل. راجع الإدارة.');

  await scriptsReady;
  const demo = window.AlnoorDemo;
  demo.shops.splice(0, demo.shops.length, ...shops.map(shop => ({
    id: shop.id,
    name: shop.name,
    label: receiptShopName(shop.name),
    city: shop.city,
    warehouseId: shop.warehouse_id,
    active: shop.active
  })));
  demo.warehouses.splice(0, demo.warehouses.length, ...warehouses.map(warehouse => ({
    id: warehouse.id,
    name: warehouse.name,
    city: warehouse.city || '',
    active: warehouse.active
  })));
  for (const key of Object.keys(demo.dashboard)) delete demo.dashboard[key];
  demo.dashboard.all = ['بيانات فروع النور من Supabase', '0', '0', '0'];
  for (const shop of demo.shops) demo.dashboard[shop.id] = [`${shop.name} — بيانات الفروع متصلة`, '0', '0', '0'];
  window.AlnoorLiveContext = { userId: user.id, companyId, role: membership?.role || 'employee', name: profile?.full_name || user.email, label: profile?.full_name || 'الإدارة', settings };
  loadMenuPermissions(shopRolesResult);
}

const isWeakPin = pin => !/^[0-9]{4,8}$/.test(pin) || /^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin);

// Management knows the temporary code, so the employee replaces it before entering.
function showPinChange() {
  const form = document.getElementById('auth-form');
  document.getElementById('auth-title').textContent = 'اختر رمزك الخاص';
  document.getElementById('auth-hint').textContent = 'الرمز الحالي مؤقت. اختر رمزًا جديدًا لا يعرفه غيرك.';
  const field = (id, label) => `<label class="auth-field">${label}<input id="${id}" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" required></label>`;
  const change = document.createElement('form');
  change.innerHTML = `${field('pin-new', 'الرمز الجديد (4 إلى 8 أرقام)')}${field('pin-repeat', 'أعد كتابة الرمز')}<button class="primary-btn" type="submit">حفظ والدخول</button><div class="auth-message" id="auth-message" role="status"></div>`;
  form.replaceWith(change);
  change.onsubmit = async event => {
    event.preventDefault();
    const pin = document.getElementById('pin-new').value;
    if (isWeakPin(pin)) return showAuthMessage('استخدم 4 إلى 8 أرقام، وتجنب التكرار والتسلسل.');
    if (pin !== document.getElementById('pin-repeat').value) return showAuthMessage('الرمزان غير متطابقين.');
    const button = change.querySelector('button');
    button.disabled = true;
    let user;
    try {
      await scriptsReady;
      const { data, error } = await db.auth.setSession(await callEmployeeFunction({ action: 'change_own_pin', pin }));
      if (error) throw error;
      user = data.user;
    } catch (error) {
      button.disabled = false;
      return showAuthMessage(`تعذر حفظ الرمز. ${error.message}`);
    }
    try { await startApp(user); } catch (loadError) { button.disabled = false; await showLoadFailure(loadError); }
  };
}

function signInErrorText(error) {
  if (error.code === 'email_not_confirmed') return 'البريد غير مؤكد. راجع الإدارة.';
  if (error.code === 'locked') return `أُوقف الدخول مؤقتًا بسبب محاولات خاطئة. حاول بعد ${error.minutes > 90 ? `${Math.ceil(error.minutes / 60)} ساعة` : `${error.minutes} دقيقة`}، أو اطلب من الإدارة رمزًا جديدًا.`;
  if (error.status === 429) return 'محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.';
  if (error.code === 'invalid_credentials' || error.status === 400) return 'الرقم أو الرمز غير صحيح. نسيت الرمز؟ اطلب من الإدارة إعادة ضبطه.';
  return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.';
}

// Only a refused account is signed out, and only on this device.
async function showLoadFailure(error) {
  document.body.classList.add('auth-required');
  if (error instanceof AccountRefused) {
    await db.auth.signOut({ scope: 'local' });
    return showAuthMessage(error.message);
  }
  showAuthMessage(`تعذر تحميل البيانات، وما زلت مسجّل الدخول. تحقق من الإنترنت ثم أعد المحاولة.${error?.code ? ` (${error.message})` : ''}`);
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'secondary-btn';
  retry.style.cssText = 'display:block;margin-top:10px';
  retry.textContent = 'إعادة المحاولة';
  // The library repeats a failed renewal's answer for a while; a fresh page asks the server again.
  const freshPage = error?.name === 'AuthRetryableFetchError';
  retry.onclick = () => freshPage && navigator.onLine ? window.location.reload() : restoreSession();
  document.getElementById('auth-message').append(retry);
}

async function startApp(user) {
  if (user.user_metadata?.must_change_pin) return showPinChange();
  businessToday().catch(() => {}); // Asked for early; the first screen reports a failure.
  await loadCompanyData(user);
  drawAccount();
  document.body.classList.remove('auth-required');
  document.getElementById('auth-gate').hidden = true;
  if (!appStarted) {
    appStarted = true;
    const app = document.createElement('script');
    app.src = 'app.js?v=68'; // Same number as in index.html; raise both on every publish.
    app.onload = () => window.openFirstPage();
    drawMenu();
    document.body.append(app);
  }
  watchIdle();
  showAuthMessage('تم الاتصال بحساب النور.', false);
}

document.getElementById('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.getElementById('auth-submit');
  button.disabled = true;
  showAuthMessage('جارٍ التحقق من الحساب…', false);
  const { data, error } = await signIn(document.getElementById('auth-email').value.trim(), document.getElementById('auth-password').value);
  if (error) {
    showAuthMessage(signInErrorText(error));
    button.disabled = false;
    return;
  }
  try {
    await startApp(data.user);
  } catch (loadError) {
    await showLoadFailure(loadError);
    button.disabled = false;
  }
});

async function restoreSession() {
  showAuthMessage('جارٍ تحميل البيانات…', false);
  try {
    // An expired session cannot be renewed offline; it stays saved and is reported as an error.
    const { data, error } = await db.auth.getSession();
    if (error?.name === 'AuthRetryableFetchError') throw error;
    // Left longer than allowed while the app was closed or asleep.
    if (data.session && idleLeft() <= 0 && navigator.onLine) {
      localStorage.removeItem(IDLE_KEY);
      await db.auth.signOut({ scope: 'local' });
      return showAuthMessage('');
    }
    if (!data.session) return showAuthMessage('');
    await startApp(data.session.user);
  } catch (error) {
    await showLoadFailure(error);
  }
}
restoreSession();

// ---- Customers (live) ----
const CUSTOMER_COLUMNS = 'id,shop_id,name,phone,area,payment_term_days,marketer_id,notes,archived_at,created_at,previous_purchases_lyd,tags,merged_into';
const PAGE_SIZE = 1000;
let liveCustomerState = { rows: [], totals: new Map(), deposits: new Map(), collectable: new Set(), payable: new Set(), marketers: [], writableShops: new Set(), filter: 'active', selectedId: null };
let liveCustomerRequest = 0;

function escapeLiveText(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

// Money is summed in whole dirham-hundredths so repeated additions never drift.
const toCents = value => Math.round(Number(value) * 100);
const formatCents = cents => (cents / 100).toFixed(2);

function liveErrorText(error) {
  if (error?.code === '42501' || error?.code === 'PGRST116') return 'رفضت قاعدة البيانات الحفظ. تحقق من صلاحية إدارة العملاء.';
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

window.renderLiveCustomers = async function () {
  const request = ++liveCustomerRequest;
  const page = document.querySelector('.page');
  const branch = document.getElementById('branch');
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && (branch.value === 'all' || shop.id === branch.value));
  page.innerHTML = `<div class="pos-head"><div><h1>العملاء</h1><p>ملفات الزبائن وديونهم</p></div><div class="profile-actions" id="live-customer-toolbar"></div></div><div class="hint" id="live-customer-scope" hidden></div><div class="customer-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>دليل العملاء</h2><span class="subtle" id="live-customer-count">جارٍ تحميل السجلات…</span></div><div class="customer-filters"><button class="customer-filter" id="live-customers-active">النشطون</button><button class="customer-filter" id="live-customers-archived">المؤرشفون</button></div></div><input class="search" id="live-customer-search" aria-label="بحث في العملاء" placeholder="ابحث بالاسم أو الهاتف أو المنطقة أو التاغ"><div class="customer-list" id="live-customer-list"></div></section><section class="card pos-panel"><div class="panel-head"><h2 id="live-profile-name">ملف العميل</h2><div class="profile-actions" id="live-profile-actions"></div></div><div class="hint" id="live-customer-message" role="status" hidden></div><div id="live-customer-profile" class="subtle">اختر عميلًا لعرض ملفه.</div><div id="live-customer-form-wrap" style="display:none"></div></section></div>`;

  let loaded;
  try {
    const readable = await shopsAllowedBy(shops, 'user_has_shop_access');
    const shopIds = [...readable];
    if (shopIds.length) {
      const [writable, rows, totals, deposits, marketers, collectable, payable, sellable] = await Promise.all([
        shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'customer.manage' }),
        fetchAllRows(() => db.from('customers').select(CUSTOMER_COLUMNS).in('shop_id', shopIds).order('name').order('id')),
        callSales('customer_totals', { p_shop_ids: shopIds }),
        loadDeposits(shopIds),
        loadMarketers(),
        ...['invoice.collect', 'return.approve', 'pos.sell'].map(code => shopsAllowedBy(shops.filter(shop => readable.has(shop.id)), 'user_has_shop_permission', { permission_code: code }))
      ]);
      loaded = { writable, rows, totals, deposits, marketers, collectable, payable, sellable, readable };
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
  Object.assign(liveCustomerState, {
    rows: loaded.rows.filter(row => !row.merged_into),
    totals: new Map(Object.entries(loaded.totals).map(([id, row]) => [id, { invoices: row.invoices, sales: row.sales, total: toCents(row.total), paid: toCents(row.paid), due: toCents(row.total) - toCents(row.paid) }])),
    deposits: loaded.deposits,
    collectable: loaded.collectable,
    payable: loaded.payable,
    marketers: loaded.marketers,
    writableShops: loaded.writable,
    // Whoever sells may add a customer and correct the name, phone and area.
    editableShops: new Set([...loaded.writable, ...loaded.sellable])
  });

  const setFilter = filter => { liveCustomerState.filter = filter; drawLiveCustomerList(); };
  document.getElementById('live-customers-active').onclick = () => setFilter('active');
  document.getElementById('live-customers-archived').onclick = () => setFilter('archived');
  document.getElementById('live-customer-search').oninput = drawLiveCustomerList;
  if (liveCustomerState.editableShops.size) {
    document.getElementById('live-customer-toolbar').insertAdjacentHTML('afterbegin', '<button class="primary-btn" id="live-customer-add">إضافة عميل</button>');
    document.getElementById('live-customer-add').onclick = () => showLiveCustomerForm();
  }
  document.getElementById('live-customer-toolbar').insertAdjacentHTML('beforeend', '<button class="secondary-btn" id="customers-marketers">المسوقون</button>');
  document.getElementById('customers-marketers').onclick = () => { marketerId = null; window.renderMarketers(); };
  if (isManagement()) {
    document.getElementById('live-customer-toolbar').insertAdjacentHTML('beforeend', '<button class="secondary-btn" id="customers-import">استيراد من أودو</button>');
    document.getElementById('customers-import').onclick = () => window.renderCustomerImport();
  }
  const selected = liveCustomerState.rows.find(row => row.id === liveCustomerState.selectedId) || liveCustomerState.rows.find(row => matchesLiveFilter(row));
  liveCustomerState.selectedId = selected?.id || null;
  if (selected) drawLiveCustomerProfile(selected.id);
  else drawLiveCustomerList();
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('live-customer-list')) window.renderLiveCustomers();
});

function matchesLiveFilter(customer) {
  return (liveCustomerState.filter === 'archived') === Boolean(customer.archived_at);
}

const loadMarketers = () => fetchAllRows(() => db.from('marketers').select('id,name,phone,active').eq('company_id', window.AlnoorLiveContext.companyId).order('name').order('id'));
const liveMarketer = customer => liveCustomerState.marketers.find(row => row.id === customer.marketer_id)?.name || '';

// Added up in the database for the whole list; one customer's own invoices and movements are read when the file is opened.
const liveCustomerTotals = customerId => liveCustomerState.totals.get(customerId) || { invoices: 0, sales: 0, total: 0, paid: 0, due: 0 };
async function loadCustomerHistory(customerId) {
  const [rows, deposits] = await Promise.all([
    fetchAllRows(() => db.from('invoices').select('id,kind,invoice_number,sale_date,subtotal_lyd,total_lyd,returned_lyd,refunded_lyd').eq('customer_id', customerId).eq('state', 'posted').order('sale_date', { ascending: false }).order('id')),
    fetchAllRows(() => db.from('customer_deposits').select('id,kind,amount_lyd,method,note,created_at').eq('customer_id', customerId).order('id'))
  ]);
  const payments = [], kept = [];
  // The address of a request has a limit, so the invoices are asked about in groups.
  await Promise.all(Array.from({ length: Math.ceil(rows.length / 100) }, async (_, group) => {
    const ids = rows.slice(group * 100, group * 100 + 100).map(row => row.id);
    const [paid, returns] = await Promise.all([
      fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,amount_lyd,method,created_at').in('invoice_id', ids).order('id')),
      fetchAllRows(() => db.from('return_requests').select('id,invoice_id,refund_lyd,approved_at').in('invoice_id', ids).eq('refund_method', 'deposit').eq('state', 'completed').gt('refund_lyd', 0).order('id'))
    ]);
    payments.push(...paid);
    kept.push(...returns);
  }));
  const paidByInvoice = new Map();
  for (const payment of payments) paidByInvoice.set(payment.invoice_id, (paidByInvoice.get(payment.invoice_id) || 0) + toCents(payment.amount_lyd));
  const invoices = rows.map(invoice => {
    const total = toCents(invoice.total_lyd) - toCents(invoice.returned_lyd);
    const paid = (paidByInvoice.get(invoice.id) || 0) - toCents(invoice.refunded_lyd);
    return { ...invoice, total, paid, status: paid >= total ? 'مدفوعة' : paid ? 'مدفوعة جزئيًا' : 'مستحقة' };
  });
  return { invoices, entries: depositEntries(rows, payments, deposits, kept) };
}

// Everything that moved a customer's balance, newest first: left, handed back, used on an invoice, or kept from a return.
function depositEntries(invoices, payments, deposits, kept) {
  const nameOf = new Map(invoices.map(invoice => [invoice.id, invoiceName(invoice)]));
  return [
    ...deposits.map(row => ({ id: row.id, at: row.created_at, cents: (row.kind === 'deposit' ? 1 : -1) * toCents(row.amount_lyd), label: `${row.kind === 'deposit' ? 'إيداع' : 'إرجاع للعميل'} ${PAYMENT_LABELS[row.method]}`, note: row.note })),
    ...payments.filter(row => row.method === 'deposit').map(row => ({ at: row.created_at, cents: -toCents(row.amount_lyd), label: `دفع ${nameOf.get(row.invoice_id)}` })),
    ...kept.map(row => ({ at: row.approved_at, cents: toCents(row.refund_lyd), label: `مرتجع ${nameOf.get(row.invoice_id)}` }))
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
const liveDeposit = customerId => liveCustomerState.deposits.get(customerId) || 0;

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
  const rows = liveCustomerState.rows.filter(customer => matchesLiveFilter(customer) && `${customer.name} ${customer.phone || ''} ${customer.area || ''} ${customer.tags || ''} ${liveMarketer(customer)}`.toLowerCase().includes(query));
  document.getElementById('live-customer-count').textContent = `العدد: ${rows.length}`;
  list.innerHTML = rows.map(customer => {
    const marketer = liveMarketer(customer);
    return `<button class="customer-row ${customer.id === liveCustomerState.selectedId ? 'selected' : ''}" data-live-customer="${customer.id}"><span class="customer-avatar">${escapeLiveText(customer.name.slice(0, 1))}</span><span class="customer-row-info"><b>${escapeLiveText(customer.name)}</b><small>${escapeLiveText(customer.phone || 'بدون هاتف')} · ${escapeLiveText(customer.area || 'بدون منطقة')}${customer.tags ? ` · ${escapeLiveText(customer.tags)}` : ''}${marketer ? ` · مسوق: ${escapeLiveText(marketer)}` : ''}</small></span><span class="customer-due">مستحق ${formatCents(liveCustomerTotals(customer.id).due)} د.ل${liveDeposit(customer.id) ? `<br><small>له رصيد ${formatCents(liveDeposit(customer.id))} د.ل</small>` : ''}</span></button>`;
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
  const marketerText = liveMarketer(customer) || 'بلا مسوق';
  const totals = liveCustomerTotals(customerId);
  const termDays = Number(customer.payment_term_days);
  const detail = (label, value) => `<div><small>${label}</small><b>${escapeLiveText(value)}</b></div>`;
  document.getElementById('live-profile-name').textContent = customer.name;
  document.getElementById('live-customer-profile').innerHTML = `<div class="profile-details">${detail('المحل', shop?.name || '—')}${detail('الهاتف', customer.phone || '—')}${detail('المدينة / المنطقة', customer.area || '—')}${customer.tags ? detail('التاغ', customer.tags) : ''}${detail('المسوق', marketerText)}${detail('شروط الدفع', termDays ? `${termDays} يوم` : 'الدفع عند البيع')}${detail('الحالة', customer.archived_at ? 'مؤرشف' : 'نشط')}${detail('عدد الفواتير المسجلة', totals.invoices)}${detail('إجمالي الفواتير', `${formatCents(totals.total)} د.ل`)}${detail('إجمالي المقبوض', `${formatCents(totals.paid)} د.ل`)}${detail('المستحق عليه', `${formatCents(totals.due)} د.ل`)}${toCents(customer.previous_purchases_lyd || 0) ? detail('مشترياته قبل النظام', `${formatCents(toCents(customer.previous_purchases_lyd))} د.ل`) : ''}</div><div class="subtle">ملاحظات: ${escapeLiveText(customer.notes || 'لا توجد ملاحظات')}</div><div class="customer-history" id="deposit-section"></div><div class="customer-history"><h3>الفواتير</h3><div id="customer-invoices" class="subtle">جارٍ التحميل…</div></div>`;
  const canManage = liveCustomerState.writableShops.has(customer.shop_id);
  if (isManagement() && !customer.archived_at) drawCustomerMerge(customer);
  document.getElementById('live-profile-actions').innerHTML = canManage ? `<button class="primary-btn" id="live-customer-edit">تعديل العميل</button><button class="secondary-btn" id="live-customer-archive">${customer.archived_at ? 'إلغاء الأرشفة' : 'أرشفة'}</button>${isManagement() ? '<button class="secondary-btn" id="live-customer-delete">حذف</button>' : ''}` : liveCustomerState.editableShops.has(customer.shop_id) && !customer.archived_at ? '<button class="primary-btn" id="live-customer-edit">تعديل العميل</button>' : '<span class="subtle">عرض فقط</span>';
  document.getElementById('live-customer-edit')?.addEventListener('click', () => showLiveCustomerForm(customer));
  document.getElementById('live-profile-actions').insertAdjacentHTML('afterbegin', '<button class="secondary-btn" id="live-customer-statement">كشف حساب</button>');
  document.getElementById('live-customer-statement').onclick = () => openStatement(customer, window.AlnoorDemo.shops.find(item => item.id === customer.shop_id));
  if (canManage) {
    document.getElementById('live-customer-archive').onclick = () => toggleLiveCustomerArchive(customer);
    document.getElementById('live-customer-delete')?.addEventListener('click', event => deleteLiveCustomer(customer, event.currentTarget));
  }
  drawLiveCustomerList();
  drawCustomerHistory(customer, totals.due);
}

// The invoices, the money left with the shop and the old debt, as soon as they arrive.
async function drawCustomerHistory(customer, due) {
  const list = document.getElementById('customer-invoices');
  let history;
  try { history = await loadCustomerHistory(customer.id); } catch (error) {
    if (!list.isConnected) return;
    list.innerHTML = `تعذر تحميل الفواتير. ${escapeLiveText(liveErrorText(error))} <button class="secondary-btn">إعادة المحاولة</button>`;
    list.querySelector('button').onclick = () => { list.textContent = 'جارٍ التحميل…'; drawCustomerHistory(customer, due); };
    return;
  }
  if (!list.isConnected) return;
  list.className = '';
  list.innerHTML = history.invoices.map(invoice => `<button type="button" class="collection-item open-invoice" data-open-invoice="${invoice.id}"><span>${escapeLiveText(invoiceName(invoice))}<small>${escapeLiveText(invoice.sale_date)} · ${invoice.status}</small></span><b>${formatCents(invoice.total)} د.ل</b></button>`).join('') || '<div class="subtle">لا توجد فواتير بعد.</div>';
  list.querySelectorAll('[data-open-invoice]').forEach(button => button.onclick = () => {
    Object.assign(invoiceState, { selectedId: button.dataset.openInvoice, filter: 'all', back: { invoiceId: button.dataset.openInvoice, customerId: customer.id } });
    openNavPage('الفواتير');
    showDetail(true);
  });
  drawCustomerDeposit(customer, due, history.entries);
  // Back from an invoice: the list stands where it was left.
  const last = invoiceState.back?.returning && invoiceState.back.customerId === customer.id ? invoiceState.back : null;
  if (last) {
    invoiceState.back = null;
    if (last.deleted) list.insertAdjacentHTML('afterbegin', `<div class="hint" role="status">${escapeLiveText(last.deleted)}</div>`);
    (list.querySelector(`[data-open-invoice="${last.invoiceId}"]`) || list.firstElementChild).scrollIntoView({ block: 'center' });
  }
  if (!isManagement()) return;
  list.parentElement.insertAdjacentHTML('afterend', `<details><summary>الدين السابق قبل هذا النظام</summary><div class="field"><label for="opening-amount">المبلغ الذي كان على العميل (د.ل)</label><input id="opening-amount" inputmode="decimal" dir="ltr" value="${formatCents(toCents(history.invoices.find(invoice => invoice.kind === 'opening')?.subtotal_lyd || 0))}"></div><button class="secondary-btn" id="opening-save">حفظ الدين السابق</button></details>`);
  document.getElementById('opening-save')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const amount = readCents('opening-amount');
    if (amount === null) return showLiveMessage(SALES_ERRORS['invalid opening balance']);
    button.disabled = true;
    try { await callSales('set_opening_balance', { p_customer_id: customer.id, p_amount: amount / 100 }); } catch (error) { if (button.isConnected) { button.disabled = false; showLiveMessage(salesErrorText(error)); } return; }
    if (!button.isConnected) return;
    await window.renderLiveCustomers();
    showLiveMessage('حُفظ الدين السابق.');
  });
}

// ---- One customer written twice ----
function drawCustomerMerge(customer) {
  const profile = document.getElementById('live-customer-profile');
  profile.insertAdjacentHTML('beforeend', `<details id="merge-section"><summary>دمج اسم مكرر مع هذا العميل</summary><div class="field"><label for="merge-search">ابحث عن الاسم الثاني في المحل نفسه</label><input id="merge-search" placeholder="الاسم أو الهاتف" autocomplete="off"></div><div class="customer-list" id="merge-results"></div><div id="merge-form"></div></details>`);
  const search = document.getElementById('merge-search');
  const results = document.getElementById('merge-results');
  const form = document.getElementById('merge-form');
  const others = liveCustomerState.rows.filter(row => row.shop_id === customer.shop_id && row.id !== customer.id && !row.archived_at);
  const line = row => `${row.phone || 'بدون هاتف'} · دين ${moneyText(liveCustomerTotals(row.id).due)}${liveDeposit(row.id) ? ` · رصيد ${moneyText(liveDeposit(row.id))}` : ''}`;
  const confirmMerge = other => {
    results.innerHTML = '';
    const pair = [customer, other];
    const sum = count => pair.reduce((total, row) => total + count(row), 0);
    const marketers = [...new Set(pair.map(liveMarketer).filter(Boolean))];
    form.className = 'return-box';
    form.innerHTML = `${pair.map(row => `<div class="collection-item"><span>${escapeLiveText(row.name)}<small><bdi>${escapeLiveText(line(row))}</bdi></small></span></div>`).join('')}<div class="field"><label for="merge-keep">الاسم الذي يبقى</label><select id="merge-keep">${pair.map(row => `<option value="${row.id}">${escapeLiveText(row.name)}${row.phone ? ` (${escapeLiveText(row.phone)})` : ''}</option>`).join('')}</select></div><div class="hint">بعد الدمج: الدين ${moneyText(sum(row => liveCustomerTotals(row.id).due))}، الرصيد ${moneyText(sum(row => liveDeposit(row.id)))}، الفواتير ${sum(row => liveCustomerTotals(row.id).sales)}، المشتريات السابقة ${moneyText(sum(row => toCents(row.previous_purchases_lyd || 0)))}.${marketers.length > 1 ? ' لكل اسم مسوق مختلف، ويبقى مسوق الاسم الذي يبقى.' : ''} لا يمكن التراجع عن الدمج من البرنامج.</div><div class="return-actions"><button class="primary-btn" id="merge-save">دمج الاسمين</button><button class="secondary-btn" id="merge-cancel">إلغاء</button></div>`;
    document.getElementById('merge-cancel').onclick = () => { form.className = ''; form.innerHTML = ''; search.value = ''; search.focus(); };
    document.getElementById('merge-save').onclick = async event => {
      const button = event.currentTarget;
      const keep = pair.find(row => row.id === document.getElementById('merge-keep').value);
      const gone = pair.find(row => row !== keep);
      button.disabled = true;
      showLiveMessage();
      try { await callSales('merge_customers', { p_keep_id: keep.id, p_remove_id: gone.id }); } catch (error) { if (button.isConnected) { button.disabled = false; showLiveMessage(salesErrorText(error)); } return; }
      if (!button.isConnected) return;
      Object.assign(liveCustomerState, { selectedId: keep.id, filter: 'active' });
      await window.renderLiveCustomers();
      showLiveMessage(`دُمج «${gone.name}» مع «${keep.name}».`);
    };
  };
  const list = () => {
    const query = search.value.trim().toLowerCase();
    form.className = ''; form.innerHTML = '';
    const found = query ? others.filter(row => `${row.name} ${row.phone || ''}`.toLowerCase().includes(query)).slice(0, 8) : [];
    results.innerHTML = found.map(row => `<button class="customer-row" data-merge="${row.id}"><span class="customer-row-info"><b>${escapeLiveText(row.name)}</b><small><bdi>${escapeLiveText(line(row))}</bdi></small></span></button>`).join('') || (query ? '<div class="empty-cart">لا توجد نتائج.</div>' : '');
    results.querySelectorAll('[data-merge]').forEach(button => button.onclick = () => confirmMerge(others.find(row => row.id === button.dataset.merge)));
  };
  search.oninput = list;
}

// ---- Money the customer left with the shop ----
function drawCustomerDeposit(customer, due, entries) {
  const section = document.getElementById('deposit-section');
  const balance = liveDeposit(customer.id);
  const mayTake = liveCustomerState.collectable.has(customer.shop_id) && !customer.archived_at;
  const mayReturn = balance > 0 && liveCustomerState.payable.has(customer.shop_id);
  if (!entries.length && !mayTake) return;
  section.innerHTML = `<h3>رصيد العميل عندنا: ${moneyText(balance)}</h3><div class="profile-actions" style="margin:10px 0">${mayTake ? '<button class="primary-btn" data-deposit="deposit">إيداع مبلغ</button>' : ''}${mayReturn ? '<button class="secondary-btn" data-deposit="withdrawal">إرجاع من الرصيد</button>' : ''}</div><div id="deposit-form"></div>${entries.slice(0, 50).map(entry => `<div class="collection-item"><span>${escapeLiveText(entry.label)}<small>${timeText(entry.at)}${entry.note ? ` · ${escapeLiveText(entry.note)}` : ''}</small></span><span><b>${entry.cents < 0 ? '−' : '+'} ${moneyText(Math.abs(entry.cents))}</b>${entry.id ? ` <button class="secondary-btn" data-deposit-print="${entry.id}">سند</button>` : ''}</span></div>`).join('')}`;
  section.querySelectorAll('[data-deposit]').forEach(button => button.onclick = () => showDepositForm(customer, button.dataset.deposit, balance, due));
  section.querySelectorAll('[data-deposit-print]').forEach(button => button.onclick = () => window.printReceipt(button, null, null, button.dataset.depositPrint));
}

function showDepositForm(customer, kind, balance, due) {
  const taking = kind === 'deposit';
  const box = document.getElementById('deposit-form');
  showLiveMessage();
  box.className = 'return-box';
  box.innerHTML = `<div data-form><h3>${taking ? 'إيداع مبلغ للعميل' : 'إرجاع مبلغ من رصيد العميل'}</h3><div class="field"><label for="deposit-amount">المبلغ (د.ل)</label><input id="deposit-amount" inputmode="decimal" dir="ltr"></div><div class="field"><label for="deposit-method">${taking ? 'طريقة الدفع' : 'طريقة الإرجاع'}</label><select id="deposit-method">${paymentOptions()}</select></div><div class="field"><label for="deposit-note">ملاحظة (اختياري)</label><input id="deposit-note" maxlength="300"></div>${taking && due > 0 ? `<div class="hint">على العميل دين ${moneyText(due)}. الإيداع لا يسدده وحده. لتسديده افتح الفاتورة وسجّل دفعة.</div>` : ''}<div class="hint" id="deposit-summary" role="status"></div><div class="return-actions"><button class="primary-btn" id="deposit-save">${taking ? 'تسجيل الإيداع' : 'تسجيل الإرجاع'}</button><button class="secondary-btn" id="deposit-cancel">إلغاء</button></div></div>`;
  const save = document.getElementById('deposit-save');
  const update = () => {
    const cents = readCents('deposit-amount');
    const problem = cents === null ? SALES_ERRORS['invalid amount'] : !cents ? 'اكتب المبلغ.' : !taking && cents > balance ? `المبلغ أكبر من رصيد العميل (${moneyText(balance)}).` : '';
    save.disabled = Boolean(problem);
    document.getElementById('deposit-summary').textContent = problem || `يصير رصيد العميل ${moneyText(balance + (taking ? cents : -cents))}.`;
  };
  document.getElementById('deposit-amount').oninput = update;
  document.getElementById('deposit-cancel').onclick = () => { box.className = ''; box.innerHTML = ''; };
  save.onclick = () => {
    const cents = readCents('deposit-amount');
    sendSalesForm(save, 'record_customer_deposit', { p_customer_id: customer.id, p_kind: kind, p_amount: cents / 100, p_method: document.getElementById('deposit-method').value, p_note: document.getElementById('deposit-note').value.trim(), p_request_id: crypto.randomUUID() },
      () => window.renderLiveCustomers(), () => taking ? `سُجّل إيداع ${moneyText(cents)} للعميل ${customer.name}. اطبع له السند من القائمة.` : `سُجّل إرجاع ${moneyText(cents)}. سلّم العميل المبلغ.`);
  };
  update();
  document.getElementById('deposit-amount').focus();
}

const liveMarketerOptions = selectedId => `<option value="">بلا مسوق</option>${liveCustomerState.marketers.filter(row => row.active || row.id === selectedId).map(row => `<option value="${row.id}" ${row.id === selectedId ? 'selected' : ''}>${escapeLiveText(row.name)}</option>`).join('')}`;

function showLiveCustomerForm(customer = null) {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && liveCustomerState.editableShops.has(shop.id));
  if (!shops.length) return;
  const defaultShopId = customer?.shop_id || shops.find(shop => shop.id === document.getElementById('branch').value)?.id || (shops.length === 1 ? shops[0].id : '');
  const wrap = document.getElementById('live-customer-form-wrap');
  const field = (id, label, value, attributes = '') => `<label for="${id}">${label}</label><input id="${id}" value="${escapeLiveText(value)}" ${attributes}>`;
  const newId = crypto.randomUUID(); // Saving again after a lost answer adds one customer.
  showLiveMessage();
  document.getElementById('live-profile-name').textContent = customer ? customer.name : 'عميل جديد';
  document.getElementById('live-profile-actions').innerHTML = '';
  document.getElementById('live-customer-profile').style.display = 'none';
  wrap.style.display = 'block';
  wrap.innerHTML = `<div class="hint">${customer ? 'تعديل بيانات العميل' : 'إضافة عميل إلى قاعدة البيانات'}</div><div class="customer-form"><div class="field"><label for="live-customer-shop">المحل</label><select id="live-customer-shop" ${customer ? 'disabled' : ''}>${defaultShopId ? '' : '<option value="">اختر المحل</option>'}${shops.map(shop => `<option value="${shop.id}" ${shop.id === defaultShopId ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div><div class="field">${field('live-customer-name', 'اسم العميل', customer?.name)}</div><div class="field">${field('live-customer-phone', 'رقم الهاتف', customer?.phone, 'type="tel" dir="ltr"')}</div><div class="field">${field('live-customer-area', 'المدينة / المنطقة', customer?.area)}</div><div class="field" ${customer ? 'data-managed' : ''}><label for="live-customer-marketer">المسوق</label><select id="live-customer-marketer">${liveMarketerOptions(customer?.marketer_id)}</select></div><div class="field" data-managed>${field('live-customer-terms', 'مدة الدفع بالأيام', Number(customer?.payment_term_days || 0), 'type="number" inputmode="numeric" min="0" step="1"')}</div><div class="field" data-managed>${field('live-customer-tags', 'التاغ (افصل بينها بفاصلة)', customer?.tags, 'maxlength="200"')}</div><div class="field wide" data-managed>${field('live-customer-notes', 'ملاحظات', customer?.notes)}</div></div><div class="profile-actions"><button class="primary-btn" id="live-customer-save">حفظ العميل</button><button class="secondary-btn" id="live-customer-cancel">إلغاء</button></div>`;
  // The other fields are for whoever manages the customers of the chosen shop.
  const shopField = document.getElementById('live-customer-shop');
  const managed = () => shopField.value ? liveCustomerState.writableShops.has(shopField.value) : liveCustomerState.writableShops.size > 0;
  shopField.onchange = () => wrap.querySelectorAll('[data-managed]').forEach(part => { part.hidden = !managed(); });
  shopField.onchange();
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
    if (!managed()) {
      const basics = { p_name: text('live-customer-name'), p_phone: text('live-customer-phone') || null, p_area: text('live-customer-area') || null };
      return saveCustomerBasics(customer?.id || newId, () => customer ? callSales('update_sale_customer', { p_customer_id: customer.id, ...basics }) : callSales('create_sale_customer', { p_shop_id: text('live-customer-shop'), p_customer_id: newId, ...basics, p_marketer_id: text('live-customer-marketer') || null }), event.currentTarget);
    }
    const values = { name: text('live-customer-name'), phone: text('live-customer-phone') || null, area: text('live-customer-area') || null, payment_term_days: terms, marketer_id: text('live-customer-marketer') || null, tags: text('live-customer-tags') || null, notes: text('live-customer-notes') || null };
    if (!customer) values.shop_id = text('live-customer-shop');
    await saveLiveCustomer(customer, values, event.currentTarget);
  };
  document.getElementById('live-customer-name').focus();
}

async function saveCustomerBasics(id, send, button) {
  button.disabled = true;
  showLiveMessage();
  try { await send(); } catch (error) {
    if (button.isConnected) { button.disabled = false; showLiveMessage(salesErrorText(error)); }
    return;
  }
  if (!button.isConnected) return;
  Object.assign(liveCustomerState, { selectedId: id, filter: 'active' });
  const search = document.getElementById('live-customer-search').value;
  await window.renderLiveCustomers();
  if (!document.getElementById('live-customer-search')) return;
  document.getElementById('live-customer-search').value = search;
  drawLiveCustomerList();
  showLiveMessage('حُفظ العميل.');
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

// Only a name that nothing was recorded on; the database refuses any other.
async function deleteLiveCustomer(customer, button) {
  if (!button.dataset.sure) { button.dataset.sure = '1'; button.textContent = 'اضغط مرة أخرى للحذف'; return; }
  const request = liveCustomerRequest;
  button.disabled = true;
  try {
    await callSales('delete_customer', { p_customer_id: customer.id });
  } catch (error) {
    if (request !== liveCustomerRequest || !button.isConnected) return;
    button.disabled = false;
    return showLiveMessage(salesErrorText(error));
  }
  if (request !== liveCustomerRequest) return;
  liveCustomerState.selectedId = null;
  await window.renderLiveCustomers();
  showLiveMessage(`حُذف العميل ${customer.name}.`);
}

function toggleLiveCustomerArchive(customer) {
  if (!customer.archived_at && liveDeposit(customer.id) > 0) return showLiveMessage(`للعميل رصيد ${moneyText(liveDeposit(customer.id))}. أرجعه له قبل الأرشفة.`);
  return saveLiveCustomer(customer, { archived_at: customer.archived_at ? null : new Date().toISOString() }, document.getElementById('live-customer-archive'));
}
