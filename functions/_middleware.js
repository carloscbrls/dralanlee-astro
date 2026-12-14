import { handlePortalRequest } from "./_lib/portal-gate.js";

export function onRequest(context) {
  return handlePortalRequest(context);
}
