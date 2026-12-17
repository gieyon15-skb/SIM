'use strict';
/* Parts Inventory front end. Plain JavaScript, no build step. */

// ---------- tiny helpers ----------
const $view = document.getElementById('view');
let META = null;
const render = (...kids) => $view.replaceChildren(...kids.filter((k) => k !== null && k !== undefined && k !== false && k !== ''));

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  in: '<path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v3h16v-3"/>',
  out: '<path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M4 17v3h16v-3"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  check: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  move: '<path d="M7 7h13m0 0-4-4m4 4-4 4M17 17H4m0 0 4-4m-4 4 4 4"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  wand: '<path d="M15 4V2m0 14v-2M8 9H6m16 0h-2m-2.8-4.2 1.4-1.4M12.8 13.2l-1.4 1.4M3 21l9-9"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.innerHTML = `<svg class="i" viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
  return span;
}
document.querySelectorAll('[data-icon]').forEach((el) => el.replaceChildren(icon(el.dataset.icon)));
const bannerDate = document.getElementById('banner-date');
const tickDate = () => { bannerDate.textContent = new Date().toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }); };
tickDate(); setInterval(tickDate, 30000);

function pageHead(title, sub, ...actions) {
  return h('div', { class: 'page-head' },
    h('div', {}, h('h1', {}, title), sub ? h('p', { class: 'sub' }, sub) : null),
    actions.length ? h('div', { class: 'actions', style: 'margin:0' }, actions) : null);
}

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, kind = 'ok') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, kind === 'err' ? 6000 : 3000);
}

const fmtDate = (v) => new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v !== null && v !== undefined && v !== false) u.set(k, v);
  const s = u.toString();
  return s ? '?' + s : '';
};
function fitText(f) {
  let s = f.make;
  if (f.model) s += ' ' + f.model;
  if (f.year_from || f.year_to) {
    if (f.year_from && f.year_to) s += f.year_from === f.year_to ? ` ${f.year_from}` : ` ${f.year_from}-${f.year_to}`;
    else if (f.year_from) s += ` ${f.year_from}+`;
    else s += ` up to ${f.year_to}`;
  }
  return s;
}
// One shelf: just its code. Several shelves: code with the count there, e.g. "A3 (2 pcs)".
function shelfPills(shelves, { alwaysCount = false } = {}) {
  if (!shelves || !shelves.length) return h('span', { class: 'muted' }, 'not on a shelf');
  const counts = alwaysCount || shelves.length > 1;
  return h('span', {}, shelves.map((s) => h('span', { class: 'pill blue', title: `${s.qty} on shelf ${s.location}` },
    counts ? `${s.location} (${s.qty} pc${s.qty === 1 ? '' : 's'})` : s.location)));
}
function qtyPill(part) {
  const cls = part.qty === 0 ? 'pill zero' : (part.reorder_level > 0 && part.qty <= part.reorder_level ? 'pill low' : 'pill');
  return h('span', { class: cls }, part.qty);
}
function locationSelect(name, selected, { blank = 'Pick shelf' } = {}) {
  return h('select', { name, required: true },
    h('option', { value: '' }, blank),
    META.locations.map((l) => h('option', { value: l.location_id, selected: String(l.location_id) === String(selected) }, l.code)));
}
function datalist(id, items) {
  return h('datalist', { id }, items.map((n) => h('option', { value: n })));
}
function formData(form) {
  const out = {};
  for (const [k, v] of new FormData(form).entries()) out[k] = v;
  return out;
}
async function loadMeta() { META = await api('/meta'); }

