# BuildFlow — Turn Codex prompts into tested features.

**English** · [简体中文](README.zh-CN.md) · [Local setup](docs/distribution.md) · [Privacy](SECURITY.md) · [Third-party notices](THIRD_PARTY.md)

BuildFlow is a local-first delivery workflow for Codex. Start a request with `$buildflow`, approve the requirements and prototype, then follow implementation, tests and release decisions in your browser. Only explicitly requested tasks are tracked.

**Why did a completed feature need two rounds of coding?** The integration review failed on the first attempt. The orange line shows the return from verification (S6) to coding (S5). Open either stage to compare the attempts.

![Reading progress sync went back from verification to coding](docs/images/detail-en.png)

## Try it on your Mac

With Node.js 24 and Python 3.9+ installed, extract the full or plugin archive into an empty directory and run these commands from the extracted BuildFlow folder. **From source**, run `npm ci` in the source root first.

```sh
python3 scripts/bf.py doctor
python3 scripts/bf.py demo
```

Open the printed loopback URL. The three sample requests live in memory until you press Ctrl+C. The packaged demo works offline without an account, an API key or a browser extension. All screenshots use synthetic data.

1. Select **S5 · Coding** under **Reopened stages**. One request matches.
2. Open **Bookshelf · Reading progress sync**, then **Execution order** to see the return above.
3. Select **Back to requests** and clear the S5 filter to see all three requests.

![Dashboard with three requests and one reopened stage](docs/images/dashboard-en.png)

## Bring a request to Codex

From the extracted full or plugin folder, install the local plugin. Keep that folder in place. For source builds, generate the archives first using the steps below.

```sh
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

## Build the private release candidate

Use a trusted macOS checkout with npm access or a populated cache, Chrome and a Codex CLI that supports local plugins.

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

The full archive includes an offline illustrated guide. Extract the full, plugin and source ZIPs separately. Compare checksums from a trusted channel. This candidate is for private testing. No public registry or hosted service is required for the packaged demo.

[MIT](LICENSE) © 2026 BuildFlow contributors.
