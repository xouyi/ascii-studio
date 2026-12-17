// Installable and offline after the first visit; production only, so dev servers never get a stale worker.
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker not registered', e)))
}
