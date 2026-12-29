// Panel <-> worker contract, declared once: plugin/panel.tsx and plugin/worker.ts both read it.
export {}

/** A Git worktree open in Orca that the panel can report on. */
export type Target = {
  workspaceId: string
  /** Absolute path of the worktree. */
  path: string
  /** Project name in Orca. */
  name: string
  branch: string | null
  /** The project is hidden in Orca's sidebar (its worktrees still show here, at the end). */
  hidden: boolean
}

export type Targets = { targets: Target[]; activeWorkspaceId: string | null; errors: string[] }

/** What the panel pre-fills for a worktree. */
export type Defaults = {
  /** Remote default branch (origin/HEAD, then origin/main, origin/master...), or '' when none. */
  base: string
  /** Current branch, or HEAD when detached. */
  head: string
  branch: string | null
}

/** none: no narrative.json; pending: narrative.json newer than the report; rendered: the report shows it. */
export type NarrativeState = 'none' | 'pending' | 'rendered'

export type Report = {
  /** `<branch-slug>/<stamp>`, relative to `<worktree>/.delivery-lens/`. */
  id: string
  /** Absolute run folder. */
  dir: string
  head: string
  base: string
  baseSha: string
  headSha: string
  baseReason: string
  lang: string
  worktree: boolean
  /** epoch ms of the last render. */
  createdAt: number
  files: number
  additions: number
  deletions: number
  /** File names under diagrams/, e.g. architecture.excalidraw. */
  diagrams: string[]
  narrative: NarrativeState
  /** Errors from the last failed re-render with the narrative. */
  narrativeErrors: string[]
}

export type OpenResult = { ok: boolean; via: string; error?: string }

export type GenerateInput = { path: string; base: string; head: string; lang: string; worktree?: boolean }

/** language: panel UI language, "auto" (Orca's) or a code. */
export type Config = { agentCommand: string; setupCommand: string; language: string }

declare module 'orca' {
  interface PluginRequests {
    'dl.targets': { output: Targets }
    'dl.defaults': { input: { path: string }; output: Defaults }
    'dl.reports': { input: { path: string }; output: { reports: Report[] } }
    /** extract + render in the worker, then opens report.html in Orca's browser. */
    'dl.generate': { input: GenerateInput; output: { report: Report; opened: OpenResult; warnings: string[] } }
    /** file: "report.html" or a diagram file name. */
    'dl.open': { input: { path: string; id: string; file: string }; output: OpenResult }
    /** The command that would go to the terminal (home folder shown as ~), and where narrative.json goes. */
    'dl.agentPreview': { input: { path: string; id: string }; output: { line: string; display: string; narrativePath: string } }
    /** Opens an Orca terminal in the worktree and starts the agent with the prompt. */
    'dl.askAgent': { input: { path: string; id: string }; output: { line: string; display: string; terminalId: string | null; via: string } }
    /** Validates narrative.json and renders again; errors when it is invalid. */
    'dl.rerender': { input: { path: string; id: string }; output: { ok: boolean; report: Report; errors: string[]; opened?: OpenResult } }
    'dl.config': { input: Partial<Config> | undefined; output: Config }
  }
  interface PluginPanelEvents {
    'dl.config': Config
  }
}
