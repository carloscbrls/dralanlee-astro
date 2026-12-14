import { authenticate } from "../../_lib/portal-gate.js";
import { handleLocalApi, json as localJson } from "../../_lib/portal-staff.js";

const ALLOWED = new Set([
  "dashboard",
  "dashboard/lab-cases",
  "dashboard/treatment-plans",
  "dashboard/patients",
  "dashboard/tasks",
]);

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export async function onRequest(context) {
  const deps = context.data || {};
  const payload = await authenticate(context.request, context.env || {}, deps);
  if (!payload) return json({ error: "unauthorized" }, 401);

  const url = new URL(context.request.url);
  const suffix = url.pathname.replace(/^\/portal\/api\/?/, "").replace(/\/$/, "");
  if (suffix === "files" || suffix === "me" || suffix === "signoff" || suffix === "quiz") {
    return handleLocalApi(suffix, context.request, payload, context.env || {});
  }
  if (!ALLOWED.has(suffix)) return localJson({ error: "not_found" }, 404);

  const clientId = context.env?.CF_ACCESS_CLIENT_ID;
  const clientSecret = context.env?.CF_ACCESS_CLIENT_SECRET;
  if (!clientId || !clientSecret) return json({ error: "not_configured" }, 401);

  const upstream = new URL(`https://portal.dralanlee.com/api/${suffix}`);
  if (suffix === "dashboard/patients") {
    const page = url.searchParams.get("page");
    const search = url.searchParams.get("search");
    if (page && /^[0-9]{1,5}$/.test(page)) upstream.searchParams.set("page", page);
    if (search) upstream.searchParams.set("search", search.slice(0, 80));
  }

  const response = await fetch(upstream.toString(), {
    headers: {
      "CF-Access-Client-Id": clientId,
      "CF-Access-Client-Secret": clientSecret,
      Accept: "application/json",
    },
    redirect: "manual",
  });
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !contentType.includes("json")) return json({ error: "unavailable" }, 502);

  return new Response(response.body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
