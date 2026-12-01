import 'fake-indexeddb/auto'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, Firestore, getDocsFromServer } from 'firebase/firestore'
import { enableFirebaseCloud, uploadFirebaseMigration } from './firebaseMigration'
import { loadState, prepareFirebaseMigration, saveFirebaseConsent, saveState, startFirebaseLocal } from './storage'
import { newState } from './study'

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('Firebase migration against emulator', () => {
  let environment: RulesTestEnvironment
  beforeAll(async () => { environment = await initializeTestEnvironment({ projectId: 'demo-wordpocket' }) })
  afterAll(async () => { await environment.cleanup() })

  it('requires consent, uploads immutable chunks and verifies an idempotent retry', async () => {
    const uid = `user-${crypto.randomUUID()}`
    const identity = { uid, googleSubject: 'google-subject' }
    const compat = environment.authenticatedContext(uid).firestore()
    if (!('_delegate' in compat) || !(compat._delegate instanceof Firestore)) throw new Error('Modular Firestore unavailable')
    const db = compat._delegate
    const state = newState()
    state.settings.topic = '한글'
    await saveState(state)
    const migration = await prepareFirebaseMigration(uid, identity.googleSubject, 'local', state)
    await startFirebaseLocal(uid, identity.googleSubject, migration.id)
    await expect(enableFirebaseCloud(db, identity, () => identity)).rejects.toThrow(/consent/)
    await saveFirebaseConsent(uid, true)
    const generation = await enableFirebaseCloud(db, identity, () => identity)
    await uploadFirebaseMigration(db, identity, () => identity, generation, migration)
    await uploadFirebaseMigration(db, identity, () => identity, generation, migration)
    const events = await getDocsFromServer(collection(db, 'users', uid, 'events'))
    const chunks = await getDocsFromServer(collection(db, 'users', uid, 'chunks'))
    expect(events.size).toBe(1)
    expect(chunks.size).toBe(1)
    expect(await loadState()).toEqual(state)
    await saveFirebaseConsent(uid, false)
    await expect(uploadFirebaseMigration(db, identity, () => identity, generation, migration)).rejects.toThrow(/consent/)
  })
})