// Part picker: type a code or name, pick from the list.
function partPicker({ onPick, initialId, autofocus = true, label = 'Part' }) {
  let picked = null;
  let results = [];
  let hi = -1;
  let timer;
  const input = h('input', { type: 'search', placeholder: 'Type part code or name', autocomplete: 'off', autofocus });
  const list = h('div', { class: 'picker-results', hidden: true });
  const shown = h('div', { class: 'picked muted' }, 'No part picked yet');
  const wrap = h('label', { class: 'picker' }, label, input, list, shown);

  function render() {
    list.replaceChildren(...results.map((p, i) => h('div', {
      class: i === hi ? 'hi' : '',
      onmousedown: (e) => { e.preventDefault(); choose(p); },
    }, h('span', { class: 'code' }, p.part_code), ' ', p.name, ' ',
      h('span', { class: 'muted small' }, [p.fitments.map(fitText).join(', '), `${p.qty} in stock`].filter(Boolean).join(' · ')))));
    list.hidden = !results.length;
  }
  function choose(p) {
    picked = p;
    input.value = `${p.part_code} - ${p.name}`;
    results = []; render();
    shown.replaceChildren(h('span', {}, 'On shelf: '), shelfPills(p.shelves, { alwaysCount: true }));
    shown.className = 'picked';
    onPick && onPick(p);
  }
  input.addEventListener('input', () => {
    picked = null;
    shown.textContent = 'No part picked yet'; shown.className = 'picked muted';
    onPick && onPick(null);
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { results = []; render(); return; }
    timer = setTimeout(async () => {
      try { results = await api('/parts' + qs({ q, limit: 15 })); hi = results.length ? 0 : -1; render(); }
      catch (e) { toast(e.message, 'err'); }
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { hi = Math.min(hi + 1, results.length - 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && hi >= 0) { choose(results[hi]); e.preventDefault(); }
    else if (e.key === 'Escape') { results = []; render(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { results = []; render(); }, 150));
  if (initialId) api('/parts/' + initialId).then(choose).catch(() => {});
  return {
    el: wrap,
    get part() { return picked; },
    async refresh() { if (picked) choose(await api('/parts/' + picked.part_id)); },
    clear() { picked = null; input.value = ''; shown.textContent = 'No part picked yet'; shown.className = 'picked muted'; },
    focus() { input.focus(); },
  };
}

function partsTable(parts, { emptyText = 'No parts found.' } = {}) {
  if (!parts.length) return h('div', { class: 'card empty' }, emptyText);
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {},
      h('th', {}, 'Code'), h('th', {}, 'Name'), h('th', { class: 'hide-sm' }, 'Fits'),
      h('th', { class: 'num' }, 'Qty'), h('th', {}, 'Shelf'))),
    h('tbody', {}, parts.map((p) => h('tr', { class: 'click', onclick: () => { location.hash = '#/part/' + p.part_id; } },
      h('td', {}, h('span', { class: 'code' }, p.part_code), p.mfr_code ? h('div', { class: 'muted small' }, p.mfr_code) : null),
      h('td', {}, p.name, !p.active ? h('span', { class: 'pill zero', style: 'margin-left:6px' }, 'retired') : null,
        p.category ? h('div', { class: 'muted small' }, p.category) : null),
      h('td', { class: 'hide-sm small' }, p.fitments.map(fitText).join(', ')),
      h('td', { class: 'num' }, qtyPill(p)),
      h('td', {}, shelfPills(p.shelves)))))));
}

// Two-step buttons instead of browser pop-ups.
function confirmButton(label, confirmLabel, cls, action) {
  const b = h('button', { type: 'button', class: cls });
  let armed = false;
  b.textContent = label;
  b.addEventListener('click', async () => {
    if (!armed) { armed = true; b.textContent = confirmLabel; setTimeout(() => { armed = false; b.textContent = label; }, 4000); return; }
    b.disabled = true;
    try { await action(); } catch (err) { toast(err.message, 'err'); b.disabled = false; }
  });
  return b;
}

// ---------- views ----------
const searchState = { q: '', make_id: '', model_id: '', year: '', in_stock: false, retired: false };

async function viewSearch() {
  const results = h('div', {}, h('div', { class: 'empty' }, 'Loading...'));
  const reorder = h('div');
  const makeSel = h('select', { name: 'make_id' }, h('option', { value: '' }, 'Any make'),
    META.makes.map((m) => h('option', { value: m.make_id, selected: String(m.make_id) === searchState.make_id }, m.name)));
  const modelSel = h('select', { name: 'model_id' });
  // With a make picked: its models. Without: every model, labelled with its make.
  const makeName = (id) => (META.makes.find((m) => m.make_id === id) || {}).name || '';
  function fillModels() {
    const models = makeSel.value
      ? META.models.filter((m) => String(m.make_id) === makeSel.value)
      : [...META.models].sort((a, b) => a.name.localeCompare(b.name));
    modelSel.replaceChildren(h('option', { value: '' }, 'Any model'),
      ...models.map((m) => h('option', { value: m.model_id, selected: String(m.model_id) === searchState.model_id },
        makeSel.value ? m.name : `${m.name} (${makeName(m.make_id)})`)));
  }
  fillModels();
  const qInput = h('input', { type: 'search', name: 'q', value: searchState.q, placeholder: 'Part code, name, maker code or car, e.g. hilux shock', autofocus: true });
  const yearInput = h('input', { type: 'number', name: 'year', min: 1950, max: 2100, value: searchState.year, placeholder: 'e.g. 2012' });
  const inStock = h('input', { type: 'checkbox', name: 'in_stock', checked: searchState.in_stock });
  const retired = h('input', { type: 'checkbox', name: 'retired', checked: searchState.retired });

  let timer;
  async function run() {
    searchState.q = qInput.value.trim();
    searchState.make_id = makeSel.value;
    searchState.model_id = modelSel.value;
    searchState.year = (makeSel.value || modelSel.value) ? yearInput.value : '';
    searchState.in_stock = inStock.checked;
    searchState.retired = retired.checked;
    yearInput.disabled = !(makeSel.value || modelSel.value);
    try {
      const { retired: showRetired, ...filters } = searchState;
      const parts = await api('/parts' + qs({ ...filters, in_stock: filters.in_stock ? 1 : '', include_inactive: showRetired ? 1 : '' }));
      results.replaceChildren(
        h('p', { class: 'muted small' }, `${parts.length} part${parts.length === 1 ? '' : 's'}`),
        partsTable(parts, { emptyText: META.makes.length || searchState.q ? 'No parts match.' : 'No parts yet. Add one with "+ New part".' }));
    } catch (e) { toast(e.message, 'err'); }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(run, 200); };
  qInput.addEventListener('input', later);
  yearInput.addEventListener('input', later);
  makeSel.addEventListener('change', () => { searchState.model_id = ''; fillModels(); run(); });
  modelSel.addEventListener('change', () => {
    // Picking a model on its own also sets its make.
    const m = META.models.find((x) => String(x.model_id) === modelSel.value);
    if (m && !makeSel.value) { makeSel.value = String(m.make_id); searchState.model_id = modelSel.value; fillModels(); }
    run();
  });
  inStock.addEventListener('change', run);
  retired.addEventListener('change', run);

  const stats = h('div', { class: 'stats' });
  render(
    pageHead('Find a part', null, h('a', { class: 'btn', href: '#/part/new' }, icon('plus'), 'New part')),
    stats,
    h('div', { class: 'card' }, h('div', { class: 'row' },
      h('label', { style: 'flex: 2 1 260px' }, 'Search', h('div', { class: 'search-box', style: 'margin-top:5px' }, icon('search'), qInput)),
      h('label', {}, 'Make', makeSel),
      h('label', {}, 'Model ', h('span', { class: 'hint' }, '(optional)'), modelSel),
      h('label', { style: 'flex: 0 1 120px' }, 'Year ', h('span', { class: 'hint' }, '(optional)'), yearInput),
      h('div', { style: 'flex: 0 0 auto; display:flex; flex-direction:column; gap:4px' },
        h('label', { class: 'check' }, inStock, 'In stock only'),
        h('label', { class: 'check' }, retired, 'Show retired')))),
    reorder,
    results);
  run();

  api('/stats').then((st) => {
    const tile = (label, value, extra = {}) => h(extra.href ? 'a' : 'div', { class: 'stat ' + (extra.cls || ''), href: extra.href },
      h('div', { class: 'label' }, label), h('div', { class: 'value' }, value));
    stats.replaceChildren(
      tile('Parts', st.parts),
      tile('Units in stock', st.units),
      tile('To reorder', st.to_reorder, { cls: st.to_reorder ? 'warn' : '' }),
      tile('Shelves in use', `${st.shelves_used} / ${META.locations.length}`, { href: '#/shelves' }));
  }).catch(() => {});

  // Parts at or below their reorder level.
  api('/parts?low=1').then((low) => {
    if (!low.length) return;
    reorder.replaceChildren(h('div', { class: 'card' },
      h('div', { class: 'section-title' }, `Parts to reorder (${low.length})`),
      h('div', { class: 'reorder-list' }, low.map((p) => h('a', { href: '#/part/' + p.part_id, class: 'pill low' },
        `${p.part_code} · ${p.name}: ${p.qty} left (reorder at ${p.reorder_level})`)))));
  }).catch(() => {});
}

async function viewPart(id) {
  const p = await api('/parts/' + id);
  const moves = await api('/movements' + qs({ part_id: id, limit: 50 }));
  const fact = (label, val) => h('div', {}, h('div', { class: 'label' }, label), h('div', { class: 'val' }, val));
  render(
    h('a', { class: 'back', href: '#/' }, icon('back'), 'Search'),
    pageHead(h('span', {}, h('span', { class: 'code' }, p.part_code), ' · ', p.name,
      !p.active ? h('span', { class: 'pill zero', style: 'margin-left:8px' }, 'retired') : null),
      p.fitments.length ? 'Fits ' + p.fitments.map(fitText).join(', ') : 'Fitment not set',
      h('a', { class: 'btn secondary', href: `#/part/${p.part_id}/edit` }, icon('edit'), 'Edit'),
      p.active
        ? confirmButton('Delete', 'Tap again to delete', 'secondary', async () => {
          const r = await api('/parts/' + p.part_id, { method: 'DELETE' });
          if (r.deleted) { toast(`${p.part_code} deleted`); location.hash = '#/'; }
          else { toast(`${p.part_code} has stock history, so it was retired: hidden from lists, history kept.`); viewPart(p.part_id); }
        })
        : confirmButton('Bring back', 'Tap again to bring back', '', async () => {
          await api(`/parts/${p.part_id}/restore`, { method: 'POST' });
          toast(`${p.part_code} is active again`); viewPart(p.part_id);
        })),
    h('div', { class: 'card' },
      h('div', { class: 'facts' },
        h('div', {}, h('div', { class: 'label muted small' }, 'In stock'), h('div', { class: 'qty-big' }, p.qty)),
        fact('On shelf', shelfPills(p.shelves, { alwaysCount: true })),
        fact('Reorder at', p.reorder_level || '-')),
      h('div', { class: 'actions' },
        h('a', { class: 'btn', href: `#/in?part=${p.part_id}` }, icon('in'), 'Stock in'),
        h('a', { class: 'btn', href: `#/out?part=${p.part_id}` }, icon('out'), 'Stock out'),
        h('a', { class: 'btn secondary', href: `#/move?part=${p.part_id}` }, icon('move'), 'Move shelf'))),
    h('div', { class: 'card' }, h('div', { class: 'facts' },
      fact("Manufacturer's code", p.mfr_code || '-'),
      fact('Category', p.category || '-'),
      fact('Supplier', p.preferred_supplier || '-'),
      p.notes ? fact('Notes', p.notes) : null)),
    h('div', { class: 'section-title' }, 'History'),
    movementsTable(moves, { showPart: false }));
}

const TYPE_LABEL = { in: 'In', out: 'Out', count: 'Count', adjust: 'Adjust', transfer: 'Move' };
function movementsTable(moves, { showPart = true } = {}) {
  if (!moves.length) return h('div', { class: 'card empty' }, 'No stock movements yet.');
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'When'), showPart ? h('th', {}, 'Part') : null,
      h('th', {}, 'Type'), h('th', {}, 'Shelf'), h('th', { class: 'num' }, 'Qty'), h('th', {}, 'Details'))),
    h('tbody', {}, moves.map((m) => h('tr', {},
      h('td', { class: 'small' }, fmtDate(m.occurred_at)),
      showPart ? h('td', {}, h('a', { class: 'code', href: '#/part/' + m.part_id }, m.part_code), ' ', h('span', { class: 'small muted' }, m.part_name)) : null,
      h('td', {}, TYPE_LABEL[m.movement_type] || m.movement_type),
      h('td', {}, m.location),
      h('td', { class: 'num ' + (m.qty_change > 0 ? 'pos' : 'neg') }, (m.qty_change > 0 ? '+' : '') + m.qty_change),
      h('td', { class: 'small' }, [
        m.supplier ? `from ${m.supplier}` : null,
        m.reference, m.note,
        m.count_id ? `count #${m.count_id}` : null,
      ].filter(Boolean).join(' · ')))))));
}

