// ---- Settings (management): the rules of work, and one place for the screens that set the app up ----
Object.assign(SALES_ERRORS, { 'invalid settings': 'راجع الأرقام: الخصم من 0 إلى 100 بالمئة.' });
const SIGN_OUT_MINUTES = [2, 3, 5, 10, 15, 30, 60];
// Opened from here; management has no separate icon for those marked `inside`.
const SETTINGS_LINKS = [
  { page: 'الفروع والمخازن', inside: true, name: 'المحلات والمخازن', about: 'الأسماء، والمخزن، وزيادة القص، وعمولة البطاقة' },
  { page: 'الإيصالات والطباعة', inside: true, about: 'تصميم الفاتورة واللوجو، والهاتف والعنوان، والطابعة' },
  { page: 'المخزون والأصناف', name: 'تصنيفات الأصناف', about: 'المجموعات مثل أقمشة الستائر والجلسات', before: () => Object.assign(inventoryState, { editing: '', productId: null, variantId: null }) },
  { page: 'الموظفون والرواتب', name: 'الموظفون والصلاحيات', about: 'الدخول، والدور، وما يُسمح لكل موظف' },
  { page: 'سجل التغييرات', inside: true, about: 'من غيّر الأسعار والصلاحيات والإعدادات، ومتى' },
  { page: 'نسخة من البيانات', inside: true, about: 'ملف Excel فيه كل ما سُجّل' }
];

