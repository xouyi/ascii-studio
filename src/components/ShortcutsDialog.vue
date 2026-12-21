<script setup lang="ts">
import { computed } from 'vue'
import { qrActive } from '../composables/useQr'
import { ElfDialog, ElfDialogContent, ElfDialogDescription, ElfDialogHeader, ElfDialogTitle, ElfKbd, ElfKbdGroup } from '@xouyi/elfui'

const open = defineModel<boolean>('open', { required: true })

const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'
const allRows: { keys: string[][]; label: string; timeline?: boolean }[] = [
  { keys: [['Space']], label: 'Play or pause', timeline: true },
  { keys: [['Left'], ['Right']], label: 'Previous or next frame', timeline: true },
  { keys: [['F']], label: 'Full screen' },
  { keys: [['Esc']], label: 'Leave full screen, or deselect a clip' },
  { keys: [['O']], label: 'Hold to show the original' },
  { keys: [['Home'], ['End']], label: 'Start or end', timeline: true },
  { keys: [['['], [']']], label: "Trim the video's start or end to the playhead", timeline: true },
  { keys: [['+'], ['-'], ['0']], label: 'Zoom the timeline in, out, or fit', timeline: true },
  { keys: [['S']], label: 'Split the selected clip or region at the playhead', timeline: true },
  { keys: [['Delete']], label: 'Delete the selected clip or region', timeline: true },
  { keys: [[mod, 'D']], label: 'Duplicate the selected clip or region', timeline: true },
  { keys: [['Left'], ['Right']], label: 'On a clip or trim handle: nudge 1/30 s (Shift 1 s)', timeline: true },
  { keys: [['L']], label: 'Loop the selection, or clear the loop', timeline: true },
  { keys: [['Shift', 'Drag']], label: 'On the ruler: loop that range (Shift+click clears)', timeline: true },
  { keys: [['Alt']], label: 'Hold while dragging to turn off snapping', timeline: true },
  { keys: [[mod, 'Z'], [mod, 'Shift', 'Z']], label: 'Undo or redo' },
  { keys: [[mod, 'O']], label: 'Open a file' },
  { keys: [[mod, 'S']], label: 'Download PNG' },
  { keys: [[mod, 'C']], label: 'Copy the text (nothing selected)' },
  { keys: [[mod, 'K']], label: 'Search settings' },
  { keys: [['?']], label: 'This list' },
]
/** A QR code is a still: the timeline's shortcuts do not apply. */
const rows = computed(() => (qrActive.value ? allRows.filter((r) => !r.timeline) : allRows))
</script>

<template>
  <ElfDialog v-model:open="open">
    <ElfDialogContent class="sm:max-w-md">
      <ElfDialogHeader>
        <ElfDialogTitle>Keyboard shortcuts</ElfDialogTitle>
        <ElfDialogDescription class="sr-only">Shortcuts that work anywhere outside text fields.</ElfDialogDescription>
      </ElfDialogHeader>
      <dl class="grid gap-2 text-sm">
        <div v-for="r in rows" :key="r.label" class="flex items-center justify-between gap-4">
          <dt class="min-w-0 text-muted-foreground">{{ r.label }}</dt>
          <dd class="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <template v-for="(combo, i) in r.keys" :key="i">
              <span v-if="i > 0" class="text-xs text-muted-foreground" aria-hidden="true">/</span>
              <ElfKbdGroup>
                <ElfKbd v-for="k in combo" :key="k">{{ k }}</ElfKbd>
              </ElfKbdGroup>
            </template>
          </dd>
        </div>
      </dl>
    </ElfDialogContent>
  </ElfDialog>
</template>
