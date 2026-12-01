<script setup lang="ts">
import { getFirestore, type Firestore } from 'firebase/firestore'
import { onAuthStateChanged, type Auth, type User } from 'firebase/auth'
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { disconnectFirebase, firebaseConfig, googleSubject, initializeFirebaseAuth, signInGoogle, type FirebaseSession } from './firebaseAuth'
import { firebaseErrorCode } from './firebaseConfig'
import { deleteFirebaseCloudData } from './firebaseCloud'
import { translate, type TranslationKey } from './i18n'
import { loadFirebaseConsent, saveFirebaseConsent } from './storage'
import type { UiLanguage } from './types'

const props = defineProps<{ language: UiLanguage; syncAvailable: boolean; locked?: boolean; active?: boolean; defaultSource?: 'local' | 'google-account' }>()
const emit = defineEmits<{
  consentChanged: [uid: string, enabled: boolean, source?: 'local' | 'google-account']
  session: [session: FirebaseSession | undefined]
  syncRequested: [source?: 'local' | 'google-account']
}>()
const t = (key: Parameters<typeof translate>[1]) => translate(props.language, key)
const auth = shallowRef<Auth>()
const db = shallowRef<Firestore>()
const user = shallowRef<User | null>(null)
const consent = ref(false)
const pending = ref(false)
const error = ref(false)
const errorCode = ref<string>()
const errorHelp = ref<TranslationKey>()
const available = ref(false)
const source = ref<'local' | 'google-account'>(props.defaultSource ?? 'local')
let unsubscribe: (() => void) | undefined
let alive = true
let identityRevision = 0

function reportError(reason: unknown, operation: string) {
  error.value = true
  const code = firebaseErrorCode(reason)
  console.error(`Firebase ${operation} failed:`, code ?? 'unknown error')
  errorCode.value = code
  const guidance: Record<string, TranslationKey> = {
    'auth/popup-blocked': 'firebasePopupBlocked',
    'auth/popup-closed-by-user': 'firebasePopupClosed',
    'auth/unauthorized-domain': 'firebaseUnauthorizedDomain',
    'auth/operation-not-allowed': 'firebaseProviderDisabled',
    'auth/api-key-not-valid': 'firebaseConfigurationError',
    'auth/invalid-api-key': 'firebaseConfigurationError',
    'auth/network-request-failed': 'firebaseNetworkError'
  }
  errorHelp.value = code ? guidance[code] : undefined
}
function clearError() { error.value = false; errorCode.value = undefined; errorHelp.value = undefined }

async function updateUser(next: User | null) {
  const revision = ++identityRevision
  user.value = next
  consent.value = false
  emit('session', undefined)
  if (!next) return
  try {
    const enabled = await loadFirebaseConsent(next.uid)
    if (alive && revision === identityRevision && auth.value && db.value) {
      consent.value = enabled
      emit('session', {
        auth: auth.value, db: db.value, identity: { uid: next.uid, googleSubject: googleSubject(next) }, consent: enabled
      })
    }
  } catch (reason) {
    if (alive && revision === identityRevision) reportError(reason, 'consent load')
  }
}

onMounted(async () => {
  const config = firebaseConfig(import.meta.env)
  if (!config) return
  pending.value = true
  try {
    const initialized = await initializeFirebaseAuth(config)
    if (!alive) return
    auth.value = initialized.auth
    db.value = getFirestore(initialized.app)
    unsubscribe = onAuthStateChanged(initialized.auth, next => { void updateUser(next) }, reason => {
      reportError(reason, 'authentication')
    })
    available.value = true
  } catch (reason) {
    reportError(reason, 'initialization')
  } finally { if (alive) pending.value = false }
})
onUnmounted(() => { alive = false; identityRevision++; unsubscribe?.() })

