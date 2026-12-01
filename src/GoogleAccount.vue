<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { GoogleAuthService, loadGoogleIdentity, setAutoSignIn, shouldAutoSignIn } from './googleAuth'
import { translate, type TranslationKey } from './i18n'
import type { LocalAccountProfile } from './storage'
import type { UiLanguage } from './types'

const props = defineProps<{ language: UiLanguage; locked?: boolean; profile?: LocalAccountProfile; manual?: boolean }>()
const emit = defineEmits<{ signedIn: [service: GoogleAuthService]; connected: [service: GoogleAuthService]; disconnected: []; expired: []; driveDisconnected: [] }>()
const t = (key: TranslationKey) => translate(props.language, key)
const element = ref<HTMLElement>()
const service = ref<GoogleAuthService>()
const status = ref<'signedOut' | 'signedIn' | 'driveConnected'>('signedOut')
const pending = ref(false)
const restoring = ref(false)
const showLogin = ref(false)
const error = ref<TranslationKey>()
let mounted = true
let restoreTimer: number | undefined
let generation = 0
const timer = window.setInterval(() => {
  if (status.value === 'driveConnected' && !service.value?.hasDriveAccess()) {
    status.value = 'signedIn'
    emit('expired')
    error.value = 'googleExpired'
  }
}, 10000)
async function prepare() {
  if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) { error.value = 'googleNotConfigured'; return }
  const currentGeneration = ++generation
  pending.value = true
  error.value = undefined
  try {
    const google = await loadGoogleIdentity()
    if (!mounted || currentGeneration !== generation || !element.value) return
    const next = new GoogleAuthService(import.meta.env.VITE_GOOGLE_CLIENT_ID, google)
    service.value = next
    const automatic = !props.manual && shouldAutoSignIn(props.profile)
    next.renderLogin(element.value, () => {
      if (!mounted || currentGeneration !== generation) return
      clearTimeout(restoreTimer)
      restoring.value = false
      status.value = next.hasDriveAccess() ? 'driveConnected' : 'signedIn'
      setAutoSignIn(true)
      emit('signedIn', next)
      error.value = undefined
      if (!props.manual && !next.hasDriveAccess()) {
        if (navigator.userActivation?.isActive && !pending.value) void connect()
        else error.value = 'googleDriveActionRequired'
      }
    }, () => { if (mounted && currentGeneration === generation) { clearTimeout(restoreTimer); restoring.value = false; error.value = 'googleIdentityError' } }, automatic, props.profile?.subject)
    if (automatic) {
      restoring.value = true
      restoreTimer = window.setTimeout(() => {
        if (mounted && currentGeneration === generation && status.value === 'signedOut') { restoring.value = false; if (!props.profile) error.value = 'googleResumeRequired' }
      }, 8000)
      try { next.promptAutoSignIn() }
      catch { clearTimeout(restoreTimer); restoring.value = false; if (!props.profile) error.value = 'googleResumeRequired' }
    }
  } catch { if (mounted && currentGeneration === generation) error.value = 'googleLoadError' }
  finally { if (mounted && currentGeneration === generation) pending.value = false }
}
async function connect(): Promise<boolean> {
  if (!service.value || pending.value) return false
  const currentService = service.value
  pending.value = true
  error.value = undefined
  try {
    await currentService.connectDrive()
    if (mounted && service.value === currentService) { status.value = 'driveConnected'; emit('connected', currentService); return true }
    return false
  } catch {
    if (mounted && service.value === currentService) { status.value = 'signedIn'; error.value = 'googleDriveError' }
    return false
  } finally { if (mounted && service.value === currentService) pending.value = false }
}
function disconnect() {
  generation++
  clearTimeout(restoreTimer)
  restoring.value = false
  pending.value = false
  setAutoSignIn(false)
  try { service.value?.disconnect(); error.value = undefined }
  catch (reason) { console.error('Disabling Google auto-selection failed:', reason); error.value = 'googleIdentityError' }
  finally {
    service.value = undefined
    status.value = 'signedOut'
    showLogin.value = false
    element.value?.replaceChildren()
  }
}
function disconnectDrive() {
  service.value?.disconnectDrive()
  status.value = 'signedIn'
  emit('driveDisconnected')
  error.value = undefined
}
function invalidateDrive() {
  service.value?.disconnectDrive()
  status.value = 'signedIn'
  emit('expired')
  error.value = 'googleExpired'
}
function requireSignIn() { showLogin.value = true; if (!service.value && navigator.onLine) void prepare() }
function reset() {
  generation++
  clearTimeout(restoreTimer)
  restoring.value = false
  pending.value = false
  service.value?.dispose()
  service.value = undefined
  status.value = 'signedOut'
  error.value = undefined
  showLogin.value = false
  element.value?.replaceChildren()
}
defineExpose({ connect, requireSignIn, reset, invalidateDrive, disconnect })
onMounted(() => { if (navigator.onLine) void prepare() })
onUnmounted(() => { mounted = false; clearInterval(timer); clearTimeout(restoreTimer); service.value?.dispose() })
</script>

<template>
  <div class="card google-panel">
    <h2>{{ t('googleAccount') }}</h2>
    <p class="hint">{{ t('googlePrivacy') }}</p>
    <p v-if="profile" class="hint">{{ t('googleProfilePrivacy') }}</p>
    <p v-if="profile"><strong>{{ profile.name || t('googleAccount') }}</strong><span v-if="profile.email"> · {{ profile.email }}</span></p>
    <p role="status">{{ restoring ? t('googleRestoring') : status === 'signedOut' ? (profile ? t('googleLocalSession') : t('googleSignedOut')) : status === 'signedIn' ? t('googleSignedIn') : t('googleDriveConnected') }}</p>
    <button v-if="profile && status === 'signedOut' && !showLogin" class="secondary" :disabled="pending" @click="requireSignIn">{{ t('googleVerify') }}</button>
    <button v-if="status === 'signedOut' && !service && (!profile || showLogin)" class="secondary" :disabled="pending" @click="prepare">{{ t('googleStart') }}</button>
    <div v-show="status === 'signedOut' && (!profile || showLogin)" ref="element"></div>
    <button v-if="status === 'signedIn'" class="secondary" :disabled="pending" @click="connect">{{ t('googleConnectDrive') }}</button>
    <button v-if="status === 'driveConnected'" class="secondary" :disabled="pending || locked" @click="disconnectDrive">{{ t('googleDisconnectDrive') }}</button>
    <button v-if="profile || status !== 'signedOut'" class="secondary" :disabled="pending || locked" @click="emit('disconnected')">{{ t('googleDisconnect') }}</button>
    <p v-if="error" class="alert" role="alert">{{ t(error) }}</p>
  </div>
</template>
