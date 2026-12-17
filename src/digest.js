'use strict';
// Daily email: parts to reorder and what moved in the last 24 hours.
const nodemailer = require('nodemailer');

const DEFAULTS = {
  email_enabled: 'false',
  email_to: '',
  email_time: '07:00',
  smtp_host: 'smtp.gmail.com',
  smtp_port: '465',
  smtp_user: '',
  smtp_pass: '',
  email_last_sent: '',
};
const SECRET = new Set(['smtp_pass']);

async function getSettings(db) {
  const { rows } = await db.query('SELECT key, value FROM app_settings');
  const s = { ...DEFAULTS };
  for (const r of rows) if (r.key in DEFAULTS) s[r.key] = r.value ?? '';
  return s;
}

async function saveSettings(db, values) {
  for (const [k, v] of Object.entries(values)) {
    if (!(k in DEFAULTS)) continue;
    await db.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, v == null ? '' : String(v)]);
  }
}

// Settings as the page may see them: the password is never sent back.
function publicSettings(s) {
  const out = {};
  for (const [k, v] of Object.entries(s)) out[k] = SECRET.has(k) ? '' : v;
  out.smtp_pass_set = Boolean(s.smtp_pass);
  return out;
}

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function buildDigest(db) {
  const low = (await db.query(
    `SELECT p.part_code, p.name, t.qty, p.reorder_level
     FROM part_totals t JOIN parts p USING (part_id)
     WHERE p.reorder_level > 0 AND t.qty <= p.reorder_level ORDER BY t.qty, p.part_code`)).rows;
  const moved = (await db.query(
    `SELECT m.movement_type, m.qty_change, m.note, p.part_code, p.name, l.code AS shelf, m.occurred_at
     FROM stock_movements m JOIN parts p USING (part_id) JOIN locations l USING (location_id)
     WHERE m.occurred_at > now() - interval '24 hours' ORDER BY m.movement_id`)).rows;
  const totals = (await db.query(
    `SELECT (SELECT count(*) FROM parts WHERE active)::int AS parts,
            (SELECT COALESCE(sum(qty),0) FROM stock_levels)::int AS units`)).rows[0];

  const label = { in: 'In', out: 'Out', count: 'Count', adjust: 'Adjust', transfer: 'Move' };
  const td = 'style="padding:6px 10px;border-bottom:1px solid #e5e9f0"';
  const lowRows = low.map((r) => `<tr><td ${td}><b>${esc(r.part_code)}</b></td><td ${td}>${esc(r.name)}</td><td ${td} align="right">${r.qty}</td><td ${td} align="right">${r.reorder_level}</td></tr>`).join('');
  const moveRows = moved.map((r) => `<tr><td ${td}>${label[r.movement_type] || r.movement_type}</td><td ${td}><b>${esc(r.part_code)}</b> ${esc(r.name)}</td><td ${td}>${esc(r.shelf)}</td><td ${td} align="right">${r.qty_change > 0 ? '+' : ''}${r.qty_change}</td><td ${td}>${esc(r.note)}</td></tr>`).join('');
  const th = 'style="text-align:left;padding:6px 10px;color:#64748b;font-size:12px"';
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;max-width:680px">
  <div style="background:#0d1a33;color:#fff;padding:14px 18px;border-radius:10px 10px 0 0;border-bottom:3px solid #f59e0b">
    <span style="font-weight:800;font-style:italic;letter-spacing:2px;font-size:20px">AUTOS <span style="color:#fbbf24">ETC</span></span>
    <span style="color:#cbd5e1;font-size:13px;margin-left:10px">Daily stock report</span></div>
  <div style="border:1px solid #e5e9f0;border-top:0;padding:16px 18px;border-radius:0 0 10px 10px">
  <p>${totals.parts} parts, ${totals.units} units in stock.</p>
  <h3 style="margin:18px 0 6px">Parts to reorder (${low.length})</h3>
  ${low.length ? `<table cellspacing="0" style="border-collapse:collapse;width:100%"><tr><th ${th}>Code</th><th ${th}>Part</th><th ${th}>Left</th><th ${th}>Reorder at</th></tr>${lowRows}</table>` : '<p style="color:#15803d">Nothing to reorder.</p>'}
  <h3 style="margin:22px 0 6px">Stock moved in the last 24 hours (${moved.length})</h3>
  ${moved.length ? `<table cellspacing="0" style="border-collapse:collapse;width:100%"><tr><th ${th}>Type</th><th ${th}>Part</th><th ${th}>Shelf</th><th ${th}>Qty</th><th ${th}>Note</th></tr>${moveRows}</table>` : '<p style="color:#64748b">No stock moved.</p>'}
  </div></div>`;
  const text = [`${totals.parts} parts, ${totals.units} units in stock.`, '', `Parts to reorder (${low.length}):`,
    ...low.map((r) => `  ${r.part_code} ${r.name}: ${r.qty} left (reorder at ${r.reorder_level})`), '',
    `Stock moved in the last 24 hours (${moved.length}):`,
    ...moved.map((r) => `  ${label[r.movement_type]} ${r.part_code} ${r.name} ${r.shelf} ${r.qty_change > 0 ? '+' : ''}${r.qty_change}${r.note ? ' - ' + r.note : ''}`)].join('\n');
  const subject = `Autos ETC stock: ${low.length} to reorder, ${moved.length} moved`;
  return { subject, html, text };
}

async function sendDigest(db, settings) {
  const s = settings || await getSettings(db);
  if (!s.email_to || !s.smtp_user || !s.smtp_pass) throw new Error('Fill in the email address, sending account and app password first');
  const port = Number(s.smtp_port) || 465;
  const transport = nodemailer.createTransport({
    host: s.smtp_host, port, secure: port === 465,
    auth: { user: s.smtp_user, pass: s.smtp_pass.replace(/\s+/g, '') },
    connectionTimeout: 15000,
  });
  const d = await buildDigest(db);
  await transport.sendMail({
    from: `"Autos ETC Inventory" <${s.smtp_user}>`,
    to: s.email_to.split(/[,;\s]+/).filter(Boolean).join(', '),
    subject: d.subject, text: d.text, html: d.html,
  });
}

// Checks once a minute; sends once a day after the chosen time (PC's local time).
function startScheduler(pool, log = console.log) {
  const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const s = await getSettings(pool);
      if (s.email_enabled !== 'true') return;
      const now = new Date();
      const [hh, mm] = (s.email_time || '07:00').split(':').map(Number);
      const today = localDate(now);
      if (s.email_last_sent === today || now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) return;
      await saveSettings(pool, { email_last_sent: today }); // set first so a failure doesn't resend every minute
      await sendDigest(pool, s);
      log(`Daily email sent to ${s.email_to}`);
    } catch (err) {
      log(`Daily email failed: ${err.message}`);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 60 * 1000);
  timer.unref();
  return timer;
}

module.exports = { getSettings, saveSettings, publicSettings, buildDigest, sendDigest, startScheduler };
