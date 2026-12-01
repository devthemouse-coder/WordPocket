import 'fake-indexeddb/auto'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, Firestore, getDocsFromServer, setDoc } from 'firebase/firestore'
import { enableFirebaseCloud, uploadFirebaseMigration } from './firebaseMigration'
import { syncFirebaseAccount } from './firebaseSync'
import { loadState, prepareFirebaseMigration, recordFirebaseState, saveFirebaseConsent, saveState, startFirebaseLocal } from './storage'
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

  it('merges independent learning from another device and uploads the local event', async () => {
    const uid = `user-${crypto.randomUUID()}`
    const identity = { uid, googleSubject: 'subject' }
    const compat = environment.authenticatedContext(uid).firestore()
    if (!('_delegate' in compat) || !(compat._delegate instanceof Firestore)) throw new Error('Modular Firestore unavailable')
    const db = compat._delegate
    const state = newState()
    await saveState(state)
    const migration = await prepareFirebaseMigration(uid, identity.googleSubject, 'local', state)
    const local = await startFirebaseLocal(uid, identity.googleSubject, migration.id)
    await saveFirebaseConsent(uid, true)
    const generation = await enableFirebaseCloud(db, identity, () => identity)
    await uploadFirebaseMigration(db, identity, () => identity, generation, migration)
    const changed = structuredClone(state)
    changed.records.a = { attempts: 1, remembered: 1, lastStudied: '', favorite: false }
    await recordFirebaseState(uid, local.revision, changed)
    const remote = {
      format: 'wordpocket-operation', version: 1, id: crypto.randomUUID(), deviceId: crypto.randomUUID(),
      baselineId: migration.id, parents: [], operations: [{ type: 'study', wordId: 'b', attempts: 1, remembered: 0 }]
    }
    await setDoc(doc(db, 'users', uid, 'events', `op_${remote.id}`), { generation, payload: JSON.stringify(remote) })
    const result = await syncFirebaseAccount(db, identity, () => identity, generation)
    expect(result.conflicts).toEqual([])
    expect(result.data.state.records.a.attempts).toBe(1)
    expect(result.data.state.records.b.attempts).toBe(1)
    expect((await getDocsFromServer(collection(db, 'users', uid, 'events'))).size).toBe(3)
    expect((await syncFirebaseAccount(db, identity, () => identity, generation)).data.state).toEqual(result.data.state)
  })
})
