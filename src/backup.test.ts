import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { backupFilename, exportBackup, parseBackup } from './backup'
import { hasRestorePoint, loadState, restoreState, saveState, undoRestore } from './storage'
import { newState } from './study'

describe('local backup', () => {
  it('names backups with local time and mode without exposing the full account id', () => {
    const time = new Date(2026, 4, 6, 7, 8, 9, 123)
    expect(backupFilename('local', undefined, time)).toBe('wordpocket-local-2026-05-06_07-08-09-123.json')
    expect(backupFilename('account', '123456789012345', time)).toBe('wordpocket-account-012345-2026-05-06_07-08-09-123.json')
  })
  it('round trips a legacy state without optional fields', () => {
    const state = newState()
    delete state.settings.purpose
    state.records['seed-1'] = { attempts: 2, remembered: 1, lastStudied: '2026-01-01', favorite: true }
    expect(parseBackup(exportBackup(state))).toEqual(state)
  })
  it('round trips Korean settings and plans without changing older records', () => {
    const state = newState()
    state.settings.language = 'ko'
    state.records['seed-1'] = { attempts: 2, remembered: 1, lastStudied: '2026-01-01', favorite: true }
    state.plans['2026-01-01:ko'] = { date: '2026-01-01', language: 'ko', assigned: ['wd-L123'], queue: ['wd-L123'], completed: [] }
    expect(parseBackup(exportBackup(state))).toEqual(state)
  })
  it('rejects invalid, newer and inconsistent backups', () => {
    const state = newState()
    const data = JSON.parse(exportBackup(state))
    data.state.version = 2
    expect(() => parseBackup(JSON.stringify(data))).toThrow()
    data.state.version = 1
    data.state.settings.dailyGoal = 'many'
    expect(() => parseBackup(JSON.stringify(data))).toThrow()
    data.state.settings.dailyGoal = 10
    data.state.plans['2026-01-01:en'] = { date: '2026-01-01', language: 'en', assigned: ['seed-1'], queue: [], completed: [] }
    expect(() => parseBackup(JSON.stringify(data))).toThrow()
    expect(() => parseBackup('{')).toThrow()
  })
  it('restores atomically and can recover the immediately previous state', async () => {
    const old = newState(), next = newState()
    old.records['seed-1'] = { attempts: 1, remembered: 1, lastStudied: '2026-01-01', favorite: true }
    next.settings.language = 'ja'
    await saveState(old)
    await restoreState(next, old)
    expect(await hasRestorePoint()).toBe(true)
    expect(await loadState()).toEqual(next)
    expect(await undoRestore()).toEqual(old)
    expect(await loadState()).toEqual(old)
    expect(await hasRestorePoint()).toBe(false)
  })
})
