import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { autoSignInEnabled, GoogleAuthService, setAutoSignIn, shouldAutoSignIn, verifyCredential, verifyDriveAccount } from './googleAuth'

describe('Google identity verification', () => {
  it('requires a valid signature, client ID, nonce and expiration', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256')
    const publicJwk = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256' }
    const key = createLocalJWKSet({ keys: [publicJwk] })
    const sign = (expires: string) => new SignJWT({ nonce: 'one-use', name: 'Test User', email: 'test@example.invalid', email_verified: true })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://accounts.google.com').setAudience('client-id').setSubject('account-a')
      .setExpirationTime(expires).sign(privateKey)
    const token = await sign('5m')
    await expect(verifyCredential(token, 'client-id', 'one-use', key)).resolves.toEqual({ subject: 'account-a', name: 'Test User', email: 'test@example.invalid', method: 'google' })
    await expect(verifyCredential(token, 'different-client', 'one-use', key)).rejects.toThrow()
    await expect(verifyCredential(token, 'client-id', 'wrong-nonce', key)).rejects.toThrow()
    await expect(verifyCredential(await sign('0s'), 'client-id', 'one-use', key)).rejects.toThrow()
    const unverifiedEmail = await new SignJWT({ nonce: 'one-use', email: 'unverified@example.invalid', email_verified: false })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://accounts.google.com').setAudience('client-id').setSubject('account-a')
      .setExpirationTime('5m').sign(privateKey)
    expect((await verifyCredential(unverifiedEmail, 'client-id', 'one-use', key)).email).toBeUndefined()
  })
})

