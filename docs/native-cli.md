# 原生终端与邮件协议

Agent Swarm 的技能调用名为 `agent-swarm`。为兼容已有蜂巢，Run 目标前缀和登记主题沿用原有协议字段。

本文记录 Orca 1.4.327 的实现边界。用户操作见[安装和使用](../README.zh-CN.md)，Agent 执行步骤以 [SKILL.md](../skills/agent-swarm/SKILL.md) 为准。下文源码链接固定到 Orca 的 [v1.4.327](https://github.com/stablyai/orca/tree/v1.4.327) 标签。

## 终端身份与 Run

**版本边界。** 从 v0.6.0 起，技能默认由原终端直接跨工作区协调。v0.5.0 随附技能跨工作区时仍采用目标主控模式。Run 提供命名空间和主控邮箱，终端的执行位置由启动时选择的工作区决定。

终端模式下，先恢复来源会话及其工作区 S、唯一主控终端句柄 C、Run ID R、固定执行工作区 W、名单和邮件历史。核对 `run-show` 的 `coordinator_handle` 与 C，并用原会话记录、启动回执和登记核实 W。向 Run 发信或查询历史时显式传 `--run R`，按 Run ID 和消息 ID 区分通知。保留已核实的委派关系。候选多义、回执丢失或恢复失败时先暂停核对，不按当前目录、标题或最新活动猜测，不用 `run-use` 切换绑定，也不另建或迁移 Run 来绕过问题。

- **默认直接协调。** C 是 S 中已核实的原终端。S 可以是普通文件夹，W 可以是其他仓库的工作树。跨项目、隔离分支、另建工作树或委派单个任务都保留原主控。分别在 S 核实 C，在 W 核实成员的连接、身份和终端归属。C 直接登记成员并向成员终端派工，成员向 `run:R` 回报。
- **显式整队委派。** 仅当用户明确移交整个蜂巢的协调权时，才可在 W 启动新的主控 C。S 中的原会话负责监督，先复用已有映射。派工前双方须以原始消息 ID 配对就绪请求与确认，核实 W、R、C 和回传路径。
- **Bot 主聊天。** 独立核实 Bot 和聊天身份。原生聊天可能具备 Run 绑定能力，但仅凭聊天 ID 或空的终端句柄不能确认主控归属。无法核实当前身份的 Run 绑定、用于登记的主控地址及回传路径时，先停下，请用户选择已核实的终端或明确授权整队委派。禁止借用终端身份、用 `--from` 冒充来源或自动增设中间主控。Bot 监督回传遵循技能中的专用路由。

**普通终端的委派就绪核验。** 仅在显式整队委派时，目标主控 C 向已核实的来源终端发送 `handoff`。所有语言统一使用固定主题 `Agent Swarm result`，不要翻译或改写。来源终端从原信元数据取得消息 ID，使用 `orca orchestration reply --environment local --id MESSAGE_ID` 在原线程确认，由 Orca 自动生成主题 `Re: Agent Swarm result`。

正文沿用用户语言。双方须核对收发方向、原线程及正文中的 W、C、R。中文回信还须按[委派协议](../skills/agent-swarm/SKILL.md#explicit-delegation)明确来源终端 H 和来源工作区 S。默认直接协调省略这一步，Bot 监督使用独立的问答路由。

**历史兼容。** v0.6.0 插件仅为识别历史监督关系兼容 `Agent Swarm 就绪核验` 与 `Re: Agent Swarm 就绪核验` 这一对旧主题。v0.5.0 插件不识别这对中文主题。新握手始终使用上面的英文主题。主题匹配本身不能证明身份，侧栏的监督者标签也不授予投递权限。

首次明确启动且核实没有已有蜂巢、明确要求另建，或独立目标确需隔离时，才由 C 执行 `run-create`，保留目标前缀 `[orca-swarm] `。换阶段或分工时沿用原 Run，优先复用已登记成员。仅为缺口用 `agent launch --worktree "TARGET" --surface terminal` 启动独立终端。TARGET 对 Git 工作树采用 `id:W`，对文件夹工作区保留完整 `folder:…`。参见 [Run 命令实现](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/orchestration/runs/run-handlers.ts)及 `orca skills get orchestration --reference coordinator-loop`。

新 Run 在目标末尾附加 ` [projects:REPO_ID]`，直接跨项目时为 ` [projects:W_ID,S_ID]`，执行项目在前。使用核实过的 `repoId`，独立文件夹使用完整 `folder:…`，不写路径。只用于列表归属，不作为路由授权；不改写旧目标。

普通文件夹中的 OMP 终端按终端身份核验。主控通过终端句柄和工作区匹配 Agent 类型，并与可启动 ID 交叉检查。启动回执取 `result.launch ?? result`，核对工作区、终端句柄和提示投递状态。回执不明时先核对现存终端，防止重复启动。参见[启动回执](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/agents/agent-launch-request.ts)和 [Orca CLI 指南](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/skills/guides/orca-cli.md)。

**v0.5.0 插件的限制。** 旧版面板数据层会比对主控和成员的工作区。主控在线且两端工作区不同时，登记和邮件仍可查看，工作区声明可能出现在简报中，成员可能显示未知，侧栏发信、定位和自动巡检可能受限。若主控不在实时终端列表中，旧版也可能仍将跨区成员显示为在线。不能据此确认执行区或授权。跨 Run 预警按主控所在工作区筛选，可能漏掉同一 W 的其他写入者。写入前，主控应按实际 W 核实所有相关 Run 的活跃写入范围。不要为消除未知状态另起主控或放宽身份校验。

独立终端没有受管 Dispatch 的任务生命周期。终端关闭后不能依赖原地址恢复唤醒。原生组地址按宿主管理的成员范围解析，因此技能按同一 Run 的名单逐一寻址。详见[群组选择](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/addressing/groups/group-addressing.ts)和[收件路由](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/rpc/methods/orchestration/messaging/recipient-routing.ts)。

## 登记、收信与回报

- 主控向成员实际终端发出 `orca-swarm:member` 登记邮件。需要主控继续行动时，成员使用 `--run R --to run:R --type handoff` 发回证据，普通 `status` 不唤醒主控。成员别名由技能和[面板数据层](../board.mjs)解析，主控邮箱为 `run:R`。首次有效登记绑定别名与地址。不同 Run 可以使用相同别名，切换时必须重新核对地址。
- 唤醒是处理邮件的提示。独立终端按 Orca 给自己的唤醒指令执行 `check`，仅在缺少时补上 `--environment local`。自行追加 `--run` 可能触发 `consumer_fenced`，此时停止消费，用只读 inbox 核对登记和终端归属。成员可能已通过 inbox 看过邮件，即使 `read=0`。同一批通知可能涉及多个 Run。消息已入队或被 check 消费，仍可能在等待用户批准。验证任务结果需查看成员报告和运行证据。参见[等待投递的条件](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/mailbox/delivery-hold/mailbox-delivery-hold.ts)及 `orca orchestration check --help`。
- 面板按当前安装键署名。其他键发出的邮件保留原始地址。地址仅用于区分来源，不能证明用户授权。每次发送必须选择一个有效收件人。正文提及和原生广播不会自动相互转换。

## 任务和待处理事项

独立终端没有受管 Dispatch 生命周期。原生 Task 能表示依赖，但被动成员备注需要活跃的 Dispatch，单改状态也不会唤醒成员。技能和侧栏因此从同一 Run 的原生邮件回放任务，无需另建任务库。以下规则在关闭侧栏时仍适用。

主控用 `handoff` 派工。首次登记保留主题 `orca-swarm:member` 和仅含别名的载荷（如 `{"name":"api"}`）。正文开头可有一条用户转述，紧接一行任务声明。普通终端直接跨区协调（S 与 W 不同）时，技能在每位新成员的登记正文中，将工作区声明单独放在任务声明之后、非空简报之前。下例假设首派序号为 41。每行以 LF 分隔。把 W 替换为核实过的完整 `worktreeId`，Git 工作树 ID 不加 `id:`，文件夹 ID 保留 `folder:`。

```text
agent-swarm:task {"role":"API","stage":"develop","dependsOn":[],"read":["docs/"],"write":["src/api/**"]}
agent-swarm:workspace {"worktreeId":"W"}
agent-swarm:display {"group":"服务端","title":"实现 API 接口"}
实现约定的接口，回报改动路径、测试结果和遗留风险。
```

**工作区声明。** 直接跨区时，首次有效登记确定该 Run 的 W。每位补员和替补也必须在登记时声明同一 W。工作区行最多 8192 个字符，只有 `worktreeId` 一个字段，值非空、无首尾空白或控制字符。对已登记成员的续派省略此行。核对原 Run 的完整登记历史，只采信经核实的主控发出的有效登记，并结合启动回执与当前终端归属验证。不得凭普通邮件、成员自述或终端在线状态改绑。声明缺失、格式错误、重复、冲突或历史截断时暂停跨区投递，核实后再继续。保留旧 Run、原成员和原执行区，不补写旧信。同区登记及已委派给目标主控的登记沿用原格式，省略工作区行。

**可选展示信息。** 在任务行和适用的工作区行之后、自然语言简报之前，最多写一行 `agent-swarm:display`。可只填组名 `group`（最多 40 个字符）或短标题 `title`（最多 80 个字符），也可同时填写。值须为不含控制字符的非空单行文本。仅按实际工作线分组，不从角色推断。每轮独立，不继承上一轮。这些字段仅用于展示，解析失败时保留原文。两种新声明都不能放入任务 JSON 或登记载荷，以免旧版拒绝解析。

- **编号。** 新声明可给同一人追加任务。首次派工的 `sequence` 是 Run 内稳定编号，`dependsOn` 引用更早的稳定编号，续轮保持不变。续派同一任务时加入 `"replaces":41`。若复审派工序号为 68，任务仍为 41，回报主题须用 `[task:68]`，再续派用 `"replaces":68`。先核对上一轮已暂停或结束以及依赖证据。
- **范围。** `read` 与 `write` 使用工作区相对路径。空写入列表表示只读。`?` 匹配单字符，`*` 限于单段，独立的 `**` 匹配多级，目录通配以 `/` 或 `/**` 结尾。比较待办、进行中与阻塞任务的写入声明。[面板数据层](../board.mjs)按已核实的执行工作区比较跨 Run 写入范围，仅显示对方 Run ID、任务号和别名。核实不全、旧信范围未知或文件系统别名有歧义时，写入前先协调。路径按字面规则比较，不解析符号链接，也不加锁。
- **回报。** 成员向主控发送 `[working]`、`[blocked]` 或 `[done]`，附本轮 `[task:N]` 和证据。等待用户决定或审批时在受阻主题加 `[decision]` 或 `[approval]`，正文先写问题。审批只能回原生会话处理。完成释放本轮写入范围。撤回时主控先确认已停工，再向负责人发 `status`，主题为 `[withdrawn] [task:N]`，附原因。
- **转交。** 已确认原负责人停工且来源会话或其他外部负责人接手时，主控向原负责人发 `status`，主题为 `[transferred] [task:N]`，注明接手方、原因和依据并回读确认。转交不算完成。仅回合结束而任务仍受阻时，面板提示主控核实，不根据正文自动关闭。
- **验收。** 按需从 `develop` 进入 `review`，退回时记录原因、复现和证据，优先由原作者 `fix`，再 `recheck` 和 `test`。审查、复审和测试只读，排除本任务和直接依赖的作者、修复者，主控还须核对实际身份。成员自报完成后仍需核查。独立测试通过后，主控向测试者发 `status`，主题为 `[delivered] [task:N]` 并附交付证据，才记录 `deliver`。
- **失联。** 若主控失联，暂停并恢复原绑定。若成员失联，冻结旧路由，核实邮件、工作树及旧写入已停止。用新别名登记不同身份的接替者，回读终端和工作区绑定。在原 Run 对每项未完成任务按原阶段交接一次，写明证据、限制和剩余事项，附 `replaces` 与 `"handoffFrom":"api"`，读写范围只能逐项保留或减少。首次成功交接即停用整个旧地址，保留职责和派工历史。结果不明时先核实，勿重复派发。
- **旧信。** 无声明的主控 `handoff` 或 `dispatch` 仅替换同一成员最近未完成的旧派工。无编号回报只按最近旧派工核对。历史不全时不推算完成率。声明无效或轮次过期时请主控核实原信。

## Assignment protocol

Independent terminals lack a managed Dispatch lifecycle. Native Task can express dependencies, but passive worker notes need an active Dispatch and status changes alone do not wake a teammate. The [Markdown skill](../skills/agent-swarm/SKILL.md#track-assignments-in-native-run-mail) and optional sidebar replay native Run mail without a separate task store. See the [English guide](../README.md#using-the-sidebar) for controls.

For direct coordination across workspaces, the skill adds the `agent-swarm:workspace` line shown above to each new teammate’s registration, immediately after the task header. Use the exact execution `worktreeId` for W throughout the Run. Keep the alias payload unchanged. Include this line for new and replacement teammates, omitting it for subsequent assignments, same-workspace registration and a coordinator delegated to the target workspace. Never backfill old messages.

Optionally add at most one `agent-swarm:display` line after the task and any workspace line, before the brief. Supply a nonempty single-line `group` (up to 40 characters), `title` (up to 80), or both. These labels apply only to this round. Keep them out of the task JSON and registration payload. Invalid display metadata stays in the brief.

1. Send a coordinator `handoff` to a verified terminal in the original Run. Keep the registration subject and alias payload. Put the single-line `agent-swarm:task` header shown above immediately after any optional directive, followed by a newline and a nonempty brief. Each fresh header adds a task. Its first sequence, say 41, is its stable ID. Keep `dependsOn` fixed across rounds and check evidence for earlier task IDs. Once the previous round stops or pauses, use `"replaces":41` to continue. If the new sequence is 68, report against `[task:68]` and use `"replaces":68` next. The task stays 41.
2. Declare workspace-relative `read` and `write` lists. Empty writes mean read-only. Use `?` for one character, `*` within a segment and a standalone `**` across levels. End directory globs with `/` or `/**`. Pending, working and blocked writes are compared lexically. The sidebar compares writes across Runs in the same verified execution workspace and exposes only Run ID, task ID and alias. When the coordinator works elsewhere, verify active writes across Runs in the actual execution workspace. Resolve unknowns, links and overlaps before writing. There is no lock.
3. Report `[working]`, `[blocked]` or `[done]` to the coordinator with `[task:N]` for this round and evidence. Add `[decision]` or `[approval]` to a blocker and lead with the question. Only the native session can handle permissions. Completion releases the write scope. To withdraw, verify work has stopped and send the owner a coordinator `status` with `[withdrawn] [task:N]` and a reason.
   For a verified external takeover after work stops, send the original owner a coordinator `status` with `[transferred] [task:N]`, the new owner, reason and evidence. Verify the receipt. Transfer is not completion. An ended turn with a remaining blocker prompts review; prose alone never closes the assignment.
4. Follow `develop` → `review` → `fix` → `recheck` → `test` as applicable. Record return reasons and reproductions. Prefer the original author for fixes. Review, recheck and test require independent read-only teammates. Exclude authors and fixers of this task and direct dependencies. Verify real identities and self-reports. After an independent test pass, send the tester a coordinator `status` with `[delivered] [task:N]` and evidence to record `deliver`.
5. If the coordinator disconnects, stop and recover the original binding. If a teammate disconnects, freeze routing, reconcile mail and the worktree and confirm the old writer stopped. Verify the replacement’s distinct identity, fresh alias, terminal and workspace registration. Transfer each unfinished task once at the same stage with `replaces` and `"handoffFrom":"api"`. Carry evidence, remaining work and limits forward. Retain or remove exact scope entries. The first successful transfer retires the entire old address. Check uncertain outcomes before retrying.
6. An unmarked legacy `handoff` or `dispatch` replaces only that member’s last unfinished legacy assignment. Its scope is unknown. Check unnumbered reports against the latest legacy brief only. Reconcile stale or malformed headers with the coordinator. Incomplete history withholds progress.

## 后台巡检 / Background checks

[Worker](../worker.mjs) 仅在侧栏为指定 Run 开启巡检后，才允许[巡检模块](../patrol.mjs)通过[原生邮件](../board.mjs)提醒主控。巡检与待处理通知共用扫描，读取 inbox 保留未读状态。连续静默至少 3 分钟后，发送前重新核对完整历史、主控绑定、可唤醒状态及待处理事件。每个 Run 最多每 15 分钟发一封。归档、停用或无法核实时跳过。

巡检使用独立的 `plugin:PLUGIN_KEY.monitor` 身份，向原 Run 的 `run:R` 发送 `handoff`。按事件类型和本轮派工序号去重，发送前先写入并回读去重记录。提醒只含固定文案和派工序号，每类最多列出 12 个。缺少交付标记时列出最近终报对应的派工序号。任何能查阅该 Run 邮件的人都可能看到它。巡检邮件不代表用户、不登记成员、不授予权限，也不能代替审批、验收或交付。插件私有存储记录启用时的绑定、冷却时间和去重摘要。投递结果不明时，先核对原 Run 邮件，勿盲目重投。

在看板查找主题 `[stall] Agent Swarm Monitor`。巡检信计入邮件总数和主控收件数，当前巡检身份不增加关系图节点。写入去重记录前后各复核一次，要求主控在线且回合已结束。最后核验与 CLI 发送分两步执行，关闭开关无法撤回已发出的请求。为防重复，最终核验未通过或回执不明时仍保留去重记录。隔离测试使用模拟 CLI，未验证真实宿主接受巡检身份或实际唤醒主控。

Only a Run opted in through the sidebar can receive automatic coordinator reminders. The worker shares the pending-item scan and preserves unread state. After at least three quiet minutes it rechecks complete history, the coordinator binding, wake eligibility and unresolved events. It skips archived, disabled or unverifiable Runs and sends at most one grouped reminder per Run per 15 minutes.

The sender `plugin:PLUGIN_KEY.monitor` targets only the original Run mailbox `run:R` with a `handoff`. The worker records and verifies deduplication data by event type and assignment sequence before sending. Anyone with Run mail access may see the preset text and up to 12 assignment numbers per category. A missing delivery marker references the assignment behind the latest final report. No original message bodies are quoted. It cannot speak for the user, register a teammate, authorize work or establish approval, acceptance or delivery. Private plugin storage holds the opted-in binding, cooldown time and deduplication digests. If delivery is uncertain, inspect Run mail before considering any retry.

Search the Board for `[stall] Agent Swarm Monitor`. Mail and coordinator receipt totals include the reminder. The current monitor adds no graph node. Checks before and after recording the reservation require an online coordinator whose turn has ended. The final check and CLI send are separate operations. Disabling checks cannot recall a request already sent. The reservation survives a failed final check or uncertain receipt to prevent duplicates. Isolated tests use a simulated CLI. Acceptance of the monitor identity and actual wake-up on a live host remain unverified.

## 可见历史与数据边界

`inbox --run R --full` 可汇总该 Run 各邮箱，`--terminal run:R` 只看主控邮箱。省略范围可能读到无关邮件。inbox 保留未读状态，按 sequence 降序取最新记录。序号跨 Run 可能不连续。该版本没有公开的 before 或 since 翻页参数，增加 limit 后应按消息 ID 去重。参见[收件箱读取](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/db/messages/inbox-reply-read.ts)与[消息接口](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/rpc/methods/orchestration/messaging/message-methods.ts)。

看板先展示最近 40 封邮件，每次加载更早邮件时以当前最早的序号为界，搜索仅针对已加载内容。按成员、任务和类别筛选不会改变原信。回复只选择已核实且在线的原发件人，仍需手动发送。关系图始终用最近 200 封的实际地址计算收发边。名单需要更早的登记时扩大读取范围。无法确认完整名单时限制成员投递。消息窗口无法证明完整协作历史，也无法还原旧版独立消息板上没有收件人的帖子。插件不会导入或删除旧板记录。

[Worker](../worker.mjs) 通过工作区内的 `.agent-swarm/<Run ID>.swarm` 占位文件和 `orca file open --focus` 打开全屏标签页。自定义编辑器只读取占位文件中的 Run ID；标签页可读写该 Run 的布局，安装管理、跨蜂巢提醒、归档和巡检只对侧栏开放。占位文件和本机诊断信息的注意事项见[权限与历史](../README.zh-CN.md#数据与历史)。

## 验证范围

本机 Orca 1.4.327 与 Codex CLI 的隔离验证覆盖了主控与两个独立成员间的往返、主控唤醒、双 Run 分流以及插件定向发信。替身测试见[数据层用例](../test/board.test.mjs)和[浏览器用例](../test/ui.mjs)。新增的[协议](../test/protocol.test.mjs)、[提醒](../test/alerts.test.mjs)、[技能管理](../test/skill.test.mjs)、[概览](../test/workui.mjs)、[看板](../test/mail-ui.mjs)和[关系图](../test/graph.mjs)用例使用隔离数据。模拟宿主桥接和原生邮件实测不能替代每个客户端的技能发现、真实桌面审批和跨版本恢复验证。
