# BuildFlow — 在 Codex 里从一句需求走到测试通过

[English](README.md) · **简体中文**

在 Mac 上跟踪一条需求从提出到验证通过的全过程。BuildFlow 只记录你用 `$buildflow` 明确发起的任务。

1. **确认需求。** 先看需求文档、试用可点击的原型，再决定是否开始开发。
2. **验证交付。** 沿九个阶段查看构建、测试和独立评审结果。点开退回箭头，查看失败原因和复测记录。
3. **复盘返工。** 让 Codex 通过只读 MCP 对比近期需求。你来决定改哪条 Skill、补哪个回归用例。

[快速开始](#快速开始) · [工作流程](#工作流程) · [本地插件](#用自己的项目开发) · [参与贡献](CONTRIBUTING.md) · [安全政策](SECURITY.md) · [MIT](LICENSE) · [2.0.0-rc.2](CHANGELOG.md)

**已经交付的功能，为什么写了两轮代码？** 示例里的「阅读进度同步」第一次集成评审没有通过。沿着橙色虚线，可以看到它从 S6 集成验证退回 S5 编码实现。点进任一节点即可对比两轮记录。

![阅读进度同步的九个节点，橙色虚线从 S6 返回 S5](docs/images/detail-zh-CN.png)

## 快速开始

在 macOS 上准备 Git、Node.js 24 和 Python 3.9 或更高版本。演示使用三条合成需求，无需登录 Codex 或配置 API 密钥。

```sh
git clone https://github.com/xujx1/BuildFlow.git
cd BuildFlow
npm ci
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

打开终端打印的本机地址，在右上角选择「简体中文」。三条示例只保存在内存里，按 Ctrl+C 即可清空。打包后的示例可以离线操作，无需账号、密钥或浏览器扩展。截图均来自合成数据。

1. 在「重开节点排行」点击「S5 · 编码实现」，列表只剩下一条需求。
2. 打开「书架 · 阅读进度同步」，点击「执行顺序」，查看上图的退回路径。
3. 点击「返回需求列表」，清除 S5 筛选，查看全部三条需求。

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

## 用自己的项目开发

按 Ctrl+C 停止演示。在源码根目录运行以下命令，需先安装支持本地插件的 Codex CLI 和 Chrome。请解压到新目录并保留该目录。

```sh
npm run release:local
unzip candidates/2.0.0-rc.2/BuildFlow-2.0.0-rc.2-plugin.zip -d candidates/local-plugin
cd candidates/local-plugin/BuildFlow
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

在可信项目里新开一个 Codex 本地会话，试试这句话。

> $buildflow 给我的阅读应用增加阅读进度同步，先给我看需求文档和可点击的原型，确认后再开发。

标准流程依次经过项目初始化、需求澄清、产品原型、技术方案、测试设计、编码实现、集成验证、站点发布和知识归档。编码交接前要真实构建、执行相关集成测试，修复后要复测原始失败用例。本地插件记录本机交付决定。私有部署需另外配置并授权。

![需求列表分别展示已完成、执行中和待确认的示例](docs/images/requests-zh-CN.png)

插件需要支持本地插件、会话标识和独立评审的 Codex 环境。生成原型预览需要 Chrome。Codex 账号和网络要求仍然适用。页面默认英文，可切换中文。工作流模板包含中文说明，个人内容保留原文。

## 看最近的需求为什么返工

[连接本机只读 MCP 工具](docs/distribution.md)后，可以这样问 Codex。

> 最近 14 天的需求经常退回哪些节点？请分开统计涉及的需求数和退回次数，标明推断路径，再给出一条 Skill 修改建议和对应的回归用例。

BuildFlow 提供记录，Codex 负责分析，是否修改 Skill 由你决定。本机模式保留项目手册，发布知识到外部服务需要单独配置。

## 从源码构建与验证

回到源码根目录。在可信的 macOS 工作区准备 npm 网络或缓存、Chrome 和支持本地插件的 Codex CLI。

```sh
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

完整包包含离线图文指南。完整包、插件包和源码包分别解压到不同空目录。通过可信渠道比对校验值。源码按 MIT 开源，打包后的演示可离线使用。托管和外部集成按需配置。

[安装与卸载](docs/distribution.md) · [第三方声明](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors。
