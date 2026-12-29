// ---- Menu: one list of screens, shown on top on a computer and at the bottom on a phone ----
// Only what the employee can use is listed. This is for clarity; the database still decides every action.
const MENU_ROLES = {
  shop_manager: code => !['treasury.manage', 'profit.view', 'users.manage'].includes(code),
  assistant_manager: code => !['payroll.view', 'payroll.edit', 'treasury.view', 'treasury.manage', 'profit.view', 'users.manage'].includes(code),
  accountant: code => ['supplier.manage', 'expense.manage', 'reports.view'].includes(code),
  cashier: code => ['pos.sell', 'sale.discount', 'invoice.collect', 'cash.open', 'cash.close', 'expense.create', 'return.request'].includes(code)
};
// page = its data-page name, needs = any one of these permissions, short = its name when it stands alone.
const MENU_PAGES = [
  { page: 'الرئيسية', icon: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', needs: ['reports.view'] },
  { page: 'نقطة البيع', name: 'البيع', icon: 'M4 7h16l-1.5 9h-13zM8 20h.01M16 20h.01', needs: ['pos.sell'] },
  { page: 'الفواتير', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', needs: ['pos.sell', 'invoice.collect', 'return.request', 'reports.view'] },
  { page: 'العملاء', icon: 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.5-7 8-7s8 3 8 7', needs: ['pos.sell', 'invoice.collect', 'customer.manage'], later: true },
  { page: 'التقارير', icon: 'M5 20V10M12 20V4M19 20v-7', needs: ['reports.view'] },
  { page: 'المخزون والأصناف', name: 'الأصناف والكميات', short: 'المخزون', about: 'الأسعار والألوان وما في كل مخزن', group: 'المخزون', needs: ['inventory.adjust', 'reports.view'] },
  { page: 'التحويلات', about: 'إرسال البضاعة بين المحلات واستلامها', group: 'المخزون', needs: ['inventory.transfer'] },
  { page: 'الصندوق والمصاريف', short: 'الصندوق', icon: 'M3 8h18v12H3zM7 8V4h10v4M10 14h4', about: 'فتح الدرج وإقفاله والمصروف اليومي', group: 'المال', needs: ['cash.open', 'cash.close', 'expense.create', 'expense.manage'] },
  { page: 'الخزينة', name: 'خزينة المحل', about: 'الكاش والبنك في كل محل', group: 'المال', needs: ['treasury.view', 'treasury.manage'] },
  { page: 'المصاريف', about: 'لوجستية وإيجارات وخدمات من الخزينة', group: 'المال', needs: ['treasury.view', 'treasury.manage'] },
  { page: 'الموردون', about: 'فواتيرهم ودفعاتهم', group: 'المال', needs: ['supplier.manage'] },
  { page: 'الموظفون والرواتب', name: 'الموظفون', about: 'الحسابات والصلاحيات', group: 'الموظفون', needs: ['users.manage'] },
  { page: 'الرواتب', about: 'الراتب والسلف والدفعات', group: 'الموظفون', needs: ['payroll.view'] },
  { page: 'الإيصالات والطباعة', about: 'بيانات الإيصال وعنوان الطابعة', group: 'الإعدادات', needs: ['shop.settings'] },
  { page: 'الفروع والمخازن', name: 'المحلات والمخازن', about: 'محلات الشركة ومخازنها', group: 'الإعدادات', needs: ['users.manage'] },
  { page: 'سجل التغييرات', about: 'من غيّر الأسعار والصلاحيات ومتى', group: 'الإعدادات', needs: ['users.manage'] },
  { page: 'نسخة من البيانات', about: 'تنزيل كل البيانات في ملف Excel', group: 'الإعدادات', needs: ['users.manage'] }
];
const MENU_MORE = 'M4 6h16M4 12h16M4 18h16';
// The screen of icons: page, colour group, and its drawing where the menu has none.
const MENU_TILES = [
  ['نقطة البيع', 'sell', 'M3 4h2l2.4 11h10.2L20 8H6.2M9 20h.01M17 20h.01'],
  ['الفواتير', 'sell'],
  ['العملاء', 'sell'],
  ['الصندوق والمصاريف', 'money'],
  ['المخزون والأصناف', 'stock', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9'],
  ['التحويلات', 'stock', 'M4 8h14l-3-3M20 16H6l3 3'],
  ['الموردون', 'money', 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 19a1.5 1.5 0 100-3 1.5 1.5 0 000 3z'],
  ['الخزينة', 'money', 'M4 4h16v15H4zM12 8.5a3 3 0 100 6 3 3 0 000-6zM7 19v2M17 19v2'],
  ['المصاريف', 'money', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM12 7v6M9.5 10.5L12 13l2.5-2.5'],
  ['التقارير', 'people'],
  ['الموظفون والرواتب', 'people', 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.5a3.5 3.5 0 010 6.5M18 14.5c2 .8 3.5 2.8 3.5 5.5'],
  ['الرواتب', 'people', 'M3 6h18v12H3zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM6 9v.01M18 15v.01'],
  ['الفروع والمخازن', 'other', 'M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-6h4v6'],
  ['الإيصالات والطباعة', 'other', 'M7 9V3h10v6M7 18H4V9h16v9h-3M7 14h10v7H7z'],
  ['سجل التغييرات', 'other', 'M12 7v5l3 2M4 12a8 8 0 108-8 8 8 0 00-7 4M4 4v4h4'],
  ['نسخة من البيانات', 'other', 'M12 3v11M8 10l4 4 4-4M4 17v4h16v-4']
];
const MENU_STYLE_KEY = 'alnoor-menu';
// Icons, unless this device was set back to the menu on top.
let iconMenu = true;
try { iconMenu = localStorage.getItem(MENU_STYLE_KEY) !== 'bar'; } catch { /* icons */ }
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

const menuIcon = (path, size = 24) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;

function drawMenu() {
  menuPages = MENU_PAGES.filter(item => item.needs.some(menuCan));
  document.body.classList.toggle('icon-menu', iconMenu);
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

// ---- The screen of icons: every screen this employee may use, with what is waiting in it ----
window.renderIconHome = async function () {
  const request = ++salesRequest;
  if (branchNarrowed) { document.getElementById('branch').value = 'all'; branchNarrowed = false; }
  markPage('');
  const tiles = MENU_TILES.map(([page, tone, icon]) => ({ tone, item: menuPages.find(row => row.page === page), icon })).filter(tile => tile.item);
  const withSales = menuPages.some(item => item.page === 'الرئيسية');
  const page = document.querySelector('.page');
  page.innerHTML = `<div class="icon-home${tiles.length < 7 ? ' few' : ''}" id="icon-home">${withSales ? `<button type="button" class="icon-day" id="icon-day">${['مبيعات اليوم', 'المقبوض اليوم', 'على الحساب اليوم'].map(label => `<span><small>${label}</small><b>…</b></span>`).join('')}<em>تفاصيل اليوم</em></button>` : ''}<div class="icon-grid">${tiles.map(({ item, tone, icon }) => `<button type="button" class="icon-tile" data-tile="${item.page}"><span class="icon-box ${tone}">${menuIcon(icon || item.icon, 42)}</span><span>${item.short || item.name || item.page}</span></button>`).join('')}</div></div>`;
  page.querySelectorAll('[data-tile]').forEach(button => button.onclick = () => openNavPage(button.dataset.tile));
  if (withSales) document.getElementById('icon-day').onclick = () => openNavPage('الرئيسية');
  const branch = document.getElementById('branch').value;
  const shops = salesShops().filter(shop => branch === 'all' || shop.id === branch);
  if (!shops.length) return;
  let today;
  try { today = await loadToday(shops, withSales); } catch { /* the icons work without the numbers */ }
  if (request !== salesRequest || !document.getElementById('icon-home')) return;
  if (withSales) {
    const values = today ? [today.net, today.kept.cash + today.kept.card + today.kept.bank_transfer, today.onCredit].map(formatCents) : ['—', '—', '—'];
    page.querySelectorAll('.icon-day b').forEach((box, index) => { box.textContent = values[index]; });
  }
  for (const button of page.querySelectorAll('[data-tile]')) {
    const count = today ? today.waiting.filter(row => row.page === button.dataset.tile).length : 0;
    if (count) button.querySelector('.icon-box').insertAdjacentHTML('beforeend', `<i aria-label="ينتظرك ${count}">${count}</i>`);
  }
};
document.getElementById('home-button').onclick = () => window.renderIconHome();

// Runs after the screen's own click handler.
function markPage(page) {
  const item = MENU_PAGES.find(row => row.page === page);
  document.body.classList.toggle('at-icons', !page);
  document.getElementById('page-name').textContent = page === 'الرئيسية' ? 'اليوم' : item ? item.short || item.name || item.page : '';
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
  const style = document.getElementById('menu-style');
  style.textContent = iconMenu ? 'الرجوع إلى القائمة القديمة' : 'شاشة الأيقونات';
  style.onclick = () => {
    iconMenu = !iconMenu;
    try { localStorage.setItem(MENU_STYLE_KEY, iconMenu ? 'icons' : 'bar'); } catch { /* until the page closes */ }
    document.querySelector('.me').open = false;
    document.body.classList.toggle('icon-menu', iconMenu);
    drawAccount();
    if (iconMenu) window.renderIconHome(); else openNavPage(menuPages[0]?.page);
  };
  document.getElementById('sign-out').onclick = async () => { await db.auth.signOut({ scope: 'local' }); window.location.reload(); };
  document.body.classList.toggle('one-shop', shops.length === 1);
}

// Whoever only sells starts at the sale; the icons are one touch away.
window.openFirstPage = () => { if (iconMenu && menuPages.length && menuPages[0].page !== 'نقطة البيع') window.renderIconHome(); else if (menuPages.length) openNavPage(menuPages[0].page); else document.querySelector('.page').innerHTML = '<div class="empty-cart">لا توجد شاشات متاحة لحسابك. راجع الإدارة.</div>'; };

// Safari on older iPads ignores touch-action for two fingers, so its own zoom gesture is stopped too.
['gesturestart', 'gesturechange'].forEach(name => document.addEventListener(name, event => event.preventDefault(), { passive: false }));
