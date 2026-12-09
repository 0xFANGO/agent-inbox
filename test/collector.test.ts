import { strict as assert } from "node:assert";
import { test } from "node:test";
import { appendFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../src/core/db";
import { EventEngine } from "../src/core/engine";
import { DEFAULT_CONFIG } from "../src/core/config";
import { TranscriptCollector, readTranscriptBatch } from "../src/core/sources/collector";
import { codexAdapter } from "../src/core/adapters/codex";
import { claudeAdapter } from "../src/core/adapters/claude";
import { TranscriptStateRecovery } from "../src/core/transcript-state";
import { tempDir } from "./helpers";

const row = (at: number, type: string, payload: object) =>
  JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload }) + "\n";
const question = (at: number, id: string, count = 1) =>
  row(at, "response_item", {
    type: "function_call",
    name: "request_user_input_async",
    call_id: id,
    arguments: JSON.stringify({ questions: Array.from({ length: count }, () => ({ title: "Choose" })) }),
  });
const answer = (at: number, id: string, index: number) =>
  row(at, "response_item", {
    type: "message",
    role: "user",
    content: [
      {
        type: "input_text",
        text: `<send_user_message_question_reply>${JSON.stringify([{ questionItemId: JSON.stringify(["request_user_input_async", id, index]), answer: "A" }])}</send_user_message_question_reply>`,
      },
    ],
  });

test("Codex desktop async acknowledgement and Stop retain all pending questions until matching answers", async (t) => {
  const directory = tempDir(t),
    path = join(directory, "rollout.jsonl");
  writeFileSync(
    path,
    row(1000, "session_meta", { id: "s", originator: "codex_app" }) +
      row(2000, "event_msg", { type: "task_started", turn_id: "t" }),
  );
  const store = new Store(join(directory, "db.sqlite"));
  await store.record({ agent: "codex", sessionId: "s", type: "started", transcriptPath: path, at: 500 });
  await store.setSubscribed("codex", "s", true);
  const engine = new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false }));
  const collector = new TranscriptCollector(
    engine,
    () => [codexAdapter],
    (message) => assert.fail(message),
  );
  await collector.poll();
  assert.equal((await store.get("codex", "s"))!.host, "app");
  appendFileSync(
    path,
    question(3000, "call", 2) +
      row(3100, "response_item", { type: "function_call_output", call_id: "call", output: '{"accepted":true}' }) +
      row(4000, "event_msg", { type: "task_complete", turn_id: "t", last_agent_message: "请选择一个方案。" }),
  );
  await collector.poll();
  let current = (await store.get("codex", "s"))!;
  assert.equal(current.status, "needs_input");
  assert.equal(current.state!.pending.filter((p) => !p.inferred).length, 2);
  appendFileSync(path, answer(5000, "call", 0));
  await collector.poll();
  assert.ok((await store.get("codex", "s"))!.state!.pending.some((p) => p.id === "call:1"));
  appendFileSync(path, answer(6000, "call", 1));
  await collector.poll();
  current = (await store.get("codex", "s"))!;
  assert.equal(current.status, "ready");
  const revision = current.revision;
  await new TranscriptCollector(engine, () => [codexAdapter]).poll();
  assert.equal((await store.get("codex", "s"))!.revision, revision, "restart resumes cursor without replay");
});

test("initial collector snapshot repairs legacy completion without notifying about old history", async (t) => {
  const directory = tempDir(t),
    path = join(directory, "rollout.jsonl");
  writeFileSync(
    path,
    row(1000, "event_msg", { type: "task_started", turn_id: "t" }) +
      question(2000, "q") +
      row(3000, "event_msg", { type: "task_complete", turn_id: "t", last_agent_message: "Waiting" }),
  );
  const store = new Store(join(directory, "db.sqlite"));
  await store.record({ agent: "codex", sessionId: "s", type: "started", at: 1, transcriptPath: path });
  await store.setSubscribed("codex", "s", true);
  const errors: string[] = [];
  await new TranscriptCollector(
    new EventEngine(store, () => DEFAULT_CONFIG),
    () => [codexAdapter],
    (error) => errors.push(error),
  ).poll();
  assert.deepEqual(errors, []);
  assert.equal((await store.get("codex", "s"))!.status, "needs_input");
  assert.deepEqual(await store.claimNotifications(), []);
});

