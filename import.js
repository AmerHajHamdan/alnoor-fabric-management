// ---- Customers from another system: an Excel or CSV file, read in this browser and sent only to the database ----
Object.assign(SALES_ERRORS, {
  'invalid import': 'في الملف صف غير صالح. راجع الأسماء والمبالغ.',
  'invalid opening balance': 'اكتب مبلغًا صحيحًا، بمنزلتين عشريتين على الأكثر.',
  'opening balance already collected': 'لا يمكن أن يقل الرصيد السابق عمّا حُصّل منه.'
});
const IMPORT_FIELDS = {
  name: ['اسم العميل', /^((display|complete) )?name$|^الاسم|^اسم/i], phone: ['الهاتف', /^phone|^mobile|هاتف|جوال|محمول|موبايل/i], area: ['المدينة / المنطقة', /^city|مدينة|المنطقة/i],
  tags: ['التاغ', /^tags?$|^categor|وسوم|وسم|علامات|تاغ/i],
  due: ['المبلغ المستحق عليه', /receivable|^credit$|^balance|amount due|مستحق|مدين|الرصيد/i], purchases: ['إجمالي مشترياته السابقة', /total invoiced|invoiced|مفوتر|فوترة|مشتريات/i], ref: ['الرقم المرجعي', /^(external )?id$|^المعرف|معرف خارجي/i]
};
let importState = null;
let importKnown = new Set(); // Marketers already in the list.

async function unzipEntry(bytes, wanted) {
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a workbook');
  let at = view.getUint32(end + 16, true);
  for (let count = view.getUint16(end + 10, true); count > 0; count--) {
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (wanted.test(name)) {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + view.getUint32(at + 20, true));
      if (view.getUint16(at + 10, true) === 0) return new TextDecoder().decode(data);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}

async function readWorkbook(bytes) {
  const xml = text => new DOMParser().parseFromString(text, 'application/xml');
  const textOf = node => [...node.getElementsByTagName('t')].map(part => part.textContent).join('');
  const shared = await unzipEntry(bytes, /^xl\/sharedStrings\.xml$/);
  const strings = shared ? [...xml(shared).getElementsByTagName('si')].map(textOf) : [];
  const sheet = await unzipEntry(bytes, /^xl\/worksheets\/sheet1\.xml$/) || await unzipEntry(bytes, /^xl\/worksheets\/[^/]+\.xml$/);
  if (!sheet) throw new Error('not a workbook');
  return [...xml(sheet).getElementsByTagName('row')].map(row => {
    const cells = [];
    for (const cell of row.getElementsByTagName('c')) {
      const letters = (cell.getAttribute('r') || '').replace(/\d/g, '');
      const column = letters ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 : cells.length;
      const value = cell.getElementsByTagName('v')[0]?.textContent || '';
      const type = cell.getAttribute('t');
      // Long numbers such as phones may be stored as 9.1E8.
      cells[column] = type === 's' ? strings[+value] || '' : type === 'inlineStr' ? textOf(cell) : /^-?[\d.]+E[+-]?\d+$/i.test(value) ? String(Number(value)) : value;
    }
    return Object.assign(Array.from(cells, value => String(value ?? '').trim()), { line: Number(row.getAttribute('r')) || undefined });
  });
}

function readCsv(text) {
  const first = text.split('\n', 1)[0];
  const mark = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (quoted) { if (letter !== '"') cell += letter; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (letter === '"') quoted = true;
    else if (letter === mark || letter === '\n') { rows.at(-1).push(cell.trim()); cell = ''; if (letter === '\n') rows.push([]); }
    else cell += letter;
  }
  rows.at(-1).push(cell.trim());
  return rows;
}

async function readTable(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let rows;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) rows = await readWorkbook(bytes);
  else {
    let text = new TextDecoder().decode(bytes);
    // Older Arabic exports are not in UTF-8.
    if (text.includes('\ufffd')) text = new TextDecoder('windows-1256').decode(bytes);
    rows = readCsv(text);
  }
  // Each row remembers its number in the file, which empty rows would otherwise shift.
  rows.forEach((row, index) => { row.line ??= index + 1; });
  return rows.filter(row => row.some(Boolean));
}

const IMPORT_FILE_ERROR = 'تعذرت قراءة الملف. يجب أن يكون Excel ‏(xlsx) أو CSV، وفي أول سطر منه أسماء الأعمدة.';
// The first unused column whose heading fits each field.
function matchColumns(heads, fields) {
  const map = {};
  for (const [key, [, pattern]] of Object.entries(fields)) { const found = heads.findIndex((head, index) => pattern.test(head) && !Object.values(map).includes(index)); map[key] = found < 0 ? '' : found; }
  return map;
}
const columnPicker = (fields, map, heads) => `<div class="customer-form import-map">${Object.entries(fields).map(([key, [label]]) => `<div class="field"><label for="import-${key}">${label}</label><select id="import-${key}" data-map="${key}"><option value="">غير موجود في الملف</option>${heads.map((head, index) => `<option value="${index}" ${map[key] === index ? 'selected' : ''}>${escapeLiveText(head || `العمود ${index + 1}`)}</option>`).join('')}</select></div>`).join('')}</div>`;

