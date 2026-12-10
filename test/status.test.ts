import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HOME } from "../src/core/paths";
import {
  applyEvent,
  endsWithQuestion,
  filterSessions,
  groupInbox,
  groupSessions,
  inboxSection,
  toTitle,
  waitingCount,
} from "../src/core/status";
import { AgentEvent, Session } from "../src/core/types";

const ev = (type: AgentEvent["type"], extra: Partial<AgentEvent> = {}): AgentEvent => ({
  agent: "claude",
  sessionId: "s1",
  type,
  at: 1000,
  ...extra,
});

function run(events: AgentEvent[], start?: Session): Session {
  let s = start;
  for (const e of events) {
    const t = applyEvent(s, e);
    if (t) s = t.next;
  }
  return s!;
}

test("new session starts idle and gets its title from the first prompt", () => {
  const s = run([
    ev("started", { cwd: "/p" }),
    ev("progress", { title: "写文章：Session manager 选题\n更多" }),
    ev("progress", { title: "second" }),
  ]);
  assert.equal(s.status, "running");
  assert.equal(s.title, "写文章：Session manager 选题");
  assert.equal(s.cwd, "/p");
});

test("only a matching tool result resolves a structured permission request", () => {
  const waiting = run([ev("progress"), ev("needs_input", { attention: "permission", requestIds: ["tool-1"] })]);
  assert.equal(run([ev("tool", { requestIds: ["other"] })], waiting).status, "needs_input");
  assert.equal(run([ev("tool", { requestIds: ["tool-1"] })], waiting).status, "running");
});

test("notify only for subscribed sessions entering needs_input", () => {
  const s = run([ev("progress")]);
  assert.equal(applyEvent(s, ev("needs_input"))!.notify, false);
  const sub = { ...s, subscribed: true };
  assert.equal(applyEvent(sub, ev("needs_input"))!.notify, true);
  const already = run([ev("needs_input")], sub);
  assert.equal(applyEvent(already, ev("needs_input"))!.notify, false, "no repeat notification");
  assert.equal(applyEvent(sub, ev("stopped"))!.notify, false, "done never notifies");
});

test("handled sessions come back only when the status changes", () => {
  const done = { ...run([ev("progress"), ev("stopped")]), subscribed: true, handledAt: 5 };
  assert.equal(inboxSection(done), null);
  assert.equal(run([ev("ended")], done).handledAt, 5);
  const again = run([ev("progress")], done);
  assert.equal(again.handledAt, null);
  assert.equal(inboxSection(again), "subscribed");
});

test("subscriptions: only subscribed, unhandled sessions appear, including idle history", () => {
  const mk = (id: string, status: Session["status"], subscribed: boolean, updatedAt: number): Session => ({
    ...run([ev("progress", { sessionId: id })]),
    status,
    subscribed,
    updatedAt,
  });
  const list = [
    mk("a", "needs_input", false, 50),
    mk("b", "needs_input", true, 10),
    mk("c", "running", false, 1),
    mk("d", "running", true, 1),
    mk("e", "done", true, 1),
    mk("f", "idle", true, 1),
  ];
  const g = groupInbox(list);
  assert.deepEqual(
    g.needs_input.map((s) => s.sessionId),
    ["b"],
  );
  assert.deepEqual(
    g.subscribed.map((s) => s.sessionId),
    ["d", "f"],
  );
  assert.deepEqual(
    g.done.map((s) => s.sessionId),
    ["e"],
  );
  assert.deepEqual(Object.keys(g), ["needs_input", "subscribed", "done"]);
  assert.equal(waitingCount(list), 1);
  assert.equal(inboxSection({ ...list[1], handledAt: 100 }), null);
  assert.equal(waitingCount([{ ...list[1], handledAt: 100 }]), 0);
});

test("question heuristic", () => {
  assert.equal(endsWithQuestion("初稿写完了。要不要挪到开头？"), true);
  assert.equal(endsWithQuestion("Shall I continue?**"), true);
  assert.equal(endsWithQuestion("Done.\n```js\nfoo?\n```"), false);
  assert.equal(endsWithQuestion("All tests pass."), false);
});

