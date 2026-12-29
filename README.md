# delivery-lens

English | [Português](README.pt-BR.md)

A visual review of what was delivered between two git revisions: a `report.html` (a single file that works offline) and one `.excalidraw` file per diagram. It puts the request next to the delivery and shows the change map, the affected architecture, the systems touched (dependencies, API, database, infra, CI, config), flows as sequence diagrams and flowcharts, the factory timeline, risks, tests and the per-file diff.

The idea comes from GitHub Next Projections, without depending on GitHub.

Related repos:

- [orca-software-factory](https://github.com/AndreLucasrs/orca-software-factory): the `factory` CLI calls delivery-lens at the end of each job to render its report.
- [orca-software-factory-plugin](https://github.com/AndreLucasrs/orca-software-factory-plugin): an Orca panel that opens those reports.

## Use it in Orca

[Open in Orca](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community), or search "Delivery Lens" in Orca's community plugins. No npm install: the plugin runs this repo's own `src/`.
The panel picks a worktree open in Orca (base and head pre-filled), generates the report into `<worktree>/.delivery-lens/` (kept out of git via `info/exclude`) and opens it in Orca's browser; each `.excalidraw` diagram opens in Orca's editor.
Optionally it starts your agent CLI (`claude` by default, set in the plugin settings) in an Orca terminal to write `narrative.json`, then re-renders. Recent reports stay listed per worktree.

## Install

Node 22 or newer (developed on 24). No npm dependencies.

```bash
npm install -g github:AndreLucasrs/delivery-lens
delivery-lens --help
```

From a clone, `npm link` or `node bin/delivery-lens.js` works too.

## Why provider-agnostic

The main input is git: `--repo`, `--base`, `--head`. Everything that matters for understanding the delivery is in the diff, and the diff is the same on GitHub, GitLab, Azure DevOps, Bitbucket or Gitea. The provider only adds optional PR/MR metadata (title, description, author, work items, CI status). Without a CLI or token, the report simply leaves that part out.

| Provider | Detected from the remote | Metadata via |
|---|---|---|
| GitHub | `github.com`, GHE | `gh pr view` |
| GitLab | `gitlab.com`, `gitlab.*` | `glab mr view` |
| Azure DevOps | `dev.azure.com`, `ssh.dev.azure.com`, `*.visualstudio.com` | `az repos pr list` + work items + policies |
| Bitbucket Cloud | `bitbucket.org` | REST with `BITBUCKET_TOKEN` or `BITBUCKET_USERNAME` + `BITBUCKET_APP_PASSWORD` |
| Gitea/Forgejo | `codeberg.org`, hosts containing `gitea`/`forgejo` | `tea pulls list` |

`--provider <name>` forces a provider; `--provider none` turns the lookup off. Credentials in the remote (`https://user:token@host/...`) are stripped before anything is written. Tokens are never printed, logged or stored, and the CLIs' stderr is discarded.

## Quick start

```bash
delivery-lens run --repo ../my-project --out-dir /tmp/review
open /tmp/review/report.html
```

With a narrative and factory context:

```bash
delivery-lens extract --repo ../my-project --base origin/main --head HEAD --out /tmp/review/extraction.json
# an agent writes /tmp/review/narrative.json (see skill/SKILL.md)
delivery-lens render --extraction /tmp/review/extraction.json \
  --narrative /tmp/review/narrative.json --context ../my-project/factory/jobs/job-0001 --out-dir /tmp/review
```

Commands:

```
delivery-lens extract  [--repo .] [--base <rev>] [--head HEAD] [--worktree] [--provider auto|github|gitlab|azure|bitbucket|gitea|none] [--out extraction.json]
delivery-lens render   --extraction <file> [--narrative <file>] [--context <dir>] [--out-dir <dir>] [--lang <code>]
delivery-lens run      extract + render (same options; --out-dir defaults to ./delivery-lens-out)
delivery-lens validate <narrative.json> [--extraction <file>]
```

Without `--base`, it uses the merge-base of `--head` with the remote's default branch (`origin/HEAD`, then `origin/main`, `origin/master`…). If the head is the default branch itself, it uses `head~1`. `--worktree` includes uncommitted changes and untracked files.

Exit codes: 0 ok, 1 usage or runtime error, 2 invalid narrative.

### Language (`--lang`)

The report and diagrams use the language given by `--lang` (default `pt`):

| Code | Language |
|---|---|
| `pt` | Portuguese (Brazil), `<html lang="pt-BR">` |
| `en` | English |
| `es` | Spanish |
| `de` | German |
| `fr` | French |
| `zh` | Simplified Chinese, `<html lang="zh-CN">` |
| `ja` | Japanese |

Regional variants map to the base language (`pt-PT` → `pt`, `en-GB` → `en`, `zh-TW` → `zh`). An unknown code falls back to `en`, with a warning on stderr. Numbers and dates use `Intl` with the chosen locale.

Only the interface text is translated (headings, labels, legends, warnings, diagram titles). Whatever the agent wrote in `narrative.json` is shown as written, in any language. The CSS includes system CJK fonts (PingFang SC, Hiragino Sans, Noto Sans CJK, Microsoft YaHei, Yu Gothic), and box widths in the SVG and `.excalidraw` count CJK characters as about 1em.

The string tables live in [`src/render/locales/`](src/render/locales); `en.js` is the reference. `test/i18n.test.js` fails if a language has extra or missing keys, or different placeholders (`{n}`).

## The two layers

### 1. `extract`: deterministic facts

Writes `extraction.json`. Same input, same output (the tests check this). Every item carries `source: "extracted"`.

- **Files**: status (added, modified, deleted, renamed with similarity, copied, typechange), additions and deletions, binary, language, role (code, test, docs), module.
- **Modules**: top-level directory, or two levels in monorepos (`apps/x`, `packages/x`, `services/x`, `internal/x`…).
- **Dependencies**: package.json, composer.json, pyproject.toml (PEP 621, optional-dependencies, Poetry), requirements*.txt, go.mod, pom.xml (with `${properties}`), build.gradle(.kts), *.csproj/*.fsproj/Directory.Packages.props, Cargo.toml, Gemfile. Lists added, removed and updated packages, with the bump type (major, minor, patch, downgrade). Lockfiles show up as "lockfile changed", without parsing.
- **API**: regex over the added and removed diff lines for Express/Fastify/Koa/Hono, Fastify `route({method,url})`, FastAPI/Flask, Spring (`@GetMapping`…), ASP.NET (attributes and minimal APIs), Go (net/http, gin, echo, chi), NestJS. File-based routes: Next.js app router (`route.ts`), pages/api, SvelteKit `+server.ts`. The same route removed and added becomes "modified".
- **Database**: Prisma model and field diff; SQL migrations (create/drop/alter table, indexes, views, types, extensions); code migrations (Alembic, Django, Rails, Knex, TypeORM, Sequelize, EF Core); ORM model files (JPA/TypeORM `@Entity`, SQLAlchemy, Django, Sequelize, Mongoose, GORM, Drizzle, EF `DbSet`).
- **Infra**: Dockerfile (FROM/EXPOSE), compose (services), Terraform (resources, data, modules), Kubernetes (kind/name), Helm, platform files (fly.toml, vercel.json, serverless…).
- **CI**: `.github/workflows`, `.gitlab-ci.yml`, `azure-pipelines*.yml`, `bitbucket-pipelines.yml`, `.gitea/workflows`, `.forgejo/workflows`, Jenkinsfile, CircleCI, Woodpecker. Jobs/stages added and removed.
- **Config**: `.env*` (variable **names** only, never values), JSON/YAML (top-level keys), tsconfig, eslint, application.yml, appsettings, Makefile, CODEOWNERS and so on.
- **Import graph**: JS/TS (relative, `.js` extension pointing at `.ts`, `index.*`, `@/` alias, workspace packages), Python (relative and absolute) and Go (via the go.mod `module`). Keeps only the changed files and their direct neighbors (what they import and what imports them). Above 6,000 source files, only the changed files are read.
- **Inline diff**: at most 400 lines per file and 12,000 in total. Sensitive files (`.env`, `*.pem`, `*.key`, `id_rsa`, `secrets.*`, `credentials.*`) never have their diff embedded.

### 2. `render`: report and diagrams

Reads `extraction.json`, and optionally `narrative.json` and `--context <dir>`. Writes:

- `report.html`: inline CSS, JS and SVG, no CDN, light and dark via `prefers-color-scheme`, readable on a phone (wide diagrams get their own scroll and a "fit" button).
- `diagrams/<id>.excalidraw`: one per diagram (`architecture`, `file-graph`, `flow-*`, `flowchart-*`, `timeline`). Rectangles, ellipses and diamonds with bound text (`containerId` + `boundElements`), arrows with `startBinding`/`endBinding` pointing at the shapes, and the shapes listing the arrow back. The "download .excalidraw" button in the HTML embeds the same JSON as a `data:` URL, so the report alone is enough.

Sections: header (title, provider, base..head, author, CI, work items), Requested × Delivered, change map (treemap + module table), architecture (modules and file graph), systems touched, flows, factory timeline, risks and tests, files with a collapsible diff and a filter.

**Diagram layout**: deterministic layers, no library. Cycles are broken by DFS in alphabetical order, layers come from the longest path, long edges get virtual nodes (so the arrow goes through a reserved slot instead of across boxes), ordering uses 6 barycenter passes with ties broken by id, and edges are orthogonal with rounded corners. Architecture and file graph go left to right; flowcharts top to bottom. Nodes without edges go to a separate grid. When the whole change sits in one or two modules (a feature inside `src/`, say), the architecture view zooms in and groups by the two directories below the common prefix. Sequence diagrams: columns spaced by the longest message between them.

## Extracted vs inferred

| Source | Badge | Comes from |
|---|---|---|
| `extracted` | EXTRACTED | git, via `extract`. Deterministic. |
| `inferred` | INFERRED (AI), dashed border | `narrative.json`, written by an agent |
| `provider` | PROVIDER | the provider's CLI or API |
| `factory` | FACTORY | files in `--context` |

Sequence flows, flowcharts, the delivery summary, gaps, risks and test evidence are always inferred. The change map, architecture, systems and file list are always extracted.

## Narrative contract

`narrative.json` is written by an agent (Claude Code, Codex, Copilot, Pi…), never by the tool. Schema: [`schema/narrative.schema.json`](schema/narrative.schema.json). Example: [`examples/narrative.example.json`](examples/narrative.example.json). Instructions for the agent: [`skill/SKILL.md`](skill/SKILL.md).

Fields: `version` ("1"), `agent`, `summary` (`requested`, `delivered`, `gaps`), `highlights`, `flows` (participants + steps with `kind` sync/async/return and `changed`), `flowcharts` (start/end/process/decision/io nodes + edges), `risks` (low/medium/high), `tests` (`evidence` with pass/fail/skipped/unknown, `notTested`). Almost everything accepts `files` to cite where it came from.

Render validates before drawing: schema (types, enums, required fields, unknown properties, id pattern) and semantics (a step with an undeclared participant, an edge to a missing node, duplicate ids). Errors look like this and exit with code 2:

```
narrative n.json is invalid:
  - $.summary: missing required property "delivered"
  - $.flows[0].steps[2].to: unknown participant "cache" (declare it in participants)
```

A cited file that is not in the diff becomes a warning in the report footer.

## Factory contract (`--context <dir>`)

The job directory may contain (all optional):

```
job.json            { id, type, title, card, base, head, status, rounds }
intake.md           -> "Requested"
spec.md             -> "Requested"
round-N/build.md
round-N/gate.txt    -> pass/fail (gate: pass, exit code 0, "3 failed", PASS/FAIL...)
round-N/review-*.md -> verdict (Verdict: APPROVE / REQUEST_CHANGES, approved, LGTM...)
decision.md
```

Card, intake and spec show up as "Requested"; the diff is the "Delivered" side. The rounds become a timeline (also exported as `.excalidraw`) with the gate result and each reviewer's verdict. There is an example in [`examples/factory-job`](examples/factory-job). [orca-software-factory](https://github.com/AndreLucasrs/orca-software-factory) writes exactly this layout.

## Testing

`npm test` (node:test, no dependencies) runs 85 tests.

- Extraction in git repos created in a temp directory: rename with `oldPath`, deletion, binary, addition, dependency bumps (npm, pyproject, go.mod), Express/FastAPI/Go routes, SQL migration and Prisma diff, Dockerfile, compose, Terraform, k8s, CI for the five providers (GitHub, GitLab, Azure, Bitbucket, Gitea), `.env.example` variable names without values, JS/TS/Python/Go import graph, `--worktree` with an untracked file, default base from the merge-base, credential stripping from the remote, determinism.
- Isolated parsers: pom with properties, csproj, Cargo, Poetry, requirements, Gradle, route regexes (Express, Fastify, FastAPI, Flask, Spring, ASP.NET, Go, NestJS), file-based routes, code migrations, ORM, CI jobs, unified diff parser, import resolution in a monorepo.
- Providers: detection by URL (https, ssh, scp, Azure in its three forms, GitLab subgroups), mapping of gh/glab/az/tea/Bitbucket payloads with fake exec and fetch, degrading without a CLI, branch or credentials, Bitbucket token kept out of the output.
- Narrative: valid example, schema and semantic errors with clear messages, warning for a cited file outside the diff.
- Diagrams: layout without overlap and deterministic, routed cycles, valid Excalidraw (unique ids, bindings resolving both ways, text with a container that lists it), deterministic output, the validator catching broken documents, label escaping in SVG.
- Report: no external resources (no `<link>`, `<script src>`, `<img>`, and every `http(s)` only inside content `<a>` tags), all sections, the right badges per section, factory timeline, HTML escaping of narrative content, working without narrative and without context, CLI exiting with 2 on an invalid narrative.
- Locales: every language has the same keys and placeholders.
- Run end to end on a real repository (21 files, a TypeScript feature) with a narrative written from the diff, and on a 5,000+ file diff to see whether it holds up (it does; the HTML is about 5 MB).

## Not tested

- The `.excalidraw` files were validated against the structure of the Excalidraw schema (required fields, bindings, containers), but not opened automatically on excalidraw.com or in the Orca plugin.
- The real `glab`, `tea` and `az repos pr` CLIs and the Bitbucket API: only simulated payloads. The real `gh` ran (no PR for the branch, it degraded as expected).
- Phone width: checked in headless Chrome at 500 px (its minimum), not on a 390 px device.
- The route and migration regexes catch common single-line patterns; dynamically mounted routes, nested router prefixes and multi-line decorators slip through.
- The import graph does not read `tsconfig.paths` beyond `@/` and `~/`, nor imports in Java, C#, Kotlin or Rust.
- Dense graphs (dozens of edges between files) stay readable with scrolling, but crowded.

## Layout

```
bin/delivery-lens.js        CLI
src/git.js                  git via execFileSync (no shell)
src/extract/                diff, modules, manifests, systems, imports, orchestration
src/providers/              remote detection + optional metadata
src/narrative.js            validator (JSON Schema subset + semantic checks)
src/context.js              reads the factory job
src/render/                 layout, scenes, SVG, Excalidraw, HTML
src/render/locales/         interface strings per language (pt, en, es, de, fr, zh, ja)
schema/narrative.schema.json
skill/SKILL.md
examples/                   sample narrative and factory job
test/                       node:test
```

## License

MIT
