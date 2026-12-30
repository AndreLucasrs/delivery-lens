// Plugin worker (a Node process on Orca's host). Runs delivery-lens's extract and render
// in-process from this repository's own src/ (the plugin and the CLI ship in the same repo, so
// nothing has to be installed with npm), opens report.html in Orca's browser and the diagrams
// in Orca's editor, and starts an agent CLI in an Orca terminal to write narrative.json.
// The panel never touches the disk or the host: it asks everything through plugin.request.
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
// @ts-ignore: plain JS modules from the CLI in this same repository
import { extract } from '../src/extract/index.js'
// @ts-ignore
import { render, NarrativeError } from '../src/render/index.js'
// @ts-ignore
import { resolveLang } from '../src/render/i18n.js'
import { agentLine, CommandError, displayLine, narrativePrompt } from './lib/command'
import { isDiagramName, isRunId, nextRunId, slug } from './lib/paths'
import { detectDefaults, ensureExcluded, isCheckedOut, RangeError, resolveRange } from './lib/range'
import { ensureDir, listReports, pruneRuns, readMeta, readReport, runDir, writeMeta, type Meta } from './lib/reports'
import type { Config, GenerateInput, OpenResult, Report, Target } from './protocol'

/** Root of this repository: the plugin folder Orca installed (the manifest sits at its root). */
export const PLUGIN_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
export const CLI_PATH = join(PLUGIN_ROOT, 'bin', 'delivery-lens.js')

const DEFAULTS: Config = { agentCommand: 'claude', setupCommand: '', language: 'auto' }
const LANGUAGES = ['auto', 'pt', 'en', 'es', 'de', 'fr', 'zh', 'ja']
const TARGETS_TTL_MS = 10_000

type Extraction = {
  range: { baseReason: string }
  stats: { files: number; additions: number; deletions: number }
}
type RenderFn = (o: { extraction: unknown; narrative?: string | null; outDir: string; lang: string }) => {
  reportPath: string
  diagrams: string[]
  warnings: string[]
}
const renderReport = render as RenderFn
const extractRange = extract as (o: { repo: string; base: string; head: string; worktree: boolean; provider: string }) => Promise<Extraction>

function fail(code: string, message: string): never {
  const e = new Error(message) as Error & { code: string }
  e.code = code
  throw e
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: process.env }, (err, stdout, stderr) =>
      done({ ok: !err, stdout: String(stdout), stderr: String(stderr || (err ? err.message : '')) })
    )
  })
}

const ORCA_BIN_FALLBACK = '/Applications/Orca.app/Contents/Resources/bin/orca'
function orcaCli(args: string[], timeoutMs = 20_000) {
  const bin = process.env.ORCA_CLI ?? (existsSync(ORCA_BIN_FALLBACK) ? ORCA_BIN_FALLBACK : 'orca')
  return run(bin, args, timeoutMs)
}

export const fileUrl = (abs: string) => `file://${abs.split(sep).map(encodeURIComponent).join('/')}`

/** Copies the agent instructions next to extraction.json, so the agent reads files of its own worktree. */
function copySkill(dir: string): void {
  const skillDir = join(dir, 'skill')
  mkdirSync(skillDir, { recursive: true })
  copyFileSync(join(PLUGIN_ROOT, 'skills', 'delivery-lens', 'SKILL.md'), join(skillDir, 'SKILL.md'))
  copyFileSync(join(PLUGIN_ROOT, 'schema', 'narrative.schema.json'), join(skillDir, 'narrative.schema.json'))
  copyFileSync(join(PLUGIN_ROOT, 'examples', 'narrative.example.json'), join(skillDir, 'narrative.example.json'))
}

