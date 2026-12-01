import { describe, expect, it } from 'vitest'
import { replayOperations, unionOperations, type Operation, type OperationEvent } from './oplog'
import { newState } from './study'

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
})
