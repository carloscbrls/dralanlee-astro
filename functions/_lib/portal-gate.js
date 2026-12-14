/**
 * Edge gate for /portal.
 *
 * Reuses the existing Cloudflare Access email one-time-pin login
 * (team cc3po.cloudflareaccess.com, application "Dr. Lee Website Portal").
 * Access sits in front of dralanlee.com, www, and *.pages.dev. This module
 * is the backstop for any host Access does not intercept, including Netlify.
 * It fails closed: no valid Access JWT means no portal HTML and no API body.
 */

export const DEFAULT_TEAM_DOMAIN = "cc3po.cloudflareaccess.com";
export const DEFAULT_AUD = "63acc07381ed3e5e8d7d116892b76fbd77e1cad006c3f87ab7dc009ab1d2bee4";

const CERT_TTL_MS = 60 * 60 * 1000;
const certCache = new Map();

const DENY_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sign in required | Dr. Alan S. Lee, DDS</title>
</head>
<body>
  <h1>Sign in required</h1>
  <p>This practice portal is private. Staff sign in with their email at <a href="https://dralanlee.com/portal/">dralanlee.com/portal/</a>. Cloudflare Access emails a one-time code. No practice data is shown on this page.</p>
</body>
</html>`;

export function isPortalPath(pathname) {
  return pathname === "/portal" || pathname.startsWith("/portal/");
}

function teamDomainFrom(env) {
  const raw = String(env?.CF_ACCESS_TEAM_DOMAIN || "").trim().toLowerCase();
  if (/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(raw)) return raw;
  return DEFAULT_TEAM_DOMAIN;
}

function audiencesFrom(env) {
  const extra = String(env?.CF_ACCESS_AUD || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set([DEFAULT_AUD, ...extra])];
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(segment) {
  const text = new TextDecoder().decode(base64UrlToBytes(segment));
  return JSON.parse(text);
}

function readCookie(header, name) {
  if (!header) return "";
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    return decodeURIComponent(trimmed.slice(eq + 1));
  }
  return "";
}

export function readAccessToken(request) {
  const header = request.headers.get("Cf-Access-Jwt-Assertion");
  if (header) return header.trim();
  return readCookie(request.headers.get("cookie"), "CF_Authorization");
}

async function loadCerts(teamDomain, fetchCerts) {
  if (fetchCerts) return fetchCerts(teamDomain);
  const cached = certCache.get(teamDomain);
  if (cached && cached.expires > Date.now()) return cached.keys;
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) return null;
  const body = await response.json();
  const keys = Array.isArray(body.keys) ? body.keys : [];
  certCache.set(teamDomain, { expires: Date.now() + CERT_TTL_MS, keys });
  return keys;
}

function audienceMatches(aud, allowed) {
  const values = Array.isArray(aud) ? aud : [aud];
  return values.some((value) => allowed.includes(value));
}

export async function verifyAccessJwt(token, options) {
  if (!token || token.split(".").length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  let header;
  let payload;
  try {
    header = decodeJson(headerPart);
    payload = decodeJson(payloadPart);
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;
  const teamDomain = options.teamDomain || DEFAULT_TEAM_DOMAIN;
  if (payload.iss !== `https://${teamDomain}`) return null;
  if (!audienceMatches(payload.aud, options.audiences || [DEFAULT_AUD])) return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < now - 60) return null;
  if (typeof payload.nbf === "number" && payload.nbf > now + 60) return null;

  const keys = await loadCerts(teamDomain, options.fetchCerts);
  const jwk = (keys || []).find((key) => key.kid === header.kid);
  if (!jwk) return null;
  const keyData = { ...jwk };
  delete keyData.key_ops;
  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "jwk",
      keyData,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }
  const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  let signature;
  try {
    signature = base64UrlToBytes(signaturePart);
  } catch {
    return null;
  }
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signed);
  return valid ? payload : null;
}

export async function authenticate(request, env, deps = {}) {
  const token = readAccessToken(request);
  if (!token) return null;
  return verifyAccessJwt(token, {
    teamDomain: teamDomainFrom(env),
    audiences: audiencesFrom(env),
    fetchCerts: deps.fetchCerts,
  });
}

export function denyPortal() {
  return new Response(DENY_HTML, {
    status: 401,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function handlePortalRequest(context, deps = {}) {
  const url = new URL(context.request.url);
  if (!isPortalPath(url.pathname)) return context.next();
  const payload = await authenticate(context.request, context.env || {}, deps);
  if (!payload) return denyPortal();
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("cache-control", "private, no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
