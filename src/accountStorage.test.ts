import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { getDeviceId, loadAccount, loadLocalAccountProfile, loadState, saveAccount, saveLocalAccountProfile, saveState } from './storage'
import { newState } from './study'

it('keeps account histories separate from legacy local data and rejects stale writes', async () => {
  const local = newState()
  local.settings.language = 'ja'
  await saveState(local)
  const subject = crypto.randomUUID()
  const account = { revision: crypto.randomUUID(), head: null, events: [] }
  await saveAccount(subject, account)
  expect(await loadAccount(subject)).toEqual(account)
  expect(await loadState()).toEqual(local)
  await expect(saveAccount(subject, { ...account, revision: crypto.randomUUID() })).rejects.toThrow('another tab')
  expect(await loadAccount(subject)).toEqual(account)
  const next = { ...account, revision: crypto.randomUUID() }
  await saveAccount(subject, next, account.revision)
  expect(await loadAccount(subject)).toEqual(next)
  expect(await loadAccount(`${subject}-other`)).toBeUndefined()
  expect(await getDeviceId()).toBe(await getDeviceId())
})

it('persists and removes the local profile without changing either history', async () => {
  const subject = crypto.randomUUID()
  const local = newState()
  local.settings.language = 'ja'
  await saveState(local)
  const account = { revision: crypto.randomUUID(), head: null, events: [] }
  await saveAccount(subject, account)
  const profile = { subject, name: 'Test User', email: 'test@example.invalid', method: 'google' as const }
  await saveLocalAccountProfile(profile)
  expect(await loadLocalAccountProfile()).toEqual(profile)
  await saveLocalAccountProfile()
  expect(await loadLocalAccountProfile()).toBeUndefined()
  expect(await loadState()).toEqual(local)
  expect(await loadAccount(subject)).toEqual(account)
})
