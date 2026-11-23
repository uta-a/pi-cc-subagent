import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DOT, compactTokens, formatDuration, formatTokens, renderRuns, type Palette } from "../src/render.ts";
import { demoRuns } from "../src/preview.ts";

const plain = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as Palette;
function view(index: number, expanded = false, width = 120, rows = 40) {
  return renderRuns(demoRuns()[index], plain, { expanded, hint: "ctrl+o to expand", rows, now: 0 }).render(width);
}
test("Claude-compatible token and duration formatting", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(12400), "12.4k");
  assert.equal(formatTokens(1000), "1.0k");
  assert.equal(formatDuration(23400), "23s");
  assert.equal(formatDuration(119600), "2m 0s");
  assert.equal(compactTokens(1000), "1k");
  assert.equal(compactTokens(12400), "12.4k");
});
test("custom names label transcript rows; mixed names list each agent", () => {
  const [single] = demoRuns()[1].map(run => { run.task.name = "researcher"; return run; });
  assert.equal(renderRuns([single], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} researcher(Find authentication flow [demo])`);
  const [a, b] = demoRuns()[2]; a.task.name = "researcher"; b.task.name = "tester";
  const lines = renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120);
  assert.equal(lines[0], `${DOT} Running 2 agents…`);
  assert.ok(lines[1].includes("researcher (Find authentication flow [demo])"));
  assert.ok(lines[3].includes("tester (Inspect test coverage [demo])"));
  b.task.name = "researcher";
  assert.equal(renderRuns([a, b], plain, { expanded: false, hint: "", now: 0 }).render(120)[0], `${DOT} Running 2 researcher agents…`);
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
  assert.ok(lines.at(-1)?.includes("… +1 tool use"));
  assert.ok(view(0, false, 120, 15)[1].includes("In progress… · 7 tool uses"));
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
  assert.ok(renderRuns(runs, plain, { expanded: false, hint: "", now: 600 }).render(120)[0].startsWith("  Running"));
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
  }
});
