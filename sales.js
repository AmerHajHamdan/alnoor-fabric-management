// ---- Cash sessions, sales, invoices and collections (live) ----
const PAYMENT_LABELS = { cash: 'نقدًا', card: 'بطاقة', bank_transfer: 'حوالة بنكية' };
// 'deposit' is money the customer left earlier: it pays, but nothing enters the drawer.
const METHOD_LABELS = { ...PAYMENT_LABELS, deposit: 'من رصيد العميل', past: 'قبل هذا النظام' };
const SALES_ERRORS = {
  'no open session': 'الصندوق مغلق. افتح الصندوق أولًا.',
  'session already open': 'الصندوق مفتوح من قبل في هذا المحل.',
  'shop is not active': 'المحل موقوف.',
  'invalid amount': 'أدخل مبلغًا صحيحًا، بمنزلتين عشريتين على الأكثر.',
  'invalid payment': 'أدخل مبلغًا أكبر من صفر، بمنزلتين عشريتين على الأكثر.',
  'invalid quantity': 'الكمية غير صحيحة. المتر يقبل منزلتين عشريتين، والقطعة أعدادًا صحيحة.',
  'invalid discount': 'الخصم أكبر من قيمة الأصناف.',
  'discount not allowed': 'لا تملك صلاحية الخصم.',
  'discount above limit': 'الخصم أكبر من المسموح لك. اطلبه من المدير أو الإدارة.',
  'price changed': 'تغيّر سعر أحد الأصناف. راجع الإجمالي الجديد والدفع ثم احفظ مرة أخرى.',
  'insufficient stock': 'الكمية المطلوبة أكبر من المتوفر الآن. راجع كميات الفاتورة.',
  'item is not active': 'أحد الأصناف أُوقف. احذفه من الفاتورة.',
  'item has no price': 'أحد الأصناف بلا سعر. تحدده الإدارة من شاشة المخزون.',
  'customer not in shop': 'العميل غير متاح في هذا المحل.',
  'customer has opening balance': 'على العميل دين سابق مسجل. اجعله صفرًا قبل نقل فواتيره القديمة حتى لا يُحسب الدين مرتين.',
  'customer has past invoices': 'فواتير العميل القديمة منقولة كما هي، ودينه السابق محسوب فيها.',
  'item not listed': 'هذا الصنف غير موجود في أصناف البرنامج، فلا يمكن إرجاعه إلى المخزون.',
  'past invoice in use': 'سُجّل تحصيل أو مرتجع على هذه الفاتورة هنا، فلا يمكن حذفها.',
  'customer has records': 'لهذا العميل فواتير أو إيداعات أو أسماء مدموجة، فلا يُحذف حتى لا تضيع السجلات. استخدم «أرشفة» ليختفي من القوائم ويبقى سجله.',
  'unknown item': 'في الفواتير صنف أو لون غير موجود في البرنامج.',
  'customer required': 'اختر العميل لتسجيل المتبقي على حسابه.',
  'payment exceeds balance': 'المبلغ أكبر من المتبقي على الفاتورة.',
  'invalid price': 'أدخل سعرًا أكبر من صفر، بمنزلتين بعد الفاصلة على الأكثر.',
  'price change not allowed': 'لا تملك صلاحية تغيير السعر في هذا المحل.',
  'invalid card fee': 'عمولة البطاقة من 0 إلى 10%، بمنزلتين بعد الفاصلة على الأكثر.',
  'invalid cut extra': 'زيادة القص للمحل من 0 إلى 100 سم، بخطوات 5 سم.',
  'invalid customer': 'أدخل اسم العميل، وراجع طول الاسم والهاتف.',
  'customers cannot be merged': 'لا يمكن دمج هذين العميلين. تأكد أنهما من محل واحد وغير مؤرشفين، ثم حدّث الشاشة.',
  'phone already used': 'هذا الهاتف مسجل لعميل آخر في المحل. ابحث عنه بالرقم.',
  'method after closing': 'أُقفل الصندوق الذي سُجّلت فيه الدفعة. التغيير بعد الإقفال للإدارة فقط.',
  'count too low': 'المعدود عند الإقفال أقل من هذا المبلغ، فلم يُحسب معه. اختر «في مكانه الصحيح».',
  'deposit too low': 'المبلغ أكبر من رصيد العميل الآن. راجع الرصيد ثم حاول مرة أخرى.',
  'expense details required': 'اكتب تفاصيل المصروف.',
  'invalid category': 'هذا التصنيف لم يعد متاحًا.',
  'discount after return': 'على الفاتورة مرتجع، فلا يمكن خصم مبلغ منها عند التحصيل. سجّل الدفعة بلا خصم.',
  'return reason required': 'اكتب سبب المرتجع.',
  'return quantity too large': 'الكمية أكبر مما بقي على الفاتورة من هذا الصنف.',
  'return already pending': 'على هذه الفاتورة طلب مرتجع سابق لم يكتمل. أكمله أو ارفضه أولًا.',
  'return already decided': 'اتُّخذ القرار في هذا الطلب من قبل.',
  'refund changed': 'سُجّلت دفعة جديدة فتغيّر المبلغ المردود. راجعه ثم وافق مرة أخرى.',
  'employee is not active in this shop': 'هذا الموظف غير نشط في المحل.'
};
const SALE_CART_KEY = 'alnoor-sale-cart-v1';
const emptySaleCart = shopId => ({ userId: window.AlnoorLiveContext?.userId, shopId, items: [], customerId: '', method: '', split: false, amounts: {}, note: '', pending: null });
let salesRequest = 0;
let saleCart = null;
let saleParked = []; // other open invoices, waiting for their customers
let saleData = null;
let saleStep = 'items'; // items, pay or done
let saleDone = null; // The invoice just saved, until the next one starts.
let cashData = null;
let invoiceState = { rows: [], filter: 'unpaid', selectedId: null, search: '', limit: 100 };

let branchNarrowed = false; // True while a one-shop screen, not the person, chose the shop.
const salesShops = () => window.AlnoorDemo.shops.filter(shop => shop.active);
// Selling and cash belong to one shop, so "all shops" falls back to the first one; the page shows which.
function salesShop() {
  const branch = document.getElementById('branch');
  const shop = salesShops().find(row => row.id === branch.value) || salesShops()[0];
  if (shop && branch.value !== shop.id) { branch.value = shop.id; branchNarrowed = true; }
  return shop;
}
const westernDigits = text => String(text).trim().replace(/[٠-٩]/g, digit => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)).replace('٫', '.');
// Returns whole hundredths, or null when the text is not an amount.
function readCents(id) {
  const text = westernDigits(document.getElementById(id).value) || '0';
  return /^\d{1,7}(\.\d{1,2})?$/.test(text) ? toCents(text) : null;
}
const moneyText = cents => `${formatCents(cents)} د.ل`;
const timeText = value => new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Tripoli', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const staffName = (staff, userId) => userId === window.AlnoorLiveContext.userId ? window.AlnoorLiveContext.label : staff.get(userId) || 'الإدارة';

function salesErrorText(error) {
  if (SALES_ERRORS[error?.message]) return SALES_ERRORS[error.message];
  if (error?.code === '42501') return 'لا تملك صلاحية تنفيذ هذه العملية.';
  if (error?.code === '23505') return 'هذا الاسم مستخدم من قبل.';
  if (!error?.code) return 'انقطع الاتصال. تحقق من الإنترنت ثم حاول مرة أخرى.';
  return error.message;
}

function showSalesMessage(text = '') {
  const message = document.getElementById('sales-message') || document.getElementById('live-customer-message');
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
}

async function callSales(name, values) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw error;
  return data;
}

// Sends one operation. Without an answer from the server the form stays locked, so that the
// retry carries the same values and request id and can never be recorded twice.
async function sendSalesForm(button, name, values, reload, done) {
  const fields = button.closest('[data-form]').querySelectorAll('input,select,button');
  const label = button.dataset.label || (button.dataset.label = button.textContent);
  const send = async () => {
    const request = salesRequest;
    fields.forEach(field => { field.disabled = true; });
    showSalesMessage();
    let result;
    try {
      result = await callSales(name, values);
    } catch (error) {
      if (request !== salesRequest || !button.isConnected) return;
      const unsure = !error.code;
      if (!unsure && /session|already|changed/.test(error.message)) { await reload(); showSalesMessage(salesErrorText(error)); return; }
      fields.forEach(field => { field.disabled = unsure; });
      button.disabled = false;
      button.textContent = unsure ? 'إعادة المحاولة' : label;
      if (unsure) button.onclick = send;
      else button.onclick = button.originalClick;
      showSalesMessage(unsure ? 'انقطع الاتصال قبل وصول الرد. اضغط «إعادة المحاولة»؛ لن تُسجّل العملية مرتين.' : salesErrorText(error));
      return;
    }
    if (request !== salesRequest || !button.isConnected) return;
    await reload();
    showSalesMessage(done(result));
  };
  button.originalClick ||= button.onclick;
  await send();
}

async function loadOpenSession(shopId) {
  const { data, error } = await db.from('cash_sessions').select('id,opened_by,opened_at').eq('shop_id', shopId).eq('state', 'open').maybeSingle();
  if (error) throw error;
  return data;
}

async function loadStaff() {
  const rows = await fetchAllRows(() => db.from('employee_profiles').select('user_id,full_name').eq('company_id', window.AlnoorLiveContext.companyId).order('user_id'));
  return new Map(rows.map(row => [row.user_id, row.full_name]));
}

const mayInShop = (shopId, code) => callSales('user_has_shop_permission', { target_shop_id: shopId, permission_code: code });
const openNavPage = name => document.querySelector(`[data-page="${name}"]`)?.click();

document.getElementById('branch').addEventListener('change', () => {
  if (!window.AlnoorLiveContext) return;
  branchNarrowed = false;
  if (document.getElementById('sale-screen')) window.renderLivePOS();
  else if (document.getElementById('cash-screen')) window.renderLiveCash();
  else if (document.getElementById('sales-invoice-list')) window.renderLiveInvoices();
  else if (document.getElementById('home-screen')) window.renderConnectedHome();
  else if (document.getElementById('icon-home')) window.renderIconHome();
  else if (document.getElementById('receipts-form')) window.renderLiveReceipts();
});

// ---- Point of sale ----
// Each employee has own open invoices on the device, kept there when the app closes or the employee signs out.
const saleCartKey = () => `${SALE_CART_KEY}:${window.AlnoorLiveContext.userId}`;
const saveSaleCart = () => { try { localStorage.setItem(saleCartKey(), JSON.stringify({ current: saleCart, parked: saleParked })); sessionStorage.removeItem(saleCartKey()); } catch { /* the cart still works without storage */ } };
function readSaleCarts() {
  try {
    const kept = JSON.parse(localStorage.getItem(saleCartKey()));
    // Before there could be several, one cart was kept for as long as the page was open.
    return kept || { current: JSON.parse(sessionStorage.getItem(saleCartKey())), parked: [] };
  } catch { return { current: null, parked: [] }; /* unreadable: start empty */ }
}
function restoreSaleCart(shopId) {
  if (!saleCart) {
    const { current, parked } = readSaleCarts();
    const mine = cart => cart?.userId === window.AlnoorLiveContext.userId;
    saleCart = mine(current) ? current : null;
    saleParked = parked.filter(mine);
  }
  if (saleCart && (saleCart.shopId === shopId || saleCart.pending)) return;
  // Another shop was opened: its own invoice comes forward and this one waits for the return.
  if (saleCart?.items.length) saleParked.push(saleCart);
  saleCart = saleParked.find(cart => cart.shopId === shopId) || emptySaleCart(shopId);
  saleParked = saleParked.filter(cart => cart !== saleCart);
}

// ---- Several open invoices: one customer waits while another is served ----
const MOST_OPEN_SALES = 8;
const parkedHere = () => saleParked.filter(cart => cart.shopId === saleData.shop.id);
function numberSaleCart() {
  if (saleCart.no) return;
  const taken = new Set(parkedHere().map(cart => cart.no));
  saleCart.no = 1;
  while (taken.has(saleCart.no)) saleCart.no++;
}
// What was stopped, or is no longer allowed since the invoice was opened, leaves it.
function tidySaleCart() {
  if (saleCart.pending) return '';
  const known = saleCart.items.filter(item => saleData.variants.has(item.id));
  const dropped = known.length < saleCart.items.length;
  saleCart.items = known;
  if (!saleData.mayDiscount) { for (const item of saleCart.items) delete item.price; delete saleCart.amounts.discount; }
  if (!saleData.customers.some(customer => customer.id === saleCart.customerId)) saleCart.customerId = '';
  dropUnusableDeposit();
  return dropped ? 'حُذف من الفاتورة صنف موقوف أو لا يُباع في هذا المحل. راجع الإجمالي.' : '';
}
// Without a cart a new invoice opens. The one on the screen waits, unless it is empty.
function switchSaleCart(cart = null) {
  if (saleCart.pending) return showSalesMessage('أكمل حفظ الفاتورة الحالية أولًا.');
  if (!cart && parkedHere().length + 1 >= MOST_OPEN_SALES) return showSalesMessage(`أكثر عدد من الفواتير المفتوحة معًا ${MOST_OPEN_SALES}. أكمل واحدة منها أولًا.`);
  saleParked = saleParked.filter(row => row !== cart);
  if (saleCart.items.length) { numberSaleCart(); saleParked.push(saleCart); }
  saleCart = cart || emptySaleCart(saleData.shop.id);
  saleDone = null;
  showSalesMessage(tidySaleCart());
  setSaleStep('items');
  drawSaleProducts();
  drawSaleCart();
}
function drawSaleTabs() {
  const box = document.getElementById('sale-tabs');
  const parked = parkedHere();
  numberSaleCart();
  const carts = [...parked, ...(saleDone ? [] : [saleCart])].sort((a, b) => a.no - b.no);
  const total = cart => cart.items.reduce((sum, item) => sum + (saleData.variants.has(item.id) ? saleLineCents(item) : 0), 0) - (toCents(cart.amounts.discount || 0) || 0);
  box.hidden = !parked.length && (saleDone || !saleCart.items.length);
  // With one invoice only a phone needs the row; elsewhere the button stands beside the invoice.
  box.classList.toggle('single', !parked.length);
  box.innerHTML = `${parked.length ? carts.map(cart => `<button data-sale-tab="${cart.no}" aria-pressed="${cart === saleCart}"><b>${escapeLiveText(saleData.customers.find(row => row.id === cart.customerId)?.name || `فاتورة ${cart.no}`)}</b><small>${formatCents(total(cart))}</small></button>`).join('') : ''}<button class="sale-tab-new" data-new-sale ${saleDone || saleCart.items.length ? '' : 'disabled'}>+ فاتورة أخرى</button>`;
  box.querySelectorAll('[data-sale-tab]').forEach(button => button.onclick = () => {
    const cart = carts.find(row => row.no === Number(button.dataset.saleTab));
    if (cart !== saleCart) switchSaleCart(cart);
  });
  document.querySelectorAll('[data-new-sale]').forEach(button => button.onclick = () => switchSaleCart());
}
// A cart line may carry its own price for this sale only.
const salePrice = item => item.price ?? toCents(saleData.variants.get(item.id).price_lyd);
const saleLineCents = item => Math.round(item.hundredths * salePrice(item) / 100);
// What is given above the sold length at the cut, in centimetres: the shop's usual, or what was set for this line.
const saleExtra = item => saleData.variants.get(item.id).unit !== 'meter' ? 0 : item.extra ?? saleData.cutExtra;
const saleStock = variantId => saleData.stock.get(`${saleData.shop.warehouseId}:${variantId}`) || 0;
const saleSubtotal = () => saleCart.items.reduce((sum, item) => sum + saleLineCents(item), 0);
// What is taken off the list prices and off the whole, against the most this employee may give. The database checks it again.
function discountProblem(discount) {
  const limit = saleData.discountLimit;
  if (limit === null) return '';
  let [full, off] = [0, discount];
  for (const item of saleCart.items) {
    const list = Math.round(item.hundredths * toCents(saleData.variants.get(item.id).price_lyd) / 100);
    full += Math.max(list, saleLineCents(item));
    off += Math.max(0, list - saleLineCents(item));
  }
  return off > Math.round(full * Math.round(limit * 100) / 10000) ? `أعلى خصم مسموح لك ${Number(limit)}%، مع تخفيض الأسعار.` : '';
}

