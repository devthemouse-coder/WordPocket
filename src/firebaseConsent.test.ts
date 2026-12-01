import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { loadFirebaseConsent, saveFirebaseConsent } from './storage'

describe('Firebase consent', () => {
  it('is opt-in, UID-specific, and revocable without affecting another account', async () => {
    expect(await loadFirebaseConsent('alice')).toBe(false)
    await saveFirebaseConsent('alice', true)
    expect(await loadFirebaseConsent('alice')).toBe(true)
    expect(await loadFirebaseConsent('bob')).toBe(false)
    await saveFirebaseConsent('alice', false)
    expect(await loadFirebaseConsent('alice')).toBe(false)
  })

  it('rejects invalid UIDs', async () => {
    await expect(saveFirebaseConsent('', true)).rejects.toThrow()
    await expect(loadFirebaseConsent('a/b')).rejects.toThrow()
  })
})
