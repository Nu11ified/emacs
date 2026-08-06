import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
].join("; ");

export default createServerEntry({
  async fetch(request) {
    const response = await handler.fetch(request);
    const secured = new Response(response.body, response);
    secured.headers.set("content-security-policy", contentSecurityPolicy);
    secured.headers.set("referrer-policy", "no-referrer");
    secured.headers.set("x-content-type-options", "nosniff");
    secured.headers.set("x-frame-options", "DENY");
    secured.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (new URL(request.url).protocol === "https:") {
      secured.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
    }
    return secured;
  },
});
