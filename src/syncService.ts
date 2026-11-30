import { z } from 'zod'
import { DriveError, GoogleDriveService } from './googleDrive'
import { createSyncEvent, exportEvent, findHeads, parseEvent, unionEvents, type SyncEvent } from './syncEvents'
import { getDeviceId, loadAccount, saveAccount, type AccountData } from './storage'
import type { State } from './types'

export interface SyncResult { account: AccountData; conflicts: SyncEvent[] }

export type SyncStage = 'localRead' | 'remoteList' | 'remoteData' | 'eventCreate' | 'history' | 'upload' | 'localWrite'
export class SyncStageError extends Error {
  constructor(readonly stage: SyncStage, readonly reason: 'invalidData' | 'storage' | 'unknown') {
    super(`Synchronization ${stage} failed (${reason})`)
    this.name = 'SyncStageError'
  }
}
async function stage<T>(name: SyncStage, action: () => T | Promise<T>): Promise<T> {
  try { return await action() }
  catch (error) {
    if (error instanceof DriveError) throw error
    throw new SyncStageError(name, error instanceof z.ZodError ? 'invalidData' : error instanceof DOMException ? 'storage' : 'unknown')
  }
}

export async function syncAccount(subject: string, token: string, localState: State): Promise<SyncResult> {
  const cached = await stage('localRead', () => loadAccount(subject))
  const drive = new GoogleDriveService(token)
  const remoteFiles = await stage('remoteList', () => drive.listEvents())
  const remote = await stage('remoteData', () => remoteFiles.map(file => {
    const event = parseEvent(file.content)
    if (file.name !== `wordpocket-event-${event.id}.json`) throw new Error('Drive event filename does not match its content')
    return event
  }))
  const remoteEvents = await stage('remoteData', () => unionEvents(remote))
  let events = await stage('history', () => unionEvents(cached?.events ?? [], remoteEvents))
  if (!events.length) events = [await stage('eventCreate', async () => createSyncEvent(localState, await getDeviceId(), []))]

  // Validate the full graph before uploading or changing the cached account.
  const heads = await stage('history', () => findHeads(events))
  const remoteIds = new Set(remoteEvents.map(event => event.id))
  for (const event of events) {
    if (!remoteIds.has(event.id)) await stage('upload', () => drive.createEvent(event.id, exportEvent(event)))
  }
  const account: AccountData = {
    revision: crypto.randomUUID(),
    head: heads.length === 1 ? heads[0].id : cached?.head ?? null,
    events
  }
  await stage('localWrite', () => saveAccount(subject, account, cached?.revision))
  return { account, conflicts: heads.length > 1 ? heads : [] }
}

export async function recordAccountState(subject: string, account: AccountData, state: State): Promise<AccountData> {
  if (!account.head) throw new Error('Account has no selected history')
  const event = createSyncEvent(state, await getDeviceId(), [account.head])
  const latest = await loadAccount(subject)
  if (!latest || !latest.events.some(item => item.id === account.head)) throw new Error('Account history changed')
  const next = { revision: crypto.randomUUID(), head: event.id, events: unionEvents(latest.events, [event]) }
  await saveAccount(subject, next, latest.revision)
  return next
}
