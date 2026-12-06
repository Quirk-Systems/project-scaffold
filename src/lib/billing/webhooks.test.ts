// @vitest-environment node
// Env vars MUST be set before any import that loads src/lib/env.ts,
// because env validation runs at module load.
process.env.STRIPE_SECRET_KEY = "sk_test_dummy";

import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import type { db as realDb } from "@/lib/db";

const retrieve = vi.fn();
vi.mock("./client", () => ({
  getStripe: () => ({ subscriptions: { retrieve } }),
}));

const { handleStripeEvent } = await import("./webhooks");

type Recorder = {
  database: typeof realDb;
  deletes: number;
  upserts: Record<string, unknown>[];
  updates: Record<string, unknown>[];
};

/**
 * Minimal stand-in for the Drizzle handle `handleStripeEvent` accepts. It
 * records the writes rather than performing them, so each test asserts on
 * what the handler decided to persist.
 */
function recordingDb(customerRow: unknown = { id: "cus_row", userId: "u_1" }) {
  const state = {
    deletes: 0,
    upserts: [] as Record<string, unknown>[],
    // The conflict-update payload is what actually persists when the
    // subscription row already exists — the common case. Recording only the
    // insert `values` would leave that path unasserted, so a hardcoded status
    // or a dropped field in `set` would pass every test below.
    updates: [] as Record<string, unknown>[],
  };
  const database = {
    query: { customers: { findFirst: async () => customerRow } },
    delete: () => ({
      where: async () => {
        state.deletes += 1;
      },
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        state.upserts.push(values);
        return {
          onConflictDoUpdate: async (config: {
            set: Record<string, unknown>;
          }) => {
            state.updates.push(config.set);
          },
        };
      },
    }),
  };
  return { database, state } as unknown as {
    database: Recorder["database"];
    state: {
      deletes: number;
      upserts: Record<string, unknown>[];
      updates: Record<string, unknown>[];
    };
  };
}

/** A subscription as the basil (2025-03-31+) API shape returns it. */
function basilSubscription(over: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    status: "active",
    customer: "cus_stripe",
    cancel_at_period_end: false,
    items: {
      data: [{ price: { id: "price_1" }, current_period_end: 1_900_000_000 }],
    },
    ...over,
  } as unknown as Stripe.Subscription;
}

function event(type: string, object: unknown): Stripe.Event {
  return { type, data: { object } } as unknown as Stripe.Event;
}

