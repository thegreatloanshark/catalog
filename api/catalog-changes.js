'use strict';
// POST /api/catalog-changes  { clerkToken, mode?, since?, days?, before? }
// Reads the Supabase change log (public.catalog_changes, filled by a trigger on catalog_products;
// see README → Catalog change log). Needs a Clerk session listed in catalog_clerk_access (see api/_lib/clerk-session.js). Read-only: never writes to Supabase.
//
//   mode "summary" (default, any signed-in account): net change per product since `since` (ISO time,
//     default 30 days), hiding "Not to include in catalog" rows the same way /api/catalog does.
//     -> { since, until, trackingSince, truncated, changes }
//   mode "log" (only accounts with can_view_changes): every logged edit, newest first, `days` back
//     (default 30, 0 = everything), 200 per page; pass `before` (the last entry's seq) for older ones.
//     -> { since, trackingSince, entries, next }
//   mode "pdf" (only accounts with can_view_changes): the log as a server-generated, edit-locked PDF, either
//     `days` back (0 = everything) or the exact entries `from`..`to` (to reproduce a report). -> application/pdf
//   mode "verify" (only accounts with can_view_changes): { report: "CL-<from>-<to>", fingerprint } checked against
//     Supabase. -> { valid, reportId, from, to, entries, chainOk, reason }
const { catalogSettings, catalogGet, sendJSON } = require('./_lib/catalog-supabase');
const { readBody, authenticate } = require('./_lib/catalog-access');
const { buildChangeLogPdf } = require('./_lib/change-log-pdf');

const COLUMNS = ['institutionName', 'code', 'grossNet', 'productType', 'variant', 'payoutTimeline', 'applicableCities',
  'conditions', 'distilledConditions', 'loginProcess', 'paymentType', 'topSlabLoanVal', 'payoutT1', 'payoutCapping',
  'clawback', 'catalogDirective'];
const IGNORE = new Set(['id', 'sourceRow', 'productGroup']); // row moves and derived values are not catalog changes
const EXCLUDED = /(?:not\s+to|do\s+not)\s+include\s+in\s+catalog/i;
const PAGE = 1000, MAX_ROWS = 20000, MAX_DAYS = 366, LOG_PAGE = 200, PDF_MAX = 5000;
const RAW = 'id,changed_at,op,product_id,changed_fields,old_row,new_row,prev_hash,row_hash';

const visible = row => !!row && !Object.values(row).some(v => typeof v === 'string' && EXCLUDED.test(v));
const pick = row => { const o = {}; if (row) COLUMNS.forEach(k => { if (row[k] !== undefined) o[k] = row[k] ?? ''; }); return o; };
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const label = row => ({ bank: row.institutionName || '', code: row.code || '', product: row.productType || '', variant: row.variant || '' });

async function trackingStart(s) {
  const first = await catalogGet(s, 'catalog_changes?select=changed_at&order=changed_at.asc&limit=1');
  return Array.isArray(first) && first[0] ? first[0].changed_at : null;
}

