# 测试记录

[English](TESTING.md) | **简体中文**

商店状态：已在 Raycast Store 发布，地址为 <https://www.raycast.com/silencerichard/agent-inbox>（`raycast/extensions#33134` 于 2026-11-05 合并）。下文分别记录自动检查、原生界面实测与待执行的实机检查。

## 日常体验与多会话生命周期改进 — 2026-12-10

### 自动验证

- `npm run check`：**182 项测试通过**，无失败或跳过；TypeScript（`tsc --noEmit`）、ESLint、Prettier、辅助 CLI 打包（`assets/agent-inbox.mjs`）与 Raycast 发布构建（`ray build -e dist`）全部通过。
- `npm run lint`：Raycast 清单、偏好设置 schema、图标、metadata、ESLint 与 Prettier 校验通过（`ray lint`）。
- `npm run bundle`：验证可安装包（`dist/agent-inbox.rayext`）生成通过，并在重新构建后确认 `git diff --exit-code -- assets/agent-inbox.mjs` 无差异。
- 新增单测与运行时回归覆盖：
  - 点击通知默认直接跳转（`confirmNotificationJump: false`）、开启确认弹窗后的确认与取消分支（`confirmNotificationJump: true`）、跳转前 Claude 桌面元数据补全、目标会话不存在时的失败提示，以及已挂载 `Inbox` 在普通重渲染时不重复触发跳转、收到后续新通知目标引用时继续正常跳转。
  - `All Sessions` 按项目、按代理与不分组（`project`、`agent`、`none`）展示，覆盖跨多项目 10+ 会话排序、同名项目目录通过 `tildify(cwd)` 消歧、保留非空白目录路径中的空格、空 `cwd` 归入 `"No Project"` 的排序规则，以及分组副标题中的待处理计数。
  - 新本地会话自动订阅模式（`off`、`first_message`、`session_start`）、手动取消订阅后的粘性保护（`manual_unsubscribed` 不会被后续消息覆盖）、自动清理退订（`auto_unsubscribed`）会话在收到新合格 Hook 事件时恢复自动订阅、转录快照排除规则，以及原子且崩溃安全的 SQLite 迁移（`migration:subscribed_at_v1`，在并发 `Store` 初始化下仍保留原始 `updated_at` 并为既有已订阅行写入一次性 `subscribed_at` 迁移宽限时间）。
  - `Store.pruneInactiveSubscriptions`、`TranscriptCollector.poll` 与 `agent-inbox watch --once`：保护仍处于多轮或首轮出错的首次 transcript 恢复（`!bootstrapComplete`，含 `locateTranscript` 临时报错时不写入 30 秒冷却以便下一轮立即重试）中的会话不被提前清理直至未回答 `needs_input` 落库、通过 SQLite 临时表支持大规模排除列表（`1,050+` 会话不触发 SQLite 表达式深度上限）、超过 `autoUnsubscribeDays` 未活动且非等待输入的会话自动取消订阅、`needs_input` 会话无论闲置多久均予保留、手动订阅旧历史会话后基于 `subscribedAt` 予以保留、纯云端会话（`updatedAt === 0`）保留、已完成（`done`）会话满 24 小时自动归档（当两个期限重合如 `1 Day` / 24 小时时，不活跃自动退订优先），以及 `autoUnsubscribeDays` 为 `0` 时停用清理。
- 仓库内 CLI 生命周期测试（`test/cli.test.ts`）与隔离临时 `AGENT_INBOX_HOME` 下的 CLI 冒烟测试（同时隔离 `CLAUDE_CONFIG_DIR`、`CODEX_HOME` 与 `AGENT_INBOX_CLAUDE_DESKTOP_ROOT`，不触碰真实 `~/.sessions`）：端到端执行 `assets/agent-inbox.mjs` 的 `hook claude`（`SessionStart` + `UserPromptSubmit`）、`hook codex`（`SessionStart` + `UserPromptSubmit`）、`event --type completed`、`watch --once` 与 `list --json`，验证 `off`、`session_start`、`first_message`、独立进程 Hook 调用下的 `manual_unsubscribed` 粘性、`auto_unsubscribed` 会话在收到新 Hook 事件时自动重新订阅、闲置自动取消订阅、`needs_input` 保留以及 `done` 会话自动归档。

