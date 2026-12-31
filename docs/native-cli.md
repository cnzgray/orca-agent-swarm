# 原生终端与邮件协议

Agent Swarm 的技能调用名为 `agent-swarm`。为兼容已有蜂巢，Run 目标前缀和登记主题沿用原有协议字段。

本文记录 Orca 1.4.327 的实现边界。用户操作见[安装和使用](../README.zh-CN.md)，Agent 执行步骤以 [SKILL.md](../skills/agent-swarm/SKILL.md) 为准。下文源码链接固定到 Orca 的 [v1.4.327](https://github.com/stablyai/orca/tree/v1.4.327) 标签。

## 终端身份与 Run

先核对当前会话的原 Run、主控句柄、目标工作区和登记历史。跨工作区时，源终端或 Bot 主聊天根据已验证的映射联系目标主控。向 Run 内发信和查询历史时显式传入原 Run ID，避免默认操作指向最新 Run，也避免 `run-use` 改变其他绑定。候选多义或恢复失败时先核实并询问，不能据此新建或迁移 Run。

首次明确启动且核实没有已有蜂巢、明确要求另建，或独立目标确需隔离时，才由已核实的目标主控执行 `run-create`。目标前缀保留 `[orca-swarm] `。Run 提供主控邮箱和命名空间。完成回报保留成员身份。换阶段或分工时优先复用原班成员，核对名单后仅为缺口用 `agent launch --worktree "TARGET" --surface terminal` 启动独立终端。参见 [Run 命令实现](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/orchestration/runs/run-handlers.ts)及 `orca skills get orchestration --reference coordinator-loop`。

主控通过终端句柄和工作区匹配 Agent 类型，并与可启动 ID 交叉检查。启动回执取 `result.launch ?? result`，核对工作区、终端句柄和提示投递状态。回执不明时先核对现存终端，防止重复启动。参见[启动回执](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/agents/agent-launch-request.ts)和 [Orca CLI 指南](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/skills/guides/orca-cli.md)。

独立终端没有受管 Dispatch 的任务生命周期。终端关闭后不能依赖原地址恢复唤醒。原生组地址按宿主管理的成员范围解析，因此技能按同一 Run 的名单逐一寻址。详见[群组选择](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/addressing/groups/group-addressing.ts)和[收件路由](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/rpc/methods/orchestration/messaging/recipient-routing.ts)。

## 登记、收信与回报

- 主控向成员实际终端发出 `orca-swarm:member` 登记邮件。成员别名由技能和[面板数据层](../board.mjs)解析，主控邮箱为 `run:R`。首次有效登记绑定别名与地址。不同 Run 可以使用相同别名，切换时必须重新核对地址。
- 唤醒是处理邮件的提示。独立终端按 Orca 给自己的唤醒指令执行 `check`，仅在缺少时补上 `--environment local`。自行追加 `--run` 可能触发 `consumer_fenced`，此时停止消费，用只读 inbox 核对登记和终端归属。成员可能已通过 inbox 看过邮件，即使 `read=0`。同一批通知可能涉及多个 Run。消息已入队或被 check 消费，仍可能在等待用户批准。验证任务结果需查看成员报告和运行证据。参见[等待投递的条件](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/mailbox/delivery-hold/mailbox-delivery-hold.ts)及 `orca orchestration check --help`。
- 面板按当前安装键署名。其他键发出的邮件保留原始地址。地址仅用于区分来源，不能证明用户授权。每次发送必须选择一个有效收件人。正文提及和原生广播不会自动相互转换。

## 任务和待处理事项

独立终端没有受管 Dispatch 生命周期。原生 Task 能表示依赖，但被动成员备注需要活跃的 Dispatch，单改状态也不会唤醒成员。技能和侧栏因此从同一 Run 的原生邮件回放任务，无需另建任务库。以下规则在关闭侧栏时仍适用。

主控用 `handoff` 派工，首次登记仍用原主题和别名载荷。正文开头可有一条用户转述，紧接一行任务声明、换行和非空简报。下例假设首封派工序号为 41。

```text
agent-swarm:task {"role":"API","stage":"develop","dependsOn":[],"read":["docs/"],"write":["src/api/**"]}
实现约定的接口，回报改动路径、测试结果和遗留风险。
```

- **编号。** 新声明可给同一人追加任务。首次派工的 `sequence` 是 Run 内稳定编号，`dependsOn` 引用更早的稳定编号，续轮保持不变。续派同一任务时加入 `"replaces":41`。若复审派工序号为 68，任务仍为 41，回报主题须用 `[task:68]`，再续派用 `"replaces":68`。先核对上一轮已暂停或结束以及依赖证据。
- **范围。** `read` 与 `write` 使用工作区相对路径。空写入列表表示只读。`?` 匹配单字符，`*` 限于单段，独立的 `**` 匹配多级，目录通配以 `/` 或 `/**` 结尾。比较待办、进行中与阻塞任务的写入声明。跨 Run 须核实双方主控和写入者同属一个工作区，仅显示对方 Run ID、任务号和别名。核实不全、旧信范围未知或文件系统别名有歧义时，写入前先协调。路径按字面规则比较，不解析符号链接，也不加锁。
- **回报。** 成员向主控发送 `[working]`、`[blocked]` 或 `[done]`，附本轮 `[task:N]` 和证据。等待用户决定或审批时在受阻主题加 `[decision]` 或 `[approval]`，正文先写问题。审批只能回原生会话处理。完成释放本轮写入范围。撤回时主控先确认已停工，再向负责人发 `status`，主题为 `[withdrawn] [task:N]`，附原因。
- **转交。** 已确认原负责人停工且来源会话或其他外部负责人接手时，主控向原负责人发 `status`，主题为 `[transferred] [task:N]`，注明接手方、原因和依据并回读确认。转交不算完成。仅回合结束而任务仍受阻时，面板提示主控核实，不根据正文自动关闭。
- **验收。** 按需从 `develop` 进入 `review`，退回时记录原因、复现和证据，优先由原作者 `fix`，再 `recheck` 和 `test`。审查、复审和测试只读，排除本任务和直接依赖的作者、修复者，主控还须核对实际身份。成员自报完成后仍需核查。独立测试通过后，主控向测试者发 `status`，主题为 `[delivered] [task:N]` 并附交付证据，才记录 `deliver`。
- **失联。** 冻结旧路由，核实邮件、工作树及旧写入已停止。用新别名登记不同身份的接替者，回读终端和工作区绑定。在原 Run 对每项未完成任务按原阶段交接一次，写明证据、限制和剩余事项，附 `replaces` 与 `"handoffFrom":"api"`，读写范围只能逐项保留或减少。首次成功交接即停用整个旧地址，保留职责和派工历史。结果不明时先核实，勿重复派发。
- **旧信。** 无声明的主控 `handoff` 或 `dispatch` 仅替换同一成员最近未完成的旧派工。无编号回报只按最近旧派工核对。历史不全时不推算完成率。声明无效或轮次过期时请主控核实原信。

## Assignment protocol

Independent terminals lack a managed Dispatch lifecycle. Native Task can express dependencies, but passive worker notes need an active Dispatch and status changes alone do not wake a teammate. The [Markdown skill](../skills/agent-swarm/SKILL.md#track-assignments-in-native-run-mail) and optional sidebar replay native Run mail without a separate task store. See the [English guide](../README.md#using-the-sidebar) for controls.

1. Send a coordinator `handoff` to a verified terminal in the original Run. Keep the registration subject and alias payload. Put the single-line `agent-swarm:task` header shown above immediately after any optional directive, followed by a newline and a nonempty brief. Each fresh header adds a task. Its first sequence, say 41, is its stable ID. Keep `dependsOn` fixed across rounds and check evidence for earlier task IDs. Once the previous round stops or pauses, use `"replaces":41` to continue. If the new sequence is 68, report against `[task:68]` and use `"replaces":68` next. The task stays 41.
2. Declare workspace-relative `read` and `write` lists. Empty writes mean read-only. Use `?` for one character, `*` within a segment and a standalone `**` across levels. End directory globs with `/` or `/**`. Pending, working and blocked writes are compared lexically. Cross-Run warnings require verified coordinators and writers in the same workspace and expose only Run ID, task ID and alias. Resolve unknowns, links and overlaps before writing. There is no lock.
3. Report `[working]`, `[blocked]` or `[done]` to the coordinator with `[task:N]` for this round and evidence. Add `[decision]` or `[approval]` to a blocker and lead with the question. Only the native session can handle permissions. Completion releases the write scope. To withdraw, verify work has stopped and send the owner a coordinator `status` with `[withdrawn] [task:N]` and a reason.
   For a verified external takeover after work stops, send the original owner a coordinator `status` with `[transferred] [task:N]`, the new owner, reason and evidence. Verify the receipt. Transfer is not completion. An ended turn with a remaining blocker prompts review; prose alone never closes the assignment.
4. Follow `develop` → `review` → `fix` → `recheck` → `test` as applicable. Record return reasons and reproductions. Prefer the original author for fixes. Review, recheck and test require independent read-only teammates. Exclude authors and fixers of this task and direct dependencies. Verify real identities and self-reports. After an independent test pass, send the tester a coordinator `status` with `[delivered] [task:N]` and evidence to record `deliver`.
5. On disconnect, freeze routing, reconcile mail and the worktree and confirm the old writer stopped. Verify the replacement’s distinct identity, fresh alias, terminal and workspace registration. Transfer each unfinished task once at the same stage with `replaces` and `"handoffFrom":"api"`. Carry evidence, remaining work and limits forward. Retain or remove exact scope entries. The first successful transfer retires the entire old address. Check uncertain outcomes before retrying.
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

[Worker](../worker.mjs) 为右侧分屏提供单个 Run 的临时回环服务。分屏可读写该 Run 的布局，安装管理和跨蜂巢提醒只对侧栏开放。分屏令牌、CLI 参数和本机诊断信息的注意事项见[权限与历史](../README.zh-CN.md#数据与历史)。

## 验证范围

本机 Orca 1.4.327 与 Codex CLI 的隔离验证覆盖了主控与两个独立成员间的往返、主控唤醒、双 Run 分流以及插件定向发信。替身测试见[数据层用例](../test/board.test.mjs)和[浏览器用例](../test/ui.mjs)。新增的[协议](../test/protocol.test.mjs)、[提醒](../test/alerts.test.mjs)、[技能管理](../test/skill.test.mjs)、[概览](../test/workui.mjs)、[看板](../test/mail-ui.mjs)和[关系图](../test/graph.mjs)用例使用隔离数据。模拟宿主桥接和原生邮件实测不能替代每个客户端的技能发现、真实桌面审批和跨版本恢复验证。
