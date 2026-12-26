# BuildFlow

个人 Codex 研发观测。开发者在 Codex 内做决定，网页查看执行状态、阶段事件和文档。默认只在明确调用本项目的 `$buildflow` 技能后记录。没有全局钩子，不采集会话原文。

## 本机运行

需要 Node.js 24、Python 3.9 或更新版本。执行 `npm ci`，再运行 `npm start`。在本机打开 http://127.0.0.1:48763/ 。该入口只绑定回环地址，模拟单一用户。首次使用时没有记录。打开 /demo 体验合成项目。运行 `node scripts/prototype.mjs` 可导出 dist/BuildFlow-ReactFlow.html，下载后离线查看节点图。未构建时也可使用[基础列表原型](server/public/index.html)。

从 BuildFlow 根目录执行 `scripts/codex-buildflow`，即可为该次 Codex 启动指定飞书 MCP。明确使用 `$buildflow` 运行个人研发任务。日常对话不启动采集。只读运行不需要绑定 GitHub、额外的模型或飞书账号。

## 从需求到知识库

新项目先按[安装与升级](docs/install.md)准备独立工作区，按[接入与维护](docs/local.md)登记项目设备。任务入口是 Codex 内明确调用 `$buildflow`。首次启动后请让独立子 Agent 处理评审请求。每个节点进入下一阶段前都要满足该节点的检查及授权要求。网页只读。

- [阶段引擎与评审](docs/engine.md) · [B/C 资源版本](docs/resources.md) · [评分标准](docs/rubrics.md)
- [飞书产物](docs/artifacts.md) · [项目知识库](docs/knowledge.md) · [公开组件和 OpenSpec](docs/upstream.md)

## 组件

- [技能说明](.agents/skills/buildflow/SKILL.md) 与 [阶段资源](.agents/skills/buildflow/resources/stages.json) 定义九阶段、三种模式和明确启用规则。
- [客户端](client/flow.py) 限定个人项目、当前任务和执行轮次，暂存未确认事件。凭据通过进程环境或当前项目的 macOS 钥匙串提供。
- [飞书工具](client/feishu_mcp.py) 只处理预先允许并核对内容的材料。PRD 需要独立 HTML 和截图，成功后进行附件核验。
- [服务端](server/worker.mjs) 为 Sites Worker，使用 D1 存储。浏览器凭登录身份读，设备授权只能写。匿名演示与个人工作区隔离。
- [观测](client/langfuse.py) 通过 OTLP 传递白名单指标。管理 Skill、Prompt 和只匹配 BuildFlow 结果的代码评价规则。默认不启用。
- [使用手册](docs/local.md) · [产品需求](docs/PRD.md) · [技术设计](docs/design.md) · [观测与评分核对](docs/observability-audit.md) · [1.2 验收记录](docs/verification-1.2.md) · [早期验收记录](docs/verification.md)

## 验证

```sh
npm test
npm run build
node test/d1.mjs
npm run test:browser
node test/performance.mjs
```

浏览器用例需要本机 Chrome。测试使用隔离 SQLite、Miniflare 和合成输入，不写入线上数据库。站点构建只打包 Worker、演示和数据库迁移。不要提交运行数据、密钥、本机配置和私人文档链接。
