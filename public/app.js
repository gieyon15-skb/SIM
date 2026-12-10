'use strict';
/* Parts Inventory front end. Plain JavaScript, no build step. */

// ---------- tiny helpers ----------
const $view = document.getElementById('view');
let META = null;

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

const fmtMoney = (v) => (v === null || v === undefined || v === '' ? '' : 'EC$' + Number(v).toFixed(2));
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
function shelfPills(shelves) {
  if (!shelves || !shelves.length) return h('span', { class: 'pill zero' }, 'none');
  return shelves.map((s) => h('span', { class: 'pill' }, `${s.location}: ${s.qty}`));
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
    }, h('strong', {}, p.part_code), ' ', p.name, ' ', h('span', { class: 'muted small' }, `(${p.qty} in stock)`))));
    list.hidden = !results.length;
  }
  function choose(p) {
    picked = p;
    input.value = `${p.part_code} - ${p.name}`;
    results = []; render();
    shown.replaceChildren(h('span', {}, 'In stock: '), shelfPills(p.shelves));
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
      h('th', { class: 'num hide-sm' }, 'Price'), h('th', { class: 'num' }, 'Qty'), h('th', {}, 'Shelves'))),
    h('tbody', {}, parts.map((p) => h('tr', { class: 'click', onclick: () => { location.hash = '#/part/' + p.part_id; } },
      h('td', {}, h('strong', {}, p.part_code)),
      h('td', {}, p.name, p.category ? h('div', { class: 'muted small' }, p.category) : null),
      h('td', { class: 'hide-sm small' }, p.fitments.map(fitText).join(', ')),
      h('td', { class: 'num hide-sm' }, fmtMoney(p.sell_price)),
      h('td', { class: 'num' }, qtyPill(p)),
      h('td', {}, shelfPills(p.shelves)))))));
}

// ---------- views ----------
const searchState = { q: '', make_id: '', model_id: '', year: '', in_stock: false };

async function viewSearch() {
  const results = h('div', {}, h('div', { class: 'empty' }, 'Loading...'));
  const reorder = h('div');
  const makeSel = h('select', { name: 'make_id' }, h('option', { value: '' }, 'Any make'),
    META.makes.map((m) => h('option', { value: m.make_id, selected: String(m.make_id) === searchState.make_id }, m.name)));
  const modelSel = h('select', { name: 'model_id' });
  function fillModels() {
    const models = META.models.filter((m) => String(m.make_id) === makeSel.value);
    modelSel.replaceChildren(h('option', { value: '' }, makeSel.value ? 'Any model' : 'Pick a make first'),
      models.map((m) => h('option', { value: m.model_id, selected: String(m.model_id) === searchState.model_id }, m.name)));
    modelSel.disabled = !makeSel.value;
  }
  fillModels();
  const qInput = h('input', { type: 'search', name: 'q', value: searchState.q, placeholder: 'Code or name', autofocus: true });
  const yearInput = h('input', { type: 'number', name: 'year', min: 1950, max: 2100, value: searchState.year, placeholder: 'e.g. 2012' });
  const inStock = h('input', { type: 'checkbox', name: 'in_stock', checked: searchState.in_stock });

  let timer;
  async function run() {
    searchState.q = qInput.value.trim();
    searchState.make_id = makeSel.value;
    searchState.model_id = makeSel.value ? modelSel.value : '';
    searchState.year = makeSel.value ? yearInput.value : '';
    searchState.in_stock = inStock.checked;
    yearInput.disabled = !makeSel.value;
    try {
      const parts = await api('/parts' + qs({ ...searchState, in_stock: searchState.in_stock ? 1 : '' }));
      results.replaceChildren(
        h('p', { class: 'muted small' }, `${parts.length} part${parts.length === 1 ? '' : 's'}`),
        partsTable(parts, { emptyText: META.makes.length || searchState.q ? 'No parts match.' : 'No parts yet. Add one with "+ New part".' }));
    } catch (e) { toast(e.message, 'err'); }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(run, 200); };
  qInput.addEventListener('input', later);
  yearInput.addEventListener('input', later);
  makeSel.addEventListener('change', () => { searchState.model_id = ''; fillModels(); run(); });
  modelSel.addEventListener('change', run);
  inStock.addEventListener('change', run);

  $view.replaceChildren(
    h('h1', {}, 'Find a part'),
    h('div', { class: 'card' }, h('div', { class: 'row' },
      h('label', {}, 'Search', qInput),
      h('label', {}, 'Make', makeSel),
      h('label', {}, 'Model (optional)', modelSel),
      h('label', { style: 'flex: 0 1 120px' }, 'Year (optional)', yearInput),
      h('label', { class: 'check', style: 'flex: 0 0 auto; padding-bottom: 8px' }, inStock, 'In stock only'))),
    reorder,
    results);
  run();

  // Parts at or below their reorder level.
  api('/parts?low=1').then((low) => {
    if (!low.length) return;
    reorder.replaceChildren(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0' }, `Parts to reorder (${low.length})`),
      h('div', {}, low.map((p) => h('a', { href: '#/part/' + p.part_id, class: 'pill low', style: 'text-decoration:none' },
        `${p.part_code} ${p.name}: ${p.qty} left (reorder at ${p.reorder_level})`)))));
  }).catch(() => {});
}

