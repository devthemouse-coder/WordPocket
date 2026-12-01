import {
  collection, doc, getDocFromServer, getDocsFromServer, limit, query, runTransaction,
  type Firestore
} from 'firebase/firestore'
import { saveFirebaseConsent } from './storage'

function assertIdentity(currentUid: () => string | undefined, uid: string): void {
  if (!uid || currentUid() !== uid) throw new Error('Firebase account changed')
}

/**
 * Disable uploads before removing remote data. The disabled control document
 * remains so previously connected devices cannot recreate deleted events.
 */
export async function deleteFirebaseCloudData(
  db: Firestore, uid: string, currentUid: () => string | undefined
): Promise<void> {
  assertIdentity(currentUid, uid)
  await saveFirebaseConsent(uid, false)
  assertIdentity(currentUid, uid)
  const control = doc(db, 'users', uid)
  const generation = crypto.randomUUID()
  await runTransaction(db, async transaction => {
    assertIdentity(currentUid, uid)
    await transaction.get(control)
    transaction.set(control, { enabled: false, generation })
  })

  for (const name of ['events', 'chunks']) {
    const items = collection(db, 'users', uid, name)
    while (true) {
      assertIdentity(currentUid, uid)
      const page = await getDocsFromServer(query(items, limit(200)))
      assertIdentity(currentUid, uid)
      if (page.empty) break
      await runTransaction(db, async transaction => {
        assertIdentity(currentUid, uid)
        const snapshot = await transaction.get(control)
        if (!snapshot.exists() || snapshot.data().enabled !== false || snapshot.data().generation !== generation) {
          throw new Error('Cloud deletion interrupted by a control change')
        }
        for (const item of page.docs) transaction.delete(item.ref)
      })
    }
  }
  assertIdentity(currentUid, uid)
  const finalControl = await getDocFromServer(control)
  assertIdentity(currentUid, uid)
  if (!finalControl.exists() || finalControl.data().enabled !== false || finalControl.data().generation !== generation) {
    throw new Error('Cloud deletion interrupted by a control change')
  }
}
