import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

// Writes dist/precache.json for public/sw.js: the app shell only (hashed JS/CSS, both pages, small static files); the version names the worker's cache.
const SHELL_STATIC = ['/favicon.svg', '/apple-touch-icon.png', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']
const precache = (): Plugin => {
  const urls = new Set(['/', '/app/', ...SHELL_STATIC])
  return {
    name: 'precache-list',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const name of Object.keys(bundle)) if (/\.(js|css)$/.test(name)) urls.add('/' + name)
      const list = [...urls].sort()
      const version = createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify({ version, urls: list }) })
    },
  }
}

export default defineConfig({
  plugins: [vue(), tailwindcss(), precache()],
  // elfUI ships .vue sources; pre-bundling its barrel in dev creates a second copy of module state
  // (for example the toast queue), so toasts would never reach the <ElfToaster />.
  optimizeDeps: { exclude: ['@xouyi/elfui'] },
  // Own port so it never collides with another Vite app on 5173, and IPv4 loopback so both
  // http://localhost:5180 and http://127.0.0.1:5180 work.
  // Two pages: the landing at / and the app at /app/.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app/index.html', import.meta.url)),
      },
    },
  },
  server: { host: '127.0.0.1', port: 5180 },
})
