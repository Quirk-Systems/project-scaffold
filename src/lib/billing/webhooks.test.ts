// @vitest-environment node
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { retrieve, sharedWhere } = vi.hoisted(() => ({
  retrieve: vi.fn(),
  sharedWhere: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { delete: () => ({ where: sharedWhere }) },
}));
vi.mock("./client", () => ({
  getStripe: () => ({ subscriptions: { retrieve } }),
}));

import { handleStripeEvent } from "./webhooks";

type Db = Parameters<typeof handleStripeEvent>[1];

function fakeDb(customerRow: unknown = { id: "c-1", userId: "user-1" }) {
  const where = vi.fn().mockResolvedValue(undefined);
  const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn(() => ({ onConflictDoUpdate }));
  const findFirst = vi.fn().mockResolvedValue(customerRow);
  const database = {
    delete: vi.fn(() => ({ where })),
    insert: vi.fn(() => ({ values })),
    query: { customers: { findFirst } },
  };
  return {
    database: database as unknown as Db,
    where,
    values,
    onConflictDoUpdate,
    findFirst,
    raw: database,
  };
}

const event = (type: string, object: unknown) =>
  ({ type, data: { object } }) as unknown as Stripe.Event;

const subscription = (overrides: Record<string, unknown> = {}) => ({
  id: "sub_1",
  status: "active",
  customer: "cus_1",
  cancel_at_period_end: false,
  items: {
    data: [{ price: { id: "price_pro" }, current_period_end: 1_800_000_000 }],
  },
  ...overrides,
});

describe("handleStripeEvent", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    retrieve.mockReset();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it("syncs the subscription a completed checkout created", async () => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription());

    await handleStripeEvent(
      event("checkout.session.completed", { subscription: "sub_1" }),
      db.database,
    );

    expect(retrieve).toHaveBeenCalledWith("sub_1");
    expect(db.values).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        customerId: "c-1",
        stripeSubscriptionId: "sub_1",
        stripePriceId: "price_pro",
        status: "active",
        currentPeriodEnd: new Date(1_800_000_000 * 1000),
        cancelAtPeriodEnd: false,
      }),
    );
    expect(db.onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({
          status: "active",
          currentPeriodEnd: new Date(1_800_000_000 * 1000),
        }),
      }),
    );
  });

  it.each([null, { id: "sub_1" }])(
    "ignores a completed checkout without a subscription id (%j)",
    async (sub) => {
      const db = fakeDb();
      await handleStripeEvent(
        event("checkout.session.completed", { subscription: sub }),
        db.database,
      );
      expect(retrieve).not.toHaveBeenCalled();
    },
  );

  it.each([
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.paused",
    "customer.subscription.resumed",
  ])("re-fetches the subscription on %s", async (type) => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription({ status: "paused" }));

    await handleStripeEvent(event(type, { id: "sub_1" }), db.database);

    expect(retrieve).toHaveBeenCalledWith("sub_1");
    expect(db.values).toHaveBeenCalledWith(
      expect.objectContaining({ status: "paused" }),
    );
  });

  it("removes the local row when Stripe says the subscription is canceled", async () => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription({ status: "canceled" }));

    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      db.database,
    );

    expect(db.raw.delete).toHaveBeenCalled();
    expect(db.where).toHaveBeenCalled();
    expect(db.raw.insert).not.toHaveBeenCalled();
  });

  it("deletes the local row on customer.subscription.deleted", async () => {
    const db = fakeDb();

    await handleStripeEvent(
      event("customer.subscription.deleted", { id: "sub_1" }),
      db.database,
    );

    expect(db.raw.delete).toHaveBeenCalled();
    expect(db.where).toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each([
    [
      "basil invoice.parent shape",
      { parent: { subscription_details: { subscription: "sub_1" } } },
    ],
    ["legacy string subscription", { parent: null, subscription: "sub_1" }],
    ["legacy expanded subscription", { subscription: { id: "sub_1" } }],
  ])("syncs on invoice.payment_failed (%s)", async (_label, invoice) => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription({ status: "incomplete" }));

    await handleStripeEvent(
      event("invoice.payment_failed", invoice),
      db.database,
    );

    expect(retrieve).toHaveBeenCalledWith("sub_1");
    expect(db.values).toHaveBeenCalledWith(
      expect.objectContaining({ status: "incomplete" }),
    );
    expect(db.onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({ status: "incomplete" }),
      }),
    );
  });

  it("ignores a failed invoice that has no subscription", async () => {
    const db = fakeDb();
    await handleStripeEvent(event("invoice.payment_failed", {}), db.database);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("warns on unhandled event types", async () => {
    await handleStripeEvent(event("charge.refunded", {}), fakeDb().database);
    expect(warn).toHaveBeenCalledWith(
      "[stripe] unhandled event type: charge.refunded",
    );
  });

  it("resolves an expanded customer object and skips unknown customers", async () => {
    const db = fakeDb(null);
    retrieve.mockResolvedValue(subscription({ customer: { id: "cus_x" } }));

    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      db.database,
    );

    expect(warn).toHaveBeenCalledWith(
      "[stripe] received subscription sub_1 for unknown customer cus_x",
    );
    expect(db.raw.insert).not.toHaveBeenCalled();
  });

  it("skips a subscription with no items", async () => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription({ items: { data: [] } }));

    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      db.database,
    );

    expect(warn).toHaveBeenCalledWith(
      "[stripe] subscription sub_1 has no items",
    );
    expect(db.raw.insert).not.toHaveBeenCalled();
  });

  it("falls back to the pre-basil period end, then to null", async () => {
    const legacy = fakeDb();
    retrieve.mockResolvedValue(
      subscription({
        current_period_end: 1_700_000_000,
        items: { data: [{ price: { id: "price_pro" } }] },
      }),
    );
    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      legacy.database,
    );
    expect(legacy.values).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPeriodEnd: new Date(1_700_000_000 * 1000),
      }),
    );
    expect(legacy.onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({
          currentPeriodEnd: new Date(1_700_000_000 * 1000),
        }),
      }),
    );

    const none = fakeDb();
    retrieve.mockResolvedValue(
      subscription({ items: { data: [{ price: { id: "price_pro" } }] } }),
    );
    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      none.database,
    );
    expect(none.values).toHaveBeenCalledWith(
      expect.objectContaining({ currentPeriodEnd: null }),
    );
  });

  it("writes through the shared database client when none is passed", async () => {
    sharedWhere.mockResolvedValue(undefined);

    await handleStripeEvent(
      event("customer.subscription.deleted", { id: "sub_1" }),
    );

    expect(sharedWhere).toHaveBeenCalledTimes(1);
  });

  it("trusts Stripe's current state over a stale event snapshot", async () => {
    const db = fakeDb();
    retrieve.mockResolvedValue(subscription({ status: "active" }));

    await handleStripeEvent(
      event("customer.subscription.updated", {
        id: "sub_1",
        status: "past_due",
      }),
      db.database,
    );

    expect(db.values).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active" }),
    );
    expect(db.onConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({ status: "active" }),
      }),
    );
  });
});