test("Claude structured question survives unrelated tool output and resolves only its own result", async (t) => {
  const directory = tempDir(t),
    path = join(directory, "claude.jsonl");
  const entry = (at: number, type: string, content: unknown, stop_reason?: string) =>
    JSON.stringify({ timestamp: new Date(at).toISOString(), type, message: { content, stop_reason } }) + "\n";
  writeFileSync(path, entry(1000, "user", "Help"));
  const store = new Store(join(directory, "db.sqlite"));
  await store.record({ agent: "claude", sessionId: "s", type: "started", transcriptPath: path, at: 1 });
  await store.setSubscribed("claude", "s", true);
  const collector = new TranscriptCollector(
    new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false })),
    () => [claudeAdapter],
    (message) => assert.fail(message),
  );
  await collector.poll();
  appendFileSync(
    path,
    entry(2000, "assistant", [{ type: "tool_use", id: "q", name: "AskUserQuestion" }], "tool_use") +
      entry(3000, "user", [{ type: "tool_result", tool_use_id: "other" }]) +
      entry(4000, "assistant", [{ type: "text", text: "Waiting" }], "end_turn"),
  );
  await collector.poll();
  assert.equal((await store.get("claude", "s"))!.status, "needs_input");
  appendFileSync(path, entry(5000, "user", [{ type: "tool_result", tool_use_id: "q" }]));
  await collector.poll();
  assert.equal((await store.get("claude", "s"))!.status, "running");
});

test("bounded reader retries partial UTF-8 lines, handles rotation and skips oversized records", (t) => {
  const directory = tempDir(t),
    path = join(directory, "file");
  writeFileSync(path, row(1000, "event_msg", { type: "task_started" }));
  const first = readTranscriptBatch(path);
  const partial = Buffer.from(row(2000, "event_msg", { type: "user_message", message: "中文" }));
  appendFileSync(path, partial.subarray(0, partial.length - 3));
  const second = readTranscriptBatch(path, first.cursor);
  assert.equal(second.records.length, 0);
  assert.equal(second.cursor.offset, first.cursor.offset);
  appendFileSync(path, partial.subarray(partial.length - 3));
  const third = readTranscriptBatch(path, second.cursor);
  assert.equal(third.records.length, 1);
  renameSync(path, path + ".old");
  writeFileSync(path, row(3000, "event_msg", { type: "task_started" }));
  assert.equal(readTranscriptBatch(path, third.cursor).reset, true);
});

test("an oversized EOF record cannot keep bootstrap stuck or leak a suffix as a new record", (t) => {
  const path = join(tempDir(t), "large-eof.jsonl");
  writeFileSync(path, JSON.stringify({ output: "x".repeat(2 * 1024 * 1024) }));
  let batch = readTranscriptBatch(path, undefined, true);
  while (!batch.atEnd) batch = readTranscriptBatch(path, batch.cursor, true);
  assert.equal(batch.cursor.skipping, true);
  assert.deepEqual(batch.records, []);
  appendFileSync(path, "\n" + row(1000, "event_msg", { type: "task_started" }));
  const next = readTranscriptBatch(path, batch.cursor, true);
  assert.equal(next.records.length, 1);
  assert.equal(next.cursor.skipping, false);
});

test("read-only Codex recovery detects unanswered questions and respects a newer live turn", (t) => {
  const path = join(tempDir(t), "rollout.jsonl");
  writeFileSync(path, row(1000, "event_msg", { type: "task_started", turn_id: "t" }) + question(2000, "q"));
  const session = {
    agent: "codex",
    sessionId: "s",
    host: "app" as const,
    title: "",
    cwd: "",
    status: "idle" as const,
    attention: null,
    summary: "",
    locator: {},
    subscribed: true,
    handledAt: null,
    startedAt: 1,
    updatedAt: 1,
    transcriptPath: path,
  };
  const recovered = new TranscriptStateRecovery().recover([session])[0];
  assert.equal(recovered.status, "needs_input");
  assert.equal(session.status, "idle");
});

