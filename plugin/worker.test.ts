// The real worker (plugin/worker.ts) on a fake host and a throwaway git repository: it runs
// delivery-lens's extract and render in-process and writes under <worktree>/.delivery-lens.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
// @ts-ignore: the CLI's own test helper (plain JS)
import { makeRepo } from '../test/helpers.js'
import * as main from './worker'

// Never reach the real Orca from tests: the browser tab and file fallbacks go to `true`.
process.env.ORCA_CLI = '/usr/bin/true'

type Repo = { dir: string; git: (...a: string[]) => string; write: (p: string, c: string) => Repo; commit: (m: string) => string; cleanup: () => void }
const repos: Repo[] = []
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup()
})

function sample(): Repo & { root: string } {
  const r = makeRepo() as Repo
  repos.push(r)
  r.write('package.json', '{"name":"demo","dependencies":{"express":"^4.0.0"}}\n')
  r.write('src/server.js', "import { route } from './route.js'\nroute()\n")
  r.write('src/route.js', 'export function route() {}\n')
  r.commit('base')
  r.git('checkout', '-q', '-b', 'feature/orders')
  r.write('src/orders.js', "import { route } from './route.js'\nexport const app = { post() {} }\napp.post('/orders', () => route())\n")
  r.write('src/server.js', "import { route } from './route.js'\nimport './orders.js'\nroute()\n")
  r.commit('orders')
  return Object.assign(r, { root: realpathSync(r.dir) })
}

function host(root: string, extra: Record<string, unknown> = {}) {
  return mockHost({
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'ws-hidden', kind: 'worktree', name: 'main', project: 'zzz', projectId: 'p2', path: '/somewhere/else', branch: 'main', hostId: 'local' },
          { id: 'ws1', kind: 'worktree', name: 'orders', project: 'demo', projectId: 'p1', path: root, branch: 'refs/heads/feature/orders', hostId: 'local' },
          { id: 'ws-folder', kind: 'folder', name: 'notes', path: '/notes', branch: null, hostId: null },
          { id: 'ws-ssh', kind: 'worktree', name: 'remote', path: '/srv/x', branch: 'main', hostId: 'ssh:box' }
        ],
        truncated: false
      },
      'project.list': {
        projects: [
          { id: 'p1', name: 'demo', kind: 'git', hostId: 'local', path: root },
          { id: 'p2', name: 'aaa-hidden', kind: 'git', hostId: 'local', path: '/somewhere/else', hidden: true }
        ],
        truncated: false
      },
      'workspace.readContext': { workspaceId: 'ws1', branch: 'feature/orders', displayName: 'orders', terminals: [] },
      'terminal.create': () => ({ terminalId: 'term-1' }),
      'terminal.focus': () => ({ focused: true }),
      'editor.open': () => ({ opened: true }),
      'workspace.open': () => ({ opened: true }),
      ...extra
    },
    settings: { agentCommand: 'claude', setupCommand: '', language: 'auto' }
  })
}

test('targets: local worktrees only, visible projects first, the focused one is active', async () => {
  const r = sample()
  const w = await mountWorker(main, { host: host(r.root) })
  const t = await w.request('dl.targets')
  assert.deepEqual(
    t.targets.map((x) => [x.workspaceId, x.name, x.branch, x.hidden]),
    [
      ['ws1', 'demo', 'feature/orders', false],
      ['ws-hidden', 'aaa-hidden', 'main', true]
    ]
  )
  assert.equal(t.activeWorkspaceId, 'ws1')
  assert.deepEqual(await w.request('dl.defaults', { path: r.root }), { base: 'main', head: 'feature/orders', branch: 'feature/orders' })
  await assert.rejects(w.request('dl.defaults', { path: '/not/open/in/orca' }), /Not a worktree open in Orca/)
  await w.deactivate()
})

test('generate: extract + render in-process, output under .delivery-lens, excluded from git, report opened', async () => {
  const r = sample()
  const w = await mountWorker(main, { host: host(r.root) })
  const g = await w.request('dl.generate', { path: r.root, base: 'main', head: 'feature/orders', lang: 'en' })
  const rep = g.report
  assert.match(rep.id, /^feature-orders\/\d{8}-\d{6}$/)
  assert.equal(rep.dir, join(r.root, '.delivery-lens', ...rep.id.split('/')))
  assert.equal(rep.files, 2)
  assert.equal(rep.baseReason, 'main') // main did not move: merge-base is main itself
  assert.equal(rep.lang, 'en')
  assert.equal(rep.narrative, 'none')
  assert.ok(rep.diagrams.includes('architecture.excalidraw'), rep.diagrams.join(','))
  assert.deepEqual(g.opened, { ok: true, via: 'orca browser tab create' })
  const html = readFileSync(join(rep.dir, 'report.html'), 'utf8')
  assert.match(html, /<html lang="en"/)
  assert.ok(existsSync(join(rep.dir, 'extraction.json')))
  assert.match(readFileSync(join(r.root, '.git', 'info', 'exclude'), 'utf8'), /^\/\.delivery-lens\/$/m)
  assert.equal(r.git('status', '--porcelain'), '')
  // listed for the worktree, and opened again: report in the browser, diagram in the editor
  const list = await w.request('dl.reports', { path: r.root })
  assert.deepEqual(list.reports.map((x) => x.id), [rep.id])
  assert.deepEqual(await w.request('dl.open', { path: r.root, id: rep.id, file: 'architecture.excalidraw' }), { ok: true, via: 'editor.open' })
  assert.deepEqual(w.host.callsOf('editor.open'), [{ workspaceId: 'ws1', path: `.delivery-lens/${rep.id}/diagrams/architecture.excalidraw` }])
  await assert.rejects(w.request('dl.open', { path: r.root, id: rep.id, file: '../extraction.json' }), /Not a diagram/)
  await assert.rejects(w.request('dl.open', { path: r.root, id: '../../x/20261229-000000', file: 'report.html' }), /Invalid report id/)
  assert.deepEqual(w.refusals, [])
  await w.deactivate()
})

