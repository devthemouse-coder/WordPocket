// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import FirebaseAccount from './FirebaseAccount.vue'

const mocks = vi.hoisted(() => {
  const user = { uid: 'uid', displayName: 'Test', email: 'test@example.com' }
  const auth = { currentUser: user }
  return {
    user, auth, db: {},
    consent: vi.fn().mockResolvedValue(false),
    saveConsent: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    deleteCloud: vi.fn().mockResolvedValue(undefined)
  }
})
vi.mock('firebase/firestore', () => ({ getFirestore: () => mocks.db }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (user: typeof mocks.user) => void) => {
    callback(mocks.user)
    return () => {}
  }
}))
vi.mock('./firebaseAuth', () => ({
  firebaseConfig: () => ({}),
  initializeFirebaseAuth: async () => ({ auth: mocks.auth, app: {} }),
  googleSubject: () => 'google-subject',
  signInGoogle: vi.fn(),
  disconnectFirebase: mocks.disconnect
}))
vi.mock('./firebaseCloud', () => ({ deleteFirebaseCloudData: mocks.deleteCloud }))
vi.mock('./storage', () => ({ loadFirebaseConsent: mocks.consent, saveFirebaseConsent: mocks.saveConsent }))

describe('Firebase account consent', () => {
  it('requires an explicit source and consent before enabling, then permits withdrawal', async () => {
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    const enable = wrapper.findAll('button').find(button => button.text() === 'Consent to cloud sync')!
    expect(enable.attributes('disabled')).toBeDefined()
    expect(mocks.saveConsent).not.toHaveBeenCalled()
    await wrapper.find('select').setValue('local')
    await enable.trigger('click')
    await flushPromises()
    expect(mocks.saveConsent).toHaveBeenCalledWith('uid', true)
    expect(wrapper.emitted('consentChanged')?.[0]).toEqual(['uid', true, 'local'])
    const disable = wrapper.findAll('button').find(button => button.text() === 'Disable sync on this device')!
    await disable.trigger('click')
    await flushPromises()
    expect(mocks.saveConsent).toHaveBeenCalledWith('uid', false)
    expect(wrapper.emitted('consentChanged')?.[1]).toEqual(['uid', false, undefined])
    wrapper.unmount()
  })

  it('requires confirmation before cloud deletion', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    const remove = wrapper.findAll('button').find(button => button.text() === 'Delete cloud data')!
    await remove.trigger('click')
    expect(mocks.deleteCloud).not.toHaveBeenCalled()
    await remove.trigger('click')
    await flushPromises()
    expect(mocks.deleteCloud).toHaveBeenCalledOnce()
    confirm.mockRestore()
    wrapper.unmount()
  })
})
