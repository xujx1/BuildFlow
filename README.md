# BuildFlow — Turn Codex prompts into tested features.

**English** · [简体中文](README.zh-CN.md)

Follow a request from the first prompt to a tested change. BuildFlow runs on your Mac and tracks only tasks you start with `$buildflow`.

1. **Agree on the request.** Review the requirements and try a clickable prototype before implementation.
2. **Check the change.** Follow the build, tests and independent reviews across nine stages. Open a return arrow to see what failed and what passed on the next attempt.
3. **Learn from repeated work.** Ask Codex to compare recent requests through the read-only MCP tool. Decide which Skill to improve and which regression test to add.

[Quick start](#quick-start) · [Workflow](#workflow) · [Local plugin](#bring-a-request-to-codex) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE) · [2.0.0-rc.2](CHANGELOG.md)

**Why did a completed feature need two rounds of coding?** The integration review failed on the first attempt. The orange line shows the return from verification (S6) to coding (S5). Open either stage to compare the attempts.

![Reading progress sync went back from verification to coding](docs/images/detail-en.png)

## Quick start

On macOS, install Git, Node.js 24 and Python 3.9 or later. The demo uses three synthetic requests. It needs no Codex login or API key.

```sh
git clone https://github.com/xujx1/BuildFlow.git
cd BuildFlow
npm ci
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

Open the printed loopback URL. The three sample requests live in memory until you press Ctrl+C. The packaged demo works offline without an account, an API key or a browser extension. All screenshots use synthetic data.

1. Select **S5 · Coding** under **Reopened stages**. One request matches.
2. Open **Bookshelf · Reading progress sync**, then **Execution order** to see the return above.
3. Select **Back to requests** and clear the S5 filter to see all three requests.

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

## Bring a request to Codex

After the demo, stop the server with Ctrl+C. Run these commands from the source root with a compatible Codex CLI and Chrome installed. Extract the plugin into a fresh directory and keep it in place.

```sh
npm run release:local
unzip candidates/2.0.0-rc.2/BuildFlow-2.0.0-rc.2-plugin.zip -d candidates/local-plugin
cd candidates/local-plugin/BuildFlow
codex plugin marketplace add .
codex plugin add buildflow@buildflow-labs
codex plugin list
```

Start a fresh local Codex thread in a trusted project and try this prompt.

> $buildflow Add reading progress sync to my reading app. Show me the requirements and a clickable prototype before implementation.

The standard workflow covers setup, requirements, prototype, technical design, test planning, coding, verification, release and knowledge capture. Coding includes a real build, related integration checks and retesting after fixes. The local plugin records a local delivery decision. Private deployment requires separate configuration and authorization.

![Requests at three different stages of delivery](docs/images/requests-en.png)

The plugin needs a compatible Codex environment with thread identity and independent agents. Chrome is required for prototype capture. Codex account and network requirements still apply. The UI defaults to English. Select 简体中文 to switch. The underlying workflow templates include Chinese instructions. Your own content stays in its original language.

## Review recurring problems

Connect the [read-only dashboard MCP tool](docs/distribution.md) to your own client. In Codex, try this question.

> Which stages did requests return to over the last 14 days? Count distinct requests and total returns separately. Flag inferred paths. Suggest one Skill improvement with a regression test.

BuildFlow supplies the records. Codex analyzes them. You choose whether to change a Skill. Local mode saves a project handbook. Publishing knowledge to external services needs separate configuration.

## Build and verify from source

Start in the source root. Use a trusted macOS checkout with npm access or a populated cache, Chrome and a Codex CLI that supports local plugins.

```sh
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

The full archive includes an offline illustrated guide. Extract the full, plugin and source ZIPs separately. Compare checksums from a trusted channel. The source is open under MIT. The packaged demo works offline. Hosting and external integrations are optional.

[Setup and removal](docs/distribution.md) · [Third-party notices](THIRD_PARTY.md)

[MIT](LICENSE) © 2026 BuildFlow contributors.