async function viewPartForm(id) {
  const p = id ? await api('/parts/' + id) : { fitments: [], active: true, reorder_level: 0 };
  const makeNames = META.makes.map((m) => m.name);
  const fitWrap = h('div');

  // Make: pick from the preset list. "Other make" opens a box to add a new one on purpose.
  function makeField(value) {
    const known = !value || makeNames.some((n) => n.toLowerCase() === value.toLowerCase());
    const sel = h('select', { 'aria-label': 'Make' },
      h('option', { value: '' }, 'Pick make'),
      META.makes.map((m) => h('option', { value: m.name, selected: !!(known && value && m.name.toLowerCase() === value.toLowerCase()) }, m.name)),
      h('option', { value: '__other' }, 'Other make...'));
    const other = h('input', { placeholder: 'New make name', value: known ? '' : value, hidden: known });
    if (!known) sel.value = '__other';
    const wrap = h('div', { class: 'fit-make' }, sel, other);
    wrap.getValue = () => (sel.value === '__other' ? other.value.trim() : sel.value);
    sel.addEventListener('change', () => { other.hidden = sel.value !== '__other'; if (!other.hidden) other.focus(); wrap.dispatchEvent(new Event('makechange', { bubbles: true })); });
    other.addEventListener('input', () => wrap.dispatchEvent(new Event('makechange', { bubbles: true })));
    return wrap;
  }

  function fitRow(f = {}) {
    const make = makeField(f.make || '');
    const listId = 'dl-models-' + Math.random().toString(36).slice(2);
    const model = h('input', { list: listId, placeholder: 'Any model', value: f.model || '', 'data-k': 'model' });
    const dl = h('datalist', { id: listId });
    const fillModels = () => {
      const mk = META.makes.find((m) => m.name.toLowerCase() === make.getValue().toLowerCase());
      dl.replaceChildren(...(mk ? META.models.filter((m) => m.make_id === mk.make_id) : []).map((m) => h('option', { value: m.name })));
    };
    make.addEventListener('makechange', fillModels);
    fillModels();
    const row = h('div', { class: 'fit-row' }, make, model,
      h('input', { type: 'number', min: 1950, max: 2100, placeholder: 'From', value: f.year_from || '', 'data-k': 'year_from' }),
      h('input', { type: 'number', min: 1950, max: 2100, placeholder: 'To', value: f.year_to || '', 'data-k': 'year_to' }),
      h('button', { type: 'button', class: 'ghost small', title: 'Remove this vehicle', onclick: () => { row.remove(); updateCode(); } }, '✕'),
      dl);
    row.getFitment = () => ({ make: make.getValue(), ...Object.fromEntries([...row.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value])) });
    return row;
  }
  (p.fitments.length ? p.fitments : [{}]).forEach((f) => fitWrap.append(fitRow(f)));

  // Part code: made automatically for new parts (e.g. AF-T-3); can be typed instead.
  const nameInput = h('input', { name: 'name', list: 'dl-types', required: true, value: p.name || '', placeholder: 'Start typing, e.g. Air filter', autofocus: !id, autocomplete: 'off' });
  const codeInput = h('input', { name: 'part_code', value: p.part_code || '', placeholder: 'e.g. AF-T-1', hidden: !id, autocomplete: 'off' });
  const chip = h('span', { class: 'code-chip' }, '...');
  const chipNote = h('span', { class: 'muted small' }, 'made automatically from the part name and first make');
  const ownBtn = h('button', { type: 'button', class: 'ghost small', onclick: () => {
    codeInput.hidden = false; preview.hidden = true; codeInput.focus();
  } }, 'Type my own');
  const preview = h('div', { class: 'code-preview', hidden: !!id }, chip, chipNote, ownBtn);
  let codeTimer;
  function updateCode() {
    if (id || !codeInput.hidden) return;
    clearTimeout(codeTimer);
    codeTimer = setTimeout(async () => {
      const name = nameInput.value.trim();
      if (!name) { chip.textContent = '—'; return; }
      const firstMake = [...fitWrap.querySelectorAll('.fit-row')].map((r) => r.getFitment().make).find(Boolean) || '';
      try { chip.textContent = (await api('/parts/next-code' + qs({ name, make: firstMake }))).code; } catch { chip.textContent = '?'; }
    }, 200);
  }
  nameInput.addEventListener('input', updateCode);
  fitWrap.addEventListener('makechange', updateCode);
  updateCode();

  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const d = formData(form);
    const fitments = [...fitWrap.querySelectorAll('.fit-row')].map((r) => r.getFitment());
    const newMakes = fitments.map((f) => f.make).filter((m) => m && !makeNames.some((n) => n.toLowerCase() === m.toLowerCase()));
    const body = {
      part_code: codeInput.hidden ? '' : codeInput.value, name: d.name, mfr_code: d.mfr_code,
      category: d.category, preferred_supplier: d.preferred_supplier,
      cost_price: p.cost_price, sell_price: p.sell_price, reorder_level: d.reorder_level, notes: d.notes,
      active: form.querySelector('[name=active]').checked, fitments,
    };
    try {
      const saved = await api(id ? '/parts/' + id : '/parts', { method: id ? 'PUT' : 'POST', body });
      await loadMeta();
      toast((id ? 'Saved ' : 'Added ') + saved.part_code + (newMakes.length ? ` (new make added: ${newMakes.join(', ')})` : ''));
      location.hash = '#/part/' + saved.part_id;
    } catch (err) { toast(err.message, 'err'); }
  } },
  h('div', { class: 'card' },
    h('div', { class: 'section-title' }, 'The part'),
    h('div', { class: 'row' },
      h('label', { style: 'flex: 2 1 260px' }, 'Part name *', nameInput),
      h('label', {}, "Manufacturer's code ", h('span', { class: 'hint' }, '(on the box)'), h('input', { name: 'mfr_code', value: p.mfr_code || '', autocomplete: 'off' }))),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', {}, 'Part code ', h('span', { class: 'hint' }, '(our shop code, used to search)')), preview, codeInput))),
  h('div', { class: 'card' },
    h('div', { class: 'section-title' }, 'Fits these vehicles'),
    h('p', { class: 'muted small', style: 'margin-top:-6px' }, 'Leave model or years blank if it fits all of them.'),
    h('div', { class: 'fit-head' }, h('span', {}, 'Make'), h('span', {}, 'Model'), h('span', {}, 'Year from'), h('span', {}, 'Year to'), h('span')),
    fitWrap,
    h('button', { type: 'button', class: 'secondary small', onclick: () => fitWrap.append(fitRow()) }, icon('plus'), 'Add another vehicle')),
  h('div', { class: 'card' },
    h('div', { class: 'section-title' }, 'More'),
    h('div', { class: 'row' },
      h('label', {}, 'Reorder when at or below ', h('span', { class: 'hint' }, '(0 = never warn)'), h('input', { name: 'reorder_level', type: 'number', min: 0, value: p.reorder_level ?? 0 })),
      h('label', {}, 'Category ', h('span', { class: 'hint' }, '(optional)'), h('input', { name: 'category', list: 'dl-cats', value: p.category || '' })),
      h('label', {}, 'Supplier ', h('span', { class: 'hint' }, '(optional)'), h('input', { name: 'preferred_supplier', list: 'dl-sups', value: p.preferred_supplier || '' }))),
    h('label', { style: 'margin-top:12px' }, 'Notes', h('textarea', { name: 'notes' }, p.notes || '')),
    h('label', { class: 'check', style: 'margin-top:12px' }, h('input', { type: 'checkbox', name: 'active', checked: p.active }), 'Active (untick to hide a part you no longer stock)')),
  h('div', { class: 'actions' },
    h('button', { type: 'submit' }, id ? 'Save changes' : 'Add part'),
    h('a', { class: 'btn secondary', href: id ? '#/part/' + id : '#/' }, 'Cancel')),
  datalist('dl-types', META.part_types.map((t) => t.name)),
  datalist('dl-cats', META.categories.map((c) => c.name)),
  datalist('dl-sups', META.suppliers.map((s) => s.name)));

  render(
    id ? h('a', { class: 'back', href: '#/part/' + id }, icon('back'), p.part_code) : '',
    pageHead(id ? `Edit ${p.part_code}` : 'New part', id ? null : 'Pick from the list or type your own. The part code is filled in for you.'),
    form);
}

