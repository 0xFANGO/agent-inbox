# 使用指南

[English](usage.md) | **简体中文**

[返回 README](../README.zh-CN.md) · [安装与卸载](setup.zh-CN.md)

## 命令

| 命令                                  | 作用                                   | 快捷键                                                      |
| ------------------------------------- | -------------------------------------- | ----------------------------------------------------------- |
| **Subscribe to Current Conversation** | 直接订阅当前窗口对话                   | 在 Raycast Preferences → Extensions 中单独设置全局快捷键    |
| **All Sessions（全部会话）**          | 按项目／Agent 分组浏览、筛选状态与订阅 | ↵ 跳转 · ⌘↵ 订阅／取消订阅 · ⌘G 切换分组 · ⌘I 详情 · ⌘R     |
| **Subscriptions（订阅列表）**         | 仅显示已订阅且未处理的会话             | ↵ 跳转 · ⌘↵ 取消订阅 · ⌘D 已处理 · ⌘I 详情 · ⌘⇧D 归档已完成 |
| **Session Menu Bar**                  | 展示订阅会话与待输入计数               | 在 Raycast 原生命令偏好中启用或停用                         |

插件界面与通知标签统一使用英文。下文的中文名称用于解释对应功能。

「全部会话」中的「已订阅」与状态筛选可重叠。「订阅列表」按待输入、已订阅、已完成三个互斥分区展示；运行中、本轮结束和状态尚未确认的订阅会话归入「已订阅」，运行状态仍用蓝灯表示。「已完成」只包含明确完成的会话，不再有「其他会话」分区。

两个会话列表统一使用 **↵ 跳转、⌘↵ 订阅／取消订阅**。底栏显示 Jump to Session；打开 Actions（⌘K）可看到两个快捷键。订阅后列表保持打开。**Subscribe to Current Conversation（订阅当前对话）** 是独立命令，可直接搜索或配置全局快捷键；All Sessions 的 Actions 和 **⌘⇧↵** 入口继续保留。接入 Agent 和打开偏好设置的入口仍在 Actions 中。

### All Sessions 分组浏览

当搜索框为空时，**All Sessions** 按所选分组方式分节展示，并自动记住上次的选择：

- **Project（按项目，默认）**：按去除末尾斜杠后的规范化项目路径（`cwd`）分组。若两个不同路径的目录同名，分区标题会自动用 `~` 缩写路径区分（例如 `~/work/web` 与 `~/labs/web`）。缺少工作目录的会话归入 **No Project**（当最大活动时间为 0 时排在末尾）。按项目分组时，每行副标题会省略重复的项目名，仅保留运行位置（`CLI` / `App`），同时项目名与完整路径仍可被检索。
- **Agent（按智能体）**：按 `Claude`、`Codex` 或自定义 Adapter 分组，按组内最新活动时间降序排列。
- **None (Recent)（平铺最近活动）**：合并为单个分区，标题跟随当前筛选条件（`All Sessions`、`Subscribed`、`Waiting for You` 或 `Completed`），按最近活动降序排列。

各分组按组内最大 `updatedAt` 降序排列，组内会话同样按 `updatedAt` 降序排列。分区副标题显示会话数量；若组内存在已订阅、未处理的待输入会话，还会同时标注待处理数量（如 `4 · 1 waiting`）。可在 **Actions → Group by** 子菜单切换分组，或按 **⌘G**（`Cycle Grouping`）快速循环切换。

当搜索框有输入内容时，列表自动切换为单个 **Search Results** 分区，跨项目与跨 Agent 按最近更新时间排序。

列表优先显示标题、项目、运行位置和活动时间，按 **⌘I** 查看最新消息及完整状态；全文搜索结果保留命中片段。订阅分区标题显示会话数量，打开详情侧栏时精简行内重复标签，为标题留出空间。

返回上一级可按 Mac 的 **⌫ Delete**：搜索框为空时返回，有内容时先删字；Esc 仍遵循 Raycast 自身设置。接入面板通过原生导航栈返回。

### 搜索

默认只搜索会话标题、项目与会话 ID，**不自动加载或索引完整对话**。选择搜索结果底部的 **Set Up Full-Text Search** 或操作菜单中的 **Open Extension Preferences**，在原生偏好中主动开启 **Full-Text Search**，然后重新打开 All Sessions。偏好说明会告知读取范围和本地索引行为。关闭后停止索引和正文检索，已有索引留在本机且不再更新。

