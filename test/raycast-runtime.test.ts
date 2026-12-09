import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { DEFAULT_CONFIG } from "../src/core/config";
import { Session } from "../src/core/types";
import { tempDir } from "./helpers";

// Exercise the real Raycast entry points, replacing only the unavailable host APIs.
const requireModule = createRequire(join(process.cwd(), "package.json"));
const { buildSync } = requireModule("esbuild") as typeof import("esbuild");
const code = buildSync({
  stdin: {
    contents: `
      export { default as command } from "./src/subscribe-current";
      export { subscribeCurrent } from "./src/lib/subscribe-current";
      export { store, refreshSessionTitles, notificationJump } from "./src/lib/sessions";
      export { readCodexDesktopSessions } from "./src/lib/codex-desktop";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["@raycast/api", "@raycast/utils"],
  write: false,
}).outputFiles[0].text;

function runtime(t: TestContext, executeSQL: (path: string, sql: string) => Promise<unknown[]> = async () => []) {
  const root = tempDir(t);
  const state = join(root, "state");
  const catalog = join(root, "codex");
  const claudeDesktop = join(root, "claude-desktop");
  mkdirSync(catalog);
  mkdirSync(claudeDesktop);
  const failures: { error: Error; title: string }[] = [];
  const hud: string[] = [];
  const toasts: { style?: string; title: string; message?: string }[] = [];
  const alerts: { title: string; message?: string }[] = [];
  let confirmResult = true;
  let closes = 0;
  const api = {
    environment: { assetsPath: join(root, "assets"), ownerOrAuthorName: "test", extensionName: "agent-inbox" },
    getPreferenceValues: () => ({
      notifications: false,
      confirmNotificationJump: false,
      contentSearchEnabled: false,
      resumeTerminal: "terminal",
      autoSubscribe: "off",
      autoUnsubscribeDays: "3",
    }),
    Alert: { ActionStyle: { Default: "default", Destructive: "destructive", Cancel: "cancel" } },
    Icon: { ArrowNe: "arrow-ne" },
    Toast: { Style: { Animated: "animated", Success: "success", Failure: "failure" } },
    showToast: async (options: { style?: string; title: string; message?: string }) => {
      const record = { ...options, hide: () => {} };
      toasts.push(record);
      return record;
    },
    confirmAlert: async (options: { title: string; message?: string }) => {
      alerts.push({ title: options.title, message: options.message });
      return confirmResult;
    },
    closeMainWindow: async () => {
      closes++;
    },
    showHUD: async (message: string) => {
      hud.push(message);
    },
  };
  const utils = {
    executeSQL,
    showFailureToast: async (error: Error, { title }: { title: string }) => {
      failures.push({ error, title });
    },
  };
  const module = { exports: {} };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (id: string) => (id === "@raycast/api" ? api : id === "@raycast/utils" ? utils : requireModule(id)),
    process: {
      ...process,
      env: {
        ...process.env,
        AGENT_INBOX_HOME: state,
        CODEX_HOME: catalog,
        AGENT_INBOX_CLAUDE_DESKTOP_ROOT: claudeDesktop,
      },
    },
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
  });
  return {
    state,
    catalog,
    claudeDesktop,
    failures,
    hud,
    toasts,
    alerts,
    setConfirmResult: (value: boolean) => {
      confirmResult = value;
    },
    closes: () => closes,
    app: module.exports as {
      command: typeof import("../src/subscribe-current").default;
      subscribeCurrent: typeof import("../src/lib/subscribe-current").subscribeCurrent;
      store: import("../src/core/db").Store;
      refreshSessionTitles: typeof import("../src/lib/sessions").refreshSessionTitles;
      notificationJump: typeof import("../src/lib/sessions").notificationJump;
      readCodexDesktopSessions: typeof import("../src/lib/codex-desktop").readCodexDesktopSessions;
    },
  };
}

test("both subscription entry points report configuration write failures before closing Raycast", async (t) => {
  const r = runtime(t);
  writeFileSync(r.state, "a file blocks the configuration directory");
  for (const subscribe of [r.app.command, r.app.subscribeCurrent]) {
    await assert.doesNotReject(subscribe);
  }
  assert.equal(r.failures.length, 2);
  for (const failure of r.failures) {
    assert.match(failure.error.message, /EEXIST|ENOTDIR/);
    assert.equal(failure.title, "Couldn't subscribe to the current conversation");
  }
  assert.equal(r.closes(), 0);
  assert.deepEqual(r.hud, [], "a failed configuration must not report success");
});

test("Raycast catalog reads and title refreshes use executeSQL", async (t) => {
  const queries: { path: string; sql: string }[] = [];
  const r = runtime(t, async (path, sql) => {
    queries.push({ path, sql });
    return sql.startsWith("PRAGMA") ? [{ name: "id" }, { name: "title" }] : [{ id: "one", name: "Renamed" }];
  });
  const path = join(r.catalog, "state_42.sqlite");
  // Only the host helper can read this catalog; a raw sqlite3 fallback would fail.
  writeFileSync(path, "not a sqlite database");
  const [entry] = await r.app.readCodexDesktopSessions();
  assert.equal(entry.title, "Renamed");
  const session: Session = {
    ...entry,
    title: "Old name",
    locator: {},
    status: "idle",
    attention: null,
    subscribed: true,
    handledAt: null,
  };
  await r.app.store.put(session);
  const [updated] = await r.app.refreshSessionTitles([session]);
  assert.equal(updated.title, "Renamed");
  assert.equal((await r.app.store.get("codex", "one"))!.title, "Renamed");
  assert.equal(queries.length, 4, "schema and data queries must both use the host helper on each read");
  assert.ok(queries.every((query) => query.path === path));
});

test("an unavailable Raycast catalog retains the legacy index fallback", async (t) => {
  const r = runtime(t, async () => {
    throw new Error("catalog is locked");
  });
  writeFileSync(join(r.catalog, "state_42.sqlite"), "");
  writeFileSync(join(r.catalog, "session_index.jsonl"), JSON.stringify({ id: "one", thread_name: "Index name" }));
  const [entry] = await r.app.readCodexDesktopSessions();
  assert.equal(entry.title, "Index name");
});

test("notificationJump jumps directly by default, supports opt-in confirmation, and reports missing sessions", async (t) => {
  const r = runtime(t);
  const desktopDir = join(r.claudeDesktop, "org-1");
  mkdirSync(desktopDir, { recursive: true });
  writeFileSync(
    join(desktopDir, "local_abc123.json"),
    JSON.stringify({
      sessionId: "local_abc123",
      cliSessionId: "cli-uuid-1",
      title: "Review deployment checks",
    }),
  );

  await r.app.store.put({
    agent: "claude",
    sessionId: "cli-uuid-1",
    host: "cli",
    title: "Review deployment checks",
    cwd: "/work/service",
    status: "needs_input",
    attention: "question",
    summary: "Proceed?",
    locator: {},
    subscribed: true,
    handledAt: null,
    startedAt: 100,
    updatedAt: 200,
    transcriptPath: "",
  });

  const jumped: Session[] = [];
  const jump = async (session: Session) => {
    jumped.push(session);
  };

  // 1. Missing session shows failure toast ("Session not found") without confirmAlert or jump
  await r.app.notificationJump({ agent: "claude", sessionId: "missing" }, DEFAULT_CONFIG, { jump });
  assert.equal(r.toasts.length, 1);
  assert.equal(r.toasts[0].style, "failure");
  assert.equal(r.toasts[0].title, "Session not found");
  assert.equal(r.alerts.length, 0);
  assert.equal(jumped.length, 0);

  // 2. Default confirmNotificationJump: false jumps directly without confirmAlert and enriches Claude desktop metadata
  await r.app.notificationJump(
    { agent: "claude", sessionId: "cli-uuid-1" },
    { ...DEFAULT_CONFIG, confirmNotificationJump: false },
    { jump },
  );
  assert.equal(r.alerts.length, 0);
  assert.equal(jumped.length, 1);
  assert.equal(jumped[0].host, "app");
  assert.equal(jumped[0].locator.claudeDesktopId, "local_abc123");

  // 3. Opt-in confirmNotificationJump: true cancels when confirmAlert returns false
  r.setConfirmResult(false);
  await r.app.notificationJump(
    { agent: "claude", sessionId: "cli-uuid-1" },
    { ...DEFAULT_CONFIG, confirmNotificationJump: true },
    { jump },
  );
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].title, "Jump back to Claude · Desktop?");
  assert.equal(r.alerts[0].message, "Review deployment checks");
  assert.equal(jumped.length, 1, "canceling confirmation must not jump");

  // 4. Opt-in confirmNotificationJump: true jumps when confirmAlert returns true
  r.setConfirmResult(true);
  await r.app.notificationJump(
    { agent: "claude", sessionId: "cli-uuid-1" },
    { ...DEFAULT_CONFIG, confirmNotificationJump: true },
    { jump },
  );
  assert.equal(r.alerts.length, 2);
  assert.equal(jumped.length, 2);
});
