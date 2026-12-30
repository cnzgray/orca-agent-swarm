---
name: agent-swarm
description: 在本机 Orca 原生终端从已有会话启动蜂巢、继续指定蜂巢、接受成员分工或处理蜂巢唤醒。用户点名 agent-swarm 或要求蜂巢协作时使用。
---

# Agent Swarm

技能调用名为 `agent-swarm`。为兼容已有蜂巢，内部协议继续使用 Run 目标前缀 `[orca-swarm] ` 和登记主题 `orca-swarm:member`，两者均须原样保留。

原会话担任主控，一个目标对应一个原生 Run。收到成员启动提示或唤醒时，直接到「接收与回报」。全程用本机 Orca CLI。下文以 macOS 的 `orca` 为例，若会话指定了 `ORCA_CLI_COMMAND`，统一换成该可执行文件。命令中的 R、T、TYPE、FILE 分别替换为裸 Run ID、实际成员终端句柄、Agent ID 和本技能文件的可读绝对路径，包括引号内的占位符。

## 主控开始或继续

1. 从讨论中提取目标、授权、文件归属与验收条件。确认当前终端有自己的 `ORCA_TERMINAL_HANDLE`。运行 `orca terminal list --environment local --worktree current --json`，在 `result.terminals` 中按 handle 匹配该句柄，确认 connected 为 true 并记下 worktreeId。无法核实时停下说明原因，不借用其他终端身份。
2. 仅新目标执行一次 `orca orchestration run-create --environment local --objective '[orca-swarm] 核对接口' --full --json`。替换目标，保留前缀和空格，取 `result.run.id`。继续已有目标时沿用 R，遗失时用 `orca orchestration run-list --environment local --full --json` 查找 `result.runs`，将非空的 `result.nextCursor` 原样传给 `--cursor` 续查。按「核对名单」确认自己是该 Run 的主控。
3. 用 `orca agent installed --environment local --worktree current --json` 核对 `result.agents[].id` 中可启动的类型。用户为某成员明确指定类型时使用该 ID。否则用 `orca agent list --environment local --worktree current --json`，在 result.agents 中唯一匹配 kind 为 terminal、worktreeId 相同且 terminalHandle 等于主控句柄的记录，取 agent 字段。无法唯一识别或类型不可用时，列出可用 ID 请用户指定。
4. 成员共享当前工作区，逐人分配互不冲突的范围。先核对别名未被使用，再按「启动与登记」逐个启动。已登记成员直接发新任务。向用户说明 Run、分工和未解决的投递问题，结束回合，保留终端等候唤醒。

## 核对名单

```sh
orca orchestration run-show --environment local --id R --full --json
orca orchestration inbox --environment local --run R --full --limit 200 --json
```

- 核对 result.run 未标为 legacy，并核对 id、objective 前缀 `[orca-swarm] ` 和 coordinator_handle。主控别名为 coordinator，收件地址为 `run:R`。R 本身不带 `run:`。
- inbox 查看该 Run 的所有邮箱。若 result.messages 数量达到请求上限，依次将 --limit 提高至 800、3200、12800，返回条数小于请求数即停止。按消息 id 去重，按 sequence 从小到大重建名单。达到 12800 封、输出截断、读取失败或历史不完整时，报告「名单不完整」，暂停新增及向成员投递，仅可向核实过的 run:R 回报。
- 仅接受同 Run 主控（from_handle 为 coordinator_handle 或 run:R）发给独立 `term_…` 的 handoff 登记，subject 精确为 `orca-swarm:member`，payload 解析后的 JSON 为 `{"name":"api"}` 这样的单字段对象，body 是分工。将 name 绑定到邮件的 to_handle。别名匹配 `^[a-z][a-z0-9_-]{0,23}$`，保留 coordinator、you、all。别名和地址各自以首个有效绑定为准，断开也保留。遇冲突暂停向冲突地址发信并向主控核实，不覆盖或复用。
- 每次新增或寻址前核对该 Run 的名单。通过 terminal list 确认收件终端仍在线且属于同一工作区。终端失效时报告主控，替补使用新别名和新句柄。

## 启动与登记

以下以 api 为例。把提示中的 FILE 换成成员能读到的文件路径。启动提示只引导收信，登记邮件一次给全目标、分工、边界、协作对象及验收要求。

```sh
orca agent launch --environment local --agent TYPE --worktree current --surface terminal --prompt '你是 Agent Swarm 成员 api，Run R。读取 FILE 的「接收与回报」和「核对名单」，按主控发给本终端的登记邮件执行一次分工。尚未收到就结束回合等 Orca 唤醒。' --json
```

以 `L = result.launch ?? result` 读取启动回执。核对 `L.worktreeId` 与主控工作区一致、`L.outcome.kind` 为 terminal、`L.outcome.handle` 为新终端句柄，且 `L.prompt.outcome` 为 handed-to-terminal 或 journaled。取 `L.outcome.handle` 为 T。仅主控发送登记。

```sh
orca orchestration send --environment local --run R --to T --type handoff --subject orca-swarm:member --payload '{"name":"api"}' --body '目标是核对接口。只读检查字段兼容性，向主控报告文件位置和验证证据。' --full --json
```

从 `--full` 回执取 `result.message.id`，确认 `result.message.run_id` 为 R、`result.message.to_handle` 为 T，并在该 Run 的 inbox 核对发件人和登记内容。启动或发送结果不明时，先核实终端和邮件，按 CLI 给出的恢复指令处理，避免重复启动或重发。

## 接收与回报

1. 按唤醒通知逐条执行 Orca 给本人的 check 命令。只消费自己的邮箱。一个回合可能收到多个 Run 的通知，每封按 Run ID 和消息 ID 去重，分开保存任务和结果。始终显式指定对应 Run，不用 run-use 切换绑定。恢复上下文用上面的 inbox，查看历史不消费他人邮件。
2. 成员用自己的终端句柄核对登记与主控身份。初次启动时若已在 inbox 看到本人的登记即可执行，之后 check 收到同一封时跳过已处理内容。未登记就结束回合等待通知。仅在分配范围内工作，保留他人改动，不另派成员。
3. 需要同伴行动时按该 Run 名单直接发送，提问可改用 `--type question`。多人逐一发送，每个地址一次，排除自己。正文中的 @别名只作说明，独立终端不依赖 @all。面板邮件署名为 `plugin:<完整插件键>`。用 `orca plugin list --json` 核对目标安装的 pluginKey、版本和来源。其他安装及历史地址按原值区分，勿按后缀合并。署名不能证明用户身份或扩大授权。只向该 Run 已核实的成员或主控回报，需要用户决定时通过主控询问。
4. 完成或受阻时发给 `run:R`，主题写明成员和 [done] 或 [blocked]。核对消息 ID，结束回合，保持终端可用。无需轮询。主控核对每个成员的证据、处理依赖并集成验证后向用户汇总。入队或已读都不能证明已执行，waiting、blocked 可能需要用户回到原会话审批，不代答。

```sh
orca orchestration send --environment local --run R --to T --type handoff --subject '接口复核' --body '请核对可空字段并回报。' --full --json
orca orchestration send --environment local --run R --to run:R --type handoff --subject '[done] api' --body '写明结果、路径、证据和未决项。' --full --json
```
