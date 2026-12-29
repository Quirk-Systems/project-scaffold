# Agent Patterns

> Agents are programs with Claude as the decision-making core. Design them like any program.

---

## The Fundamental Loop

```
Input → Claude → Decision → Tool Call → Result → Claude → Decision → ... → Output
```

Every agent is a variation on this loop. The differences are:

- What tools are available
- When to stop
- How errors are handled
- How many agents are running

---

## Pattern 1: Simple Agentic Loop

One agent, one task, stops when done.

```typescript
async function simpleAgent(task: string, tools: Tool[]) {
  const messages: MessageParam[] = [{ role: "user", content: task }];

  for (let turn = 0; turn < 20; turn++) {
    // max turns as safety net
    const response = await client.messages.create({
      model: "claude-sonnet-5-6",
      max_tokens: 16000, // thinking is always on and counts toward this
      tools,
      messages,
    });

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason === "end_turn") {
      return extractText(response.content);
    }

    if (response.stop_reason === "tool_use") {
      // Every call goes through runTool (see Tool Errors below), which enforces
      // the allowlist. Return all results in one user message.
      const results = await Promise.all(
        response.content
          .filter(
            (block): block is Anthropic.ToolUseBlock =>
              block.type === "tool_use",
          )
          .map(runTool),
      );
      messages.push({ role: "user", content: results });
      continue;
    }

    // Anything else (refusal, max_tokens, ...) must not loop: the next request
    // would end on this assistant turn and be rejected.
    throw new Error(`Agent stopped: ${response.stop_reason}`);
  }

  throw new Error("Agent exceeded max turns");
}
```

---

## Pattern 2: Orchestrator + Subagents

Orchestrator breaks task into parallel subtasks, delegates to specialist agents, synthesizes results.

```typescript
async function orchestrate(task: string) {
  // Step 1: Plan
  const plan = await planningAgent(task);
  // plan.subtasks: ["research X", "analyze Y", "write Z"]

  // Step 2: Execute in parallel
  const results = await Promise.all(
    plan.subtasks.map((subtask) => workerAgent(subtask)),
  );

  // Step 3: Synthesize
  return await synthesizerAgent(task, results);
}

// Worker is a simple agentic loop with domain-specific tools
async function workerAgent(subtask: string) {
  return simpleAgent(subtask, DOMAIN_TOOLS);
}
```

Best for: tasks that can be parallelized (research + analysis + writing simultaneously).
Cost: parallel agents = parallel cost. Budget accordingly.

---

## Pattern 3: Pipeline (Sequential)

Each stage's output is the next stage's input. Good for transformation chains.

```typescript
const pipeline: Array<(input: string) => Promise<string>> = [
  (input) => researchAgent(input), // gather information
  (input) => structureAgent(input), // organize it
  (input) => draftAgent(input), // write it
  (input) => reviewAgent(input), // critique it
  (input) => refineAgent(input), // improve it
];

async function runPipeline(initialInput: string): Promise<string> {
  let state = initialInput;
  for (const stage of pipeline) {
    state = await stage(state);
  }
  return state;
}
```

Best for: quality-critical content where each step genuinely builds on the last.

---

## Pattern 4: Evaluator-Optimizer

Generate, evaluate, improve. Loop until quality threshold met.

```typescript
async function evaluatorOptimizer(
  task: string,
  maxRounds = 5,
  threshold = 0.85,
) {
  let solution = await generatorAgent(task);

  for (let round = 0; round < maxRounds; round++) {
    const evaluation = await evaluatorAgent(task, solution);

    if (evaluation.score >= threshold) {
      return { solution, rounds: round + 1, finalScore: evaluation.score };
    }

    solution = await improverAgent(task, solution, evaluation.feedback);
  }

  return { solution, rounds: maxRounds, finalScore: 0 }; // best effort
}
```

Best for: code generation, content quality, when you need iteration toward a quality bar.

---

## Pattern 5: Map-Reduce

Process many items independently (map), combine results (reduce).

```typescript
async function mapReduce<T, R>(
  items: T[],
  mapper: (item: T) => Promise<R>,
  reducer: (results: R[]) => Promise<string>,
) {
  // Map: process each item (parallelized)
  const BATCH_SIZE = 10; // respect rate limits
  const results: R[] = [];

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(mapper));
    results.push(...batchResults);
  }

  // Reduce: synthesize all results
  return reducer(results);
}

// Example: analyze 100 files, summarize findings
const summary = await mapReduce(
  sourceFiles,
  (file) => analyzeFileAgent(file),
  (analyses) => synthesizeAgent(analyses),
);
```

---

## Tool Design Principles

### Make tools atomic

Each tool does one thing. Claude composes them.

```typescript
// BAD: too much in one tool
const analyzeAndFixTool = { name: "analyze_and_fix", ... };

// GOOD: separate concerns
const readFileTool = { name: "read_file", ... };
const writeFileTool = { name: "write_file", ... };
const runTestsTool = { name: "run_tests", ... };
// Claude decides how to combine them
```

