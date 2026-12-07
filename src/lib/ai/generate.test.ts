// @vitest-environment node
// Node rather than jsdom: client.ts reads server-only env at import, which
// t3-env forbids when `window` exists.
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());

vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  getAnthropic: () => ({ beta: { messages: { create } } }),
}));

import { DEFAULT_MODEL } from "./client";
import {
  fallbackParams,
  generateText,
  IncompleteGenerationError,
  thinkingParam,
} from "./generate";

describe("thinkingParam", () => {
  // These models return a 400 for `thinking: {type: "disabled"}` at every
  // effort level. Sending it would reject every default call.
  it.each([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-fable-5-2",
    "claude-mythos-5-2",
  ])("never sends `disabled` to %s, which always thinks", (model) => {
    expect(thinkingParam(model, false, "low")).toEqual({});
    expect(thinkingParam(model, undefined, "max")).toEqual({});
  });

  it("fails safe on a model it does not recognise", () => {
    // Newer models follow Opus 5.5 in rejecting `disabled`; leaving the field
    // out costs brief thinking instead of a rejected request.
    expect(thinkingParam("claude-opus-6", false, "low")).toEqual({});
  });

  it("keeps thinking off where `disabled` is accepted", () => {
    for (const model of [
      "claude-opus-4-7",
      "claude-opus-4-8",
      "claude-sonnet-4-6",
      "claude-sonnet-5",
    ]) {
      expect(thinkingParam(model, false, "max")).toEqual({
        thinking: { type: "disabled" },
      });
    }
  });

  it("sends `disabled` to Opus 5 and Haiku 5.5 only at effort high or below", () => {
    for (const model of ["claude-opus-5", "claude-haiku-5-5"]) {
      expect(thinkingParam(model, false, "high")).toEqual({
        thinking: { type: "disabled" },
      });
      expect(thinkingParam(model, false, "xhigh")).toEqual({});
      expect(thinkingParam(model, false, "max")).toEqual({});
    }
  });

  it("does not mistake Opus 5.5 for Opus 5", () => {
    expect(thinkingParam("claude-opus-5-5", false, "high")).toEqual({});
    expect(thinkingParam("claude-opus-5", false, "high")).toEqual({
      thinking: { type: "disabled" },
    });
  });

  it("requests adaptive thinking on any modern model", () => {
    for (const model of [
      "claude-opus-5-5",
      "claude-opus-4-7",
      "claude-opus-6",
    ]) {
      expect(thinkingParam(model, true, "low")).toEqual({
        thinking: { type: "adaptive" },
      });
    }
  });

  it("leaves legacy tiers alone when thinking is off and refuses it when on", () => {
    expect(thinkingParam("claude-haiku-4-5", false, undefined)).toEqual({});
    expect(() => thinkingParam("claude-haiku-4-5", true, undefined)).toThrow(
      /does not support/,
    );
  });
});

describe("fallbackParams", () => {
  it("enables category-routed refusal fallback where supported", () => {
    for (const model of [
      "claude-opus-5-5",
      "claude-opus-5",
      "claude-fable-5-2",
      "claude-sonnet-5-5",
    ]) {
      expect(fallbackParams(model)).toEqual({
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    }
  });

  it("sends nothing to models without server-side fallback", () => {
    expect(fallbackParams("claude-opus-4-7")).toEqual({});
    expect(fallbackParams("claude-haiku-5-5")).toEqual({});
  });
});

describe("generateText", () => {
  const reply = (
    stop_reason: string,
    content: Array<Record<string, unknown>>,
  ) => ({ stop_reason, content });

  beforeEach(() => {
    create.mockReset();
  });

  it("defaults to Claude Opus 5.5 at low effort, with headroom and fallback", async () => {
    create.mockResolvedValue(reply("end_turn", [{ type: "text", text: "hi" }]));

    await generateText("hello");

    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
    const params = create.mock.calls[0]![0];
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.output_config).toEqual({ effort: "low" });
    // The field whose `disabled` value Opus 5.5 rejects must be absent.
    expect(params).not.toHaveProperty("thinking");
    // Room for thinking as well as the reply.
    expect(params.max_tokens).toBe(16000);
    expect(params.fallbacks).toBe("default");
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
  });

  it("reads text by block type when the reply opens with thinking", async () => {
    create.mockResolvedValue(
      reply("end_turn", [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: "Two " },
        { type: "text", text: "sentences." },
      ]),
    );

    await expect(generateText("pitch it")).resolves.toBe("Two sentences.");
  });

  it("throws instead of returning a reply cut off by max_tokens", async () => {
    create.mockResolvedValue(
      reply("max_tokens", [{ type: "text", text: "Exactly one person can" }]),
    );

    const failure = generateText("pitch it").catch((error) => error);
    await expect(failure).resolves.toBeInstanceOf(IncompleteGenerationError);
    await expect(failure).resolves.toMatchObject({ stopReason: "max_tokens" });
  });

  it("throws when the whole fallback chain declines", async () => {
    create.mockResolvedValue(reply("refusal", []));

    await expect(generateText("x")).rejects.toMatchObject({
      name: "IncompleteGenerationError",
      stopReason: "refusal",
    });
  });

  it("sends no effort to an overridden model unless asked", async () => {
    create.mockResolvedValue(reply("end_turn", [{ type: "text", text: "ok" }]));

    await generateText("x", { model: "claude-haiku-4-5" });

    const params = create.mock.calls[0]![0];
    expect(params).not.toHaveProperty("output_config");
    expect(params).not.toHaveProperty("fallbacks");
  });
});