// Stock in / out / move share one layout.
let lastShelf = '';
function viewStock(kind, params) {
  const titles = { in: 'Stock in', out: 'Stock out', move: 'Move between shelves' };
  const picker = partPicker({ initialId: params.get('part'), onPick: (p) => {
    // For out and move, preselect the shelf when the part sits on only one.
    if (p && kind !== 'in' && p.shelves.length === 1) form.querySelector('[name=location_id]').value = p.shelves[0].location_id;
  } });
  const fields = [];
  if (kind === 'move') {
    fields.push(h('label', {}, 'From shelf', locationSelect('location_id', '')),
      h('label', {}, 'To shelf', locationSelect('to_location_id', '')));
  } else {
    fields.push(h('label', {}, 'Shelf', locationSelect('location_id', lastShelf)));
  }
  fields.push(h('label', { style: 'flex:0 1 110px' }, 'Quantity', h('input', { name: 'qty', type: 'number', min: 1, value: 1, required: true })));
  const extra = kind === 'in'
    ? h('div', { class: 'row' },
      h('label', {}, 'Supplier (optional)', h('input', { name: 'supplier', list: 'dl-sups' })),
      h('label', {}, 'Delivery slip / ref (optional)', h('input', { name: 'reference' })),
      datalist('dl-sups', META.suppliers.map((s) => s.name)))
    : null;

  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    const part = picker.part;
    if (!part) { toast('Pick a part first', 'err'); picker.focus(); return; }
    const d = formData(form);
    try {
      let msg;
      if (kind === 'move') {
        const r = await api('/stock/transfer', { method: 'POST', body: {
          part_id: part.part_id, from_location_id: d.location_id, to_location_id: d.to_location_id, qty: d.qty, note: d.note } });
        msg = `Moved ${d.qty} × ${part.part_code}. Now ${r.from_qty} on the old shelf, ${r.to_qty} on the new one.`;
      } else {
        const body = { part_id: part.part_id, location_id: d.location_id, qty: d.qty, note: d.note };
        if (kind === 'in') Object.assign(body, { supplier: d.supplier, reference: d.reference });
        const r = await api('/stock/' + kind, { method: 'POST', body });
        const code = META.locations.find((l) => String(l.location_id) === d.location_id)?.code;
        msg = `${kind === 'in' ? 'Added' : 'Took out'} ${d.qty} × ${part.part_code}. Shelf ${code} now has ${r.shelf_qty}.`;
        lastShelf = d.location_id;
      }
      toast(msg);
      if (kind === 'in' && d.supplier) loadMeta();
      // Ready for the next one: keep the shelf, clear the part.
      picker.clear();
      form.querySelector('[name=qty]').value = 1;
      form.querySelector('[name=note]').value = '';
      picker.focus();
      recent();
    } catch (err) { toast(err.message, 'err'); }
  } },
  h('div', { class: 'row' }, picker.el, ...fields),
  extra,
  h('label', { style: 'margin-top:10px' }, kind === 'out' ? 'Note (optional, e.g. who it was for)' : 'Note (optional)', h('input', { name: 'note' })),
  h('div', { class: 'actions' }, h('button', { type: 'submit' }, icon(kind === 'move' ? 'move' : kind), titles[kind])));

  const recentWrap = h('div');
  async function recent() {
    const type = { in: 'in', out: 'out', move: 'transfer' }[kind];
    const all = await api('/movements?limit=100');
    recentWrap.replaceChildren(h('div', { class: 'section-title' }, 'Recent'), movementsTable(all.filter((m) => m.movement_type === type).slice(0, 15)));
  }
  const subs = { in: 'Parts arriving: pick the part, the shelf it goes on and how many.', out: 'Parts leaving: pick the part and the shelf it comes off.', move: 'Move units from one shelf to another.' };
  render(pageHead(titles[kind], subs[kind]), form, recentWrap);
  recent();
}

