<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import AdSlot from './AdSlot.vue'
import GoogleAccount from './GoogleAccount.vue'
import { firebaseConfig, firebaseErrorCode, googleSubject } from './firebaseConfig'
import type { FirebaseSession } from './firebaseAuth'
import { firebaseActiveUidKey, readFirebaseActiveUid, writeFirebaseActiveUid } from './firebaseMode'
import { loadCachedAccount, readModePreference, writeModePreference, type ModePreference } from './accountMode'
import { autoSignInEnabled, type GoogleAuthService } from './googleAuth'
import { DriveError } from './googleDrive'
import { backupFilename, exportBackup, parseBackup } from './backup'
import { additionalEnglishSource, curatedEnglishSource, openEnglishSource, wiktionaryEnglishSource, loadLanguage, words as seedWords } from './data'
import { translate, type TranslationKey } from './i18n'
import { adoptFirebaseRemote, applyFirebaseRemote, archiveFirebaseMigration, FirebaseMigrationSourceChanged, hasMeaningfulFirebaseState, hasRestorePoint, loadAccount, loadFirebaseLocal, loadFirebaseMigration, loadLocalAccountProfile, loadState, mergeFirebaseSnapshotStates, prepareFirebaseMigration, recordFirebaseState, restoreState, saveAccount, saveLocalAccountProfile, saveState, startFirebaseLocal, undoRestore, type AccountData, type FirebaseLocalData, type LocalAccountProfile } from './storage'
import { eventState, exportArchive, findHeads, parseArchive, unionEvents } from './syncEvents'
import { recordAccountState, syncAccount, SyncStageError } from './syncService'
import { parseRoute, routeHash, type Page, type Purpose, type Route, type WordFilter } from './navigation'
import { answer, createPlan, localDate, markFromNotebook, newState, planKey, streak } from './study'
import { matchesWordFilter, matchesWordSearch } from './wordbook'
import type { Difficulty, Language, PersonalNotes, Settings, State, Word } from './types'

const state = ref<State>(newState())
const draft = ref<Settings>({ ...state.value.settings })
const page = ref<Page>('home')
const selected = ref<Word>()
const detailOpen = ref(false)
const detailDialog = ref<HTMLDialogElement>()
let detailTrigger: HTMLElement | null = null
let previousBodyOverflow = ''
const revealed = ref(false)
const filter = ref<WordFilter>('all')
const purpose = ref<Purpose>('all')
const notebookLanguage = ref<Language>('en')
const notebookDifficulty = ref<'all' | Difficulty>('all')
const notebookTopic = ref('all')
const displayMode = ref<'both' | 'word' | 'meaning'>('both')
const notebookSize = ref<'small' | 'medium' | 'large'>('medium')
const spacing = ref<'compact' | 'relaxed'>('compact')
const shuffled = ref(false)
const shuffleRanks = ref<Record<string, number>>({})
const loading = ref(true)
const initializing = ref(true)
const vocabularyLoading = ref(false)
const vocabularyError = ref(false)
const vocabulary = ref<Partial<Record<Language, Word[]>>>({})
const vocabularyRequests: Partial<Record<Language, Promise<void>>> = {}
let routeRequest = 0
const search = ref('')
const wordLimit = ref(80)
const notebookLimit = ref(80)
const storageError = ref(false)
const busy = ref(false)
const speechError = ref(false)
const notice = ref(false)
const notesSaved = ref(false)
const noteDraft = ref<PersonalNotes>({ meanings: '', synonyms: '', context: '', paraphrase: '' })
const backupFile = ref<File>()
const backupPreview = ref<State>()
const checkingBackup = ref(false)
const backupInputKey = ref(0)
let backupSelection = 0
const backupMessage = ref<TranslationKey>()
const restorePoint = ref(false)
const googleService = ref<GoogleAuthService>()
const googleAccount = ref<InstanceType<typeof GoogleAccount>>()
const googleSignedIn = ref(false)
const localProfile = ref<LocalAccountProfile>()
const profileError = ref(false)
const accountRestoreFailed = ref(false)
const connectingDrive = ref(false)
const accountSubject = ref<string>()
const accountData = ref<AccountData>()
const accountMode = ref(false)
const firebaseMode = ref(false)
const firebaseUid = ref<string>()
const firebaseData = shallowRef<FirebaseLocalData>()
const firebaseSession = shallowRef<FirebaseSession>()
const firebaseBusy = ref(false)
const firebaseApplying = ref(false)
const firebaseModeChanged = ref(false)
const firebaseMessage = ref<TranslationKey>()
const firebaseErrorDetail = ref<string>()
const onlineStatus = ref(navigator.onLine)
const firebaseConfigured = !!firebaseConfig(import.meta.env)
const legacyDriveExpanded = ref(false)
const legacyDriveVisited = ref(false)
const FirebaseAccount = defineAsyncComponent(() => import('./FirebaseAccount.vue'))
let firebaseTimer: number | undefined
const preferenceError = ref(false)
const preferredMode = ref<ModePreference>('account')
try { preferredMode.value = readModePreference() ?? 'account' }
catch (error) { console.error('Loading data mode preference failed:', error); preferredMode.value = 'local'; preferenceError.value = true }
const syncBusy = ref(false)
const syncMessage = ref<TranslationKey>()
const syncDetail = ref<{ label: string; status?: number; reason?: string }>()
const eventFile = ref<File>()
const accountVisited = ref(autoSignInEnabled())
let profileChannel: BroadcastChannel | undefined
try { if (typeof BroadcastChannel !== 'undefined') profileChannel = new BroadcastChannel('wordpocket-profile') }
catch (error) { console.warn('BroadcastChannel unavailable:', error) }
const profileChangeKey = 'wordpocket-profile-change'
let profileUpdatePending = false
let reconcilingProfile = false
let syncTimer: number | undefined
const date = ref(localDate())
const t = (key: TranslationKey) => translate(state.value.settings.uiLanguage, key)
const syncIndicator = computed(() => {
  if (firebaseMode.value) {
    if (firebaseMessage.value === 'firebaseError' || firebaseMessage.value === 'firebaseSyncConflict' || firebaseModeChanged.value) return { state: 'error', label: t(firebaseMessage.value === 'firebaseSyncConflict' ? 'firebaseSyncConflict' : 'firebaseError') }
    if (!onlineStatus.value) return { state: 'error', label: t('firebaseSyncPending') }
    if (firebaseMessage.value === 'firebaseSyncDone') return { state: 'ok', label: t('firebaseSyncDone') }
    return { state: 'neutral', label: t('firebaseSyncPending') }
  }
  if (accountMode.value) {
    if (syncMessage.value === 'syncFailed' || syncMessage.value === 'syncConflict' || syncMessage.value === 'googleExpired' || syncMessage.value === 'googleVerificationRequired') return { state: 'error', label: t(syncMessage.value) }
    if (!onlineStatus.value) return { state: 'error', label: t('syncPending') }
    if (syncMessage.value === 'syncDone') return { state: 'ok', label: t('syncDone') }
    return { state: 'neutral', label: t('syncPending') }
  }
  return { state: 'neutral', label: t('localModeActive') }
})
const languageLabel = (language: Language) => language === 'en' ? 'ENGLISH' : language === 'ja' ? '日本語' : '한국어'
const wikidataSourceUrl = (word: Word) => /^https:\/\/www\.wikidata\.org\/wiki\/Lexeme:L\d+$/.test(word.sourceUrl ?? '') ? word.sourceUrl : undefined
const translationSourceUrl = (word: Word) => /^https:\/\/www\.wikidata\.org\/wiki\/Lexeme:L\d+$/.test(word.translationSourceUrl ?? '') ? word.translationSourceUrl : undefined
const allWords = computed(() => [...seedWords, ...Object.values(vocabulary.value).flat(), ...state.value.customWords])
const key = computed(() => planKey(date.value, state.value.settings.language))
const plan = computed(() => state.value.plans[key.value])
const preview = computed(() => plan.value ?? createPlan(state.value, allWords.value, date.value))
const current = computed(() => allWords.value.find(w => w.id === plan.value?.queue[0]))
const listedWords = computed(() => allWords.value.filter(w => w.language === state.value.settings.language &&
  matchesWordFilter(filter.value, state.value.records[w.id]) && matchesWordSearch(w, search.value)))
