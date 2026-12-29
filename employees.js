// ---- Employees (live, management only) ----
const EMPLOYEE_ROLES = { cashier: 'كاشير / موظف', shop_manager: 'مدير محل', assistant_manager: 'مساعد مدير', accountant: 'محاسب' };
const EMPLOYEE_PERMISSIONS = {
  'pos.sell': 'البيع', 'sale.discount': 'الخصم وتغيير السعر عند البيع', 'invoice.collect': 'تحصيل الفواتير', 'invoice.edit': 'تعديل الفواتير', 'cash.open': 'فتح الصندوق', 'cash.close': 'إقفال الصندوق',
  'expense.create': 'تسجيل مصروف', 'expense.manage': 'إدارة المصاريف', 'customer.manage': 'إدارة العملاء',
  'inventory.transfer': 'تحويل المخزون', 'inventory.adjust': 'إدخال المخزون وجرده', 'return.request': 'إرجاع البضاعة', 'return.approve': 'رد رصيد العميل له', 'supplier.manage': 'إدارة الموردين', 'treasury.view': 'رؤية الخزينة ودفع المصاريف منها', 'treasury.manage': 'الإيداع والسحب من الخزينة والدفع للموردين',
  'reports.view': 'عرض التقارير', 'shop.settings': 'إعدادات المحل', 'profit.view': 'سعر الشراء والأرباح', 'payroll.view': 'عرض الرواتب', 'payroll.edit': 'تعديل الرواتب'
};
const EMPLOYEE_ERRORS = {
  weak_pin: 'الرمز ضعيف. استخدم 4 إلى 8 أرقام، وتجنب التكرار والتسلسل مثل 1111 أو 1234.',
  invalid_code: 'رقم الموظف يجب أن يكون من رقمين إلى 8 أرقام.',
  code_taken: 'رقم الموظف مستخدم. اختر رقمًا آخر.',
  forbidden: 'هذا الإجراء للإدارة فقط.',
  same_pin: 'اختر رمزًا مختلفًا عن الرمز المؤقت.'
};
let employeeState = { rows: [], memberships: [], selectedId: null };
let employeeRequest = 0;

async function callEmployeeFunction(body) {
  const { data, error } = await db.functions.invoke('manage-employee', { body });
  if (error) throw new Error('تعذر الوصول إلى خدمة حسابات الموظفين. تأكد من نشر الدالة manage-employee في Supabase.');
  if (!data?.ok) throw new Error(EMPLOYEE_ERRORS[data?.error] || data?.error || 'خطأ غير معروف');
  return data;
}

window.renderEmployees = async function () {
  const request = ++employeeRequest;
  const page = document.querySelector('.page');
  const context = window.AlnoorLiveContext;
  document.body.classList.remove('pos-workspace');
  if (context.role !== 'executive') {
    page.innerHTML = '<div class="pos-head"><div><h1>الموظفون</h1><p>إدارة الموظفين وصلاحياتهم متاحة للإدارة فقط.</p></div></div>';
    return;
  }
  page.innerHTML = '<div class="pos-head"><div><h1>الموظفون</h1><p>حسابات الدخول والمحلات والصلاحيات</p></div><div class="profile-actions"><button class="primary-btn" id="employee-add">إضافة موظف</button></div></div><div class="customer-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>قائمة الموظفين</h2><span class="subtle" id="employee-count">جارٍ التحميل…</span></div></div><div class="customer-list" id="employee-list"></div></section><section class="card pos-panel"><div class="panel-head"><h2 id="employee-title">ملف الموظف</h2></div><div class="hint" id="employee-message" role="status" hidden></div><div id="employee-panel" class="subtle">اختر موظفًا أو أضف موظفًا جديدًا.</div></section></div>';
  try {
    const [rows, memberships] = await Promise.all([
      fetchAllRows(() => db.from('employee_profiles').select('user_id,employee_code,full_name,active').eq('company_id', context.companyId).order('full_name').order('user_id')),
      fetchAllRows(() => db.from('shop_memberships').select('shop_id,user_id,role,active,permission_overrides').order('shop_id').order('user_id'))
    ]);
    if (request !== employeeRequest || !document.getElementById('employee-list')) return;
    Object.assign(employeeState, { rows, memberships });
  } catch (error) {
    if (request !== employeeRequest || !document.getElementById('employee-list')) return;
    document.getElementById('employee-count').textContent = 'تعذر تحميل الموظفين.';
    showEmployeeMessage(liveErrorText(error));
    return;
  }
  document.getElementById('employee-add').onclick = showEmployeeForm;
  drawEmployeeList();
  if (employeeState.rows.some(row => row.user_id === employeeState.selectedId)) drawEmployeeProfile(employeeState.selectedId);
};

