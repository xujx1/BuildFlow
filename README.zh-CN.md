# BuildFlow — 在 Codex 里从一句需求走到测试通过

[English](README.md) · **简体中文**

**[下载桌面版 · Apple 芯片（M 系列）](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/BuildFlow-2.0.0-rc.3-macOS-arm64.zip)**　|　**[下载桌面版 · Intel](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/BuildFlow-2.0.0-rc.3-macOS-x86_64.zip)**

macOS 14 及以上 · [2.0.0-rc.3 预发布说明](https://github.com/xujx1/BuildFlow/releases/tag/v2.0.0-rc.3) · [SHA-256 校验值](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/SHA256SUMS)

打开苹果菜单里的「关于本机」。看到「芯片」和 Apple M 系列，选 Apple 芯片版。看到「处理器」和 Intel，选 Intel 版。

> 此预发布版仅有临时签名，未经 Developer ID 签名或 Apple 公证。macOS 可能会阻止首次打开。

在 Mac 上跟踪一条需求从提出到验证通过的全过程。BuildFlow 只记录你用 `$buildflow` 明确发起的任务。

1. **确认需求。** 先看需求文档、试用可点击的原型，再决定是否开始开发。
2. **验证交付。** 沿九个阶段查看构建、测试和独立评审结果。点开退回箭头，查看失败原因和复测记录。
3. **复盘返工。** 让 Codex 通过只读 MCP 对比近期需求。你来决定改哪条 Skill、补哪个回归用例。

[快速开始](#快速开始) · [安装 Codex 插件](#用自己的项目开发) · [工作流程](#工作流程) · [参与贡献](CONTRIBUTING.md) · [安全政策](SECURITY.md) · [MIT](LICENSE)

## 快速开始

1. 下载对应的 ZIP，双击解压，将 **BuildFlow.app** 拖到「应用程序」。
2. 双击 **BuildFlow**。窗口中会打开包含三条示例需求的看板。界面默认英文，点击「简体中文」即可切换。
3. 试试[查看一条需求为何被退回](#查看示例需求的退回记录)。关闭窗口会停止本地服务并清空演示数据。

桌面版内置 Node.js 和 Python。试用看板无需打开终端、构建源码、登录 Codex 或配置 API 密钥。

## 用自己的项目开发

1. 确认本机已有支持本地插件的 Codex。点击窗口顶部的 **安装 Codex 插件**，等待显示「已安装」。
2. 点击 **打开项目**，选择可信的本地项目文件夹，确认项目代号。后续沿用相同目录和代号即可查看历史记录。
3. 在同一项目中新建 Codex 会话，把下方示例里的 `Reading` 换成你的项目代号。

> $buildflow 给我的阅读应用增加进度同步。项目代号 Reading。先给我看需求和可点击的原型，确认后再开发。

如已配置其他来源的同名插件市场，安装器会保留原配置。切换版本前请[备份数据并移除旧插件和市场](docs/distribution.md)。生成原型截图需要 Chrome，项目本身的构建工具仍需单独准备。请在任务结束后再切换项目或关闭窗口。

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
cd candidates/2.0.0-rc.3
shasum -a 256 -c SHA256SUMS
```

如需构建桌面版，请参阅 [macOS 打包与验收](https://github.com/xujx1/BuildFlow/blob/v2.0.0-rc.3/macos/README.md)。

</details>

[安装与卸载](docs/distribution.md) · [第三方声明](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors。