const notebookWords = computed(() => {
  const result = allWords.value.filter(w => w.language === notebookLanguage.value &&
    (purpose.value === 'all' || w.purposes?.includes(purpose.value)) &&
    (notebookDifficulty.value === 'all' || w.difficulty === notebookDifficulty.value) &&
    (notebookTopic.value === 'all' || w.topic === notebookTopic.value))
  return shuffled.value ? result.sort((a, b) => (shuffleRanks.value[a.id] ?? 0) - (shuffleRanks.value[b.id] ?? 0)) : result
})
const topics = ['food', 'school', 'people', 'feelings', 'daily', 'nature'] as const
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
async function ensureVocabulary(language: Language): Promise<void> {
  if (vocabulary.value[language]) return
  if (!vocabularyRequests[language]) {
    vocabularyRequests[language] = loadLanguage(language).then(entries => {
      vocabulary.value = { ...vocabulary.value, [language]: entries }
    }).finally(() => { delete vocabularyRequests[language] })
  }
  await vocabularyRequests[language]
}
watch([search, filter, () => state.value.settings.language], () => { wordLimit.value = 80 })
watch([purpose, notebookLanguage, notebookDifficulty, notebookTopic, shuffled], () => { notebookLimit.value = 80 })
watch(() => state.value.settings.language, () => { if (!loading.value) void applyRoute() })

