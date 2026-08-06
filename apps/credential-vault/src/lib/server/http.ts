import type { SessionPayload } from "./crypto";
import { verifySession } from "./crypto";

export const SESSION_COOKIE = "nu11ified_vault_session";

const responseHeaders = {
  "cache-control": "no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

export function jsonResponse(value: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...responseHeaders, ...Object.fromEntries(new Headers(headers)) },
  });
}

export function readCookie(request: Request, name: string): string | undefined {
  const cookie = request.headers.get("cookie");
  if (!cookie) return undefined;
  for (const item of cookie.split(";")) {
    const [key, ...parts] = item.trim().split("=");
    if (key === name) return decodeURIComponent(parts.join("="));
  }
  return undefined;
}

export function sessionCookie(request: Request, token: string, maxAge = 28_800): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

export function requireSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin === new URL(request.url).origin;
}

export async function requestSession(
  request: Request,
  secret: string,
): Promise<SessionPayload | undefined> {
  return verifySession(readCookie(request, SESSION_COOKIE), secret);
}

export async function requireMutationSession(
  request: Request,
  secret: string,
): Promise<SessionPayload | undefined> {
  if (!requireSameOrigin(request)) return undefined;
  const session = await requestSession(request, secret);
  if (!session) return undefined;
  const csrf = request.headers.get("x-csrf-token");
  return csrf === session.csrf ? session : undefined;
}
