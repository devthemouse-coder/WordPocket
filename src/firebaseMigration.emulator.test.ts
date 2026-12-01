import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, Firestore, getDocsFromServer, setDoc } from 'firebase/firestore'
import { enableFirebaseCloud, readFirebaseMigration, uploadFirebaseMigration } from './firebaseMigration'
import { deleteFirebaseCloudData } from './firebaseCloud'
import { FirebaseBaselineConflict, syncFirebaseAccount } from './firebaseSync'
import { adoptFirebaseRemote, loadFirebaseLocal, loadState, prepareFirebaseMigration, recordFirebaseState, saveFirebaseConsent, saveState, startFirebaseLocal } from './storage'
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
    await expect(syncFirebaseAccount(db, identity, () => identity, generation)).rejects.toBeInstanceOf(FirebaseBaselineConflict)
    expect(await loadState()).toEqual(state)
    await uploadFirebaseMigration(db, identity, () => identity, generation, migration)
    await uploadFirebaseMigration(db, identity, () => identity, generation, migration)
    const events = await getDocsFromServer(collection(db, 'users', uid, 'events'))
    const chunks = await getDocsFromServer(collection(db, 'users', uid, 'chunks'))
    expect(events.size).toBe(1)
    expect(chunks.size).toBe(1)
    expect(await loadState()).toEqual(state)
    await saveFirebaseConsent(uid, false)
    await expect(uploadFirebaseMigration(db, identity, () => identity, generation, migration)).rejects.toThrow(/consent/)
    await saveFirebaseConsent(uid, true)
    await deleteFirebaseCloudData(db, uid, () => uid)
    expect((await getDocsFromServer(collection(db, 'users', uid, 'events'))).size).toBe(0)
    expect((await getDocsFromServer(collection(db, 'users', uid, 'chunks'))).size).toBe(0)
    await expect(setDoc(doc(db, 'users', uid, 'events', 'op_stale'), { generation, payload: 'stale' })).rejects.toThrow()
    expect((await loadFirebaseLocal(uid))!.baselineId).toBe(migration.id)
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

  it('restores a baseline on a second device and merges offline changes in both directions', async () => {
    const originalDatabase = globalThis.indexedDB
    const firstDevice = new IDBFactory(), secondDevice = new IDBFactory()
    try {
      globalThis.indexedDB = firstDevice
      const uid = `user-${crypto.randomUUID()}`
      const identity = { uid, googleSubject: 'subject' }
      const compat = environment.authenticatedContext(uid).firestore()
      if (!('_delegate' in compat) || !(compat._delegate instanceof Firestore)) throw new Error('Modular Firestore unavailable')
      const db = compat._delegate
      const state = newState()
      await saveState(state)
      const migration = await prepareFirebaseMigration(uid, identity.googleSubject, 'local', state)
      const first = await startFirebaseLocal(uid, identity.googleSubject, migration.id)
      await saveFirebaseConsent(uid, true)
      const generation = await enableFirebaseCloud(db, identity, () => identity)
      await uploadFirebaseMigration(db, identity, () => identity, generation, migration)

      globalThis.indexedDB = secondDevice
      await saveFirebaseConsent(uid, true)
      const remote = await readFirebaseMigration(db, identity, () => identity, generation, migration.id)
      const second = await adoptFirebaseRemote(uid, identity.googleSubject, remote)

      globalThis.indexedDB = firstDevice
      const firstChange = structuredClone(first.state)
      firstChange.records.a = { attempts: 1, remembered: 1, lastStudied: '', favorite: false }
      await recordFirebaseState(uid, first.revision, firstChange)

      globalThis.indexedDB = secondDevice
      const secondChange = structuredClone(second.state)
      secondChange.records.b = { attempts: 1, remembered: 0, lastStudied: '', favorite: false }
      await recordFirebaseState(uid, second.revision, secondChange)

      globalThis.indexedDB = firstDevice
      await syncFirebaseAccount(db, identity, () => identity, generation)
      globalThis.indexedDB = secondDevice
      await syncFirebaseAccount(db, identity, () => identity, generation)
      globalThis.indexedDB = firstDevice
      const merged = await syncFirebaseAccount(db, identity, () => identity, generation)
      globalThis.indexedDB = secondDevice
      const secondMerged = await syncFirebaseAccount(db, identity, () => identity, generation)
      expect(secondMerged.data.state).toEqual(merged.data.state)
      expect((await loadFirebaseLocal(uid))!.state.records).toHaveProperty('a')
      expect(secondMerged.data.state.records).toHaveProperty('b')
    } finally { globalThis.indexedDB = originalDatabase }
  })
})
