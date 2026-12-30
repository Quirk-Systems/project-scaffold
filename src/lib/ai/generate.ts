import type Anthropic from "@anthropic-ai/sdk";

import { getAnthropic, DEFAULT_MODEL } from "./client";
import { composeSystem } from "./compose";
import type { PersonaName } from "./personas";
import type { RegisterName } from "./registers";

export type Effort = NonNullable<
  Anthropic.Beta.Messages.BetaOutputConfig["effort"]
>;

export type GenerateOptions = {
  persona?: PersonaName;
  register?: RegisterName;
  model?: string;
  // Ceiling on thinking plus reply, not on the reply alone: models that always
  // think spend part of it reasoning, so a limit sized for the reply cuts the
  // reply off. Control length in the prompt; raise this only for long output.
  maxTokens?: number;
  // Default "low": this layer is conversational and latency-sensitive.
  effort?: Effort;
  // Ask for adaptive thinking. Unset keeps thinking off where the model allows
  // it; elsewhere `effort` is what keeps it brief (see DISABLE_ALWAYS).
  thinking?: boolean;
};

// Stays within the SDK's non-streaming request timeout.
const DEFAULT_MAX_TOKENS = 16000;

// Legacy tiers predate adaptive thinking: they 400 on the adaptive shape, and
// leaving the field out means thinking is off. Gated by this finite list so a
// newly released model is never wrongly treated as legacy.
const LEGACY_THINKING_MODELS =
  /^claude-(3-|haiku-4-|opus-4-[0-5](?!\d)|sonnet-4-[0-5](?!\d))/;

// Models that accept `thinking: {type: "disabled"}` — at any effort, or only
// at effort `high` or below. This is deliberately an allow-list. Claude Opus
// 5.5, Claude Sonnet 5.5 and the Fable and Mythos families always think and
// 400 on `disabled` at every effort, and newer models follow them, so an
// unrecognised model fails safe: it thinks briefly at the requested effort
// instead of having every request rejected.
const DISABLE_ALWAYS = /^claude-(opus-4-[678]|sonnet-4-6|sonnet-5)$/;
const DISABLE_UP_TO_HIGH = /^claude-(opus-5|haiku-5-5)$/;

/**
 * The `thinking` request field for a model, given whether the caller wants
 * thinking. Throws when thinking is requested on a model that cannot run
 * adaptive thinking; returns `{}` wherever sending a value would be rejected.
 */
export function thinkingParam(
  model: string,
  wantThinking: boolean | undefined,
  effort: Effort | undefined,
): { thinking?: { type: "adaptive" } | { type: "disabled" } } {
  if (wantThinking) {
    // Fail loudly rather than send a shape the model will reject: callers on
    // these tiers should use the SDK directly with manual extended thinking.
    if (LEGACY_THINKING_MODELS.test(model)) {
      throw new Error(
        `thinking maps to adaptive thinking, which ${model} does not support; ` +
          "use the Anthropic SDK directly with manual extended thinking for this model",
      );
    }
    return { thinking: { type: "adaptive" } };
  }
  // Where it is accepted, state "off": omitting the field can turn thinking on.
  const accepted =
    DISABLE_ALWAYS.test(model) ||
    (DISABLE_UP_TO_HIGH.test(model) && effort !== "xhigh" && effort !== "max");
  return accepted ? { thinking: { type: "disabled" } } : {};
}

// Models for which a refused request is re-run on a fallback model inside the
// same call. The "default" form routes by refusal category, so there is no
// fallback model list to keep current.
const FALLBACK_SUPPORTED = /^claude-(opus-5(-5)?|fable-5-[12]|sonnet-5-5)$/;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Server-side refusal fallback for models that support it, otherwise `{}`. */
export function fallbackParams(model: string): {
  betas?: [typeof FALLBACK_BETA];
  fallbacks?: "default";
} {
  return FALLBACK_SUPPORTED.test(model)
    ? { betas: [FALLBACK_BETA], fallbacks: "default" }
    : {};
}

const INCOMPLETE_MESSAGES = {
  refusal: "the model declined the request, including on its fallback",
  max_tokens: "the reply hit max_tokens before it finished",
  model_context_window_exceeded:
    "the reply filled the model's context window before it finished",
} as const;

export type IncompleteStopReason = keyof typeof INCOMPLETE_MESSAGES;

/** A reply that was declined, or cut off before it finished. */
export class IncompleteGenerationError extends Error {
  constructor(readonly stopReason: IncompleteStopReason) {
    super(INCOMPLETE_MESSAGES[stopReason]);
    this.name = "IncompleteGenerationError";
  }
}

/** Throws unless the reply ran to completion. */
function assertComplete({
  stop_reason,
}: Pick<Anthropic.Beta.Messages.BetaMessage, "stop_reason">): void {
  if (stop_reason !== null && stop_reason in INCOMPLETE_MESSAGES) {
    throw new IncompleteGenerationError(stop_reason as IncompleteStopReason);
  }
}

function buildParams(prompt: string, options: GenerateOptions) {
  const model = options.model ?? DEFAULT_MODEL;
  // `effort` 400s on models without it (e.g. Haiku 4.5). Default it only for
  // the known-good default model; when the caller overrides the model, send
  // effort only if they asked for it explicitly.
  const effort =
    options.effort ?? (model === DEFAULT_MODEL ? ("low" as const) : undefined);
  return {
    model,
    max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    system: composeSystem(options.persona, options.register),
    ...(effort ? { output_config: { effort } } : {}),
    ...thinkingParam(model, options.thinking, effort),
    ...fallbackParams(model),
    messages: [{ role: "user" as const, content: prompt }],
  };
}

/**
 * Generate a complete reply. Throws IncompleteGenerationError rather than
 * returning text that was refused or cut off, so a caller can never mistake a
 * truncated reply for a finished one.
 */
export async function generateText(
  prompt: string,
  options: GenerateOptions = {},
): Promise<string> {
  const message = await getAnthropic().beta.messages.create(
    buildParams(prompt, options),
  );
  assertComplete(message);
  // Read by block type, not position: a reply can open with `thinking` blocks.
  return message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
}

// Returns the raw BetaMessageStream for advanced use (events, .finalMessage()).
// The beta namespace carries the refusal-fallback parameter.
export function createStream(prompt: string, options: GenerateOptions = {}) {
  return getAnthropic().beta.messages.stream(buildParams(prompt, options));
}

// Convenience generator yielding text deltas — pipe to an SSE/Response stream
// or a typing-effect UI. Thinking deltas are skipped. Throws
// IncompleteGenerationError once the stream ends if the reply was refused or
// cut off, since the text already yielded is then not the whole answer.
export async function* streamText(
  prompt: string,
  options: GenerateOptions = {},
): AsyncGenerator<string> {
  const stream = createStream(prompt, options);
  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }
  assertComplete(await stream.finalMessage());
}
