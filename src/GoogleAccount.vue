<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { autoSignInEnabled, GoogleAuthService, loadGoogleIdentity, setAutoSignIn } from './googleAuth'
import { translate, type TranslationKey } from './i18n'
import type { UiLanguage } from './types'

const props = defineProps<{ language: UiLanguage; locked?: boolean }>()
const emit = defineEmits<{ signedIn: [service: GoogleAuthService]; connected: [service: GoogleAuthService]; disconnected: []; expired: [] }>()
const t = (key: TranslationKey) => translate(props.language, key)
const element = ref<HTMLElement>()
const service = ref<GoogleAuthService>()
const status = ref<'signedOut' | 'signedIn' | 'driveConnected'>('signedOut')
const pending = ref(false)
const restoring = ref(false)
const error = ref<TranslationKey>()
let mounted = true
let restoreTimer: number | undefined
const timer = window.setInterval(() => {
  if (status.value === 'driveConnected' && !service.value?.hasDriveAccess()) {
    status.value = 'signedIn'
    emit('expired')
    error.value = 'googleExpired'
  }
}, 10000)
async function prepare() {
  if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) { error.value = 'googleNotConfigured'; return }
  pending.value = true
  error.value = undefined
  try {
    const google = await loadGoogleIdentity()
    if (!mounted || !element.value) return
    const next = new GoogleAuthService(import.meta.env.VITE_GOOGLE_CLIENT_ID, google)
    service.value = next
    const automatic = autoSignInEnabled()
    next.renderLogin(element.value, () => {
      if (!mounted) return
      clearTimeout(restoreTimer)
      restoring.value = false
      status.value = 'signedIn'
      setAutoSignIn(true)
      emit('signedIn', next)
      error.value = undefined
      if (navigator.userActivation?.isActive) void connect()
    }, () => { if (mounted) { clearTimeout(restoreTimer); restoring.value = false; error.value = 'googleIdentityError' } }, automatic)
    if (automatic) {
      restoring.value = true
      restoreTimer = window.setTimeout(() => {
        if (mounted && status.value === 'signedOut') { restoring.value = false; error.value = 'googleResumeRequired' }
      }, 8000)
      try { next.promptAutoSignIn() }
      catch { clearTimeout(restoreTimer); restoring.value = false; error.value = 'googleResumeRequired' }
    }
  } catch { if (mounted) error.value = 'googleLoadError' }
  finally { if (mounted) pending.value = false }
}
async function connect(): Promise<boolean> {
  if (!service.value || pending.value) return false
  pending.value = true
  error.value = undefined
  try {
    await service.value.connectDrive()
    if (mounted) { status.value = 'driveConnected'; emit('connected', service.value); return true }
    return false
  } catch {
    if (mounted) { status.value = 'signedIn'; error.value = 'googleDriveError' }
    return false
  } finally { if (mounted) pending.value = false }
}
function disconnect() {
  clearTimeout(restoreTimer)
  restoring.value = false
  setAutoSignIn(false)
  emit('disconnected')
  service.value?.disconnect()
  service.value = undefined
  status.value = 'signedOut'
  error.value = undefined
  element.value?.replaceChildren()
  if (navigator.onLine) void prepare()
}
defineExpose({ connect })
onMounted(() => { if (navigator.onLine) void prepare() })
onUnmounted(() => { mounted = false; clearInterval(timer); clearTimeout(restoreTimer); service.value?.dispose() })
</script>

<template>
  <div class="card google-panel">
    <h2>{{ t('googleAccount') }}</h2>
    <p class="hint">{{ t('googlePrivacy') }}</p>
    <p role="status">{{ restoring ? t('googleRestoring') : status === 'signedOut' ? t('googleSignedOut') : status === 'signedIn' ? t('googleSignedIn') : t('googleDriveConnected') }}</p>
    <button v-if="status === 'signedOut' && !service" class="secondary" :disabled="pending" @click="prepare">{{ t('googleStart') }}</button>
    <div v-show="status === 'signedOut'" ref="element"></div>
    <button v-if="status === 'signedIn'" class="secondary" :disabled="pending" @click="connect">{{ t('googleConnectDrive') }}</button>
    <button v-if="status !== 'signedOut'" class="secondary" :disabled="pending || locked" @click="disconnect">{{ t('googleDisconnect') }}</button>
    <p v-if="error" class="alert" role="alert">{{ t(error) }}</p>
  </div>
</template>