async function load() {
  loading.value = true
  try {
    let stored: State | undefined
    if (firebaseMode.value) {
      if (!firebaseUid.value) throw new Error('Firebase identity unavailable')
      const cached = await loadFirebaseLocal(firebaseUid.value)
      if (!cached) throw new Error('Firebase history unavailable')
      firebaseData.value = cached
      stored = cached.state
    } else if (accountMode.value) {
      if (!accountSubject.value) throw new Error('Account identity unavailable')
      const account = await loadAccount(accountSubject.value)
      const head = account?.events.find(event => event.id === account.head)
      if (!account || !head) throw new Error('Account history unavailable')
      accountData.value = account
      stored = eventState(head)
    } else stored = await loadState()
    if (stored) {
      if (stored.version !== 1 || !stored.settings || !stored.records || !stored.plans || !Array.isArray(stored.studyDates) || !Array.isArray(stored.customWords)) throw new Error('Unsupported or invalid saved data')
      state.value = stored
    }
    draft.value = { ...newState().settings, ...state.value.settings }
    restorePoint.value = !accountMode.value && !firebaseMode.value && await hasRestorePoint()
    storageError.value = false
  } catch (error) { console.error('Loading study data failed:', error); storageError.value = true }
  finally { loading.value = false }
}
async function commit(change: (next: State) => void): Promise<boolean> {
  if (firebaseModeChanged.value) return false
  if (firebaseApplying.value) {
    firebaseMessage.value = 'firebaseSyncPending'
    return false
  }
  if (storageError.value || busy.value || (firebaseBusy.value && !firebaseMode.value)) return false
  busy.value = true
  const next = clone(state.value)
  change(next)
  try {
    if (firebaseMode.value) {
      if (!firebaseUid.value || !firebaseData.value) throw new Error('Firebase local data unavailable')
      firebaseData.value = await recordFirebaseState(firebaseUid.value, firebaseData.value.revision, next)
    } else if (accountMode.value) {
      if (!accountSubject.value || !accountData.value) throw new Error('Account data unavailable')
      accountData.value = await recordAccountState(accountSubject.value, accountData.value, next)
    } else await saveState(next)
    state.value = next
    if (accountMode.value && !firebaseConfigured) scheduleSync()
    if (firebaseMode.value) scheduleFirebaseSync()
    return true
  } catch (error) { console.error('Saving study data failed:', error); storageError.value = true; return false }
  finally { busy.value = false }
}
function saveModePreference(mode: ModePreference) {
  preferredMode.value = mode
  try { writeModePreference(mode); preferenceError.value = false }
  catch (error) { console.error('Saving data mode preference failed:', error); preferenceError.value = true }
}
function announceProfileChange() {
  if (profileChannel) profileChannel.postMessage('changed')
  else {
    try { localStorage.setItem(profileChangeKey, crypto.randomUUID()) }
    catch (error) { console.error('Notifying other tabs failed:', error); profileError.value = true }
  }
}
async function signedIn(service: GoogleAuthService) {
  googleSignedIn.value = true
  const profile = service.verifiedProfile()
  const subject = profile.subject
  if (busy.value || syncBusy.value) {
    await new Promise<void>(resolve => {
      const stop = watch([busy, syncBusy], () => {
        if (!busy.value && !syncBusy.value) { stop(); resolve() }
      })
    })
    try { if (service.verifiedSubject() !== subject) return }
    catch { return }
  }
  if (accountMode.value && accountSubject.value !== subject) {
    await localMode(false)
    if (accountMode.value) { googleSignedIn.value = false; return }
  }
  busy.value = true
  let restored = false
  try {
    accountSubject.value = subject
    localProfile.value = profile
    try { await saveLocalAccountProfile(profile); profileError.value = false; announceProfileChange() }
    catch (error) { console.error('Saving account profile failed:', error); profileError.value = true }
    if (firebaseConfigured || preferredMode.value === 'local' || firebaseMode.value) return
    const cached = await loadCachedAccount(subject)
    if (cached && googleSignedIn.value && accountSubject.value === subject && preferredMode.value === 'account') {
      accountData.value = cached.account
      state.value = cached.state
      draft.value = { ...newState().settings, ...cached.state.settings }
      accountMode.value = true
      accountRestoreFailed.value = false
      restorePoint.value = false
      syncMessage.value = 'syncPending'
      restored = true
    }
  } catch (error) {
    console.error('Loading account history failed:', error)
    syncMessage.value = 'syncFailed'
  } finally { busy.value = false }
  if (restored) await applyRoute()
  if (googleService.value && preferredMode.value === 'account') await synchronize(!accountMode.value)
}
function connected(service: GoogleAuthService) {
  googleService.value = service
  if (accountSubject.value !== service.driveSession().subject) return
  syncMessage.value = undefined
  if (!firebaseConfigured && preferredMode.value === 'account' && !busy.value) void synchronize(!accountMode.value)
}
async function localMode(remember = true) {
  if (busy.value || syncBusy.value || firebaseBusy.value) return
  busy.value = true
  let switched = false
  try {
    const local = await loadState() ?? newState()
    const hasRestore = await hasRestorePoint()
    if (remember) writeFirebaseActiveUid()
    clearTimeout(syncTimer)
    clearTimeout(firebaseTimer)
    state.value = local
    draft.value = { ...newState().settings, ...state.value.settings }
    accountMode.value = false
    firebaseMode.value = false
    firebaseModeChanged.value = false
    firebaseUid.value = undefined
    firebaseData.value = undefined
    restorePoint.value = hasRestore
    syncMessage.value = undefined
    if (remember) saveModePreference('local')
    if (remember) accountRestoreFailed.value = false
    switched = true
  } catch (error) { console.error('Loading local mode failed:', error); storageError.value = true; syncMessage.value = 'syncFailed' }
  finally { busy.value = false }
  if (switched) await applyRoute()
}
async function disconnectGoogle() {
  if (busy.value || syncBusy.value || connectingDrive.value) return
  busy.value = true
  let switched = false
  try {
    const local = accountMode.value ? await loadState() ?? newState() : undefined
    const hasRestore = accountMode.value ? await hasRestorePoint() : restorePoint.value
    await saveLocalAccountProfile()
    clearTimeout(syncTimer)
    if (local) {
      state.value = local
      draft.value = { ...newState().settings, ...local.settings }
      accountMode.value = false
      restorePoint.value = hasRestore
      switched = true
    }
    localProfile.value = undefined
    googleService.value = undefined
    googleSignedIn.value = false
    accountSubject.value = undefined
    accountData.value = undefined
    syncMessage.value = undefined
    syncDetail.value = undefined
    accountRestoreFailed.value = false
    googleAccount.value?.disconnect()
    profileError.value = false
    announceProfileChange()
  } catch (error) { console.error('Removing account profile failed:', error); profileError.value = true }
  finally { busy.value = false }
  if (switched) await applyRoute()
}
function expiredGoogle() { googleService.value = undefined; syncMessage.value = 'googleExpired'; syncDetail.value = undefined }
function driveDisconnected() { googleService.value = undefined; syncMessage.value = 'syncPending'; syncDetail.value = undefined }
async function syncWithConnection(enterAccount: boolean) {
  if (connectingDrive.value || syncBusy.value || busy.value) return
  if (!googleSignedIn.value) {
    googleAccount.value?.requireSignIn()
    syncMessage.value = 'googleVerificationRequired'
    return
  }
  if (!googleService.value) {
    connectingDrive.value = true
    try {
      if (!await googleAccount.value?.connect()) return
    } finally { connectingDrive.value = false }
  }
  await synchronize(enterAccount)
}
async function useAccountMode() {
  if (firebaseMode.value) {
    await localMode()
    if (firebaseMode.value) return
  }
  if (!googleSignedIn.value && localProfile.value) {
    if (busy.value || syncBusy.value) return
    busy.value = true
    try {
      const cached = await loadCachedAccount(localProfile.value.subject)
      if (cached) {
        accountData.value = cached.account
        accountSubject.value = localProfile.value.subject
        state.value = cached.state
        draft.value = { ...newState().settings, ...cached.state.settings }
        accountMode.value = true
        accountRestoreFailed.value = false
        restorePoint.value = false
        saveModePreference('account')
        syncMessage.value = 'syncPending'
      } else {
        googleAccount.value?.requireSignIn()
        syncMessage.value = 'googleVerificationRequired'
      }
    } catch (error) { console.error('Loading account history failed:', error); syncMessage.value = 'syncFailed' }
    finally { busy.value = false }
    if (accountMode.value) await applyRoute()
    return
  }
  await syncWithConnection(true)
}
function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = window.setTimeout(() => { void synchronize(false) }, 2000)
}
function firebaseIdentity(session: FirebaseSession) {
  const user = session.auth.currentUser
  if (!user) return undefined
  return { uid: user.uid, googleSubject: googleSubject(user) }
}
function scheduleFirebaseSync() {
  clearTimeout(firebaseTimer)
  firebaseMessage.value = 'firebaseSyncPending'
  if (!firebaseSession.value?.consent || !navigator.onLine) return
  firebaseTimer = window.setTimeout(() => { void runFirebaseSync(false) }, 2000)
}
function firebaseSessionChanged(session: FirebaseSession | undefined) {
  firebaseSession.value = session
  clearTimeout(firebaseTimer)
  if (firebaseMode.value) {
    firebaseMessage.value = 'firebaseSyncPending'
    if (session?.consent && session.identity.uid === firebaseUid.value) scheduleFirebaseSync()
  }
}
function firebaseConsentChanged(uid: string, enabled: boolean, source?: 'local' | 'google-account') {
  const session = firebaseSession.value
  if (!session || session.identity.uid !== uid) return
  firebaseSession.value = { ...session, consent: enabled }
  if (enabled) void runFirebaseSync(true, source, true)
  else {
    clearTimeout(firebaseTimer)
    firebaseMessage.value = 'firebaseSyncPending'
    void localMode(false)
  }
}
async function runFirebaseSync(explicit: boolean, source?: 'local' | 'google-account', allowReenable = false) {
  const session = firebaseSession.value
  if (!session || !session.consent || firebaseModeChanged.value || firebaseBusy.value || busy.value || syncBusy.value || connectingDrive.value) return
  if (!navigator.onLine) { firebaseMessage.value = 'firebaseSyncPending'; return }
  if (firebaseMode.value && firebaseUid.value !== session.identity.uid) { firebaseMessage.value = 'firebaseError'; return }
  firebaseBusy.value = true
  firebaseMessage.value = 'firebaseSyncPending'
  firebaseErrorDetail.value = undefined
  let routeChanged = false
  let baselineConflict = false
  try {
    const { activeFirebaseGeneration, enableFirebaseCloud, readFirebaseMigration, uploadFirebaseMigration } = await import('./firebaseMigration')
    const { listFirebaseBaselines, syncFirebaseAccount } = await import('./firebaseSync')
    const current = () => firebaseIdentity(session)
    const generation = explicit
      ? await enableFirebaseCloud(session.db, session.identity, current, allowReenable)
      : await activeFirebaseGeneration(session.db, session.identity, current)
    const baselines = await listFirebaseBaselines(session.db, session.identity, current, generation)
    if (baselines.length > 1) { baselineConflict = true; throw new Error('Multiple cloud baselines require manual recovery') }
    let data = await loadFirebaseLocal(session.identity.uid)
    if (!data) {
      if (!explicit) throw new Error('Firebase local history unavailable')
      if (baselines.length === 1) {
        const remote = await readFirebaseMigration(session.db, session.identity, current, generation, baselines[0])
        data = await adoptFirebaseRemote(session.identity.uid, session.identity.googleSubject, remote)
        const localState = await loadState()
        if (explicit && localState && hasMeaningfulFirebaseState(localState) &&
            window.confirm(t('firebaseMergeConfirm'))) {
          const remoteState = parseBackup(remote.backup)
          const merged = mergeFirebaseSnapshotStates(localState, remoteState)
          data = await recordFirebaseState(session.identity.uid, data.revision, merged)
        }
      } else {
        const localState = await loadState() ?? newState()
        let mergedState: State | undefined
        let migrationSource: 'local' | 'google-account' = 'local'
        if (accountData.value?.head && accountSubject.value === session.identity.googleSubject) {
          const accountHead = accountData.value.events.find(event => event.id === accountData.value!.head)
          if (accountHead) {
            migrationSource = 'google-account'
            if (hasMeaningfulFirebaseState(localState) && window.confirm(t('firebaseMergeConfirm'))) {
              mergedState = mergeFirebaseSnapshotStates(localState, eventState(accountHead))
            }
          }
        }
        let backup = await prepareFirebaseMigration(
          session.identity.uid, session.identity.googleSubject, migrationSource, mergedState ?? newState(), mergedState
        )
        try { data = await startFirebaseLocal(session.identity.uid, session.identity.googleSubject, backup.id) }
        catch (error) {
          if (!(error instanceof FirebaseMigrationSourceChanged)) throw error
          await archiveFirebaseMigration(session.identity.uid, session.identity.googleSubject, backup.id)
          backup = await prepareFirebaseMigration(
            session.identity.uid, session.identity.googleSubject, migrationSource, mergedState ?? newState(), mergedState
          )
          data = await startFirebaseLocal(session.identity.uid, session.identity.googleSubject, backup.id)
        }
      }
    }
    if (baselines.length && baselines[0] !== data.baselineId) { baselineConflict = true; throw new Error('Cloud baseline conflicts with local history') }
    if (!baselines.length) {
      const backup = await loadFirebaseMigration(session.identity.uid)
      if (!backup || backup.id !== data.baselineId) throw new Error('Cloud baseline missing and migration backup unavailable')
      await uploadFirebaseMigration(session.db, session.identity, current, generation, backup)
    }
    if (!firebaseMode.value || firebaseUid.value !== session.identity.uid) {
      const active = current()
      if (!active || active.uid !== session.identity.uid || active.googleSubject !== session.identity.googleSubject) throw new Error('Firebase account changed')
      writeFirebaseActiveUid(session.identity.uid)
      clearTimeout(syncTimer)
      accountMode.value = false
      firebaseUid.value = session.identity.uid
      firebaseMode.value = true
      firebaseData.value = data
      state.value = data.state
      draft.value = { ...newState().settings, ...data.state.settings }
      restorePoint.value = false
      saveModePreference('local')
      routeChanged = true
    }
    const result = await syncFirebaseAccount(session.db, session.identity, current, generation, async (uid, revision, remote) => {
      if (busy.value) await new Promise<void>(resolve => {
        const stop = watch(busy, value => { if (!value) { stop(); resolve() } })
      })
      firebaseApplying.value = true
      try {
        const applied = await applyFirebaseRemote(uid, revision, remote)
        if (firebaseMode.value && firebaseUid.value === uid) {
          firebaseData.value = applied.data
          state.value = applied.data.state
          draft.value = { ...newState().settings, ...applied.data.state.settings }
        }
        return applied
      } finally { firebaseApplying.value = false }
    })
    if (firebaseMode.value && firebaseUid.value === session.identity.uid) {
      const latest = await loadFirebaseLocal(session.identity.uid)
      if (!latest) throw new Error('Firebase local history unavailable')
      if (latest.revision !== result.data.revision) {
        firebaseMessage.value = 'firebaseSyncPending'
        scheduleFirebaseSync()
        return
      }
    }
    firebaseMessage.value = result.conflicts.length ? 'firebaseSyncConflict' : 'firebaseSyncDone'
    routeChanged = true
  } catch (error) {
    firebaseErrorDetail.value = firebaseErrorCode(error)
    console.error('Firebase synchronization failed:', firebaseErrorDetail.value ?? (error instanceof Error ? error.name : 'unknown error'))
    firebaseMessage.value = baselineConflict || (error instanceof Error && error.name === 'FirebaseBaselineConflict') ? 'firebaseSyncConflict' : 'firebaseError'
  } finally { firebaseBusy.value = false }
  if (routeChanged) await applyRoute()
}
async function synchronize(enterAccount: boolean) {
  if (enterAccount ? accountMode.value : !accountMode.value) return
  if (syncBusy.value || busy.value || !googleService.value) return
  syncBusy.value = true
  syncMessage.value = undefined
  syncDetail.value = undefined
  let changedMode = false
  try {
    const { subject, token } = googleService.value.driveSession()
    if (subject !== accountSubject.value) throw new Error('Account changed')
    const result = await syncAccount(subject, token, clone(state.value))
    const latest = await loadAccount(subject)
    if (latest?.revision !== result.account.revision) {
      syncMessage.value = 'syncRetry'
      return
    }
    accountData.value = latest
    if (result.conflicts.length) {
      syncMessage.value = 'syncConflict'
      return
    }
    const head = result.account.events.find(event => event.id === result.account.head)
    if (!head) throw new Error('Account history is incomplete')
    if (enterAccount || accountMode.value) {
      state.value = eventState(head)
      draft.value = { ...newState().settings, ...state.value.settings }
      accountMode.value = true
      accountRestoreFailed.value = false
      restorePoint.value = false
      if (enterAccount) saveModePreference('account')
      changedMode = enterAccount
    }
    syncMessage.value = 'syncDone'
  } catch (error) {
    console.error('Synchronization failed:', error)
    if (error instanceof DriveError && (error.status === 401 || error.reason === 'insufficientPermissions')) googleAccount.value?.invalidateDrive()
    syncMessage.value = 'syncFailed'
    if (error instanceof DriveError) syncDetail.value = { label: `drive.${error.operation}`, status: error.status, reason: error.reason }
    else if (error instanceof SyncStageError) syncDetail.value = { label: `sync.${error.stage}`, reason: error.reason }
  } finally { syncBusy.value = false }
  if (changedMode) await applyRoute()
}
function downloadEvents() {
  if (!accountData.value) return
  try {
    const blob = new Blob([exportArchive(accountData.value.events)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `wordpocket-events-${localDate()}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) { console.error('Event export failed:', error); syncMessage.value = 'syncFailed' }
}
async function importEvents() {
  if (!eventFile.value || !accountSubject.value || syncBusy.value || busy.value) return
  if (eventFile.value.size > 20 * 1024 * 1024) { syncMessage.value = 'fileTooLarge'; return }
  if (!window.confirm(t('eventImportConfirm'))) return
  syncBusy.value = true
  try {
    const imported = parseArchive(await eventFile.value.text())
    const cached = await loadAccount(accountSubject.value)
    const events = unionEvents(cached?.events ?? [], imported)
    const heads = findHeads(events)
    const next: AccountData = { revision: crypto.randomUUID(), head: cached?.head ?? null, events }
    await saveAccount(accountSubject.value, next, cached?.revision)
    accountData.value = next
    syncMessage.value = heads.length > 1 ? 'syncConflict' : 'eventImported'
  } catch (error) { console.error('Event import failed:', error); syncMessage.value = 'eventInvalid' }
  finally { syncBusy.value = false }
}
async function applyRoute() {
  const request = ++routeRequest
  const hash = location.hash
  const route = parseRoute(location.hash)
  vocabularyLoading.value = true
  vocabularyError.value = false
  try {
    await ensureVocabulary(state.value.settings.language)
    if (route.page === 'notebook') await ensureVocabulary(route.language ?? state.value.settings.language)
    if (route.page === 'detail' && !allWords.value.some(word => word.id === route.id)) {
      await Promise.all((['en', 'ja', 'ko'] as const).map(ensureVocabulary))
    }
  } catch (error) {
    console.error('Loading vocabulary failed:', error)
    if (request === routeRequest) vocabularyError.value = true
    return
  } finally {
    if (request === routeRequest) vocabularyLoading.value = false
  }
  if (request !== routeRequest || location.hash !== hash) return
  date.value = localDate()
  notice.value = false
  speechError.value = false
  if (route.page === 'settings') {
    draft.value = { ...newState().settings, ...state.value.settings }
  }
  if (route.page === 'account') accountVisited.value = true
  if (route.page === 'words') filter.value = route.filter ?? 'all'
  if (route.page === 'notebook') {
    purpose.value = route.purpose ?? 'all'
    notebookLanguage.value = route.language ?? state.value.settings.language
    notebookDifficulty.value = route.difficulty ?? 'all'
    notebookTopic.value = route.topic ?? 'all'
  }
  if (route.page === 'detail') {
    const word = allWords.value.find(word => word.id === route.id)
    if (!word) { history.replaceState(history.state, '', routeHash({ page: 'words' })); page.value = 'words'; return }
    page.value = 'words'
    openDetail(word)
    return
  }
  if (route.page === 'study' && !plan.value && !storageError.value) {
    const nextPlan = createPlan(state.value, allWords.value, date.value)
    if (nextPlan.assigned.length && !await commit(next => { next.plans[planKey(date.value, next.settings.language)] = nextPlan })) return
  }
  if (location.hash !== hash) return
  page.value = route.page
}
function navigate(route: Route) {
  const hash = routeHash(route)
  if (location.hash === hash) return
  history.pushState({ wordpocketPrevious: true }, '', hash)
  void applyRoute()
}
function routeChanged() {
  if (detailOpen.value && parseRoute(location.hash).page !== 'detail') closeDetail()
  void applyRoute()
}
function go(target: Exclude<Page, 'detail'>) {
  navigate({ page: target })
}
function goBack(fallback: Exclude<Page, 'detail'>) {
  if (history.state?.wordpocketPrevious) history.back()
  else go(fallback)
}
async function saveSettings() {
  if (!Number.isInteger(Number(draft.value.dailyGoal)) || Number(draft.value.dailyGoal) < 1 || Number(draft.value.dailyGoal) > 30 ||
      !Number.isInteger(Number(draft.value.duration)) || Number(draft.value.duration) < 1 || Number(draft.value.duration) > 365) return
  const settings = { ...draft.value, dailyGoal: Number(draft.value.dailyGoal), duration: Number(draft.value.duration) }
  if (await commit(next => { next.settings = settings })) notice.value = true
}
async function chooseBackup(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const selection = ++backupSelection
  backupFile.value = file
  backupPreview.value = undefined
  backupMessage.value = undefined
  checkingBackup.value = false
  if (!file) return
  if (file.size > 20 * 1024 * 1024) { backupMessage.value = 'fileTooLarge'; return }
  checkingBackup.value = true
  try {
    const parsed = parseBackup(await file.text())
    if (selection === backupSelection) backupPreview.value = parsed
  } catch (error) {
    console.error('Invalid backup:', error)
    if (selection === backupSelection) backupMessage.value = 'invalidBackup'
  } finally { if (selection === backupSelection) checkingBackup.value = false }
}
function clearBackupSelection() {
  backupSelection++
  backupFile.value = undefined
  backupPreview.value = undefined
  backupMessage.value = undefined
  checkingBackup.value = false
  backupInputKey.value++
}
function downloadBackup() {
  try {
    const blob = new Blob([exportBackup(clone(state.value))], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = backupFilename(accountMode.value || firebaseMode.value ? 'account' : 'local', firebaseMode.value ? firebaseUid.value : accountSubject.value)
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    backupMessage.value = 'backupDownloaded'
  } catch (error) { console.error('Backup export failed:', error); backupMessage.value = 'backupFailed' }
}
async function restoreBackup() {
  if (!backupPreview.value || busy.value || syncBusy.value || connectingDrive.value || storageError.value || accountMode.value || firebaseMode.value) return
  const replacement = clone(backupPreview.value)
  if (!window.confirm(t('restoreConfirm'))) return
  busy.value = true
  try {
    await restoreState(replacement, clone(state.value))
    state.value = replacement
    draft.value = { ...newState().settings, ...replacement.settings }
    restorePoint.value = true
    clearBackupSelection()
    backupMessage.value = 'restoreDone'
  } catch (error) { console.error('Restore failed:', error); backupMessage.value = 'backupFailed' }
  finally { busy.value = false }
}
async function undoBackupRestore() {
  if (busy.value || syncBusy.value || connectingDrive.value || storageError.value || accountMode.value || firebaseMode.value || !window.confirm(t('undoConfirm'))) return
  busy.value = true
  try {
    state.value = await undoRestore()
    draft.value = { ...newState().settings, ...state.value.settings }
    restorePoint.value = false
    backupMessage.value = 'undoDone'
  } catch (error) { console.error('Restore recovery failed:', error); backupMessage.value = 'backupFailed' }
  finally { busy.value = false }
}
async function startStudy() {
  revealed.value = false
  if (location.hash === '#/study') await applyRoute()
  else go('study')
}
async function respond(remembered: boolean) {
  if (localDate() !== date.value) { await startStudy(); return }
  const activeKey = key.value
  if (await commit(next => answer(next, next.plans[activeKey], remembered))) revealed.value = false
}
function openDetail(word: Word) {
  if (detailOpen.value) return
  detailTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  selected.value = word
  noteDraft.value = { meanings: '', synonyms: '', context: '', paraphrase: '', ...state.value.records[word.id]?.notes }
  notesSaved.value = false
  speechError.value = false
  detailOpen.value = true
  previousBodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  void nextTick(() => { if (detailOpen.value && detailDialog.value && !detailDialog.value.open) detailDialog.value.showModal() })
}
function closeDetail() {
  if (!detailOpen.value) return
  detailOpen.value = false
  if (detailDialog.value?.open) detailDialog.value.close()
  document.body.style.overflow = previousBodyOverflow
  if (parseRoute(location.hash).page === 'detail') history.replaceState(history.state, '', routeHash({ page: 'words' }))
  void nextTick(() => detailTrigger?.focus({ preventScroll: true }))
}
async function toggleFavorite(word: Word) {
  await commit(next => {
    const record = next.records[word.id] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
    record.favorite = !record.favorite
    next.records[word.id] = record
  })
}
async function saveNotes(word: Word) {
  const notes = { ...noteDraft.value }
  if (await commit(next => {
    const record = next.records[word.id] ?? { attempts: 0, remembered: 0, lastStudied: '', favorite: false }
    record.notes = notes
    next.records[word.id] = record
  })) notesSaved.value = true
}
function speak(word: Word) {
  speechError.value = false
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) { speechError.value = true; return }
  try {
    const utterance = new SpeechSynthesisUtterance(word.term)
    utterance.lang = word.speechLanguage ?? (word.language === 'en' ? 'en-US' : word.language === 'ja' ? 'ja-JP' : 'ko-KR')
    utterance.onerror = () => { speechError.value = true }
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  } catch (error) { console.error('Speech failed:', error); speechError.value = true }
}
function showReview() { navigate({ page: 'words', filter: 'studied' }) }
function setFilter(value: WordFilter) { navigate({ page: 'words', filter: value }) }
function notebookRoute(): Route {
  return { page: 'notebook', purpose: purpose.value, language: notebookLanguage.value,
    difficulty: notebookDifficulty.value === 'all' ? undefined : notebookDifficulty.value,
    topic: notebookTopic.value === 'all' ? undefined : notebookTopic.value }
}
function setPurpose(value: Purpose) { navigate({ ...notebookRoute(), purpose: value }) }
function updateNotebookFilters() { navigate(notebookRoute()) }
function shuffleWords() {
  shuffleRanks.value = Object.fromEntries(allWords.value.map(word => [word.id, Math.random()]))
  shuffled.value = true
}
async function markNotebook(word: Word, remembered: boolean) {
  const today = localDate()
  await commit(next => markFromNotebook(next, word, today, remembered))
}
async function studyNotebook() {
  if (await commit(next => {
    next.settings = { ...next.settings, language: notebookLanguage.value, purpose: purpose.value,
      difficulty: notebookDifficulty.value, topic: notebookTopic.value }
  })) await startStudy()
}
async function restoreProfile(profile: LocalAccountProfile) {
  localProfile.value = profile
  accountSubject.value = profile.subject
  accountVisited.value = true
  if (preferredMode.value !== 'account' || firebaseMode.value) return
  let cached
  try { cached = await loadCachedAccount(profile.subject) }
  catch (error) { console.error('Restoring account history failed:', error); syncMessage.value = 'syncFailed'; accountRestoreFailed.value = true; return }
  if (!cached) { accountRestoreFailed.value = true; return }
  accountData.value = cached.account
  state.value = cached.state
  draft.value = { ...newState().settings, ...cached.state.settings }
  accountMode.value = true
  accountRestoreFailed.value = false
  restorePoint.value = false
  syncMessage.value = 'syncPending'
}
async function reconcileProfile() {
  if (!profileUpdatePending || reconcilingProfile || busy.value || syncBusy.value || firebaseBusy.value || connectingDrive.value || loading.value || initializing.value) return
  reconcilingProfile = true
  profileUpdatePending = false
  try {
    const stored = await loadLocalAccountProfile()
    if (stored?.subject === localProfile.value?.subject) { localProfile.value = stored; return }
    if (accountMode.value) {
      await localMode(false)
      if (accountMode.value) { profileError.value = true; return }
    }
    googleAccount.value?.reset()
    googleSignedIn.value = false
    googleService.value = undefined
    accountData.value = undefined
    accountSubject.value = undefined
    localProfile.value = undefined
    accountRestoreFailed.value = false
    if (stored) await restoreProfile(stored)
    await applyRoute()
  } catch (error) { console.error('Updating account profile failed:', error); profileError.value = true }
  finally {
    reconcilingProfile = false
    if (profileUpdatePending) void reconcileProfile()
  }
}
if (profileChannel) profileChannel.onmessage = () => { profileUpdatePending = true; void reconcileProfile() }
function profileStorageChanged(event: StorageEvent) {
  if (event.key === firebaseActiveUidKey && event.newValue !== (firebaseMode.value ? firebaseUid.value : null)) {
    firebaseModeChanged.value = true
    clearTimeout(firebaseTimer)
  }
  if (!profileChannel && event.key === profileChangeKey) { profileUpdatePending = true; void reconcileProfile() }
}
watch([busy, syncBusy, firebaseBusy, connectingDrive, loading, initializing], () => { if (profileUpdatePending && !initializing.value) void reconcileProfile() })
onMounted(async () => {
  try {
    try {
      const uid = readFirebaseActiveUid()
      if (uid) {
        const cached = await loadFirebaseLocal(uid)
        if (!cached) throw new Error('Firebase local history unavailable')
        firebaseUid.value = uid
        firebaseData.value = cached
        firebaseMode.value = true
        firebaseMessage.value = 'firebaseSyncPending'
      }
    } catch (error) { console.error('Restoring Firebase history failed:', error); firebaseMessage.value = 'firebaseError' }
    await load()
    if (!storageError.value) {
      loading.value = true
      try {
        const profile = await loadLocalAccountProfile()
        if (profile) await restoreProfile(profile)
      } catch (error) { console.error('Restoring account profile failed:', error); profileError.value = true }
      finally { loading.value = false }
    }
    if (!location.hash) history.replaceState({ wordpocketPrevious: false }, '', '#/home')
    await applyRoute()
    window.addEventListener('popstate', routeChanged)
  } finally { initializing.value = false }
})
function online() { onlineStatus.value = true; if (accountMode.value && !firebaseConfigured) scheduleSync(); if (firebaseMode.value) scheduleFirebaseSync() }
function offline() { onlineStatus.value = false }
const syncInterval = window.setInterval(() => {
  if (accountMode.value && !firebaseConfigured && navigator.onLine) void synchronize(false)
  if (firebaseMode.value && navigator.onLine) void runFirebaseSync(false)
}, 60000)
onMounted(() => { window.addEventListener('online', online); window.addEventListener('offline', offline); window.addEventListener('storage', profileStorageChanged) })
onUnmounted(() => { if (detailOpen.value) document.body.style.overflow = previousBodyOverflow; window.removeEventListener('popstate', routeChanged); window.removeEventListener('online', online); window.removeEventListener('offline', offline); window.removeEventListener('storage', profileStorageChanged); clearTimeout(syncTimer); clearTimeout(firebaseTimer); clearInterval(syncInterval); profileChannel?.close() })
</script>

<template>
  <div class="app" :data-theme="state.settings.theme" :data-font="state.settings.font" :data-size="state.settings.fontSize">
    <div v-if="initializing" class="message" role="status">{{ t('loading') }}</div>
    <header v-if="!initializing" class="topbar">
      <div class="top-inner">
        <button class="brand" @click="go('home')" :aria-label="`WordPocket · ${syncIndicator.label}`" :title="syncIndicator.label"><span class="brand-icon" :data-sync="syncIndicator.state">W</span><span>WordPocket</span></button>
        <span class="visually-hidden" role="status">{{ syncIndicator.label }}</span>
        <nav :aria-label="t('home')">
          <button :class="{ active: page === 'home' }" @click="go('home')">{{ t('home') }}</button>
          <button :class="{ active: page === 'words' || page === 'detail' }" @click="go('words')">{{ t('words') }}</button>
          <button :class="{ active: page === 'notebook' }" @click="go('notebook')">{{ t('notebook') }}</button>
          <button :class="{ active: page === 'settings' }" @click="go('settings')">{{ t('settings') }}</button>
          <button :class="{ active: page === 'account' }" :aria-current="page === 'account' ? 'page' : undefined" @click="go('account')">{{ t('accountNav') }}</button>
        </nav>
      </div>
    </header>
    <main v-if="!initializing">
      <p v-if="preferenceError" class="alert" role="alert">{{ t('modePreferenceError') }}</p>
      <p v-if="firebaseModeChanged" class="alert" role="alert">{{ t('firebaseOtherTab') }}</p>
      <p v-if="profileError" class="alert" role="alert">{{ t('profileStorageError') }}</p>
      <p v-if="accountRestoreFailed" class="alert" role="alert">{{ t('accountCacheUnavailable') }} <button class="text-button" @click="go('account')">{{ t('accountNav') }}</button></p>
      <p v-if="accountMode && !googleService" class="alert" role="status">{{ t('accountProgressPending') }} <button class="text-button" @click="go('account')">{{ t('accountNav') }}</button></p>
      <div v-show="page === 'account' && !loading && !vocabularyLoading && !storageError && !vocabularyError" class="narrow account-page">
        <span class="eyebrow">YOUR DATA</span><h1>{{ t('accountTitle') }}</h1><p class="muted">{{ t('accountIntro') }}</p>
        <FirebaseAccount v-if="firebaseConfigured" :language="state.settings.uiLanguage" :sync-available="true" :active="firebaseMode" :default-source="accountMode ? 'google-account' : 'local'" :locked="busy || syncBusy || firebaseBusy || connectingDrive" @session="firebaseSessionChanged" @consent-changed="firebaseConsentChanged" @sync-requested="runFirebaseSync(true, $event)" />
        <p v-if="firebaseMessage" role="status">{{ t(firebaseMessage) }}<template v-if="firebaseErrorDetail"> ({{ firebaseErrorDetail }})</template></p>
        <button v-if="firebaseMode" class="secondary" :disabled="busy || syncBusy || firebaseBusy || connectingDrive" @click="localMode()">{{ t('useLocalMode') }}</button>
        <button v-if="firebaseConfigured" class="secondary" :aria-expanded="legacyDriveExpanded" @click="legacyDriveVisited = true; legacyDriveExpanded = !legacyDriveExpanded">{{ t('legacyDriveTools') }}</button>
        <div v-show="!firebaseConfigured || legacyDriveExpanded">
          <p class="alert" role="note">{{ t('syncExperimental') }}</p>
          <GoogleAccount v-if="accountVisited && (!firebaseConfigured || legacyDriveVisited)" ref="googleAccount" :manual="firebaseConfigured" :language="state.settings.uiLanguage" :profile="localProfile" :locked="busy || syncBusy || firebaseBusy || connectingDrive" @signed-in="signedIn" @connected="connected" @disconnected="disconnectGoogle" @expired="expiredGoogle" @drive-disconnected="driveDisconnected" />
          <div class="card backup-panel">
            <h2>{{ t('dataMode') }}</h2>
            <p role="status" class="mode-status">{{ firebaseMode ? t('firebaseModeActive') : accountMode ? t('accountModeActive') : t('localModeActive') }}</p>
            <p class="hint">{{ t('modeExplanation') }}</p>
            <div class="mode-actions">
              <button class="secondary" :aria-pressed="!accountMode && !firebaseMode" :disabled="busy || syncBusy || firebaseBusy || connectingDrive || (!firebaseMode && !accountMode && ((!googleSignedIn && !localProfile) || preferredMode === 'local'))" @click="localMode()">{{ t('useLocalMode') }}</button>
              <button class="secondary" :aria-pressed="accountMode" :disabled="busy || syncBusy || firebaseBusy || connectingDrive || (!googleSignedIn && !localProfile) || accountMode" @click="useAccountMode">{{ t('useAccountMode') }}</button>
            </div>
            <button class="secondary" :disabled="syncBusy || connectingDrive || (!googleSignedIn && !localProfile) || !accountMode" @click="syncWithConnection(false)">{{ t('syncNow') }}</button>
            <p v-if="syncMessage" role="status">{{ t(syncMessage) }}</p>
            <p v-if="syncDetail" class="hint">{{ t('syncErrorDetails') }}: {{ syncDetail.label }}<template v-if="syncDetail.status"> · HTTP {{ syncDetail.status }}</template><template v-if="syncDetail.reason"> · {{ syncDetail.reason }}</template></p>
          </div>
        </div>
        <details v-if="firebaseConfigured" class="card backup-advanced">
          <summary>{{ t('backupAndAdvanced') }}</summary>
          <button class="primary backup-action" :disabled="busy" @click="downloadBackup">{{ t('downloadBackup') }}</button>
          <label class="file-picker" :class="{ disabled: accountMode || firebaseMode || busy || syncBusy || connectingDrive }">
            <span>{{ t('chooseBackup') }}</span>
            <input :key="backupInputKey" type="file" accept=".json,application/json" :disabled="accountMode || firebaseMode || busy || syncBusy || connectingDrive" @change="chooseBackup">
          </label>
          <button class="secondary backup-action" :disabled="busy || syncBusy || connectingDrive || checkingBackup || !backupPreview || accountMode || firebaseMode" @click="restoreBackup">{{ t('restoreBackup') }}</button>
        </details>
      </div>
      <div v-if="loading || vocabularyLoading" class="message">{{ t('loading') }}</div>
      <div v-else-if="storageError" class="alert" role="alert">
        {{ t('storageError') }} <button class="text-button" @click="load">{{ t('retry') }}</button>
      </div>
      <div v-else-if="vocabularyError" class="alert" role="alert">
        {{ t('vocabularyError') }} <button class="text-button" @click="applyRoute">{{ t('retry') }}</button>
      </div>
      <template v-else>
        <section v-if="page === 'home'" class="home">
          <div class="hero"><span class="eyebrow">YOUR LITTLE WORD NOTEBOOK</span><h1>{{ t('greeting') }}</h1><p>{{ t('intro') }}</p><span class="date">{{ date }}</span></div>
          <div class="dashboard card">
            <div class="section-heading"><div><span class="eyebrow">{{ languageLabel(state.settings.language) }}</span><h2>{{ t('today') }}</h2></div><span class="pill">{{ preview.assigned.length }} {{ t('cards') }}</span></div>
            <div class="progress-label"><span>{{ t('progress') }}</span><strong>{{ preview.completed.length }} / {{ preview.assigned.length }}</strong></div>
            <div class="progress-track"><div :style="{ width: `${preview.assigned.length ? preview.completed.length / preview.assigned.length * 100 : 0}%` }"></div></div>
            <div class="stats"><div><strong>{{ state.settings.dailyGoal }}</strong><span>{{ t('goal') }}</span></div><div><strong>{{ preview.assigned.length - preview.completed.length }}</strong><span>{{ t('remaining') }}</span></div><div><strong>{{ streak(state.studyDates) }}<small> {{ t('days') }}</small></strong><span>{{ t('streak') }}</span></div></div>
            <button class="primary wide" @click="startStudy">{{ plan ? t('resume') : t('start') }} <span>→</span></button>
            <button class="secondary wide" @click="showReview">{{ t('review') }}</button>
            <button class="notebook-link wide" @click="go('notebook')">{{ t('notebookAction') }} →</button>
          </div>
          <p class="privacy">✳ {{ t(firebaseConfigured ? 'privacyFirebase' : 'privacy') }}</p>
        </section>
        <section v-show="page === 'settings'" class="narrow">
          <span class="eyebrow">MAKE IT YOURS</span><h1>{{ t('setup') }}</h1><p class="muted">{{ t('setupDesc') }}</p>
          <form class="card form" @submit.prevent="saveSettings">
            <label>{{ t('uiLanguage') }}<select v-model="draft.uiLanguage"><option value="ko">한국어</option><option value="en">English</option><option value="ja">日本語</option></select></label>
            <label>{{ t('learningLanguage') }}<select v-model="draft.language"><option value="en">English</option><option value="ja">日本語</option><option value="ko">한국어</option></select></label>
            <p class="hint">{{ t('unclassifiedNote') }} {{ t('koreanMeaningNote') }}</p>
            <label>{{ t('purpose') }}<select v-model="draft.purpose"><option value="all">{{ t('all') }}</option><option value="exam">{{ t('exam') }}</option><option value="conversation">{{ t('conversation') }}</option><option value="business">{{ t('business') }}</option></select></label>
            <div class="form-row"><label>{{ t('dailyGoal') }}<input v-model.number="draft.dailyGoal" type="number" min="1" max="30" required></label><label>{{ t('duration') }}<input v-model.number="draft.duration" type="number" min="1" max="365" required></label></div>
            <div class="form-row"><label>{{ t('difficulty') }}<select v-model="draft.difficulty"><option value="all">{{ t('all') }}</option><option value="beginner">{{ t('beginner') }}</option><option value="intermediate">{{ t('intermediate') }}</option><option value="unspecified">{{ t('unspecified') }}</option></select></label>
              <label>{{ t('topic') }}<select v-model="draft.topic"><option value="all">{{ t('all') }}</option><option v-for="topic in topics" :key="topic" :value="topic">{{ t(topic) }}</option></select></label></div>
            <p class="hint">{{ t('planNote') }} {{ t('goalNote') }}</p>
            <h2>{{ t('appearance') }}</h2>
            <label>{{ t('theme') }}<select v-model="draft.theme"><option value="default">{{ t('default') }}</option><option value="dark">{{ t('dark') }}</option><option value="comfortable">{{ t('comfortable') }}</option></select></label>
            <label>{{ t('font') }}<select v-model="draft.font"><option value="system">{{ t('system') }}</option><option value="noto-kr">Noto Sans KR</option><option value="pretendard">Pretendard</option><option value="noto-jp">Noto Sans JP</option></select></label>
            <label>{{ t('fontSize') }}<select v-model="draft.fontSize"><option value="small">{{ t('small') }}</option><option value="medium">{{ t('medium') }}</option><option value="large">{{ t('large') }}</option></select></label>
            <button class="primary wide" type="submit">{{ t('save') }}</button><p v-if="notice" role="status" class="success">{{ t('saved') }}</p>
          </form>
        </section>
        <section v-if="page === 'study'" class="narrow">
          <button class="back" @click="goBack('home')">← {{ t('back') }}</button>
          <div class="section-heading"><div><span class="eyebrow">STUDY TIME</span><h1>{{ t('today') }}</h1></div><span class="pill">{{ plan?.completed.length }} / {{ plan?.assigned.length }}</span></div>
          <div v-if="current" class="flashcard card">
            <div class="flash-top"><span>{{ languageLabel(current.language) }}</span><button class="star" :aria-label="t('favorite')" :aria-pressed="!!state.records[current.id]?.favorite" @click="toggleFavorite(current)">{{ state.records[current.id]?.favorite ? '★' : '☆' }}</button></div>
            <div class="word-main"><h2 :lang="current.language">{{ current.term }}</h2><p v-if="current.reading">{{ current.reading }}</p><p class="muted">{{ current.pronunciation }}</p><button class="sound" @click="speak(current)">◖)) {{ t('listen') }}</button></div>
            <button class="reveal" @click="revealed = !revealed">{{ revealed ? t('hide') : t('show') }}</button>
            <div v-if="revealed" class="answer"><strong>{{ current.meaning }}</strong><span>{{ current.partOfSpeech }}<template v-if="current.meaningLanguage === 'en'"> · {{ t('englishMeaning') }}</template></span><p v-if="current.example">{{ current.example }}</p><p v-if="current.exampleTranslation" class="muted">{{ current.exampleTranslation }}</p></div>
            <button class="text-button" @click="openDetail(current)">{{ t('detail') }} →</button>
          </div>
          <p v-if="speechError" class="alert" role="alert">{{ t('speechError') }}</p>
          <div v-if="current" class="answer-buttons"><button class="secondary" :disabled="!revealed" @click="respond(false)">{{ t('again') }}</button><button class="primary" :disabled="!revealed" @click="respond(true)">{{ t('remembered') }}</button></div>
          <div v-else class="card completion"><div class="completion-icon">✓</div><h2>{{ plan?.assigned.length ? t('complete') : t('noWords') }}</h2><p v-if="plan?.assigned.length">{{ t('completeDesc') }}</p><button class="primary" @click="go('home')">{{ t('home') }}</button></div>
        </section>
        <section v-else-if="page === 'words'" class="narrow">
          <span class="eyebrow">MY WORDS</span><h1>{{ t('words') }}</h1><p v-if="state.settings.language === 'ko'" class="hint">{{ t('koreanMeaningNote') }}</p>
          <label class="word-search">{{ t('searchWords') }}<input v-model="search" type="search" :placeholder="t('searchHint')"></label>
          <div class="filters"><button :class="{ selected: filter === 'all' }" @click="setFilter('all')">{{ t('allWords') }}</button><button :class="{ selected: filter === 'unstudied' }" @click="setFilter('unstudied')">{{ t('unstudiedOnly') }}</button><button :class="{ selected: filter === 'favorite' }" @click="setFilter('favorite')">{{ t('favorites') }}</button><button :class="{ selected: filter === 'studied' }" @click="setFilter('studied')">{{ t('studied') }}</button></div>
          <p class="hint" role="status">{{ t('notebookCount') }} {{ listedWords.length }}</p>
          <div class="word-list card"><p v-if="!listedWords.length" class="muted">{{ t('empty') }}</p><div v-for="word in listedWords.slice(0, wordLimit)" :key="word.id" class="word-row"><button class="word-row-main" @click="openDetail(word)"><strong :lang="word.language">{{ word.term }}</strong><small><template v-if="word.reading || word.pronunciation">{{ word.reading || word.pronunciation }} · </template>{{ word.meaning }}</small></button><span v-if="word.pronunciationIPA" class="word-ipa">{{ word.pronunciationIPA }}</span><button class="row-sound" :aria-label="`${word.term}: ${t('listen')}`" @click="speak(word)">◖))</button><span aria-hidden="true">{{ state.records[word.id]?.favorite ? '★' : '' }}</span></div></div>
          <p v-if="speechError" class="alert" role="alert">{{ t('speechError') }}</p>
          <button v-if="listedWords.length > wordLimit" class="secondary more-words" @click="wordLimit += 80">{{ t('showMore') }}</button>
        </section>
        <section v-else-if="page === 'notebook'" class="notebook">
          <span class="eyebrow">POCKET NOTEBOOK</span><h1>{{ t('notebook') }}</h1><p class="muted">{{ t('notebookIntro') }}</p>
          <div class="notebook-toolbar"><span>{{ t('purpose') }}</span><div class="filters">
            <button v-for="item in (['all', 'exam', 'conversation', 'business'] as const)" :key="item" :class="{ selected: purpose === item }" :aria-pressed="purpose === item" @click="setPurpose(item)">{{ t(item) }}</button>
          </div></div>
          <div class="notebook-options">
            <label>{{ t('learningLanguage') }}<select v-model="notebookLanguage" @change="updateNotebookFilters"><option value="en">English</option><option value="ja">日本語</option><option value="ko">한국어</option></select></label>
            <label>{{ t('difficulty') }}<select v-model="notebookDifficulty" @change="updateNotebookFilters"><option value="all">{{ t('all') }}</option><option value="beginner">{{ t('beginner') }}</option><option value="intermediate">{{ t('intermediate') }}</option><option value="unspecified">{{ t('unspecified') }}</option></select></label>
            <label>{{ t('topic') }}<select v-model="notebookTopic" @change="updateNotebookFilters"><option value="all">{{ t('all') }}</option><option v-for="topic in topics" :key="topic" :value="topic">{{ t(topic) }}</option></select></label>
            <label>{{ t('display') }}<select v-model="displayMode"><option value="both">{{ t('showBoth') }}</option><option value="word">{{ t('wordOnly') }}</option><option value="meaning">{{ t('meaningOnly') }}</option></select></label>
            <label>{{ t('fontSize') }}<select v-model="notebookSize"><option value="small">{{ t('small') }}</option><option value="medium">{{ t('medium') }}</option><option value="large">{{ t('large') }}</option></select></label>
            <label>{{ t('rowSpacing') }}<select v-model="spacing"><option value="compact">{{ t('compact') }}</option><option value="relaxed">{{ t('relaxed') }}</option></select></label>
          </div>
          <div class="notebook-actions"><span>{{ t('order') }}:</span><button :class="{ selected: !shuffled }" @click="shuffled = false">{{ t('ordered') }}</button><button :class="{ selected: shuffled }" @click="shuffleWords">{{ shuffled ? t('shuffle') : t('random') }}</button></div>
          <p class="hint">{{ t('notebookNote') }} {{ t('mixedSourcesNote') }} {{ t('unclassifiedNote') }} <template v-if="notebookLanguage === 'ko'">{{ t('koreanMeaningNote') }}</template></p>
          <button class="secondary" :disabled="busy || !notebookWords.length" @click="studyNotebook">{{ t('notebookStudy') }}</button><p class="hint">{{ t('notebookStudyNote') }}</p>
          <div class="notebook-paper card">
            <div class="notebook-heading"><strong>{{ languageLabel(notebookLanguage) }}</strong><span>{{ t('notebookCount') }} {{ notebookWords.length }}</span></div>
            <p v-if="!notebookWords.length" class="muted">{{ t('empty') }}</p>
            <div v-else class="notebook-grid" :data-size="notebookSize" :data-spacing="spacing">
              <div v-for="word in notebookWords.slice(0, notebookLimit)" :key="word.id" class="notebook-entry">
                <button class="notebook-word" :aria-label="`${word.term}: ${t('detail')}`" @click="openDetail(word)">
                  <span v-if="displayMode !== 'meaning'"><strong :lang="word.language">{{ word.term }}</strong><small v-if="word.reading">{{ word.reading }}</small></span>
                  <span v-if="displayMode !== 'word'">{{ word.meaning }}</span>
                </button>
                <span v-if="word.pronunciationIPA && displayMode !== 'meaning'" class="word-ipa">{{ word.pronunciationIPA }}</span><button class="row-sound" :aria-label="`${word.term}: ${t('listen')}`" @click="speak(word)">◖))</button>
                <div class="quick-marks"><button :aria-label="`${word.term}: ${t('markKnown')}`" :aria-pressed="state.records[word.id]?.mastery === 'known'" :disabled="busy" @click="markNotebook(word, true)">✓</button><button :aria-label="`${word.term}: ${t('markAgain')}`" :aria-pressed="state.records[word.id]?.mastery === 'again'" :disabled="busy" @click="markNotebook(word, false)">↻</button></div>
              </div>
              <button v-if="notebookWords.length > notebookLimit" class="secondary more-words" @click="notebookLimit += 80">{{ t('showMore') }}</button>
            </div>
          </div>
          <p v-if="speechError" class="alert" role="alert">{{ t('speechError') }}</p>
        </section>
      </template>
    </main>
    <dialog v-if="detailOpen && selected" ref="detailDialog" class="detail-dialog" aria-modal="true" aria-labelledby="detail-title" @close="closeDetail" @cancel.prevent="closeDetail">
        <section>
          <button class="detail-close" autofocus @click="closeDetail">{{ t('close') }} ×</button>
          <div class="card details"><div class="section-heading"><span class="eyebrow">{{ languageLabel(selected.language) }}</span><button class="star" :aria-label="t('favorite')" :aria-pressed="!!state.records[selected.id]?.favorite" @click="toggleFavorite(selected)">{{ state.records[selected.id]?.favorite ? '★' : '☆' }}</button></div>
            <h1 id="detail-title" :lang="selected.language">{{ selected.term }}</h1><p>{{ selected.reading }} <span class="muted">{{ selected.pronunciation }}</span></p><button class="sound" @click="speak(selected)">◖)) {{ t('listen') }}</button>
            <p v-if="selected.pronunciationIPA">{{ t('pronunciationIpa') }}: {{ selected.pronunciationIPA }}</p>
            <h2>{{ selected.meaning }}</h2><p class="muted"><template v-if="selected.meaningLanguage === 'en'">{{ t('englishMeaning') }} · </template><template v-if="selected.partOfSpeech">{{ selected.partOfSpeech }} · </template>{{ t(selected.difficulty) }} · {{ t(selected.topic as TranslationKey) }}</p>
            <div v-if="selected.senses?.length" class="related"><strong>{{ t('meaningDetails') }}</strong>
              <div v-for="(sense, index) in selected.senses" :key="index" class="sense"><p><strong>{{ index + 1 }}. {{ sense.meaning }}</strong> · {{ sense.partOfSpeech }}</p>
                <p v-if="sense.explanation">{{ sense.explanation }}</p>
                <p v-if="sense.synonyms?.length">{{ t('synonyms') }}: {{ sense.synonyms.map(item => item.term + (item.note ? ` (${item.note})` : '')).join(', ') }}</p>
                <p v-if="sense.antonyms?.length">{{ t('antonyms') }}: {{ sense.antonyms.map(item => item.term + (item.note ? ` (${item.note})` : '')).join(', ') }}</p>
                <p v-if="sense.expressions?.length">{{ t('relatedExpressions') }}: {{ sense.expressions.map(item => item.term + (item.note ? ` (${item.note})` : '')).join(', ') }}</p>
                <div v-for="example in sense.examples" :key="example.text"><p>{{ example.text }}</p><p class="muted">{{ example.translation }}</p></div>
              </div><p class="hint">{{ t('relatedNote') }}</p>
            </div>
            <div v-else-if="selected.additionalMeanings?.length || selected.synonyms?.length" class="related">
              <p v-if="selected.additionalMeanings?.length"><strong>{{ t('moreMeanings') }}</strong> · {{ selected.additionalMeanings.join(' / ') }}</p>
              <p v-if="selected.synonyms?.length"><strong>{{ t('synonyms') }}</strong> · {{ selected.synonyms.join(' / ') }}</p>
              <p class="hint">{{ t('relatedNote') }}</p>
            </div>
            <div v-if="selected.example" class="example"><strong>{{ t('example') }}</strong><p>{{ selected.example }}</p><p class="muted">{{ selected.exampleTranslation }}</p></div>
            <p>{{ state.records[selected.id]?.attempts ? t('learned') : t('notStudied') }} · {{ t('attempts') }} {{ state.records[selected.id]?.attempts || 0 }}</p>
            <p>{{ t('status') }}: {{ state.records[selected.id]?.mastery === 'known' ? t('known') : state.records[selected.id]?.mastery === 'again' ? t('needsReview') : state.records[selected.id]?.attempts ? t('learned') : t('notStudied') }} · {{ t('nextReview') }}: {{ state.records[selected.id]?.nextReview || t('notScheduled') }}</p>
            <p class="hint">
              {{ wikidataSourceUrl(selected) ? t('wikidataNote') : (selected.source === curatedEnglishSource || selected.source === openEnglishSource || selected.source === wiktionaryEnglishSource || selected.source === additionalEnglishSource) ? t('curatedEnglishNote') : t('disclaimer') }} <br>
              <a v-if="wikidataSourceUrl(selected)" :href="wikidataSourceUrl(selected)" target="_blank" rel="noopener noreferrer">{{ selected.source }}</a>
              <template v-else-if="selected.source === curatedEnglishSource || selected.source === openEnglishSource || selected.source === wiktionaryEnglishSource || selected.source === additionalEnglishSource">
                <template v-if="selected.source === wiktionaryEnglishSource || selected.source === additionalEnglishSource"><a :href="`https://en.wiktionary.org/wiki/${encodeURIComponent(selected.term)}`" target="_blank" rel="noopener noreferrer">Wiktionary contributors</a> · <a href="https://kaikki.org/dictionary/" target="_blank" rel="noopener noreferrer">kaikki.org</a> · <a href="https://github.com/tinyrack-net/open-dictionary" target="_blank" rel="noopener noreferrer">Open Dictionary</a> · </template>
                <template v-if="selected.source === openEnglishSource || selected.source === wiktionaryEnglishSource || selected.source === additionalEnglishSource"><a href="https://github.com/jhseo1211/open-english-korean-dict/tree/92cbfe63deee1ccead2c42677027d8b4a305b2c7" target="_blank" rel="noopener noreferrer">Open English-Korean Dictionary (LexiSnap)</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a> · <a href="https://github.com/jhseo1211/open-english-korean-dict/blob/92cbfe63deee1ccead2c42677027d8b4a305b2c7/CREDITS.md" target="_blank" rel="noopener noreferrer">CREDITS</a> · </template>
                <template v-if="selected.source === curatedEnglishSource || selected.source === openEnglishSource"><a href="https://github.com/mhagiwara/cc-kedict/tree/625a7556e7579d415727358d5b6e873aa5a50338" target="_blank" rel="noopener noreferrer">CC-KEDICT (Masato Hagiwara, Wiktionary contributors)</a> ·
                <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a> · </template>
                <a href="https://github.com/X-Trivle/LexiCore/tree/47460d26346380cc2bfcd399699cad6c391d8412" target="_blank" rel="noopener noreferrer">LexiCore-5000 (LexiCore maintainers)</a> ·
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a> ·
                <a href="https://github.com/X-Trivle/LexiCore/blob/47460d26346380cc2bfcd399699cad6c391d8412/NOTICE.md" target="_blank" rel="noopener noreferrer">NOTICE</a>
              </template><template v-else>{{ selected.source }}</template> ·
              <a v-if="translationSourceUrl(selected)" :href="translationSourceUrl(selected)" target="_blank" rel="noopener noreferrer">{{ t('translationSource') }}</a><template v-if="translationSourceUrl(selected)"> · </template>{{ selected.sourceVerification === 'verified' ? t('sourceVerified') : t('sourceUnverified') }} · {{ selected.reviewStatus }} · v{{ selected.version }}
            </p>
            <form class="notes-form" @submit.prevent="saveNotes(selected)">
              <h2>{{ t('myNotes') }}</h2><p class="hint">{{ t('notesIntro') }}</p>
              <label>{{ t('noteMeanings') }}<textarea v-model="noteDraft.meanings" rows="2" @input="notesSaved = false"></textarea></label>
              <label>{{ t('noteSynonyms') }}<textarea v-model="noteDraft.synonyms" rows="2" @input="notesSaved = false"></textarea></label>
              <label>{{ t('noteContext') }}<textarea v-model="noteDraft.context" rows="3" @input="notesSaved = false"></textarea></label>
              <label>{{ t('noteParaphrase') }}<textarea v-model="noteDraft.paraphrase" rows="2" @input="notesSaved = false"></textarea></label>
              <p class="hint">{{ t('rightsNote') }}</p><button class="secondary" type="submit">{{ t('saveNotes') }}</button><span v-if="notesSaved" class="success" role="status">{{ t('notesSaved') }}</span>
            </form>
          </div><p v-if="speechError" class="alert" role="alert">{{ t('speechError') }}</p>
        </section>
    </dialog>
    <AdSlot />
    <footer>{{ t(firebaseConfigured ? 'privacyFirebase' : 'privacy') }}</footer>
  </div>
</template>
