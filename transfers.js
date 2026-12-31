// ---- Transfers between shops (live) ----
const TRANSFER_STATES = { in_transit: 'في الطريق', received: 'مستلم', cancelled: 'ملغى' };
Object.assign(SALES_ERRORS, {
  'same warehouse': 'المحلان يستخدمان المخزن نفسه، فلا حاجة إلى تحويل.',
  'source stock changed': 'المتوفر في المخزن أقل من الكمية المطلوبة. راجع الكميات ثم أرسل مرة أخرى.',
  'received more than sent': 'الكمية المستلمة أكبر من المرسلة. اكتب ما وصل من هذا التحويل فقط.',
  'transfer already closed': 'استُلم هذا التحويل أو أُلغي من قبل، أو مضى وقت إلغائه. لإرجاع البضاعة سجّل تحويلًا معاكسًا.',
  'other supplier': 'هذا المحل يستلم بضاعته من محل مورّد واحد فقط.',
  'destination stock changed': 'جزء من البضاعة لم يعد في المحل المستلم، فلا يمكن إلغاء التحويل. أرجع الباقي بتحويل معاكس.',
  'transfer already paid': 'سُجّلت دفعة على هذا التحويل، فلا يمكن إلغاؤه.',
  'payment exceeds transfer value': 'المبلغ أكبر من المتبقي على التحويل.',
  'source session closed': 'صندوق المحل المرسل مغلق. افتحه أولًا.',
  'destination session closed': 'صندوق المحل المستلم مغلق. اطلب منهم فتحه أولًا.'
});
let transferState = { rows: [], filter: 'open', selectedId: null, creating: false };
let transferDraft = null;

const transferShopName = id => transferState.shops.find(shop => shop.id === id)?.name || 'محل آخر';
const transferColor = id => transferState.variants.get(id);
const transferColorLabel = color => color ? `${escapeLiveText(color.product.code)} - ${escapeLiveText(color.product.name)} · ${escapeLiveText(color.color_code)} ${escapeLiveText(color.color_name)}` : 'لون غير متاح';
const transferQuantity = (hundredths, color) => `${formatQuantity(hundredths, color?.unit)} ${INVENTORY_UNITS[color?.unit] || ''}`;
const mayTransfer = shopId => transferState.allowed.has(shopId);
// The names of the other shop's employees are not readable, so its own name stands in for them.
const transferActor = (userId, shopId) => userId === window.AlnoorLiveContext.userId || transferState.staff.has(userId) ? staffName(transferState.staff, userId) : transferShopName(shopId);

