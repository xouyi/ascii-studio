<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  ElfButton, ElfDialog, ElfDialogClose, ElfDialogContent, ElfDialogDescription, ElfDialogFooter, ElfDialogHeader, ElfDialogTitle,
} from '@xouyi/elfui'
import type { QrMade, QrParams } from '../ascii/qr'
import QrForm from './QrForm.vue'

// Makes a code from the empty screen or the Open menu. Once a code is open it is edited in the QR tab of the settings panel.
const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  /** Values to start from (the last ones). */
  initial: QrParams | null
  /** The still picture that is open now, offered as the picture. */
  current: File | null
  fontId: string
}>()
const emit = defineEmits<{ created: [made: QrMade, params: QrParams] }>()

const draft = ref<QrParams>({ text: '', style: 'blocks', picture: null })
watch(open, (v) => {
  if (v) draft.value = { text: props.initial?.text ?? '', style: props.initial?.style ?? 'blocks', picture: props.initial?.picture ?? null }
}, { immediate: true })

function onCreated(made: QrMade, params: QrParams) {
  open.value = false
  emit('created', made, params)
}
</script>

<template>
  <ElfDialog v-model:open="open">
    <ElfDialogContent class="grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-md">
      <ElfDialogHeader>
        <ElfDialogTitle>QR code</ElfDialogTitle>
        <ElfDialogDescription class="sr-only">Make a QR code from text or a link, optionally with a picture worked into it.</ElfDialogDescription>
      </ElfDialogHeader>
      <QrForm v-model="draft" :current="current" :font-id="fontId" @created="onCreated">
        <template #actions="{ canCreate, busy }">
          <ElfDialogFooter>
            <ElfDialogClose as-child>
              <ElfButton type="button" variant="outline">Cancel</ElfButton>
            </ElfDialogClose>
            <ElfButton type="submit" :disabled="!canCreate" :loading="busy">Create</ElfButton>
          </ElfDialogFooter>
        </template>
      </QrForm>
    </ElfDialogContent>
  </ElfDialog>
</template>