function showEmployeeMessage(text = '') {
  const message = document.getElementById('employee-message');
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
}

function employeeMemberships(userId) {
  return employeeState.memberships.filter(row => row.user_id === userId);
}

function drawEmployeeList() {
  const shopName = id => window.AlnoorDemo.shops.find(shop => shop.id === id)?.name || 'محل غير معروف';
  document.getElementById('employee-count').textContent = `العدد: ${employeeState.rows.length}`;
  const list = document.getElementById('employee-list');
  list.innerHTML = employeeState.rows.map(employee => {
    const places = employeeMemberships(employee.user_id).filter(row => row.active).map(row => `${shopName(row.shop_id)} (${EMPLOYEE_ROLES[row.role] || row.role})`).join('، ');
    return `<button class="customer-row ${employee.user_id === employeeState.selectedId ? 'selected' : ''}" data-employee="${employee.user_id}"><span class="customer-avatar">${escapeLiveText(employee.full_name.slice(0, 1))}</span><span class="customer-row-info"><b>${escapeLiveText(employee.full_name)}</b><small>رقم ${escapeLiveText(employee.employee_code)} · ${escapeLiveText(places || 'بلا محل')}</small></span><span class="status ${employee.active ? '' : 'due'}">${employee.active ? 'نشط' : 'موقوف'}</span></button>`;
  }).join('') || '<div class="empty-cart">لا يوجد موظفون بعد.</div>';
  list.querySelectorAll('[data-employee]').forEach(button => button.onclick = () => drawEmployeeProfile(button.dataset.employee));
}

const roleOptions = selected => Object.entries(EMPLOYEE_ROLES).map(([role, label]) => `<option value="${role}" ${role === selected ? 'selected' : ''}>${label}</option>`).join('');
const pinField = id => `<label for="${id}">الرمز المؤقت</label><input id="${id}" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"><small class="subtle">4 إلى 8 أرقام. يُطلب من الموظف تغييره عند أول دخول.</small>`;

// Runs one save, keeps the button from being pressed twice, and reports failures in place.
async function runEmployeeAction(button, action, done) {
  const request = employeeRequest;
  button.disabled = true;
  showEmployeeMessage();
  try {
    await action();
  } catch (error) {
    if (button.isConnected) { button.disabled = false; showEmployeeMessage(error.code ? liveErrorText(error) : error.message); }
    return;
  }
  if (request !== employeeRequest || !button.isConnected) return;
  await window.renderEmployees();
  showEmployeeMessage(done);
}

function showEmployeeForm() {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active);
  employeeState.selectedId = null;
  drawEmployeeList();
  showEmployeeMessage();
  document.getElementById('employee-title').textContent = 'موظف جديد';
  document.getElementById('employee-panel').innerHTML = `<div class="customer-form"><div class="field"><label for="employee-name">اسم الموظف</label><input id="employee-name"></div><div class="field"><label for="employee-code">رقم الموظف</label><input id="employee-code" inputmode="numeric" maxlength="8" placeholder="مثال: 101"></div><div class="field"><label for="employee-shop">المحل</label><select id="employee-shop"><option value="">اختر المحل</option>${shops.map(shop => `<option value="${shop.id}">${escapeLiveText(shop.name)}</option>`).join('')}</select></div><div class="field"><label for="employee-role">الدور</label><select id="employee-role">${roleOptions('cashier')}</select></div><div class="field wide">${pinField('employee-pin')}</div></div><button class="primary-btn" id="employee-save">إنشاء الحساب</button>`;
  document.getElementById('employee-save').onclick = event => {
    const text = id => document.getElementById(id).value.trim();
    const input = { action: 'create', full_name: text('employee-name'), code: text('employee-code'), shop_id: text('employee-shop'), role: text('employee-role'), pin: text('employee-pin') };
    if (!input.full_name || !input.shop_id) return showEmployeeMessage('أدخل اسم الموظف واختر محله.');
    if (!/^[0-9]{2,8}$/.test(input.code)) return showEmployeeMessage(EMPLOYEE_ERRORS.invalid_code);
    if (isWeakPin(input.pin)) return showEmployeeMessage(EMPLOYEE_ERRORS.weak_pin);
    runEmployeeAction(event.currentTarget, async () => {
      employeeState.selectedId = (await callEmployeeFunction(input)).user_id;
    }, `أُنشئ الحساب. يدخل الموظف بالرقم ${input.code} والرمز المؤقت.`);
  };
}