window.renderLivePOS = async function (message = '', done = null) {
  const request = ++salesRequest;
  saleDone = done;
  let shop = salesShop();
  if (!shop) { document.querySelector('.page').innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  restoreSaleCart(shop.id);
  // An unanswered sale must be settled in its own shop first.
  if (saleCart.pending && saleCart.shopId !== shop.id) {
    shop = salesShops().find(row => row.id === saleCart.shopId) || shop;
    document.getElementById('branch').value = shop.id;
    message = 'توجد فاتورة لم يصل رد حفظها في هذا المحل. اضغط «إعادة المحاولة» أولًا.';
  }
  // A refused or unanswered sale opens on the payment, where it is sent again.
  saleStep = done ? 'done' : saleCart.pending || message ? 'pay' : 'items';
  document.querySelector('.page').innerHTML = `<div class="sale-block" id="sale-session">جارٍ التحميل…</div><div class="hint" id="sales-message" role="status" hidden></div><div class="sale-tabs" id="sale-tabs" role="group" aria-label="الفواتير المفتوحة" hidden></div><div class="sale" id="sale-screen" data-step="${saleStep}"><button class="sale-plain sale-customer-open phone-customer"></button><section class="sale-goods" aria-label="الأصناف"><div id="sale-list" class="sale-goods-list"><div class="category-chips" id="sale-chips" hidden></div><div class="sale-grid" id="sale-products"></div></div><div id="sale-colors" hidden></div></section><section class="sale-side" id="sale-panel" aria-label="الفاتورة"></section><button class="sale-main sale-bar" id="sale-bar" hidden></button></div>`;
  showSalesMessage(message);
  try {
    const [products, variants, stock, customers, session, maySell, mayDiscount, deposits, categories, discountLimit, { data: cut, error: cutError }] = await Promise.all([
      fetchAllRows(() => db.from('products').select('id,code,name,image_path,category_id,shop_ids').eq('company_id', window.AlnoorLiveContext.companyId).eq('active', true).order('code').order('id')),
      fetchAllRows(() => db.from('product_variants').select('id,product_id,color_code,color_name,unit,price_lyd,active').eq('active', true).order('id')),
      fetchAllRows(() => db.from('stock_levels').select('warehouse_id,variant_id,quantity').order('warehouse_id').order('variant_id')),
      fetchAllRows(() => db.from('customers').select('id,name,phone,area,marketer_id,archived_at').eq('shop_id', shop.id).order('name').order('id')),
      loadOpenSession(shop.id),
      mayInShop(shop.id, 'pos.sell'),
      mayInShop(shop.id, 'sale.discount'),
      loadDeposits([shop.id]),
      loadCategories(),
      callSales('user_discount_limit', { p_shop_id: shop.id }),
      db.from('shops').select('cut_extra').eq('id', shop.id).single()
    ]);
    if (cutError) throw cutError;
    if (request !== salesRequest || !document.getElementById('sale-screen')) return;
    const byProduct = new Map(products.filter(product => soldIn(product, shop.id)).map(product => [product.id, { ...product, colors: [] }]));
    const known = variants.filter(variant => byProduct.has(variant.product_id)).sort((a, b) => a.color_code.localeCompare(b.color_code, 'en', { numeric: true }));
    for (const variant of known) byProduct.get(variant.product_id).colors.push(variant);
    // The chosen category stays from one sale to the next.
    saleData = { shop, cutExtra: toHundredths(cut.cut_extra), session, maySell, mayDiscount, discountLimit, deposits, categories, category: saleData?.category || '', products: [...byProduct.values()].filter(product => product.colors.length), byProduct, variants: new Map(known.map(variant => [variant.id, variant])), stock: new Map(stock.map(row => [`${row.warehouse_id}:${row.variant_id}`, toHundredths(row.quantity)])), customers: customers.filter(customer => !customer.archived_at) };
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('sale-screen')) return;
    document.getElementById('sale-session').textContent = `تعذر تحميل نقطة البيع. ${salesErrorText(error)}`;
    return;
  }
  const dropped = tidySaleCart();
  if (dropped) showSalesMessage(dropped);
  const block = document.getElementById('sale-session');
  block.hidden = !saleBlockReason();
  block.textContent = saleBlockReason();
  if (!saleData.session && saleData.maySell) {
    const open = document.createElement('button');
    open.className = 'sale-plain';
    open.textContent = 'فتح الصندوق';
    open.onclick = () => openNavPage('الصندوق والمصاريف');
    block.append(open);
  }
  drawSaleProducts();
  drawSaleCart();
};

function saleBlockReason() {
  if (!saleData.maySell) return 'لا تملك صلاحية البيع في هذا المحل.';
  if (!saleData.session) return SALES_ERRORS['no open session'];
  return '';
}

// Until the first picture is added, the screen stays without empty frames.
const salePicture = product => saleData.products.some(row => row.image_path) ? productPicture(product) : '';

function setSaleStep(step) {
  if (step === document.getElementById('sale-screen').dataset.step) { saleStep = step; return; }
  saleStep = step;
  document.getElementById('sale-screen').dataset.step = step;
  window.scrollTo(0, 0);
}

function drawSaleProducts() {
  const inCategory = drawCategoryChips('sale-chips', saleData, saleData.products, drawSaleProducts);
  const rows = saleData.products.filter(inCategory);
  document.getElementById('sale-list').hidden = false;
  document.getElementById('sale-colors').hidden = true;
  const box = document.getElementById('sale-products');
  box.innerHTML = rows.map(product => {
    const unit = product.colors[0].unit;
    const prices = product.colors.map(color => toCents(color.price_lyd));
    const low = Math.min(...prices);
    const total = product.colors.reduce((sum, color) => sum + saleStock(color.id), 0);
    return `<button class="sale-card" data-product="${product.id}">${salePicture(product)}<strong>${escapeLiveText(product.code)}</strong><b>${escapeLiveText(product.name)}</b><span><span class="${total > 0 ? '' : 'sale-none'}">${formatQuantity(total, unit)} ${INVENTORY_UNITS[unit]}</span><b>${low === Math.max(...prices) ? '' : 'من '}${formatCents(low)}</b></span></button>`;
  }).join('') || `<div class="sale-empty">${saleData.products.length ? 'لا توجد أصناف في هذا التصنيف.' : 'لا توجد أصناف لهذا المحل بعد. تضيفها الإدارة من شاشة المخزون.'}</div>`;
  box.scrollTop = 0;
  box.querySelectorAll('[data-product]').forEach(button => button.onclick = () => {
    const product = saleData.byProduct.get(button.dataset.product);
    if (product.colors.length === 1) addSaleItem(product.colors[0]);
    else showSaleColors(product);
  });
}

