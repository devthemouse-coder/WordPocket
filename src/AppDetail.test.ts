// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'

vi.mock('./firebaseConfig', () => ({ firebaseConfig: () => undefined, googleSubject: () => '', firebaseErrorCode: () => undefined }))
vi.mock('./data', () => ({
  additionalEnglishSource: 'additional', curatedEnglishSource: 'curated', openEnglishSource: 'open', wiktionaryEnglishSource: 'wiktionary',
  words: [{ id: 'seed-1', language: 'en', term: 'apple', reading: '', pronunciation: '', pronunciationIPA: '/ˈæpəl/', meaning: '사과', partOfSpeech: 'noun', example: '', exampleTranslation: '', difficulty: 'beginner', topic: 'food', source: 'test', reviewStatus: 'unreviewed', version: 1 }],
  loadLanguage: async () => []
}))

describe('word detail modal', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    const values = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear()
    } })
    window.location.hash = '#/notebook'
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  })

  it('keeps the notebook in place and restores focus and scrolling on close', async () => {
    const wrapper = mount(App, { attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find('.notebook-word').exists()).toBe(true))
    const trigger = wrapper.get('.notebook-word')
    ;(trigger.element as HTMLElement).focus()
    expect(wrapper.get('.notebook-entry .word-ipa').text()).toBe('/ˈæpəl/')
    await trigger.trigger('click')
    await vi.waitFor(() => expect(wrapper.get('dialog').attributes('open')).toBeDefined())
    expect(window.location.hash).toBe('#/notebook')
    expect(document.body.style.overflow).toBe('hidden')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })

  it('opens a direct detail link and closes back to the word list', async () => {
    window.location.hash = '#/word/seed-1'
    const wrapper = mount(App, { attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find('dialog[open]').exists()).toBe(true))
    await wrapper.get('.detail-close').trigger('click')
    expect(window.location.hash).toBe('#/words')
    wrapper.unmount()
  })
})
