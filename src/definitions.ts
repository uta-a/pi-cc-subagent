import type { Tool } from "@earendil-works/pi-ai";
import { EXPLORE_PROMPT, EXPLORE_DESCRIPTION, PLAN_PROMPT, PLAN_DESCRIPTION } from "./cc-texts.ts";

export interface Definition {
  name: "Explore" | "Plan";
  description: string;
  prompt: string;
  disallowedTools: string[];
}
export function builtins(): Definition[] {
  return [
    { name: "Explore", description: EXPLORE_DESCRIPTION, prompt: EXPLORE_PROMPT, disallowedTools: ["edit", "write"] },
    { name: "Plan", description: PLAN_DESCRIPTION, prompt: PLAN_PROMPT, disallowedTools: ["edit", "write"] },
  ];
}
export function childTools<T extends Tool>(tools: readonly T[], definition?: Definition): T[] {
  const deny = definition?.disallowedTools.map(name => name.toLowerCase()) ?? [];
  return tools.filter(tool => {
    const name = tool.name.toLowerCase();
    return !["agent", "sendmessage", "taskstop"].includes(name) && !name.includes("ask_user") && !deny.includes(name);
  });
}
/** Specialized agent types listing, plus a Pi addition: the provider/model each agent runs on. */
export function agentListing(definitions: readonly Definition[], tools: readonly Tool[], modelOf?: (definition?: Definition) => string): string {
  const defaultModel = modelOf ? `, Model: ${modelOf(undefined)}` : "";
  return `Available specialized subagent_type values for the Agent tool (omit subagent_type for a general subagent with all tools${defaultModel}):\n` + definitions.map(def => {
    const disallowed = tools.filter(tool => def.disallowedTools.includes(tool.name.toLowerCase())).map(t => t.name);
    const summary = disallowed.length ? `All tools except ${disallowed.join(", ")}` : "All tools";
    return `- ${def.name}: ${def.description.replace(/\s+/g, " ")} (Tools: ${summary})${modelOf ? ` (Model: ${modelOf(def)})` : ""}`;
  }).join("\n");
}
