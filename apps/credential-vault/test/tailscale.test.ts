import { afterEach, describe, expect, it, vi } from "vitest";
import { createEnrollmentKey, ROLE_TAGS } from "../src/lib/server/tailscale";

afterEach(() => vi.unstubAllGlobals());

describe("Tailscale enrollment client", () => {
  it("mints a ten-minute, one-use, role-tagged key through scoped OAuth", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/oauth/token")) {
        return Response.json({ access_token: "short-oauth-token" });
      }
      return Response.json({
        id: "key-id",
        key: "tskey-auth-one-use",
        expires: "2026-08-06T22:10:00Z",
      });
    });

    await expect(createEnrollmentKey({
      tailnet: "-",
      clientId: "client-id",
      clientSecret: "client-secret",
    }, "workstation")).resolves.toMatchObject({
      id: "key-id",
      tags: ROLE_TAGS.workstation,
    });

    const request = JSON.parse(String(calls[1]?.init?.body));
    expect(request.expirySeconds).toBe(600);
    expect(request.capabilities.devices.create).toEqual({
      reusable: false,
      ephemeral: false,
      preauthorized: true,
      tags: ["tag:development"],
    });
    expect(new Headers(calls[1]?.init?.headers).get("authorization")).toBe(
      "Bearer short-oauth-token",
    );
  });
});
