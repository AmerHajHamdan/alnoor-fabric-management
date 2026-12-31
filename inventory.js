// ---- Items, colours and stock (live) ----
const INVENTORY_UNITS = { meter: 'متر', piece: 'قطعة' };
const MOVEMENT_LABELS = { receipt: 'إدخال', adjustment: 'تصحيح جرد', sale: 'بيع', return: 'مرتجع', transfer_out: 'تحويل صادر', transfer_in: 'تحويل وارد' };
const INVENTORY_ERRORS = {
  'supplied by transfer': 'بضاعة هذا المحل تصل بالتحويل من المحل المورّد فقط. سجّل تحويلًا، أو اختر «جرد» لتصحيح الرصيد.',
  'stock changed since it was read': 'تغيّر الرصيد أثناء الجرد. راجع الرصيد الجديد ثم أعد إدخال الكمية المعدودة.',
  'invalid quantity': 'الكمية غير صحيحة. المتر يقبل منزلتين عشريتين، والقطعة أعدادًا صحيحة.',
  'item is not active': 'هذا اللون أو الصنف موقوف. أعد تفعيله قبل إدخال كمية.',
  'shop is not active': 'المحل موقوف.',
  'shop still has item': 'في محل أزلته بضاعة من هذا الصنف. حوّلها أو صحّح جردها إلى صفر أولًا، ثم أزل المحل.',
  'invalid item shops': 'اختر محلًا واحدًا على الأقل، أو «كل المحلات».'
};
const INVENTORY_COST_ERROR = 'اكتب سعر شراء صحيحًا أكبر من صفر.';
let inventoryState = { products: [], categories: [], category: '', editing: null, costs: new Map(), variants: [], stock: new Map(), adjustable: new Set(), productId: null, variantId: null, counting: null };
let inventoryRequest = 0;

const isManagement = () => window.AlnoorLiveContext.role === 'executive';
// Quantities are summed in hundredths (centimetres) so repeated additions never drift.
const toHundredths = value => Math.round(Number(value) * 100);
// The hidden mark keeps the minus on the left of the number inside Arabic text.
const formatQuantity = (hundredths, unit) => `${hundredths < 0 ? '\u200e' : ''}${unit === 'piece' ? hundredths / 100 : (hundredths / 100).toFixed(hundredths % 10 ? 2 : 1)}`;
const stockOf = (warehouseId, variantId) => inventoryState.stock.get(`${warehouseId}:${variantId}`) || 0;
const colorsOf = productId => inventoryState.variants.filter(row => row.product_id === productId);
const branchWarehouse = () => window.AlnoorDemo.shops.find(shop => shop.id === document.getElementById('branch').value)?.warehouseId || null;
// An item without a list of shops is sold in all of them.
const soldIn = (product, shopId) => !product.shop_ids || product.shop_ids.includes(shopId);
const itemShops = product => product.shop_ids ? window.AlnoorDemo.shops.filter(shop => product.shop_ids.includes(shop.id)).map(shop => shop.label).join('، ') : 'كل المحلات';
// Accepts Arabic-Indic digits and the Arabic decimal mark.
const fieldText = id => document.getElementById(id).value.trim();
const fieldNumber = id => fieldText(id).replace(/[٠-٩]/g, digit => '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)).replace('٫', '.');

function inventoryErrorText(error) {
  if (INVENTORY_ERRORS[error?.message]) return INVENTORY_ERRORS[error.message];
  if (/fetch|network|load failed/i.test(error?.message || '')) return 'انقطع الاتصال. اضغط الحفظ مرة أخرى من هذه الشاشة؛ لن تُسجّل الكمية نفسها مرتين.';
  if (error?.code === '23505') return 'الكود أو رقم اللون مستخدم من قبل.';
  if (error?.code === '42501' || error?.code === 'PGRST116') return 'رفضت قاعدة البيانات الحفظ. تحقق من صلاحيتك.';
  return error?.message || 'خطأ غير معروف';
}

// ---- Pictures: one for each product ----
const productImages = () => db.storage.from('product-images');
// Decoration only: the name always stands beside it. A picture that fails to load leaves its plain background.
const productPicture = product => product.image_path
  ? `<span class="pic"><img src="${escapeLiveText(productImages().getPublicUrl(product.image_path).data.publicUrl)}" alt="" loading="lazy" onerror="this.remove()"></span>`
  : '<span class="pic none">بلا صورة</span>';

// A phone photo is several megabytes; the screens need far less, and the shops' internet is slow.
async function shrinkPicture(file) {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode();
    const scale = Math.min(1, 520 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.72));
    if (!blob) throw new Error();
    return blob;
  } catch {
    throw new Error('تعذر فتح هذه الصورة. جرّب صورة أخرى بصيغة JPG أو PNG.');
  } finally {
    URL.revokeObjectURL(address);
  }
}

async function savePicture(product, file) {
  let path = null;
  if (file) {
    const blob = await shrinkPicture(file);
    path = `${product.id}/${crypto.randomUUID()}.jpg`;
    const { error } = await productImages().upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (error) throw new Error(/security|unauthorized/i.test(error.message) ? 'رفضت قاعدة البيانات الحفظ. إضافة الصور للإدارة فقط.' : 'تعذر رفع الصورة. تحقق من الإنترنت ثم اخترها مرة أخرى.');
  }
  try {
    await saveRow(db.from('products').update({ image_path: path }).eq('id', product.id));
  } catch (error) {
    // After a lost reply the picture may be in use, so only a clear refusal removes it.
    if (path && error.code) await productImages().remove([path]);
    throw error;
  }
  if (product.image_path) await productImages().remove([product.image_path]);
}

