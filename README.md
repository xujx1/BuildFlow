# BuildFlow

在 Codex 里开发，在浏览器查看需求从初始化到归档的九个节点。一个 Codex 会话对应一个需求。点进节点查看产物、评审、耗时与历次退回，点击画布空白处返回。只有主动调用 `$buildflow` 才记录任务。

[English](README.en.md) · [安装、私有部署与恢复](docs/distribution.md) · [安全](SECURITY.md) · [第三方声明](THIRD_PARTY.md)

## 先看示例

面向 macOS，准备 Node.js 24 和 Python 3.9+。在三个 ZIP 和 SHA256SUMS 所在目录执行以下命令。摘要应来自可信交付渠道。

```sh
shasum -a 256 -c SHA256SUMS
unzip BuildFlow-2.0.0-rc.1.zip
cd BuildFlow
open index.html
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

打开终端打印的本机地址，点「书架 · 阅读进度同步」，点「执行顺序」查看集成验证回到编码实现的虚线，再点编码节点。示例使用内存数据库，按 Ctrl+C 清空。无需安装依赖或连接云服务。只有完整版包含图文快速开始页。插件包也可以直接运行 demo。各包请解压到不同空目录。

## 用自己的项目

在完整包或插件包的 BuildFlow 目录执行以下命令。请保留这个目录。

```sh
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

打开一个新的 Codex 本地会话，选择自己的空项目，输入以下请求。

> $buildflow 请用 C 端标准流程，在 Reading 项目开发阅读清单，先给我看需求与原型。

运行需要支持本地插件、独立子 Agent 和会话标识的 Codex 环境。生成原型预览还需 Chrome。示例和本地面板可离线运行，Codex 本身按你的账号与网络设置工作。未配置飞书和 Langfuse 时使用本地材料和随包标准，不会出现远程原文或 Trace 链接。禁用和卸载步骤见安装指南。

## 从源码构建

源码包和源码工作区先执行以下命令。仓库市场入口由打包步骤生成，安装时请使用上面的解压目录。

```sh
npm ci
npm test
npm run build
node test/d1.mjs
npm run test:browser
npm run release:local
npm run test:release
```

需要 npm 网络或缓存、Chrome 和支持 plugin 命令的 Codex CLI。发行文件写入 `candidates/2.0.0-rc.1`。清单见 `distribution/source-files.txt`。CI 模板只供维护者审阅，未自动发布。

MIT © 2026 BuildFlow contributors。本候选版仅作私有验收，未提交官方目录。