test('generate: bad revisions and uncommitted changes on a head that is not checked out are refused', async () => {
  const r = sample()
  const w = await mountWorker(main, { host: host(r.root) })
  await assert.rejects(w.request('dl.generate', { path: r.root, base: 'nope', head: 'HEAD', lang: 'pt' }), /Cannot resolve base/)
  await assert.rejects(w.request('dl.generate', { path: r.root, base: '', head: 'main', lang: 'pt', worktree: true }), /checked-out commit/)
  // empty base: merge-base with the default branch; HEAD names the folder after the branch
  r.write('src/wip.js', 'export const wip = 1\n')
  const g = await w.request('dl.generate', { path: r.root, base: '', head: 'HEAD', lang: 'pt', worktree: true })
  assert.match(g.report.id, /^feature-orders\//)
  assert.equal(g.report.worktree, true)
  assert.equal(g.report.files, 3)
  await w.deactivate()
})

test('agent: the command goes to an Orca terminal in the worktree; narrative.json then re-renders', async () => {
  const r = sample()
  const h = host(r.root)
  const w = await mountWorker(main, { host: h })
  const g = await w.request('dl.generate', { path: r.root, base: 'main', head: 'feature/orders', lang: 'pt' })
  const p = await w.request('dl.agentPreview', { path: r.root, id: g.report.id })
  assert.ok(p.line.startsWith(`cd ${r.root} && claude '`), p.line)
  assert.ok(p.line.includes(` .delivery-lens/${g.report.id}/skill/SKILL.md `), p.line)
  assert.ok(!p.line.includes(`${r.root}/.delivery-lens`)) // relative to the worktree the terminal starts in
  assert.ok(p.line.includes(main.CLI_PATH))
  assert.equal(p.narrativePath, join(g.report.dir, 'narrative.json'))
  assert.ok(existsSync(join(g.report.dir, 'skill', 'narrative.schema.json')))
  assert.equal(h.callsOf('terminal.create').length, 0) // preview opens nothing
  const a = await w.request('dl.askAgent', { path: r.root, id: g.report.id })
  assert.equal(a.via, 'terminal.create')
  assert.deepEqual(h.callsOf('terminal.create'), [{ workspaceId: 'ws1', title: 'delivery-lens narrative', command: p.line }])

  // an invalid narrative: errors come back and stick to that file
  writeFileSync(p.narrativePath, JSON.stringify({ version: '1', summary: {} }))
  const bad = await w.request('dl.rerender', { path: r.root, id: g.report.id })
  assert.equal(bad.ok, false)
  assert.ok(bad.errors.some((e) => /delivered/.test(e)), bad.errors.join('\n'))
  assert.equal(bad.report.narrative, 'pending')
  assert.ok(bad.report.narrativeErrors.length > 0)

  // a valid one (the shipped example, minus the file citations this diff does not have)
  const example = JSON.parse(readFileSync(join(main.PLUGIN_ROOT, 'examples', 'narrative.example.json'), 'utf8'))
  writeFileSync(p.narrativePath, JSON.stringify({ version: '1', agent: example.agent, summary: { delivered: 'Adds POST /orders.' } }))
  const ok = await w.request('dl.rerender', { path: r.root, id: g.report.id })
  assert.equal(ok.ok, true, ok.errors.join('\n'))
  assert.equal(ok.report.narrative, 'rendered')
  assert.match(readFileSync(join(g.report.dir, 'report.html'), 'utf8'), /Adds POST \/orders\./)
  await w.deactivate()
})

test('agent command and setup come from the settings', async () => {
  const r = sample()
  const w = await mountWorker(main, { host: host(r.root) })
  await w.request('dl.config', { agentCommand: 'opencode --prompt {prompt}', setupCommand: 'nvm use 24' })
  const g = await w.request('dl.generate', { path: r.root, base: 'main', head: 'feature/orders', lang: 'en' })
  const p = await w.request('dl.agentPreview', { path: r.root, id: g.report.id })
  assert.ok(p.line.startsWith(`cd ${r.root} && nvm use 24 && opencode --prompt '`), p.line)
  await assert.rejects(w.request('dl.config', { language: 'xx' }), /language must be one of/)
  await w.deactivate()
})

