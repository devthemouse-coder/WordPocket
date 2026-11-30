import type { State } from './types'
import type { SyncEvent } from './syncEvents'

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
