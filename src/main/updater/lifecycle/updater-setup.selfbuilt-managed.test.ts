import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdaterSetup } from './updater-setup'
import { updaterMainWindow } from '../testing/updater-test-main-window'

const { autoUpdater, appQuit, powerMonitorOn } = vi.hoisted(() => ({
  autoUpdater: {
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => null),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn(),
    on: vi.fn()
  },
  appQuit: vi.fn(),
  powerMonitorOn: vi.fn()
}))

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), {
    isPackaged: true,
    getVersion: () => '1.0.0',
    quit: appQuit
  }),
  autoUpdater: new EventEmitter(),
  powerMonitor: { on: powerMonitorOn }
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

function expectNoReleaseUpdaterWork(): void {
  expect(autoUpdater.setFeedURL).not.toHaveBeenCalled()
  expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled()
  expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  expect(appQuit).not.toHaveBeenCalled()
  expect(powerMonitorOn).not.toHaveBeenCalled()
}

describe('updater in a managed self-build', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('delegates updates to the self-built updater without loading the release updater', async () => {
    vi.stubEnv('ORCA_SELFBUILT_MANAGED', '1')
    const send = vi.fn()
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(updaterMainWindow(send), { getAutomaticUpdates: () => true })
    updater.checkForUpdates()
    updater.checkForUpdatesFromMenu({ localBuild: true })
    updater.downloadUpdate()
    updater.applyAutomaticUpdatesSetting()
    updater.quitAndInstall()
    await vi.advanceTimersByTimeAsync(25 * 60 * 60 * 1000)

    expectNoReleaseUpdaterWork()
    expect(send).toHaveBeenCalledWith(
      'updater:status',
      expect.objectContaining({
        state: 'error',
        message: 'Updates are managed by the Orca self-built updater.'
      })
    )
  })

  it('honors the packaged self-build marker when launched without wrapper environment', async () => {
    const resources = mkdtempSync(join(tmpdir(), 'orca-selfbuilt-updater-'))
    const original = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    writeFileSync(join(resources, 'selfbuilt-managed.json'), '{}')
    Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
    try {
      const updater = new UpdaterSetup()
      updater.setupAutoUpdater(updaterMainWindow(vi.fn()))
      updater.checkForUpdatesFromMenu()
      updater.quitAndInstall()
      await vi.advanceTimersByTimeAsync(1_000)
      expectNoReleaseUpdaterWork()
    } finally {
      if (original) {
        Object.defineProperty(process, 'resourcesPath', original)
      } else {
        Reflect.deleteProperty(process, 'resourcesPath')
      }
      rmSync(resources, { recursive: true, force: true })
    }
  })
})
