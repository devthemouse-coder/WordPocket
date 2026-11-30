import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSyncEvent, exportEvent, parseEvent } from './syncEvents'
import { loadAccount, loadState, saveState } from './storage'
import { newState } from './study'

const remote = vi.hoisted(() => ({ files: [] as { id: string; name: string; content: string }[], fail: false }))
vi.mock('./googleDrive', async importOriginal => ({
  ...await importOriginal<typeof import('./googleDrive')>(),
  GoogleDriveService: class {
    async listEvents() {
      if (remote.fail) throw new Error('offline')
      return [...remote.files]
    }
    async createEvent(id: string, content: string) {
      if (remote.fail) throw new Error('offline')
      remote.files.push({ id: crypto.randomUUID(), name: `wordpocket-event-${id}.json`, content })
    }
  }
}))
import { recordAccountState, syncAccount } from './syncService'

describe('account sync', () => {
  beforeEach(() => { remote.files = []; remote.fail = false })

  it('initializes an empty account from local data without modifying the local state', async () => {
    const local = newState()
    local.settings.language = 'ja'
    await saveState(local)
    const result = await syncAccount(crypto.randomUUID(), 'token', local)
    expect(result.conflicts).toEqual([])
    expect(parseEvent(remote.files[0].content).state).toEqual(local)
    expect(await loadState()).toEqual(local)
  })

  it('uses existing Drive history rather than seeding unrelated local data', async () => {
    const local = newState(), driveState = newState()
    driveState.settings.language = 'ja'
    const event = createSyncEvent(driveState, crypto.randomUUID(), [])
    remote.files = [{ id: 'one', name: `wordpocket-event-${event.id}.json`, content: exportEvent(event) }]
    const result = await syncAccount(crypto.randomUUID(), 'token', local)
    expect(result.account.head).toBe(event.id)
    expect(result.account.events[0].state).toEqual(driveState)
    expect(remote.files).toHaveLength(1)
  })

  it('preserves both branches for simultaneous offline changes without merging', async () => {
    const subjectA = crypto.randomUUID(), subjectB = crypto.randomUUID()
    const initial = newState()
    const a = await syncAccount(subjectA, 'token', initial)
    const b = await syncAccount(subjectB, 'token', initial)
    const first = newState(), second = newState()
    first.settings.language = 'ja'
    second.settings.dailyGoal = 3
    await recordAccountState(subjectA, a.account, first)
    await recordAccountState(subjectB, b.account, second)
    await syncAccount(subjectA, 'token', initial)
    const result = await syncAccount(subjectB, 'token', initial)
    expect(result.conflicts).toHaveLength(2)
    expect(result.conflicts.map(event => event.state.settings.language)).toContain('ja')
    expect(result.conflicts.map(event => event.state.settings.dailyGoal)).toContain(3)
    expect(remote.files).toHaveLength(3)
    expect((await loadAccount(subjectB))?.events).toHaveLength(3)
  })

  it('does not seed, overwrite, or delete data after a network failure', async () => {
    const subject = crypto.randomUUID()
    const local = newState()
    const result = await syncAccount(subject, 'token', local)
    const before = await loadAccount(subject)
    remote.fail = true
    await expect(syncAccount(subject, 'token', local)).rejects.toMatchObject({ stage: 'remoteList' })
    expect(await loadAccount(subject)).toEqual(before)
    expect(result.account.events).toHaveLength(1)
  })

  it('rejects mismatched remote filenames before uploading', async () => {
    const event = createSyncEvent(newState(), crypto.randomUUID(), [])
    remote.files = [{ id: 'bad', name: `wordpocket-event-${crypto.randomUUID()}.json`, content: exportEvent(event) }]
    await expect(syncAccount(crypto.randomUUID(), 'token', newState())).rejects.toMatchObject({ stage: 'remoteData' })
    expect(remote.files).toHaveLength(1)
  })
})