test("bootstrap finds an unanswered async question before a multi-megabyte tool result", async (t) => {
  const directory = tempDir(t),
    path = join(directory, "large.jsonl");
  writeFileSync(
    path,
    row(1000, "session_meta", { id: "s", originator: "codex_app" }) +
      row(2000, "event_msg", { type: "task_started", turn_id: "t" }) +
      question(3000, "early") +
      row(4000, "response_item", {
        type: "custom_tool_call_output",
        call_id: "unrelated",
        output: "x".repeat(3 * 1024 * 1024),
      }) +
      row(5000, "event_msg", { type: "task_complete", turn_id: "t" }),
  );
  const store = new Store(join(directory, "db.sqlite"));
  await store.record({ agent: "codex", sessionId: "s", type: "started", at: 1, transcriptPath: path });
  await store.setSubscribed("codex", "s", true);
  await new TranscriptCollector(
    new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false })),
    () => [codexAdapter],
    (message) => assert.fail(message),
  ).poll();
  const session = (await store.get("codex", "s"))!;
  assert.equal(session.status, "needs_input");
  assert.deepEqual(
    session.state!.pending.map((p) => p.id),
    ["early:0"],
  );
  assert.equal(session.state!.phase, "ready");
});

test("two-pass transcript recovery protects bootstrapping sessions from pruning until needs_input is persisted", async (t) => {
  const directory = tempDir(t);
  const path = join(directory, "multi-pass.jsonl");
  const DAY = 86_400_000;
  const now = 10 * DAY;
  const staleAt = now - 5 * DAY;

  writeFileSync(
    path,
    row(1000, "session_meta", { id: "s", originator: "codex_app" }) +
      row(2000, "event_msg", { type: "task_started", turn_id: "t" }) +
      question(3000, "early") +
      row(4000, "response_item", {
        type: "custom_tool_call_output",
        call_id: "big-output",
        output: "x".repeat(2 * 1024 * 1024 + 512 * 1024),
      }) +
      row(5000, "event_msg", { type: "task_complete", turn_id: "t" }),
  );

  const store = new Store(join(directory, "db.sqlite"));
  await store.record(
    { agent: "codex", sessionId: "s", type: "stopped", at: staleAt, transcriptPath: path },
    { autoSubscribe: "session_start" },
  );
  const errors: string[] = [];
  const collector = new TranscriptCollector(
    new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false })),
    () => [codexAdapter],
    (message) => errors.push(message),
  );

  // Pass 1 (maxChunks=1): bootstrap is still in progress, so DB row is still 'ready' and >3 days old
  const pass1 = await collector.poll(1);
  assert.deepEqual(errors, []);
  assert.deepEqual(pass1.recovering, [{ agent: "codex", sessionId: "s" }]);
  assert.equal((await store.get("codex", "s"))!.status, "ready");

  // Transient error while previous.bootstrapping is true must still report the session as recovering
  const originalWriteCursor = store.writeCursor.bind(store);
  store.writeCursor = async () => {
    throw new Error("simulated cursor write failure");
  };
  const erroredPass = await collector.poll(1);
  store.writeCursor = originalWriteCursor;
  assert.equal(errors.length, 1);
  assert.deepEqual(erroredPass.recovering, [{ agent: "codex", sessionId: "s" }]);

  // Pruning with { exclude: pass1.recovering } must keep the recovering session subscribed
  const prunedDuringBootstrap = await store.pruneInactiveSubscriptions(
    { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
    now,
    { exclude: pass1.recovering },
  );
  assert.deepEqual(prunedDuringBootstrap, { unsubscribed: 0, archivedDone: 0 });
  assert.equal((await store.get("codex", "s"))!.subscribed, true);

  // Pass 2 finishes recovery, commits the snapshot as needs_input, and clears recovering
  const pass2 = await collector.poll();
  assert.deepEqual(pass2.recovering, []);
  const recovered = (await store.get("codex", "s"))!;
  assert.equal(recovered.status, "needs_input");
  assert.equal(recovered.subscribed, true);

  // Subsequent pruning with no exclusions still retains the session because status is now needs_input
  const prunedAfterBootstrap = await store.pruneInactiveSubscriptions(
    { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
    now,
  );
  assert.deepEqual(prunedAfterBootstrap, { unsubscribed: 0, archivedDone: 0 });
  assert.equal((await store.get("codex", "s"))!.subscribed, true);
});

