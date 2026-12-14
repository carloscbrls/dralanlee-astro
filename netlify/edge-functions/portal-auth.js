// Not wired in netlify.toml. Binding this to /portal makes Netlify return 401
// before the forced 301 to https://dralanlee.com/portal/.
import { handlePortalRequest } from "../../functions/_lib/portal-gate.js";

export default function portalAuth(request, context) {
  const read = (name) => {
    try {
      return Netlify.env.get(name) || "";
    } catch {
      return "";
    }
  };
  return handlePortalRequest({
    request,
    env: {
      CF_ACCESS_TEAM_DOMAIN: read("CF_ACCESS_TEAM_DOMAIN"),
      CF_ACCESS_AUD: read("CF_ACCESS_AUD"),
    },
    next: () => context.next(),
  });
}
