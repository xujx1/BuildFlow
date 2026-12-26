# BuildFlow 需求存储实施计划

**目标** 保持现有九节点交互与事件格式，按项目和会话查需求，按执行查节点轮次、评审、产物与回退。

**实施方式** 在独立分支内按 BuildFlow 阶段推进，数据源是追加写入的事件。使用 Drizzle、D1、SQLite 与 Node 内置测试。

- [x] 在 test/projection.test.mjs 构造老库、无会话、晚到事件、重复和冲突，用 node --test test/projection.test.mjs 观察预期失败。
- [x] 更新 db/schema.ts，运行 npm run db:generate。只追加表与索引，对照 drizzle 日志检查原有 SQL 与快照不变。
- [x] 在 server/projection.mjs 分隔历史重建与请求处理。每次只核对有限执行，保留原始记录，使用 D1 事务批量更新，server/sqlite.mjs 提供同语义测试适配。
- [x] 在 server/api.mjs 接入增量同步和查询，scripts/build.mjs 组装 Worker。保持当前页面及旧接口，核对会话聚合、回退来源、文档版本、标题及离线重放。再次运行相同测试。
- [x] npm test、npm run build、node test/d1.mjs、node test/performance.mjs 和 npm run test:browser 覆盖本地、D1、容量及交互。独立评审差异。
- [x] 核对本人可见，发布前检查旧表仍可读。分批核验真实历史数量与关联，异常保留原始数据和旧读路径。只提交审过的原创文件。