### Describe tools for Claude, not for a function signature

```typescript
// BAD description (too terse)
{ name: "search", description: "Search files" }

// GOOD description (tells Claude when/why to use it)
{
  name: "search_code",
  description: `Search for a regex pattern in source files.
    Use when you need to find where something is defined or used.
    Returns file paths, line numbers, and matching lines.
    Prefer this over read_file when you don't know which file contains what you need.`
}
```

### Return structured, typed results

```typescript
interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
  hint?: string; // guidance for Claude on what to try next if failed
}
```

---

## Rate Limiting & Cost Control

```typescript
class RateLimitedAgent {
  private queue: Array<() => Promise<void>> = [];
  private running = 0;
  private readonly MAX_CONCURRENT = 5;
  private readonly TOKENS_PER_MINUTE = 100_000;
  private tokensUsed = 0;

  async run(fn: () => Promise<void>) {
    await this.waitForCapacity();
    try {
      this.running++;
      await fn();
    } finally {
      this.running--;
      this.processQueue();
    }
  }

  private async waitForCapacity() {
    while (this.running >= this.MAX_CONCURRENT) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
```

---

## Observability

Trace every agent run:

```typescript
interface AgentRun {
  id: string;
  task: string;
  model: string;
  startedAt: Date;
  completedAt?: Date;
  status: "running" | "success" | "error" | "timeout";
  turns: AgentTurn[];
  totalInputTokens: number;
  totalOutputTokens: number;
  error?: string;
}

// Log to your monitoring system
async function tracedAgent(task: string) {
  const run: AgentRun = { id: uuid(), task, model: "claude-sonnet-5-6", ... };

  try {
    const result = await simpleAgent(task, tools);
    run.status = "success";
    return result;
  } catch (err) {
    run.status = "error";
    run.error = String(err);
    throw err;
  } finally {
    run.completedAt = new Date();
    await logAgentRun(run);
  }
}
```

---

## Tool Errors Go Back to Claude

A failing tool should not crash the loop. Return the failure as a `tool_result` with `is_error: true` and let Claude decide whether to retry with different input, try another tool or report back. Never drop the result: every `tool_use` block needs a matching `tool_result`, and when one assistant turn calls several tools, return all the results together in a single user message.

```typescript
import type Anthropic from "@anthropic-ai/sdk";

async function runTool(
  block: Anthropic.ToolUseBlock,
): Promise<Anthropic.ToolResultBlockParam> {
  // Enforce the allowlist here, at the one place every call passes through
  // (see Guardrails below): a tool Claude names but you didn't allow never runs.
  if (!GUARDRAILS.allowedTools.has(block.name)) {
    return {
      type: "tool_result",
      tool_use_id: block.id,
      is_error: true,
      content: `Tool "${block.name}" is not allowed in this agent.`,
    };
  }
  try {
    const result = await executeTool(block.name, block.input);
    return {
      type: "tool_result",
      tool_use_id: block.id,
      content: JSON.stringify(result),
    };
  } catch (err) {
    return {
      type: "tool_result",
      tool_use_id: block.id,
      is_error: true,
      content: `Tool failed: ${err instanceof Error ? err.message : String(err)}. You may retry with different parameters.`,
    };
  }
}
```

---

## Guardrails

Cap every loop you host. A runaway loop costs money silently. Check the limits before each model call:

```typescript
const GUARDRAILS = {
  maxTurns: 20, // stop a loop that isn't converging
  maxTokensTotal: 500_000, // cost ceiling across the whole run
  timeoutMs: 10 * 60_000, // wall clock; turns on current models can run for minutes
  allowedTools: new Set(["read_file", "search_code"]), // allowlist, never a denylist; runTool enforces it
};

function checkGuardrails(state: {
  turns: number;
  tokens: number;
  startTime: number;
}) {
  if (state.turns >= GUARDRAILS.maxTurns) throw new Error("Max turns exceeded");
  if (state.tokens >= GUARDRAILS.maxTokensTotal)
    throw new Error("Token budget exceeded");
  if (Date.now() - state.startTime > GUARDRAILS.timeoutMs)
    throw new Error("Timeout");
}
```

Hard caps stop a run abruptly. To have the model pace itself and wrap up gracefully instead, give it a task budget (`output_config.task_budget`, beta) alongside the hard caps.

---

## MCP Servers

To expose your own tools to Claude Code or any MCP client, build an MCP server with the official TypeScript SDK (`@modelcontextprotocol/sdk`). Its API changed between major versions, so follow the examples for the version you install rather than copying a snippet: see the [MCP TypeScript SDK docs](https://github.com/modelcontextprotocol/typescript-sdk) and the [MCP specification](https://modelcontextprotocol.io).
