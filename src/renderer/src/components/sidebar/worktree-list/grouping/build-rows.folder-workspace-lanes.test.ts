import { describe, expect, it } from 'vitest'
import { buildRows } from './build-rows.test-fixture'
import { getFolderWorkspaceLaneKey } from '../../../../../../shared/sidebar-list/folder-workspace-lanes'
import {
  getFolderWorkspaceAttachedGroupKey,
  getPRLaneKey,
  PINNED_GROUP_KEY
} from '../../../../../../shared/sidebar-list/group-keys'
import { getPRGroupKey } from './pr-group-key'
import { getRenderRowKey } from '../listing/render-row'
import type {
  PinnedWorktreeDisplayPolicy,
  Row,
  WorktreeGroupBy
} from '../../../../../../shared/sidebar-list/row-types'
import { repo, worktree } from '../../worktree-list-groups-test-fixtures'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspace-types'
import type { ProjectGroup } from '../../../../../../shared/project-group-types'
import type { Repo } from '../../../../../../shared/repo-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host'
import type { WorkspaceLineage } from '../../../../../../shared/worktree/lineage-types'
import { folderWorkspaceKey, worktreeWorkspaceKey } from '../../../../../../shared/workspace-scope'

const GROUP: ProjectGroup = {
  id: 'group-1',
  name: 'Multi-repo Group',
  parentPath: '/tmp/parent',
  parentGroupId: null,
  createdFrom: 'folder-scan',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 1,
  updatedAt: 1
}

function makeFolderWorkspace(overrides: Partial<FolderWorkspace> = {}): FolderWorkspace {
  return {
    id: 'fw-1',
    projectGroupId: GROUP.id,
    name: 'Folder workspace',
    folderPath: '/tmp/parent',
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 1,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    workspaceStatus: 'in-progress',
    ...overrides
  }
}

const GROUPED_REPO: Repo = { ...repo, projectGroupId: GROUP.id }

function buildSidebarRows(options: {
  groupBy: WorktreeGroupBy
  folderWorkspaces?: readonly FolderWorkspace[]
  projectGroups?: readonly ProjectGroup[]
  worktrees?: (typeof worktree)[]
  collapsedGroups?: Set<string>
  pinnedDisplayPolicy?: PinnedWorktreeDisplayPolicy
  workspaceLineageByChildKey?: Record<string, WorkspaceLineage>
}): Row[] {
  const worktrees = options.worktrees ?? [worktree]
  return buildRows(
    options.groupBy,
    worktrees,
    new Map([[GROUPED_REPO.id, GROUPED_REPO]]),
    null,
    options.collapsedGroups ?? new Set<string>(),
    undefined,
    undefined,
    'manual',
    {},
    new Map(worktrees.map((entry) => [entry.id, entry])),
    false,
    undefined,
    options.projectGroups ?? [GROUP],
    new Set(),
    new Map(),
    new Map(),
    [],
    undefined,
    options.folderWorkspaces ?? [makeFolderWorkspace()],
    undefined,
    undefined,
    options.pinnedDisplayPolicy,
    undefined,
    options.workspaceLineageByChildKey ?? {}
  )
}

function attachedTo(folderWorkspaceId: string, worktreeId: string): WorkspaceLineage {
  return {
    childWorkspaceKey: worktreeWorkspaceKey(worktreeId),
    parentWorkspaceKey: folderWorkspaceKey(folderWorkspaceId),
    origin: 'manual',
    capture: { source: 'manual-action', confidence: 'explicit' },
    createdAt: 1
  }
}

function itemRows(rows: Row[]): Extract<Row, { type: 'item' }>[] {
  return rows.filter((row): row is Extract<Row, { type: 'item' }> => row.type === 'item')
}

function folderRows(rows: Row[]): Extract<Row, { type: 'folder-workspace' }>[] {
  return rows.filter(
    (row): row is Extract<Row, { type: 'folder-workspace' }> => row.type === 'folder-workspace'
  )
}

const ALL_GROUP_BY: WorktreeGroupBy[] = ['repo', 'workspace-status', 'pr-status', 'none']

describe('folder workspaces render under every Group by mode', () => {
  // Non-repo modes exercise the fix; repo mode guards existing behavior.
  for (const groupBy of ALL_GROUP_BY) {
    it(`emits the folder-workspace row when groupBy is ${groupBy}`, () => {
      expect(folderRows(buildSidebarRows({ groupBy }))).toHaveLength(1)
    })
  }

  it('does not duplicate the row under repo grouping', () => {
    const rows = buildSidebarRows({ groupBy: 'repo' })
    expect(folderRows(rows).map((row) => row.key)).toEqual(['folder-workspace:local|folder:fw-1'])
  })

  it('keys the same folder id on two hosts apart, as the desktop draws them', () => {
    const folders = [
      makeFolderWorkspace(),
      makeFolderWorkspace({ executionHostId: 'runtime:env-1', connectionId: null }),
      makeFolderWorkspace({ connectionId: 'gpu-vm' })
    ]
    const rows = folderRows(buildSidebarRows({ groupBy: 'none', folderWorkspaces: folders }))
    expect(new Set(rows.map((row) => row.key))).toEqual(
      new Set([
        'folder-workspace:local|folder:fw-1',
        'folder-workspace:runtime:env-1|folder:fw-1',
        'folder-workspace:ssh:gpu-vm|folder:fw-1'
      ])
    )
    expect(rows.map(getRenderRowKey)).toEqual(rows.map((row) => row.key))
  })
})

