// ---- Employees (live, management only) ----
const EMPLOYEE_ROLES = { cashier: 'كاشير / موظف', shop_manager: 'مدير محل', assistant_manager: 'مساعد مدير', accountant: 'محاسب' };
const EMPLOYEE_PERMISSIONS = {
  'pos.sell': 'البيع', 'sale.discount': 'الخصم وتغيير السعر عند البيع', 'invoice.collect': 'تحصيل الفواتير', 'invoice.edit': 'تعديل الفواتير', 'invoice.delete': 'حذف الفواتير المنقولة من أودو', 'cash.open': 'فتح الصندوق', 'cash.close': 'إقفال الصندوق',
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

// Private pictures: each opens through a link that lasts an hour.
const employeeImages = () => db.storage.from('employee-images');
const employeePicture = employee => employee.picture ? `<img src="${escapeLiveText(employee.picture)}" alt="" onerror="this.remove()">` : '';

async function loadEmployeeDetails(companyId) {
  const rows = await fetchAllRows(() => db.from('employee_details').select('user_id,phone,notes,image_path').eq('company_id', companyId).order('user_id'));
  const paths = rows.map(row => row.image_path).filter(Boolean);
  // Without the links the page still works, showing first letters.
  const links = paths.length ? await employeeImages().createSignedUrls(paths, 3600).then(({ data }) => new Map((data || []).map(row => [row.path, row.signedUrl])), () => new Map()) : new Map();
  return new Map(rows.map(row => [row.user_id, { ...row, picture: links.get(row.image_path) }]));
}

async function saveEmployeePicture(employee, file) {
  let path = null;
  if (file) {
    const blob = await shrinkPicture(file);
    path = `${employee.user_id}/${crypto.randomUUID()}.jpg`;
    const { error } = await employeeImages().upload(path, blob, { contentType: 'image/jpeg' });
    if (error) throw new Error('تعذر رفع الصورة. تحقق من الإنترنت ثم اخترها مرة أخرى.');
  }
  const { error } = await db.rpc('set_employee_image', { p_user_id: employee.user_id, p_path: path });
  if (error) {
    // After a lost reply the picture may be in use, so only a clear refusal removes it.
    if (path && error.code) await employeeImages().remove([path]);
    throw error;
  }
  if (employee.image_path) await employeeImages().remove([employee.image_path]);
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
  page.innerHTML = '<div class="pos-head"><div><h1>الموظفون</h1><p>حسابات الدخول والمحلات والصلاحيات، والعمال الذين لهم راتب فقط</p></div><div class="profile-actions"><button class="primary-btn" id="employee-add">إضافة موظف</button><button class="secondary-btn" id="worker-add">إضافة عامل بلا دخول</button></div></div><div class="customer-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>قائمة الموظفين</h2><span class="subtle" id="employee-count">جارٍ التحميل…</span></div></div><div class="customer-list" id="employee-list"></div></section><section class="card pos-panel"><div class="panel-head"><h2 id="employee-title">ملف الموظف</h2></div><div class="hint" id="employee-message" role="status" hidden></div><div id="employee-panel" class="subtle">اختر موظفًا أو أضف موظفًا جديدًا.</div></section></div>';
  try {
    const [rows, memberships, details] = await Promise.all([
      fetchAllRows(() => db.from('employee_profiles').select('user_id,employee_code,full_name,active,signs_in,job,shop_id').eq('company_id', context.companyId).order('full_name').order('user_id')),
      fetchAllRows(() => db.from('shop_memberships').select('shop_id,user_id,role,active,permission_overrides').order('shop_id').order('user_id')),
      loadEmployeeDetails(context.companyId)
    ]);
    if (request !== employeeRequest || !document.getElementById('employee-list')) return;
    Object.assign(employeeState, { rows: rows.map(row => ({ ...row, ...details.get(row.user_id) })), memberships });
  } catch (error) {
    if (request !== employeeRequest || !document.getElementById('employee-list')) return;
    document.getElementById('employee-count').textContent = 'تعذر تحميل الموظفين.';
    showEmployeeMessage(liveErrorText(error));
    return;
  }
  document.getElementById('employee-add').onclick = () => showEmployeeForm();
  document.getElementById('worker-add').onclick = () => showWorkerForm();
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
    const about = employee.signs_in ? `رقم ${employee.employee_code} · ${places || 'بلا محل'}` : `${employee.job || 'عامل'} · ${shopName(employee.shop_id)} · بلا دخول`;
    return `<button class="customer-row ${employee.user_id === employeeState.selectedId ? 'selected' : ''}" data-employee="${employee.user_id}"><span class="customer-avatar">${escapeLiveText(employee.full_name.slice(0, 1))}${employeePicture(employee)}</span><span class="customer-row-info"><b>${escapeLiveText(employee.full_name)}</b><small>${escapeLiveText(about)}</small></span><span class="status ${employee.active ? '' : 'due'}">${employee.active ? 'نشط' : employee.signs_in ? 'موقوف' : 'ترك العمل'}</span></button>`;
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

// worker: someone already in the list without access, for whom an account is made now.
function showEmployeeForm(worker = null) {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active);
  if (!worker) employeeState.selectedId = null;
  drawEmployeeList();
  showEmployeeMessage();
  document.getElementById('employee-title').textContent = worker ? `إعطاء ${worker.full_name} دخولًا للبرنامج` : 'موظف جديد';
  document.getElementById('employee-panel').innerHTML = `<div class="customer-form"><div class="field"><label for="employee-name">اسم الموظف</label><input id="employee-name" value="${escapeLiveText(worker?.full_name || '')}"></div><div class="field"><label for="employee-code">رقم الموظف</label><input id="employee-code" inputmode="numeric" maxlength="8" placeholder="مثال: 101"></div><div class="field"><label for="employee-shop">المحل</label><select id="employee-shop"><option value="">اختر المحل</option>${shops.map(shop => `<option value="${shop.id}" ${shop.id === worker?.shop_id ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div><div class="field"><label for="employee-role">الدور</label><select id="employee-role">${roleOptions('cashier')}</select></div><div class="field wide">${pinField('employee-pin')}</div></div>${worker ? '<div class="subtle">راتبه وسلفه السابقة تبقى كما هي.</div>' : ''}<button class="primary-btn" id="employee-save">إنشاء الحساب</button>`;
  document.getElementById('employee-save').onclick = event => {
    const text = id => document.getElementById(id).value.trim();
    const input = { action: 'create', full_name: text('employee-name'), code: text('employee-code'), shop_id: text('employee-shop'), role: text('employee-role'), pin: text('employee-pin') };
    if (!input.full_name || !input.shop_id) return showEmployeeMessage('أدخل اسم الموظف واختر محله.');
    if (!/^[0-9]{2,8}$/.test(input.code)) return showEmployeeMessage(EMPLOYEE_ERRORS.invalid_code);
    if (isWeakPin(input.pin)) return showEmployeeMessage(EMPLOYEE_ERRORS.weak_pin);
    runEmployeeAction(event.currentTarget, async () => {
      const id = (await callEmployeeFunction(input)).user_id;
      if (worker) {
        const { error } = await db.rpc('give_worker_access', { p_worker_id: worker.user_id, p_user_id: id });
        if (error) throw error;
      }
      employeeState.selectedId = id;
    }, `أُنشئ الحساب. يدخل الموظف بالرقم ${input.code} والرمز المؤقت.`);
  };
}

// Someone who is paid here but never opens the app. Management only; the salary itself is in the payroll screen.
function showWorkerForm(worker = null) {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active || shop.id === worker?.shop_id);
  const id = worker?.user_id || crypto.randomUUID(); // Saving again after a lost answer adds one worker.
  if (!worker) { employeeState.selectedId = null; drawEmployeeList(); showEmployeeMessage(); }
  document.getElementById('employee-title').textContent = worker ? worker.full_name : 'عامل بلا دخول';
  const panel = document.getElementById('employee-panel');
  const field = (name, label, value, extra = '') => `<div class="field"><label for="worker-${name}">${label}</label><input id="worker-${name}" value="${escapeLiveText(value || '')}" ${extra}></div>`;
  panel.innerHTML = `<div class="subtle">له راتب وسلف، ولا يستطيع فتح البرنامج.</div><div class="customer-form">${field('name', 'الاسم', worker?.full_name, 'maxlength="120"')}${field('job', 'العمل', worker?.job, 'maxlength="60" placeholder="مثال: عامل، مساعد، سائق"')}<div class="field"><label for="worker-shop">المحل</label><select id="worker-shop">${worker || shops.length === 1 ? '' : '<option value="">اختر المحل</option>'}${shops.map(shop => `<option value="${shop.id}" ${shop.id === worker?.shop_id ? 'selected' : ''}>${escapeLiveText(shop.name)}</option>`).join('')}</select></div>${field('phone', 'الهاتف', worker?.phone, 'type="tel" dir="ltr" maxlength="60"')}<div class="field wide"><label for="worker-notes">ملاحظات</label><textarea id="worker-notes" rows="2" maxlength="1000">${escapeLiveText(worker?.notes || '')}</textarea></div></div><button class="primary-btn" id="worker-save">${worker ? 'حفظ البيانات' : 'إضافة العامل'}</button>${worker ? `<div class="profile-actions" style="margin-top:10px"><button class="secondary-btn" id="worker-salary">الراتب والسلف</button><button class="secondary-btn" id="worker-access">إعطاؤه دخولًا للبرنامج</button><button class="secondary-btn" id="worker-toggle">${worker.active ? 'ترك العمل' : 'عاد إلى العمل'}</button></div>` : '<div class="subtle">بعد الإضافة حدّد راتبه من شاشة الرواتب.</div>'}`;
  document.getElementById('worker-save').onclick = event => {
    const text = name => document.getElementById(`worker-${name}`).value.trim();
    if (!text('name') || !text('shop')) return showEmployeeMessage('اكتب الاسم واختر المحل.');
    runEmployeeAction(event.currentTarget, async () => {
      const { error } = await db.rpc('save_worker', { p_id: id, p_shop_id: text('shop'), p_name: text('name'), p_job: text('job'), p_phone: text('phone'), p_notes: text('notes') });
      if (error) throw error;
      employeeState.selectedId = id;
    }, worker ? 'حُفظت البيانات.' : 'أُضيف العامل. حدّد راتبه من «الراتب والسلف».');
  };
  if (!worker) return;
  document.getElementById('worker-salary').onclick = () => { payrollState.selectedId = id; openNavPage('الرواتب'); showDetail(true); };
  document.getElementById('worker-access').onclick = () => showEmployeeForm(worker);
  document.getElementById('worker-toggle').onclick = event => runEmployeeAction(event.currentTarget, async () => {
    const { error } = await db.from('employee_profiles').update({ active: !worker.active }).eq('user_id', id).select('user_id').single();
    if (error) throw error;
  }, worker.active ? 'سُجّل أنه ترك العمل. لإيقاف راتبه اكتب 0 في شاشة الرواتب.' : 'عاد إلى قائمة العاملين.');
}

function drawEmployeeProfile(userId) {
  const employee = employeeState.rows.find(row => row.user_id === userId);
  if (!employee) return;
  employeeState.selectedId = userId;
  drawEmployeeList();
  showEmployeeMessage();
  if (!employee.signs_in) return showWorkerForm(employee);
  const memberships = employeeMemberships(userId);
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active || memberships.some(row => row.shop_id === shop.id));
  document.getElementById('employee-title').textContent = employee.full_name;
  document.getElementById('employee-panel').innerHTML = `<div class="product-picture"><span class="pic">${employee.image_path ? '' : 'بلا صورة'}${employeePicture(employee)}</span><div><label class="picture-pick"><input type="file" accept="image/*" id="employee-picture">${employee.image_path ? 'تغيير الصورة' : 'إضافة صورة'}</label>${employee.image_path ? '<button class="sale-link" id="employee-picture-delete">حذف الصورة</button>' : ''}</div></div><div class="customer-form"><div class="field"><label for="employee-edit-name">الاسم</label><input id="employee-edit-name" maxlength="120" value="${escapeLiveText(employee.full_name)}"></div><div class="field"><label for="employee-edit-phone">الهاتف</label><input id="employee-edit-phone" type="tel" dir="ltr" maxlength="60" value="${escapeLiveText(employee.phone || '')}"></div><div class="field wide"><label for="employee-edit-notes">ملاحظات</label><textarea id="employee-edit-notes" rows="2" maxlength="1000" placeholder="مثال: العنوان أو تاريخ بدء العمل">${escapeLiveText(employee.notes || '')}</textarea></div></div><button class="primary-btn" id="employee-details-save">حفظ البيانات</button><div class="subtle">الهاتف والملاحظات والصورة تراها الإدارة فقط.</div><div class="profile-details"><div><small>رقم الموظف</small><b>${escapeLiveText(employee.employee_code)}</b></div><div><small>الحالة</small><b>${employee.active ? 'نشط' : 'موقوف عن الدخول'}</b></div></div><div class="profile-actions"><button class="secondary-btn" id="employee-toggle">${employee.active ? 'إيقاف الموظف' : 'إعادة التفعيل'}</button></div><h3 style="margin:18px 0 0">المحل والصلاحيات</h3><div class="field"><label for="access-shop">المحل</label><select id="access-shop">${shops.map(shop => `<option value="${shop.id}">${escapeLiveText(shop.name)}${memberships.some(row => row.shop_id === shop.id && row.active) ? ' ✓' : ''}</option>`).join('')}</select></div><div id="access-form"></div><h3 style="margin:18px 0 0">إعادة ضبط الرمز</h3><div class="field">${pinField('employee-new-pin')}</div><button class="secondary-btn" id="employee-reset">تعيين رمز مؤقت</button>`;
  const shopSelect = document.getElementById('access-shop');
  shopSelect.value = memberships.find(row => row.active)?.shop_id || shops[0]?.id || '';
  shopSelect.onchange = () => drawEmployeeAccess(employee, shopSelect.value);
  if (shopSelect.value) drawEmployeeAccess(employee, shopSelect.value);

  const typed = () => { const text = id => document.getElementById(id).value.trim(); return { p_user_id: userId, p_name: text('employee-edit-name'), p_phone: text('employee-edit-phone'), p_notes: text('employee-edit-notes') }; };
  const saveDetails = async values => { const { error } = await db.rpc('save_employee_details', values); if (error) throw error; };
  document.getElementById('employee-details-save').onclick = event => {
    const values = typed();
    if (!values.p_name) return showEmployeeMessage('اكتب اسم الموظف.');
    runEmployeeAction(event.currentTarget, () => saveDetails(values), 'حُفظت بيانات الموظف.');
  };
  const picture = document.getElementById('employee-picture');
  picture.onchange = () => {
    const file = picture.files[0];
    if (!file) return;
    picture.parentElement.classList.add('busy');
    showEmployeeMessage('جارٍ حفظ الصورة…');
    runEmployeeAction(picture, async () => {
      // The page is drawn again afterwards, so what was typed is saved with the picture.
      const values = typed();
      if (values.p_name && (values.p_name !== employee.full_name || values.p_phone !== (employee.phone || '') || values.p_notes !== (employee.notes || ''))) await saveDetails(values);
      await saveEmployeePicture(employee, file);
    }, 'حُفظت الصورة.').finally(() => { picture.value = ''; picture.parentElement?.classList.remove('busy'); });
  };
  const removal = document.getElementById('employee-picture-delete');
  let confirmed = false;
  if (removal) removal.onclick = () => {
    if (!confirmed) { confirmed = true; removal.textContent = 'اضغط مرة أخرى لحذف الصورة'; return; }
    runEmployeeAction(removal, () => saveEmployeePicture(employee, null), 'حُذفت الصورة.');
  };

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
