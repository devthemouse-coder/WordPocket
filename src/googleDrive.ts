export interface RemoteEventFile {
  id: string
  name: string
  content: string
}

const uuidPattern = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const eventIdPattern = new RegExp(`^${uuidPattern}(?![\\s\\S])`)
const eventNamePattern = new RegExp(`^wordpocket-event-${uuidPattern}\\.json(?![\\s\\S])`)
const driveIdPattern = /^[A-Za-z0-9_-]+(?![\s\S])/
const filesUrl = 'https://www.googleapis.com/drive/v3/files'
const uploadUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart'

interface FileMetadata {
  id: string
  name: string
}

export type DriveOperation = 'list' | 'read' | 'upload'
const safeReasons = new Set([
  'accessNotConfigured', 'accessNotConfiguredForProject', 'insufficientPermissions',
  'storageQuotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded',
  'invalid', 'authError'
])

export class DriveError extends Error {
  constructor(readonly operation: DriveOperation, readonly status?: number, readonly reason?: string) {
    super(status ? `Google Drive ${operation} failed with HTTP ${status}` : `Google Drive ${operation} network request failed`)
    this.name = 'DriveError'
  }
}

export class GoogleDriveService {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch) {}

  private async request(operation: DriveOperation, url: string, options: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      const fetcher = this.fetcher
      response = await fetcher(url, {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${this.token}` }
      })
    } catch {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      throw new DriveError(operation, undefined, offline ? 'offline' : 'networkOrBlocked')
    }
    if (!response.ok) {
      let reason: string | undefined
      try {
        const body: unknown = await response.json()
        if (body && typeof body === 'object' && 'error' in body) {
          const error = body.error
          if (error && typeof error === 'object' && 'errors' in error && Array.isArray(error.errors)) {
            const first = error.errors[0] as unknown
            if (first && typeof first === 'object' && 'reason' in first &&
                typeof first.reason === 'string' && safeReasons.has(first.reason)) reason = first.reason
          }
        }
      } catch { /* Non-JSON error bodies are not shown to users. */ }
      throw new DriveError(operation, response.status, reason)
    }
    return response
  }

  async listEvents(): Promise<RemoteEventFile[]> {
    const files: FileMetadata[] = []
    const seenTokens = new Set<string>()
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({
        spaces: 'appDataFolder',
        q: "trashed = false and name contains 'wordpocket-event-'",
        fields: 'nextPageToken,files(id,name)'
      })
      if (pageToken !== undefined) params.set('pageToken', pageToken)
      const response = await this.request('list', `${filesUrl}?${params}`)
      let data: unknown
      try {
        data = await response.json()
      } catch {
        throw new Error('Invalid Google Drive file listing')
      }
      if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Invalid Google Drive file listing')
      }
      const listing = data as Record<string, unknown>
      if (!Array.isArray(listing.files)) throw new Error('Invalid Google Drive file listing')
      for (const item of listing.files as unknown[]) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) {
          throw new Error('Invalid Google Drive file listing')
        }
        const file = item as Record<string, unknown>
        if (typeof file.id !== 'string' || !driveIdPattern.test(file.id) ||
            typeof file.name !== 'string' || !eventNamePattern.test(file.name)) {
          throw new Error('Invalid Google Drive event file metadata')
        }
        files.push({ id: file.id, name: file.name })
      }
      if (listing.nextPageToken !== undefined &&
          (typeof listing.nextPageToken !== 'string' || listing.nextPageToken.length === 0)) {
        throw new Error('Invalid Google Drive pagination token')
      }
      pageToken = listing.nextPageToken as string | undefined
      if (pageToken !== undefined) {
        if (seenTokens.has(pageToken)) throw new Error('Repeated Google Drive pagination token')
        seenTokens.add(pageToken)
      }
    } while (pageToken !== undefined)

    const events: RemoteEventFile[] = []
    for (const file of files) {
      const response = await this.request('read', `${filesUrl}/${encodeURIComponent(file.id)}?alt=media`)
      let content: string
      try {
        content = await response.text()
      } catch {
        throw new Error('Failed to read Google Drive event file')
      }
      events.push({ ...file, content })
    }
    return events
  }

  async createEvent(eventId: string, content: string): Promise<void> {
    if (typeof eventId !== 'string' || !eventIdPattern.test(eventId)) throw new Error('Invalid event ID')
    const metadata = JSON.stringify({ name: `wordpocket-event-${eventId}.json`, parents: ['appDataFolder'] })
    let boundary = 'wordpocket-event-boundary'
    while (content.includes(boundary) || metadata.includes(boundary)) boundary += '-x'
    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadata,
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      content,
      `--${boundary}--`,
      ''
    ].join('\r\n')
    await this.request('upload', uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body
    })
  }
}
