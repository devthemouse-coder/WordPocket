import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { loadFirebaseLocal, loadState, prepareFirebaseMigration, recordFirebaseState, saveState, startFirebaseLocal } from './storage'
import { newState } from './study'

describe('Firebase local event queue', () => {
  it('saves state and events atomically and rejects stale writers without changing source', async () => {
    const state = newState()
    await saveState(state)
    const migration = await prepareFirebaseMigration('local-queue', 'subject-queue', 'local', state)
    const initial = await startFirebaseLocal('local-queue', 'subject-queue', migration.id)
    const next = structuredClone(initial.state)
    next.settings.language = 'ja'
    const saved = await recordFirebaseState('local-queue', initial.revision, next)
    expect(saved.events).toHaveLength(1)
    expect(saved.applied).toEqual([saved.events[0].id])
    expect(await loadFirebaseLocal('local-queue')).toEqual(saved)
    await expect(recordFirebaseState('local-queue', initial.revision, state)).rejects.toThrow(/another tab/)
    expect(await loadFirebaseLocal('local-queue')).toEqual(saved)
    expect(await loadState()).toEqual(state)
  })

  it('does not start migration if the source changed after backup', async () => {
    const original = newState()
    await saveState(original)
    const migration = await prepareFirebaseMigration('changed-source', 'changed-subject', 'local', original)
    const changed = structuredClone(original)
    changed.settings.language = 'ko'
    await saveState(changed)
    await expect(startFirebaseLocal('changed-source', 'changed-subject', migration.id)).rejects.toThrow(/source changed/)
    expect(await loadFirebaseLocal('changed-source')).toBeUndefined()
    expect(await loadState()).toEqual(changed)
  })
})
