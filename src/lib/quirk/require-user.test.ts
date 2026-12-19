// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));

import { requireUser } from "@/lib/quirk/require-user";

describe("requireUser", () => {
  beforeEach(() => {
    auth.mockReset();
  });

  it("passes a signed-in user through", async () => {
    auth.mockResolvedValue({ user: { id: "user-a" } });
    await expect(requireUser("do it")).resolves.toEqual({
      ok: true,
      userId: "user-a",
    });
  });

  it.each([
    ["no session", null],
    ["a session wrapper without a user id", { user: {} }],
    ["an empty session object", {}],
  ])("answers 401 for %s", async (_, session) => {
    auth.mockResolvedValue(session);
    const result = await requireUser("capture assets");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
    await expect(result.response.json()).resolves.toEqual({
      error: "Sign in to capture assets",
    });
  });

  it("fails closed with 401, not 500, when the session lookup throws", async () => {
    auth.mockRejectedValue(new Error("AUTH_SECRET missing"));
    const result = await requireUser("capture assets");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
  });
});
