// @vitest-environment node
// Every app mutation is gated on a signed-in user. Two deliberate exceptions:
// the Stripe webhook (verified by signature) and run promotion (verified by an
// independently signed authority grant, Never #0001).
import { readdirSync, statSync } from "node:fs";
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

type Handler = (request: Request, context: unknown) => Promise<Response>;

// Read the module's real exports, not its source text, so `export const POST =`
// and `export { POST }` are swept like `export async function POST`.
const handlers = (
  await Promise.all(
    routeFiles(API)
      .map((path) => path.slice(API.length + 1))
      .filter((file) => !EXEMPT.has(file))
      .map(async (file) => {
        const mod = (await import(`./${file.replace(/\.ts$/, "")}`)) as Record<
          string,
          Handler
        >;
        return MUTATIONS.filter((method) => method in mod).map(
          (method) => [file, method, mod[method]!] as const,
        );
      }),
  )
).flat();

describe("mutation routes require a session", () => {
  beforeEach(() => {
    auth.mockReset();
  });

  it("finds the routes it is meant to guard", () => {
    expect(handlers.length).toBeGreaterThanOrEqual(12);
  });

  it.each(handlers)(
    "%s %s answers 401 without reading the body when there is no session",
    async (file, method, handler) => {
      auth.mockResolvedValue(null);
      const form = new FormData();
      form.set(
        "file",
        new File(["synthetic"], "fixture.txt", { type: "text/plain" }),
      );
      const request = new Request("http://localhost/api/x", {
        method,
        ...(file === "assets/upload/route.ts"
          ? { body: form }
          : {
              body: JSON.stringify({ rawText: "x", title: "x" }),
              headers: { "content-type": "application/json" },
            }),
      });
      const json = vi.spyOn(request, "json");
      const formData = vi.spyOn(request, "formData");
      const response = await handler(request, {
        params: Promise.resolve({
          id: "00000000-0000-0000-0000-000000000000",
        }),
      });
      expect(response.status).toBe(401);
      expect(json).not.toHaveBeenCalled();
      expect(formData).not.toHaveBeenCalled();
      expect(request.bodyUsed).toBe(false);
    },
  );
});
