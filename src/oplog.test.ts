import { describe, expect, it } from 'vitest'
import { operationsBetween, replayOperations, unionOperations, type Operation, type OperationEvent } from './oplog'
import { answer, newState } from './study'

const baseline = '00000000-0000-4000-8000-000000000001'
const device = '00000000-0000-4000-8000-000000000002'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const event = (n: number, operations: Operation[], parents: string[] = []): OperationEvent => ({
  format: 'wordpocket-operation', version: 1, id: id(n), deviceId: device, baselineId: baseline, parents, operations
})

describe('operation history', () => {
  it('deduplicates study actions and combines independent concurrent increments', () => {
    const first = event(3, [{ type: 'study', wordId: 'a', attempts: 1, remembered: 1 }])
    const second = event(4, [{ type: 'study', wordId: 'a', attempts: 2, remembered: 1 }])
    const state = replayOperations(baseline, newState(), [second, first, first]).state!
    expect(state.records.a).toEqual({ attempts: 3, remembered: 2, lastStudied: '', favorite: false })
    expect(replayOperations(baseline, newState(), [first, second]).state).toEqual(state)
  })

  it('preserves conflicts for concurrent edits and deletions but permits ordered edits', () => {
    const first = event(3, [{ type: 'recordField', wordId: 'a', field: 'favorite', value: true }])
    const deletion = event(4, [{ type: 'deleteRecord', wordId: 'a' }])
    expect(replayOperations(baseline, newState(), [first, deletion])).toEqual({ conflicts: [id(3), id(4)] })
    expect(replayOperations(baseline, newState(), [first, { ...deletion, parents: [first.id] }]).state!.records).toEqual({})
  })

  it('refuses missing parents, cycles, mismatched baselines and altered duplicate IDs', () => {
    const first = event(3, [{ type: 'setting', field: 'language', value: 'ko' }], [id(4)])
    expect(() => replayOperations(baseline, newState(), [first])).toThrow(/Missing/)
    const second = event(4, [{ type: 'setting', field: 'language', value: 'ja' }], [id(3)])
    expect(() => replayOperations(baseline, newState(), [first, second])).toThrow(/cycle/)
    expect(() => replayOperations(id(9), newState(), [event(3, [{ type: 'deletePurpose' }])])).toThrow(/baseline/)
    expect(() => unionOperations([first], [{ ...first, deviceId: id(8) }])).toThrow(/Conflicting/)
  })

  it('validates resulting state and study increments', () => {
    expect(() => replayOperations(baseline, newState(), [event(3, [{ type: 'setting', field: 'dailyGoal', value: -1 }])])).toThrow()
    expect(() => replayOperations(baseline, newState(), [event(3, [{ type: 'study', wordId: 'a', attempts: 1, remembered: 2 }])])).toThrow()
    expect(() => replayOperations(baseline, newState(), [event(3, [{ type: 'word', wordId: 'x', value: { id: 'other' } }])])).toThrow(/Word ID/)
  })

  it('keeps concurrent changes to the same field unresolved and accepts identical writes', () => {
    const first = event(3, [{ type: 'setting', field: 'language', value: 'ko' }])
    const same = event(4, [{ type: 'setting', field: 'language', value: 'ko' }])
    const other = event(5, [{ type: 'setting', field: 'language', value: 'ja' }])
    expect(replayOperations(baseline, newState(), [first, same]).state!.settings.language).toBe('ko')
    expect(replayOperations(baseline, newState(), [first, other]).conflicts).toEqual([id(3), id(5)])
  })

  it('derives and replays a complete study transition without changing its source', () => {
    const before = newState()
    before.plans['2026-01-01:en'] = { date: '2026-01-01', language: 'en', assigned: ['a'], queue: ['a'], completed: [] }
    const after = structuredClone(before)
    answer(after, after.plans['2026-01-01:en'], true)
    const changes = operationsBetween(before, after)
    expect(changes.some(item => item.type === 'study')).toBe(true)
    expect(replayOperations(baseline, before, [event(3, changes)]).state).toEqual(after)
    expect(before.records).toEqual({})
  })

  it('expresses resets as tombstones and rejects unsupported changes', () => {
    const before = newState()
    before.records.a = { attempts: 2, remembered: 1, lastStudied: '2026-01-01', favorite: false }
    const after = structuredClone(before)
    after.records.a.attempts = 0
    after.records.a.remembered = 0
    const changes = operationsBetween(before, after)
    expect(changes[0]).toEqual({ type: 'deleteRecord', wordId: 'a' })
    expect(replayOperations(baseline, before, [event(3, changes)]).state).toEqual(after)
    const changed = { ...after, extra: true }
    expect(() => operationsBetween(after, changed)).toThrow(/Unsupported/)
  })
})
