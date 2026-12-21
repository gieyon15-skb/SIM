'use strict';
// Integration tests against a real PostgreSQL database.
// Uses TEST_DATABASE_URL (default postgres://sim:sim@localhost:5432/sim_test). ALL DATA IN IT IS WIPED.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPool } = require('../src/db');
const { migrate } = require('../src/migrate');
const { buildApp } = require('../src/app');

const url = process.env.TEST_DATABASE_URL || 'postgres://sim:sim@localhost:5432/sim_test';
let pool, server, base;

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test.before(async () => {
  pool = createPool(url);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, () => {});
  server = buildApp(pool).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(async () => { server.close(); await pool.end(); });

const shelf = async (code) => (await call('GET', '/meta')).body.locations.find((l) => l.code === code).location_id;

test('twelve shelves A1 to D3 exist', async () => {
  const { body } = await call('GET', '/meta');
  assert.deepEqual(body.locations.map((l) => l.code),
    ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3', 'D1', 'D2', 'D3']);
});

test('parts, stock in, out, move, and no negative stock', async () => {
  const a1 = await shelf('A1');
  const b2 = await shelf('B2');
  const p = await call('POST', '/parts', {
    part_code: 'BP-1', name: 'Brake pads', sell_price: '99.50', reorder_level: 2,
    fitments: [{ make: 'Toyota', model: 'Corolla', year_from: 2009, year_to: 2013 }] });
  assert.equal(p.status, 201);
  const id = p.body.part_id;
  assert.equal((await call('POST', '/parts', { part_code: 'bp-1', name: 'x' })).status, 409);

  assert.equal((await call('POST', '/stock/in', { part_id: id, location_id: a1, qty: 3, supplier: 'Island Auto', unit_cost: '60' })).body.shelf_qty, 3);
  const over = await call('POST', '/stock/out', { part_id: id, location_id: a1, qty: 4 });
  assert.equal(over.status, 409);
  assert.match(over.body.error, /only 3 on shelf A1/);
  assert.equal((await call('POST', '/stock/out', { part_id: id, location_id: a1, qty: 1, note: 'walk-in' })).body.shelf_qty, 2);
  const mv = await call('POST', '/stock/transfer', { part_id: id, from_location_id: a1, to_location_id: b2, qty: 2 });
  assert.deepEqual([mv.body.from_qty, mv.body.to_qty], [0, 2]);
  assert.equal((await call('POST', '/stock/transfer', { part_id: id, from_location_id: a1, to_location_id: b2, qty: 1 })).status, 409);
  assert.equal((await call('POST', '/stock/out', { part_id: id, location_id: a1, qty: 0 })).status, 400);

  const part = (await call('GET', `/parts/${id}`)).body;
  assert.equal(part.qty, 2);
  assert.deepEqual(part.shelves.map((s) => [s.location, s.qty]), [['B2', 2]]);
  assert.equal((await call('GET', `/movements?part_id=${id}`)).body.length, 4);
});

test('search by make with optional model and year', async () => {
  await call('POST', '/parts', { part_code: 'OF-1', name: 'Oil filter',
    fitments: [{ make: 'Honda' }, { make: 'toyota', model: 'Yaris', year_from: 2015 }] });
  const meta = (await call('GET', '/meta')).body;
  assert.equal(meta.makes.filter((m) => /toyota/i.test(m.name)).length, 1, 'make names are matched without case');
  const toyota = meta.makes.find((m) => m.name === 'Toyota').make_id;
  const corolla = meta.models.find((m) => m.name === 'Corolla').model_id;
  const codes = async (q) => (await call('GET', '/parts' + q)).body.map((p) => p.part_code);
  assert.deepEqual(await codes(`?make_id=${toyota}`), ['BP-1', 'OF-1']);
  assert.deepEqual(await codes(`?make_id=${toyota}&model_id=${corolla}`), ['BP-1']);
  assert.deepEqual(await codes(`?make_id=${toyota}&year=2014`), []);
  assert.deepEqual(await codes(`?make_id=${toyota}&year=2016`), ['OF-1']);
  assert.deepEqual(await codes('?q=filter'), ['OF-1']);
  assert.deepEqual(await codes('?in_stock=1'), ['BP-1']);
  assert.deepEqual(await codes('?low=1'), ['BP-1']);
  assert.equal((await call('GET', '/parts?year=2010')).status, 400);
  // Model on its own, and words that name the vehicle.
  assert.deepEqual(await codes(`?model_id=${corolla}`), ['BP-1']);
  assert.deepEqual(await codes(`?model_id=${corolla}&year=2010`), ['BP-1']);
  assert.deepEqual(await codes(`?model_id=${corolla}&year=2020`), []);
  assert.deepEqual(await codes('?q=corolla'), ['BP-1']);
  assert.deepEqual(await codes('?q=yaris%20filter'), ['OF-1']);
  assert.deepEqual(await codes('?q=honda'), ['OF-1']);
});

test('count session sets stock to what was counted', async () => {
  const b2 = await shelf('B2');
  const c3 = await shelf('C3');
  const parts = (await call('GET', '/parts')).body;
  const bp = parts.find((p) => p.part_code === 'BP-1').part_id;
  const of = parts.find((p) => p.part_code === 'OF-1').part_id;
  const c = (await call('POST', '/counts', { note: 'Opening' })).body;
  await call('PUT', `/counts/${c.count_id}/lines`, { part_id: bp, location_id: b2, counted_qty: 5 });
  await call('PUT', `/counts/${c.count_id}/lines`, { part_id: of, location_id: c3, counted_qty: 9 });
  await call('PUT', `/counts/${c.count_id}/lines`, { part_id: of, location_id: c3, counted_qty: 8 }); // recount replaces
  const view = (await call('GET', `/counts/${c.count_id}`)).body;
  assert.deepEqual(view.lines.map((l) => [l.location, l.counted_qty, l.difference]), [['B2', 5, 3], ['C3', 8, 8]]);
  assert.equal((await call('POST', `/counts/${c.count_id}/post`)).body.movements, 2);
  assert.equal((await call('POST', `/counts/${c.count_id}/post`)).status, 409);
  assert.equal((await call('PUT', `/counts/${c.count_id}/lines`, { part_id: bp, location_id: b2, counted_qty: 1 })).status, 409);
  assert.equal((await call('GET', `/parts/${bp}`)).body.qty, 5);
  assert.equal((await call('GET', `/parts/${of}`)).body.qty, 8);
  const drift = await pool.query('SELECT * FROM stock_level_drift');
  assert.equal(drift.rowCount, 0);
});

test('two PCs taking the last unit at once: only one succeeds', async () => {
  const d1 = await shelf('D1');
  const p = (await call('POST', '/parts', { part_code: 'LAST-1', name: 'Last one' })).body;
  await call('POST', '/stock/in', { part_id: p.part_id, location_id: d1, qty: 1 });
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    call('POST', '/stock/out', { part_id: p.part_id, location_id: d1, qty: 1 })));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 7);
  assert.equal((await call('GET', `/parts/${p.part_id}`)).body.qty, 0);
});