// What the other warehouses hold is asked for, so the colours stay small and show this shop's stock only.
const otherWarehouses = () => window.AlnoorDemo.warehouses.filter(row => row.active && row.id !== saleData.shop.warehouseId);
function showOtherStock(product, colors) {
  const stores = [...window.AlnoorDemo.warehouses.filter(row => row.id === saleData.shop.warehouseId), ...otherWarehouses()];
  const view = document.createElement('dialog');
  view.className = 'keypad stock-view';
  view.setAttribute('aria-label', 'رصيد المخازن');
  view.innerHTML = `<div class="keypad-name"><b>رصيد المخازن · ${escapeLiveText(product.name)}</b><small>${INVENTORY_UNITS[colors[0].unit]}</small></div><div class="stock-rows"><table><thead><tr><th>اللون</th>${stores.map(row => `<th>${escapeLiveText(row.name.replace(/^مخزن\s+/, ''))}</th>`).join('')}</tr></thead><tbody>${colors.map(color => `<tr><th>${escapeLiveText(color.color_code)}</th>${stores.map(row => { const count = saleData.stock.get(`${row.id}:${color.id}`) || 0; return `<td class="${count > 0 ? '' : 'none'}">${formatQuantity(count, color.unit)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div><button class="sale-main">إغلاق</button>`;
  view.querySelector('.sale-main').onclick = () => view.close();
  view.onclose = () => view.remove();
  document.body.append(view);
  view.showModal();
  view.querySelector('.sale-main').focus();
}

function showSaleColors(product) {
  const same = new Set(product.colors.map(color => toCents(color.price_lyd))).size === 1;
  const box = document.getElementById('sale-colors');
  const unit = product.colors[0].unit;
  box.innerHTML = `<div class="sale-title"><button class="sale-plain" id="sale-colors-back">كل الأصناف</button>${product.image_path ? productPicture(product) : ''}<div><h1>اختر لون ${escapeLiveText(product.name)}</h1><div class="sale-note">${escapeLiveText(product.code)}${same ? ` · ${moneyText(toCents(product.colors[0].price_lyd))} لل${INVENTORY_UNITS[unit]}` : ''}</div></div>${otherWarehouses().length ? '<button class="sale-plain" id="sale-others">المخازن الأخرى</button>' : ''}</div><div class="sale-grid small">${product.colors.map(color => {
    const own = saleStock(color.id);
    // "اللون 05" under 05 says nothing more, so only a real name is written.
    const name = color.color_name && color.color_name !== color.color_code && color.color_name !== `اللون ${color.color_code}` ? `<b>${escapeLiveText(color.color_name)}</b>` : '';
    return `<button class="sale-card" data-color="${color.id}"><strong>${escapeLiveText(color.color_code)}</strong>${name}<span>${same ? '' : `<b>${formatCents(toCents(color.price_lyd))}</b>`}<span class="${own > 0 ? '' : 'sale-none'}">${formatQuantity(own, color.unit)} ${INVENTORY_UNITS[color.unit]}</span></span></button>`;
  }).join('')}</div>`;
  document.getElementById('sale-list').hidden = true;
  box.hidden = false;
  window.scrollTo(0, 0);
  const back = () => { drawSaleProducts(); document.querySelector(`[data-product="${product.id}"]`)?.focus(); };
  document.getElementById('sale-colors-back').onclick = back;
  document.getElementById('sale-others')?.addEventListener('click', () => showOtherStock(product, product.colors));
  document.getElementById('sale-colors-back').focus();
  // The item stays open, for another of its colours, until another item is wanted.
  box.querySelectorAll('[data-color]').forEach(button => button.onclick = () => addSaleItem(saleData.variants.get(button.dataset.color)));
  markSaleColors();
}

// What is already on the invoice shows on its colour.
function markSaleColors() {
  document.querySelectorAll('#sale-colors [data-color]').forEach(button => {
    const item = saleCart.items.find(row => row.id === button.dataset.color);
    const unit = saleData.variants.get(button.dataset.color).unit;
    button.classList.toggle('chosen', Boolean(item));
    button.querySelector('.chosen-note')?.remove();
    if (item) button.insertAdjacentHTML('beforeend', `<em class="chosen-note">في الفاتورة ${formatQuantity(item.hundredths, unit)}</em>`);
  });
}

function addSaleItem(variant) {
  if (saleCart.pending) return showSalesMessage('أكمل حفظ الفاتورة الحالية أولًا.');
  if (!toCents(variant.price_lyd)) return showSalesMessage(SALES_ERRORS['item has no price']);
  const known = saleCart.items.find(row => row.id === variant.id);
  if (!known) saleCart.items.push({ id: variant.id, hundredths: 100 });
  saleDone = null;
  showSalesMessage();
  setSaleStep('items');
  drawSaleCart();
  showSaleKeypad(variant.id, 'quantity', !known);
}

// The quantity of one line and, for this sale only, its price.
function showSaleKeypad(id, field, added = false) {
  const item = saleCart.items.find(row => row.id === id);
  const variant = saleData.variants.get(id);
  const product = saleData.byProduct.get(variant.product_id);
  const listPrice = toCents(variant.price_lyd);
  const unit = INVENTORY_UNITS[variant.unit];
  const read = values => ({ hundredths: Number(values.quantity) ? toHundredths(values.quantity) : 0, price: Number(values.price) ? toCents(values.price) : 0 });
  // The extra is seen here only: it is not on the invoice, the receipt or the cutting ticket.
  let extra = saleExtra(item);
  const cuts = variant.unit === 'meter';
  const pad = openNumberPad({
    name: `${escapeLiveText(product.name)} · ${escapeLiveText(variant.color_name || variant.color_code)}`,
    about: `المتوفر ${formatQuantity(saleStock(id), variant.unit)} ${unit}`,
    extra: `<div class="sale-links">${otherWarehouses().length ? '<button class="sale-link" id="keypad-others">رصيده في المخازن الأخرى</button>' : ''}${added ? '' : '<button class="sale-link remove" id="keypad-remove">حذف من الفاتورة</button>'}</div>${cuts ? '<div class="keypad-extra" role="group" aria-label="زيادة القص"><span>زيادة القص</span><button class="sale-plain" data-extra="-1" aria-label="تقليل زيادة القص">−</button><b role="status" id="keypad-extra"></b><button class="sale-plain" data-extra="1" aria-label="رفع زيادة القص">+</button></div>' : ''}`,
    fields: [
      { key: 'quantity', label: `الكمية (${unit})`, value: formatQuantity(item.hundredths, variant.unit), pattern: variant.unit === 'piece' ? /^\d{0,5}$/ : /^\d{0,5}(\.\d{0,2})?$/ },
      ...(saleData.mayDiscount ? [{ key: 'price', label: `سعر ال${unit} (د.ل)`, value: formatCents(salePrice(item)), pattern: /^\d{0,5}(\.\d{0,2})?$/ }] : [])
    ],
    field,
    reset: { label: `السعر الأصلي ${formatCents(listPrice)}`, values: { price: formatCents(listPrice) }, hidden: values => !saleData.mayDiscount || read(values).price === listPrice },
    check: values => {
      const { hundredths } = read(values);
      const price = saleData.mayDiscount ? read(values).price : salePrice(item);
      const lowest = saleData.discountLimit === null ? 0 : Math.ceil(listPrice * (10000 - Math.round(saleData.discountLimit * 100)) / 10000);
      return { problem: !hundredths ? 'اكتب الكمية.' : !price ? 'اكتب السعر.' : price < lowest ? `أقل سعر مسموح لك ${formatCents(lowest)}.` : '', note: `المجموع ${moneyText(Math.round(hundredths * price / 100))}${hundredths + extra > saleStock(id) ? ' · أكثر من الرصيد المسجل' : ''}` };
    },
    done: values => {
      const { hundredths, price } = read(values);
      item.hundredths = hundredths;
      if (extra === saleData.cutExtra) delete item.extra;
      else item.extra = extra;
      if (!saleData.mayDiscount || price === listPrice) delete item.price;
      else item.price = price;
      drawSaleCart();
    },
    cancel: () => { if (added) { saleCart.items = saleCart.items.filter(row => row !== item); drawSaleCart(); } }
  });
  const drawExtra = () => {
    pad.querySelector('#keypad-extra').textContent = extra ? `${extra} سم` : 'بلا';
    pad.querySelector('[data-extra="-1"]').disabled = !extra;
    pad.querySelector('[data-extra="1"]').disabled = extra >= 2000;
  };
  if (cuts) {
    pad.querySelectorAll('[data-extra]').forEach(button => button.onclick = () => { extra = Math.max(0, extra + 5 * Number(button.dataset.extra)); drawExtra(); });
    drawExtra();
  }
  pad.querySelector('#keypad-remove')?.addEventListener('click', () => {
    pad.close();
    saleCart.items = saleCart.items.filter(row => row !== item);
    if (!saleCart.items.length) setSaleStep('items');
    drawSaleCart();
  });
  pad.querySelector('#keypad-others')?.addEventListener('click', () => showOtherStock(product, [variant]));
}

// The discount belongs to the whole invoice and is entered beside the items, before the payment.
const saleDiscount = () => toCents(saleCart.amounts.discount || 0) || 0;
function showDiscountKeypad() {
  const subtotal = saleSubtotal();
  const read = values => Number(values.discount) ? toCents(values.discount) : 0;
  openNumberPad({
    name: 'خصم على الفاتورة',
    about: `المجموع ${moneyText(subtotal)}`,
    fields: [{ key: 'discount', label: 'الخصم (د.ل)', value: saleDiscount() ? formatCents(saleDiscount()) : '', pattern: /^\d{0,6}(\.\d{0,2})?$/ }],
    reset: { label: 'بلا خصم', values: { discount: '' }, hidden: values => !read(values) },
    check: values => ({ problem: read(values) > subtotal ? SALES_ERRORS['invalid discount'] : discountProblem(read(values)), note: `المطلوب ${moneyText(subtotal - read(values))}` }),
    done: values => {
      if (read(values)) saleCart.amounts.discount = formatCents(read(values));
      else delete saleCart.amounts.discount;
      drawSaleCart();
    }
  });
}

const SALE_METHODS = { deposit: 'من رصيده', cash: 'نقدًا', card: 'بطاقة', bank_transfer: 'حوالة', credit: 'على الحساب' };
// What each customer has left with the shop, in hundredths; customers without a balance are not listed.
const loadDeposits = async shopIds => new Map(shopIds.length ? Object.entries(await callSales('customer_deposit_balances', { p_shop_ids: shopIds })).map(([id, amount]) => [id, toCents(amount)]) : []);
const saleDeposit = () => saleData.deposits.get(saleCart.customerId) || 0;
function dropUnusableDeposit() {
  if (saleDeposit()) return;
  if (saleCart.method === 'deposit') saleCart.method = '';
  delete saleCart.amounts.deposit;
}
const saleCountText = count => count === 1 ? 'صنف واحد' : count === 2 ? 'صنفان' : `${count} ${count > 10 ? 'صنفًا' : 'أصناف'}`;

function drawSaleCart() {
  markSaleColors();
  const panel = document.getElementById('sale-panel');
  const bar = document.getElementById('sale-bar');
  if (saleDone) {
    panel.innerHTML = `<div class="sale-done"><svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="28" fill="#2f6b4f"></circle><path d="M16 29l8 8 16-18" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"></path></svg><h2 role="status">${saleDone.credit ? 'حُفظت' : 'دُفعت'} الفاتورة <bdi>${escapeLiveText(saleDone.number)}</bdi></h2><div>${moneyText(saleDone.total)}${saleDone.credit ? `، ${saleDone.credit === saleDone.total ? 'كلها' : `منها ${moneyText(saleDone.credit)}`} على حساب ${escapeLiveText(saleDone.customer)}` : '، مدفوعة بالكامل'}.</div><button class="sale-main" id="sale-print">طباعة الإيصال</button><button class="sale-plain" id="sale-ticket">تذكرة القص</button><button class="sale-plain" id="sale-next">بيع جديد</button></div>`;
    document.getElementById('sale-print').onclick = event => window.printReceipt(event.currentTarget, saleDone.id);
    document.getElementById('sale-ticket').onclick = event => printCutTicket(event.currentTarget, saleDone.id);
    document.getElementById('sale-next').onclick = () => { saleDone = null; showSalesMessage(); setSaleStep('items'); drawSaleCart(); };
    drawSaleTabs();
    return;
  }
  const amount = (key, label) => `<div class="sale-field"><label for="sale-amount-${key}">${label}</label><input id="sale-amount-${key}" data-amount="${key}" inputmode="decimal" dir="ltr" placeholder="0" value="${escapeLiveText(saleCart.amounts[key] || '')}"></div>`;
  const items = saleCart.items.filter(item => saleData.variants.has(item.id)).map(item => {
    const variant = saleData.variants.get(item.id);
    const product = saleData.byProduct.get(variant.product_id);
    const name = `${escapeLiveText(product.name)} · ${escapeLiveText(variant.color_name || variant.color_code)}`;
    const [changed, count] = [item.price !== undefined, `${formatQuantity(item.hundredths, variant.unit)} ${INVENTORY_UNITS[variant.unit]}`];
    return `<button class="sale-line" data-line="${item.id}" aria-label="${name}، ${count}، ${formatCents(saleLineCents(item))}. اضغط للتعديل أو الحذف"><span class="sale-line-info"><b>${name}</b><small><bdi>${escapeLiveText(product.code)}</bdi> · <strong><bdi>${count}</bdi></strong> × ${changed ? `<s>${formatCents(toCents(variant.price_lyd))}</s> ` : ''}${formatCents(salePrice(item))}</small><small class="sale-over" data-over="${item.id}" hidden>أكثر من الرصيد (${formatQuantity(saleStock(item.id), variant.unit)})</small></span><span class="item-sum">${formatCents(saleLineCents(item))}</span></button>`;
  }).join('');
  if (!saleCart.items.length && !saleCart.pending) delete saleCart.amounts.discount;
  const discount = saleDiscount();
  const discountRow = !saleCart.items.length || (!discount && !saleData.mayDiscount) ? '' : `<div class="sale-discount"><div><span>المجموع <b>${formatCents(saleSubtotal())}</b></span>${discount ? `<span>الخصم <b>${formatCents(discount)}</b></span>` : ''}</div>${saleData.mayDiscount ? `<button class="sale-plain" data-discount>${discount ? 'تعديل الخصم' : 'خصم'}</button>` : ''}</div>`;
  const total = '<div class="sale-sum"><span>المطلوب</span><strong><span class="sale-total"></span> <small>د.ل</small></strong></div>';
  // Drawing again keeps the place in the lists; a new line is brought into view.
  const lines = panel.querySelectorAll('.sale-line').length;
  const places = [...panel.querySelectorAll('.sale-scroll')].map(list => list.scrollTop);
  panel.innerHTML = `<div data-form><div class="sale-cart"><div class="sale-title apart"><h2>الفاتورة${salesShops().length > 1 ? ` · ${escapeLiveText(receiptShopName(saleData.shop.name))}` : ''}</h2>${saleCart.items.length ? `<button class="sale-link" id="sale-clear">مسح الكل</button>${parkedHere().length ? '' : '<button class="sale-plain desk-new" data-new-sale aria-label="فاتورة أخرى">+ فاتورة</button>'}` : ''}<button class="sale-plain phone-back" data-back>إضافة صنف</button></div><div class="sale-scroll">${items || '<div class="sale-empty">الفاتورة فارغة. اختر صنفًا للبدء.</div>'}</div><div class="sale-end"><div class="sale-corner"><button class="sale-plain sale-customer-open"></button>${saleData.mayDiscount && saleCart.items.length ? `<button class="sale-plain" data-discount>${discount ? `خصم <b>${formatCents(discount)}</b>` : 'خصم'}</button>` : ''}</div><button class="sale-main sale-go" id="sale-go"><span>الدفع</span><span><b class="sale-total"></b> <small>د.ل</small></span></button></div></div><div class="sale-pay"><div class="sale-title apart desk-back"><h2>كيف دفع الزبون؟</h2><button class="sale-plain" data-back>رجوع</button></div><div class="sale-scroll"><div id="sale-customer" class="sale-field"></div>${saleDeposit() ? `<div class="sale-note" id="sale-deposit">للعميل رصيد عندنا: <b>${moneyText(saleDeposit())}</b></div>` : ''}<div class="sale-methods">${Object.entries(SALE_METHODS).filter(([key]) => key !== 'deposit' || saleDeposit()).map(([key, label]) => saleCart.split ? amount(key, label) : `<button data-method="${key}" aria-pressed="${saleCart.method === key}">${label}</button>`).join('')}</div><div class="sale-links"><button class="sale-link" id="sale-split">${saleCart.split ? 'دفع بطريقة واحدة' : 'تقسيم الدفع'}</button></div><div class="sale-field"><label for="sale-note">ملاحظة على الفاتورة (اختياري)</label><input id="sale-note" maxlength="200" autocomplete="off" placeholder="مثل: من سيستلم الطلبية" value="${escapeLiveText(saleCart.note || '')}"></div></div><div class="sale-end">${discountRow}${total}<div class="sale-hint" id="sale-balance" role="status"></div><button class="sale-main" id="sale-save"></button></div></div></div>`;
  const change = values => { Object.assign(saleCart, values); drawSaleCart(); };
  panel.querySelectorAll('[data-back]').forEach(button => button.onclick = () => setSaleStep('items'));
  panel.querySelectorAll('[data-method]').forEach(button => button.onclick = () => {
    saleCart.method = button.dataset.method;
    // A balance smaller than the invoice pays its part; the rest is typed beside it.
    const { net } = saleBalance();
    if (saleCart.method === 'deposit' && saleDeposit() < net) return change({ split: true, method: '', amounts: { discount: saleCart.amounts.discount, deposit: formatCents(saleDeposit()) } });
    panel.querySelectorAll('[data-method]').forEach(other => other.setAttribute('aria-pressed', other === button));
    updateSaleBalance();
  });
  document.getElementById('sale-split').onclick = () => change({ split: !saleCart.split, method: '', amounts: { discount: saleCart.amounts.discount } });
  panel.querySelectorAll('[data-discount]').forEach(button => button.onclick = showDiscountKeypad);
  panel.querySelectorAll('[data-amount]').forEach(input => input.oninput = () => { saleCart.amounts[input.dataset.amount] = input.value; updateSaleBalance(); });
  panel.querySelectorAll('[data-line]').forEach(button => button.onclick = () => showSaleKeypad(button.dataset.line, 'quantity'));
  document.getElementById('sale-clear')?.addEventListener('click', () => { saleCart = emptySaleCart(saleData.shop.id); showSalesMessage(); setSaleStep('items'); drawSaleCart(); });
  drawSaleCustomer();
  drawSaleCustomerButton();
  drawSaleTabs();
  bar.innerHTML = `<span>الفاتورة والدفع${saleCart.items.length ? ` · ${saleCountText(saleCart.items.length)}` : ''}</span><span class="sale-total"></span>`;
  document.getElementById('sale-go').onclick = bar.onclick = () => { setSaleStep('pay'); updateSaleBalance(); };
  document.getElementById('sale-note').oninput = event => { saleCart.note = event.target.value; saveSaleCart(); };
  document.getElementById('sale-save').onclick = saveSale;
  updateSaleBalance();
  panel.querySelectorAll('.sale-scroll').forEach((list, index) => { list.scrollTop = index === 0 && saleCart.items.length > lines ? list.scrollHeight : places[index] || 0; });
}

function saleBalance() {
  const read = key => document.getElementById(`sale-amount-${key}`) ? readCents(`sale-amount-${key}`) : 0;
  const discount = saleDiscount();
  const net = saleSubtotal() - discount;
  const paid = { deposit: 0, cash: 0, card: 0, bank_transfer: 0, credit: 0 };
  // One method takes the whole invoice; otherwise each amount is typed.
  if (saleCart.split) for (const key of Object.keys(paid)) paid[key] = read(key);
  else if (saleCart.method) paid[saleCart.method] = Math.max(0, net);
  const valid = Object.values(paid).every(value => value !== null);
  return { discount, paid, valid, net, left: net - Object.values(paid).reduce((sum, value) => sum + (value || 0), 0) };
}

// Draws the totals and says what is still missing; the save button follows the same rule.
function updateSaleBalance() {
  saveSaleCart();
  const save = document.getElementById('sale-save');
  save.textContent = saleCart.pending ? 'إعادة المحاولة' : 'دفع الفاتورة';
  const showTotal = cents => document.querySelectorAll('.sale-total').forEach(box => { box.textContent = formatCents(cents); });
  if (saleCart.pending) {
    document.querySelectorAll('#sale-panel input,#sale-panel select,#sale-panel button').forEach(field => { field.disabled = field !== save; });
    showTotal(toCents(saleCart.pending.p_expected_total));
    document.getElementById('sale-balance').textContent = 'لم يصل رد حفظ هذه الفاتورة. اضغط «إعادة المحاولة»؛ لن تُسجّل مرتين.';
    return;
  }
  const { paid, valid, net, left } = saleBalance();
  // Whatever goes on the customer's account is saved, not paid.
  if (paid.credit > 0) save.textContent = net > paid.credit ? 'دفع جزء وحفظ الباقي على الحساب' : 'حفظ الفاتورة على الحساب';
  showTotal(Math.max(0, net));
  // The goods in hand decide: selling more than the recorded stock is a note, and the balance goes below zero.
  saleCart.items.forEach(item => { document.querySelector(`[data-over="${item.id}"]`).hidden = item.hundredths + saleExtra(item) <= saleStock(item.id); });
  const problem = saleBlockReason()
    || (!saleCart.items.length && 'أضف صنفًا إلى الفاتورة.')
    || (saleCart.items.some(item => !item.hundredths) && SALES_ERRORS['invalid quantity'])
    || (!valid && SALES_ERRORS['invalid amount'])
    || (net < 0 && SALES_ERRORS['invalid discount'])
    || (!saleCart.pending && discountProblem(saleDiscount()))
    || (paid.deposit > saleDeposit() && SALES_ERRORS['deposit too low'])
    || (left > 0 && !saleCart.split && 'اختر طريقة الدفع.')
    || (left > 0 && `باقي ${moneyText(left)} غير موزع على وسائل الدفع.`)
    || (left < 0 && `الدفع أكبر من الصافي بمبلغ ${moneyText(-left)}.`)
    || (paid.credit > 0 && !saleCart.customerId && SALES_ERRORS['customer required']);
  document.getElementById('sale-balance').textContent = problem || '';
  save.disabled = Boolean(problem);
  const ready = saleCart.items.length && saleCart.items.every(item => item.hundredths);
  document.getElementById('sale-go').disabled = !ready;
  // On a phone the quantities are corrected behind this button, so it stays open even when one is missing.
  document.getElementById('sale-bar').hidden = !saleCart.items.length;
}

// ---- The customer of the sale: found by name or phone, or added on the spot ----
const searchText = text => westernDigits(text || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ');
// Without the country code or a leading zero, so one number written two ways is found either way.
const phoneDigits = text => westernDigits(text || '').replace(/\D/g, '').replace(/^(00)?218/, '').replace(/^0+/, '');
const looksLikePhone = text => /^[\d\s+()-]{3,}$/.test(westernDigits(text));

function findSaleCustomers(text) {
  const words = searchText(text).split(' ').filter(Boolean);
  const digits = looksLikePhone(text) ? phoneDigits(text) : '';
  return saleData.customers.filter(customer => {
    const name = searchText(`${customer.name} ${customer.area || ''}`);
    return (digits && phoneDigits(customer.phone).includes(digits)) || words.every(word => name.includes(word));
  });
}

function drawSaleCustomer() {
  const box = document.getElementById('sale-customer');
  const choose = id => { saleCart.customerId = id; dropUnusableDeposit(); drawSaleCart(); };
  if (saleCart.customerId) {
    const customer = saleData.customers.find(row => row.id === saleCart.customerId);
    box.innerHTML = `<span>العميل</span><div class="sale-chosen"><div><b>${escapeLiveText(customer?.name || 'العميل')}</b>${customer?.phone ? `<small dir="ltr">${escapeLiveText(customer.phone)}</small>` : ''}</div><button class="sale-plain" id="sale-customer-clear">تغيير</button></div>`;
    document.getElementById('sale-customer-clear').onclick = () => { choose(''); document.getElementById('sale-customer-search').focus(); };
    return;
  }
  box.innerHTML = '<label for="sale-customer-search">العميل (اختياري)</label><input id="sale-customer-search" autocomplete="off" placeholder="ابحث بالاسم أو الهاتف"><div class="sale-found" id="sale-customer-found"></div>';
  const search = document.getElementById('sale-customer-search');
  const list = document.getElementById('sale-customer-found');
  const draw = () => {
    const text = search.value.trim();
    const found = text ? findSaleCustomers(text) : [];
    list.innerHTML = `${found.slice(0, 6).map(customer => `<button data-customer="${customer.id}"><b>${escapeLiveText(customer.name)}</b><small>${[customer.phone && `<bdi>${escapeLiveText(customer.phone)}</bdi>`, customer.area && escapeLiveText(customer.area), saleData.deposits.has(customer.id) && `له رصيد ${moneyText(saleData.deposits.get(customer.id))}`].filter(Boolean).join(' · ')}</small></button>`).join('')}${found.length > 6 ? `<p class="sale-note">و${found.length - 6} غيرهم. اكتب أكثر من الاسم أو الهاتف.</p>` : ''}${text && !found.length ? '<p class="sale-note">لا يوجد عميل بهذا الاسم أو الهاتف.</p>' : ''}${saleData.maySell ? '<button class="sale-link" id="sale-customer-new">+ عميل جديد</button>' : ''}`;
    list.querySelectorAll('[data-customer]').forEach(button => button.onclick = () => choose(button.dataset.customer));
    document.getElementById('sale-customer-new')?.addEventListener('click', () => showNewSaleCustomer(text, choose));
    return found;
  };
  search.oninput = draw;
  search.onkeydown = event => {
    if (event.key !== 'Enter') return;
    const found = draw();
    if (found.length === 1) choose(found[0].id);
  };
  draw();
}

const showNewSaleCustomer = (text, choose) => newCustomerForm(document.getElementById('sale-customer'), text, choose, () => drawSaleCustomer());

// Adds a customer in the given box, then hands over the id.
function newCustomerForm(box, text, added, cancel) {
  const phone = looksLikePhone(text);
  const id = crypto.randomUUID();
  box.innerHTML = `<div class="sale-new"><b>عميل جديد</b><label for="new-customer-name">الاسم</label><input id="new-customer-name" maxlength="120" autocomplete="off" value="${phone ? '' : escapeLiveText(text)}"><label for="new-customer-phone">الهاتف (اختياري)</label><input id="new-customer-phone" type="tel" dir="ltr" maxlength="30" autocomplete="off" value="${phone ? escapeLiveText(westernDigits(text)) : ''}"><label for="new-customer-area">المنطقة (اختياري)</label><input id="new-customer-area" maxlength="120" autocomplete="off"><label for="new-customer-marketer">المسوق (اختياري)</label><select id="new-customer-marketer"><option value="">بلا مسوق</option></select><p class="sale-note" id="new-customer-problem" role="status" hidden></p><div class="sale-new-actions"><button class="sale-plain strong" id="new-customer-save">حفظ واختيار</button><button class="sale-plain" id="new-customer-cancel">إلغاء</button></div></div>`;
  const field = name => box.querySelector(`#new-customer-${name}`);
  const value = name => field(name).value.trim();
  const save = field('save');
  const problem = message => { const note = field('problem'); note.textContent = message; note.hidden = !message; };
  loadSaleMarketers().then(rows => field('marketer')?.insertAdjacentHTML('beforeend', rows.map(row => `<option value="${row.id}">${escapeLiveText(row.name)}</option>`).join('')), () => { /* the customer can still be added */ });
  field('cancel').onclick = cancel;
  save.onclick = async () => {
    const customer = { id, name: value('name').replace(/\s+/g, ' '), phone: value('phone') || null, area: value('area') || null, marketer_id: value('marketer') || null };
    if (!customer.name) { problem('اكتب اسم العميل.'); return field('name').focus(); }
    save.disabled = true;
    problem('');
    try {
      // Pressing again after a lost answer sends the same id, so the customer is added once.
      await callSales('create_sale_customer', { p_shop_id: saleData.shop.id, p_customer_id: id, p_name: customer.name, p_phone: customer.phone, p_area: customer.area, p_marketer_id: customer.marketer_id });
    } catch (error) {
      if (!save.isConnected) return;
      save.disabled = false;
      return problem(salesErrorText(error));
    }
    if (!save.isConnected) return;
    saleData.customers = [...saleData.customers, customer].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    added(id);
  };
  box.onkeydown = event => { if (event.key === 'Enter' && event.target.matches('input')) save.click(); };
  field(phone || !text ? 'name' : 'phone').focus();
}

async function saveSale() {
  const request = salesRequest;
  const save = document.getElementById('sale-save');
  if (!saleCart.pending) {
    const { discount, paid, net } = saleBalance();
    saleCart.pending = {
      p_shop_id: saleCart.shopId, p_customer_id: saleCart.customerId || null,
      p_items: saleCart.items.map(item => ({ variant_id: item.id, quantity: item.hundredths / 100, cut_extra: saleExtra(item) / 100, ...(item.price === undefined ? {} : { unit_price: item.price / 100 }) })),
      p_discount: discount / 100,
      p_payments: ['deposit', 'cash', 'card', 'bank_transfer'].filter(method => paid[method] > 0).map(method => ({ method, amount: paid[method] / 100 })),
      p_expected_total: net / 100, p_request_id: crypto.randomUUID(), p_note: (saleCart.note || '').trim() || null
    };
    updateSaleBalance();
  }
  const pending = saleCart.pending;
  save.disabled = true;
  save.textContent = 'جارٍ الحفظ…';
  showSalesMessage();
  let sale;
  try {
    sale = await callSales('record_sale', pending);
  } catch (error) {
    // Any numbered answer means the server refused the sale; no answer means we must ask again.
    if (error.code) saleCart.pending = null;
    saveSaleCart();
    if (request !== salesRequest || !document.getElementById('sale-screen')) return;
    if (error.code) return window.renderLivePOS(salesErrorText(error));
    drawSaleCart();
    return;
  }
  const total = toCents(sale.total);
  const credit = total - pending.p_payments.reduce((sum, row) => sum + toCents(row.amount), 0);
  const customer = saleData.customers.find(row => row.id === pending.p_customer_id)?.name || 'العميل';
  saleCart = emptySaleCart(pending.p_shop_id);
  saveSaleCart();
  invoiceState.selectedId = sale.id;
  if (request !== salesRequest || !document.getElementById('sale-screen')) return;
  await window.renderLivePOS('', { id: sale.id, number: sale.number, total, credit, customer });
}

// ---- Invoices and later collection ----
window.renderLiveInvoices = async function () {
  const request = ++salesRequest;
  const branch = document.getElementById('branch').value;
  const shops = salesShops().filter(shop => branch === 'all' || shop.id === branch);
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>الفواتير والتحصيل</h1><p>${branch === 'all' ? 'كل المحلات المتاحة لك' : escapeLiveText(shops[0]?.name)}</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="invoice-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>فواتير البيع</h2><span class="subtle" id="invoice-count">جارٍ التحميل…</span></div><div class="customer-filters"><button class="customer-filter" data-filter="unpaid">غير المدفوعة</button><button class="customer-filter" data-filter="all">الكل</button><button class="customer-filter" data-filter="returns" id="invoice-filter-returns">مرتجعات تنتظر</button></div></div><input class="search" id="sales-invoice-search" aria-label="بحث في الفواتير" placeholder="ابحث برقم الفاتورة أو العميل أو التاريخ"><div class="invoice-list" id="sales-invoice-list"></div></section><section class="card pos-panel" id="invoice-detail"><div class="subtle">اختر فاتورة لعرض تفاصيلها.</div></section></div>`;
  try {
    const ids = shops.map(shop => shop.id);
    Object.assign(invoiceState, { shopIds: ids, search: '', limit: 100 });
    const [list, staff, collectable, returnable, discountable, deletable, deposits] = ids.length ? await Promise.all([
      loadInvoicePage(),
      loadStaff(),
      ...['invoice.collect', 'return.request', 'sale.discount', 'invoice.delete'].map(code => shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: code })),
      loadDeposits(ids)
    ]) : [{ rows: [], count: 0, due: 0, waiting: 0 }, new Map(), new Set(), new Set(), new Set(), new Set(), new Map()];
    if (request !== salesRequest || !document.getElementById('sales-invoice-list')) return;
    Object.assign(invoiceState, list, { staff, collectable, returnable, discountable, deletable, deposits });
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('sales-invoice-list')) return;
    document.getElementById('invoice-count').textContent = 'تعذر تحميل الفواتير.';
    showSalesMessage(salesErrorText(error));
    return;
  }
  document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => { Object.assign(invoiceState, { filter: button.dataset.filter, limit: 100 }); refreshInvoiceList(); });
  let typing;
  document.getElementById('sales-invoice-search').oninput = event => {
    Object.assign(invoiceState, { search: westernDigits(event.target.value).trim(), limit: 100 });
    clearTimeout(typing);
    typing = setTimeout(refreshInvoiceList, 300);
  };
  drawInvoiceList();
  if (invoiceState.selectedId && invoiceState.shopIds.length) await drawInvoice(invoiceState.selectedId);
};