describe('worktrees attached to a folder workspace', () => {
  // The child's own status would put it in the todo lane; attachment wins.
  const attachedChild = { ...worktree, workspaceStatus: 'todo' as const }
  const lineage = { [worktreeWorkspaceKey(worktree.id)]: attachedTo('fw-1', worktree.id) }

  for (const groupBy of ALL_GROUP_BY) {
    it(`nests the child beneath its folder workspace when groupBy is ${groupBy}`, () => {
      const rows = buildSidebarRows({
        groupBy,
        worktrees: [attachedChild],
        workspaceLineageByChildKey: lineage
      })

      const [folderRow] = folderRows(rows)
      const [childRow, ...otherItems] = itemRows(rows)
      expect(otherItems).toHaveLength(0)
      expect(folderRow).toMatchObject({
        attachedChildCount: 1,
        attachedGroupKey: getFolderWorkspaceAttachedGroupKey('fw-1'),
        attachedCollapsed: false
      })
      expect(rows.indexOf(childRow)).toBe(rows.indexOf(folderRow) + 1)
      expect(childRow).toMatchObject({
        worktree: attachedChild,
        sectionKey: folderWorkspaceKey('fw-1'),
        depth: 1
      })
      expect(rows.some((row) => row.type === 'header' && row.key === 'workspace-status:todo')).toBe(
        false
      )
    })
  }

  it('hides the children while the attached group is collapsed', () => {
    const rows = buildSidebarRows({
      groupBy: 'workspace-status',
      worktrees: [attachedChild],
      workspaceLineageByChildKey: lineage,
      collapsedGroups: new Set([getFolderWorkspaceAttachedGroupKey('fw-1')])
    })

    expect(itemRows(rows)).toHaveLength(0)
    expect(folderRows(rows)[0]).toMatchObject({ attachedChildCount: 1, attachedCollapsed: true })
  })

  for (const groupBy of ALL_GROUP_BY) {
    it.each<PinnedWorktreeDisplayPolicy>(['single-location', 'duplicate-in-groups'])(
      `keeps a pinned attached child exclusively pinned under ${groupBy} with %s`,
      (pinnedDisplayPolicy) => {
        const rows = buildSidebarRows({
          groupBy,
          pinnedDisplayPolicy,
          worktrees: [{ ...attachedChild, isPinned: true }],
          workspaceLineageByChildKey: lineage
        })

        expect(itemRows(rows).map((row) => row.sectionKey)).toEqual([PINNED_GROUP_KEY])
        expect(folderRows(rows)[0]).toMatchObject({ attachedChildCount: 0 })
      }
    )
  }

  it('leaves the child in its own lane when the folder workspace is not rendered', () => {
    // Why: a host filter that hides the folder must not also hide its children.
    const rows = buildSidebarRows({
      groupBy: 'workspace-status',
      worktrees: [attachedChild],
      workspaceLineageByChildKey: lineage,
      folderWorkspaces: []
    })

    expect(itemRows(rows).map((row) => row.sectionKey)).toEqual(['workspace-status:todo'])
  })

  it('ignores lineage whose child instance no longer matches', () => {
    const staleLineage = {
      [worktreeWorkspaceKey(worktree.id)]: {
        ...attachedTo('fw-1', worktree.id),
        childInstanceId: 'instance-from-a-previous-checkout'
      }
    }
    const rows = buildSidebarRows({
      groupBy: 'workspace-status',
      worktrees: [{ ...attachedChild, instanceId: 'current-instance' }],
      workspaceLineageByChildKey: staleLineage
    })

    expect(itemRows(rows).map((row) => row.sectionKey)).toEqual(['workspace-status:todo'])
    expect(folderRows(rows)[0]).toMatchObject({ attachedChildCount: 0 })
  })
})

describe('a folder workspace can be the only member of a lane', () => {
  it('creates its status lane with no worktrees present', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status', worktrees: [] })
    expect(folderRows(rows)).toHaveLength(1)
    const header = rows.find((row) => row.type === 'header')
    expect(header).toBeDefined()
    expect(header && 'count' in header ? header.count : null).toBe(1)
  })

  it('renders in flat mode with no worktrees present', () => {
    const rows = buildSidebarRows({ groupBy: 'none', worktrees: [] })
    expect(folderRows(rows)).toHaveLength(1)
  })
})

