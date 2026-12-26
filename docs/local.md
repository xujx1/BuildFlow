# 运行与维护

## 调用边界

以独立个人项目根目录为工作区。仅在用户选择 BuildFlow 技能时启动。运行标识绑定当前项目目录和 Codex 线程，未启用、过期和已结束的任务不能生成新阶段记录。默认会话时限为 24 小时。断线补报仍要求同一任务作用域。普通 Codex 调用、其他技能、页面浏览以及 MCP 工具发现均不启动采集。设备密钥负责认证，技能标记用于区分来源，不是第三方执行证明。

## 本机联调

给本机服务端和客户端进程分别注入同一个随机 BF_KEY，长度至少 32 个字符。默认目标仅限本机 48763 端口。启动 npm start，不要把本机适配器暴露到公网。没有绑定设备时，本机服务默认拒绝写入。正式环境使用站点提供的身份。模拟工作区可单独用 python3 -B server/preview.py 启动，端口为 48762。

明确调用技能后，客户端从 CODEX_THREAD_ID 取任务上下文。独立验收进程可以在没有 Codex 上下文时设置 BF_TASK，不能用它跨线程接管记录。阶段从 0 开始。重试增加 attempt，迭代使用 --previous。以下命令在同一作用域内执行。

```sh
RUN=$(python3 -B client/flow.py start --skill buildflow --mode standard --category site)
python3 -B client/flow.py stage "$RUN" 1 running
python3 -B client/flow.py stage "$RUN" 1 waiting --reason requirements
python3 -B client/flow.py heartbeat "$RUN"
python3 -B client/flow.py flush "$RUN"
```

确认完成再报告 done，仅最后一个阶段完成时使用 completed。跳过必须有明确指令。长任务可每 30 秒由该技能执行 heartbeat。无人执行技能时不保持全局心跳。90 秒未收到有效心跳只改变在线状态。上报失败保留队列，重试按原序号发送。

## 站点与设备

部署构建命令为 npm run build，站点声明 D1 绑定 DB，迁移位于 drizzle/。发布仅限本人私有访问。应用使用 Sites 注入的用户 ID，配置 BF_OWNER 由本人登录邮箱映射到个人工作区，其他身份独立分区。BF_DOCS 仅存放已授权的初始阶段文档数组，每项包含 stage、title 和 url。后续文档从归属该用户的阶段事件读取。不得在源文件内保存上述值。

通过站点的秘密环境变量 BF_DEVICES 注册设备，JSON 以随机设备密钥的 SHA-256 小写十六进制摘要为键。值含 device、owner、project、skill。本人设备 owner 为 primary，skill 必须为 buildflow。轮换时先加新摘要，验证后移除旧摘要。吊销时移除指定摘要。新版本生效后用旧密钥验证请求被拒。限流为单 Worker 实例每个入口地址每分钟 180 次写入，不提供跨实例总配额。

托管端 Client 需要 BF_URL、BF_SITE_ACCESS 和 BF_KEY。私有站点服务访问令牌只发往对应站点，设备密钥决定写入范围。可通过受保护的标准输入启动 python3 -B client/relay.py，输入 JSON 包含 url、access、device_key，可选 lf 公私钥对。仅使用内存，不保存密钥。中继只监听该项目的本机 Unix 套接字。中继退出后需重新注入授权。没有连接时客户端可留存待发项。

## 飞书归档

使用个人身份登录 lark-cli。scripts/codex-buildflow 为当前 Codex 进程配置 buildflow_docs，无须修改全局配置。归档前审阅原创材料，运行 python3 client/approve.py --help 了解登记参数。首次登记指定个人目录，后续沿用。PRD 需提供 --html 与 --preview。每次内容变更指定新版本号。不得向登记工具传入含隐私数据的截图或未核准材料。

阶段 done 或 completed 时自动匹配登记明细。也可在同一技能会话使用 archive RUN 阶段号。MCP 的 archive_stage_document 仅接受已登记标识。首次写入前记录待核状态，再读回标题、标记和原型附件。若响应中断且没有 URL，先人工核对目标文件夹、恢复定位信息，避免重复上传。授权信息和归档回执放在 .local，不能提交。

## Langfuse

目标为日本区个人项目。目录管理工具只读取标准输入中的访问密钥对，按名称复用已有资源，上传前先确认目标项目。用于执行的本地版本由 Git 记录，云端可管理版本，未审核的远程指令不自动覆盖本机文件。启用 BF_METRICS=1 且提供 LANGFUSE_PUBLIC_KEY 与 LANGFUSE_SECRET_KEY，或使用已授权的中继，才会发送技能事件。只发送标识、阶段、状态、轮次、模式和可用指标。只对完成或失败的结果触发代码评价。凭据不可用时，主站队列与指标队列分别记录回执。不要将真实密钥写入 shell 历史、仓库、终端输出或文档。