// The database adds up what is left on every invoice, and sends the newest that match.
async function loadInvoicePage(invoiceId = null) {
  const page = await callSales('invoice_page', { p_shop_ids: invoiceState.shopIds, p_filter: invoiceId ? 'all' : invoiceState.filter, p_search: invoiceId ? '' : invoiceState.search, p_limit: invoiceState.limit, p_invoice_id: invoiceId });
  return { ...page, rows: page.rows.map(row => ({ ...row, total: toCents(row.total_lyd), returned: toCents(row.returned_lyd), paid: toCents(row.paid_lyd), due: toCents(row.due_lyd), customer: row.customer_id ? row.customer || 'عميل' : 'بيع مباشر', shop: salesShops().find(shop => shop.id === row.shop_id) })) };
}

let invoiceListRequest = 0;
async function refreshInvoiceList() {
  const [page, request] = [salesRequest, ++invoiceListRequest];
  const current = () => page === salesRequest && request === invoiceListRequest && document.getElementById('sales-invoice-list');
  document.querySelectorAll('[data-filter]').forEach(button => button.classList.toggle('active', button.dataset.filter === invoiceState.filter));
  document.getElementById('invoice-count').textContent = 'جارٍ التحميل…';
  try {
    const list = await loadInvoicePage();
    if (!current()) return;
    Object.assign(invoiceState, list);
    drawInvoiceList();
  } catch (error) {
    if (!current()) return;
    document.getElementById('invoice-count').textContent = 'تعذر تحميل الفواتير.';
    showSalesMessage(salesErrorText(error));
  }
}

// What a customer owed before this system is one amount without goods.
const invoiceName = invoice => invoice.kind === 'opening' ? 'رصيد سابق' : invoice.invoice_number;
const invoiceStatus = invoice => invoice.returned && invoice.returned === invoice.total ? 'مرتجعة' : invoice.due <= 0 ? 'مدفوعة' : invoice.due < invoice.total - invoice.returned ? 'مدفوعة جزئيًا' : 'مستحقة';

