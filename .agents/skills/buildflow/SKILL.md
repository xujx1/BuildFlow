---
name: buildflow
description: 仅当用户明确调用 $buildflow 或要求使用 BuildFlow 技能开展本次研发时启用。记录当前个人任务的阶段证据，生成并归档允许的文档。普通问答、其他技能和仅查看状态均不得开启上报。
---

# BuildFlow 研发技能

仅在用户选定的个人工作区执行。不要读取其他项目。不得安装全局钩子、扫描会话日志、上传对话或代码。没有明确调用本技能时不执行下列命令。

1. 在项目根目录执行 python3 client/flow.py start --skill buildflow --mode standard --category site。按实际选用 quick、standard 或 professional 模式，类型可选 site、dashboard、tool、prototype、game、miniapp、app、service。保存返回的 run，后续使用同一个 run。迭代传 --previous 上一轮标识。
2. 按 resources/stages.json 中的九个阶段执行。进入阶段前运行 python3 client/flow.py stage RUN 阶段号 running。阶段号从 0 起。确认需求、原型、发布授权等环节等待时上报 waiting 并传 --reason approval。只能在真实工作完成后报告 done，明确裁剪才报 skipped。失败传 failed 和 --reason，重试增加 --attempt。多次上报的 --tokens 始终为累计值，不可估算。只传枚举或数字。
3. 生成的个人文档由负责人核对内容和目标目录后固定摘要。PRD 含可操作 HTML、合成截图和使用说明。已批准的材料随阶段结束自动调用归档，飞书回读通过才关联链接。材料未登记时留在本机。不要把上传状态当作验收。
4. 未授权发布时不得部署。任务最后一步有证据后上报 completed 并结束本轮，失败待重试时保留失败状态。网络不可用时本机保留待发事件，执行 python3 client/flow.py flush RUN 可补报。不要从其他任务补报。