test("first-pass snapshot ingest and cursor read failures protect the session from pruning until recovery succeeds", async (t) => {
  const directory = tempDir(t);
  const path = join(directory, "first-pass.jsonl");
  const DAY = 86_400_000;
  const now = 10 * DAY;
  const staleAt = now - 5 * DAY;

  writeFileSync(
    path,
    row(1000, "session_meta", { id: "s", originator: "codex_app" }) +
      row(2000, "event_msg", { type: "task_started", turn_id: "t" }) +
      question(3000, "first-pass-q") +
      row(4000, "event_msg", { type: "task_complete", turn_id: "t" }),
  );

  const store = new Store(join(directory, "db.sqlite"));
  await store.record(
    { agent: "codex", sessionId: "s", type: "stopped", at: staleAt, transcriptPath: path },
    { autoSubscribe: "session_start" },
  );
  // Also record a stale subscribed session with no transcript path on disk and no bootstrapping cursor
  await store.record(
    { agent: "codex", sessionId: "no-transcript", type: "stopped", at: staleAt },
    { autoSubscribe: "session_start" },
  );

  const engine = new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false }));
  const errors: string[] = [];
  const collector = new TranscriptCollector(
    engine,
    () => [{ ...codexAdapter, source: { ...codexAdapter.source!, locateTranscript: async () => undefined } }],
    (message) => errors.push(message),
  );

  // 1. First-pass failure during snapshot engine.ingest (before any cursor is written)
  const originalIngest = engine.ingest.bind(engine);
  engine.ingest = async () => {
    throw new Error("simulated first-pass snapshot ingest failure");
  };
  const failedIngestPass = await collector.poll();
  engine.ingest = originalIngest;

  assert.equal(errors.length, 1);
  assert.deepEqual(
    failedIngestPass.recovering,
    [{ agent: "codex", sessionId: "s" }],
    "first-pass ingest error marks 's' recovering while 'no-transcript' without bootstrapping cursor is not protected indefinitely",
  );
  assert.equal((await store.get("codex", "s"))!.status, "ready");

  // 2. First-pass failure during readCursor also keeps 's' in recovering
  const originalReadCursor = store.readCursor.bind(store);
  store.readCursor = async () => {
    throw new Error("simulated first-pass readCursor failure");
  };
  const failedReadPass = await collector.poll();
  store.readCursor = originalReadCursor;

  assert.equal(errors.length, 2);
  assert.deepEqual(failedReadPass.recovering, [{ agent: "codex", sessionId: "s" }]);

  // 3. Pruning with { exclude: failedIngestPass.recovering } protects 's' while pruning 'no-transcript'
  const pruned = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, now, {
    exclude: failedIngestPass.recovering,
  });
  assert.deepEqual(pruned, { unsubscribed: 1, archivedDone: 0 });
  assert.equal((await store.get("codex", "s"))!.subscribed, true);
  assert.equal((await store.get("codex", "no-transcript"))!.subscribed, false);

  // 4. Next clean poll finishes recovery and persists needs_input on the session row
  const cleanPass = await collector.poll();
  assert.deepEqual(cleanPass.recovering, []);
  const recovered = (await store.get("codex", "s"))!;
  assert.equal(recovered.status, "needs_input");
  assert.equal(recovered.subscribed, true);
  assert.deepEqual(
    recovered.state!.pending.map((p) => p.id),
    ["first-pass-q:0"],
  );
});

