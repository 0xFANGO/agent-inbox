import { strict as assert } from "node:assert";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { parseClaudeHook } from "../src/core/adapters/claude";
import { parseCodexHook } from "../src/core/adapters/codex";
import { DEFAULT_CONFIG } from "../src/core/config";
import { Store } from "../src/core/db";
import { EventEngine } from "../src/core/engine";
import { exec } from "../src/core/sqlite";
import { AutoSubscribeMode } from "../src/core/types";
import { tempDir } from "./helpers";

const tmp = (t: TestContext) => new Store(join(tempDir(t), "db.sqlite"));

test("record, subscribe, handle, archive", async (context) => {
  const store = tmp(context);
  await store.record({
    agent: "claude",
    sessionId: "a",
    type: "progress",
    title: '它\'s "quoted"',
    cwd: "/x",
    at: 1,
    locator: { tty: "/dev/ttys001" },
  });
  await store.record({ agent: "codex", sessionId: "b", type: "needs_input", summary: "要不要？", at: 2 });
  assert.equal((await store.active()).length, 0, "unsubscribed sessions never appear, even when waiting");
  await store.setSubscribed("codex", "b", true);

  await store.setSubscribed("claude", "a", true);
  let a = (await store.get("claude", "a"))!;
  assert.equal(a.title, '它\'s "quoted"');
  assert.deepEqual(a.locator, { tty: "/dev/ttys001", observedAt: 1 });
  assert.equal(a.subscribed, true);

  const t = await store.record({ agent: "claude", sessionId: "a", type: "needs_input", at: 3 });
  assert.equal(t!.notify, true);
  await store.record({ agent: "claude", sessionId: "a", type: "progress", at: 4 });
  await store.record({ agent: "claude", sessionId: "a", type: "completed", summary: "done", at: 4 });
  assert.equal((await store.active()).length, 2);

  assert.equal(await store.archiveDone(10), 1);
  a = (await store.get("claude", "a"))!;
  assert.equal(a.handledAt, 10);
  assert.equal((await store.active()).length, 1);

  await store.markHandled("codex", "b", 11);
  assert.equal((await store.active()).length, 0);
  await store.record({ agent: "codex", sessionId: "b", type: "progress", at: 12 });
  assert.equal((await store.get("codex", "b"))!.handledAt, null);
});

test("subscribing to a history entry creates the row", async (context) => {
  const store = tmp(context);
  await store.subscribeEntry({
    agent: "codex",
    sessionId: "h",
    host: "cli",
    title: "old",
    cwd: "/y",
    status: "idle",
    attention: null,
    summary: "",
    locator: {},
    subscribed: false,
    handledAt: null,
    startedAt: 1,
    updatedAt: 1,
    transcriptPath: "/t.jsonl",
  });
  const row = (await store.get("codex", "h"))!;
  assert.equal(row.subscribed, true);
  assert.equal(row.subscriptionOrigin, "manual");
  assert.ok(typeof row.subscribedAt === "number" && row.subscribedAt > 0);
  assert.equal(row.status, "idle");
  assert.deepEqual(
    (await store.active()).map((s) => s.sessionId),
    ["h"],
  );
});

test("sessions with the same ID stay independent across agents and quoted IDs remain data", async (t) => {
  const store = tmp(t);
  const sessionId = "s'); DROP TABLE sessions; --";
  await store.record({ agent: "claude", sessionId, type: "progress", at: 1 });
  await store.record({ agent: "codex", sessionId, type: "needs_input", at: 2 });
  await store.setSubscribed("claude", sessionId, true);
  await store.markHandled("codex", sessionId, 3);
  assert.equal((await store.get("claude", sessionId))!.subscribed, true);
  assert.equal((await store.get("claude", sessionId))!.handledAt, null);
  assert.equal((await store.get("codex", sessionId))!.subscribed, false);
  assert.deepEqual(
    (await store.active()).map((s) => s.agent),
    ["claude"],
  );
  await store.unmarkHandled("codex", sessionId);
  assert.equal((await store.active()).length, 1, "unhandled alone does not subscribe");
  await store.setSubscribed("codex", sessionId, true);
  assert.equal((await store.active()).length, 2);
  assert.equal((await store.all(1))[0].agent, "codex");
});

