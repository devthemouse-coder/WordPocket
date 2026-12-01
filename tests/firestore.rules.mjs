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
  const aliceEvent = doc(alice, 'users/alice/events/event_1')
  const payload = { payload: '{"id":"event_1"}' }
  await assertSucceeds(setDoc(aliceEvent, payload))
  await assertSucceeds(getDoc(aliceEvent))
  await assertFails(getDoc(doc(bob, 'users/alice/events/event_1')))
  await assertFails(getDoc(doc(anonymous, 'users/alice/events/event_1')))
  await assertFails(setDoc(doc(bob, 'users/alice/events/event_2'), payload))
  await assertFails(setDoc(aliceEvent, { payload: 'changed' }))
  await assertFails(deleteDoc(doc(bob, 'users/alice/events/event_1')))
  await assertSucceeds(deleteDoc(aliceEvent))
  const chunk = doc(alice, 'users/alice/chunks/chunk_1')
  await assertSucceeds(setDoc(chunk, payload))
  await assertSucceeds(deleteDoc(chunk))
})

test('rejects invalid documents and unrelated paths', async () => {
  const alice = environment.authenticatedContext('alice').firestore()
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: '' }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 'x', extra: true }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 42 }))
  await assertFails(setDoc(doc(alice, 'users/alice/events/invalid'), { payload: 'x'.repeat(800001) }))
  await assertFails(setDoc(doc(alice, 'users/alice/other/event_1'), { payload: 'x' }))
  await assertFails(setDoc(doc(alice, 'users/alice'), { payload: 'x' }))
})
