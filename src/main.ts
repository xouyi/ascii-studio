import { createApp } from 'vue'
import App from './App.vue'
import { trackVisit } from './analytics/visit'
import { registerServiceWorker } from './pwa'
import './style.css'

createApp(App).mount('#app')

// After the app is up, when the browser has a quiet moment.
if ('requestIdleCallback' in window) window.requestIdleCallback(() => trackVisit(), { timeout: 4000 })
else setTimeout(trackVisit, 1500)
registerServiceWorker()
