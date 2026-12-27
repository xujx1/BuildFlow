# 安全与隐私

本机模式只适合可信的单用户电脑。可访问回环端口的本机进程能读取面板，写入需本机密钥。不要将端口转发到公网或共享网络。只在信任的项目运行测试与构建。检查产物和测试输入，避免把真实个人信息、账号、日志、源码或密钥写进阶段文档。

仅当前候选版接受私有反馈。通过获得候选包的私有渠道联系维护者，提供版本、影响、最小合成复现与期望行为。不要公开漏洞细节、用户数据或密钥。若误传凭据，请停用连接、撤销并轮换，检查相关服务的访问记录后再启用。移除本机插件不会删除远端数据。

## Private candidate feedback

Keep the local service on a trusted single-user computer. Do not expose it to the network. Use the private channel through which you received this candidate to report an issue. Include the version and a minimal synthetic example. Omit credentials, real requests, customer records and machine paths. No public security contact has been designated for this candidate.
