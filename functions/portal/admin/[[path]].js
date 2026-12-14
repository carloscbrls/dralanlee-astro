import { authenticate, denyPortal } from "../../_lib/portal-gate.js";
import { handleAdminLog } from "../../_lib/portal-staff.js";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const rest = url.pathname.replace(/^\/portal\/admin\/?/, "").replace(/\/$/, "");
  if (rest !== "log") {
    return new Response("Not found", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "private, no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  }
  const payload = await authenticate(context.request, context.env || {}, context.data || {});
  if (!payload) return denyPortal();
  return handleAdminLog(context.request, payload, context.env || {});
}