// A number, or NaN when the text is not clearly one.
function importNumber(text) {
  const plain = westernDigits(text || '0').replace(/\s|د\.ل\.?|LYD/gi, '').replace(/٬/g, ',') || '0';
  // "1,250.00" is clear. "1,250" may be a thousand or a dinar and a quarter, so it is never guessed.
  return /^-?(\d+(\.\d+)?|\d{1,3}(,\d{3})+\.\d+)$/.test(plain) ? Number(plain.replace(/,/g, '')) : NaN;
}
// Whole hundredths, or null when the text is not an amount. Odoo keeps dinars to three places; this system keeps two.
function importCents(text) {
  const value = importNumber(text);
  return Number.isNaN(value) ? null : Math.round(value * 100);
}

const tagList = text => [...new Set(text.split(/[,،;\n]/).map(tag => tag.trim()).filter(Boolean))];
// Odoo writes a second tag on a row of its own, with every other column empty. It belongs to the customer above.
function joinTagRows(rows, map) {
  if (map.tags === '') return rows;
  const joined = rows.map(row => [...row]);
  let owner = null;
  return joined.map((row, index) => {
    if (index && owner && row.every((cell, column) => !cell || column === map.tags)) { owner[map.tags] += `,${row[map.tags]}`; return null; }
    owner = row;
    row.line = rows[index].line;
    return row;
  });
}

// In this business a tag is normally the marketer's name; the exception is the name of a city or a shop.
const isPlaceTag = tag => salesShops().some(shop => [shop.city, receiptShopName(shop.name)].some(place => String(place || '').trim() === tag));
const isMarketerTag = tag => importState.marketers.get(tag) ?? (importKnown.has(tag) || !isPlaceTag(tag));

function importRows() {
  const { map } = importState;
  const rows = joinTagRows(importState.rows, map);
  const pick = (row, key) => map[key] === '' ? '' : row[map[key]] || '';
  const seen = new Set();
  const result = { ready: [], tags: new Map(), twins: [], noName: 0, wrong: [], inCredit: 0, due: 0, owing: 0 };
  rows.slice(1).forEach(row => {
    if (!row) return;
    const name = pick(row, 'name');
    if (!name) { result.noName++; return; }
    const tags = tagList(pick(row, 'tags'));
    for (const tag of tags.length ? tags : ['']) result.tags.set(tag, (result.tags.get(tag) || 0) + 1);
    if (importState.tag !== null && !(importState.tag ? tags.includes(importState.tag) : !tags.length)) return;
    const [due, purchases] = [importCents(pick(row, 'due')), importCents(pick(row, 'purchases'))];
    if (due === null || purchases === null || name.length > 200) { result.wrong.push(row.line); return; }
    const [ref, who] = [pick(row, 'ref'), `${name}|${pick(row, 'phone')}`];
    // Without a reference two rows with the same name and phone cannot be told apart, so the person must look.
    if (!ref && seen.has(who)) { result.twins.push(row.line); return; }
    seen.add(who);
    if (due < 0) result.inCredit++;
    if (due > 0) { result.due += due; result.owing++; }
    result.ready.push({ ref, name, marketer: tags.find(isMarketerTag) || null, tags: tags.filter(tag => !isMarketerTag(tag)).join('، ').slice(0, 200), phone: pick(row, 'phone').slice(0, 60), area: pick(row, 'area').slice(0, 200), notes: due < 0 ? `له عند المحل ${moneyText(-due)} حسب النظام السابق.` : '', purchases: Math.max(0, purchases) / 100, due: Math.max(0, due) / 100 });
  });
  return result;
}

