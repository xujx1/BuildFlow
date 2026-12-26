# 在独立个人项目安装 BuildFlow

安装器仅操作指定的个人工作区和本人维护的本机发行目录。不会改写 Git 配置、全局技能、Codex 配置或现有项目文件。安装和更新不需要站点密钥，不访问网络。只在确认目录及发行内容可信后安装。

安装时会在 `.buildflow/application.md` 生成本地应用概况。首次使用后按产品端维护，知识归档通过后增量更新。[应用知识库说明](knowledge.md)列出了本地文件、同步授权和版本规则。

## 准备

使用 macOS、Python 3.9 或以上版本。离线生成原型预览需要 Node.js 20 或以上版本及本机 Chrome。发行包内含已校验的 playwright-core 1.65.2 和许可证、第三方声明，无需在目标项目安装 npm 依赖。包内没有 Chrome。如需指定已安装的浏览器，可设置 BF_CHROME。

在目标项目的 `.gitignore` 或本机 Git 排除清单中加入以下条目。先确认这些名字没有被其他功能占用。安装器不会代写排除规则。

```gitignore
/.local/
/.buildflow/
/.agents/skills/buildflow
/.agents/skills/buildflow-*
```

发行目录应在目标工作区之外，位于本人所有且其他用户不可写的路径下。不要使用共享盘、下载目录或未审查的外部更新源。目标项目目录应已存在，且由本人所有。现有同名技能、安装目录、受管理路径中的符号链接或共享写权限可能导致安装器拒绝操作。保留原文件并选择独立目录。

## 首次安装

以下命令在本人独立维护的 BuildFlow 源码根目录执行。将项目路径改为实际已授权的个人工作区。发行版本由维护者指定，必须为三个数字组成的版本号。

```sh
FEED="$HOME/.buildflow-releases"
PROJECT="$HOME/Projects/ExampleSite"
python3 -B client/installer.py pack --feed "$FEED" --version 1.4.3
python3 -B client/installer.py install --feed "$FEED" --root "$PROJECT"
python3 -B client/installer.py status --root "$PROJECT"
```

打包只包含明确列出的客户端脚本、主技能和九个阶段技能、阶段模板及校验通过的 Playwright 依赖。任何密钥、私人链接或个人材料都不能写入这些源码文件。打包前需审查变更。不会收集项目代码、会话、运行记录或本机账户设置。

项目下的 `.buildflow/current` 指向当前只读版本。十个项目技能链接统一经过该指针。使用原子替换切换版本，既有运行记录始终留在项目的 `.local`。安装后在目标工作区开启新的 Codex 任务，明确调用 BuildFlow。仅在本次已授权的技能任务中，按主技能说明执行命令。例如在目标项目根目录启动合成示例。

```sh
./.buildflow/run --project ExampleSite start --skill buildflow --mode standard --goal '制作合成图书看板'
```

项目代号用来标注需求来源，任务标识由宿主提供。使用同一发行目录的项目共用个人站点连接，无须登记设备或项目。没有站点连接时保留本机队列。Langfuse 和飞书仍需单独配置。不要复制其他项目的运行目录。

## 更新和回退

在个人发行目录用新的递增版本号重新执行 pack。旧版本保留且禁止同版本覆盖。每次明确运行 `./.buildflow/run` 时，启动器检查本地发行目录的最高版本，校验目录所有权、文件集合和内容摘要。完整校验通过后才切换，更新失败或发行目录离线时继续使用已校验的当前版本。当前版本受损会停止启动。没有后台更新任务。status 只检查已安装版本。

在 BuildFlow 源码根目录执行管理命令。也可以用安装包内的 `"$PROJECT/.buildflow/current/client/installer.py"` 替换下列脚本路径。

```sh
python3 -B client/installer.py update --root "$PROJECT"
python3 -B client/installer.py rollback --root "$PROJECT"
python3 -B client/installer.py status --root "$PROJECT"
```