test("locateTranscript starts its 30s cooldown only after resolving so transient lookup errors retry immediately", async (t) => {
  const directory = tempDir(t);
  const path = join(directory, "located.jsonl");
  const DAY = 86_400_000;
  const now = 10 * DAY;
  const staleAt = now - 5 * DAY;

  writeFileSync(
    path,
    row(1000, "session_meta", { id: "transient-lookup", originator: "codex_app" }) +
      row(2000, "event_msg", { type: "task_started", turn_id: "t" }) +
      question(3000, "lookup-q") +
      row(4000, "event_msg", { type: "task_complete", turn_id: "t" }),
  );

  const store = new Store(join(directory, "db.sqlite"));
  await store.record(
    { agent: "codex", sessionId: "transient-lookup", type: "stopped", at: staleAt },
    { autoSubscribe: "session_start" },
  );
  await store.record(
    { agent: "codex", sessionId: "missing-lookup", type: "stopped", at: staleAt },
    { autoSubscribe: "session_start" },
  );

  let failLookup = true;
  const lookupCalls: Record<string, number> = {};
  const errors: string[] = [];
  const collector = new TranscriptCollector(
    new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false })),
    () => [
      {
        ...codexAdapter,
        source: {
          ...codexAdapter.source!,
          locateTranscript: async (session) => {
            lookupCalls[session.sessionId] = (lookupCalls[session.sessionId] ?? 0) + 1;
            if (session.sessionId === "transient-lookup") {
              if (failLookup) throw new Error("simulated transient locateTranscript error");
              return path;
            }
            return undefined;
          },
        },
      },
    ],
    (message) => errors.push(message),
  );

  // Poll 1: transient-lookup throws (protected in recovering, no cooldown set);
  // missing-lookup resolves undefined (not in recovering, pruned normally).
  const poll1 = await collector.poll();
  assert.equal(errors.length, 1);
  assert.deepEqual(poll1.recovering, [{ agent: "codex", sessionId: "transient-lookup" }]);
  assert.equal(lookupCalls["transient-lookup"], 1);
  assert.equal(lookupCalls["missing-lookup"], 1);

  const prune1 = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, now, {
    exclude: poll1.recovering,
  });
  assert.deepEqual(prune1, { unsubscribed: 1, archivedDone: 0 });
  assert.equal((await store.get("codex", "transient-lookup"))!.subscribed, true);
  assert.equal((await store.get("codex", "missing-lookup"))!.subscribed, false);

  // Poll 2 (immediately within 30s): transient-lookup retries locateTranscript right away,
  // recovers needs_input, and remains subscribed after subsequent pruning.
  failLookup = false;
  const poll2 = await collector.poll();
  assert.equal(lookupCalls["transient-lookup"], 2);
  assert.deepEqual(poll2.recovering, []);

  const recovered = (await store.get("codex", "transient-lookup"))!;
  assert.equal(recovered.status, "needs_input");
  assert.equal(recovered.subscribed, true);
  assert.deepEqual(
    recovered.state!.pending.map((p) => p.id),
    ["lookup-q:0"],
  );

  const prune2 = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, now, {
    exclude: poll2.recovering,
  });
  assert.deepEqual(prune2, { unsubscribed: 0, archivedDone: 0 });
  assert.equal((await store.get("codex", "transient-lookup"))!.subscribed, true);
});

test("Claude recoverable API retry errors do not become permanent user attention", async (t) => {
  const directory = tempDir(t),
    path = join(directory, "retry.jsonl");
  writeFileSync(
    path,
    [
      { timestamp: new Date(1000).toISOString(), type: "user", message: { content: "Continue" } },
      {
        timestamp: new Date(2000).toISOString(),
        type: "system",
        subtype: "api_error",
        retryInMs: 1000,
        error: "temporary",
      },
      {
        timestamp: new Date(3000).toISOString(),
        type: "assistant",
        message: { stop_reason: "end_turn", content: [{ type: "text", text: "Implemented." }] },
      },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n") + "\n",
  );
  const store = new Store(join(directory, "db.sqlite"));
  await store.subscribeEntry({
    agent: "claude",
    sessionId: "s",
    host: "app",
    title: "",
    cwd: "",
    status: "needs_input",
    attention: "question",
    summary: "",
    locator: {},
    subscribed: true,
    handledAt: null,
    startedAt: 1,
    updatedAt: 10000,
    transcriptPath: path,
  });
  await new TranscriptCollector(
    new EventEngine(store, () => ({ ...DEFAULT_CONFIG, notifications: false })),
    () => [claudeAdapter],
    (message) => assert.fail(message),
  ).poll();
  assert.equal((await store.get("claude", "s"))!.status, "ready");
});
