// @vitest-environment node
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  subFindFirst: vi.fn(),
  custFindFirst: vi.fn(),
  returning: vi.fn(),
  customersCreate: vi.fn(),
  customersDel: vi.fn(),
  sessionsList: vi.fn(),
  sessionsCreate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      subscriptions: { findFirst: m.subFindFirst },
      customers: { findFirst: m.custFindFirst },
    },
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({ returning: m.returning }),
      }),
    }),
  },
}));
vi.mock("./client", () => ({
  getStripe: () => ({
    customers: { create: m.customersCreate, del: m.customersDel },
    checkout: {
      sessions: { list: m.sessionsList, create: m.sessionsCreate },
    },
  }),
}));

import { AlreadySubscribedError, createCheckoutSession } from "./checkout";

const input = {
  userId: "user-1",
  email: "user@example.test",
  priceId: "price_pro",
  successUrl: "https://app.test/ok",
  cancelUrl: "https://app.test/cancel",
};
const customer = { id: "c-1", userId: "user-1", stripeCustomerId: "cus_1" };

describe("createCheckoutSession", () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockReset();
    m.subFindFirst.mockResolvedValue(undefined);
    m.custFindFirst.mockResolvedValue(customer);
    m.sessionsList.mockResolvedValue({ data: [] });
    m.sessionsCreate.mockResolvedValue({ url: "https://checkout.test/new" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("looks up live subscriptions by user, blocking every non-terminal status but incomplete", async () => {
    await createCheckoutSession(input);

    const { where } = m.subFindFirst.mock.calls[0][0] as { where: SQL };
    const query = new PgDialect().sqlToQuery(where);
    expect(query.sql).toContain('"user_id" = $1');
    expect(query.sql).toContain('"status" in');
    expect(query.params).toEqual([
      "user-1",
      "active",
      "trialing",
      "past_due",
      "unpaid",
      "paused",
    ]);
  });

  it("refuses a user who already holds a live subscription", async () => {
    m.subFindFirst.mockResolvedValue({ id: "sub-row", status: "active" });

    const err = await createCheckoutSession(input).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AlreadySubscribedError);
    expect((err as Error).name).toBe("AlreadySubscribedError");
    expect((err as Error).message).toBe(
      "User user-1 already has an active subscription",
    );
    expect(m.sessionsCreate).not.toHaveBeenCalled();
  });

  it("creates a session for an existing customer with an idempotency key", async () => {
    const result = await createCheckoutSession(input);

    expect(result).toEqual({ url: "https://checkout.test/new" });
    expect(m.customersCreate).not.toHaveBeenCalled();
    const [params, options] = m.sessionsCreate.mock.calls[0];
    expect(params).toMatchObject({
      mode: "subscription",
      customer: "cus_1",
      line_items: [{ price: "price_pro", quantity: 1 }],
      client_reference_id: "user-1",
    });
    expect(options.idempotencyKey).toMatch(/^checkout:user-1:price_pro:\d+$/);
  });

  it("buckets the idempotency key into 10-minute windows", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(600_000 * 42));
    await createCheckoutSession(input);
    vi.setSystemTime(new Date(600_000 * 42 + 599_999));
    await createCheckoutSession(input);
    vi.setSystemTime(new Date(600_000 * 43));
    await createCheckoutSession(input);

    const keys = m.sessionsCreate.mock.calls.map(
      ([, options]) => (options as { idempotencyKey: string }).idempotencyKey,
    );
    expect(keys).toEqual([
      "checkout:user-1:price_pro:42",
      "checkout:user-1:price_pro:42",
      "checkout:user-1:price_pro:43",
    ]);
  });

  it("reuses an open subscription session for the same price", async () => {
    m.sessionsList.mockResolvedValue({
      data: [
        { mode: "payment", url: "https://checkout.test/payment" },
        {
          mode: "subscription",
          url: "https://checkout.test/other",
          line_items: { data: [{ price: { id: "price_other" } }] },
        },
        { mode: "subscription", url: "https://checkout.test/no-items" },
        {
          mode: "subscription",
          url: "https://checkout.test/open",
          line_items: {
            data: [{ price: null }, { price: { id: "price_pro" } }],
          },
        },
      ],
    });

    const result = await createCheckoutSession(input);

    expect(m.sessionsList).toHaveBeenCalledWith({
      customer: "cus_1",
      status: "open",
      limit: 10,
      expand: ["data.line_items"],
    });
    expect(result).toEqual({ url: "https://checkout.test/open" });
    expect(m.sessionsCreate).not.toHaveBeenCalled();
  });

  it("creates a Stripe customer and row for a first-time buyer", async () => {
    m.custFindFirst.mockResolvedValue(undefined);
    m.customersCreate.mockResolvedValue({ id: "cus_new" });
    m.returning.mockResolvedValue([
      { id: "c-2", userId: "user-1", stripeCustomerId: "cus_new" },
    ]);

    await createCheckoutSession(input);

    expect(m.customersCreate).toHaveBeenCalledWith({
      email: "user@example.test",
      metadata: { userId: "user-1" },
    });
    expect(m.sessionsList.mock.calls[0][0].customer).toBe("cus_new");
    expect(m.customersDel).not.toHaveBeenCalled();
  });

  it("drops its orphaned customer and uses the winner's row after losing the insert race", async () => {
    m.custFindFirst
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ ...customer, stripeCustomerId: "cus_winner" });
    m.customersCreate.mockResolvedValue({ id: "cus_loser" });
    m.returning.mockResolvedValue([]);
    m.customersDel.mockRejectedValue(new Error("stripe down"));

    await createCheckoutSession(input);

    expect(m.customersDel).toHaveBeenCalledWith("cus_loser");
    expect(m.sessionsList.mock.calls[0][0].customer).toBe("cus_winner");
  });

  it("throws when the race winner's row cannot be found", async () => {
    m.custFindFirst.mockResolvedValue(undefined);
    m.customersCreate.mockResolvedValue({ id: "cus_loser" });
    m.returning.mockResolvedValue([]);
    m.customersDel.mockResolvedValue({});

    await expect(createCheckoutSession(input)).rejects.toThrow(
      "Failed to resolve billing customer for user-1",
    );
  });

  it("throws when Stripe returns a session without a URL", async () => {
    m.sessionsCreate.mockResolvedValue({ url: null });

    await expect(createCheckoutSession(input)).rejects.toThrow(
      "Stripe Checkout session did not return a URL",
    );
  });
});
