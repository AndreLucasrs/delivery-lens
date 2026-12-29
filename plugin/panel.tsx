// Delivery Lens panel. No build step: Orca strips the types and compiles the JSX when it loads.
// Everything that touches the disk, git, the terminal, the editor or the browser goes through the
// worker (plugin/worker.ts) via plugin.request.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  Code,
  EmptyState,
  env,
  Heading,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  Separator,
  set,
  Skeleton,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import { LANG_NAMES, LANGS, pickLang, strings, type T } from './lib/i18n'
import type { Report, Target, Targets } from './protocol'

type Notice = { tone: 'success' | 'danger' | 'warning' | 'neutral'; text: string; lines?: string[]; code?: string } | null

const POLL_MS = 4000
const CLOCK_MS = 30_000

const targets = atom<Targets | null>(null)
const loadError = atom<string | null>(null)
/** Selected worktree path. */
const selected = atom('')
const base = atom('')
const head = atom('')
const includeWorktree = atom(false)
/** Report language picked here; null = the UI language. */
const reportLang = atom<string | null>(null)
const reports = atom<Report[]>([])
/** Report shown in the detail card (id); null = the newest. */
const shown = atom<string | null>(null)
const busy = atom<'generate' | 'agent' | 'rerender' | null>(null)
const notice = atom<Notice>(null)
const agentConfirm = atom<{ id: string; display: string } | null>(null)
const langSetting = atom('auto')
const now = atom(Date.now())

function useT(): T {
  return strings(pickLang(read(langSetting), env.locale))
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function targetLabel(t: T, x: Target): string {
  return `${x.name} · ${x.branch ?? t.detached}${x.hidden ? ` ${t.hiddenSuffix}` : ''}`
}

async function loadTargets(): Promise<void> {
  try {
    const r = await plugin.request('dl.targets')
    set(targets, r)
    set(loadError, r.errors[0] ?? null)
    const cur = read(selected)
    if (!r.targets.some((x) => x.path === cur)) {
      const active = r.targets.find((x) => x.workspaceId === r.activeWorkspaceId) ?? r.targets.find((x) => !x.hidden) ?? r.targets[0]
      if (active) await selectTarget(active.path)
    }
  } catch (e) {
    set(loadError, msg(e))
  }
}

async function selectTarget(path: string): Promise<void> {
  set(selected, path)
  set(shown, null)
  set(agentConfirm, null)
  set(notice, null)
  set(reports, [])
  try {
    const d = await plugin.request('dl.defaults', { path })
    if (read(selected) !== path) return
    set(base, d.base)
    set(head, d.head)
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  }
  await loadReports()
}

async function loadReports(): Promise<void> {
  const path = read(selected)
  if (!path) return
  try {
    const r = await plugin.request('dl.reports', { path })
    if (read(selected) === path) set(reports, r.reports)
  } catch {}
}

function currentReport(): Report | null {
  const list = read(reports)
  const id = read(shown)
  return (id ? list.find((r) => r.id === id) : null) ?? list[0] ?? null
}

async function generate(): Promise<void> {
  const path = read(selected)
  if (!path || read(busy)) return
  const t = useT()
  set(busy, 'generate')
  set(notice, null)
  set(agentConfirm, null)
  try {
    const lang = read(reportLang) ?? t.lang
    const r = await plugin.request(
      'dl.generate',
      { path, base: read(base), head: read(head), lang, ...(read(includeWorktree) ? { worktree: true } : {}) },
      { timeoutMs: 120_000 }
    )
    set(shown, r.report.id)
    await loadReports()
    const text = t.fmt(t.generated, { files: r.report.files, additions: r.report.additions, deletions: r.report.deletions })
    set(
      notice,
      r.opened.ok
        ? { tone: 'success', text, ...(r.warnings.length ? { lines: r.warnings } : {}) }
        : { tone: 'warning', text: `${text} ${t.fmt(t.openFailed, { error: r.opened.error ?? r.opened.via })}` }
    )
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  } finally {
    set(busy, null)
  }
}

async function open(r: Report, file: string): Promise<void> {
  try {
    const o = await plugin.request('dl.open', { path: read(selected), id: r.id, file })
    if (!o.ok) set(notice, { tone: 'danger', text: useT().fmt(useT().openFailed, { error: o.error ?? o.via }) })
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  }
}

async function askAgent(r: Report): Promise<void> {
  try {
    const p = await plugin.request('dl.agentPreview', { path: read(selected), id: r.id })
    set(agentConfirm, { id: r.id, display: p.display })
    set(notice, null)
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  }
}

async function launchAgent(): Promise<void> {
  const c = read(agentConfirm)
  if (!c || read(busy)) return
  set(busy, 'agent')
  try {
    const r = await plugin.request('dl.askAgent', { path: read(selected), id: c.id })
    set(agentConfirm, null)
    set(notice, { tone: 'success', text: useT().agentStarted, code: r.display })
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  } finally {
    set(busy, null)
  }
}

async function rerender(r: Report): Promise<void> {
  if (read(busy)) return
  set(busy, 'rerender')
  const t = useT()
  try {
    const out = await plugin.request('dl.rerender', { path: read(selected), id: r.id }, { timeoutMs: 120_000 })
    await loadReports()
    if (out.ok) set(notice, out.opened?.ok === false ? { tone: 'warning', text: t.fmt(t.openFailed, { error: out.opened.error ?? out.opened.via }) } : { tone: 'success', text: t.rerendered })
    else set(notice, null)
  } catch (e) {
    set(notice, { tone: 'danger', text: msg(e) })
  } finally {
    set(busy, null)
  }
}

async function loadConfig(): Promise<void> {
  try {
    const c = await plugin.request('dl.config')
    set(langSetting, c.language ?? 'auto')
  } catch {}
}

/** A fresh panel starts from scratch (module state outlives a closed panel). */
function reset(): void {
  set(targets, null)
  set(loadError, null)
  set(selected, '')
  set(base, '')
  set(head, '')
  set(includeWorktree, false)
  set(reportLang, null)
  set(reports, [])
  set(shown, null)
  set(busy, null)
  set(notice, null)
  set(agentConfirm, null)
}

export function setup(ctx: PanelContext): void {
  reset()
  void loadConfig()
  void loadTargets()
  ctx.subscriptions.push(plugin.on('dl.config', (c) => set(langSetting, c.language ?? 'auto')))
  // narrative.json shows up when the agent writes it: keep the list fresh while the panel is visible
  const poll = setInterval(() => {
    if (read(ctx.visible) && !read(busy)) void loadReports()
  }, POLL_MS)
  const clock = setInterval(() => {
    if (read(ctx.visible)) set(now, Date.now())
  }, CLOCK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(poll) }, { dispose: () => clearInterval(clock) })
}

