// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const envMock = vi.hoisted(() => ({
  env: { STRIPE_SECRET_KEY: undefined as string | undefined },
}));
vi.mock("@/lib/env", () => envMock);

describe("billing client", () => {
  afterEach(() => {
    envMock.env.STRIPE_SECRET_KEY = undefined;
    vi.resetModules();
  });

  it("reports the missing secret key instead of constructing a client", async () => {
    const { getStripe, assertStripeConfigured } = await import("./client");
    expect(() => assertStripeConfigured()).toThrow(
      "Stripe not configured: set STRIPE_SECRET_KEY",
    );
    expect(() => getStripe()).toThrow("STRIPE_SECRET_KEY");
  });

  it("constructs and memoizes a Stripe client once the key is set", async () => {
    envMock.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    const { getStripe } = await import("./client");
    const stripe = getStripe();
    expect(stripe.billingPortal).toBeDefined();
    expect(getStripe()).toBe(stripe);
  });
});