async function summary(s, body, now) {
  let since = new Date(typeof body.since === 'string' ? body.since : '');
  if (isNaN(since)) since = new Date(now - 30 * 864e5);
  const floor = new Date(now - MAX_DAYS * 864e5);
  if (since < floor) since = floor;
  if (since > now) since = now;

  const trackingSince = await trackingStart(s);
  const rows = [];
  for (;;) {
    const batch = await catalogGet(s, 'catalog_changes?select=changed_at,op,product_id,old_row,new_row' +
      `&changed_at=gt.${encodeURIComponent(since.toISOString())}&order=changed_at.asc,id.asc&limit=${PAGE}&offset=${rows.length}`);
    if (!Array.isArray(batch)) throw new Error('Invalid change log response');
    rows.push(...batch);
    if (batch.length < PAGE || rows.length >= MAX_ROWS) break;
  }

  // Collapse every log entry for a product into one net change: state before the window vs now.
  const byId = new Map();
  for (const r of rows) {
    let e = byId.get(r.product_id);
    if (!e) { e = { id: r.product_id, before: r.op === 'INSERT' ? null : r.old_row, after: null, at: r.changed_at }; byId.set(r.product_id, e); }
    e.after = r.op === 'DELETE' ? null : r.new_row;
    e.at = r.changed_at;
  }

  const changes = [];
  for (const e of byId.values()) {
    const was = visible(e.before) ? e.before : null, is = visible(e.after) ? e.after : null;
    if (!was && !is) continue;
    const base = { id: e.id, at: e.at, ...label(is || was) };
    if (!was) { changes.push({ ...base, type: 'added', after: pick(is) }); continue; }
    if (!is) { changes.push({ ...base, type: 'removed', before: pick(was) }); continue; }
    const fields = COLUMNS.filter(k => !IGNORE.has(k) && !same(was[k], is[k]));
    if (!fields.length) continue;
    const before = {}, after = {};
    fields.forEach(k => { before[k] = was[k] ?? ''; after[k] = is[k] ?? ''; });
    changes.push({ ...base, type: 'updated', fields, before, after });
  }
  changes.sort((a, b) => a.bank.localeCompare(b.bank) || a.product.localeCompare(b.product) || a.code.localeCompare(b.code));
  return { since: since.toISOString(), until: now.toISOString(), trackingSince, truncated: rows.length >= MAX_ROWS, changes };
}

async function log(s, body, now) {
  const days = Number.isFinite(+body.days) ? Math.max(0, Math.min(MAX_DAYS, Math.floor(+body.days))) : 30;
  const since = days ? new Date(now - days * 864e5) : null;
  const before = Number.isSafeInteger(+body.before) && +body.before > 0 ? +body.before : null;

  const trackingSince = await trackingStart(s);
  let path = `catalog_changes?select=id,changed_at,op,product_id,changed_fields,old_row,new_row&order=id.desc&limit=${LOG_PAGE + 1}`;
  if (since) path += `&changed_at=gt.${encodeURIComponent(since.toISOString())}`;
  if (before) path += `&id=lt.${before}`;
  const rows = await catalogGet(s, path);
  if (!Array.isArray(rows)) throw new Error('Invalid change log response');
  const page = rows.slice(0, LOG_PAGE);

  const entries = [];
  for (const r of page) {
    const ref = r.new_row || r.old_row || {};
    const type = r.op === 'INSERT' ? 'added' : r.op === 'DELETE' ? 'removed' : 'updated';
    const e = { seq: r.id, at: r.changed_at, type, product_id: r.product_id, ...label(ref), hidden: !visible(ref) };
    if (type === 'updated') {
      const fields = COLUMNS.filter(k => !IGNORE.has(k) && !same((r.old_row || {})[k], (r.new_row || {})[k]));
      if (!fields.length) continue; // only derived columns moved
      e.fields = fields.map(k => ({ field: k, before: (r.old_row || {})[k] ?? '', after: (r.new_row || {})[k] ?? '' }));
      // A rename of the bank, product or code shows the old label too.
      const old = label(r.old_row || {});
      if (old.bank !== e.bank || old.code !== e.code || old.product !== e.product || old.variant !== e.variant) e.was = old;
    } else {
      e.row = pick(type === 'added' ? r.new_row : r.old_row);
    }
    entries.push(e);
  }
  return {
    since: since ? since.toISOString() : null, trackingSince, entries,
    next: rows.length > LOG_PAGE && page.length ? page[page.length - 1].id : null
  };
}

const wholeNumber = v => (Number.isSafeInteger(+v) && +v > 0 ? +v : null);
async function chainCheck(s) {
  const r = await catalogGet(s, 'rpc/verify_catalog_changes');
  const row = Array.isArray(r) ? r[0] : r;
  if (!row || typeof row.ok !== 'boolean') throw new Error('Invalid chain check response');
  return row;
}
async function rawEntries(s, filter) {
  const rows = [];
  for (;;) {
    const batch = await catalogGet(s, `catalog_changes?select=${RAW}${filter}&order=id.desc&limit=${PAGE}&offset=${rows.length}`);
    if (!Array.isArray(batch)) throw new Error('Invalid change log response');
    rows.push(...batch);
    if (batch.length < PAGE || rows.length >= PDF_MAX) break;
  }
  return rows.slice(0, PDF_MAX);
}