window.renderLiveTransfers = async function () {
  const request = ++salesRequest;
  document.body.classList.remove('pos-workspace');
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>التحويلات بين المحلات</h1><p>تخرج الكمية من المخزن عند الإرسال، وتدخل المخزن الآخر عند تأكيد الاستلام، أو فورًا للمحل الذي له محل مورّد</p></div><div class="pos-toolbar"><button class="primary-btn" id="transfer-new" hidden>تحويل جديد</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><div class="customer-grid" id="transfer-screen"><section class="card pos-panel"><div class="customer-filters"><button class="customer-filter" data-transfer-filter="open">تنتظر الاستلام</button><button class="customer-filter" data-transfer-filter="due">عليها مبلغ</button><button class="customer-filter" data-transfer-filter="all">الكل</button></div><div class="subtle" id="transfer-count">جارٍ التحميل…</div><div class="customer-list" id="live-transfer-list"></div></section><section class="card pos-panel" id="transfer-panel"><div class="subtle">جارٍ التحميل…</div></section></div>`;
  let loaded;
  try {
    const shops = salesShops();
    const [names, transfers, payments, products, variants, stock, staff, allowed] = await Promise.all([
      callSales('transfer_shops', {}),
      fetchAllRows(() => db.from('stock_transfers').select('id,number,source_shop_id,destination_shop_id,state,at_once,sent_by,sent_at,received_by,received_at,cancelled_by,cancelled_at,value_lyd,note,receipt_note').order('number', { ascending: false })),
      fetchAllRows(() => db.from('intershop_cash_settlements').select('id,transfer_id,paid_by,amount_lyd,created_at').order('created_at').order('id')),
      fetchAllRows(() => db.from('products').select('id,code,name,active').eq('company_id', window.AlnoorLiveContext.companyId).order('code').order('id')),
      fetchAllRows(() => db.from('product_variants').select('id,product_id,color_code,color_name,unit,active').order('color_code').order('id')),
      fetchAllRows(() => db.from('stock_levels').select('warehouse_id,variant_id,quantity').order('warehouse_id').order('variant_id')),
      loadStaff(),
      shopsAllowedBy(shops, 'user_has_shop_permission', { permission_code: 'inventory.transfer' })
    ]);
    const byProduct = new Map(products.map(row => [row.id, row]));
    variants.sort((a, b) => a.color_code.localeCompare(b.color_code, 'en', { numeric: true }));
    loaded = {
      shops: names, products, staff, allowed,
      variants: new Map(variants.filter(row => byProduct.has(row.product_id)).map(row => [row.id, { ...row, product: byProduct.get(row.product_id) }])),
      stock: new Map(stock.map(row => [`${row.warehouse_id}:${row.variant_id}`, toHundredths(row.quantity)])),
      rows: transfers.map(row => {
        const paid = payments.filter(payment => payment.transfer_id === row.id);
        const total = row.state === 'cancelled' ? 0 : toCents(row.value_lyd);
        return { ...row, total, payments: paid, due: total - paid.reduce((sum, payment) => sum + toCents(payment.amount_lyd), 0) };
      })
    };
  } catch (error) {
    if (request !== salesRequest || !document.getElementById('transfer-screen')) return;
    document.getElementById('transfer-count').textContent = 'تعذر تحميل التحويلات.';
    document.getElementById('transfer-panel').innerHTML = '';
    showSalesMessage(salesErrorText(error));
    return;
  }
  if (request !== salesRequest || !document.getElementById('transfer-screen')) return;
  Object.assign(transferState, loaded);
  const add = document.getElementById('transfer-new');
  add.hidden = !loaded.allowed.size;
  add.onclick = () => { transferState.creating = true; transferState.selectedId = null; showSalesMessage(); drawTransferList(); drawTransferPanel(); };
  document.querySelectorAll('[data-transfer-filter]').forEach(button => button.onclick = () => { transferState.filter = button.dataset.transferFilter; drawTransferList(); });
  drawTransferList();
  drawTransferPanel();
};

document.getElementById('branch').addEventListener('change', () => {
  if (window.AlnoorLiveContext && document.getElementById('live-transfer-list') && transferState.shops) drawTransferList();
});

function drawTransferList() {
  const branch = document.getElementById('branch').value;
  const filters = { open: row => row.state === 'in_transit', due: row => row.due > 0, all: () => true };
  const mine = transferState.rows.filter(row => branch === 'all' || row.source_shop_id === branch || row.destination_shop_id === branch);
  const rows = mine.filter(filters[transferState.filter]);
  document.querySelectorAll('[data-transfer-filter]').forEach(button => button.classList.toggle('active', button.dataset.transferFilter === transferState.filter));
  document.querySelector('[data-transfer-filter="open"]').textContent = `تنتظر الاستلام (${mine.filter(filters.open).length})`;
  document.getElementById('transfer-count').textContent = `العدد: ${rows.length}`;
  const list = document.getElementById('live-transfer-list');
  list.innerHTML = rows.map(row => `<button class="customer-row ${row.id === transferState.selectedId ? 'selected' : ''}" data-live-transfer="${row.id}"><span class="customer-row-info"><b>تحويل رقم ${row.number}</b><small>من ${escapeLiveText(transferShopName(row.source_shop_id))} إلى ${escapeLiveText(transferShopName(row.destination_shop_id))} · ${timeText(row.sent_at)}${row.due > 0 ? ` · المتبقي ${moneyText(row.due)}` : ''}</small></span><span class="status">${TRANSFER_STATES[row.state]}</span></button>`).join('') || '<div class="empty-cart">لا توجد تحويلات هنا.</div>';
  list.querySelectorAll('[data-live-transfer]').forEach(button => button.onclick = () => {
    transferState.selectedId = button.dataset.liveTransfer;
    transferState.creating = false;
    showSalesMessage();
    drawTransferList();
    drawTransferPanel();
  });
}

function drawTransferPanel() {
  const row = transferState.rows.find(item => item.id === transferState.selectedId);
  if (transferState.creating) return drawTransferForm();
  if (row) return drawTransfer(row);
  document.getElementById('transfer-panel').innerHTML = `<div class="empty-cart">اختر تحويلًا لعرض تفاصيله${transferState.allowed.size ? '، أو اضغط «تحويل جديد»' : ''}.</div>`;
}

// ---- New transfer ----
// The draft stays in memory, so a refused send keeps everything that was entered.
function drawTransferForm() {
  const sources = salesShops().filter(shop => mayTransfer(shop.id));
  const branch = document.getElementById('branch').value;
  if (!transferDraft || transferDraft.userId !== window.AlnoorLiveContext.userId || !mayTransfer(transferDraft.sourceId)) {
    transferDraft = { userId: window.AlnoorLiveContext.userId, sourceId: (sources.find(shop => shop.id === branch) || sources[0]).id, destinationId: '', items: [], value: '', note: '' };
  }
  const draft = transferDraft;
  const warehouse = transferState.shops.find(shop => shop.id === draft.sourceId).warehouse_id;
  const available = id => transferState.stock.get(`${warehouse}:${id}`) || 0;
  const destinations = transferState.shops.filter(shop => shop.active && shop.warehouse_id !== warehouse && (!shop.supplied_by || shop.supplied_by === draft.sourceId));
  const suppliedBy = id => transferState.shops.find(shop => shop.id === id)?.supplied_by;
  const free = () => Boolean(draft.destinationId) && (suppliedBy(draft.destinationId) === draft.sourceId || suppliedBy(draft.sourceId) === draft.destinationId);
  if (!destinations.some(shop => shop.id === draft.destinationId)) draft.destinationId = '';
  const stocked = [...transferState.variants.values()].filter(color => color.active && color.product.active && available(color.id) > 0);
  const products = transferState.products.filter(product => stocked.some(color => color.product_id === product.id));
  const option = (value, label, selected) => `<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;
  document.getElementById('transfer-panel').innerHTML = `<div data-form><h2>تحويل جديد</h2><div class="customer-form"><div class="field"><label for="transfer-from">من محل</label><select id="transfer-from">${sources.map(shop => option(shop.id, escapeLiveText(shop.name), shop.id === draft.sourceId)).join('')}</select></div><div class="field"><label for="transfer-to">إلى محل</label><select id="transfer-to">${option('', 'اختر المحل', !draft.destinationId)}${destinations.map(shop => option(shop.id, escapeLiveText(shop.name), shop.id === draft.destinationId)).join('')}</select></div><div class="field"><label for="transfer-item">الصنف</label><select id="transfer-item">${option('', products.length ? 'اختر الصنف' : 'لا توجد كميات في هذا المخزن', true)}${products.map(product => option(product.id, `${escapeLiveText(product.code)} - ${escapeLiveText(product.name)}`)).join('')}</select></div><div class="field"><label for="transfer-color">اللون</label><select id="transfer-color" disabled><option value="">اختر الصنف أولًا</option></select></div><div class="field"><label for="transfer-amount-out">الكمية</label><input id="transfer-amount-out" inputmode="decimal" dir="ltr"></div></div><button class="secondary-btn" id="transfer-add">إضافة إلى التحويل</button><div id="transfer-draft-lines"></div><div class="customer-form"><div class="field" id="transfer-price-field"><label for="transfer-price">قيمة التحويل على المحل المستلم (د.ل)</label><input id="transfer-price" inputmode="decimal" dir="ltr" placeholder="0" value="${escapeLiveText(draft.value)}"></div><div class="field"><label for="transfer-note">ملاحظة (اختياري)</label><input id="transfer-note" maxlength="500" value="${escapeLiveText(draft.note)}"></div></div><div class="subtle" id="transfer-hint"></div><button class="primary-btn" id="transfer-send">إرسال وخصم الكمية من المخزن</button><button class="secondary-btn" id="transfer-discard">إلغاء</button></div>`;
  const field = id => document.getElementById(id);

  const drawPair = () => {
    field('transfer-price-field').hidden = free();
    field('transfer-hint').textContent = !free() ? 'اترك القيمة فارغة إذا كان التحويل بلا مقابل.' : suppliedBy(draft.destinationId) === draft.sourceId ? 'تدخل البضاعة إلى المحل المستلم فورًا، بلا تأكيد وبلا ثمن.' : 'إرجاع بلا ثمن، وينتظر تأكيد الاستلام.';
  };
  drawPair();

  const drawLines = () => {
    const box = field('transfer-draft-lines');
    box.innerHTML = draft.items.map(item => {
      const color = transferColor(item.id);
      const short = item.hundredths > available(item.id);
      return `<div class="cart-item"><div class="cart-item-info"><b>${transferColorLabel(color)}</b><small>${transferQuantity(item.hundredths, color)}${short ? ` · المتوفر ${transferQuantity(available(item.id), color)} فقط` : ''}</small></div><button class="secondary-btn" data-transfer-remove="${item.id}" aria-label="حذف ${transferColorLabel(color)}">حذف</button></div>`;
    }).join('') || '<div class="empty-cart">لم تُضف أصناف بعد.</div>';
    box.querySelectorAll('[data-transfer-remove]').forEach(button => button.onclick = () => { draft.items = draft.items.filter(item => item.id !== button.dataset.transferRemove); drawLines(); });
    field('transfer-send').disabled = !draft.items.length || draft.items.some(item => item.hundredths > available(item.id));
  };
  drawLines();

  field('transfer-from').onchange = event => { draft.sourceId = event.target.value; drawTransferForm(); };
  field('transfer-to').onchange = event => { draft.destinationId = event.target.value; drawPair(); };
  field('transfer-price').oninput = event => { draft.value = event.target.value; };
  field('transfer-note').oninput = event => { draft.note = event.target.value; };
  field('transfer-item').onchange = event => {
    const colors = stocked.filter(color => color.product_id === event.target.value);
    field('transfer-color').disabled = !colors.length;
    field('transfer-color').innerHTML = `${colors.length === 1 ? '' : option('', colors.length ? 'اختر اللون' : 'اختر الصنف أولًا', true)}${colors.map(color => option(color.id, `${escapeLiveText(color.color_code)} ${escapeLiveText(color.color_name)} · المتوفر ${transferQuantity(available(color.id), color)}`)).join('')}`;
  };
  field('transfer-add').onclick = () => {
    const color = transferColor(field('transfer-color').value);
    if (!color) return showSalesMessage('اختر الصنف واللون.');
    const text = westernDigits(field('transfer-amount-out').value);
    const hundredths = (color.unit === 'piece' ? /^\d{1,6}$/ : /^\d{1,6}(\.\d{1,2})?$/).test(text) ? toHundredths(text) : 0;
    if (!hundredths) return showSalesMessage(SALES_ERRORS['invalid quantity']);
    const line = draft.items.find(item => item.id === color.id);
    if (hundredths + (line?.hundredths || 0) > available(color.id)) return showSalesMessage(`المتوفر من هذا اللون ${transferQuantity(available(color.id), color)}${line ? `، وفي التحويل ${transferQuantity(line.hundredths, color)}` : ''}.`);
    if (line) line.hundredths += hundredths;
    else draft.items.push({ id: color.id, hundredths });
    showSalesMessage();
    field('transfer-amount-out').value = '';
    drawLines();
  };
  field('transfer-discard').onclick = () => { transferDraft = null; transferState.creating = false; showSalesMessage(); drawTransferPanel(); };
  field('transfer-send').onclick = () => {
    if (!draft.destinationId) return showSalesMessage('اختر المحل الذي ستُرسل إليه البضاعة.');
    if (field('transfer-amount-out').value.trim()) return showSalesMessage('كتبت كمية ولم تُضفها. اضغط «إضافة إلى التحويل» أو امسحها.');
    const value = free() ? 0 : readCents('transfer-price');
    if (value === null) return showSalesMessage(SALES_ERRORS['invalid amount']);
    sendSalesForm(field('transfer-send'), 'send_transfer', { p_source_shop_id: draft.sourceId, p_destination_shop_id: draft.destinationId, p_items: draft.items.map(item => ({ variant_id: item.id, quantity: item.hundredths / 100 })), p_value: value / 100, p_note: draft.note.trim(), p_request_id: crypto.randomUUID() },
      () => window.renderLiveTransfers(), result => {
        transferDraft = null;
        Object.assign(transferState, { creating: false, selectedId: result.id });
        drawTransferList();
        drawTransferPanel();
        return `أُرسل التحويل رقم ${result.number} وخُصمت الكمية من المخزن. ${transferState.rows.find(row => row.id === result.id)?.at_once ? 'دخلت المحل المستلم فورًا.' : 'ينتظر تأكيد الاستلام.'}`;
      });
  };
}

