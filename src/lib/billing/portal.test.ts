// @vitest-environment node
// Env vars MUST be set before any import that loads src/lib/env.ts,
// because env validation runs at module load.
process.env.STRIPE_SECRET_KEY = "sk_test_dummy";

import { beforeEach, describe, expect, it, vi } from "vitest";

const stripe = { billingPortal: { sessions: { create: vi.fn() } } };
vi.mock("./client", () => ({ getStripe: () => stripe }));

const customerFindFirst = vi.fn();
vi.mock("@/lib/db", () => ({
  db: { query: { customers: { findFirst: () => customerFindFirst() } } },
}));

const { createBillingPortalSession } = await import("./portal");

beforeEach(() => {
  customerFindFirst.mockReset();
  stripe.billingPortal.sessions.create.mockReset();
});

describe("createBillingPortalSession", () => {
  it("opens the portal for the user's stored Stripe customer", async () => {
    customerFindFirst.mockResolvedValue({ stripeCustomerId: "cus_stripe" });
    stripe.billingPortal.sessions.create.mockResolvedValue({
      url: "https://billing.test/portal",
    });

    const result = await createBillingPortalSession({
      userId: "u_1",
      returnUrl: "https://app.test/account",
    });

    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: "cus_stripe",
      return_url: "https://app.test/account",
    });
    expect(result).toEqual({ url: "https://billing.test/portal" });
  });

  it("refuses rather than creating a portal for a user with no billing customer", async () => {
    customerFindFirst.mockResolvedValue(undefined);

    await expect(
      createBillingPortalSession({
        userId: "u_missing",
        returnUrl: "https://app.test/account",
      }),
    ).rejects.toThrow(/No billing customer for user u_missing/);
    expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });
});