启用后可检索完整的用户与 Agent 消息，支持中文短词、大小写归一和多个关键词；工具输出、思考过程和系统注入内容不纳入正文索引。首次流式读取本机记录，随后仅重新索引修改时间或大小变化的文件。查询使用本地 SQLite 索引，不逐次扫描原文件，也不会上传对话。索引过程中标题搜索仍可用；刷新列表会排队处理最新数据，不会中断正在运行的索引；离开列表或关闭全文搜索时才取消读取。

2026-11-04 的本机样本为 237 个文件、约 1.39 GB 原始记录：首次索引约 4.38 秒、索引约 17.9 MB；热刷新约 44 ms，查询约 3–9 ms，另有 180 ms 输入防抖。冷索引峰值进程内存约 308 MB；不同机器和记录量会有差异。索引位于 `~/.sessions/cache/conversation-search.sqlite`，只有云端而没有本地记录的对话内容不能检索。

### 偏好设置与接入

通过 **Actions → Open Extension Preferences** 打开 Raycast 原生偏好：

- **Default Terminal（默认终端）**：Terminal / iTerm2 / Ghostty；优先定位原窗口，失败后才在所选终端执行 `claude --resume <id>` 或 `codex resume <id>`。
- **System Notifications（系统通知）**：默认开启。仅提醒已订阅且尚未处理的请求；已处理、退订、已回答或关闭通知时取消尚未投递的提醒。修改后重新打开扩展命令，同步后台采集器配置。
- **Notification Jump（通知跳转确认）**：默认不勾选，点击系统通知时直接跳回原会话；勾选 `Ask for confirmation before jumping from a notification` 后会在跳转前先显示确认弹窗。
- **Auto-Subscribe New Sessions（自动订阅新会话）**：默认 `Off (Manual)`，可选 `After First Message`（发送首条消息后）或 `On Session Start`（会话启动时）。修改后重新打开扩展命令以同步 Hook 与后台采集器配置。
- **Auto-Unsubscribe After Inactivity（不活跃自动退订）**：默认 `3 Days`（可选 `Never`、`1 Day`、`3 Days`、`7 Days`、`14 Days`、`30 Days`）。自动退订超过阈值无新事件的非待输入会话，并在已完成满 1 天后自动归档。
- **Full-Text Search（全文搜索）**：默认关闭。主动开启后才建立本地正文索引；关闭不会删除已有索引。

菜单栏通过 Raycast 原生的 **Session Menu Bar** 命令启用开关控制，刷新周期为一分钟，插件内不再提供第二个显示开关。

**Connect an Agent（接入 Agent）** 保留在会话列表的操作菜单中。选择 Claude Code / Codex 后执行接入，显示进度与成功／失败；原配置备份为 `*.agent-inbox.bak`。Codex 首次仍需在应用内执行 `/hooks` 确认。

### 从旧版本升级

原生偏好统一管理终端恢复、系统通知、通知点击跳转确认、自动订阅生命周期和全文搜索。修改偏好或更新扩展后，打开任意 Agent Inbox 命令即可刷新磁盘上的 `~/.sessions/config.json` 与已安装的辅助 CLI；但由于已在后台运行的采集器进程在重启前仍会继续执行内存中的旧版本代码，升级正在运行的采集器后请执行一次 **Actions → Connect an Agent**（重新连接）以重启后台 LaunchAgent，立即启用不活跃自动清理。已有数据库会自动迁移并新增订阅时间与来源字段（为既有订阅写入一次性迁移宽限时间），同时保留原始活动时间、订阅状态和已处理标记。

## 状态与订阅

