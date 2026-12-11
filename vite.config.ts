import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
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
