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

每封主控给已登记成员的有效派工信（含首次登记）以原生 `sequence` 标识该 Run 中的一项任务。每名成员同一时间处理一项派工。已报完成的任务保留在进度中，未完任务被替换时只保留历史。向主控回报使用 `[done] [task:N]` 或 `[blocked] [task:N]`，N 是派工邮件序号。待用户决定或审批时，在受阻主题中分别加 `[decision]` 或 `[approval]`，正文先写具体问题。编号不匹配的迟到回报不更新当前任务；旧版无编号回报仍按时间归入该成员当时的派工。审批须回原会话核对。

## 可见历史与数据边界

`inbox --run R --full` 可汇总该 Run 各邮箱，`--terminal run:R` 只看主控邮箱。省略范围可能读到无关邮件。inbox 保留未读状态，按 sequence 降序取最新记录。序号跨 Run 可能不连续。该版本没有公开的 before 或 since 翻页参数，增加 limit 后应按消息 ID 去重。参见[收件箱读取](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/orchestration/db/messages/inbox-reply-read.ts)与[消息接口](https://github.com/stablyai/orca/blob/v1.4.327/src/main/runtime/rpc/methods/orchestration/messaging/message-methods.ts)。

看板先展示最近 40 封邮件，每次加载更早邮件时以当前最早的序号为界，搜索仅针对已加载内容。关系图始终用最近 200 封的实际地址计算收发边。名单需要更早的登记时扩大读取范围。无法确认完整名单时限制成员投递。消息窗口无法证明完整协作历史，也无法还原旧版独立消息板上没有收件人的帖子。插件不会导入或删除旧板记录。

[Worker](../worker.mjs) 为右侧分屏提供单个 Run 的临时回环服务。读取安装来源只对侧栏开放。分屏令牌、CLI 参数和本机诊断信息的注意事项见[权限与历史](../README.zh-CN.md#数据与历史)。

## 验证范围

本机 Orca 1.4.327 与 Codex CLI 的隔离验证覆盖了主控与两个独立成员间的往返、主控唤醒、双 Run 分流以及插件定向发信。替身测试见[数据层用例](../test/board.test.mjs)和[浏览器用例](../test/ui.mjs)。模拟宿主桥接和原生邮件实测不能替代每个客户端的技能发现、真实桌面审批和跨版本恢复验证。
