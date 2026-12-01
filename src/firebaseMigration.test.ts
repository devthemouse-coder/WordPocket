import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { parseBackup } from './backup'
import { loadAccount, loadState, prepareFirebaseMigration, saveAccount, saveState } from './storage'
import { newState } from './study'
import { createSyncEvent, parseArchive } from './syncEvents'

describe('Firebase migration backup', () => {
  it('captures local data once without changing the original and refuses a different source', async () => {
    const state = newState()
    state.settings.language = 'ja'
    await saveState(state)
    const first = await prepareFirebaseMigration('firebase-local', 'google-local', 'local', newState())
    state.settings.language = 'ko'
    await saveState(state)
    const retry = await prepareFirebaseMigration('firebase-local', 'google-local', 'local', newState())
    expect(retry).toEqual(first)
    expect(parseBackup(first.backup).settings.language).toBe('ja')
    expect((await loadState())!.settings.language).toBe('ko')
    await expect(prepareFirebaseMigration('firebase-local', 'other-google', 'local', newState())).rejects.toThrow(/pending/)
  })

  it('preserves the full verified Google account history and source revision', async () => {
    const state = newState()
    state.settings.language = 'ko'
    const root = createSyncEvent(state, crypto.randomUUID())
    const account = { revision: 'original', head: root.id, events: [root] }
    await saveAccount('google-account', account)
    const result = await prepareFirebaseMigration('firebase-account', 'google-account', 'google-account', newState())
    expect(result.heads).toEqual([root.id])
    expect(result.sourceRevision).toBe('original')
    expect(parseArchive(result.archive!)).toEqual([root])
    expect(parseBackup(result.backup)).toEqual(state)
    expect(await loadAccount('google-account')).toEqual(account)
    await expect(prepareFirebaseMigration('different-uid', 'different-subject', 'google-account', newState())).rejects.toThrow(/unavailable/)
  })
})
