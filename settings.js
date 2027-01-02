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

window.renderSettings = async function (shopId) {
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  if (!isManagement()) { page.innerHTML = '<div class="empty-cart">هذه الشاشة للإدارة فقط.</div>'; return; }
  page.innerHTML = `<div class="pos-head"><div><h1>الإعدادات</h1><p>قواعد العمل لكل محل وحده، وشاشات ضبط البرنامج.</p></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="settings-grid"><section class="card pos-panel" id="settings-form"><div class="subtle">جارٍ التحميل…</div></section><section class="card pos-panel"><h2>شاشات الإعداد</h2><div class="settings-links">${SETTINGS_LINKS.map((link, index) => `<button type="button" class="settings-link" data-settings="${index}"><span><b>${link.name || link.page}</b><small>${link.about}</small></span>${menuWaiting.some(row => row.page === link.page) && link.inside ? '<i>ينتظرك</i>' : menuIcon('M15 5l-7 7 7 7', 20)}</button>`).join('')}</div></section></div>`;
  page.querySelectorAll('[data-settings]').forEach(button => button.onclick = () => {
    const link = SETTINGS_LINKS[button.dataset.settings];
    link.before?.();
    openNavPage(link.page);
  });
  let all;
  try { all = await loadShopSettings(); } catch (error) {
    if (request !== salesRequest) return;
    document.getElementById('settings-form').innerHTML = '<div class="subtle">تعذر تحميل الإعدادات.</div>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('settings-form')) return;
  const shops = salesShops();
  const branch = document.getElementById('branch').value;
  const shop = shops.find(row => row.id === shopId) || shops.find(row => row.id === branch) || shops[0];
  if (!shop) { document.getElementById('settings-form').innerHTML = '<div class="subtle">لا يوجد محل متاح لحسابك.</div>'; return; }
  const settings = { ...DEFAULT_SETTINGS, ...all.get(shop.id) };
  const percent = (id, label, value) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" inputmode="decimal" dir="ltr" maxlength="6" placeholder="بلا حد" value="${value === null ? '' : Number(value)}"></div>`;
  const choice = (id, label, options, value) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${options.map(([key, text]) => `<option value="${key}" ${String(key) === String(value) ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
  const minutes = [...new Set([...SIGN_OUT_MINUTES, settings.auto_sign_out_minutes])].filter(Boolean).sort((a, b) => a - b);
  document.getElementById('settings-form').innerHTML = `<div data-form><h2>قواعد العمل</h2>${choice('settings-shop', 'المحل', shops.map(row => [row.id, escapeLiveText(row.label)]), shop.id)}<h3>أعلى خصم مسموح</h3><div class="customer-form">${percent('settings-cashier', 'الكاشير (%)', settings.cashier_max_discount)}${percent('settings-manager', 'مدير المحل ومساعده (%)', settings.manager_max_discount)}</div><div class="subtle">يشمل خصم الفاتورة، وتخفيض سعر الصنف، والخصم عند التحصيل. اتركه فارغًا ليكون بلا حد، واكتب 0 لمنعه. الإدارة بلا حد دائمًا.</div><h3>الخروج التلقائي</h3><div class="customer-form">${choice('settings-minutes', 'يخرج إذا لم يُلمس الجهاز', [[0, 'لا يخرج وحده'], ...minutes.map(value => [value, value === 2 ? 'بعد دقيقتين' : `بعد ${value} ${value < 11 ? 'دقائق' : 'دقيقة'}`])], settings.auto_sign_out_minutes)}${choice('settings-management', 'على من يُطبّق', [[false, 'الموظفون فقط'], [true, 'الموظفون والإدارة']], settings.auto_sign_out_management)}</div><div class="subtle">يظهر تنبيه قبل الخروج بنصف دقيقة. الفاتورة المفتوحة تبقى لصاحبها على نفس الجهاز.</div><h3>الصندوق</h3><div class="customer-form">${choice('settings-drawer', 'المتوقع في الدرج والفرق', [[false, 'يراه الكاشير قبل الإقفال'], [true, 'يراه الكاشير بعد الإقفال فقط']], settings.hide_expected_cash)}</div><div class="subtle">عند الإخفاء يعدّ الكاشير ما في الدرج دون أن يعرف المطلوب. المدير والإدارة يرونه دائمًا.</div>${shops.length > 1 ? '<label class="receipt-check"><input type="checkbox" id="settings-all"> طبّق هذه القواعد على كل المحلات</label>' : ''}<button class="primary-btn" id="settings-save"></button></div>`;
  const save = document.getElementById('settings-save');
  const everywhere = document.getElementById('settings-all');
  const nameSave = () => { save.textContent = everywhere?.checked ? 'حفظ لكل المحلات' : `حفظ لمحل ${shop.label}`; };
  nameSave();
  if (everywhere) everywhere.onchange = nameSave;
  document.getElementById('settings-shop').onchange = event => window.renderSettings(event.target.value);
  save.onclick = () => {
    const limits = ['settings-cashier', 'settings-manager'].map(id => document.getElementById(id).value.trim() ? readCents(id) : undefined);
    if (limits.some(value => value === null || value > 10000)) return showSalesMessage(SALES_ERRORS['invalid settings']);
    const [cashier, manager] = limits.map(value => value === undefined ? null : value / 100);
    const value = id => document.getElementById(id).value;
    const forAll = Boolean(everywhere?.checked);
    sendSalesForm(save, 'save_shop_settings', { p_shop_id: shop.id, p_cashier_max_discount: cashier, p_manager_max_discount: manager, p_auto_sign_out_minutes: Number(value('settings-minutes')), p_auto_sign_out_management: value('settings-management') === 'true', p_hide_expected_cash: value('settings-drawer') === 'true', p_all: forAll },
      () => window.renderSettings(shop.id), () => `حُفظت الإعدادات ${forAll ? 'لكل المحلات' : `لمحل ${shop.label} فقط`}. تصل إلى كل جهاز عند فتح البرنامج أو الدخول من جديد.`);
  };
};
window.alnoorPages = { ...window.alnoorPages, 'الإعدادات': () => window.renderSettings() };

// ---- Leaving the app by itself when nobody has touched the device ----
// The time of the last touch is kept on the device, so sleeping or closing the app counts too.
const IDLE_WARNING = 30000;
let idleTimer = null;
let idleMinutes = 0;
// The rule of the shop that is open. With all shops open, the shortest time among them.
function allowedIdleMinutes() {
  const { settings, role } = window.AlnoorLiveContext;
  const open = settings.get(document.getElementById('branch').value);
  const times = (open ? [open] : [...settings.values()]).map(row => role !== 'executive' || row.auto_sign_out_management ? row.auto_sign_out_minutes : 0).filter(Boolean);
  return times.length ? Math.min(...times) : 0;
}
function watchIdle() {
  clearInterval(idleTimer);
  idleMinutes = 0;
  localStorage.removeItem(IDLE_KEY);
  idleTimer = setInterval(checkIdle, 1000);
  checkIdle();
}

// Returns true when the time is over. Without internet nobody could sign in again, so it waits.
function checkIdle() {
  if (!idleTimer) return false;
  const notice = document.getElementById('idle-notice');
  // Another shop was opened, or its rule was changed.
  const minutes = allowedIdleMinutes();
  if (minutes !== idleMinutes) {
    idleMinutes = minutes;
    if (minutes) localStorage.setItem(IDLE_KEY, JSON.stringify({ minutes, at: Date.now() }));
    else localStorage.removeItem(IDLE_KEY);
  }
  if (!minutes) { notice.hidden = true; return false; }
  const left = idleLeft();
  const over = left <= 0 && navigator.onLine;
  notice.hidden = over || left > IDLE_WARNING || left <= 0;
  if (!notice.hidden) notice.textContent = `سيخرج البرنامج بعد ${Math.ceil(left / 1000)} ثانية. المس الشاشة للبقاء.`;
  if (over) { clearInterval(idleTimer); idleTimer = null; quickSignOut(); }
  return over;
}

let lastTouch = 0;
function noteTouch() {
  if (!idleTimer || Date.now() - lastTouch < 1000 || checkIdle() || !idleMinutes) return;
  lastTouch = Date.now();
  localStorage.setItem(IDLE_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(IDLE_KEY)), at: lastTouch }));
  document.getElementById('idle-notice').hidden = true;
}
['pointerdown', 'keydown', 'touchmove', 'wheel'].forEach(name => document.addEventListener(name, noteTouch, { capture: true, passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
