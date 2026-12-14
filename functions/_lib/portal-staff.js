/**
 * Staff identity comes from the Cloudflare Access JWT email.
 * A name or email in the request body is never stored.
 */
import { portalConfig } from "./portal.config.js";
import { gradeQuiz, publicQuiz, quizObjectKey, readManifest, viewModel } from "./portal-content.js";
import { renderAdminPage, renderCsv } from "./portal-view.js";

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
      "x-content-type-options": "nosniff",
    },
  });
}

export function identityEmail(payload) {
  const email = String(payload?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return null;
  return email;
}

export function adminEmails(env) {
  const fromEnv = new Set(
    String(env?.PORTAL_ADMINS || "")
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.includes("@")),
  );
  if (fromEnv.size) return fromEnv;
  return new Set(
    (portalConfig.adminEmails || [])
      .map((part) => String(part).trim().toLowerCase())
      .filter((part) => part.includes("@")),
  );
}

export function isAdmin(email, env) {
  return Boolean(email) && adminEmails(env).has(email);
}

function hasFiles(env) {
  return Boolean(env?.PORTAL_FILES && typeof env.PORTAL_FILES.get === "function");
}

function hasDb(env) {
  return Boolean(env?.PORTAL_DB && typeof env.PORTAL_DB.prepare === "function");
}

async function readBody(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      const body = await request.json();
      return body && typeof body === "object" ? body : null;
    } catch {
      return null;
    }
  }
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    try {
      const form = await request.formData();
      return {
        module_id: form.get("module_id") || form.get("module"),
        module: form.get("module") || form.get("module_id"),
        lang: form.get("lang"),
        acknowledged: form.get("acknowledged"),
        answers: form.get("answers"),
      };
    } catch {
      return null;
    }
  }
  return null;
}

function acknowledged(value) {
  return value === true || value === "yes" || value === "on" || value === "true";
}

function wantsHtml(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) return false;
  return type.includes("form");
}

