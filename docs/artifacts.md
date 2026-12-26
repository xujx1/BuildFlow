# 阶段资料和交互原型

## 选择归档范围

飞书归档默认关闭。只有已获准的个人项目和个人飞书目录可以启用。先核对个人身份、目录和素材归属。把路径和目录标识放在本机环境变量中。以下命令在 BuildFlow 安装目录执行，`ROOT` 指向独立工作区，`PROJECT` 与该工作区的运行配置一致。

```sh
python3 -B client/approve.py enable --root "$ROOT" --project "$PROJECT" --folder "$FOLDER"
python3 -B client/approve.py disable --root "$ROOT"
```

两条命令分别启用和停用自动归档。可在启用时追加 `--run "$RUN"`，把授权限定到一次执行。启用命令只写本机配置。启用前已经完成且未登记的历史资料不会被补传。停用会阻止该项目的自动资料通过 MCP 继续上传，保留版本和回执。手动登记的独立授权不变。

自动归档只处理执行引擎提交的单个阶段文件。先核对项目、当前执行、轮次、阶段验收结果、正文和附件指纹。引擎还会等待需求与原型的人工确认。没有通过的材料不进入自动上传。归档服务不扫描工作区，也不会把草稿、提示词、源码目录或测试输出作为附件。上传前应删除私人链接、账号、凭据和未获准的信息，尤其需要手动核对图片及 HTML 内嵌资源。内容检测只能识别部分常见风险。

| 阶段 | 文件 | 节点资料 |
|---|---|---|
| 0 初始化 | init.md | notes |
| 1 需求 | requirements.md、prototype.html、preview.png | prd |
| 2 原型评审 | prototype.md | prototype |
| 3 技术方案 | design.md | design |
| 4 测试设计 | cases.md | test |
| 5 编码实现 | code.md | code |
| 6 验证 | verify.md | report |
| 7 发布 | release.md | release |
| 8 归档 | archive.md | review |

执行引擎在 `.local/buildflow/<执行标识>/<两位阶段号>-<三位轮次>/` 中登记上述产物。自动归档将通过核验的版本冻结到本机 `.local/approved-blobs/`，给飞书副本附加内容标记。相同版本重试复用回执。新版本独立登记，旧版本保留。站点只接收资料类型、所属执行和阶段、轮次、版本、同步状态及核验后的文档地址。请确保个人工作区忽略整个 `.local/`，不要提交或对外分享其内容。

## 需求原型

提交需求时用 `--html` 指定项目自己的单文件交互原型。所有样式、脚本、演示数据和图片均需可离线使用。默认用本机 Node、playwright-core 和 Chrome 生成预览，也可用 `--preview` 提供已核对的 PNG 文件。使用独立安装目录时，`BUILDFLOW_PLAYWRIGHT_ROOT` 可指向已安装 playwright-core 的项目根目录，`BF_CHROME` 可指定本机浏览器可执行文件。

提交后 PRD 同时提供本机预览入口、相对路径的离线 HTML 和 PNG。飞书副本附加预览图和可下载的 BuildFlow.html。手动启动预览时指定对应执行与轮次。

```sh
python3 -B client/artifacts.py preview --root "$ROOT" --run "$RUN" --attempt 1
```

