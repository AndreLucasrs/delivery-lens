// The panel with the worker replaced by fixed answers.
import { afterEach, assert, mockHost, mount as mountPanel, test } from 'orca/testing'

const mount: typeof mountPanel = async (m, o) => {
  const v = await mountPanel(m, o)
  mounted.push(v)
  return v
}
import * as panel from './panel'

const mounted: { unmount(): Promise<void> }[] = []
afterEach(async () => {
  for (const v of mounted.splice(0)) await v.unmount().catch(() => {})
})
import type { GenerateInput, Report } from './protocol'

const repo = '/repos/demo'

function report(over: Partial<Report> = {}): Report {
  return {
    id: 'feature-orders/20261229-101500',
    dir: `${repo}/.delivery-lens/feature-orders/20261229-101500`,
    head: 'feature/orders',
    base: 'main',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    baseReason: 'merge-base(feature/orders, main)',
    lang: 'en',
    worktree: false,
    createdAt: Date.now() - 120_000,
    files: 4,
    additions: 120,
    deletions: 8,
    diagrams: ['architecture.excalidraw', 'file-graph.excalidraw'],
    narrative: 'none',
    narrativeErrors: [],
    ...over
  }
}

function requests(state: { reports: Report[]; generated: GenerateInput[]; opened: string[]; asked: number }) {
  return {
    'dl.targets': () => ({
      targets: [
        { workspaceId: 'ws0', path: '/repos/other', name: 'other', branch: 'main', hidden: false },
        { workspaceId: 'ws1', path: repo, name: 'demo', branch: 'feature/orders', hidden: false },
        { workspaceId: 'ws2', path: '/repos/sandbox', name: 'sandbox', branch: 'main', hidden: true }
      ],
      activeWorkspaceId: 'ws1',
      errors: []
    }),
    'dl.defaults': () => ({ base: 'origin/main', head: 'feature/orders', branch: 'feature/orders' }),
    'dl.reports': () => ({ reports: state.reports }),
    'dl.config': () => ({ agentCommand: 'claude', setupCommand: '', language: 'auto' }),
    'dl.generate': (input: GenerateInput) => {
      state.generated.push(input)
      const r = report({ id: 'feature-orders/20261229-120000', lang: input.lang, createdAt: Date.now() })
      state.reports = [r, ...state.reports]
      return { report: r, opened: { ok: true, via: 'orca browser tab create' }, warnings: [] }
    },
    'dl.open': (input: { file: string }) => {
      state.opened.push(input.file)
      return { ok: true, via: 'x' }
    },
    'dl.agentPreview': () => ({ line: "cd /repos/demo && claude 'Write…'", display: "cd /repos/demo && claude 'Write the delivery-lens narrative…'", narrativePath: 'n' }),
    'dl.askAgent': () => {
      state.asked++
      return { line: 'l', display: 'l', terminalId: 't', via: 'terminal.create' }
    },
    'dl.rerender': () => {
      state.reports = [report({ narrative: 'rendered' }), ...state.reports.slice(1)]
      return { ok: true, report: state.reports[0], errors: [], opened: { ok: true, via: 'x' } }
    }
  }
}

test('defaults to the active worktree and its detected base; generate sends the UI language', async () => {
  const state = { reports: [] as Report[], generated: [] as GenerateInput[], opened: [] as string[], asked: 0 }
  const view = await mount(panel, { host: mockHost({ requests: requests(state) }), locale: 'en-US' })
  assert.equal(view.valueOf({ label: 'Project / worktree' }), repo)
  assert.equal(view.valueOf({ label: 'Base' }), 'origin/main')
  assert.equal(view.valueOf({ label: 'Head' }), 'feature/orders')
  assert.equal(view.valueOf({ label: 'Report language' }), 'en')
  assert.ok(view.find({ text: 'No reports for this worktree yet.' }))
  // hidden projects are listed last, marked
  const options = (view.find({ label: 'Project / worktree' })!.props.options as { label: string }[]).map((o) => o.label)
  assert.deepEqual(options, ['other · main', 'demo · feature/orders', 'sandbox · main (hidden)'])

  await view.type({ label: 'Base' }, 'abc1234', { replace: true })
  await view.select({ label: 'Report language' }, 'ja')
  await view.press({ text: 'Generate report' })
  assert.deepEqual(state.generated, [{ path: repo, base: 'abc1234', head: 'feature/orders', lang: 'ja' }])
  assert.ok(view.find({ text: 'Report generated: 4 files, +120 −8.' }))
  assert.ok(view.find({ text: 'Open report' }))
  await view.press({ text: 'architecture' })
  assert.deepEqual(state.opened, ['architecture.excalidraw'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('the agent button shows the command first and runs it only after confirming', async () => {
  const state = { reports: [report()], generated: [] as GenerateInput[], opened: [] as string[], asked: 0 }
  const view = await mount(panel, { host: mockHost({ requests: requests(state) }), locale: 'en' })
  await view.press({ text: 'Ask an agent for the narrative' })
  assert.ok(view.find({ text: "cd /repos/demo && claude 'Write the delivery-lens narrative…'" }))
  assert.equal(state.asked, 0)
  await view.press({ text: 'Cancel' })
  assert.equal(view.find({ text: 'Run in terminal' }), null)
  await view.press({ text: 'Ask an agent for the narrative' })
  await view.press({ text: 'Run in terminal' })
  assert.equal(state.asked, 1)
  assert.ok(view.find({ text: /The agent is running/ }))
})

test('a ready narrative.json offers re-render; errors are shown; recent reports open again', async () => {
  const older = report({ id: 'main/20261228-090000', head: 'main', base: '', createdAt: Date.now() - 86_400_000 })
  const state = {
    reports: [report({ narrative: 'pending', narrativeErrors: ['$.summary: missing required property "delivered"'] }), older],
    generated: [] as GenerateInput[],
    opened: [] as string[],
    asked: 0
  }
  const view = await mount(panel, { host: mockHost({ requests: requests(state) }), locale: 'pt-BR' })
  assert.ok(view.find({ text: /narrative\.json é inválido/ }))
  assert.ok(view.find({ text: '$.summary: missing required property "delivered"' }))
  await view.press({ text: 'Renderizar de novo com a narrativa' })
  assert.ok(view.find({ text: 'Relatório renderizado com a narrativa.' }))
  assert.ok(view.find({ text: 'O relatório inclui a narrativa.' }))
  await view.press({ label: /^main ← aaaaaaaa/ })
  assert.deepEqual(state.opened, ['report.html'])
})

test('no worktrees: empty state', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'dl.targets': { targets: [], activeWorkspaceId: null, errors: [] }, 'dl.config': { agentCommand: 'claude', setupCommand: '', language: 'auto' } } }),
    locale: 'de'
  })
  assert.ok(view.summary().some((l) => l.includes('Kein Git-Worktree in Orca geöffnet')), view.summary().join('\n'))
})
