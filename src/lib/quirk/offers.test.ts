// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  env: { ANTHROPIC_API_KEY: undefined as string | undefined },
}));
vi.mock("@/lib/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai")>()),
  generateText: mocks.generateText,
}));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) =>
        key === "ANTHROPIC_API_KEY"
          ? mocks.env.ANTHROPIC_API_KEY
          : Reflect.get(target, key),
    }),
  };
});

import { fallbackPitch, buildPitchPrompt, writePitch } from "./offers";
import { scoreText } from "./scoring";

describe("fallbackPitch", () => {
  it("names the strongest score axis", () => {
    const scores = scoreText(
      "Buy this limited offer now — a hilarious, unhinged deal!",
    );
    const pitch = fallbackPitch("Test Drop", scores);
    expect(pitch).toContain("Test Drop — one of one.");
    expect(pitch).toContain("Claimed once, gone forever.");
    expect(pitch).toMatch(/Peak [a-z ]+\./);
  });

  it("works without scores (media assets)", () => {
    const pitch = fallbackPitch("Golden Hour Print", null);
    expect(pitch).toBe(
      "Golden Hour Print — one of one. Curated signal. Claimed once, gone forever.",
    );
  });
});

describe("buildPitchPrompt", () => {
  it("embeds title, signal, and material excerpt", () => {
    const scores = scoreText("some text");
    const prompt = buildPitchPrompt("My Drop", "the raw material", scores);
    expect(prompt).toContain('titled "My Drop"');
    expect(prompt).toContain("the raw material");
    expect(prompt).toContain("quality:");
  });

  it("marks media assets without raw text", () => {
    const prompt = buildPitchPrompt("Photo Drop", null, null);
    expect(prompt).toContain("(visual/media asset)");
    expect(prompt).toContain("unscored");
  });

  it("truncates long material to keep the prompt bounded", () => {
    const prompt = buildPitchPrompt("Long", "x".repeat(5000), null);
    expect(prompt.length).toBeLessThan(1500);
  });
});

describe("writePitch", () => {
  const fallback = fallbackPitch("Drop", null);

  beforeEach(() => {
    mocks.generateText.mockReset();
    mocks.env.ANTHROPIC_API_KEY = "test-key";
  });

  it("uses the deterministic pitch without calling the model when unconfigured", async () => {
    mocks.env.ANTHROPIC_API_KEY = undefined;
    await expect(writePitch("Drop", null, null, "hype")).resolves.toBe(
      fallback,
    );
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("returns the trimmed model pitch in the requested register", async () => {
    mocks.generateText.mockResolvedValue("  One of one.  ");
    await expect(writePitch("Drop", null, null, "hype")).resolves.toBe(
      "One of one.",
    );
    expect(mocks.generateText).toHaveBeenCalledWith(expect.any(String), {
      register: "hype",
    });
  });

  // A refused or truncated reply rejects; neither may reach a one-of-one.
  it.each([
    ["a rejected generation", () => Promise.reject(new Error("refusal"))],
    ["a blank reply", () => Promise.resolve("   ")],
  ])("falls back on %s", async (_, outcome) => {
    mocks.generateText.mockImplementation(outcome);
    await expect(writePitch("Drop", null, null, "hype")).resolves.toBe(
      fallback,
    );
  });
});
