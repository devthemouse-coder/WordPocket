import { describe, expect, it, vi } from 'vitest'
import { disconnectFirebase, firebaseConfig, googleSubject, initializeFirebaseAuth, signInGoogle } from './firebaseAuth'
import type { UserInfo } from 'firebase/auth'

const mocks = vi.hoisted(() => {
  const ready = vi.fn().mockResolvedValue(undefined)
  const auth = { authStateReady: ready }
  const app = { name: 'wordpocket-firebase' }
  return { ready, auth, app, persistence: vi.fn().mockResolvedValue(undefined), signIn: vi.fn(), signOut: vi.fn() }
})
vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => mocks.app }))
vi.mock('firebase/auth', () => ({
  browserLocalPersistence: 'local', getAuth: () => mocks.auth, setPersistence: mocks.persistence,
  GoogleAuthProvider: class {}, signInWithPopup: mocks.signIn, signOut: mocks.signOut
}))

const config = {
  VITE_FIREBASE_SYNC_ENABLED: 'true', VITE_FIREBASE_API_KEY: 'key',
  VITE_FIREBASE_AUTH_DOMAIN: 'example.firebaseapp.com', VITE_FIREBASE_PROJECT_ID: 'example',
  VITE_FIREBASE_APP_ID: 'app'
}

describe('Firebase configuration', () => {
  it('requires an explicit feature flag and all public config values', () => {
    expect(firebaseConfig({ ...config, VITE_FIREBASE_SYNC_ENABLED: 'false' })).toBeUndefined()
    expect(firebaseConfig({ ...config, VITE_FIREBASE_APP_ID: ' ' })).toBeUndefined()
    expect(firebaseConfig(config)).toEqual({ apiKey: 'key', authDomain: 'example.firebaseapp.com', projectId: 'example', appId: 'app' })
  })

  it('uses the verified Google provider identity, not email or display name', () => {
    const identity: UserInfo = { providerId: 'google.com', uid: 'subject', displayName: null, email: null, phoneNumber: null, photoURL: null }
    const user = { providerData: [identity] }
    expect(googleSubject(user)).toBe('subject')
    expect(() => googleSubject({ providerData: [] })).toThrow()
    expect(() => googleSubject({ providerData: [identity, identity] })).toThrow()
  })

  it('sets local persistence before restoring auth and signs out explicitly', async () => {
    const result = await initializeFirebaseAuth(firebaseConfig(config)!)
    expect(mocks.persistence).toHaveBeenCalledWith(mocks.auth, 'local')
    expect(mocks.persistence.mock.invocationCallOrder[0]).toBeLessThan(mocks.ready.mock.invocationCallOrder[0])
    await signInGoogle(result.auth)
    await disconnectFirebase(result.auth)
    expect(mocks.signIn).toHaveBeenCalledOnce()
    expect(mocks.signOut).toHaveBeenCalledWith(mocks.auth)
  })
})
