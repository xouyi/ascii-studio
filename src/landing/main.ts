import { createApp } from 'vue'
import Landing from './Landing.vue'
import { trackVisit } from '../analytics/visit'
import { registerServiceWorker } from '../pwa'
import '../style.css'

createApp(Landing).mount('#app')

// Same once-per-tab-session flag as the app, so landing then app counts as one visit.
if ('requestIdleCallback' in window) window.requestIdleCallback(() => trackVisit(), { timeout: 4000 })
else setTimeout(trackVisit, 1500)
registerServiceWorker()
