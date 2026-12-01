// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FirebaseAccount from './FirebaseAccount.vue'

const mocks = vi.hoisted(() => {
  const user = { uid: 'uid', displayName: 'Test', email: 'test@example.com' }
  const auth: { currentUser: typeof user | null } = { currentUser: user }
  return {
    user, auth, db: {},
    consent: vi.fn().mockResolvedValue(false),
    saveConsent: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    deleteCloud: vi.fn().mockResolvedValue(undefined),
    signIn: vi.fn().mockResolvedValue(undefined)
  }
})
vi.mock('firebase/firestore', () => ({ getFirestore: () => mocks.db }))
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (user: typeof mocks.user | null) => void) => {
    callback(mocks.auth.currentUser)
    return () => {}
  }
}))
vi.mock('./firebaseAuth', () => ({
  firebaseConfig: () => ({}),
  initializeFirebaseAuth: async () => ({ auth: mocks.auth, app: {} }),
  googleSubject: () => 'google-subject',
  signInGoogle: mocks.signIn,
  disconnectFirebase: mocks.disconnect
}))
vi.mock('./firebaseCloud', () => ({ deleteFirebaseCloudData: mocks.deleteCloud }))
vi.mock('./storage', () => ({ loadFirebaseConsent: mocks.consent, saveFirebaseConsent: mocks.saveConsent }))

describe('Firebase account consent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth.currentUser = mocks.user
    mocks.consent.mockResolvedValue(false)
    mocks.signIn.mockResolvedValue(undefined)
  })

  it('requires explicit consent, defaults to local data, and permits withdrawal', async () => {
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    const enable = wrapper.findAll('button').find(button => button.text() === 'Consent to cloud sync')!
    expect(enable.attributes('disabled')).toBeUndefined()
    expect(mocks.saveConsent).not.toHaveBeenCalled()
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

  it('offers the current legacy account history as the default migration source', async () => {
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true, defaultSource: 'google-account' } })
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === 'Consent to cloud sync')!.trigger('click')
    await flushPromises()
    expect(wrapper.emitted('consentChanged')?.[0]).toEqual(['uid', true, 'google-account'])
    wrapper.unmount()
  })

  it('restores a previously authorized session without another sign-in or consent', async () => {
    mocks.consent.mockResolvedValue(true)
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    expect(mocks.signIn).not.toHaveBeenCalled()
    expect(mocks.saveConsent).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Sync authorized on this device')
    const sessions = wrapper.emitted('session') ?? []
    expect(sessions[sessions.length - 1]?.[0]).toMatchObject({ identity: { uid: 'uid' }, consent: true })
    wrapper.unmount()
  })

  it('shows a safe authentication error code and actionable popup guidance', async () => {
    mocks.auth.currentUser = null
    mocks.signIn.mockRejectedValueOnce({ code: 'auth/popup-blocked' })
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('auth/popup-blocked')
    expect(wrapper.text()).toContain('Allow pop-ups in your browser')
    wrapper.unmount()
  })

  it('does not expose arbitrary error contents', async () => {
    mocks.auth.currentUser = null
    mocks.signIn.mockRejectedValueOnce({ code: 'auth/bad <private>', message: 'private details' })
    const wrapper = mount(FirebaseAccount, { props: { language: 'en', syncAvailable: true } })
    await flushPromises()
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('private')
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
