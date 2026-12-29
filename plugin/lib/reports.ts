// Reads and writes report runs under <worktree>/.delivery-lens. Only fs: no host, no git.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NarrativeState, Report } from '../protocol'
import { isDiagramName, isRunId, OUT_DIR, runsToPrune } from './paths'

/** What meta.json keeps about a run, next to report.html. */
export type Meta = {
  version: 1
  head: string
  base: string
  baseSha: string
  headSha: string
  baseReason: string
  lang: string
  worktree: boolean
  createdAt: number
  files: number
  additions: number
  deletions: number
  /** mtime (ms) of the narrative.json the report was last rendered with. */
  narrativeRenderedMtime?: number | null
  /** Errors of the last re-render, and the narrative.json mtime they belong to. */
  narrativeErrors?: string[]
  narrativeErrorsMtime?: number | null
}

export const outRoot = (worktree: string) => join(worktree, OUT_DIR)
export const runDir = (worktree: string, id: string) => join(outRoot(worktree), ...id.split('/'))

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const mtime = (file: string): number | null => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return null
  }
}

export function readMeta(dir: string): Meta | null {
  const m = readJson(join(dir, 'meta.json')) as Meta | null
  if (!m || m.version !== 1 || typeof m.head !== 'string' || typeof m.createdAt !== 'number') return null
  return m
}

export function writeMeta(dir: string, meta: Meta): void {
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
}

export function narrativeState(dir: string, meta: Meta): { state: NarrativeState; errors: string[] } {
  const m = mtime(join(dir, 'narrative.json'))
  if (m === null) return { state: 'none', errors: [] }
  const errors = meta.narrativeErrors?.length && meta.narrativeErrorsMtime === m ? meta.narrativeErrors : []
  if (meta.narrativeRenderedMtime === m) return { state: 'rendered', errors: [] }
  return { state: 'pending', errors }
}

export function diagramsOf(dir: string): string[] {
  try {
    return readdirSync(join(dir, 'diagrams')).filter(isDiagramName).sort()
  } catch {
    return []
  }
}

/** One run as the panel sees it, or null when the folder is not a finished report. */
export function readReport(worktree: string, id: string): Report | null {
  if (!isRunId(id)) return null
  const dir = runDir(worktree, id)
  if (!existsSync(join(dir, 'report.html'))) return null
  const meta = readMeta(dir)
  if (!meta) return null
  const n = narrativeState(dir, meta)
  return {
    id,
    dir,
    head: meta.head,
    base: meta.base,
    baseSha: meta.baseSha,
    headSha: meta.headSha,
    baseReason: meta.baseReason,
    lang: meta.lang,
    worktree: !!meta.worktree,
    createdAt: meta.createdAt,
    files: meta.files,
    additions: meta.additions,
    deletions: meta.deletions,
    diagrams: diagramsOf(dir),
    narrative: n.state,
    narrativeErrors: n.errors
  }
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
  } catch {
    return []
  }
}

/** Every run id under the worktree's report folder (not checked for completeness). */
export function runIds(worktree: string): string[] {
  const root = outRoot(worktree)
  const ids: string[] = []
  for (const branch of subdirs(root)) for (const run of subdirs(join(root, branch))) if (isRunId(`${branch}/${run}`)) ids.push(`${branch}/${run}`)
  return ids
}

/** Finished reports of a worktree, newest first. */
export function listReports(worktree: string, limit = 20): Report[] {
  return runIds(worktree)
    .map((id) => readReport(worktree, id))
    .filter((r): r is Report => r !== null)
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    .slice(0, limit)
}

/** Removes the oldest runs of the branch folder `branchSlug`, keeping the newest `keep`. */
export function pruneRuns(worktree: string, branchSlug: string, keep?: number): string[] {
  const ids = runIds(worktree).filter((id) => id.startsWith(`${branchSlug}/`))
  const gone = runsToPrune(ids, keep)
  for (const id of gone) rmSync(runDir(worktree, id), { recursive: true, force: true })
  return gone
}

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true })
}
