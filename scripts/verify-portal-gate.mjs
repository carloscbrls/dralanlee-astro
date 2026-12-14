import { readFileSync } from "node:fs";
import { createSign, generateKeyPairSync } from "node:crypto";
import { onRequest as apiRequest } from "../functions/portal/api/[[path]].js";
import {
  DEFAULT_AUD,
  DEFAULT_TEAM_DOMAIN,
  handlePortalRequest,
} from "../functions/_lib/portal-gate.js";

const DASHBOARD_HTML = "<html><h1>Today's Patients</h1><p>Pending Treatment</p><p>overdue recare</p><p>OpenDental</p></html>";
const LEAKS = ["Today's Patients", "Pending Treatment", "overdue recare", "OpenDental"];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = publicKey.export({ format: "jwk" });
jwk.kid = "test-key";
jwk.alg = "RS256";
jwk.use = "sig";

function sign(payload, header = { alg: "RS256", kid: "test-key", typ: "JWT" }) {
  const headerPart = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(header)));
  const payloadPart = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = createSign("RSA-SHA256").update(`${headerPart}.${payloadPart}`).sign(privateKey);
  return `${headerPart}.${payloadPart}.${bytesToBase64Url(signature)}`;
}

function claims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: `https://${DEFAULT_TEAM_DOMAIN}`,
    aud: [DEFAULT_AUD],
    exp: now + 600,
    nbf: now - 10,
    email: "staff@example.com",
    type: "app",
    ...overrides,
  };
}

const deps = { fetchCerts: async () => [jwk] };

function portalContext(token, url = "https://dralanlee.com/portal/") {
  const headers = new Headers();
  if (token) headers.set("Cf-Access-Jwt-Assertion", token);
  let called = false;
  return {
    called: () => called,
    context: {
      request: new Request(url, { headers }),
      env: {},
      async next() {
        called = true;
        return new Response(DASHBOARD_HTML, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    },
  };
}

const loggedOut = portalContext(null);
const denied = await handlePortalRequest(loggedOut.context, deps);
const deniedBody = await denied.text();
assert(denied.status === 401, "logged-out portal must be 401");
assert(loggedOut.called() === false, "logged-out request must not render the portal");
assert(denied.headers.get("x-robots-tag") === "noindex, nofollow", "logged-out response needs noindex");
for (const leak of LEAKS) assert(!deniedBody.includes(leak), `logged-out body leaked ${leak}`);

const loggedInToken = sign(claims());
const loggedIn = portalContext(loggedInToken, "https://dralanlee.com/portal/guide/");
const allowed = await handlePortalRequest(loggedIn.context, deps);
const allowedBody = await allowed.text();
assert(allowed.status === 200, "valid Access JWT must reach the portal");
assert(loggedIn.called() === true, "valid JWT must call the page renderer");
assert(allowedBody.includes("Today's Patients"), "signed-in response should include the portal page");
assert(allowed.headers.get("x-robots-tag") === "noindex, nofollow", "portal responses stay noindex");
assert(allowed.headers.get("cache-control") === "private, no-store", "portal responses must not be shared-cached");

const wrongAud = portalContext(sign(claims({ aud: ["not-this-app"] })));
const wrongAudResponse = await handlePortalRequest(wrongAud.context, deps);
assert(wrongAudResponse.status === 401, "a JWT for another Access app must be rejected");
assert(wrongAud.called() === false, "wrong audience must not render the portal");

const expired = portalContext(sign(claims({ exp: Math.floor(Date.now() / 1000) - 120 })));
assert((await handlePortalRequest(expired.context, deps)).status === 401, "expired JWT must be rejected");

const noneAlg = `${bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "none", kid: "test-key" })))}.${bytesToBase64Url(new TextEncoder().encode(JSON.stringify(claims())))}.`;
const noneContext = portalContext(noneAlg);
assert((await handlePortalRequest(noneContext.context, deps)).status === 401, "alg none must be rejected");

const publicPage = portalContext(null, "https://dralanlee.com/");
const publicResponse = await handlePortalRequest(publicPage.context, deps);
assert(publicResponse.status === 200, "public pages stay public");
assert(publicPage.called() === true, "public pages skip the portal gate");

const cookieHeaders = new Headers({ cookie: `CF_Authorization=${loggedInToken}` });
let cookieCalled = false;
const cookieResponse = await handlePortalRequest({
  request: new Request("https://dralanlee-astro.pages.dev/portal", { headers: cookieHeaders }),
  env: {},
  async next() {
    cookieCalled = true;
    return new Response("ok", { status: 200 });
  },
}, deps);
assert(cookieResponse.status === 200 && cookieCalled, "CF_Authorization cookie must count as signed in");

const originalFetch = globalThis.fetch;
let fetchCalls = [];
globalThis.fetch = async (url, init) => {
  fetchCalls.push({ url: String(url), init });
  if (String(url).includes("lab-cases")) {
    return new Response("<html>secret</html>", { status: 200, headers: { "content-type": "text/html" } });
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

try {
  fetchCalls = [];
  const anonymousApi = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/dashboard"),
    env: { CF_ACCESS_CLIENT_ID: "id", CF_ACCESS_CLIENT_SECRET: "secret" },
    data: deps,
  });
  assert(anonymousApi.status === 401, "anonymous API call must be 401");
  assert(fetchCalls.length === 0, "anonymous API call must not reach upstream");

  fetchCalls = [];
  const unconfigured = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/dashboard", {
      headers: { "Cf-Access-Jwt-Assertion": loggedInToken },
    }),
    env: {},
    data: deps,
  });
  const unconfiguredBody = await unconfigured.json();
  assert(unconfigured.status === 401 && unconfiguredBody.error === "not_configured", "missing service token must not call upstream");
  assert(fetchCalls.length === 0, "unconfigured proxy must not fetch");

  fetchCalls = [];
  const missing = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/form-submissions", {
      headers: { "Cf-Access-Jwt-Assertion": loggedInToken },
    }),
    env: { CF_ACCESS_CLIENT_ID: "id", CF_ACCESS_CLIENT_SECRET: "secret" },
    data: deps,
  });
  assert(missing.status === 404, "unknown portal API paths are not proxied");
  assert(fetchCalls.length === 0, "unknown paths must not fetch");

  const search = "x".repeat(200);
  const proxied = await apiRequest({
    request: new Request(`https://dralanlee.com/portal/api/dashboard/patients?page=2&search=${search}&extra=1`, {
      headers: { "Cf-Access-Jwt-Assertion": loggedInToken },
    }),
    env: { CF_ACCESS_CLIENT_ID: "client-id", CF_ACCESS_CLIENT_SECRET: "client-secret" },
    data: deps,
  });
  assert(proxied.status === 200, "signed-in dashboard proxy should succeed");
  assert(fetchCalls.length === 1, "proxy should call upstream once");
  const upstream = new URL(fetchCalls[0].url);
  assert(upstream.origin === "https://portal.dralanlee.com", "proxy target must be the Access-protected dashboard API");
  assert(upstream.pathname === "/api/dashboard/patients", "proxy path must stay on the allowlist");
  assert(upstream.searchParams.get("page") === "2", "page query should be forwarded");
  assert(upstream.searchParams.get("search").length === 80, "search query must be length-limited");
  assert(upstream.searchParams.get("extra") === null, "unexpected query params must be dropped");
  assert(fetchCalls[0].init.headers["CF-Access-Client-Id"] === "client-id", "service token id header required");
  assert(fetchCalls[0].init.headers["CF-Access-Client-Secret"] === "client-secret", "service token secret header required");

  fetchCalls = [];
  const htmlUpstream = await apiRequest({
    request: new Request("https://dralanlee.com/portal/api/dashboard/lab-cases", {
      headers: { "Cf-Access-Jwt-Assertion": loggedInToken },
    }),
    env: { CF_ACCESS_CLIENT_ID: "id", CF_ACCESS_CLIENT_SECRET: "secret" },
    data: deps,
  });
  const htmlBody = await htmlUpstream.text();
  assert(htmlUpstream.status === 502, "non-JSON upstream responses must not be forwarded");
  assert(!htmlBody.includes("secret"), "upstream HTML must not be returned");
} finally {
  globalThis.fetch = originalFetch;
}

