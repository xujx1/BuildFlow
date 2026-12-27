# BuildFlow — 在 Codex 里从一句需求走到测试通过

[English](README.md) · **简体中文**

**[下载 macOS 完整包](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2.zip)** · [2.0.0-rc.2 预发布说明](https://github.com/xujx1/BuildFlow/releases/tag/v2.0.0-rc.2) · [SHA-256 校验值](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/SHA256SUMS)

在 Mac 上跟踪一条需求从提出到验证通过的全过程。BuildFlow 只记录你用 `$buildflow` 明确发起的任务。

1. **确认需求。** 先看需求文档、试用可点击的原型，再决定是否开始开发。
2. **验证交付。** 沿九个阶段查看构建、测试和独立评审结果。点开退回箭头，查看失败原因和复测记录。
3. **复盘返工。** 让 Codex 通过只读 MCP 对比近期需求。你来决定改哪条 Skill、补哪个回归用例。

[快速开始](#快速开始) · [安装 Codex 插件](#用自己的项目开发) · [工作流程](#工作流程) · [参与贡献](CONTRIBUTING.md) · [安全政策](SECURITY.md) · [MIT](LICENSE)

## 快速开始

1. 下载[完整包](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2.zip)，双击 ZIP 解压。将 `BuildFlow` 文件夹放到准备长期保留的位置。升级时请使用新目录。
2. 双击 `BuildFlow/index.html` 即可离线阅读图文指南。完整包已包含演示和 Codex 插件，无需安装 Git、运行 npm 或自行构建。
3. 要操作看板，请先准备 **Node.js 24** 和 **Python 3.9 或更高版本**。在终端输入 `cd` 和一个空格，将解压后的 `BuildFlow` 文件夹拖入终端，按回车，然后运行以下命令。

```sh
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

第一条命令应显示 `SQLite ready`。打开第二条命令打印的本机地址，切换到「简体中文」。演示提供三条合成需求，无需登录 Codex 或配置 API 密钥。你可以[查看一条需求为何被退回](#查看示例需求的退回记录)。按 Ctrl+C 停止演示并清空示例数据。

## 用自己的项目开发

**完整包已包含插件。** 如果演示仍在运行，按 Ctrl+C 停止它，留在刚才的 `BuildFlow` 目录。只想安装插件也可以下载[独立插件包](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2-plugin.zip)，解压后在其 `BuildFlow` 目录打开终端。两种方式任选其一，安装后保留该目录。

请使用支持本地插件的 Codex CLI，准备好 Node.js 24 和 Python 3.9 或更高版本。生成原型预览还需要 Chrome。

```sh
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

确认列表中的 `buildflow@buildflow-labs` 显示 `installed, enabled`，再到自己的可信项目中新建 Codex 本地会话，试试这句话。

> $buildflow 给我的阅读应用增加阅读进度同步，先给我看需求文档和可点击的原型，确认后再开发。

编码交接前要真实构建、执行相关集成测试，修复后要复测原始失败用例。本地插件记录本机交付决定。私有部署需另外配置并授权。

Codex 需要支持会话标识和独立评审，账号和网络要求仍然适用。页面默认英文，可切换中文。工作流模板包含中文说明，个人内容保留原文。

## 查看示例需求的退回记录

在演示看板的「重开节点排行」选择「S5 · 编码实现」，打开「书架 · 阅读进度同步」，点击「执行顺序」。回到需求列表后，清除 S5 筛选即可查看全部三条需求。

**已经交付的功能，为什么写了两轮代码？** 示例里的「阅读进度同步」第一次集成评审没有通过。沿着橙色虚线，可以看到它从 S6 集成验证退回 S5 编码实现。点进任一节点即可对比两轮记录。

![阅读进度同步的九个节点，橙色虚线从 S6 返回 S5](docs/images/detail-zh-CN.png)

![看板里有三条需求，其中一条退回编码实现](docs/images/dashboard-zh-CN.png)

## 工作流程

```mermaid
flowchart TD
    A["S0 · 项目初始化"] --> B["S1 · 需求澄清"]
    B --> C["S2 · 产品原型"]
    C --> D["S3 · 技术方案"]
    D --> E["S4 · 测试设计"]
    E --> F["S5 · 编码与构建"]
    F --> G["S6 · 集成验证"]
    G -->|修复与复测| F
    G -->|通过| H["S7 · 发布决定"]
    H --> I["S8 · 知识归档"]
```

![需求列表分别展示已完成、执行中和待确认的示例](docs/images/requests-zh-CN.png)

## 看最近的需求为什么返工

[连接本机只读 MCP 工具](docs/distribution.md)后，可以这样问 Codex。

> 最近 14 天的需求经常退回哪些节点？请分开统计涉及的需求数和退回次数，标明推断路径，再给出一条 Skill 修改建议和对应的回归用例。

BuildFlow 提供记录，Codex 负责分析，是否修改 Skill 由你决定。本机模式保留项目手册，发布知识到外部服务需要单独配置。

<details>
<summary>贡献者选读 · 从源码构建与验证</summary>

以下步骤用于开发和验证源码。请在 macOS 上准备 Git、Node.js 24、Python 3.9 或更高版本、Chrome、支持本地插件的 Codex CLI 和 npm 网络或缓存。

```sh
git clone https://github.com/xujx1/BuildFlow.git
cd BuildFlow
npm ci
npm test
npm run build
node test/d1.mjs
npm run test:browser
npm run release:local
npm run test:release
cd candidates/2.0.0-rc.2
shasum -a 256 -c SHA256SUMS
```

</details>

[安装与卸载](docs/distribution.md) · [第三方声明](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors。