在运行命令的同一台电脑打开 [交互原型](http://127.0.0.1:48761/)。服务只提供这一轮原型和 PNG 的内存副本，不显示目录和其他文件。切换轮次前按 Ctrl+C 关闭旧服务。跨设备访问请使用个人飞书文档的附件，下载后用浏览器打开 HTML。

## 回读和中断恢复

飞书连接依赖已登录个人身份的 lark-cli。MCP 服务可用 `python3 -B client/feishu_mcp.py --root "$ROOT"` 启动。工具 `archive_stage_document` 只接受当前技能执行自动登记并产生阶段资料事件的 `artifact` 标识。工具发现不会创建执行、上传资料或延长会话。服务必须收到宿主传入的 `CODEX_THREAD_ID`。缺少宿主身份、仅设置测试用 `BF_TASK`、项目或线程不匹配、执行过期或已结束时，工具不会列出任何文档，也会拒绝直接传入标识。手动登记的资料不通过 MCP 暴露。

同一会话有多次活跃执行时，用启动参数 `--project "$PROJECT" --run "$RUN"` 限定唯一执行，也可把自动归档授权限定到单次执行。工具调用时重新校验执行状态。手动审阅的 `docs/*.md` 可用 `python3 -B client/approve.py pin --help` 所列参数登记。PRD 同时提供原型和预览。

首次导入前写入待核回执。上传后核对返回的个人文档地址、标题和标记。PRD 还核对飞书预览块、离线附件名和下载后的 PNG、HTML 字节。回读失败时保留待核状态，不能据此把执行标成失败。正常重试使用同一技能任务下的同步命令。

```sh
python3 -B client/engine.py --root "$ROOT" --project "$PROJECT" sync "$RUN"
```

如导入响应丢失且回执没有地址，先在个人目录核对文档。已有文档时用下方命令绑定地址。命令先校验标题和标记。如果 PRD 尚缺附件，绑定成功后输出 `pending` 并保留地址。此时请再次执行同步补齐和核验附件，绑定命令本身不会重复导入或添加附件。归档标识可在本机 `.local/artifacts.json` 中查询。

```sh
python3 -B client/approve.py recover "$KEY" --root "$ROOT" --url "$DOC_URL"
```

只有人工确认导入未生效且目录中没有文档时，才使用 `recover "$KEY" --root "$ROOT" --retry-import`。只有确认上次附件写入未生效时才用 `--retry-media`。随后再次执行同步，更新节点回执。已结束的执行只允许重试已登记的相同版本。

旧 PRD 已在远程修订、本机旧登记指纹失效时，可用 `approve.py reconcile "$OLD_KEY" --root "$ROOT" --html "$HTML" --preview "$PNG" --marker "$NEW_MARKER"`。本地附件文件名须匹配飞书附件。此命令读取原文档并在新版本核对标题、各项标记、正文中的 BF 编号、预览图和 HTML 内容，保留旧记录。它不会改写远程正文或追加附件。若远程尚未更新，应先人工核准新版本并另行登记。

## 在当前项目查找历史经验

`search_buildflow_knowledge` 是同一 MCP 服务中的本机只读工具。先在已获准的个人工作区启用 OpenSpec 归档，再从当前项目的 BuildFlow 技能执行中查询。查询本身无需启用飞书。

```sh
python3 -B client/specs.py enable --root "$ROOT"
python3 -B client/feishu_mcp.py --root "$ROOT" --project "$PROJECT" --run "$RUN"
```

服务从宿主读取 `CODEX_THREAD_ID`，只接受仍有效的执行。知识查询需要工作区绑定文件 `.local/project.json`。启动参数指定的项目必须与该绑定一致。同一线程有多次活跃执行时，请指定 `--run`。工具参数不能指定工作区、文件路径、项目或历史执行。

调用时传入当前产品线和要查找的文字。下例查询企业业务产品的筛选经验。

```json
{"product":"b","query":"筛选","limit":3}
```

`product` 为 `b` 或 `c`，须与当前执行一致。`query` 为 1 至 64 个字符的普通文字，按子串匹配，忽略大小写。`limit` 默认为 5，可设为 1 至 10。返回的每条结果含归档摘要、产品线、历史执行标识和 OpenSpec 能力标识。

工具只查找本项目同一产品线已经完成、通过验收并有归档回执的记录。归档摘要须与本机历史执行留存的复盘内容一致。含路径、链接、疑似凭据、标记或超过 240 个字符的摘要会整条跳过。请在归档时写简短、可复用且不含隐私信息的经验，自动检测无法识别所有敏感信息。原始需求、讨论、任务清单和完整文档不作为搜索结果返回。工具发现不读取知识内容。停用本机归档后不再提供查询。
