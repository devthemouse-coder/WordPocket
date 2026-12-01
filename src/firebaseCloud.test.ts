import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Firestore } from 'firebase/firestore'
import { deleteFirebaseCloudData } from './firebaseCloud'

const mocks = vi.hoisted(() => ({
  consent: vi.fn(),
  control: { enabled: true, generation: 'old' },
  collections: { events: ['a', 'b'], chunks: ['c'] } as Record<string, string[]>,
  interrupt: false
}))
vi.mock('./storage', () => ({ saveFirebaseConsent: mocks.consent }))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  collection: (_db: unknown, ...parts: string[]) => parts[parts.length - 1],
  limit: (n: number) => n,
  query: (name: string) => name,
  getDocsFromServer: async (name: string) => {
    const docs = mocks.collections[name].map(id => ({ ref: `${name}/${id}` }))
    return { empty: docs.length === 0, docs }
  },
  getDocFromServer: async () => ({ exists: () => true, data: () => mocks.control }),
  runTransaction: async (_db: unknown, action: (transaction: {
    get: () => Promise<{ exists: () => boolean; data: () => typeof mocks.control }>
    set: (ref: string, value: typeof mocks.control) => void
    delete: (ref: string) => void
  }) => Promise<void>) => {
    const transaction = {
      get: async () => ({ exists: () => true, data: () => mocks.control }),
      set: (_ref: string, value: typeof mocks.control) => { mocks.control = value },
      delete: (ref: string) => {
        const [name, id] = ref.split('/')
        mocks.collections[name] = mocks.collections[name].filter(item => item !== id)
      }
    }
    if (mocks.interrupt && !mocks.control.enabled) mocks.control = { enabled: true, generation: 'new' }
    await action(transaction)
  }
}))

beforeEach(() => {
  mocks.control = { enabled: true, generation: 'old' }
  mocks.collections = { events: ['a', 'b'], chunks: ['c'] }
  mocks.interrupt = false
  mocks.consent.mockReset().mockResolvedValue(undefined)
})

describe('Firebase cloud deletion', () => {
  it('revokes local consent, disables the generation and deletes both collections', async () => {
    await deleteFirebaseCloudData({} as Firestore, 'alice', () => 'alice')
    expect(mocks.consent).toHaveBeenCalledWith('alice', false)
    expect(mocks.control.enabled).toBe(false)
    expect(mocks.collections).toEqual({ events: [], chunks: [] })
  })

  it('does not delete data if identity or remote control changes', async () => {
    await expect(deleteFirebaseCloudData({} as Firestore, 'alice', () => 'bob')).rejects.toThrow(/account changed/)
    expect(mocks.consent).not.toHaveBeenCalled()
    mocks.interrupt = true
    await expect(deleteFirebaseCloudData({} as Firestore, 'alice', () => 'alice')).rejects.toThrow(/control change/)
    expect(mocks.collections.events).toEqual(['a', 'b'])
  })
})
