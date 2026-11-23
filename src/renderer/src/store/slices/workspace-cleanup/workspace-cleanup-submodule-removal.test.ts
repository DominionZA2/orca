import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  createCleanupTestStore,
  installWorkspaceCleanupApi,
  makeCandidate,
  NOW
} from './workspace-cleanup-slice-test-harness'

it('removes selected submodule worktrees in one batch without unlocking a locked sibling', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-cleanup-submodules-'))
  const repo = join(root, 'repo')
  const sub = join(root, 'sub')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'protocol.file.allow=always',
        ...args
      ],
      { cwd, windowsHide: true, stdio: 'pipe' }
    )
  try {
    git(root, 'init', sub)
    git(sub, 'commit', '--allow-empty', '-m', 'seed')
    git(root, 'init', repo)
    git(repo, 'submodule', 'add', sub, 'module')
    git(repo, 'commit', '-m', 'add submodule')
    const candidates = ['one', 'two', 'locked'].map((name) => {
      const path = join(root, name)
      git(repo, 'worktree', 'add', '--detach', path)
      git(path, 'submodule', 'update', '--init')
      return makeCandidate({ path, worktreeId: `repo1::${path}` })
    })
    git(repo, 'worktree', 'lock', candidates[2].path)
    installWorkspaceCleanupApi(
      vi.fn().mockResolvedValue({ scannedAt: NOW, candidates, errors: [] })
    )
    const store = createCleanupTestStore(
      vi.fn(async (target: { id: string }, force: boolean) => {
        const path = candidates.find((c) => c.worktreeId === target.id)!.path
        const attempt = spawnSync(
          'git',
          ['worktree', 'remove', ...(force ? ['--force'] : []), path],
          { cwd: repo, windowsHide: true, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }
        )
        return attempt.status === 0
          ? { ok: true }
          : { ok: false, error: `Failed to delete worktree at ${path}. ${attempt.stderr.trim()}` }
      })
    )
    store.setState({ workspaceCleanupScan: { scannedAt: NOW, candidates, errors: [] } })
    const result = await store.getState().removeWorkspaceCleanupCandidates(
      candidates.map((c) => c.worktreeId),
      { approvedCandidates: candidates }
    )
    expect(candidates.map((c) => existsSync(c.path))).toEqual([false, false, true])
    expect(result.failures.map((f) => f.worktreeId)).toEqual([candidates[2].worktreeId])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
