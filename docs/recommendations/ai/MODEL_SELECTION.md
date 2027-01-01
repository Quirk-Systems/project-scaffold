# Model Selection

> Wrong model = wrong tradeoffs. Right model = fast + cheap + good enough.

<!-- Model IDs and prices revalidated 2026-12-29 against Anthropic's published model table. Prices change: check the pricing page before relying on the numbers below. -->

---

## Current Claude Models

| Model             | ID                  | Best For                                           | Context | Input / Output per 1M tokens                                |
| ----------------- | ------------------- | -------------------------------------------------- | ------- | ----------------------------------------------------------- |
| Claude Fable 5.2  | `claude-fable-5-2`  | The hardest reasoning and long-horizon agent work  | 1M      | $8 / $40                                                    |
| Claude Opus 5.6   | `claude-opus-5-6`   | **The default**: complex reasoning, coding, agents | 1M      | $4 / $20                                                    |
| Claude Sonnet 5.6 | `claude-sonnet-5-6` | Everyday coding and agent work at lower cost       | 1M      | $2 / $10                                                    |
| Claude Haiku 5.5  | `claude-haiku-5-5`  | Fast extraction, classification, high volume       | 1M      | $0.10 / $0.50 up to 100K prompt tokens; $0.50 / $2.50 above |

These are the Claude API IDs: use them exactly as written, with no date suffix. Amazon Bedrock, Google Cloud and Microsoft Foundry use their own IDs for the same models (on Bedrock, for example, `global.anthropic.claude-opus-5-6`), so take those from the platform IDs in Anthropic's [models overview](https://platform.claude.com/docs/en/models/overview). Opus 5.6 and Sonnet 5.6 replaced the 5.5 models on 2026-12-21 at the same prices; before switching, read the [migration guide](https://platform.claude.com/docs/en/about-claude/models/migration-guide). If your organization uses zero data retention, or you call Claude through a cloud platform, check the data retention requirements that apply to you before choosing Opus 5.6 or Fable 5.2.

---

## Decision Framework

```
Default for anything non-trivial
  → Opus 5.6

Do you need the most capable model available, and is the cost worth it?
  → Fable 5.2

Is the task everyday code generation, refactoring, or tool use, and cost matters?
  → Sonnet 5.6

Is the task extraction, classification, summarization, or simple Q&A?
  → Haiku 5.5

Is this a high-volume pipeline where cost matters?
  → Measure Opus 5.6 at low effort first, then Sonnet or Haiku on the same sample
```

Before building a multi-model cascade, measure the simpler alternative: the strongest model at lower `effort` on the same tasks. Lower effort on current models often matches an older or smaller model at high effort, and one model keeps one prompt cache (caches are per model, so a cascade gives up cache reuse between its models). Compare cost per completed task, not per request.

---

## Task → Model Mapping

| Task                                    | Recommended Model       | Why                                           |
| --------------------------------------- | ----------------------- | --------------------------------------------- |
| Architecture design, trade-off analysis | Opus 5.6                | Needs deep reasoning                          |
| Feature implementation (non-trivial)    | Opus 5.6                | Code quality matters more than per-token cost |
| Bug fix (small, contained)              | Sonnet 5.6              | Fast, accurate enough                         |
| Code review                             | Opus 5.6                | Missed issues cost more than tokens           |
| Test generation                         | Sonnet 5.6              | Reliable output format                        |
| Documentation generation                | Haiku 5.5               | Extraction task, low complexity               |
| Summarization                           | Haiku 5.5               | Pattern match, little reasoning needed        |
| Classification / labeling               | Haiku 5.5               | High throughput, simple task                  |
| JSON extraction from unstructured text  | Haiku 5.5               | Fast, cheap; pair with structured outputs     |
| Complex debugging across many files     | Opus 5.6 or Fable 5.2   | Needs to hold full context and reason         |
| Multi-step agentic task                 | Opus 5.6                | Reliable tool use over long horizons          |
| Subagent in a parallel pipeline         | Sonnet 5.6 or Haiku 5.5 | Many parallel tasks, so cost matters          |

---

## Effort, not model, is the first dial

Every current model takes `output_config: { effort }` (`low` | `medium` | `high` | `xhigh` | `max`). Effort trades thoroughness against tokens within one model, and it is the first lever to try before switching models.

- **Opus 5.6, Sonnet 5.6 and Haiku 5.5 default to `medium`**; Fable 5.2 defaults to `high`. Set it explicitly.
- Coding and long-horizon agent work respond strongly to higher effort; chat and classification usually do well at `low`.
- Thinking cannot be turned off on Fable 5.2, Opus 5.6 or Sonnet 5.6. To make a route cheaper or faster, lower effort instead.

