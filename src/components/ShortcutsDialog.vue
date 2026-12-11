<script setup lang="ts">
import { ElfDialog, ElfDialogContent, ElfDialogDescription, ElfDialogHeader, ElfDialogTitle, ElfKbd, ElfKbdGroup } from '@xouyi/elfui'

const open = defineModel<boolean>('open', { required: true })

const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'
const rows: { keys: string[][]; label: string }[] = [
  { keys: [['Space']], label: 'Play or pause' },
  { keys: [['Left'], ['Right']], label: 'Previous or next frame' },
  { keys: [['F']], label: 'Full screen' },
  { keys: [['Esc']], label: 'Leave full screen, or deselect a clip' },
  { keys: [['O']], label: 'Hold to show the original' },
  { keys: [['Home'], ['End']], label: 'Start or end' },
  { keys: [['['], [']']], label: "Trim the video's start or end to the playhead" },
  { keys: [['+'], ['-'], ['0']], label: 'Zoom the timeline in, out, or fit' },
  { keys: [['S']], label: 'Split the selected clip or region at the playhead' },
  { keys: [['Delete']], label: 'Delete the selected clip or region' },
  { keys: [[mod, 'D']], label: 'Duplicate the selected clip or region' },
  { keys: [['Left'], ['Right']], label: 'On a clip or trim handle: nudge 1/30 s (Shift 1 s)' },
  { keys: [['L']], label: 'Loop the selection, or clear the loop' },
  { keys: [['Shift', 'Drag']], label: 'On the ruler: loop that range (Shift+click clears)' },
  { keys: [['Alt']], label: 'Hold while dragging to turn off snapping' },
  { keys: [[mod, 'Z'], [mod, 'Shift', 'Z']], label: 'Undo or redo' },
  { keys: [[mod, 'O']], label: 'Open a file' },
  { keys: [[mod, 'S']], label: 'Download PNG' },
  { keys: [[mod, 'C']], label: 'Copy the text (nothing selected)' },
  { keys: [['?']], label: 'This list' },
]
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
