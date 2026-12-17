// Offline shell: precache.json (written by the build) is the versioned app shell; big lazy files go to one unversioned runtime cache.
const RUNTIME = 'runtime'
const LAZY = /^\/(mediapipe|hints|demos)\//

const store = async (name, req, res) => {
  if (res.ok && res.type !== 'opaque') (await caches.open(name)).put(req, res.clone())
  return res
}
const fromCache = (req) => caches.match(req, { ignoreSearch: true })
const networkFirst = (req) => fetch(req).then((res) => (res.ok ? res : fromCache(req).then((hit) => hit || res))).catch(() => fromCache(req).then((hit) => hit || Response.error()))
const cacheFirst = async (req, name) => (await caches.match(req)) || store(name, req, await fetch(req))

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const { version, urls } = await (await fetch('/precache.json', { cache: 'no-store' })).json()
    await (await caches.open('shell-' + version)).addAll(urls)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const { version } = await (await fetch('/precache.json', { cache: 'no-store' })).json()
    for (const k of await caches.keys()) if (k !== RUNTIME && k !== 'shell-' + version) await caches.delete(k)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return
  const path = url.pathname
  if (req.mode === 'navigate') {
    const shell = path.startsWith('/app') ? '/app/' : '/'
    // A redirect (/app to /app/) must reach the browser as it is, not be replaced by the cached page.
    e.respondWith(fetch(req).then((res) => (res.ok || res.type === 'opaqueredirect' ? res : caches.match(shell).then((hit) => hit || res))).catch(async () => (await caches.match(shell)) || Response.error()))
  } else if (path.startsWith('/assets/')) {
    e.respondWith(cacheFirst(req, RUNTIME))
  } else if (LAZY.test(path)) {
    // shortcut: ranged video requests are never cached, so demo and hint clips need the network; add range slicing if offline clips matter
    if (req.headers.has('range')) return
    e.respondWith(cacheFirst(req, RUNTIME))
  } else {
    e.respondWith(networkFirst(req))
  }
})
