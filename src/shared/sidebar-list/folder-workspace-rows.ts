import type { Worktree } from '../worktree/types'
import type { WorkspaceLineage } from '../worktree/lineage-types'
import { getWorktreeHostIdentity } from '../worktree/host-qualified-identity'
import { getFolderWorkspaceHostIdentity } from '../folder-workspace-worktree'
import { folderWorkspaceKey } from '../workspace-scope'
import { getAttachedWorktreesByFolderWorkspaceId } from './folder-workspace-attached'
import { getFolderWorkspaceAttachedGroupKey } from './group-keys'
import type { RenderableFolderWorkspace } from './folder-workspace-lanes'
import type { SectionAppendContext } from './group-sections'
import { appendWorktreeRows } from './row-builders'
import type { FolderWorkspaceRow } from './row-types'
import type { WorktreeGroupEntry } from './worktree-group-entry'

/** One host-keyed folder row constructor for all emitters; IDs can collide across hosts. */
export function buildFolderWorkspaceRow(
  pair: RenderableFolderWorkspace,
  groupDepth: number,
  attached: { childCount: number; collapsed: boolean } = { childCount: 0, collapsed: false }
): FolderWorkspaceRow {
  return {
    type: 'folder-workspace',
    key: `folder-workspace:${getFolderWorkspaceHostIdentity(pair.folderWorkspace)}`,
    folderWorkspace: pair.folderWorkspace,
    projectGroup: pair.projectGroup,
    depth: 0,
    groupDepth,
    attachedChildCount: attached.childCount,
    ...(attached.childCount > 0
      ? {
          attachedGroupKey: getFolderWorkspaceAttachedGroupKey(pair.folderWorkspace.id),
          attachedCollapsed: attached.collapsed
        }
      : {})
  }
}

/**
 * Splits worktrees attached to a rendered folder workspace out of the natural rows, and plans one
 * occurrence section per folder (keyed by `folderWorkspaceKey(id)`) so lineage nests inside it too.
 *
 * Why: an attached worktree lives inside its folder's card, whatever lane its own status would
 * pick, so it must not also be a row of its own. A pinned attached worktree stays only in the
 * pinned section, even when pinned rows are duplicated into groups. A folder that is not rendered
 * (host filter) keeps its children visible as ordinary rows rather than hiding them.
 */
export function planFolderAttached(
  placedNatural: readonly Worktree[],
  pinned: readonly Worktree[],
  folderWorkspaces: readonly RenderableFolderWorkspace[],
  workspaceLineageByChildKey: Readonly<Record<string, WorkspaceLineage>>
): {
  natural: readonly Worktree[]
  attachedByFolderId: Map<string, Worktree[]>
  sections: { key: string; group: WorktreeGroupEntry; items: readonly Worktree[] }[]
} {
  const renderableFolderIds = new Set(folderWorkspaces.map((pair) => pair.folderWorkspace.id))
  const allAttachedByFolderId = [
    ...getAttachedWorktreesByFolderWorkspaceId(placedNatural, workspaceLineageByChildKey)
  ].filter(([folderId]) => renderableFolderIds.has(folderId))
  const attachedIdentities = new Set(
    allAttachedByFolderId.flatMap(([, children]) => children).map(getWorktreeHostIdentity)
  )
  const pinnedIdentities = new Set(pinned.map(getWorktreeHostIdentity))
  const attachedByFolderId = new Map(
    allAttachedByFolderId.map(([folderId, children]) => [
      folderId,
      children.filter((child) => !pinnedIdentities.has(getWorktreeHostIdentity(child)))
    ])
  )
  return {
    natural: placedNatural.filter(
      (worktree) => !attachedIdentities.has(getWorktreeHostIdentity(worktree))
    ),
    attachedByFolderId,
    sections: [...attachedByFolderId].map(([folderId, items]) => ({
      key: folderWorkspaceKey(folderId),
      group: { label: '', items, repoIds: new Set<string>() },
      items
    }))
  }
}

/**
 * Emits each folder workspace row followed by its attached worktrees, nested one
 * level deep (cross-status nesting: a child renders under its folder whatever
 * lane the child's own status would have put it in).
 */
export function appendFolderWorkspaceRows(
  ctx: Pick<
    SectionAppendContext,
    | 'result'
    | 'repoOf'
    | 'collapsedGroups'
    | 'mixedWorktreeHostContextLabels'
    | 'occurrencePlan'
    | 'attachedByFolderId'
  >,
  pairs: readonly RenderableFolderWorkspace[],
  groupDepth: number
): void {
  for (const pair of pairs) {
    const attached = ctx.attachedByFolderId.get(pair.folderWorkspace.id) ?? []
    const collapsed = ctx.collapsedGroups.has(
      getFolderWorkspaceAttachedGroupKey(pair.folderWorkspace.id)
    )
    ctx.result.push(
      buildFolderWorkspaceRow(pair, groupDepth, { childCount: attached.length, collapsed })
    )
    if (attached.length === 0 || collapsed) {
      continue
    }
    appendWorktreeRows(ctx.result, ctx.repoOf, ctx.occurrencePlan, {
      collapsedGroups: ctx.collapsedGroups,
      groupDepth,
      sectionKey: folderWorkspaceKey(pair.folderWorkspace.id),
      hostContextLabelByWorktreeIdentity: ctx.mixedWorktreeHostContextLabels,
      baseDepth: 1
    })
  }
}