test("subscribing stale history preserves a live session's state and locator", async (t) => {
  const store = tmp(t);
  await store.record({ agent: "claude", sessionId: "s", type: "started", at: 1 });
  const stale = (await store.get("claude", "s"))!;
  await store.record({
    agent: "claude",
    sessionId: "s",
    type: "progress",
    title: "Live title",
    locator: { tty: "/dev/ttys007" },
    at: 2,
  });
  await store.subscribeEntry(stale);
  const current = (await store.get("claude", "s"))!;
  assert.equal(current.subscribed, true);
  assert.equal(current.status, "running");
  assert.equal(current.title, "Live title");
  assert.deepEqual(current.locator, { tty: "/dev/ttys007", observedAt: 2 });
  assert.equal(current.updatedAt, 2);
});

test("subscribing history cannot overwrite a hook row after a stale absence check", async (t) => {
  const store = tmp(t);
  await store.record({ agent: "claude", sessionId: "s", type: "started", at: 1 });
  const stale = (await store.get("claude", "s"))!;
  await store.record({
    agent: "claude",
    sessionId: "s",
    type: "progress",
    title: "New live prompt",
    cwd: "/live",
    at: 20,
  });
  // Reproduce the stale result a separate existence check can return while a hook creates the row.
  store.get = async () => undefined;
  await store.subscribeEntry(stale);
  const current = (await new Store(store.path).get("claude", "s"))!;
  assert.equal(current.subscribed, true);
  assert.equal(current.status, "running");
  assert.equal(current.title, "New live prompt");
  assert.equal(current.cwd, "/live");
  assert.equal(current.updatedAt, 20);
});

test("a matched desktop window persists corrected identity without overwriting concurrent hook state", async (t) => {
  const store = tmp(t);
  await store.record({ agent: "codex", sessionId: "s", host: "cli", type: "started", at: 1 });
  const focused = {
    ...(await store.get("codex", "s"))!,
    host: "app" as const,
    title: "Renamed",
    locator: { hostId: "host-one" },
  };
  await store.record({ agent: "codex", sessionId: "s", type: "progress", locator: { tty: "/dev/ttys007" }, at: 2 });
  await store.subscribeEntry(focused, { focused: true });
  const current = (await store.get("codex", "s"))!;
  assert.equal(current.host, "app");
  assert.equal(current.title, "Renamed");
  assert.equal(current.subscribed, true);
  assert.equal(current.status, "running");
  assert.equal(current.updatedAt, 2);
  assert.deepEqual(current.locator, { tty: "/dev/ttys007", hostId: "host-one", observedAt: 2 });
});

test("resubscribing restores handled sessions and archive only affects subscriptions", async (t) => {
  const store = tmp(t);
  for (const sessionId of ["subscribed", "unsubscribed"]) {
    await store.record({ agent: "claude", sessionId, type: "completed", at: 1 });
  }
  await store.setSubscribed("claude", "subscribed", true);
  assert.equal(await store.archiveDone(2), 1);
  assert.equal((await store.get("claude", "unsubscribed"))!.handledAt, null);
  assert.equal((await store.active()).length, 0);
  const archived = (await store.get("claude", "subscribed"))!;
  await store.subscribeEntry(archived);
  assert.equal((await store.get("claude", "subscribed"))!.handledAt, null);
  assert.equal((await store.active()).length, 1);
  await store.markHandled("claude", "subscribed", 3);
  await store.setSubscribed("claude", "subscribed", false);
  assert.equal((await store.active()).length, 0);
  await store.setSubscribed("claude", "subscribed", true);
  assert.equal((await store.get("claude", "subscribed"))!.handledAt, null);
  assert.equal((await store.active()).length, 1);
});

