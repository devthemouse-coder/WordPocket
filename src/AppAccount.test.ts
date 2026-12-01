// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'

const mocks = vi.hoisted(() => ({ configured: true }))
vi.mock('./firebaseConfig', () => ({
  firebaseConfig: () => mocks.configured ? {} : undefined,
  googleSubject: () => 'subject',
  firebaseErrorCode: () => undefined
}))
vi.mock('./data', () => ({ words: [], loadLanguage: async () => [] }))
vi.mock('./GoogleAccount.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ name: 'GoogleAccount', template: '<div>Legacy Google sign-in</div>' }) }
})
vi.mock('firebase/firestore', () => ({ getFirestore: () => ({}) }))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_auth: unknown, callback: (user: null) => void) => { callback(null); return () => {} } }))
vi.mock('./firebaseAuth', () => ({
  firebaseConfig: () => ({}), initializeFirebaseAuth: async () => ({ auth: {}, app: {} }),
  googleSubject: () => 'subject', signInGoogle: vi.fn(), disconnectFirebase: vi.fn()
}))

describe('account screen sign-in', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    const values = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
      clear: () => { values.clear() }
    } })
    window.location.hash = '#/account'
    mocks.configured = true
  })

  it('only loads the legacy Google account when the user opens Drive tools', async () => {
    const wrapper = mount(App)
    await vi.waitFor(() => expect(wrapper.text()).toContain('Google로 로그인'))
    expect(wrapper.findComponent({ name: 'GoogleAccount' }).exists()).toBe(false)
    const button = wrapper.findAll('button').find(item => item.text().includes('기존 Drive 기록'))!
    await button.trigger('click')
    await vi.waitFor(() => expect(wrapper.findComponent({ name: 'GoogleAccount' }).exists()).toBe(true))
    expect(wrapper.findComponent({ name: 'GoogleAccount' }).exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the existing Google account screen when Firebase is not configured', async () => {
    mocks.configured = false
    const wrapper = mount(App)
    await vi.waitFor(() => expect(wrapper.findComponent({ name: 'GoogleAccount' }).exists()).toBe(true))
    expect(wrapper.text()).not.toContain('Google로 로그인')
    wrapper.unmount()
  })
})
