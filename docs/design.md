# BuildFlow 1.1 · 技术方案与实施任务

2026-12-26 · 设计待评审。依据已确认的产品目标，包含阶段详情与飞书归档补充。首批验证仅使用合成数据和本项目原创文档。

## 1. 系统边界

Codex 在个人项目中运行。Client 把允许的结构化事件送往 Server。浏览器通过身份校验后查询自己的记录。站点不接管执行、不依赖额外模型。页面公开演示与私人工作区分开，数据和链接不能互相注入。

现有独立原型只有内存样例，未接入生产接口和数据库。此次为新设计，没有存量数据、原系统接口迁移或回填。原型中的时长分配和顺序推进只用于演示。正式版由真实事件驱动，未采集的阶段保持未知。

## 2. 读写路径

1. Client 仅处理显式启用的个人工作区。项目、设备、轮次使用生成的标识，不以绝对路径或主机名命名。记录动作枚举及白名单统计字段，拒收对话原文、工具内容和凭据。
2. 每次执行有独立 run。阶段进入、等待、恢复、失败、跳过、完成分别上报。重试增加 attempt，发布前修订保留当前 run、标记原轮次并回到需求，已结束后的迭代产生新 run 并指向上一轮。当前状态按序号计算，不按抵达顺序覆盖。
3. 写入本地待发队列后异步发送，未确认时按原序号重试。服务端从设备授权获取用户和设备，禁止客户端自报所有者。断网不阻塞 Codex。
4. Server 预期采用 Sites Worker 和 D1。真实页面用登录身份隔离读请求，匿名页只加载合成样例。外部写入需单独的设备注册、凭据吊销与限流。上线前验证非浏览器接入条件。
5. 仅对已授权项目发送去标识的 Langfuse 指标，失败单独报告。停用时无网络调用。

## 3. 阶段与飞书文档

点概览节点或耗时行打开同一详情。每轮显示状态、时间、事件摘要、产物与核验结果。用户选择轮次时不能切换到其他任务的文档。没有执行证据时只展示已有材料。

本机用受限 MCP 工具调用飞书 CLI。仅允许登记的 Markdown 及已核对的内容摘要，调用者不能传任意路径、文件夹或正文。归档键包含项目、run、阶段、轮次、产物和版本。请求前保存待核记录，成功后立即保存文档定位信息，再通过飞书读取正文标记。相同内容重复提交复用原记录。变更需要新版本。超时且未拿到链接时停止重复创建，人工查明是否落库。

首批只归档需求文档、原型说明和技术方案。原始 Trace、源代码、环境变量、未授权附件不进入飞书。当前映射保存在本机忽略目录，未来私有站点按所属用户查询。链接不等于阅读权限，不授予公开访问。飞书失败只改变文档状态，不能修改阶段的执行结论。

## 4. 接口变更

以下 HTTP 接口均拟新增，尚未上线。设备写请求使用独立授权，浏览器读请求使用站点身份。匿名返回 401，越权资源按不存在处理。参数不合法返回 400，限流返回 429，临时故障返回 503。

| 请求 | 入参 | 返回与边界 |
|---|---|---|
| POST /v1/events | run、seq、occurred、payload | 新增 201，同内容重放 200，同序号异内容 409。拒绝未知字段 |
| GET /v1/runs | 项目、时间区间、设备、状态、游标 | 按当前用户过滤，最新状态和缺口，默认 30 条 |
| GET /v1/runs/{device}/{run} | 设备与执行标识 | 有序事件、阶段状态、轮次和授权文档引用 |
| GET /v1/devices | 无 | 当前用户的设备和最近心跳 |

payload 按 kind 区分心跳、阶段、产物。阶段包含 project、mode、stage、attempt、state、累计 tokens 和可选 reasonCode、previousRun。技术值限制为短标识、枚举及非负整数。产物记录只含归档键和经核验的文档引用。事件读写前均校验归属。心跳使用保留 run 标识 @heartbeat，单调序号跨进程持久保存。时间按 UTC 毫秒保存。重复时对比规范化 payload 与发生时间，received 由服务器生成。不得把接收时间视作任务发生时间。

## 5. 数据库变更