function drawInvoiceList() {
  const { rows, count, waiting } = invoiceState;
  document.querySelectorAll('[data-filter]').forEach(button => button.classList.toggle('active', button.dataset.filter === invoiceState.filter));
  document.getElementById('invoice-filter-returns').textContent = `مرتجعات لم تكتمل (${waiting})`;
  // Returns are done at once; only requests from before can still wait.
  document.getElementById('invoice-filter-returns').hidden = !waiting && invoiceState.filter !== 'returns';
  document.getElementById('invoice-count').textContent = `العدد: ${count} · المتبقي ${moneyText(toCents(invoiceState.due))}${rows.length < count ? ` · تظهر أحدث ${rows.length}` : ''}`;
  const list = document.getElementById('sales-invoice-list');
  list.innerHTML = rows.map(row => `<button class="invoice-row ${row.id === invoiceState.selectedId ? 'selected' : ''}" data-invoice="${row.id}"><span><b>${escapeLiveText(invoiceName(row))}</b><small>${row.sale_date}</small></span><span><b>${escapeLiveText(row.customer)}</b><small>${escapeLiveText(row.shop?.name)}</small></span><span><small>الإجمالي</small><b>${formatCents(row.total)}</b></span><span><small>المتبقي</small><b class="due-value">${formatCents(row.due)}</b></span><span class="status ${row.due > 0 ? 'due' : ''}">${invoiceStatus(row)}</span></button>`).join('') || `<div class="empty-cart">${invoiceState.search || invoiceState.filter !== 'all' ? 'لا توجد نتائج.' : 'لا توجد فواتير بعد.'}</div>`;
  if (rows.length < Math.min(count, 1000)) {
    list.insertAdjacentHTML('beforeend', '<button class="secondary-btn" id="invoice-more">عرض فواتير أقدم</button>');
    document.getElementById('invoice-more').onclick = event => { event.currentTarget.disabled = true; invoiceState.limit = rows.length + 100; refreshInvoiceList(); };
  }
  list.querySelectorAll('[data-invoice]').forEach(button => button.onclick = () => drawInvoice(button.dataset.invoice));
}

// Back to the file of the customer the invoice was opened from.
function backToCustomer(deleted = '') {
  Object.assign(invoiceState, { selectedId: null, back: { ...invoiceState.back, returning: true, deleted } });
  liveCustomerState.selectedId = invoiceState.back.customerId;
  openNavPage('العملاء');
  showDetail(true);
}