describe('lane assignment', () => {
  it('routes to the same PR lane as a worktree with no PR', () => {
    const laneKey = getFolderWorkspaceLaneKey(
      { folderWorkspace: makeFolderWorkspace(), projectGroup: GROUP },
      'pr-status',
      []
    )
    const noPrWorktreeLane = getPRLaneKey(
      getPRGroupKey(worktree, new Map([[GROUPED_REPO.id, GROUPED_REPO]]), null)
    )
    expect(laneKey).toBe(noPrWorktreeLane)
  })
})

describe('ordering', () => {
  const ordered = [
    makeFolderWorkspace({ id: 'fw-low', name: 'Low', sortOrder: 1 }),
    makeFolderWorkspace({ id: 'fw-high', name: 'High', sortOrder: 9 })
  ]

  // Both emitters are covered: grouped lanes and the separate flat-mode path.
  for (const groupBy of ['workspace-status', 'none'] as WorktreeGroupBy[]) {
    it(`orders by manualOrder then sortOrder under ${groupBy}`, () => {
      const rows = buildSidebarRows({ groupBy, folderWorkspaces: ordered })
      expect(folderRows(rows).map((row) => row.folderWorkspace.id)).toEqual(['fw-high', 'fw-low'])
    })

    it(`prefers manualOrder over sortOrder under ${groupBy}`, () => {
      const rows = buildSidebarRows({
        groupBy,
        folderWorkspaces: [
          makeFolderWorkspace({ id: 'fw-low', name: 'Low', sortOrder: 9, manualOrder: 1 }),
          makeFolderWorkspace({ id: 'fw-high', name: 'High', sortOrder: 1, manualOrder: 9 })
        ]
      })
      expect(folderRows(rows).map((row) => row.folderWorkspace.id)).toEqual(['fw-high', 'fw-low'])
    })
  }
})

describe('membership is decided once, not per mode', () => {
  // Pair this negative case with a positive non-repo case so missing folder rows cannot pass vacuously.
  it('renders nothing when the owning project group is not visible', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status', projectGroups: [] })
    expect(folderRows(rows)).toHaveLength(0)
  })

  it('renders under a non-repo mode when the owning group is visible', () => {
    const rows = buildSidebarRows({ groupBy: 'workspace-status' })
    expect(folderRows(rows)).toHaveLength(1)
  })

  it('keeps archived folder workspaces behaving identically in every mode', () => {
    const archived = [makeFolderWorkspace({ isArchived: true })]
    const counts = ALL_GROUP_BY.map(
      (groupBy) => folderRows(buildSidebarRows({ groupBy, folderWorkspaces: archived })).length
    )
    // Keep archive handling consistent across modes; none currently filters folder workspaces by isArchived.
    expect(counts).toEqual([1, 1, 1, 1])
  })
})

describe('host bookkeeping for lanes containing folder workspaces', () => {
  const SSH_HOST = 'ssh:target-1' as ExecutionHostId

  it('scopes a collapsed folder-only lane header to its host', () => {
    const sshGroup: ProjectGroup = { ...GROUP, connectionId: 'target-1' }
    const rows = buildRows(
      'workspace-status',
      [],
      new Map(),
      null,
      new Set(['workspace-status:in-progress']),
      undefined,
      undefined,
      'manual',
      {},
      new Map(),
      false,
      undefined,
      [sshGroup],
      new Set(),
      new Map(),
      new Map(),
      [],
      undefined,
      [makeFolderWorkspace()]
    )
    const header = rows.find((row) => row.type === 'header')
    expect(header).toBeDefined()
    const counts = header && 'hostWorktreeCounts' in header ? header.hostWorktreeCounts : undefined
    expect(counts).toBeDefined()
    expect(counts?.get(SSH_HOST)).toBe(1)
  })

  it('gives a folder-only host an explicit empty id array', () => {
    const sshGroup: ProjectGroup = { ...GROUP, connectionId: 'target-1' }
    const rows = buildRows(
      'workspace-status',
      [],
      new Map(),
      null,
      new Set(),
      undefined,
      undefined,
      'manual',
      {},
      new Map(),
      false,
      undefined,
      [sshGroup],
      new Set(),
      new Map(),
      new Map(),
      [],
      undefined,
      [makeFolderWorkspace()]
    )
    const header = rows.find((row) => row.type === 'header')
    const ids = header && 'hostWorktreeIds' in header ? header.hostWorktreeIds : undefined
    // Publish the empty host key or host-section fallback will leak the global worktree IDs.
    expect(ids?.has(SSH_HOST)).toBe(true)
    expect(ids?.get(SSH_HOST)).toEqual([])
  })
})
