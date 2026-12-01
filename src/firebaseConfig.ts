import type { User } from 'firebase/auth'

export interface FirebaseConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

export function firebaseErrorCode(reason: unknown): string | undefined {
  if (typeof reason !== 'object' || reason === null || !('code' in reason) || typeof reason.code !== 'string') return undefined
  return reason.code.length <= 64 && /^(?:auth\/)?[a-z0-9-]+$/.test(reason.code) ? reason.code : undefined
}

export function firebaseConfig(env: Record<string, string | boolean | undefined>): FirebaseConfig | undefined {
  if (env.VITE_FIREBASE_SYNC_ENABLED !== 'true') return undefined
  const { VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID } = env
  if (typeof VITE_FIREBASE_API_KEY !== 'string' || !VITE_FIREBASE_API_KEY.trim() ||
      typeof VITE_FIREBASE_AUTH_DOMAIN !== 'string' || !VITE_FIREBASE_AUTH_DOMAIN.trim() ||
      typeof VITE_FIREBASE_PROJECT_ID !== 'string' || !VITE_FIREBASE_PROJECT_ID.trim() ||
      typeof VITE_FIREBASE_APP_ID !== 'string' || !VITE_FIREBASE_APP_ID.trim()) return undefined
  return {
    apiKey: VITE_FIREBASE_API_KEY.trim(), authDomain: VITE_FIREBASE_AUTH_DOMAIN.trim(),
    projectId: VITE_FIREBASE_PROJECT_ID.trim(), appId: VITE_FIREBASE_APP_ID.trim()
  }
}

export function googleSubject(user: Pick<User, 'providerData'>): string {
  const identities = user.providerData.filter(provider => provider.providerId === 'google.com' && provider.uid)
  if (identities.length !== 1) throw new Error('Google identity unavailable or ambiguous')
  return identities[0].uid
}