window.renderCustomerImport = function () {
  ++salesRequest;
  importState = null;
  const shops = salesShops();
  const branch = document.getElementById('branch').value;
  document.querySelector('.page').innerHTML = `<div class="pos-head"><div><h1>استيراد العملاء</h1><p>من أودو أو أي ملف Excel أو CSV. لا يغيّر المخزون ولا مبيعات اليوم.</p></div><div class="pos-toolbar"><button class="secondary-btn" id="import-back">العودة إلى العملاء</button></div></div><div class="hint" id="sales-message" role="status" hidden></div><section class="card pos-panel" id="import-screen"><details><summary>كيف أصدّر الملف من أودو؟</summary><ol class="receipt-help"><li>افتح «جهات الاتصال» أو «العملاء» في أودو، واعرضها كقائمة.</li><li>حدّد كل العملاء من المربع أعلى القائمة، ثم «إجراء» ثم «تصدير».</li><li>اترك خيار Updatable fields only مطفأ، وإلا اختفى حقل الدين.</li><li>أضف هذه الحقول: الاسم (Name)، الهاتف (Phone)، المدينة (City)، التاغ (Tags)، الدين (Total Receivable)، المشتريات (Total Invoiced)، والمعرّف (External ID) الذي يميّز العملاء المتشابهين.</li><li>اختر Excel أو CSV ثم اضغط «تصدير».</li><li>إن كان التاغ يدل على المحل، فملف واحد يكفي: تختار التاغ هنا وتستورد كل محل وحده. وإلا فصدّر ملفًا لكل محل.</li></ol></details><div class="customer-form"><div class="field"><label for="import-shop">المحل الذي يتبعه هؤلاء العملاء</label><select id="import-shop">${shops.length > 1 ? '<option value="">اختر المحل</option>' : ''}${shops.map(shop => `<option value="${shop.id}" ${shop.id === branch ? 'selected' : ''}>${escapeLiveText(receiptShopName(shop.name))}</option>`).join('')}</select></div><div class="field"><label for="import-file">الملف</label><input id="import-file" type="file" accept=".xlsx,.csv,.txt"></div></div><div id="import-check"></div></section>`;
  document.getElementById('import-back').onclick = () => openNavPage('العملاء');
  loadMarketers().then(rows => { importKnown = new Set(rows.map(row => row.name)); if (importState && document.getElementById('import-check')) drawImport(); }).catch(() => { /* The person can still mark the tags by hand. */ });
  document.getElementById('import-file').onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    showSalesMessage();
    document.getElementById('import-check').innerHTML = '';
    try {
      const rows = await readTable(file);
      if (rows.length < 2) throw new Error('empty');
      importState = { rows, map: matchColumns(rows[0], IMPORT_FIELDS), tag: null, marketers: new Map() };
      drawImport();
    } catch {
      showSalesMessage(IMPORT_FILE_ERROR);
    }
  };
};

