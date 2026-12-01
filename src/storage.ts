import type { State } from './types'
import { z } from 'zod'
import { eventState, exportArchive, findHeads, parseArchive, type SyncEvent } from './syncEvents'
import { exportBackup, parseBackup } from './backup'
import { operationsBetween, replayOperations, sameOperationState, unionOperations, type OperationEvent } from './oplog'

const DB = 'wordpocket'
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('app')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'))
  })
}
export async function loadState(): Promise<State | undefined> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get('state')
      request.onsuccess = () => resolve(request.result as State | undefined)
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function saveState(state: State): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      tx.objectStore('app').put(state, 'state')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function hasRestorePoint(): Promise<boolean> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').getKey('preRestore')
      request.onsuccess = () => resolve(request.result !== undefined)
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function restoreState(replacement: State, fallback: State): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      const request = store.get('state')
      request.onsuccess = () => {
        store.put(request.result ?? fallback, 'preRestore')
        store.put(replacement, 'state')
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function undoRestore(): Promise<State> {
  const db = await openDb()
  try {
    return await new Promise<State>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let restored: State | undefined
      const request = store.get('preRestore')
      request.onsuccess = () => {
        if (!request.result) { tx.abort(); return }
        restored = request.result as State
        store.put(restored, 'state')
        store.delete('preRestore')
      }
      tx.oncomplete = () => resolve(restored!)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error ?? new Error('No restore point'))
    })
  } finally { db.close() }
}

export interface AccountData {
  revision: string
  head: string | null
  events: SyncEvent[]
}

export interface LocalAccountProfile {
  subject: string
  name?: string
  email?: string
  method: 'google'
}

export async function loadLocalAccountProfile(): Promise<LocalAccountProfile | undefined> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get('accountProfile')
      request.onsuccess = () => {
        const value: unknown = request.result
        if (value === undefined) { resolve(undefined); return }
        if (!value || typeof value !== 'object' || !('subject' in value) ||
            typeof value.subject !== 'string' || value.subject.length === 0 || value.subject.length > 255 ||
            !('method' in value) || value.method !== 'google' ||
            ('name' in value && value.name !== undefined && (typeof value.name !== 'string' || value.name.length > 200)) ||
            ('email' in value && value.email !== undefined && (typeof value.email !== 'string' || value.email.length > 320))) {
          reject(new Error('Invalid saved account profile'))
          return
        }
        resolve(value as LocalAccountProfile)
      }
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function saveLocalAccountProfile(profile?: LocalAccountProfile): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      if (profile) store.put(profile, 'accountProfile')
      else store.delete('accountProfile')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

function accountKey(subject: string): string {
  if (!subject || subject.length > 255) throw new Error('Invalid account identifier')
  return `account:${subject}`
}

export async function loadAccount(subject: string): Promise<AccountData | undefined> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get(accountKey(subject))
      request.onsuccess = () => resolve(request.result as AccountData | undefined)
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function saveAccount(subject: string, data: AccountData, expectedRevision?: string): Promise<void> {
  const key = accountKey(subject)
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let stale = false
      const request = store.get(key)
      request.onsuccess = () => {
        const current = request.result as AccountData | undefined
        if (current?.revision !== expectedRevision) { stale = true; tx.abort(); return }
        store.put(data, key)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(stale ? new Error('Account data changed in another tab') : tx.error)
    })
  } finally { db.close() }
}

