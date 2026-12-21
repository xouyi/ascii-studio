import { computed, ref } from 'vue'

const KEY = 'ascii-studio:favourite-presets'

/** Stored ids in the order they were starred; anything unknown or repeated is dropped. */
export function parseFavourites(raw: string | null, known: ReadonlySet<string>): string[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && known.has(x)))] : []
  } catch {
    return []
  }
}

/** Removes the id when it is there, else appends it (so the list stays in starring order). */
export const toggleFavourite = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

function read(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

// One list for the page. Unknown ids (a deleted user preset) stay stored but are not shown: they are pruned on the next toggle.
const stored = ref<string[]>(read())

export function useFavouritePresets(known: () => ReadonlySet<string>) {
  const ids = computed(() => parseFavourites(JSON.stringify(stored.value), known()))
  return {
    ids,
    has: (id: string) => ids.value.includes(id),
    toggle(id: string) {
      stored.value = toggleFavourite(ids.value, id)
      try {
        localStorage.setItem(KEY, JSON.stringify(stored.value))
      } catch {
        /* storage unavailable: the star lasts for this visit */
      }
    },
  }
}
