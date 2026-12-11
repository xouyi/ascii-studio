import { computed, onBeforeUnmount, ref } from 'vue'
import { projects } from './useProjects'

const KEY = 'ascii-studio:recent-sidebar'
const QUERY = '(min-width: 1024px)'

function read(): boolean | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'open' ? true : v === 'closed' ? false : null
  } catch {
    return null
  }
}

/** The user's choice on wide screens; null until they choose (then it follows the project count). */
const chosen = ref<boolean | null>(read())
/** The overlay on narrow screens. Always starts closed. */
const sheetOpen = ref(false)
const wide = ref(typeof matchMedia === 'function' ? matchMedia(QUERY).matches : true)

/** Recent sidebar state: a column from `lg` up, an overlay below it. */
export function useRecentSidebar() {
  const mq = typeof matchMedia === 'function' ? matchMedia(QUERY) : null
  const onChange = () => {
    wide.value = !!mq?.matches
    if (wide.value) sheetOpen.value = false
  }
  mq?.addEventListener('change', onChange)
  onBeforeUnmount(() => mq?.removeEventListener('change', onChange))

  const available = computed(() => projects.value.length > 0)
  const columnOpen = computed(() => wide.value && available.value && (chosen.value ?? true))
  /** What the toggle button reports as expanded. */
  const expanded = computed(() => (wide.value ? columnOpen.value : sheetOpen.value))

  function toggle() {
    if (wide.value) {
      chosen.value = !(chosen.value ?? true)
      try {
        localStorage.setItem(KEY, chosen.value ? 'open' : 'closed')
      } catch {
        /* storage unavailable: the choice lasts for this visit */
      }
    } else {
      sheetOpen.value = !sheetOpen.value
    }
  }
  return { wide, available, columnOpen, sheetOpen, expanded, toggle }
}
