import { after, before, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore'

let environment
before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-wordpocket',
    firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') }
  })
})
after(async () => { if (environment) await environment.cleanup() })

test('only the authenticated owner can access immutable events and chunks', async () => {
  const alice = environment.authenticatedContext('alice').firestore()
  const bob = environment.authenticatedContext('bob').firestore()
  const anonymous = environment.unauthenticatedContext().firestore()
  await assertSucceeds(setDoc(doc(alice, 'users/alice'), { generation: 'generation_1', enabled: true }))
  const aliceEvent = doc(alice, 'users/alice/events/event_1')
  const payload = { payload: '{"id":"event_1"}', generation: 'generation_1' }
  await assertSucceeds(setDoc(aliceEvent, payload))
  await assertSucceeds(getDoc(aliceEvent))
  await assertFails(getDoc(doc(bob, 'users/alice/events/event_1')))
  await assertFails(getDoc(doc(anonymous, 'users/alice/events/event_1')))
  await assertFails(setDoc(doc(bob, 'users/alice/events/event_2'), payload))
  await assertFails(setDoc(aliceEvent, { payload: 'changed', generation: 'generation_1' }))
  await assertFails(deleteDoc(doc(bob, 'users/alice/events/event_1')))
  await assertSucceeds(deleteDoc(aliceEvent))
  const chunk = doc(alice, 'users/alice/chunks/chunk_1')
  await assertSucceeds(setDoc(chunk, payload))
  await assertSucceeds(deleteDoc(chunk))
})

test('rejects invalid documents and unrelated paths', async () => {
  const alice = environment.authenticatedContext('alice').firestore()
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: '', generation: 'generation_1' }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 'x', generation: 'generation_1', extra: true }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 42, generation: 'generation_1' }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 'x'.repeat(800001), generation: 'generation_1' }))
  await assertFails(setDoc(doc(alice, 'users/alice/other/event_1'), { payload: 'x', generation: 'generation_1' }))
  await assertFails(setDoc(doc(alice, 'users/alice'), { payload: 'x' }))
})

test('disabling and changing generation prevents stale devices from uploading', async () => {
  const alice = environment.authenticatedContext('alice').firestore()
  const control = doc(alice, 'users/alice')
  const stale = doc(alice, 'users/alice/events/stale')
  await assertSucceeds(setDoc(control, { generation: 'generation_1', enabled: false }))
  await assertFails(setDoc(stale, { payload: 'x', generation: 'generation_1' }))
  await assertSucceeds(setDoc(control, { generation: 'generation_2', enabled: true }))
  await assertFails(setDoc(stale, { payload: 'x', generation: 'generation_1' }))
  await assertSucceeds(setDoc(stale, { payload: 'x', generation: 'generation_2' }))
})