async function viewPart(id) {
  const p = await api('/parts/' + id);
  const moves = await api('/movements' + qs({ part_id: id, limit: 50 }));
  $view.replaceChildren(
    h('h1', {}, `${p.part_code} - ${p.name}`, !p.active ? h('span', { class: 'pill zero' }, 'inactive') : null),
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'align-items:flex-start; gap:30px' },
        h('div', {}, h('div', { class: 'muted small' }, 'In stock'), h('div', { class: 'qty-big' }, p.qty)),
        h('div', {}, h('div', { class: 'muted small' }, 'By shelf'), shelfPills(p.shelves)),
        h('div', {}, h('div', { class: 'muted small' }, 'Sell price (tax incl.)'), fmtMoney(p.sell_price) || '-'),
        h('div', {}, h('div', { class: 'muted small' }, 'Cost'), fmtMoney(p.cost_price) || '-'),
        h('div', {}, h('div', { class: 'muted small' }, 'Reorder at'), p.reorder_level || '-')),
      h('div', { class: 'actions' },
        h('a', { class: 'btn', href: `#/in?part=${p.part_id}` }, 'Stock in'),
        h('a', { class: 'btn', href: `#/out?part=${p.part_id}` }, 'Stock out'),
        h('a', { class: 'btn secondary', href: `#/move?part=${p.part_id}` }, 'Move shelf'),
        h('a', { class: 'btn secondary', href: `#/part/${p.part_id}/edit` }, 'Edit'))),
    h('div', { class: 'card' },
      h('div', {}, h('span', { class: 'muted small' }, 'Fits: '), p.fitments.length ? p.fitments.map((f) => h('span', { class: 'pill' }, fitText(f))) : h('span', { class: 'muted' }, 'not set')),
      p.category ? h('div', {}, h('span', { class: 'muted small' }, 'Category: '), p.category) : null,
      p.preferred_supplier ? h('div', {}, h('span', { class: 'muted small' }, 'Supplier: '), p.preferred_supplier) : null,
      p.notes ? h('div', {}, h('span', { class: 'muted small' }, 'Notes: '), p.notes) : null),
    h('h2', {}, 'History'),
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
      showPart ? h('td', {}, h('a', { href: '#/part/' + m.part_id }, m.part_code), ' ', h('span', { class: 'small muted' }, m.part_name)) : null,
      h('td', {}, TYPE_LABEL[m.movement_type] || m.movement_type),
      h('td', {}, m.location),
      h('td', { class: 'num ' + (m.qty_change > 0 ? 'pos' : 'neg') }, (m.qty_change > 0 ? '+' : '') + m.qty_change),
      h('td', { class: 'small' }, [
        m.supplier ? `from ${m.supplier}` : null,
        m.unit_cost ? `@ ${fmtMoney(m.unit_cost)}` : null,
        m.reference, m.note,
        m.count_id ? `count #${m.count_id}` : null,
      ].filter(Boolean).join(' · ')))))));
}

