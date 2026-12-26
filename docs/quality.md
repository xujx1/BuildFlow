# BuildFlow 1.4 使用说明

进入当前项目的执行记录，点「质量趋势」，可以按 B 端或 C 端、阶段产物和原有筛选条件查看按日统计。点需求进入详情，展开「本次执行的评分与测试明细」。选择节点可查看旧轮次、文档、改分和扣分。

## 什么算一次变更

在已启用 BuildFlow 的活动任务内，新增范围用 add，替换要求用 revise，用户驳回用 reject，失败重试用 retry，修复回到编码用 repair。所有决定只在本机保存原文。站点仅接收版本、来源轮次和原因分类。普通对话不会自动触发记录。

发布前修订将重新进入需求澄清。此前完成的后续节点保留为历史证据，须按新版本重新确认。已归档任务不能重新打开。同会话再次启用时自动关联同项目同产品线最近完成的执行。

## 记录和复核

项目内安装版的命令前缀为 `./.buildflow/run --project ExampleSite`。以下仅展示合成输入格式，每次使用实际项目的正确 RUN。每条输入只用于真实发生且获准登记的事实。代号在上传前按执行生成摘要。勿传入正文或用户原话。

```sh
./.buildflow/run --project ExampleSite add RUN --decision "增加筛选条件"
./.buildflow/run --project ExampleSite assess RUN < one-event.json
./.buildflow/run --project ExampleSite meter RUN --turn TURN < scoped-events.jsonl
```

每次 assess 接收一条 JSON。stage 和 attempt 可选，默认指向当前轮次。若要指定其他目标，两者都应填写。阶段从 0 开始，轮次从 1 开始。

```jsonl
{"metric":"case","ref":"case-A","requirement":"point-A","result":"planned"}
{"metric":"case","ref":"case-A","requirement":"point-A","result":"passed"}
{"metric":"rescore","ref":"change-A","stage":1,"attempt":1,"reason":"evidence","score":92}
{"metric":"defect","ref":"issue-A","sourceStage":1,"sourceAttempt":1,"reason":"scope","points":5}
{"metric":"resolved","ref":"issue-A"}
{"metric":"signoff","ref":"sign-A","accepted":true,"score":90}
```

- 先登记所有待测验收点，含未执行项。执行率为已执行用例除以登记用例，跳过仍计入分母。通过率只统计已执行用例。验收点覆盖率以至少执行过一条用例的登记验收点计数。复测沿用同一用例和验收点标识。
- 复评需要已有的独立初评。原因可以是新增证据、评分纠正、回归问题或规则澄清。原始分不会被修改。调整后分数为最近一次独立评审或复评分减去确认扣分，最低为零。修复单独记录，不抹除曾经发生的扣分。
- 人工签收使用用户明确给出的整数分数和结论，需在任务归档前记录。签收不替代阶段审批或发布授权。首稿采纳率仅含具有明确接受或拒绝决定的首轮产物。每次新执行单独计一次首轮。
- 需求周期从最早一次执行开始算到最近一次结束或当前快照。去重时长合并有交集的执行区间，包含区间内等待时间。事件时钟倒退、起点缺失或序号不完整时不计算整项时长。

## 用量来源

仅使用一种计数来源。独立命令行可读取 turn.completed，宿主也可向 meter 转发当前回合的 thread/tokenUsage/updated 通知。接收端校验会话和回合，只累计 last 的输入和输出，total 只用于识别重复通知。此前未收到的通知无法追溯。宿主须提供事件流，安装技能不会自动获得桌面宿主的全部计数。

费用仅接收单回合真实上报的 cost_micros，单位为百万分之一美元。不得依据套餐价或模型名称自行推算。无数据时显示未采集。报表按执行最近活动日分组，仅统计该项目已收到的记录，不能作为账单。