export async function getDeviceId(): Promise<string> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let deviceId: string
      const request = store.get('syncDeviceId')
      request.onsuccess = () => {
        deviceId = request.result ?? crypto.randomUUID()
        if (!request.result) store.put(deviceId, 'syncDeviceId')
      }
      tx.oncomplete = () => resolve(deviceId)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function loadFirebaseConsent(uid: string): Promise<boolean> {
  const key = firebaseConsentKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get(key)
      request.onsuccess = () => {
        if (request.result !== undefined && request.result !== true) { reject(new Error('Invalid Firebase consent')); return }
        resolve(request.result === true)
      }
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function saveFirebaseConsent(uid: string, enabled: boolean): Promise<void> {
  const key = firebaseConsentKey(uid)
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      if (enabled) tx.objectStore('app').put(true, key)
      else tx.objectStore('app').delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

function firebaseConsentKey(uid: string): string {
  if (!uid || uid.length > 128 || uid.includes('/')) throw new Error('Invalid Firebase UID')
  return `firebaseConsent:${uid}`
}

export interface FirebaseMigrationBackup {
  id: string
  uid: string
  googleSubject: string
  source: 'local' | 'google-account'
  sourceExists: boolean
  backup: string
  archive?: string
  sourceRevision?: string
  heads: string[]
}
export class FirebaseMigrationSourceChanged extends Error {
  constructor() { super('Migration source changed'); this.name = 'FirebaseMigrationSourceChanged' }
}

const migrationSchema = z.object({
  id: z.string().uuid(), uid: z.string().min(1).max(128), googleSubject: z.string().min(1).max(255),
  source: z.enum(['local', 'google-account']), sourceExists: z.boolean(), backup: z.string(), archive: z.string().optional(),
  sourceRevision: z.string().optional(), heads: z.array(z.string().uuid())
}).strict()

export function validateMigration(value: unknown): FirebaseMigrationBackup {
  const migration = migrationSchema.parse(value)
  parseBackup(migration.backup)
  if (migration.source === 'google-account') {
    if (!migration.sourceExists || !migration.archive || !migration.sourceRevision) throw new Error('Incomplete account migration backup')
    const heads = findHeads(parseArchive(migration.archive)).map(event => event.id)
    if (JSON.stringify(heads) !== JSON.stringify(migration.heads)) throw new Error('Invalid migration heads')
  } else if (migration.archive !== undefined || migration.sourceRevision !== undefined || migration.heads.length) {
    throw new Error('Invalid local migration backup')
  }
  return migration
}

export async function loadFirebaseMigration(uid: string): Promise<FirebaseMigrationBackup | undefined> {
  firebaseConsentKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get(`firebaseMigration:${uid}`)
      request.onsuccess = () => {
        try { resolve(request.result === undefined ? undefined : validateMigration(request.result)) }
        catch (reason) { reject(reason) }
      }
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function prepareFirebaseMigration(
  uid: string, googleSubject: string, source: FirebaseMigrationBackup['source'], fallback: State,
  mergedState?: State
): Promise<FirebaseMigrationBackup> {
  firebaseConsentKey(uid)
  accountKey(googleSubject)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let result: FirebaseMigrationBackup
      let failure: unknown
      const pendingKey = `firebaseMigration:${uid}`
      const pending = store.get(pendingKey)
      pending.onsuccess = () => {
        try {
          if (pending.result !== undefined) {
            const previous = validateMigration(pending.result)
            if (previous.uid !== uid || previous.googleSubject !== googleSubject || previous.source !== source) {
              throw new Error('Another Firebase migration is already pending')
            }
            result = previous
            return
          }
          const request = store.get(source === 'local' ? 'state' : accountKey(googleSubject))
          request.onsuccess = () => {
            try {
              let state: State
              let archive: string | undefined
              let sourceRevision: string | undefined
              let heads: string[] = []
              if (source === 'local') {
                state = request.result ?? fallback
              } else {
                const account = request.result as AccountData | undefined
                if (!account || !account.head) throw new Error('Google account history unavailable')
                const head = account.events.find(event => event.id === account.head)
                if (!head) throw new Error('Selected account head unavailable')
                archive = exportArchive(account.events)
                heads = findHeads(account.events).map(event => event.id)
                state = eventState(head)
                sourceRevision = account.revision
              }
              if (mergedState) state = parseBackup(exportBackup(mergedState))
              const backup = exportBackup(state)
              parseBackup(backup)
              result = {
                id: crypto.randomUUID(), uid, googleSubject, source, sourceExists: request.result !== undefined, backup, archive, sourceRevision, heads
              }
              store.add(result, pendingKey)
            } catch (reason) { failure = reason; tx.abort() }
          }
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}

export interface FirebaseLocalData {
  revision: string
  baselineId: string
  baseline: string
  state: State
  events: OperationEvent[]
  applied: string[]
}

export function hasMeaningfulFirebaseState(state: State): boolean {
  return Object.keys(state.records).length > 0 ||
    state.studyDates.length > 0 ||
    state.customWords.length > 0 ||
    Object.keys(state.plans).length > 0
}

export function mergeFirebaseSnapshotStates(local: State, remote: State): State {
  const merged = parseBackup(exportBackup(remote))
  merged.settings = { ...remote.settings, ...local.settings }
  merged.records = { ...remote.records }
  for (const [wordId, localRecord] of Object.entries(local.records)) {
    const remoteRecord = remote.records[wordId]
    if (!remoteRecord) {
      merged.records[wordId] = { ...localRecord }
      continue
    }
    merged.records[wordId] = {
      attempts: localRecord.attempts + remoteRecord.attempts,
      remembered: localRecord.remembered + remoteRecord.remembered,
      lastStudied: [localRecord.lastStudied, remoteRecord.lastStudied].filter(Boolean).sort().at(-1) ?? '',
      favorite: localRecord.favorite || remoteRecord.favorite,
      notes: localRecord.notes || remoteRecord.notes ? {
        meanings: localRecord.notes?.meanings || remoteRecord.notes?.meanings || '',
        synonyms: localRecord.notes?.synonyms || remoteRecord.notes?.synonyms || '',
        context: localRecord.notes?.context || remoteRecord.notes?.context || '',
        paraphrase: localRecord.notes?.paraphrase || remoteRecord.notes?.paraphrase || ''
      } : undefined,
      mastery: localRecord.mastery ?? remoteRecord.mastery,
      nextReview: [localRecord.nextReview, remoteRecord.nextReview].filter((value): value is string => !!value).sort().at(-1)
    }
  }
  merged.studyDates = [...new Set([...remote.studyDates, ...local.studyDates])].sort()
  merged.plans = { ...remote.plans, ...local.plans }
  merged.customWords = [...remote.customWords]
  for (const word of local.customWords) {
    const index = merged.customWords.findIndex(candidate => candidate.id === word.id)
    if (index < 0) merged.customWords.push(word)
  }
  if (merged.records && Object.values(merged.records).some(record => record.remembered > record.attempts)) {
    throw new Error('Cannot safely merge conflicting learning records')
  }
  return parseBackup(exportBackup(merged))
}

function firebaseLocalKey(uid: string): string {
  firebaseConsentKey(uid)
  return `firebaseLocal:${uid}`
}

function validateFirebaseLocal(value: FirebaseLocalData): FirebaseLocalData {
  z.string().uuid().parse(value.revision)
  z.string().uuid().parse(value.baselineId)
  const baseline = parseBackup(value.baseline)
  const events = unionOperations(value.events)
  const byId = new Map(events.map(event => [event.id, event]))
  const included = new Set<string>()
  const include = (id: string): void => {
    if (included.has(id)) return
    const event = byId.get(id)
    if (!event) throw new Error('Applied operation not found')
    included.add(id)
    for (const parent of event.parents) include(parent)
  }
  if (new Set(value.applied).size !== value.applied.length) throw new Error('Duplicate applied operation')
  for (const id of value.applied) include(id)
  const selected = events.filter(event => included.has(event.id))
  const replayed = replayOperations(value.baselineId, baseline, selected)
  if (!replayed.state || !sameOperationState(replayed.state, value.state)) throw new Error('Local Firebase state does not match history')
  return { ...value, events, state: parseBackup(exportBackup(value.state)) }
}

export async function loadFirebaseLocal(uid: string): Promise<FirebaseLocalData | undefined> {
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readonly')
      const request = tx.objectStore('app').get(key)
      request.onsuccess = () => {
        try { resolve(request.result === undefined ? undefined : validateFirebaseLocal(request.result as FirebaseLocalData)) }
        catch (reason) { reject(reason) }
      }
      request.onerror = () => reject(request.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function startFirebaseLocal(uid: string, subject: string, migrationId: string): Promise<FirebaseLocalData> {
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let result: FirebaseLocalData
      let failure: unknown
      const existing = store.get(key)
      existing.onsuccess = () => {
        try {
          if (existing.result !== undefined) throw new Error('Firebase local history already exists')
          const pending = store.get(`firebaseMigration:${uid}`)
          pending.onsuccess = () => {
            try {
              const migration = validateMigration(pending.result)
              if (migration.id !== migrationId || migration.uid !== uid || migration.googleSubject !== subject) throw new Error('Migration identity mismatch')
              if (migration.heads.length > 1) throw new Error('Account history has unresolved conflicts')
              const source = store.get(migration.source === 'local' ? 'state' : accountKey(subject))
              source.onsuccess = () => {
                try {
                  const baseline = parseBackup(migration.backup)
                  if (migration.source === 'local') {
                    if ((source.result !== undefined) !== migration.sourceExists ||
                        (source.result !== undefined && !sameOperationState(source.result as State, baseline))) throw new FirebaseMigrationSourceChanged()
                  } else {
                    const account = source.result as AccountData | undefined
                    if (!account || account.revision !== migration.sourceRevision || account.head !== migration.heads[0]) throw new FirebaseMigrationSourceChanged()
                  }
                  result = { revision: crypto.randomUUID(), baselineId: migration.id, baseline: migration.backup, state: baseline, events: [], applied: [] }
                  store.add(result, key)
                } catch (reason) { failure = reason; tx.abort() }
              }
            } catch (reason) { failure = reason; tx.abort() }
          }
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}

export async function archiveFirebaseMigration(uid: string, subject: string, migrationId: string): Promise<void> {
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let failure: unknown
      const local = store.get(key)
      local.onsuccess = () => {
        try {
          if (local.result !== undefined) throw new Error('Cannot restart an active Firebase history')
          const pending = store.get(`firebaseMigration:${uid}`)
          pending.onsuccess = () => {
            try {
              const backup = validateMigration(pending.result)
              if (backup.uid !== uid || backup.googleSubject !== subject || backup.id !== migrationId) throw new Error('Migration identity mismatch')
              store.add(backup, `firebaseMigrationBackup:${uid}:${backup.id}`)
              store.delete(`firebaseMigration:${uid}`)
            } catch (reason) { failure = reason; tx.abort() }
          }
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}

export async function adoptFirebaseRemote(uid: string, subject: string, candidate: FirebaseMigrationBackup): Promise<FirebaseLocalData> {
  const migration = validateMigration(candidate)
  if (migration.uid !== uid || migration.googleSubject !== subject || migration.heads.length > 1) throw new Error('Remote baseline identity or history mismatch')
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let data: FirebaseLocalData
      let failure: unknown
      const existing = store.get(key)
      existing.onsuccess = () => {
        try {
          if (existing.result !== undefined) throw new Error('Firebase local history already exists')
          data = {
            revision: crypto.randomUUID(), baselineId: migration.id, baseline: migration.backup,
            state: parseBackup(migration.backup), events: [], applied: []
          }
          store.add(data, key)
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve(data)
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}

export async function recordFirebaseState(uid: string, expectedRevision: string, next: State): Promise<FirebaseLocalData> {
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let result: FirebaseLocalData
      let failure: unknown
      const request = store.get(key)
      request.onsuccess = () => {
        try {
          if (!request.result) throw new Error('Firebase local history unavailable')
          const current = validateFirebaseLocal(request.result as FirebaseLocalData)
          if (current.revision !== expectedRevision) throw new Error('Firebase local data changed in another tab')
          const operations = operationsBetween(current.state, next)
          if (!operations.length) { result = current; return }
          const device = store.get('syncDeviceId')
          device.onsuccess = () => {
            try {
              const deviceId = device.result ?? crypto.randomUUID()
              z.string().uuid().parse(deviceId)
              if (!device.result) store.put(deviceId, 'syncDeviceId')
              const event: OperationEvent = {
                format: 'wordpocket-operation', version: 1, id: crypto.randomUUID(), deviceId,
                baselineId: current.baselineId, parents: current.applied, operations
              }
              result = {
                ...current, revision: crypto.randomUUID(), state: parseBackup(exportBackup(next)),
                events: unionOperations(current.events, [event]), applied: [event.id]
              }
              validateFirebaseLocal(result)
              store.put(result, key)
            } catch (reason) { failure = reason; tx.abort() }
          }
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}

export async function applyFirebaseRemote(
  uid: string, expectedRevision: string, remote: OperationEvent[]
): Promise<{ data: FirebaseLocalData; conflicts: string[] }> {
  const key = firebaseLocalKey(uid)
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('app', 'readwrite')
      const store = tx.objectStore('app')
      let result: { data: FirebaseLocalData; conflicts: string[] }
      let failure: unknown
      const request = store.get(key)
      request.onsuccess = () => {
        try {
          if (!request.result) throw new Error('Firebase local history unavailable')
          const current = validateFirebaseLocal(request.result as FirebaseLocalData)
          if (current.revision !== expectedRevision) throw new Error('Firebase local data changed in another tab')
          const events = unionOperations(current.events, remote)
          const replayed = replayOperations(current.baselineId, parseBackup(current.baseline), events)
          let data: FirebaseLocalData
          if (replayed.state) {
            const parentIds = new Set(events.flatMap(event => event.parents))
            data = {
              ...current, revision: crypto.randomUUID(), events, state: replayed.state,
              applied: events.filter(event => !parentIds.has(event.id)).map(event => event.id)
            }
          } else data = { ...current, revision: crypto.randomUUID(), events }
          validateFirebaseLocal(data)
          store.put(data, key)
          result = { data, conflicts: replayed.conflicts }
        } catch (reason) { failure = reason; tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onerror = () => reject(failure ?? tx.error)
      tx.onabort = () => reject(failure ?? tx.error)
    })
  } finally { db.close() }
}
