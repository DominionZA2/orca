import { describe, expect, it, vi } from 'vitest'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import type { WorktreeMeta } from '../../shared/worktree/meta-types'
import { hostWorktreeTarget } from '../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../shared/worktree/types'
import { folderWorkspaceKey, worktreeWorkspaceKey } from '../../shared/workspace-scope'
import { updateRuntimeManagedWorktreeMetadata } from './runtime-managed-worktree-metadata'
import type { ResolvedWorkspaceParent } from './runtime-worktree-lineage-resolution'
import type { ResolvedWorktree } from './runtime-worktree-path-identity'
import type { RuntimeStore } from './runtime-store-contract'

function makeWorktree(overrides: Partial<ResolvedWorktree> = {}): ResolvedWorktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update only reads id, repoId, hostId and instanceId.
  return {
    id: 'repo-1::/workspace/app',
    repoId: 'repo-1',
    hostId: 'local',
    path: '/workspace/app',
    instanceId: 'instance-1',
    ...overrides
  } as unknown as ResolvedWorktree
}

function makeFolderParent(overrides: Partial<FolderWorkspace> = {}): ResolvedWorkspaceParent {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host check only reads these folder fields.
  const folderWorkspace = {
    id: 'fw-1',
    projectGroupId: 'group-1',
    name: 'Ticket workspace',
    folderPath: '/workspace',
    connectionId: null,
    linkedTask: null,
    ...overrides
  } as unknown as FolderWorkspace
  return {
    type: 'folder',
    workspaceKey: folderWorkspaceKey(folderWorkspace.id),
    folderWorkspace,
    instanceId: null
  }
}

function makeStore(): RuntimeStore {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update only reads these store members.
  return {
    getRepos: vi.fn(() => []),
    getProjectGroups: vi.fn(() => []),
    setWorktreeMeta: vi.fn(),
    setWorktreeLineage: vi.fn(),
    removeWorktreeLineage: vi.fn(),
    setWorkspaceLineage: vi.fn()
  } as unknown as RuntimeStore
}

function makePorts(worktree: ResolvedWorktree, parent?: ResolvedWorkspaceParent) {
  return {
    resolveWorktree: vi.fn(async () => worktree),
    resolveParent: vi.fn(async () => {
      if (!parent) {
        throw new Error('selector_not_found')
      }
      return parent
    }),
    validateParent: vi.fn(),
    invalidateResolved: vi.fn(),
    invalidateScan: vi.fn(),
    notifyChanged: vi.fn(),
    showWorktree: vi.fn(async () => worktree as unknown as Worktree)
  }
}