function drawEmployeeProfile(userId) {
  const employee = employeeState.rows.find(row => row.user_id === userId);
  if (!employee) return;
  employeeState.selectedId = userId;
  drawEmployeeList();
  showEmployeeMessage();
  const memberships = employeeMemberships(userId);
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active || memberships.some(row => row.shop_id === shop.id));
  document.getElementById('employee-title').textContent = employee.full_name;
  document.getElementById('employee-panel').innerHTML = `<div class="profile-details"><div><small>رقم الموظف</small><b>${escapeLiveText(employee.employee_code)}</b></div><div><small>الحالة</small><b>${employee.active ? 'نشط' : 'موقوف عن الدخول'}</b></div></div><div class="profile-actions"><button class="secondary-btn" id="employee-toggle">${employee.active ? 'إيقاف الموظف' : 'إعادة التفعيل'}</button></div><h3 style="margin:18px 0 0">المحل والصلاحيات</h3><div class="field"><label for="access-shop">المحل</label><select id="access-shop">${shops.map(shop => `<option value="${shop.id}">${escapeLiveText(shop.name)}${memberships.some(row => row.shop_id === shop.id && row.active) ? ' ✓' : ''}</option>`).join('')}</select></div><div id="access-form"></div><h3 style="margin:18px 0 0">إعادة ضبط الرمز</h3><div class="field">${pinField('employee-new-pin')}</div><button class="secondary-btn" id="employee-reset">تعيين رمز مؤقت</button>`;
  const shopSelect = document.getElementById('access-shop');
  shopSelect.value = memberships.find(row => row.active)?.shop_id || shops[0]?.id || '';
  shopSelect.onchange = () => drawEmployeeAccess(employee, shopSelect.value);
  if (shopSelect.value) drawEmployeeAccess(employee, shopSelect.value);

  document.getElementById('employee-toggle').onclick = event => {
    if (employee.active && !window.confirm(`إيقاف ${employee.full_name}؟ سيفقد الوصول إلى كل المحلات فورًا، ويمكن إعادة تفعيله لاحقًا.`)) return;
    runEmployeeAction(event.currentTarget, async () => {
      const { error } = await db.from('employee_profiles').update({ active: !employee.active }).eq('user_id', userId).select('user_id').single();
      if (error) throw error;
    }, employee.active ? 'أُوقف الموظف.' : 'أُعيد تفعيل الموظف.');
  };
  document.getElementById('employee-reset').onclick = event => {
    const pin = document.getElementById('employee-new-pin').value.trim();
    if (isWeakPin(pin)) return showEmployeeMessage(EMPLOYEE_ERRORS.weak_pin);
    runEmployeeAction(event.currentTarget, () => callEmployeeFunction({ action: 'reset_pin', user_id: userId, pin }), 'عُيّن الرمز المؤقت. سيُطلب من الموظف تغييره عند الدخول.');
  };
}

function drawEmployeeAccess(employee, shopId) {
  const current = employeeMemberships(employee.user_id).find(row => row.shop_id === shopId);
  const overrides = current?.permission_overrides || {};
  const choice = code => overrides[code] === undefined ? '' : String(overrides[code]);
  document.getElementById('access-form').innerHTML = `<div class="customer-form"><div class="field"><label for="access-active">العمل في هذا المحل</label><select id="access-active"><option value="true">نعم</option><option value="false" ${current?.active ? '' : 'selected'}>لا</option></select></div><div class="field"><label for="access-role">الدور</label><select id="access-role">${roleOptions(current?.role || 'cashier')}</select></div></div><details><summary class="subtle" style="cursor:pointer">استثناءات الصلاحيات لهذا المحل</summary><div class="customer-form">${Object.entries(EMPLOYEE_PERMISSIONS).map(([code, label]) => `<div class="field"><label for="permission-${code}">${label}</label><select id="permission-${code}" data-permission="${code}"><option value="">حسب الدور</option><option value="true" ${choice(code) === 'true' ? 'selected' : ''}>مسموح</option><option value="false" ${choice(code) === 'false' ? 'selected' : ''}>ممنوع</option></select></div>`).join('')}</div></details><button class="primary-btn" id="access-save">حفظ المحل والصلاحيات</button>`;
  document.getElementById('access-save').onclick = event => {
    const permission_overrides = {};
    document.querySelectorAll('[data-permission]').forEach(select => { if (select.value) permission_overrides[select.dataset.permission] = select.value === 'true'; });
    const values = { role: document.getElementById('access-role').value, active: document.getElementById('access-active').value === 'true', permission_overrides };
    if (!current && !values.active) return showEmployeeMessage('الموظف غير مرتبط بهذا المحل. اختر «نعم» لإضافته.');
    runEmployeeAction(event.currentTarget, async () => {
      const table = db.from('shop_memberships');
      const query = current ? table.update(values).eq('shop_id', shopId).eq('user_id', employee.user_id) : table.insert({ ...values, shop_id: shopId, user_id: employee.user_id });
      const { error } = await query.select('user_id').single();
      if (error) throw error;
    }, 'حُفظ المحل والصلاحيات.');
  };
}
