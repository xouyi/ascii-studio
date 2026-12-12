<script setup lang="ts">
import { computed } from 'vue'
import { ElfBadge, ElfButton } from '@xouyi/elfui'
import { CircleCheck, LoaderCircle, TriangleAlert } from '@lucide/vue'
import type { QrMade, QrParams } from '../ascii/qr'
import { qrForm, qrHandlers, qrScan } from '../composables/useQr'
import QrForm from './QrForm.vue'

// The QR tab: change the code that is open (text, picture, style) and see whether it scans. A lazy chunk with the encoder.
defineProps<{ fontId: string }>()

// The fields live in the store, so what was typed stays when the tab is left and comes back.
const draft = computed({
  get: (): QrParams => qrForm.value ?? { text: '', style: 'blocks', picture: null },
  set: (v) => (qrForm.value = v),
})

async function onCreated(made: QrMade, params: QrParams) {
  await qrHandlers.created?.(made, params)
}
</script>

<template>
  <div class="grid gap-4">
    <QrForm v-model="draft" :font-id="fontId" @created="onCreated">
      <template #actions="{ canCreate, busy }">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <ElfBadge :variant="qrScan === 'ok' ? 'success' : qrScan === 'bad' ? 'warning' : 'outline'" class="gap-1 max-lg:h-7" role="status">
            <LoaderCircle v-if="qrScan === 'checking'" class="size-3 animate-spin" aria-hidden="true" />
            <CircleCheck v-else-if="qrScan === 'ok'" class="size-3" aria-hidden="true" />
            <TriangleAlert v-else class="size-3" aria-hidden="true" />
            {{ qrScan === 'ok' ? 'Scans' : qrScan === 'bad' ? 'May not scan' : 'Checking' }}
          </ElfBadge>
          <ElfButton type="submit" size="sm" class="max-lg:h-10" :disabled="!canCreate" :loading="busy">Update</ElfButton>
        </div>
      </template>
    </QrForm>
  </div>
</template>