test("archive completed includes recovered history without persisting status or hiding newer hook events", async (t) => {
  const store = tmp(t);
  for (const sessionId of ["history", "newer-hook", "waiting"]) {
    await store.record({ agent: "claude", sessionId, type: "started", at: 1 });
    await store.setSubscribed("claude", sessionId, true);
  }
  const observed = (await store.active()).map((s) => ({ ...s, status: "done" as const }));
  await store.record({ agent: "claude", sessionId: "newer-hook", type: "progress", at: 2 });
  await store.record({ agent: "claude", sessionId: "waiting", type: "needs_input", at: 1 });
  assert.equal(await store.archiveDone(3, observed), 1);
  const history = (await store.get("claude", "history"))!;
  assert.equal(history.status, "idle", "inferred completion is never written back as a hook event");
  assert.equal(history.handledAt, 3);
  assert.deepEqual((await store.active()).map((s) => s.sessionId).sort(), ["newer-hook", "waiting"]);
});

test("auto-subscribe integrates with EventEngine, Claude/Codex hooks, manual unsubscribe, silent snapshots, and legacy DB migration", async (t) => {
  // 1. Existing DB migration preserves legacy updated_at and grants a one-time subscribed_at grace timestamp
  const DAY = 86_400_000;
  const migratedPath = join(tempDir(t), "legacy.sqlite");
  const tenDaysAgo = Date.now() - 10 * DAY;
  await exec(
    migratedPath,
    "CREATE TABLE sessions (agent TEXT,session_id TEXT,host TEXT,title TEXT,cwd TEXT,status TEXT,attention TEXT,summary TEXT,locator TEXT,subscribed INTEGER,handled_at INTEGER,started_at INTEGER,updated_at INTEGER,transcript_path TEXT,state TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(agent,session_id)); " +
      `INSERT INTO sessions VALUES ('claude','legacy-1','cli','Legacy Session','/work/app','ready',NULL,'','{}',1,NULL,${tenDaysAgo},${tenDaysAgo},'','{}',2); ` +
      `INSERT INTO sessions VALUES ('claude','legacy-unsub','cli','Unsubscribed Legacy','/work/app','ready',NULL,'','{}',0,NULL,${tenDaysAgo},${tenDaysAgo},'','{}',1);`,
  );
  const beforeMigrate = Date.now();
  const migratedStore = new Store(migratedPath);
  const legacyRow = (await migratedStore.get("claude", "legacy-1"))!;
  const afterMigrate = Date.now();
  assert.equal(legacyRow.subscribed, true);
  assert.equal(legacyRow.updatedAt, tenDaysAgo, "migration must preserve original updated_at");
  assert.ok(
    typeof legacyRow.subscribedAt === "number" &&
      legacyRow.subscribedAt >= beforeMigrate &&
      legacyRow.subscribedAt <= afterMigrate,
  );
  assert.equal(legacyRow.subscriptionOrigin, "manual");
  assert.equal(legacyRow.title, "Legacy Session");
  assert.equal(await migratedStore.readCursor("migration:subscribed_at_v1"), "done");

  const unsubLegacy = (await migratedStore.get("claude", "legacy-unsub"))!;
  assert.equal(unsubLegacy.subscribed, false);
  assert.equal(unsubLegacy.subscribedAt, null);
  assert.equal(unsubLegacy.subscriptionOrigin, "");

  // Survives first pruning right after migration thanks to backfilled subscribedAt
  assert.deepEqual(
    await migratedStore.pruneInactiveSubscriptions(
      { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
      legacyRow.subscribedAt! + 1000,
    ),
    { unsubscribed: 0, archivedDone: 0 },
  );
  assert.equal((await migratedStore.get("claude", "legacy-1"))!.subscribed, true);

  // Subsequent Store restart must NOT re-backfill subscribed_at, and row IS pruned >3 days past subscribedAt
  const reopenedStore = new Store(migratedPath);
  assert.equal((await reopenedStore.get("claude", "legacy-1"))!.subscribedAt, legacyRow.subscribedAt);
  assert.deepEqual(
    await reopenedStore.pruneInactiveSubscriptions(
      { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
      legacyRow.subscribedAt! + 3 * DAY + 1,
    ),
    { unsubscribed: 1, archivedDone: 0 },
  );
  const prunedLegacy = (await reopenedStore.get("claude", "legacy-1"))!;
  assert.equal(prunedLegacy.subscribed, false);
  assert.equal(prunedLegacy.subscriptionOrigin, "auto_unsubscribed");
  assert.equal(prunedLegacy.updatedAt, tenDaysAgo);

  // 2. EventEngine + Claude & Codex hook lifecycle across modes
  const store = tmp(t);
  let mode: AutoSubscribeMode = "off";
  const engine = new EventEngine(store, () => ({
    ...DEFAULT_CONFIG,
    autoSubscribe: mode,
    notificationChannels: ["mock"],
  }));

  // Mode: "off"
  await engine.ingest(parseClaudeHook({ hook_event_name: "SessionStart", session_id: "c-off", cwd: "/p" }, {}, 100)!);
  await engine.ingest(
    parseClaudeHook({ hook_event_name: "UserPromptSubmit", session_id: "c-off", prompt: "Hello" }, {}, 200)!,
  );
  assert.equal((await store.get("claude", "c-off"))!.subscribed, false);

  // Mode: "session_start" subscribes both Claude and Codex on SessionStart
  mode = "session_start";
  await engine.ingest(parseClaudeHook({ hook_event_name: "SessionStart", session_id: "c-start", cwd: "/p" }, {}, 300)!);
  await engine.ingest(parseCodexHook({ hook_event_name: "SessionStart", session_id: "x-start", cwd: "/p" }, {}, 310)!);
  const cStart = (await store.get("claude", "c-start"))!;
  const xStart = (await store.get("codex", "x-start"))!;
  assert.equal(cStart.subscribed, true);
  assert.equal(cStart.subscribedAt, 300);
  assert.equal(cStart.subscriptionOrigin, "auto");
  assert.equal(xStart.subscribed, true);
  assert.equal(xStart.subscribedAt, 310);
  assert.equal(xStart.subscriptionOrigin, "auto");

  // Mode: "first_message" skips SessionStart, subscribes on UserPromptSubmit or needs_input
  mode = "first_message";
  await engine.ingest(parseClaudeHook({ hook_event_name: "SessionStart", session_id: "c-fm", cwd: "/p" }, {}, 400)!);
  await engine.ingest(parseCodexHook({ hook_event_name: "SessionStart", session_id: "x-fm", cwd: "/p" }, {}, 410)!);
  assert.equal((await store.get("claude", "c-fm"))!.subscribed, false);
  assert.equal((await store.get("codex", "x-fm"))!.subscribed, false);

  await engine.ingest(
    parseClaudeHook({ hook_event_name: "UserPromptSubmit", session_id: "c-fm", prompt: "Build tests" }, {}, 450)!,
  );
  const cFm = (await store.get("claude", "c-fm"))!;
  assert.equal(cFm.subscribed, true);
  assert.equal(cFm.subscribedAt, 450);
  assert.equal(cFm.subscriptionOrigin, "auto");

  // First-event needs_input subscribes and enqueues notification immediately
  const askTransition = await engine.ingest(
    parseCodexHook(
      {
        hook_event_name: "PermissionRequest",
        session_id: "x-fm",
        tool_name: "Bash",
        tool_use_id: "call-1",
      },
      {},
      460,
    )!,
  );
  assert.equal(askTransition!.notify, true);
  assert.equal((await store.get("codex", "x-fm"))!.subscribed, true);
  assert.equal((await store.claimNotifications(500)).length, 1);

  // Manual unsubscribe sets manual_unsubscribed and is NEVER overridden by later prompts or requests
  await store.setSubscribed("claude", "c-fm", false, 500);
  assert.equal((await store.get("claude", "c-fm"))!.subscriptionOrigin, "manual_unsubscribed");
  mode = "session_start";
  await engine.ingest(
    parseClaudeHook({ hook_event_name: "UserPromptSubmit", session_id: "c-fm", prompt: "Follow-up" }, {}, 600)!,
  );
  await engine.ingest(
    parseClaudeHook(
      { hook_event_name: "PermissionRequest", session_id: "c-fm", tool_name: "Bash", tool_use_id: "call-2" },
      {},
      650,
    )!,
  );
  const afterManualUnsub = (await store.get("claude", "c-fm"))!;
  assert.equal(afterManualUnsub.subscribed, false);
  assert.equal(afterManualUnsub.subscriptionOrigin, "manual_unsubscribed");

  // Silent ingestion and transcript snapshots never auto-subscribe
  await engine.ingest(
    { agent: "claude", sessionId: "silent-1", type: "progress", title: "Silent", at: 700 },
    { silent: true },
  );
  assert.equal((await store.get("claude", "silent-1"))!.subscribed, false);

  await engine.ingest({
    agent: "claude",
    sessionId: "transcript-1",
    type: "snapshot",
    source: "transcript",
    at: 800,
    snapshotComplete: true,
    snapshot: { phase: "ready", at: 800, source: "transcript", pending: [], resolved: [] },
  });
  assert.equal((await store.get("claude", "transcript-1"))!.subscribed, false);
});

test("concurrent Store initializers atomically backfill legacy subscribed_at after post-ALTER crash without premature pruning", async (t) => {
  const DAY = 86_400_000;
  const crashPath = join(tempDir(t), "post-alter-crash.sqlite");
  const tenDaysAgo = Date.now() - 10 * DAY;

  // Simulate a DB where ALTER TABLE added subscribed_at and subscription_origin,
  // but the process crashed before recording 'migration:subscribed_at_v1'.
  await exec(
    crashPath,
    "CREATE TABLE sessions (agent TEXT NOT NULL, session_id TEXT NOT NULL, host TEXT NOT NULL DEFAULT 'cli', title TEXT NOT NULL DEFAULT '', cwd TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'idle', attention TEXT, summary TEXT NOT NULL DEFAULT '', locator TEXT NOT NULL DEFAULT '{}', subscribed INTEGER NOT NULL DEFAULT 0, subscribed_at INTEGER, subscription_origin TEXT NOT NULL DEFAULT '', handled_at INTEGER, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, transcript_path TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (agent, session_id)); " +
      `INSERT INTO sessions VALUES ('claude','post-alter','cli','Crashed Mid-Migration','/work/app','ready',NULL,'','{}',1,NULL,'',NULL,${tenDaysAgo},${tenDaysAgo},'','{}',1);`,
  );

  const beforeInit = Date.now();
  const storeA = new Store(crashPath);
  const storeB = new Store(crashPath);

  // Race two independent initializers directly into pruneInactiveSubscriptions
  const [pruneA, pruneB] = await Promise.all([
    storeA.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, beforeInit + 1000),
    storeB.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, beforeInit + 1000),
  ]);
  const afterInit = Date.now();

  assert.deepEqual(pruneA, { unsubscribed: 0, archivedDone: 0 });
  assert.deepEqual(pruneB, { unsubscribed: 0, archivedDone: 0 });

  const migrated = (await storeA.get("claude", "post-alter"))!;
  assert.equal(migrated.subscribed, true);
  assert.equal(migrated.updatedAt, tenDaysAgo);
  assert.equal(migrated.subscriptionOrigin, "manual");
  assert.ok(
    typeof migrated.subscribedAt === "number" &&
      migrated.subscribedAt >= beforeInit &&
      migrated.subscribedAt <= afterInit,
  );
  assert.equal(await storeA.readCursor("migration:subscribed_at_v1"), "done");

  // Reopening does not extend the grace timestamp, and pruning >3 days later unsubscribes it
  const storeC = new Store(crashPath);
  assert.equal((await storeC.get("claude", "post-alter"))!.subscribedAt, migrated.subscribedAt);
  assert.deepEqual(
    await storeC.pruneInactiveSubscriptions(
      { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
      migrated.subscribedAt! + 3 * DAY + 1,
    ),
    { unsubscribed: 1, archivedDone: 0 },
  );
  assert.equal((await storeC.get("claude", "post-alter"))!.subscribed, false);
});

test("pruneInactiveSubscriptions enforces inactivity, needs_input protection, done auto-archive, subscribedAt grace, and cloud safety", async (t) => {
  const store = tmp(t);
  const DAY = 86_400_000;
  const HOUR = 3_600_000;
  const now = 10 * DAY;

  // 1. Inactive past 3d threshold and not needs_input -> auto-unsubscribed
  await store.record(
    { agent: "claude", sessionId: "stale-ready", type: "stopped", at: now - 4 * DAY },
    { autoSubscribe: "session_start" },
  );

  // 2. Inactive past 3d threshold AND needs_input -> retained
  await store.record(
    {
      agent: "claude",
      sessionId: "stale-waiting",
      type: "needs_input",
      attention: "question",
      requestIds: ["q1"],
      at: now - 5 * DAY,
    },
    { autoSubscribe: "session_start" },
  );

  // 3. Long-running session started 5d ago with a recent event 1d ago -> retained
  await store.record(
    { agent: "codex", sessionId: "long-active", type: "started", at: now - 5 * DAY },
    { autoSubscribe: "session_start" },
  );
  await store.record({ agent: "codex", sessionId: "long-active", type: "progress", at: now - 1 * DAY });

  // 4a. Completed session (done) older than 1d (30h) but within 3d -> auto-archived, still subscribed
  await store.record(
    { agent: "claude", sessionId: "done-30h", type: "completed", at: now - 30 * HOUR },
    { autoSubscribe: "session_start" },
  );
  // 4b. Fresh completed session (done) 2h ago -> neither archived nor unsubscribed
  await store.record(
    { agent: "claude", sessionId: "done-fresh", type: "completed", at: now - 2 * HOUR },
    { autoSubscribe: "session_start" },
  );

  // 5. Old (>3d) history session manually subscribed today -> retained, original updatedAt preserved
  const historyUpdatedAt = now - 8 * DAY;
  await store.subscribeEntry(
    {
      agent: "codex",
      sessionId: "old-history",
      host: "cli",
      title: "Historical refactor",
      cwd: "/work/repo",
      status: "idle",
      attention: null,
      summary: "",
      locator: {},
      subscribed: false,
      handledAt: null,
      startedAt: historyUpdatedAt,
      updatedAt: historyUpdatedAt,
      transcriptPath: "/tmp/history.jsonl",
    },
    {},
    now - 2 * HOUR,
  );

  // 6. Cloud-only session (updatedAt === 0) -> retained
  await store.subscribeEntry(
    {
      agent: "claude",
      sessionId: "session_cloud123",
      host: "app",
      title: "Cloud session",
      cwd: "",
      status: "idle",
      attention: null,
      summary: "",
      locator: {},
      subscribed: false,
      handledAt: null,
      startedAt: 0,
      updatedAt: 0,
      transcriptPath: "",
    },
    {},
    now - 9 * DAY,
  );

  // 7. autoUnsubscribeDays: 0 -> disabled, no-op
  assert.deepEqual(await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 0, autoArchiveDoneHours: 24 }, now), {
    unsubscribed: 0,
    archivedDone: 0,
  });
  assert.equal((await store.get("claude", "stale-ready"))!.subscribed, true);

  // Run pruning with 3-day threshold and 24-hour done archive
  const firstPass = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, now);
  assert.deepEqual(firstPass, { unsubscribed: 1, archivedDone: 1 });

  const staleReady = (await store.get("claude", "stale-ready"))!;
  assert.equal(staleReady.subscribed, false);
  assert.equal(staleReady.subscriptionOrigin, "auto_unsubscribed");

  assert.equal((await store.get("claude", "stale-waiting"))!.subscribed, true);
  assert.equal((await store.get("codex", "long-active"))!.subscribed, true);

  const done30h = (await store.get("claude", "done-30h"))!;
  assert.equal(done30h.subscribed, true);
  assert.equal(done30h.handledAt, now);

  const doneFresh = (await store.get("claude", "done-fresh"))!;
  assert.equal(doneFresh.subscribed, true);
  assert.equal(doneFresh.handledAt, null);

  const oldHistory = (await store.get("codex", "old-history"))!;
  assert.equal(oldHistory.subscribed, true);
  assert.equal(oldHistory.updatedAt, historyUpdatedAt, "subscribing and pruning must preserve original updatedAt");

  const cloud = (await store.get("claude", "session_cloud123"))!;
  assert.equal(cloud.subscribed, true);
  assert.equal(cloud.updatedAt, 0);

  // Advance clock past 3 days from done-30h -> previously archived done session is now auto-unsubscribed
  const later = now + 3 * DAY;
  const secondPass = await store.pruneInactiveSubscriptions(
    { autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 },
    later,
  );
  assert.equal((await store.get("claude", "done-30h"))!.subscribed, false);
  assert.equal((await store.get("claude", "done-30h"))!.subscriptionOrigin, "auto_unsubscribed");
  assert.equal((await store.get("claude", "stale-waiting"))!.subscribed, true);
  assert.equal((await store.get("claude", "session_cloud123"))!.subscribed, true);
  assert.ok(secondPass.unsubscribed >= 3);
});

