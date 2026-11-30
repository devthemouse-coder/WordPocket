import { describe, expect, it } from 'vitest'
import { createSyncEvent, exportArchive, exportEvent, findHeads, parseArchive, parseEvent, unionEvents } from './syncEvents'
import { newState } from './study'
import type { SyncEvent } from './syncEvents'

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
})
