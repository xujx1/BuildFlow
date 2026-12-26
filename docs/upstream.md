# BuildFlow 的公开组件

只从各自的公开上游取得工具。在新的个人工程里配置自己的凭据和工作区。第三方软件仍按上游许可证使用，安装器在分发 Playwright 时保留许可证及第三方声明。

## 已接入

| 组件 | 接入方式 | 使用边界 |
| --- | --- | --- |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) · MIT | 通过公开 CLI 维护需求变更、规格、任务和复盘。已用 1.4.1 验证 | 按项目启用，数据留在项目。只归档本轮生成并核验的变更 |
| [Superpowers](https://github.com/obra/superpowers) · MIT | 宿主已提供时按阶段调用，覆盖方案推敲、实现计划、测试驱动、独立评审和完成前验证 | 技能本身不提供审批，也不接管上报 |
| [Langfuse Skills](https://github.com/langfuse/skills) · MIT | 开发时查阅观测规范，运行时由客户端访问 Langfuse 项目 | 不安装全局会话采集插件。只发阶段标识、用量与检查结果 |
| [OpenTelemetry](https://github.com/open-telemetry/opentelemetry-specification) · Apache-2.0 | 用 OTLP 发送观测，一个宿主会话内的执行共享 Session | 不发送提示原文、工具内容、工作区路径、产物正文或凭据 |
| [飞书 CLI](https://github.com/larksuite/cli) · MIT | 项目私有目录授权、阶段归档、PRD 媒体回读 | 只上传获准项目和有指纹的个人产物，不开放文档权限 |
| [React Flow](https://github.com/xyflow/xyflow) · MIT | 展示九个阶段的节点图和交互 | 画布不能发指令或改状态 |
| [Playwright](https://github.com/microsoft/playwright) · Apache-2.0 | 浏览器测试、隔离渲染原型与截图 | 使用新的离线上下文，不打开个人浏览器配置 |

## 可按具体项目选择

| 公开项目 | 合适场景 | 当前状态 |
| --- | --- | --- |
| [Mermaid](https://github.com/mermaid-js/mermaid) | 方案文档需要时序图、数据流图时生成文本图 | 可在文档内编写，无在线渲染上传 |
| [pytest](https://github.com/pytest-dev/pytest) 与 [Ruff](https://github.com/astral-sh/ruff) | Python 项目用测试及静态检查验证改动 | 引擎可以直接运行项目已有的验证命令，未强制安装 |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 需要浏览器性能或渲染诊断时使用隔离配置 | 未接入个人登录浏览器，未启动常驻调试服务 |
| [MkDocs](https://github.com/mkdocs/mkdocs) | 将可共享的独立 Markdown 文档组织为可搜索站点 | 未部署，私有知识库禁止直接发布 |

公开仓库可能包含全局钩子、后台服务和不同权限的第三方插件。仅凭名称或文档里出现过的链接，不能确认它们已安装、可替代或允许再分发。未确认的组件不进入依赖清单。

## OpenSpec 使用

先确保当前用户的 PATH 可以找到公开版 openspec 命令。在独立工程内启用，安装版将下方 client 路径改为 .buildflow/current/client。

```sh
python3 -B client/specs.py enable --root .
python3 -B client/specs.py list --root . --product c
python3 -B client/specs.py disable --root .
```

每个会话按产品线形成一个能力目录。同一需求的不同轮次分别保存变更。每次任务转移都会更新提案、设计、任务以及规格增量。归档阶段通过后先做严格校验，调用公开命令归档，再读取目标规格。OpenSpec 或文档服务中断时分别记录，恢复后可用引擎的 sync 重试。保留人工改动时会停止覆盖，需要合并后再继续。

运行资料与源码分开。目标仓库应忽略本机 .local 和 .buildflow 目录，以及 openspec 下 BuildFlow 生成的私有变更和规格。已有独立维护的规格可继续按项目原有规则管理。
