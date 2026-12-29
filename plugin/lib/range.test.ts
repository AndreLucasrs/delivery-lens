// Base detection and the base/head range, on throwaway git repositories.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
// @ts-ignore: the CLI's own test helper (plain JS)
import { makeRepo } from '../../test/helpers.js'
import { EXCLUDE_LINE } from './paths'
import { detectDefaults, ensureExcluded, isCheckedOut, resolveRange } from './range'

type Repo = { dir: string; git: (...a: string[]) => string; write: (p: string, c: string) => Repo; commit: (m: string) => string; cleanup: () => void }
const repos: Repo[] = []
const extra: string[] = []
function repo(): Repo {
  const r = makeRepo() as Repo
  repos.push(r)
  return r
}
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup()
  for (const d of extra.splice(0)) rmSync(d, { recursive: true, force: true })
})

test('detectDefaults: no remote -> main; current branch as head', () => {
  const r = repo()
  r.write('a.txt', '1\n').commit('one')
  assert.deepEqual(detectDefaults(r.dir), { base: 'main', head: 'main', branch: 'main' })
  r.git('checkout', '-q', '-b', 'feature/x')
  assert.deepEqual(detectDefaults(r.dir), { base: 'main', head: 'feature/x', branch: 'feature/x' })
})

test('detectDefaults: master when there is no main; HEAD when detached; empty base when nothing matches', () => {
  const r = repo()
  r.write('a.txt', '1\n').commit('one')
  r.git('branch', '-m', 'master')
  assert.equal(detectDefaults(r.dir).base, 'master')
  const sha = r.git('rev-parse', 'HEAD')
  r.git('checkout', '-q', '--detach', sha)
  assert.deepEqual(detectDefaults(r.dir), { base: 'master', head: 'HEAD', branch: null })
  r.git('checkout', '-q', 'master')
  r.git('branch', '-m', 'trunk')
  assert.equal(detectDefaults(r.dir).base, '')
})

test('detectDefaults: origin/HEAD wins over local branches', () => {
  const upstream = repo()
  upstream.write('a.txt', '1\n').commit('one')
  upstream.git('branch', '-m', 'develop')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dl-clone-')))
  extra.push(dir)
  execFileSync('git', ['clone', '-q', upstream.dir, join(dir, 'c')])
  const d = detectDefaults(join(dir, 'c'))
  assert.equal(d.base, 'origin/develop')
  assert.equal(d.head, 'develop')
})

test('resolveRange: merge-base with a branch, an ancestor commit as is, empty base uses the default', () => {
  const r = repo()
  const first = r.write('a.txt', '1\n').commit('one')
  const second = r.write('b.txt', '2\n').commit('two')
  r.git('checkout', '-q', '-b', 'feature')
  const feat = r.write('c.txt', '3\n').commit('three')
  r.git('checkout', '-q', 'main')
  r.write('d.txt', '4\n').commit('main moves on')
  r.git('checkout', '-q', 'feature')

  assert.deepEqual(resolveRange(r.dir, 'main', 'feature'), { baseSha: second, headSha: feat, reason: 'merge-base(feature, main)' })
  assert.deepEqual(resolveRange(r.dir, first, 'HEAD'), { baseSha: first, headSha: feat, reason: first })
  const d = resolveRange(r.dir, '', 'feature')
  assert.equal(d.baseSha, second)
  assert.match(d.reason, /merge-base/)
  // head on base: base as given (empty diff), not an error
  assert.equal(resolveRange(r.dir, 'feature', 'feature').baseSha, feat)
  assert.throws(() => resolveRange(r.dir, 'nope', 'HEAD'), /Cannot resolve base "nope"/)
  assert.throws(() => resolveRange(r.dir, 'main', 'nope'), /Cannot resolve head "nope"/)
  assert.throws(() => resolveRange(r.dir, '--output=/tmp/x', 'HEAD'), /Invalid base/)
  assert.ok(isCheckedOut(r.dir, feat))
  assert.ok(!isCheckedOut(r.dir, second))
})

test('ensureExcluded: writes the shared info/exclude once, also from a linked worktree', () => {
  const r = repo()
  r.write('a.txt', '1\n').commit('one')
  const wt = join(r.dir, '..', `${r.dir.split('/').pop()}-wt`)
  extra.push(wt)
  r.git('worktree', 'add', '-q', '-b', 'side', wt)
  const first = ensureExcluded(wt)!
  assert.equal(first.changed, true)
  assert.equal(realpathSync(first.file), realpathSync(join(r.dir, '.git', 'info', 'exclude')))
  assert.ok(readFileSync(first.file, 'utf8').includes(EXCLUDE_LINE))
  assert.equal(ensureExcluded(r.dir)!.changed, false)
  assert.equal(ensureExcluded(wt)!.changed, false)
})
