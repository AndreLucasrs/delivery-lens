---
name: delivery-lens
description: Build a visual "what was delivered" review (report.html + .excalidraw diagrams) for a git range on any provider (GitHub, GitLab, Azure DevOps, Bitbucket, Gitea). Use at the end of a task, PR or factory job, or when asked for a visual recap of a diff.
---

# delivery-lens

You (the agent) write only `narrative.json`. The tool extracts facts and renders.

The `delivery-lens` CLI (Node 22+) must be on PATH. If `command -v delivery-lens` finds nothing, stop and ask the person to install it with `npm install -g github:AndreLucasrs/delivery-lens`; do not install it yourself. The schema ships with the CLI, at `$(npm root -g)/delivery-lens/schema/narrative.schema.json`.

## Steps

1. **Extract** (deterministic facts):
   ```bash
   delivery-lens extract --repo <repo> [--base <rev>] [--head <rev>] [--worktree] --out <out>/extraction.json
   ```
   No `--base`: merge-base with the remote default branch. Add `--worktree` for uncommitted work.

2. **Read** the diff and the extraction:
   - `git diff <base>..<head>` (use `range.base` / `range.head` from extraction.json)
   - In extraction.json, look at `files`, `systems`, `importGraph`, `commits`.
   - If there is a factory job dir, read `job.json`, `intake.md`, `spec.md` and `round-N/*`.

3. **Write** `<out>/narrative.json` following the schema (above):
   - `summary.requested`: what the card/spec/PR asked for. Leave it out if you don't know.
   - `summary.delivered`: what the diff actually does. 1 to 5 sentences.
   - `summary.gaps`: requested but missing, or delivered but not requested.
   - `flows`: 1 to 3 sequence diagrams of runtime paths the diff adds or changes. Set `changed: true` on new or altered steps.
   - `flowcharts`: decision logic the diff adds, if any.
   - `risks` (low/medium/high) and `tests.evidence`. Use `result: "unknown"` for anything you did not run.
   - Put `files` on every claim. Each path must appear in the diff.

   Rules: only claim what the diff shows. No guesses about code you did not read. No secrets or token values. Keep labels short (they go inside diagram boxes).

4. **Validate and render**:
   ```bash
   delivery-lens validate <out>/narrative.json --extraction <out>/extraction.json
   delivery-lens render --extraction <out>/extraction.json --narrative <out>/narrative.json \
     [--context <factory-job-dir>] --out-dir <out> [--lang en]
   ```
   `--lang` (pt, en, es, de, fr, zh, ja; default pt) only translates the report chrome. Write the narrative in the language the reader wants and pass the matching `--lang`.
   Fix every validation error (exit code 2) and re-run. Treat warnings about cited files as hints to fix.

5. **Report** the path to `<out>/report.html` and the `.excalidraw` files. Do not paste their contents.

## Minimal narrative

```json
{
  "version": "1",
  "agent": { "name": "your-agent-name" },
  "summary": { "delivered": "Adds POST /orders and the Order table.", "requested": "Customers can place orders." },
  "flows": [{
    "id": "place-order", "title": "Place order",
    "participants": [{ "id": "c", "label": "Client", "kind": "actor" }, { "id": "api", "label": "API" }],
    "steps": [{ "from": "c", "to": "api", "message": "POST /orders", "changed": true, "files": ["server/routes.js"] }]
  }]
}
```

A full example ships with the CLI, at `$(npm root -g)/delivery-lens/examples/narrative.example.json`.
