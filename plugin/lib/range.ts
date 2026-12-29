// Base/head for the panel, on top of delivery-lens's own git helpers (src/git.js, no shell).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
// @ts-ignore: plain JS module from the CLI in this same repository
import * as G from '../../src/git.js'
import type { Defaults } from '../protocol'
import { withExclude } from './paths'

type Git = {
  git(repo: string, args: string[], opts?: { allowFail?: boolean }): string | null
  resolveRev(repo: string, rev: string): string | null
  currentBranch(repo: string): string | null
  defaultBranchRef(repo: string): string | null
  defaultBase(repo: string, head: string): { rev: string; reason: string }
}
const git = G as unknown as Git

/** What the panel pre-fills: the remote default branch as base and the current branch as head. */
export function detectDefaults(repo: string): Defaults {
  const branch = git.currentBranch(repo)
  return { base: git.defaultBranchRef(repo) ?? '', head: branch ?? 'HEAD', branch }
}

export class RangeError extends Error {
  code = 'invalid_params'
}

export type Range = { baseSha: string; headSha: string; reason: string }

/**
 * The commit to diff against, like a pull request: merge-base(head, base). When base is already
 * an ancestor (a commit id, say) that is base itself. When head is on base (merge-base == head) it
 * falls back to base as given. Empty base: delivery-lens's own default (merge-base with the
 * remote default branch, else head~1).
 */
export function resolveRange(repo: string, base: string, head: string): Range {
  const h = head.trim() || 'HEAD'
  if (h.startsWith('-')) throw new RangeError(`Invalid head: ${h}`)
  const headSha = git.resolveRev(repo, h)
  if (!headSha) throw new RangeError(`Cannot resolve head "${h}"`)
  const b = base.trim()
  if (!b) {
    const d = git.defaultBase(repo, h)
    return { baseSha: d.rev, headSha, reason: d.reason }
  }
  if (b.startsWith('-')) throw new RangeError(`Invalid base: ${b}`)
  const baseSha = git.resolveRev(repo, b)
  if (!baseSha) throw new RangeError(`Cannot resolve base "${b}"`)
  const mb = git.git(repo, ['merge-base', baseSha, headSha], { allowFail: true })?.trim()
  if (mb && mb !== headSha && mb !== baseSha) return { baseSha: mb, headSha, reason: `merge-base(${h}, ${b})` }
  return { baseSha, headSha, reason: b }
}

/** true when head names the checked-out commit (only then can uncommitted changes join the report). */
export function isCheckedOut(repo: string, headSha: string): boolean {
  return git.resolveRev(repo, 'HEAD') === headSha
}

/** Lists the report folder in the repository's info/exclude (shared by all its worktrees). */
export function ensureExcluded(repo: string): { file: string; changed: boolean } | null {
  const out = git.git(repo, ['rev-parse', '--git-path', 'info/exclude'], { allowFail: true })?.trim()
  if (!out) return null
  const file = isAbsolute(out) ? out : join(repo, out)
  let current: string | null = null
  try {
    current = readFileSync(file, 'utf8')
  } catch {}
  const next = withExclude(current)
  if (next === null) return { file, changed: false }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, next)
  return { file, changed: true }
}
