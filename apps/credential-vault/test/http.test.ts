import { describe, expect, it } from "vitest";
import { issueSession } from "../src/lib/server/crypto";
import {
  SESSION_COOKIE,
  requireMutationSession,
  sessionCookie,
} from "../src/lib/server/http";

describe("credential vault request security", () => {
  it("requires both same-origin and the session CSRF token", async () => {
    const secret = "test-session-secret";
    const session = await issueSession("owner", secret);
    const request = new Request("https://vault.example/api/credentials", {
      method: "POST",
      headers: {
        origin: "https://vault.example",
        cookie: `${SESSION_COOKIE}=${encodeURIComponent(session.token)}`,
        "x-csrf-token": session.payload.csrf,
      },
    });
    await expect(requireMutationSession(request, secret)).resolves.toMatchObject({
      sub: "owner",
    });

    const wrongOrigin = new Request(request, {
      headers: { ...Object.fromEntries(request.headers), origin: "https://attacker.example" },
    });
    await expect(requireMutationSession(wrongOrigin, secret)).resolves.toBeUndefined();
  });

  it("emits secure production cookies", () => {
    const request = new Request("https://vault.example/api/session");
    expect(sessionCookie(request, "token")).toContain("HttpOnly");
    expect(sessionCookie(request, "token")).toContain("SameSite=Strict");
    expect(sessionCookie(request, "token")).toContain("Secure");
  });
});
