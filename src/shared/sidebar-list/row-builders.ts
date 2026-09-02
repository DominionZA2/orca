import type { Repo } from '../repo-types'
import type { Worktree } from '../worktree/types'
import { getWorktreeHostIdentity } from '../worktree/host-qualified-identity'
import { getFolderWorkspaceHostIdentity } from '../folder-workspace-worktree'
import { folderWorkspaceKey } from '../workspace-scope'
import { getFolderWorkspaceAttachedGroupKey, getWorktreeLineageGroupKey } from './group-keys'
import {
  getExpandedWorktreeOccurrences,
  type WorktreeOccurrencePlan
} from '../worktree-occurrence-plan'
import type { NoticeHostContext } from './host-labels'
import type { RenderableFolderWorkspace } from './folder-workspace-lanes'
import type {
  FolderWorkspaceRow,
  ImportedWorktreesCardCandidate,
  ImportedWorktreesCardRow,
  NewExternalWorktreesInboxCandidate,
  NewExternalWorktreesInboxRow,
  PendingCreationRef,
  PendingCreationRow,
  RepoOfWorktree,
  Row
} from './row-types'

export function buildPendingCreationRow(
  creation: PendingCreationRef,
  repoMap: Map<string, Repo>
): PendingCreationRow {
  return {
    type: 'pending-creation',
    key: `pending:${creation.creationId}`,
    creationId: creation.creationId,
    repo: repoMap.get(creation.repoId)
  }
}

export function buildImportedWorktreesCardRow(
  candidate: ImportedWorktreesCardCandidate,
  placement: ImportedWorktreesCardRow['placement'],
  hostContext?: NoticeHostContext
): ImportedWorktreesCardRow {
  return {
    type: 'imported-worktrees-card',
    key: `imported-worktrees-card:${placement}:${candidate.repo.id}`,
    repo: candidate.repo,
    hiddenWorktrees: candidate.hiddenWorktrees,
    placement,
    ...(hostContext
      ? { hostContextLabel: hostContext.label, hostContextHostId: hostContext.hostId }
      : {})
  }
}

export function buildNewExternalWorktreesInboxRow(
  candidate: NewExternalWorktreesInboxCandidate,
  hostContext?: NoticeHostContext
): NewExternalWorktreesInboxRow {
  return {
    type: 'new-external-worktrees-inbox',
    key: `new-external-worktrees-inbox:${candidate.repo.id}`,
    repo: candidate.repo,
    inboxWorktrees: candidate.inboxWorktrees,
    ...(hostContext
      ? { hostContextLabel: hostContext.label, hostContextHostId: hostContext.hostId }
      : {})
  }
}

export function appendWorktreeRows(
  result: Row[],
  repoOf: RepoOfWorktree,
  plan: WorktreeOccurrencePlan<Worktree>,
  options: {
    collapsedGroups: Set<string>
    groupDepth: number
    sectionKey: string
    hostContextLabelByRepoId?: ReadonlyMap<string, string>
    hostContextLabelByWorktreeIdentity?: ReadonlyMap<string, string>
    /** Depth the roots start at — 1 when they render beneath a folder workspace row. */
    baseDepth?: number
  }
): void {
  const baseDepth = options.baseDepth ?? 0
  const occurrences = getExpandedWorktreeOccurrences(
    plan.bySection.get(options.sectionKey) ?? [],
    (worktree) => options.collapsedGroups.has(getWorktreeLineageGroupKey(worktree))
  )
  for (const occurrence of occurrences) {
    const worktree = occurrence.row
    result.push({
      type: 'item',
      occurrence,
      rowKey: occurrence.key,
      sectionKey: occurrence.sectionKey,
      worktree,
      repo: repoOf(worktree),
      depth: occurrence.depth + baseDepth,
      groupDepth: options.groupDepth,
      isLastLineageChild: occurrence.isLastChild,
      lineageChildCount: occurrence.childCount,
      showProjectName: occurrence.showProjectName,
      hostContextLabel:
        options.hostContextLabelByWorktreeIdentity?.get(getWorktreeHostIdentity(worktree)) ??
        options.hostContextLabelByRepoId?.get(worktree.repoId),
      ...(occurrence.childCount > 0
        ? {
            lineageGroupKey: getWorktreeLineageGroupKey(worktree),
            lineageCollapsed: options.collapsedGroups.has(getWorktreeLineageGroupKey(worktree))
          }
        : {})
    })
  }
}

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

/** Worktrees nested beneath folder workspace rows, planned once per row plan. */
export type FolderAttachedRows = {
  /** Attached worktrees keyed by folder workspace id. */
  attachedByFolderId: ReadonlyMap<string, readonly Worktree[]>
  /** One occurrence section per folder, keyed by `folderWorkspaceKey(id)`. */
  plan: WorktreeOccurrencePlan<Worktree>
}

/**
 * Emits each folder workspace row followed by its attached worktrees, nested one
 * level deep (cross-status nesting: a child renders under its folder whatever
 * lane the child's own status would have put it in).
 */
export function appendFolderWorkspaceRows(
  result: Row[],
  pairs: readonly RenderableFolderWorkspace[],
  groupDepth: number,
  options: {
    folderAttached: FolderAttachedRows
    repoOf: RepoOfWorktree
    collapsedGroups: Set<string>
    hostContextLabelByWorktreeIdentity?: ReadonlyMap<string, string>
  }
): void {
  for (const pair of pairs) {
    const attached = options.folderAttached.attachedByFolderId.get(pair.folderWorkspace.id) ?? []
    const collapsed = options.collapsedGroups.has(
      getFolderWorkspaceAttachedGroupKey(pair.folderWorkspace.id)
    )
    result.push(
      buildFolderWorkspaceRow(pair, groupDepth, { childCount: attached.length, collapsed })
    )
    if (attached.length === 0 || collapsed) {
      continue
    }
    appendWorktreeRows(result, options.repoOf, options.folderAttached.plan, {
      collapsedGroups: options.collapsedGroups,
      groupDepth,
      sectionKey: folderWorkspaceKey(pair.folderWorkspace.id),
      hostContextLabelByWorktreeIdentity: options.hostContextLabelByWorktreeIdentity,
      baseDepth: 1
    })
  }
}
