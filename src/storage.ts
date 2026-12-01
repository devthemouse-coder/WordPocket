import type { State } from './types'
import { z } from 'zod'
import { eventState, exportArchive, findHeads, parseArchive, type SyncEvent } from './syncEvents'
import { exportBackup, parseBackup } from './backup'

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
  backup: string
  archive?: string
  sourceRevision?: string
  heads: string[]
}

const migrationSchema = z.object({
  id: z.string().uuid(), uid: z.string().min(1).max(128), googleSubject: z.string().min(1).max(255),
  source: z.enum(['local', 'google-account']), backup: z.string(), archive: z.string().optional(),
  sourceRevision: z.string().optional(), heads: z.array(z.string().uuid())
}).strict()

function validateMigration(value: unknown): FirebaseMigrationBackup {
  const migration = migrationSchema.parse(value)
  parseBackup(migration.backup)
  if (migration.source === 'google-account') {
    if (!migration.archive || !migration.sourceRevision) throw new Error('Incomplete account migration backup')
    const heads = findHeads(parseArchive(migration.archive)).map(event => event.id)
    if (JSON.stringify(heads) !== JSON.stringify(migration.heads)) throw new Error('Invalid migration heads')
  } else if (migration.archive !== undefined || migration.sourceRevision !== undefined || migration.heads.length) {
    throw new Error('Invalid local migration backup')
  }
  return migration
}

export async function prepareFirebaseMigration(
  uid: string, googleSubject: string, source: FirebaseMigrationBackup['source'], fallback: State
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
              const backup = exportBackup(state)
              parseBackup(backup)
              result = {
                id: crypto.randomUUID(), uid, googleSubject, source, backup, archive, sourceRevision, heads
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
