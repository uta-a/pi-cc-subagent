import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { active, customName, failed, type Run } from "./state.ts";

const typeName = (run: Run) => customName(run.task) ?? run.task.subagent_type ?? "general-purpose";

export type Palette = Pick<Theme, "fg" | "bold">;
export interface ViewOptions {
  expanded: boolean;
  hint: string;
  rows?: number;
  now?: number;
}

// Independently implemented from the official bundles: formats from 2.1.19, rows from 2.1.330.
export function formatTokens(tokens: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact", minimumFractionDigits: tokens >= 1000 ? 1 : 0, maximumFractionDigits: 1,
  }).format(tokens).toLowerCase();
}
export function formatDuration(ms: number): string {
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  let seconds = Math.round(ms / 1000);
  const days = Math.floor(seconds / 86400); seconds %= 86400;
  const hours = Math.floor(seconds / 3600); seconds %= 3600;
  const minutes = Math.floor(seconds / 60); seconds %= 60;
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}
/** `go` of 2.1.330: the compact notation without a trailing ".0" (1k, 12.4k). */
export function compactTokens(tokens: number): string {
  return formatTokens(tokens).replace(".0", "");
}
export function stats(run: Run): string {
  return `${run.toolUses} tool ${run.toolUses === 1 ? "use" : "uses"} · ${compactTokens(run.tokens)} tokens`;
}
export function summary(run: Run): string {
  if (run.status === "pending") return "Queued…";
  if (run.status === "aborted") return "Interrupted";
  if (run.status === "failed") return `Error: ${run.error ?? "Agent failed"}`;
  if (run.status === "completed") return `Done (${stats(run)} · ${formatDuration(run.durationMs)})`;
  return run.activities.at(-1)?.text ?? "Initializing…";
}

/** `Fc`: the message dot, ⏺ on macOS and ● elsewhere. */
export const DOT = process.platform === "darwin" ? "\u23FA" : "\u25CF";

/**
 * `Ote` of 2.1.330: faint and blinking every 600 ms while any agent runs, `error` when one failed,
 * `success` when all finished, faint when they ended without all finishing.
 */
export function statusDot(runs: Run[], theme: Palette, now = Date.now()): string {
  if (runs.some(active)) return Math.floor(now / 600) % 2 === 0 ? theme.fg("dim", DOT) : " ";
  if (runs.some(run => run.status === "failed")) return theme.fg("error", DOT);
  if (runs.every(run => run.status === "completed")) return theme.fg("success", DOT);
  return theme.fg("dim", DOT);
}

/** `_Go`: the row name is the agent type, or "Agent" when none was given. */
const toolName = (run: Run) => customName(run.task) ?? run.task.subagent_type ?? "Agent";

export function renderRuns(runs: Run[], theme: Palette, options: ViewOptions): Component {
  return {
    invalidate() {},
    render(width) {
      const lines: string[] = [];
      const now = options.now ?? Date.now();
      const dim = (s: string) => theme.fg("dim", s);
      const body = (prefix: string, text: string, wrap = false) => {
        if (!wrap) { lines.push(truncateToWidth(prefix + text, width)); return; }
        const available = Math.max(1, width - 6);
        for (const part of text.split("\n")) {
          for (const line of wrapTextWithAnsi(part, available)) lines.push(truncateToWidth(prefix + line, width));
        }
      };
      const hint = options.hint ? dim(` (${options.hint})`) : "";
      if (runs.length > 1) {
        // `e_a` + `vg`: heading, then one row per agent behind 3 columns and a 2-column connector.
        const running = runs.some(active);
        const sameType = runs.every(r => typeName(r) === typeName(runs[0]));
        const shared = sameType && typeName(runs[0]) !== "general-purpose" ? `${typeName(runs[0])} agents` : "agents";
        const done = runs.filter(run => run.status === "completed").length;
        const count = done === runs.length ? String(done) : `${done} of ${runs.length}`;
        const heading = running
          ? `Running ${theme.bold(String(runs.length))} ${shared}…`
          : `${theme.bold(count)} ${shared} finished`;
        lines.push(truncateToWidth(`${statusDot(runs, theme, now)} ${heading}${hint}`, width));
        runs.forEach((run, i) => {
          const last = i === runs.length - 1;
          const name = customName(run.task);
          const title = sameType
            ? `${theme.bold(name ?? run.task.description)}${name && run.task.description ? dim(`: ${run.task.description}`) : ""}`
            : `${theme.bold(typeName(run))} (${run.task.description})`;
          const counts = `${run.toolUses > 0 ? ` · ${run.toolUses} tool ${run.toolUses === 1 ? "use" : "uses"}` : ""}${run.tokens > 0 ? ` · ${compactTokens(run.tokens)} tokens` : ""}`;
          const row = `${title}${counts}`;
          body(`   ${dim(last ? "└ " : "├ ")}`, active(run) ? dim(row) : row);
          const activity = active(run) ? (run.activities.at(-1)?.text ?? "Initializing…") : run.status === "completed" ? "Done" : summary(run);
          body(`   ${dim(last ? "  " : "│ ")}`, theme.fg(failed(run) ? "error" : "dim", `⎿  ${activity}`));
          if (options.expanded) details(run, `   ${last ? " " : "│"}    `);
        });
      } else if (runs[0]) {
        const run = runs[0];
        body("", `${statusDot(runs, theme, now)} ${theme.bold(toolName(run))}(${run.task.description})${hint}`);
        if (options.expanded) details(run, "     ");
        if (active(run) && !options.expanded) {
          const compact = (options.rows ?? 40) < 16;
          if (compact) body("  ⎿  ", dim(`In progress… · ${stats(run)}`));
          else {
            const activities = run.activities.slice(-3);
            if (!activities.length) body("  ⎿  ", dim(summary(run)));
            activities.forEach((item, i) => body(i === 0 ? "  ⎿  " : "     ", theme.fg(item.error ? "error" : "dim", item.text)));
            const hidden = run.activities.length - activities.length;
            if (hidden > 0) body("     ", dim(`… +${hidden} tool ${hidden === 1 ? "use" : "uses"}${options.hint ? ` (${options.hint})` : ""}`));
          }
        } else {
          body("  ⎿  ", theme.fg(failed(run) ? "error" : "dim", summary(run)));
        }
      }
      function details(run: Run, prefix: string) {
        body(prefix, theme.fg("success", theme.bold("Prompt:")));
        body(prefix + "  ", run.task.prompt, true);
        for (const item of run.activities) body(prefix, theme.fg(item.error ? "error" : "dim", item.text), true);
        if (run.output) {
          body(prefix, theme.fg("success", theme.bold("Response:")));
          body(prefix + "  ", run.output, true);
        }
        if (run.error) body(prefix, theme.fg("error", run.error), true);
      }
      return lines.map(line => truncateToWidth(line, Math.max(0, width)));
    },
  };
}
