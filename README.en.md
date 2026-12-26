# BuildFlow

Follow a Codex request from setup to knowledge capture through nine stages. One Codex thread represents one request. Inspect artifacts, reviews, timing and returns by selecting a node. Tracking starts only when you explicitly invoke `$buildflow`.

[中文](README.md) · [Operator guide](docs/distribution.md) · [Security](SECURITY.md) · [Notices](THIRD_PARTY.md)

## Request list

Each row represents a Codex thread. Filter by project, stage or status to see which requests need your attention. Both screenshots use synthetic data from the local demo.

![Three requests in the local demo, one complete, one running and one awaiting confirmation](docs/images/requirements.png)

## Request details

Open the first request and select **执行顺序** (execution order). The orange dashed line shows a return from integration testing (S6) to coding (S5). The entry below the graph explains that the AI review failed. Select a node to inspect each round’s artifacts and scores.

![Nine stages with a return from S6 to S5 after a failed AI review and a successful second round](docs/images/requirement-detail.png)

## Try locally on macOS

Use Node.js 24 and Python 3.9+. Verify all three archives against the checksums received through a trusted channel. Extract each archive into a separate empty directory.

```sh
shasum -a 256 -c SHA256SUMS
unzip BuildFlow-2.0.0-rc.1.zip
cd BuildFlow
open index.html
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

Visit the printed loopback URL to explore the sample requests. Ctrl+C clears the in-memory samples. The demo needs no account or network. The illustrated start page ships in the full archive only. The interface and workflow instructions are in Chinese.

## Install the local plugin

From the extracted full or plugin directory, keep the directory in place and run

```sh
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

Open a fresh local Codex thread in a personal project and ask “$buildflow use the C product workflow for Reading to add a reading list. Show me the requirements and prototype first.” Codex needs local plugins, a thread identity and independent agents. Prototype capture needs Chrome. Codex account and connectivity requirements still apply. Feishu and Langfuse are optional. Local mode uses bundled rules. Only use the loopback server on a single-user computer.

Stop the server and remove the plugin with `codex plugin remove buildflow@buildflow-labs` and `codex plugin marketplace remove buildflow-labs`. Keep a backup of the project’s .local directory and ~/.buildflow-local. Uninstalling keeps these files.

## Build from source

With npm access, Chrome and Codex CLI, run `npm ci`, `npm test`, `npm run build`, `node test/d1.mjs`, `npm run test:browser`, `npm run release:local` and `npm run test:release`. Install from the resulting archives under candidates/2.0.0-rc.1. This is a private candidate. No official marketplace submission.

MIT © 2026 BuildFlow contributors.