function showInventoryMessage(text = '') {
  const message = document.getElementById('inventory-message');
  if (!message) return;
  message.textContent = text;
  message.hidden = !text;
}

window.renderInventory = async function () {
  const request = ++inventoryRequest;
  const companyId = window.AlnoorLiveContext.companyId;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>المخزون والأصناف</h1><p>الأصناف وصورها وألوانها وكمياتها</p></div><div class="profile-actions">${isManagement() ? '<button class="primary-btn" id="inventory-add" disabled>إضافة صنف</button><button class="secondary-btn" id="inventory-categories" disabled>التصنيفات</button>' : ''}<button class="secondary-btn" id="inventory-import" hidden>استيراد من Excel</button></div></div><div class="hint">البيع والمرتجعات والتحويلات تغيّر هذه الكميات تلقائيًا.</div><div class="customer-grid"><section class="card pos-panel"><div class="panel-head"><div><h2>الأصناف</h2><span class="subtle" id="inventory-count">جارٍ التحميل…</span></div></div><div class="field"><label for="inventory-search">بحث بالكود أو الاسم أو اللون</label><input id="inventory-search"></div><div class="category-chips" id="inventory-chips"></div><div class="customer-list" id="inventory-list"></div></section><section class="card pos-panel"><div class="panel-head"><h2 id="inventory-title">تفاصيل الصنف</h2></div><div class="hint" id="inventory-message" role="status" hidden></div><div id="inventory-panel" class="subtle">اختر صنفًا لعرض ألوانه وكمياته.</div></section></div>`;
  try {
    const shops = window.AlnoorDemo.shops.filter(shop => shop.active);
    const [products, variants, stock, costs, adjustable, categories] = await Promise.all([
      fetchAllRows(() => db.from('products').select('id,code,name,active,image_path,category_id,shop_ids').eq('company_id', companyId).order('code').order('id')),
      fetchAllRows(() => db.from('product_variants').select('id,product_id,color_code,color_name,unit,price_lyd,active').order('color_code').order('id')),
      fetchAllRows(() => db.from('stock_levels').select('warehouse_id,variant_id,quantity').order('warehouse_id').order('variant_id')),
      menuCan('profit.view') ? fetchAllRows(() => db.from('product_costs').select('product_id,cost_lyd').order('product_id')) : [],
      shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'inventory.adjust' }),
      loadCategories()
    ]);
    if (request !== inventoryRequest || !document.getElementById('inventory-list')) return;
    variants.sort((a, b) => a.color_code.localeCompare(b.color_code, 'en', { numeric: true }));
    Object.assign(inventoryState, { products, variants, adjustable, categories, costs: new Map(costs.map(row => [row.product_id, toCents(row.cost_lyd)])), stock: new Map(stock.map(row => [`${row.warehouse_id}:${row.variant_id}`, toHundredths(row.quantity)])) });
  } catch (error) {
    if (request !== inventoryRequest || !document.getElementById('inventory-list')) return;
    document.getElementById('inventory-count').textContent = 'تعذر تحميل المخزون.';
    showInventoryMessage(inventoryErrorText(error));
    return;
  }
  document.getElementById('inventory-search').oninput = drawInventoryList;
  const bulk = document.getElementById('inventory-import');
  bulk.hidden = !isManagement() && !inventoryState.adjustable.size;
  bulk.onclick = () => window.renderStockImport();
  const add = document.getElementById('inventory-add');
  if (add) { add.disabled = false; add.onclick = () => showProductForm(); }
  const manage = document.getElementById('inventory-categories');
  if (manage) { manage.disabled = false; manage.onclick = () => { Object.assign(inventoryState, { editing: '', productId: null, variantId: null }); drawInventoryPanel(); }; }
  drawInventoryPanel();
};

document.getElementById('branch').addEventListener('change', () => {
  if (!window.AlnoorLiveContext || !document.getElementById('inventory-list')) return;
  drawInventoryList();
  // Keep a half-typed entry; only the plain item table depends on the selected shop.
  if (document.getElementById('inventory-table')) drawInventoryPanel();
});

function drawInventoryPanel() {
  if (inventoryState.editing !== null) return drawCategories();
  const variant = inventoryState.variants.find(row => row.id === inventoryState.variantId);
  const product = inventoryState.products.find(row => row.id === inventoryState.productId);
  if (product && variant) return drawColor(product, variant);
  if (product && inventoryState.counting?.productId === product.id) return drawCount(product);
  if (product) return drawProduct(product);
  drawInventoryList();
}

function drawInventoryList() {
  const warehouse = branchWarehouse();
  const query = document.getElementById('inventory-search').value.trim().toLowerCase();
  // A chosen shop shows its own items; without one, management sees them all and an employee those of their shops.
  const branch = document.getElementById('branch').value;
  const products = inventoryState.products.filter(product => branch !== 'all' ? soldIn(product, branch) : isManagement() || window.AlnoorDemo.shops.some(shop => soldIn(product, shop.id)));
  const inCategory = drawCategoryChips('inventory-chips', inventoryState, products, drawInventoryList);
  // Typed words look in every category, so an item is never missed because of the chosen one.
  const rows = products.filter(product => (query || inCategory(product)) && `${product.code} ${product.name} ${colorsOf(product.id).map(color => `${color.color_code} ${color.color_name}`).join(' ')}`.toLowerCase().includes(query));
  document.getElementById('inventory-count').textContent = `العدد: ${rows.length} · ${warehouse ? window.AlnoorDemo.warehouses.find(row => row.id === warehouse)?.name || '' : 'إجمالي كل المخازن'}`;
  const list = document.getElementById('inventory-list');
  list.innerHTML = rows.map(product => {
    const colors = colorsOf(product.id);
    const unit = colors[0]?.unit || 'meter';
    const total = colors.reduce((sum, color) => sum + (warehouse ? stockOf(warehouse, color.id) : window.AlnoorDemo.warehouses.reduce((all, row) => all + stockOf(row.id, color.id), 0)), 0);
    return `<button class="customer-row ${product.id === inventoryState.productId ? 'selected' : ''}" data-product="${product.id}">${productPicture(product)}<span class="customer-row-info"><b>${escapeLiveText(product.code)} - ${escapeLiveText(product.name)}</b><small>${product.category_id ? `${escapeLiveText(categoryName(product.category_id))} · ` : ''}عدد الألوان: ${colors.length}${product.active ? '' : ' · موقوف'}</small></span><span class="customer-due">${formatQuantity(total, unit)} ${INVENTORY_UNITS[unit]}</span></button>`;
  }).join('') || `<div class="empty-cart">${products.length ? 'لا توجد نتائج.' : 'لا توجد أصناف بعد.'}</div>`;
  list.querySelectorAll('[data-product]').forEach(button => button.onclick = () => {
    Object.assign(inventoryState, { productId: button.dataset.product, variantId: null, editing: null });
    drawInventoryPanel();
  });
}

function openInventoryPanel(title, html) {
  drawInventoryList();
  showInventoryMessage();
  document.getElementById('inventory-title').textContent = title;
  document.getElementById('inventory-panel').innerHTML = html;
}

// Runs one save, keeps the button from being pressed twice, and reports failures in place.
async function runInventoryAction(button, action, done) {
  const request = inventoryRequest;
  button.disabled = true;
  showInventoryMessage();
  let failure = '';
  try {
    await action();
  } catch (error) {
    failure = inventoryErrorText(error);
    if (error.message !== 'stock changed since it was read' && !error.reload) {
      if (button.isConnected) { button.disabled = false; showInventoryMessage(failure); }
      return;
    }
  }
  if (request !== inventoryRequest || !button.isConnected) return;
  const search = document.getElementById('inventory-search').value;
  await window.renderInventory();
  if (!document.getElementById('inventory-search')) return;
  document.getElementById('inventory-search').value = search;
  drawInventoryList();
  showInventoryMessage(failure || done);
}

async function saveCost(productId, text) {
  const { error } = await db.rpc('set_product_cost', { p_product_id: productId, p_cost: Number(text) });
  if (error) throw error;
}

async function saveRow(query) {
  const { data, error } = await query.select('id').single();
  if (error) throw error;
  return data;
}

const inventoryField = (id, label, value = '', attributes = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${escapeLiveText(value)}" ${attributes}></div>`;
const activeField = active => `<div class="field"><label for="item-active">الحالة</label><select id="item-active"><option value="true">نشط</option><option value="false" ${active ? '' : 'selected'}>موقوف</option></select></div>`;
const validPrice = text => /^\d{1,7}(\.\d{1,2})?$/.test(text);

// Seen by management, or by whoever was given the permission; saved by management.
function costBox(product, colors) {
  if (!menuCan('profit.view') || !colors.length) return '';
  const cost = inventoryState.costs.get(product.id);
  const unit = INVENTORY_UNITS[colors[0].unit];
  const prices = colors.map(color => toCents(color.price_lyd));
  const gain = cost ? [...new Set([Math.min(...prices) - cost, Math.max(...prices) - cost])].map(cents => `<bdi>${formatCents(cents)}</bdi>`).join(' إلى ') : '';
  const text = cost ? `الربح في ال${unit}: ${gain} د.ل` : 'بلا سعر شراء لا يُحسب ربح هذا الصنف.';
  return `<div class="cost-box">${isManagement() ? `<div class="field"><label for="product-cost">سعر شراء ال${unit} (د.ل)</label><input id="product-cost" inputmode="decimal" dir="ltr" value="${cost ? formatCents(cost) : ''}"></div><button class="secondary-btn" id="cost-save">حفظ سعر الشراء</button>` : `<b>سعر شراء ال${unit}: ${cost ? moneyText(cost) : '—'}</b>`}<div class="subtle">${text}</div></div>`;
}

function drawProduct(product) {
  const colors = colorsOf(product.id);
  const current = branchWarehouse();
  const warehouses = window.AlnoorDemo.warehouses.filter(row => row.active || colors.some(color => stockOf(row.id, color.id)));
  const mark = id => id === current ? 'class="current-store"' : '';
  const canOpen = isManagement() || inventoryState.adjustable.size > 0;
  openInventoryPanel(`${product.code} - ${product.name}`, `<div class="product-picture">${productPicture(product)}${isManagement() ? `<div><label class="picture-pick"><input type="file" accept="image/*" id="picture-file">${product.image_path ? 'تغيير الصورة' : 'إضافة صورة'}</label>${product.image_path ? '<button class="sale-link" id="picture-delete">حذف الصورة</button>' : ''}</div>` : ''}</div>${canOpen ? `<div class="profile-actions">${isManagement() ? '<button class="secondary-btn" id="product-edit">تعديل الصنف</button><button class="secondary-btn" id="colors-add">إضافة ألوان</button>' : ''}${inventoryState.adjustable.size && colors.some(color => color.active) ? '<button class="secondary-btn" id="colors-count">جرد الألوان</button>' : ''}</div>` : ''}<p class="subtle" id="product-shops-text">يُباع في: <b>${escapeLiveText(itemShops(product))}</b></p>${costBox(product, colors)}${colors.length ? `<div class="variant-table" id="inventory-table"><table><thead><tr><th>اللون</th><th></th><th>السعر</th>${warehouses.map(row => `<th ${mark(row.id)}>${escapeLiveText(row.name)}</th>`).join('')}</tr></thead><tbody>${colors.map(color => `<tr><td><b>${escapeLiveText(color.color_code)}</b> ${escapeLiveText(color.color_name)}${color.active ? '' : ' · موقوف'}</td><td><button class="variant-pick" data-color="${color.id}" aria-label="فتح اللون ${escapeLiveText(color.color_code)}">${canOpen ? 'تحديث' : 'الحركات'}</button></td><td>${formatCents(toCents(color.price_lyd))}</td>${warehouses.map(row => `<td ${mark(row.id)}>${formatQuantity(stockOf(row.id, color.id), color.unit)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty-cart">لا توجد ألوان لهذا الصنف بعد.</div>'}`);
  document.querySelectorAll('[data-color]').forEach(button => button.onclick = () => {
    inventoryState.variantId = button.dataset.color;
    drawInventoryPanel();
  });
  document.getElementById('colors-count')?.addEventListener('click', () => {
    if (inventoryState.counting?.productId !== product.id) inventoryState.counting = { productId: product.id, shopId: '', values: {}, reason: '', requestId: crypto.randomUUID() };
    drawInventoryPanel();
  });
  if (!isManagement()) return;
  document.getElementById('cost-save')?.addEventListener('click', event => {
    const text = fieldNumber('product-cost');
    if (!validPrice(text) || !Number(text)) return showInventoryMessage(INVENTORY_COST_ERROR);
    runInventoryAction(event.currentTarget, () => saveCost(product.id, text), 'حُفظ سعر الشراء. البيع من الآن يُحسب به.');
  });
  const picture = document.getElementById('picture-file');
  picture.onchange = async () => {
    const [file] = picture.files;
    if (!file) return;
    const label = picture.parentElement;
    label.classList.add('busy');
    await runInventoryAction(picture, () => savePicture(product, file), 'حُفظت الصورة.');
    // Still here after a failure: let the same file be chosen again.
    label.classList.remove('busy');
    picture.value = '';
  };
  const remove = document.getElementById('picture-delete');
  if (remove) remove.onclick = () => {
    if (!remove.dataset.sure) { remove.dataset.sure = '1'; remove.textContent = 'اضغط مرة أخرى للحذف'; return; }
    runInventoryAction(remove, () => savePicture(product, null), 'حُذفت الصورة.');
  };
  document.getElementById('product-edit').onclick = () => showProductForm(product);
  document.getElementById('colors-add').onclick = () => showColorsForm(product);
}

const colorFields = (from, price, unit) => `${inventoryField('colors-from', 'من لون رقم', from, 'inputmode="numeric"')}${inventoryField('colors-to', 'إلى لون رقم', from, 'inputmode="numeric"')}${inventoryField('colors-price', 'سعر البيع (د.ل)', price, 'inputmode="decimal"')}<div class="field"><label for="colors-unit">وحدة البيع</label><select id="colors-unit" ${unit ? 'disabled' : ''}>${Object.entries(INVENTORY_UNITS).map(([code, label]) => `<option value="${code}" ${code === unit ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`;

// Returns the new colour rows, or a message explaining what to correct.
function readColors() {
  const from = Number(fieldNumber('colors-from'));
  const to = Number(fieldNumber('colors-to'));
  const price = fieldNumber('colors-price');
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > 9999 || to - from >= 200) return 'أدخل أرقام ألوان صحيحة، وبحد أقصى 200 لون في المرة.';
  if (!validPrice(price)) return 'أدخل سعر بيع صحيحًا بالدينار.';
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const code = String(from + index).padStart(2, '0');
    return { color_code: code, color_name: `اللون ${code}`, unit: document.getElementById('colors-unit').value, price_lyd: Number(price) };
  });
}

async function insertColors(productId, colors) {
  const { error } = await db.from('product_variants').insert(colors.map(color => ({ ...color, product_id: productId }))).select('id');
  if (error) throw error;
}

function showProductForm(product = null) {
  if (!product) Object.assign(inventoryState, { productId: null, variantId: null, editing: null });
  openInventoryPanel(product ? 'تعديل الصنف' : 'صنف جديد', `<div class="customer-form">${inventoryField('product-code', 'كود الصنف', product?.code, 'placeholder="مثال: 2714"')}${inventoryField('product-name', 'اسم الصنف', product?.name, 'placeholder="مثال: فيرونا"')}<div class="field"><label for="product-category">التصنيف</label><select id="product-category"><option value="">بلا تصنيف</option>${inventoryState.categories.map(row => `<option value="${row.id}" ${row.id === (product ? product.category_id : inventoryState.category) ? 'selected' : ''}>${escapeLiveText(row.name)}</option>`).join('')}</select></div>${product ? activeField(product.active) : `${colorFields('1', '', '')}${inventoryField('new-cost', 'سعر الشراء (د.ل، اختياري)', '', 'inputmode="decimal"')}`}</div>${product ? '' : '<p class="subtle">لصنف فيه 24 لونًا اكتب من 1 إلى 24. يمكنك بعد الحفظ تغيير اسم كل لون وسعره.</p>'}<div class="field"><label id="product-shops-label">يُباع في</label><div class="category-chips" id="product-shops" role="group" aria-labelledby="product-shops-label"></div></div><div class="profile-actions"><button class="primary-btn" id="product-save">حفظ</button><button class="secondary-btn" id="product-cancel">إلغاء</button></div>`);
  let chosen = product?.shop_ids ? [...product.shop_ids] : null;
  const drawShopChoice = () => {
    const shops = window.AlnoorDemo.shops.filter(shop => shop.active || chosen?.includes(shop.id));
    const box = document.getElementById('product-shops');
    box.innerHTML = [['', 'كل المحلات'], ...shops.map(shop => [shop.id, shop.label])].map(([id, name]) => `<button type="button" data-shop="${id}" aria-pressed="${id ? Boolean(chosen?.includes(id)) : !chosen}">${escapeLiveText(name)}</button>`).join('');
    box.querySelectorAll('[data-shop]').forEach(button => button.onclick = () => {
      const id = button.dataset.shop;
      chosen = !id ? null : chosen?.includes(id) ? chosen.filter(other => other !== id) : [...chosen || [], id];
      drawShopChoice();
      box.querySelector(`[data-shop="${id}"]`).focus();
    });
  };
  drawShopChoice();
  document.getElementById('product-cancel').onclick = () => product ? drawInventoryPanel() : openInventoryPanel('تفاصيل الصنف', 'اختر صنفًا لعرض ألوانه وكمياته.');
  document.getElementById('product-save').onclick = event => {
    const values = { code: fieldText('product-code'), name: fieldText('product-name'), category_id: fieldText('product-category') || null, shop_ids: chosen };
    if (!values.code || !values.name) return showInventoryMessage('أدخل كود الصنف واسمه.');
    if (chosen && !chosen.length) return showInventoryMessage(INVENTORY_ERRORS['invalid item shops']);
    if (product) {
      values.active = document.getElementById('item-active').value === 'true';
      return runInventoryAction(event.currentTarget, () => saveRow(db.from('products').update(values).eq('id', product.id)), 'حُفظ الصنف.');
    }
    const colors = readColors();
    if (typeof colors === 'string') return showInventoryMessage(colors);
    const cost = fieldNumber('new-cost');
    if (cost && (!validPrice(cost) || !Number(cost))) return showInventoryMessage(INVENTORY_COST_ERROR);
    runInventoryAction(event.currentTarget, async () => {
      inventoryState.productId = (await saveRow(db.from('products').insert({ ...values, company_id: window.AlnoorLiveContext.companyId }))).id;
      try { await insertColors(inventoryState.productId, colors); } catch { throw Object.assign(new Error('حُفظ الصنف لكن تعذر حفظ ألوانه. استخدم «إضافة ألوان».'), { reload: true }); }
      if (cost) try { await saveCost(inventoryState.productId, cost); } catch { throw Object.assign(new Error('حُفظ الصنف وألوانه لكن تعذر حفظ سعر الشراء. اكتبه من تفاصيل الصنف.'), { reload: true }); }
    }, 'حُفظ الصنف وألوانه. افتح أي لون لإدخال كميته.');
  };
}

// ---- Categories: groups such as curtain or sofa fabrics, used to shorten the lists ----
const loadCategories = () => fetchAllRows(() => db.from('product_categories').select('id,name').eq('company_id', window.AlnoorLiveContext.companyId).order('name').order('id'));
const categoryName = id => inventoryState.categories.find(row => row.id === id)?.name || '';

// Draws the buttons above a list of items and returns the test for the chosen one. `state` holds categories and category.
function drawCategoryChips(boxId, state, products, redraw) {
  const { categories } = state;
  const used = categories.filter(row => products.some(product => product.category_id === row.id));
  const choices = used.length ? [['', 'الكل'], ...used.map(row => [row.id, row.name]), ...(products.some(product => !product.category_id) ? [['none', 'بلا تصنيف']] : [])] : [];
  if (!choices.some(([id]) => id === state.category)) state.category = '';
  const box = document.getElementById(boxId);
  box.hidden = !choices.length;
  box.innerHTML = choices.map(([id, name]) => `<button data-category="${id}" aria-pressed="${id === state.category}">${escapeLiveText(name)}</button>`).join('');
  box.querySelectorAll('[data-category]').forEach(button => button.onclick = () => { state.category = button.dataset.category; redraw(); box.querySelector('[aria-pressed="true"]')?.focus(); });
  return product => !state.category || (product.category_id || 'none') === state.category;
}

function drawCategories() {
  const { categories, products, editing } = inventoryState;
  const category = categories.find(row => row.id === editing);
  const open = id => { inventoryState.editing = id; drawInventoryPanel(); };
  if (!category) {
    inventoryState.editing = '';
    openInventoryPanel('التصنيفات', `<div class="customer-list">${categories.map(row => `<button class="customer-row" data-edit-category="${row.id}"><span class="customer-row-info"><b>${escapeLiveText(row.name)}</b><small>عدد الأصناف: ${products.filter(product => product.category_id === row.id).length}</small></span></button>`).join('') || '<div class="empty-cart">لا توجد تصنيفات بعد.</div>'}</div><div class="customer-form">${inventoryField('category-new', 'تصنيف جديد', '', 'maxlength="60" placeholder="مثال: أقمشة ستائر"')}</div><button class="primary-btn" id="category-add">إضافة التصنيف</button>`);
    document.querySelectorAll('[data-edit-category]').forEach(button => button.onclick = () => open(button.dataset.editCategory));
    document.getElementById('category-add').onclick = event => {
      const name = fieldText('category-new');
      if (!name) return showInventoryMessage('اكتب اسم التصنيف.');
      runInventoryAction(event.currentTarget, async () => { inventoryState.editing = (await saveCategory(db.from('product_categories').insert({ name, company_id: window.AlnoorLiveContext.companyId }))).id; }, 'أُضيف التصنيف. اختر أصنافه ثم احفظ.');
    };
    return;
  }
  openInventoryPanel(`تصنيف: ${category.name}`, `<div class="profile-actions"><button class="secondary-btn" id="category-back">كل التصنيفات</button></div><div class="customer-form">${inventoryField('category-name', 'اسم التصنيف', category.name, 'maxlength="60"')}</div><fieldset class="import-tags"><legend>أصناف هذا التصنيف</legend><div class="report-product-list">${products.map(product => `<label><input type="checkbox" data-in-category="${product.id}" ${product.category_id === category.id ? 'checked' : ''}><span>${escapeLiveText(product.code)} - ${escapeLiveText(product.name)}${product.category_id && product.category_id !== category.id ? ` (الآن: ${escapeLiveText(categoryName(product.category_id))})` : ''}</span></label>`).join('')}</div></fieldset><div class="profile-actions"><button class="primary-btn" id="category-save">حفظ</button><button class="secondary-btn" id="category-delete">حذف التصنيف</button></div>`);
  document.getElementById('category-back').onclick = () => open('');
  document.getElementById('category-save').onclick = event => {
    const name = fieldText('category-name');
    if (!name) return showInventoryMessage('اكتب اسم التصنيف.');
    const chosen = new Set([...document.querySelectorAll('[data-in-category]:checked')].map(input => input.dataset.inCategory));
    const was = product => product.category_id === category.id;
    const move = async (list, id) => { if (list.length) { const { error } = await db.from('products').update({ category_id: id }).in('id', list.map(product => product.id)); if (error) throw error; } };
    runInventoryAction(event.currentTarget, async () => {
      if (name !== category.name) await saveCategory(db.from('product_categories').update({ name }).eq('id', category.id));
      await move(products.filter(product => chosen.has(product.id) && !was(product)), category.id);
      await move(products.filter(product => !chosen.has(product.id) && was(product)), null);
      inventoryState.editing = '';
    }, 'حُفظ التصنيف.');
  };
  const remove = document.getElementById('category-delete');
  remove.onclick = () => {
    if (!remove.dataset.sure) { remove.dataset.sure = '1'; remove.textContent = 'اضغط مرة أخرى للحذف'; return showInventoryMessage('تبقى الأصناف وألوانها كما هي، وتصبح بلا تصنيف.'); }
    runInventoryAction(remove, async () => { await saveRow(db.from('product_categories').delete().eq('id', category.id)); inventoryState.editing = ''; }, 'حُذف التصنيف، وبقيت أصنافه.');
  };
}

const saveCategory = query => saveRow(query).catch(error => { throw error.code === '23505' ? new Error('يوجد تصنيف بهذا الاسم.') : error; });

function showColorsForm(product) {
  const colors = colorsOf(product.id);
  const next = Math.max(0, ...colors.map(color => Number(color.color_code) || 0)) + 1;
  openInventoryPanel(`ألوان جديدة: ${product.code} - ${product.name}`, `<div class="customer-form">${colorFields(String(next), colors[0] ? formatCents(toCents(colors[0].price_lyd)) : '', colors[0]?.unit)}</div><div class="profile-actions"><button class="primary-btn" id="colors-save">حفظ الألوان</button><button class="secondary-btn" id="colors-cancel">إلغاء</button></div>`);
  document.getElementById('colors-cancel').onclick = drawInventoryPanel;
  document.getElementById('colors-save').onclick = event => {
    const rows = readColors();
    if (typeof rows === 'string') return showInventoryMessage(rows);
    runInventoryAction(event.currentTarget, () => insertColors(product.id, rows), 'أُضيفت الألوان.');
  };
}

function drawColor(product, color) {
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && inventoryState.adjustable.has(shop.id));
  const branch = document.getElementById('branch').value;
  const unit = INVENTORY_UNITS[color.unit];
  const warehouseName = id => window.AlnoorDemo.warehouses.find(row => row.id === id)?.name || 'مخزن';
  const entry = shops.length ? `<h3 style="margin:18px 0 0">إدخال كمية أو جرد</h3><div class="customer-form"><div class="field"><label for="entry-shop">المحل والمخزن</label><select id="entry-shop">${shops.length > 1 ? '<option value="">اختر المحل</option>' : ''}${shops.map(shop => `<option value="${shop.id}" ${shop.id === branch ? 'selected' : ''}>${escapeLiveText(shop.name)} · ${escapeLiveText(warehouseName(shop.warehouseId))}</option>`).join('')}</select></div><div class="field"><label for="entry-kind">نوع الحركة</label><select id="entry-kind"><option value="receipt">إدخال كمية جديدة (تُضاف)</option><option value="count">جرد (الكمية الموجودة فعلًا)</option></select></div>${inventoryField('entry-quantity', `الكمية (${unit})`, '', 'inputmode="decimal"')}${inventoryField('entry-reason', 'السبب أو الملاحظة', '', 'placeholder="مثال: رصيد افتتاحي"')}</div><p class="subtle" id="entry-preview"></p><button class="primary-btn" id="entry-save">تسجيل الحركة</button>` : '';
  const edit = isManagement() ? `<details style="margin-top:16px"><summary class="subtle" style="cursor:pointer">تعديل اللون وسعره</summary><div class="customer-form">${inventoryField('color-code', 'رقم اللون', color.color_code)}${inventoryField('color-name', 'اسم اللون', color.color_name)}${inventoryField('color-price', 'سعر البيع (د.ل)', formatCents(toCents(color.price_lyd)), 'inputmode="decimal"')}${activeField(color.active)}</div><button class="secondary-btn" id="color-save">حفظ اللون</button></details>` : '';
  openInventoryPanel(`${product.code} - ${product.name} · ${color.color_name}`, `<div class="profile-actions"><button class="secondary-btn" id="color-back">كل الألوان</button></div><div class="profile-details">${window.AlnoorDemo.warehouses.map(row => `<div><small>${escapeLiveText(row.name)}</small><b>${formatQuantity(stockOf(row.id, color.id), color.unit)} ${unit}</b></div>`).join('')}</div>${entry}${edit}<div class="customer-history"><h3>آخر الحركات في محلاتك</h3><div id="color-history" class="subtle">جارٍ التحميل…</div></div>`);
  document.getElementById('color-back').onclick = () => { inventoryState.variantId = null; drawInventoryPanel(); };
  loadColorHistory(color);

  if (edit) document.getElementById('color-save').onclick = event => {
    const price = fieldNumber('color-price');
    const values = { color_code: fieldText('color-code'), color_name: fieldText('color-name'), price_lyd: Number(price), active: document.getElementById('item-active').value === 'true' };
    if (!values.color_code || !values.color_name || !validPrice(price)) return showInventoryMessage('أدخل رقم اللون واسمه وسعرًا صحيحًا.');
    runInventoryAction(event.currentTarget, () => saveRow(db.from('product_variants').update(values).eq('id', color.id)), 'حُفظ اللون.');
  };
  if (!shops.length) return;

  // One id per entry form: pressing save again after a lost reply cannot add the goods twice.
  let requestId = crypto.randomUUID();
  const read = () => {
    const shop = shops.find(row => row.id === document.getElementById('entry-shop').value);
    const text = fieldNumber('entry-quantity');
    const valid = (color.unit === 'piece' ? /^\d{1,7}$/ : /^\d{1,7}(\.\d{1,2})?$/).test(text);
    return { shop, kind: document.getElementById('entry-kind').value, quantity: valid ? toHundredths(text) : null, before: shop ? stockOf(shop.warehouseId, color.id) : 0 };
  };
  const preview = () => {
    requestId = crypto.randomUUID();
    const { shop, kind, quantity, before } = read();
    const after = kind === 'receipt' ? before + quantity : quantity;
    document.getElementById('entry-preview').textContent = shop && quantity !== null ? `${warehouseName(shop.warehouseId)}: ${formatQuantity(before, color.unit)} ← ${formatQuantity(after, color.unit)} ${unit}` : '';
  };
  for (const id of ['entry-shop', 'entry-kind', 'entry-quantity', 'entry-reason']) document.getElementById(id).addEventListener('input', preview);
  document.getElementById('entry-save').onclick = event => {
    const { shop, kind, quantity, before } = read();
    const reason = fieldText('entry-reason');
    if (!shop) return showInventoryMessage('اختر المحل الذي تُسجّل له الحركة.');
    if (quantity === null || (kind === 'receipt' && !quantity)) return showInventoryMessage(INVENTORY_ERRORS['invalid quantity']);
    if (kind === 'count' && !reason) return showInventoryMessage('اكتب سبب تصحيح الجرد.');
    const unchanged = kind === 'count' && quantity === before;
    runInventoryAction(event.currentTarget, async () => {
      const { error } = await db.rpc('record_stock_entry', { p_shop_id: shop.id, p_variant_id: color.id, p_kind: kind, p_quantity: quantity / 100, p_expected: before / 100, p_reason: reason, p_request_id: requestId });
      if (error) throw error;
    }, unchanged ? 'الجرد مطابق للرصيد، ولم تُسجّل حركة.' : 'سُجّلت الحركة وتحدّث الرصيد.');
  };
}

// Counting every colour of an item on one screen; all of them are saved together or none. What was typed stays until it is saved or left.
function drawCount(product) {
  const count = inventoryState.counting;
  const shops = window.AlnoorDemo.shops.filter(shop => shop.active && inventoryState.adjustable.has(shop.id) && soldIn(product, shop.id));
  const branch = document.getElementById('branch').value;
  if (!shops.some(shop => shop.id === count.shopId)) count.shopId = shops.find(shop => shop.id === branch)?.id || (shops.length === 1 ? shops[0].id : '');
  const shop = shops.find(row => row.id === count.shopId);
  const colors = colorsOf(product.id).filter(color => color.active);
  const before = color => stockOf(shop.warehouseId, color.id);
  const recorded = color => shop ? `المسجّل ${formatQuantity(before(color), color.unit)} ${INVENTORY_UNITS[color.unit]}` : '';
  openInventoryPanel(`جرد ${product.code} - ${product.name}`, `<div class="profile-actions"><button class="secondary-btn" id="count-back">رجوع إلى الصنف</button></div><div class="customer-form"><div class="field"><label for="count-shop">المحل والمخزن</label><select id="count-shop">${shop ? '' : '<option value="">اختر المحل</option>'}${shops.map(row => `<option value="${row.id}" ${row.id === count.shopId ? 'selected' : ''}>${escapeLiveText(row.name)} · ${escapeLiveText(window.AlnoorDemo.warehouses.find(store => store.id === row.warehouseId)?.name || 'مخزن')}</option>`).join('')}</select></div>${inventoryField('count-reason', 'ملاحظة', count.reason, 'maxlength="300" placeholder="مثال: جرد آخر الشهر"')}</div><p class="subtle">اكتب الموجود فعلًا، و0 إن نفد اللون. اللون الذي تتركه فارغًا لا يتغيّر.</p><div class="count-list" data-form>${shop ? colors.map(color => `<label class="count-line"><span><b>${escapeLiveText(color.color_code)}</b> ${escapeLiveText(color.color_name)}<small>${recorded(color)}</small></span><input data-count="${color.id}" inputmode="decimal" dir="ltr" value="${escapeLiveText(count.values[color.id] || '')}" aria-label="اللون ${escapeLiveText(color.color_code)}" data-pad-about="${recorded(color)}" data-pad-unit="الموجود (${INVENTORY_UNITS[color.unit]})"></label>`).join('') : ''}</div><p class="subtle" id="count-summary" role="status"></p><button class="primary-btn" id="count-save">اعتماد الجرد</button>`);
  // null marks a quantity that cannot be read.
  const typed = () => colors.filter(color => count.values[color.id]).map(color => { const text = westernDigits(count.values[color.id]); return { color, quantity: (color.unit === 'piece' ? /^\d{1,7}$/ : /^\d{1,7}(\.\d{1,2})?$/).test(text) ? toHundredths(text) : null }; });
  const summary = () => {
    const rows = shop ? typed() : [];
    document.getElementById('count-summary').textContent = shop ? `عُدّ ${rows.length} من ${colors.length}. يتغيّر رصيد ${rows.filter(row => row.quantity !== null && row.quantity !== before(row.color)).length}.` : '';
  };
  const changed = () => { count.requestId = crypto.randomUUID(); };
  summary();
  document.getElementById('count-back').onclick = () => { inventoryState.counting = null; drawInventoryPanel(); };
  document.getElementById('count-shop').onchange = event => { Object.assign(count, { shopId: event.target.value, values: {} }); changed(); drawCount(product); };
  document.getElementById('count-reason').oninput = event => { count.reason = event.target.value; changed(); };
  document.querySelectorAll('[data-count]').forEach(input => input.oninput = () => { count.values[input.dataset.count] = input.value.trim(); changed(); summary(); });
  document.getElementById('count-save').onclick = event => {
    const rows = shop ? typed() : [];
    if (!shop) return showInventoryMessage('اختر المحل الذي تجرده.');
    if (!rows.length) return showInventoryMessage('اكتب كمية لون واحد على الأقل.');
    const wrong = rows.find(row => row.quantity === null);
    if (wrong) return showInventoryMessage(`اللون ${wrong.color.color_code}: ${INVENTORY_ERRORS['invalid quantity']}`);
    runInventoryAction(event.currentTarget, async () => {
      const { error } = await db.rpc('import_stock', { p_shop_id: shop.id, p_kind: 'count', p_reason: count.reason.trim() || 'جرد الصنف', p_request_id: count.requestId, p_rows: rows.map(row => ({ variant_id: row.color.id, quantity: row.quantity / 100, expected: before(row.color) / 100 })) });
      if (error) throw error;
      inventoryState.counting = null;
    }, `اعتُمد جرد ${rows.length} من ألوان ${product.code}.`);
  };
}

async function loadColorHistory(color) {
  const [moves, people] = await Promise.all([
    db.from('stock_movements').select('id,shop_id,movement_type,quantity_delta,reason,actor_id,created_at').eq('variant_id', color.id).order('created_at', { ascending: false }).limit(20),
    db.from('employee_profiles').select('user_id,full_name')
  ]);
  const box = document.getElementById('color-history');
  if (!box || inventoryState.variantId !== color.id) return;
  if (moves.error) { box.textContent = 'تعذر تحميل الحركات.'; return; }
  const shopName = id => window.AlnoorDemo.shops.find(shop => shop.id === id)?.name || 'محل آخر على المخزن نفسه';
  const actor = id => id === window.AlnoorLiveContext.userId ? window.AlnoorLiveContext.label : people.data?.find(row => row.user_id === id)?.full_name || 'الإدارة';
  box.innerHTML = moves.data.map(move => {
    const delta = toHundredths(move.quantity_delta);
    return `<div class="collection-item"><span>${MOVEMENT_LABELS[move.movement_type] || move.movement_type} · ${escapeLiveText(shopName(move.shop_id))}<small>${new Date(move.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })} · ${escapeLiveText(actor(move.actor_id))}${move.reason ? ` · ${escapeLiveText(move.reason)}` : ''}</small></span><b dir="ltr">${delta > 0 ? '+' : ''}${formatQuantity(delta, color.unit)}</b></div>`;
  }).join('') || 'لا توجد حركات بعد.';
}
