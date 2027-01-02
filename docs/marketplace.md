# 社区目录发布检查

Agent Swarm 拟从 `cnzgray/orca-agent-swarm` 发行，插件 ID 和技能名均为 `agent-swarm`，侧栏显示为 Swarm。本文不表示插件已发布、已被收录或获得官方审核。实际安装步骤见[用户指南](../README.zh-CN.md)。

## 选择分发方式

[官方目录贡献规则](https://github.com/stablyai/orca-plugins/blob/main/CONTRIBUTING.md)说明了第三方插件的收录边界。[社区目录](https://github.com/stablyai/orca-community-plugins#readme)自动发现和检查符合要求的仓库，无需向目录仓库提交插件 PR。用户或组织可以禁用目录。Git、文件夹和[自建目录](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/plugins/publish.mdx)可单独分发，直接安装成功不代表社区已收录。

## 发布前检查

以[收录页](https://orca.dev/plugins/add)、[收录政策](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-listing-policy.md)和[清单参考](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md)为准。正式发布前复核当时的规则。

1. 核实发布者和项目归属。使用维护者控制的公开、未归档、非 fork 原始仓库。确认名称、完整插件键和视觉素材不会造成官方背书的误解。保留独立社区项目声明。
2. 对照[根清单](../orca-plugin.json)和 [MIT 许可证](../LICENSE)，核对版本、最低宿主版本、执行类型、入口、素材路径和分发文件。清单参考将 publisher 标为弃用，适用版本可由安装来源确定发布者。勿把文件夹安装键当作社区发布者。
3. 检查整个发布快照，包括测试、技能、文档和图片。排除密钥、个人路径、终端标识、私信、访问令牌、可执行二进制、原生模块、压缩包和符号链接。检查免费使用、无追踪、源码可审查及内容合规要求。截图用演示数据，核对替代文字、分辨率、各文件和总大小。
4. 在可信环境运行 `npm test`、`orca plugin validate . --json`、`orca plugin inspect . --json` 和 `orca plugin check . --json`。浏览器验证覆盖窄屏、亮暗、收件人和错误恢复。另在获准的环境核对真实安装、审批、更新、终端定位与全屏标签页。当前 CLI 校验通过不能保证目录审核通过。

## 安装身份与技能来源

[目录身份规则](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-catalog.md)和[插件列表投影](https://github.com/stablyai/orca/blob/v1.4.327/src/main/plugins/discovery/plugin-list-projection.ts)解释完整键和来源字段。运行 `orca plugin list --json`，核对目标实例的 pluginKey、version 和 source。多份安装并存时，按完整键选择操作对象。

- [数据层](../board.mjs)从运行包位置与清单确定安装身份。按完整键署名发信，只有匹配该键的地址显示为「你」。其他安装和历史署名保留原地址，不能作为用户身份或授权凭证。
- [Worker](../worker.mjs)核对运行包中的清单和技能文件，侧栏据此提供同版本安装来源。逐路径确认安装、更新或移除，全屏标签页不提供技能管理。复验批量更新按共享目标去重、部分失败反馈、移除前重新核对指纹和 OMP 原生副本保护。验证未受管目录、用户修改和符号链接不会被覆盖。若无法验证，保留手动安装与 AI 核验路径。Git 来源应核对实际提交，目录来源需区分作者仓库与[社区镜像](https://github.com/stablyai/orca-community-mirror)的提交。升级插件后单独核验技能。
- 复验文件夹、Git 和目录安装，包含并存、历史邮件展示、来源缺失及升级后旧路径失效。安装审批时核对当次指纹和实际权限，包括保存归档、提醒摘要及布局的 `storage:own` 和发送合并提醒的 `notifications:show`。`trusted-worker` 以本机用户权限运行，即使 capabilities 为空也需要审阅。详见[插件编写指南](https://github.com/stablyai/orca/blob/v1.4.327/src/cli/skills/guides/orca-plugin-authoring.md)。

## 获准发布之后

为经过核验的提交创建与清单版本一致的 `vX.Y.Z` 标签，并为仓库添加 `orca-plugin` topic。在收录页核对发布者、来源、权限、版本和目录状态。目录更新时间以实际结果为准。

依照[社区公开记录规则](https://github.com/stablyai/orca-community-plugins#public-record)，已收录版本绑定首次记录的提交和内容哈希。修复或回退都应发布新版本，保留原标签。仓库改名、转移或撤回时应核对维护者要求。
