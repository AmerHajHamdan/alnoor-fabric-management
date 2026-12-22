const SUPABASE_URL = 'https://pbnyiljmscsjlbalgtte.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Kv63OlTBnH7XLxM_TboLsw_fmlSgHKz';
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
window.AlnoorSupabase = supabase;
let appStarted = false;

function showAuthMessage(message, isError = true) {
  const output = document.getElementById('auth-message');
  output.textContent = message;
  output.style.color = isError ? '#9a3f45' : '#36754a';
}

async function loadCompanyData(user) {
  const membershipResult = await supabase.from('company_memberships').select('company_id, role').eq('user_id', user.id).eq('active', true).limit(1).maybeSingle();
  if (membershipResult.error) throw membershipResult.error;
  if (!membershipResult.data) throw new Error('هذا الحساب غير مربوط بشركة النور بعد. اطلب من الإدارة تفعيل عضويتك.');
  const companyId = membershipResult.data.company_id;
  const [shopsResult, warehousesResult] = await Promise.all([
    supabase.from('shops').select('id,name,city,warehouse_id,active').eq('company_id', companyId).order('name'),
    supabase.from('warehouses').select('id,name,city,active').eq('company_id', companyId).order('name')
  ]);
  if (shopsResult.error) throw shopsResult.error;
  if (warehousesResult.error) throw warehousesResult.error;
  const demo = window.AlnoorDemo;
  demo.shops.splice(0, demo.shops.length, ...shopsResult.data.map(shop => ({ id: shop.id, name: shop.name, label: shop.name, city: shop.city, warehouseId: shop.warehouse_id, active: shop.active })));
  demo.warehouses.splice(0, demo.warehouses.length, ...warehousesResult.data.map(warehouse => ({ id: warehouse.id, name: warehouse.name, city: warehouse.city || '', active: warehouse.active })));
  for (const key of Object.keys(demo.dashboard)) delete demo.dashboard[key];
  demo.dashboard.all = ['بيانات فروع النور من Supabase', '0', '0', '0'];
  for (const shop of demo.shops) demo.dashboard[shop.id] = [`${shop.name} — بيانات الفروع متصلة`, '0', '0', '0'];
  window.AlnoorLiveContext = { userId: user.id, companyId, role: membershipResult.data.role };
}

function renderConnectedHome() {
  const page = document.querySelector('.page');
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active);
  const warehouses = window.AlnoorDemo.warehouses;
  const sharedCount = new Map();
  for (const shop of shops) sharedCount.set(shop.warehouseId, (sharedCount.get(shop.warehouseId) || 0) + 1);
  page.innerHTML = `<div class="heading"><div><h1 id="welcome">أهلًا بك في النور للأقمشة</h1><p id="shop-label">المحلات والمخازن متصلة بقاعدة البيانات</p></div><div class="date-pill">Supabase · اتصال ناجح</div></div><div class="stats"><article class="card stat"><div class="stat-head"><span>مبيعات مسجلة</span></div><div class="stat-value" id="sales">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">لا توجد بيانات تشغيلية بعد</div></article><article class="card stat"><div class="stat-head"><span>مقبوضات نقدية</span></div><div class="stat-value" id="cash">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">بانتظار ربط الصندوق</div></article><article class="card stat"><div class="stat-head"><span>مبيعات بالبطاقة</span></div><div class="stat-value" id="card">0 <small style="font-size:12px">د.ل</small></div><div class="stat-note">بانتظار ربط الصندوق</div></article><article class="card stat"><div class="stat-head"><span>المحلات المتصلة</span></div><div class="stat-value">${shops.length}</div><div class="stat-note">محلات الشركة الفعالة</div></article></div><section class="card panel"><div class="panel-head"><div><h2>محلات النور</h2><span class="subtle">مقروءة مباشرة من Supabase</span></div></div><div class="rows">${shops.map(shop => { const warehouse = warehouses.find(item => item.id === shop.warehouseId); return `<div class="branch-row"><div class="branch-symbol">⌂</div><div class="branch-info"><b>${shop.name}</b><small>${warehouse?.name || 'مخزن غير محدد'}${sharedCount.get(shop.warehouseId) > 1 ? ' · مخزن مشترك' : ''}</small></div><span class="status">متصل</span></div>`; }).join('') || '<div class="empty-cart">لا توجد محلات مفعلة</div>'}</div><div class="hint">البيع والفواتير والعملاء والمخزون والصندوق لم تُربط عملياتها بعد. لا تستخدم صفحات النموذج لتسجيل معاملات حقيقية.</div></section>`;
}

function showPrototypeNotice() {
  if (document.querySelector('.live-connection-notice')) return;
  const notice = document.createElement('div');
  notice.className = 'live-connection-notice';
  notice.textContent = 'اتصال تسجيل الدخول والمحلات بقاعدة البيانات يعمل. بقية الشاشات ما زالت نموذجًا محليًا للمراجعة؛ لا تسجل مبيعات أو حركات فعلية فيها بعد.';
  document.querySelector('.main')?.prepend(notice);
}

async function startApp(user) {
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
  const { data, error } = await supabase.auth.signInWithPassword({ email: document.getElementById('auth-email').value.trim(), password: document.getElementById('auth-password').value });
  if (error) { showAuthMessage('تعذر تسجيل الدخول. تحقق من البريد وكلمة المرور.'); button.disabled = false; return; }
  try { await startApp(data.user); } catch (loadError) { await supabase.auth.signOut(); document.body.classList.add('auth-required'); showAuthMessage(loadError.message || 'تعذر تحميل بيانات الشركة.'); button.disabled = false; }
});

async function restoreSession() {
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return;
  try { await startApp(sessionData.session.user); } catch (error) { await supabase.auth.signOut(); showAuthMessage(error.message || 'تعذر تحميل بيانات الشركة.'); }
}
restoreSession();