describe('Drive account verification', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('accepts only the signed-in account', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sub: 'account-a' }) }))
    await expect(verifyDriveAccount('temporary-token', 'account-a')).resolves.toBeUndefined()
    await expect(verifyDriveAccount('temporary-token', 'account-b')).rejects.toThrow('do not match')
  })

  describe('returning Google sessions', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('stores only an opt-in flag and clears it on sign-out preference', () => {
      const values = new Map<string, string>()
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key)
      })
      expect(autoSignInEnabled()).toBe(false)
      setAutoSignIn(true)
      expect(autoSignInEnabled()).toBe(true)
      expect(shouldAutoSignIn()).toBe(false)
      expect(shouldAutoSignIn({ subject: 'subject', method: 'google' })).toBe(true)
      expect([...values.values()]).toEqual(['1'])
      setAutoSignIn(false)
      expect(autoSignInEnabled()).toBe(false)
      expect(shouldAutoSignIn({ subject: 'subject', method: 'google' })).toBe(false)
    })

    it('uses supported auto-select and avoids repeated consent while checking the account', async () => {
      let credentialCallback: (value: { credential: string }) => void = () => {}
      let tokenCallback: (value: { access_token: string; expires_in: number; scope: string }) => void = () => {}
      const initialize = vi.fn((config: { callback: typeof credentialCallback }) => { credentialCallback = config.callback })
      const tokenClient = vi.fn((config: { callback: typeof tokenCallback }) => {
        tokenCallback = config.callback
        return { requestAccessToken: () => tokenCallback({ access_token: 'token', expires_in: 60, scope: 'openid https://www.googleapis.com/auth/drive.appdata' }) }
      })
      const prompt = vi.fn(), signedIn = vi.fn()
      const google = { accounts: { id: { initialize, renderButton: vi.fn(), disableAutoSelect: vi.fn(), prompt }, oauth2: { initTokenClient: tokenClient } } }
      const verify = vi.fn().mockResolvedValue({ subject: 'subject', method: 'google' })
      const verifyAccount = vi.fn().mockResolvedValue(undefined)
      const service = new GoogleAuthService('client', google, verify, verifyAccount)
      service.renderLogin({ replaceChildren: vi.fn() } as unknown as HTMLElement, signedIn, vi.fn(), true, 'subject')
      expect(initialize.mock.calls[0][0]).toMatchObject({ auto_select: true, use_fedcm_for_button: true, button_auto_select: true, login_hint: 'subject' })
      service.promptAutoSignIn()
      expect(prompt).toHaveBeenCalledOnce()
      credentialCallback({ credential: 'signed-id' })
      await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
      await service.connectDrive()
      expect(tokenClient.mock.calls[0][0]).toMatchObject({ prompt: '', login_hint: 'subject' })
      expect(verifyAccount).toHaveBeenCalledWith('token', 'subject')
      expect(service.hasDriveAccess()).toBe(true)
      service.disconnectDrive()
      expect(service.hasDriveAccess()).toBe(false)
      expect(service.verifiedSubject()).toBe('subject')
      service.dispose()
      expect(service.hasDriveAccess()).toBe(false)
      expect(google.accounts.id.disableAutoSelect).not.toHaveBeenCalled()
      credentialCallback({ credential: 'late-id' })
      await Promise.resolve()
      expect(signedIn).toHaveBeenCalledOnce()
      service.disconnect()
      expect(service.hasDriveAccess()).toBe(false)
      expect(google.accounts.id.disableAutoSelect).toHaveBeenCalledOnce()
    })

    it('keeps verified identity and Drive access through a failed or same-account identity refresh', async () => {
      let callback: (value: { credential: string }) => void = () => {}
      const google = { accounts: {
        id: { initialize: (config: { callback: typeof callback }) => { callback = config.callback }, renderButton: vi.fn(), disableAutoSelect: vi.fn(), prompt: vi.fn() },
        oauth2: { initTokenClient: (config: { callback: (value: { access_token: string; expires_in: number; scope: string }) => void }) => ({
          requestAccessToken: () => config.callback({ access_token: 'token', expires_in: 60, scope: 'openid https://www.googleapis.com/auth/drive.appdata' })
        }) }
      } }
      const verifier = vi.fn().mockResolvedValueOnce({ subject: 'a', method: 'google' })
        .mockRejectedValueOnce(new Error('invalid')).mockResolvedValueOnce({ subject: 'a', method: 'google' })
        .mockResolvedValueOnce({ subject: 'b', method: 'google' })
      const service = new GoogleAuthService('client', google, verifier, vi.fn().mockResolvedValue(undefined))
      const login = vi.fn(), error = vi.fn()
      service.renderLogin({ replaceChildren: vi.fn() } as unknown as HTMLElement, login, error)
      callback({ credential: 'first' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
      await service.connectDrive()
      callback({ credential: 'bad' })
      await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
      expect(service.verifiedSubject()).toBe('a')
      expect(service.hasDriveAccess()).toBe(true)
      callback({ credential: 'same' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(2))
      expect(service.hasDriveAccess()).toBe(true)
      callback({ credential: 'other' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(3))
      expect(service.verifiedSubject()).toBe('b')
      expect(service.hasDriveAccess()).toBe(false)
    })

    it('expires Drive access without removing the signed-in identity', async () => {
      let callback: (value: { credential: string }) => void = () => {}
      const google = { accounts: {
        id: { initialize: (config: { callback: typeof callback }) => { callback = config.callback }, renderButton: vi.fn(), disableAutoSelect: vi.fn(), prompt: vi.fn() },
        oauth2: { initTokenClient: (config: { callback: (value: { access_token: string; expires_in: number; scope: string }) => void }) => ({
          requestAccessToken: () => config.callback({ access_token: 'token', expires_in: 1, scope: 'openid https://www.googleapis.com/auth/drive.appdata' })
        }) }
      } }
      const service = new GoogleAuthService('client', google, vi.fn().mockResolvedValue({ subject: 'a', method: 'google' }), vi.fn().mockResolvedValue(undefined))
      const login = vi.fn()
      service.renderLogin({ replaceChildren: vi.fn() } as unknown as HTMLElement, login, vi.fn())
      callback({ credential: 'first' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledOnce())
      const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
      await service.connectDrive()
      now.mockReturnValue(2000)
      expect(service.hasDriveAccess()).toBe(false)
      expect(service.verifiedSubject()).toBe('a')
      expect(() => service.driveSession()).toThrow('expired')
      now.mockRestore()
    })

    it('does not extend the token lifetime while verifying the Drive account', async () => {
      let callback: (value: { credential: string }) => void = () => {}
      let finishVerification: () => void = () => {}
      const google = { accounts: {
        id: { initialize: (config: { callback: typeof callback }) => { callback = config.callback }, renderButton: vi.fn(), disableAutoSelect: vi.fn(), prompt: vi.fn() },
        oauth2: { initTokenClient: (config: { callback: (value: { access_token: string; expires_in: number; scope: string }) => void }) => ({
          requestAccessToken: () => config.callback({ access_token: 'token', expires_in: 1, scope: 'openid https://www.googleapis.com/auth/drive.appdata' })
        }) }
      } }
      const verification = new Promise<void>(resolve => { finishVerification = resolve })
      const service = new GoogleAuthService('client', google, vi.fn().mockResolvedValue({ subject: 'a', method: 'google' }), () => verification)
      const login = vi.fn()
      service.renderLogin({ replaceChildren: vi.fn() } as unknown as HTMLElement, login, vi.fn())
      callback({ credential: 'first' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledOnce())
      const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
      const connection = service.connectDrive()
      now.mockReturnValue(2000)
      finishVerification()
      await expect(connection).rejects.toThrow('expired')
      expect(service.verifiedSubject()).toBe('a')
      expect(service.hasDriveAccess()).toBe(false)
      now.mockRestore()
    })

    it('does not accept an in-flight Drive token after sign-out', async () => {
      let callback: (value: { credential: string }) => void = () => {}
      let finishVerification: () => void = () => {}
      const google = { accounts: {
        id: { initialize: (config: { callback: typeof callback }) => { callback = config.callback }, renderButton: vi.fn(), disableAutoSelect: vi.fn(), prompt: vi.fn() },
        oauth2: { initTokenClient: (config: { callback: (value: { access_token: string; expires_in: number; scope: string }) => void }) => ({
          requestAccessToken: () => config.callback({ access_token: 'token', expires_in: 60, scope: 'openid https://www.googleapis.com/auth/drive.appdata' })
        }) }
      } }
      const verification = new Promise<void>(resolve => { finishVerification = resolve })
      const service = new GoogleAuthService('client', google, vi.fn().mockResolvedValue({ subject: 'a', method: 'google' }), () => verification)
      const login = vi.fn()
      service.renderLogin({ replaceChildren: vi.fn() } as unknown as HTMLElement, login, vi.fn())
      callback({ credential: 'first' })
      await vi.waitFor(() => expect(login).toHaveBeenCalledOnce())
      const connection = service.connectDrive()
      service.disconnect()
      finishVerification()
      await expect(connection).rejects.toThrow('Session changed')
      expect(service.hasDriveAccess()).toBe(false)
      expect(() => service.verifiedSubject()).toThrow()
    })
  })
  it('rejects expired or revoked access', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }))
    await expect(verifyDriveAccount('temporary-token', 'account-a')).rejects.toThrow()
  })
})
