// ---- Number pad ----
// Fields are { key, label, value, pattern, mask, text, blank }; text keeps leading zeros, as in phones and codes, and blank shows an empty field as empty.
// check(values) returns { problem, note } and may adjust the pad. reset, next and letters add their buttons when given.
function openNumberPad({ name, about = '', extra = '', fields, field = fields[0].key, reset, check = () => ({}), done, doneLabel = 'تم', next, letters, sign = '.', cancel = () => {} }) {
  const values = Object.fromEntries(fields.map(({ key, value }) => [key, value]));
  const kinds = Object.fromEntries(fields.map(row => [row.key, row]));
  let fresh = !kinds[field].text; // The first key replaces the number that was there.
  const pad = document.createElement('dialog');
  pad.className = 'keypad';
  pad.setAttribute('aria-label', 'لوحة الأرقام');
  pad.innerHTML = `<div class="keypad-name"><b>${name}</b><small>${about}</small></div>${extra}<div class="keypad-fields">${fields.map(({ key, label }) => `<button class="keypad-field" data-field="${key}"><small>${label}</small><b dir="ltr"></b></button>`).join('')}</div><div class="keypad-line"><span role="status" id="keypad-note"></span>${reset ? `<button class="sale-link" id="keypad-reset">${reset.label}</button>` : ''}${letters ? `<button class="sale-link" id="keypad-letters">${letters.label}</button>` : ''}</div><div class="keypad-keys" dir="ltr">${['1', '2', '3', '4', '5', '6', '7', '8', '9', sign, '0', '⌫'].map(key => `<button data-key="${key}" ${key === '⌫' ? 'aria-label="مسح رقم"' : ''}>${key}</button>`).join('')}</div><div class="keypad-end ${next ? 'three' : ''}"><button class="sale-plain" id="keypad-cancel">إلغاء</button>${next ? '<button class="sale-plain" id="keypad-next">التالي</button>' : ''}<button class="sale-main" id="keypad-done">${doneLabel}</button></div>`;
  const button = id => pad.querySelector(`#keypad-${id}`);
  const draw = () => {
    pad.querySelectorAll('[data-field]').forEach(box => {
      const { key, mask, text, blank } = kinds[box.dataset.field];
      box.setAttribute('aria-pressed', key === field);
      box.classList.toggle('fresh', fresh && key === field);
      box.querySelector('b').textContent = mask ? '•'.repeat(values[key].length) || '\u00a0' : values[key] || (text || blank ? '\u00a0' : '0');
    });
    const { problem = '', note = '' } = check(values);
    button('note').textContent = problem || note;
    if (reset) button('reset').hidden = reset.hidden(values);
    pad.querySelector(`[data-key="${sign}"]`).disabled = !kinds[field].pattern.test(sign === '.' ? '0.' : sign);
    button('done').disabled = Boolean(problem);
    if (next) button('next').disabled = Boolean(problem);
  };
  const press = key => {
    const { pattern, text } = kinds[field];
    const before = fresh ? '' : values[field];
    const typed = key === '⌫' ? before.slice(0, -1) : text ? before + key : before === '0' && key !== '.' ? key : before || key !== '.' ? before + key : '0.';
    if (pattern.test(typed)) { values[field] = typed; fresh = false; }
    draw();
  };
  const leave = () => { cancel(); pad.close(); };
  const finish = after => {
    if (button('done').disabled) return;
    pad.close();
    done(values);
    after?.();
  };
  pad.querySelectorAll('[data-key]').forEach(box => box.onclick = () => press(box.dataset.key));
  pad.querySelectorAll('[data-field]').forEach(box => box.onclick = () => { field = box.dataset.field; fresh = !kinds[field].text; draw(); });
  if (reset) button('reset').onclick = () => { Object.assign(values, reset.values); fresh = true; draw(); };
  if (letters) button('letters').onclick = () => { pad.close(); letters.open(); };
  if (next) button('next').onclick = () => finish(next);
  button('cancel').onclick = leave;
  button('done').onclick = () => finish();
  pad.oncancel = event => { event.preventDefault(); leave(); };
  // A keyboard works too, wherever the focus is.
  const typed = event => {
    if (document.querySelector('.stock-view')) return;
    const key = event.key === 'Backspace' ? '⌫' : westernDigits(event.key).replace(',', '.');
    if (event.key === 'Enter' && !['keypad-cancel', 'keypad-next', 'keypad-letters'].includes(event.target.id)) { event.preventDefault(); finish(); }
    else if (/^[\d⌫]$/.test(key) || key === sign) { event.preventDefault(); press(key); }
  };
  document.addEventListener('keydown', typed);
  pad.onclose = () => { document.removeEventListener('keydown', typed); pad.remove(); };
  document.body.append(pad);
  draw();
  pad.showModal();
  pad.querySelector(`[data-field="${field}"]`).focus();
  return pad;
}

// ---- The pad in place of the iPad's keyboard, for every field that takes a number ----
const PAD_INPUTS = 'input[type="number"],input[inputmode="numeric"],input[inputmode="decimal"],input[type="tel"],input[id$="phone"],#auth-email,#auth-password';

