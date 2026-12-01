import {
  collection, doc, getDocFromServer, getDocsFromServer, limit, query, runTransaction,
  type DocumentReference, type Firestore
} from 'firebase/firestore'
import { z } from 'zod'
import { loadFirebaseConsent, loadFirebaseLocal, validateMigration, type FirebaseMigrationBackup } from './storage'

export interface FirebaseIdentity { uid: string; googleSubject: string }
export type CurrentIdentity = () => FirebaseIdentity | undefined

export async function authorizeFirebaseSync(identity: FirebaseIdentity, current: CurrentIdentity): Promise<void> {
  const active = current()
  if (!active || active.uid !== identity.uid || active.googleSubject !== identity.googleSubject) throw new Error('Firebase account changed')
  if (!await loadFirebaseConsent(identity.uid)) throw new Error('Firebase sync consent is required')
  const after = current()
  if (!after || after.uid !== identity.uid || after.googleSubject !== identity.googleSubject) throw new Error('Firebase account changed')
}

export async function enableFirebaseCloud(
  db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity, allowReenable = false
): Promise<string> {
  await authorizeFirebaseSync(identity, current)
  const control = doc(db, 'users', identity.uid)
  const snapshot = await getDocFromServer(control)
  if (snapshot.exists() && snapshot.data().enabled === true) {
    const generation = z.string().uuid().parse(snapshot.data().generation)
    return generation
  }
  if (snapshot.exists() && !allowReenable) throw new Error('Cloud sync was disabled; renewed consent is required')
  for (const name of ['events', 'chunks']) {
    const page = await getDocsFromServer(query(collection(db, 'users', identity.uid, name), limit(1)))
    if (!page.empty) throw new Error('Cloud deletion is incomplete')
  }
  await authorizeFirebaseSync(identity, current)
  return runTransaction(db, async transaction => {
    const before = await transaction.get(control)
    await authorizeFirebaseSync(identity, current)
    if (before.exists() && before.data().enabled === true) return z.string().uuid().parse(before.data().generation)
    if (before.exists() && !allowReenable) throw new Error('Cloud sync was disabled; renewed consent is required')
    const generation = crypto.randomUUID()
    transaction.set(control, { enabled: true, generation })
    return generation
  })
}

export async function activeFirebaseGeneration(db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity): Promise<string> {
  await authorizeFirebaseSync(identity, current)
  const control = await getDocFromServer(doc(db, 'users', identity.uid))
  if (!control.exists() || control.data().enabled !== true) throw new Error('Cloud sync is disabled')
  return z.string().uuid().parse(control.data().generation)
}

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384))
  }
  return btoa(binary)
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

async function digest(bytes: Uint8Array): Promise<string> {
  const data = new Uint8Array(bytes)
  const hash = await crypto.subtle.digest('SHA-256', data.buffer)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function putFirebaseImmutable(
  db: Firestore, ref: DocumentReference, payload: string, generation: string,
  identity: FirebaseIdentity, current: CurrentIdentity
): Promise<void> {
  await authorizeFirebaseSync(identity, current)
  await runTransaction(db, async transaction => {
    const existing = await transaction.get(ref)
    await authorizeFirebaseSync(identity, current)
    if (existing.exists()) {
      if (existing.data().payload !== payload || existing.data().generation !== generation) throw new Error('Cloud document ID collision')
      return
    }
    transaction.set(ref, { payload, generation })
  })
}

const manifestSchema = z.object({
  format: z.literal('wordpocket-firebase-baseline'), version: z.literal(1), id: z.string().uuid(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive().max(100 * 1024 * 1024),
  chunks: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/)).min(1)
}).strict()

export async function uploadFirebaseMigration(
  db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity, generation: string,
  candidate: FirebaseMigrationBackup
): Promise<void> {
  const migration = validateMigration(candidate)
  if (migration.uid !== identity.uid || migration.googleSubject !== identity.googleSubject) throw new Error('Migration identity mismatch')
  if (migration.heads.length > 1) throw new Error('Account history has unresolved conflicts')
  await authorizeFirebaseSync(identity, current)
  const local = await loadFirebaseLocal(identity.uid)
  if (!local || local.baselineId !== migration.id || local.baseline !== migration.backup) throw new Error('Firebase local baseline is not ready')
  const data = new TextEncoder().encode(JSON.stringify(migration))
  if (data.length > 100 * 1024 * 1024) throw new Error('Migration backup exceeds the supported size')
  const chunks: string[] = []
  for (let offset = 0, index = 0; offset < data.length; offset += 240000, index++) {
    const chunkId = `${migration.id}_${index}`
    chunks.push(chunkId)
    await putFirebaseImmutable(db, doc(db, 'users', identity.uid, 'chunks', chunkId),
      base64(data.subarray(offset, offset + 240000)), generation, identity, current)
  }
  const manifest = { format: 'wordpocket-firebase-baseline', version: 1, id: migration.id, sha256: await digest(data), bytes: data.length, chunks }
  const ref = doc(db, 'users', identity.uid, 'events', `baseline_${migration.id}`)
  const payload = JSON.stringify(manifest)
  await putFirebaseImmutable(db, ref, payload, generation, identity, current)

  await authorizeFirebaseSync(identity, current)
  const stored = await getDocFromServer(ref)
  if (!stored.exists() || stored.data().generation !== generation || stored.data().payload !== payload) throw new Error('Cloud baseline verification failed')
  const restored = await readFirebaseMigration(db, identity, current, generation, migration.id)
  if (JSON.stringify(restored) !== JSON.stringify(migration)) throw new Error('Cloud migration content mismatch')
}

export async function readFirebaseMigration(
  db: Firestore, identity: FirebaseIdentity, current: CurrentIdentity, generation: string, baselineId: string
): Promise<FirebaseMigrationBackup> {
  z.string().uuid().parse(baselineId)
  await authorizeFirebaseSync(identity, current)
  const stored = await getDocFromServer(doc(db, 'users', identity.uid, 'events', `baseline_${baselineId}`))
  if (!stored.exists() || stored.data().generation !== generation || typeof stored.data().payload !== 'string') throw new Error('Cloud baseline verification failed')
  const verified = manifestSchema.parse(JSON.parse(stored.data().payload))
  if (verified.id !== baselineId || verified.chunks.length !== Math.ceil(verified.bytes / 240000) ||
      verified.chunks.some((chunkId, index) => chunkId !== `${baselineId}_${index}`)) {
    throw new Error('Invalid cloud baseline manifest')
  }
  const parts: Uint8Array[] = []
  for (const chunkId of verified.chunks) {
    await authorizeFirebaseSync(identity, current)
    const chunk = await getDocFromServer(doc(db, 'users', identity.uid, 'chunks', chunkId))
    if (!chunk.exists() || chunk.data().generation !== generation || typeof chunk.data().payload !== 'string' ||
        chunk.data().payload.length > 320000) throw new Error('Cloud chunk verification failed')
    parts.push(decodeBase64(chunk.data().payload))
  }
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let position = 0
  for (const part of parts) { bytes.set(part, position); position += part.length }
  if (bytes.length !== verified.bytes || await digest(bytes) !== verified.sha256) throw new Error('Cloud baseline verification failed')
  const restored = validateMigration(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  if (restored.id !== baselineId || restored.uid !== identity.uid || restored.googleSubject !== identity.googleSubject) {
    throw new Error('Cloud baseline identity mismatch')
  }
  return restored
}