// ------------------------------------------------------------------ views

function NoticeView() {
  const t = useT()
  const n = read(notice)
  if (!n) return null
  // Without a title Orca's Callout falls back to a title in Orca's own language, not the panel's.
  const title = { success: t.noticeSuccess, danger: t.noticeDanger, warning: t.noticeWarning, neutral: t.noticeNeutral }[n.tone]
  return (
    <Callout tone={n.tone} title={title}>
      <Stack gap="xs">
        <Text size="sm">{n.text}</Text>
        {n.lines?.map((l) => (
          <Text key={l} size="xs" muted>
            {l}
          </Text>
        ))}
        {n.code ? <Code block>{n.code}</Code> : null}
      </Stack>
    </Callout>
  )
}

function Form() {
  const t = useT()
  const list = read(targets)?.targets ?? []
  const b = read(busy)
  return (
    <Stack gap="sm">
      <Select
        label={t.worktree}
        value={read(selected)}
        options={list.map((x) => ({ value: x.path, label: targetLabel(t, x) }))}
        onChange={(v) => void selectTarget(v)}
      />
      <Input label={t.base} value={read(base)} placeholder={t.basePlaceholder} onChange={(v) => set(base, v)} />
      <Input label={t.head} value={read(head)} onChange={(v) => set(head, v)} onSubmit={() => void generate()} />
      <Text size="xs" muted>
        {t.rangeHint}
      </Text>
      <Checkbox label={t.includeWorktree} description={t.includeWorktreeHint} checked={read(includeWorktree)} onChange={(v) => set(includeWorktree, v)} />
      <Select
        label={t.reportLanguage}
        value={read(reportLang) ?? t.lang}
        options={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l] }))}
        onChange={(v) => set(reportLang, v)}
      />
      {b === 'generate' ? (
        <Spinner label={t.generating} />
      ) : (
        <Button tone="accent" icon="play" disabled={!read(selected) || b !== null} onPress={generate}>
          {t.generate}
        </Button>
      )}
    </Stack>
  )
}

function NarrativeView({ r }: { r: Report }) {
  const t = useT()
  const c = read(agentConfirm)
  const b = read(busy)
  if (c && c.id === r.id) {
    return (
      <Callout tone="accent" title={t.agentConfirmTitle} icon="agent">
        <Stack gap="sm">
          <Text size="sm">{t.agentConfirmIntro}</Text>
          <Code block>{c.display}</Code>
          <Text size="xs" muted>
            {t.agentCommandHint}
          </Text>
          <Row gap="xs" wrap>
            <Button tone="accent" icon="terminal" disabled={b !== null} onPress={launchAgent}>
              {t.runInTerminal}
            </Button>
            <Button variant="ghost" onPress={() => set(agentConfirm, null)}>
              {t.cancel}
            </Button>
          </Row>
        </Stack>
      </Callout>
    )
  }
  if (r.narrative === 'pending') {
    return (
      <Callout tone={r.narrativeErrors.length ? 'danger' : 'success'} title={t.narrativeTitle} icon="file-text">
        <Stack gap="sm">
          <Text size="sm">{r.narrativeErrors.length ? t.narrativeInvalid : t.narrativePending}</Text>
          {r.narrativeErrors.length ? <Code block>{r.narrativeErrors.join('\n')}</Code> : null}
          <Row gap="xs" wrap>
            {b === 'rerender' ? (
              <Spinner label={t.generating} />
            ) : (
              <Button tone="accent" icon="refresh" disabled={b !== null} onPress={() => rerender(r)}>
                {t.rerender}
              </Button>
            )}
            <Button variant="ghost" icon="agent" disabled={b !== null} onPress={() => askAgent(r)}>
              {t.askAgent}
            </Button>
          </Row>
        </Stack>
      </Callout>
    )
  }
  return (
    <Stack gap="xs">
      <Text weight="medium">{t.narrativeTitle}</Text>
      <Text size="xs" muted>
        {r.narrative === 'rendered' ? t.narrativeRendered : t.narrativeNone}
      </Text>
      <Button variant="outline" icon="agent" disabled={b !== null} onPress={() => askAgent(r)}>
        {t.askAgent}
      </Button>
    </Stack>
  )
}

