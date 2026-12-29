// Where reports go. Pure: no fs, no host.
//
// <worktree>/.delivery-lens/<branch-slug>/<YYYYMMDD-HHMMSS>/
//   extraction.json  report.html  diagrams/*.excalidraw  meta.json  [narrative.json]  [skill/]
//
// Inside the worktree because Orca's editor.open only opens files of a workspace (the diagrams
// open there) and the agent asked for a narrative works in that folder anyway. The folder is
// listed in the repository's info/exclude, so git status stays clean and .gitignore is untouched.

export const OUT_DIR = '.delivery-lens'
export const EXCLUDE_LINE = `/${OUT_DIR}/`
/** Runs kept per branch; older ones are removed after a new report. */
export const KEEP_RUNS = 10

/** Branch or revision -> folder name: lowercase, [a-z0-9._-], at most 80 chars, never empty or dots only. */
export function slug(ref: string): string {
  const s = String(ref ?? '')
    .trim()
    .replace(/^refs\/(heads|remotes)\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
    .replace(/[-.]+$/, '')
  return s || 'head'
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local time as YYYYMMDD-HHMMSS (sorts like the time). */
export function stamp(at: Date): string {
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
}

export const RUN_ID = /^[a-z0-9._-]{1,80}\/\d{8}-\d{6}(-\d{1,3})?$/

/** A report id the panel sends back: `<slug>/<stamp>`, nothing that climbs out of the folder. */
export function isRunId(id: unknown): id is string {
  return typeof id === 'string' && RUN_ID.test(id) && !id.split('/').some((p) => p === '.' || p === '..')
}

/** `<slug>/<stamp>` not in `taken`; adds -2, -3... when two reports land in the same second. */
export function nextRunId(ref: string, at: Date, taken: (id: string) => boolean): string {
  const base = `${slug(ref)}/${stamp(at)}`
  if (!taken(base)) return base
  for (let i = 2; i < 1000; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`
  throw new Error('too many reports in the same second')
}

/** Run ids of one branch to delete, keeping the newest `keep`. */
export function runsToPrune(ids: string[], keep = KEEP_RUNS): string[] {
  return [...ids].sort().reverse().slice(keep)
}

/** info/exclude content with the report folder listed, or null when it already is. */
export function withExclude(current: string | null): string | null {
  const text = current ?? ''
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  if (lines.includes(EXCLUDE_LINE) || lines.includes(OUT_DIR) || lines.includes(`${OUT_DIR}/`) || lines.includes(`/${OUT_DIR}`)) return null
  const sep = text === '' || text.endsWith('\n') ? '' : '\n'
  return `${text}${sep}# delivery-lens reports (Orca plugin)\n${EXCLUDE_LINE}\n`
}

/** A diagram file name the panel may ask to open. */
export function isDiagramName(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z0-9._-]+\.excalidraw$/.test(name) && !name.startsWith('.')
}
