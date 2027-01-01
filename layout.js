// ---- Screens: one list, opened from the screen of icons ----
// Only what the employee can use is listed. This is for clarity; the database still decides every action.
const MENU_ROLES = {
  shop_manager: code => !['treasury.manage', 'profit.view', 'users.manage'].includes(code),
  assistant_manager: code => !['payroll.view', 'payroll.edit', 'treasury.view', 'treasury.manage', 'profit.view', 'users.manage'].includes(code),
  accountant: code => ['supplier.manage', 'expense.manage', 'reports.view'].includes(code),
  cashier: code => ['pos.sell', 'sale.discount', 'invoice.collect', 'cash.open', 'cash.close', 'expense.create', 'return.request'].includes(code)
};
// page = its data-page name, needs = any one of these permissions, short = its name on the icon.
const MENU_PAGES = [
  { page: 'الرئيسية', needs: ['reports.view'] },
  { page: 'نقطة البيع', name: 'البيع', needs: ['pos.sell'] },
  { page: 'الفواتير', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', needs: ['pos.sell', 'invoice.collect', 'return.request', 'reports.view'] },
  { page: 'العملاء', icon: 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.5-7 8-7s8 3 8 7', needs: ['pos.sell', 'invoice.collect', 'customer.manage'] },
  { page: 'التقارير', icon: 'M5 20V10M12 20V4M19 20v-7', needs: ['reports.view'] },
  { page: 'المبيعات السابقة', needs: ['users.manage'] },
  { page: 'المخزون والأصناف', name: 'الأصناف والكميات', short: 'المخزون', needs: ['inventory.adjust', 'reports.view'] },
  { page: 'التحويلات', needs: ['inventory.transfer'] },
  { page: 'الصندوق والمصاريف', short: 'الصندوق', icon: 'M3 8h18v12H3zM7 8V4h10v4M10 14h4', needs: ['cash.open', 'cash.close', 'expense.create', 'expense.manage'] },
  { page: 'الخزينة', name: 'خزينة المحل', needs: ['treasury.view', 'treasury.manage'] },
  { page: 'المصاريف', needs: ['treasury.view', 'treasury.manage'] },
  { page: 'الموردون', needs: ['supplier.manage', 'treasury.manage'] },
  { page: 'الموظفون والرواتب', name: 'الموظفون', needs: ['users.manage'] },
  { page: 'الرواتب', needs: ['payroll.view'] },
  { page: 'الإيصالات والطباعة', needs: ['shop.settings'] },
  { page: 'الفروع والمخازن', name: 'المحلات والمخازن', needs: ['users.manage'] },
  { page: 'سجل التغييرات', needs: ['users.manage'] },
  { page: 'نسخة من البيانات', needs: ['users.manage'] },
  { page: 'الإعدادات', needs: ['users.manage'] }
];
// The screen of icons: page, colour group, and its drawing where the list above has none.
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
  ['المبيعات السابقة', 'people', 'M12 7v5l3 2M4 12a8 8 0 108-8 8 8 0 00-7 4M4 4v4h4'],
  ['الموظفون والرواتب', 'people', 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.5a3.5 3.5 0 010 6.5M18 14.5c2 .8 3.5 2.8 3.5 5.5'],
  ['الرواتب', 'people', 'M3 6h18v12H3zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM6 9v.01M18 15v.01'],
  ['الفروع والمخازن', 'other', 'M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-6h4v6'],
  ['الإيصالات والطباعة', 'other', 'M7 9V3h10v6M7 18H4V9h16v9h-3M7 14h10v7H7z'],
  ['سجل التغييرات', 'other', 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'],
  ['نسخة من البيانات', 'other', 'M12 3v11M8 10l4 4 4-4M4 17v4h16v-4'],
  ['الإعدادات', 'other', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z']
];
let menuCan = () => true;
let menuPages = [];
let menuWaiting = [];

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
  // Never shown: app.js opens a screen when its button here is pressed (openNavPage).
  const nav = document.querySelector('.nav');
  nav.innerHTML = menuPages.map(item => `<button type="button" data-page="${item.page}"></button>`).join('');
  nav.onclick = event => { const button = event.target.closest('button'); if (button) markPage(button.dataset.page); };
  document.onclick = event => { if (!event.target.closest('.me')) document.querySelector('.me').open = false; };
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
  // Management reaches these through the settings.
  const inside = menuPages.some(item => item.page === 'الإعدادات') ? SETTINGS_LINKS.filter(link => link.inside).map(link => link.page) : [];
  const tiles = MENU_TILES.filter(([name]) => !inside.includes(name)).map(([page, tone, icon]) => ({ tone, item: menuPages.find(row => row.page === page), icon })).filter(tile => tile.item);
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
  menuWaiting = today?.waiting || [];
  for (const button of page.querySelectorAll('[data-tile]')) {
    const count = menuWaiting.filter(row => (inside.includes(row.page) ? 'الإعدادات' : row.page) === button.dataset.tile).length;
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
  window.scrollTo(0, 0);
}

// One touch ends this employee's turn and shows the sign-in for the next one. An open sale waits for whoever started it.
async function quickSignOut() {
  const button = document.getElementById('quick-out');
  button.disabled = true;
  document.body.classList.add('auth-required');
  document.getElementById('auth-gate').hidden = false;
  showAuthMessage('جارٍ الخروج…', false);
  if (window.AlnoorLiveContext.role !== 'executive') { try { sessionStorage.setItem(NEXT_EMPLOYEE_KEY, '1'); } catch { /* the pad opens by touching the field */ } }
  // The server is told, but a slow or missing connection does not keep anyone signed in on this device.
  await Promise.race([db.auth.signOut({ scope: 'local' }).catch(() => {}), new Promise(resolve => setTimeout(resolve, 1500))]);
  localStorage.removeItem(IDLE_KEY);
  localStorage.removeItem(`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`);
  window.location.reload();
}

function drawAccount() {
  const context = window.AlnoorLiveContext;
  const shops = salesShops();
  document.getElementById('user-avatar').textContent = context.name.slice(0, 1);
  document.getElementById('user-name').textContent = context.name;
  document.getElementById('user-role').textContent = context.role === 'executive' ? 'الإدارة' : shops.map(shop => receiptShopName(shop.name)).join('، ');
  // Opened from its icon, the page has no browser button for this.
  document.getElementById('reload-app').onclick = () => window.location.reload();
  document.getElementById('quick-out').onclick = quickSignOut;
  document.body.classList.toggle('one-shop', shops.length === 1);
}

// Whoever only sells starts at the sale; the icons are one touch away.
window.openFirstPage = () => { if (menuPages.length && menuPages[0].page !== 'نقطة البيع') window.renderIconHome(); else if (menuPages.length) openNavPage(menuPages[0].page); else document.querySelector('.page').innerHTML = '<div class="empty-cart">لا توجد شاشات متاحة لحسابك. راجع الإدارة.</div>'; };

// Safari on older iPads ignores touch-action for two fingers, so its own zoom gesture is stopped too.
['gesturestart', 'gesturechange'].forEach(name => document.addEventListener(name, event => event.preventDefault(), { passive: false }));
