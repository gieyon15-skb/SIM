'use strict';
const express = require('express');
const crypto = require('node:crypto');
const { tx } = require('./db');
const digest = require('./digest');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

// ---------- input helpers ----------
function str(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}
function int(v, name, { min, max, required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${name} is required`);
    return null;
  }
  const n = Number(v);
  if (!Number.isInteger(n)) throw bad(`${name} must be a whole number`);
  if (min !== undefined && n < min) throw bad(`${name} must be at least ${min}`);
  if (max !== undefined && n > max) throw bad(`${name} must be at most ${max}`);
  return n;
}
function money(v, name) {
  const s = str(v);
  if (s === null) return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) throw bad(`${name} must be an amount like 45.00`);
  return s;
}
function likePattern(q) {
  return '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

// Short code from a name: "Ball joint" -> BJ, "Radiator" -> RA.
function deriveCode(name, len = 3) {
  const words = String(name).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return 'X';
  if (words.length === 1) return words[0].slice(0, 2);
  return words.map((w) => w[0]).join('').slice(0, len);
}

// Make base unique in table.code by adding 2, 3, ... ('U' is kept for parts with no make).
async function uniqueCode(db, table, base) {
  for (let n = 1; ; n++) {
    const c = n === 1 ? base : `${base}${n}`;
    if (table === 'makes' && c === 'U') continue;
    const { rowCount } = await db.query(`SELECT 1 FROM ${table} WHERE code = $1`, [c]);
    if (!rowCount) return c;
  }
}

async function ensureMake(db, name) {
  const found = await db.query('SELECT make_id, code FROM makes WHERE name = $1', [name]);
  if (found.rows[0]) return found.rows[0];
  const code = await uniqueCode(db, 'makes', deriveCode(name, 2));
  const { rows } = await db.query(
    `INSERT INTO makes (name, code) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET name = makes.name RETURNING make_id, code`, [name, code]);
  return rows[0];
}

async function ensurePartType(db, name) {
  const found = await db.query('SELECT part_type_id, name, code FROM part_types WHERE name = $1', [name]);
  if (found.rows[0]) return found.rows[0];
  const code = await uniqueCode(db, 'part_types', deriveCode(name, 3));
  const { rows } = await db.query(
    `INSERT INTO part_types (name, code) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET name = part_types.name RETURNING part_type_id, name, code`, [name, code]);
  return rows[0];
}

// Next free local code for a type and make: AF-T-1, AF-T-2, ...
async function nextPartCode(db, typeCode, makeCode) {
  const prefix = `${typeCode}-${makeCode || 'U'}`.toUpperCase();
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [prefix]); // two PCs never get the same number
  const { rows } = await db.query(
    `SELECT COALESCE(MAX((regexp_match(part_code::text, '^' || $1 || '-([0-9]+)$', 'i'))[1]::int), 0) + 1 AS n
     FROM parts WHERE part_code ILIKE $1 || '-%'`, [prefix]);
  return `${prefix}-${rows[0].n}`;
}

// Find or create by case-insensitive name; returns the id.
async function upsertName(db, table, idCol, name, extra = {}) {
  const cols = ['name', ...Object.keys(extra)];
  const vals = [name, ...Object.values(extra)];
  const conflict = table === 'models' ? '(make_id, name)' : '(name)';
  const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await db.query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph})
     ON CONFLICT ${conflict} DO UPDATE SET name = ${table}.name
     RETURNING ${idCol}`, vals);
  return rows[0][idCol];
}

async function requirePart(db, partId) {
  const { rows } = await db.query('SELECT part_id, part_code, name, active FROM parts WHERE part_id = $1', [partId]);
  if (!rows[0]) throw new HttpError(404, 'Part not found');
  return rows[0];
}
async function requireLocation(db, locationId) {
  const { rows } = await db.query('SELECT location_id, code, active FROM locations WHERE location_id = $1', [locationId]);
  if (!rows[0]) throw new HttpError(404, 'Shelf not found');
  return rows[0];
}
async function shelfQty(db, partId, locationId) {
  const { rows } = await db.query(
    'SELECT qty FROM stock_levels WHERE part_id = $1 AND location_id = $2', [partId, locationId]);
  return rows[0] ? rows[0].qty : 0;
}