window.renderSettings = async function () {
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = `<div class="pos-head"><div><h1>الإعدادات</h1><p>قواعد العمل لكل المحلات، وشاشات ضبط البرنامج.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="settings-grid"><section class="card pos-panel" id="settings-form"><div class="subtle">جارٍ التحميل…</div></section><section class="card pos-panel"><h2>شاشات الإعداد</h2><div class="settings-links">${SETTINGS_LINKS.map((link, index) => `<button type="button" class="settings-link" data-settings="${index}"><span><b>${link.name || link.page}</b><small>${link.about}</small></span>${menuWaiting.some(row => row.page === link.page) && link.inside ? '<i>ينتظرك</i>' : menuIcon('M15 5l-7 7 7 7', 20)}</button>`).join('')}</div></section></div>`;
  page.querySelectorAll('[data-settings]').forEach(button => button.onclick = () => {
    const link = SETTINGS_LINKS[button.dataset.settings];
    link.before?.();
    openNavPage(link.page);
  });
  let settings;
  try { settings = await loadCompanySettings(); } catch (error) {
    if (request !== salesRequest) return;
    document.getElementById('settings-form').innerHTML = '<div class="subtle">تعذر تحميل الإعدادات.</div>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('settings-form')) return;
  const percent = (id, label, value) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" dir="ltr" maxlength="6" placeholder="بلا حد" value="${value === null ? '' : Number(value)}"></div>`;
  const choice = (id, label, options, value) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${options.map(([key, text]) => `<option value="${key}" ${String(key) === String(value) ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
  const minutes = [...new Set([...SIGN_OUT_MINUTES, settings.auto_sign_out_minutes])].filter(Boolean).sort((a, b) => a - b);
  document.getElementById('settings-form').innerHTML = `<div data-form><h2>قواعد العمل</h2><h3>أعلى خصم مسموح</h3><div class="customer-form">${percent('settings-cashier', 'الكاشير (%)', settings.cashier_max_discount)}${percent('settings-manager', 'مدير المحل ومساعده (%)', settings.manager_max_discount)}</div><div class="subtle">يشمل خصم الفاتورة، وتخفيض سعر الصنف، والخصم عند التحصيل. اتركه فارغًا ليكون بلا حد، واكتب 0 لمنعه. الإدارة بلا حد دائمًا.</div><h3>الخروج التلقائي</h3><div class="customer-form">${choice('settings-minutes', 'يخرج إذا لم يُلمس الجهاز', [[0, 'لا يخرج وحده'], ...minutes.map(value => [value, value === 2 ? 'بعد دقيقتين' : `بعد ${value} ${value < 11 ? 'دقائق' : 'دقيقة'}`])], settings.auto_sign_out_minutes)}${choice('settings-management', 'على من يُطبّق', [[false, 'الموظفون فقط'], [true, 'الموظفون والإدارة']], settings.auto_sign_out_management)}</div><div class="subtle">يظهر تنبيه قبل الخروج بنصف دقيقة. الفاتورة المفتوحة تبقى لصاحبها على نفس الجهاز.</div><h3>الصندوق</h3><div class="customer-form">${choice('settings-drawer', 'المتوقع في الدرج والفرق', [[false, 'يراه الكاشير قبل الإقفال'], [true, 'يراه الكاشير بعد الإقفال فقط']], settings.hide_expected_cash)}</div><div class="subtle">عند الإخفاء يعدّ الكاشير ما في الدرج دون أن يعرف المطلوب. المدير والإدارة يرونه دائمًا.</div><button class="primary-btn" id="settings-save">حفظ الإعدادات</button></div>`;
  const save = document.getElementById('settings-save');
  save.onclick = () => {
    const limits = ['settings-cashier', 'settings-manager'].map(id => document.getElementById(id).value.trim() ? readCents(id) : undefined);
    if (limits.some(value => value === null || value > 10000)) return showSalesMessage(SALES_ERRORS['invalid settings']);
    const [cashier, manager] = limits.map(value => value === undefined ? null : value / 100);
    const value = id => document.getElementById(id).value;
    sendSalesForm(save, 'save_company_settings', { p_company_id: window.AlnoorLiveContext.companyId, p_cashier_max_discount: cashier, p_manager_max_discount: manager, p_auto_sign_out_minutes: Number(value('settings-minutes')), p_auto_sign_out_management: value('settings-management') === 'true', p_hide_expected_cash: value('settings-drawer') === 'true' },
      async () => { await window.renderSettings(); watchIdle(); }, () => 'حُفظت الإعدادات. تصل إلى كل جهاز عند فتح البرنامج أو الدخول من جديد.');
  };
};
window.alnoorPages = { ...window.alnoorPages, 'الإعدادات': () => window.renderSettings() };

// ---- Leaving the app by itself when nobody has touched the device ----
// The time of the last touch is kept on the device, so sleeping or closing the app counts too.
const IDLE_WARNING = 30000;
let idleTimer = null;
function watchIdle() {
  const { settings, role } = window.AlnoorLiveContext;
  const minutes = role !== 'executive' || settings.auto_sign_out_management ? settings.auto_sign_out_minutes : 0;
  clearInterval(idleTimer);
  idleTimer = null;
  document.getElementById('idle-notice').hidden = true;
  if (!minutes) { localStorage.removeItem(IDLE_KEY); return; }
  localStorage.setItem(IDLE_KEY, JSON.stringify({ minutes, at: Date.now() }));
  idleTimer = setInterval(checkIdle, 1000);
}

// Returns true when the time is over. Without internet nobody could sign in again, so it waits.
function checkIdle() {
  if (!idleTimer) return false;
  const left = idleLeft();
  const over = left <= 0 && navigator.onLine;
  const notice = document.getElementById('idle-notice');
  notice.hidden = over || left > IDLE_WARNING || left <= 0;
  if (!notice.hidden) notice.textContent = `سيخرج البرنامج بعد ${Math.ceil(left / 1000)} ثانية. المس الشاشة للبقاء.`;
  if (over) { clearInterval(idleTimer); idleTimer = null; quickSignOut(); }
  return over;
}

let lastTouch = 0;
function noteTouch() {
  if (!idleTimer || Date.now() - lastTouch < 1000 || checkIdle()) return;
  lastTouch = Date.now();
  localStorage.setItem(IDLE_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(IDLE_KEY)), at: lastTouch }));
  document.getElementById('idle-notice').hidden = true;
}
['pointerdown', 'keydown', 'touchmove', 'wheel'].forEach(name => document.addEventListener(name, noteTouch, { capture: true, passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