async function drawInvoice(id) {
  const request = salesRequest;
  invoiceState.selectedId = id;
  showSalesMessage();
  drawInvoiceList();
  const panel = document.getElementById('invoice-detail');
  const current = () => request === salesRequest && panel.isConnected && invoiceState.selectedId === id;
  panel.innerHTML = '<div class="subtle">جارٍ التحميل…</div>';
  let invoice, mayCollect, lines, session, returnLines, payments, returns, sessions;
  try {
    // Read again when opened, so the amounts are those of this moment.
    [{ rows: [invoice] }, lines, payments, returns] = await Promise.all([
      loadInvoicePage(id),
      fetchAllRows(() => db.from('invoice_lines').select('id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity,unit_price_lyd,list_price_lyd,line_total_lyd').eq('invoice_id', id).order('product_code_snapshot').order('color_code_snapshot').order('id')),
      fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,received_by,received_at,created_at,amount_lyd,method,discount_lyd,note,cash_session_id').eq('invoice_id', id).order('created_at').order('id')),
      fetchAllRows(() => db.from('return_requests').select('id,invoice_id,requested_by,approved_by,reason,state,refund_method,value_lyd,refund_lyd,decision_note,created_at,approved_at').eq('invoice_id', id).order('created_at').order('id'))
    ]);
    // Another shop's invoice, chosen before the shop was changed.
    if (!invoice) { if (current()) { invoiceState.selectedId = null; panel.innerHTML = '<div class="subtle">اختر فاتورة لعرض تفاصيلها.</div>'; drawInvoiceList(); } return; }
    Object.assign(invoice, { payments, returns, pendingReturn: returns.find(row => row.state === 'pending') });
    mayCollect = invoice.due > 0 && invoiceState.collectable.has(invoice.shop_id);
    [session, sessions, returnLines] = await Promise.all([
      mayCollect ? loadOpenSession(invoice.shop_id) : null,
      loadPaymentSessions(invoice),
      returns.length ? fetchAllRows(() => db.from('return_lines').select('id,return_id,invoice_line_id,quantity').in('return_id', invoice.returns.map(row => row.id)).order('id')) : []
    ]);
  } catch (error) {
    if (current()) { panel.innerHTML = '<div class="subtle">تعذر تحميل الفاتورة.</div>'; showSalesMessage(salesErrorText(error)); }
    return;
  }
  if (!current()) return;
  const tile = (label, cents) => `<div><small>${label}</small><b>${moneyText(cents)}</b></div>`;
  const blocked = mayCollect && !session ? SALES_ERRORS['no open session'] : '';
  const mayDiscount = invoiceState.discountable.has(invoice.shop_id) && !invoice.returns.some(row => row.state !== 'rejected');
  const deposit = invoiceState.deposits.get(invoice.customer_id) || 0;
  const form = !mayCollect ? '' : blocked ? `<div class="hint">للتحصيل: ${blocked}</div>` : `<div data-form><h3>تحصيل دفعة</h3><div class="field"><label for="collect-amount">مبلغ الدفعة (د.ل)</label><input id="collect-amount" inputmode="decimal" dir="ltr" value="${formatCents(invoice.due)}"></div>${mayDiscount ? '<div class="field"><label for="collect-discount">خصم، مثل عمولة المسوق (د.ل، اختياري)</label><input id="collect-discount" inputmode="decimal" dir="ltr" placeholder="0"></div>' : ''}<div class="field"><label for="collect-method">طريقة الدفع</label><select id="collect-method">${paymentOptions()}${deposit ? `<option value="deposit">من رصيد العميل (${moneyText(deposit)})</option>` : ''}</select></div><div class="hint" id="collect-summary" role="status"></div><button class="primary-btn" id="collect-save">تسجيل الدفعة بتاريخ اليوم</button></div>`;
  panel.innerHTML = `<div class="panel-head"><div><h2>${escapeLiveText(invoiceName(invoice))}</h2><span class="subtle">${escapeLiveText(invoice.customer)} · ${timeText(invoice.created_at)} · ${invoice.kind === 'sale' ? 'البائع' : invoice.kind === 'past' ? 'نقلها' : 'سجّله'}: ${escapeLiveText(staffName(invoiceState.staff, invoice.created_by))}</span></div><span class="status ${invoice.due > 0 ? 'due' : ''}">${invoiceStatus(invoice)}</span></div>${invoice.kind === 'opening' ? '<div class="hint">دين من قبل هذا النظام. تحصيله يدخل الصندوق، ولا يؤثر على المخزون.</div>' : `${invoice.kind === 'past' ? '<div class="hint">فاتورة منقولة من أودو. لم تُنقص المخزون ولا تدخل في مبيعات هذا النظام. تحصيل الباقي يدخل الصندوق.</div>' : ''}<div class="profile-actions"><button class="secondary-btn" data-print="">طباعة الإيصال</button>${invoice.kind === 'past' ? (invoiceState.deletable.has(invoice.shop_id) ? '<span data-form><button class="secondary-btn" id="invoice-delete">حذف الفاتورة</button></span>' : '') : '<button class="secondary-btn" id="invoice-ticket">تذكرة القص</button>'}</div><div class="invoice-note"><div class="field"><label for="invoice-note">ملاحظة على الفاتورة</label><input id="invoice-note" maxlength="200" autocomplete="off" placeholder="مثل: من سيستلم الطلبية" value="${escapeLiveText(invoice.note || '')}"></div><button class="secondary-btn" id="invoice-note-save" disabled>حفظ الملاحظة</button></div>`}<div class="invoice-summary">${tile('الإجمالي', invoice.total)}${invoice.returned ? tile('المرتجع', invoice.returned) : ''}${tile('المقبوض', invoice.paid)}${tile('المتبقي', invoice.due)}</div><div class="invoice-lines">${lines.map(line => `<div class="invoice-line"><span>${lineLabel(line)}<small>${formatQuantity(toHundredths(line.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]} × ${formatCents(toCents(line.unit_price_lyd))}${line.list_price_lyd ? ` · سعر خاص، الأصلي ${formatCents(toCents(line.list_price_lyd))}` : ''}</small></span><b>${moneyText(toCents(line.line_total_lyd))}</b></div>`).join('')}${toCents(invoice.discount_lyd) ? `<div class="invoice-line"><span>خصم</span><b>− ${moneyText(toCents(invoice.discount_lyd))}</b></div>` : ''}</div>${form}${returnSection(invoice, lines, returnLines)}<div class="collection-log"><h3>الدفعات</h3>${invoice.payments.map(payment => `<div class="collection-item"><span>${escapeLiveText(payment.note || METHOD_LABELS[payment.method])}${toCents(payment.discount_lyd) ? ` · ومعها خصم ${moneyText(toCents(payment.discount_lyd))}` : ''}<small>${timeText(payment.created_at)} · ${escapeLiveText(staffName(invoiceState.staff, payment.received_by))}</small></span><span><b>${moneyText(toCents(payment.amount_lyd))}</b> ${payment.method === 'past' ? '' : `<button class="secondary-btn" data-print="${payment.id}">سند قبض</button>`}${sessions.has(payment.cash_session_id) && PAYMENT_LABELS[payment.method] ? ` <button class="secondary-btn" data-method-of="${payment.id}">تغيير الطريقة</button>` : ''}</span></div>`).join('') || '<div class="subtle">لم تُسجّل دفعات.</div>'}</div>`;
  bindReturns(invoice, lines, returnLines);
  panel.querySelectorAll('[data-method-of]').forEach(button => button.onclick = () => { const payment = payments.find(row => row.id === button.dataset.methodOf); openMethodForm(button, payment, sessions.get(payment.cash_session_id)); });
  bindInvoiceNote(invoice);
  const opened = invoiceState.back?.invoiceId === invoice.id;
  if (opened) {
    panel.insertAdjacentHTML('afterbegin', '<button class="secondary-btn" id="invoice-back">رجوع إلى ملف العميل</button>');
    document.getElementById('invoice-back').onclick = () => backToCustomer();
  }
  const removal = document.getElementById('invoice-delete');
  if (removal) removal.onclick = () => {
    if (!removal.dataset.sure) { removal.dataset.sure = '1'; removal.textContent = 'اضغط مرة أخرى للحذف'; return showSalesMessage(invoice.due > 0 ? `سينقص دين العميل ${moneyText(invoice.due)}. المخزون والصندوق والمبيعات لا تتغير.` : 'الفاتورة مدفوعة، فلن يتغير دين العميل ولا المخزون ولا الصندوق.'); }
    const gone = `حُذفت الفاتورة ${invoice.invoice_number}.`;
    sendSalesForm(removal, 'delete_past_invoice', { p_invoice_id: invoice.id }, () => { if (opened) return backToCustomer(gone); invoiceState.selectedId = null; return window.renderLiveInvoices(); }, () => gone);
  };
  panel.querySelectorAll('[data-print]').forEach(button => button.onclick = () => window.printReceipt(button, invoice.id, button.dataset.print));
  const save = document.getElementById('collect-save');
  if (!save) return;
  const amount = document.getElementById('collect-amount');
  const discount = document.getElementById('collect-discount');
  const method = document.getElementById('collect-method');
  let typed = false;
  const read = () => {
    const [cents, less] = [readCents('collect-amount'), discount ? readCents('collect-discount') : 0];
    if (cents === null || less === null) return { problem: SALES_ERRORS['invalid amount'] };
    if (!cents) return { problem: SALES_ERRORS['invalid payment'] };
    if (cents + less > invoice.due) return { problem: less ? `المبلغ مع الخصم أكبر من المتبقي (${moneyText(invoice.due)}).` : SALES_ERRORS['payment exceeds balance'] };
    if (method.value === 'deposit' && cents > deposit) return { problem: `المبلغ أكبر من رصيد العميل (${moneyText(deposit)}).` };
    return { cents, less };
  };
  const update = () => {
    const { problem, cents, less } = read();
    save.disabled = Boolean(problem);
    document.getElementById('collect-summary').textContent = problem || `${less ? `${method.value === 'deposit' ? 'يؤخذ من رصيد العميل' : 'يستلم المحل'} ${moneyText(cents)}، ويُخصم ${moneyText(less)}. ينقص الدين ${moneyText(cents + less)}` : `ينقص الدين ${moneyText(cents)}`} ويبقى ${moneyText(invoice.due - cents - less)}.`;
  };
  amount.oninput = () => { typed = true; update(); };
  // Until an amount is typed, it stands for the rest of the debt, or for as much of it as the balance covers.
  const suggest = () => {
    const less = discount ? readCents('collect-discount') : 0;
    if (typed || less === null) return;
    const rest = Math.max(0, invoice.due - less);
    amount.value = formatCents(method.value === 'deposit' ? Math.min(rest, deposit) : rest);
  };
  method.onchange = () => { suggest(); update(); };
  if (discount) discount.oninput = () => { suggest(); update(); };
  save.onclick = () => {
    const { problem, cents, less } = read();
    if (problem) return showSalesMessage(problem);
    sendSalesForm(save, 'record_collection', { p_invoice_id: invoice.id, p_amount: cents / 100, p_method: method.value, p_request_id: crypto.randomUUID(), p_discount: less / 100 },
      () => window.renderLiveInvoices(), () => `سُجّلت دفعة ${moneyText(cents)}${less ? ` وخصم ${moneyText(less)}` : ''} على ${invoice.kind === 'opening' ? 'الرصيد السابق' : `الفاتورة ${invoice.invoice_number}`}.`);
  };
  update();
}

// The drawers whose payments this person may correct: an open one, and a closed one only for who manages the treasury.
async function loadPaymentSessions(invoice) {
  const ids = [...new Set(invoice.payments.map(row => row.cash_session_id).filter(Boolean))];
  if (!ids.length || !invoiceState.collectable.has(invoice.shop_id)) return new Map();
  const { data, error } = await db.from('cash_sessions').select('id,state,difference_lyd,card_difference_lyd,counted_cash_lyd,counted_card_lyd').in('id', ids);
  if (error) throw error;
  const manages = data.some(row => row.state === 'closed') && await mayInShop(invoice.shop_id, 'treasury.manage');
  return new Map(data.filter(row => row.state === 'open' || manages).map(row => [row.id, row]));
}

// Corrects a wrong way of paying. After closing it also asks where the money was counted, because that decides what moves.
function openMethodForm(button, payment, session) {
  const item = button.closest('.collection-item');
  const opened = item.nextElementSibling?.matches('.method-form');
  document.querySelectorAll('.method-form').forEach(form => form.remove());
  if (opened) return;
  const cents = toCents(payment.amount_lyd);
  const old = payment.method;
  const closed = session.state === 'closed';
  const others = Object.entries(PAYMENT_LABELS).filter(([value]) => value !== old);
  item.insertAdjacentHTML('afterend', `<div class="return-box method-form" data-form><h3>تغيير طريقة الدفع</h3><div class="field"><label for="method-new">الطريقة الصحيحة بدل «${PAYMENT_LABELS[old]}»</label><select id="method-new">${others.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></div>${closed ? '<div class="field"><label for="method-count">عند إقفال الصندوق، كيف حُسب المبلغ؟</label><select id="method-count"></select></div>' : ''}<div class="hint" id="method-note" role="status"></div><button class="primary-btn" id="method-save">حفظ التغيير</button></div>`);
  const [select, count, note, save] = ['method-new', 'method-count', 'method-note', 'method-save'].map(id => document.getElementById(id));
  const [cash, card] = [toCents(session.difference_lyd || 0), toCents(session.card_difference_lyd || 0)];
  const moved = (method, value) => value === method ? cents : old === method ? -cents : 0;
  const explain = () => {
    const value = select.value;
    if (!closed) { note.textContent = `الصندوق مفتوح: يتغير المتوقع في الدرج والبطاقة والحوالة فورًا.`; return; }
    const transfer = [old, value].includes('bank_transfer');
    const bank = moved('bank_transfer', value);
    if (count.value === 'right') {
      const parts = [moved('cash', value) ? `فرق النقد من ${signedMoney(cash)} إلى ${signedMoney(cash - moved('cash', value))}` : '', moved('card', value) ? `فرق البطاقة من ${signedMoney(card)} إلى ${signedMoney(card - moved('card', value))}` : ''].filter(Boolean);
      note.textContent = `المعدود لا يتغير. يتصحح ${parts.join('، و')}.${transfer ? ` ${bank > 0 ? 'يزيد' : 'ينقص'} بنك الخزينة ${moneyText(cents)}.` : ' رصيد الخزينة لا يتغير.'}`;
    } else {
      const inCash = moved('cash', value);
      note.textContent = `فرق الصندوق لا يتغير. ${inCash ? `ينتقل ${moneyText(cents)} في الخزينة ${inCash < 0 ? 'من الكاش إلى البنك' : 'من البنك إلى الكاش'}.` : 'المبلغ يبقى في بنك الخزينة.'}${[old, value].includes('card') ? ' وتُحسب عمولة البطاقة من جديد.' : ''}`;
    }
  };
  // Proposes the answer that leaves the smaller difference in that drawer; what was not counted cannot have been counted wrongly.
  const suggest = () => {
    if (closed) {
      const after = Math.abs(cash - moved('cash', select.value)) + Math.abs(card - moved('card', select.value));
      count.innerHTML = `<option value="right">في مكانه الصحيح: ${PAYMENT_LABELS[select.value]}</option><option value="wrong">بالغلط مع: ${PAYMENT_LABELS[old]}</option>`;
      const counted = { cash: session.counted_cash_lyd, card: session.counted_card_lyd }[old];
      const missing = counted !== undefined && toCents(counted || 0) < cents;
      count.lastElementChild.disabled = missing;
      count.value = missing || after < Math.abs(cash) + Math.abs(card) ? 'right' : 'wrong';
    }
    explain();
  };
  select.onchange = suggest;
  if (count) count.onchange = explain;
  save.onclick = () => {
    const value = select.value;
    sendSalesForm(save, 'change_payment_method', { p_payment_id: payment.id, p_method: value, p_miscounted: closed && count.value === 'wrong' }, () => window.renderLiveInvoices(),
      result => `تغيّرت طريقة الدفع من ${PAYMENT_LABELS[old]} إلى ${PAYMENT_LABELS[value]}: ${moneyText(toCents(result.amount))}.${result.parts > 1 ? ` كانت دفعة واحدة على ${result.parts} فواتير، فتغيّرت كلها.` : ''}`);
  };
  suggest();
  select.focus();
}

// The note, and the paper for whoever cuts the order.
function bindInvoiceNote(invoice) {
  const field = document.getElementById('invoice-note');
  if (!field) return;
  const save = document.getElementById('invoice-note-save');
  const ticket = document.getElementById('invoice-ticket');
  if (ticket) ticket.onclick = () => printCutTicket(ticket, invoice.id);
  field.oninput = () => { save.disabled = field.value.trim() === (invoice.note || ''); };
  save.onclick = async () => {
    save.disabled = true;
    const note = field.value.trim().replace(/\s+/g, ' ');
    try {
      await callSales('set_invoice_note', { p_invoice_id: invoice.id, p_note: note });
      invoice.note = note;
      showSalesMessage(note ? 'حُفظت الملاحظة، وتظهر عند طباعة الإيصال.' : 'حُذفت الملاحظة.');
    } catch (error) {
      save.disabled = false;
      showSalesMessage(salesErrorText(error));
    }
  };
}

const paymentOptions = selected => Object.entries(PAYMENT_LABELS).map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('');

// Money given back may also stay with the shop as the customer's balance.
const refundOptions = (invoice, selected) => `${paymentOptions(selected)}${invoice.customer_id ? `<option value="deposit" ${selected === 'deposit' ? 'selected' : ''}>يبقى رصيدًا للعميل</option>` : ''}`;

// ---- Returns: requested on the invoice, completed by one approval ----
const returnedHundredths = (invoice, returnLines, lineId) => returnLines.filter(row => row.invoice_line_id === lineId && invoice.returns.find(request => request.id === row.return_id)?.state === 'completed').reduce((sum, row) => sum + toHundredths(row.quantity), 0);
const lineLabel = line => `${line.product_code_snapshot === line.product_name_snapshot ? '' : `${escapeLiveText(line.product_code_snapshot)} - `}${escapeLiveText(line.product_name_snapshot)}${line.color_code_snapshot ? ` · ${escapeLiveText(line.color_code_snapshot)} ${escapeLiveText(line.color_name_snapshot)}` : ''}`;
const refundFor = (invoice, value) => Math.max(0, value - invoice.due);
const splitText = (invoice, value, toBalance) => {
  const refund = refundFor(invoice, value);
  return [value - refund ? `يُخصم ${moneyText(value - refund)} من المتبقي على العميل` : '', refund ? `${toBalance ? 'يُضاف إلى رصيد العميل' : 'يُرد للزبون'} ${moneyText(refund)}` : 'لا يُرد مال للزبون'].filter(Boolean).join('، و');
};
// Same steps as request_return in the database, which has the final word.
function returnValue(invoice, lines, returnLines, extra) {
  const gross = lines.reduce((sum, line) => sum + Math.round(toCents(line.line_total_lyd) * (returnedHundredths(invoice, returnLines, line.id) + (extra.get(line.id) || 0)) / toHundredths(line.quantity)), 0);
  return Math.round(invoice.total * gross / toCents(invoice.subtotal_lyd)) - invoice.returned;
}

function returnSection(invoice, lines, returnLines) {
  const linesOf = request => returnLines.filter(row => row.return_id === request.id).map(row => {
    const line = lines.find(item => item.id === row.invoice_line_id);
    return line ? `<div class="invoice-line"><span>${lineLabel(line)}</span><b>${formatQuantity(toHundredths(row.quantity), line.unit)} ${INVENTORY_UNITS[line.unit]}</b></div>` : '';
  }).join('');
  const pending = invoice.pendingReturn;
  let action = '';
  if (pending) {
    const value = toCents(pending.value_lyd);
    const refund = refundFor(invoice, value);
    action = `<div class="return-box" data-form><h3>طلب مرتجع لم يكتمل</h3><div class="subtle">طلبه ${escapeLiveText(staffName(invoiceState.staff, pending.requested_by))} · ${timeText(pending.created_at)}</div>${linesOf(pending)}<div class="subtle">السبب: ${escapeLiveText(pending.reason)}</div><div class="hint">قيمة المرتجع ${moneyText(value)}: ${splitText(invoice, value)}.</div>${invoiceState.returnable.has(invoice.shop_id) ? `${refund ? `<div class="field"><label for="return-method">طريقة رد المال</label><select id="return-method">${refundOptions(invoice, pending.refund_method)}</select></div>` : ''}<div class="field"><label for="return-note">ملاحظة (اختياري)</label><input id="return-note" maxlength="500"></div><div class="return-actions"><button class="primary-btn" id="return-approve">إتمام المرتجع</button><button class="secondary-btn" id="return-reject">رفض</button></div>` : ''}</div>`;
  } else if (invoiceState.returnable.has(invoice.shop_id) && lines.some(line => returnedHundredths(invoice, returnLines, line.id) < toHundredths(line.quantity))) {
    action = '<button class="secondary-btn" id="return-start">إرجاع بضاعة</button><div id="return-form"></div>';
  }
  const decided = invoice.returns.filter(row => row.state !== 'pending');
  const log = decided.length ? `<div class="collection-log"><h3>المرتجعات</h3>${decided.map(row => `<div class="collection-item"><span>${row.state === 'completed' ? 'مرتجع' : 'طلب مرفوض'} · ${escapeLiveText(row.reason)}<small>${timeText(row.approved_at)} · ${row.state !== 'completed' ? 'رفضه' : row.requested_by === row.approved_by ? 'سجّله' : `طلبه ${escapeLiveText(staffName(invoiceState.staff, row.requested_by))} · أتمّه`} ${escapeLiveText(staffName(invoiceState.staff, row.approved_by))}${toCents(row.refund_lyd) ? ` · ${row.refund_method === 'deposit' ? `بقي ${moneyText(toCents(row.refund_lyd))} رصيدًا للعميل` : `رُد ${moneyText(toCents(row.refund_lyd))} ${PAYMENT_LABELS[row.refund_method]}`}` : ''}${row.decision_note ? ` · ${escapeLiveText(row.decision_note)}` : ''}</small></span><b>${moneyText(toCents(row.value_lyd))}</b></div>`).join('')}</div>` : '';
  return action + log;
}

const returnDone = (result, toBalance) => `تم المرتجع وعادت الكمية إلى المخزن.${result.refund > 0 ? toBalance ? ` أُضيف ${moneyText(toCents(result.refund))} إلى رصيد العميل.` : ` سلّم الزبون ${moneyText(toCents(result.refund))}.` : ''}`;

function bindReturns(invoice, lines, returnLines) {
  const reload = () => window.renderLiveInvoices();
  const pending = invoice.pendingReturn;
  const decide = (button, approve) => {
    if (!button) return;
    const refund = refundFor(invoice, toCents(pending?.value_lyd || 0));
    const kept = () => document.getElementById('return-method')?.value === 'deposit';
    let toBalance = false;
    button.onclick = () => { toBalance = kept(); sendSalesForm(button, 'decide_return', { p_return_id: pending.id, p_approve: approve, p_refund_method: document.getElementById('return-method')?.value || null, p_expected_refund: refund / 100, p_note: document.getElementById('return-note').value.trim() },
      reload, result => approve ? returnDone(result, toBalance) : 'رُفض طلب المرتجع. لم يتغير المخزون ولا الصندوق.'); };
  };
  decide(document.getElementById('return-approve'), true);
  decide(document.getElementById('return-reject'), false);
  const start = document.getElementById('return-start');
  if (start) start.onclick = () => showReturnForm(invoice, lines, returnLines, reload);
}

function showReturnForm(invoice, lines, returnLines, reload) {
  document.getElementById('return-start').hidden = true;
  const open = lines.map(line => ({ line, left: toHundredths(line.quantity) - returnedHundredths(invoice, returnLines, line.id) })).filter(row => row.left > 0);
  const box = document.getElementById('return-form');
  box.className = 'return-box';
  box.innerHTML = `<div data-form><h3>إرجاع بضاعة</h3>${open.map(({ line, left }) => `<div class="cart-item"><div class="cart-item-info"><b>${lineLabel(line)}</b><small>يمكن إرجاع ${formatQuantity(left, line.unit)} ${INVENTORY_UNITS[line.unit]}</small></div><div class="qty"><input data-return-line="${line.id}" inputmode="decimal" dir="ltr" placeholder="0" aria-label="كمية المرتجع من ${lineLabel(line)}"></div></div>`).join('')}<button class="secondary-btn" id="return-all">كل الكميات</button><div class="field"><label for="return-reason">السبب</label><input id="return-reason" maxlength="500" placeholder="مثال: عيب في القماش"></div><div class="field" id="return-refund" hidden><label for="return-request-method">طريقة رد المال</label><select id="return-request-method">${refundOptions(invoice, invoice.payments[0]?.method)}</select></div><div class="hint" id="return-summary" role="status"></div><button class="primary-btn" id="return-save" disabled>إتمام المرتجع</button></div>`;
  const inputs = [...box.querySelectorAll('[data-return-line]')];
  const read = () => {
    const items = new Map();
    for (const input of inputs) {
      const text = westernDigits(input.value) || '0';
      const { line, left } = open.find(row => row.line.id === input.dataset.returnLine);
      if (!(line.unit === 'piece' ? /^\d{1,5}$/ : /^\d{1,5}(\.\d{1,2})?$/).test(text)) return { problem: SALES_ERRORS['invalid quantity'] };
      if (toHundredths(text) > left) return { problem: SALES_ERRORS['return quantity too large'] };
      if (toHundredths(text)) items.set(line.id, toHundredths(text));
    }
    return items.size ? { items } : { problem: 'اكتب الكمية المرتجعة.' };
  };
  const save = document.getElementById('return-save');
  const method = document.getElementById('return-request-method');
  let confirmed = false;
  const update = () => {
    const { items, problem } = read();
    confirmed = false;
    save.textContent = 'إتمام المرتجع';
    const value = items ? returnValue(invoice, lines, returnLines, items) : 0;
    document.getElementById('return-summary').textContent = problem || `قيمة المرتجع ${moneyText(value)}: ${splitText(invoice, value, method.value === 'deposit')}.`;
    document.getElementById('return-refund').hidden = !refundFor(invoice, value);
    save.disabled = Boolean(problem);
  };
  inputs.forEach(input => { input.oninput = update; });
  method.onchange = update;
  document.getElementById('return-all').onclick = () => {
    inputs.forEach(input => { const { line, left } = open.find(row => row.line.id === input.dataset.returnLine); input.value = formatQuantity(left, line.unit); });
    update();
  };
  save.onclick = () => {
    const { items } = read();
    const reason = document.getElementById('return-reason').value.trim();
    if (!reason) { document.getElementById('return-reason').focus(); return showSalesMessage(SALES_ERRORS['return reason required']); }
    // It is final, so it takes a second press.
    if (!confirmed) { confirmed = true; save.textContent = 'تأكيد المرتجع'; return; }
    const refund = refundFor(invoice, returnValue(invoice, lines, returnLines, items));
    const toBalance = method.value === 'deposit';
    sendSalesForm(save, 'record_return', { p_invoice_id: invoice.id, p_items: [...items].map(([line_id, hundredths]) => ({ line_id, quantity: hundredths / 100 })), p_reason: reason, p_refund_method: method.value, p_expected_refund: refund / 100, p_request_id: crypto.randomUUID() },
      reload, result => returnDone(result, toBalance));
  };
  update();
  if (inputs[0]) inputs[0].focus();
}

// ---- Cash session and expenses ----
window.renderLiveCash = async function () {
  const request = ++salesRequest;
  const shop = salesShop();
  if (!shop) { document.querySelector('.page').innerHTML = '<div class="empty-cart">لا يوجد محل متاح لحسابك.</div>'; return; }
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>الصندوق والمصاريف</h1><p>${escapeLiveText(receiptShopName(shop.name))} · جلسة واحدة تشترك فيها كل أجهزة المحل</p></div><div class="pos-toolbar"></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="cash-grid" id="cash-screen"><section class="card pos-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  cashData = { shop };
  let loaded;
  try {
    const session = await loadOpenSession(shop.id);
    const codes = ['cash.open', 'cash.close', 'expense.create', 'expense.manage'];
    const [totals, expenses, categories, history, staff, feeRate, ...allowed] = await Promise.all([
      session ? callSales('cash_session_totals', { p_session_id: session.id }) : null,
      session ? fetchAllRows(() => db.from('expenses').select('id,category_id,created_by,details,amount_lyd,method,created_at').eq('cash_session_id', session.id).order('created_at', { ascending: false }).order('id')) : [],
      fetchAllRows(() => db.from('expense_categories').select('id,name,active').eq('shop_id', shop.id).order('name').order('id')),
      db.from('cash_sessions').select('id,opened_by,opened_at,closed_at,closed_by,counted_cash_lyd,left_cash_lyd,difference_lyd,card_difference_lyd').eq('shop_id', shop.id).eq('state', 'closed').order('closed_at', { ascending: false }).limit(10).then(({ data, error }) => { if (error) throw error; return data; }),
      loadStaff(),
      db.from('shops').select('card_fee_rate').eq('id', shop.id).single().then(({ data, error }) => { if (error) throw error; return Number(data.card_fee_rate); }),
      ...codes.map(code => mayInShop(shop.id, code))
    ]);
    loaded = { shop, session, totals, expenses, categories, history, staff, feeRate, may: Object.fromEntries(codes.map((code, index) => [code, allowed[index]])) };
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('cash-screen')) return;
    document.getElementById('cash-screen').innerHTML = '<section class="card pos-panel"><div class="subtle">تعذر تحميل الصندوق.</div></section>';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('cash-screen')) return;
  cashData = loaded;
  drawCash();
};

