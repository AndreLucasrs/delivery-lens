// `orca plugin check` renders the panel with the real worker on a stand-in host.
// No worktrees: the empty state. One worktree that does not exist on disk: the form, no reports.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  empty: {
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'project.list': { projects: [], truncated: false },
      'workspace.readContext': null
    }
  },
  missingFolder: {
    results: {
      'workspace.list': {
        workspaces: [{ id: 'ws1', kind: 'worktree', name: 'main', project: 'demo', projectId: 'p1', path: '/does/not/exist', branch: 'main', hostId: 'local' }],
        truncated: false
      },
      'project.list': { projects: [{ id: 'p1', name: 'demo', kind: 'git', hostId: 'local', path: '/does/not/exist' }], truncated: false },
      'workspace.readContext': { workspaceId: 'ws1', branch: 'main', displayName: 'demo', terminals: [] }
    }
  }
})
