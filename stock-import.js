// ---- Items and quantities from an Excel or CSV file (uses the file reader in import.js) ----
Object.assign(SALES_ERRORS, {
  'invalid item import': 'في الملف صنف غير صالح. راجع الأكواد والأسماء والأسعار.',
  'unit cannot change': 'لا يمكن تغيير وحدة صنف موجود من متر إلى قطعة أو العكس.',
  'invalid cost': INVENTORY_COST_ERROR,
  'invalid stock entry': 'تعذر قبول الملف. الحد الأقصى 5000 لون في المرة.',
  'stock changed since it was read': 'تغيّر رصيد أحد الألوان بعد فتح الملف، فلم يُسجّل شيء. حُدّثت الأرصدة؛ راجعها ثم أكّد من جديد.',
  'invalid quantity': INVENTORY_ERRORS['invalid quantity'],
  'supplied by transfer': INVENTORY_ERRORS['supplied by transfer'],
  'item is not active': INVENTORY_ERRORS['item is not active'],
  'shop is not active': INVENTORY_ERRORS['shop is not active']
});
const STOCK_FIELDS = {
  code: ['كود الصنف', /^(internal reference|default.?code|sku|code)$|^كود( الصنف)?$|^الرمز$|^المرجع الداخلي$|^رقم الصنف$/i],
  name: ['اسم الصنف', /^(display |product )?name$|^اسم( الصنف| المنتج)?$|^الاسم$|^الصنف$/i],
  color: ['رقم اللون', /^(رقم|كود) اللون$|^اللون$|^colou?r( code| number)?$|variant values/i],
  count: ['عدد الألوان', /^عدد الألوان/],
  colorName: ['اسم اللون', /^اسم اللون$|^colou?r name$/i],
  unit: ['الوحدة', /^الوحدة|^وحدة|^units?( of measure)?$/i],
  price: ['سعر البيع', /^سعر البيع|^السعر$|^sales? price|^price$/i],
  cost: ['سعر الشراء', /^سعر الشراء|^التكلفة|^cost/i],
  quantity: ['الكمية', /^الكمية|^الأمتار|^عدد الأمتار|^quantity|^qty/i]
};
const STOCK_MODE_FIELDS = { items: ['code', 'name', 'color', 'count', 'colorName', 'unit', 'price', 'cost'], stock: ['code', 'color', 'quantity'] };
const STOCK_UNIT_WORDS = [['meter', /^(متر|أمتار|امتار|م|m|meters?|metres?)$/i], ['piece', /^(قطعة|قطعه|قطع|حبة|وحدة|وحدات|units?|pieces?|pcs?)$/i]];
let stockImport = null;

