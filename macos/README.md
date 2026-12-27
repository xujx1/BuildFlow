# BuildFlow for Mac · 桌面预发布版

适用于 macOS 14 或更高版本。M 系列芯片选 `arm64`，Intel 芯片选 `x86_64`。应用内置 Node.js 24.24.0 和 Python 3.12.16，运行看板无需准备开发环境。

1. 解压对应 ZIP，双击 **BuildFlow.app**。默认打开含三条模拟需求的示例看板。点击「需求列表」可查看详情，切回「需求看板」可按阶段筛选。
2. 点击 **安装 Codex 插件**。安装器会查找本机支持插件的 Codex，配置本地插件市场并检查安装状态。安装前需要已有可用的 Codex。若检测到同名市场指向其他目录，安装器会保留原设置并提示冲突。
3. 点击 **打开项目**，选择可信的本地项目目录。项目代号默认使用文件夹名，可改成以英文字母或数字开头、只含英文字母、数字、短横线或下划线的代号，最长 56 位。用同一目录和代号可重新打开历史记录。
4. 在同一项目内新建 Codex 会话，试试「$buildflow 给我的阅读应用增加进度同步。项目代号 Reading。先给我看需求和原型」。把 Reading 换成上一步的代号。Codex 账号和项目自身的构建工具仍需单独准备，原型截图需要 Chrome。
5. 关闭窗口即停止该窗口的服务。切换项目也会停止前一个服务。请先结束活跃任务。演示数据只存在内存，项目数据保留在本机。

本预发布版仅有临时签名，未经 Developer ID 签名或 Apple 公证。macOS 可能会阻止首次打开。

## Desktop pre-release

Choose the ARM64 archive for Apple silicon or the x86_64 archive for Intel. On macOS 14 or later, unzip it and open **BuildFlow.app**. The demo opens inside the app with three synthetic requests. Node.js and Python ship with both the app and its plugin.

Select **Install Codex plugin** to use a compatible local Codex installation. Select **Open project**, choose a trusted folder and reuse its project ID in a new Codex thread. Start a prompt with `$buildflow`. Switching projects or closing the window stops the current local service. Finish active work first. The demo is temporary. Real project records persist locally.

The installer looks for Codex in the standard Codex and ChatGPT app bundles or as a CLI under /opt/homebrew/bin or /usr/local/bin. It copies the marketplace to `~/Library/Application Support/BuildFlow/desktop-2.0.0-rc.3` and registers it with Codex. It leaves a different existing marketplace untouched. To disable the plugin, use Codex plugin settings. See [storage and removal](../docs/distribution.md) before removing local files. The desktop preview has an ad hoc signature only. There is no Developer ID signature or Apple notarization. macOS may block the first launch.

## Maintainers

Build on macOS with Apple's command line tools, Node.js 24 and Python 3.9+. Run the check on a Mac matching the target architecture with a compatible Codex client. It uses temporary HOME and CODEX_HOME directories and synthetic records.

```sh
npm ci
npm run release:local
python3 -B macos/build.py x86_64
python3 -B macos/build.py arm64
python3 -B macos/check.py
```

The builder verifies the local full ZIP from the current checkout and downloads pinned [Node.js](https://nodejs.org/dist/v24.24.0/) and [python-build-standalone](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215) inputs. It verifies [input digests](SHA256SUMS) before extracting them and writes local previews under `candidates/desktop-2.0.0-rc.3`. Run `npm run release:local` again after editing the application or its documentation.

The application bundles the Node executable, CPython interpreter, selected Python library files and upstream notices. It excludes npm, pip, Tcl/Tk, Codex and Chrome. The notices ship under `Contents/Resources/BuildFlow/plugins/buildflow/runtime/portable/licenses` and the Python standard library directory.
