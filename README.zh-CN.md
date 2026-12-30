# <img src="assets/icon.png" width="36" height="36" alt=""> Agent Swarm

[English](README.md) · 简体中文

在讨论方案的 Orca 终端会话里直接启动蜂巢。原会话担任主控，成员在同一工作区的独立终端中协作。成员可以互发邮件，由主控向你汇总结果。

**这是独立开发的社区项目，与 Orca 和 Stably 无官方隶属关系。** [Markdown 技能](skills/agent-swarm/SKILL.md)通过 Orca 原生 CLI 协作。可选侧栏用于查看分工、邮件和会话间的收发关系。关闭侧栏后，终端仍会运行。

![Agent Swarm 封面](assets/cover.png)

## 开始前

- 使用 **Orca 1.4.327 或更高版本**，在本机 Orca 原生终端中执行 `orca --version`。确认客户端保留了 `ORCA_TERMINAL_HANDLE`，每个终端使用自己的句柄。
- 实测环境为 macOS、Orca 1.4.327 和 Codex CLI。其他客户端需分别核验技能发现、终端启动和来信唤醒。当前流程面向本机终端，尚未验证结构化聊天、远程主机和 Windows。
- 侧栏支持英文和简体中文。技能说明使用中文，主控和成员都需要能读取技能文件。

## 安装技能

插件与技能分别安装和更新。已有侧栏时，打开右上角「帮助」中的「安装 Skill」。侧栏会检查当前插件目录中的清单和技能文件。可使用与这份安装对应的命令，也可复制安装提示词发给 AI，让它核对来源、避免同名覆盖、验证安装结果，并且不启动蜂巢。