async function viewPartForm(id) {
  const p = id ? await api('/parts/' + id) : { fitments: [], active: true, reorder_level: 0 };
  const fitWrap = h('div');
  function fitRow(f = {}) {
    const make = h('input', { list: 'dl-makes', placeholder: 'Make (e.g. Toyota)', value: f.make || '', 'data-k': 'make' });
    const model = h('input', { list: 'dl-models', placeholder: 'Model (optional)', value: f.model || '', 'data-k': 'model' });
    const row = h('div', { class: 'fit-row' }, make, model,
      h('input', { type: 'number', min: 1950, max: 2100, placeholder: 'Year from', value: f.year_from || '', 'data-k': 'year_from' }),
      h('input', { type: 'number', min: 1950, max: 2100, placeholder: 'Year to', value: f.year_to || '', 'data-k': 'year_to' }),
      h('button', { type: 'button', class: 'secondary small', onclick: () => row.remove(), title: 'Remove' }, 'Remove'));
    // Suggest models for the typed make.
    const update = () => {
      const mk = META.makes.find((m) => m.name.toLowerCase() === make.value.trim().toLowerCase());
      const names = mk ? META.models.filter((m) => m.make_id === mk.make_id).map((m) => m.name) : [];
      const id2 = 'dl-models-' + Math.random().toString(36).slice(2);
      row.querySelector('datalist')?.remove();
      row.append(datalist(id2, names));
      model.setAttribute('list', id2);
    };
    make.addEventListener('change', update);
    update();
    return row;
  }
  (p.fitments.length ? p.fitments : [{}]).forEach((f) => fitWrap.append(fitRow(f)));

  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    const d = formData(form);
    const body = {
      part_code: d.part_code, name: d.name, category: d.category, preferred_supplier: d.preferred_supplier,
      cost_price: d.cost_price, sell_price: d.sell_price, reorder_level: d.reorder_level, notes: d.notes,
      active: form.querySelector('[name=active]').checked,
      fitments: [...fitWrap.querySelectorAll('.fit-row')].map((r) => Object.fromEntries(
        [...r.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]))),
    };
    try {
      const saved = await api(id ? '/parts/' + id : '/parts', { method: id ? 'PUT' : 'POST', body });
      await loadMeta();
      toast(id ? 'Part saved' : 'Part added');
      location.hash = '#/part/' + saved.part_id;
    } catch (err) { toast(err.message, 'err'); }
  } },
    h('div', { class: 'row' },
      h('label', {}, 'Part code *', h('input', { name: 'part_code', required: true, value: p.part_code || '', autofocus: !id })),
      h('label', { style: 'flex: 2 1 260px' }, 'Name *', h('input', { name: 'name', required: true, value: p.name || '' }))),
    h('div', { class: 'row' },
      h('label', {}, 'Category', h('input', { name: 'category', list: 'dl-cats', value: p.category || '' })),
      h('label', {}, 'Supplier', h('input', { name: 'preferred_supplier', list: 'dl-sups', value: p.preferred_supplier || '' }))),
    h('div', { class: 'row' },
      h('label', {}, 'Cost price (EC$)', h('input', { name: 'cost_price', inputmode: 'decimal', value: p.cost_price || '', placeholder: '0.00' })),
      h('label', {}, 'Sell price, tax incl. (EC$)', h('input', { name: 'sell_price', inputmode: 'decimal', value: p.sell_price || '', placeholder: '0.00' })),
      h('label', {}, 'Reorder when at or below', h('input', { name: 'reorder_level', type: 'number', min: 0, value: p.reorder_level ?? 0 }))),
    h('h2', {}, 'Fits'),
    h('p', { class: 'muted small' }, 'Leave model or years blank if it fits all of them.'),
    fitWrap,
    h('button', { type: 'button', class: 'secondary small', onclick: () => fitWrap.append(fitRow()) }, '+ Add another vehicle'),
    h('label', { style: 'margin-top:12px' }, 'Notes', h('textarea', { name: 'notes' }, p.notes || '')),
    h('label', { class: 'check', style: 'margin-top:8px' }, h('input', { type: 'checkbox', name: 'active', checked: p.active }), 'Active (untick to hide a part you no longer stock)'),
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, id ? 'Save' : 'Add part'),
      h('a', { class: 'btn secondary', href: id ? '#/part/' + id : '#/' }, 'Cancel')),
    datalist('dl-makes', META.makes.map((m) => m.name)),
    datalist('dl-cats', META.categories.map((c) => c.name)),
    datalist('dl-sups', META.suppliers.map((s) => s.name)));

  $view.replaceChildren(h('h1', {}, id ? `Edit ${p.part_code}` : 'New part'), form);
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
      h('label', {}, 'Unit cost EC$ (optional)', h('input', { name: 'unit_cost', inputmode: 'decimal', placeholder: '0.00' })),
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
        if (kind === 'in') Object.assign(body, { supplier: d.supplier, unit_cost: d.unit_cost, reference: d.reference });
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
  h('div', { class: 'actions' }, h('button', { type: 'submit' }, titles[kind])));

  const recentWrap = h('div');
  async function recent() {
    const type = { in: 'in', out: 'out', move: 'transfer' }[kind];
    const all = await api('/movements?limit=100');
    recentWrap.replaceChildren(h('h2', {}, 'Recent'), movementsTable(all.filter((m) => m.movement_type === type).slice(0, 15)));
  }
  $view.replaceChildren(h('h1', {}, titles[kind]), form, recentWrap);
  recent();
}

