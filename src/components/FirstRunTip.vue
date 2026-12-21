<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { ElfButton } from '@xouyi/elfui'
import { ArrowRight, Download, ImagePlay, Palette, X } from '@lucide/vue'

// Shown once, on the start screen. Closing it, or opening anything (the start screen unmounts), ends it for good.
const KEY = 'ascii-studio:first-run-done'
function seen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return true
  }
}
const open = ref(!seen())
function done() {
  open.value = false
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* storage unavailable */
  }
}
onBeforeUnmount(() => {
  if (open.value) done()
})
const steps = [
  { icon: ImagePlay, label: 'Pick Image or Video' },
  { icon: Palette, label: 'Choose a look' },
  { icon: Download, label: 'Export' },
]
</script>

<template>
  <div v-if="open" class="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm" role="note">
    <ol class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      <template v-for="(s, i) in steps" :key="s.label">
        <li class="flex items-center gap-1.5">
          <component :is="s.icon" class="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>{{ s.label }}</span>
        </li>
        <ArrowRight v-if="i < steps.length - 1" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </template>
    </ol>
    <ElfButton variant="ghost" size="icon" class="size-7 shrink-0 max-lg:size-9" aria-label="Dismiss tip" @click="done">
      <X class="size-4" aria-hidden="true" />
    </ElfButton>
  </div>
</template>
