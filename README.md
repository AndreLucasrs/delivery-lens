# delivery-lens

English | [Português](README.pt-BR.md) · [npm](https://www.npmjs.com/package/delivery-lens) · [**Open in Orca**](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community) · [In Orca](#in-orca) · [CLI](#cli) · [In your agent](#in-your-agent) · [Use cases](#use-cases) · [Reference](docs/reference.md)

**See what a branch delivered, not just its diff.** One offline `report.html` with the request next to the delivery, architecture, flows and risks, plus every diagram as an `.excalidraw` file. Works with GitHub, GitLab, Azure DevOps, Bitbucket, Gitea or plain git.

![A Delivery Lens report with a sequence diagram](images/cover.png)

```mermaid
flowchart LR
    git[(git<br/>base..head)] --> extract[extract<br/>facts]
    pr[PR metadata<br/>optional] -.-> extract
    extract --> render[render]
    agent[Agent writes<br/>narrative.json<br/>optional] -.-> render
    render --> html[report.html]
    render --> ex[.excalidraw<br/>diagrams]
```

| Section | Source |
|---|---|
| Requested × delivered | card + spec, next to the diff |
| Change map, architecture, file graph | extracted from git |
| Systems touched: dependencies, API, database, infra, CI, config | extracted from git |
| Sequence flows, flowcharts, gaps, risks, tests | written by an agent, marked **AI** |
| Factory timeline: rounds, gate, reviews | [shine-software-factory](https://github.com/AndreLucasrs/shine-software-factory) jobs |

## In Orca

Install **Delivery Lens** from the community catalog ([Open in Orca](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community)), no npm needed. Pick a worktree, press **Generate report**: it opens in Orca's browser, and the diagrams open in the Excalidraw editor. **Ask an agent for the narrative** adds the AI sections.

## CLI

```bash
npm install -g delivery-lens       # Node 22+
delivery-lens run --repo . --out-dir /tmp/review       # base defaults to the merge-base with main
open /tmp/review/report.html
```

Add `--lang` for pt, en, es, de, fr, zh or ja. The agent instructions for the narrative are in [skills/delivery-lens/SKILL.md](skills/delivery-lens/SKILL.md).

## In your agent

The same skill ships as a plugin for each agent. Install the CLI first (above), then:

| Agent | Install |
|---|---|
| Claude Code | `/plugin marketplace add AndreLucasrs/delivery-lens`, then `/plugin install delivery-lens@delivery-lens` |
| Codex | `codex plugin marketplace add AndreLucasrs/delivery-lens`, then install it from `/plugins` |
| Gemini CLI | `gemini extensions install https://github.com/AndreLucasrs/delivery-lens` |
| Antigravity | `agy plugin install https://github.com/AndreLucasrs/delivery-lens` |
| Pi | `pi install npm:delivery-lens` |
| Cursor | Cursor marketplace (listing pending) |

![Installing the plugin in Claude Code and in Antigravity](images/use-agents.png)

OpenCode reads the skill from its skills folder:

```bash
mkdir -p ~/.config/opencode/skills/delivery-lens
curl -fsSL https://raw.githubusercontent.com/AndreLucasrs/delivery-lens/main/skills/delivery-lens/SKILL.md \
  -o ~/.config/opencode/skills/delivery-lens/SKILL.md
```

## Use cases

**In Orca.** Pick the worktree, set base and head, press **Generate report**. It opens in Orca's browser; the narrative written by your agent shows up marked **AI**.

```text
Delivery Lens panel (layers icon) → factory-sandbox · main → base main, head factory/bug-truncate → Generate report
```

![The Delivery Lens panel next to the report it opened in Orca's browser](images/use-orca.jpg)

**With Claude Code.** Ask for a review. Following [skills/delivery-lens/SKILL.md](skills/delivery-lens/SKILL.md), Claude runs `delivery-lens extract`, reads the diff, writes `narrative.json`, fixes what `validate` rejects and runs `render`.

```text
Review branch factory/bug-truncate against main with the delivery-lens skill. Write the report to /tmp/review.
```

![Claude Code fixing a rejected narrative.json, then rendering the report](images/use-claude-code.png)

**With Pi.** Same skill and prompt, with any model Pi reaches. No Orca needed.

```bash
pi --skill path/to/skill --model <provider/id>
```

[docs/reference.md](docs/reference.md) has the commands, providers, what gets extracted, the narrative and factory contracts, and tests. MIT.
