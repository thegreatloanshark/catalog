'use strict';
// POST /api/download-auth  { id, code }  ->  200 { ok: true, canViewChanges } | 401 | 400 | 503
// Checks the PDF download ID/code against Supabase, server-side (see api/_lib/catalog-access.js).
// canViewChanges is true for IDs allowed to open the full change log. Read-only: never writes to Supabase.
const { catalogSettings, sendJSON } = require('./_lib/catalog-supabase');
const { readBody, credentialsFrom, checkCredential } = require('./_lib/catalog-access');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJSON(res, 405, { error: 'Method not allowed' });
  }
  let cred;
  try { cred = credentialsFrom(await readBody(req)); } catch { return sendJSON(res, 400, { error: 'Invalid request.' }); }
  if (!cred) return sendJSON(res, 400, { error: 'Enter both ID and code.' });
  const s = catalogSettings();
  if (!s) {
    console.error('api/download-auth: CATALOG_SUPABASE_URL / CATALOG_SUPABASE_SECRET_KEY not configured');
    return sendJSON(res, 503, { error: 'Download access is not configured.' });
  }
  let result;
  try { result = await checkCredential(s, cred.id, cred.code); } catch (e) {
    console.error('api/download-auth lookup failed:', e && e.message);
    return sendJSON(res, 503, { error: 'Unable to verify right now. Try again.' });
  }
  if (!result.ok) return sendJSON(res, 401, { error: 'Incorrect ID or code.' });
  return sendJSON(res, 200, { ok: true, canViewChanges: result.canViewChanges });
};
