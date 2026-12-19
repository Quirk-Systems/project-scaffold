// @vitest-environment node
// Every app mutation is gated on a signed-in user. Two deliberate exceptions:
// the Stripe webhook (verified by signature) and run promotion (verified by an
// independently signed authority grant, Never #0001).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));

const EXEMPT = new Set([
  "webhooks/stripe/route.ts",
  "runs/[id]/promote/route.ts",
  "auth/[...nextauth]/route.ts",
]);
const MUTATIONS = ["POST", "PUT", "PATCH", "DELETE"] as const;
const API = join(process.cwd(), "src/app/api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

const handlers = routeFiles(API).flatMap((path) => {
  const relative = path.slice(API.length + 1);
  if (EXEMPT.has(relative)) return [];
  const source = readFileSync(path, "utf8");
  return MUTATIONS.filter((method) =>
    source.includes(`export async function ${method}(`),
  ).map((method) => [relative, method] as const);
});

describe("mutation routes require a session", () => {
  beforeEach(() => {
    auth.mockReset();
  });

  it("finds the routes it is meant to guard", () => {
    expect(handlers.length).toBeGreaterThanOrEqual(12);
  });

  it.each(handlers)(
    "%s %s answers 401 without a session",
    async (file, method) => {
      auth.mockResolvedValue(null);
      const mod = (await import(`./${file.replace(/\.ts$/, "")}`)) as Record<
        string,
        (request: Request, context: unknown) => Promise<Response>
      >;
      const response = await mod[method]!(
        new Request("http://localhost/api/x", {
          method,
          body: JSON.stringify({ rawText: "x", title: "x" }),
          headers: { "content-type": "application/json" },
        }),
        {
          params: Promise.resolve({
            id: "00000000-0000-0000-0000-000000000000",
          }),
        },
      );
      expect(response.status).toBe(401);
    },
  );
});
