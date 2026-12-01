import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSyncEvent, exportEvent, parseEvent } from './syncEvents'
import { loadAccount, loadState, saveState } from './storage'
import { newState } from './study'

const remote = vi.hoisted(() => ({ files: [] as { id: string; name: string; content: string }[], fail: false, failAfter: -1 }))
vi.mock('./googleDrive', async importOriginal => ({
  ...await importOriginal<typeof import('./googleDrive')>(),
  GoogleDriveService: class {
    async listEvents() {
      if (remote.fail) throw new Error('offline')
      return [...remote.files]
    }
    async createEvent(id: string, content: string) {
      if (remote.fail) throw new Error('offline')
      if (remote.failAfter === 0) throw new Error('interrupted upload')
      if (remote.failAfter > 0) remote.failAfter--
      remote.files.push({ id: crypto.randomUUID(), name: `wordpocket-event-${id}.json`, content })
    }
  }
}))
import { recordAccountState, syncAccount } from './syncService'

describe('account sync', () => {
  beforeEach(() => { remote.files = []; remote.fail = false; remote.failAfter = -1 })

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

  it('merges offline account branches, uploads the merge and does not mix in local mode', async () => {
    const subjectA = crypto.randomUUID(), subjectB = crypto.randomUUID()
    const initial = newState()
    const a = await syncAccount(subjectA, 'token', initial)
    const b = await syncAccount(subjectB, 'token', initial)
    const first = newState(), second = newState(), local = newState()
    first.records.a = { attempts: 1, remembered: 1, lastStudied: '2026-01-01', favorite: false }
    second.records.b = { attempts: 1, remembered: 0, lastStudied: '2026-01-02', favorite: false }
    local.settings.language = 'ko'
    await recordAccountState(subjectA, a.account, first)
    await recordAccountState(subjectB, b.account, second)
    await syncAccount(subjectA, 'token', initial)
    const result = await syncAccount(subjectB, 'token', local)
    expect(result.conflicts).toEqual([])
    const merged = result.account.events.find(event => event.id === result.account.head)!
    expect(merged.parents).toHaveLength(2)
    expect(merged.state.records).toEqual({ ...first.records, ...second.records })
    expect(merged.state.settings.language).toBe('en')
    expect(remote.files).toHaveLength(4)
    const repeated = await syncAccount(subjectA, 'token', local)
    expect(repeated.account.head).toBe(merged.id)
    expect(repeated.conflicts).toEqual([])
    expect(remote.files).toHaveLength(4)
  })

  it('uploads and retains both conflicting branches without creating a merge', async () => {
    const subjectA = crypto.randomUUID(), subjectB = crypto.randomUUID()
    const initial = newState()
    const a = await syncAccount(subjectA, 'token', initial)
    const b = await syncAccount(subjectB, 'token', initial)
    const first = newState(), second = newState()
    first.settings.language = 'ja'
    second.settings.language = 'ko'
    await recordAccountState(subjectA, a.account, first)
    await recordAccountState(subjectB, b.account, second)
    await syncAccount(subjectA, 'token', initial)
    const result = await syncAccount(subjectB, 'token', initial)
    expect(result.conflicts).toHaveLength(2)
    expect(result.conflicts.map(event => event.state.settings.language).sort()).toEqual(['ja', 'ko'])
    expect(remote.files).toHaveLength(3)
    expect((await loadAccount(subjectB))?.events).toHaveLength(3)
  })

  it('uploads parents before a merge and recovers from interrupted uploads', async () => {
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
    remote.failAfter = 1
    await expect(syncAccount(subjectB, 'token', initial)).rejects.toMatchObject({ stage: 'upload' })
    expect(remote.files).toHaveLength(3)
    expect(remote.files.map(file => parseEvent(file.content).parents.length).sort()).toEqual([0, 1, 1])
    remote.failAfter = -1
    const result = await syncAccount(subjectB, 'token', initial)
    expect(result.conflicts).toEqual([])
    const merged = result.account.events.find(event => event.id === result.account.head)!
    expect(merged.state.settings).toMatchObject({ language: 'ja', dailyGoal: 3 })
    expect(remote.files).toHaveLength(4)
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