// ---- Writing a small Excel file: a zip of a few XML parts, not compressed ----
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => { for (let bit = 0; bit < 8; bit++) value = value & 1 ? value >>> 1 ^ 0xEDB88320 : value >>> 1; return value; });
function zipFiles(files) {
  const encoder = new TextEncoder();
  const [parts, central] = [[], []];
  let offset = 0;
  const pack = (...pairs) => { // [value, bytes]
    const view = new DataView(new ArrayBuffer(pairs.reduce((sum, [, size]) => sum + size, 0)));
    let at = 0;
    for (const [value, size] of pairs) { if (size === 4) view.setUint32(at, value, true); else view.setUint16(at, value, true); at += size; }
    return new Uint8Array(view.buffer);
  };
  for (const [path, text] of files) {
    const [name, data] = [encoder.encode(path), encoder.encode(text)];
    const crc = (data.reduce((sum, byte) => CRC_TABLE[(sum ^ byte) & 255] ^ sum >>> 8, -1) ^ -1) >>> 0;
    const common = [[20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const local = pack([0x04034b50, 4], ...common);
    parts.push(local, name, data);
    central.push(pack([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    offset += local.length + name.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  return new Blob([...parts, ...central, pack([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// sheets: [{ name, rows, widths }]. The first row is the heading. Numbers stay numbers; everything else is text,
// and empty columns are text too, so Excel does not turn 05 into 5 or a colour into a date.
function makeWorkbook(sheets) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const safe = text => escapeLiveText(String(text)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const letters = column => (column > 25 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + column % 26);
  const cell = (value, column, line) => {
    const at = `r="${letters(column)}${line}"`;
    if (value === '' || value === null) return '';
    return typeof value === 'number' ? `<c ${at}><v>${value}</v></c>` : `<c ${at} s="${line === 1 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`;
  };
  const sheetXml = ({ rows, widths, numbers = [] }) => `${head}<worksheet xmlns="${main}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" style="${numbers.includes(index) ? 0 : 2}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((row, index) => `<row r="${index + 1}">${row.map((value, column) => cell(value, column, index + 1)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  return zipFiles([
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${sheets.map(({ name }, index) => `<sheet name="${safe(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${office}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${head}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="12"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet)])
  ]);
}

function downloadWorkbook(name, sheets) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(makeWorkbook(sheets));
  link.download = `${name}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const ITEM_HEADS = ['كود الصنف', 'اسم الصنف', 'رقم اللون', 'عدد الألوان', 'اسم اللون', 'الوحدة', 'سعر البيع', 'سعر الشراء'];
function itemsWorkbook(filled) {
  const { products, variants, costs } = stockImport.data;
  const rows = !filled ? [] : products.flatMap(product => variants.filter(color => color.product_id === product.id).map(color => [product.code, product.name, color.color_code, '', color.color_name, INVENTORY_UNITS[color.unit], Number(color.price_lyd), costs.has(product.id) ? costs.get(product.id) / 100 : '']));
  const help = [
    ['الشرح'],
    ['اكتب بياناتك في الورقة الأولى. هذه الورقة للشرح فقط ولا تُقرأ.'],
    ['صنف كل ألوانه بالسعر نفسه: سطر واحد، واكتب عدد الألوان، مثل 24. تُنشأ الألوان من 01 إلى 24.'],
    ['صنف تختلف أسعار ألوانه أو أسماؤها: سطر لكل لون، واكتب رقم اللون.'],
    ['الوحدة: متر أو قطعة. إن تركتها فارغة فالصنف الجديد بالمتر.'],
    ['سعر الشراء واحد للصنف كله.'],
    ['في صنف موجود: الخانة الفارغة لا تغيّر شيئًا، والسعر المكتوب بلا رقم لون يشمل كل ألوانه.'],
    ['الكميات لا تُكتب هنا، بل في كشف الكميات.']
  ];
  downloadWorkbook(filled ? 'أصناف النور' : 'نموذج الأصناف', [{ name: 'الأصناف', rows: [ITEM_HEADS, ...rows], widths: [14, 26, 12, 13, 18, 10, 12, 13], numbers: [3, 6, 7] }, { name: 'شرح', rows: help, widths: [95] }]);
}

function stockWorkbook() {
  const store = stockStore();
  if (!store) return showSalesMessage('اختر المخزن أولًا.');
  const { products, variants, stock } = stockImport.data;
  const rows = products.filter(product => product.active).flatMap(product => variants.filter(color => color.product_id === product.id && color.active).map(color => [product.code, product.name, color.color_code, color.color_name, INVENTORY_UNITS[color.unit], (stock.get(`${store.warehouseId}:${color.id}`) || 0) / 100, '']));
  downloadWorkbook(`كشف كميات ${store.name}`, [
    { name: 'الكميات', rows: [['كود الصنف', 'اسم الصنف', 'رقم اللون', 'اسم اللون', 'الوحدة', 'الرصيد الآن', 'الكمية'], ...rows], widths: [14, 26, 12, 18, 10, 14, 14], numbers: [5, 6] },
    { name: 'شرح', rows: [['الشرح'], ['اكتب في عمود «الكمية» فقط. اللون الذي تتركه فارغًا لا يتغير.'], ['في الجرد: اكتب الموجود فعلًا، واكتب 0 إن نفد اللون. وفي البضاعة الواردة: اكتب ما وصل فقط.'], ['عمود «الرصيد الآن» للاطلاع ولا يُقرأ عند الاستيراد.']], widths: [95] }
  ]);
}

// ---- Reading ----
// Whole units of the last allowed decimal place, or null when the text is unclear or more exact than allowed.
function importUnits(text, places) {
  const scaled = Math.round(importNumber(text) * 10 ** places * 1e6) / 1e6; // Excel may keep 12.3 as 12.300000000000001.
  return Number.isInteger(scaled) ? scaled : null;
}
// Excel drops leading zeros, so 05 and 5 are the same code.
const codeKey = text => (/^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text.toLowerCase());
function findCode(rows, field, text) {
  const exact = rows.find(row => row[field] === text);
  const near = exact ? [] : rows.filter(row => codeKey(row[field]) === codeKey(text));
  return exact || (near.length === 1 ? near[0] : null);
}

function* stockFileRows() {
  const { rows, map } = stockImport;
  let above = '';
  for (const row of rows.slice(1)) {
    const pick = key => map[key] === '' ? '' : row[map[key]] || '';
    // Odoo writes a colour as "Color: 05".
    const color = westernDigits(pick('color')).replace(/^[^:]*:\s*/, '');
    let code = westernDigits(pick('code'));
    // Under a code written once, or in merged cells, the next rows hold only colours.
    if (!code && !pick('name') && color) code = above;
    above = code;
    yield { line: row.line, code, color, pick };
  }
}

function readItemRows() {
  const { products, variants, costs } = stockImport.data;
  const groups = new Map();
  const wrong = [];
  for (const { line, code, color, pick } of stockFileRows()) {
    const name = pick('name').replace(/^\[[^\]]*\]\s*/, '');
    const unitText = pick('unit');
    const unit = unitText ? STOCK_UNIT_WORDS.find(([, words]) => words.test(unitText))?.[0] : null;
    const amount = (key, places) => pick(key) ? importUnits(pick(key), places) : undefined; // undefined: the cell is empty.
    const [price, cost, count] = [amount('price', 2), amount('cost', 2), amount('count', 0)];
    const product = code ? findCode(products, 'code', code) : null;
    const key = product?.id || codeKey(code);
    const group = groups.get(key) || { product, code: product?.code || code, name: '', unit: null, price: undefined, cost: undefined, colors: new Map(), old: product ? variants.filter(row => row.product_id === product.id) : [] };
    const codes = color ? [color] : count ? Array.from({ length: Math.min(count, 300) }, (_, index) => String(index + 1)) : product ? [] : ['1'];
    const colors = codes.map(text => { const old = findCode(group.old, 'color_code', text); return { old, code: old?.color_code || (/^\d$/.test(text) ? `0${text}` : text) }; });
    const problem = !code ? 'بلا كود صنف'
      : code.length > 50 || name.length > 200 || color.length > 50 || pick('colorName').length > 200 ? 'نص أطول من المسموح'
      : !product && !name && !group.name ? 'صنف جديد بلا اسم'
      : name && group.name && name !== group.name ? 'اسمان مختلفان للكود نفسه'
      : unitText && !unit ? 'الوحدة ليست مترًا ولا قطعة'
      : unit && group.old.some(row => row.unit !== unit) ? 'وحدة الصنف الموجود لا تتغير'
      : unit && group.unit && unit !== group.unit ? 'وحدتان مختلفتان للصنف نفسه'
      : price === null || price < 0 || price > 999999900 ? 'سعر البيع غير مفهوم'
      : cost === null || cost < 0 || cost > 99999900 ? 'سعر الشراء غير مفهوم'
      : cost && group.cost && cost !== group.cost ? 'سعرا شراء مختلفان للصنف نفسه'
      : count === null || count < 0 || count > 300 ? 'عدد الألوان من 1 إلى 300'
      : color && count ? 'اكتب رقم اللون أو عدد الألوان، لا كليهما'
      : /^\d+\s*[-–]\s*\d+$/.test(color) || (/^\d+$/.test(color) && Number(color) > 9999) ? 'رقم اللون غير واضح. لعدة ألوان اكتب عددها في «عدد الألوان»'
      : price === undefined && group.price === undefined && colors.some(row => !row.old && !group.colors.get(row.code)) ? 'لون جديد بلا سعر بيع'
      : price !== undefined && colors.some(row => { const before = group.colors.get(row.code)?.price; return before !== undefined && before !== price; }) ? 'اللون مكرر بسعر آخر' : '';
    if (problem) { wrong.push([line, problem]); continue; }
    groups.set(key, group);
    if (name) group.name = name;
    if (unit) group.unit = unit;
    if (cost) group.cost = cost; // Odoo writes 0 where no cost was entered.
    if (!colors.length && price !== undefined) group.price = price;
    const colorName = color ? pick('colorName') : '';
    for (const row of colors) { const before = group.colors.get(row.code); group.colors.set(row.code, { old: row.old, price: price ?? before?.price, name: colorName || before?.name || '' }); }
  }

  const result = { send: [], wrong, newItems: 0, newColors: 0, noColor: 0, renamed: 0, prices: [], pricesChanged: 0, costs: 0, sample: [], stopped: 0 };
  for (const group of groups.values()) {
    const { product, old } = group;
    const label = `${group.code} - ${group.name || product.name}`;
    const colors = [];
    for (const [code, color] of group.colors) {
      const before = color.old && (group.price ?? toCents(color.old.price_lyd));
      const rename = color.old && color.name && color.name !== color.old.color_name;
      if (!color.old) result.newColors++;
      if (rename) result.renamed++;
      if (!color.old || rename || (color.price !== undefined && color.price !== before)) colors.push({ code, name: color.name || null, price: color.price === undefined ? null : color.price / 100 });
    }
    // Colours that go from the same price to the same price share one line.
    const moves = new Map();
    for (const row of old) {
      const [from, to] = [toCents(row.price_lyd), group.colors.get(row.color_code)?.price ?? group.price];
      if (to === undefined || to === from) continue;
      if (!moves.has(`${from}:${to}`)) moves.set(`${from}:${to}`, { from, to, names: [] });
      moves.get(`${from}:${to}`).names.push(row.color_name);
      result.pricesChanged++;
    }
    for (const { from, to, names } of moves.values()) result.prices.push([`${label} · ${names.length === old.length && names.length > 1 ? `كل الألوان (${names.length})` : names.length > 4 ? `${names.slice(0, 4).join('، ')} وغيرها (${names.length})` : names.join('، ')}`, from, to]);
    const rename = product && group.name && group.name !== product.name;
    const cost = group.cost && group.cost !== costs.get(product?.id) ? group.cost : null;
    const price = group.price !== undefined && old.some(row => toCents(row.price_lyd) !== group.price) ? group.price : null;
    if (!product) result.newItems++;
    if (product && !product.active) result.stopped++;
    if (rename) result.renamed++;
    if (cost) result.costs++;
    if (product && !rename && !cost && price === null && !colors.length) continue;
    result.send.push({ code: group.code, name: group.name || null, unit: group.unit, price: price === null ? null : price / 100, cost: cost ? cost / 100 : null, colors });
    result.sample.push({ label, unit: INVENTORY_UNITS[group.unit || old[0]?.unit || 'meter'], fresh: !product, colors: colors.filter(color => !group.colors.get(color.code).old).length, prices: [...new Set([...group.colors.values()].map(color => color.price).concat(group.price).filter(value => value !== undefined))], cost: group.cost });
  }
  return result;
}

function readStockRows() {
  const { data, kind } = stockImport;
  const store = stockStore();
  const lines = new Map();
  const result = { rows: [], wrong: [], empty: 0, repeated: 0 };
  for (const { line, code, color, pick } of stockFileRows()) {
    const text = pick('quantity');
    if (!text) { result.empty++; continue; }
    const product = code ? findCode(data.products, 'code', code) : null;
    const colors = product ? data.variants.filter(row => row.product_id === product.id) : [];
    const variant = color ? findCode(colors, 'color_code', color) : colors.length === 1 ? colors[0] : null;
    const hundredths = importUnits(text, 2);
    const problem = !code ? 'بلا كود صنف' : !product ? `الكود ${code} غير موجود في الأصناف` : !variant ? (color ? `اللون ${color} غير موجود في الصنف ${product.code}` : `حدّد لون الصنف ${product.code}`)
      : hundredths === null || (variant.unit === 'piece' && hundredths % 100) ? 'الكمية غير مفهومة. المتر يقبل منزلتين عشريتين، والقطعة أعدادًا صحيحة'
      : hundredths < 0 ? 'الكمية سالبة' : kind === 'receipt' && !(variant.active && product.active) ? 'الصنف أو اللون موقوف' : '';
    if (problem) { result.wrong.push([line, problem]); continue; }
    if (kind === 'receipt' && !hundredths) { result.empty++; continue; }
    const same = lines.get(variant.id);
    if (same) { same.hundredths += hundredths; same.repeated = true; } else lines.set(variant.id, { variant, product, hundredths, before: store ? data.stock.get(`${store.warehouseId}:${variant.id}`) || 0 : 0 });
  }
  result.rows = [...lines.values()];
  result.repeated = result.rows.filter(row => row.repeated).length;
  return result;
}

// ---- Screen ----
async function loadStockImport() {
  const { companyId } = window.AlnoorLiveContext;
  const [products, variants, stock, costs, adjustable] = await Promise.all([
    fetchAllRows(() => db.from('products').select('id,code,name,active').eq('company_id', companyId).order('code').order('id')),
    fetchAllRows(() => db.from('product_variants').select('id,product_id,color_code,color_name,unit,price_lyd,active').order('color_code').order('id')),
    fetchAllRows(() => db.from('stock_levels').select('warehouse_id,variant_id,quantity').order('warehouse_id').order('variant_id')),
    isManagement() ? fetchAllRows(() => db.from('product_costs').select('product_id,cost_lyd').order('product_id')) : [],
    shopsAllowedBy(salesShops(), 'user_has_shop_permission', { permission_code: 'inventory.adjust' })
  ]);
  const branch = document.getElementById('branch').value;
  // Shops may share one warehouse; it is listed once.
  const stores = [];
  for (const shop of salesShops().filter(row => adjustable.has(row.id))) {
    const same = stores.find(row => row.warehouseId === shop.warehouseId);
    if (same) { same.shops.push(receiptShopName(shop.name)); if (shop.id === branch) same.shopId = shop.id; } else stores.push({ warehouseId: shop.warehouseId, shopId: shop.id, name: window.AlnoorDemo.warehouses.find(row => row.id === shop.warehouseId)?.name || receiptShopName(shop.name), shops: [receiptShopName(shop.name)] });
  }
  return { products, variants, stores, stock: new Map(stock.map(row => [`${row.warehouse_id}:${row.variant_id}`, toHundredths(row.quantity)])), costs: new Map(costs.map(row => [row.product_id, toCents(row.cost_lyd)])) };
}
const stockStore = () => stockImport.data.stores.find(row => row.warehouseId === stockImport.warehouse);

window.renderStockImport = async function () {
  const request = ++salesRequest;
  document.querySelector('.page').innerHTML = '<div class="pos-head"><div><h1>استيراد من Excel</h1><p>الأصناف وأسعارها، أو كميات مخزن كامل من ملف واحد.</p></div><div class="pos-toolbar"><button class="secondary-btn" id="import-back">العودة إلى المخزون</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><section class="card pos-panel" id="import-screen"><div class="empty-cart">جارٍ التحميل…</div></section>';
  document.getElementById('import-back').onclick = () => openNavPage('المخزون والأصناف');
  let data;
  try { data = await loadStockImport(); } catch (error) { if (request === salesRequest) showSalesMessage(salesErrorText(error)); return; }
  if (request !== salesRequest) return;
  const branch = salesShops().find(shop => shop.id === document.getElementById('branch').value)?.warehouseId;
  stockImport = { data, rows: null, map: null, skip: false, kind: '', note: '', mode: isManagement() && !data.products.length ? 'items' : isManagement() ? '' : 'stock', warehouse: data.stores.length === 1 ? data.stores[0].warehouseId : data.stores.some(row => row.warehouseId === branch) ? branch : '' };
  drawStockImport();
};

function drawStockImport() {
  const { mode, data, kind, note, warehouse, fileName } = stockImport;
  const option = (value, label, chosen) => `<option value="${value}" ${value === chosen ? 'selected' : ''}>${label}</option>`;
  const itemsPart = `<p class="subtle">نزّل النموذج واملأه، أو استعمل ملفًا من أودو. لتغيير الأسعار دفعة واحدة نزّل أصنافك الحالية وعدّل الأسعار فيها.</p><div class="profile-actions"><button class="secondary-btn" id="stock-template">تنزيل نموذج فارغ</button>${data.products.length ? '<button class="secondary-btn" id="stock-current">تنزيل أصنافي الحالية</button>' : ''}</div><details><summary>كيف أصدّر الأصناف من أودو؟</summary><ol class="receipt-help"><li>افتح «المخزون»، ثم «المنتجات»، ثم «متغيرات المنتجات» (Product Variants)، واعرضها كقائمة.</li><li>حدّد 3 إلى 5 أصناف للتجربة أولًا، ثم «إجراء» ثم «تصدير».</li><li>أطفئ خيار Updatable fields only.</li><li>أضف: Internal Reference وName وVariant Values وUnit وSales Price وCost وQuantity On Hand.</li></ol></details>`;
  const stockPart = !data.products.length ? '<div class="hint">لا توجد أصناف بعد. استورد الأصناف أولًا ثم كمياتها.</div>' : `<div class="customer-form"><div class="field"><label for="stock-store">المخزن</label><select id="stock-store">${data.stores.length > 1 ? option('', 'اختر المخزن', warehouse) : ''}${data.stores.map(row => option(row.warehouseId, escapeLiveText(row.shops.length > 1 ? `${row.name} (${row.shops.join('، ')})` : row.name), warehouse)).join('')}</select></div><div class="field"><label for="stock-kind">ما الكميات في الملف؟</label><select id="stock-kind">${option('', 'اختر', kind)}${option('receipt', 'بضاعة واردة: تُضاف إلى الرصيد', kind)}${option('count', 'جرد: تصبح هي الرصيد', kind)}</select></div>${inventoryField('stock-note', 'ملاحظة تظهر في حركات المخزن', note, 'maxlength="200" placeholder="مثال: شحنة يناير"')}</div><p class="subtle">نزّل كشف المخزن، واملأ عمود «الكمية» فقط، ثم ارفعه هنا.</p><div class="profile-actions"><button class="secondary-btn" id="stock-sheet">تنزيل كشف المخزن</button></div>`;
  document.getElementById('import-screen').innerHTML = `${isManagement() ? `<div class="field"><label for="stock-mode">ماذا تريد أن تستورد؟</label><select id="stock-mode">${option('', 'اختر', mode)}${option('items', 'الأصناف والألوان والأسعار', mode)}${option('stock', 'الكميات في مخزن', mode)}</select></div>` : ''}${mode === 'items' ? itemsPart : mode === 'stock' ? stockPart : ''}${mode === 'items' || (mode === 'stock' && data.products.length) ? `<div class="field"><label for="stock-file">${fileName ? `الملف: ${escapeLiveText(fileName)}. لاختيار غيره` : 'الملف'}</label><input id="stock-file" type="file" accept=".xlsx,.csv,.txt"></div>` : ''}<div id="import-check"></div>`;
  const on = (id, event, action) => document.getElementById(id)?.addEventListener(event, action);
  on('stock-mode', 'change', event => { Object.assign(stockImport, { mode: event.target.value, skip: false }); showSalesMessage(); drawStockImport(); document.getElementById('stock-mode').focus(); });
  on('stock-store', 'change', event => { stockImport.warehouse = event.target.value; drawStockCheck(); });
  on('stock-kind', 'change', event => { stockImport.kind = event.target.value; drawStockCheck(); });
  on('stock-note', 'input', event => { stockImport.note = event.target.value; });
  on('stock-template', 'click', () => itemsWorkbook(false));
  on('stock-current', 'click', () => itemsWorkbook(true));
  on('stock-sheet', 'click', stockWorkbook);
  on('stock-file', 'change', async event => {
    const [file] = event.target.files;
    if (!file) return;
    showSalesMessage();
    try {
      const rows = await readTable(file);
      if (rows.length < 2) throw new Error('empty');
      Object.assign(stockImport, { rows, map: matchColumns(rows[0], STOCK_FIELDS), skip: false, fileName: file.name, attempt: crypto.randomUUID() });
    } catch {
      Object.assign(stockImport, { rows: null, fileName: '' });
      showSalesMessage(IMPORT_FILE_ERROR);
    }
    drawStockCheck();
  });
  drawStockCheck();
}

function drawStockCheck() {
  const box = document.getElementById('import-check');
  const { rows, map, mode, data, kind, skip } = stockImport;
  if (!rows || !mode || (mode === 'stock' && !data.products.length)) { box.innerHTML = ''; return; }
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`;
  const table = (heads, lines, shown = 30) => lines.length ? `<div class="table-wrap"><table><thead><tr>${heads.map(head => `<th>${head}</th>`).join('')}</tr></thead><tbody>${lines.slice(0, shown).map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${lines.length > shown ? `<p class="subtle">أول ${shown} من ${lines.length}.</p>` : ''}` : '';
  const fields = Object.fromEntries(STOCK_MODE_FIELDS[mode].map(key => [key, STOCK_FIELDS[key]]));
  const missing = (mode === 'items' ? ['code', 'name'] : ['code', 'quantity']).filter(key => map[key] === '');
  let [body, button, ready, wrong, run] = ['', '', false, [], null];
  if (missing.length) body = `<div class="hint">حدّد عمود ${missing.map(key => `«${STOCK_FIELDS[key][0]}»`).join(' وعمود ')} من القوائم أعلاه.</div>`;
  else if (mode === 'items') {
    const plan = readItemRows();
    ({ wrong } = plan);
    const notes = [map.color === '' && map.count === '' && plan.newItems ? 'لا يوجد عمود للألوان، فكل صنف جديد يدخل بلون واحد رقمه 01.' : '', map.unit === '' && plan.newItems ? 'لا يوجد عمود للوحدة، فالأصناف الجديدة بالمتر.' : '', plan.stopped ? `${plan.stopped} من أصناف الملف موقوفة وتبقى موقوفة.` : ''].filter(Boolean).join(' ');
    body = `<div class="cash-totals three">${tile('أصناف جديدة', plan.newItems)}${tile('ألوان جديدة', plan.newColors)}${tile('ألوان يتغير سعرها', plan.pricesChanged)}${plan.costs ? tile('أسعار شراء تُسجّل', plan.costs) : ''}${plan.renamed ? tile('أسماء تتغير', plan.renamed) : ''}</div>${notes ? `<div class="hint">${notes}</div>` : ''}
      ${plan.prices.length ? `<h3>أسعار البيع التي تتغير</h3>${table(['اللون', 'السعر الآن', 'السعر الجديد'], plan.prices.map(([label, from, to]) => [escapeLiveText(label), formatCents(from), `<b>${formatCents(to)}</b>`]))}` : ''}
      ${plan.sample.length ? `<h3>ما سيُحفظ</h3>${table(['الصنف', 'الحالة', 'ألوان جديدة', 'الوحدة', 'سعر البيع', 'سعر الشراء'], plan.sample.map(row => [escapeLiveText(row.label), row.fresh ? 'جديد' : 'موجود', row.colors, row.unit, row.prices.length ? [...new Set([Math.min(...row.prices), Math.max(...row.prices)])].map(formatCents).join(' إلى ') : '—', row.cost ? formatCents(row.cost) : '—']))}` : wrong.length ? '' : '<div class="hint">كل ما في الملف موجود في النظام كما هو. لا شيء للحفظ.</div>'}`;
    ready = plan.send.length > 0;
    button = `حفظ الأصناف (${plan.send.length})`;
    run = () => runItemImport(plan.send);
  } else {
    const store = stockStore();
    if (!store || !kind) body = '<div class="hint">اختر المخزن ونوع الكميات أعلاه لتظهر المراجعة.</div>';
    else {
      const plan = readStockRows();
      ({ wrong } = plan);
      const after = row => kind === 'count' ? row.hundredths : row.before + row.hundredths;
      const total = pick => { const units = Object.keys(INVENTORY_UNITS).filter(unit => plan.rows.some(row => row.variant.unit === unit)); return units.map(unit => `<bdi>${formatQuantity(plan.rows.filter(row => row.variant.unit === unit).reduce((sum, row) => sum + pick(row), 0), unit)}</bdi> ${INVENTORY_UNITS[unit]}`).join(' و') || '0'; };
      const moving = plan.rows.filter(row => after(row) !== row.before);
      const signed = row => { const change = after(row) - row.before; return `<bdi dir="ltr">${change > 0 ? '+' : ''}${formatQuantity(change, row.variant.unit)}</bdi>`; };
      body = `<div class="cash-totals three">${tile('ألوان في الملف', plan.rows.length)}${tile(kind === 'count' ? 'مجموع الجرد' : 'مجموع الوارد', total(row => row.hundredths))}${tile(kind === 'count' ? 'ألوان يتغير رصيدها' : 'رصيدها بعد الإضافة', kind === 'count' ? moving.length : total(after))}</div>
        <div class="hint">${kind === 'count' ? 'رصيد كل لون في الملف يصبح كما في الملف، وما ليس في الملف لا يتغير. الأفضل أن يتم الجرد والمحل لا يبيع.' : 'تُضاف هذه الكميات إلى الرصيد الموجود. لا تُسجّل فاتورة مورد ولا يتغير مال الخزينة.'}${plan.empty ? ` أسطر بلا كمية: ${plan.empty}، ولن تتغير.` : ''}${plan.repeated ? ` ألوان مكتوبة في أكثر من سطر: ${plan.repeated}، وجُمعت كمياتها.` : ''}</div>
        ${table(['الصنف', 'اللون', 'الرصيد الآن', 'التغيير', 'يصبح'], moving.map(row => [escapeLiveText(`${row.product.code} - ${row.product.name}`), escapeLiveText(row.variant.color_name), formatQuantity(row.before, row.variant.unit), signed(row), `<b>${formatQuantity(after(row), row.variant.unit)}</b>`]), 50)}${plan.rows.length && !moving.length ? '<div class="hint">الجرد مطابق للرصيد. لا شيء للحفظ.</div>' : ''}`;
      ready = moving.length > 0;
      button = `${kind === 'count' ? 'اعتماد الجرد في' : 'إضافة الكميات إلى'} ${escapeLiveText(store.name)}`;
      run = () => runStockImport(plan.rows, store);
    }
  }
  const problems = wrong.length ? `<div class="hint"><b>أسطر تحتاج تصحيحًا في الملف: ${wrong.length}</b><ul class="import-problems">${wrong.slice(0, 15).map(([line, why]) => `<li>السطر ${line}: ${escapeLiveText(why)}</li>`).join('')}</ul>${wrong.length > 15 ? `<p>تظهر أول 15.</p>` : ''}${ready ? `<label class="import-skip"><input type="checkbox" id="stock-skip" ${skip ? 'checked' : ''}> تجاوز هذه الأسطر واحفظ الباقي</label>` : ''}</div>` : '';
  box.innerHTML = `<details ${missing.length ? 'open' : ''}><summary>أعمدة الملف: ${Object.keys(fields).filter(key => map[key] !== '').map(key => fields[key][0]).join('، ') || 'لم يُتعرّف على أي عمود'}</summary>${columnPicker(fields, map, rows[0])}</details>${body}${problems}${button ? `<button class="primary-btn" id="import-run" ${ready && (!wrong.length || skip) ? '' : 'disabled'}>${button}</button>` : ''}`;
  box.querySelectorAll('[data-map]').forEach(select => select.onchange = () => { map[select.dataset.map] = select.value === '' ? '' : Number(select.value); stockImport.skip = false; drawStockCheck(); document.querySelector('#import-check details').open = true; });
  document.getElementById('stock-skip')?.addEventListener('change', event => { stockImport.skip = event.target.checked; document.getElementById('import-run').disabled = !stockImport.skip; });
  document.getElementById('import-run')?.addEventListener('click', run);
}

// Locks the screen while sending. After a failure the figures are read again, so what was saved is no longer offered.
async function sendStockImport(action) {
  const request = salesRequest;
  const locked = [...document.querySelectorAll('#import-screen input,#import-screen select,#import-screen button')].filter(field => !field.disabled);
  locked.forEach(field => { field.disabled = true; });
  showSalesMessage();
  try {
    const result = await action();
    return request === salesRequest ? result : null;
  } catch (error) {
    if (request !== salesRequest) return null;
    let fresh = null;
    try { fresh = await loadStockImport(); } catch { /* Still offline: the old figures stay, and the database checks again. */ }
    if (request !== salesRequest) return null;
    if (fresh) { stockImport.data = fresh; drawStockImport(); } else locked.forEach(field => { field.disabled = false; });
    showSalesMessage(error.code || SALES_ERRORS[error.message] ? salesErrorText(error) : fresh && stockImport.mode === 'items' ? 'انقطع الاتصال أثناء الحفظ. ما حُفظ لم يعد يظهر في المراجعة أدناه؛ إن بقي شيء فاحفظه من جديد.' : 'انقطع الاتصال. اضغط الحفظ مرة أخرى؛ لن يُسجّل شيء مرتين.');
    return null;
  }
}

function showStockImportDone(tiles, message, more = '') {
  document.getElementById('import-screen').innerHTML = `<div class="cash-totals three">${tiles.map(([label, value]) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`).join('')}</div><div class="profile-actions">${more}<button class="secondary-btn" id="import-done">عرض المخزون</button></div>`;
  document.getElementById('import-done').onclick = () => openNavPage('المخزون والأصناف');
  showSalesMessage(message);
  window.scrollTo(0, 0);
}

async function runItemImport(rows) {
  const run = document.getElementById('import-run');
  const total = {};
  const done = await sendStockImport(async () => {
    const size = 50;
    for (let start = 0; start < rows.length; start += size) {
      run.textContent = `جارٍ الحفظ… ${start} من ${rows.length}`;
      const part = await callSales('import_products', { p_company_id: window.AlnoorLiveContext.companyId, p_rows: rows.slice(start, start + size) });
      for (const [key, value] of Object.entries(part)) total[key] = (total[key] || 0) + value;
    }
    return loadStockImport();
  });
  if (!done) return;
  stockImport.data = done;
  const quantities = stockImport.map.quantity !== '' && done.stores.length;
  showStockImportDone([['أصناف أُضيفت', total.items_added], ['ألوان أُضيفت', total.colors_added], ['ألوان تغيّر سعرها أو اسمها', total.colors_changed], ['أسعار شراء سُجّلت', total.costs_changed]], `حُفظت الأصناف.${quantities ? ' في الملف نفسه عمود للكميات، ويمكنك استيراده الآن.' : ' الخطوة التالية: كمياتها في كل مخزن.'}`, '<button class="primary-btn" id="import-next">استيراد الكميات</button>');
  document.getElementById('import-next').onclick = () => { Object.assign(stockImport, { mode: 'stock', skip: false }, quantities ? {} : { rows: null, fileName: '' }); showSalesMessage(); drawStockImport(); };
}

// The same goods sent to the same warehouse with the same note get the same id, so a file chosen twice is not added twice.
async function stockRequestId(rows, store) {
  const { kind, note, attempt } = stockImport;
  const text = JSON.stringify([kind, store.warehouseId, note.trim(), kind === 'count' ? attempt : '', rows.map(row => `${row.variant.id}:${row.hundredths}`).sort()]);
  const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function runStockImport(rows, store) {
  const { kind } = stockImport;
  document.getElementById('import-run').textContent = 'جارٍ الحفظ…';
  const done = await sendStockImport(async () => {
    const values = {
      p_shop_id: store.shopId, p_kind: kind, p_reason: stockImport.note.trim() || (kind === 'count' ? 'جرد من ملف Excel' : 'بضاعة واردة من ملف Excel'), p_request_id: await stockRequestId(rows, store),
      p_rows: rows.map(row => ({ variant_id: row.variant.id, quantity: row.hundredths / 100, expected: row.before / 100 }))
    };
    try { return await callSales('import_stock', values); } catch (error) {
      if (error.code) throw error;
      // The reply was lost, not refused. The same id cannot be recorded twice, so asking again gives the true answer.
      await new Promise(resolve => setTimeout(resolve, 1500));
      return { ...await callSales('import_stock', values), already: false };
    }
  });
  if (!done) return;
  if (done.already) return showStockImportDone([['المخزن', escapeLiveText(store.name)]], 'هذه الكميات مسجلة من قبل في هذا المخزن، ولم تُضف مرة ثانية. إن كانت شحنة أخرى بالكميات نفسها، فاكتب ملاحظة مختلفة وأعد الاستيراد.');
  showStockImportDone([['المخزن', escapeLiveText(store.name)], ['ألوان تغيّر رصيدها', done.changed]], kind === 'count' ? 'اعتُمد الجرد وتحدّثت الأرصدة.' : 'أُضيفت الكميات إلى المخزن.');
}