---

## Context Window Usage

1M tokens on all current models. Practical limits:

| Content Type                    | Approximate Token Count |
| ------------------------------- | ----------------------- |
| 1 line of code                  | ~3-5 tokens             |
| 100 lines of code               | ~400-600 tokens         |
| 1000 lines of code              | ~4,000-6,000 tokens     |
| Full 300-line file              | ~1,500-2,000 tokens     |
| 10 moderate files               | ~15,000-25,000 tokens   |
| Full small codebase (~50 files) | ~75,000-150,000 tokens  |

Rule: Don't send more context than the model needs. A larger window doesn't make irrelevant context free: it still costs tokens and degrades focus. Count real inputs with `client.messages.countTokens()` rather than estimating.

---

## Cost Estimation (Approximate)

```typescript
// Rough cost estimator: USD per million tokens. Prices change, so check the pricing page.
const PRICING = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-6": { input: 4, output: 20 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 }, // prompts up to 100K tokens
} as const;

// Haiku 5.5 charges more once a prompt passes 100K input tokens.
const HAIKU_LONG_PROMPT = {
  threshold: 100_000,
  input: 0.5,
  output: 2.5,
} as const;

type Model = keyof typeof PRICING;

function estimateCost(inputTokens: number, outputTokens: number, model: Model) {
  const p =
    model === "claude-haiku-5-5" && inputTokens > HAIKU_LONG_PROMPT.threshold
      ? HAIKU_LONG_PROMPT
      : PRICING[model];
  // Return dollars as a number: cheap requests cost fractions of a cent, and
  // rounding each one to 4 places would hide real spend at volume.
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

// estimateCost(100, 20, "claude-haiku-5-5") → 0.00002; a million of them ≈ $20

// Example: 1000 requests, 2k tokens in, 500 tokens out
// Haiku 5.5:  ~$0.45
// Sonnet 5.6: ~$9.00
// Opus 5.6:   ~$18.00
// Fable 5.2:  ~$36.00
```

For agentic tasks multiply by average number of turns. Prompt caching cuts the cost of repeated prefixes by roughly 90%, so cache a stable system prompt before reaching for a cheaper model.

---

## Switching Models in Code

```typescript
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

const MODEL_CONFIG = {
  planning: "claude-opus-5-6",
  coding: "claude-sonnet-5-6",
  extraction: "claude-haiku-5-5",
} as const;

type TaskType = keyof typeof MODEL_CONFIG;

async function runWithModel(task: string, taskType: TaskType) {
  return client.messages.create({
    model: MODEL_CONFIG[taskType],
    max_tokens: 16000,
    messages: [{ role: "user", content: task }],
  });
}
```

---

## When to Upgrade Model

Raise effort first. Upgrade from Haiku → Sonnet → Opus when, at a sensible effort:

- Output quality is consistently insufficient for the task
- The model misses edge cases that matter
- Complex instructions aren't being followed

Upgrade from Opus → Fable when:

- Multi-step reasoning still leads to wrong conclusions at high effort
- The model gives up on hard, long-horizon problems
- You need the strongest result for a high-stakes decision and the higher price is justified

---

## Batch API (Cost Optimization)

For non-real-time tasks, use the Batch API for 50% cost reduction:

```typescript
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

// Create a batch
const batch = await client.messages.batches.create({
  requests: items.map((item, i) => ({
    custom_id: `request-${i}`,
    params: {
      model: "claude-haiku-5-5",
      max_tokens: 4000, // Haiku 5.5 thinks by default; thinking counts toward this
      messages: [{ role: "user", content: item.prompt }],
    },
  })),
});

// Poll for completion
let result = await client.messages.batches.retrieve(batch.id);
while (result.processing_status !== "ended") {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  result = await client.messages.batches.retrieve(batch.id);
}

// Retrieve results. They arrive in any order: key them by custom_id, never by position.
const incomplete: string[] = []; // errored, expired, canceled, or cut off: retry or report these
for await (const item of await client.messages.batches.results(batch.id)) {
  // "succeeded" means the request ran, not that the answer is complete: check
  // that it ended normally before using it.
  if (
    item.result.type === "succeeded" &&
    item.result.message.stop_reason === "end_turn"
  ) {
    // process item.result.message
  } else {
    incomplete.push(item.custom_id);
  }
}
```

Use for: bulk classification, content generation pipelines, overnight processing tasks.
