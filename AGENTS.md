# Agent Inbox

Raycast extension for macOS that subscribes to Claude Code and Codex sessions,
notifies when one needs input, and jumps back to the conversation. Scripts and
lint/format settings live in `package.json`, `eslint.config.js`, `.prettierrc`,
and `.github/workflows/ci.yml`. Architecture and state contracts live in
`docs/architecture.md` and `docs/integrations.md`.

## Invariants

- Never edit `assets/agent-inbox.mjs` by hand; rebuild it via `npm run build:cli`
  and commit it alongside `src/core` or `cli` changes. Hooks and the background
  collector execute it outside Raycast, and Store builds do not run `build:cli`.
- Run `npm run lint` (`ray lint`, requires network) before opening a PR to check
  the Raycast manifest, icon, and author account.
- Tests must use temporary databases/configs with fictional session IDs, paths,
  and conversation content; never install real hooks or message live agents.
- State or navigation changes need a reproducible input and a regression test.
- Never guess the target session from recent activity, and never infer task
  completion from a timeout or an ordinary turn ending (`stopped` and `completed`
  are distinct events; see `docs/integrations.md`).
- Agent transcripts are read-only. The extension observes requests; it never
  approves them.
- Automated tests do not prove live windows, notification clicks, permissions,
  or terminal navigation work. Report automated and live checks separately
  (`TESTING.md`).
- Connecting an agent from the extension edits the user's hook configuration and
  installs a background collector. Do not trigger it as part of a check.

## Documentation & UI

- Interface and notification text is English.
- Update `docs/usage.md` (and `docs/usage.zh-CN.md`) plus `CHANGELOG.md` when
  behavior changes.
