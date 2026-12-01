import {
  collection, doc, documentId, getDocFromServer, getDocsFromServer, limit, orderBy, query, startAfter,
  type Firestore, type QueryDocumentSnapshot
} from 'firebase/firestore'
import { parseOperationEvent, type OperationEvent } from './oplog'
import { authorizeFirebaseSync, putFirebaseImmutable, readFirebaseMigration, type CurrentIdentity, type FirebaseIdentity } from './firebaseMigration'
import { applyFirebaseRemote, loadFirebaseLocal, type FirebaseLocalData } from './storage'

export class FirebaseBaselineConflict extends Error {
  constructor() { super('Cloud baselines conflict or are missing'); this.name = 'FirebaseBaselineConflict' }
}

export async function listFirebaseBaselines(
  db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity, generation: string
): Promise<string[]> {
  await authorizeFirebaseSync(identity, current)
  const control = await getDocFromServer(doc(db, 'users', identity.uid))
  if (!control.exists() || control.data().enabled !== true || control.data().generation !== generation) throw new Error('Cloud sync is disabled or generation changed')
  const baselines: string[] = []
  let cursor: QueryDocumentSnapshot | undefined
  while (true) {
    await authorizeFirebaseSync(identity, current)
    const ref = collection(db, 'users', identity.uid, 'events')
    const request = cursor ? query(ref, orderBy(documentId()), startAfter(cursor), limit(100)) : query(ref, orderBy(documentId()), limit(100))
    const page = await getDocsFromServer(request)
    for (const entry of page.docs) {
      const data = entry.data()
      if (data.generation !== generation || typeof data.payload !== 'string') throw new Error('Invalid cloud event')
      if (entry.id.startsWith('baseline_')) baselines.push(entry.id.slice('baseline_'.length))
      else if (!entry.id.startsWith('op_')) throw new Error('Unknown cloud event')
    }
    if (page.size < 100) break
    cursor = page.docs[page.docs.length - 1]
  }
  return baselines
}

export async function syncFirebaseAccount(
  db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity, generation: string,
  applyRemote: typeof applyFirebaseRemote = applyFirebaseRemote
): Promise<{ data: FirebaseLocalData; conflicts: string[] }> {
  await authorizeFirebaseSync(identity, current)
  const control = await getDocFromServer(doc(db, 'users', identity.uid))
  if (!control.exists() || control.data().enabled !== true || control.data().generation !== generation) throw new Error('Cloud sync is disabled or generation changed')
  const local = await loadFirebaseLocal(identity.uid)
  if (!local) throw new Error('Firebase local history unavailable')
  const remote: OperationEvent[] = []
  const baselines: string[] = []
  let cursor: QueryDocumentSnapshot | undefined
  while (true) {
    await authorizeFirebaseSync(identity, current)
    const ref = collection(db, 'users', identity.uid, 'events')
    const request = cursor ? query(ref, orderBy(documentId()), startAfter(cursor), limit(100)) : query(ref, orderBy(documentId()), limit(100))
    const page = await getDocsFromServer(request)
    for (const entry of page.docs) {
      const data = entry.data()
      if (data.generation !== generation || typeof data.payload !== 'string') throw new Error('Invalid cloud event')
      if (entry.id.startsWith('baseline_')) baselines.push(entry.id.slice('baseline_'.length))
      else if (entry.id.startsWith('op_')) {
        const event = parseOperationEvent(JSON.parse(data.payload))
        if (entry.id !== `op_${event.id}`) throw new Error('Cloud operation ID mismatch')
        remote.push(event)
      } else throw new Error('Unknown cloud event')
    }
    if (page.size < 100) break
    cursor = page.docs[page.docs.length - 1]
  }
  if (baselines.length !== 1 || baselines[0] !== local.baselineId) throw new FirebaseBaselineConflict()
  const baseline = await readFirebaseMigration(db, identity, current, generation, local.baselineId)
  if (baseline.backup !== local.baseline) throw new Error('Cloud baseline does not match local data')
  await authorizeFirebaseSync(identity, current)
  const result = await applyRemote(identity.uid, local.revision, remote)

  const byId = new Map(result.data.events.map(event => [event.id, event]))
  const order: OperationEvent[] = []
  const visited = new Set<string>()
  const visit = (event: OperationEvent): void => {
    if (visited.has(event.id)) return
    visited.add(event.id)
    for (const parent of event.parents) {
      const prior = byId.get(parent)
      if (!prior) throw new Error('Missing local operation parent')
      visit(prior)
    }
    order.push(event)
  }
  for (const event of result.data.events) visit(event)
  const remoteIds = new Set(remote.map(event => event.id))
  for (const event of order) {
    if (remoteIds.has(event.id)) continue
    const payload = JSON.stringify(event)
    if (new TextEncoder().encode(payload).byteLength > 750000) throw new Error('Operation exceeds cloud document size limit')
    const ref = doc(db, 'users', identity.uid, 'events', `op_${event.id}`)
    await putFirebaseImmutable(db, ref, payload, generation, identity, current)
    await authorizeFirebaseSync(identity, current)
    const stored = await getDocFromServer(ref)
    if (!stored.exists() || stored.data().generation !== generation || stored.data().payload !== payload) throw new Error('Cloud operation verification failed')
  }
  return result
}
