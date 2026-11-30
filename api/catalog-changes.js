'use strict';
// GET /api/catalog-changes?since=<ISO time>
// Net changes to the NoBroker catalog since a point in time, read from the Supabase change log
// (public.catalog_changes, filled by a trigger on catalog_products; see README → Catalog change log).
// Read-only: never writes to Supabase. Returns only columns the site already shows and treats
// "Not to include in catalog" rows the same way /api/catalog does.
const { catalogSettings, catalogGet, sendJSON } = require('./_lib/catalog-supabase');

const COLUMNS = ['institutionName', 'code', 'grossNet', 'productType', 'variant', 'payoutTimeline', 'applicableCities',
  'conditions', 'distilledConditions', 'loginProcess', 'paymentType', 'topSlabLoanVal', 'payoutT1', 'payoutCapping',
  'clawback', 'catalogDirective'];
const IGNORE = new Set(['id', 'sourceRow', 'productGroup']); // row moves and derived values are not catalog changes
const EXCLUDED = /(?:not\s+to|do\s+not)\s+include\s+in\s+catalog/i;
const PAGE = 1000, MAX_ROWS = 20000, MAX_DAYS = 366;

const visible = row => !!row && !Object.values(row).some(v => typeof v === 'string' && EXCLUDED.test(v));
const pick = row => { const o = {}; if (row) COLUMNS.forEach(k => { if (row[k] !== undefined) o[k] = row[k] ?? ''; }); return o; };
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

module.exports = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendJSON(res, 405, { error: 'Method not allowed' });
  }
  const s = catalogSettings();
  if (!s) return sendJSON(res, 503, { error: 'Catalog service is not configured.' });

  const now = new Date();
  const q = (req.query && req.query.since) || new URL(req.url, 'http://x').searchParams.get('since') || '';
  let since = new Date(q);
  if (!q || isNaN(since)) since = new Date(now - 30 * 864e5);
  const floor = new Date(now - MAX_DAYS * 864e5);
  if (since < floor) since = floor;
  if (since > now) since = now;

  try {
    const first = await catalogGet(s, 'catalog_changes?select=changed_at&order=changed_at.asc&limit=1');
    const trackingSince = Array.isArray(first) && first[0] ? first[0].changed_at : null;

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
      const ref = is || was;
      const base = { id: e.id, at: e.at, bank: ref.institutionName || '', code: ref.code || '', product: ref.productType || '', variant: ref.variant || '' };
      if (!was) { changes.push({ ...base, type: 'added', after: pick(is) }); continue; }
      if (!is) { changes.push({ ...base, type: 'removed', before: pick(was) }); continue; }
      const fields = COLUMNS.filter(k => !IGNORE.has(k) && !same(was[k], is[k]));
      if (!fields.length) continue;
      const before = {}, after = {};
      fields.forEach(k => { before[k] = was[k] ?? ''; after[k] = is[k] ?? ''; });
      changes.push({ ...base, type: 'updated', fields, before, after });
    }
    changes.sort((a, b) => a.bank.localeCompare(b.bank) || a.product.localeCompare(b.product) || a.code.localeCompare(b.code));

    return sendJSON(res, 200, { since: since.toISOString(), until: now.toISOString(), trackingSince, truncated: rows.length >= MAX_ROWS, changes });
  } catch (e) {
    const msg = String(e && e.message || '');
    console.error('api/catalog-changes failed:', msg);
    if (/\b404\b/.test(msg)) return sendJSON(res, 503, { error: 'Change log is not set up yet.', setup: true });
    return sendJSON(res, 502, { error: 'Change log is temporarily unavailable.' });
  }
};
