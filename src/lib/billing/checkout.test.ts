// @vitest-environment node
// Env vars MUST be set before any import that loads src/lib/env.ts,
// because env validation runs at module load.
process.env.STRIPE_SECRET_KEY = "sk_test_dummy";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stripe = {
  customers: { create: vi.fn(), del: vi.fn() },
  checkout: { sessions: { list: vi.fn(), create: vi.fn() } },
};
vi.mock("./client", () => ({ getStripe: () => stripe }));

const subscriptionFindFirst = vi.fn();
const customerFindFirst = vi.fn();
const insertReturning = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    query: {
      subscriptions: { findFirst: () => subscriptionFindFirst() },
      customers: { findFirst: () => customerFindFirst() },
    },
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({ returning: () => insertReturning() }),
      }),
    }),
  },
}));

const { createCheckoutSession, AlreadySubscribedError } =
  await import("./checkout");

const input = {
  userId: "u_1",
  email: "buyer@example.com",
  priceId: "price_1",
  successUrl: "https://app.test/ok",
  cancelUrl: "https://app.test/no",
};

/** An open Checkout Session as the list endpoint returns it. */
function openSession(over: Record<string, unknown> = {}) {
  return {
    mode: "subscription",
    url: "https://checkout.test/in-flight",
    line_items: { data: [{ price: { id: "price_1" } }] },
    ...over,
  };
}

beforeEach(() => {
  // mockReset, not clearAllMocks: a test that fails mid-flight can leave an
  // unconsumed mockResolvedValueOnce queued, which then bleeds into the next.
  subscriptionFindFirst.mockReset();
  customerFindFirst.mockReset();
  insertReturning.mockReset();
  stripe.customers.create.mockReset();
  stripe.customers.del.mockReset();
  stripe.checkout.sessions.list.mockReset();
  stripe.checkout.sessions.create.mockReset();
  // Production `del` returns a promise; the code calls .catch() on it.
  stripe.customers.del.mockResolvedValue(undefined);
  subscriptionFindFirst.mockResolvedValue(undefined);
  customerFindFirst.mockResolvedValue({
    id: "cus_row",
    userId: "u_1",
    stripeCustomerId: "cus_stripe",
  });
  stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
  stripe.checkout.sessions.create.mockResolvedValue({
    url: "https://checkout.test/new",
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createCheckoutSession", () => {
  it("refuses to start a second checkout for an already-subscribed user", async () => {
    subscriptionFindFirst.mockResolvedValue({ id: "sub_row" });

    await expect(createCheckoutSession(input)).rejects.toThrow(
      AlreadySubscribedError,
    );
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("reuses an in-flight open session for the same price", async () => {
    // Sessions stay completable for 24h, so minting a second one lets a user
    // complete both and end up subscribed twice.
    stripe.checkout.sessions.list.mockResolvedValue({
      data: [openSession()],
    });

    const result = await createCheckoutSession(input);

    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({
      customer: "cus_stripe",
      status: "open",
      limit: 10,
      expand: ["data.line_items"],
    });
    expect(result.url).toBe("https://checkout.test/in-flight");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    // The mock matches on line_items regardless of the request, so without
    // asserting the query itself this test would still pass if the customer
    // filter, the open-status filter, or the line-item expansion were dropped
    // — which would mean reusing another customer's session, or reusing a
    // completed one, and in the expansion's case silently never matching.
    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({
      customer: "cus_stripe",
      status: "open",
      limit: 10,
      expand: ["data.line_items"],
    });
  });

  it.each([
    [
      "a different price",
      openSession({ line_items: { data: [{ price: { id: "price_other" } }] } }),
    ],
    ["a non-subscription mode", openSession({ mode: "payment" })],
    ["no usable url", openSession({ url: null })],
  ])(
    "creates a new session when the open one has %s",
    async (_label, session) => {
      stripe.checkout.sessions.list.mockResolvedValue({ data: [session] });

      const result = await createCheckoutSession(input);

      expect(result.url).toBe("https://checkout.test/new");
      expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    },
  );

  it("buckets the idempotency key so concurrent creates collapse into one session", async () => {
    vi.useFakeTimers();

    vi.setSystemTime(new Date(600_000 * 42));
    await createCheckoutSession(input);
    vi.setSystemTime(new Date(600_000 * 42 + 599_999));
    await createCheckoutSession(input);
    // One tick past the bucket boundary: a later, unrelated checkout must not
    // be deduped into the earlier session.
    vi.setSystemTime(new Date(600_000 * 43));
    await createCheckoutSession(input);

    const keys = stripe.checkout.sessions.create.mock.calls.map(
      ([, options]) => options.idempotencyKey,
    );
    expect(keys[0]).toBe("checkout:u_1:price_1:42");
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe("checkout:u_1:price_1:43");
  });

  it("creates the Stripe customer with the user's email and id when none is stored", async () => {
    customerFindFirst.mockResolvedValueOnce(undefined);
    stripe.customers.create.mockResolvedValue({ id: "cus_new" });
    insertReturning.mockResolvedValue([
      { id: "cus_row", userId: "u_1", stripeCustomerId: "cus_new" },
    ]);

    await createCheckoutSession(input);

    expect(stripe.customers.create).toHaveBeenCalledWith({
      email: "buyer@example.com",
      metadata: { userId: "u_1" },
    });
    expect(stripe.customers.del).not.toHaveBeenCalled();
  });

  it("cleans up its orphaned customer and defers to the winner of an insert race", async () => {
    // Two concurrent checkouts both see no customer row. The loser's insert is
    // swallowed by onConflictDoNothing, leaving its Stripe customer orphaned.
    customerFindFirst.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      id: "cus_row",
      userId: "u_1",
      stripeCustomerId: "cus_winner",
    });
    stripe.customers.create.mockResolvedValue({ id: "cus_loser" });
    insertReturning.mockResolvedValue([]);

    await createCheckoutSession(input);

    expect(stripe.customers.del).toHaveBeenCalledWith("cus_loser");
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_winner" }),
      expect.anything(),
    );
  });

  it("survives a failed orphan cleanup", async () => {
    // The orphan delete is best-effort: losing it must not fail the checkout.
    customerFindFirst.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      id: "cus_row",
      userId: "u_1",
      stripeCustomerId: "cus_winner",
    });
    stripe.customers.create.mockResolvedValue({ id: "cus_loser" });
    stripe.customers.del.mockRejectedValue(new Error("stripe down"));
    insertReturning.mockResolvedValue([]);

    await expect(createCheckoutSession(input)).resolves.toEqual({
      url: "https://checkout.test/new",
    });
  });

  it("fails loudly when the race leaves no customer row at all", async () => {
    customerFindFirst.mockResolvedValue(undefined);
    stripe.customers.create.mockResolvedValue({ id: "cus_loser" });
    insertReturning.mockResolvedValue([]);

    await expect(createCheckoutSession(input)).rejects.toThrow(
      /Failed to resolve billing customer/,
    );
  });

  it("fails loudly when Stripe returns a session without a url", async () => {
    stripe.checkout.sessions.create.mockResolvedValue({ url: null });

    await expect(createCheckoutSession(input)).rejects.toThrow(
      /did not return a URL/,
    );
  });
});