- **运行中**：Agent 正在执行；**待输入**：有待回答、待授权或失败/额度/中断需要处理。
- **本轮结束**：这一轮已停止，可以继续输入。`Stop`、`agent-turn-complete`、`end_turn` 都不会直接标成任务已完成。
- **已完成**：只接受来源明确上报的 `completed`。旧版本由 Claude/Codex 停止事件推断的已完成记录，会迁移为本轮结束，保留订阅和已处理标记。
- **状态未确认**：执行期间进程退出，但没有可靠的正常结束证据。不会按超时猜成已完成。
- 结构化问题/授权按请求 ID 保存；停止、其他工具活动或新回合不会清除它。只有对应回复、请求取消/结束的解析事件才解除。Codex 桌面异步提问的 `accepted: true` 只代表已发出问题；多问题逐项等待真正回复。
- 自然语言请求（例如“请确认后继续”“请选择”）只是备用提示，不用来证明任务完成；新用户输入会清除这类提示。
- **订阅**：进入订阅列表，待处理时提醒。**取消订阅**：停止采集和提醒，仍可在全部会话中找到。
- **自动订阅规则**：当 **Auto-Subscribe New Sessions** 设为 `On Session Start` 时，本地 Hook 事件（`started`、用户提问、工具执行、待输入、停止、完成或异常中断）会自动订阅新会话；设为 `After First Message` 时，仅启动但尚未发消息的 `started` 事件保持未订阅，等到首条用户提问或回合活动到达时才自动订阅（若首个捕获事件已是 `needs_input`，会立即入队通知）。本地 transcript 恢复快照、`ended` 退出事件和静默恢复永不触发自动订阅。用户手动退订的会话会记录 `manual_unsubscribed`，后续同一会话再有提问或事件也绝不会自动重新订阅。
- **自动退订与已完成自动归档**：当 **Auto-Unsubscribe After Inactivity** 大于 `0` 时（选 `Never` 则同时关闭自动退订与自动归档），后台采集器每轮 `watch` 会检查已订阅会话：按 `updatedAt` 与 `subscribedAt` 的较大值计算，超过不活跃阈值的会话会自动退订（标记为 `auto_unsubscribed`）。处于**待输入**（`needs_input`）的会话、尚未完成首次本地 transcript 恢复的会话，以及无本地活动时间戳（`updatedAt = 0`）的纯云端会话永不自动退订。明确**已完成**（`done`）的会话在满 1 天后（`config.json` 中默认 `autoArchiveDoneHours: 24`）会先自动归档（设置 `handledAt` 以移出订阅列表，同时保留订阅），超过完整不活跃天数后再自动退订；当已完成会话同时达到两个期限时（例如不活跃阈值设为 `1 Day` 且满 24 小时），不活跃自动退订优先，直接取消订阅而非仅归档。手动订阅较早的历史会话会记录当前 `subscribedAt` 以免刚订阅即被清理，同时保持原始 `updatedAt` 不变。
- **已处理（⌘D）**：暂时离开订阅列表；状态变化或新的待处理请求会恢复显示。重新订阅也会恢复。
- 订阅列表约 2 秒刷新，全部会话约 5 秒刷新；Raycast 菜单栏遵循宿主的 1 分钟刷新周期。

接入时安装用户级后台采集服务 `com.fango.agent-inbox.collector`：只处理已订阅会话。首次分块读取其本地 transcript 恢复未回答请求，不建立全文搜索索引、不补发历史通知；随后保存读取位置并增量采集。单次读取最多 1 MB，超大单行跳过，不加载整份大文件进内存。缺失、未写完整或不支持的记录不能作为完成证据。纯云端、无本地 transcript 且未发 Hook 的会话仍无法可靠监测。

列表的临时状态恢复使用相同来源解析器和状态机，只读末尾最多 96 KB；已有结构化待处理请求不会被不完整的尾部样本清除。后台采集负责完整的订阅状态恢复。两者都不会改写 Agent 自身的对话文件。

### 标题同步

标题按会话 ID 同步，独立于运行状态。后台持续更新已订阅会话；打开列表时也会刷新其中的会话标题。订阅列表约 2 秒、全部会话约 5 秒刷新，菜单栏遵循 Raycast 的约 1 分钟周期。

- **Claude 本地桌面端**：读取桌面会话 metadata 中的当前名称。
- **Claude CLI**：优先读取会话旁的 `custom-title.json`；旧版从 transcript 中增量提取 `custom-title` / `ai-title`。旧记录首次恢复采用有界分块，可能需要多个刷新周期；有明确自定义名称时不会被生成标题覆盖。
- **Codex CLI / 桌面端**：读取本地会话目录的当前名称，兼容 `state*.sqlite` 与旧版 `session_index.jsonl`。
- **Claude Cloud**：被动读取 Claude 已打开窗口的外层文档 ID 和标题，不激活或切换窗口、不遍历对话内容。只有 ID 精确匹配的会话才更新；未打开的纯云端会话要等客户端展示后才能同步。窗口不可访问或来源暂时缺失时保留最后确认的名称。

新名称单独持久化，较旧的读取结果不能覆盖较新的结果；改名不会改变订阅、已处理、运行状态和最近活动时间，也不会触发新通知。已排队的通知在发送时使用最新名称。云端标题同步不代表云端运行状态已接入。

### 订阅当前窗口对话

独立命令与 All Sessions 操作均会显示配置和订阅失败的具体原因。配置无法保存时，Raycast 保持打开，不创建订阅。

