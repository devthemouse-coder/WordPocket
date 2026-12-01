import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  browserLocalPersistence, getAuth, GoogleAuthProvider, setPersistence,
  signInWithPopup, signOut, type Auth, type UserCredential
} from 'firebase/auth'
import type { Firestore } from 'firebase/firestore'
import type { FirebaseIdentity } from './firebaseMigration'
import type { FirebaseConfig } from './firebaseConfig'

export { firebaseConfig, googleSubject } from './firebaseConfig'
export interface FirebaseSession {
  auth: Auth
  db: Firestore
  identity: FirebaseIdentity
  consent: boolean
}

export async function initializeFirebaseAuth(config: FirebaseConfig): Promise<{ app: FirebaseApp; auth: Auth }> {
  const app = getApps().find(candidate => candidate.name === 'wordpocket-firebase') ??
    initializeApp(config, 'wordpocket-firebase')
  const auth = getAuth(app)
  await setPersistence(auth, browserLocalPersistence)
  await auth.authStateReady()
  return { app, auth }
}

export function signInGoogle(auth: Auth): Promise<UserCredential> {
  return signInWithPopup(auth, new GoogleAuthProvider())
}

export function disconnectFirebase(auth: Auth): Promise<void> {
  return signOut(auth)
}
