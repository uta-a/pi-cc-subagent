import type { Usage, ThinkingLevel } from "@earendil-works/pi-ai";
import { randomBytes } from "node:crypto";

export type Profile = "quick" | "balanced" | "deep";
export type Effort = "off" | ThinkingLevel;
export type Status = "pending" | "running" | "completed" | "failed" | "aborted";
export interface Task {
  description: string;
  prompt: string;
  subagent_type?: string;
  run_in_background?: boolean;
  /** Session address as well as display name. */
  name?: string;
  profile?: Profile | "auto";
  model?: string;
  effort?: Effort | "auto";
}
export interface Activity {
  text: string;
  kind: "tool" | "text";
  error?: boolean;
}
export interface Run {
  id: string;
  turnLimit?: number;
  task: Task;
  status: Status;
  startedAt: number;
  durationMs: number;
  toolUses: number;
  tokens: number;
  usage: Usage;
  activities: Activity[];
  output: string;
  /** Bounded model-facing result; full UI output remains in output. */
  resultText?: string;
  liveText?: string;
  currentActivity?: string;
  model?: string;
  effort?: Effort;
  profile?: Profile;
  error?: string;
}
export interface Details {
  runs: Run[];
  /** Frozen launch receipt; live state belongs to the status list and preview. */
  background?: boolean;
}
export function emptyUsage(): Usage {
  return {
    input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}
export function addUsage(target: Usage, usage: Usage): void {
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) target[key] += usage[key];
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"] as const) target.cost[key] += usage.cost[key];
}
export function createRun(task: Task): Run {
  return { id: `a${randomBytes(8).toString("hex")}`, task, status: "pending", startedAt: 0, durationMs: 0, toolUses: 0, tokens: 0, usage: emptyUsage(), activities: [], output: "" };
}
export const MAX_NAME_LENGTH = 24;
/** Single-line, bounded display name; undefined when absent or blank. */
export function customName(task: Task): string | undefined {
  const clean = task.name?.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim();
  return clean ? [...clean].slice(0, MAX_NAME_LENGTH).join("") : undefined;
}
/** One display line: terminal escape sequences and control characters removed, whitespace runs collapsed. */
export function oneLine(text = ""): string {
  return text.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g, "")
    .replace(/\s+/g, " ").trim();
}
export function active(run: Run): boolean {
  return run.status === "running" || run.status === "pending";
}
export function failed(run: Run): boolean {
  return run.status === "failed" || run.status === "aborted";
}
export function toolLabel(name: string, args: Record<string, unknown>): string {
  const names: Record<string, string> = { read: "Read", bash: "Bash", grep: "Search", find: "Search", ls: "List", edit: "Update", write: "Write" };
  const value = args.path ?? args.command ?? args.pattern ?? "";
  return `${names[name] ?? name}(${String(value).replace(/\s+/g, " ").trim()})`;
}
