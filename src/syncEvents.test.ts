import { describe, expect, it } from 'vitest'
import { createSyncEvent, exportArchive, exportEvent, findHeads, mergeHeads, parseArchive, parseEvent, unionEvents } from './syncEvents'
import { newState } from './study'
import type { SyncEvent } from './syncEvents'
import type { State, Word } from './types'

const deviceId = 'c0a80123-4567-489a-8abc-0123456789ab'
const otherDeviceId = 'c0a80123-4567-489a-8abc-0123456789ac'

function event(id: string, parents: string[] = []): SyncEvent {
  return {
    format: 'wordpocket-sync-event',
    version: 1,
    id,
    deviceId,
    parents,
    createdAt: '2026-01-01T00:00:00.000Z',
    state: newState()
  }
}

function fork(base: State, left: State, right: State): SyncEvent[] {
  const root = createSyncEvent(base, deviceId)
  return [root, createSyncEvent(left, deviceId, [root.id]), createSyncEvent(right, otherDeviceId, [root.id])]
}
function record(attempts: number, remembered: number) {
  return { attempts, remembered, lastStudied: '2026-01-01', favorite: false }
}
function word(id: string): Word {
  return {
    id, language: 'en', term: id, reading: '', pronunciation: '', meaning: '',
    partOfSpeech: '', example: '', exampleTranslation: '', difficulty: 'unspecified',
    topic: '', source: 'personal', reviewStatus: 'unverified', version: 1
  }
}

