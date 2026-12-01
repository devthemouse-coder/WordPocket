import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  browserLocalPersistence, getAuth, GoogleAuthProvider, setPersistence,
  signInWithPopup, signOut, type Auth, type User, type UserCredential
} from 'firebase/auth'

export interface FirebaseConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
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

export async function initializeFirebaseAuth(config: FirebaseConfig): Promise<{ app: FirebaseApp; auth: Auth }> {
  const app = getApps().find(candidate => candidate.name === 'wordpocket-firebase') ??
    initializeApp(config, 'wordpocket-firebase')
  const auth = getAuth(app)
  await setPersistence(auth, browserLocalPersistence)
  await auth.authStateReady()
  return { app, auth }
}

export function googleSubject(user: Pick<User, 'providerData'>): string {
  const identities = user.providerData.filter(provider => provider.providerId === 'google.com' && provider.uid)
  if (identities.length !== 1) throw new Error('Google identity unavailable or ambiguous')
  return identities[0].uid
}

export function signInGoogle(auth: Auth): Promise<UserCredential> {
  return signInWithPopup(auth, new GoogleAuthProvider())
}

export function disconnectFirebase(auth: Auth): Promise<void> {
  return signOut(auth)
}
