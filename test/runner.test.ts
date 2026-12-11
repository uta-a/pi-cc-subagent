import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, Message, SimpleStreamOptions, JsonObject } from "@earendil-works/pi-ai";
import { createRun, emptyUsage } from "../src/state.ts";
import { boundReadArgs, callKey, cap, runAgent, conversation, type RunnerOptions } from "../src/runner.ts";
import { FileLocks } from "../src/locks.ts";
import { model, response } from "./helpers.ts";

const config = { maxConcurrent: 20, budgets: "off" as const, autoModel: false, resultFiles: false, fileLocks: true };
function calls(...entries: [string, JsonObject][]): AssistantMessage {
  return { ...response(), stopReason: "toolUse", content: entries.map(([name, args], i) => ({ type: "toolCall", id: `call-${Math.random()}-${i}`, name, arguments: args })) };
}
function setup(responses: AssistantMessage[]) {
  const messages: Message[][] = [], options: SimpleStreamOptions[] = [], nested: { name: string; args: Record<string, unknown> }[] = [];
  let count = 0;
  const ctx = {
    cwd: process.cwd(), model: model(), thinkingLevel: "high", tools: ["read", "bash", "write", "edit", "find", "grep", "ls", "Agent", "SendMessage", "TaskStop", "ask_user_question", "custom_fetch"].map(name => ({ name, description: name, parameters: {} })),
    getSystemPrompt: () => "PARENT SECRET SYSTEM",
    modelRegistry: { getAvailable: () => [model()], streamSimple(_model: unknown, context: { messages: Message[] }, request: SimpleStreamOptions) {
      messages.push(structuredClone(context.messages)); options.push(request);
      const message = responses[Math.min(count++, responses.length - 1)];
      return { async *[Symbol.asyncIterator]() {}, result: async () => message };
    } },
    executeTool: async (name: string, args: Record<string, unknown>) => {
      nested.push({ name, args }); return { isError: false, result: { content: [{ type: "text", text: "file contents" }], details: {} } };
    },
  } as unknown as ExtensionToolContext;
  const run = createRun({ description: "Work", prompt: "TASK PROMPT" });
  const execute = (extra: RunnerOptions = {}, signal = new AbortController().signal, update = () => {}) => runAgent(run, ctx, signal, update, { config, ...extra });
  return { ctx, run, messages, options, nested, execute, count: () => count };
}