// ---- One transfer: receipt, cancellation and payments ----
async function drawTransfer(row) {
  const panel = document.getElementById('transfer-panel');
  panel.innerHTML = '<div class="subtle">جارٍ التحميل…</div>';
  const request = salesRequest;
  let lines;
  try {
    lines = await fetchAllRows(() => db.from('stock_transfer_lines').select('id,variant_id,quantity,received_quantity').eq('transfer_id', row.id).order('id'));
  } catch (error) {
    if (request === salesRequest && transferState.selectedId === row.id && panel.isConnected) { panel.innerHTML = '<div class="subtle">تعذر تحميل التحويل.</div>'; showSalesMessage(salesErrorText(error)); }
    return;
  }
  if (request !== salesRequest || transferState.selectedId !== row.id || transferState.creating || !panel.isConnected) return;
  const open = row.state === 'in_transit';
  const receiving = open && mayTransfer(row.destination_shop_id);
  const cancelling = (open || (row.at_once && row.state === 'received' && Date.now() - new Date(row.sent_at) < 24 * 60 * 60 * 1000)) && mayTransfer(row.source_shop_id) && !row.payments.length;
  const collecting = row.due > 0 && mayTransfer(row.source_shop_id);
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${moneyText(value)}</b></div>`;
  const source = escapeLiveText(transferShopName(row.source_shop_id));
  const destination = escapeLiveText(transferShopName(row.destination_shop_id));
  const actor = (userId, shopId) => escapeLiveText(transferActor(userId, shopId));
  const shortage = row.state === 'received' && lines.some(line => toHundredths(line.received_quantity) < toHundredths(line.quantity));
  const lineRows = lines.map(line => {
    const color = transferColor(line.variant_id);
    const missing = row.state === 'received' ? toHundredths(line.quantity) - toHundredths(line.received_quantity) : 0;
    return `<div class="invoice-line"><span>${transferColorLabel(color)}${missing ? `<small>وصل ${transferQuantity(toHundredths(line.received_quantity), color)} · النقص ${transferQuantity(missing, color)}</small>` : ''}</span><b>${transferQuantity(toHundredths(line.quantity), color)}</b></div>`;
  }).join('');
  panel.innerHTML = `<div class="panel-head"><div><h2>تحويل رقم ${row.number}</h2><span class="subtle">من ${source} إلى ${destination}</span></div><span class="status">${TRANSFER_STATES[row.state]}</span></div><div class="subtle">أرسله ${actor(row.sent_by, row.source_shop_id)} · ${timeText(row.sent_at)}${row.state === 'received' && row.at_once ? '<br>دخل المحل المستلم فورًا بلا تأكيد' : row.state === 'received' ? `<br>استلمه ${actor(row.received_by, row.destination_shop_id)} · ${timeText(row.received_at)}` : ''}${row.state === 'cancelled' ? `<br>ألغاه ${actor(row.cancelled_by, row.source_shop_id)} · ${timeText(row.cancelled_at)}، وعادت الكمية إلى المخزن` : ''}</div>${row.note ? `<div class="subtle">ملاحظة الإرسال: ${escapeLiveText(row.note)}</div>` : ''}${row.receipt_note ? `<div class="subtle">ملاحظة الاستلام: ${escapeLiveText(row.receipt_note)}</div>` : ''}${shortage ? `<div class="hint">وصلت كمية أقل من المرسلة.${row.total ? ' قيمة التحويل بقيت كما اتُّفق عليها.' : ''}</div>` : ''}${lineRows}${row.total ? `<div class="cash-totals three">${tile('قيمة التحويل', row.total)}${tile('المدفوع', row.total - row.due)}${tile('المتبقي', row.due)}</div>` : ''}${receiving ? `<div class="return-box" data-form><h3>تأكيد الاستلام</h3><div class="subtle">اكتب ما وصل فعلًا من كل لون. اكتب 0 إذا لم يصل.</div>${lines.map(line => { const color = transferColor(line.variant_id); return `<div class="cart-item"><div class="cart-item-info"><b>${transferColorLabel(color)}</b><small>المرسل ${transferQuantity(toHundredths(line.quantity), color)}</small></div><div class="qty"><input data-receive-line="${line.id}" inputmode="decimal" dir="ltr" aria-label="ما وصل من ${transferColorLabel(color)}"></div></div>`; }).join('')}<button class="secondary-btn" id="receive-all">وصلت كل الكميات</button><div class="field"><label for="receive-note">ملاحظة (اختياري)</label><input id="receive-note" maxlength="500"></div><div class="hint" id="receive-summary" role="status"></div><button class="primary-btn" id="receive-save" disabled>تأكيد الاستلام وإدخال الكمية</button></div>` : open ? '<div class="hint">ينتظر تأكيد الاستلام من المحل المستلم.</div>' : ''}${collecting ? `<div class="return-box" data-form><h3>تسجيل دفعة نقدية</h3><div class="subtle">سجّلها عندما تستلم النقد. تدخل صندوق ${source} وتخرج من صندوق ${destination} معًا، ويلزم أن يكون الصندوقان مفتوحين.</div><div class="field"><label for="transfer-pay-amount">المبلغ (د.ل)</label><input id="transfer-pay-amount" inputmode="decimal" dir="ltr" placeholder="${formatCents(row.due)}"></div><button class="primary-btn" id="transfer-pay">تسجيل الدفعة</button></div>` : row.due > 0 ? '<div class="subtle">يسجّل الدفعات المحل المرسل عندما يستلم النقد.</div>' : ''}${row.payments.length ? `<div class="collection-log"><h3>الدفعات</h3>${row.payments.map(payment => `<div class="collection-item"><span>نقدًا<small>${timeText(payment.created_at)} · ${actor(payment.paid_by, row.source_shop_id)}</small></span><b>${moneyText(toCents(payment.amount_lyd))}</b></div>`).join('')}</div>` : ''}${cancelling ? `<div data-form style="margin-top:14px"><button class="secondary-btn" id="transfer-cancel">إلغاء التحويل وإرجاع الكمية</button>${row.at_once ? '<div class="subtle">يمكن الإلغاء خلال 24 ساعة ما دامت البضاعة في المحل المستلم.</div>' : ''}</div>` : ''}`;

  const reload = () => window.renderLiveTransfers();
  if (receiving) {
    const inputs = [...panel.querySelectorAll('[data-receive-line]')];
    const read = () => {
      const items = [];
      let missing = 0;
      for (const input of inputs) {
        const line = lines.find(item => item.id === input.dataset.receiveLine);
        const text = westernDigits(input.value);
        if (!text) return { problem: 'اكتب ما وصل من كل لون.' };
        if (!(transferColor(line.variant_id)?.unit === 'piece' ? /^\d{1,6}$/ : /^\d{1,6}(\.\d{1,2})?$/).test(text)) return { problem: SALES_ERRORS['invalid quantity'] };
        if (toHundredths(text) > toHundredths(line.quantity)) return { problem: SALES_ERRORS['received more than sent'] };
        if (toHundredths(text) < toHundredths(line.quantity)) missing += 1;
        items.push({ line_id: line.id, quantity: toHundredths(text) / 100 });
      }
      return { items, missing };
    };
    const save = document.getElementById('receive-save');
    const update = () => {
      const { problem, missing } = read();
      document.getElementById('receive-summary').textContent = problem || (missing ? `يوجد نقص في ${missing === 1 ? 'لون واحد' : `${missing} من الألوان`}. سيُسجّل على التحويل باسمك كمستلم.` : 'الكميات كاملة.');
      save.disabled = Boolean(problem);
    };
    inputs.forEach(input => { input.oninput = update; });
    document.getElementById('receive-all').onclick = () => {
      inputs.forEach(input => { const line = lines.find(item => item.id === input.dataset.receiveLine); input.value = formatQuantity(toHundredths(line.quantity), transferColor(line.variant_id)?.unit); });
      update();
    };
    save.onclick = () => sendSalesForm(save, 'receive_transfer', { p_transfer_id: row.id, p_items: read().items, p_note: document.getElementById('receive-note').value.trim() }, reload, () => 'تأكد الاستلام ودخلت الكمية إلى المخزن.');
    update();
  }
  if (collecting) {
    const pay = document.getElementById('transfer-pay');
    pay.onclick = () => {
      const amount = readCents('transfer-pay-amount');
      if (!amount) return showSalesMessage(SALES_ERRORS['invalid payment']);
      if (amount > row.due) return showSalesMessage(SALES_ERRORS['payment exceeds transfer value']);
      sendSalesForm(pay, 'record_transfer_payment', { p_transfer_id: row.id, p_amount: amount / 100, p_request_id: crypto.randomUUID() }, reload, () => 'سُجّلت الدفعة في صندوقي المحلين.');
    };
  }
  if (cancelling) {
    const cancel = document.getElementById('transfer-cancel');
    let confirmed = false;
    cancel.onclick = () => {
      if (!confirmed) { confirmed = true; cancel.textContent = 'اضغط مرة أخرى لتأكيد الإلغاء'; return; }
      sendSalesForm(cancel, 'cancel_transfer', { p_transfer_id: row.id }, reload, () => 'أُلغي التحويل وعادت الكمية إلى المخزن.');
    };
  }
}