test("titles are single-line and trimmed", () => {
  assert.equal(toTitle("  \n# Fix the CI\nmore"), "Fix the CI");
  assert.equal(toTitle("x".repeat(200)).length, 80);
});

test("failure and quota transitions notify once, survive session end and clear when work resumes", () => {
  for (const type of ["failed", "quota"] as const) {
    const initial = { ...run([ev("progress")]), subscribed: true, handledAt: 5 };
    const attention = applyEvent(initial, ev(type))!;
    assert.equal(attention.next.status, "needs_input");
    assert.equal(attention.next.attention, type);
    assert.equal(attention.next.handledAt, null);
    assert.equal(attention.notify, true);
    assert.equal(applyEvent(attention.next, ev(type))!.notify, false);
    const ended = run([ev("ended")], attention.next);
    assert.equal(ended.attention, type);
    assert.equal(ended.status, "needs_input");
    const resumed = run([ev("progress")], ended);
    assert.equal(resumed.status, "running");
    assert.equal(resumed.attention, null);
  }
});

test("events with sparse metadata preserve the session title, location and transcript", () => {
  const initial = run([
    ev("progress", {
      title: "Original",
      cwd: "/repo",
      transcriptPath: "/transcript",
      locator: { tty: "/dev/ttys001", tmuxPane: "%2" },
    }),
  ]);
  const next = run(
    [
      ev("needs_input", {
        title: "Another title",
        cwd: "",
        transcriptPath: "",
        locator: { tty: "", tmuxPane: undefined, hostId: "host" },
      }),
    ],
    initial,
  );
  assert.equal(next.title, "Original");
  assert.equal(next.cwd, "/repo");
  assert.equal(next.transcriptPath, "/transcript");
  assert.deepEqual(next.locator, { tty: "/dev/ttys001", tmuxPane: "%2", hostId: "host", observedAt: 1000 });
});

test("all-session filters preserve running discovery and allow subscription/status overlap", () => {
  const sessions: Session[] = [
    { ...run([ev("progress", { sessionId: "running" })]), subscribed: false },
    { ...run([ev("needs_input", { sessionId: "waiting" })]), subscribed: true },
    { ...run([ev("completed", { sessionId: "done" })]), subscribed: true },
    { ...run([ev("started", { sessionId: "history" })]), subscribed: true },
    { ...run([ev("needs_input", { sessionId: "unsubscribed-waiting" })]), subscribed: false },
  ];
  const ids = (filter: Parameters<typeof filterSessions>[1]) =>
    filterSessions(sessions, filter).map((s) => s.sessionId);
  assert.deepEqual(ids("all"), ["running", "waiting", "done", "history", "unsubscribed-waiting"]);
  assert.deepEqual(ids("subscribed"), ["waiting", "done", "history"]);
  assert.deepEqual(ids("needs_input"), ["waiting", "unsubscribed-waiting"]);
  assert.deepEqual(ids("done"), ["done"]);
  assert.deepEqual(filterSessions([], "subscribed"), []);
});