test('preset makes and part names, auto part codes, manufacturer code', async () => {
  const meta = (await call('GET', '/meta')).body;
  assert.equal(meta.makes.find((m) => m.name === 'Toyota').code, 'T');
  assert.ok(meta.part_types.find((t) => t.name === 'Air filter' && t.code === 'AF'));

  assert.equal((await call('GET', '/parts/next-code?name=Air%20filter&make=Toyota')).body.code, 'AF-T-1');
  const a = (await call('POST', '/parts', { name: 'air filter', mfr_code: '17801-0T020',
    fitments: [{ make: 'Toyota', model: 'Corolla', year_from: 2014, year_to: 2019 }] })).body;
  assert.equal(a.part_code, 'AF-T-1');
  assert.equal(a.name, 'Air filter', 'name follows the preset spelling');
  const b = (await call('POST', '/parts', { name: 'Air filter', fitments: [{ make: 'toyota', model: 'Hilux' }] })).body;
  assert.equal(b.part_code, 'AF-T-2');
  assert.equal((await call('POST', '/parts', { name: 'Air filter' })).body.part_code, 'AF-U-1', 'no make = U');

  // A new name and a new make get their own codes.
  const c = (await call('POST', '/parts', { name: 'Door handle', fitments: [{ make: 'Tesla' }] })).body;
  assert.equal(c.part_code, 'DH-TE-1');
  const meta2 = (await call('GET', '/meta')).body;
  assert.ok(meta2.part_types.find((t) => t.name === 'Door handle'));

  // Parallel saves never get the same number.
  const many = await Promise.all(Array.from({ length: 5 }, () =>
    call('POST', '/parts', { name: 'Oil filter', fitments: [{ make: 'Nissan' }] })));
  assert.deepEqual(many.map((r) => r.body.part_code).sort(), ['OF-N-1', 'OF-N-2', 'OF-N-3', 'OF-N-4', 'OF-N-5']);

  // Search finds the manufacturer's number.
  assert.deepEqual((await call('GET', '/parts?q=0T020')).body.map((p) => p.part_code), ['AF-T-1']);
  // Editing keeps the code.
  const e = (await call('PUT', `/parts/${a.part_id}`, { ...a, part_code: a.part_code, notes: 'paper' })).body;
  assert.equal(e.part_code, 'AF-T-1');
});