function htmlPage(title, message, status = 200) {
  const safeTitle = String(title).replace(/[&<>]/g, "");
  const safeMessage = String(message).replace(/[&<>]/g, "");
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="robots" content="noindex, nofollow">
  <title>${safeTitle}</title>
</head>
<body>
  <h1>${safeTitle}</h1>
  <p>${safeMessage}</p>
  <p><a href="/portal/office-resources/">Back to Office Resources</a></p>
</body>
</html>`, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function moduleAllowed(moduleId) {
  return (portalConfig.modules || []).some((item) => item.id === moduleId);
}

function quizAllowed(moduleId) {
  return (portalConfig.quizzes || []).some((item) => item.id === moduleId);
}

async function loadQuiz(env, moduleId, lang) {
  const key = quizObjectKey(moduleId, lang);
  if (!key || !hasFiles(env)) return { missing: true };
  const object = await env.PORTAL_FILES.get(key);
  if (!object) return { missing: true };
  try {
    const quiz = typeof object.json === "function"
      ? await object.json()
      : JSON.parse(await new Response(object.body).text());
    if (!quiz || !Array.isArray(quiz.questions)) return { invalid: true };
    return { quiz };
  } catch {
    return { invalid: true };
  }
}

export async function handleFilesApi(env) {
  if (!hasFiles(env)) return json({ comingSoon: true, sections: [] });
  const loaded = await readManifest(env.PORTAL_FILES);
  if (loaded.missing || loaded.invalid) return json({ comingSoon: true, sections: [] });
  return json(viewModel(loaded.manifest));
}

export async function handleMe(payload, env) {
  const email = identityEmail(payload);
  if (!email) return json({ error: "unauthorized" }, 401);
  return json({ email, admin: isAdmin(email, env) });
}

export async function handleSignoff(request, payload, env) {
  const email = identityEmail(payload);
  if (!email) return json({ error: "unauthorized" }, 401);
  const body = await readBody(request);
  const moduleId = typeof body?.module_id === "string" ? body.module_id : body?.module;
  if (!moduleAllowed(moduleId)) {
    return wantsHtml(request)
      ? htmlPage("Choose a module", "Choose a module from the list.", 400)
      : json({ error: "invalid_module" }, 400);
  }
  if (!acknowledged(body?.acknowledged)) {
    return wantsHtml(request)
      ? htmlPage("Confirmation needed", "Check the box to confirm you have read and understand the module.", 400)
      : json({ error: "acknowledgement_required" }, 400);
  }
  if (!hasDb(env)) {
    return wantsHtml(request)
      ? htmlPage("Not available yet", "Sign-off is not available yet.", 503)
      : json({ error: "not_configured" }, 503);
  }
  const createdAt = new Date().toISOString();
  try {
    await env.PORTAL_DB.prepare(
      "INSERT INTO signoffs (email, module_id, acknowledged, created_at) VALUES (?, ?, 1, ?)",
    ).bind(email, moduleId, createdAt).run();
  } catch {
    return wantsHtml(request)
      ? htmlPage("Not available yet", "Sign-off is not available yet.", 503)
      : json({ error: "not_configured" }, 503);
  }
  if (wantsHtml(request)) return htmlPage("Sign-off recorded", `Sign-off recorded for ${email}.`);
  return json({ ok: true, email, module_id: moduleId, created_at: createdAt });
}

export async function handleQuiz(request, payload, env) {
  const email = identityEmail(payload);
  if (!email) return json({ error: "unauthorized" }, 401);
  const url = new URL(request.url);
  if (request.method === "GET") {
    const moduleId = url.searchParams.get("module") || "";
    const lang = url.searchParams.get("lang") === "es" ? "es" : "en";
    if (!quizAllowed(moduleId)) return json({ error: "not_found" }, 404);
    if (!hasFiles(env)) return json({ comingSoon: true });
    const loaded = await loadQuiz(env, moduleId, lang);
    if (loaded.missing || loaded.invalid) return json({ comingSoon: true });
    return json(publicQuiz(loaded.quiz));
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const body = await readBody(request);
  const moduleId = typeof body?.module === "string" ? body.module : body?.module_id;
  const lang = body?.lang === "es" ? "es" : "en";
  if (!quizAllowed(moduleId)) return json({ error: "not_found" }, 404);
  let answers = body?.answers;
  if (typeof answers === "string") {
    try {
      answers = JSON.parse(answers);
    } catch {
      answers = null;
    }
  }
  if (!hasFiles(env)) return json({ error: "not_configured" }, 503);
  const loaded = await loadQuiz(env, moduleId, lang);
  if (loaded.missing || loaded.invalid) return json({ error: "not_found" }, 404);
  const graded = gradeQuiz(loaded.quiz, answers, portalConfig.passPercent);
  if (graded.error) return json({ error: "invalid" }, 400);
  if (!hasDb(env)) return json({ error: "not_configured" }, 503);
  const createdAt = new Date().toISOString();
  try {
    await env.PORTAL_DB.prepare(
      "INSERT INTO quiz_results (email, module_id, lang, score, passed, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(email, moduleId, lang, graded.score, graded.passed ? 1 : 0, createdAt).run();
  } catch {
    return json({ error: "not_configured" }, 503);
  }
  return json({
    ok: true,
    email,
    module_id: moduleId,
    lang,
    score: graded.score,
    passed: graded.passed,
    total: graded.total,
    created_at: createdAt,
  });
}

async function loadLog(env) {
  const signoffs = await env.PORTAL_DB.prepare(
    "SELECT email, module_id, created_at FROM signoffs ORDER BY created_at DESC LIMIT 500",
  ).all();
  const quizzes = await env.PORTAL_DB.prepare(
    "SELECT email, module_id, lang, score, passed, created_at FROM quiz_results ORDER BY created_at DESC LIMIT 500",
  ).all();
  return {
    signoffs: signoffs?.results || [],
    quizzes: (quizzes?.results || []).map((row) => ({ ...row, passed: Boolean(row.passed) })),
  };
}

function privateHeaders(contentType) {
  return {
    "content-type": contentType,
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
  };
}

export async function handleAdminLog(request, payload, env) {
  const email = identityEmail(payload);
  if (!email) return json({ error: "unauthorized" }, 401);
  if (!isAdmin(email, env)) {
    return new Response("This log is for practice administrators.", {
      status: 403,
      headers: privateHeaders("text/plain; charset=utf-8"),
    });
  }
  if (!hasDb(env)) {
    const html = renderAdminPage({
      config: portalConfig,
      unavailable: "The staff log is not available yet.",
    });
    return new Response(html, { status: 200, headers: privateHeaders("text/html; charset=utf-8") });
  }
  let rows;
  try {
    rows = await loadLog(env);
  } catch {
    const html = renderAdminPage({
      config: portalConfig,
      unavailable: "The staff log is not available yet. Apply the D1 migration, then reload this page.",
    });
    return new Response(html, { status: 200, headers: privateHeaders("text/html; charset=utf-8") });
  }
  const url = new URL(request.url);
  if (url.searchParams.get("format") === "csv") {
    return new Response(renderCsv(rows.signoffs, rows.quizzes), {
      status: 200,
      headers: {
        ...privateHeaders("text/csv; charset=utf-8"),
        "content-disposition": "attachment; filename=\"staff-log.csv\"",
      },
    });
  }
  const html = renderAdminPage({ config: portalConfig, ...rows });
  return new Response(html, { status: 200, headers: privateHeaders("text/html; charset=utf-8") });
}

export async function handleLocalApi(suffix, request, payload, env) {
  if (suffix === "files" && request.method === "GET") return handleFilesApi(env);
  if (suffix === "me" && request.method === "GET") return handleMe(payload, env);
  if (suffix === "signoff" && request.method === "POST") return handleSignoff(request, payload, env);
  if (suffix === "quiz") return handleQuiz(request, payload, env);
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  return json({ error: "not_found" }, 404);
}

