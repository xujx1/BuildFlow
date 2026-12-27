# BuildFlow — Turn Codex prompts into tested features.

**English** · [简体中文](README.zh-CN.md)

**[Download for Apple silicon (M series)](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/BuildFlow-2.0.0-rc.3-macOS-arm64.zip)**　|　**[Download for Intel Mac](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/BuildFlow-2.0.0-rc.3-macOS-x86_64.zip)**

macOS 14 or later · [2.0.0-rc.3 pre-release notes](https://github.com/xujx1/BuildFlow/releases/tag/v2.0.0-rc.3) · [SHA-256 checksums](https://github.com/xujx1/BuildFlow/releases/download/v2.0.0-rc.3/SHA256SUMS)

Open **Apple menu → About This Mac**. Choose Apple silicon if **Chip** shows an Apple M-series chip, or Intel if **Processor** shows Intel.

> This pre-release has an ad hoc signature only. It has no Developer ID signature or Apple notarization. macOS may block the first launch.

Follow a request from the first prompt to a tested change. BuildFlow runs on your Mac and tracks only tasks you start with `$buildflow`.

1. **Agree on the request.** Review the requirements and try a clickable prototype before implementation.
2. **Check the change.** Follow the build, tests and independent reviews across nine stages. Open a return arrow to see what failed and what passed on the next attempt.
3. **Learn from repeated work.** Ask Codex to compare recent requests through the read-only MCP tool. Decide which Skill to improve and which regression test to add.

[Quick start](#quick-start) · [Install the Codex plugin](#bring-a-request-to-codex) · [Workflow](#workflow) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)

## Quick start

1. Download the ZIP for your Mac, double-click to extract it and drag **BuildFlow.app** to **Applications**.
2. Double-click **BuildFlow**. The dashboard opens in a desktop window with three sample requests. Select **简体中文** to switch to Chinese.
3. [Explore a reopened request](#explore-the-demo). Closing the window stops the local service and clears the demo data.

The desktop app includes Node.js and Python. Try the dashboard without a terminal, a source build, a Codex login or an API key.

## Bring a request to Codex

1. Make sure your Mac has a version of Codex that supports local plugins. Select **Install Codex plugin** in the toolbar and wait for **Installed**.
2. Select **Open project**, choose a trusted folder and confirm its project ID. Reuse that folder and ID to reopen your history.
3. Start a new Codex thread in the same project. Replace `Reading` in this prompt with your project ID.

> $buildflow Add reading progress sync to my reading app. Use project ID Reading. Show me the requirements and a clickable prototype before implementation.

The installer preserves any existing marketplace with the same name and a different source. To switch versions, [back up your data and remove the previous plugin and marketplace](docs/distribution.md). Prototype capture requires Chrome. Your project still needs its own build tools. Finish active work before switching projects or closing the window.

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
cd candidates/2.0.0-rc.3
shasum -a 256 -c SHA256SUMS
```

See [macOS packaging and verification](https://github.com/xujx1/BuildFlow/blob/v2.0.0-rc.3/macos/README.md) to build the desktop app.

</details>

[Setup and removal](docs/distribution.md) · [Third-party notices](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors.
