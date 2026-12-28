// ---- Menu: one list of screens, shown on top on a computer and at the bottom on a phone ----
// Only what the employee can use is listed. This is for clarity; the database still decides every action.
const MENU_ROLES = {
  shop_manager: code => !['payroll.view', 'payroll.edit', 'treasury.manage', 'profit.view', 'users.manage'].includes(code),
  accountant: code => ['supplier.manage', 'expense.manage', 'reports.view'].includes(code),
  cashier: code => ['pos.sell', 'sale.discount', 'invoice.collect', 'cash.open', 'cash.close', 'expense.create', 'return.request'].includes(code)
};
MENU_ROLES.assistant_manager = MENU_ROLES.shop_manager;
// page = its data-page name, needs = any one of these permissions, short = its name when it stands alone.
const MENU_PAGES = [
  { page: 'الرئيسية', icon: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', needs: ['reports.view'] },
  { page: 'نقطة البيع', name: 'البيع', icon: 'M4 7h16l-1.5 9h-13zM8 20h.01M16 20h.01', needs: ['pos.sell'] },
  { page: 'الفواتير', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', needs: ['pos.sell', 'invoice.collect', 'return.request', 'reports.view'] },
  { page: 'العملاء', icon: 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.5-7 8-7s8 3 8 7', needs: ['pos.sell', 'invoice.collect', 'customer.manage'], later: true },
  { page: 'التقارير', icon: 'M5 20V10M12 20V4M19 20v-7', needs: ['reports.view'] },
  { page: 'المخزون والأصناف', name: 'الأصناف والكميات', short: 'المخزون', about: 'الأسعار والألوان وما في كل مخزن', group: 'المخزون', needs: ['inventory.adjust', 'reports.view'] },
  { page: 'التحويلات', about: 'إرسال البضاعة بين المحلات واستلامها', group: 'المخزون', needs: ['inventory.transfer'] },
  { page: 'الصندوق والمصاريف', short: 'الصندوق', icon: 'M3 8h18v12H3zM7 8V4h10v4M10 14h4', about: 'فتح الدرج وإقفاله وتسجيل المصاريف', group: 'المال', needs: ['cash.open', 'cash.close', 'expense.create', 'expense.manage'] },
  { page: 'الخزينة', name: 'خزينة المحل', about: 'الكاش والبنك في كل محل', group: 'المال', needs: ['treasury.manage'] },
  { page: 'الموردون', about: 'فواتيرهم ودفعاتهم', group: 'المال', needs: ['supplier.manage'] },
  { page: 'الموظفون والرواتب', name: 'الموظفون', about: 'الحسابات والصلاحيات', group: 'الموظفون', needs: ['users.manage'] },
  { page: 'الرواتب', about: 'الراتب والسلف والدفعات', group: 'الموظفون', needs: ['payroll.view'] },
  { page: 'الإيصالات والطباعة', about: 'بيانات الإيصال وعنوان الطابعة', group: 'الإعدادات', needs: ['shop.settings'] },
  { page: 'الفروع والمخازن', name: 'المحلات والمخازن', about: 'محلات الشركة ومخازنها', group: 'الإعدادات', needs: ['users.manage'] },
  { page: 'سجل التغييرات', about: 'من غيّر الأسعار والصلاحيات ومتى', group: 'الإعدادات', needs: ['users.manage'] },
  { page: 'نسخة من البيانات', about: 'تنزيل كل البيانات في ملف Excel', group: 'الإعدادات', needs: ['users.manage'] }
];
const MENU_MORE = 'M4 6h16M4 12h16M4 18h16';
let menuCan = () => true;
let menuPages = [];

function loadMenuPermissions({ data, error }) {
  const { role } = window.AlnoorLiveContext;
  if (role === 'executive') { menuCan = () => true; return; }
  // Without an answer show everything: a screen that is not allowed says so itself.
  if (error) { menuCan = () => true; return; }
  const rows = role === 'accountant' ? [...data, { role: 'accountant' }] : data;
  menuCan = code => rows.some(row => row.permission_overrides?.[code] ?? (row.role === 'executive' ? code !== 'users.manage' : Boolean(MENU_ROLES[row.role]?.(code))));
}

const menuIcon = path => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;

function drawMenu() {
  menuPages = MENU_PAGES.filter(item => item.needs.some(menuCan));
  const nameOf = item => item.name || item.page;
  const groups = [...new Set(menuPages.filter(item => item.group).map(item => item.group))].map(name => ({ name, items: menuPages.filter(item => item.group === name) }));
  const alone = item => !item.group || groups.find(group => group.name === item.group).items.length === 1;
  const single = item => `<button type="button" data-page="${item.page}">${alone(item) && item.short || nameOf(item)}</button>`;
  const inside = item => `<button type="button" data-page="${item.page}"><b>${nameOf(item)}</b><small>${item.about}</small></button>`;
  const nav = document.querySelector('.nav');
  nav.innerHTML = menuPages.filter(item => !item.group).map(single).join('') + groups.map(group => group.items.length === 1 ? single(group.items[0])
    : `<div class="nav-group"><button type="button" class="nav-toggle" aria-expanded="false">${group.name}<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2"></path></svg></button><div class="nav-panel" hidden>${group.items.map(inside).join('')}</div></div>`).join('');

  // A phone shows up to five screens; with more, the last place opens the rest.
  const ready = menuPages.filter(item => item.icon);
  const all = menuPages.length <= 5 && ready.length === menuPages.length;
  const first = all ? menuPages : ready.filter(item => !item.later).slice(0, 4);
  const rest = menuPages.filter(item => !first.includes(item));
  const tab = (attribute, icon, name) => `<button type="button" ${attribute}>${menuIcon(icon)}<span>${name}</span></button>`;
  const bar = document.getElementById('tabbar');
  bar.innerHTML = first.map(item => tab(`data-go="${item.page}"`, item.icon, item.short || nameOf(item))).join('') + (rest.length ? tab('id="more-toggle" aria-expanded="false"', MENU_MORE, 'المزيد') : '');
  const sheet = document.getElementById('more-sheet');
  const part = (title, items) => items.length ? `<section>${title ? `<h2>${title}</h2>` : ''}<div>${items.map(item => `<button type="button" data-go="${item.page}">${nameOf(item)}</button>`).join('')}</div></section>` : '';
  sheet.innerHTML = part('', rest.filter(item => !item.group)) + groups.map(group => part(group.name, group.items.filter(item => rest.includes(item)))).join('');
  const more = open => { sheet.hidden = !open; document.getElementById('more-toggle')?.setAttribute('aria-expanded', open); };
  const openGroup = chosen => nav.querySelectorAll('.nav-toggle').forEach(toggle => {
    const open = toggle === chosen && toggle.nextElementSibling.hidden;
    toggle.setAttribute('aria-expanded', open);
    toggle.nextElementSibling.hidden = !open;
  });
  nav.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.classList.contains('nav-toggle')) return openGroup(button);
    openGroup();
    more(false);
    markPage(button.dataset.page);
  };
  nav.onkeydown = event => { if (event.key === 'Escape') openGroup(); };
  document.onclick = event => { if (!event.target.closest('.nav-group')) openGroup(); if (!event.target.closest('.me')) document.querySelector('.me').open = false; };
  for (const box of [bar, sheet]) box.onclick = event => {
    const button = event.target.closest('button');
    if (button?.id === 'more-toggle') more(sheet.hidden);
    else if (button) openNavPage(button.dataset.go);
  };
}

// On a phone the list and the chosen item take turns; on a computer both are visible and this changes nothing.
const showDetail = open => { document.body.classList.toggle('detail-open', open); window.scrollTo(0, 0); };
document.querySelector('.page').addEventListener('click', event => {
  // These open another screen, which starts at its list.
  if (event.target.closest('#customers-marketers,#customers-import,#inventory-import,#marketers-back,#import-back')) showDetail(false);
  else if (event.target.closest('.customer-row,.invoice-row,.pos-head button')) showDetail(true);
});
document.getElementById('list-back').onclick = () => showDetail(false);
document.getElementById('branch').addEventListener('change', () => showDetail(false));

// Runs after the screen's own click handler.
function markPage(page) {
  document.body.classList.remove('detail-open');
  document.body.classList.toggle('pos-workspace', page === 'نقطة البيع');
  document.querySelectorAll('.nav [data-page],#tabbar button').forEach(button => {
    const on = button.dataset.page === page || button.dataset.go === page || (button.id === 'more-toggle' && !document.querySelector(`#tabbar [data-go="${page}"]`));
    button.classList.toggle('active', on);
    if (on) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('.nav-toggle').forEach(toggle => toggle.classList.toggle('active', Boolean(toggle.nextElementSibling.querySelector('.active'))));
  window.scrollTo(0, 0);
}

function drawAccount() {
  const context = window.AlnoorLiveContext;
  const shops = salesShops();
  document.getElementById('user-avatar').textContent = context.name.slice(0, 1);
  document.getElementById('user-name').textContent = context.name;
  document.getElementById('user-role').textContent = context.role === 'executive' ? 'الإدارة' : shops.map(shop => receiptShopName(shop.name)).join('، ');
  // Opened from its icon, the page has no browser button for this.
  document.getElementById('reload-app').onclick = () => window.location.reload();
  document.getElementById('sign-out').onclick = async () => { await db.auth.signOut({ scope: 'local' }); window.location.reload(); };
  document.body.classList.toggle('one-shop', shops.length === 1);
}

window.openFirstPage = () => { if (menuPages.length) openNavPage(menuPages[0].page); else document.querySelector('.page').innerHTML = '<div class="empty-cart">لا توجد شاشات متاحة لحسابك. راجع الإدارة.</div>'; };

// Safari on older iPads ignores touch-action for two fingers, so its own zoom gesture is stopped too.
['gesturestart', 'gesturechange'].forEach(name => document.addEventListener(name, event => event.preventDefault(), { passive: false }));
