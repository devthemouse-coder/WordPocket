// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GoogleAccount from './GoogleAccount.vue'

const mocks = vi.hoisted(() => ({
  callback: undefined as (() => void) | undefined,
  prompt: vi.fn(),
  connect: vi.fn(),
  setAuto: vi.fn()
}))
vi.mock('./googleAuth', () => ({
  loadGoogleIdentity: async () => ({}),
  shouldAutoSignIn: () => true,
  setAutoSignIn: mocks.setAuto,
  GoogleAuthService: class {
    renderLogin(_element: HTMLElement, callback: () => void) { mocks.callback = callback }
    hasDriveAccess() { return false }
    promptAutoSignIn() { mocks.prompt() }
    connectDrive() { return mocks.connect() }
    dispose() {}
  }
}))

describe('optional legacy Drive sign-in', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); mocks.callback = undefined })

  it('does not auto sign in or request Drive access in manual mode', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-id')
    const wrapper = mount(GoogleAccount, { props: { language: 'en', manual: true } })
    await flushPromises()
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(mocks.callback).toBeTypeOf('function')
    mocks.callback!()
    await flushPromises()
    expect(mocks.connect).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
