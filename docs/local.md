# 运行与维护

## 调用边界

以独立个人项目根目录为工作区。仅在用户选择 BuildFlow 技能时启动。运行标识绑定当前项目目录和 Codex 线程，未启用、过期和已结束的任务不能生成新阶段记录。默认会话时限为 24 小时。断线补报仍要求同一任务作用域。普通 Codex 调用、其他技能、页面浏览以及 MCP 工具发现均不启动采集。设备密钥负责认证，技能标记用于区分来源，不是第三方执行证明。

## 本机联调

给本机服务端和客户端进程分别注入同一个随机 BF_KEY，长度至少 32 个字符。默认目标仅限本机 48763 端口。启动 npm start，不要把本机适配器暴露到公网。没有绑定设备时，本机服务默认拒绝写入。正式环境使用站点提供的身份。模拟工作区可单独用 python3 -B server/preview.py 启动，端口为 48762。

当前项目由工作目录和明确指定的项目代号绑定，首次启动写入 .local/project.json。同一目录不得切换到另一项目代号。不同的个人工程使用独立目录、设备密钥、归档授权、知识索引和本地安装。不要拷贝 .local 或本机运行数据库。站点从已授权设备和当前身份的项目历史中列出项目。选择器只在当前项目内读取任务、阶段资料和知识。

在源码工程中执行以下命令，产品类型 b 为组织流程，c 为个人体验。只有当前宿主的 CODEX_THREAD_ID 或隔离测试的 BF_TASK 才能建立任务作用域。

```sh
python3 -B client/engine.py --root . --project BuildFlow start --skill buildflow --product c --goal "验证个人工作台" --mode standard --category dashboard
python3 -B client/engine.py status "$RUN"
python3 -B client/operations.py retry "$RUN"
```

第一个命令输出 run。后续命令使用该值。需由宿主调度独立评审者，详见[执行手册](engine.md)。已移除旧版直接写阶段的 CLI。默认每次状态变化唤起当前任务的后台重试，在执行中约每 35 秒发送一次心跳，待决、失败、关闭或一小时无活动时停止。设备离线不意味着任务失败。运行中断后可用 resume 或 retry 恢复，24 小时后须从原会话续期。

独立只读的 Codex 子任务可通过 `python3 -B client/operations.py exec "$RUN"` 在标准输入接收本次任务，解析该进程的 turn.completed 事件，仅保留用量。也可把当前任务宿主明确提供的单次用量事件通过标准输入交给引擎 usage 命令并指定稳定的 --turn。无法获取时保持未知，绝不扫描其他会话。

手动补充历史依据使用 `python3 -B client/operations.py backfill "$RUN" 1 <本项目提交号> docs/PRD.md`，检查结果后加 --apply。仅接受当前工程主线可达的已跟踪普通文件。只发送提交标识、提交时间和依据分类，不推断任何状态。

## 站点与设备

部署构建命令为 npm run build，站点声明 D1 绑定 DB，迁移位于 drizzle/。发布仅限本人私有访问。应用使用 Sites 注入的用户 ID，配置 BF_OWNER 由本人登录邮箱映射到个人工作区，其他身份独立分区。BF_DOCS 仅存放已授权的初始阶段文档数组，每项包含 stage、title 和 url。后续文档从归属该用户的阶段事件读取。不得在源文件内保存上述值。

通过站点的秘密环境变量 BF_DEVICES 注册设备，JSON 以随机设备密钥的 SHA-256 小写十六进制摘要为键。值含 device、owner、project、skill。本人设备 owner 为 primary，skill 必须为 buildflow。轮换时先加新摘要，验证后移除旧摘要。吊销时移除指定摘要。新版本生效后用旧密钥验证请求被拒。限流为单 Worker 实例每个入口地址每分钟 180 次写入，不提供跨实例总配额。

每个项目使用不同的设备密钥和对应的服务器登记项。托管端可选择受保护的 BF_URL、BF_SITE_ACCESS 和 BF_KEY 环境变量，或从本机受保护的标准输入运行 `python3 -B client/vault.py save --root . --project BuildFlow`。输入 JSON 仅包含 url、device_key、access，按需加入 lf 两元素密钥数组。用 status 查看布尔状态，remove 移除本机密钥。凭据仅适用于当前工作区。目标网址、设备密钥或 Langfuse 项目变化时拒绝将旧队列重放到新目标。轮换前应先清空离线队列。

## 飞书归档

使用个人身份登录 lark-cli。scripts/codex-buildflow 为当前 Codex 进程配置 buildflow_docs，无须修改全局配置。归档前审阅原创材料，运行 python3 client/approve.py --help 了解登记参数。首次登记指定个人目录，后续沿用。PRD 需提供 --html 与 --preview。每次内容变更指定新版本号。不得向登记工具传入含隐私数据的截图或未核准材料。

阶段 done 或 completed 时自动匹配登记明细。也可在同一技能会话使用 archive RUN 阶段号。MCP 的 archive_stage_document 仅接受已登记标识。首次写入前记录待核状态，再读回标题、标记和原型附件。若响应中断且没有 URL，先人工核对目标文件夹、恢复定位信息，避免重复上传。授权信息和归档回执放在 .local，不能提交。

## Langfuse

客户端支持日本区项目。连接信息放入当前工作区的钥匙串，或在显式启用 BF_METRICS 的进程中提供 LANGFUSE_PUBLIC_KEY 与 LANGFUSE_SECRET_KEY。一个 Codex 会话对应一个匿名 Session。每次运行有独立 Trace，重试沿用该执行。只处理本技能的状态、阶段序号、指标和判定。资源、评分与离线行为见[资源手册](resources.md)。不要在代码、日志或命令行参数中保存密钥。

## 从需求详情打开观测

在 Sites 的秘密环境变量 BF_LANGFUSE_PROJECTS 中配置按所有者、项目分组的 Langfuse 项目编号。示例 `{"primary":{"ExampleSite":"exampleProjectId"}}`。只填写本项目的工作区编号。认证信息只在客户端凭据存储中管理，禁止将密钥放入映射。默认不显示跳转链接。

当 OTLP 写入获得确认后，客户端给同一执行发送一次关联回执。服务器校验会话、项目与执行标识后生成日本区域链接。关联回执、材料版本和知识摘要都不参与执行耗时。运行中的子观测先发出，阶段和任务父观测在取得相应结束时间后上报，便于复原真实区间。进行中的观测可能暂时看不到父节点。

同一工作区的执行编号在站点存储时带项目范围。已有未带前缀的数据按原键续写。访问服务时使用原执行编号，不需要手工拼接存储键。新客户端与服务端一同升级，回退先暂停上报并保留数据库和待发队列。