const PART_SELECT = `
  SELECT p.part_id, p.part_code, p.mfr_code, p.name, p.cost_price, p.sell_price, p.reorder_level,
         p.notes, p.active, c.name AS category, sup.name AS preferred_supplier,
         COALESCE(st.qty, 0) AS qty,
         COALESCE(st.shelves, '[]') AS shelves,
         COALESCE(ft.fitments, '[]') AS fitments
  FROM parts p
  LEFT JOIN categories c USING (category_id)
  LEFT JOIN suppliers sup ON sup.supplier_id = p.preferred_supplier_id
  LEFT JOIN LATERAL (
    SELECT SUM(s.qty)::int AS qty,
           json_agg(json_build_object('location_id', l.location_id, 'location', l.code, 'qty', s.qty)
                    ORDER BY l.code) AS shelves
    FROM stock_levels s JOIN locations l USING (location_id)
    WHERE s.part_id = p.part_id AND s.qty > 0) st ON true
  LEFT JOIN LATERAL (
    SELECT json_agg(json_build_object('make', mk.name, 'model', md.name,
                    'year_from', f.year_from, 'year_to', f.year_to)
                    ORDER BY mk.name, md.name NULLS FIRST, f.year_from NULLS FIRST) AS fitments
    FROM part_fitments f JOIN makes mk USING (make_id) LEFT JOIN models md USING (model_id)
    WHERE f.part_id = p.part_id) ft ON true`;

