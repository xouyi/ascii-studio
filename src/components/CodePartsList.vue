<script setup lang="ts">
import { computed } from 'vue'
import { ElfButton, ElfCheckbox, ElfInput, ElfSelect, ElfSelectContent, ElfSelectItem, ElfSelectTrigger, ElfSelectValue } from '@xouyi/elfui'
import { Trash2 } from '@lucide/vue'
import { MAX_BOXES, REVEALS, addBox, cleanName, patchSection, removeBox, type CodeSection, type Reveal } from '../ascii/codePanel'
import { audioSpec } from '../composables/useAudioTimeline'
import { clearSelection, selectedBox, selectedPart, setCode } from '../composables/useCodePanel'
import TipButton from './timeline/TipButton.vue'

// One row per part, in code order: on / off, name, how it appears, delete. Clicking a row selects it; its boxes are then editable on the preview.
const sections = computed(() => audioSpec.code?.sections ?? [])
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)
const patch = (i: number, p: Partial<CodeSection>) => setCode({ sections: patchSection(sections.value, i, p) })
function rename(e: Event, i: number) {
  const input = e.target as HTMLInputElement
  const n = cleanName(input.value)
  if (n) patch(i, { name: n })
  input.value = sections.value[i]?.name ?? ''
}
const mode = computed(() => audioSpec.code?.buildMode ?? 'flow')
const usable = computed(() => sections.value.some((s) => s.on && s.boxes.length > 0))
// Any click or focus inside a row selects its part (the name field fills the row, so the row itself is hardly clickable); Done or Esc deselects
function pick(i: number) {
  if (selectedPart.value !== i) { selectedPart.value = i; selectedBox.value = 0 }
}
const boxes = computed(() => (selectedPart.value === null ? null : sections.value[selectedPart.value]?.boxes ?? null))
const editBoxes = (next: (b: CodeSection['boxes']) => CodeSection['boxes']) => {
  if (selectedPart.value !== null && boxes.value) patch(selectedPart.value, { boxes: next(boxes.value) })
}
const add = () => {
  const n = boxes.value?.length ?? 0
  editBoxes(addBox)
  if (n < MAX_BOXES) selectedBox.value = n
}
const remove = () => {
  editBoxes((b) => removeBox(b, selectedBox.value))
  selectedBox.value = Math.max(0, Math.min(selectedBox.value, (boxes.value?.length ?? 1) - 1))
}
const del = (i: number) => setCode({ sections: sections.value.filter((_, k) => k !== i) })
const useParts = () => setCode({ buildMode: 'parts' })
const clear = () => setCode({ sections: [], ...(audioSpec.code?.buildMode === 'parts' ? { buildMode: 'flow' as const } : {}) })
</script>

<template>
  <div v-if="sections.length && mode !== 'parts'" class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
    <span class="tabular-nums">{{ sections.length }} parts · not used in {{ mode === 'off' ? 'Off' : 'Flow' }}</span>
    <span class="flex gap-3">
      <ElfButton v-if="usable" variant="link" class="h-auto p-0 text-xs max-lg:h-10" @click="useParts">Use parts</ElfButton>
      <ElfButton variant="link" class="h-auto p-0 text-xs max-lg:h-10" aria-label="Clear all parts" @click="clear">Clear</ElfButton>
    </span>
  </div>
  <div v-else-if="sections.length" class="grid gap-1.5">
    <div class="flex items-center justify-between">
      <span class="text-sm font-medium">Parts <span class="text-xs font-normal text-muted-foreground tabular-nums">{{ sections.length }}</span></span>
      <ElfButton variant="link" class="h-auto p-0 text-xs max-lg:h-10" aria-label="Clear all parts" @click="clear">Clear</ElfButton>
    </div>
    <ul class="grid gap-1" role="listbox" aria-label="Parts">
      <li
        v-for="(s, i) in sections"
        :key="i"
        class="flex cursor-pointer items-center gap-1.5 rounded-md border border-transparent px-1.5 py-1 max-lg:min-h-10"
        :class="selectedPart === i ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'"
        role="option"
        tabindex="0"
        :aria-selected="selectedPart === i"
        @click="pick(i)"
        @focusin="pick(i)"
      >
        <ElfCheckbox :model-value="s.on" :aria-label="`Show ${s.name}`" @update:model-value="patch(i, { on: $event === true })" />
        <ElfInput class="h-7 min-w-0 flex-1 px-1.5 text-xs max-lg:h-9" :model-value="s.name" maxlength="24" spellcheck="false" :aria-label="`Name of part ${i + 1}`" @change="rename($event, i)" />
        <ElfSelect :model-value="s.reveal" @update:model-value="patch(i, { reveal: $event as Reveal })">
          <ElfSelectTrigger class="h-7 w-24 shrink-0 px-1.5 text-xs max-lg:h-9" :aria-label="`How ${s.name} appears`"><ElfSelectValue /></ElfSelectTrigger>
          <ElfSelectContent>
            <ElfSelectItem v-for="r in REVEALS" :key="r" :value="r">{{ cap(r) }}</ElfSelectItem>
          </ElfSelectContent>
        </ElfSelect>
        <TipButton :label="`Delete ${s.name}`" tip="Delete part" small @click="del(i)"><Trash2 class="size-3.5" /></TipButton>
      </li>
    </ul>
    <div v-if="boxes" class="flex gap-2">
      <ElfButton variant="outline" size="sm" class="h-7 px-2 text-xs max-lg:h-10" :disabled="boxes.length >= MAX_BOXES" @click="add">Add box</ElfButton>
      <ElfButton variant="outline" size="sm" class="h-7 px-2 text-xs max-lg:h-10" :disabled="boxes.length <= 1" @click="remove">Remove box</ElfButton>
      <ElfButton variant="outline" size="sm" class="ml-auto h-7 px-2 text-xs max-lg:h-10" @click="clearSelection">Done</ElfButton>
    </div>
  </div>
</template>
