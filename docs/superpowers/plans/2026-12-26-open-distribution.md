# BuildFlow 2.0.0-rc.1 私有候选发行实施计划

目标是让个人用户在 macOS 从空目录启动九节点示例，再按需接入自己的项目。保持现有页面和数据库兼容，禁止部署和公开提交。使用 Node 24、Python 3.9+、SQLite、Chrome 和 Codex CLI。

## 1. 本机体验与项目数据

- [x] 在 test/release.test.mjs 先断言试用入口、真实项目写入读回与越权拒绝。用 node --test test/release.test.mjs 观察缺失入口。
- [x] 在 scripts/bf.py 和 server/standalone.mjs 实现试用和项目启动，在 server/local.mjs 绑定指定项目，复跑同一测试。
- [x] 在临时用户目录模拟停服和恢复，确认旧数据可读且仅发送待发事件。

## 2. 插件和文档

- [x] 在 distribution 和 plugins/buildflow 定义仓库市场和显式调用入口，使用隔离配置验证发现、安装、禁用和卸载。
- [x] 编写双语指南、许可及第三方说明。在手机宽度检查离线快速开始页和键盘操作。

## 3. 打包与交付

- [x] scripts/release.py 只读取清单内的源码与锁定依赖，构建三个 ZIP。复建并比对 SHA256SUMS，注入不安全文件复验拒绝路径。
- [x] npm test、npm run build、node test/d1.mjs 和 npm run test:browser 检查回归，在解压目录运行插件和试用冒烟测试。交付私有文件，等候本轮验收。
- [x] 在一次性目录模拟插件版本切换与回退，检查停服重启后原需求仍可读。真实站点没有变更。

## 验证边界

解压样本只验证显式引擎调用和本地插件发现。自然语言选中、实体手机、第三方新账号与公开市场不在本轮实测结论内。
