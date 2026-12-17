// Service worker de Clima de las aulas.
// Al publicar una versión nueva, cambia VERSION: así se descarga todo de nuevo.
const VERSION = '0.4.1'
const PREFIJO = 'climajac-'
const CACHE = PREFIJO + VERSION
const ARCHIVOS = [
  './', 'index.html', 'estilo.css?v=0.4.1', 'datos.js?v=0.4.1', 'app.js?v=0.4.1',
  'manifest.webmanifest', 'ies.png',
  'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-maskable-512.png',
  'iconos/apple-touch-icon.png', 'iconos/favicon.png',
]

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(claves => Promise.all(claves.filter(k => k.startsWith(PREFIJO) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})

// Archivos de la app: primero la copia guardada. Los datos de Supabase no pasan por aquí.
// excel.js se guarda la primera vez que se usa.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  e.respondWith(caches.open(CACHE).then(async c => {
    const guardada = await c.match(e.request)
    if (guardada) return guardada
    const respuesta = await fetch(e.request)
    if (respuesta.ok && url.pathname.endsWith('excel.js')) c.put(e.request, respuesta.clone())
    return respuesta
  }).catch(async err => {
    if (e.request.mode === 'navigate') return caches.match('index.html')
    throw err
  }))
})
