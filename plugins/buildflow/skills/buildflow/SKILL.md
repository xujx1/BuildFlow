---
name: buildflow
description: 仅当用户明确调用 $buildflow 或明确要求使用 BuildFlow 跟踪该需求时，在当前个人项目中运行本地研发流程。
disable-model-invocation: true
---

# BuildFlow 本机版

将此文件所在目录下的 `../../runtime` 解析为绝对路径 RUNTIME。先阅读 RUNTIME 内的 `.agents/skills/buildflow/SKILL.md` 和对应阶段的技能。遵循其评审、确认、测试及签收要求。本机版只使用下列启动方式，替换主技能中原有的命令前缀。不要启用外部服务、全局钩子、远程采集、部署或公开发布。

确认当前工作目录是用户授权的个人项目，使用该项目已有代号或简单英文目录名作为 PROJECT。同一个工作区沿用相同代号。仅在用户明确要求时启动。必须使用宿主提供的 CODEX_THREAD_ID，不造会话标识。先在项目根目录启动本机服务并向用户提供输出的回环地址。若该项目服务已运行则复用。

```sh
python3 "$RUNTIME/scripts/bf.py" serve --project "$PROJECT"
```

执行引擎命令时始终使用以下前缀，在末尾追加主技能规定的参数。首次使用 start 并显式给出 skill、product 和目标，后续使用原 run。输出含待发事件时恢复服务后使用 flush-site RUN 核实回执。

```sh
python3 "$RUNTIME/scripts/bf.py" run --project "$PROJECT"
```

主技能提到的 .local 目录属于用户项目。不要将产物写入插件安装目录。不能独立评审时保留待评审状态，禁止代填。

## Local-only overrides / 本机模式

Reply in the user's language. Start only on explicit invocation. The local launcher is for isolated projects. Never enable OpenSpec, a remote knowledge index, Feishu, telemetry or publication through this plugin. For local knowledge use the current project's product-specific .local/handbook-b.md or .local/handbook-c.md when available. Do not assume search_buildflow_knowledge is installed. Dashboard MCP access is optional and read-only.

本机插件优先于通用说明。不要启用 OpenSpec、外部知识索引、飞书、遥测或发布。仅在当前项目、当前产品线查阅本机手册。未配置外部工具时继续本机流程。保留引擎提供的章节标题，正文使用用户选择的语言。
