'use strict';
// Sign-in check shared by the API endpoints. Clerk is the only sign-in: the body must carry { clerkToken },
// Clerk's short-lived session token, which clerk-session.js verifies and looks up in public.catalog_clerk_access.
// (The old shared ID/code login was removed; public.catalog_download_access is no longer read.)
// authenticate() returns { ok, canViewChanges } / { ok:false }, or null when the body has no token.
// Throws when Supabase or Clerk's key list cannot be reached.
const { checkClerkSession } = require('./clerk-session');

const FAIL_DELAY_MS = 700; // slows guessing; the endpoints have no other rate limit
const wait = ms => new Promise(r => setTimeout(r, ms));

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

async function authenticate(s, body) {
  if (!body || typeof body.clerkToken !== 'string' || !body.clerkToken) return null;
  const r = await checkClerkSession(s, body.clerkToken);
  if (!r.ok) await wait(FAIL_DELAY_MS);
  return r;
}

module.exports = { readBody, authenticate };
