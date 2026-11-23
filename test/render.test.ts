import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DOT, compactTokens, formatDuration, formatTokens, renderRuns, type Palette } from "../src/render.ts";
import { demoRuns } from "../src/preview.ts";

const plain = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Palette;
/** Shows which color wraps which text, so tests can tell success from error and catch styles nested inside dim. */
const marked = { fg: (color: string, text: string) => `<${color}>${text}</${color}>`, bold: (text: string) => `<b>${text}</b>` } as Palette;
const markedView = (runs: ReturnType<typeof demoRuns>[number], options: Partial<Parameters<typeof renderRuns>[2]> = {}) =>
  renderRuns(runs, marked, { expanded: false, hint: "", now: 0, ...options }).render(200);
/** Inside one dim span there is no second dim, and nothing follows a closing bold. */
function assertFlatDim(lines: string[]) {
  for (const line of lines) {
    assert.doesNotMatch(line, /<dim>(?:(?!<\/dim>).)*<dim>/, line);
    assert.doesNotMatch(line, /<\/b>[^<]+<\/dim>/, line);
  }
}
function view(index: number, expanded = false, width = 120, rows = 40) {
  return renderRuns(demoRuns()[index], plain, { expanded, hint: "ctrl+o to expand", rows, now: 0 }).render(width);
}
test("Claude-compatible token and duration formatting", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(12400), "12.4k");
  assert.equal(formatTokens(1000), "1.0k");
  assert.equal(formatDuration(23400), "23s");
  assert.equal(formatDuration(119600), "2m 0s");
  // `Cn`: floored below a minute, rounded seconds carried above it.
  for (const [ms, text] of [[0, "0s"], [0.5, "0.0s"], [999, "0s"], [1500, "1s"], [59999, "59s"], [60000, "1m 0s"], [3599600, "1h 0m 0s"], [86399600, "1d 0h 0m"], [90061000, "1d 1h 1m"]] as const) {
    assert.equal(formatDuration(ms), text, String(ms));
  }
  assert.equal(compactTokens(1000), "1k");
  assert.equal(compactTokens(12400), "12.4k");
});
test("custom names label rows; the parallel heading and type check use subagent_type", () => {
  const [single] = demoRuns()[1].map(run => { run.task.name = "researcher"; return run; });
  assert.equal(renderRuns([single], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} researcher(Find authentication flow [demo])`);
  const [a, b] = demoRuns()[2]; a.task.name = "researcher"; b.task.name = "tester";
  const lines = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.equal(lines[0], `${DOT} Running 2 Explore agents…`);
  assert.ok(lines[1].includes("researcher: Find authentication flow [demo]"));
  assert.ok(lines[3].includes("tester: Inspect test coverage [demo]"));
  b.task.subagent_type = "Plan";
  const mixed = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.equal(mixed[0], `${DOT} Running 2 agents…`);
  assert.ok(mixed[1].includes("Explore (Find authentication flow [demo])")); assert.ok(!mixed[1].includes("researcher"));
  assert.ok(mixed[3].includes("Plan (Inspect test coverage [demo])"));
});
test("parallel rows fall back to name, description, then type and drop empty parentheses", () => {
  const [a, b] = demoRuns()[2]; a.task.description = ""; b.task.description = "";
  const same = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.ok(same[1].startsWith("   ├ Explore · 7 tool uses")); assert.ok(!same[1].includes(":"));
  b.task.subagent_type = "Plan";
  const mixed = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.ok(mixed[1].startsWith("   ├ Explore · 7 tool uses")); assert.ok(mixed[3].startsWith("   └ Plan · 3 tool uses"));
});
test("general-purpose is shown as Agent in single and mixed parallel rows", () => {
  const [single] = demoRuns()[1]; single.task.subagent_type = "general-purpose";
  assert.equal(renderRuns([single], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} Agent(Find authentication flow [demo])`);
  delete single.task.subagent_type;
  assert.equal(renderRuns([single], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} Agent(Find authentication flow [demo])`);
  const [a, b] = demoRuns()[2]; a.task.subagent_type = "general-purpose";
  const lines = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.equal(lines[0], `${DOT} Running 2 agents…`);
  assert.ok(lines[1].includes("Agent (Find authentication flow [demo])"));
  assert.ok(lines[3].includes("Explore (Inspect test coverage [demo])"));
  b.task.subagent_type = "general-purpose";
  assert.equal(renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} Running 2 agents…`);
  assert.ok(!renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120).some(line => line.includes("general-purpose")));
});
test("completed rows hide result until expanded", () => {
  assert.deepEqual(view(1), [
    `${DOT} Explore(Find authentication flow [demo]) (ctrl+o to expand)`,
    "  ⎿  Done (7 tool uses · 12.4k tokens · 23s)",
  ]);
  assert.ok(view(1, true).some(s => s.includes("Prompt:")));
  assert.ok(view(1, true).some(s => s.includes("Response:")));
  assert.ok(view(1, true).some(s => s.includes("src/auth.ts")));
});
test("running view shows last three activities and hidden count", () => {
  const lines = view(0);
  assert.equal(lines.length, 5);
  assert.ok(!lines.some(s => s.includes("Search(auth)")));
  // 7 tool uses with 3 on screen: the count comes from the run's total, not the activity history.
  assert.equal(lines.at(-1), "     … +4 tool uses (ctrl+o to expand)");
  assert.equal(view(0, false, 120, 15)[1], "  ⎿ \u00a0In progress… · 7 tool uses · 12.4k tokens · (ctrl+o to expand)");
});
test("parallel rows reproduce tree connectors", () => {
  const lines = view(2);
  assert.equal(lines[0], `${DOT} Running 2 Explore agents… (ctrl+o to expand)`);
  assert.ok(lines[1].startsWith("   ├ Find authentication flow [demo] · 7 tool uses · 12.4k tokens"));
  assert.equal(lines[2], "   │ ⎿  Search(validateSession)");
  assert.ok(lines[3].startsWith("   └ Inspect test coverage [demo] · 3 tool uses · 8.2k tokens"));
  assert.equal(lines[4], "     ⎿  Read(test/auth.test.ts)");
});
test("finished parallel rows and the blinking dot", () => {
  const runs = demoRuns()[2];
  for (const run of runs) run.status = "completed";
  const lines = renderRuns(runs, plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.equal(lines[0], `${DOT} 2 Explore agents finished`);
  assert.equal(lines[2], "   │ ⎿  Done");
  runs[1].status = "running";
  assert.ok(renderRuns(runs, plain, { expanded: false, hint: "", now: 600, animate: true }).render(120)[0].startsWith("  Running"));
  assert.ok(renderRuns(runs, plain, { expanded: false, hint: "", now: 600 }).render(120)[0].startsWith(`${DOT} Running`));
});
test("interruption is not presented as success", () => {
  assert.equal(view(3)[1], "  ⎿  Interrupted");
});
test("narrow terminal and CJK never exceed available columns", () => {
  for (const width of [0, 1, 4, 12, 40, 80]) {
    const runs = demoRuns()[2];
    runs[0].task.description = "日本語の認証フロー 🔎";
    runs[0].task.prompt = "日本語の幅と長い文章を検証します。".repeat(10);
    for (const line of renderRuns(runs, plain, { expanded: true, hint: "" }).render(width)) {
      assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    }
    // Every collapsed branch: compact and full running rows, Done/Failed/Interrupted, mixed types, empty descriptions.
    const ended = demoRuns()[2]; ended[0].status = "failed"; ended[1].status = "aborted"; ended[1].task.subagent_type = "Plan"; ended[1].task.description = "";
    for (const group of [...demoRuns(), runs, ended]) {
      for (const rows of [40, 10]) {
        for (const line of renderRuns(group, plain, { expanded: false, hint: "ctrl+o to expand", rows, now: 600, animate: true }).render(width)) {
          assert.ok(visibleWidth(line) <= width, `${width}/${rows}: ${line}`);
        }
      }
    }
  }
});
test("the dot is success, error for failed or interrupted, and a steady dim while unresolved", () => {
  const runs = demoRuns()[2];
  for (const run of runs) run.status = "completed";
  assert.ok(markedView(runs)[0].startsWith(`<success>${DOT}</success>`));
  runs[1].status = "aborted";
  assert.ok(markedView(runs)[0].startsWith(`<error>${DOT}</error>`));
  runs[1].status = "failed";
  assert.ok(markedView(runs)[0].startsWith(`<error>${DOT}</error>`));
  assert.ok(markedView(demoRuns()[3])[0].startsWith(`<error>${DOT}</error>`));
  runs[0].status = "running";
  // An error among unresolved agents stops the blink: dim, never blank, even in the off phase.
  assert.ok(markedView(runs, { now: 600, animate: true })[0].startsWith(`<dim>${DOT}</dim>`));
  runs[1].status = "running";
  assert.ok(markedView(runs, { now: 600, animate: true })[0].startsWith("  "));
  assert.ok(markedView(runs, { now: 0, animate: true })[0].startsWith(`<dim>${DOT}</dim>`));
});
test("finished parallel heading counts N of M; ended rows read Done, Failed or Interrupted in dim", () => {
  const runs = demoRuns()[2]; const third = structuredClone(runs[1]);
  runs[0].status = "completed"; runs[1].status = "failed"; third.status = "aborted";
  const lines = markedView([...runs, third]);
  assert.equal(lines[0], `<error>${DOT}</error> <b>1 of 3</b> Explore agents finished`);
  assert.equal(lines[2], "   <dim>│ </dim><dim>⎿  Done</dim>");
  assert.equal(lines[4], "   <dim>│ </dim><dim>⎿  Failed</dim>");
  assert.equal(lines[6], "   <dim>  </dim><dim>⎿  Interrupted</dim>");
  assert.equal(lines[1], "   <dim>├ </dim><b>Find authentication flow [demo]</b> · 7 tool uses · 12.4k tokens");
  for (const run of [...runs, third]) run.status = "completed";
  assert.equal(markedView([...runs, third])[0], `<success>${DOT}</success> <b>3</b> Explore agents finished`);
});
test("styles are never nested inside dim", () => {
  const named = demoRuns()[2]; named[0].task.name = "researcher";
  const mixed = demoRuns()[2]; mixed[1].task.subagent_type = "Plan";
  for (const runs of [...demoRuns(), named, mixed]) {
    for (const rows of [40, 10]) assertFlatDim(markedView(runs, { hint: "ctrl+o to expand", rows }));
  }
  const row = markedView(named)[1];
  assert.equal(row, "   <dim>├ </dim><dim><b>researcher</b></dim><dim>: Find authentication flow [demo]</dim><dim> · 7 tool uses · 12.4k tokens</dim>");
});
test("Done and In progress leave out zero counts and times under a second", () => {
  const [run] = demoRuns()[1];
  const done = (extra: object) => renderRuns([Object.assign(structuredClone(run), extra)], plain, { expanded: false, hint: "" }).render(120)[1];
  assert.equal(done({ toolUses: 0, tokens: 0, durationMs: 999 }), "  ⎿ \u00a0Done");
  assert.equal(done({ toolUses: 1, tokens: 0, durationMs: 1000 }), "  ⎿ \u00a0Done (1 tool use · 1s)");
  assert.equal(done({ toolUses: 0, tokens: 1000, durationMs: 59999 }), "  ⎿ \u00a0Done (1k tokens · 59s)");
  const [live] = demoRuns()[0];
  const compact = (extra: object, hint = "ctrl+o to expand") => renderRuns([Object.assign(structuredClone(live), extra)], marked, { expanded: false, hint, rows: 10 }).render(200)[1];
  assert.equal(compact({}), "  ⎿ \u00a0<dim>In progress…</dim><dim> · </dim><dim><b>7</b></dim><dim> tool uses</dim><dim> · </dim><dim>12.4k tokens</dim><dim> · </dim><dim>(ctrl+o to expand)</dim>");
  assert.equal(compact({ toolUses: 0, tokens: 0 }), "  ⎿ \u00a0<dim>In progress…</dim><dim> · </dim><dim>(ctrl+o to expand)</dim>");
  assert.equal(compact({ toolUses: 0, tokens: 0 }, ""), "  ⎿ \u00a0<dim>In progress…</dim>");
  assert.equal(compact({ activities: [] }), "  ⎿ \u00a0<dim>Initializing…</dim>");
});
test("hidden tool uses ignore text activities and never go negative", () => {
  const [live] = demoRuns()[0];
  live.toolUses = 5; live.activities = [{ kind: "text", text: "thinking" }, { kind: "tool", text: "Read(a)" }, { kind: "tool", text: "Read(b)" }];
  assert.equal(renderRuns([live], plain, { expanded: false, hint: "" }).render(120).at(-1), "     … +3 tool uses");
  live.toolUses = 1;
  assert.ok(!renderRuns([live], plain, { expanded: false, hint: "" }).render(120).some(line => line.includes("tool use")));
});
test("descriptions, errors and activities render as one clean line", () => {
  const [run] = demoRuns()[3];
  run.task.description = "line one\n\n  line\ttwo \x1b[31mred\x1b[0m\x1b]8;;http://x\x07link\x1b]8;;\x07\x07 end";
  run.status = "failed"; run.error = "boom\n  at \x1bframe\r\nnext";
  const lines = renderRuns([run], plain, { expanded: false, hint: "" }).render(200);
  assert.equal(lines[0], `${DOT} Plan(line one line two redlink end)`);
  assert.equal(lines.at(-1), "  ⎿ \u00a0Error: boom at frame next");
  const [a, b] = demoRuns()[2]; a.task.description = "a\nb"; b.activities.push({ kind: "tool", text: "Bash(x\x1b[2Jy)" });
  const tree = renderRuns([a, b], plain, { expanded: false, hint: "" }).render(200);
  assert.ok(tree[1].startsWith("   ├ a b ·")); assert.equal(tree[4], "     ⎿  Bash(xy)");
  for (const line of [lines[0], lines.at(-1)!, ...tree]) assert.doesNotMatch(line, /[\x00-\x1f\x7f-\x9f]/);
  const blank = demoRuns()[1][0]; blank.task.description = " \n ";
  assert.equal(renderRuns([blank], plain, { expanded: false, hint: "" }).render(200)[0], `${DOT} Explore`);
});