rollback 需要曾成功切换到新版本。回退到前一可用版本后暂停自动更新，status 中的 automatic 为 false。重新执行 update 会恢复自动更新。回退不会撤销项目改动、数据库迁移或已发送的事件。升级前宜结束进行中的任务。若已锁定的技能内容发生变化，可回退到对应版本完成旧任务。

摘要用于发现损坏，信任根是本人控制的发行目录和启动器。能以当前用户身份改写整个目录的程序也能替换包和摘要。不要让未经授权的程序向该目录发布。首次安装的启动器固定允许的文件清单和依赖摘要。变更清单、升级 Playwright 或变更启动器本身时，需单独审查新版安装器，普通自动更新不会自行放宽校验条件。

## 本机回归

在源码根目录运行 `python3 -B -m unittest discover -s test -p 'test_install*.py'`。使用临时项目和合成目标，覆盖冷启动、读取技能、加载离线依赖、版本切换、回退暂停、离线启动、同名冲突、路径校验和损坏检测。不会访问已安装的工作区或读取真实凭据。

## 离线任务首次接入站点

在 macOS 上，对本人维护的发行目录运行一次 `python3 -B client/vault.py workspace --root "$FEED"`。通过受保护的标准输入传入仅含 url 和 access 的 JSON，分别对应本人私有站点地址和 Sites 访问凭据。凭据存入个人钥匙串，勿写入代码、命令行、日志或发行包。已有项目连接优先，新的安装从同一发行目录读取共享连接。仅明确启用 BuildFlow 技能的任务上报。

在原技能会话运行 status RUN，查看 delivery.site 和 delivery.pending。unconfigured 表示没有配置站点，unbound 表示本次执行未绑定当前连接。首次补报前核对运行编号、项目和目标站点。使用下列命令时将示例代号替换为当前项目与真实执行编号。

```sh
./.buildflow/run --project ExampleSite bind-site RUN
./.buildflow/run --project ExampleSite flush-site RUN
```

bind-site 仅允许原项目和原会话为从未绑定过站点、从未发送的执行指定首次目的地并补报。它不改变历史事件，不重新打开已完成任务，不启用 Langfuse。若网络中断，仅用 flush-site 重试。站点确认每条事件后才减少待发数。只有站点返回 delivered 且待发数为零，才能认定已确认送达。打开 /?view=overview 查看所有项目的需求，按需筛选项目。


## 飞书 MCP 插件

在 BuildFlow 源码根目录执行以下命令。第一条只做隔离测试，第二条将本地插件安装到 Codex。

```sh
python3 -IB scripts/install-feishu.py --check
python3 -IB scripts/install-feishu.py
```

插件名为 `buildflow-feishu@buildflow-local`。通过 `codex plugin list` 确认启用。新开的 Codex 会话从项目工作目录启动 MCP。插件依赖本机 lark-cli 的个人登录，以及本地生成的 .local/feishu-plugin 目录。移动源码目录后重新安装。插件不会复制工作区数据、登录凭据或文档。

首次为一个个人项目启用自动归档时，先选定本人飞书目录。在独立 BuildFlow 源码根目录执行 `python3 -B client/approve.py enable --root "$PROJECT_ROOT" --project "$PROJECT_NAME" --folder "$FOLDER_TOKEN"`。项目名称与工作目录要和执行时一致。仅授权指定轮次可追加 `--run "$RUN"`。关闭时执行 `python3 -B client/approve.py disable --root "$PROJECT_ROOT"`。

已启用的项目会在阶段完成时自动归档，飞书回读通过后将文档链接上报站点。MCP 提供 `archive_stage_document` 和 `search_buildflow_knowledge`，前者仅接受当前任务已登记的产物标识，后者在已开启知识索引的项目中查询。MCP 不接受任意文件路径。使用 `./.buildflow/run --project "$PROJECT_NAME" sync "$RUN"` 从原会话补传。尚未开启归档的历史阶段显示 disabled，开启后可补传已评审且内容未变的已完成产物。文档与原型附件核验通过才计为 verified。重复同步跳过已核验的节点。