beforeEach(() => {
  retrieve.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("handleStripeEvent", () => {
  it("ignores the event snapshot and persists Stripe's current truth", async () => {
    // The ordering guard: a delayed `updated` event can carry stale state.
    // The handler must re-fetch, so the stale snapshot must not reach the row.
    retrieve.mockResolvedValue(basilSubscription({ status: "active" }));
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("customer.subscription.updated", {
        id: "sub_1",
        status: "past_due",
      }),
      database,
    );

    expect(retrieve).toHaveBeenCalledWith("sub_1");
    expect(state.upserts).toHaveLength(1);
    expect(state.upserts[0].status).toBe("active");
    // An existing row is updated through `set`, so the stale snapshot must not
    // reach that payload either.
    expect(state.updates[0].status).toBe("active");
  });

  it("deletes rather than upserts when Stripe reports the subscription canceled", async () => {
    retrieve.mockResolvedValue(basilSubscription({ status: "canceled" }));
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      database,
    );

    expect(state.deletes).toBe(1);
    expect(state.upserts).toHaveLength(0);
  });

  it("deletes on customer.subscription.deleted without calling Stripe", async () => {
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("customer.subscription.deleted", { id: "sub_1" }),
      database,
    );

    expect(retrieve).not.toHaveBeenCalled();
    expect(state.deletes).toBe(1);
  });

  it("reads current_period_end from the item (basil) and the subscription (pre-basil)", async () => {
    const { database, state } = recordingDb();

    retrieve.mockResolvedValue(basilSubscription());
    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      database,
    );

    // Pre-basil: no item-level field, value sits on the subscription instead.
    retrieve.mockResolvedValue(
      basilSubscription({
        items: { data: [{ price: { id: "price_1" } }] },
        current_period_end: 1_800_000_000,
      }),
    );
    await handleStripeEvent(
      event("customer.subscription.updated", { id: "sub_1" }),
      database,
    );

    expect(state.upserts[0].currentPeriodEnd).toEqual(
      new Date(1_900_000_000 * 1000),
    );
    expect(state.upserts[1].currentPeriodEnd).toEqual(
      new Date(1_800_000_000 * 1000),
    );
    // Both shapes must also reach the update payload, or renewals would stop
    // extending the period on rows that already exist.
    expect(state.updates[0].currentPeriodEnd).toEqual(
      new Date(1_900_000_000 * 1000),
    );
    expect(state.updates[1].currentPeriodEnd).toEqual(
      new Date(1_800_000_000 * 1000),
    );
  });

  it.each([
    [
      "basil invoice.parent",
      { parent: { subscription_details: { subscription: "sub_basil" } } },
      "sub_basil",
    ],
    ["legacy top-level string", { subscription: "sub_legacy" }, "sub_legacy"],
    [
      "legacy top-level object",
      { subscription: { id: "sub_object" } },
      "sub_object",
    ],
  ])(
    "resolves the subscription on invoice.payment_failed from %s",
    async (_label, invoice, expected) => {
      retrieve.mockResolvedValue(basilSubscription({ id: expected }));
      const { database } = recordingDb();

      await handleStripeEvent(
        event("invoice.payment_failed", invoice),
        database,
      );

      expect(retrieve).toHaveBeenCalledWith(expected);
    },
  );

  it("records the real status on a failed first invoice instead of past_due", async () => {
    // A first-payment failure leaves the subscription `incomplete`. Writing
    // past_due here would make an unpaid signup look like a subscriber in grace.
    retrieve.mockResolvedValue(basilSubscription({ status: "incomplete" }));
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("invoice.payment_failed", { subscription: "sub_1" }),
      database,
    );

    expect(state.upserts[0].status).toBe("incomplete");
    expect(state.updates[0].status).toBe("incomplete");
  });

  it("does nothing when invoice.payment_failed carries no subscription", async () => {
    const { database, state } = recordingDb();

    await handleStripeEvent(event("invoice.payment_failed", {}), database);

    expect(retrieve).not.toHaveBeenCalled();
    expect(state.upserts).toHaveLength(0);
    expect(state.deletes).toBe(0);
  });

  it("skips the write when the subscription's customer is unknown locally", async () => {
    retrieve.mockResolvedValue(basilSubscription());
    const { database, state } = recordingDb(null);

    await handleStripeEvent(
      event("customer.subscription.created", { id: "sub_1" }),
      database,
    );

    expect(state.upserts).toHaveLength(0);
  });

  it("skips the write when the subscription has no items", async () => {
    retrieve.mockResolvedValue(basilSubscription({ items: { data: [] } }));
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("customer.subscription.created", { id: "sub_1" }),
      database,
    );

    expect(state.upserts).toHaveLength(0);
  });

  it.each([
    ["a missing subscription", {}],
    ["an unexpanded subscription object", { subscription: { id: "sub_1" } }],
  ])("ignores checkout.session.completed with %s", async (_label, session) => {
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("checkout.session.completed", session),
      database,
    );

    expect(retrieve).not.toHaveBeenCalled();
    expect(state.upserts).toHaveLength(0);
  });

  it("syncs checkout.session.completed when the subscription is a string", async () => {
    retrieve.mockResolvedValue(basilSubscription());
    const { database } = recordingDb();

    await handleStripeEvent(
      event("checkout.session.completed", { subscription: "sub_1" }),
      database,
    );

    expect(retrieve).toHaveBeenCalledWith("sub_1");
  });

  it("writes nothing for an event type it does not handle", async () => {
    const { database, state } = recordingDb();

    await handleStripeEvent(
      event("customer.created", { id: "cus_1" }),
      database,
    );

    expect(retrieve).not.toHaveBeenCalled();
    expect(state.upserts).toHaveLength(0);
    expect(state.deletes).toBe(0);
  });
});
