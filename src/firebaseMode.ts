export const firebaseActiveUidKey = 'wordpocket-firebase-active-uid'

export function readFirebaseActiveUid(): string | undefined {
  const uid = localStorage.getItem(firebaseActiveUidKey)
  if (uid === null) return undefined
  if (!uid || uid.length > 128 || uid.includes('/')) throw new Error('Invalid saved Firebase UID')
  return uid
}

export function writeFirebaseActiveUid(uid?: string): void {
  if (uid === undefined) { localStorage.removeItem(firebaseActiveUidKey); return }
  if (!uid || uid.length > 128 || uid.includes('/')) throw new Error('Invalid Firebase UID')
  localStorage.setItem(firebaseActiveUidKey, uid)
}
