import type Anthropic from "@anthropic-ai/sdk";
import { getPersona, type PersonaName } from "./personas";
import { getRegister, type RegisterName } from "./registers";

// Builds the system prompt as ordered blocks. The persona prefix is frozen and
// carries the cache_control breakpoint; the register directive follows it,
// unmarked, so it can vary per-request without invalidating the cached prefix.
//
// Note: prompt caching only activates once the cached prefix reaches the
// model's minimum cacheable length (512 tokens on Claude Opus 5.5; it varies by
// model). The default persona is shorter than that and won't cache — it
// becomes effective once you grow the persona, e.g. with few-shot exemplars.
export function composeSystem(
  personaName: PersonaName = "house",
  registerName: RegisterName = "straight",
): Anthropic.TextBlockParam[] {
  const persona = getPersona(personaName);
  const register = getRegister(registerName);
  return [
    {
      type: "text",
      text: persona.system,
      cache_control: { type: "ephemeral" },
    },
    {
      type: "text",
      text: register.directive,
    },
  ];
}