function buildApi(pool) {
  const r = express.Router();

  r.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  // Numbers for the home screen.
  r.get('/stats', async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT (SELECT count(*) FROM parts WHERE active)::int AS parts,
             (SELECT COALESCE(sum(qty), 0) FROM stock_levels)::int AS units,
             (SELECT count(*) FROM part_totals WHERE reorder_level > 0 AND qty <= reorder_level)::int AS to_reorder,
             (SELECT count(DISTINCT location_id) FROM stock_levels WHERE qty > 0)::int AS shelves_used,
             (SELECT count(*) FROM stock_movements WHERE occurred_at >= date_trunc('day', now()))::int AS moved_today,
             (SELECT count(*) FROM stock_counts WHERE posted_at IS NULL)::int AS open_counts`);
    res.json(rows[0]);
  });

  // Lists for drop-downs.
  r.get('/meta', async (_req, res) => {
    const [locations, makes, models, categories, suppliers, partTypes] = await Promise.all([
      pool.query('SELECT location_id, code, description FROM locations WHERE active ORDER BY code'),
      pool.query('SELECT make_id, name, code FROM makes ORDER BY name'),
      pool.query('SELECT model_id, make_id, name FROM models ORDER BY name'),
      pool.query('SELECT category_id, name FROM categories ORDER BY name'),
      pool.query('SELECT supplier_id, name FROM suppliers WHERE active ORDER BY name'),
      pool.query('SELECT part_type_id, name, code FROM part_types ORDER BY name'),
    ]);
    res.json({
      currency: 'XCD',
      locations: locations.rows, makes: makes.rows, models: models.rows,
      categories: categories.rows, suppliers: suppliers.rows, part_types: partTypes.rows,
    });
  });

  // ---------- parts ----------
  // Search: q (code or name), make_id, optional model_id and year, low=1 for reorder list.
  r.get('/parts', async (req, res) => {
    const q = str(req.query.q);
    let makeId = int(req.query.make_id, 'make_id');
    const modelId = int(req.query.model_id, 'model_id');
    const year = int(req.query.year, 'year', { min: 1950, max: 2100 });
    const inStock = req.query.in_stock === '1';
    const low = req.query.low === '1';
    const includeInactive = req.query.include_inactive === '1';
    const limit = int(req.query.limit, 'limit', { min: 1, max: 1000 }) || 200;
    // A model on its own is enough: its make comes with it.
    if (modelId && !makeId) {
      const m = await pool.query('SELECT make_id FROM models WHERE model_id = $1', [modelId]);
      if (!m.rows[0]) throw bad('Unknown model');
      makeId = m.rows[0].make_id;
    }
    if (year && !makeId) throw bad('Pick a make or model before filtering by year');

    const params = [];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [];
    if (!includeInactive) where.push('p.active');
    if (q) {
      // Every word must match the part itself or a vehicle it fits, so "hilux shock" works.
      for (const word of q.split(/\s+/).filter(Boolean).slice(0, 8)) {
        const pat = p(likePattern(word));
        where.push(`(p.part_code ILIKE ${pat} OR p.mfr_code ILIKE ${pat} OR p.name ILIKE ${pat} OR p.notes ILIKE ${pat}
          OR EXISTS (SELECT 1 FROM part_fitments f JOIN makes mk USING (make_id) LEFT JOIN models md USING (model_id)
                     WHERE f.part_id = p.part_id AND (mk.name ILIKE ${pat} OR md.name ILIKE ${pat})))`);
      }
    }
    if (makeId) {
      const conds = [`f.make_id = ${p(makeId)}`];
      if (modelId) conds.push(`(f.model_id IS NULL OR f.model_id = ${p(modelId)})`);
      if (year) {
        const y = p(year);
        conds.push(`(f.year_from IS NULL OR f.year_from <= ${y})`);
        conds.push(`(f.year_to IS NULL OR f.year_to >= ${y})`);
      }
      where.push(`EXISTS (SELECT 1 FROM part_fitments f WHERE f.part_id = p.part_id AND ${conds.join(' AND ')})`);
    }
    if (inStock) where.push('COALESCE(st.qty, 0) > 0');
    if (low) where.push('p.reorder_level > 0 AND COALESCE(st.qty, 0) <= p.reorder_level');

    const sql = `${PART_SELECT}
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY p.part_code LIMIT ${p(limit)}`;
    const { rows } = await pool.query(sql, params);
    res.json(rows);
  });

  // Preview of the code a new part would get (the real one is fixed when it is saved).
  r.get('/parts/next-code', async (req, res) => {
    const name = str(req.query.name);
    const make = str(req.query.make);
    if (!name) return res.json({ code: null });
    const result = await tx(pool, async (db) => {
      const t = await db.query('SELECT code FROM part_types WHERE name = $1', [name]);
      const m = make ? await db.query('SELECT code FROM makes WHERE name = $1', [make]) : { rows: [] };
      const typeCode = t.rows[0] ? t.rows[0].code : deriveCode(name, 3);
      const makeCode = m.rows[0] ? m.rows[0].code : (make ? deriveCode(make, 2) : null);
      return nextPartCode(db, typeCode, makeCode);
    });
    res.json({ code: result });
  });

  r.get('/parts/:id', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const { rows } = await pool.query(`${PART_SELECT} WHERE p.part_id = $1`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Part not found');
    res.json(rows[0]);
  });

  async function savePart(db, body, partId) {
    let code = str(body.part_code);
    const name = str(body.name);
    if (!name) throw bad('Part name is required');
    const mfrCode = str(body.mfr_code);
    const cost = money(body.cost_price, 'Cost price');
    const sell = money(body.sell_price, 'Sell price');
    const reorder = int(body.reorder_level, 'Reorder level', { min: 0 }) ?? 0;
    const notes = str(body.notes);
    const active = body.active === undefined ? true : Boolean(body.active);
    const catName = str(body.category);
    const supName = str(body.preferred_supplier);
    const categoryId = catName ? await upsertName(db, 'categories', 'category_id', catName) : null;
    const supplierId = supName ? await upsertName(db, 'suppliers', 'supplier_id', supName) : null;
    const type = await ensurePartType(db, name);

    const fitments = Array.isArray(body.fitments) ? body.fitments : [];
    const resolved = [];
    let firstMakeCode = null;
    for (const f of fitments) {
      const make = str(f.make);
      if (!make) continue; // blank rows from the form
      const model = str(f.model);
      const yf = int(f.year_from, 'Year from', { min: 1950, max: 2100 });
      const yt = int(f.year_to, 'Year to', { min: 1950, max: 2100 });
      if (yf && yt && yt < yf) throw bad(`Years for ${make} ${model || ''} are backwards`);
      const mk = await ensureMake(db, make);
      firstMakeCode = firstMakeCode || mk.code;
      const modelId = model ? await upsertName(db, 'models', 'model_id', model, { make_id: mk.make_id }) : null;
      resolved.push([mk.make_id, modelId, yf, yt]);
    }
    // No code typed in: build one from the part name and the first make, e.g. AF-T-3.
    if (!code) {
      if (partId) throw bad('Part code is required');
      code = await nextPartCode(db, type.code, firstMakeCode);
    }

    let id = partId;
    try {
      if (id) {
        const { rowCount } = await db.query(
          `UPDATE parts SET part_code=$1, name=$2, category_id=$3, cost_price=$4, sell_price=$5,
             reorder_level=$6, preferred_supplier_id=$7, notes=$8, active=$9, part_type_id=$10, mfr_code=$11
           WHERE part_id=$12`,
          [code, type.name, categoryId, cost, sell, reorder, supplierId, notes, active, type.part_type_id, mfrCode, id]);
        if (!rowCount) throw new HttpError(404, 'Part not found');
        await db.query('DELETE FROM part_fitments WHERE part_id = $1', [id]);
      } else {
        const { rows } = await db.query(
          `INSERT INTO parts (part_code, name, category_id, cost_price, sell_price, reorder_level,
             preferred_supplier_id, notes, active, part_type_id, mfr_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING part_id`,
          [code, type.name, categoryId, cost, sell, reorder, supplierId, notes, active, type.part_type_id, mfrCode]);
        id = rows[0].part_id;
      }
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, `Part code ${code} is already used`);
      throw err;
    }
    for (const [makeId, modelId, yf, yt] of resolved) {
      await db.query(
        `INSERT INTO part_fitments (part_id, make_id, model_id, year_from, year_to)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [id, makeId, modelId, yf, yt]);
    }
    return id;
  }

  r.post('/parts', async (req, res) => {
    const id = await tx(pool, (db) => savePart(db, req.body || {}, null));
    const { rows } = await pool.query(`${PART_SELECT} WHERE p.part_id = $1`, [id]);
    res.status(201).json(rows[0]);
  });

  r.put('/parts/:id', async (req, res) => {
    const partId = int(req.params.id, 'id', { required: true });
    const id = await tx(pool, (db) => savePart(db, req.body || {}, partId));
    const { rows } = await pool.query(`${PART_SELECT} WHERE p.part_id = $1`, [id]);
    res.json(rows[0]);
  });

  // Delete a part. A part with stock history can't be erased (the history must stay true),
  // so it is retired instead: hidden from lists and pickers, history kept, can be brought back.
  r.delete('/parts/:id', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const result = await tx(pool, async (db) => {
      const part = await requirePart(db, id);
      await db.query('SELECT 1 FROM parts WHERE part_id = $1 FOR UPDATE', [id]);
      const { rows } = await db.query(
        `SELECT (SELECT COALESCE(SUM(qty), 0) FROM stock_levels WHERE part_id = $1)::int AS qty,
                (SELECT count(*) FROM stock_movements WHERE part_id = $1)::int
                + (SELECT count(*) FROM stock_count_lines WHERE part_id = $1)::int AS history`, [id]);
      const { qty, history } = rows[0];
      if (qty > 0) {
        throw new HttpError(409, `${part.part_code} still has ${qty} in stock. Take it out or count it to 0 first.`);
      }
      if (history > 0) {
        await db.query('UPDATE parts SET active = false WHERE part_id = $1', [id]);
        return { deleted: false, retired: true };
      }
      await db.query('DELETE FROM part_suppliers WHERE part_id = $1', [id]);
      await db.query('DELETE FROM parts WHERE part_id = $1', [id]);
      return { deleted: true, retired: false };
    });
    res.json(result);
  });

  // Bring a retired part back.
  r.post('/parts/:id/restore', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const { rowCount } = await pool.query('UPDATE parts SET active = true WHERE part_id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Part not found');
    res.json({ ok: true });
  });

  // ---------- stock movements ----------
  function movementBase(body) {
    return {
      partId: int(body.part_id, 'Part', { required: true }),
      qty: int(body.qty, 'Quantity', { required: true, min: 1, max: 100000 }),
      note: str(body.note),
    };
  }

  async function insertMovement(db, m) {
    const { rows } = await db.query(
      `INSERT INTO stock_movements (part_id, location_id, qty_change, movement_type, transfer_id,
         unit_cost, supplier_id, reference, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING movement_id`,
      [m.partId, m.locationId, m.qtyChange, m.type, m.transferId || null,
        m.unitCost || null, m.supplierId || null, m.reference || null, m.note || null]);
    return rows[0].movement_id;
  }

  // Turn the database's no-negative-stock error into a clear message.
  async function withStockCheck(partId, locationId, qty, fn) {
    try {
      return await fn();
    } catch (err) {
      if (err.code === '23514' && /not enough stock/.test(err.message)) {
        const have = await shelfQty(pool, partId, locationId);
        const loc = await requireLocation(pool, locationId);
        throw new HttpError(409, `Not enough stock: only ${have} on shelf ${loc.code}, tried to take ${qty}`);
      }
      throw err;
    }
  }

  r.post('/stock/in', async (req, res) => {
    const b = req.body || {};
    const { partId, qty, note } = movementBase(b);
    const locationId = int(b.location_id, 'Shelf', { required: true });
    const unitCost = money(b.unit_cost, 'Unit cost');
    const reference = str(b.reference);
    const supName = str(b.supplier);
    const result = await tx(pool, async (db) => {
      await requirePart(db, partId);
      await requireLocation(db, locationId);
      const supplierId = supName ? await upsertName(db, 'suppliers', 'supplier_id', supName) : null;
      const movementId = await insertMovement(db,
        { partId, locationId, qtyChange: qty, type: 'in', unitCost, supplierId, reference, note });
      if (supplierId && unitCost) {
        await db.query(
          `INSERT INTO part_suppliers (part_id, supplier_id, last_cost) VALUES ($1,$2,$3)
           ON CONFLICT (part_id, supplier_id) DO UPDATE SET last_cost = EXCLUDED.last_cost`,
          [partId, supplierId, unitCost]);
      }
      return { movement_id: movementId, shelf_qty: await shelfQty(db, partId, locationId) };
    });
    res.status(201).json(result);
  });

  r.post('/stock/out', async (req, res) => {
    const b = req.body || {};
    const { partId, qty, note } = movementBase(b);
    const locationId = int(b.location_id, 'Shelf', { required: true });
    const result = await withStockCheck(partId, locationId, qty, () => tx(pool, async (db) => {
      await requirePart(db, partId);
      await requireLocation(db, locationId);
      const movementId = await insertMovement(db,
        { partId, locationId, qtyChange: -qty, type: 'out', note });
      return { movement_id: movementId, shelf_qty: await shelfQty(db, partId, locationId) };
    }));
    res.status(201).json(result);
  });

  // Move units from one shelf to another.
  r.post('/stock/transfer', async (req, res) => {
    const b = req.body || {};
    const { partId, qty, note } = movementBase(b);
    const fromId = int(b.from_location_id, 'From shelf', { required: true });
    const toId = int(b.to_location_id, 'To shelf', { required: true });
    if (fromId === toId) throw bad('Pick two different shelves');
    const transferId = crypto.randomUUID();
    const result = await withStockCheck(partId, fromId, qty, () => tx(pool, async (db) => {
      await requirePart(db, partId);
      await requireLocation(db, fromId);
      await requireLocation(db, toId);
      await insertMovement(db, { partId, locationId: fromId, qtyChange: -qty, type: 'transfer', transferId, note });
      await insertMovement(db, { partId, locationId: toId, qtyChange: qty, type: 'transfer', transferId, note });
      return {
        transfer_id: transferId,
        from_qty: await shelfQty(db, partId, fromId),
        to_qty: await shelfQty(db, partId, toId),
      };
    }));
    res.status(201).json(result);
  });

  r.get('/movements', async (req, res) => {
    const partId = int(req.query.part_id, 'part_id');
    const locationId = int(req.query.location_id, 'location_id');
    const limit = int(req.query.limit, 'limit', { min: 1, max: 1000 }) || 100;
    const params = [];
    const where = [];
    if (partId) { params.push(partId); where.push(`m.part_id = $${params.length}`); }
    if (locationId) { params.push(locationId); where.push(`m.location_id = $${params.length}`); }
    params.push(limit);
    const { rows } = await pool.query(
      `SELECT m.movement_id, m.occurred_at, m.movement_type, m.qty_change, m.unit_cost,
              m.reference, m.note, m.count_id, m.transfer_id,
              p.part_id, p.part_code, p.name AS part_name, l.code AS location, s.name AS supplier
       FROM stock_movements m
       JOIN parts p USING (part_id) JOIN locations l USING (location_id)
       LEFT JOIN suppliers s ON s.supplier_id = m.supplier_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY m.movement_id DESC LIMIT $${params.length}`, params);
    res.json(rows);
  });

  // ---------- stock by shelf ----------
  r.get('/shelves', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT l.location_id, l.code, l.description,
              COUNT(s.part_id) FILTER (WHERE s.qty > 0)::int AS part_count,
              COALESCE(SUM(s.qty), 0)::int AS units
       FROM locations l LEFT JOIN stock_levels s USING (location_id)
       WHERE l.active GROUP BY l.location_id ORDER BY l.code`);
    res.json(rows);
  });

  r.get('/shelves/:id', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const loc = await requireLocation(pool, id);
    const { rows } = await pool.query(
      `SELECT p.part_id, p.part_code, p.name, p.sell_price, s.qty
       FROM stock_levels s JOIN parts p USING (part_id)
       WHERE s.location_id = $1 AND s.qty > 0 ORDER BY p.part_code`, [id]);
    res.json({ location_id: loc.location_id, code: loc.code, parts: rows });
  });

  // ---------- stock counts ----------
  r.get('/counts', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT c.count_id, c.started_at, c.posted_at, c.note,
              COUNT(l.part_id)::int AS line_count
       FROM stock_counts c LEFT JOIN stock_count_lines l USING (count_id)
       GROUP BY c.count_id ORDER BY c.count_id DESC LIMIT 100`);
    res.json(rows);
  });

  r.post('/counts', async (req, res) => {
    const note = str((req.body || {}).note);
    const { rows } = await pool.query(
      'INSERT INTO stock_counts (note) VALUES ($1) RETURNING count_id, started_at, posted_at, note', [note]);
    res.status(201).json(rows[0]);
  });

  async function getCount(db, id) {
    const { rows } = await db.query(
      'SELECT count_id, started_at, posted_at, note FROM stock_counts WHERE count_id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Count not found');
    return rows[0];
  }

  r.get('/counts/:id', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const count = await getCount(pool, id);
    const { rows } = await pool.query(
      `SELECT l.part_id, p.part_code, p.name AS part_name, l.location_id, loc.code AS location,
              l.counted_qty, COALESCE(s.qty, 0) AS system_qty,
              l.counted_qty - COALESCE(s.qty, 0) AS difference, l.counted_at
       FROM stock_count_lines l
       JOIN parts p USING (part_id) JOIN locations loc USING (location_id)
       LEFT JOIN stock_levels s ON s.part_id = l.part_id AND s.location_id = l.location_id
       WHERE l.count_id = $1 ORDER BY loc.code, p.part_code`, [id]);
    res.json({ ...count, lines: rows });
  });

  async function lockOpenCount(db, id) {
    const { rows } = await db.query(
      'SELECT posted_at FROM stock_counts WHERE count_id = $1 FOR SHARE', [id]);
    if (!rows[0]) throw new HttpError(404, 'Count not found');
    if (rows[0].posted_at) throw new HttpError(409, 'This count is already posted and cannot change');
  }

  // Record (or overwrite) what was counted for one part on one shelf.
  r.put('/counts/:id/lines', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const b = req.body || {};
    const partId = int(b.part_id, 'Part', { required: true });
    const locationId = int(b.location_id, 'Shelf', { required: true });
    const counted = int(b.counted_qty, 'Counted quantity', { required: true, min: 0, max: 100000 });
    await tx(pool, async (db) => {
      await lockOpenCount(db, id);
      await requirePart(db, partId);
      await requireLocation(db, locationId);
      await db.query(
        `INSERT INTO stock_count_lines (count_id, part_id, location_id, counted_qty)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (count_id, part_id, location_id)
         DO UPDATE SET counted_qty = EXCLUDED.counted_qty, counted_at = now()`,
        [id, partId, locationId, counted]);
    });
    res.json({ ok: true });
  });

  r.delete('/counts/:id/lines/:partId/:locationId', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const partId = int(req.params.partId, 'part', { required: true });
    const locationId = int(req.params.locationId, 'shelf', { required: true });
    await tx(pool, async (db) => {
      await lockOpenCount(db, id);
      await db.query('DELETE FROM stock_count_lines WHERE count_id=$1 AND part_id=$2 AND location_id=$3',
        [id, partId, locationId]);
    });
    res.json({ ok: true });
  });

  // Post: set stock on each counted part+shelf to the counted number.
  r.post('/counts/:id/post', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    const changed = await tx(pool, async (db) => {
      await getCount(db, id);
      try {
        const { rows } = await db.query('SELECT post_stock_count($1) AS n', [id]);
        return rows[0].n;
      } catch (err) {
        if (/already posted/.test(err.message)) throw new HttpError(409, 'This count is already posted');
        if (err.code === '23514') throw new HttpError(409, 'Stock moved while posting. Check the count and try again.');
        throw err;
      }
    });
    res.json({ ok: true, movements: changed });
  });

  // Throw away an unposted count.
  r.delete('/counts/:id', async (req, res) => {
    const id = int(req.params.id, 'id', { required: true });
    await tx(pool, async (db) => {
      await lockOpenCount(db, id);
      await db.query('DELETE FROM stock_counts WHERE count_id = $1', [id]);
    });
    res.json({ ok: true });
  });

  // ---------- daily email settings ----------
  r.get('/settings/email', async (_req, res) => {
    res.json(digest.publicSettings(await digest.getSettings(pool)));
  });

  r.put('/settings/email', async (req, res) => {
    const b = req.body || {};
    const time = str(b.email_time) || '07:00';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Time must look like 07:00');
    const port = int(b.smtp_port, 'Port', { min: 1, max: 65535 }) || 465;
    const to = str(b.email_to) || '';
    if (to && !to.split(/[,;\s]+/).filter(Boolean).every((a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a))) {
      throw bad('One of the email addresses does not look right');
    }
    const values = {
      email_enabled: b.email_enabled ? 'true' : 'false', email_to: to, email_time: time,
      smtp_host: str(b.smtp_host) || 'smtp.gmail.com', smtp_port: String(port), smtp_user: str(b.smtp_user) || '',
    };
    if (str(b.smtp_pass)) values.smtp_pass = str(b.smtp_pass); // blank = keep the saved one
    await digest.saveSettings(pool, values);
    res.json(digest.publicSettings(await digest.getSettings(pool)));
  });

  r.post('/settings/email/test', async (_req, res) => {
    try {
      await digest.sendDigest(pool);
    } catch (err) {
      const hint = /Invalid login|535|Username and Password/i.test(err.message)
        ? ' Gmail refused the sign-in: use an App Password, not your normal password.' : '';
      throw new HttpError(400, 'Could not send: ' + err.message + hint);
    }
    res.json({ ok: true });
  });

  r.use((_req, _res, next) => next(new HttpError(404, 'Not found')));

  // JSON errors.
  r.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Server error: ' + err.message : err.message });
  });

  return r;
}

module.exports = { buildApi, HttpError };
