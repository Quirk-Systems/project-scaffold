// @vitest-environment node
// The sibling embeddings.test.ts exercises the real offline fallback with no
// provider configured. This file mocks the provider instead, to pin what
// embedAssetText() sends it.
import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  embedText: vi.fn(),
  isConfigured: vi.fn(),
}));

vi.mock("@/lib/ai/embeddings", () => ({
  embedText: mocks.embedText,
  isEmbeddingsConfigured: mocks.isConfigured,
  getConfiguredEmbeddingModel: () => "text-embedding-3-small",
  EMBEDDING_INPUT_MAX_CHARS: 8000,
}));

import {
  embedAssetText,
  EMBEDDING_DIMENSIONS,
  HASH_EMBEDDING_MODEL,
} from "./embeddings";

const LIMIT = 8000;
const providerVector = () => new Array<number>(EMBEDDING_DIMENSIONS).fill(0.5);

describe("embedAssetText provider input", () => {
  beforeEach(() => {
    mocks.embedText.mockReset();
    mocks.isConfigured.mockReset();
    mocks.isConfigured.mockReturnValue(true);
    mocks.embedText.mockResolvedValue({ ok: true, value: providerVector() });
  });

  it("truncates an over-long asset to the shared input ceiling", async () => {
    // Without this the provider rejects the request for exceeding its context
    // window, the row silently falls back to the hash, and the asset is absent
    // from provider-model search until the backfill repairs it.
    const { model } = await embedAssetText("x".repeat(LIMIT * 3));

    expect(mocks.embedText).toHaveBeenCalledTimes(1);
    expect(mocks.embedText.mock.calls[0]![0]).toHaveLength(LIMIT);
    expect(model).toBe("text-embedding-3-small");
  });

  it("sends shorter text through unchanged", async () => {
    await embedAssetText("dreamy lo-fi pads");

    expect(mocks.embedText).toHaveBeenCalledWith("dreamy lo-fi pads");
  });

  it("falls back to the hash, tagged as such, when the provider fails", async () => {
    mocks.embedText.mockResolvedValue({ ok: false, error: new Error("429") });

    const { embedding, model } = await embedAssetText("some asset");

    expect(model).toBe(HASH_EMBEDDING_MODEL);
    expect(embedding).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it("does not call the provider when none is configured", async () => {
    mocks.isConfigured.mockReturnValue(false);

    const { model } = await embedAssetText("some asset");

    expect(mocks.embedText).not.toHaveBeenCalled();
    expect(model).toBe(HASH_EMBEDDING_MODEL);
  });
});