async function pdf(s, body, now, res) {
  const from = wholeNumber(body.from), to = wholeNumber(body.to);
  let since = null, filter;
  if (from && to && from <= to) filter = `&id=gte.${from}&id=lte.${to}`;
  else {
    const days = Number.isFinite(+body.days) ? Math.max(0, Math.min(MAX_DAYS, Math.floor(+body.days))) : 30;
    since = days ? new Date(now - days * 864e5) : null;
    filter = since ? `&changed_at=gt.${encodeURIComponent(since.toISOString())}` : '';
  }
  const [entries, chain] = await Promise.all([rawEntries(s, filter), chainCheck(s)]);
  const first = entries.length ? entries[entries.length - 1].id : null, last = entries.length ? entries[0].id : null;
  const reportId = entries.length ? `CL-${first}-${last}` : `CL-EMPTY-${chain.head_id || 0}`;
  const file = await buildChangeLogPdf({ reportId, from: first, to: last, since: since && since.toISOString(), generatedAt: now.toISOString(),
    entries, chain, fingerprint: entries.length ? entries[0].row_hash : chain.head_hash, regenerated: !!(from && to) });
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="catalog-change-log-${reportId}.pdf"`);
  res.setHeader('X-Report-Id', reportId);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(file);
}

async function verify(s, body) {
  const m = /^CL-(\d+)-(\d+)$/i.exec(String(body.report || '').trim());
  const fingerprint = String(body.fingerprint || '').trim().toLowerCase();
  if (!m || !/^[0-9a-f]{64}$/.test(fingerprint)) return { valid: false, reason: 'Enter the report ID (CL-…) and the full 64-character fingerprint printed on the PDF.' };
  const from = +m[1], to = +m[2];
  if (from > to) return { valid: false, reason: 'This report ID does not exist.' };
  const [rows, count, chain] = await Promise.all([
    catalogGet(s, `catalog_changes?select=id,row_hash&id=eq.${to}`),
    catalogGet(s, `catalog_changes?select=id&id=gte.${from}&id=lte.${to}&limit=${PDF_MAX + 1}`),
    chainCheck(s)]);
  const base = { reportId: `CL-${from}-${to}`, from, to, entries: Array.isArray(count) ? count.length : 0, chainOk: chain.ok };
  if (!Array.isArray(rows) || !rows[0]) return { ...base, valid: false, reason: 'No such report: the log has no entry with that number.' };
  if (!chain.ok) return { ...base, valid: false, reason: `The log in Supabase fails its own hash check at entry #${chain.first_bad_id}.` };
  if (rows[0].row_hash !== fingerprint) return { ...base, valid: false, reason: 'The fingerprint does not match the log. This copy is not genuine or was altered.' };
  return { ...base, valid: true };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJSON(res, 405, { error: 'Method not allowed' });
  }
  let body;
  try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: 'Invalid request.' }); }
  const s = catalogSettings();
  if (!s) return sendJSON(res, 503, { error: 'Catalog service is not configured.' });

  try {
    const access = await authenticate(s, body);
    if (!access) return sendJSON(res, 401, { error: 'Sign in first.' });
    if (!access.ok) return sendJSON(res, 401, { error: 'Sign-in expired or not allowed. Sign in again.' });
    const mode = ['log', 'pdf', 'verify'].includes(body.mode) ? body.mode : 'summary';
    if (mode !== 'summary' && !access.canViewChanges) return sendJSON(res, 403, { error: 'This account cannot open the change log.' });
    const now = new Date();
    if (mode === 'pdf') return await pdf(s, body, now, res);
    if (mode === 'verify') return sendJSON(res, 200, await verify(s, body));
    return sendJSON(res, 200, mode === 'log' ? await log(s, body, now) : await summary(s, body, now));
  } catch (e) {
    const msg = String(e && e.message || '');
    console.error('api/catalog-changes failed:', msg);
    if (/\b404\b/.test(msg)) return sendJSON(res, 503, { error: 'Change log is not set up yet.', setup: true });
    return sendJSON(res, 502, { error: 'Change log is temporarily unavailable.' });
  }
};