function ReportView({ r }: { r: Report }) {
  const t = useT()
  const clock = read(now)
  const short = (s: string) => s.slice(0, 8)
  const range = `${r.base || short(r.baseSha)}…${r.head}${r.worktree ? ' + WORKTREE' : ''}`
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center" justify="between">
        <Heading level={3}>{t.current}</Heading>
        {r.narrative === 'rendered' ? <Badge tone="success">narrative</Badge> : null}
      </Row>
      <KeyValue
        items={[
          { label: t.range, value: range, code: true },
          { label: t.baseCommit, value: r.baseReason.startsWith('merge-base') ? `${short(r.baseSha)} (merge-base)` : short(r.baseSha), code: true },
          { label: t.changes, value: t.fmt(t.changesValue, { files: r.files, additions: r.additions, deletions: r.deletions }) },
          { label: t.created, value: t.ago(r.createdAt, clock) },
          { label: t.language, value: LANG_NAMES[r.lang as keyof typeof LANG_NAMES] ?? r.lang }
        ]}
      />
      <Button tone="accent" icon="globe" onPress={() => open(r, 'report.html')}>
        {t.openReport}
      </Button>
      <Stack gap="xs">
        <Text weight="medium">{t.diagrams}</Text>
        {r.diagrams.length ? (
          <Row gap="xs" wrap>
            {r.diagrams.map((d) => (
              <Button key={d} size="sm" variant="outline" icon="file" onPress={() => open(r, d)}>
                {d.replace(/\.excalidraw$/, '')}
              </Button>
            ))}
          </Row>
        ) : (
          <Text size="xs" muted>
            {t.noDiagrams}
          </Text>
        )}
        <Text size="xs" muted>
          {t.diagramsHint}
        </Text>
      </Stack>
      <NarrativeView r={r} />
    </Stack>
  )
}

function Recent() {
  const t = useT()
  const list = read(reports)
  const clock = read(now)
  const cur = currentReport()
  const target = read(targets)?.targets.find((x) => x.path === read(selected))
  return (
    <Stack gap="xs">
      <Text weight="medium">{t.recent}</Text>
      {list.length === 0 ? (
        <Text size="xs" muted>
          {t.noReports}
        </Text>
      ) : (
        <List label={t.fmt(t.recentLabel, { name: target?.name ?? '' })}>
          {list.map((r) => (
            <ListItem
              key={r.id}
              icon="file-text"
              title={`${r.head} ← ${r.base || r.baseSha.slice(0, 8)}`}
              description={`${t.ago(r.createdAt, clock)} · ${r.lang} · ${t.fmt(t.changesValue, { files: r.files, additions: r.additions, deletions: r.deletions })}`}
              current={cur?.id === r.id}
              onPress={() => {
                set(shown, r.id)
                set(agentConfirm, null)
                void open(r, 'report.html')
              }}
            />
          ))}
        </List>
      )}
    </Stack>
  )
}

export default function Panel() {
  const t = useT()
  const tg = read(targets)
  const err = read(loadError)
  const r = currentReport()
  return (
    <Box padding="none" gap="md">
      <Stack gap="md">
        <Row justify="between" align="center">
          <Heading level={2}>{t.title}</Heading>
          <IconButton icon="refresh" label={t.refresh} variant="ghost" size="sm" onPress={() => void loadTargets().then(loadReports)} />
        </Row>
        {!tg ? (
          err ? (
            <Callout tone="danger" title={t.loadErrorTitle}>
              {err}
            </Callout>
          ) : (
            <Skeleton lines={4} label={t.loading} />
          )
        ) : tg.targets.length === 0 ? (
          <EmptyState icon="branch" title={t.noTargetsTitle} description={err ?? t.noTargetsDescription} />
        ) : (
          <Stack gap="md">
            <Form />
            <NoticeView />
            {r ? (
              <Stack gap="md">
                <Separator />
                <ReportView r={r} />
              </Stack>
            ) : null}
            <Separator />
            <Recent />
          </Stack>
        )}
      </Stack>
    </Box>
  )
}
