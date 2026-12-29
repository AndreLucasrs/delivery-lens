// Output folder names, report ids, pruning and the info/exclude entry.
import { assert, test } from 'orca/testing'
import { EXCLUDE_LINE, isDiagramName, isRunId, nextRunId, runsToPrune, slug, stamp, withExclude } from './paths'

test('slug: branch names become one safe, lowercase folder name', () => {
  assert.equal(slug('feature/ABC-12 login'), 'feature-abc-12-login')
  assert.equal(slug('refs/heads/main'), 'main')
  assert.equal(slug('../../etc'), 'etc')
  assert.equal(slug('...'), 'head')
  assert.equal(slug(''), 'head')
  assert.equal(slug('ação/日本'), 'a-o')
  assert.equal(slug('x'.repeat(200)).length, 80)
})

test('stamp: local time, sortable', () => {
  assert.equal(stamp(new Date(2026, 11, 29, 9, 5, 7)), '20261229-090507')
})

test('isRunId: only <slug>/<stamp>, nothing that leaves the folder', () => {
  assert.ok(isRunId('main/20261229-090507'))
  assert.ok(isRunId('feature-x/20261229-090507-2'))
  for (const bad of ['../20261229-090507', 'main/../../x', 'main', 'main/2026', '/main/20261229-090507', 'a/b/20261229-090507', 5, null]) assert.ok(!isRunId(bad), String(bad))
})

test('nextRunId: adds a suffix when two reports land in the same second', () => {
  const at = new Date(2026, 11, 29, 9, 5, 7)
  const taken = new Set(['main/20261229-090507', 'main/20261229-090507-2'])
  assert.equal(nextRunId('main', at, () => false), 'main/20261229-090507')
  assert.equal(nextRunId('main', at, (id) => taken.has(id)), 'main/20261229-090507-3')
})

test('runsToPrune keeps the newest N', () => {
  const ids = ['m/20261201-000000', 'm/20261203-000000', 'm/20261202-000000', 'm/20261204-000000']
  assert.deepEqual(runsToPrune(ids, 2), ['m/20261202-000000', 'm/20261201-000000'])
  assert.deepEqual(runsToPrune(ids, 10), [])
})

test('withExclude: adds the folder once, keeps what was there', () => {
  const added = withExclude('# git ls-files --others --exclude-from=.git/info/exclude\n*.log')!
  assert.ok(added.startsWith('# git ls-files --others --exclude-from=.git/info/exclude\n*.log\n'))
  assert.ok(added.endsWith(`${EXCLUDE_LINE}\n`))
  assert.equal(withExclude(added), null)
  assert.equal(withExclude('.delivery-lens/\n'), null)
  assert.equal(withExclude(null), `# delivery-lens reports (Orca plugin)\n${EXCLUDE_LINE}\n`)
})

test('isDiagramName: plain .excalidraw file names only', () => {
  assert.ok(isDiagramName('flow-place-order.excalidraw'))
  for (const bad of ['../x.excalidraw', 'a/b.excalidraw', '.hidden.excalidraw', 'report.html', 'x.excalidraw.json']) assert.ok(!isDiagramName(bad), bad)
})