// The bank's part of the card total; the server works it out again when closing.
const cardFee = cents => Math.round(cents * Math.round(cashData.feeRate * 100) / 10000);
const signedMoney = cents => cents === 0 ? 'مطابق' : cents > 0 ? `زيادة ${moneyText(cents)}` : `نقص ${moneyText(-cents)}`;

function drawCash() {
  const { shop, session, totals, expenses, categories, history, staff, may } = cashData;
  const reload = () => window.renderLiveCash();
  const cents = key => toCents(totals[key]);
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(value)}</b></div>`;
  const history10 = `<div class="expense-list"><h3>آخر الجلسات</h3>${history.map(row => `<div class="expense-row"><span>${timeText(row.closed_at)} · أقفلها ${escapeLiveText(staffName(staff, row.closed_by))}<br><small>النقد ${signedMoney(toCents(row.difference_lyd))} · البطاقة ${signedMoney(toCents(row.card_difference_lyd))}</small></span><span><b>${moneyText(toCents(row.counted_cash_lyd))}</b> <button class="secondary-btn" data-session-sales="${row.id}">المبيعات</button></span></div>`).join('') || '<div class="subtle">لا توجد جلسات مقفلة.</div>'}</div>`;
  const bindSales = () => document.querySelectorAll('[data-session-sales]').forEach(button => button.onclick = () => renderSessionSales(shop, [session, ...history].find(row => row?.id === button.dataset.sessionSales)));
  const screen = document.getElementById('cash-screen');

  if (!session) {
    const left = history[0]?.left_cash_lyd ?? null;
    const leftNote = left === null ? '' : `<div class="subtle">تُرك في الدرج عند آخر إقفال ${moneyText(toCents(left))}. عدّ الموجود واكتبه.</div>`;
    screen.innerHTML = `<section class="card pos-panel"><div class="session-banner"><span class="session-dot closed"></span><span>الصندوق مغلق</span></div>${may['cash.open'] ? '<div data-form><div class="field"><label for="cash-opening-amount">النقد الموجود في الدرج الآن (د.ل)</label><input id="cash-opening-amount" inputmode="decimal" dir="ltr" placeholder="0"></div>' + leftNote + '<button class="primary-btn" id="cash-open-save">فتح الصندوق</button></div>' : '<div class="hint">لا تملك صلاحية فتح الصندوق.</div>'}</section><section class="card pos-panel">${history10}</section>`;
    bindSales();
    const open = document.getElementById('cash-open-save');
    if (open) open.onclick = () => {
      const opening = readCents('cash-opening-amount');
      if (opening === null) return showSalesMessage(SALES_ERRORS['invalid amount']);
      sendSalesForm(open, 'open_cash_session', { p_shop_id: shop.id, p_opening_cash: opening / 100 }, reload, () => 'فُتح الصندوق. يمكنك البيع الآن.');
    };
    return;
  }

  const activeCategories = categories.filter(row => row.active);
  const categoryName = id => categories.find(row => row.id === id)?.name || 'بلا تصنيف';
  screen.innerHTML = `<section class="card pos-panel"><div class="session-banner"><span class="session-dot"></span><span>الصندوق مفتوح منذ ${timeText(session.opened_at)} · فتحه ${escapeLiveText(staffName(staff, session.opened_by))}</span></div><div class="profile-actions" style="margin:10px 0"><button class="primary-btn" data-session-sales="${session.id}">مبيعات هذه الجلسة</button></div>${totals.hidden ? '<div class="hint">عدّ النقد قبل الإقفال. يظهر المتوقع والفرق بعد الإقفال.</div>' : `<div class="cash-totals">${tile('رصيد الافتتاح', cents('opening_cash'))}${tile('مقبوض نقدًا', cents('cash_in'))}${tile('مقبوض بالبطاقة', cents('card_in'))}${tile('حوالات بنكية', cents('bank_in'))}${[['cash_deposits', 'إيداعات عملاء نقدًا'], ['card_deposits', 'إيداعات عملاء بالبطاقة'], ['bank_deposits', 'إيداعات عملاء بحوالة'], ['cash_deposits_out', 'أُرجع من الأرصدة نقدًا'], ['card_deposits_out', 'أُرجع من الأرصدة بالبطاقة'], ['bank_deposits_out', 'أُرجع من الأرصدة بحوالة']].map(([key, label]) => cents(key) ? tile(label, cents(key)) : '').join('')}</div><div class="cash-totals three">${tile('مصاريف نقدية', cents('cash_expenses'))}${tile('مردود للزبائن نقدًا', cents('cash_refunds'))}${cents('transfers_in') ? tile('مقبوض من محلات أخرى', cents('transfers_in')) : ''}${cents('transfers_out') ? tile('مدفوع لمحلات أخرى', cents('transfers_out')) : ''}${tile('النقد المتوقع في الدرج', cents('expected_cash_lyd'))}</div>`}${may['cash.close'] ? `<div data-form><h3>إقفال الصندوق</h3><div class="field"><label for="cash-counted">النقد المعدود (د.ل)</label><input id="cash-counted" inputmode="decimal" dir="ltr"></div><div class="field"><label for="card-counted">إجمالي البطاقة من جهاز البطاقات (د.ل)</label><input id="card-counted" inputmode="decimal" dir="ltr"></div><div class="field"><label for="cash-left">النقد الذي يبقى في الدرج للغد (د.ل)</label><input id="cash-left" inputmode="decimal" dir="ltr"></div><div class="hint" id="cash-close-summary" role="status">عدّ النقد واكتب إجمالي البطاقة وما يبقى في الدرج.</div><button class="primary-btn" id="cash-close-save" disabled>إقفال الصندوق</button></div>` : ''}</section><section class="card pos-panel">${may['expense.create'] ? `<div data-form><h2>مصروف يومي من الدرج</h2><div class="field"><label for="live-expense-category">التصنيف</label><select id="live-expense-category"><option value="">بلا تصنيف</option>${activeCategories.map(row => `<option value="${row.id}">${escapeLiveText(row.name)}</option>`).join('')}</select></div><div class="field"><label for="live-expense-details">التفاصيل</label><input id="live-expense-details" placeholder="مثال: أجرة نقل بضاعة" maxlength="300"></div><div class="field"><label for="live-expense-amount">المبلغ (د.ل)</label><input id="live-expense-amount" inputmode="decimal" dir="ltr"></div><button class="primary-btn" id="live-expense-save">تسجيل المصروف</button></div>` : ''}${may['expense.manage'] ? '<div class="field"><label for="live-category-name">تصنيف جديد</label><div class="sale-amount"><input id="live-category-name" maxlength="80"><button class="secondary-btn" id="live-category-save">إضافة</button></div></div>' : ''}<div class="expense-list"><h3>مصاريف هذه الجلسة</h3>${expenses.map(row => `<div class="expense-row"><span>${escapeLiveText(row.details)}<br><small>${escapeLiveText(categoryName(row.category_id))} · ${PAYMENT_LABELS[row.method]} · ${escapeLiveText(staffName(staff, row.created_by))}</small></span><b>${moneyText(toCents(row.amount_lyd))}</b></div>`).join('') || '<div class="subtle">لا توجد مصاريف.</div>'}</div>${history10}</section>`;

  bindSales();
  const close = document.getElementById('cash-close-save');
  if (close) {
    const counted = () => ['cash-counted', 'card-counted', 'cash-left'].map(id => document.getElementById(id).value.trim() ? readCents(id) : null);
    let confirmed = false;
    const update = () => {
      const [cash, card, left] = counted();
      confirmed = false;
      close.textContent = 'إقفال الصندوق';
      close.disabled = cash === null || card === null || left === null || left > cash;
      document.getElementById('cash-close-summary').textContent = cash !== null && left > cash ? SALES_ERRORS['left cash too large'] : close.disabled ? 'عدّ النقد واكتب إجمالي البطاقة وما يبقى في الدرج.' : `يدخل كاش الخزينة ${moneyText(cash - left)}${totals.hidden ? ' · يظهر الفرق بعد الإقفال' : ` · النقد: ${signedMoney(cash - cents('expected_cash_lyd'))} · البطاقة: ${signedMoney(card - cents('expected_card_lyd'))}`}${cardFee(card) ? ` · عمولة البطاقة ${cashData.feeRate}%: ${moneyText(cardFee(card))}، ويبقى منها للمحل ${moneyText(card - cardFee(card))}` : ''}`;
    };
    document.getElementById('cash-counted').oninput = update;
    document.getElementById('card-counted').oninput = update;
    document.getElementById('cash-left').oninput = update;
    close.onclick = () => {
      const [cash, card, left] = counted();
      if (!confirmed) { confirmed = true; close.textContent = 'تأكيد الإقفال'; return; }
      sendSalesForm(close, 'close_cash_session', { target_session_id: session.id, p_counted_cash_lyd: cash / 100, p_counted_card_lyd: card / 100, p_left_cash_lyd: left / 100 },
        reload, result => `أُقفل الصندوق. النقد: ${signedMoney(toCents(result.cash_difference_lyd))} · البطاقة: ${signedMoney(toCents(result.card_difference_lyd))}. دخل كاش الخزينة ${moneyText(toCents(result.to_treasury_cash))}${toCents(result.card_fee) ? `، وخُصمت عمولة البطاقة ${moneyText(toCents(result.card_fee))}` : ''}.`);
    };
  }
  const expense = document.getElementById('live-expense-save');
  if (expense) expense.onclick = () => {
    const amount = readCents('live-expense-amount');
    const details = document.getElementById('live-expense-details').value.trim();
    if (!details) return showSalesMessage(SALES_ERRORS['expense details required']);
    if (!amount) return showSalesMessage(SALES_ERRORS['invalid payment']);
    sendSalesForm(expense, 'record_expense', { p_shop_id: shop.id, p_category_id: document.getElementById('live-expense-category').value || null, p_details: details, p_amount: amount / 100, p_method: 'cash', p_request_id: crypto.randomUUID() }, reload, () => `سُجّل مصروف ${moneyText(amount)}.`);
  };
  const category = document.getElementById('live-category-save');
  if (category) category.onclick = async () => {
    const request = salesRequest;
    const name = document.getElementById('live-category-name').value.trim();
    if (!name) return showSalesMessage('اكتب اسم التصنيف.');
    category.disabled = true;
    const { error } = await db.from('expense_categories').insert({ shop_id: shop.id, name }).select('id').single();
    if (request !== salesRequest || !category.isConnected) return;
    if (error) { category.disabled = false; return showSalesMessage(salesErrorText(error)); }
    await reload();
    showSalesMessage(`أُضيف التصنيف «${name}».`);
  };
}

// ---- Everything sold in one cash session, together ----
async function renderSessionSales(shop, session) {
  // While the drawer's expected amount is hidden, so is how the open session was paid.
  const hidden = Boolean(!session.closed_at && cashData.totals?.hidden);
  const request = ++salesRequest;
  const page = document.querySelector('.page');
  page.innerHTML = `<div class="pos-head"><div><h1>مبيعات الجلسة</h1><p>${escapeLiveText(receiptShopName(shop.name))} · من ${timeText(session.opened_at)} ${session.closed_at ? `إلى ${timeText(session.closed_at)}` : 'حتى الآن'}</p></div><div class="profile-actions"><button class="secondary-btn" id="session-back">رجوع إلى الصندوق</button></div></div><div class="report-parts" id="session-sales"><div class="empty-cart">جارٍ التحميل…</div></div>`;
  document.getElementById('session-back').onclick = () => window.renderLiveCash();
  window.scrollTo(0, 0);
  const inSession = query => session.closed_at ? query.lte('approved_at', session.closed_at) : query;
  let invoices, payments, returns, staff;
  try {
    [invoices, payments, returns, staff] = await Promise.all([
      fetchAllRows(() => db.from('invoices').select('id,invoice_number,created_by,created_at,discount_lyd,total_lyd,customers(name),invoice_lines(variant_id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit,quantity,unit_price_lyd,line_total_lyd)').eq('cash_session_id', session.id).eq('state', 'posted').eq('kind', 'sale').order('created_at', { ascending: false }).order('id')),
      fetchAllRows(() => db.from('customer_payments').select('id,invoice_id,method,amount_lyd').eq('cash_session_id', session.id).order('id')),
      // A return kept as a balance belongs to no drawer, so returns are found by their time.
      fetchAllRows(() => inSession(db.from('return_requests').select('id,invoice_id,value_lyd,return_lines(quantity,invoice_lines(variant_id,product_code_snapshot,product_name_snapshot,color_code_snapshot,color_name_snapshot,unit))').eq('shop_id', shop.id).eq('state', 'completed').gte('approved_at', session.opened_at)).order('id')),
      loadStaff()
    ]);
  } catch (error) {
    if (request === salesRequest) document.getElementById('session-sales').innerHTML = `<div class="empty-cart">تعذر تحميل مبيعات الجلسة. ${escapeLiveText(salesErrorText(error))}</div>`;
    return;
  }
  if (request !== salesRequest || !document.getElementById('session-sales')) return;

  const sum = (rows, column) => rows.reduce((total, row) => total + toCents(row[column]), 0);
  const items = new Map();
  const item = line => {
    if (!items.has(line.variant_id)) items.set(line.variant_id, { line, sold: 0, returned: 0, cents: 0 });
    return items.get(line.variant_id);
  };
  for (const line of invoices.flatMap(invoice => invoice.invoice_lines)) { const row = item(line); row.sold += toHundredths(line.quantity); row.cents += toCents(line.line_total_lyd); }
  for (const line of returns.flatMap(row => row.return_lines)) item(line.invoice_lines).returned += toHundredths(line.quantity);
  const people = new Map();
  for (const invoice of invoices) {
    const row = people.get(invoice.created_by) || { count: 0, cents: 0 };
    people.set(invoice.created_by, { count: row.count + 1, cents: row.cents + toCents(invoice.total_lyd) });
  }
  const sold = sum(invoices, 'total_lyd');
  const discount = sum(invoices, 'discount_lyd');
  const returned = sum(returns, 'value_lyd');
  const own = new Set(invoices.map(invoice => invoice.id));
  const paid = payments.filter(row => own.has(row.invoice_id));
  const collected = sum(payments, 'amount_lyd') - sum(paid, 'amount_lyd');
  const tile = (label, cents) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(cents)}</b></div>`;
  const table = (heads, rows) => `<div class="table-wrap"><table><thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const quantity = (hundredths, unit) => hundredths ? `${formatQuantity(hundredths, unit)} ${INVENTORY_UNITS[unit]}` : '—';
  const rows = [...items.values()].sort((a, b) => b.cents - a.cents);
  const sale = invoice => {
    const total = toCents(invoice.total_lyd);
    const methods = Object.entries({ ...PAYMENT_LABELS, deposit: 'من رصيد العميل' }).map(([method, label]) => [label, sum(paid.filter(row => row.invoice_id === invoice.id && row.method === method), 'amount_lyd')]);
    const ways = [...methods, ['على الحساب', total - methods.reduce((all, [, cents]) => all + cents, 0)]].filter(([, cents]) => cents > 0);
    const back = sum(returns.filter(row => row.invoice_id === invoice.id), 'value_lyd');
    const notes = [toCents(invoice.discount_lyd) ? `خصم ${moneyText(toCents(invoice.discount_lyd))}` : '', hidden ? '' : ways.map(([label, cents]) => ways.length > 1 ? `${label} ${moneyText(cents)}` : label).join('، '), back ? `مرتجع ${moneyText(back)}` : ''].filter(Boolean);
    return `<article class="session-sale"><header><span><b>${escapeLiveText(invoice.customers?.name || 'بيع مباشر')}</b><small>${timeText(invoice.created_at)} · ${escapeLiveText(staffName(staff, invoice.created_by))} · ${escapeLiveText(invoice.invoice_number)}</small></span><strong>${moneyText(total)}</strong></header>${invoice.invoice_lines.map(line => `<div class="session-line"><span>${lineLabel(line)}<small>${quantity(toHundredths(line.quantity), line.unit)} × ${formatCents(toCents(line.unit_price_lyd))}</small></span><span>${formatCents(toCents(line.line_total_lyd))}</span></div>`).join('')}<footer><span>${notes.join(' · ')}</span><button class="secondary-btn" data-session-invoice="${invoice.id}">فتح الفاتورة</button></footer></article>`;
  };
  document.getElementById('session-sales').innerHTML = `<section class="card pos-panel"><div class="cash-totals">${tile('صافي المبيعات', sold - returned)}<div class="cash-tile"><small>عدد الفواتير</small><b>${invoices.length}</b></div>${tile('الخصم', discount)}${tile('المرتجعات', returned)}</div>${hidden ? '' : `<h2>كيف دُفعت مبيعات الجلسة</h2>${returned ? '<div class="subtle">قبل طرح المرتجعات.</div>' : ''}<div class="cash-totals">${Object.entries(PAYMENT_LABELS).map(([method, label]) => tile(label, sum(paid.filter(row => row.method === method), 'amount_lyd'))).join('')}${paid.some(row => row.method === 'deposit') ? tile('من أرصدة العملاء', sum(paid.filter(row => row.method === 'deposit'), 'amount_lyd')) : ''}${tile('على الحساب', sold - sum(paid, 'amount_lyd'))}</div>${collected ? `<div class="hint">وحُصّل في هذه الجلسة ${moneyText(collected)} من فواتير أقدم. ليست من مبيعاتها.</div>` : ''}`}</section>`
    + `<section class="card pos-panel"><h2>مبيعات هذه الجلسة</h2>${invoices.map(sale).join('') || '<div class="subtle">لا توجد مبيعات في هذه الجلسة.</div>'}</section>`
    + (people.size > 1 ? `<section class="card pos-panel"><h2>مبيعات كل موظف</h2>${table(['الموظف', 'الفواتير', 'المبيعات (د.ل)'], [...people].sort(([, a], [, b]) => b.cents - a.cents).map(([id, row]) => [escapeLiveText(staffName(staff, id)), row.count, formatCents(row.cents)]))}</section>` : '')
    + (rows.length ? `<section class="card pos-panel"><details><summary>مجموع كل صنف</summary>${table(['الصنف / اللون', 'المباع', 'المرتجع', 'قيمة المباع (د.ل)'], [...rows.map(({ line, sold, returned, cents }) => [lineLabel(line), quantity(sold, line.unit), quantity(returned, line.unit), formatCents(cents)]), ['<b>المجموع قبل الخصم</b>', '', '', `<b>${formatCents(sold + discount)}</b>`]])}</details></section>` : '');
  document.querySelectorAll('[data-session-invoice]').forEach(button => button.onclick = () => {
    invoiceState.selectedId = button.dataset.sessionInvoice;
    invoiceState.filter = 'all';
    openNavPage('الفواتير');
    showDetail(true);
  });
}

// ---- Home: today's sales, and what is waiting for someone ----
// Without withSales only what is waiting is asked for.
async function loadToday(shops, withSales) {
  const ids = shops.map(shop => shop.id);
  const today = await businessToday();
  const sales = ask => withSales ? fetchAllRows(ask) : [];
  const [invoices, payments, deposits, returns, transfers, sessions, copied, rent] = await Promise.all([
    sales(() => db.from('invoices').select('id,shop_id,total_lyd,returned_lyd,refunded_lyd').in('shop_id', ids).eq('state', 'posted').eq('kind', 'sale').eq('sale_date', today).order('id')),
    sales(() => db.from('customer_payments').select('id,invoice_id,amount_lyd,method').in('shop_id', ids).eq('received_at', today).order('id')),
    sales(() => db.from('customer_deposits').select('id,kind,amount_lyd,method').in('shop_id', ids).eq('entry_date', today).order('id')),
    Promise.all([['state', 'pending'], ...withSales ? [['completed_on', today]] : []].map(([column, value]) => fetchAllRows(() => db.from('return_requests').select('id,shop_id,invoice_id,state,value_lyd,refund_lyd,refund_method,created_at').in('shop_id', ids).eq(column, value).order('id')))).then(lists => lists.flat()),
    menuCan('inventory.transfer') ? fetchAllRows(() => db.from('stock_transfers').select('id,number,source_shop_id,destination_shop_id,sent_at').eq('state', 'in_transit').order('number')) : [],
    menuCan('cash.open') ? fetchAllRows(() => db.from('cash_sessions').select('id,shop_id').in('shop_id', ids).eq('state', 'open').order('id')) : null,
    // Only a reminder: without an answer the page goes on without it.
    isManagement() ? lastBackup().catch(() => undefined) : undefined,
    menuPages.some(item => item.page === 'المصاريف') ? loadRentDue(ids, today).catch(() => new Map()) : new Map()
  ]);
  const sum = (rows, column) => rows.reduce((total, row) => total + toCents(row[column]), 0);
  const completed = returns.filter(row => row.state === 'completed');
  const net = list => sum(invoices.filter(row => list.includes(row.shop_id)), 'total_lyd') - sum(completed.filter(row => list.includes(row.shop_id)), 'value_lyd');
  const left = (kind, method) => sum(deposits.filter(row => row.kind === kind && row.method === method), 'amount_lyd');
  const kept = method => sum(payments.filter(row => row.method === method), 'amount_lyd') + left('deposit', method) - left('withdrawal', method) - sum(completed.filter(row => row.refund_method === method), 'refund_lyd');
  const sold = new Set(invoices.map(row => row.id));
  const onCredit = sum(invoices, 'total_lyd') - sum(invoices, 'returned_lyd') + sum(invoices, 'refunded_lyd') - sum(payments.filter(row => sold.has(row.invoice_id)), 'amount_lyd');
  const nameOf = id => receiptShopName(window.AlnoorDemo.shops.find(shop => shop.id === id)?.name) || 'محل آخر';
  const waiting = [];
  const wait = (page, title, detail, action, open = () => openNavPage(page)) => waiting.push({ page, title, detail, action, open });
  if (menuCan('return.request')) for (const row of returns.filter(item => item.state === 'pending')) wait('الفواتير', 'طلب مرتجع لم يكتمل', `${nameOf(row.shop_id)} · ${moneyText(toCents(row.value_lyd))} · ${timeText(row.created_at)}`, 'مراجعة', () => { invoiceState.filter = 'returns'; invoiceState.selectedId = row.invoice_id; openNavPage('الفواتير'); showDetail(true); });
  for (const row of transfers.filter(item => ids.includes(item.source_shop_id) || ids.includes(item.destination_shop_id))) wait('التحويلات', ids.includes(row.destination_shop_id) ? 'تحويل ينتظر الاستلام' : 'تحويل لم يُستلم بعد', `رقم ${row.number} · من ${nameOf(row.source_shop_id)} إلى ${nameOf(row.destination_shop_id)} · ${timeText(row.sent_at)}`, 'متابعة');
  if (sessions) for (const shop of shops.filter(row => !sessions.some(session => session.shop_id === row.id))) wait('الصندوق والمصاريف', 'الصندوق لم يُفتح', receiptShopName(shop.name), 'فتح', () => { document.getElementById('branch').value = shop.id; openNavPage('الصندوق والمصاريف'); });
  for (const [shopId, month] of rent) wait('المصاريف', 'إيجار لم يُسجَّل', `${nameOf(shopId)} · ${payrollMonthName(month)}`, 'فتح', () => { document.getElementById('branch').value = shopId; openNavPage('المصاريف'); });
  if (copied === null || Date.now() - new Date(copied) >= BACKUP_DAYS * 864e5) wait('نسخة من البيانات', 'نزّل نسخة من البيانات', copied ? `آخر نسخة: ${dateTimeText(copied)}` : 'لم تُنزّل أي نسخة بعد', 'فتح');
  return { invoices, net: net(ids), kept: { cash: kept('cash'), card: kept('card'), bank_transfer: kept('bank_transfer') }, onCredit, byShop: shops.map(shop => ({ name: receiptShopName(shop.name), cents: net([shop.id]) })), waiting };
}

window.renderConnectedHome = async function () {
  const request = ++salesRequest;
  if (branchNarrowed) { document.getElementById('branch').value = 'all'; branchNarrowed = false; }
  const branch = document.getElementById('branch').value;
  const shops = salesShops().filter(shop => branch === 'all' || shop.id === branch);
  const page = document.querySelector('.page');
  page.innerHTML = `<div class="home" id="home-screen"><h1>اليوم ${shops.length > 1 ? 'في كل المحلات' : `في ${escapeLiveText(receiptShopName(shops[0]?.name))}`}</h1><div class="empty-cart">جارٍ التحميل…</div></div>`;
  if (!shops.length) return;
  let today;
  try { today = await loadToday(shops, true); } catch (error) {
    if (request === salesRequest) page.querySelector('.empty-cart').textContent = `تعذر تحميل أرقام اليوم. ${salesErrorText(error)}`;
    return;
  }
  if (request !== salesRequest || !document.getElementById('home-screen')) return;
  const { invoices, kept, byShop, waiting } = today;
  const most = Math.max(1, ...byShop.map(row => row.cents));
  page.innerHTML = `<div class="home" id="home-screen"><h1>${page.querySelector('h1').innerHTML}</h1><div class="home-pair"><section><h2>المبيعات</h2><div class="home-total">${formatCents(today.net)} <small>د.ل</small></div>${shops.length > 1 ? `<div class="home-shops">${byShop.map(row => `<div><span>${escapeLiveText(row.name)}</span><span>${formatCents(row.cents)}</span><i><span style="width:${Math.max(0, row.cents) / most * 100}%"></span></i></div>`).join('')}</div>` : `<div class="sale-note">${invoices.length ? `عدد الفواتير: ${invoices.length}` : 'لا توجد فواتير اليوم بعد.'}</div>`}</section><section class="home-now"><h2>يحتاج منك الآن</h2>${waiting.length ? `<ul>${waiting.slice(0, 6).map(({ title, detail, action }, index) => `<li><div><b>${title}</b><small>${escapeLiveText(detail)}</small></div><button data-waiting="${index}">${action}</button></li>`).join('')}</ul>${waiting.length > 6 ? `<small>و${waiting.length - 6} غيرها في شاشاتها.</small>` : ''}` : '<p>لا شيء ينتظرك الآن.</p>'}</section></div><section><h2>المقبوض اليوم، ويشمل تحصيل فواتير سابقة وإيداعات العملاء</h2><div class="home-pays">${[['نقدًا', kept.cash], ['بطاقة', kept.card], ['حوالة', kept.bank_transfer], ['باقٍ على الحساب من بيع اليوم', today.onCredit]].map(([label, cents]) => `<div><small>${label}</small><b>${formatCents(cents)}</b></div>`).join('')}</div></section></div>`;
  page.querySelectorAll('[data-waiting]').forEach(button => button.onclick = () => waiting[button.dataset.waiting].open());
};