describe('sync events', () => {
  it('creates immutable validated snapshots and round trips event and archive files', () => {
    const state = newState()
    state.settings.purpose = 'exam'
    const snapshot = createSyncEvent(state, deviceId)
    state.settings.purpose = 'business'
    expect(snapshot.state.settings.purpose).toBe('exam')
    expect(Object.isFrozen(snapshot.state)).toBe(true)
    expect(parseEvent(exportEvent(snapshot))).toEqual(snapshot)
    expect(parseArchive(exportArchive([snapshot]))).toEqual([snapshot])
  })

  it('preserves Korean plans and existing word records in sync snapshots', () => {
    const state = newState()
    state.settings.language = 'ko'
    state.records['seed-6'] = { attempts: 1, remembered: 1, lastStudied: '2026-01-01', favorite: true }
    state.plans['2026-01-01:ko'] = { date: '2026-01-01', language: 'ko', assigned: ['wd-L269907'], queue: ['wd-L269907'], completed: [] }
    const snapshot = createSyncEvent(state, deviceId)
    expect(parseEvent(exportEvent(snapshot)).state).toEqual(state)
  })

  it('unions identical IDs once and rejects changed content under an existing ID', () => {
    const first = event('c0a80123-4567-489a-8abc-0123456789a1')
    const same = { ...first, state: { ...first.state } }
    expect(unionEvents([first], [same])).toHaveLength(1)
    expect(() => unionEvents([first], [{ ...first, deviceId: otherDeviceId }])).toThrow(/Conflicting/)
  })

  it('returns concurrent heads in deterministic order', () => {
    const root = event('c0a80123-4567-489a-8abc-0123456789a1')
    const left = event('c0a80123-4567-489a-8abc-0123456789a2', [root.id])
    const right = event('c0a80123-4567-489a-8abc-0123456789a3', [root.id])
    expect(findHeads([root, right, left]).map(item => item.id)).toEqual([left.id, right.id])
  })

  it('rejects missing parents and cycles in complete archives', () => {
    const child = event('c0a80123-4567-489a-8abc-0123456789a2', ['c0a80123-4567-489a-8abc-0123456789a1'])
    expect(() => findHeads([child])).toThrow(/Missing parent/)
    const first = event('c0a80123-4567-489a-8abc-0123456789a1', [child.id])
    expect(() => exportArchive([first, child])).toThrow(/cycle/i)
  })

  it('permits external parents in individual events but rejects unsupported schemas', () => {
    const child = event('c0a80123-4567-489a-8abc-0123456789a2', ['c0a80123-4567-489a-8abc-0123456789a1'])
    expect(parseEvent(exportEvent(child))).toEqual(child)
    expect(() => parseEvent('{')).toThrow()
    expect(() => parseEvent(JSON.stringify({ ...child, version: 2 }))).toThrow()
    expect(() => parseArchive(JSON.stringify({ format: 'wordpocket-sync-archive', version: 2, events: [] }))).toThrow()
    expect(() => parseEvent(JSON.stringify({ ...child, parents: [child.parents[0], child.parents[0]] }))).toThrow()
  })

  it('merges independent learning, plans and dates deterministically, including duplicate events', () => {
    const base = newState(), left = newState(), right = newState()
    left.records.a = record(1, 1)
    right.records.b = record(2, 1)
    left.studyDates = ['2026-01-01']
    right.studyDates = ['2026-01-02']
    left.plans['2026-01-01:en'] = { date: '2026-01-01', language: 'en', assigned: ['a'], queue: [], completed: ['a'] }
    right.plans['2026-01-02:en'] = { date: '2026-01-02', language: 'en', assigned: ['b'], queue: ['b'], completed: [] }
    const events = fork(base, left, right)
    const merged = mergeHeads([...events, events[1]])!
    expect(merged.state.records).toEqual({ a: left.records.a, b: right.records.b })
    expect(merged.state.plans).toEqual({ ...left.plans, ...right.plans })
    expect(merged.state.studyDates).toEqual(['2026-01-01', '2026-01-02'])
    expect(mergeHeads([...events].reverse())).toEqual(merged)
  })

  it('adds only counter deltas from the common ancestor and never repeats them', () => {
    const base = newState()
    base.records.a = record(10, 5)
    const left = structuredClone(base), right = structuredClone(base)
    left.records.a = record(12, 6)
    right.records.a = record(13, 7)
    const events = fork(base, left, right)
    const merged = mergeHeads(events)!
    expect(merged.state.records.a).toEqual(record(15, 8))
    const mergeEvent = createSyncEvent(merged.state, deviceId, merged.parents)
    expect(mergeHeads([...events, mergeEvent, mergeEvent])).toBeNull()
    const parallelMerge = createSyncEvent(merged.state, otherDeviceId, merged.parents)
    const converged = mergeHeads([...events, mergeEvent, parallelMerge])!
    expect(converged.state.records.a).toEqual(record(15, 8))
  })

  it('keeps unsafe changes as conflicts, including deletes, resets and competing fields', () => {
    const base = newState()
    base.records.a = record(3, 2)
    base.records.a.notes = { meanings: 'base', synonyms: '', context: '', paraphrase: '' }
    const left = structuredClone(base), right = structuredClone(base)
    left.records.a.notes!.meanings = 'left'
    right.records.a.notes!.meanings = 'right'
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    right.records.a.notes!.meanings = 'base'
    right.records.a.favorite = true
    delete left.records.a
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    left.records.a = record(2, 1)
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    left.records.a = structuredClone(base.records.a)
    left.settings.language = 'ja'
    right.settings.language = 'ko'
    expect(mergeHeads(fork(base, left, right))).toBeNull()
  })

  it('rejects intermediate deletions, unrelated roots, and ambiguous common ancestors', () => {
    const base = newState()
    base.records.a = record(1, 1)
    const root = createSyncEvent(base, deviceId)
    const deleted = newState()
    const middle = createSyncEvent(deleted, deviceId, [root.id])
    const restored = createSyncEvent(base, deviceId, [middle.id])
    const other = createSyncEvent(base, otherDeviceId, [root.id])
    expect(mergeHeads([root, middle, restored, other])).toBeNull()
    expect(mergeHeads([root, createSyncEvent(base, otherDeviceId)])).toBeNull()
    const x = createSyncEvent(base, deviceId, [root.id]), y = createSyncEvent(base, otherDeviceId, [root.id])
    const a = createSyncEvent(base, deviceId, [x.id, y.id])
    const changed = structuredClone(base)
    changed.settings.language = 'ja'
    const b = createSyncEvent(changed, otherDeviceId, [x.id, y.id])
    expect(mergeHeads([root, x, y, a, b])).toBeNull()
  })

  it('unions independent custom words but rejects edits or deletions of the same word', () => {
    const base = newState()
    base.customWords = [word('original')]
    const left = structuredClone(base), right = structuredClone(base)
    left.customWords.push(word('left'))
    right.customWords.push(word('right'))
    const merged = mergeHeads(fork(base, left, right))!
    expect(merged.state.customWords.map(item => item.id)).toEqual(['original', 'left', 'right'])
    left.customWords[0].meaning = 'left'
    right.customWords[0].meaning = 'right'
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    left.customWords = [word('left')]
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    left.customWords = [word('original'), word('original')]
    expect(mergeHeads(fork(base, left, right))).toBeNull()
  })

  it('does not choose between incompatible plans or concurrent study metadata', () => {
    const base = newState(), left = newState(), right = newState()
    left.plans['2026-01-01:en'] = { date: '2026-01-01', language: 'en', assigned: ['a'], queue: ['a'], completed: [] }
    right.plans['2026-01-01:en'] = { date: '2026-01-01', language: 'en', assigned: ['b'], queue: ['b'], completed: [] }
    expect(mergeHeads(fork(base, left, right))).toBeNull()
    left.plans = {}; right.plans = {}
    left.records.a = { ...record(1, 1), mastery: 'known' }
    right.records.a = { ...record(1, 0), mastery: 'again' }
    expect(mergeHeads(fork(base, left, right))).toBeNull()
  })
})
