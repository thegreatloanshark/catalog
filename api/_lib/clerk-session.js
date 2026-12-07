'use strict';
// Server-side check of a Clerk session token (the short-lived JWT from Clerk.session.getToken()).
// Verifies the RS256 signature against the instance's public keys (JWKS), the issuer, the expiry and the
// origin (azp), then looks the user up in public.catalog_clerk_access. No Clerk secret key is needed.
// Returns { ok:true, canViewChanges, userId } or { ok:false }. Throws when Supabase cannot be reached.
const crypto = require('crypto');
const { catalogGet } = require('./catalog-supabase');

const CLERK_ISSUER = 'https://superb-drake-706.clerk.accounts.dev';
const JWKS_URL = CLERK_ISSUER + '/.well-known/jwks.json';
const ALLOWED_ORIGIN = /^(https:\/\/nbloans-catalog[a-z0-9-]*\.vercel\.app|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?)$/;
const LEEWAY_S = 10;
const KEYS_TTL_MS = 60 * 60 * 1000;

let keyCache = { at: 0, keys: new Map() };

async function loadKeys(force) {
  if (!force && keyCache.keys.size && Date.now() - keyCache.at < KEYS_TTL_MS) return keyCache.keys;
  const r = await fetch(JWKS_URL, { cache: 'no-store' });
  if (!r.ok) throw new Error(`JWKS ${r.status}`);
  const j = await r.json();
  const keys = new Map();
  for (const jwk of (j && j.keys) || []) {
    if (jwk && jwk.kty === 'RSA' && jwk.kid) keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
  }
  keyCache = { at: Date.now(), keys };
  return keys;
}

const b64json = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

async function verifyClerkToken(token) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { return null; }
  if (!header || header.alg !== 'RS256' || !header.kid) return null;
  let keys = await loadKeys(false);
  if (!keys.has(header.kid)) keys = await loadKeys(true); // keys were rotated
  const key = keys.get(header.kid);
  if (!key) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== CLERK_ISSUER) return null;
  if (typeof claims.exp !== 'number' || claims.exp + LEEWAY_S < now) return null;
  if (typeof claims.nbf === 'number' && claims.nbf - LEEWAY_S > now) return null;
  if (claims.azp != null && !ALLOWED_ORIGIN.test(String(claims.azp))) return null;
  if (claims.sts === 'pending') return null;
  if (typeof claims.sub !== 'string' || !/^user_[A-Za-z0-9]+$/.test(claims.sub)) return null;
  return claims;
}

async function checkClerkSession(s, token) {
  const claims = await verifyClerkToken(token);
  if (!claims) return { ok: false };
  const rows = await catalogGet(s, 'catalog_clerk_access?select=can_view_changes&active=is.true&clerk_user_id=eq.' + encodeURIComponent(claims.sub));
  if (!Array.isArray(rows)) throw new Error('Invalid response');
  if (!rows.length) return { ok: false, notAllowed: true };
  return { ok: true, canViewChanges: rows[0].can_view_changes === true, userId: claims.sub };
}

module.exports = { checkClerkSession, verifyClerkToken, CLERK_ISSUER };