function padField(input) {
  if (input.id === 'auth-email') return { label: 'رقم الموظف', pattern: /^\d{0,8}$/, text: true, letters: 'الدخول بالبريد' };
  if (input.id === 'auth-password') return { label: 'الرمز', pattern: /^\d{0,12}$/, text: true, mask: true, letters: 'الدخول بالبريد' };
  if (input.type === 'password') return { pattern: /^\d*$/, text: true, mask: true };
  if (input.type === 'tel' || /phone$/.test(input.id)) return { pattern: /^[^\n]*$/, text: true, sign: '+', letters: 'لوحة المفاتيح' };
  if (input.id === 'receipt-ip') return { pattern: /^[\d.]*$/, text: true };
  return input.dataset.pad === 'numeric' ? { pattern: /^\d*$/, text: input.id === 'employee-code' } : { pattern: /^\d*(\.\d{0,2})?$/ };
}

// The fields of the same form, in the order they are filled.
const padInputs = input => [...(input.closest('dialog,form,[data-form]') || input.closest('.customer-form') || input.parentElement).querySelectorAll('input[data-pad]')].filter(row => row.offsetParent && !row.disabled && !row.readOnly && row.dataset.pad !== 'off');

function openInputPad(input) {
  const { label, pattern, text, mask, sign, letters } = padField(input);
  const name = label || [...(input.labels?.[0]?.childNodes || [])].filter(node => node.nodeType === 3).map(node => node.textContent.trim()).join(' ') || input.getAttribute('aria-label') || '';
  const inputs = padInputs(input);
  const following = inputs[inputs.indexOf(input) + 1];
  const limit = input.maxLength > 0 ? input.maxLength : 14;
  const put = value => {
    if (!input.isConnected || value === input.value) return;
    input.value = value;
    for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const signingIn = input.id === 'auth-password';
  const toCode = input.id === 'auth-email'; // The number leads straight to the code.
  input.focus(); // Closing the pad returns here, not to the first field.
  openNumberPad({
    name: escapeLiveText(name), about: escapeLiveText(input.dataset.padAbout || ''), sign,
    fields: [{ key: 'value', label: mask ? 'أرقام مخفية' : input.dataset.padUnit || 'الرقم', value: (mask || input.id === 'auth-email') && !pattern.test(input.value) ? '' : text ? input.value : westernDigits(input.value), text, mask, blank: true, pattern: { test: value => value.length <= limit && pattern.test(value) } }],
    done: ({ value }) => { put(text ? value.trim() : value.replace(/\.$/, '')); if (signingIn) input.form.requestSubmit(); if (toCode && input.value) openInputPad(document.getElementById('auth-password')); },
    doneLabel: signingIn ? 'دخول' : toCode ? 'التالي' : 'تم',
    next: following && !toCode && (() => {
      // A form that was drawn again has a new field in the same place.
      const target = following.isConnected ? following : document.getElementById(following.id);
      if (!target) return;
      target.scrollIntoView({ block: 'center' });
      openInputPad(target);
    }),
    letters: letters && { label: letters, open: () => {
      if (input.id.startsWith('auth-')) return setSignInWay('email');
      input.dataset.pad = 'off';
      input.inputMode = 'text';
      input.focus();
    } }
  });
}

// ---- Signing in by employee number, with the pad on every device, or by email ----
function setSignInWay(way) {
  const byNumber = way === 'number';
  document.querySelectorAll('#auth-ways button').forEach(button => button.setAttribute('aria-pressed', button.dataset.way === way));
  for (const [id, label, mode] of [['auth-email', byNumber ? 'رقم الموظف' : 'البريد', 'email'], ['auth-password', byNumber ? 'الرمز' : 'كلمة المرور', 'text']]) {
    const field = document.getElementById(id);
    document.getElementById(`${id}-label`).textContent = label;
    field.dataset.pad = byNumber ? 'text' : 'off';
    field.inputMode = byNumber ? 'none' : mode;
    if (byNumber || /^\d*$/.test(field.value)) field.value = ''; // What was typed the other way; a saved email stays.
  }
  const first = document.getElementById('auth-email');
  if (byNumber) openInputPad(first); else first.focus();
}
function openNumberSignIn() { setSignInWay('number'); }
document.querySelectorAll('#auth-ways button').forEach(button => { button.onclick = () => { showAuthMessage(''); setSignInWay(button.dataset.way); }; });
document.addEventListener('click', event => {
  const input = event.target.closest?.('input[data-pad]');
  if (input && input.dataset.pad !== 'off' && !input.disabled && !input.readOnly) openInputPad(input);
});

// Only where the screen is touched; a computer keeps typing straight into the field.
if (matchMedia('(any-pointer: coarse)').matches) {
  const prepare = root => {
    if (!root.querySelectorAll) return;
    for (const input of [...(root.matches(PAD_INPUTS) ? [root] : []), ...root.querySelectorAll(PAD_INPUTS)]) {
      if (input.dataset.pad) continue;
      input.dataset.pad = input.inputMode || 'text';
      input.inputMode = 'none';
    }
  };
  prepare(document.documentElement);
  new MutationObserver(changes => changes.forEach(change => change.addedNodes.forEach(prepare))).observe(document.body, { childList: true, subtree: true });
}