export default function activate(orca: OrcaWorkerApi): void {
  let cache: { at: number; list: Target[]; active: string | null } | null = null

  async function config(): Promise<Config> {
    let s: Record<string, unknown> = {}
    try {
      s = (await orca.settings.get()) as Record<string, unknown>
    } catch {}
    return {
      agentCommand: typeof s.agentCommand === 'string' && s.agentCommand.trim() ? s.agentCommand : DEFAULTS.agentCommand,
      setupCommand: typeof s.setupCommand === 'string' ? s.setupCommand : DEFAULTS.setupCommand,
      language: typeof s.language === 'string' && LANGUAGES.includes(s.language) ? s.language : DEFAULTS.language
    }
  }

  /** Local Git worktrees Orca knows, visible projects first. */
  async function targets(force = false): Promise<{ list: Target[]; active: string | null }> {
    if (!force && cache && Date.now() - cache.at < TARGETS_TTL_MS) return cache
    const [w, p, ctx] = await Promise.all([
      orca.host.call('workspace.list'),
      orca.host.call('project.list').catch(() => ({ projects: [] as { id: string; name: string; hidden?: boolean }[] })),
      orca.host.call('workspace.readContext').catch(() => null)
    ])
    const projects = new Map(p.projects.map((x) => [x.id, x]))
    const list: Target[] = []
    for (const ws of w.workspaces) {
      if (ws.kind !== 'worktree' || (ws.hostId !== null && ws.hostId !== 'local') || !ws.path) continue
      const proj = ws.projectId ? projects.get(ws.projectId) : undefined
      list.push({
        workspaceId: ws.id,
        path: resolve(ws.path),
        name: proj?.name ?? ws.project ?? basename(ws.path),
        branch: ws.branch ? ws.branch.replace(/^refs\/heads\//, '') : null,
        hidden: !!proj?.hidden
      })
    }
    list.sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.name.localeCompare(b.name) || (a.branch ?? '').localeCompare(b.branch ?? ''))
    let active: string | null = null
    if (ctx) {
      active = list.find((t) => t.workspaceId === ctx.workspaceId)?.workspaceId ?? null
      if (!active) {
        const branch = ctx.branch?.replace(/^refs\/heads\//, '')
        const hits = list.filter((t) => t.branch === branch && (t.name === ctx.displayName || basename(t.path) === ctx.displayName))
        if (hits.length === 1) active = hits[0].workspaceId
      }
    }
    cache = { at: Date.now(), list, active }
    return cache
  }

  /** Only worktrees Orca lists; the panel never picks an arbitrary folder. */
  async function target(path: string): Promise<Target> {
    const want = resolve(String(path ?? ''))
    let t = (await targets()).list.find((x) => x.path === want)
    if (!t) t = (await targets(true)).list.find((x) => x.path === want)
    if (!t) fail('invalid_params', `Not a worktree open in Orca: ${path}`)
    if (!existsSync(want)) fail('invalid_params', `Folder not found: ${path}`)
    return t
  }

  function report(t: Target, id: string): Report {
    if (!isRunId(id)) fail('invalid_params', `Invalid report id: ${id}`)
    const r = readReport(t.path, id)
    if (!r) fail('invalid_params', `Report not found: ${id}`)
    return r
  }

  async function openInEditor(t: Target, abs: string): Promise<OpenResult> {
    if (orca.host.has('editor.open')) {
      try {
        await orca.host.call('editor.open', { workspaceId: t.workspaceId, path: relative(t.path, abs) })
        if (orca.host.has('workspace.open')) await orca.host.call('workspace.open', { workspaceId: t.workspaceId }).catch(() => {})
        return { ok: true, via: 'editor.open' }
      } catch (e) {
        orca.log(`editor.open failed (${(e as Error).message}); trying orca file open`)
      }
    }
    const r = await orcaCli(['file', 'open', abs, '--worktree', `path:${t.path}`, '--focus', '--json'])
    return r.ok ? { ok: true, via: 'orca file open' } : { ok: false, via: 'orca file open', error: r.stderr.trim().slice(0, 500) }
  }

  /** The plugin API has no browser call; Orca's CLI opens its embedded browser. */
  async function openReport(t: Target, abs: string): Promise<OpenResult> {
    const r = await orcaCli(['browser', 'tab', 'create', '--url', fileUrl(abs), '--worktree', `path:${t.path}`, '--focus', '--json'])
    if (r.ok) return { ok: true, via: 'orca browser tab create' }
    orca.log(`orca browser tab create failed: ${r.stderr.trim().slice(0, 300)}`)
    return { ok: false, via: 'orca browser tab create', error: r.stderr.trim().slice(0, 500) }
  }

  async function agent(t: Target, id: string): Promise<{ line: string; display: string; narrativePath: string }> {
    const r = report(t, id)
    const cfg = await config()
    copySkill(r.dir)
    // Paths relative to the worktree: the terminal starts there, and the prompt stays short.
    const rel = relative(t.path, r.dir).split(sep).join('/')
    const prompt = narrativePrompt({
      runDir: rel,
      skillDir: `${rel}/skill`,
      cliPath: CLI_PATH,
      baseSha: r.baseSha,
      headSha: r.headSha,
      worktree: r.worktree,
      lang: r.lang
    })
    let line: string
    try {
      line = agentLine(t.path, prompt, cfg)
    } catch (e) {
      if (e instanceof CommandError) fail('invalid_params', e.message)
      throw e
    }
    return { line, display: displayLine(line, homedir()), narrativePath: join(r.dir, 'narrative.json') }
  }

  try {
    orca.settings.onDidChange(() => {
      void config().then((c) => orca.panels.post('dl.config', c)).catch(() => {})
    })
  } catch {}

  orca.panels.handle('dl.targets', async () => {
    try {
      const t = await targets(true)
      return { targets: t.list, activeWorkspaceId: t.active, errors: [] }
    } catch (e) {
      return { targets: [], activeWorkspaceId: null, errors: [(e as Error).message] }
    }
  })

  orca.panels.handle('dl.defaults', async ({ path }) => detectDefaults((await target(path)).path))

  orca.panels.handle('dl.reports', async ({ path }) => ({ reports: listReports((await target(path)).path) }))

  orca.panels.handle('dl.generate', async (input: GenerateInput) => {
    const t = await target(input?.path)
    const lang = resolveLang(input.lang).lang as string
    let range
    try {
      range = resolveRange(t.path, String(input.base ?? ''), String(input.head ?? ''))
    } catch (e) {
      if (e instanceof RangeError) fail('invalid_params', e.message)
      throw e
    }
    const worktree = !!input.worktree
    if (worktree && !isCheckedOut(t.path, range.headSha)) fail('invalid_params', 'Uncommitted changes only apply when head is the checked-out commit')
    const head = String(input.head ?? '').trim() || 'HEAD'
    const extraction = await extractRange({ repo: t.path, base: range.baseSha, head: range.headSha, worktree, provider: 'auto' })
    extraction.range.baseReason = range.reason
    ensureExcluded(t.path)
    const headName = head === 'HEAD' ? (detectDefaults(t.path).branch ?? 'HEAD') : head
    const id = nextRunId(headName, new Date(), (x) => existsSync(runDir(t.path, x)))
    const dir = runDir(t.path, id)
    ensureDir(dir)
    writeFileSync(join(dir, 'extraction.json'), JSON.stringify(extraction, null, 2))
    const out = renderReport({ extraction, outDir: dir, lang })
    const meta: Meta = {
      version: 1,
      head: headName,
      base: String(input.base ?? '').trim(),
      baseSha: range.baseSha,
      headSha: range.headSha,
      baseReason: range.reason,
      lang,
      worktree,
      createdAt: Date.now(),
      files: extraction.stats.files,
      additions: extraction.stats.additions,
      deletions: extraction.stats.deletions
    }
    writeMeta(dir, meta)
    pruneRuns(t.path, slug(headName))
    const opened = await openReport(t, out.reportPath)
    return { report: report(t, id), opened, warnings: out.warnings }
  })

  orca.panels.handle('dl.open', async ({ path, id, file }) => {
    const t = await target(path)
    const r = report(t, id)
    if (file === 'report.html') return openReport(t, join(r.dir, 'report.html'))
    if (!isDiagramName(file) || !r.diagrams.includes(file)) fail('invalid_params', `Not a diagram of this report: ${file}`)
    return openInEditor(t, join(r.dir, 'diagrams', file))
  })

  orca.panels.handle('dl.agentPreview', async ({ path, id }) => agent(await target(path), id))

  orca.panels.handle('dl.askAgent', async ({ path, id }) => {
    const t = await target(path)
    const a = await agent(t, id)
    const title = 'delivery-lens narrative'
    if (orca.host.has('terminal.create')) {
      const { terminalId } = await orca.host.call('terminal.create', { workspaceId: t.workspaceId, title, command: a.line })
      if (orca.host.has('terminal.focus')) await orca.host.call('terminal.focus', { terminalId }).catch(() => {})
      return { line: a.line, display: a.display, terminalId, via: 'terminal.create' }
    }
    const r = await orcaCli(['terminal', 'create', '--worktree', `path:${t.path}`, '--title', title, '--command', a.line, '--focus', '--json'])
    if (!r.ok) fail('action_failed', `Could not open the terminal: ${r.stderr.trim().slice(0, 300)}`)
    return { line: a.line, display: a.display, terminalId: null, via: 'orca terminal create' }
  })

  orca.panels.handle('dl.rerender', async ({ path, id }) => {
    const t = await target(path)
    const r = report(t, id)
    const narrative = join(r.dir, 'narrative.json')
    if (!existsSync(narrative)) fail('invalid_params', 'narrative.json does not exist yet')
    const meta = readMeta(r.dir)!
    const m = statSync(narrative).mtimeMs
    try {
      renderReport({ extraction: join(r.dir, 'extraction.json'), narrative, outDir: r.dir, lang: r.lang })
    } catch (e) {
      const errors: string[] = e instanceof NarrativeError ? (e as { errors: string[] }).errors : [(e as Error).message]
      writeMeta(r.dir, { ...meta, narrativeErrors: errors, narrativeErrorsMtime: m })
      return { ok: false, report: report(t, id), errors }
    }
    writeMeta(r.dir, { ...meta, createdAt: Date.now(), narrativeRenderedMtime: m, narrativeErrors: [], narrativeErrorsMtime: null })
    const opened = await openReport(t, join(r.dir, 'report.html'))
    return { ok: true, report: report(t, id), errors: [], opened }
  })

  orca.panels.handle('dl.config', async (input) => {
    if (input && typeof input === 'object') {
      for (const k of ['agentCommand', 'setupCommand'] as const) {
        if (typeof input[k] === 'string') await orca.settings.set(k, input[k] as string)
      }
      if (typeof input.language === 'string') {
        if (!LANGUAGES.includes(input.language)) fail('invalid_params', `language must be one of: ${LANGUAGES.join(', ')}`)
        await orca.settings.set('language', input.language)
      }
    }
    return config()
  })
}
