<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import AdSlot from './AdSlot.vue'
import { words as seedWords } from './data'
import { translate, type TranslationKey } from './i18n'
import { loadState, saveState } from './storage'
import { parseRoute, routeHash, type Page, type Purpose, type Route, type WordFilter } from './navigation'
import { answer, createPlan, localDate, markFromNotebook, newState, planKey, streak } from './study'
import type { Difficulty, Language, PersonalNotes, Settings, State, Word } from './types'

const state = ref<State>(newState())
const draft = ref<Settings>({ ...state.value.settings })
const page = ref<Page>('home')
const selected = ref<Word>()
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
const storageError = ref(false)
const busy = ref(false)
const speechError = ref(false)
const notice = ref(false)
const notesSaved = ref(false)
const noteDraft = ref<PersonalNotes>({ meanings: '', synonyms: '', context: '', paraphrase: '' })
const date = ref(localDate())
const t = (key: TranslationKey) => translate(state.value.settings.uiLanguage, key)
const allWords = computed(() => [...seedWords, ...state.value.customWords])
const key = computed(() => planKey(date.value, state.value.settings.language))
const plan = computed(() => state.value.plans[key.value])
const preview = computed(() => plan.value ?? createPlan(state.value, allWords.value, date.value))
const current = computed(() => allWords.value.find(w => w.id === plan.value?.queue[0]))
const listedWords = computed(() => allWords.value.filter(w => w.language === state.value.settings.language &&
  (filter.value === 'all' || (filter.value === 'favorite' ? state.value.records[w.id]?.favorite : state.value.records[w.id]?.attempts))))
const notebookWords = computed(() => {
  const result = allWords.value.filter(w => w.language === notebookLanguage.value &&
    (purpose.value === 'all' || w.purposes?.includes(purpose.value)) &&
    (notebookDifficulty.value === 'all' || w.difficulty === notebookDifficulty.value) &&
    (notebookTopic.value === 'all' || w.topic === notebookTopic.value))
  return shuffled.value ? result.sort((a, b) => (shuffleRanks.value[a.id] ?? 0) - (shuffleRanks.value[b.id] ?? 0)) : result
})
const topics = ['food', 'school', 'people', 'feelings', 'daily', 'nature'] as const
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

