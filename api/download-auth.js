'use strict';
// POST /api/download-auth  { clerkToken }  ->  200 { ok: true, canViewChanges } | 401 | 400 | 503
// Verifies the Clerk session server-side (see api/_lib/catalog-access.js and clerk-session.js).
// canViewChanges is true for accounts allowed to open the full change log. Read-only: never writes to Supabase.
const { catalogSettings, sendJSON } = require('./_lib/catalog-supabase');
const { readBody, authenticate } = require('./_lib/catalog-access');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJSON(res, 405, { error: 'Method not allowed' });
  }
  let body;
  try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: 'Invalid request.' }); }
  const s = catalogSettings();
  if (!s) {
    console.error('api/download-auth: CATALOG_SUPABASE_URL / CATALOG_SUPABASE_SECRET_KEY not configured');
    return sendJSON(res, 503, { error: 'Download access is not configured.' });
  }
  let result;
  try { result = await authenticate(s, body); } catch (e) {
    console.error('api/download-auth lookup failed:', e && e.message);
    return sendJSON(res, 503, { error: 'Unable to verify right now. Try again.' });
  }
  if (!result) return sendJSON(res, 401, { error: 'Sign in first.' });
  if (!result.ok) return sendJSON(res, 401, { error: result.notAllowed ? 'This account has no catalog access.' : 'Sign-in expired. Sign in again.' });
  return sendJSON(res, 200, { ok: true, canViewChanges: result.canViewChanges });
};