### 本次更新待执行的实机检查

- 在原生 Raycast 界面中核对 `All Sessions` 的按项目 / 按代理 / 平铺分组标题、`Group by` 子菜单与 `⌘G` 切换交互。
- 在 macOS 通知中心实测点击通知直接跳转（默认关闭 `confirmNotificationJump`）与先弹窗确认（开启 `confirmNotificationJump`）两条路径。
- 分别在 Terminal、iTerm2、Ghostty 与 tmux 中逐一验证原窗口 / 标签页 / pane 聚焦定位。

---

## 首发基线记录 — 2026-11-04 至 2026-11-05

### 自动验证（商店首发版本）

- 首发提交（`2026-11-04`）时 `npm run check` 为 **152 项测试通过**，在 `raycast/extensions#33134` 评审更新后依次提升至 **161 项**与 **165 项测试通过**，并于 2026-11-05 合并发布。
- 基线回归套件覆盖前台会话身份、终端/tmux 定位、终端复用与过期缓存定位、进程/PID 身份、Claude/Codex Hook 解析、转录恢复期间的实时提问（含半行与截断文件）、请求生命周期（含 Claude `AskUserQuestion` 后的通用权限提醒去重）、数据库并发写入、通知取消与重试、本地历史发现、`executeSQL` 目录读取与旧索引回退、标题同步、通过系统 `osascript` 的 AppleScript 参数隔离，以及可选全文搜索。
- 跳转单测通过注入接口验证调用链，不单独作为真实窗口激活的实机证明。

### 原生界面与用户实测（商店首发版本）

- Raycast 加载全部四个命令；**Subscribe to Current Conversation** 可从根搜索独立运行并单独绑定全局快捷键。
- 验证通过独立命令订阅当前 **Codex 桌面对话**，并在 Subscriptions 中按回车回到对应对话。
- 验证在用户常用终端中订阅当前会话并返回原标签页；由于未逐一标注所有终端应用，Terminal、iTerm2、Ghostty 与 tmux 的分项标签/pane 实测仍单独列出。
- 在原生 Raycast 中核对深浅主题、回车 / Command-Return 操作顺序与 Claude 云端会话行展示（显示云朵图标、省略冗长不可用状态文案与未知时间占位，详情保留监测说明）。
- 在临时目录启动真实 Claude Code CLI 会话并通过真实 Hook CLI 与本地 SQLite 数据库验证：启动、回合结束、`AskUserQuestion` 与通用提醒合并去重、`Command-Return` 订阅、进入 `Waiting for You`、回答后回到 `ready`、`Command-D` 标记已处理生命周期，以及列表原生搜索过滤。
- 首发准备时开发机本地系统设置未向 `terminal-notifier` 3.1.0 授予通知权限，因此首发前通过通知队列与回调 URL 单测覆盖该路径，未将该次开发机运行计为系统通知实机点击测试。

### 商店发布（`raycast/extensions#33134`）

- 三张 2000 × 1250 PNG 商店截图采用虚构会话与统一的暗色主题背景。
- 提交至 `raycast/extensions#33134` 的 `extensions/agent-inbox` 目录，通过全新 `npm ci`、`npm run check`、`npm run lint` 与 `npm run bundle` 校验（含不含 `raycast-env.d.ts` 的干净源码构建，以及复制到仓库外无 `node_modules` 环境下的独立 CLI 运行校验）。
- 已于 2026-11-05 合并且正式上架 Raycast Store：<https://www.raycast.com/silencerichard/agent-inbox>。
