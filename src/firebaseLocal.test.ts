import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { adoptFirebaseRemote, applyFirebaseRemote, loadFirebaseLocal, loadState, prepareFirebaseMigration, recordFirebaseState, saveState, startFirebaseLocal } from './storage'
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

  it('retains both branches without applying conflicting remote edits', async () => {
    const state = newState()
    await saveState(state)
    const migration = await prepareFirebaseMigration('conflict-uid', 'conflict-subject', 'local', state)
    const initial = await startFirebaseLocal('conflict-uid', 'conflict-subject', migration.id)
    const localState = structuredClone(state)
    localState.settings.language = 'ja'
    const local = await recordFirebaseState('conflict-uid', initial.revision, localState)
    const remote = { ...local.events[0], id: crypto.randomUUID(), deviceId: crypto.randomUUID(), operations: [{ type: 'setting' as const, field: 'language' as const, value: 'ko' }] }
    const result = await applyFirebaseRemote('conflict-uid', local.revision, [remote])
    expect(result.conflicts).toHaveLength(2)
    expect(result.data.events).toHaveLength(2)
    expect(result.data.state).toEqual(localState)
    expect((await loadFirebaseLocal('conflict-uid'))!.events).toHaveLength(2)
  })

  it('adopts a verified remote baseline without replacing local study data', async () => {
    const state = newState()
    state.settings.language = 'ja'
    await saveState(state)
    const remote = await prepareFirebaseMigration('remote-uid', 'remote-subject', 'local', state)
    const local = newState()
    local.settings.language = 'ko'
    await saveState(local)
    await expect(adoptFirebaseRemote('remote-uid', 'wrong-subject', remote)).rejects.toThrow(/identity/)
    const adopted = await adoptFirebaseRemote('remote-uid', 'remote-subject', remote)
    expect(adopted.state).toEqual(state)
    expect(await loadState()).toEqual(local)
    await expect(adoptFirebaseRemote('remote-uid', 'remote-subject', remote)).rejects.toThrow(/already exists/)
  })
})