从目标 Agent 窗口唤出 Raycast，直接运行 **Subscribe to Current Conversation**，也可在 **Raycast Preferences → Extensions** 中为它单独设置全局快捷键。All Sessions 的 Actions 和 **⌘⇧↵** 继续复用同一逻辑。插件关闭 Raycast 后识别前台窗口，再读取会话，按以下信息匹配：

- **Claude / Codex 桌面端**：优先通过原生 Accessibility 读取前台窗口文档 URL 中的会话 ID。URL 不能标识会话时使用当前文档的唯一标题；原生读取失败时才降级到 System Events。只有唯一匹配才订阅；Claude 的标题匹配仅接受以 `- Claude Code` 结尾的页面。普通 Claude 聊天、主页、标题有歧义或缺少窗口信息时，不会按最近活动时间猜一个会话。
- **Terminal / iTerm2 / Ghostty 1.4**：读取选中标签页或焦点分屏的 tty。tmux 会同时匹配前台客户端 tty、服务器 socket 和 pane，避免订阅后台的其他会话。没有可靠 tty 或出现多个匹配时会提示无法识别。

Codex 额外保留原生窗口标题，避免 Electron 的通用页面标题覆盖实际会话名；支持外部 thread 链接以及本地、独立窗口和 hash 会话路由。按实际表结构读取本地 `state*.sqlite` 的会话名称，不固定数据库版本；不支持时退到 `session_index.jsonl`。实际窗口匹配成功后才纠正旧记录的 CLI/App 来源，同时保留 Hook 的实时状态。关闭 Raycast 后会短暂等待焦点恢复，不按最近活动时间猜测。

Claude 的本地 metadata 还用于把 `bridgeSessionIds` 关联到 `local_*` 和 CLI 会话 ID；兼容旧版字符串与新版数组，`session_*` / `cse_*` 的同后缀 ID 按同一映射处理。多个本地记录指向同一 ID 时拒绝匹配。纯云端 Code 页面没有本地记录时，也可按当前窗口的明确 `session_*` / `cse_*` ID 订阅并跳回；列表和菜单栏用云朵图标标识，详情说明目前没有待输入提醒。列表省略未知活动时间，不会用订阅时间冒充会话活动，也不会推断为运行中或已完成。

CLI 的「订阅当前窗口对话」需要先接入 Hook，并由 Hook 采集原会话的 tty / tmux 定位信息。仅扫描到的历史文件通常不含这些信息，可在「全部会话」中手动选择并订阅。

用户已实测确认 Codex 桌面当前窗口订阅与返回正确对话正常；其他验证范围见 [测试记录](../TESTING.zh-CN.md)。窗口信息和终端 tty 查询依赖 macOS 自动化/辅助功能权限；不支持相关接口或权限不足时，可以在「全部会话」中手动选择并订阅。

## 跳回

| 来源          | 跳回方式                                                                                                           | 兜底                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Claude 桌面端 | 将 CLI transcript ID 映射到桌面端 `local_*` ID，再打开 `claude://code/continue?session=<local_id>`                 | 打开 Claude 并复制会话 ID，提示需要手动定位 |
| Claude CLI    | 聚焦 tmux pane，或按 tty 匹配 Terminal / iTerm2 标签页、Ghostty 1.4 的终端分屏；旧版或不支持脚本的终端只能激活应用 | 在所选终端执行 `claude --resume <id>`       |
| Codex CLI     | 同上                                                                                                               | 新开终端执行 `codex resume <id>`            |
| Codex 桌面端  | `codex://threads/<threadId>`（有 `hostId` 时一并带上）                                                             | `codex://launch` 并把 ID 复制到剪贴板       |

Claude 桌面端的 `local_*` ID 和 CLI transcript UUID 不同，不能直接把 CLI UUID 放进桌面端的 continue 链接。本机已验证映射后能跳回对应的 Claude Code 对话。仅激活应用或复制 ID 是兜底行为，不代表已精确到达目标会话。

点击系统通知会打开 `raycast://…/inbox?context=…`，结合本地 Claude 桌面元数据补全会话信息后，默认直接跳回原会话；若在偏好中勾选了 **Notification Jump**，则先弹窗确认（↵ 跳回，Esc 取消）。若目标会话已不在本地数据库中，会提示 `Session not found`。在订阅列表里按 ↵ 同样直接跳回。点击通知跳回需要先安装 `terminal-notifier`（`brew install terminal-notifier`），未安装时通知仅用于查看，可从订阅列表跳回。

终端定位会校验 Agent 进程身份。重新连接 hooks 后，请触发新事件或启动新会话，以更新旧的终端定位信息。
