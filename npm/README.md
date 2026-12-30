# delivery-lens

**See what a branch delivered, not just its diff.** A CLI and an agent skill that turn a git range into one offline `report.html`: the request next to the delivery, architecture, flows and risks, with every diagram also as an `.excalidraw` file. Works with GitHub, GitLab, Azure DevOps, Bitbucket, Gitea or plain git.

![A Delivery Lens report with a sequence diagram](https://raw.githubusercontent.com/AndreLucasrs/delivery-lens/main/images/cover.png)

## In Pi

```bash
pi install npm:delivery-lens      # the skill
npm install -g delivery-lens      # the CLI it runs (Node 22+)
```

Then ask Pi, with any model it reaches:

```text
Review this branch against main with the delivery-lens skill. Write the report to /tmp/review.
```

Pi follows the skill: `delivery-lens extract` collects the facts from git, the agent reads the diff and writes `narrative.json` (flows, gaps, risks, tests), `validate` checks it and `render` builds the report. Sections the agent wrote are marked **AI**.

## Without an agent

```bash
delivery-lens run --repo . --out-dir /tmp/review   # base defaults to the merge-base with main
open /tmp/review/report.html
```

`--lang` sets the report language: pt, en, es, de, fr, zh or ja.

## What the report shows

| Section | Source |
|---|---|
| Requested × delivered | card + spec, next to the diff |
| Change map, architecture, file graph | extracted from git |
| Systems touched: dependencies, API, database, infra, CI, config | extracted from git |
| Sequence flows, flowcharts, gaps, risks, tests | written by the agent, marked **AI** |

## Other agents

The same skill installs in Claude Code, Codex, Gemini CLI, Antigravity, OpenCode and Cursor, and there is a panel for [Orca](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community). Commands on [GitHub](https://github.com/AndreLucasrs/delivery-lens#in-your-agent).

[Reference](https://github.com/AndreLucasrs/delivery-lens/blob/main/docs/reference.md) · [Português](https://github.com/AndreLucasrs/delivery-lens/blob/main/README.pt-BR.md) · MIT
