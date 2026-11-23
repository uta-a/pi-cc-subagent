import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { active, customName, failed, oneLine, type Run, type Task } from "./state.ts";

/** `_Go` / `yqs` of 2.1.330: the shown agent type; general-purpose and an omitted type are both "Agent". */
export function agentType(task: Task): string {
  const type = task.subagent_type;
  return type && type !== "general-purpose" ? type : "Agent";
}

export type Palette = Pick<Theme, "fg" | "bold">;
export interface ViewOptions {
  expanded: boolean;
  hint: string;
  rows?: number;
  now?: number;
  /** Blink the dot; only for a streaming tool result (CC's shouldAnimate), never for stored history. */
  animate?: boolean;
}

// Independently implemented from the official bundles: formats from 2.1.19, rows from 2.1.330.
export function formatTokens(tokens: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact", minimumFractionDigits: tokens >= 1000 ? 1 : 0, maximumFractionDigits: 1,
  }).format(tokens).toLowerCase();
}
/** `Cn` of 2.1.330: whole seconds (floored) below a minute, then rounded seconds carried into larger units. */
export function formatDuration(ms: number): string {
  if (ms < 60000) {
    if (ms === 0) return "0s";
    if (ms < 1) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 1000)}s`;
  }
  let days = Math.floor(ms / 86400000), hours = Math.floor(ms % 86400000 / 3600000);
  let minutes = Math.floor(ms % 3600000 / 60000), seconds = Math.round(ms % 60000 / 1000);
  if (seconds === 60) { seconds = 0; minutes++; }
  if (minutes === 60) { minutes = 0; hours++; }
  if (hours === 24) { hours = 0; days++; }
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}
/** `go` of 2.1.330: the compact notation without a trailing ".0" (1k, 12.4k). */
export function compactTokens(tokens: number): string {
  return formatTokens(tokens).replace(".0", "");
}
const toolUses = (count: number) => `${count} tool ${count === 1 ? "use" : "uses"}`;
export function summary(run: Run): string {
  if (run.status === "pending") return "Queued…";
  if (run.status === "aborted") return "Interrupted";
  if (run.status === "failed") return `Error: ${oneLine(run.error) || "Agent failed"}`;
  if (run.status === "completed") {
    // `Xga`: zero counts and times under a second are left out; with nothing left the line is just "Done".
    const parts = [run.toolUses > 0 && toolUses(run.toolUses), run.tokens > 0 && `${compactTokens(run.tokens)} tokens`, run.durationMs >= 1000 && formatDuration(run.durationMs)].filter(Boolean);
    return parts.length ? `Done (${parts.join(" · ")})` : "Done";
  }
  return run.activities.at(-1)?.text ?? "Initializing…";
}

/** `Fc`: the message dot, ⏺ on macOS and ● elsewhere. */
export const DOT = process.platform === "darwin" ? "\u23FA" : "\u25CF";

/**
 * `Ote` of 2.1.330: faint while any agent runs, blinking every 600 ms only when animated and nothing failed,
 * `error` when one failed or was interrupted, `success` when all finished, faint when they ended without all finishing.
 */
export function statusDot(runs: Run[], theme: Palette, now = Date.now(), animate = false): string {
  // `Sg`: failed and stopped (interrupted) are both errors; an error stops the blink while others still run.
  const error = runs.some(failed);
  if (runs.some(active)) return !animate || error || Math.floor(now / 600) % 2 === 0 ? theme.fg("dim", DOT) : " ";
  if (error) return theme.fg("error", DOT);
  if (runs.every(run => run.status === "completed")) return theme.fg("success", DOT);
  return theme.fg("dim", DOT);
}

/** The row name: the custom name, else the agent type as `_Go` shows it. */
const toolName = (run: Run) => customName(run.task) ?? agentType(run.task);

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
        const types = runs.map(run => agentType(run.task));
        const sameType = types.every(type => type === types[0]);
        const shared = sameType && types[0] !== "Agent" ? `${types[0]} agents` : "agents";
        const done = runs.filter(run => run.status === "completed").length;
        const count = done === runs.length ? String(done) : `${done} of ${runs.length}`;
        const heading = running
          ? `Running ${theme.bold(String(runs.length))} ${shared}…`
          : `${theme.bold(count)} ${shared} finished`;
        lines.push(truncateToWidth(`${statusDot(runs, theme, now, options.animate)} ${heading}${hint}`, width));
        runs.forEach((run, i) => {
          const last = i === runs.length - 1;
          const live = active(run);
          // `vg` dims the whole row while it runs. Each piece is styled and closed on its own: a closing bold or dim
          // sequence inside another dim would end the outer style early.
          const piece = (text: string, { faint = false, strong = false } = {}) => {
            if (!text) return "";
            const styled = strong ? theme.bold(text) : text;
            return live || faint ? dim(styled) : styled;
          };
          const name = customName(run.task), description = oneLine(run.task.description) || undefined;
          const title = sameType
            ? piece(name ?? description ?? types[i], { strong: true }) + (name && description ? piece(`: ${description}`, { faint: true }) : "")
            : piece(types[i], { strong: true }) + (description ? piece(` (${description})`) : "");
          const counts = `${run.toolUses > 0 ? ` · ${toolUses(run.toolUses)}` : ""}${run.tokens > 0 ? ` · ${compactTokens(run.tokens)} tokens` : ""}`;
          body(`   ${dim(last ? "└ " : "├ ")}`, title + piece(counts));
          // `hn` + `wi`: Done, Failed or Interrupted once it ends; the whole line is dim.
          const activity = live ? (run.activities.at(-1)?.text ?? "Initializing…") : run.status === "completed" ? "Done" : run.status === "failed" ? "Failed" : "Interrupted";
          body(`   ${dim(last ? "  " : "│ ")}`, dim(`⎿  ${oneLine(activity)}`));
          if (options.expanded) details(run, `   ${last ? " " : "│"}    `);
        });
      } else if (runs[0]) {
        const run = runs[0], description = oneLine(run.task.description);
        body("", `${statusDot(runs, theme, now, options.animate)} ${theme.bold(toolName(run))}${description ? `(${description})` : ""}${hint}`);
        if (options.expanded) details(run, "     ");
        if (active(run) && !options.expanded) {
          const compact = (options.rows ?? 40) < 16;
          // `EY`: the placeholder until the first activity, then the compact line or the last three activities.
          if (!run.activities.length) body("  ⎿  ", dim(summary(run)));
          else if (compact) body("  ⎿  ", inProgress(run));
          else {
            const activities = run.activities.slice(-3);
            activities.forEach((item, i) => body(i === 0 ? "  ⎿  " : "     ", theme.fg(item.error ? "error" : "dim", oneLine(item.text))));
            // `hc`: tool uses not on screen, from the run's total (the activity history is bounded and holds text too).
            const hidden = Math.max(0, run.toolUses - activities.filter(item => item.kind === "tool").length);
            if (hidden > 0) body("     ", dim(`… +${toolUses(hidden)}${options.hint ? ` (${options.hint})` : ""}`));
          }
        } else {
          body("  ⎿  ", theme.fg(failed(run) ? "error" : "dim", summary(run)));
        }
      }
      /** `EY` compact form: "In progress… · N tool uses · X tokens · (hint)", leaving out zero counts. */
      function inProgress(run: Run) {
        const parts = [dim("In progress…")];
        if (run.toolUses > 0) parts.push(dim(theme.bold(String(run.toolUses))) + dim(` tool ${run.toolUses === 1 ? "use" : "uses"}`));
        if (run.tokens > 0) parts.push(dim(`${compactTokens(run.tokens)} tokens`));
        if (options.hint) parts.push(dim(`(${options.hint})`));
        return parts.join(dim(" · "));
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