async function viewShelves() {
  const shelves = await api('/shelves');
  render(pageHead('Shelves', 'Tap a shelf to see what is on it.'),
    h('div', { class: 'grid-shelves' }, shelves.map((s) => h('a', { class: 'shelf' + (s.units ? '' : ' empty-shelf'), href: '#/shelf/' + s.location_id },
      h('div', { class: 'code' }, s.code),
      h('div', { class: 'muted small' }, `${s.part_count} part${s.part_count === 1 ? '' : 's'}, ${s.units} unit${s.units === 1 ? '' : 's'}`)))));
}

async function viewShelf(id) {
  const s = await api('/shelves/' + id);
  render(h('a', { class: 'back', href: '#/shelves' }, icon('back'), 'All shelves'),
    pageHead(`Shelf ${s.code}`, `${s.parts.length} part${s.parts.length === 1 ? '' : 's'}`),
    s.parts.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Code'), h('th', {}, 'Name'), h('th', { class: 'num' }, 'Qty'))),
      h('tbody', {}, s.parts.map((p) => h('tr', { class: 'click', onclick: () => { location.hash = '#/part/' + p.part_id; } },
        h('td', {}, h('span', { class: 'code' }, p.part_code)), h('td', {}, p.name),
        h('td', { class: 'num' }, p.qty))))))
      : h('div', { class: 'card empty' }, 'Nothing on this shelf.'));
}

