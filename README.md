# BuildFlow — Turn Codex prompts into tested features.

**English** · [简体中文](README.zh-CN.md)

**[Download the full package for macOS](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2.zip)** · [2.0.0-rc.2 pre-release notes](https://github.com/xujx1/BuildFlow/releases/tag/v2.0.0-rc.2) · [SHA-256 checksums](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/SHA256SUMS)

Follow a request from the first prompt to a tested change. BuildFlow runs on your Mac and tracks only tasks you start with `$buildflow`.

1. **Agree on the request.** Review the requirements and try a clickable prototype before implementation.
2. **Check the change.** Follow the build, tests and independent reviews across nine stages. Open a return arrow to see what failed and what passed on the next attempt.
3. **Learn from repeated work.** Ask Codex to compare recent requests through the read-only MCP tool. Decide which Skill to improve and which regression test to add.

[Quick start](#quick-start) · [Install the Codex plugin](#bring-a-request-to-codex) · [Workflow](#workflow) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)

## Quick start

1. Download the [full package](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2.zip) and double-click the ZIP to extract it. Move the `BuildFlow` folder to a location you can keep. Use a fresh directory for each upgrade.
2. Open `BuildFlow/index.html` for the offline illustrated guide. The ZIP includes the demo and Codex plugin. You can skip Git, npm and the build step.
3. To try the dashboard, install **Node.js 24** and **Python 3.9 or later**. In Terminal, type `cd` followed by a space, drag the extracted `BuildFlow` folder into the window and press Return. Then run these commands.

```sh
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

The first command should print `SQLite ready`. Open the local URL printed by the second command. The offline demo includes three sample requests and needs no Codex login or API key. [Explore a reopened request](#explore-the-demo), then press Ctrl+C to stop the demo and clear its data.

## Bring a request to Codex

**The full package includes the plugin.** If the demo is still running, stop it with Ctrl+C. Stay in the same `BuildFlow` directory. If you only want the plugin, download the [plugin ZIP](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.2/BuildFlow-2.0.0-rc.2-plugin.zip), extract it and open Terminal in its `BuildFlow` directory. Choose one package and keep the folder in place after installation.

Use a Codex CLI that supports local plugins, Node.js 24 and Python 3.9 or later. Prototype capture also requires Chrome.

```sh
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

Check that `codex plugin list` shows `buildflow@buildflow-labs` as `installed, enabled`. Start a fresh local Codex thread in a trusted project and try this prompt.

> $buildflow Add reading progress sync to my reading app. Show me the requirements and a clickable prototype before implementation.

Coding includes a real build, related integration checks and retesting after fixes. The local plugin records a local delivery decision. Private deployment requires separate configuration and authorization.

Codex must support thread identity and independent agents. Its account and network requirements still apply. The UI defaults to English. Select 简体中文 to switch. The workflow templates include Chinese instructions. Your own content stays in its original language.

## Explore the demo

On the demo dashboard, select **S5 · Coding** under **Reopened stages**, then open **Bookshelf · Reading progress sync** and select **Execution order**. Select **Back to requests** and clear the S5 filter to see all three requests again.

**Why did a completed feature need two rounds of coding?** The integration review failed on the first attempt. The orange line shows the return from verification (S6) to coding (S5). Open either stage to compare the attempts.

![Reading progress sync went back from verification to coding](docs/images/detail-en.png)

![Dashboard with three requests and one reopened stage](docs/images/dashboard-en.png)

## Workflow

```mermaid
flowchart TD
    A["S0 · Setup"] --> B["S1 · Requirements"]
    B --> C["S2 · Prototype"]
    C --> D["S3 · Technical design"]
    D --> E["S4 · Test plan"]
    E --> F["S5 · Coding and build"]
    F --> G["S6 · Verification"]
    G -->|Repair and retest| F
    G -->|Pass| H["S7 · Release decision"]
    H --> I["S8 · Knowledge capture"]
```

![Requests at three different stages of delivery](docs/images/requests-en.png)

## Review recurring problems

Connect the [read-only dashboard MCP tool](docs/distribution.md) to your own client. In Codex, try this question.

> Which stages did requests return to over the last 14 days? Count distinct requests and total returns separately. Flag inferred paths. Suggest one Skill improvement with a regression test.

BuildFlow supplies the records. Codex analyzes them. You choose whether to change a Skill. Local mode saves a project handbook. Publishing knowledge to external services needs separate configuration.

<details>
<summary>For contributors · Build and verify from source</summary>

Use these steps for development on macOS. You need Git, Node.js 24, Python 3.9 or later, Chrome, a Codex CLI that supports local plugins and npm access or a populated cache.

```sh
git clone https://github.com/xujx1/BuildFlow.git
cd BuildFlow
npm ci
npm test
npm run build
node test/d1.mjs
npm run test:browser
npm run release:local
npm run test:release
cd candidates/2.0.0-rc.2
shasum -a 256 -c SHA256SUMS
```

</details>

[Setup and removal](docs/distribution.md) · [Third-party notices](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors.
