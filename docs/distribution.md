# Local setup and recovery

For the **Mac desktop app**, see the [quick start](../README.md#quick-start). It includes Node.js and Python. Use the toolbar to open a project or install the Codex plugin. Closing the window stops the local server. Keep the service on loopback on a trusted, single-user Mac. Other processes on the same machine can read it.

桌面版请看[快速开始](../README.zh-CN.md#快速开始)。应用自带运行环境。下方命令仅供源码和命令行用户使用。升级旧插件前请先备份项目数据，停用并移除旧插件和同名插件市场，再通过新应用安装。

The commands below are for the **command-line package or source checkout**. They require Node.js 24 and Python 3.9+. To switch from an earlier plugin, back up local data, stop the server and remove the previous plugin and marketplace before installing from the desktop app.

## Local dashboard and MCP

Start the project service from the extracted directory. Choose an existing local project you control and keep its identifier stable.

```sh
python3 scripts/bf.py serve --root "$HOME/Reading" --project Reading
```

Open the printed address. If you start on the overview, select Dashboard or open /dev on the same origin. In an MCP client that supports HTTP, use the printed origin followed by `/mcp`. Replace the path `/dev` if present. Verify discovery with `tools/list` and request `buildflow_dashboard` with `{"recent":7}`. The demo returns three samples. The tool groups runs by project and session. It provides up to 30 recent return records per request. Follow nextPage when present. Removing the client entry and stopping the process disconnects it. The button in the browser prepares a prompt. It does not send your records or change a Skill.

Local-only archives update .local/handbook-c.md or .local/handbook-b.md in the project. The Knowledge tab shows separately indexed entries. A blank tab does not imply a lost handbook. Task names may appear as anonymous identifiers. No external indexing is enabled by the launcher.

## Remove or restore

Stop the service and back up the project's .local directory and your own .buildflow-local profile. Do not share them. Disable the plugin in Codex settings or remove it with the commands below. Local history is preserved. To restore, install the previous trusted archive and use the same project path and identifier.

```sh
codex plugin remove buildflow@buildflow-labs
codex plugin marketplace remove buildflow-labs
```

## 本机看板与 MCP

运行上方 serve 命令时，将示例目录和代号改为自己的项目。打开打印的本机地址并选择需求看板。支持 HTTP 的 MCP 客户端使用相同协议、主机和端口，将路径设为 `/mcp`。用 `tools/list` 检查工具列表，再调用 `buildflow_dashboard`，参数为 `{"recent":7}`。演示模式预期三条需求。单条最多返回最近三十次重开，存在 nextPage 时继续翻页。移除客户端配置并停服即可断开。复盘按钮只准备指令，分析由已连接的 Codex 完成。

本机归档手册位于当前项目的 .local/handbook-c.md 或 .local/handbook-b.md。知识库页面展示单独登记的条目，本机模式可能为空。真实需求可能只显示匿名编号。

## 本地分发与运维

## 本机项目

先在可信项目忽略 .local 和 .buildflow。每个工作目录只使用一个项目代号，英文或数字开头，最长 56 位，可包含短横线和下划线。不要混合已配置外部服务的工作目录。用插件按 README 启动，或在发行目录手动启动面板。

```sh
python3 scripts/bf.py serve --root "$HOME/Reading" --project Reading
```

仅在当前 Codex 任务已授权且宿主提供 CODEX_THREAD_ID 时，才可以从本轮终端调用引擎。将返回的 run 保存为 RUN，用于后续阶段。

```sh
python3 scripts/bf.py run --root "$HOME/Reading" --project Reading start --skill buildflow --goal "阅读清单" --product c
python3 scripts/bf.py run --root "$HOME/Reading" --project Reading status "$RUN"
python3 scripts/bf.py run --root "$HOME/Reading" --project Reading flush-site "$RUN"
```

初始化后应停在独立评审。按技能处理评审和本人确认，不能代签。服务中断时保留待发队列。恢复同一目录与代号的 serve 后执行 flush-site，检查 pending 为零。端口被占用时核实是否已有服务，关闭冲突程序再重启。不要将密钥写入命令行。Codex 找不到插件时检查市场根目录包含 .agents/plugins/marketplace.json，重新安装后再开会话。

## 更新、停用与删除

项目的 .local 保存草稿、状态、规则快照和待发事件。个人主目录的 .buildflow-local 按项目绝对路径和项目代号的摘要分目录保存 port、key 和 server.sqlite。仅在可信个人电脑使用，不要上传或提交。回环读接口没有多用户隔离。

1. 停止新任务，清空待发队列，按 Ctrl+C 停服。备份以上两个目录和旧 ZIP，保留原项目路径。禁用时在 Codex 插件设置关闭 BuildFlow，或在个人配置文件中将对应插件表的 enabled 改为 false，重启会话。
2. 卸载时运行 `codex plugin remove buildflow@buildflow-labs` 和 `codex plugin marketplace remove buildflow-labs`。用户数据保留。
3. 校验新版并解压到新空目录，重新添加和安装。用原项目路径及代号重启，核对历史需求和节点。异常时停服、移除新版、恢复对应备份，按同样步骤重装旧版。早期项目级安装器只接受纯数字版本，不要向它传候选 ZIP。
4. 永久删除前确认备份与项目归属，只清理目标项目对应的配置目录和自有运行文件。不要整目录删除其他工具共用的 .local。已同步到第三方的内容须单独撤销授权和清理。

## 可选服务和私有部署

本机启动器只走本地规则与回环地址。需要远程服务时在独立源码工作区按 docs/resources.md 准备自己的 B 或 C 资源。用受保护的标准输入导入，禁用连接时停止发送。飞书可先用 `python3 scripts/install-feishu.py --check` 隔离自检。授权前审查阶段文档、附件及分享范围。OpenSpec 单独安装并显式启用。不要复用任何维护者配置。

私有托管仅供独立运维。使用自己的 Worker 和空 D1，先备份，在测试库按名称顺序应用 drizzle 下的 SQL 并运行 D1 回归。用 npm run build 生成 dist/server/index.js，绑定 DB，在可信登录网关后配置 BF_OWNER 和独立写入凭据。入口必须剥离客户端伪造的身份头，并仅在验证后注入身份。禁止将本机适配器直接部署。核验未登录、其他账号、所有者和已授权写入，再考虑私有切换。失败时切回原 Worker 和对应数据库快照。本候选版不含托管服务。

## 发行检查

在相同 Node、Python、依赖锁、系统字体与 Chrome 环境复建。离线图来自当前页面的合成数据，跨平台渲染可能不同。白名单和自动扫描不能替代逐文件归属核查。候选包不含签名，摘要仅用于比对。每次分发前请核对依赖及授权，在空目录解压复建，检查所有截图、示例和新增文件。仅分享可公开的源码与合成数据。遇到疑似凭据泄露时请按 [安全政策](../SECURITY.md) 处理。