async function viewCounts() {
  const counts = await api('/counts');
  const note = h('input', { name: 'note', placeholder: 'e.g. Opening count, or Aisle A recount' });
  render(
    pageHead('Stock counts', 'Use a count for the opening stock and for recounts.'),
    h('div', { class: 'card' },
      h('p', { style: 'margin-top:0' }, 'Start a count, go shelf by shelf entering what you find, then post it. Posting sets stock on each counted part and shelf to the number you entered. Parts and shelves you did not count are left alone.'),
      h('form', { class: 'row', onsubmit: async (e) => {
        e.preventDefault();
        try { const c = await api('/counts', { method: 'POST', body: { note: note.value } }); location.hash = '#/count/' + c.count_id; }
        catch (err) { toast(err.message, 'err'); }
      } }, h('label', {}, 'Name for this count', note), h('button', { type: 'submit' }, 'Start a count'))),
    counts.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Name'), h('th', {}, 'Started'), h('th', { class: 'num' }, 'Lines'), h('th', {}, 'Status'))),
      h('tbody', {}, counts.map((c) => h('tr', { class: 'click', onclick: () => { location.hash = '#/count/' + c.count_id; } },
        h('td', {}, c.count_id), h('td', {}, c.note || ''), h('td', {}, fmtDate(c.started_at)),
        h('td', { class: 'num' }, c.line_count),
        h('td', {}, c.posted_at ? `Posted ${fmtDate(c.posted_at)}` : h('span', { class: 'pill low' }, 'Open')))))))
      : h('div', { class: 'card empty' }, 'No counts yet.'));
}

