'use strict';
// Server-side check of a download ID/code against public.catalog_download_access.
// The table stores only SHA-256 of "<id>:<code>" (the ID trimmed, the code as typed).
// Returns { ok, canViewChanges } or { ok:false }. Throws when Supabase cannot be reached.
const crypto = require('crypto');
const { catalogGet } = require('./catalog-supabase');

const MAX_FIELD = 200;
const FAIL_DELAY_MS = 700; // slows guessing; the endpoints have no other rate limit
const wait = ms => new Promise(r => setTimeout(r, ms));
const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest();

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

function credentialsFrom(body) {
  const id = body && typeof body.id === 'string' ? body.id.trim() : '';
  const code = body && typeof body.code === 'string' ? body.code : '';
  if (!id || !code || id.length > MAX_FIELD || code.length > MAX_FIELD) return null;
  return { id, code };
}

async function checkCredential(s, id, code) {
  const rows = await catalogGet(s, 'catalog_download_access?select=credential_sha256,can_view_changes&active=is.true');
  if (!Array.isArray(rows)) throw new Error('Invalid response');
  const given = sha256(`${id}:${code}`);
  let found = null;
  for (const row of rows) {
    const hex = String((row && row.credential_sha256) || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) continue;
    if (crypto.timingSafeEqual(given, Buffer.from(hex, 'hex'))) found = row;
  }
  if (!found) { await wait(FAIL_DELAY_MS); return { ok: false }; }
  return { ok: true, canViewChanges: found.can_view_changes === true };
}

module.exports = { readBody, credentialsFrom, checkCredential };
