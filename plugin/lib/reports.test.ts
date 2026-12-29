// Report listing, narrative state and pruning on a temp folder (no git needed).
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import { listReports, pruneRuns, readMeta, readReport, runDir, runIds, writeMeta, type Meta } from './reports'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function worktree(): string {
  const d = mkdtempSync(join(tmpdir(), 'dl-reports-'))
  dirs.push(d)
  return d
}

const meta = (createdAt: number, head = 'main'): Meta => ({
  version: 1,
  head,
  base: 'main',
  baseSha: 'a'.repeat(40),
  headSha: 'b'.repeat(40),
  baseReason: 'merge-base(feature, main)',
  lang: 'en',
  worktree: false,
  createdAt,
  files: 3,
  additions: 10,
  deletions: 2
})

function addRun(wt: string, id: string, m: Meta, diagrams = ['architecture.excalidraw', 'file-graph.excalidraw']): string {
  const dir = runDir(wt, id)
  mkdirSync(join(dir, 'diagrams'), { recursive: true })
  writeFileSync(join(dir, 'report.html'), '<html></html>')
  for (const d of diagrams) writeFileSync(join(dir, 'diagrams', d), '{}')
  writeFileSync(join(dir, 'diagrams', 'notes.txt'), 'ignored')
  writeMeta(dir, m)
  return dir
}

test('listReports: finished runs only, newest first, with their diagrams', () => {
  const wt = worktree()
  addRun(wt, 'main/20261228-100000', meta(1000))
  addRun(wt, 'feature-x/20261229-100000', meta(3000, 'feature/x'))
  addRun(wt, 'main/20261229-090000', meta(2000))
  mkdirSync(runDir(wt, 'main/20261229-120000'), { recursive: true }) // still rendering: no report.html
  mkdirSync(join(wt, '.delivery-lens', 'junk'), { recursive: true })
  const list = listReports(wt)
  assert.deepEqual(list.map((r) => r.id), ['feature-x/20261229-100000', 'main/20261229-090000', 'main/20261228-100000'])
  assert.deepEqual(list[0].diagrams, ['architecture.excalidraw', 'file-graph.excalidraw'])
  assert.equal(list[0].head, 'feature/x')
  assert.equal(list[0].narrative, 'none')
  assert.equal(runIds(wt).length, 4)
  assert.equal(readReport(wt, '../../etc/20261229-100000'), null)
  assert.deepEqual(listReports(join(wt, 'nothing-here')), [])
})

test('narrative state: none -> pending -> rendered -> pending again when the agent rewrites it', () => {
  const wt = worktree()
  const dir = addRun(wt, 'main/20261229-100000', meta(1000))
  const id = 'main/20261229-100000'
  const file = join(dir, 'narrative.json')
  writeFileSync(file, '{}')
  utimesSync(file, 1_700_000_000, 1_700_000_000)
  assert.equal(readReport(wt, id)!.narrative, 'pending')
  const m = readMeta(dir)!
  writeMeta(dir, { ...m, narrativeErrors: ['$.summary: missing'], narrativeErrorsMtime: 1_700_000_000_000 })
  assert.deepEqual(readReport(wt, id)!.narrativeErrors, ['$.summary: missing'])
  writeMeta(dir, { ...m, narrativeRenderedMtime: 1_700_000_000_000 })
  assert.equal(readReport(wt, id)!.narrative, 'rendered')
  utimesSync(file, 1_700_000_100, 1_700_000_100)
  const r = readReport(wt, id)!
  assert.equal(r.narrative, 'pending')
  assert.deepEqual(r.narrativeErrors, [])
})

test('pruneRuns keeps the newest runs of one branch and leaves the others alone', () => {
  const wt = worktree()
  for (let i = 1; i <= 4; i++) addRun(wt, `main/2026122${i}-100000`, meta(i))
  addRun(wt, 'other/20261201-100000', meta(0, 'other'))
  assert.deepEqual(pruneRuns(wt, 'main', 2), ['main/20261222-100000', 'main/20261221-100000'])
  assert.deepEqual(runIds(wt).sort(), ['main/20261223-100000', 'main/20261224-100000', 'other/20261201-100000'])
})
