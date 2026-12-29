// Terminal line for the agent: quoting, the {prompt} placeholder, setup, and what the prompt says.
import { execFileSync } from 'node:child_process'
import { assert, test } from 'orca/testing'
import { agentLine, displayLine, narrativePrompt, shellQuote } from './command'

/** What sh would hand the program after word splitting and quote removal. */
function words(line: string): string[] {
  const out = execFileSync('/bin/bash', ['-c', `for a in ${line}; do printf '%s\\0' "$a"; done`], { encoding: 'utf8' })
  return out.split('\0').slice(0, -1)
}

test('shellQuote: safe words stay, the rest becomes one word that round-trips through the shell', () => {
  assert.equal(shellQuote('claude'), 'claude')
  assert.equal(shellQuote('/repo/a-b_c.d'), '/repo/a-b_c.d')
  assert.equal(shellQuote(''), "''")
  assert.equal(shellQuote("it's"), `'it'\\''s'`)
  assert.equal(shellQuote('a b'), "'a b'")
  assert.equal(shellQuote('line1\nline2'), "$'line1\\nline2'")
  for (const v of ["it's", 'a b', '$(rm -rf ~)', '`id`', 'x; echo pwned', 'wow!', 'tab\there', 'new\nline', 'back\\slash', '"dq"', 'ação 日本']) {
    assert.deepEqual(words(shellQuote(v)), [v], v)
  }
})

const P = {
  runDir: "/w/it's repo/.delivery-lens/main/20261229-101500",
  skillDir: "/w/it's repo/.delivery-lens/main/20261229-101500/skill",
  cliPath: '/plugins/delivery lens/bin/delivery-lens.js',
  baseSha: 'aaaaaaaa',
  headSha: 'bbbbbbbb',
  worktree: false,
  lang: 'pt'
}

test('narrativePrompt: names the skill, the extraction, the diff, the language and the validate command', () => {
  const p = narrativePrompt(P)
  assert.match(p, /follow the instructions in \/w\/it's repo\/\.delivery-lens\/main\/20261229-101500\/skill\/SKILL\.md/i)
  assert.match(p, /narrative\.schema\.json/)
  assert.match(p, /extraction\.json\. Skip the extract and render steps/)
  assert.match(p, /`git diff aaaaaaaa\.\.bbbbbbbb`/)
  assert.match(p, /then write \/w\/it's repo\/\.delivery-lens\/main\/20261229-101500\/narrative\.json/)
  assert.match(p, /in Portuguese \(Brazil\)/)
  assert.ok(p.includes(`node '/plugins/delivery lens/bin/delivery-lens.js' validate '/w/it'\\''s repo/.delivery-lens/main/20261229-101500/narrative.json' --extraction`))
  assert.ok(!p.includes('\n'))
  assert.match(narrativePrompt({ ...P, worktree: true }), /`git diff aaaaaaaa`/)
  assert.match(narrativePrompt({ ...P, lang: 'xx' }), /in English/)
})

test('agentLine: cd into the worktree, then the agent with the prompt as one quoted word at the end', () => {
  const prompt = narrativePrompt(P)
  const line = agentLine("/w/it's repo", prompt, { agentCommand: 'claude' })
  assert.ok(line.startsWith(`cd '/w/it'\\''s repo' && claude '`))
  const w = words(line.split(' && ')[1])
  assert.deepEqual(w, ['claude', prompt])
})

test('agentLine: {prompt} placeholder, setup command, and refusals', () => {
  const line = agentLine('/repo', 'do it', { agentCommand: 'opencode --prompt {prompt}', setupCommand: 'eval "$(fnm env)" && fnm use 24' })
  assert.equal(line, `cd /repo && eval "$(fnm env)" && fnm use 24 && opencode --prompt 'do it'`)
  assert.equal(agentLine('/repo', 'x y', { agentCommand: 'gemini -i {prompt}' }), `cd /repo && gemini -i 'x y'`)
  assert.equal(agentLine('/repo', 'go', { agentCommand: '  codex  ', setupCommand: '  ' }), 'cd /repo && codex go')
  assert.throws(() => agentLine('/repo', 'x', { agentCommand: '  ' }), /empty/)
  assert.throws(() => agentLine('/repo', 'x', { agentCommand: 'claude\nrm -rf /' }), /one line/)
})

test('displayLine swaps the home folder for ~', () => {
  assert.equal(displayLine('cd /home/me/x && claude', '/home/me'), 'cd ~/x && claude')
  assert.equal(displayLine('cd /x', '/'), 'cd /x')
  assert.equal(displayLine('cd /x', undefined), 'cd /x')
})
