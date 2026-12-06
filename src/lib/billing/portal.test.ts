// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, sessionsCreate } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  sessionsCreate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { query: { customers: { findFirst } } },
}));
vi.mock("./client", () => ({
  getStripe: () => ({
    billingPortal: { sessions: { create: sessionsCreate } },
  }),
}));

import { createBillingPortalSession } from "./portal";

describe("createBillingPortalSession", () => {
  beforeEach(() => {
    findFirst.mockReset();
    sessionsCreate.mockReset();
  });

  it("opens a portal session for the user's Stripe customer", async () => {
    findFirst.mockResolvedValue({
      userId: "user-1",
      stripeCustomerId: "cus_1",
    });
    sessionsCreate.mockResolvedValue({
      url: "https://billing.stripe.test/p/1",
    });

    const result = await createBillingPortalSession({
      userId: "user-1",
      returnUrl: "https://app.test/account",
    });

    expect(result).toEqual({ url: "https://billing.stripe.test/p/1" });
    expect(sessionsCreate).toHaveBeenCalledWith({
      customer: "cus_1",
      return_url: "https://app.test/account",
    });
  });

  it("throws without calling Stripe when the user has no billing customer", async () => {
    findFirst.mockResolvedValue(undefined);

    await expect(
      createBillingPortalSession({
        userId: "user-2",
        returnUrl: "https://app.test/account",
      }),
    ).rejects.toThrow("No billing customer for user user-2");
    expect(sessionsCreate).not.toHaveBeenCalled();
  });
});