async function viewShelves() {
  const shelves = await api('/shelves');
  $view.replaceChildren(h('h1', {}, 'Stock by shelf'),
    h('div', { class: 'grid-shelves' }, shelves.map((s) => h('a', { class: 'shelf', href: '#/shelf/' + s.location_id },
      h('div', { class: 'code' }, s.code),
      h('div', { class: 'muted small' }, `${s.part_count} part${s.part_count === 1 ? '' : 's'}, ${s.units} unit${s.units === 1 ? '' : 's'}`)))));
}

async function viewShelf(id) {
  const s = await api('/shelves/' + id);
  $view.replaceChildren(h('h1', {}, `Shelf ${s.code}`),
    h('p', {}, h('a', { href: '#/shelves' }, '← All shelves')),
    s.parts.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Code'), h('th', {}, 'Name'), h('th', { class: 'num' }, 'Price'), h('th', { class: 'num' }, 'Qty'))),
      h('tbody', {}, s.parts.map((p) => h('tr', { class: 'click', onclick: () => { location.hash = '#/part/' + p.part_id; } },
        h('td', {}, h('strong', {}, p.part_code)), h('td', {}, p.name),
        h('td', { class: 'num' }, fmtMoney(p.sell_price)), h('td', { class: 'num' }, p.qty))))))
      : h('div', { class: 'card empty' }, 'Nothing on this shelf.'));
}

async function viewCounts() {
  const counts = await api('/counts');
  const note = h('input', { name: 'note', placeholder: 'e.g. Opening count, or Aisle A recount' });
  $view.replaceChildren(
    h('h1', {}, 'Stock counts'),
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
        h('td', {}, h('strong', {}, l.part_code), ' ', l.part_name),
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

  $view.replaceChildren(
    h('h1', {}, `Count #${c.count_id}${c.note ? ': ' + c.note : ''}`),
    h('p', {}, h('a', { href: '#/counts' }, '← All counts'), ' · Started ', fmtDate(c.started_at),
      c.posted_at ? ` · Posted ${fmtDate(c.posted_at)}` : ''),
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
  $view.replaceChildren(h('h1', {}, 'Stock history'), h('p', { class: 'muted small' }, 'Last 200 movements, newest first.'), movementsTable(moves));
}

// ---------- router ----------
async function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  const parts = (path || '/').split('/').filter(Boolean);
  const nav = { '': 'search', in: 'in', out: 'out', shelves: 'shelves', shelf: 'shelves', counts: 'counts', count: 'counts', history: 'history' }[parts[0] || ''];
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
      default: $view.replaceChildren(h('div', { class: 'card empty' }, 'Page not found.'));
    }
  } catch (err) {
    $view.replaceChildren(h('div', { class: 'card empty' }, 'Could not load: ' + err.message));
  }
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });
route();
