import { watch, type Ref } from 'vue'

// The browser Back button closes an open overlay first. Each open overlay owns one history entry ({ ascii: 'overlay' }).

/** Popstate events an overlay already used (Back closed it, or it dropped its own entry): the editor's handler skips them. */
export const consumed = new WeakSet<Event>()

let settle: (() => void) | null = null
let pending: Promise<void> | null = null

/** Pushes the one history entry of the editor; a source opened from an overlay waits for the overlay's own Back first. */
export function enterEditor() {
  const go = () => {
    if (history.state?.ascii !== 'editor') history.pushState({ ascii: 'editor' }, '')
  }
  if (pending) void pending.then(go)
  else go()
}

function startBack() {
  pending = new Promise<void>((resolve) => {
    // 300 ms: a Back that never produces a popstate must not block the editor entry forever.
    const t = setTimeout(done, 300)
    function done() {
      clearTimeout(t)
      settle = null
      pending = null
      resolve()
    }
    settle = done
  })
  history.back()
}

export function useBackClose(open: Ref<boolean>, name: string) {
  let pushed = false
  let skip = false // the next popstate is the one our own history.back() causes
  watch(
    open,
    (v) => {
      if (v) {
        history.pushState({ ascii: 'overlay', name }, '')
        pushed = true
      } else if (pushed) {
        pushed = false
        // Closed by the UI: drop the entry, unless something else already moved on from it.
        if (history.state?.ascii === 'overlay' && history.state.name === name) {
          skip = true
          startBack()
        }
      }
    },
    { flush: 'sync' },
  )
  window.addEventListener('popstate', (e) => {
    if (skip) {
      skip = false
      consumed.add(e)
      settle?.()
    } else if (open.value && pushed) {
      pushed = false
      consumed.add(e)
      open.value = false
    }
  })
}