let countShelf = '';
async function viewCount(id) {
  const c = await api('/counts/' + id);
  const open = !c.posted_at;
  const linesWrap = h('div');
  const summary = h('p', { class: 'muted' });

  function renderLines(lines) {
    const changes = lines.filter((l) => l.difference !== 0).length;
    summary.textContent = `${lines.length} line${lines.length === 1 ? '' : 's'} counted` + (open ? `, ${changes} will change stock when posted.` : '.');
    if (!lines.length) { linesWrap.replaceChildren(h('div', { class: 'card empty' }, 'Nothing counted yet.')); return; }
    linesWrap.replaceChildren(h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Shelf'), h('th', {}, 'Part'),
        h('th', { class: 'num' }, 'Counted'), open ? h('th', { class: 'num' }, 'System now') : null, open ? h('th', { class: 'num' }, 'Change') : null, open ? h('th', {}) : null)),
      h('tbody', {}, lines.map((l) => h('tr', {},
        h('td', {}, l.location),
        h('td', {}, h('span', { class: 'code' }, l.part_code), ' ', l.part_name),
        h('td', { class: 'num' }, l.counted_qty),
        open ? h('td', { class: 'num' }, l.system_qty) : null,
        open ? h('td', { class: 'num ' + (l.difference > 0 ? 'pos' : l.difference < 0 ? 'neg' : '') }, l.difference > 0 ? '+' + l.difference : l.difference) : null,
        open ? h('td', {}, h('button', { class: 'secondary small', onclick: async () => {
          try { await api(`/counts/${id}/lines/${l.part_id}/${l.location_id}`, { method: 'DELETE' }); reload(); }
          catch (err) { toast(err.message, 'err'); }
        } }, 'Remove')) : null))))));
  }
  async function reload() { const fresh = await api('/counts/' + id); renderLines(fresh.lines); }

  let entry = null;
  if (open) {
    const picker = partPicker({ label: 'Part' });
    const shelf = locationSelect('location_id', countShelf);
    const qty = h('input', { name: 'counted_qty', type: 'number', min: 0, required: true, placeholder: '0' });
    entry = h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      if (!picker.part) { toast('Pick a part first', 'err'); picker.focus(); return; }
      try {
        await api(`/counts/${id}/lines`, { method: 'PUT', body: { part_id: picker.part.part_id, location_id: shelf.value, counted_qty: qty.value } });
        countShelf = shelf.value;
        toast(`Counted ${qty.value} × ${picker.part.part_code}`);
        picker.clear(); qty.value = ''; picker.focus();
        reload();
      } catch (err) { toast(err.message, 'err'); }
    } },
    h('div', { class: 'row' }, h('label', { style: 'flex:0 1 120px' }, 'Shelf', shelf), picker.el,
      h('label', { style: 'flex:0 1 110px' }, 'Counted', qty), h('button', { type: 'submit' }, 'Save line')),
    h('p', { class: 'muted small', style: 'margin-bottom:0' }, 'Counting the same part and shelf again replaces the earlier number. Enter 0 for a part that should be there but is not. Part not in the list? Add it under "+ New part" first.'));
  }


  render(
    h('a', { class: 'back', href: '#/counts' }, icon('back'), 'All counts'),
    pageHead(`Count #${c.count_id}${c.note ? ': ' + c.note : ''}`,
      `Started ${fmtDate(c.started_at)}` + (c.posted_at ? ` · Posted ${fmtDate(c.posted_at)}` : ' · Open')),
    entry,
    summary,
    linesWrap,
    open ? h('div', { class: 'actions' },
      confirmButton('Post count', 'Tap again to post', '', async () => {
        const r = await api(`/counts/${id}/post`, { method: 'POST' });
        toast(`Count posted. ${r.movements} stock change${r.movements === 1 ? '' : 's'} made.`);
        viewCount(id);
      }),
      confirmButton('Discard count', 'Tap again to discard', 'danger', async () => {
        await api(`/counts/${id}`, { method: 'DELETE' });
        toast('Count discarded');
        location.hash = '#/counts';
      })) : null);
  renderLines(c.lines);
}