async function load() {
  loading.value = true
  try {
    const stored = await loadState()
    if (stored) {
      if (stored.version !== 1 || !stored.settings || !stored.records || !stored.plans || !Array.isArray(stored.studyDates) || !Array.isArray(stored.customWords)) throw new Error('Unsupported or invalid saved data')
      state.value = stored
    }
    draft.value = { ...newState().settings, ...state.value.settings }
    storageError.value = false
  } catch (error) { console.error('Loading study data failed:', error); storageError.value = true }
  finally { loading.value = false }
}
async function commit(change: (next: State) => void): Promise<boolean> {
  if (storageError.value || busy.value) return false
  busy.value = true
  const next = clone(state.value)
  change(next)
  try {
    await saveState(next)
    state.value = next
    return true
  } catch (error) { console.error('Saving study data failed:', error); storageError.value = true; return false }
  finally { busy.value = false }
}
async function applyRoute() {
  const hash = location.hash
  const route = parseRoute(location.hash)
  date.value = localDate()
  notice.value = false
  speechError.value = false
  if (route.page === 'settings') draft.value = { ...newState().settings, ...state.value.settings }
  if (route.page === 'words') filter.value = route.filter ?? 'all'
  if (route.page === 'notebook') {
    purpose.value = route.purpose ?? 'all'
    notebookLanguage.value = route.language ?? state.value.settings.language
    notebookDifficulty.value = route.difficulty ?? 'all'
    notebookTopic.value = route.topic ?? 'all'
  }
  if (route.page === 'detail') {
    selected.value = allWords.value.find(word => word.id === route.id)
    if (!selected.value) { history.replaceState(history.state, '', routeHash({ page: 'words' })); page.value = 'words'; return }
    noteDraft.value = { meanings: '', synonyms: '', context: '', paraphrase: '', ...state.value.records[selected.value.id]?.notes }
    notesSaved.value = false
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
function openDetail(word: Word) { navigate({ page: 'detail', id: word.id }) }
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
    utterance.lang = word.speechLanguage ?? (word.language === 'en' ? 'en-US' : 'ja-JP')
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
onMounted(async () => {
  await load()
  if (!location.hash) history.replaceState({ wordpocketPrevious: false }, '', '#/home')
  await applyRoute()
  window.addEventListener('popstate', applyRoute)
})
onUnmounted(() => window.removeEventListener('popstate', applyRoute))
</script>

<template>
  <div class="app" :data-theme="state.settings.theme" :data-font="state.settings.font" :data-size="state.settings.fontSize">
    <header class="topbar">
      <div class="top-inner">
        <button class="brand" @click="go('home')" aria-label="WordPocket home"><span class="brand-icon">W</span><span>WordPocket<small>{{ t('tagline') }}</small></span></button>
        <nav :aria-label="t('home')">
          <button :class="{ active: page === 'home' }" @click="go('home')">{{ t('home') }}</button>
          <button :class="{ active: page === 'words' || page === 'detail' }" @click="go('words')">{{ t('words') }}</button>
          <button :class="{ active: page === 'notebook' }" @click="go('notebook')">{{ t('notebook') }}</button>
          <button :class="{ active: page === 'settings' }" @click="go('settings')">{{ t('settings') }}</button>
        </nav>
      </div>
    </header>
    <main>
      <div v-if="loading" class="message">{{ t('loading') }}</div>
      <div v-else-if="storageError" class="alert" role="alert">
        {{ t('storageError') }} <button class="text-button" @click="load">{{ t('retry') }}</button>
      </div>
      <template v-else>
        <section v-if="page === 'home'" class="home">
          <div class="hero"><span class="eyebrow">YOUR LITTLE WORD NOTEBOOK</span><h1>{{ t('greeting') }}</h1><p>{{ t('intro') }}</p><span class="date">{{ date }}</span></div>
          <div class="dashboard card">
            <div class="section-heading"><div><span class="eyebrow">{{ state.settings.language === 'en' ? 'ENGLISH' : '日本語' }}</span><h2>{{ t('today') }}</h2></div><span class="pill">{{ preview.assigned.length }} {{ t('cards') }}</span></div>
            <div class="progress-label"><span>{{ t('progress') }}</span><strong>{{ preview.completed.length }} / {{ preview.assigned.length }}</strong></div>
            <div class="progress-track"><div :style="{ width: `${preview.assigned.length ? preview.completed.length / preview.assigned.length * 100 : 0}%` }"></div></div>
            <div class="stats"><div><strong>{{ state.settings.dailyGoal }}</strong><span>{{ t('goal') }}</span></div><div><strong>{{ preview.assigned.length - preview.completed.length }}</strong><span>{{ t('remaining') }}</span></div><div><strong>{{ streak(state.studyDates) }}<small> {{ t('days') }}</small></strong><span>{{ t('streak') }}</span></div></div>
            <button class="primary wide" @click="startStudy">{{ plan ? t('resume') : t('start') }} <span>→</span></button>
            <button class="secondary wide" @click="showReview">{{ t('review') }}</button>
            <button class="notebook-link wide" @click="go('notebook')">{{ t('notebookAction') }} →</button>
          </div>
          <p class="privacy">✳ {{ t('privacy') }}</p>
        </section>
        <section v-else-if="page === 'settings'" class="narrow">
          <span class="eyebrow">MAKE IT YOURS</span><h1>{{ t('setup') }}</h1><p class="muted">{{ t('setupDesc') }}</p>
          <form class="card form" @submit.prevent="saveSettings">
            <label>{{ t('uiLanguage') }}<select v-model="draft.uiLanguage"><option value="ko">한국어</option><option value="en">English</option><option value="ja">日本語</option></select></label>
            <label>{{ t('learningLanguage') }}<select v-model="draft.language"><option value="en">English</option><option value="ja">日本語</option></select></label>
            <label>{{ t('purpose') }}<select v-model="draft.purpose"><option value="all">{{ t('all') }}</option><option value="exam">{{ t('exam') }}</option><option value="conversation">{{ t('conversation') }}</option><option value="business">{{ t('business') }}</option></select></label>
            <div class="form-row"><label>{{ t('dailyGoal') }}<input v-model.number="draft.dailyGoal" type="number" min="1" max="30" required></label><label>{{ t('duration') }}<input v-model.number="draft.duration" type="number" min="1" max="365" required></label></div>
            <div class="form-row"><label>{{ t('difficulty') }}<select v-model="draft.difficulty"><option value="all">{{ t('all') }}</option><option value="beginner">{{ t('beginner') }}</option><option value="intermediate">{{ t('intermediate') }}</option></select></label>
              <label>{{ t('topic') }}<select v-model="draft.topic"><option value="all">{{ t('all') }}</option><option v-for="topic in topics" :key="topic" :value="topic">{{ t(topic) }}</option></select></label></div>
            <p class="hint">{{ t('planNote') }} {{ t('goalNote') }}</p>
            <h2>{{ t('appearance') }}</h2>
            <label>{{ t('theme') }}<select v-model="draft.theme"><option value="default">{{ t('default') }}</option><option value="dark">{{ t('dark') }}</option><option value="comfortable">{{ t('comfortable') }}</option></select></label>
            <label>{{ t('font') }}<select v-model="draft.font"><option value="system">{{ t('system') }}</option><option value="noto-kr">Noto Sans KR</option><option value="pretendard">Pretendard</option><option value="noto-jp">Noto Sans JP</option></select></label>
            <label>{{ t('fontSize') }}<select v-model="draft.fontSize"><option value="small">{{ t('small') }}</option><option value="medium">{{ t('medium') }}</option><option value="large">{{ t('large') }}</option></select></label>
            <button class="primary wide" type="submit">{{ t('save') }}</button><p v-if="notice" role="status" class="success">{{ t('saved') }}</p>
          </form>
        </section>
        <section v-else-if="page === 'study'" class="narrow">
          <button class="back" @click="goBack('home')">← {{ t('back') }}</button>
          <div class="section-heading"><div><span class="eyebrow">STUDY TIME</span><h1>{{ t('today') }}</h1></div><span class="pill">{{ plan?.completed.length }} / {{ plan?.assigned.length }}</span></div>
          <div v-if="current" class="flashcard card">
            <div class="flash-top"><span>{{ current.language === 'en' ? 'ENGLISH' : '日本語' }}</span><button class="star" :aria-label="t('favorite')" :aria-pressed="!!state.records[current.id]?.favorite" @click="toggleFavorite(current)">{{ state.records[current.id]?.favorite ? '★' : '☆' }}</button></div>
            <div class="word-main"><h2 :lang="current.language">{{ current.term }}</h2><p v-if="current.reading">{{ current.reading }}</p><p class="muted">{{ current.pronunciation }}</p><button class="sound" @click="speak(current)">◖)) {{ t('listen') }}</button></div>
            <button class="reveal" @click="revealed = !revealed">{{ revealed ? t('hide') : t('show') }}</button>
            <div v-if="revealed" class="answer"><strong>{{ current.meaning }}</strong><span>{{ current.partOfSpeech }}</span><p>{{ current.example }}</p><p class="muted">{{ current.exampleTranslation }}</p></div>
            <button class="text-button" @click="openDetail(current)">{{ t('detail') }} →</button>
          </div>
          <p v-if="speechError" class="alert" role="alert">{{ t('speechError') }}</p>
          <div v-if="current" class="answer-buttons"><button class="secondary" :disabled="!revealed" @click="respond(false)">{{ t('again') }}</button><button class="primary" :disabled="!revealed" @click="respond(true)">{{ t('remembered') }}</button></div>
          <div v-else class="card completion"><div class="completion-icon">✓</div><h2>{{ plan?.assigned.length ? t('complete') : t('noWords') }}</h2><p v-if="plan?.assigned.length">{{ t('completeDesc') }}</p><button class="primary" @click="go('home')">{{ t('home') }}</button></div>
        </section>
        <section v-else-if="page === 'words'" class="narrow">
          <span class="eyebrow">MY WORDS</span><h1>{{ t('words') }}</h1>
          <div class="filters"><button :class="{ selected: filter === 'all' }" @click="setFilter('all')">{{ t('allWords') }}</button><button :class="{ selected: filter === 'favorite' }" @click="setFilter('favorite')">{{ t('favorites') }}</button><button :class="{ selected: filter === 'studied' }" @click="setFilter('studied')">{{ t('studied') }}</button></div>
          <div class="word-list card"><p v-if="!listedWords.length" class="muted">{{ t('empty') }}</p><button v-for="word in listedWords" :key="word.id" class="word-row" @click="openDetail(word)"><span><strong :lang="word.language">{{ word.term }}</strong><small>{{ word.reading || word.pronunciation }} · {{ word.meaning }}</small></span><span>{{ state.records[word.id]?.favorite ? '★' : '' }} ›</span></button></div>
        </section>
        <section v-else-if="page === 'notebook'" class="notebook">
          <span class="eyebrow">POCKET NOTEBOOK</span><h1>{{ t('notebook') }}</h1><p class="muted">{{ t('notebookIntro') }}</p>
          <div class="notebook-toolbar"><span>{{ t('purpose') }}</span><div class="filters">
            <button v-for="item in (['all', 'exam', 'conversation', 'business'] as const)" :key="item" :class="{ selected: purpose === item }" :aria-pressed="purpose === item" @click="setPurpose(item)">{{ t(item) }}</button>
          </div></div>
          <div class="notebook-options">
            <label>{{ t('learningLanguage') }}<select v-model="notebookLanguage" @change="updateNotebookFilters"><option value="en">English</option><option value="ja">日本語</option></select></label>
            <label>{{ t('difficulty') }}<select v-model="notebookDifficulty" @change="updateNotebookFilters"><option value="all">{{ t('all') }}</option><option value="beginner">{{ t('beginner') }}</option><option value="intermediate">{{ t('intermediate') }}</option></select></label>
            <label>{{ t('topic') }}<select v-model="notebookTopic" @change="updateNotebookFilters"><option value="all">{{ t('all') }}</option><option v-for="topic in topics" :key="topic" :value="topic">{{ t(topic) }}</option></select></label>
            <label>{{ t('display') }}<select v-model="displayMode"><option value="both">{{ t('showBoth') }}</option><option value="word">{{ t('wordOnly') }}</option><option value="meaning">{{ t('meaningOnly') }}</option></select></label>
            <label>{{ t('fontSize') }}<select v-model="notebookSize"><option value="small">{{ t('small') }}</option><option value="medium">{{ t('medium') }}</option><option value="large">{{ t('large') }}</option></select></label>
            <label>{{ t('rowSpacing') }}<select v-model="spacing"><option value="compact">{{ t('compact') }}</option><option value="relaxed">{{ t('relaxed') }}</option></select></label>
          </div>
          <div class="notebook-actions"><span>{{ t('order') }}:</span><button :class="{ selected: !shuffled }" @click="shuffled = false">{{ t('ordered') }}</button><button :class="{ selected: shuffled }" @click="shuffleWords">{{ shuffled ? t('shuffle') : t('random') }}</button></div>
          <p class="hint">{{ t('notebookNote') }} {{ t('disclaimer') }}</p>
          <button class="secondary" :disabled="busy || !notebookWords.length" @click="studyNotebook">{{ t('notebookStudy') }}</button><p class="hint">{{ t('notebookStudyNote') }}</p>
          <div class="notebook-paper card">
            <div class="notebook-heading"><strong>{{ notebookLanguage === 'en' ? 'ENGLISH' : '日本語' }}</strong><span>{{ t('notebookCount') }} {{ notebookWords.length }}</span></div>
            <p v-if="!notebookWords.length" class="muted">{{ t('empty') }}</p>
            <div v-else class="notebook-grid" :data-size="notebookSize" :data-spacing="spacing">
              <div v-for="word in notebookWords" :key="word.id" class="notebook-entry">
                <button class="notebook-word" :aria-label="`${word.term}: ${t('detail')}`" @click="openDetail(word)">
                  <span v-if="displayMode !== 'meaning'"><strong :lang="word.language">{{ word.term }}</strong><small v-if="word.reading">{{ word.reading }}</small></span>
                  <span v-if="displayMode !== 'word'">{{ word.meaning }}</span>
                </button>
                <div class="quick-marks"><button :aria-label="`${word.term}: ${t('markKnown')}`" :aria-pressed="state.records[word.id]?.mastery === 'known'" :disabled="busy" @click="markNotebook(word, true)">✓</button><button :aria-label="`${word.term}: ${t('markAgain')}`" :aria-pressed="state.records[word.id]?.mastery === 'again'" :disabled="busy" @click="markNotebook(word, false)">↻</button></div>
              </div>
            </div>
          </div>
        </section>
        <section v-else-if="page === 'detail' && selected" class="narrow">
          <button class="back" @click="goBack('words')">← {{ t('back') }}</button>
          <div class="card details"><div class="section-heading"><span class="eyebrow">{{ selected.language === 'en' ? 'ENGLISH' : '日本語' }}</span><button class="star" :aria-label="t('favorite')" :aria-pressed="!!state.records[selected.id]?.favorite" @click="toggleFavorite(selected)">{{ state.records[selected.id]?.favorite ? '★' : '☆' }}</button></div>
            <h1 :lang="selected.language">{{ selected.term }}</h1><p>{{ selected.reading }} <span class="muted">{{ selected.pronunciation }}</span></p><button class="sound" @click="speak(selected)">◖)) {{ t('listen') }}</button>
            <p v-if="selected.pronunciationIPA">{{ t('pronunciationIpa') }}: {{ selected.pronunciationIPA }}</p>
            <h2>{{ selected.meaning }}</h2><p class="muted">{{ selected.partOfSpeech }} · {{ t(selected.difficulty) }} · {{ t(selected.topic as TranslationKey) }}</p>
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
            <div class="example"><strong>{{ t('example') }}</strong><p>{{ selected.example }}</p><p class="muted">{{ selected.exampleTranslation }}</p></div>
            <p>{{ state.records[selected.id]?.attempts ? t('learned') : t('notStudied') }} · {{ t('attempts') }} {{ state.records[selected.id]?.attempts || 0 }}</p>
            <p>{{ t('status') }}: {{ state.records[selected.id]?.mastery === 'known' ? t('known') : state.records[selected.id]?.mastery === 'again' ? t('needsReview') : state.records[selected.id]?.attempts ? t('learned') : t('notStudied') }} · {{ t('nextReview') }}: {{ state.records[selected.id]?.nextReview || t('notScheduled') }}</p>
            <p class="hint">{{ t('disclaimer') }} <br>{{ selected.source }} · {{ selected.sourceVerification === 'verified' ? t('sourceVerified') : t('sourceUnverified') }} · {{ selected.reviewStatus }} · v{{ selected.version }}</p>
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
      </template>
    </main>
    <AdSlot />
    <footer>{{ t('privacy') }}</footer>
  </div>
</template>