新 D1 数据库设计。单张追加事件表同时保存过程、归档结果与心跳。owner 隔离用户，device、run、seq 保证重放幂等，occurred 与 received 区分发生和传输延迟，payload 按事件类型保存经校验的内容。联合主键支持详情查询，最近接收时间索引用于增量拉取。先避免维护第二份可变状态。历史体量增大后按压测结果评估快照。下列为本地 SQLite 设计演练，尚未在 D1 执行。

### 建表

```sql
CREATE TABLE events (
  owner TEXT NOT NULL,
  device TEXT NOT NULL,
  run TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK(seq >= 1),
  occurred INTEGER NOT NULL CHECK(occurred >= 0),
  received INTEGER NOT NULL CHECK(received >= 0),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY (owner, device, run, seq)
) WITHOUT ROWID;
CREATE INDEX recent_events ON events(owner, received DESC);
```

### 插入与去重

```sql
INSERT INTO events(owner,device,run,seq,occurred,received,payload)
VALUES (:owner,:device,:run,:seq,:occurred,:received,:payload)
ON CONFLICT(owner,device,run,seq) DO NOTHING;
```

### 执行详情读回

```sql
SELECT device, run, seq, occurred, received, payload FROM events
WHERE owner = :owner AND device = :device AND run = :run
ORDER BY seq;
```

### 最新阶段事件与缺口

```sql
WITH ranked AS (
  SELECT device, run, seq, occurred, received, payload,
    row_number() OVER (PARTITION BY device, run ORDER BY seq DESC) AS pos,
    count(*) OVER (PARTITION BY device, run) AS seen
  FROM events WHERE owner = :owner AND run <> '@heartbeat'
)
SELECT device, run, seq, occurred, received, payload, seq - seen AS missing
FROM ranked WHERE pos = 1 ORDER BY occurred DESC, device, run;
```

### 设备心跳

```sql
SELECT device, max(received) AS last_seen FROM events
WHERE owner = :owner AND run = '@heartbeat' GROUP BY device;
```

### 空库回滚演练

```sql
-- Only for an empty, isolated rehearsal database. Abort if records exist.
SAVEPOINT undo_initial;
CREATE TEMP TABLE empty_guard (n INTEGER CHECK(n = 0));
INSERT OR ROLLBACK INTO empty_guard SELECT count(*) FROM events;
DROP TABLE empty_guard;
DROP INDEX recent_events;
DROP TABLE events;
RELEASE undo_initial;
```

最新事件查询用于检查缺口。正式状态计算需在授权的单次事件序列中过滤心跳和产物，仅用阶段事件聚合。真实审批不允许从上传成功反推。既有数据不删表回滚，先关闭写入并回退应用，保留可用记录。正式迁移前由维护者验证备份、读回和恢复窗口。

## 6. 性能、监控与容灾

建议以 10 个模拟设备、1 万条事件验证，列表响应 P95 低于 500 毫秒，正常接收后 5 秒内页面可见。心跳假定每 30 秒一次，超过 90 秒显示失联。需验证补报不会伪造心跳。指标包括上报延迟、缺口数、拒收量、飞书待核数量。无生产基线，以上为待测目标。

读取失败保留最后一次快照并标注时间。写入失败保留待发记录，身份错误暂停。无权限不能展示文档正文或泄露标题。个人项目删除和保留期限须在真实采集前明确。

## 7. 交付顺序和验收

| 任务 | 负责侧 | 验收条件 | 验证方法 |
|---|---|---|---|
| T1 节点与轮次 | 页面 | BF03–06、BF13 | 桌面、窄屏及键盘点击，验证未开始与历史轮次 |
| T2 产物归档 | Client | BF12–15 | 上传原创资料并回读，重试不重复创建，拒绝未登记文件 |
| T3 执行事件 | Client | BF02、BF07–08 | 合成事件覆盖断网、重放、失败和重试 |
| T4 查询与权限 | Server | BF01、BF05、BF08、BF10–11 | 双用户越权、匿名空态、缺口修复及跨端查询 |
| T5 指标与站点验证 | 维护者 | BF09–12 | 禁用观测、服务故障、静态资源扫描及发布授权 |

本地验证通过后继续审查设备认证、真实事件来源、D1 兼容性和文档权限。仅在明确授权后开通真实采集、部署或发布。公开页面与个人数据查询分开上线。