test("groupSessions groups 12+ sessions across projects, disambiguates basenames, and places empty-cwd last when updatedAt is 0", () => {
  const make = (
    sessionId: string,
    extra: Partial<Session> & Pick<Session, "agent" | "cwd" | "updatedAt">,
  ): Session => ({
    ...run([ev("started", { agent: extra.agent, sessionId, cwd: extra.cwd, at: extra.updatedAt || 1 })]),
    status: "ready",
    attention: null,
    subscribed: false,
    handledAt: null,
    ...extra,
  });

  const sessions: Session[] = [
    // Empty cwd with updatedAt 0 (e.g. cloud-only session) -> should sort last even behind another 0-timestamp project
    make("cloud-1", { agent: "claude", cwd: "", updatedAt: 0, subscribed: true }),
    // Project 1: ~/work/web (collides on basename "web" with ~/labs/web; also has trailing slashes)
    make("w1", { agent: "claude", cwd: `${HOME}/work/web/`, updatedAt: 500, status: "needs_input", subscribed: true }),
    make("w2", { agent: "codex", cwd: `${HOME}/work/web`, updatedAt: 900, status: "running", subscribed: true }),
    make("w3", {
      agent: "claude",
      cwd: `${HOME}/work/web///`,
      updatedAt: 700,
      status: "needs_input",
      subscribed: false,
    }),
    make("w4", {
      agent: "codex",
      cwd: `${HOME}/work/web`,
      updatedAt: 600,
      status: "needs_input",
      subscribed: true,
      handledAt: 650,
    }),
    // Project 2: ~/labs/web (same basename "web")
    make("lw1", { agent: "codex", cwd: `${HOME}/labs/web`, updatedAt: 400 }),
    make("lw2", { agent: "claude", cwd: `${HOME}/labs/web/`, updatedAt: 450 }),
    // Project 3: ~/work/api (unique basename "api", 2 waiting subscribed unhandled)
    make("a1", { agent: "claude", cwd: `${HOME}/work/api`, updatedAt: 1200, status: "needs_input", subscribed: true }),
    make("a2", { agent: "codex", cwd: `${HOME}/work/api/`, updatedAt: 1100, status: "needs_input", subscribed: true }),
    make("a3", { agent: "codex", cwd: `${HOME}/work/api`, updatedAt: 1000, status: "done", subscribed: true }),
    // Project 4: /opt/infra (unique basename "infra", updatedAt 0 to verify No Project still goes after it)
    make("i1", { agent: "claude", cwd: "/opt/infra", updatedAt: 0 }),
    make("i2", { agent: "t3code", cwd: "/opt/infra/", updatedAt: 0 }),
  ];

  const byProject = groupSessions(sessions, "project");
  assert.deepEqual(
    byProject.map((g) => ({ title: g.title, subtitle: g.subtitle, ids: g.sessions.map((s) => s.sessionId) })),
    [
      { title: "api", subtitle: "3 · 2 waiting", ids: ["a1", "a2", "a3"] },
      { title: "~/work/web", subtitle: "4 · 1 waiting", ids: ["w2", "w3", "w4", "w1"] },
      { title: "~/labs/web", subtitle: "2", ids: ["lw2", "lw1"] },
      { title: "infra", subtitle: "2", ids: ["i1", "i2"] },
      { title: "No Project", subtitle: "1", ids: ["cloud-1"] },
    ],
  );

  // When No Project has positive updatedAt, it sorts by max updatedAt like any other group
  const activeNoProject = groupSessions(
    [...sessions, make("scratch-1", { agent: "codex", cwd: "", updatedAt: 1500 })],
    "project",
  );
  assert.equal(activeNoProject[0].title, "No Project");
  assert.deepEqual(
    activeNoProject[0].sessions.map((s) => s.sessionId),
    ["scratch-1", "cloud-1"],
  );

  // Group by agent
  const byAgent = groupSessions(sessions, "agent");
  assert.deepEqual(
    byAgent.map((g) => ({ title: g.title, subtitle: g.subtitle, top: g.sessions[0].sessionId })),
    [
      { title: "Claude", subtitle: "6 · 2 waiting", top: "a1" },
      { title: "Codex", subtitle: "5 · 1 waiting", top: "a2" },
      { title: "T3code", subtitle: "1", top: "i2" },
    ],
  );

  // Flat ("none") grouping uses fallbackTitle and sorts by updatedAt descending
  const flat = groupSessions(sessions, "none", "Subscribed");
  assert.equal(flat.length, 1);
  assert.equal(flat[0].title, "Subscribed");
  assert.equal(flat[0].subtitle, "12 · 3 waiting");
  assert.equal(flat[0].sessions[0].sessionId, "a1");
  assert.equal(groupSessions(sessions, "none")[0].title, "All Sessions");

  // Empty input produces no empty groups
  assert.deepEqual(groupSessions([], "project"), []);
  assert.deepEqual(groupSessions([], "agent"), []);
  assert.deepEqual(groupSessions([], "none"), []);
});

