# Contributing to BuildFlow

[English](#first-change) · [简体中文](#首次贡献)

## First change

1. Try the [local demo](README.md#quick-start). Open an issue with a small synthetic example, expected behavior, observed behavior and your OS, Node.js and Python versions. For sensitive reports use [SECURITY.md](SECURITY.md).
2. Fork the repository, create a branch and add a failing test for the behavior. Keep the change focused. Include only material you can distribute under MIT. Document third-party sources and their licenses.
3. Run the original test again, then `npm test` and `npm run build`. For UI changes run `npm run test:browser` and check both languages on a narrow screen. For packaging changes follow [the source checks](README.md#build-and-verify-from-source) and review every addition to `distribution/source-files.txt`.
4. Open a pull request. Include the reason, steps to reproduce, test results and untested cases. Use synthetic screenshots. Leave out credentials, local profiles, private URLs, customer records and task history.

## 首次贡献

先运行[本机示例](README.zh-CN.md#快速开始)，用合成数据说明复现步骤、预期、实际结果和环境版本。敏感问题请按[安全政策](SECURITY.md)私下反馈。

从自己的 fork 创建分支，先写失败用例，再提交聚焦问题的改动。仅提交有权按 MIT 分发的内容，说明第三方来源与许可。修复后复跑原用例、`npm test` 与 `npm run build`。页面改动需运行 `npm run test:browser`，验证中英文及窄屏。分发改动需按[源码验证说明](README.zh-CN.md#从源码构建与验证)复建并逐项复核白名单。提交 PR 时列出原因、复现步骤、测试结果与未覆盖项。请勿附上真实需求、私有地址、密钥、会话记录或个人配置。
