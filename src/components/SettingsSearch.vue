<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ElfDialog, ElfDialogContent, ElfDialogDescription, ElfDialogHeader, ElfDialogTitle, ElfInput } from '@xouyi/elfui'
import { searchLook, sectionTitle, type SearchItem } from '../ascii/lookSearch'
import type { Settings } from '../ascii/settings'
import { baseLook, editingLookRegion } from '../composables/useAudioTimeline'
import { qrActive } from '../composables/useQr'
import { goToSetting, searchOpen } from '../composables/useSettingsSearch'

const props = defineProps<{ settings: Settings }>()

const query = ref('')
const at = ref(0)
const listId = useId()
const region = computed(() => editingLookRegion.value !== null)
const results = computed(() =>
  searchLook(query.value, { qr: qrActive.value, region: region.value, look: props.settings, layout: region.value && baseLook.value ? baseLook.value : props.settings }),
)
watch(query, () => (at.value = 0))
watch(at, () => nextTick(() => document.getElementById(`${listId}-${at.value}`)?.scrollIntoView({ block: 'nearest' })))
watch(searchOpen, (v) => {
  if (v) query.value = ''
})

let picked = false
function pick(x: SearchItem | undefined) {
  if (!x) return
  picked = true
  searchOpen.value = false
  goToSetting(x.key, x.section)
}
// Keep the focus that the picked control just took (the dialog would hand it back to the button that opened it).
function onCloseFocus(e: Event) {
  if (picked) e.preventDefault()
  picked = false
}
function onKey(e: KeyboardEvent) {
  const n = results.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (n) at.value = (at.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
  } else if (e.key === 'Enter') {
    e.preventDefault()
    pick(results.value[at.value])
  }
}
</script>

<template>
  <ElfDialog v-model:open="searchOpen">
    <ElfDialogContent class="grid-cols-[minmax(0,1fr)] gap-3 overflow-x-hidden sm:max-w-md" @close-auto-focus="onCloseFocus">
      <ElfDialogHeader>
        <ElfDialogTitle>Search settings</ElfDialogTitle>
        <ElfDialogDescription class="sr-only">Type a setting name, then press Enter to jump to it.</ElfDialogDescription>
      </ElfDialogHeader>
      <ElfInput
        v-model="query"
        class="max-lg:h-10"
        placeholder="Search settings"
        aria-label="Search settings"
        autocomplete="off"
        spellcheck="false"
        role="combobox"
        aria-expanded="true"
        :aria-controls="listId"
        :aria-activedescendant="results.length ? `${listId}-${at}` : undefined"
        @keydown="onKey"
      />
      <ul v-if="results.length" :id="listId" role="listbox" aria-label="Settings" class="grid max-h-72 gap-0.5 overflow-y-auto">
        <li
          v-for="(x, i) in results"
          :id="`${listId}-${i}`"
          :key="x.key"
          role="option"
          :aria-selected="i === at"
          class="flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-md px-2 text-sm max-lg:min-h-10"
          :class="i === at ? 'bg-accent' : ''"
          @pointermove="at = i"
          @click="pick(x)"
        >
          <span class="truncate">{{ x.label }}</span>
          <span class="shrink-0 text-xs text-muted-foreground">{{ sectionTitle(x.section) }}</span>
        </li>
      </ul>
      <p v-else class="px-2 py-4 text-center text-sm text-muted-foreground" role="status">No matching settings</p>
    </ElfDialogContent>
  </ElfDialog>
</template>