test('delete a part: erased if never used, retired if it has history, blocked while in stock', async () => {
  const a1 = await shelf('A1');
  const fresh = (await call('POST', '/parts', { name: 'Wiper blade' })).body;
  assert.deepEqual((await call('DELETE', `/parts/${fresh.part_id}`)).body, { deleted: true, retired: false });
  assert.equal((await call('GET', `/parts/${fresh.part_id}`)).status, 404);

  const used = (await call('POST', '/parts', { name: 'Horn', fitments: [{ make: 'Kia' }] })).body;
  await call('POST', '/stock/in', { part_id: used.part_id, location_id: a1, qty: 2 });
  const blocked = await call('DELETE', `/parts/${used.part_id}`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /still has 2 in stock/);
  await call('POST', '/stock/out', { part_id: used.part_id, location_id: a1, qty: 2 });
  assert.deepEqual((await call('DELETE', `/parts/${used.part_id}`)).body, { deleted: false, retired: true });
  assert.equal((await call('GET', '/parts?q=Horn')).body.length, 0, 'retired parts are hidden');
  assert.equal((await call('GET', '/parts?q=Horn&include_inactive=1')).body.length, 1);
  assert.equal((await call('GET', `/movements?part_id=${used.part_id}`)).body.length, 2, 'history kept');
  await call('POST', `/parts/${used.part_id}/restore`);
  assert.equal((await call('GET', '/parts?q=Horn')).body.length, 1);
});

test('backup and restore round trip', async () => {
  const os = require('node:os');
  const path = require('node:path');
  const { backup } = require('../src/backup');
  const { restore } = require('../src/restore');
  const dir = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'simbk-'));
  const file = await backup(pool, dir);
  const before = (await pool.query('SELECT part_id, location_id, qty FROM stock_levels ORDER BY 1, 2')).rows;
  const parts = (await pool.query('SELECT count(*)::int AS n FROM parts')).rows[0].n;

  const url2 = url.replace(/\/[^/]+$/, '/sim_restore_test');
  await pool.query('DROP DATABASE IF EXISTS sim_restore_test');
  await pool.query('CREATE DATABASE sim_restore_test');
  const pool2 = createPool(url2);
  try {
    await restore(pool2, file);
    assert.deepEqual((await pool2.query('SELECT part_id, location_id, qty FROM stock_levels ORDER BY 1, 2')).rows, before);
    assert.equal((await pool2.query('SELECT count(*)::int AS n FROM parts')).rows[0].n, parts);
    assert.equal((await pool2.query('SELECT * FROM stock_level_drift')).rowCount, 0);
    // New rows get fresh ids after a restore.
    await pool2.query("INSERT INTO parts (part_code, name) VALUES ('NEW-1', 'after restore')");
    await assert.rejects(restore(pool2, file), /already has data/);
  } finally {
    await pool2.end();
    await pool.query('DROP DATABASE sim_restore_test');
  }
});

test('daily email settings, password hidden, digest sent over SMTP', async () => {
  const net = require('node:net');
  // Tiny fake SMTP server that records the message.
  let received = '';
  const smtp = net.createServer((sock) => {
    let inData = false;
    sock.write('220 test\r\n');
    sock.on('data', (buf) => {
      for (const line of buf.toString().split('\r\n')) {
        if (inData) { received += line + '\n'; if (line === '.') { inData = false; sock.write('250 ok\r\n'); } continue; }
        if (!line) continue;
        if (/^EHLO/i.test(line)) sock.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) { inData = true; sock.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  try {
    assert.equal((await call('PUT', '/settings/email', { email_to: 'not an email' })).status, 400);
    const saved = await call('PUT', '/settings/email', { email_enabled: true, email_to: 'boss@example.com', email_time: '07:30',
      smtp_host: '127.0.0.1', smtp_port: smtp.address().port, smtp_user: 'shop@example.com', smtp_pass: 'abcd efgh ijkl mnop' });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.smtp_pass, '', 'password never sent back');
    assert.equal(saved.body.smtp_pass_set, true);
    // Saving again with a blank password keeps it.
    await call('PUT', '/settings/email', { ...saved.body, smtp_pass: '' });
    assert.equal((await call('GET', '/settings/email')).body.smtp_pass_set, true);

    const sent = await call('POST', '/settings/email/test');
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.match(received, /Subject: Autos ETC stock: \d+ to reorder, \d+ moved/);
    assert.match(received, /boss@example\.com/);
  } finally {
    smtp.close();
  }
  const { backup } = require('../src/backup');
  const os = require('node:os');
  const zlib = require('node:zlib');
  const file = await backup(pool, require('node:fs').mkdtempSync(require('node:path').join(os.tmpdir(), 'simbk-')));
  const keys = JSON.parse(zlib.gunzipSync(require('node:fs').readFileSync(file))).tables.app_settings.map((r) => r.key);
  assert.ok(keys.includes('email_to') && !keys.includes('smtp_pass'), 'password kept out of backups');
});