describe('updateRuntimeManagedWorktreeMetadata', () => {
  it('writes metadata through the resolved worktree execution host', async () => {
    const worktree = makeWorktree({ hostId: 'ssh:build-box' })
    const setWorktreeMeta = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update only reads these store members.
    const store = {
      getRepos: () => [],
      setWorktreeMeta
    } as unknown as RuntimeStore

    await updateRuntimeManagedWorktreeMetadata({
      selector: `id:${worktree.id}`,
      updates: { comment: 'remote row only' },
      store,
      ports: makePorts(worktree)
    })

    expect(setWorktreeMeta).toHaveBeenCalledExactlyOnceWith(
      hostWorktreeTarget({ id: worktree.id, hostId: 'ssh:build-box' }),
      { comment: 'remote row only' }
    )
  })

  describe('a folder workspace removed while its resolution was in flight (#22712)', () => {
    const folderRepo = { id: 'repo-1', path: '/workspace/app', displayName: 'app', kind: 'folder' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update only reads id, repoId, hostId and instanceId.
    const worktree = {
      id: 'repo-1::/workspace/app::workspace:0b6f6d2e-1c1d-4c55-9a51-3f1c0f4f2a10',
      repoId: 'repo-1',
      hostId: 'local',
      path: '/workspace/app',
      instanceId: 'instance-1'
    } as unknown as ResolvedWorktree

    function run(meta: Partial<WorktreeMeta> | undefined) {
      const setWorktreeMeta = vi.fn()
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the update only reads these store members.
      const store = {
        getRepos: () => [folderRepo],
        getWorktreeMeta: () => meta,
        getWorktreeMetaForHost: () => meta,
        setWorktreeMeta
      } as unknown as RuntimeStore
      const result = updateRuntimeManagedWorktreeMetadata({
        selector: `id:${worktree.id}`,
        updates: { lastActivityAt: 2 },
        store,
        ports: {
          resolveWorktree: vi.fn(async () => worktree),
          resolveParent: vi.fn(),
          validateParent: vi.fn(),
          invalidateResolved: vi.fn(),
          invalidateScan: vi.fn(),
          notifyChanged: vi.fn(),
          showWorktree: vi.fn(async () => worktree as unknown as Worktree)
        }
      })
      return { result, setWorktreeMeta }
    }

    it('refuses to recreate the removed workspace as a blank row', async () => {
      const { result, setWorktreeMeta } = run(undefined)

      await expect(result).rejects.toThrow('selector_not_found')
      expect(setWorktreeMeta).not.toHaveBeenCalled()
    })

    it('still writes to a folder workspace that exists', async () => {
      const { result, setWorktreeMeta } = run({ instanceId: 'instance-1' })

      await result
      expect(setWorktreeMeta).toHaveBeenCalledWith(
        hostWorktreeTarget({ id: worktree.id, hostId: 'local' }),
        { lastActivityAt: 2 }
      )
    })
  })

  it('attaches a worktree to a folder workspace parent through workspace lineage only', async () => {
    const worktree = makeWorktree()
    const store = makeStore()
    const ports = makePorts(worktree, makeFolderParent())

    await updateRuntimeManagedWorktreeMetadata({
      selector: `id:${worktree.id}`,
      updates: { lineage: { parentWorktree: 'folder:fw-1' } },
      store,
      ports
    })

    expect(store.setWorkspaceLineage).toHaveBeenCalledWith(
      expect.objectContaining({
        childWorkspaceKey: worktreeWorkspaceKey(worktree.id),
        childInstanceId: 'instance-1',
        parentWorkspaceKey: 'folder:fw-1',
        parentInstanceId: null,
        origin: 'manual',
        capture: { source: 'manual-action', confidence: 'explicit' }
      })
    )
    // A folder parent replaces any worktree parent; no worktree-lineage row remains.
    expect(store.removeWorktreeLineage).toHaveBeenCalledWith(
      hostWorktreeTarget({ id: worktree.id, hostId: 'local' })
    )
    expect(store.setWorktreeLineage).not.toHaveBeenCalled()
    expect(ports.validateParent).not.toHaveBeenCalled()
    expect(ports.notifyChanged).toHaveBeenCalledWith('repo-1')
  })

  it('attaches a runtime-hosted worktree to a local folder workspace', async () => {
    // A runtime environment's own server is local to the work it runs, so the
    // folder's `local` answer is the same host the worktree reports.
    const worktree = makeWorktree({ hostId: 'runtime:env-1' })
    const store = makeStore()

    await updateRuntimeManagedWorktreeMetadata({
      selector: `id:${worktree.id}`,
      updates: { lineage: { parentWorktree: 'folder:fw-1' } },
      store,
      ports: makePorts(worktree, makeFolderParent())
    })

    expect(store.setWorkspaceLineage).toHaveBeenCalledWith(
      expect.objectContaining({ parentWorkspaceKey: 'folder:fw-1' })
    )
  })

  it('attaches a runtime-hosted worktree to a folder workspace in the same runtime environment', async () => {
    const worktree = makeWorktree({ hostId: 'runtime:env-a' })
    const store = makeStore()

    await updateRuntimeManagedWorktreeMetadata({
      selector: `id:${worktree.id}`,
      updates: { lineage: { parentWorktree: 'folder:fw-1' } },
      store,
      ports: makePorts(worktree, makeFolderParent({ executionHostId: 'runtime:env-a' }))
    })

    expect(store.setWorkspaceLineage).toHaveBeenCalledWith(
      expect.objectContaining({ parentWorkspaceKey: 'folder:fw-1' })
    )
  })

  it('attaches an ssh worktree to a folder workspace on the same ssh target', async () => {
    const worktree = makeWorktree({ hostId: 'ssh:build-box' })
    const store = makeStore()

    await updateRuntimeManagedWorktreeMetadata({
      selector: `id:${worktree.id}`,
      updates: { lineage: { parentWorktree: 'folder:fw-1' } },
      store,
      ports: makePorts(worktree, makeFolderParent({ connectionId: 'build-box' }))
    })

    expect(store.setWorkspaceLineage).toHaveBeenCalledWith(
      expect.objectContaining({ parentWorkspaceKey: 'folder:fw-1' })
    )
  })

  it('rejects a folder workspace parent on a different execution host', async () => {
    const worktree = makeWorktree({ hostId: 'ssh:build-box' })
    const store = makeStore()

    await expect(
      updateRuntimeManagedWorktreeMetadata({
        selector: `id:${worktree.id}`,
        updates: { lineage: { parentWorktree: 'folder:fw-1' } },
        store,
        ports: makePorts(worktree, makeFolderParent())
      })
    ).rejects.toMatchObject({ code: 'LINEAGE_PARENT_CONTEXT_CONFLICT' })

    expect(store.setWorkspaceLineage).not.toHaveBeenCalled()
    expect(store.removeWorktreeLineage).not.toHaveBeenCalled()
  })

  it('rejects a folder workspace parent on a different ssh target', async () => {
    const worktree = makeWorktree({ hostId: 'ssh:build-box' })
    const store = makeStore()

    await expect(
      updateRuntimeManagedWorktreeMetadata({
        selector: `id:${worktree.id}`,
        updates: { lineage: { parentWorktree: 'folder:fw-1' } },
        store,
        ports: makePorts(worktree, makeFolderParent({ connectionId: 'other-box' }))
      })
    ).rejects.toMatchObject({ code: 'LINEAGE_PARENT_CONTEXT_CONFLICT' })

    expect(store.setWorkspaceLineage).not.toHaveBeenCalled()
  })

  it('rejects a folder workspace parent in a different runtime environment', async () => {
    const worktree = makeWorktree({ hostId: 'runtime:env-a' })
    const store = makeStore()

    await expect(
      updateRuntimeManagedWorktreeMetadata({
        selector: `id:${worktree.id}`,
        updates: { lineage: { parentWorktree: 'folder:fw-1' } },
        store,
        ports: makePorts(worktree, makeFolderParent({ executionHostId: 'runtime:env-b' }))
      })
    ).rejects.toMatchObject({ code: 'LINEAGE_PARENT_CONTEXT_CONFLICT' })

    expect(store.setWorkspaceLineage).not.toHaveBeenCalled()
  })

  it('rejects an ssh folder workspace parent for a runtime-hosted worktree', async () => {
    const worktree = makeWorktree({ hostId: 'runtime:env-a' })
    const store = makeStore()

    await expect(
      updateRuntimeManagedWorktreeMetadata({
        selector: `id:${worktree.id}`,
        updates: { lineage: { parentWorktree: 'folder:fw-1' } },
        store,
        ports: makePorts(worktree, makeFolderParent({ connectionId: 'build-box' }))
      })
    ).rejects.toMatchObject({ code: 'LINEAGE_PARENT_CONTEXT_CONFLICT' })

    expect(store.setWorkspaceLineage).not.toHaveBeenCalled()
  })
})
