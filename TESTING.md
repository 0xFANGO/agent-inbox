# Test Record

**English** | [简体中文](TESTING.zh-CN.md)

Store status: Published on the Raycast Store at <https://www.raycast.com/silencerichard/agent-inbox> (`raycast/extensions#33134`, merged 2026-11-05). Automated checks, native UI checks, and pending live checks are recorded separately below.

## Daily UX and lifecycle improvements — 2026-12-10

### Automated verification

- `npm run check`: **174 tests passed**, no failures or skips, plus TypeScript (`tsc --noEmit`), ESLint, Prettier, helper CLI bundling (`assets/agent-inbox.mjs`), and the Raycast distribution build (`ray build -e dist`).
- `npm run lint`: Raycast manifest, preferences schema, icons, metadata, ESLint, and Prettier validation passed (`ray lint`).
- `npm run bundle`: Verified installable archive generation (`dist/agent-inbox.rayext`) and confirmed `git diff --exit-code -- assets/agent-inbox.mjs` stays clean after rebuilding.
- Added unit and runtime regressions for:
  - Direct notification jump by default (`confirmNotificationJump: false`), opt-in confirmation prompt (`confirmNotificationJump: true` confirm and cancel paths), Claude desktop metadata enrichment before jump, and missing-session failure toast handling.
  - `All Sessions` grouping (`project`, `agent`, `none`), including 10+ sessions across multiple projects, duplicate project basename disambiguation with `tildify(cwd)`, empty-`cwd` `"No Project"` ordering, and per-group waiting counts.
  - Auto-subscribe modes (`off`, `first_message`, `session_start`), manual-unsubscribe stickiness (`manual_unsubscribed` never overridden by later events), transcript-snapshot exclusion, and SQLite schema migration preserving existing rows.
  - `Store.pruneInactiveSubscriptions` and `agent-inbox watch --once`: auto-unsubscribing inactive non-waiting sessions past `autoUnsubscribeDays`, retaining `needs_input` sessions regardless of age, retaining recently manually subscribed history sessions via `subscribedAt`, retaining cloud-only sessions (`updatedAt === 0`), auto-archiving completed (`done`) sessions after 24 hours, and disabling pruning when `autoUnsubscribeDays` is `0`.
- Isolated CLI smoke test in a temporary `AGENT_INBOX_HOME` (with isolated `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, and `AGENT_INBOX_CLAUDE_DESKTOP_ROOT`, without touching `~/.sessions`): exercised `assets/agent-inbox.mjs` end to end across `hook claude` (`SessionStart` + `UserPromptSubmit`), `hook codex` (`SessionStart` + `UserPromptSubmit`), `event --type completed`, `watch --once`, and `list --json` for `off`, `session_start`, `first_message`, `manual_unsubscribed` stickiness, inactive session auto-unsubscribe, `needs_input` retention, and `done` session auto-archive.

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
