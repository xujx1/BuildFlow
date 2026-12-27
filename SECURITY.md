# Security policy

## Reporting a vulnerability

For the current 2.0 release candidate, use **Report a vulnerability** in the repository's [Security tab](https://github.com/xujx1/BuildFlow/security) if available. If the option is absent, open an issue asking the maintainer for a private contact channel. Keep all vulnerability details out of public issues and pull requests.

Send only the version, impact, minimal synthetic reproduction and expected result through the private channel. Remove credentials, customer records, local paths, private links and task logs. If credentials have been exposed, disable the connection and revoke or rotate the credentials before reconnecting.

## Local data

Use a trusted, single-user machine. Processes on the same computer can read the loopback dashboard. Do not forward it to a shared network. The demo uses in-memory samples. Real projects store records under `.local` and `~/.buildflow-local`. Removing a plugin does not remove these records or revoke access to remote services. See [setup and removal](docs/distribution.md).

## 安全反馈与隐私

当前维护 2.0 候选版。请优先使用仓库 [Security 页面](https://github.com/xujx1/BuildFlow/security) 的 **Report a vulnerability** 私下报告。若没有入口，请在 Issue 中仅申请私下联系方式，切勿公开漏洞细节。

私下报告只需提供版本、影响、最小合成复现和预期行为。去除个人路径、凭据、真实需求、私有链接和日志。发生泄露时先停用连接、撤销或轮换凭据，再核实访问记录。

本机面板适用于可信的单用户电脑，同机进程可以读取回环端口。请勿转发至公网或共享网络。演示仅使用内存样本，真实项目在 `.local` 和 `~/.buildflow-local` 保留记录。卸载插件不会清理项目数据或撤销外部服务授权。详见[安装与恢复](docs/distribution.md)。
