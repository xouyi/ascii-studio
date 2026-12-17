import { shallowRef } from 'vue'
import { addFont, listFonts, removeFont, type UserFont } from '../ascii/fonts'

// One list for the whole page; it is replaced (never mutated) so consumers can watch the ref.
const list = shallowRef<UserFont[]>([])
const refresh = () => listFonts().then((l) => (list.value = l), () => {})
void refresh()

export function useFonts() {
  return {
    fonts: list,
    async add(file: File): Promise<UserFont> {
      const f = await addFont(file)
      await refresh()
      return f
    },
    async remove(id: string) {
      await removeFont(id)
      await refresh()
    },
  }
}
