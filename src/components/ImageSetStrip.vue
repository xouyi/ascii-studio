<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ElfButton } from '@xouyi/elfui'
import { Download } from '@lucide/vue'

const props = defineProps<{ files: File[]; current: string; busy?: boolean }>()
const emit = defineEmits<{ open: [file: File]; exportAll: [] }>()

const urls = ref<string[]>([])
const revoke = () => urls.value.forEach(URL.revokeObjectURL)
watch(() => props.files, (list) => {
  revoke()
  urls.value = list.map((f) => URL.createObjectURL(f))
}, { immediate: true })
onBeforeUnmount(revoke)
</script>

<template>
  <div class="flex items-center gap-2">
    <div class="flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 pl-1" role="list" aria-label="Pictures in this set">
      <button
        v-for="(f, i) in files"
        :key="i"
        type="button"
        role="listitem"
        class="size-12 shrink-0 overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="f.name === current ? 'ring-2 ring-primary' : 'opacity-70 hover:opacity-100'"
        :aria-label="f.name"
        :aria-current="f.name === current"
        @click="emit('open', f)"
      >
        <img :src="urls[i]" alt="" class="size-full object-cover" />
      </button>
    </div>
    <ElfButton variant="outline" size="sm" class="shrink-0 max-lg:h-10" :disabled="busy" @click="emit('exportAll')">
      <Download class="size-4" aria-hidden="true" />
      Export all ({{ files.length }})
    </ElfButton>
  </div>
</template>