async function login() {
  if (!auth.value || pending.value) return
  pending.value = true
  clearError()
  try { await signInGoogle(auth.value) }
  catch (reason) { reportError(reason, 'sign-in') }
  finally { pending.value = false }
}
async function changeConsent(enabled: boolean) {
  const uid = user.value?.uid
  if (!uid || pending.value || (enabled && !props.syncAvailable)) return
  pending.value = true
  clearError()
  try {
    await saveFirebaseConsent(uid, enabled)
    if (user.value?.uid !== uid) throw new Error('Firebase account changed')
    consent.value = enabled
    emit('consentChanged', uid, enabled, enabled ? source.value : undefined)
  } catch (reason) { reportError(reason, 'consent save') }
  finally { pending.value = false }
}
async function logout() {
  const uid = user.value?.uid
  if (!auth.value || !uid || pending.value) return
  pending.value = true
  clearError()
  try {
    await saveFirebaseConsent(uid, false)
    consent.value = false
    emit('consentChanged', uid, false)
    await disconnectFirebase(auth.value)
  } catch (reason) { reportError(reason, 'logout') }
  finally { pending.value = false }
}
async function deleteCloud() {
  const uid = user.value?.uid
  const currentAuth = auth.value
  if (!uid || !currentAuth || !db.value || pending.value || !window.confirm(t('firebaseDeleteConfirm'))) return
  pending.value = true
  clearError()
  try {
    emit('consentChanged', uid, false)
    await deleteFirebaseCloudData(db.value, uid, () => currentAuth.currentUser?.uid)
    consent.value = false
  } catch (reason) {
    reportError(reason, 'cloud deletion')
    try { consent.value = await loadFirebaseConsent(uid) }
    catch (storageReason) { console.error('Loading Firebase consent failed:', storageReason) }
  }
  finally { pending.value = false }
}
</script>

<template>
  <section class="card">
    <h2>{{ t('firebaseTitle') }}</h2>
    <p class="hint">{{ t('firebasePrivacy') }}</p>
    <p v-if="!syncAvailable" class="hint">{{ t('firebasePending') }}</p>
    <p v-if="!available && !pending">{{ t('firebaseUnavailable') }}</p>
    <template v-if="available">
      <p>{{ user ? (user.displayName || user.email || t('firebaseTitle')) : t('firebaseNoAccount') }}</p>
      <p v-if="user">{{ t(consent ? 'firebaseOn' : 'firebaseOff') }}</p>
      <button v-if="!user" class="secondary" :disabled="pending" @click="login">{{ t('firebaseLogin') }}</button>
      <template v-else>
        <template v-if="!consent">
          <p class="hint">{{ t('firebaseSetupNote') }}</p>
          <label>{{ t('firebaseSource') }}
            <select v-model="source">
              <option value="local">{{ t('firebaseSourceLocal') }}</option>
              <option value="google-account">{{ t('firebaseSourceAccount') }}</option>
            </select>
          </label>
          <button class="secondary" :disabled="pending || locked || !syncAvailable" @click="changeConsent(true)">{{ t('firebaseEnable') }}</button>
        </template>
        <template v-else>
          <label v-if="!active">{{ t('firebaseSource') }}
            <select v-model="source">
              <option value="local">{{ t('firebaseSourceLocal') }}</option>
              <option value="google-account">{{ t('firebaseSourceAccount') }}</option>
            </select>
          </label>
          <button class="secondary" :disabled="pending || locked" @click="emit('syncRequested', source)">{{ t('firebaseSyncNow') }}</button>
          <button class="secondary" :disabled="pending || locked" @click="changeConsent(false)">{{ t('firebaseDisable') }}</button>
        </template>
        <button class="secondary" :disabled="pending || locked" @click="deleteCloud">{{ t('firebaseDelete') }}</button>
        <button class="secondary" :disabled="pending || locked" @click="logout">{{ t('firebaseLogout') }}</button>
      </template>
    </template>
    <p v-if="error" class="alert" role="alert">{{ t('firebaseError') }}<template v-if="errorCode"> ({{ errorCode }})</template><template v-if="errorHelp"> · {{ t(errorHelp) }}</template></p>
  </section>
</template>