test("groupSessions preserves non-blank directory whitespace in project paths", () => {
  const s1: Session = {
    ...run([ev("started", { sessionId: "plain", cwd: "/work/demo", at: 200 })]),
    updatedAt: 200,
  };
  const s2: Session = {
    ...run([ev("started", { sessionId: "trailing-space", cwd: "/work/demo ", at: 100 })]),
    updatedAt: 100,
  };
  const s3: Session = {
    ...run([ev("started", { sessionId: "blank-cwd", cwd: "   ", at: 50 })]),
    updatedAt: 50,
  };

  const groups = groupSessions([s1, s2, s3], "project");
  assert.deepEqual(
    groups.map((g) => ({ id: g.id, title: g.title, ids: g.sessions.map((s) => s.sessionId) })),
    [
      { id: "project:/work/demo", title: "demo", ids: ["plain"] },
      { id: "project:/work/demo ", title: "demo ", ids: ["trailing-space"] },
      { id: "project:__none__", title: "No Project", ids: ["blank-cwd"] },
    ],
  );
});

test("applyEvent supports autoSubscribe modes while respecting manual unsubscribe and transcript sources", () => {
  // "off" or omitted leaves new sessions unsubscribed
  const offStart = applyEvent(undefined, ev("started", { at: 100 }), { autoSubscribe: "off" })!;
  assert.equal(offStart.next.subscribed, false);
  const offPrompt = applyEvent(offStart.next, ev("progress", { at: 200 }), { autoSubscribe: "off" })!;
  assert.equal(offPrompt.next.subscribed, false);

  // "session_start" subscribes immediately on started
  const onStart = applyEvent(undefined, ev("started", { at: 100 }), { autoSubscribe: "session_start" })!;
  assert.equal(onStart.next.subscribed, true);
  assert.equal(onStart.next.subscribedAt, 100);
  assert.equal(onStart.next.subscriptionOrigin, "auto");
  assert.equal(onStart.next.handledAt, null);

  // "first_message" skips bare started, then subscribes on progress
  const fmStart = applyEvent(undefined, ev("started", { at: 100 }), { autoSubscribe: "first_message" })!;
  assert.equal(fmStart.next.subscribed, false);
  const fmPrompt = applyEvent(fmStart.next, ev("progress", { title: "Ship feature", at: 250 }), {
    autoSubscribe: "first_message",
  })!;
  assert.equal(fmPrompt.next.subscribed, true);
  assert.equal(fmPrompt.next.subscribedAt, 250);
  assert.equal(fmPrompt.next.subscriptionOrigin, "auto");

  // First-event needs_input under auto-subscribe notifies immediately
  const immediateAsk = applyEvent(
    undefined,
    ev("needs_input", { attention: "permission", requestIds: ["req-1"], at: 300 }),
    { autoSubscribe: "first_message" },
  )!;
  assert.equal(immediateAsk.next.subscribed, true);
  assert.equal(immediateAsk.notify, true);

  // Manual unsubscribe is never overridden by subsequent events
  const manuallyUnsubscribed: Session = {
    ...fmPrompt.next,
    subscribed: false,
    subscriptionOrigin: "manual_unsubscribed",
  };
  for (const mode of ["first_message", "session_start"] as const) {
    const afterPrompt = applyEvent(manuallyUnsubscribed, ev("progress", { at: 400 }), { autoSubscribe: mode })!;
    assert.equal(afterPrompt.next.subscribed, false);
    assert.equal(afterPrompt.next.subscriptionOrigin, "manual_unsubscribed");
    const afterAsk = applyEvent(afterPrompt.next, ev("needs_input", { at: 500 }), { autoSubscribe: mode })!;
    assert.equal(afterAsk.next.subscribed, false);
    assert.equal(afterAsk.notify, false);
  }

  // Transcript events, snapshots, and ended events never auto-subscribe
  const transcriptEv = applyEvent(undefined, ev("progress", { source: "transcript", at: 100 }), {
    autoSubscribe: "session_start",
  })!;
  assert.equal(transcriptEv.next.subscribed, false);

  const endedEv = applyEvent(undefined, ev("ended", { at: 100 }), { autoSubscribe: "session_start" })!;
  assert.equal(endedEv.next.subscribed, false);

  const snapshotEv = applyEvent(
    undefined,
    ev("snapshot", {
      source: "transcript",
      at: 100,
      snapshotComplete: true,
      snapshot: { phase: "ready", at: 100, source: "transcript", pending: [], resolved: [] },
    }),
    { autoSubscribe: "session_start" },
  )!;
  assert.equal(snapshotEv.next.subscribed, false);
});
