import { describe, expect, it, vi } from 'vitest'
import { DriveError, GoogleDriveService } from './googleDrive'

const eventId = 'c0a80123-4567-489a-8abc-0123456789ab'
const name = `wordpocket-event-${eventId}.json`
const token = 'secret-token'
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })

describe('Google Drive event transport', () => {
  it('lists every page and reads all files, including duplicate event names', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({ files: [{ id: 'file_1', name }], nextPageToken: 'next+/=' }))
      .mockResolvedValueOnce(json({ files: [{ id: 'file-2', name }] }))
      .mockResolvedValueOnce(new Response('first'))
      .mockResolvedValueOnce(new Response('second'))
    const service = new GoogleDriveService(token, fetcher)

    await expect(service.listEvents()).resolves.toEqual([
      { id: 'file_1', name, content: 'first' },
      { id: 'file-2', name, content: 'second' }
    ])
    const first = new URL(fetcher.mock.calls[0][0] as string)
    expect(first.origin + first.pathname).toBe('https://www.googleapis.com/drive/v3/files')
    expect(first.searchParams.get('spaces')).toBe('appDataFolder')
    expect(first.searchParams.get('q')).toBe("trashed = false and name contains 'wordpocket-event-'")
    expect(first.searchParams.get('fields')).toBe('nextPageToken,files(id,name)')
    expect(first.searchParams.has('pageToken')).toBe(false)
    expect(new URL(fetcher.mock.calls[1][0] as string).searchParams.get('pageToken')).toBe('next+/=')
    expect(fetcher.mock.calls[2][0]).toBe('https://www.googleapis.com/drive/v3/files/file_1?alt=media')
    expect(fetcher.mock.calls[3][0]).toBe('https://www.googleapis.com/drive/v3/files/file-2?alt=media')
    for (const [, options] of fetcher.mock.calls) {
      expect(options.headers.Authorization).toBe(`Bearer ${token}`)
    }
  })

  it('creates a new multipart file without updating existing files', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 200 }))
    const content = '{"text":"wordpocket-event-boundary"}'
    await new GoogleDriveService(token, fetcher).createEvent(eventId, content)
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, options] = fetcher.mock.calls[0]
    expect(url).toBe('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe(`Bearer ${token}`)
    const boundary = options.headers['Content-Type'].match(/^multipart\/related; boundary=(.+)$/)[1]
    expect(boundary).not.toBe('wordpocket-event-boundary')
    const parts = (options.body as string).split(`--${boundary}`)
    expect(parts).toHaveLength(4)
    expect(parts[1]).toContain(JSON.stringify({ name, parents: ['appDataFolder'] }))
    expect(parts[2]).toContain(content)
    expect(parts[3]).toBe('--\r\n')
  })

  it.each(['', '../bad', `${eventId}\n`, `${eventId}.json`, 'not-a-uuid'])(
    'rejects malformed event ID %s before making a request', async id => {
      const fetcher = vi.fn()
      await expect(new GoogleDriveService(token, fetcher).createEvent(id, '{}')).rejects.toThrow('Invalid event ID')
      expect(fetcher).not.toHaveBeenCalled()
    }
  )

  it.each([
    null, {}, { files: null }, { files: [null] },
    { files: [{ id: '../bad', name }] },
    { files: [{ id: 'file', name: `${name}\n` }] },
    { files: [{ id: 'file', name: 'wordpocket-event-invalid.json' }] },
    { files: [{ id: 'file', name: name.toUpperCase() }] },
    { files: [], nextPageToken: '' }, { files: [], nextPageToken: 3 }
  ])('rejects corrupt listing metadata: %j', async listing => {
    const fetcher = vi.fn().mockResolvedValue(json(listing))
    await expect(new GoogleDriveService(token, fetcher).listEvents()).rejects.toThrow(/Invalid Google Drive/)
  })

  it('rejects invalid JSON and repeated pagination tokens', async () => {
    const invalid = vi.fn().mockResolvedValue(new Response('{'))
    await expect(new GoogleDriveService(token, invalid).listEvents()).rejects.toThrow('Invalid Google Drive file listing')
    const repeated = vi.fn().mockImplementation(async () => json({ files: [], nextPageToken: 'same' }))
    await expect(new GoogleDriveService(token, repeated).listEvents()).rejects.toThrow('Repeated')
    expect(repeated).toHaveBeenCalledTimes(2)
  })

  it.each(['list', 'read', 'upload'])('reports %s HTTP errors without response content or token', async operation => {
    const fetcher = vi.fn()
    if (operation === 'read') fetcher.mockResolvedValueOnce(json({ files: [{ id: 'file', name }] }))
    fetcher.mockResolvedValueOnce(new Response(`private ${token}`, { status: 403 }))
    const service = new GoogleDriveService(token, fetcher)
    const call = operation === 'upload' ? service.createEvent(eventId, '{}') : service.listEvents()
    await expect(call).rejects.toMatchObject({ name: 'DriveError', operation, status: 403, reason: undefined })
  })

  it('reports network errors without exposing request details', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error(`network ${token}`))
    await expect(new GoogleDriveService(token, fetcher).listEvents())
      .rejects.toMatchObject({ name: 'DriveError', operation: 'list', status: undefined, reason: 'networkOrBlocked' })
  })

  it('calls browser fetch without an illegal receiver', async () => {
    const fetcher: typeof fetch = function (this: unknown) {
      if (this !== undefined) throw new TypeError('Illegal invocation')
      return Promise.resolve(json({ files: [] }))
    }
    await expect(new GoogleDriveService(token, fetcher).listEvents()).resolves.toEqual([])
  })

  it('only exposes allowlisted Drive error reasons, never API messages', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { errors: [{ reason: 'accessNotConfigured', message: token }] } }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { errors: [{ reason: token }] } }), { status: 403 }))
    const service = new GoogleDriveService(token, fetcher)
    await expect(service.listEvents()).rejects.toMatchObject({ operation: 'list', status: 403, reason: 'accessNotConfigured' })
    try { await service.listEvents(); expect.fail('Expected DriveError') } catch (error) {
      expect(error).toBeInstanceOf(DriveError)
      expect((error as DriveError).reason).toBeUndefined()
      expect(String(error)).not.toContain(token)
    }
  })
})