function drawImport() {
  const { rows, map } = importState;
  const box = document.getElementById('import-check');
  const { ready, tags, twins, noName, wrong, inCredit, due, owing } = importRows();
  const column = key => map[key] === '' ? '—' : escapeLiveText(rows[0][map[key]]);
  const names = [...tags.keys()].filter(Boolean);
  const marketerPart = !names.length ? '' : `<fieldset class="import-tags"><legend>المسوقون</legend><p class="subtle">كل تاغ عليه علامة يُعدّ اسم مسوق: يُضاف إلى قائمة المسوقين وتُربط به معارضه. أزل العلامة عن أي تاغ ليس اسم مسوق.</p><div class="report-product-list">${names.map(tag => `<label><input type="checkbox" data-tag="${escapeLiveText(tag)}" ${isMarketerTag(tag) ? 'checked' : ''}><span>${escapeLiveText(tag)} (${tags.get(tag)})</span></label>`).join('')}</div></fieldset>`;
  const tile = (label, value) => `<div class="cash-tile"><small>${label}</small><b>${value}</b></div>`;
  box.innerHTML = `<h3>طابق الأعمدة</h3><p class="subtle">تأكد أن كل خانة تشير إلى العمود الصحيح في ملفك.</p>${columnPicker(IMPORT_FIELDS, map, rows[0])}
    ${map.tags !== '' && tags.size > 1 ? `<div class="field"><label for="import-tag">من تريد استيراده إلى هذا المحل؟</label><select id="import-tag"><option value="all">كل من في الملف</option>${[...tags].map(([tag, count]) => `<option value="${tag ? `=${escapeLiveText(tag)}` : ''}" ${importState.tag === tag ? 'selected' : ''}>${tag ? `التاغ: ${escapeLiveText(tag)}` : 'من لا تاغ له'} (${count})</option>`).join('')}</select></div>` : ''}${marketerPart}
    <div class="cash-totals three">${tile('عملاء جاهزون', ready.length)}${tile('عليهم ديون', owing)}${tile('مجموع الديون', moneyText(due))}${names.length ? tile('مرتبطون بمسوق', ready.filter(row => row.marketer).length) : ''}</div>
    <div class="hint">قارن مجموع الديون بالمجموع في النظام السابق قبل الاستيراد.${noName ? ` سُيتجاوز ${noName} صف بلا اسم.` : ''}${inCredit ? ` ${inCredit} من العملاء لهم مال عند المحل، وسيُكتب ذلك في ملاحظاتهم دون دين.` : ''}${map.due === '' ? ' لم تحدد عمود المستحق، فسيدخل العملاء بلا ديون.' : ''}</div>
    ${wrong.length ? `<div class="hint">مبلغ غير مفهوم في ${wrong.length > 1 ? 'الصفوف' : 'الصف'}: ${wrong.slice(0, 10).join('، ')}${wrong.length > 10 ? '…' : ''}. صحّحه في الملف أو غيّر العمود.</div>` : ''}
    ${twins.length ? `<div class="hint">الاسم والهاتف مكرران في ${twins.length > 1 ? 'الصفوف' : 'الصف'}: ${twins.slice(0, 10).join('، ')}${twins.length > 10 ? '…' : ''}. لن تدخل هذه الصفوف ولا ديونها. ميّز الاسم في الملف، أو أضف عمود المعرّف الخارجي (External ID) عند التصدير.</div>` : ''}
    <div class="table-wrap"><table><thead><tr><th>الاسم (${column('name')})</th><th>الهاتف</th><th>المدينة</th><th>التاغ</th><th>المسوق</th><th>المستحق</th><th>المشتريات</th></tr></thead><tbody>${ready.slice(0, 8).map(row => `<tr><td>${escapeLiveText(row.name)}</td><td><bdi>${escapeLiveText(row.phone || '—')}</bdi></td><td>${escapeLiveText(row.area || '—')}</td><td>${escapeLiveText(row.tags || '—')}</td><td>${escapeLiveText(row.marketer || '—')}</td><td>${row.due.toFixed(2)}</td><td>${row.purchases.toFixed(2)}</td></tr>`).join('')}</tbody></table></div>${ready.length > 8 ? `<p class="subtle">أول 8 من ${ready.length}.</p>` : ''}
    <button class="primary-btn" id="import-run" ${ready.length && !wrong.length ? '' : 'disabled'}>استيراد ${ready.length} عميل</button>`;
  box.querySelectorAll('[data-map]').forEach(select => select.onchange = () => { map[select.dataset.map] = select.value === '' ? '' : Number(select.value); importState.tag = null; drawImport(); });
  box.querySelectorAll('[data-tag]').forEach(input => input.onchange = () => { importState.marketers.set(input.dataset.tag, input.checked); drawImport(); document.querySelector(`[data-tag="${CSS.escape(input.dataset.tag)}"]`)?.focus(); });
  document.getElementById('import-tag')?.addEventListener('change', event => { const { value } = event.target; importState.tag = value === 'all' ? null : value.slice(1); drawImport(); });
  document.getElementById('import-run').onclick = () => runImport(ready);
}

async function runImport(ready) {
  const shop = document.getElementById('import-shop').value;
  if (!shop) return showSalesMessage('اختر المحل الذي يتبعه هؤلاء العملاء.');
  const request = salesRequest;
  const screen = document.getElementById('import-screen');
  const fields = screen.querySelectorAll('input,select,button');
  const run = document.getElementById('import-run');
  fields.forEach(field => { field.disabled = true; });
  const total = importState.total ||= { added: 0, skipped: 0, owed: 0 };
  total.skipped = 0;
  const size = 100;
  try {
    for (let start = 0; start < ready.length; start += size) {
      run.textContent = `جارٍ الاستيراد… ${start} من ${ready.length}`;
      const part = await callSales('import_customers', { p_shop_id: shop, p_rows: ready.slice(start, start + size) });
      total.added += part.added; total.skipped += part.skipped; total.owed += toCents(part.owed);
      if (request !== salesRequest) return;
    }
  } catch (error) {
    if (request !== salesRequest) return;
    importState.broken = true;
    fields.forEach(field => { field.disabled = false; });
    run.textContent = 'إكمال الاستيراد';
    showSalesMessage(`${salesErrorText(error)} أُضيف ${total.added} عميل حتى الآن. اضغط «إكمال الاستيراد»؛ لن يتكرر أحد.`);
    return;
  }
  screen.innerHTML = `<div class="cash-totals three"><div class="cash-tile"><small>أُضيفوا</small><b>${total.added}</b></div><div class="cash-tile"><small>موجودون من قبل</small><b>${total.skipped}</b></div><div class="cash-tile"><small>ديون أُضيفت</small><b>${moneyText(total.owed)}</b></div></div><button class="primary-btn" id="import-done">عرض العملاء</button>`;
  document.getElementById('import-done').onclick = () => openNavPage('العملاء');
  showSalesMessage(`اكتمل الاستيراد.${importState.broken ? ' من أُضيف قبل انقطاع الاتصال يظهر ضمن الموجودين.' : ''}`);
}
