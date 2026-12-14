import { authenticate, denyPortal } from "../../_lib/portal-gate.js";
import { servePortalFile } from "../../_lib/portal-content.js";

export async function onRequest(context) {
  const payload = await authenticate(context.request, context.env || {}, context.data || {});
  if (!payload) return denyPortal();
  return servePortalFile(context.request, context.env || {});
}
