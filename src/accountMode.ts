import { loadAccount, type AccountData } from './storage'
import { eventState, findHeads } from './syncEvents'
import type { State } from './types'

export type ModePreference = 'local' | 'account'
const modeKey = 'wordpocket-data-mode'

export function readModePreference(): ModePreference | undefined {
  const value = localStorage.getItem(modeKey)
  return value === 'local' || value === 'account' ? value : undefined
}

export function writeModePreference(mode: ModePreference): void {
  localStorage.setItem(modeKey, mode)
}

export async function loadCachedAccount(subject: string): Promise<{ account: AccountData; state: State } | undefined> {
  const account = await loadAccount(subject)
  if (!account) return undefined
  const heads = findHeads(account.events)
  if (heads.length !== 1 || heads[0].id !== account.head) throw new Error('Account history needs synchronization or conflict resolution')
  return { account, state: eventState(heads[0]) }
}
