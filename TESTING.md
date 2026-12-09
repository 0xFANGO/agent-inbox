# Test Record

**English** | [简体中文](TESTING.zh-CN.md)

Store status: Published on the Raycast Store at <https://www.raycast.com/silencerichard/agent-inbox> (`raycast/extensions#33134`, merged 2026-11-05). Automated checks, native UI checks, and pending live checks are recorded separately below.

## Daily UX and lifecycle improvements — 2026-12-10

### Automated verification

- `npm run check`: **182 tests passed**, no failures or skips, plus TypeScript (`tsc --noEmit`), ESLint, Prettier, helper CLI bundling (`assets/agent-inbox.mjs`), and the Raycast distribution build (`ray build -e dist`).
- `npm run lint`: Raycast manifest, preferences schema, icons, metadata, ESLint, and Prettier validation passed (`ray lint`).
- `npm run bundle`: Verified installable archive generation (`dist/agent-inbox.rayext`) and confirmed `git diff --exit-code -- assets/agent-inbox.mjs` stays clean after rebuilding.
- Added unit and runtime regressions for:
  - Direct notification jump by default (`confirmNotificationJump: false`), opt-in confirmation prompt (`confirmNotificationJump: true` confirm and cancel paths), Claude desktop metadata enrichment before jump, missing-session failure toast handling, and mounted `Inbox` handling of subsequent notification target references without re-firing on ordinary re-renders.
  - `All Sessions` grouping (`project`, `agent`, `none`), including 10+ sessions across multiple projects, duplicate project basename disambiguation with `tildify(cwd)`, non-blank directory whitespace preservation, empty-`cwd` `"No Project"` ordering, and per-group waiting counts.
  - Auto-subscribe modes (`off`, `first_message`, `session_start`), manual-unsubscribe stickiness (`manual_unsubscribed` never overridden by later events), automatic re-subscription of `auto_unsubscribed` sessions on new eligible hook events, transcript-snapshot exclusion, and atomic crash-safe SQLite migration (`migration:subscribed_at_v1`) preserving `updated_at` while granting existing subscribed rows a one-time `subscribed_at` grace timestamp even across concurrent `Store` initializers.
  - `Store.pruneInactiveSubscriptions`, `TranscriptCollector.poll`, and `agent-inbox watch --once`: protecting sessions still completing multi-pass or first-pass-errored initial transcript recovery (`!bootstrapComplete`, including immediate retry on transient `locateTranscript` errors without triggering the 30-second lookup cooldown) from premature pruning until unanswered `needs_input` state is persisted, scaling prune exclusions via a temporary SQLite table (`1,050+` excluded sessions without hitting SQLite expression-depth limits), auto-unsubscribing inactive non-waiting sessions past `autoUnsubscribeDays`, retaining `needs_input` sessions regardless of age, retaining recently manually subscribed history sessions via `subscribedAt`, retaining cloud-only sessions (`updatedAt === 0`), auto-archiving completed (`done`) sessions after 24 hours (with inactivity auto-unsubscribe taking precedence when both deadlines coincide, such as `1 Day` / 24 hours), and disabling pruning when `autoUnsubscribeDays` is `0`.
- Committed isolated CLI lifecycle test (`test/cli.test.ts`) and standalone smoke test in a temporary `AGENT_INBOX_HOME` (with isolated `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, and `AGENT_INBOX_CLAUDE_DESKTOP_ROOT`, without touching `~/.sessions`): exercised `assets/agent-inbox.mjs` end to end across `hook claude` (`SessionStart` + `UserPromptSubmit`), `hook codex` (`SessionStart` + `UserPromptSubmit`), `event --type completed`, `watch --once`, and `list --json` for `off`, `session_start`, `first_message`, `manual_unsubscribed` stickiness across fresh hook invocations, `auto_unsubscribed` re-subscription on fresh hook events, inactive session auto-unsubscribe, `needs_input` retention, and `done` session auto-archive.

### Pending live checks for this update

- Interactive Raycast UI verification for `All Sessions` project/agent/flat section headers, `Group by` submenu, and `⌘G` cycling.
- Live macOS Notification Center click-through verification for both direct jump (`confirmNotificationJump` disabled) and confirmation alert (`confirmNotificationJump` enabled).
- Per-application live window/tab/pane focus checks across Terminal, iTerm2, Ghostty, and tmux.

---

## Initial release baseline — 2026-11-04 to 2026-11-05

### Automated verification (initial Store release)

- `npm run check` at initial submission (`2026-11-04`): **152 tests passed**, followed by **161 tests** and **165 tests** across `raycast/extensions#33134` review updates before merge on 2026-11-05.
- The baseline regression suite covers foreground identity, terminal/tmux locators, terminal reuse and stale cached locators, process/PID identity, Claude/Codex hook parsing, live questions during transcript recovery (including partial and truncated files), request lifecycle (including Claude's generic permission reminder after `AskUserQuestion`), concurrent database writes, notification cancellation/retries, local history, `executeSQL` catalog reads with legacy-index fallback, title synchronization, AppleScript argument isolation via `osascript`, and optional full-text search.
- Navigation unit tests use injected interfaces and do not by themselves claim live window activation.

### Native and user verification (initial Store release)

- Loaded all four commands in Raycast. **Subscribe to Current Conversation** appears in root search separately from All Sessions, Subscriptions, and Session Menu Bar, and supports its own global hotkey.
- Verified subscribing to the current **Codex desktop** conversation via the standalone command and returning to the conversation from Subscriptions.
- Verified current-conversation subscription and return to the original tab in the user's primary terminal. Because not every supported terminal was tested individually, Terminal, iTerm2, Ghostty, and tmux remain listed separately for explicit per-terminal tab/pane checks.
- Inspected light/dark themes, Return / Command-Return ordering, and Claude cloud rows in native Raycast (cloud icon without a long unavailable-status label or unknown-time placeholder, while details retain monitoring notes).
- Exercised a live Claude Code CLI session in a temporary directory through the real hook CLI and SQLite store: start, turn end, `AskUserQuestion` + generic reminder deduplication, `Command-Return` subscription, `Waiting for You` transition, answer resolution back to `ready`, `Command-D` mark-as-handled lifecycle, and native list search filtering.
- At initial submission time on the development machine, `terminal-notifier` 3.1.0 had macOS notification permission disabled in local settings, so notification delivery/click behavior was verified via queue/URL unit tests prior to Store publication rather than claimed from that machine's pre-release run.

### Store publication (`raycast/extensions#33134`)

- Three 2000 × 1250 PNG screenshots use fictional sessions with a consistent dark theme and background.
- Submitted under `extensions/agent-inbox` in `raycast/extensions#33134`, verified with fresh `npm ci`, `npm run check`, `npm run lint`, and `npm run bundle` (including fresh-source export without `raycast-env.d.ts` and standalone CLI execution outside the repository without `node_modules`).
- Merged on 2026-11-05 and published on the Raycast Store at <https://www.raycast.com/silencerichard/agent-inbox>.
