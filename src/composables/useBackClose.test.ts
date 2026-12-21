import { beforeEach, expect, test } from 'bun:test'
import { ref } from 'vue'

// A fake window/history: back() fires popstate asynchronously, like a browser.
const stack: unknown[] = [null]
let at = 0
const listeners: ((e: Event) => void)[] = []
const g = globalThis as Record<string, unknown>
g.window = { addEventListener: (_: string, f: (e: Event) => void) => listeners.push(f) }
g.history = {
  get state() {
    return stack[at]
  },
  pushState(s: unknown) {
    stack.length = at + 1
    stack.push(s)
    at++
  },
  back() {
    at--
    setTimeout(() => listeners.forEach((f) => f({} as Event)), 0)
  },
}
const { useBackClose, enterEditor } = await import('./useBackClose')

beforeEach(() => {
  stack.length = 1
  at = 0
})

test('Back closes the overlay; closing by UI drops its entry', async () => {
  const open = ref(false)
  useBackClose(open, 't')
  open.value = true
  expect(at).toBe(1)
  history.back()
  await new Promise((r) => setTimeout(r, 5))
  expect(open.value).toBe(false)
  open.value = true
  open.value = false
  await new Promise((r) => setTimeout(r, 5))
  expect(at).toBe(0)
})

test('editor entry waits for the overlay Back, and is not pushed twice', async () => {
  const open = ref(false)
  useBackClose(open, 'q')
  open.value = true
  open.value = false
  enterEditor()
  await new Promise((r) => setTimeout(r, 10))
  expect(at).toBe(1)
  expect((history.state as { ascii: string }).ascii).toBe('editor')
  enterEditor()
  expect(at).toBe(1)
})