test("pruneInactiveSubscriptions gives 1-day inactivity unsubscribe precedence over 24-hour completed archive", async (t) => {
  const store = tmp(t);
  const HOUR = 3_600_000;
  const now = 48 * HOUR;

  await store.record(
    { agent: "claude", sessionId: "done-24h", type: "completed", at: now - 24 * HOUR },
    { autoSubscribe: "session_start" },
  );

  const result = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 1, autoArchiveDoneHours: 24 }, now);
  assert.deepEqual(result, { unsubscribed: 1, archivedDone: 0 });
  const row = (await store.get("claude", "done-24h"))!;
  assert.equal(row.subscribed, false);
  assert.equal(row.subscriptionOrigin, "auto_unsubscribed");
  assert.equal(row.handledAt, null);
});

test("pruneInactiveSubscriptions handles 1050 excluded sessions via temp table without hitting SQLite expression depth limits", async (t) => {
  const store = tmp(t);
  const DAY = 86_400_000;
  const HOUR = 3_600_000;
  const now = 10 * DAY;

  await store.record(
    { agent: "claude", sessionId: "excluded-stale", type: "stopped", at: now - 5 * DAY },
    { autoSubscribe: "session_start" },
  );
  await store.record(
    { agent: "claude", sessionId: "excluded-done", type: "completed", at: now - 30 * HOUR },
    { autoSubscribe: "session_start" },
  );
  await store.record(
    { agent: "claude", sessionId: "pruned-stale", type: "stopped", at: now - 5 * DAY },
    { autoSubscribe: "session_start" },
  );
  await store.record(
    { agent: "claude", sessionId: "archived-done", type: "completed", at: now - 30 * HOUR },
    { autoSubscribe: "session_start" },
  );

  const exclude = [
    ...Array.from({ length: 1048 }, (_, index) => ({ agent: "codex", sessionId: `recovering-${index}` })),
    { agent: "claude", sessionId: "excluded-stale" },
    { agent: "claude", sessionId: "excluded-done" },
  ];
  assert.equal(exclude.length, 1050);

  const result = await store.pruneInactiveSubscriptions({ autoUnsubscribeDays: 3, autoArchiveDoneHours: 24 }, now, {
    exclude,
  });
  assert.deepEqual(result, { unsubscribed: 1, archivedDone: 1 });

  assert.equal((await store.get("claude", "excluded-stale"))!.subscribed, true);
  const excludedDone = (await store.get("claude", "excluded-done"))!;
  assert.equal(excludedDone.subscribed, true);
  assert.equal(excludedDone.handledAt, null);

  assert.equal((await store.get("claude", "pruned-stale"))!.subscribed, false);
  const archivedDone = (await store.get("claude", "archived-done"))!;
  assert.equal(archivedDone.subscribed, true);
  assert.equal(archivedDone.handledAt, now);
});