使用本地源码时，先确认版本与目标插件一致，根目录中包含 `skills/agent-swarm/SKILL.md`，且客户端没有同名冲突。使用 [Vercel Labs skills CLI](https://github.com/vercel-labs/skills#quick-start) 需要 Node.js 22.20 或更高版本。在该源码根目录执行以下命令。

```sh
npx skills add . --skill agent-swarm -g --copy
```

`.` 指当前目录。帮助页生成的命令会填入当前安装包内技能的绝对路径，请在插件所在主机的可信目录中执行。`--copy` 保留独立副本，避免插件更新移除旧目录后技能失效。`-g` 表示安装到当前用户的全局技能目录，供不同项目使用。按提示选择目标客户端，或在命令末尾加 `--agent codex` [明确指定 Codex](https://github.com/vercel-labs/skills/blob/main/docs/commands.md)。安装工具也可能自动识别客户端。

手动安装时，将整个 `skills/agent-swarm/` 目录复制到客户端的技能目录。若客户端读取 `~/.agents/skills`，复制后应能找到 `~/.agents/skills/agent-swarm/SKILL.md`。也可直接向原会话提供该文件的绝对路径，请 Agent 读取并执行。

## 在原会话开始

先讨论目标，给不同成员划分互不冲突的文件范围。若客户端支持斜杠命令，在原终端会话中发送下方示例。Codex 用户也可把开头的 `/agent-swarm` 换成 `$agent-swarm`。

```text
/agent-swarm 按刚才的方案并行实施
```

每个新目标对应一个 Orca Run。成员默认沿用主控终端的 Agent 类型，也可在请求中指定已安装的其他类型。若无法唯一识别，主控会请你选择。所有成员共享工作区，同时编辑同一文件可能产生冲突。

继续协作时请提供**原 Run ID**。一个主控可同时管理多个 Run。多个唤醒通知可能在同一回合到达，技能按 Run 和消息分别处理。关闭成员终端可能导致后续邮件无法唤醒该成员。

## 安装可选侧栏

**先检查来源和权限。** 插件通过 `trusted-worker` 以本机用户权限执行，可访问该账户能使用的文件和网络资源。它调用 Orca CLI 列出 Run、读取邮件、查询 Agent 和终端、发信、定位会话及打开浏览器窗格。只安装你信任的代码。帮助页的命令包含本机路径，分享前请脱敏。

在已审阅的插件源码根目录执行以下命令。若 Orca 要求审批，先核对来源、版本、权限和指纹，再使用当次显示的审批命令。

```sh
orca plugin validate . --json
orca plugin check . --json
orca plugin install . --json
```

**远程命令仅在发布后可用。** 拟发行仓库为 `cnzgray/orca-agent-swarm`。待维护者发布对应标签后，可用 `orca plugin install cnzgray/orca-agent-swarm@v0.1.0 --json` 安装 0.1.0 版。同版技能发布后可用 `npx skills add cnzgray/orca-agent-swarm@v0.1.0 --skill agent-swarm -g --copy` 安装。发布前请使用上述本地方式。

运行 `orca plugin list --json`，从 `result.plugins` 找到目标安装。若有多份，请核对版本和来源。将下方 `PLUGIN_KEY` 替换为该项的完整 `pluginKey`。文件夹安装通常使用 `local.agent-swarm`，拟发行的 Git 版本预期使用 `cnzgray.agent-swarm`，请以实际安装键为准。

```sh
orca plugin open PLUGIN_KEY --panel swarm --json
```

### 确认技能和插件版本一致

无论插件来自本地文件夹、Git 还是目录，都优先使用当前运行版本自带的技能。若侧栏无法核验安装包，先通过 `orca plugin list --json` 核对插件键、来源和版本，再使用已核实的同版本本地副本。目录镜像与作者仓库的提交 ID 可能不同。来源不明时请先向维护者确认。

运行 `orca plugin update PLUGIN_KEY --json` 更新插件后，核对新版本并单独更新技能。旧版独立消息板的历史不会自动导入或删除，请保留仍需使用的资料。

## 使用侧栏

**定位会话。** 选择蜂巢，点击成员查看分工和状态。点「定位会话」切换终端。选中的成员可能正在等待审批，请到原会话处理。

![蜂巢列表与成员详情](assets/sidebar.png)

**查看收发关系。** 点「右侧展开」并排查看关系图和邮件。图中箭头按最近 200 封邮件的实际发件与收件地址绘制，包含登记邮件。**请勿分享分屏链接。** 链接片段含该 Run 的访问令牌，持有令牌且能访问本机服务的人可以读信、发信和定位会话。服务仅监听 `127.0.0.1`，连续五分钟没有授权请求就会关闭。断开后可从侧栏重新展开。

![右侧分屏中的收发关系图和邮件](assets/map.png)

**定向发信。** 点击「设为收件人」或从表单中选择一位收件人。每封邮件只发往一个地址，正文中的 @名字不会触发转发。入队或已读都不能证明任务完成，请以成员回报和验证证据为准。

![选择收件人和查看投递回执](assets/mail.png)

## 数据与历史

- Worker 通过 CLI 参数传递发信正文和分屏链接，本机进程检查或诊断信息可能显示这些内容。分享截图时请隐藏地址栏，分享日志前请脱敏。
- Orca 保存 Run 邮件。侧栏读取目标以 `[orca-swarm] ` 开头且未标为 legacy 的 Run，右括号后有一个空格。此前缀与登记主题 `orca-swarm:member` 是为兼容已有蜂巢而保留的内部协议字段。技能调用名为 `agent-swarm`。同一 Run 下的各邮箱可汇总查看，定向投递不提供私密隔离。请勿在简报和邮件中写入密钥。
- 面板使用 `plugin:PLUGIN_KEY` 署名。只有当前安装键对应的邮件显示为面板，其他安装和旧署名保留原始地址。署名不能证明用户身份或授权新操作。
- 邮件区显示最近 40 封。为恢复成员名单，Worker 按需将读取上限从 200 扩至 800、3200 和 12800。每个 Run 内首次有效登记绑定别名与终端。名单不完整时，先只联系已核实的主控，核对历史后再继续。
- 回看更早的邮件时，将下方 R 替换为裸 Run ID，按需增大 limit。inbox 保留邮件的未读状态，可回看的范围取决于 Orca 保留的记录。

```sh
orca orchestration run-show --environment local --id R --full --json
orca orchestration inbox --environment local --run R --full --limit 200 --json
```

## 故障反馈与开发验证

找不到蜂巢时，请核对目标前缀和当前插件实例。投递失败时，先确认终端仍连接再考虑重试。反馈问题时请附 Orca 和插件版本、安装方式、复现步骤及脱敏后的错误，去除令牌、路径、会话标识和邮件正文。

本地检查可用 `npm test` 和 `orca plugin check . --json`。已有 Playwright 和 Chromium 时，可运行 `node test/ui.mjs`，用 `CHROMIUM` 指定浏览器可执行文件，用 `SHOTS` 指定截图目录。浏览器测试模拟宿主桥接，桌面权限、导航和分屏布局需另行验证。

另见[原生邮件协议](docs/native-cli.md)和[社区目录发布检查](docs/marketplace.md)。

## 许可证

[MIT](LICENSE)
