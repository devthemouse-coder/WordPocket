import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { LocalAccountProfile } from './storage'

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

interface TokenResponse {
  access_token?: string
  expires_in?: number
  scope?: string
  error?: string
}
interface GoogleIdentity {
  accounts: {
    id: {
      initialize(config: { client_id: string; nonce: string; auto_select: boolean; use_fedcm_for_button: boolean; button_auto_select: boolean; login_hint?: string; callback: (response: { credential: string }) => void }): void
      renderButton(element: HTMLElement, options: { theme: string; size: string; type: string }): void
      prompt(): void
      disableAutoSelect(): void
    }
    oauth2: {
      initTokenClient(config: {
        client_id: string
        scope: string
        prompt: string
        login_hint: string
        callback: (response: TokenResponse) => void
        error_callback: () => void
      }): { requestAccessToken(): void }
    }
  }
}
declare global {
  interface Window { google?: GoogleIdentity }
}

const autoSignInKey = 'wordpocket-google-returning'
export function autoSignInEnabled(): boolean {
  try { return localStorage.getItem(autoSignInKey) === '1' }
  catch (error) { console.warn('Automatic sign-in preference unavailable:', error); return false }
}
export function shouldAutoSignIn(profile?: LocalAccountProfile): boolean {
  return !!profile && autoSignInEnabled()
}
export function setAutoSignIn(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(autoSignInKey, '1')
    else localStorage.removeItem(autoSignInKey)
  } catch (error) { console.warn('Automatic sign-in preference could not be saved:', error) }
}

export async function verifyCredential(credential: string, clientId: string, nonce: string, key: JWTVerifyGetKey = jwks): Promise<LocalAccountProfile> {
  const { payload } = await jwtVerify(credential, key, {
    audience: clientId, issuer: ['https://accounts.google.com', 'accounts.google.com'], algorithms: ['RS256']
  })
  if (!payload.sub || !payload.exp || payload.nonce !== nonce) throw new Error('Invalid Google identity')
  const name = typeof payload.name === 'string' && payload.name.length <= 200 ? payload.name : undefined
  const email = payload.email_verified === true && typeof payload.email === 'string' && payload.email.length <= 320 ? payload.email : undefined
  return { subject: payload.sub, name, email, method: 'google' }
}
export async function verifyDriveAccount(token: string, subject: string): Promise<void> {
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
  })
  if (!response.ok) throw new Error('Google account verification failed')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('sub' in body) || body.sub !== subject) throw new Error('Google accounts do not match')
}
export async function loadGoogleIdentity(): Promise<GoogleIdentity> {
  if (window.google) return window.google
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    const timer = window.setTimeout(() => { script.remove(); reject(new Error('Google Identity timed out')) }, 15000)
    script.onload = () => {
      clearTimeout(timer)
      if (window.google) resolve(window.google)
      else reject(new Error('Google Identity unavailable'))
    }
    script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('Google Identity unavailable')) }
    document.head.appendChild(script)
  })
}
export class GoogleAuthService {
  private profile?: LocalAccountProfile
  private token?: string
  private expiresAt = 0
  private generation = 0
  private disposed = false
  constructor(
    private readonly clientId: string,
    private readonly google: GoogleIdentity,
    private readonly credentialVerifier: typeof verifyCredential = verifyCredential,
    private readonly driveVerifier: typeof verifyDriveAccount = verifyDriveAccount
  ) {}

  renderLogin(element: HTMLElement, onLogin: () => void, onError: () => void, autoSelect = false, loginHint?: string): void {
    const nonce = crypto.randomUUID()
    this.google.accounts.id.initialize({
      client_id: this.clientId, nonce, auto_select: autoSelect, use_fedcm_for_button: true, button_auto_select: autoSelect,
      ...(autoSelect && loginHint ? { login_hint: loginHint } : {}),
      callback: response => {
        if (this.disposed) return
        const generation = ++this.generation
        void this.credentialVerifier(response.credential, this.clientId, nonce).then(profile => {
          if (generation !== this.generation) return
          if (profile.subject !== this.profile?.subject) {
            this.token = undefined
            this.expiresAt = 0
          }
          this.profile = profile
          onLogin()
        }).catch(() => { if (generation === this.generation) onError() })
      }
    })
    element.replaceChildren()
    this.google.accounts.id.renderButton(element, { theme: 'outline', size: 'large', type: 'standard' })
  }
  promptAutoSignIn(): void { this.google.accounts.id.prompt() }
  connectDrive(): Promise<void> {
    const subject = this.profile?.subject
    const generation = this.generation
    if (!subject) return Promise.reject(new Error('Sign in first'))
    return new Promise((resolve, reject) => {
      const client = this.google.accounts.oauth2.initTokenClient({
        client_id: this.clientId, scope: `openid ${DRIVE_SCOPE}`, prompt: '', login_hint: subject,
        callback: response => {
          if (response.error || !response.access_token || !response.expires_in || !Number.isFinite(response.expires_in) || response.expires_in <= 0 ||
              !response.scope?.split(' ').includes(DRIVE_SCOPE)) { reject(new Error('Drive permission not granted')); return }
          const token = response.access_token
          const expiresAt = Date.now() + response.expires_in * 1000
          void this.driveVerifier(token, subject).then(() => {
            if (generation !== this.generation) throw new Error('Session changed')
            if (Date.now() >= expiresAt) throw new Error('Drive access expired')
            this.token = token
            this.expiresAt = expiresAt
            resolve()
          }).catch(reject)
        },
        error_callback: () => reject(new Error('Google authorization cancelled'))
      })
      client.requestAccessToken()
    })
  }
  hasDriveAccess(): boolean { return !!this.token && Date.now() < this.expiresAt }
  verifiedSubject(): string {
    return this.verifiedProfile().subject
  }
  verifiedProfile(): LocalAccountProfile {
    if (!this.profile) throw new Error('Sign in first')
    return { ...this.profile }
  }
  disconnectDrive(): void {
    this.generation++
    this.token = undefined
    this.expiresAt = 0
  }
  driveSession(): { subject: string; token: string } {
    if (!this.profile || !this.token || !this.hasDriveAccess()) throw new Error('Drive access expired')
    return { subject: this.profile.subject, token: this.token }
  }
  dispose(): void {
    this.generation++
    this.disposed = true
    this.profile = undefined
    this.token = undefined
    this.expiresAt = 0
  }
  disconnect(): void {
    this.dispose()
    this.google.accounts.id.disableAutoSelect()
  }
}
