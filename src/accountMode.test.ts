import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { loadCachedAccount, readModePreference, writeModePreference } from './accountMode'
import { loadState, saveAccount, saveState } from './storage'
import { createSyncEvent } from './syncEvents'
import { newState } from './study'

afterEach(() => vi.unstubAllGlobals())

it('remembers an explicit mode choice without storing account credentials', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  })
  expect(readModePreference()).toBeUndefined()
  writeModePreference('local')
  expect(readModePreference()).toBe('local')
  writeModePreference('account')
  expect([...values.values()]).toEqual(['account'])
})

it('restores only the verified account cache without changing local records', async () => {
  const subject = crypto.randomUUID()
  const local = newState()
  local.settings.language = 'ja'
  await saveState(local)
  const accountState = newState()
  accountState.settings.dailyGoal = 17
  const event = createSyncEvent(accountState, crypto.randomUUID())
  const account = { revision: crypto.randomUUID(), head: event.id, events: [event] }
  await saveAccount(subject, account)
  expect(await loadCachedAccount(subject)).toEqual({ account, state: accountState })
  expect(await loadCachedAccount(crypto.randomUUID())).toBeUndefined()
  expect(await loadState()).toEqual(local)
})

it('does not restore a conflicting account history as if it were settled', async () => {
  const subject = crypto.randomUUID()
  const first = createSyncEvent(newState(), crypto.randomUUID())
  const second = createSyncEvent(newState(), crypto.randomUUID())
  await saveAccount(subject, { revision: crypto.randomUUID(), head: first.id, events: [first, second] })
  await expect(loadCachedAccount(subject)).rejects.toThrow('conflict')
})