test("isolated loop retains parent permission execution and latest-request token statistics", async () => {
  const h = setup([response("", "read"), response("Found it")]); await h.execute();
  assert.equal(h.run.status, "completed"); assert.equal(h.run.output, "Found it"); assert.equal(h.run.usage.input, 200);
  assert.equal(h.run.tokens, 110); assert.equal(h.run.toolUses, 1); assert.equal(h.nested[0].name, "read");
  assert.equal(h.messages[1].at(-1)!.role, "toolResult");
});
test("default has no budgets, read caps, duplicate suppression or tool-result capping", async () => {
  const h = setup([calls(["read", { path: "big.ts" }]), calls(["read", { path: "big.ts" }], ["read", { path: "big.ts", limit: 9999 }]), response("Done")]);
  await h.execute(); assert.deepEqual(h.nested.map(call => call.args), [{ path: "big.ts" }, { path: "big.ts" }, { path: "big.ts", limit: 9999 }]);
  assert.ok(h.options.every(option => !("maxTokens" in option))); assert.equal(h.options[0].reasoning, "high");
  const large = setup([response("", "read"), response()]);
  large.ctx.executeTool = async () => ({ toolCall: {} as never, isError: false, result: { content: [{ type: "text", text: "x".repeat(60000) }], details: {} } });
  await large.execute(); assert.ok(JSON.stringify(large.messages[1]).includes("x".repeat(60000)));
});
test("more than twenty turns are allowed by default", async () => {
  const h = setup([...Array.from({ length: 25 }, () => response("", "read")), response("finished")]);
  await h.execute(); assert.equal(h.count(), 26); assert.equal(h.run.status, "completed");
});
test("child inherits parent system prompt and tools except orchestration and ask_user tools", async () => {
  const h = setup([calls(["bash", { command: "git status" }], ["edit", { path: "a" }], ["Agent", {}], ["SendMessage", {}], ["TaskStop", {}], ["ask_user_question", {}]), response()]);
  await h.execute();
  assert.deepEqual(h.nested.map(t => t.name), ["bash", "edit"]);
  const first = h.messages[0][0]; assert.equal(first.role, "system");
  assert.equal(first.content, "PARENT SECRET SYSTEM");
  if (first.role === "system") assert.deepEqual(first.toolsAdded!.map(t => t.name), ["read", "bash", "write", "edit", "find", "grep", "ls", "custom_fetch"]);
  assert.equal(h.messages[0][1].role, "user");
  assert.equal(h.messages[0][1].content, "TASK PROMPT");
});
test("Explore/Plan append specialized read-only prompt to parent system prompt and remove edit/write", async () => {
  for (const type of ["Explore", "Plan"] as const) {
    const h = setup([calls(["bash", { command: "git status" }], ["edit", { path: "a" }], ["write", { path: "b" }], ["Agent", {}], ["SendMessage", {}], ["TaskStop", {}], ["ask_user_question", {}]), response()]);
    h.run.task.subagent_type = type; await h.execute();
    assert.deepEqual(h.nested.map(t => t.name), ["bash"]);
    const first = h.messages[0][0]; assert.equal(first.role, "system");
    assert.match(String(first.content), /^PARENT SECRET SYSTEM\n\n/);
    assert.match(String(first.content), /READ-ONLY MODE - NO FILE MODIFICATIONS/);
    if (first.role === "system") assert.deepEqual(first.toolsAdded!.map(t => t.name), ["read", "bash", "find", "grep", "ls", "custom_fetch"]);
  }
});
test("first-request error fails without retrying", async () => {
  const rejected = { ...response(""), stopReason: "error" as const, errorMessage: "upstream error", usage: emptyUsage() };
  const h = setup([rejected, response("unreachable")]); await h.execute();
  assert.equal(h.count(), 1); assert.equal(h.run.status, "failed"); assert.equal(h.run.error, "upstream error");
});
test("abort repairs pending tool calls for safe transcript resume and skips wrap-up", async () => {
  const h = setup([calls(["read", { path: "a" }], ["read", { path: "b" }])]); const history = conversation(), controller = new AbortController();
  h.ctx.executeTool = async () => { controller.abort(); return { toolCall: {} as never, isError: false, result: { content: [{ type: "text", text: "ok" }], details: {} } }; };
  await h.execute({ conversation: history }, controller.signal); assert.equal(h.run.status, "aborted"); assert.equal(h.count(), 1);
  assert.equal(history.messages.filter(m => m.role === "toolResult").length, 2); assert.equal(history.messages.at(-1)!.role, "toolResult");
});
test("parent tool permission rejection and unavailable tool errors propagate to child", async () => {
  const h = setup([response("", "read"), response()]);
  h.ctx.executeTool = async () => ({ toolCall: {} as never, isError: true, result: { content: [{ type: "text", text: "Permission denied" }], details: {} } });
  await h.execute(); const result = h.messages[1].at(-1); assert.ok(result?.role === "toolResult" && result.isError);
  assert.ok(h.run.activities.some(a => a.error));
});
test("budgets opt-in restores read caps, duplicate skipping, mutation invalidation and result caps", async () => {
  const h = setup([calls(["read", { path: "a" }]), calls(["read", { path: "a" }], ["bash", { command: "git status" }]), calls(["read", { path: "a", limit: 9999 }]), response()]);
  await h.execute({ config: { ...config, budgets: "balanced" } });
  assert.deepEqual(h.nested.map(t => t.name), ["read", "bash", "read"]);
  assert.deepEqual(h.nested.filter(t => t.name === "read").map(t => t.args.limit), [200, 500]); assert.equal(h.options[0].maxTokens, 4096);
  const large = setup([response("", "read"), response()]);
  large.ctx.executeTool = async () => ({ toolCall: {} as never, isError: false, result: { content: [{ type: "text", text: "x".repeat(20000) }], details: {} } });
  await large.execute({ config: { ...config, budgets: "quick" } }); assert.match(JSON.stringify(large.messages[1]), /Output truncated/);
});
test("auto/quick/balanced/deep budgets choose LIMITS and wrap up output exhaustion", async () => {
  for (const budgets of ["auto", "quick", "balanced", "deep"] as const) {
    const exhausted = response("", "read"); exhausted.usage.output = 24000;
    const h = setup([exhausted, response("Partial report")]); await h.execute({ config: { ...config, budgets } });
    assert.equal(h.run.status, "failed"); assert.match(h.run.error!, /output budget/); assert.equal(h.run.output, "Partial report");
    assert.equal(h.options[1].toolChoice, "none"); assert.equal(h.options[1].maxTokens, 1024);
    assert.ok(h.messages[1].some(m => m.role === "toolResult" && m.isError));
  }
});
test("tool and turn budgets stop remaining calls and request exactly one partial report", async () => {
  for (const mode of ["tool", "turn"]) {
    const batch = calls(...Array.from({ length: 30 }, (_, i) => ["read", { path: `f${i}` }] as [string, JsonObject]));
    const h = setup(mode === "tool" ? [batch, response("partial")] : [...Array.from({ length: 6 }, () => response("", "read")), response("partial")]);
    await h.execute({ config: { ...config, budgets: "quick" } }); assert.equal(h.run.status, "failed"); assert.match(h.run.error!, new RegExp(`${mode} budget`));
    assert.equal(h.options.at(-1)!.toolChoice, "none"); assert.equal(h.run.output, "partial");
    if (mode === "tool") assert.equal(h.nested.length, 12); else assert.equal(h.count(), 7);
  }
});
test("budget wrap-up failure preserves budget error and cancellation never wraps up", async () => {
  const exhausted = response("", "read"); exhausted.usage.output = 12000;
  const h = setup([exhausted, { ...response(""), stopReason: "error", errorMessage: "Wrap-up failed" }]);
  await h.execute({ config: { ...config, budgets: "balanced" } }); assert.match(h.run.error!, /output budget/); assert.equal(h.run.status, "failed");
  const aborted = setup([exhausted]); const controller = new AbortController(); controller.abort();
  await aborted.execute({ config: { ...config, budgets: "balanced" } }, controller.signal); assert.equal(aborted.count(), 0); assert.equal(aborted.run.status, "aborted");
});
test("streamed text is live-only until completion and is cleared afterwards", async () => {
  const h = setup([response()]);
  h.ctx.modelRegistry.streamSimple = (() => ({ async *[Symbol.asyncIterator]() { yield { type: "text_delta", delta: "partial" }; }, result: async () => response("final") })) as unknown as typeof h.ctx.modelRegistry.streamSimple;
  const seen: string[] = []; await h.execute({}, undefined, () => { if (h.run.liveText) seen.push(h.run.liveText); });
  assert.ok(seen.includes("partial")); assert.equal(h.run.output, "final"); assert.equal(h.run.liveText, undefined);
});
test("write/edit path conflicts do not execute the parent tool", async () => {
  for (const tool of ["write", "edit"]) {
    const h = setup([response("", tool), response()]); const locks = new FileLocks(), holder = createRun({ description: "holder", prompt: "holder" });
    locks.start(holder, "holder"); locks.claim(holder, `${process.cwd()}/shared.ts`);
    await h.execute({ locks }); assert.equal(h.nested.length, 0); assert.match(JSON.stringify(h.messages[1]), /background agent holder/);
  }
});
test("read helper, call identity and multibyte UI truncation remain bounded", () => {
  assert.deepEqual(boundReadArgs({ path: "a" }), { path: "a", limit: 200 }); assert.equal(boundReadArgs({ limit: 9999 }).limit, 500);
  assert.equal(callKey("read", { path: "@a" }, "/work"), callKey("read", { path: "/work/a" }, "/work"));
  assert.notEqual(callKey("read", { path: "a" }, "/work"), callKey("grep", { path: "a" }, "/work"));
  assert.equal(cap("短い文"), "短い文"); assert.doesNotMatch(cap("日".repeat(500), 10), /�/); assert.match(cap("日".repeat(500), 10), /Output truncated/);
});

test("an errored response's partial tool calls are not kept, so a resume has no orphan tool results", async () => {
  const failed = { ...calls(["read", { path: "a.ts" }]), stopReason: "error" as const, errorMessage: "boom", usage: { ...emptyUsage(), output: 5 } };
  const h = setup([failed]); const history = conversation();
  await h.execute({ conversation: history });
  assert.equal(h.run.status, "failed");
  assert.equal(history.messages.some(m => m.role === "toolResult"), false);
  assert.equal(history.messages.some(m => m.role === "assistant" && m.stopReason === "error"), false);
});
