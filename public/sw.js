const BASE = new URL(self.registration.scope)
const PREFIX = `wordpocket-${encodeURIComponent(BASE.pathname)}-`
const CACHE = `${PREFIX}v11`
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const index = new URL('index.html', BASE).href
    await cache.addAll([BASE.href, index, new URL('manifest.webmanifest', BASE).href, new URL('icon.svg', BASE).href,
      ...['en', 'ja', 'ko'].map(language => new URL(`data/wikidata-v2-${language}.json`, BASE).href)])
    const html = await (await cache.match(index)).text()
    const assets = [...html.matchAll(/(?:src|href)="(\.?\/assets\/[^"]+)"/g)].map(match => new URL(match[1], BASE).href)
    await cache.addAll(assets)
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))))
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const copy = response.clone()
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy)))
    }
    return response
  }).catch(async () => {
    const cache = await caches.open(CACHE)
    return (await cache.match(event.request, { ignoreVary: true })) ||
      (event.request.mode === 'navigate' ? await cache.match(new URL('index.html', BASE).href) : undefined) || Response.error()
  }))
})