async function viewHistory() {
  const moves = await api('/movements?limit=200');
  render(pageHead('History', 'Last 200 stock movements, newest first.'), movementsTable(moves));
}


async function viewSettings() {
  const s = await api('/settings/email');
  const f = (name, attrs = {}) => h('input', { name, value: s[name] || '', autocomplete: 'off', ...attrs });
  const enabled = h('input', { type: 'checkbox', name: 'email_enabled', checked: s.email_enabled === 'true' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const d = formData(form);
    try {
      await api('/settings/email', { method: 'PUT', body: { ...d, email_enabled: enabled.checked } });
      toast(enabled.checked ? `Saved. The email goes out every day at ${d.email_time}.` : 'Saved. Daily email is off.');
      viewSettings();
    } catch (err) { toast(err.message, 'err'); }
  } },
  h('div', { class: 'card' },
    h('div', { class: 'section-title' }, 'What and when'),
    h('label', { class: 'check', style: 'margin-bottom:14px' }, enabled, 'Send the daily email'),
    h('div', { class: 'row' },
      h('label', { style: 'flex: 2 1 280px' }, 'Send to ', h('span', { class: 'hint' }, '(several? separate with commas)'), f('email_to', { placeholder: 'you@example.com' })),
      h('label', { style: 'flex: 0 1 150px' }, 'Time', f('email_time', { type: 'time', value: s.email_time || '07:00' })))),
  h('div', { class: 'card' },
    h('div', { class: 'section-title' }, 'Sending account'),
    h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'The Gmail account the email is sent from. It needs a Gmail App Password (16 letters), not your normal password.'),
    h('div', { class: 'row' },
      h('label', {}, 'Gmail address', f('smtp_user', { placeholder: 'shop@gmail.com' })),
      h('label', {}, 'App Password ', h('span', { class: 'hint' }, s.smtp_pass_set ? '(saved; leave blank to keep)' : ''),
        h('input', { name: 'smtp_pass', type: 'password', autocomplete: 'new-password', placeholder: s.smtp_pass_set ? '••••••••••••••••' : 'xxxx xxxx xxxx xxxx' }))),
    h('details', { style: 'margin-top:12px' }, h('summary', { class: 'muted small', style: 'cursor:pointer' }, 'Not Gmail? Change the mail server'),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('label', {}, 'Mail server', f('smtp_host')),
        h('label', { style: 'flex: 0 1 120px' }, 'Port', f('smtp_port', { type: 'number' }))))),
  h('div', { class: 'actions' },
    h('button', { type: 'submit' }, 'Save'),
    h('button', { type: 'button', class: 'secondary', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Sending...';
      try { await api('/settings/email/test', { method: 'POST' }); toast('Test email sent. Check the inbox (and spam).'); }
      catch (err) { toast(err.message, 'err'); }
      b.disabled = false; b.textContent = 'Send a test now';
    } }, 'Send a test now')),
  h('p', { class: 'muted small' }, 'Save first, then send a test. The email lists parts to reorder and everything that moved in the last 24 hours. It is sent by the main PC, so that PC must be on.'));
  render(pageHead('Daily email', 'A short stock report in your inbox every morning.'), form);
}

// ---------- router ----------
async function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  const parts = (path || '/').split('/').filter(Boolean);
  const nav = { settings: 'settings', '': 'search', in: 'in', out: 'out', shelves: 'shelves', shelf: 'shelves', counts: 'counts', count: 'counts', history: 'history' }[parts[0] || ''];
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active',
    a.dataset.nav === nav || (parts[0] === 'part' && parts[1] === 'new' && a.dataset.nav === 'new')));
  try {
    if (!META) await loadMeta();
    if (!parts.length) return await viewSearch();
    switch (parts[0]) {
      case 'part':
        if (parts[1] === 'new') return await viewPartForm(null);
        if (parts[2] === 'edit') return await viewPartForm(parts[1]);
        return await viewPart(parts[1]);
      case 'in': return viewStock('in', params);
      case 'out': return viewStock('out', params);
      case 'move': return viewStock('move', params);
      case 'shelves': return await viewShelves();
      case 'shelf': return await viewShelf(parts[1]);
      case 'counts': return await viewCounts();
      case 'count': return await viewCount(parts[1]);
      case 'history': return await viewHistory();
      case 'settings': return await viewSettings();
      default: render(h('div', { class: 'card empty' }, 'Page not found.'));
    }
  } catch (err) {
    render(h('div', { class: 'card empty' }, 'Could not load: ' + err.message));
  }
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });
route();
