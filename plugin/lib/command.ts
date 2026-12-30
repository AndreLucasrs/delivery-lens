// Builds the terminal line that asks an agent CLI for narrative.json. Pure: no fs, no host.
// Every value that is not the person's own command (paths, the prompt) goes through shellQuote.

const SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/

/**
 * Quotes a value for sh/bash/zsh as ONE word on one line.
 * - Only safe characters: as is.
 * - No newlines or control characters: single quotes ('it'\''s').
 * - Newlines or control characters: ANSI-C $'...' (bash and zsh), so the line stays one line when
 *   typed into a terminal. `!` becomes \x21 so no history expansion catches it.
 */
export function shellQuote(value: string): string {
  const s = String(value)
  if (s !== '' && SAFE.test(s)) return s
  // eslint-disable-next-line no-control-regex
  if (!/[\x00-\x1f\x7f]/.test(s)) return `'${s.replaceAll("'", `'\\''`)}'`
  let out = "$'"
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (ch === "'") out += "\\'"
    else if (ch === '!') out += '\\x21'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\r') out += '\\r'
    else if (c < 0x20 || c === 0x7f) out += `\\x${c.toString(16).padStart(2, '0')}`
    else out += ch
  }
  return out + "'"
}

export class CommandError extends Error {
  code = 'invalid_params'
}

/** Native language names, used in the prompt so the agent writes the narrative in the report's language. */
const LANGUAGE_NAMES: Record<string, string> = {
  pt: 'Portuguese (Brazil)',
  en: 'English',
  es: 'Spanish',
  de: 'German',
  fr: 'French',
  zh: 'Simplified Chinese',
  ja: 'Japanese'
}

export type PromptInput = {
  /** Folder of this report run (holds extraction.json; narrative.json goes here). */
  runDir: string
  /** Copy of skills/delivery-lens/SKILL.md, the schema and the example inside the run folder. */
  skillDir: string
  /** Absolute path of bin/delivery-lens.js shipped with the plugin. */
  cliPath: string
  baseSha: string
  headSha: string
  /** true: the report covers uncommitted changes too (git diff <base>, no head). */
  worktree: boolean
  lang: string
}

const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}/${name}`

/** The prompt sent to the agent: one paragraph, no shell syntax of its own (it is quoted as one word). */
export function narrativePrompt(p: PromptInput): string {
  const extraction = join(p.runDir, 'extraction.json')
  const narrative = join(p.runDir, 'narrative.json')
  const diff = p.worktree ? `git diff ${p.baseSha}` : `git diff ${p.baseSha}..${p.headSha}`
  const language = LANGUAGE_NAMES[p.lang] ?? 'English'
  return [
    `Write the delivery-lens narrative for this repository.`,
    `Follow the instructions in ${join(p.skillDir, 'SKILL.md')} (schema: ${join(p.skillDir, 'narrative.schema.json')}, example: ${join(p.skillDir, 'narrative.example.json')}).`,
    `The extraction is already done: ${extraction}. Skip the extract and render steps.`,
    `Read the diff with \`${diff}\` and the extraction, then write ${narrative}.`,
    `Write the narrative text in ${language}.`,
    `Validate it with \`node ${shellQuote(p.cliPath)} validate ${shellQuote(narrative)} --extraction ${shellQuote(extraction)}\` and fix every error until it prints ok.`,
    `Do not change any other file. The Delivery Lens panel in Orca re-renders the report when narrative.json is ready.`
  ].join(' ')
}

/**
 * `cd <worktree> && [setup &&] <agent> <prompt>`. `agentCommand` and `setupCommand` come from the
 * plugin settings and go in as written (they are shell commands the person typed). The prompt goes
 * where `{prompt}` is, or at the end.
 */
export function agentLine(cwd: string, prompt: string, cfg: { agentCommand: string; setupCommand?: string }): string {
  const agent = cfg.agentCommand.trim()
  if (!agent) throw new CommandError('The agent command is empty')
  if (/[\r\n]/.test(agent)) throw new CommandError('The agent command must be one line')
  const quoted = shellQuote(prompt)
  const run = agent.includes('{prompt}') ? agent.split('{prompt}').join(quoted) : `${agent} ${quoted}`
  const parts = [`cd ${shellQuote(cwd)}`]
  const setup = cfg.setupCommand?.trim()
  if (setup) parts.push(setup)
  parts.push(run)
  return parts.join(' && ')
}

/** For the screen: the home folder becomes ~ (never sent to the terminal). */
export function displayLine(line: string, home: string | undefined): string {
  if (!home || home === '/') return line
  return line.split(home).join('~')
}