const officeHtml = readFileSync(new URL("../dist/portal/office-resources/index.html", import.meta.url), "utf8");
const officePath = "https://dralanlee.com/portal/office-resources/";
const officeOut = await handlePortalRequest({
  request: new Request(officePath),
  env: {},
  async next() {
    throw new Error("logged-out office resources must not render");
  },
}, deps);
const officeOutBody = await officeOut.text();
assert(officeOut.status === 401, "logged-out /portal/office-resources/ must be 401");
for (const leak of ["Office Resources", "00 Start Here", "Today's Patients", ...LEAKS]) {
  assert(!officeOutBody.includes(leak), `logged-out office body leaked ${leak}`);
}

const officeIn = await handlePortalRequest({
  request: new Request(officePath, { headers: { "Cf-Access-Jwt-Assertion": loggedInToken } }),
  env: {},
  async next() {
    return new Response(officeHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  },
}, deps);
const officeInBody = await officeIn.text();
assert(officeIn.status === 200, "valid JWT must render office resources");
for (const needed of ["Office Resources", "00 Start Here", "Coming soon", "December 2026 report", "(209) 701-1137", "forms-library"]) {
  assert(officeInBody.includes(needed), `signed-in office page missing ${needed}`);
}
for (const banned of ["HIPAA compliant", "HIPAA-compliant", "HIPAA certified", "HIPAA guaranteed", "don't have to worry", "(209) 423-6633", "(209) 232-1265"]) {
  assert(!officeInBody.toLowerCase().includes(banned.toLowerCase()), `office page contains banned text ${banned}`);
}
const officeSource = readFileSync(new URL("../src/pages/portal/office-resources.astro", import.meta.url), "utf8");
for (const banned of ["(209) 239-2990", "(209) 423-6633", "(209) 232-1265", "don't have to worry", "HIPAA compliant", "HIPAA-compliant"]) {
  assert(!officeSource.toLowerCase().includes(banned.toLowerCase()), `office source contains banned text ${banned}`);
}
assert(officeIn.headers.get("x-robots-tag") === "noindex, nofollow", "office resources stays noindex");
assert(officeInBody.includes('content="noindex, nofollow"'), "office resources meta robots is noindex");
assert(officeInBody.includes("I have read and understand"), "sign-off checkbox is on the office page");
assert(officeInBody.includes("Español"), "language toggle is on the office page");
assert(!officeHtml.includes("drive.google.com"), "built office page must not ship Drive links");
assert(!officeSource.includes("drive.google.com"), "office page source must not hardcode Drive links");

const { runStaffPortalChecks } = await import("./portal-staff-checks.mjs");
await runStaffPortalChecks({
  assert,
  sign,
  claims,
  deps,
  loggedInToken,
  handlePortalRequest,
});

console.log("portal gate checks passed");
console.log("logged out: 401, dashboard HTML not rendered");
console.log("logged in: valid Access JWT renders the portal and can call the allowlisted API");
